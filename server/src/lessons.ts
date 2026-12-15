// Live tutoring sessions: one long-lived headless Claude process per open lesson.
import { MODELS, TutorProcess } from "./claude";
import { join } from "node:path";
import { addEdge, getSettings, q, UPLOAD_DIR, upsertConcept } from "./db";
import { onConceptsChanged } from "./links";
import { parseTutorJson } from "./looseJson";
import { tutorSystem } from "./prompts";
import { relevantSections, topicSectionPaths, tutorReference } from "./sources";
import { recordAttempt, type Result } from "./srs";

const live = new Map<number, TutorProcess>();

// Reap idle tutors; they resume transparently from session_id on next message.
setInterval(() => {
  for (const [id, t] of live) {
    if (!t.busy && Date.now() - t.lastUsed > 15 * 60_000) {
      t.kill();
      live.delete(id);
    }
  }
}, 60_000).unref();

// Tutors that were mid-reply when their system prompt went out of date; replaced before their next turn.
const stale = new Set<number>();

/** Close every live tutor; they resume (with a fresh system prompt) on the next message. */
export function restartTutors() {
  for (const [id, t] of live) {
    if (!t.busy) {
      t.kill();
      live.delete(id);
    } else stale.add(id);
  }
}

// Must match BLOCK_RE in web/src/pages/Lesson.tsx exactly (answers are addressed by block index).
export const BLOCK_TYPES = "quiz|ask|plan|landed|mermaid|order|svg|plot|timeline|interactive|animation|trace|code|write|mark";
const RAW_TYPES = new Set(["mermaid", "svg", "interactive", "animation", "trace"]);

export interface Block {
  type: string;
  raw: string;
  data: any;
}

/** Code exercises hold source code, where "\n" must stay a newline: try strict JSON before the LaTeX-tolerant reader. */
function parseCodeJson(text: string) {
  try {
    return JSON.parse(text);
  } catch {
    return parseTutorJson(text);
  }
}

/** Extract ```type\n{json}``` widget blocks from a tutor message, in order. */
export function parseBlocks(md: string): Block[] {
  const out: Block[] = [];
  // The closing fence must sit on a line of its own: a question may quote code in its JSON ("```java\n…"),
  // and those fences are mid-line, so they must not end the block.
  const re = new RegExp("```(" + BLOCK_TYPES + ")[^\\n]*\\n([\\s\\S]*?)(?<=\\n)[ \\t]*```(?=[ \\t]*(?:\\n|$))", "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(md))) {
    let data: any = null;
    if (!RAW_TYPES.has(m[1])) data = m[1] === "code" ? parseCodeJson(m[2]) : parseTutorJson(m[2]);
    out.push({ type: m[1], raw: m[2], data });
  }
  return out;
}

function tutorFor(lessonId: number): TutorProcess {
  const existing = live.get(lessonId);
  if (existing && !existing.dead && stale.has(lessonId) && !existing.busy) existing.kill();
  else if (existing && !existing.dead) return existing;
  stale.delete(lessonId);
  const l = q.get(
    `SELECT l.*, s.title subject, s.goal, s.material, c.label focus FROM lessons l
     JOIN subjects s ON s.id = l.subject_id LEFT JOIN concepts c ON c.id = l.focus_concept_id
     WHERE l.id = ?`,
    lessonId,
  )!;
  const concepts = q.all("SELECT label, state FROM concepts WHERE subject_id = ?", l.subject_id);
  const files: string[] = JSON.parse(q.get("SELECT files FROM subjects WHERE id = ?", l.subject_id)?.files || "[]");
  // Knowledge from other subjects that connects to this one, so the tutor builds on it.
  const elsewhere = q
    .all(
      `SELECT DISTINCT o.label, os.title subject, l.kind FROM cross_links l
       JOIN concepts a ON a.id = l.from_id JOIN concepts b ON b.id = l.to_id
       JOIN concepts o ON o.id = CASE WHEN a.subject_id = ? THEN b.id ELSE a.id END
       JOIN subjects os ON os.id = o.subject_id
       WHERE (a.subject_id = ? OR b.subject_id = ?) AND o.subject_id != ? AND o.state IN ('taught','known')`,
      l.subject_id,
      l.subject_id,
      l.subject_id,
      l.subject_id,
    )
    .map((r) => `${r.label} (from ${r.subject}${r.kind === "same" ? ", the same idea" : ""})`);
  const reference = tutorReference(l.subject_id, l.topic_id);
  const t = new TutorProcess({
    model: MODELS.tutor,
    system: tutorSystem({
      subject: l.subject,
      goal: l.goal,
      focus: l.focus,
      material: l.material,
      known: [...concepts.filter((c) => c.state === "known" || c.state === "taught").map((c) => c.label), ...elsewhere],
      weak: concepts.filter((c) => c.state === "weak").map((c) => c.label),
      visual: getSettings().visual,
      files,
      reference: reference.text,
    }),
    tools: ["WebSearch", "WebFetch", "Read", "Grep", "Glob"],
    addDirs: [UPLOAD_DIR, ...reference.dirs],
    resumeId: l.session_id,
  });
  live.set(lessonId, t);
  return t;
}

export interface QuizAnswer {
  messageId: number;
  block: number; // index among parsed blocks of that message
  choice?: number[];
  dontKnow?: boolean;
  note?: string;
  other?: string; // free text for ask blocks
  text?: string; // write blocks: the learner's answer, marked by the tutor in its next turn (a mark block)
  order?: number[]; // order blocks: original item indices in the learner's order
  // code blocks: what the learner wrote and how the tests went (run in the browser's sandbox)
  code?: string;
  passed?: number;
  total?: number;
  failures?: string[];
}

/** Fraction of item pairs placed in the right relative order (1 = perfect). */
export function orderScore(order: number[]) {
  let good = 0;
  let total = 0;
  for (let i = 0; i < order.length; i++)
    for (let j = i + 1; j < order.length; j++) {
      total++;
      if (order[i] < order[j]) good++;
    }
  return total ? good / total : 0;
}

/** Grade answers server-side, persist them, and render them as text for the tutor. */
function applyAnswers(lessonId: number, subjectId: number, answers: QuizAnswer[]) {
  const lines: string[] = [];
  let xp = 0;
  const graded: { messageId: number; block: number; result?: Result }[] = [];
  for (const a of answers) {
    const msg = q.get("SELECT * FROM messages WHERE id = ? AND lesson_id = ?", a.messageId, lessonId);
    if (!msg) continue;
    const b = parseBlocks(msg.content)[a.block];
    if (!b?.data) continue;
    const meta = JSON.parse(msg.meta || "{}");
    meta.answers ??= {};
    if (meta.answers[a.block]) continue; // already answered
    const opts: string[] = (b.data.options ?? []).map((o: any, i: number) =>
      typeof o === "string" ? o : `figure option ${i + 1}`,
    );
    // Quote option text, not letters: the learner saw a shuffled order.
    const chosen = (a.choice ?? []).map((i) => `"${opts[i]}"`).join(", ");
    if (b.type === "quiz") {
      const want = [...(b.data.correct ?? [])].sort().join(",");
      const got = [...(a.choice ?? [])].sort().join(",");
      const result: Result = a.dontKnow ? "dontknow" : want === got ? "correct" : "wrong";
      const conceptId = b.data.concept ? upsertConcept(subjectId, { key: b.data.concept }) : null;
      xp += recordAttempt(conceptId, "lesson", result);
      meta.answers[a.block] = { choice: a.choice ?? [], dontKnow: !!a.dontKnow, note: a.note, result };
      graded.push({ messageId: a.messageId, block: a.block, result });
      const right = (b.data.correct ?? []).map((i: number) => `"${opts[i]}"`).join(", ");
      lines.push(
        `Quiz: ${b.data.question}\n  → ${
          a.dontKnow ? "I don't know" : `chose ${chosen}`
        } — ${result.toUpperCase()}${result !== "correct" ? ` (correct: ${right})` : ""}` +
          (a.note ? `\n  My note: ${a.note}` : ""),
      );
    } else if (b.type === "order") {
      const items: string[] = b.data.items ?? [];
      const order = a.order ?? [];
      const sc = orderScore(order);
      const result: Result = a.dontKnow ? "dontknow" : sc === 1 ? "correct" : sc >= 0.8 ? "partial" : "wrong";
      const conceptId = b.data.concept ? upsertConcept(subjectId, { key: b.data.concept }) : null;
      xp += recordAttempt(conceptId, "lesson", result);
      meta.answers[a.block] = { order, dontKnow: !!a.dontKnow, result };
      graded.push({ messageId: a.messageId, block: a.block, result });
      lines.push(
        `Ordering: ${b.data.question}\n  → ${
          a.dontKnow ? "I don't know" : order.map((i) => `"${items[i]}"`).join(" → ")
        } — ${result.toUpperCase()}${result !== "correct" ? ` (correct: ${items.map((t) => `"${t}"`).join(" → ")})` : ""}`,
      );
    } else if (b.type === "code") {
      const total = Array.isArray(b.data.tests) ? b.data.tests.length : 0;
      const passed = Math.max(0, Math.min(total, Number(a.passed) || 0));
      const result: Result = a.dontKnow ? "dontknow" : total > 0 && passed === total ? "correct" : passed > 0 ? "partial" : "wrong";
      const conceptId = b.data.concept ? upsertConcept(subjectId, { key: b.data.concept }) : null;
      xp += recordAttempt(conceptId, "lesson", result);
      const code = String(a.code ?? "").slice(0, 8000);
      const failures = (a.failures ?? []).slice(0, 6).map((f) => String(f).slice(0, 300));
      meta.answers[a.block] = { choice: [], code, passed, total, failures, dontKnow: !!a.dontKnow, result };
      graded.push({ messageId: a.messageId, block: a.block, result });
      lines.push(
        `Coding exercise: ${b.data.prompt}\n  → ${
          a.dontKnow
            ? "I don't know"
            : `my code:\n\`\`\`js\n${code}\n\`\`\`\n  Tests passed: ${passed}/${total} — ${result.toUpperCase()}` +
              (failures.length ? `\n  Failing:\n${failures.map((f) => `  - ${f}`).join("\n")}` : "")
        }`,
      );
    } else if (b.type === "write") {
      const text = String(a.text ?? "").trim().slice(0, 8000);
      if (!a.dontKnow && !text) continue;
      const conceptId = b.data.concept ? upsertConcept(subjectId, { key: b.data.concept }) : null;
      // Only "don't know" is graded here; a written answer is marked by the tutor (see applyTutorBlocks).
      if (a.dontKnow) xp += recordAttempt(conceptId, "lesson", "dontknow");
      meta.answers[a.block] = { choice: [], text, dontKnow: !!a.dontKnow, ...(a.dontKnow ? { result: "dontknow" } : {}) };
      graded.push({ messageId: a.messageId, block: a.block, result: a.dontKnow ? "dontknow" : undefined });
      lines.push(
        `Written answer: ${b.data.prompt}\n  → ${
          a.dontKnow ? "I don't know" : `my answer:\n${text}\n  (Mark it: begin your reply with a mark block.)`
        }`,
      );
    } else if (b.type === "ask") {
      meta.answers[a.block] = { choice: a.choice ?? [], other: a.other };
      graded.push({ messageId: a.messageId, block: a.block });
      lines.push(`${b.data.question}\n  → ${[chosen, a.other].filter(Boolean).join(" / ")}`);
    }
    q.run("UPDATE messages SET meta = ? WHERE id = ?", JSON.stringify(meta), msg.id);
  }
  return { text: lines.join("\n"), xp, graded };
}

/** Save plan/landed side effects from a finished tutor message into the knowledge graph. */
function applyTutorBlocks(subjectId: number, content: string) {
  for (const b of parseBlocks(content)) {
    if (b.type === "plan" && b.data?.nodes) {
      for (const n of b.data.nodes) upsertConcept(subjectId, n);
      for (const [from, to] of b.data.edges ?? []) addEdge(subjectId, from, to);
      onConceptsChanged(subjectId);
    } else if (b.type === "mark" && b.data?.concept && ["correct", "partial", "wrong"].includes(b.data.result)) {
      recordAttempt(upsertConcept(subjectId, { key: b.data.concept }), "lesson", b.data.result as Result);
    } else if (b.type === "landed" && b.data?.concept) {
      const id = upsertConcept(subjectId, { key: b.data.concept });
      q.run("UPDATE concepts SET state = 'taught' WHERE id = ? AND state IN ('new','weak')", id);
      if (!q.get("SELECT card FROM concepts WHERE id = ?", id)?.card) recordAttempt(id, "lesson", "correct");
    }
  }
}

export async function sendToTutor(
  lessonId: number,
  input: { text?: string; answers?: QuizAnswer[]; kickoff?: boolean; attachments?: string[] },
  onDelta: (t: string) => void,
  onUserMessage: (m: any) => void,
) {
  const l = q.get("SELECT * FROM lessons WHERE id = ?", lessonId)!;
  const subject = q.get("SELECT * FROM subjects WHERE id = ?", l.subject_id)!;
  const { text: answerText, xp, graded } = applyAnswers(lessonId, l.subject_id, input.answers ?? []);

  let display = [answerText, input.text?.trim()].filter(Boolean).join("\n\n");
  let toTutor = display;
  // Attached images: shown to the learner inline, handed to the tutor as file paths to Read.
  const attachments = [
    ...(input.attachments ?? []),
    ...(input.kickoff && subject.kind === "learn"
      ? JSON.parse(subject.files || "[]").map((f: string) => f.split("/").pop())
      : []),
  ].filter((n: string) => /^[\w.\-]+$/.test(n));
  const attachMd = attachments
    .map((n) => (/\.(png|jpe?g|gif|webp|heic)$/i.test(n) ? `![attachment](/api/uploads/${n})` : `📎 ${n.replace(/^\d+-/, "")}`))
    .join("\n");
  const attachNote = attachments.length
    ? `\n\n[Attached ${attachments.length > 1 ? "files" : "file"}: ${attachments
        .map((n) => join(UPLOAD_DIR, n))
        .join(", ")} — open with the Read tool and look before replying.]`
    : "";
  if (input.kickoff) {
    display = "";
    const topic = l.topic_id ? q.get("SELECT * FROM topics WHERE id = ?", l.topic_id) : null;
    if (topic) {
      toTutor =
        `Begin the session. Topic ${topic.position} of my course: ${topic.title}. ${topic.summary}\n` +
        `Read these sections of my reference material first:\n${topicSectionPaths(topic).map((p) => `- ${p}`).join("\n")}`;
    } else {
      toTutor = l.focus_concept_id
        ? `Begin the session. Focus: ${l.title}.`
        : `Begin the session. I want to learn: ${subject.title}.${subject.goal ? ` My goal: ${subject.goal}` : ""}`;
      // Point the tutor at the parts of the learner's material that cover this.
      const focus = l.focus_concept_id ? q.get("SELECT label, summary FROM concepts WHERE id = ?", l.focus_concept_id) : null;
      const hits = relevantSections(l.subject_id, focus ? `${focus.label} ${focus.summary}` : `${l.title} ${subject.goal}`);
      if (hits.length)
        toTutor += `\n\nSections of my reference material that look relevant (check them before you start):\n${hits.map((p) => `- ${p}`).join("\n")}`;
    }
  }
  if (input.kickoff && attachments.length) display = attachMd;
  else if (attachments.length) {
    display = [display, attachMd].filter(Boolean).join("\n\n");
    toTutor = toTutor || "Here's an image. Help me understand it.";
  }
  toTutor += attachNote;
  if (!toTutor) throw new Error("empty message");
  if (display) {
    const r = q.run("INSERT INTO messages (lesson_id, role, content) VALUES (?, 'user', ?)", lessonId, display);
    onUserMessage({ id: Number(r.lastInsertRowid), role: "user", content: display, xp, graded });
  } else if (graded.length) {
    onUserMessage({ id: null, role: "user", content: "", xp, graded });
  }

  const tutor = tutorFor(lessonId);
  let reply: string;
  try {
    reply = await tutor.send(toTutor, onDelta);
  } catch (e) {
    live.delete(lessonId);
    throw e;
  }
  if (tutor.sessionId) q.run("UPDATE lessons SET session_id = ? WHERE id = ?", tutor.sessionId, lessonId);
  q.run("UPDATE lessons SET updated_at = datetime('now') WHERE id = ?", lessonId);
  const r = q.run("INSERT INTO messages (lesson_id, role, content) VALUES (?, 'assistant', ?)", lessonId, reply);
  applyTutorBlocks(l.subject_id, reply);
  return { id: Number(r.lastInsertRowid), role: "assistant", content: reply, meta: null };
}

export function lessonBusy(lessonId: number) {
  return live.get(lessonId)?.busy ?? false;
}

