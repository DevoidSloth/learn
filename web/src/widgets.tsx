import { ArrowDown, ArrowUp, Check, GripVertical, HelpCircle, Sparkles, X, Zap } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, stream, type PublicQuestion, type Stats } from "./api";
import { Figure, toSpec, type CheckTarget } from "./figures";
import { Markdown, RichText } from "./Markdown";
import { MathTextarea, MathText, toSend, useInputMode } from "./MathInput";

/** An option is text, or a figure object ({"plot":{…}} etc.). */
function OptionContent({ o }: { o: any }) {
  const spec = typeof o === "string" ? null : toSpec(o);
  if (spec) return <Figure spec={spec} />;
  return <Markdown text={String(o)} />;
}
const hasFigureOptions = (opts: any[]) => opts.some((o) => typeof o !== "string");

// ── App-wide state: stats, toasts, sidebar refresh, command palette ────────
interface Toast {
  id: number;
  text: string;
  big?: boolean;
}
interface AppCtx {
  stats: Stats | null;
  setStats: (s: Stats) => void;
  toast: (text: string, big?: boolean) => void;
  treeVersion: number;
  refreshTree: () => void;
  paletteOpen: boolean;
  setPaletteOpen: (v: boolean) => void;
}
const Ctx = createContext<AppCtx>(null as unknown as AppCtx);

export function AppState({ children }: { children: ReactNode }) {
  const [stats, setStatsRaw] = useState<Stats | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [treeVersion, setTreeVersion] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const toast = useCallback((text: string, big = false) => {
    const id = Math.random();
    setToasts((t) => [...t, { id, text, big }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 2700);
  }, []);
  const setStats = useCallback(
    (s: Stats) => {
      setStatsRaw((prev) => {
        if (prev) {
          if (s.level > prev.level) toast(`Level ${s.level} reached`, true);
          if (prev.xpToday < s.dailyGoal && s.xpToday >= s.dailyGoal) toast("Daily goal reached", true);
        }
        return s;
      });
    },
    [toast],
  );
  const refreshTree = useCallback(() => setTreeVersion((v) => v + 1), []);
  return (
    <Ctx.Provider value={{ stats, setStats, toast, treeVersion, refreshTree, paletteOpen, setPaletteOpen }}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast${t.big ? " big" : ""}`}>
            {t.big ? <Sparkles size={15} /> : <Zap size={14} />}
            {t.text}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
export const useApp = () => useContext(Ctx);

const isTyping = (e: KeyboardEvent) => {
  const el = e.target as HTMLElement;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable;
};

/** Number keys pick options, Enter confirms. Only the active card listens. */
function useCardKeys(
  active: boolean,
  handlers: { pick?: (i: number) => void; enter?: () => void; dontKnow?: () => void },
) {
  const h = useRef(handlers);
  h.current = handlers;
  useEffect(() => {
    if (!active) return;
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Enter" && !e.shiftKey && (!isTyping(e) || (e.target as HTMLElement).dataset.cardInput)) {
        if (h.current.enter) {
          e.preventDefault();
          h.current.enter();
        }
        return;
      }
      if (isTyping(e)) return;
      if (/^[1-9]$/.test(e.key) && h.current.pick) h.current.pick(Number(e.key) - 1);
      else if (e.key === "0" && h.current.dontKnow) h.current.dontKnow();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [active]);
}

const L = (i: number) => String(i + 1);

function KeyHint({ count, enterLabel }: { count: number; enterLabel: string }) {
  if (!count) return null;
  return (
    <span className="keys">
      <kbd>1</kbd>–<kbd>{Math.min(count, 9)}</kbd> choose
      <span style={{ width: 6 }} />
      <kbd>↵</kbd> {enterLabel}
    </span>
  );
}

// ── Lesson quiz block (tutor-authored; graded client-side) ─────────────────
export interface QuizData {
  concept?: string;
  question: string;
  options: any[];
  correct: number[];
  explanation?: string;
  figure?: any;
}
export interface BlockAnswer {
  choice: number[]; // ORIGINAL option indices
  dontKnow?: boolean;
  note?: string;
  other?: string;
  result?: string;
  order?: number[];
  text?: string; // write blocks
  // code exercises
  code?: string;
  passed?: number;
  total?: number;
  failures?: string[];
}

/** Deterministic shuffle so a block renders the same way every time. */
function seededOrder(n: number, seed: string) {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0;
    const j = h % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

export function QuizBlock({
  data,
  seed,
  answered,
  onAnswer,
  active = false,
}: {
  data: QuizData;
  seed: string;
  answered?: BlockAnswer;
  onAnswer: (a: BlockAnswer) => void;
  active?: boolean;
}) {
  const order = useMemo(() => seededOrder(data.options.length, seed + data.question), [data, seed]);
  const multi = data.correct.length > 1;
  const [sel, setSel] = useState<number[]>([]);
  const [note, setNote] = useState("");
  const done = answered;
  const chosen = done?.choice ?? sel;
  const result =
    done &&
    (done.dontKnow ? "dontknow" : [...done.choice].sort().join() === [...data.correct].sort().join() ? "correct" : "wrong");

  const toggle = (orig: number) => {
    if (done) return;
    setSel((s) => (multi ? (s.includes(orig) ? s.filter((x) => x !== orig) : [...s, orig]) : [orig]));
  };
  const submit = () => sel.length && onAnswer({ choice: sel, note: note || undefined });
  useCardKeys(active && !done, {
    pick: (pos) => pos < order.length && toggle(order[pos]),
    enter: submit,
    dontKnow: () => onAnswer({ choice: [], dontKnow: true, note: note || undefined }),
  });

  return (
    <div className="qw">
      <div className="q">
        <Markdown text={data.question} />
        {multi && <span className="qw-multi">Select all that apply.</span>}
      </div>
      {toSpec(data.figure) && <Figure spec={toSpec(data.figure)!} />}
      <div className={`opts${hasFigureOptions(data.options) ? " figs" : ""}`}>
        {order.map((orig, pos) => {
          let cls = "opt";
          if (done) {
            if (data.correct.includes(orig)) cls += " right";
            else if (chosen.includes(orig)) cls += " wrong";
          } else if (sel.includes(orig)) cls += " sel";
          return (
            <button key={orig} className={cls} disabled={!!done} onClick={() => toggle(orig)}>
              <span className="key">{L(pos)}</span>
              <OptionContent o={data.options[orig]} />
            </button>
          );
        })}
      </div>
      {!done ? (
        <>
          <input
            className="input"
            data-card-input="1"
            placeholder="Optional: why you chose it, or what's confusing"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="qw-actions">
            <button className="btn sm" disabled={!sel.length} onClick={submit}>
              Check
            </button>
            <button className="btn sm quiet" onClick={() => onAnswer({ choice: [], dontKnow: true, note: note || undefined })}>
              I don't know
            </button>
            {active && <KeyHint count={order.length} enterLabel="check" />}
          </div>
        </>
      ) : (
        <>
          <Verdict result={result as string} />
          {data.explanation && (
            <div className="explain">
              <Markdown text={data.explanation} />
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Verdict({ result }: { result: string }) {
  const map: Record<string, [ReactNode, string]> = {
    correct: [<Check size={16} />, "Correct"],
    partial: [<HelpCircle size={16} />, "Partly right"],
    wrong: [<X size={16} />, "Not quite"],
    dontknow: [<HelpCircle size={16} />, "Here's the answer"],
  };
  const [icon, text] = map[result] ?? map.wrong;
  return (
    <div className={`verdict ${result}`}>
      {icon}
      {text}
    </div>
  );
}

export interface AskData {
  question: string;
  options: string[];
  multi?: boolean;
}
export function AskBlock({
  data,
  answered,
  onAnswer,
  active = false,
}: {
  data: AskData;
  answered?: BlockAnswer;
  onAnswer: (a: BlockAnswer) => void;
  active?: boolean;
}) {
  const [sel, setSel] = useState<number[]>([]);
  const [other, setOther] = useState("");
  const done = answered;
  const chosen = done?.choice ?? sel;
  const toggle = (i: number) =>
    !done && setSel((s) => (data.multi ? (s.includes(i) ? s.filter((x) => x !== i) : [...s, i]) : [i]));
  const submit = () => (sel.length || other.trim()) && onAnswer({ choice: sel, other: other.trim() || undefined });
  useCardKeys(active && !done, { pick: (i) => i < data.options.length && toggle(i), enter: submit });
  return (
    <div className="qw ask">
      <div className="q">
        <Markdown text={data.question} />
        {data.multi && <span className="qw-multi">Pick any that apply.</span>}
      </div>
      <div className="opts">
        {data.options.map((o, i) => (
          <button key={i} className={`opt${chosen.includes(i) ? " sel" : ""}`} disabled={!!done} onClick={() => toggle(i)}>
            <span className="key">{L(i)}</span>
            <Markdown text={o} />
          </button>
        ))}
      </div>
      {done ? (
        done.other && <p className="small muted" style={{ marginBottom: 0 }}>You wrote: {done.other}</p>
      ) : (
        <>
          <input
            className="input"
            data-card-input="1"
            placeholder="Or answer in your own words"
            value={other}
            onChange={(e) => setOther(e.target.value)}
          />
          <div className="qw-actions">
            <button className="btn sm" disabled={!sel.length && !other.trim()} onClick={submit}>
              Send
            </button>
            {active && <KeyHint count={data.options.length} enterLabel="send" />}
          </div>
        </>
      )}
    </div>
  );
}

// ── Free response (marked by the tutor in its next turn) ───────────────────
export interface WriteData {
  concept?: string;
  prompt: string;
  placeholder?: string;
  figure?: any;
}
export function WriteBlock({
  data,
  answered,
  onAnswer,
  active = false,
}: {
  data: WriteData;
  answered?: BlockAnswer;
  onAnswer: (a: BlockAnswer) => void;
  active?: boolean;
}) {
  const [text, setText] = useState("");
  const mode = useInputMode();
  const done = answered;
  const submit = () => text.trim() && onAnswer({ choice: [], text: toSend(text.trim(), mode) });
  const dontKnow = () => onAnswer({ choice: [], text: "", dontKnow: true });
  useCardKeys(active && !done, { dontKnow });
  return (
    <div className="qw">
      <div className="q">
        <Markdown text={data.prompt} />
      </div>
      {toSpec(data.figure) && <Figure spec={toSpec(data.figure)!} />}
      {!done ? (
        <>
          <MathTextarea
            className="input write-input"
            aria-label="Your answer"
            placeholder={data.placeholder || "Write your answer in your own words"}
            value={text}
            onValue={setText}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <div className="qw-actions">
            <button className="btn sm" disabled={!text.trim()} onClick={submit}>
              Submit
            </button>
            <button className="btn sm quiet" onClick={dontKnow}>
              I don't know
            </button>
            <span className="keys">
              <kbd>⌘</kbd>
              <kbd>↵</kbd> submit
            </span>
          </div>
        </>
      ) : done.dontKnow ? (
        <Verdict result="dontknow" />
      ) : (
        <div className="write-answer"><MathText text={done.text ?? ""} /></div>
      )}
    </div>
  );
}

/** The tutor's verdict on a written answer. */
export function MarkBlock({ data }: { data: { result?: string; note?: string } }) {
  if (!["correct", "partial", "wrong"].includes(data.result ?? "")) return null;
  return (
    <div className="mark">
      <Verdict result={data.result!} />
      {data.note && <Markdown text={data.note} />}
    </div>
  );
}

// ── Ordering ───────────────────────────────────────────────────────────────
/** Drag (or use the arrows / Alt+↑↓) to reorder. `order` holds indices into `items`. */
export function OrderList({
  items,
  order,
  onChange,
  disabled,
  marks,
}: {
  items: string[];
  order: number[];
  onChange: (o: number[]) => void;
  disabled?: boolean;
  marks?: ("right" | "wrong")[]; // per position, after grading
}) {
  const [drag, setDrag] = useState<number | null>(null);
  const move = (from: number, to: number) => {
    if (to < 0 || to >= order.length || from === to) return;
    const next = [...order];
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x);
    onChange(next);
  };
  return (
    <ol className="order-list">
      {order.map((idx, pos) => (
        <li
          key={idx}
          className={`order-item${drag === pos ? " dragging" : ""}${marks ? ` ${marks[pos]}` : ""}`}
          draggable={!disabled}
          onDragStart={(e) => {
            setDrag(pos);
            e.dataTransfer.effectAllowed = "move";
          }}
          onDragOver={(e) => {
            e.preventDefault();
            if (drag !== null && drag !== pos) {
              move(drag, pos);
              setDrag(pos);
            }
          }}
          onDragEnd={() => setDrag(null)}
          tabIndex={disabled ? -1 : 0}
          onKeyDown={(e) => {
            if (disabled || !e.altKey) return;
            if (e.key === "ArrowUp") {
              e.preventDefault();
              move(pos, pos - 1);
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              move(pos, pos + 1);
            }
          }}
          aria-label={`${pos + 1}. ${items[idx]}`}
        >
          <span className="key">{pos + 1}</span>
          {!disabled && <GripVertical size={14} className="grip" />}
          <span className="order-text">
            <Markdown text={items[idx]} />
          </span>
          {!disabled && (
            <span className="order-btns">
              <button className="icon-btn" onClick={() => move(pos, pos - 1)} disabled={pos === 0} aria-label="Move up">
                <ArrowUp size={14} />
              </button>
              <button className="icon-btn" onClick={() => move(pos, pos + 1)} disabled={pos === order.length - 1} aria-label="Move down">
                <ArrowDown size={14} />
              </button>
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

export interface OrderData {
  concept?: string;
  question: string;
  items: string[];
  explanation?: string;
  figure?: any;
}

export function OrderBlock({
  data,
  seed,
  answered,
  onAnswer,
  active = false,
}: {
  data: OrderData;
  seed: string;
  answered?: BlockAnswer;
  onAnswer: (a: BlockAnswer) => void;
  active?: boolean;
}) {
  const initial = useMemo(() => {
    let o = seededOrder(data.items.length, seed + data.question);
    // Never start already solved.
    if (o.every((v, i) => v === i) && o.length > 1) o = [...o.slice(1), o[0]];
    return o;
  }, [data, seed]);
  const [order, setOrder] = useState(initial);
  const done = answered;
  const shown = done?.order?.length ? done.order : order;
  const marks = done ? shown.map((v, i) => (v === i ? "right" : "wrong")) as ("right" | "wrong")[] : undefined;
  const result = done && (done.dontKnow ? "dontknow" : (done.result ?? (shown.every((v, i) => v === i) ? "correct" : "wrong")));
  useCardKeys(active && !done, { enter: () => onAnswer({ choice: [], order }) });
  return (
    <div className="qw">
      <div className="q">
        <Markdown text={data.question} />
        <span className="qw-multi">Drag into order, or focus an item and press Alt+↑ / Alt+↓.</span>
      </div>
      {toSpec(data.figure) && <Figure spec={toSpec(data.figure)!} />}
      <OrderList items={data.items} order={shown} onChange={setOrder} disabled={!!done} marks={marks} />
      {!done ? (
        <div className="qw-actions">
          <button className="btn sm" onClick={() => onAnswer({ choice: [], order })}>Check order</button>
          <button className="btn sm quiet" onClick={() => onAnswer({ choice: [], order: [], dontKnow: true })}>I don't know</button>
          {active && <span className="keys"><kbd>↵</kbd> check</span>}
        </div>
      ) : (
        <>
          <Verdict result={result as string} />
          {result !== "correct" && (
            <div className="explain">
              <strong>Correct order</strong>
              <ol className="correct-order">{data.items.map((t, i) => <li key={i}>{t}</li>)}</ol>
            </div>
          )}
          {data.explanation && (
            <div className="explain">
              <Markdown text={data.explanation} />
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ── Bank question card (review / diagnostic / cram; graded server-side) ────
interface Graded {
  result: "correct" | "partial" | "wrong" | "dontknow";
  feedback: string;
  explanation: string;
  correct: number[];
  answer: string;
  items?: string[];
  xp: number;
  stats: Stats;
}

export function QuestionCard({
  q,
  source,
  onNext,
  showConcept = true,
  allowExplain = true,
}: {
  q: PublicQuestion;
  source: "review" | "diagnostic" | "cram";
  onNext: (result: Graded["result"]) => void;
  showConcept?: boolean;
  allowExplain?: boolean;
}) {
  const { setStats, toast } = useApp();
  const [sel, setSel] = useState<number[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [g, setG] = useState<Graded | null>(null);
  const [err, setErr] = useState("");
  const [why, setWhy] = useState("");
  const [whyBusy, setWhyBusy] = useState(false);
  const [order, setOrder] = useState(() => (q.items ?? []).map((_, i) => i));

  const mode = useInputMode();
  const submit = async (dontKnow = false) => {
    if (busy || g) return;
    if (!dontKnow && (q.kind === "mcq" ? !sel.length : q.kind === "short" ? !text.trim() : false)) return;
    setBusy(true);
    setErr("");
    try {
      const r = await api<Graded>("/answer", {
        json: { questionId: q.id, choice: sel, text: toSend(text, mode), dontKnow, source, order: order.map((i) => (q.items ?? [])[i]) },
      });
      setG(r);
      setStats(r.stats);
      if (r.xp) toast(`+${r.xp} XP`);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const explainIt = async () => {
    setWhyBusy(true);
    setWhy("");
    const mine = q.kind === "mcq" ? sel.map((i) => q.options[i]).join(", ") : text;
    try {
      await stream(`/concepts/${q.concept.id}/explain`, (e) => e.type === "delta" && setWhy((w) => w + e.text), {
        json: { mistake: `Question: ${q.question}\nTheir answer: ${mine || "I don't know"}\n${g?.feedback ?? ""}` },
      });
    } catch (e: any) {
      setWhy(`Couldn't load an explanation: ${e.message}`);
    }
    setWhyBusy(false);
  };

  const [figure, setFigure] = useState(q.figure ?? null);
  const figureCheck: CheckTarget | undefined = figure
    ? {
        key: `q${q.id}`,
        body: { questionId: q.id },
        // Tell the checker this is a question, so a "fix" never draws the answer in.
        context:
          `This figure belongs to a quiz question and must not reveal the answer.\nQuestion: ${q.question}` +
          (q.options.length ? `\nOptions: ${q.options.join(" | ")}` : "") +
          (q.items?.length ? `\nItems to order: ${q.items.join(" | ")}` : ""),
        done: q.figureChecked ? { status: q.figureChecked } : null,
        onResult: (res) => res.fixed && setFigure((f) => (f ? { ...f, source: res.fixed } : f)),
      }
    : undefined;
  const toggle = (i: number) =>
    !g && !busy && setSel((s) => (q.multi ? (s.includes(i) ? s.filter((x) => x !== i) : [...s, i]) : [i]));
  useCardKeys(true, {
    pick: q.kind === "mcq" ? (i) => i < q.options.length && toggle(i) : undefined,
    enter: () => (g ? onNext(g.result) : submit()),
    dontKnow: () => !g && submit(true),
  });

  return (
    <div className="qw">
      <div className="q">
        {showConcept && <div className="qw-concept">{q.concept.label}</div>}
        <Markdown text={q.question} />
        {q.multi && <span className="qw-multi">Select all that apply.</span>}
        {q.kind === "order" && <span className="qw-multi">Drag into order, or focus an item and press Alt+↑ / Alt+↓.</span>}
      </div>
      {figure && toSpec(figure) && <Figure spec={toSpec(figure)!} check={figureCheck} />}
      {q.kind === "order" ? (
        <OrderList
          items={q.items ?? []}
          order={order}
          onChange={setOrder}
          disabled={!!g || busy}
          marks={g?.items ? order.map((i, pos) => (g.items![pos] === (q.items ?? [])[i] ? "right" : "wrong")) : undefined}
        />
      ) : q.kind === "mcq" ? (
        <div className="opts">
          {q.options.map((o, i) => {
            let cls = "opt";
            if (g) {
              if (g.correct.includes(i)) cls += " right";
              else if (sel.includes(i)) cls += " wrong";
            } else if (sel.includes(i)) cls += " sel";
            return (
              <button key={i} className={cls} disabled={!!g || busy} onClick={() => toggle(i)}>
                <span className="key">{L(i)}</span>
                <Markdown text={o} />
              </button>
            );
          })}
        </div>
      ) : (
        <MathTextarea
          className="input"
          autoFocus
          placeholder="Answer in a sentence or two"
          value={text}
          disabled={!!g || busy}
          onValue={setText}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              submit();
            }
          }}
        />
      )}
      {err && <p className="err small">{err}</p>}
      {!g ? (
        <div className="qw-actions">
          <button className="btn sm" disabled={busy || (q.kind === "mcq" ? !sel.length : !text.trim())} onClick={() => submit()}>
            {busy ? (q.kind === "short" ? "Grading…" : "Checking…") : "Check"}
          </button>
          <button className="btn sm quiet" disabled={busy} onClick={() => submit(true)}>
            I don't know
          </button>
          {q.kind === "mcq" ? (
            <KeyHint count={q.options.length} enterLabel="check" />
          ) : q.kind === "order" ? (
            <span className="keys"><kbd>↵</kbd> check</span>
          ) : (
            <span className="keys">
              <kbd>⌘</kbd>
              <kbd>↵</kbd> check
            </span>
          )}
        </div>
      ) : (
        <div>
          <Verdict result={g.result} />
          {g.feedback && <p className="explain">{g.feedback}</p>}
          {q.kind === "order" && g.items && g.result !== "correct" && (
            <div className="explain">
              <strong>Correct order</strong>
              <ol className="correct-order">{g.items.map((t, i) => <li key={i}>{t}</li>)}</ol>
            </div>
          )}
          {q.kind === "short" && g.answer && (
            <div className="explain">
              <strong>Model answer.</strong> <Markdown text={g.answer} />
            </div>
          )}
          {g.explanation && (
            <div className="explain">
              <Markdown text={g.explanation} />
            </div>
          )}
          {why && (
            <div className="explain deep">
              <RichText text={why} />
            </div>
          )}
          <div className="qw-actions">
            <button className="btn sm" autoFocus onClick={() => onNext(g.result)}>
              Continue
            </button>
            {allowExplain && g.result !== "correct" && !why && (
              <button className="btn sm ghost" disabled={whyBusy} onClick={explainIt}>
                {whyBusy ? "Thinking…" : "Explain it from the ground up"}
              </button>
            )}
            <span className="keys">
              <kbd>↵</kbd> continue
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
