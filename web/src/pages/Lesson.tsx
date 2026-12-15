import { ArrowRight, ArrowUp, CheckCircle2, Map as MapIcon, Paperclip, RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, stream, uploadSource, type Concept } from "../api";
import { go } from "../router";
import { DagMap, Graph, Legend, tone } from "../Graph";
import { CodeExercise } from "../CodeExercise";
import { Figure, type FigureKind } from "../figures";
import { RichText } from "../Markdown";
import { MathPreview, MathText, ModeButton, toSend, useMathTyping } from "../MathInput";
import { TopBar } from "../shell";
import { parseTutorJson } from "../looseJson";
import { slug } from "../slug";
import { AskBlock, MarkBlock, OrderBlock, QuizBlock, useApp, WriteBlock, type BlockAnswer } from "../widgets";

interface Msg {
  id: number | null;
  role: "user" | "assistant";
  content: string;
  meta?: { answers?: Record<number, BlockAnswer> } | null;
}

// Must match the server's parseBlocks() indexing exactly.
const BLOCK_TYPES = "quiz|ask|plan|landed|mermaid|order|svg|plot|timeline|interactive|animation|trace|code|write|mark";
// The closing fence must sit on a line of its own: a question may quote code in its JSON ("```java\n…"),
// and those fences are mid-line, so they must not end the block. Keep in step with parseBlocks on the server.
const CLOSE = "(?<=\\n)[ \\t]*```(?=[ \\t]*(?:\\n|$))";
const BLOCK_RE = new RegExp("```(" + BLOCK_TYPES + ")[^\\n]*\\n([\\s\\S]*?)" + CLOSE, "g");
const RAW_TYPES = new Set(["mermaid", "svg", "interactive", "animation", "trace"]);
const FIGURE_TYPES = new Set(["mermaid", "svg", "plot", "timeline", "interactive", "animation", "trace"]);

/** Code exercises hold source code, where "\n" must stay a newline: try strict JSON before the LaTeX-tolerant reader. */
function parseCodeJson(text: string) {
  try {
    return JSON.parse(text);
  } catch {
    return parseTutorJson(text);
  }
}

type Seg = { kind: "text"; text: string } | { kind: "block"; type: string; raw: string; data: any; index: number };

function segments(content: string): Seg[] {
  const out: Seg[] = [];
  let last = 0;
  let index = 0;
  for (const m of content.matchAll(BLOCK_RE)) {
    if (m.index! > last) out.push({ kind: "text", text: content.slice(last, m.index) });
    let data: any = null;
    if (!RAW_TYPES.has(m[1])) data = m[1] === "code" ? parseCodeJson(m[2]) : parseTutorJson(m[2]);
    out.push({ kind: "block", type: m[1], raw: m[2], data, index: index++ });
    last = m.index! + m[0].length;
  }
  if (last < content.length) out.push({ kind: "text", text: content.slice(last) });
  return out;
}

/** While streaming, hide a widget block that has started but not finished. */
function hidePartial(text: string) {
  const open = text.search(new RegExp("```(" + BLOCK_TYPES + ")[^\\n]*\\n(?![\\s\\S]*?" + CLOSE + ")"));
  return open >= 0 ? text.slice(0, open) : text;
}

const interactive = (s: Seg): s is Extract<Seg, { kind: "block" }> =>
  s.kind === "block" && (s.type === "quiz" || s.type === "ask" || s.type === "order" || s.type === "code" || s.type === "write") && !!s.data;

export function Lesson({ id }: { id: number }) {
  const { setStats, toast, refreshTree } = useApp();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [lesson, setLesson] = useState<any>(null);
  const [subject, setSubject] = useState<any>(null);
  const [topic, setTopic] = useState<any>(null);
  const [graph, setGraph] = useState<{ concepts: Concept[]; edges: any[] }>({ concepts: [], edges: [] });
  const [draft, setDraft] = useState("");
  const [live, setLive] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [local, setLocal] = useState<Record<string, BlockAnswer>>({});
  const [attachments, setAttachments] = useState<{ name: string; url: string; image: boolean }[]>([]);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const sentRef = useRef(new Set<string>());
  const bottom = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const started = useRef(false);
  const typing = useMathTyping(setDraft);

  const refreshGraph = useCallback((subjectId: number) => {
    api(`/subjects/${subjectId}`).then((d) => setGraph({ concepts: d.concepts, edges: d.edges }));
  }, []);

  const send = useCallback(
    async (body: { text?: string; answers?: any[]; kickoff?: boolean; attachments?: string[] }) => {
      setErr("");
      setLive("");
      try {
        await stream(
          `/lessons/${id}/message`,
          (e) => {
            if (e.type === "delta") setLive((t) => (t ?? "") + e.text);
            else if (e.type === "user") {
              if (e.message.content) setMsgs((m) => [...m, e.message]);
              if (e.message.xp) toast(`+${e.message.xp} XP`);
            } else if (e.type === "done") {
              setMsgs((m) => [...m, e.message]);
              setLive(null);
              setStats(e.stats);
              for (const s of segments(e.message.content)) {
                if (s.kind === "block" && s.type === "landed") toast("Concept locked in", true);
                if (s.kind === "block" && s.type === "plan") refreshTree();
              }
            }
          },
          { json: body },
        );
      } catch (e: any) {
        setErr(e.message);
        setLive(null);
      }
    },
    [id, setStats, toast, refreshTree],
  );

  useEffect(() => {
    api(`/lessons/${id}`)
      .then((d) => {
        setMsgs(d.messages);
        setLesson(d.lesson);
        setSubject(d.subject);
        setTopic(d.topic);
        refreshGraph(d.subject.id);
        if (!d.messages.length && !started.current) {
          started.current = true;
          send({ kickoff: true });
        }
      })
      .catch((e) => setErr(e.message));
  }, [id, send, refreshGraph]);

  useEffect(() => {
    if (live === null && subject) refreshGraph(subject.id);
  }, [msgs.length, live, subject, refreshGraph]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [msgs.length, live === null]);

  const lastAi = [...msgs].reverse().find((m) => m.role === "assistant");
  const pendingBlocks = lastAi ? segments(lastAi.content).filter(interactive) : [];
  const answerFor = (m: Msg, idx: number) => m.meta?.answers?.[idx] ?? local[`${m.id}:${idx}`];
  // Keyboard focus goes to the first unanswered widget in the latest message.
  const activeKey =
    live === null && lastAi
      ? pendingBlocks.find((b) => !answerFor(lastAi, b.index)) && `${lastAi.id}:${pendingBlocks.find((b) => !answerFor(lastAi, b.index))!.index}`
      : null;

  // When every widget in the latest tutor message is answered, send them all.
  useEffect(() => {
    if (!lastAi?.id || live !== null || !pendingBlocks.length) return;
    const key = String(lastAi.id);
    if (sentRef.current.has(key)) return;
    if (pendingBlocks.some((b) => lastAi.meta?.answers?.[b.index])) return;
    if (!pendingBlocks.every((b) => local[`${lastAi.id}:${b.index}`])) return;
    sentRef.current.add(key);
    const answers = pendingBlocks.map((b) => ({ messageId: lastAi.id, block: b.index, ...local[`${lastAi.id}:${b.index}`] }));
    const t = setTimeout(() => send({ answers }), 900);
    return () => clearTimeout(t);
  }, [local, lastAi, live, pendingBlocks, send]);

  const attach = async (files: FileList | File[]) => {
    // Images and short PDFs are shown to the tutor directly. Anything bigger or in another format joins
    // the subject's reference library, where it is split up and made searchable.
    const direct = (f: File) =>
      /^image\//.test(f.type) || /\.(png|jpe?g|webp|gif)$/i.test(f.name) || (/\.pdf$/i.test(f.name) && f.size < 4_000_000);
    const list = [...files].filter(direct);
    const big = [...files].filter((f) => !direct(f));
    if (!list.length && !big.length) return;
    setUploading(true);
    try {
      for (const f of big) {
        if (!subject) break;
        await uploadSource(subject.id, f);
        toast(`${f.name} added to this subject's reference. The tutor can use it once it has been read.`);
      }
      if (!list.length) {
        setUploading(false);
        return;
      }
      const form = new FormData();
      for (const f of list) form.append("files", f, f.name || "pasted.png");
      const r = await fetch("/api/attach", { method: "POST", body: form }).then((x) => x.json());
      setAttachments((a) => [
        ...a,
        ...r.names.map((n: string) => ({ name: n, url: `/api/uploads/${n}`, image: !/\.pdf$/i.test(n) })),
      ]);
    } catch (e: any) {
      setErr(`Couldn't attach that file: ${e.message}`);
    }
    setUploading(false);
    input.current?.focus();
  };

  const submitText = () => {
    const text = toSend(draft.trim(), typing.mode);
    if ((!text && !attachments.length) || live !== null || uploading) return;
    setDraft("");
    const names = attachments.map((a) => a.name);
    setAttachments([]);
    const answers = lastAi
      ? pendingBlocks
          .filter((b) => local[`${lastAi.id}:${b.index}`] && !lastAi.meta?.answers?.[b.index])
          .map((b) => ({ messageId: lastAi.id, block: b.index, ...local[`${lastAi.id}:${b.index}`] }))
      : [];
    if (lastAi?.id) sentRef.current.add(String(lastAi.id));
    send({ text, answers, attachments: names });
  };

  // Plan nodes from the latest plan block drive the outline in the right pane.
  const latestPlan = [...msgs]
    .reverse()
    .flatMap((m) => (m.role === "assistant" ? segments(m.content) : []))
    .find((s) => s.kind === "block" && s.type === "plan" && s.data) as Extract<Seg, { kind: "block" }> | undefined;

  const renderAi = (m: Msg, text: string, isLive: boolean) => {
    const segs = segments(text);
    return (
    <div className="msg-ai" key={m.id ?? "live"}>
      {segs.map((s, i) => {
        if (s.kind === "text") return <RichText key={i} text={s.text} />;
        if (FIGURE_TYPES.has(s.type)) {
          const prev = segs[i - 1];
          const raw = RAW_TYPES.has(s.type) ? s.raw : s.data ? s.raw : null;
          if (raw == null) return null;
          return (
            <Figure
              key={`${i}-${raw.length}`}
              spec={{ kind: s.type as FigureKind, source: raw }}
              check={
                isLive || m.id == null
                  ? undefined
                  : {
                      key: `${m.id}:${s.index}`,
                      body: { messageId: m.id, block: s.index },
                      context: prev && prev.kind === "text" ? prev.text : "",
                      done: (m.meta as any)?.figures?.[s.index] ?? null,
                      onResult: (res) => {
                        if (!res.content) return;
                        setMsgs((ms) => ms.map((x) => (x.id === m.id ? { ...x, content: res.content, meta: res.meta } : x)));
                      },
                    }
              }
            />
          );
        }
        if (!s.data) return null;
        const k = `${m.id}:${s.index}`;
        const setAns = (a: BlockAnswer) => setLocal((l) => ({ ...l, [k]: a }));
        if (s.type === "quiz")
          return <QuizBlock key={i} data={s.data} seed={k} answered={isLive ? undefined : answerFor(m, s.index)} onAnswer={setAns} active={!isLive && activeKey === k} />;
        if (s.type === "ask")
          return <AskBlock key={i} data={s.data} answered={isLive ? undefined : answerFor(m, s.index)} onAnswer={setAns} active={!isLive && activeKey === k} />;
        if (s.type === "order")
          return <OrderBlock key={i} data={s.data} seed={k} answered={isLive ? undefined : answerFor(m, s.index)} onAnswer={setAns} active={!isLive && activeKey === k} />;
        if (s.type === "code") return <CodeExercise key={i} data={s.data} answered={isLive ? undefined : answerFor(m, s.index)} onAnswer={setAns} />;
        if (s.type === "write")
          return <WriteBlock key={i} data={s.data} answered={isLive ? undefined : answerFor(m, s.index)} onAnswer={setAns} active={!isLive && activeKey === k} />;
        if (s.type === "mark") return <MarkBlock key={i} data={s.data} />;
        if (s.type === "plan") return <PlanCard key={i} plan={s.data} known={graph.concepts} />;
        if (s.type === "landed") {
          const c = graph.concepts.find((x) => x.key === slug(s.data.concept));
          return (
            <div key={i}>
              <span className="landed">
                <CheckCircle2 size={14} />
                Locked in: {c?.label ?? s.data.concept.replace(/-/g, " ")}
              </span>
            </div>
          );
        }
        return null;
      })}
    </div>
    );
  };

  return (
    <>
      <TopBar
        crumbs={[
          ...((subject?.domain ?? []) as string[]).map((d) => ({ label: d })),
          ...(subject ? [{ label: subject.title, href: `#/subject/${subject.id}` }] : []),
          { label: lesson?.title && lesson.title !== subject?.title ? lesson.title : "Lesson" },
        ]}
      />
      <div className="lesson">
        <div className="lesson-main">
          <div className="scroll">
            <div className="thread">
              <header className="thread-head">
                <h1>{lesson?.title ?? ""}</h1>
                {subject && lesson?.title !== subject.title && (
                  <p className="lede">
                    {topic ? `Topic ${topic.position} of ${topic.total} in ` : "Part of "}
                    {subject.title}
                    {topic?.where ? ` · ${topic.where}` : ""}
                  </p>
                )}
              </header>
              {msgs.map((m) =>
                m.role === "user" ? (
                  <UserMessage key={m.id ?? Math.random()} content={m.content} />
                ) : (
                  renderAi(m, m.content, false)
                ),
              )}
              {live !== null &&
                (live ? (
                  renderAi({ id: null, role: "assistant", content: live }, hidePartial(live), true)
                ) : (
                  <div className="typing" aria-label="Tutor is thinking">
                    <i />
                    <i />
                    <i />
                  </div>
                ))}
              {err && (
                <div className="notice">
                  <p className="err">{err}</p>
                  <div>
                    <button className="btn sm ghost" onClick={() => send({ text: "Please continue." })}>
                      <RotateCcw size={14} /> Retry
                    </button>
                  </div>
                </div>
              )}
              <div ref={bottom} />
            </div>
          </div>
          <div className="composer">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                submitText();
              }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (e.dataTransfer.files.length) attach(e.dataTransfer.files);
              }}
            >
              {(attachments.length > 0 || uploading) && (
                <div className="attach-row">
                  {attachments.map((a) => (
                    <span key={a.name} className="attach-chip">
                      {a.image ? <img src={a.url} alt="" /> : <Paperclip size={14} />}
                      <button type="button" className="icon-btn" aria-label="Remove attachment" onClick={() => setAttachments((x) => x.filter((y) => y.name !== a.name))}>
                        <X size={12} />
                      </button>
                    </span>
                  ))}
                  {uploading && <span className="tiny faint">Attaching…</span>}
                </div>
              )}
              <MathPreview text={draft} />
              <button type="button" className="icon-btn attach-btn" onClick={() => fileInput.current?.click()} aria-label="Attach a file" title="Attach an image, or add a document to this subject's reference">
                <Paperclip size={16} />
              </button>
              <input
                ref={fileInput}
                type="file"
                multiple
                style={{ display: "none" }}
                onChange={(e) => {
                  if (e.target.files) attach(e.target.files);
                  e.target.value = "";
                }}
              />
              <textarea
                onPaste={(e) => {
                  const files = [...e.clipboardData.files];
                  if (files.length) {
                    e.preventDefault();
                    attach(files);
                  }
                }}
                ref={input}
                rows={1}
                aria-label="Message the tutor"
                placeholder={live !== null ? "Tutor is writing…" : "Ask anything, or say what isn't clicking"}
                value={draft}
                onChange={(e) => {
                  typing.onChange(e);
                  e.target.style.height = "auto";
                  e.target.style.height = `${e.target.scrollHeight}px`;
                }}
                onKeyDown={(e) => {
                  if (typing.onKeyDown(e)) return;
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    submitText();
                  }
                }}
              />
              <ModeButton up />
              <button className="btn" style={{ width: 34, padding: 0 }} disabled={live !== null || uploading || (!draft.trim() && !attachments.length)} aria-label="Send">
                <ArrowUp size={16} />
              </button>
            </form>
            <div className="hint">Try "show me a diagram", "step through the code", "let me try writing it", "too easy" or "slow down". Paste or drop an image to ask about it, or drop a document to study from it.</div>
          </div>
        </div>
        <aside className="right" aria-label="Lesson map">
          {topic && (
            <section>
              <h4>Course</h4>
              <p className="small muted" style={{ margin: "0 0 10px" }}>
                Topic {topic.position} of {topic.total}
                {topic.next ? `. Next: ${topic.next.title}` : ". This is the last one."}
              </p>
              <button
                className="btn sm ghost"
                disabled={live !== null}
                onClick={async () => {
                  await api(`/topics/${topic.id}/done`, { json: { done: true } });
                  if (!topic.next) return go(`/subject/${subject.id}`);
                  const r = await api(`/topics/${topic.next.id}/lesson`, { method: "POST" });
                  refreshTree();
                  go(`/lesson/${r.lessonId}`);
                }}
              >
                {topic.next ? "Covered, next topic" : "Covered, back to course"} <ArrowRight size={13} />
              </button>
            </section>
          )}
          <section>
            <h4>Map</h4>
            <Graph concepts={graph.concepts} edges={graph.edges} small />
          </section>
          {latestPlan && (
            <section>
              <h4>Plan</h4>
              <div className="outline">
                {(latestPlan.data.nodes ?? []).map((n: any) => {
                  const c = graph.concepts.find((x) => x.key === slug(n.key));
                  const t = c ? tone(c) : "new";
                  return (
                    <a key={n.key} href={c ? `#/subject/${subject?.id}?c=${c.id}` : undefined}>
                      <i className={`dot ${t}`} />
                      {n.label}
                    </a>
                  );
                })}
              </div>
            </section>
          )}
          <Legend />
        </aside>
      </div>
    </>
  );
}

function PlanCard({ plan, known }: { plan: any; known: Concept[] }) {
  const nodes: any[] = plan.nodes ?? [];
  const ids = new Map(nodes.map((n, i) => [slug(n.key), i + 1]));
  const concepts = nodes.map((n, i) => {
    const k = known.find((c) => c.key === slug(n.key));
    return { id: i + 1, label: n.label, root: n.root ? 1 : 0, state: k?.state ?? "new", inferred: k?.inferred ?? null };
  });
  const edges = (plan.edges ?? [])
    .map(([a, b]: string[]) => ({ from_id: ids.get(slug(a))!, to_id: ids.get(slug(b))! }))
    .filter((e: any) => e.from_id && e.to_id);
  return (
    <div className="plan-block">
      <h3>
        <MapIcon size={16} className="muted" /> The plan
      </h3>
      <RichText text={plan.summary ?? ""} />
      <DagMap concepts={concepts as any} edges={edges} fit maxHeight={440} animate />
      <p className="tiny faint" style={{ margin: "12px 0 0" }}>Foundations sit at the top. We'll build downward from there.</p>
    </div>
  );
}

/** User bubble: plain text, with attached images shown inline. */
function UserMessage({ content }: { content: string }) {
  const parts = content.split(/\n?(!\[[^\]]*\]\(\/api\/uploads\/[\w.\-]+\))\n?/);
  return (
    <div className="msg-user">
      {parts.map((p, i) => {
        const m = p.match(/^!\[[^\]]*\]\((\/api\/uploads\/[\w.\-]+)\)$/);
        if (m) return <img key={i} className="msg-img" src={m[1]} alt="Attached image" />;
        return p ? <MathText key={i} text={p} /> : null;
      })}
    </div>
  );
}
