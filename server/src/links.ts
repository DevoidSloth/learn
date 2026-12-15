// Organises the library: files each subject under a domain path (Mathematics > Linear Algebra) and
// links concepts across subjects (same idea, prerequisite, related). Runs in the background, one job
// at a time, so it never competes with a live lesson for long.
import { MODELS, runJSON } from "./claude";
import { q, slug } from "./db";
import { CLASSIFY_SCHEMA, CLASSIFY_SYSTEM, LINK_SCHEMA, LINK_SYSTEM } from "./prompts";

type Job = { kind: "classify" | "link"; subjectId: number };
const queue: Job[] = [];
const timers = new Map<string, Timer>();
let running = false;

/** Debounced: many plan updates in a row collapse into one job. */
export function schedule(kind: Job["kind"], subjectId: number, delayMs = 4000) {
  const key = `${kind}:${subjectId}`;
  clearTimeout(timers.get(key));
  timers.set(
    key,
    setTimeout(() => {
      timers.delete(key);
      if (!queue.some((j) => j.kind === kind && j.subjectId === subjectId)) queue.push({ kind, subjectId });
      pump();
    }, delayMs),
  );
}

async function pump() {
  if (running) return;
  running = true;
  while (queue.length) {
    const job = queue.shift()!;
    try {
      if (job.kind === "classify") await classify(job.subjectId);
      else await link(job.subjectId);
    } catch (e) {
      console.error(`library ${job.kind} failed for subject ${job.subjectId}:`, e);
    }
  }
  running = false;
}

export function domainOf(s: { domain?: string | null }): string[] {
  try {
    const p = JSON.parse(s.domain || "[]");
    return Array.isArray(p) ? p : [];
  } catch {
    return [];
  }
}

/** Every existing shelf path, deduplicated, so new subjects reuse names. */
function existingShelves(exceptId?: number) {
  const paths = new Set<string>();
  for (const s of q.all("SELECT id, domain FROM subjects WHERE domain IS NOT NULL")) {
    if (s.id === exceptId) continue;
    const p = domainOf(s);
    for (let i = 1; i <= p.length; i++) paths.add(p.slice(0, i).join(" > "));
  }
  return [...paths].sort();
}

export async function classify(subjectId: number) {
  const s = q.get("SELECT * FROM subjects WHERE id = ?", subjectId);
  if (!s) return;
  const labels = q.all<{ label: string }>("SELECT label FROM concepts WHERE subject_id = ? LIMIT 30", subjectId).map((c) => c.label);
  const shelves = existingShelves(subjectId);
  const r = await runJSON<{ path: string[] }>(
    `Subject: ${s.title}\nGoal: ${s.goal || "(none)"}\nConcepts: ${labels.join(", ") || "(none yet)"}\n\nExisting shelves:\n${
      shelves.map((p) => `- ${p}`).join("\n") || "(none yet)"
    }`,
    CLASSIFY_SCHEMA,
    { system: CLASSIFY_SYSTEM, model: MODELS.fast },
  );
  const path = r.path.map((p) => p.trim()).filter(Boolean).slice(0, 3);
  if (path.length) q.run("UPDATE subjects SET domain = ? WHERE id = ?", JSON.stringify(path), subjectId);
}

/** Score how promising a candidate is for this subject, to keep the prompt small. */
function overlap(a: string, b: string) {
  const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3));
  const A = words(a);
  let n = 0;
  for (const w of words(b)) if (A.has(w)) n++;
  return n;
}

export async function link(subjectId: number) {
  const s = q.get("SELECT * FROM subjects WHERE id = ?", subjectId);
  if (!s) return;
  const mine = q.all("SELECT id, key, label, summary FROM concepts WHERE subject_id = ?", subjectId);
  if (!mine.length) return;
  const myDomain = domainOf(s);
  const others = q.all(
    `SELECT c.id, c.label, c.summary, s.title subject, s.domain FROM concepts c JOIN subjects s ON s.id = c.subject_id
     WHERE c.subject_id != ?`,
    subjectId,
  );
  if (!others.length) {
    q.run("UPDATE subjects SET linked_at = datetime('now') WHERE id = ?", subjectId);
    return;
  }
  // Rank candidates: same field first, then word overlap with this subject's concepts.
  const myText = mine.map((c) => `${c.label} ${c.summary}`).join(" ") + " " + s.title;
  const ranked = others
    .map((o) => {
      const d = domainOf(o);
      const sameField = d[0] && d[0] === myDomain[0] ? 3 : 0;
      const sameArea = d[1] && d[1] === myDomain[1] ? 3 : 0;
      return { o, score: sameField + sameArea + overlap(myText, `${o.label} ${o.summary}`) };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 160)
    .map((x) => x.o);

  const r = await runJSON<{ links: { key: string; candidate: number; kind: string; direction: string; note: string }[] }>(
    `New subject: ${s.title}${myDomain.length ? ` (${myDomain.join(" > ")})` : ""}\nNew concepts:\n${mine
      .map((c) => `- ${c.key}: ${c.label} - ${c.summary}`)
      .join("\n")}\n\nCandidates from other subjects:\n${ranked
      .map((o) => `- [${o.id}] ${o.label} - ${o.summary} (subject: ${o.subject})`)
      .join("\n")}`,
    LINK_SCHEMA,
    { system: LINK_SYSTEM, model: MODELS.gen },
  );

  const byKey = new Map(mine.map((c) => [c.key, c.id]));
  const valid = new Set(ranked.map((o) => o.id));
  // Replace this subject's previous links so re-linking after new concepts stays clean.
  const ids = mine.map((c) => c.id);
  const marks = ids.map(() => "?").join(",");
  q.run(`DELETE FROM cross_links WHERE from_id IN (${marks}) OR to_id IN (${marks})`, ...ids, ...ids);
  for (const l of r.links) {
    const mineId = byKey.get(slug(l.key)) ?? byKey.get(l.key);
    if (!mineId || !valid.has(l.candidate)) continue;
    let from = l.candidate;
    let to = mineId;
    if (l.kind === "prerequisite" && l.direction === "new_first") [from, to] = [mineId, l.candidate];
    if (l.kind !== "prerequisite" && from > to) [from, to] = [to, from]; // undirected: store once
    q.run(
      "INSERT OR REPLACE INTO cross_links (from_id, to_id, kind, note) VALUES (?, ?, ?, ?)",
      from,
      to,
      l.kind === "same" || l.kind === "prerequisite" ? l.kind : "related",
      l.note.slice(0, 200),
    );
  }
  q.run("UPDATE subjects SET linked_at = datetime('now') WHERE id = ?", subjectId);
}

/** Called after a subject's concepts change (plan, graph build). */
export function onConceptsChanged(subjectId: number) {
  const s = q.get("SELECT domain FROM subjects WHERE id = ?", subjectId);
  if (s && !domainOf(s).length) schedule("classify", subjectId, 1000);
  schedule("link", subjectId);
}

/** Organise everything not yet organised (startup), or everything (on request). */
export function organiseAll(force = false) {
  for (const s of q.all("SELECT id, domain, linked_at FROM subjects ORDER BY id")) {
    if (force || !domainOf(s).length) schedule("classify", s.id, 500);
  }
  for (const s of q.all(
    "SELECT s.id, s.linked_at FROM subjects s WHERE (SELECT COUNT(*) FROM concepts c WHERE c.subject_id = s.id) > 0 ORDER BY s.id",
  )) {
    if (force || !s.linked_at) schedule("link", s.id, 2000);
  }
}

export function libraryBusy() {
  return running || queue.length > 0 || timers.size > 0;
}

/** Cross-subject links touching a subject, with the other side's details. */
export function linksFor(subjectId: number) {
  return q.all(
    `SELECT l.kind, l.note, l.from_id, l.to_id,
       a.label from_label, a.subject_id from_subject, sa.title from_subject_title,
       b.label to_label, b.subject_id to_subject, sb.title to_subject_title
     FROM cross_links l
     JOIN concepts a ON a.id = l.from_id JOIN subjects sa ON sa.id = a.subject_id
     JOIN concepts b ON b.id = l.to_id JOIN subjects sb ON sb.id = b.subject_id
     WHERE a.subject_id = ? OR b.subject_id = ?`,
    subjectId,
    subjectId,
  );
}
