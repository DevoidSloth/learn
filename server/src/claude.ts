// Every AI feature in the app goes through the Claude Code CLI in headless mode
// (`claude -p`). Two shapes:
//   - runJSON: one-shot call with --json-schema, returns validated structured output.
//   - TutorProcess: a long-lived streaming session (stream-json in/out) for lessons,
//     resumable across restarts via --resume.
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";

export const MODELS = {
  tutor: process.env.LEARN_TUTOR_MODEL ?? "claude-opus-5-5",
  gen: process.env.LEARN_GEN_MODEL ?? "claude-sonnet-5-5",
  fast: process.env.LEARN_FAST_MODEL ?? "claude-haiku-4-5-20251001",
};

// GUI apps on macOS don't inherit the shell PATH, so look in the usual install spots.
function findClaude(): string {
  if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
  const home = process.env.HOME ?? "";
  const candidates = [
    `${home}/.local/bin/claude`,
    `${home}/.claude/local/claude`,
    "/opt/homebrew/bin/claude",
    "/usr/local/bin/claude",
  ];
  for (const c of candidates) if (existsSync(c)) return c;
  try {
    const shell = process.env.SHELL || "/bin/zsh";
    const out = execFileSync(shell, ["-lic", "command -v claude"], { encoding: "utf8", timeout: 5000 });
    const path = out.trim().split("\n").pop();
    if (path && existsSync(path)) return path;
  } catch {}
  return "claude";
}
export const CLAUDE_BIN = findClaude();

// Children inherit a PATH that includes the usual tool locations (GUI apps start with a bare one).
const CHILD_ENV = {
  ...process.env,
  PATH: [
    process.env.PATH,
    `${process.env.HOME}/.local/bin`,
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
  ]
    .filter(Boolean)
    .join(":"),
};

// Strip the user's personal Claude Code setup (MCP servers, plugins, CLAUDE.md,
// skills). Without this every call carries ~100k tokens of unrelated context.
const ISOLATION = [
  "--strict-mcp-config",
  "--mcp-config",
  '{"mcpServers":{}}',
  "--setting-sources",
  "",
  "--disable-slash-commands",
];

export interface ClaudeOpts {
  model?: string;
  system: string;
  tools?: string[]; // built-in tool names, e.g. ["WebSearch", "Read"]
  addDirs?: string[];
  effort?: "low" | "medium" | "high";
  cwd?: string;
}

function baseArgs(o: ClaudeOpts): string[] {
  const tools = o.tools ?? [];
  const args = [
    "-p",
    "--model",
    o.model ?? MODELS.gen,
    "--system-prompt",
    o.system,
    "--tools",
    tools.join(","),
    ...ISOLATION,
  ];
  if (tools.length) args.push("--allowedTools", tools.join(","));
  for (const d of o.addDirs ?? []) args.push("--add-dir", d);
  if (o.effort) args.push("--effort", o.effort);
  return args;
}

export class ClaudeError extends Error {}

export async function runJSON<T>(
  prompt: string,
  schema: object,
  o: ClaudeOpts,
): Promise<T> {
  const args = [
    ...baseArgs(o),
    "--output-format",
    "json",
    "--no-session-persistence",
    "--json-schema",
    JSON.stringify(schema),
  ];
  const proc = spawn(CLAUDE_BIN, args, { cwd: o.cwd, env: CHILD_ENV, stdio: ["pipe", "pipe", "pipe"] });
  proc.stdin.end(prompt);
  let out = "";
  let err = "";
  proc.stdout.on("data", (d) => (out += d));
  proc.stderr.on("data", (d) => (err += d));
  const code: number = await new Promise((r) => proc.on("close", r));
  let res: any;
  try {
    res = JSON.parse(out);
  } catch {
    throw new ClaudeError(`claude exited ${code}: ${err || out}`.slice(0, 2000));
  }
  if (res.is_error || !res.structured_output) {
    throw new ClaudeError(`claude failed: ${res.result ?? res.subtype ?? err}`.slice(0, 2000));
  }
  return res.structured_output as T;
}

/** One-shot streamed text (no schema). Calls onDelta per text chunk; resolves with full text. */
export async function runStream(
  prompt: string,
  o: ClaudeOpts,
  onDelta: (t: string) => void,
): Promise<string> {
  const t = new TutorProcess({ ...o, persist: false });
  try {
    return await t.send(prompt, onDelta);
  } finally {
    t.kill();
  }
}

interface TutorOpts extends ClaudeOpts {
  resumeId?: string | null;
  persist?: boolean;
}

/**
 * A live multi-turn Claude session. Messages go in as stream-json on stdin;
 * partial text comes back as stream_event deltas. One turn at a time.
 */
export class TutorProcess {
  private proc: ChildProcessWithoutNullStreams;
  private buf = "";
  private pending: {
    text: string;
    onDelta: (t: string) => void;
    resolve: (t: string) => void;
    reject: (e: Error) => void;
  } | null = null;
  sessionId: string | null;
  dead = false;
  lastUsed = Date.now();

  constructor(o: TutorOpts) {
    this.sessionId = o.resumeId ?? null;
    const args = [
      ...baseArgs(o),
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--include-partial-messages",
      "--verbose",
    ];
    if (o.persist === false) args.push("--no-session-persistence");
    if (o.resumeId) args.push("--resume", o.resumeId);
    this.proc = spawn(CLAUDE_BIN, args, { cwd: o.cwd, env: CHILD_ENV, stdio: ["pipe", "pipe", "pipe"] });
    let err = "";
    this.proc.stderr.on("data", (d) => (err += d));
    this.proc.stdout.on("data", (d) => this.onData(String(d)));
    this.proc.on("close", (code) => {
      this.dead = true;
      this.pending?.reject(new ClaudeError(`claude exited ${code}: ${err.slice(-1500)}`));
      this.pending = null;
    });
  }

  private onData(chunk: string) {
    this.buf += chunk;
    let i: number;
    while ((i = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (!line) continue;
      let e: any;
      try {
        e = JSON.parse(line);
      } catch {
        continue;
      }
      if (e.session_id) this.sessionId = e.session_id;
      const p = this.pending;
      if (!p) continue;
      if (e.type === "stream_event") {
        const ev = e.event;
        if (ev?.type === "content_block_delta" && ev.delta?.type === "text_delta") {
          p.text += ev.delta.text;
          p.onDelta(ev.delta.text);
        } else if (ev?.type === "content_block_start" && ev.content_block?.type === "text" && p.text) {
          // New text block after a tool call: keep paragraphs separated.
          p.text += "\n\n";
          p.onDelta("\n\n");
        }
      } else if (e.type === "result") {
        this.pending = null;
        if (e.is_error) p.reject(new ClaudeError(String(e.result ?? e.subtype)));
        else p.resolve(p.text || String(e.result ?? ""));
      }
    }
  }

  send(text: string, onDelta: (t: string) => void = () => {}): Promise<string> {
    if (this.dead) return Promise.reject(new ClaudeError("session is closed"));
    if (this.pending) return Promise.reject(new ClaudeError("a turn is already running"));
    this.lastUsed = Date.now();
    return new Promise((resolve, reject) => {
      this.pending = { text: "", onDelta, resolve, reject };
      this.proc.stdin.write(
        JSON.stringify({ type: "user", message: { role: "user", content: text } }) + "\n",
      );
    });
  }

  get busy() {
    return this.pending !== null;
  }

  kill() {
    if (!this.dead) this.proc.stdin.end();
    this.dead = true;
  }
}
