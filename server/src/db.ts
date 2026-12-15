import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

export const DATA_DIR = process.env.LEARN_DATA_DIR ?? join(import.meta.dir, "..", "..", "data");
mkdirSync(DATA_DIR, { recursive: true });
export const UPLOAD_DIR = join(DATA_DIR, "uploads");
mkdirSync(UPLOAD_DIR, { recursive: true });

export const db = new Database(join(DATA_DIR, "learn.db"), { create: true });
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");

db.exec(`
CREATE TABLE IF NOT EXISTS subjects (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  goal TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'learn',          -- learn | exam
  exam_at TEXT,                                -- ISO datetime
  hours_available REAL,
  material TEXT NOT NULL DEFAULT '',           -- pasted notes / syllabus
  files TEXT NOT NULL DEFAULT '[]',            -- JSON array of uploaded paths
  status TEXT NOT NULL DEFAULT 'ready',        -- building | diagnosing | ready | error
  status_detail TEXT NOT NULL DEFAULT '',
  plan TEXT,                                   -- JSON cram plan
  cheatsheet TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS concepts (
  id INTEGER PRIMARY KEY,
  subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  label TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  root INTEGER NOT NULL DEFAULT 0,             -- unconditional truth at the base of the graph
  weight INTEGER NOT NULL DEFAULT 2,           -- exam importance 1..3
  state TEXT NOT NULL DEFAULT 'new',           -- new | weak | taught | known
  inferred TEXT,                               -- diagnostic inference: known | weak | null
  card TEXT,                                   -- FSRS card JSON (null until scheduled)
  due_at TEXT,
  crash_card TEXT,                             -- cached cram explainer (markdown)
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(subject_id, key)
);
CREATE TABLE IF NOT EXISTS edges (
  subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  from_id INTEGER NOT NULL REFERENCES concepts(id) ON DELETE CASCADE, -- prerequisite
  to_id INTEGER NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,   -- depends on from
  PRIMARY KEY (from_id, to_id)
);
CREATE TABLE IF NOT EXISTS lessons (
  id INTEGER PRIMARY KEY,
  subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  focus_concept_id INTEGER REFERENCES concepts(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  session_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY,
  lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  role TEXT NOT NULL,                          -- user | assistant
  content TEXT NOT NULL,
  meta TEXT,                                   -- JSON (e.g. quiz answers keyed by block index)
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS questions (
  id INTEGER PRIMARY KEY,
  concept_id INTEGER NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                          -- mcq | short
  body TEXT NOT NULL,                          -- JSON
  times_used INTEGER NOT NULL DEFAULT 0,
  last_used_at TEXT
);
CREATE TABLE IF NOT EXISTS attempts (
  id INTEGER PRIMARY KEY,
  concept_id INTEGER REFERENCES concepts(id) ON DELETE CASCADE,
  source TEXT NOT NULL,                        -- lesson | review | diagnostic | cram
  result TEXT NOT NULL,                        -- correct | partial | wrong | dontknow
  xp INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_concepts_due ON concepts(due_at);
CREATE INDEX IF NOT EXISTS idx_attempts_day ON attempts(created_at);
`);

export type Row = Record<string, any>;

export const q = {
  all: <T = Row>(sql: string, ...p: any[]) => db.query(sql).all(...p) as T[],
  get: <T = Row>(sql: string, ...p: any[]) => (db.query(sql).get(...p) as T | null) ?? undefined,
  run: (sql: string, ...p: any[]) => db.query(sql).run(...p),
};

export function slug(s: string) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60) || "concept";
}

/** Insert or refresh a concept by key; returns its id. */
export function upsertConcept(
  subjectId: number,
  c: { key: string; label?: string; summary?: string; root?: boolean; weight?: number },
): number {
  const key = slug(c.key);
  const existing = q.get<{ id: number }>(
    "SELECT id FROM concepts WHERE subject_id = ? AND key = ?",
    subjectId,
    key,
  );
  if (existing) {
    q.run(
      `UPDATE concepts SET
        label = COALESCE(?, label), summary = COALESCE(?, summary),
        root = COALESCE(?, root), weight = COALESCE(?, weight)
       WHERE id = ?`,
      c.label ?? null,
      c.summary ?? null,
      c.root === undefined ? null : c.root ? 1 : 0,
      c.weight ?? null,
      existing.id,
    );
    return existing.id;
  }
  const r = q.run(
    "INSERT INTO concepts (subject_id, key, label, summary, root, weight) VALUES (?, ?, ?, ?, ?, ?)",
    subjectId,
    key,
    c.label ?? key.replace(/-/g, " "),
    c.summary ?? "",
    c.root ? 1 : 0,
    c.weight ?? 2,
  );
  return Number(r.lastInsertRowid);
}

export function addEdge(subjectId: number, fromKey: string, toKey: string) {
  const ids = [fromKey, toKey].map(
    (k) =>
      q.get<{ id: number }>(
        "SELECT id FROM concepts WHERE subject_id = ? AND key = ?",
        subjectId,
        slug(k),
      )?.id,
  );
  if (ids[0] && ids[1] && ids[0] !== ids[1]) {
    q.run(
      "INSERT OR IGNORE INTO edges (subject_id, from_id, to_id) VALUES (?, ?, ?)",
      subjectId,
      ids[0],
      ids[1],
    );
  }
}

// ── Migrations & settings ───────────────────────────────────────────────────
db.exec(`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
const subjectCols = q.all<{ name: string }>("PRAGMA table_info(subjects)").map((c) => c.name);
if (!subjectCols.includes("poster")) db.exec("ALTER TABLE subjects ADD COLUMN poster TEXT");

export interface Settings {
  visual: boolean; // visual-first teaching
  dailyGoal: number;
  zoom: number; // lesson text size in the desktop app (1 = normal); kept here because the app's port, and so its localStorage, changes every launch
  inputMode: string; // maths typing in answer boxes: plain | symbols | latex | typst
}
const DEFAULTS: Settings = { visual: true, dailyGoal: 100, zoom: 1, inputMode: "symbols" };

export function getSettings(): Settings {
  const out: any = { ...DEFAULTS };
  for (const r of q.all<{ key: string; value: string }>("SELECT key, value FROM settings")) {
    if (r.key in out) out[r.key] = JSON.parse(r.value);
  }
  return out;
}

export function setSettings(patch: Partial<Settings>) {
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in DEFAULTS) || v === undefined) continue;
    q.run("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", k, JSON.stringify(v));
  }
  return getSettings();
}

// Library organisation: a domain path per subject, and concept links across subjects.
if (!subjectCols.includes("domain")) db.exec("ALTER TABLE subjects ADD COLUMN domain TEXT"); // JSON path, e.g. ["Mathematics","Linear Algebra"]
if (!subjectCols.includes("linked_at")) db.exec("ALTER TABLE subjects ADD COLUMN linked_at TEXT");
db.exec(`
CREATE TABLE IF NOT EXISTS cross_links (
  id INTEGER PRIMARY KEY,
  from_id INTEGER NOT NULL REFERENCES concepts(id) ON DELETE CASCADE, -- prerequisite side for kind='prerequisite'
  to_id INTEGER NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                                                  -- same | prerequisite | related
  note TEXT NOT NULL DEFAULT '',
  UNIQUE(from_id, to_id)
);
CREATE INDEX IF NOT EXISTS idx_cross_to ON cross_links(to_id);
`);

// Reference library: large files dropped on a subject, split into section files the tutor can open,
// a full-text index for pulling excerpts, and the series of topics outlined from each file.
export const SOURCE_DIR = join(DATA_DIR, "sources");
mkdirSync(SOURCE_DIR, { recursive: true });
db.exec(`
CREATE TABLE IF NOT EXISTS sources (
  id INTEGER PRIMARY KEY,
  subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,                          -- original file name
  path TEXT NOT NULL,                          -- original file on disk
  dir TEXT NOT NULL DEFAULT '',                -- folder of section files (empty if no text could be extracted)
  status TEXT NOT NULL DEFAULT 'reading',      -- reading | outlining | ready | error
  detail TEXT NOT NULL DEFAULT '',
  pages INTEGER,
  unit TEXT NOT NULL DEFAULT 'page',           -- what "pages" counts: page | slide
  chars INTEGER NOT NULL DEFAULT 0,
  sections TEXT NOT NULL DEFAULT '[]',         -- JSON [{n, file, title, from, to, chars, heads}]
  summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS topics (
  id INTEGER PRIMARY KEY,
  subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  unit TEXT NOT NULL DEFAULT '',               -- chapter / part, in the material's words
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  sections TEXT NOT NULL DEFAULT '[]',         -- JSON section numbers within the source
  done INTEGER NOT NULL DEFAULT 0
);
CREATE VIRTUAL TABLE IF NOT EXISTS source_chunks USING fts5(
  text, title, source_id UNINDEXED, subject_id UNINDEXED, section UNINDEXED, tokenize = 'porter unicode61'
);
`);
const lessonCols = q.all<{ name: string }>("PRAGMA table_info(lessons)").map((c) => c.name);
if (!lessonCols.includes("topic_id")) db.exec("ALTER TABLE lessons ADD COLUMN topic_id INTEGER REFERENCES topics(id) ON DELETE SET NULL");
