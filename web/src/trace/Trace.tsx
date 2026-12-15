// The code visualiser: real code on the left, its data structures on the right, one line at a time.
import { AlertTriangle, ChevronLeft, ChevronRight, Loader2, Pause, Pencil, Play, RotateCcw, Undo2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { highlightLines } from "../code";
import { readDirectives } from "./instrument";
import { trace, type Traced } from "./run";
import { buildModel, report, type Model } from "./scene";
import { PanelView } from "./views";

const SPEEDS = [0.5, 1, 2, 4];

export function Trace({
  source,
  captureRef,
  autoPlay = true,
  startAt,
}: {
  source: string;
  /** Lets <Figure> ask for a plain-text account of the run, for the checker. */
  captureRef?: MutableRefObject<(() => Promise<string | null>) | null>;
  autoPlay?: boolean;
  /** Open on this step, paused. */
  startAt?: number;
}) {
  const original = useMemo(() => source.replace(/\s+$/, ""), [source]);
  const [code, setCode] = useState(original);
  const [draft, setDraft] = useState<string | null>(null);
  const [run, setRun] = useState<Traced | null>(null);
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const wrap = useRef<HTMLDivElement>(null);
  const codeBox = useRef<HTMLDivElement>(null);
  const autoplayed = useRef(false);
  const waiters = useRef<((t: Traced) => void)[]>([]);

  useEffect(() => setCode(original), [original]);
  useEffect(() => {
    let alive = true;
    setRun(null);
    setI(0);
    setPlaying(false);
    trace(code).then((t) => {
      if (!alive) return;
      setRun(t);
      if (startAt != null && code === original) setI(startAt);
      if (code === original) for (const w of waiters.current.splice(0)) w(t);
    });
    return () => {
      alive = false;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, original]);

  const model: Model | null = useMemo(() => {
    if (!run?.program) return null;
    try {
      return buildModel(run.program, run.recording);
    } catch (e) {
      console.error(e);
      return null;
    }
  }, [run]);
  const n = model?.frames.length ?? 0;
  const at = Math.min(i, Math.max(0, n - 1));
  const frame = model?.frames[at];
  const scene = model?.scenes[at];
  const lines = useMemo(() => highlightLines(run?.display ?? readDirectives(code).display), [run, code]);
  const title = run?.program?.directives.title;

  useEffect(() => {
    if (!captureRef) return;
    captureRef.current = async () => {
      const t = run && code === original ? run : await new Promise<Traced>((res) => waiters.current.push(res));
      return report(t.program, t.recording);
    };
  }, [captureRef, run, code, original]);

  // Playback: one line per beat.
  const beat = 950 / speed;
  useEffect(() => {
    if (!playing) return;
    if (at >= n - 1) {
      setPlaying(false);
      return;
    }
    const t = setTimeout(() => setI(at + 1), beat);
    return () => clearTimeout(t);
  }, [playing, at, n, beat]);

  // Start the first time it is scrolled into view (never with reduced motion).
  useEffect(() => {
    if (!autoPlay || startAt != null || !n || autoplayed.current || !wrap.current) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting && !autoplayed.current) {
        autoplayed.current = true;
        setPlaying(true);
      }
    }, { threshold: 0.5 });
    io.observe(wrap.current);
    return () => io.disconnect();
  }, [autoPlay, n]);

  // Keep the running line in view inside the code pane (without scrolling the page).
  useEffect(() => {
    const box = codeBox.current;
    const el = box?.querySelector<HTMLElement>(".tr-line.cur");
    if (!box || !el) return;
    const top = el.offsetTop - box.offsetTop;
    if (top < box.scrollTop + 24) box.scrollTop = Math.max(0, top - 48);
    else if (top + el.offsetHeight > box.scrollTop + box.clientHeight - 24) box.scrollTop = top + el.offsetHeight - box.clientHeight + 48;
  }, [at, run]);

  const go = useCallback(
    (to: number) => {
      autoplayed.current = true;
      setPlaying(false);
      setI(Math.max(0, Math.min(n - 1, to)));
    },
    [n],
  );
  const toggle = () => {
    autoplayed.current = true;
    if (!playing && at >= n - 1) setI(0);
    setPlaying(!playing);
  };

  const rec = run?.recording;
  const reduced = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const glide = reduced ? 0 : Math.min(320, beat * 0.45);
  const atEnd = n > 0 && at >= n - 1;
  const groups = [...new Set((scene?.vars ?? []).map((v) => v.group))];

  return (
    <div
      ref={wrap}
      className="trace"
      tabIndex={0}
      aria-label="Code visualiser. Arrow keys step, space plays."
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).tagName === "TEXTAREA") return;
        if (e.key === "ArrowRight") go(at + 1);
        else if (e.key === "ArrowLeft") go(at - 1);
        else if (e.key === " " && e.target === e.currentTarget) toggle();
        else return;
        e.preventDefault();
      }}
    >
      <div className="tr-head">
        <span className="tr-title">{title ?? "Step through the code"}</span>
        {draft == null ? (
          <>
            {code !== original && (
              <button className="tr-btn" onClick={() => setCode(original)} title="Back to the tutor's version">
                <Undo2 size={13} /> Original
              </button>
            )}
            <button className="tr-btn" onClick={() => { setPlaying(false); setDraft(code); }} title="Change the code or its input and run it again">
              <Pencil size={13} /> Edit
            </button>
          </>
        ) : (
          <>
            <button className="tr-btn" onClick={() => setDraft(null)}>Cancel</button>
            <button className="tr-btn primary" onClick={() => { autoplayed.current = true; setCode(draft.replace(/\s+$/, "")); setDraft(null); }}>
              <Play size={12} /> Run
            </button>
          </>
        )}
      </div>
      <div className={`tr-main${model?.wide ? " wide" : ""}`}>
        {draft != null ? (
          <textarea
            className="tr-edit"
            value={draft}
            spellCheck={false}
            aria-label="Code to visualise"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Tab") {
                e.preventDefault();
                const t = e.currentTarget;
                const s = t.selectionStart;
                setDraft(draft.slice(0, s) + "  " + draft.slice(t.selectionEnd));
                requestAnimationFrame(() => t.setSelectionRange(s + 2, s + 2));
              } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                autoplayed.current = true;
                setCode(draft.replace(/\s+$/, ""));
                setDraft(null);
              }
            }}
          />
        ) : (
          <div className="tr-code" ref={codeBox}>
            {lines.map((html, k) => {
              const ln = k + 1;
              const cur = frame?.line === ln;
              const bad = cur && frame?.kind === "error";
              const errLine = !frame && rec?.errorLine === ln;
              return (
                <div key={k} className={`tr-line${cur ? " cur" : ""}${bad || errLine ? " err" : ""}`}>
                  <span className="ln">{ln}</span>
                  <code dangerouslySetInnerHTML={{ __html: html || " " }} />
                  {cur && frame?.cond != null && frame.kind === "step" && <span className={`tr-cond ${frame.cond}`}>{String(frame.cond)}</span>}
                </div>
              );
            })}
          </div>
        )}
        <div className="tr-stage" style={{ minHeight: Math.min(560, model?.height ?? 120) }}>
          {!run && (
            <div className="tr-note">
              <Loader2 size={14} className="spin" /> Running the code
            </div>
          )}
          {run && !n && (
            <div className="tr-note warn">
              <AlertTriangle size={14} /> {rec?.error ?? "This code ran without doing anything to show."}
            </div>
          )}
          {scene?.panels.map((p) => <PanelView key={p.key} panel={p} ms={glide} />)}
          {scene && scene.vars.length > 0 && (
            <div className="tr-vars">
              {groups.map((g) => (
                <div key={g} className="tr-vargroup">
                  {g && <span className="tr-group">{g}</span>}
                  {scene.vars.filter((v) => v.group === g).map((v) => (
                    <span key={v.name} className={`tr-var${v.changed ? " changed" : ""}`}>
                      <span className="k" style={v.color ? { color: v.color } : undefined}>{v.name}</span>
                      <span className="v">{v.text}</span>
                    </span>
                  ))}
                </div>
              ))}
            </div>
          )}
          {scene && scene.stack.length > 0 && (
            <div className="tr-stack" aria-label="Call stack">
              <span className="tr-group">call stack</span>
              {scene.stack.map((f) => (
                <span key={f.id} className={`tr-frame${f.top ? " top" : ""}`}>
                  {f.text}
                  {f.ret != null && <b> ↩ {f.ret}</b>}
                </span>
              ))}
            </div>
          )}
          {scene && scene.out.length > 0 && (
            <div className="tr-out" aria-label="Output">
              <span className="tr-group">output</span>
              {scene.out.slice(-8).map((l, k, a) => (
                <div key={k} className={k >= a.length - scene.newOut ? "new" : undefined}>{l}</div>
              ))}
            </div>
          )}
        </div>
      </div>
      {n > 0 && (
        <>
          <div className={`tr-caption${frame?.kind === "error" ? " err" : ""}`} aria-live="polite">
            {frame?.caption || (frame?.line != null ? `runs line ${frame.line}` : " ")}
          </div>
          <div className="anim-controls">
            <button className="tr-stepbtn" onClick={() => go(at - 1)} disabled={at <= 0} aria-label="Previous step">
              <ChevronLeft size={16} />
            </button>
            <button className="anim-play" onClick={toggle} aria-label={playing ? "Pause" : atEnd ? "Replay" : "Play"}>
              {playing ? <Pause size={15} /> : atEnd ? <RotateCcw size={15} /> : <Play size={15} />}
            </button>
            <button className="tr-stepbtn" onClick={() => go(at + 1)} disabled={atEnd} aria-label="Next step">
              <ChevronRight size={16} />
            </button>
            <div className="anim-track">
              <input type="range" min={0} max={Math.max(1, n - 1)} step={1} value={at} onChange={(e) => go(Number(e.target.value))} aria-label="Step" style={{ ["--p" as any]: `${(at / Math.max(1, n - 1)) * 100}%` }} />
            </div>
            <span className="anim-time">
              {at + 1} / {n}
              {rec?.truncated ? "+" : ""}
            </span>
            <button className="anim-speed" onClick={() => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length])} aria-label="Playback speed">
              {speed}×
            </button>
          </div>
          {rec?.truncated && <div className="tr-foot">This run is longer than can be shown; you are seeing its first {n} steps.</div>}
        </>
      )}
    </div>
  );
}
