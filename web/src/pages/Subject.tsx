import { BookOpen, Check, Clock, FileText, FolderTree, Image as ImageIcon, Play, Printer, Puzzle, RotateCcw, Sparkles, Trash2, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, stream, uploadSource, type Concept, type Source, type Topic } from "../api";
import { Graph, Legend, STATE_LABEL, tone } from "../Graph";
import { RichText } from "../Markdown";
import { go, useQuery } from "../router";
import { TopBar } from "../shell";
import { useApp } from "../widgets";

type Tab = "course" | "map" | "plan" | "concepts" | "sheet" | "lessons" | "reference";

export function Subject({ id }: { id: number }) {
  const { refreshTree, toast } = useApp();
  const query = useQuery();
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const [s, setS] = useState<any>(null);
  const [tab, setTab] = useState<Tab>("map");
  const [sel, setSel] = useState<Concept | null>(null);
  const [err, setErr] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const load = useCallback(() => api(`/subjects/${id}`).then(setS).catch((e) => setErr(e.message)), [id]);
  useEffect(() => {
    load();
  }, [load]);
  // Poll while the map is being built or a reference file is being read and outlined.
  const working = s?.status === "building" || !!s?.sources?.some((x: Source) => x.status === "reading" || x.status === "outlining");
  useEffect(() => {
    if (!working) return;
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, [working, load]);
  // A course outlined from reference files is the natural front page of its subject.
  const hasCourse = !!s?.topics?.length;
  useEffect(() => {
    if (hasCourse) setTab((t) => (t === "map" || t === "reference" ? "course" : t));
  }, [hasCourse]);
  useEffect(() => {
    if (s?.kind === "exam" && s.plan) setTab((t) => (t === "map" ? "plan" : t));
  }, [s?.kind, s?.plan]);
  // Deep link from search / graph: #/subject/3?c=12 selects a concept on the map; ?tab=reference opens a tab.
  useEffect(() => {
    const want = query.get("tab") as Tab | null;
    if (want && s) setTab(want);
    const c = Number(query.get("c"));
    if (c && s) {
      const found = s.concepts.find((x: Concept) => x.id === c);
      if (found) {
        setTab("map");
        setSel(found);
      }
    }
  }, [query, s]);

  const crumbs = [
    ...((s?.domain ?? []) as string[]).map((d: string) => ({ label: d })),
    ...(s && !s.domain?.length ? [{ label: s.kind === "exam" ? "Exam prep" : "Learning" }] : []),
    { label: s?.title ?? "…" },
  ];
  if (err)
    return (
      <>
        <TopBar crumbs={crumbs} />
        <div className="page"><p className="err">{err}</p></div>
      </>
    );
  if (!s) return <TopBar crumbs={crumbs} />;

  const newLesson = async (conceptId?: number) => {
    const r = await api(`/subjects/${id}/lessons`, { json: { conceptId } });
    refreshTree();
    go(`/lesson/${r.lessonId}`);
  };
  const sources: Source[] = s.sources ?? [];
  const topics: Topic[] = s.topics ?? [];
  const nextTopic = topics.find((t) => !t.done);
  const openTopic = async (t: Topic) => {
    const r = await api(`/topics/${t.id}/lesson`, { method: "POST" });
    refreshTree();
    go(`/lesson/${r.lessonId}`);
  };
  const addFiles = async (files: FileList | File[]) => {
    const list = [...files];
    if (!list.length) return;
    setErr("");
    try {
      for (const [i, f] of list.entries()) {
        setUploading(list.length > 1 ? `Adding ${i + 1} of ${list.length}: ${f.name}` : `Adding ${f.name}…`);
        await uploadSource(id, f);
      }
      toast(list.length > 1 ? `${list.length} files added` : "Added to this subject's reference");
    } catch (e: any) {
      toast(`Couldn't add that file: ${e.message}`);
    }
    setUploading("");
    load();
  };
  const counts = s.concepts.reduce((a: any, c: Concept) => ((a[tone(c)] = (a[tone(c)] ?? 0) + 1), a), {});
  const due = s.concepts.filter((c: Concept) => c.due_at && new Date(c.due_at) <= new Date()).length;
  // Prerequisites that live in other subjects appear on this map as faint "ghost" concepts.
  const mine = new Set(s.concepts.map((c: Concept) => c.id));
  const ghostMap = new Map<number, any>();
  const ghostEdges: { from_id: number; to_id: number }[] = [];
  for (const l of s.links ?? []) {
    if (l.kind !== "prerequisite" || mine.has(l.from_id) || !mine.has(l.to_id)) continue;
    ghostMap.set(l.from_id, {
      id: l.from_id,
      key: `ext-${l.from_id}`,
      label: l.from_label,
      summary: `From ${l.from_subject_title}`,
      root: 0,
      state: "new",
      inferred: null,
      mastery: 0,
      due_at: null,
      weight: 1,
      external: { subjectId: l.from_subject, title: l.from_subject_title },
    });
    ghostEdges.push({ from_id: l.from_id, to_id: l.to_id });
  }
  const ghosts = { concepts: [...ghostMap.values()], edges: ghostEdges };
  const remove = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      setTimeout(() => setConfirmDelete(false), 4000);
      return;
    }
    await api(`/subjects/${id}`, { method: "DELETE" });
    refreshTree();
    go("/");
  };
  const tabs: [Tab, string][] = [
    ...(topics.length ? ([["course", `Course ${topics.filter((t) => t.done).length}/${topics.length}`]] as [Tab, string][]) : []),
    ["map", "Map"],
    ...(s.plan ? ([["plan", "Revision plan"]] as [Tab, string][]) : []),
    ["concepts", `Concepts ${s.concepts.length || ""}`],
    ...(s.concepts.length ? ([["sheet", "Cheat sheet"]] as [Tab, string][]) : []),
    ["lessons", `Lessons ${s.lessons.length || ""}`],
    ["reference", `Reference ${sources.length || ""}`],
  ];

  return (
    <>
      <TopBar crumbs={crumbs} />
      <div
        className="scroll drop-host"
        onDragEnter={(e) => {
          if (e.dataTransfer.types.includes("Files")) setDragging(true);
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) e.preventDefault();
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          addFiles(e.dataTransfer.files);
        }}
      >
        {dragging && (
          <div className="drop-veil">
            <div>
              <Upload size={22} />
              <b>Drop to add to {s.title}</b>
              <span>Textbooks, slides, notes, saved web pages. Any size.</span>
            </div>
          </div>
        )}
        <input
          ref={fileInput}
          type="file"
          multiple
          style={{ display: "none" }}
          onChange={(e) => {
            if (e.target.files) addFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <div className="page wide">
          <header className="page-head">
            <ShelfPath s={s} onChange={() => { load(); refreshTree(); }} />
            <h1>{s.title}</h1>
            <div className="subject-meta">
              <span><b>{s.concepts.length}</b> concepts</span>
              {(["known", "taught", "weak"] as const).map((k) =>
                counts[k] ? (
                  <span key={k}>
                    <i className={`dot ${k}`} />
                    <b>{counts[k]}</b> {STATE_LABEL[k].toLowerCase()}
                  </span>
                ) : null,
              )}
              {s.exam_at && (
                <span>
                  <Clock size={13} />
                  Exam {new Date(s.exam_at).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                </span>
              )}
            </div>
            <div className="actions">
              {s.kind === "exam" && s.status === "diagnosing" && (
                <button className="btn" onClick={() => go(`/diagnostic/${id}`)}>
                  <Sparkles size={15} /> Take the diagnostic
                </button>
              )}
              {s.kind === "exam" && s.plan && (
                <button className="btn" onClick={() => go(`/cram/${id}`)}>
                  <Play size={15} /> {s.plan.done.length ? "Continue revising" : "Start revising"}
                </button>
              )}
              {nextTopic && (
                <button className="btn" onClick={() => openTopic(nextTopic)} title={nextTopic.summary}>
                  <Play size={15} /> {nextTopic.lesson_id ? "Continue" : topics.some((t) => t.done) ? "Next" : "Start"}: {nextTopic.title}
                </button>
              )}
              {s.status !== "building" && (
                <button className={`btn${s.kind === "exam" || nextTopic ? " ghost" : ""}`} onClick={() => newLesson()}>
                  <BookOpen size={15} /> {s.lessons.length ? "New lesson" : "Start a lesson"}
                </button>
              )}
              {due > 0 && (
                <button className="btn ghost" onClick={() => go(`/review/${id}`)}>
                  <RotateCcw size={15} /> Review {due} due
                </button>
              )}
              {s.concepts.length >= 3 && (
                <>
                  <button className="btn quiet" onClick={() => go(`/rebuild/${id}`)} title="Order concepts by what they build on">
                    <Puzzle size={15} /> Rebuild the map
                  </button>
                  <button className="btn quiet" onClick={() => go(`/poster/${id}`)} title="A one-page visual summary you can save">
                    <ImageIcon size={15} /> Visual cheat sheet
                  </button>
                </>
              )}
              <button className="btn quiet" disabled={!!uploading} onClick={() => fileInput.current?.click()} title="Add a textbook, slides or notes for the tutor to teach from. You can also drop files anywhere on this page.">
                <Upload size={15} /> {uploading ? "Adding…" : "Add reference"}
              </button>
              <span className="spacer" />
              <button className="linkish danger row" style={{ gap: 6 }} onClick={remove}>
                <Trash2 size={14} />
                {confirmDelete ? "Click again to delete" : "Delete"}
              </button>
            </div>
          </header>

          {uploading && (
            <div className="notice">
              <h3>{uploading}</h3>
              <div className="typing"><i /><i /><i /></div>
            </div>
          )}
          {sources
            .filter((x) => x.status === "reading" || x.status === "outlining")
            .map((x) => (
              <div className="notice" key={x.id}>
                <h3>{x.status === "reading" ? "Reading" : "Outlining"} {x.name}</h3>
                <p>
                  {x.detail || "Working…"}{" "}
                  {x.status === "outlining" &&
                    `${x.sections} sections are already searchable, so you can start a lesson now. The topic list usually takes a minute or two.`}
                </p>
                <div className="typing"><i /><i /><i /></div>
              </div>
            ))}
          {s.status === "building" && (
            <div className="notice">
              <h3>Building your study map</h3>
              <p>{s.status_detail || "Working…"} This usually takes a minute or two.</p>
              <div className="typing"><i /><i /><i /></div>
            </div>
          )}
          {s.status === "error" && (
            <div className="notice">
              <h3>Building the map failed</h3>
              <p className="err">{s.status_detail}</p>
              <div>
                <button className="btn sm ghost" onClick={() => api(`/subjects/${id}/build`, { method: "POST" }).then(load)}>
                  Try again
                </button>
              </div>
            </div>
          )}
          {s.kind === "exam" && s.status === "diagnosing" && (
            <div className="notice">
              <h3>Next, a short diagnostic</h3>
              <p>
                Each answer tells us about several concepts at once. Get an advanced one right and we count what it rests
                on as known. Miss a basic one and we flag what builds on it. About 10 questions maps {s.concepts.length} concepts.
              </p>
            </div>
          )}

          <nav className="tabs" role="tablist">
            {tabs.map(([k, l]) => (
              <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>
                {l}
              </button>
            ))}
          </nav>

          {tab === "course" && <Course topics={topics} sources={sources} onOpen={openTopic} reload={load} />}
          {tab === "reference" && (
            <Reference s={s} sources={sources} topics={topics} reload={load} onAdd={() => fileInput.current?.click()} />
          )}
          {tab === "map" && (
            <div className="stack">
              <div className="map-frame">
                <Graph
                  concepts={[...s.concepts, ...ghosts.concepts]}
                  edges={[...s.edges, ...ghosts.edges]}
                  onSelect={(c: any) => (c.external ? go(`/subject/${c.external.subjectId}?c=${c.id}`) : setSel(c))}
                  selected={sel?.id}
                />
              </div>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <Legend />
                {ghosts.concepts.length > 0 && <span className="legend"><span><i className="dot ghost" />From another subject</span></span>}
              </div>
              {sel && <ConceptPanel c={sel} onTeach={() => newLesson(sel.id)} onClose={() => setSel(null)} />}
              <Connections s={s} />
            </div>
          )}
          {tab === "concepts" && (
            <div className="list">
              {s.concepts.map((c: Concept) => (
                <div key={c.id} className="list-row">
                  <div>
                    <div className="lbl">
                      <i className={`dot ${tone(c)}`} title={STATE_LABEL[tone(c)]} />
                      {c.label}
                      {c.root ? <span className="tiny faint">foundation</span> : null}
                    </div>
                    <div className="sub">{c.summary}</div>
                  </div>
                  <div className="row-actions">
                    <button className="btn sm ghost" onClick={() => newLesson(c.id)}>Teach me</button>
                  </div>
                </div>
              ))}
              {!s.concepts.length && <p className="muted">Concepts appear here once your tutor proposes a plan.</p>}
            </div>
          )}
          {tab === "plan" && s.plan && <PlanView s={s} reload={load} />}
          {tab === "sheet" && <CheatSheet s={s} />}
          {tab === "lessons" && (
            <div className="list">
              {s.lessons.map((l: any) => (
                <a key={l.id} href={`#/lesson/${l.id}`} className="list-row">
                  <span className="lbl"><BookOpen size={14} className="faint" />{l.title}</span>
                  <span className="tiny faint">{new Date(l.updated_at + "Z").toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
                </a>
              ))}
              {!s.lessons.length && <p className="muted">No lessons yet.</p>}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

/** The series of topics outlined from the subject's reference files, in the material's order. */
function Course({ topics, sources, onOpen, reload }: { topics: Topic[]; sources: Source[]; onOpen: (t: Topic) => void; reload: () => void }) {
  const done = topics.filter((t) => t.done).length;
  const next = topics.find((t) => !t.done);
  const name = (id: number) => sources.find((x) => x.id === id)?.name ?? "";
  const toggle = async (t: Topic) => {
    await api(`/topics/${t.id}/done`, { json: { done: !t.done } });
    reload();
  };
  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="row" style={{ gap: 14 }}>
        <div className="course-bar" aria-hidden><i style={{ width: `${(done / topics.length) * 100}%` }} /></div>
        <span className="small muted" style={{ flex: "none" }}>{done} of {topics.length} topics covered</span>
      </div>
      <div className="list">
        {topics.map((t, i) => {
          const prev = topics[i - 1];
          const head = t.unit !== prev?.unit || t.source_id !== prev?.source_id;
          const newSource = t.source_id !== prev?.source_id && sources.length > 1;
          return (
            <div key={t.id}>
              {newSource && <div className="course-source"><FileText size={13} /> {name(t.source_id)}</div>}
              {head && t.unit && <div className="course-unit">{t.unit}</div>}
              <div className={`list-row plan-row topic-row${t.done ? " done" : ""}${t.id === next?.id ? " next" : ""}`}>
                <button
                  className="topic-check"
                  onClick={() => toggle(t)}
                  aria-label={t.done ? `Mark "${t.title}" as not covered` : `Mark "${t.title}" as covered`}
                  title={t.done ? "Covered. Click to undo." : "Mark as covered"}
                >
                  {t.done ? <Check size={13} /> : t.position}
                </button>
                <div>
                  <div className="lbl" style={{ gap: 0 }}>{t.title}</div>
                  <div className="tiny muted" style={{ marginTop: 2 }}>
                    {t.summary}
                    {t.where && <span className="faint"> · {t.where}</span>}
                  </div>
                </div>
                <button className={`btn sm${t.id === next?.id ? "" : " ghost"}`} onClick={() => onOpen(t)}>
                  {t.lesson_id ? (t.done ? "Revisit" : "Continue") : "Start"}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function sizeOf(x: Source) {
  const parts: string[] = [];
  if (x.pages) parts.push(`${x.pages.toLocaleString()} ${x.unit}${x.pages > 1 ? "s" : ""}`);
  const words = x.chars / 6;
  if (x.chars) parts.push(`about ${words >= 1e6 ? `${(words / 1e6).toFixed(1)}M` : `${Math.max(1, Math.round(words / 1000))}k`} words`);
  if (x.sections) parts.push(`${x.sections} sections`);
  return parts.join(" · ");
}

/** Files the tutor teaches from. */
function Reference({ s, sources, topics, reload, onAdd }: { s: any; sources: Source[]; topics: Topic[]; reload: () => void; onAdd: () => void }) {
  const [confirm, setConfirm] = useState(0);
  const remove = async (x: Source) => {
    if (confirm !== x.id) {
      setConfirm(x.id);
      setTimeout(() => setConfirm(0), 4000);
      return;
    }
    await api(`/sources/${x.id}`, { method: "DELETE" });
    reload();
  };
  const retry = async (x: Source) => {
    await api(`/sources/${x.id}/retry`, { method: "POST" });
    reload();
  };
  return (
    <div className="stack" style={{ gap: 20 }}>
      <button className="drop-box" onClick={onAdd}>
        <Upload size={18} />
        <span>
          <b>Drop a file anywhere on this page</b>, or click to choose one.
          <br />
          A whole textbook, lecture slides, notes, a saved web page: PDF, HTML, Word, PowerPoint, EPUB, Markdown or text, any
          size. Files stay on this computer.
        </span>
      </button>
      {sources.length > 0 && (
        <div className="list">
          {sources.map((x) => {
            const outlined = topics.some((t) => t.source_id === x.id);
            const canOutline = x.status === "ready" && x.chars > 0 && !outlined && s.kind !== "exam";
            return (
              <div key={x.id} className="list-row">
                <div>
                  <div className="lbl">
                    <FileText size={14} className="faint" />
                    {x.name}
                    {(x.status === "reading" || x.status === "outlining") && <span className="tiny faint">{x.status === "reading" ? "reading…" : "outlining…"}</span>}
                  </div>
                  <div className="sub" style={{ paddingLeft: 23 }}>
                    {x.status === "error" ? <span className="err">{x.detail}</span> : sizeOf(x) || x.detail}
                    {x.status === "ready" && x.chars > 0 && x.detail && <div className="err">{x.detail}</div>}
                    {x.summary && <div>{x.summary}</div>}
                    {x.status === "ready" && x.chars > 0 && !x.detail && (
                      <div className="faint">
                        {outlined ? `${topics.filter((t) => t.source_id === x.id).length} topics in the course. ` : ""}
                        The tutor, review questions and crash cards draw on it.
                      </div>
                    )}
                    {x.status === "ready" && !x.chars && sizeOf(x) && <div className="faint">{x.detail}</div>}
                  </div>
                </div>
                <div className="row" style={{ gap: 12, flexWrap: "nowrap" }}>
                  {(x.status === "error" || canOutline) && (
                    <button className="btn sm ghost" onClick={() => retry(x)}>{x.status === "error" ? "Try again" : "Outline topics"}</button>
                  )}
                  <button className="linkish danger" onClick={() => remove(x)}>{confirm === x.id ? "Click again to remove" : "Remove"}</button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ConceptPanel({ c, onTeach, onClose }: { c: Concept; onTeach: () => void; onClose: () => void }) {
  const t = tone(c);
  return (
    <div className="drawer">
      <div className="row">
        <h3 style={{ margin: 0, flex: 1 }}>{c.label}</h3>
        <span className="legend"><span><i className={`dot ${t}`} />{STATE_LABEL[t]}</span></span>
        <button className="linkish" onClick={onClose}>Close</button>
      </div>
      <p style={{ color: "var(--text-2)" }}>{c.summary}</p>
      {c.mastery > 0 && <p className="small muted">Chance you'd recall it right now: {Math.round(c.mastery * 100)}%</p>}
      <div>
        <button className="btn sm" onClick={onTeach}>Teach me this</button>
      </div>
    </div>
  );
}

function PlanView({ s, reload }: { s: any; reload: () => void }) {
  const [hours, setHours] = useState(String(s.hours_available ?? ""));
  const plan = s.plan;
  const replan = async () => {
    await api(`/subjects/${s.id}/plan`, { json: { hours: Number(hours) } });
    reload();
  };
  const done = new Set(plan.done);
  return (
    <div className="stack" style={{ gap: 22 }}>
      <div className="row" style={{ alignItems: "flex-end", gap: 16 }}>
        <p className="lede" style={{ flex: 1, minWidth: 260 }}>
          <span style={{ color: "var(--text)" }}>{plan.items.length} concepts in about {Math.round(plan.minutes / 6) / 10} hours.</span>{" "}
          Each comes after the ones it builds on. Weak concepts that many others rest on come first.
        </p>
        <div className="row" style={{ gap: 8 }}>
          <input className="input" style={{ width: 90 }} type="number" min="0.5" step="0.5" value={hours} onChange={(e) => setHours(e.target.value)} aria-label="Hours available" />
          <button className="btn sm ghost" onClick={replan}>Re-plan for {hours || "?"} h</button>
        </div>
      </div>
      <div className="list">
        {plan.items.map((it: any, i: number) => (
          <div key={it.conceptId} className={`list-row plan-row${done.has(it.conceptId) ? " done" : ""}`}>
            <span className="num">{done.has(it.conceptId) ? "✓" : i + 1}</span>
            <div>
              <div className="lbl" style={{ gap: 0 }}>{it.label}</div>
              <div className="tiny muted" style={{ marginTop: 2 }}>{it.reason}</div>
            </div>
            <span className="min">{it.minutes} min</span>
          </div>
        ))}
      </div>
      {plan.skipped.length > 0 && (
        <details className="notice">
          <summary className="small" style={{ cursor: "pointer" }}>
            {plan.skipped.length} concepts left out to fit your time, lowest payoff first
          </summary>
          <ul className="small muted">
            {plan.skipped.map((it: any) => (
              <li key={it.conceptId}>{it.label}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function CheatSheet({ s }: { s: any }) {
  const [text, setText] = useState<string>(s.cheatsheet ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const make = async () => {
    setBusy(true);
    setErr("");
    setText("");
    try {
      await stream(`/subjects/${s.id}/cheatsheet`, (e) => e.type === "delta" && setText((t) => t + e.text), { method: "POST" });
    } catch (e: any) {
      setErr(e.message);
    }
    setBusy(false);
  };
  return (
    <div className="stack" style={{ gap: 22 }}>
      <div className="row no-print">
        <button className="btn sm" disabled={busy} onClick={make}>
          <FileText size={14} /> {busy ? "Writing…" : text ? "Rewrite with my latest progress" : "Write my cheat sheet"}
        </button>
        {text && !busy && (
          <button className="btn sm ghost" onClick={() => window.print()}>
            <Printer size={14} /> Print
          </button>
        )}
        <span className="small faint">One page, in dependency order, with your weak spots flagged.</span>
      </div>
      {err && <p className="err">{err}</p>}
      {text && (
        <article className="msg-ai" style={{ maxWidth: "72ch" }}>
          <RichText text={text} />
        </article>
      )}
    </div>
  );
}

function ShelfPath({ s, onChange }: { s: any; onChange: () => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const path: string[] = s.domain ?? [];
  const save = async () => {
    await api(`/subjects/${s.id}/domain`, { json: { path: value } });
    setEditing(false);
    onChange();
  };
  if (editing)
    return (
      <form className="shelf-edit" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <input className="input" autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder="Mathematics > Linear Algebra" aria-label="Shelf path" />
        <button className="btn sm">Move</button>
        <button type="button" className="btn sm quiet" onClick={() => setEditing(false)}>Cancel</button>
      </form>
    );
  return (
    <div className="shelf-path">
      <FolderTree size={13} />
      {path.length ? path.join(" › ") : "Filing…"}
      <button className="linkish" onClick={() => { setValue(path.join(" > ")); setEditing(true); }}>Move</button>
    </div>
  );
}

const KIND_LABEL: Record<string, string> = { same: "Same idea", prerequisite: "Builds on", related: "Related" };

function Connections({ s }: { s: any }) {
  const links: any[] = s.links ?? [];
  if (!links.length) return null;
  const mine = new Set(s.concepts.map((c: Concept) => c.id));
  const rows = links.map((l) => {
    const localIsFrom = mine.has(l.from_id) && !mine.has(l.to_id);
    const local = localIsFrom ? l.from_label : l.to_label;
    const other = localIsFrom
      ? { id: l.to_id, label: l.to_label, subject: l.to_subject, title: l.to_subject_title }
      : { id: l.from_id, label: l.from_label, subject: l.from_subject, title: l.from_subject_title };
    let relation = KIND_LABEL[l.kind] ?? "Related";
    if (l.kind === "prerequisite") relation = localIsFrom ? "Leads to" : "Builds on";
    return { key: `${l.from_id}-${l.to_id}`, local, other, relation, note: l.note, kind: l.kind };
  });
  return (
    <section className="connections">
      <h3>Connections to your other subjects</h3>
      <div className="list">
        {rows.map((r) => (
          <a key={r.key} className="list-row" href={`#/subject/${r.other.subject}?c=${r.other.id}`}>
            <div>
              <div className="lbl">
                <span className={`conn-kind ${r.kind}`}>{r.relation}</span>
                {r.local}
                <span className="faint">→</span>
                {r.other.label}
              </div>
              <div className="sub">{r.note} <span className="faint">({r.other.title})</span></div>
            </div>
          </a>
        ))}
      </div>
    </section>
  );
}
