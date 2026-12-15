import { homedir } from "node:os";
import { basename, join } from "node:path";
import { CLAUDE_BIN } from "./claude";
import { getSettings, q, setSettings, UPLOAD_DIR } from "./db";
import { domainOf, libraryBusy, linksFor, organiseAll, schedule } from "./links";
import { applyDiagnostic, loadGraph, nextDiagnostic } from "./graph";
import { lessonBusy, parseBlocks, restartTutors, sendToTutor } from "./lessons";
import {
  buildGraph,
  cheatsheet,
  crashCard,
  explain,
  gradeAnswer,
  makePlan,
  pickQuestion,
  publicQuestion,
  setStatus,
  uploadName,
  generateQuestions,
  checkFigure,
  poster,
  rebuildPuzzle,
} from "./services";
import { addSource, processSource, removeSource, removeSubjectSources, resumeSources, sourcesFor, topicsFor } from "./sources";
import { mastery, recordAttempt, stats } from "./srs";

const PORT = Number(process.env.PORT ?? 3141);
const WEB_DIST = process.env.LEARN_WEB_DIST ?? join(import.meta.dir, "..", "..", "web", "dist");

const json = (data: unknown, status = 200) => Response.json(data, { status });
const notFound = () => json({ error: "not found" }, 404);

/** Server-sent events over a POST/GET response. */
function sse(run: (send: (event: object) => void) => Promise<void>) {
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(ctrl) {
      const send = (e: object) => {
        try {
          ctrl.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`));
        } catch {}
      };
      try {
        await run(send);
      } catch (e: any) {
        console.error(e);
        send({ type: "error", error: String(e?.message ?? e) });
      }
      try {
        ctrl.close();
      } catch {}
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" },
  });
}

function subjectDetail(id: number) {
  const s = q.get("SELECT * FROM subjects WHERE id = ?", id);
  if (!s) return null;
  const concepts = q
    .all("SELECT id, key, label, summary, root, weight, state, inferred, card, due_at FROM concepts WHERE subject_id = ?", id)
    .map(({ card, ...c }) => ({ ...c, mastery: mastery(card) }));
  const links = linksFor(id);
  return {
    ...s,
    domain: domainOf(s),
    links,
    files: JSON.parse(s.files || "[]").map((f: string) => f.split("/").pop()),
    plan: s.plan ? JSON.parse(s.plan) : null,
    concepts,
    edges: q.all("SELECT from_id, to_id FROM edges WHERE subject_id = ?", id),
    lessons: q.all("SELECT id, title, created_at, updated_at FROM lessons WHERE subject_id = ? ORDER BY updated_at DESC", id),
    sources: sourcesFor(id),
    topics: topicsFor(id),
  };
}

function startBuild(subjectId: number) {
  buildGraph(subjectId)
    .then(() => setStatus(subjectId, "diagnosing", ""))
    .catch((e) => {
      console.error(e);
      setStatus(subjectId, "error", String(e?.message ?? e).slice(0, 500));
    });
}

async function readBody(req: Request): Promise<Record<string, any>> {
  const ct = req.headers.get("content-type") ?? "";
  if (ct.includes("multipart/form-data")) {
    const form = await req.formData();
    const out: Record<string, any> = { files: [] };
    for (const [k, v] of form.entries()) {
      if (typeof v === "string") out[k] = v;
      else if (v.size > 0) {
        const path = join(UPLOAD_DIR, uploadName(v.name));
        await Bun.write(path, v);
        out.files.push(path);
      }
    }
    return out;
  }
  return ct.includes("json") ? ((await req.json()) as any) : {};
}

type Handler = (req: Request, p: Record<string, string>) => Response | Promise<Response>;
const routes: [string, RegExp, Handler][] = [];
const route = (method: string, pattern: string, h: Handler) =>
  routes.push([method, new RegExp("^" + pattern.replace(/:(\w+)/g, "(?<$1>[^/]+)") + "$"), h]);

// The desktop app reports what its webview supports, so problems show up in server.log.
route("GET", "/api/client", (req) => {
  console.log("client:", new URL(req.url).searchParams.toString());
  return json({ ok: true });
});

route("GET", "/api/dashboard", () => {
  const subjects = q.all(`
    SELECT s.id, s.title, s.kind, s.exam_at, s.status, s.created_at,
      (SELECT COUNT(*) FROM concepts c WHERE c.subject_id = s.id) concepts,
      (SELECT COUNT(*) FROM concepts c WHERE c.subject_id = s.id AND c.state = 'known') known,
      (SELECT COUNT(*) FROM concepts c WHERE c.subject_id = s.id AND c.state IN ('taught','known')) learned,
      (SELECT COUNT(*) FROM concepts c WHERE c.subject_id = s.id AND c.due_at <= ?) due,
      (SELECT MAX(updated_at) FROM lessons l WHERE l.subject_id = s.id) last_lesson
    FROM subjects s ORDER BY COALESCE(last_lesson, s.created_at) DESC`, new Date().toISOString());
  const week = q.all(`
    SELECT date(created_at,'localtime') d, SUM(xp) xp FROM attempts
    WHERE created_at >= datetime('now','-27 days') GROUP BY d`);
  // Hero map: the most recently active subject that has a map.
  const focus = subjects.find((s) => s.concepts > 0);
  const map = focus
    ? {
        subject: { id: focus.id, title: focus.title },
        concepts: q.all(
          "SELECT id, key, label, summary, root, weight, state, inferred FROM concepts WHERE subject_id = ?",
          focus.id,
        ),
        edges: q.all("SELECT from_id, to_id FROM edges WHERE subject_id = ?", focus.id),
      }
    : null;
  return json({ stats: stats(), subjects, activity: week, map });
});

// Sidebar tree: every subject with its lessons.
route("GET", "/api/tree", () => {
  const subjects = q.all(`
    SELECT s.id, s.title, s.kind, s.status, s.exam_at, s.domain,
      (SELECT COUNT(*) FROM concepts c WHERE c.subject_id = s.id) concepts,
      (SELECT COUNT(*) FROM concepts c WHERE c.subject_id = s.id AND c.state IN ('taught','known')) learned,
      (SELECT MAX(updated_at) FROM lessons l WHERE l.subject_id = s.id) last_lesson
    FROM subjects s ORDER BY COALESCE(last_lesson, s.created_at) DESC`);
  const lessons = q.all("SELECT id, subject_id, title, updated_at FROM lessons ORDER BY updated_at DESC");
  return json({
    subjects: subjects.map((s) => ({ ...s, domain: domainOf(s), lessons: lessons.filter((l) => l.subject_id === s.id) })),
    stats: stats(),
    organising: libraryBusy(),
  });
});

// Global graph across all subjects, plus concept search for the command palette.
route("GET", "/api/graph", () =>
  json({
    concepts: q
      .all(
        "SELECT c.id, c.key, c.label, c.summary, c.root, c.state, c.inferred, c.subject_id, s.title subject, s.domain FROM concepts c JOIN subjects s ON s.id = c.subject_id",
      )
      .map((c) => ({ ...c, domain: domainOf(c) })),
    edges: q.all("SELECT from_id, to_id FROM edges"),
    links: q.all("SELECT from_id, to_id, kind, note FROM cross_links"),
    organising: libraryBusy(),
  }),
);

// Move a subject to another shelf (manual override of the automatic filing).
route("POST", "/api/subjects/:id/domain", async (req, p) => {
  const b = (await req.json()) as any;
  const path = (Array.isArray(b.path) ? b.path : String(b.path ?? "").split(/\s*[>\/]\s*/))
    .map((x: string) => String(x).trim())
    .filter(Boolean)
    .slice(0, 3);
  q.run("UPDATE subjects SET domain = ? WHERE id = ?", path.length ? JSON.stringify(path) : null, Number(p.id));
  if (!path.length) schedule("classify", Number(p.id), 100);
  return json({ domain: path });
});

// Re-file and re-link the whole library.
route("POST", "/api/library/organise", () => {
  organiseAll(true);
  return json({ ok: true });
});

route("POST", "/api/subjects", async (req) => {
  const b = await readBody(req);
  const title = String(b.title ?? "").trim() || (b.files?.length ? "Explain my image" : "");
  if (!title) return json({ error: "title required" }, 400);
  const kind = b.kind === "exam" ? "exam" : "learn";
  const r = q.run(
    "INSERT INTO subjects (title, goal, kind, exam_at, hours_available, material, files, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    title,
    String(b.goal ?? ""),
    kind,
    b.examAt || null,
    b.hours ? Number(b.hours) : null,
    String(b.material ?? ""),
    // Exam files go into the reference library (they may be far too big to read whole).
    JSON.stringify(kind === "exam" ? [] : (b.files ?? [])),
    kind === "exam" ? "building" : "ready",
  );
  const subjectId = Number(r.lastInsertRowid);
  schedule("classify", subjectId, 200);
  if (kind === "exam") {
    for (const f of (b.files ?? []) as string[]) addSource(subjectId, basename(f).replace(/^\d+-/, ""), f);
    startBuild(subjectId);
    return json({ subjectId });
  }
  // A course built from reference files: they are uploaded next, and its topics come from them.
  if (b.reference) return json({ subjectId });
  const l = q.run("INSERT INTO lessons (subject_id, title) VALUES (?, ?)", subjectId, title);
  return json({ subjectId, lessonId: Number(l.lastInsertRowid) });
});

route("GET", "/api/subjects/:id", (_, p) => {
  const d = subjectDetail(Number(p.id));
  return d ? json(d) : notFound();
});

route("DELETE", "/api/subjects/:id", (_, p) => {
  removeSubjectSources(Number(p.id));
  q.run("DELETE FROM subjects WHERE id = ?", Number(p.id));
  return json({ ok: true });
});

route("POST", "/api/subjects/:id/build", (_, p) => {
  const id = Number(p.id);
  setStatus(id, "building", "Restarting…");
  startBuild(id);
  return json({ ok: true });
});

route("POST", "/api/subjects/:id/lessons", async (req, p) => {
  const b = await readBody(req);
  const subjectId = Number(p.id);
  const s = q.get("SELECT title FROM subjects WHERE id = ?", subjectId);
  if (!s) return notFound();
  const c = b.conceptId ? q.get("SELECT id, label FROM concepts WHERE id = ?", Number(b.conceptId)) : null;
  const r = q.run(
    "INSERT INTO lessons (subject_id, focus_concept_id, title) VALUES (?, ?, ?)",
    subjectId,
    c?.id ?? null,
    c ? c.label : String(b.title || s.title),
  );
  return json({ lessonId: Number(r.lastInsertRowid) });
});

route("GET", "/api/lessons/:id", (_, p) => {
  const l = q.get("SELECT * FROM lessons WHERE id = ?", Number(p.id));
  if (!l) return notFound();
  const messages = q
    .all("SELECT id, role, content, meta, created_at FROM messages WHERE lesson_id = ? ORDER BY id", l.id)
    .map((m) => ({ ...m, meta: m.meta ? JSON.parse(m.meta) : null }));
  const sub = q.get("SELECT id, title, kind, domain FROM subjects WHERE id = ?", l.subject_id);
  const subject = sub ? { ...sub, domain: domainOf(sub) } : sub;
  // Course lessons show where they sit and what comes next.
  let topic = null;
  if (l.topic_id) {
    const all = topicsFor(l.subject_id);
    const i = all.findIndex((t) => t.id === l.topic_id);
    if (i >= 0) topic = { ...all[i], total: all.length, next: all[i + 1] ?? null };
  }
  return json({ lesson: l, subject, topic, messages, busy: lessonBusy(l.id) });
});

route("POST", "/api/lessons/:id/message", async (req, p) => {
  const id = Number(p.id);
  const b = (await req.json()) as any;
  if (lessonBusy(id)) return json({ error: "The tutor is still replying." }, 409);
  return sse(async (send) => {
    const msg = await sendToTutor(
      id,
      b,
      (t) => send({ type: "delta", text: t }),
      (m) => send({ type: "user", message: m }),
    );
    send({ type: "done", message: msg, stats: stats() });
  });
});


// ── Reference library ─────────────────────────────────────────────────────
// One file per request, sent as the raw body so even very large files stream straight to disk.
route("POST", "/api/subjects/:id/sources", async (req, p) => {
  const subjectId = Number(p.id);
  if (!q.get("SELECT id FROM subjects WHERE id = ?", subjectId)) return notFound();
  const name = basename(new URL(req.url).searchParams.get("name") || "file").slice(0, 200);
  const path = join(UPLOAD_DIR, uploadName(name));
  const writer = Bun.file(path).writer({ highWaterMark: 4 * 1024 * 1024 });
  let bytes = 0;
  if (req.body) {
    for await (const chunk of req.body as unknown as AsyncIterable<Uint8Array>) {
      bytes += chunk.byteLength;
      if (writer.write(chunk) === 0) await writer.flush(); // buffer full: wait for the disk
    }
  }
  await writer.end();
  if (!bytes) return json({ error: "That file is empty." }, 400);
  return json({ sourceId: addSource(subjectId, name, path) });
});

route("DELETE", "/api/sources/:id", (_, p) => {
  removeSource(Number(p.id));
  return json({ ok: true });
});

// Re-read a file that failed, or just redo its topic outline if the text is already extracted.
route("POST", "/api/sources/:id/retry", (_, p) => {
  const src = q.get("SELECT id, status, chars FROM sources WHERE id = ?", Number(p.id));
  if (!src) return notFound();
  if (src.status === "ready" || src.status === "error") {
    const outlineOnly = src.status === "ready" && src.chars > 0;
    q.run("UPDATE sources SET status = ?, detail = '' WHERE id = ?", outlineOnly ? "outlining" : "reading", src.id);
    processSource(src.id, outlineOnly);
  }
  return json({ ok: true });
});

// Open (or start) the lesson for a topic of the course.
route("POST", "/api/topics/:id/lesson", (_, p) => {
  const t = q.get("SELECT * FROM topics WHERE id = ?", Number(p.id));
  if (!t) return notFound();
  const existing = q.get("SELECT id FROM lessons WHERE topic_id = ? ORDER BY id DESC LIMIT 1", t.id);
  if (existing) return json({ lessonId: existing.id });
  const r = q.run("INSERT INTO lessons (subject_id, topic_id, title) VALUES (?, ?, ?)", t.subject_id, t.id, t.title);
  return json({ lessonId: Number(r.lastInsertRowid) });
});

route("POST", "/api/topics/:id/done", async (req, p) => {
  const b = (await req.json().catch(() => ({}))) as any;
  q.run("UPDATE topics SET done = ? WHERE id = ?", b.done === false ? 0 : 1, Number(p.id));
  restartTutors(); // the course list in tutor prompts shows what's covered
  return json({ ok: true });
});

// ── Settings ──────────────────────────────────────────────────────────────
route("GET", "/api/settings", () => json(getSettings()));
route("POST", "/api/settings", async (req) => {
  const before = getSettings();
  const after = setSettings((await req.json()) as any);
  // Tutors bake settings into their system prompt; restart idle ones so the change applies now.
  if (before.visual !== after.visual) restartTutors();
  return json(after);
});

// ── Attachments ───────────────────────────────────────────────────────────
route("POST", "/api/attach", async (req) => {
  const b = await readBody(req);
  const files: string[] = b.files ?? [];
  return json({ names: files.map((f) => basename(f)) });
});
route("GET", "/api/uploads/:name", async (_, p) => {
  const name = basename(decodeURIComponent(p.name));
  const file = Bun.file(join(UPLOAD_DIR, name));
  return (await file.exists()) ? new Response(file, { headers: { "Cache-Control": "max-age=31536000" } }) : notFound();
});

// ── Figure checking (the client renders a figure to PNG; Claude looks at it) ─
route("POST", "/api/figure-check", async (req) => {
  const b = (await req.json()) as any;
  const verdict = await checkFigure({ kind: b.kind, source: b.source, context: String(b.context ?? ""), png: b.png, report: b.report });
  const status = verdict.verdict === "fix" && verdict.fixed_source?.trim() ? "fixed" : verdict.verdict === "fix" ? "flag" : verdict.verdict;
  const fixed = status === "fixed" ? verdict.fixed_source!.trim() : null;
  const note = verdict.problems ?? "";
  if (b.messageId != null) {
    const msg = q.get("SELECT * FROM messages WHERE id = ?", Number(b.messageId));
    if (msg) {
      let content: string = msg.content;
      let finalStatus = status;
      const blk = parseBlocks(content)[Number(b.block)];
      if (fixed) {
        const at = blk && blk.raw === b.source ? content.indexOf(blk.raw) : -1;
        if (at >= 0) content = content.slice(0, at) + fixed + "\n" + content.slice(at + blk!.raw.length);
        else finalStatus = "flag"; // couldn't apply the correction; say so rather than claim it's fixed
      }
      const meta = JSON.parse(msg.meta || "{}");
      meta.figures ??= {};
      meta.figures[b.block] = { status: finalStatus, note };
      q.run("UPDATE messages SET content = ?, meta = ? WHERE id = ?", content, JSON.stringify(meta), msg.id);
      return json({ status: finalStatus, note, content, meta });
    }
  }
  if (b.questionId != null && fixed) {
    const row = q.get("SELECT body FROM questions WHERE id = ?", Number(b.questionId));
    if (row) {
      const body = JSON.parse(row.body);
      if (body.figure) body.figure.source = fixed;
      body.figureChecked = status;
      q.run("UPDATE questions SET body = ? WHERE id = ?", JSON.stringify(body), Number(b.questionId));
    }
  }
  return json({ status, note, fixed });
});

// ── Visual cheat sheet ────────────────────────────────────────────────────
route("GET", "/api/subjects/:id/poster", async (req, p) => {
  const id = Number(p.id);
  const d = subjectDetail(id);
  if (!d) return notFound();
  const refresh = new URL(req.url).searchParams.get("refresh") === "1";
  return json({ title: (d as any).title, concepts: d.concepts, edges: d.edges, poster: await poster(id, refresh) });
});

// Save a PNG the client rendered into ~/Downloads (works the same in the app and a browser).
route("POST", "/api/export", async (req) => {
  const b = (await req.json()) as any;
  const safe = String(b.name || "learn").replace(/[^\w\- ]+/g, "").trim().slice(0, 80) || "learn";
  const dir = join(homedir(), "Downloads");
  let path = join(dir, `${safe}.png`);
  for (let i = 2; await Bun.file(path).exists(); i++) path = join(dir, `${safe} ${i}.png`);
  await Bun.write(path, Buffer.from(String(b.png).replace(/^data:image\/png;base64,/, ""), "base64"));
  if (process.platform === "darwin" && !process.env.LEARN_NO_REVEAL) Bun.spawn(["open", "-R", path]);
  return json({ path });
});

// ── Rebuild-the-map game ──────────────────────────────────────────────────
route("GET", "/api/subjects/:id/rebuild", (_, p) => {
  const puzzle = rebuildPuzzle(Number(p.id));
  return puzzle ? json(puzzle) : json({ error: "This subject needs a few connected concepts first." }, 400);
});
route("POST", "/api/subjects/:id/rebuild", async (req, p) => {
  const b = (await req.json()) as any;
  const order: number[] = (b.order ?? []).map(Number);
  const pos = new Map(order.map((id, i) => [id, i]));
  const edges = q
    .all("SELECT from_id, to_id FROM edges WHERE subject_id = ?", Number(p.id))
    .filter((e) => pos.has(e.from_id) && pos.has(e.to_id));
  const wrong = edges.filter((e) => pos.get(e.from_id)! > pos.get(e.to_id)!);
  const right = edges.length - wrong.length;
  // XP only; this tests structure rather than recall, so it doesn't move review schedules.
  let xp = 0;
  const missed = new Set(wrong.flatMap((e) => [e.from_id, e.to_id]));
  for (const id of order) xp += recordAttempt(id, "review", missed.has(id) ? "wrong" : "correct", { schedule: false });
  return json({ edges, wrong, right, total: edges.length, xp, stats: stats() });
});

// ── Review (spaced repetition across all subjects, or one) ─────────────────
route("GET", "/api/review/next", async (req) => {
  const url = new URL(req.url);
  const subject = url.searchParams.get("subject");
  const skip = (url.searchParams.get("skip") ?? "").split(",").filter(Boolean).map(Number);
  const now = new Date().toISOString();
  const due = q.all(
    `SELECT * FROM concepts WHERE due_at IS NOT NULL AND due_at <= ? ${subject ? "AND subject_id = ?" : ""}
     ORDER BY due_at LIMIT 50`,
    ...(subject ? [now, Number(subject)] : [now]),
  ).filter((c) => !skip.includes(c.id));
  if (!due.length) {
    const next = q.get<{ due_at: string }>("SELECT due_at FROM concepts WHERE due_at > ? ORDER BY due_at LIMIT 1", now);
    return json({ done: true, nextDue: next?.due_at ?? null });
  }
  // Interleave: don't always take the single most-overdue one.
  const c = due[Math.floor(Math.random() * Math.min(3, due.length))];
  let qn = pickQuestion(c.id);
  if (!qn) {
    await generateQuestions(c.subject_id, [c.id]);
    qn = pickQuestion(c.id);
  }
  if (!qn) return json({ error: "Could not generate a question." }, 500);
  return json({ question: publicQuestion(qn, c), remaining: due.length });
});

route("POST", "/api/answer", async (req) => {
  const b = (await req.json()) as any;
  const row = q.get("SELECT * FROM questions WHERE id = ?", Number(b.questionId));
  if (!row) return notFound();
  const g = await gradeAnswer(row.id, b);
  const source = ["review", "cram", "diagnostic"].includes(b.source) ? b.source : "review";
  const xp = recordAttempt(row.concept_id, source, g.result);
  if (source === "diagnostic") {
    const c = q.get("SELECT subject_id FROM concepts WHERE id = ?", row.concept_id)!;
    applyDiagnostic(loadGraph(c.subject_id), row.concept_id, g.result === "correct" || g.result === "partial");
  }
  return json({ ...g, xp, stats: stats() });
});

route("GET", "/api/concepts/:id/question", async (_, p) => {
  const c = q.get("SELECT * FROM concepts WHERE id = ?", Number(p.id));
  if (!c) return notFound();
  let qn = pickQuestion(c.id);
  if (!qn) {
    await generateQuestions(c.subject_id, [c.id]);
    qn = pickQuestion(c.id);
  }
  return qn ? json({ question: publicQuestion(qn, c) }) : json({ error: "no question" }, 500);
});

route("POST", "/api/concepts/:id/explain", async (req, p) => {
  const b = (await req.json().catch(() => ({}))) as any;
  return sse(async (send) => {
    await explain(Number(p.id), String(b.mistake ?? ""), (t) => send({ type: "delta", text: t }));
    send({ type: "done" });
  });
});

route("GET", "/api/concepts/:id/crash", (_, p) =>
  sse(async (send) => {
    await crashCard(Number(p.id), (t) => send({ type: "delta", text: t }));
    send({ type: "done" });
  }),
);

// ── Exam prep ─────────────────────────────────────────────────────────────
route("GET", "/api/subjects/:id/diagnostic/next", (_, p) => {
  const id = Number(p.id);
  const g = loadGraph(id);
  const answered = q.get<{ n: number }>(
    `SELECT COUNT(*) n FROM attempts a JOIN concepts c ON c.id = a.concept_id WHERE c.subject_id = ? AND a.source = 'diagnostic'`,
    id,
  )!.n;
  const resolved = g.nodes.filter((n) => n.inferred).length;
  const c = nextDiagnostic(g);
  if (!c) {
    setStatus(id, "ready");
    return json({ done: true, plan: makePlan(id) });
  }
  const qn = pickQuestion(c.id, "mcq");
  if (!qn) {
    // No question for this concept: treat as unknown rather than stalling.
    applyDiagnostic(g, c.id, false);
    return json({ retry: true });
  }
  return json({ question: publicQuestion(qn, c), progress: { answered, resolved, total: g.nodes.length } });
});

route("POST", "/api/subjects/:id/diagnostic/finish", (_, p) => {
  const id = Number(p.id);
  q.run("UPDATE concepts SET inferred = 'weak' WHERE subject_id = ? AND inferred IS NULL", id);
  setStatus(id, "ready");
  return json({ plan: makePlan(id) });
});

route("POST", "/api/subjects/:id/plan", async (req, p) => {
  const id = Number(p.id);
  const b = (await req.json().catch(() => ({}))) as any;
  if (b.hours) q.run("UPDATE subjects SET hours_available = ? WHERE id = ?", Number(b.hours), id);
  return json({ plan: makePlan(id) });
});

route("POST", "/api/subjects/:id/plan/done", async (req, p) => {
  const id = Number(p.id);
  const b = (await req.json()) as any;
  const s = q.get("SELECT plan FROM subjects WHERE id = ?", id);
  if (!s?.plan) return notFound();
  const plan = JSON.parse(s.plan);
  if (!plan.done.includes(b.conceptId)) plan.done.push(b.conceptId);
  q.run("UPDATE subjects SET plan = ? WHERE id = ?", JSON.stringify(plan), id);
  return json({ plan });
});

route("POST", "/api/subjects/:id/cheatsheet", (_, p) =>
  sse(async (send) => {
    await cheatsheet(Number(p.id), (t) => send({ type: "delta", text: t }));
    send({ type: "done" });
  }),
);

Bun.serve({
  port: PORT,
  hostname: "127.0.0.1",
  idleTimeout: 0, // SSE streams and long claude calls
  maxRequestBodySize: 8 * 1024 ** 3, // whole textbooks get dropped in
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/api/")) {
      for (const [method, re, h] of routes) {
        if (req.method !== method) continue;
        const m = url.pathname.match(re);
        if (m) {
          try {
            return await h(req, m.groups ?? {});
          } catch (e: any) {
            console.error(e);
            return json({ error: String(e?.message ?? e) }, 500);
          }
        }
      }
      return notFound();
    }
    // Production: serve the built frontend (SPA fallback to index.html).
    const file = Bun.file(join(WEB_DIST, url.pathname === "/" ? "index.html" : url.pathname));
    if (await file.exists()) return new Response(file);
    const index = Bun.file(join(WEB_DIST, "index.html"));
    return (await index.exists())
      ? new Response(index)
      : new Response("Frontend not built. Run `bun run dev` or `bun run build`.", { status: 404 });
  },
});

// File and link anything not yet organised (older subjects, or ones created while offline).
organiseAll();

// Reference files that were mid-read when the app last quit.
resumeSources();

// Subjects stuck mid-build from a previous run get restarted.
for (const s of q.all("SELECT id FROM subjects WHERE status = 'building'")) startBuild(s.id);

console.log(`learn server on http://localhost:${PORT}`);
console.log(`using claude at ${CLAUDE_BIN}`);
