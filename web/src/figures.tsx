// Figures the tutor (and other generated text) can draw: plot, svg, mermaid, timeline, interactive.
// Each renders in the current theme. Static figures can be rasterised to PNG so Claude can look at
// what the learner actually sees and approve, correct or flag it.
import DOMPurify from "dompurify";
import { Parser } from "expr-eval";
import { AlertTriangle, CheckCircle2, Loader2, Pause, Play, RotateCcw, RotateCw, Wand2 } from "lucide-react";
import { parseTutorJson } from "./looseJson";
import { Trace } from "./trace/Trace";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";

export type FigureKind = "plot" | "svg" | "mermaid" | "timeline" | "interactive" | "animation" | "trace";
export const FIGURE_KINDS = ["mermaid", "svg", "plot", "timeline", "interactive", "animation", "trace"] as const;
export interface FigureSpec {
  kind: FigureKind;
  source: string; // JSON text for plot/timeline, markup/code otherwise
}

/** Normalise the object form used inside quiz JSON: {"plot":{…}} | {"svg":"…"} | {kind, source}. */
export function toSpec(o: any): FigureSpec | null {
  if (!o || typeof o !== "object") return null;
  if (o.kind && o.source != null) return { kind: o.kind, source: String(o.source) };
  for (const k of FIGURE_KINDS) {
    if (o[k] != null) return { kind: k, source: typeof o[k] === "string" ? o[k] : JSON.stringify(o[k]) };
  }
  return null;
}

const css = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const palette = () => [css("--accent"), css("--teal"), css("--rose"), css("--amber")];

// ── Plot ───────────────────────────────────────────────────────────────────
interface PlotSpec {
  title?: string;
  x?: [number, number];
  y?: [number, number];
  xLabel?: string;
  yLabel?: string;
  functions?: { fn: string; label?: string; dashed?: boolean; color?: string }[];
  points?: { x: number; y: number; label?: string }[];
  vlines?: { x: number; label?: string }[];
  hlines?: { y: number; label?: string }[];
}

function niceTicks(lo: number, hi: number, count = 6) {
  const span = hi - lo || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}
const fmt = (v: number) => (Math.abs(v) >= 1e4 || (Math.abs(v) < 1e-3 && v !== 0) ? v.toExponential(1) : String(+v.toFixed(3)));

function compile(expr: string) {
  const src = expr
    .replace(/\*\*/g, "^")
    .replace(/\bpi\b/gi, "PI")
    .replace(/(^|[^a-zA-Z_])e(?![a-zA-Z_(])/g, "$1E")
    .replace(/\bln\(/g, "log(");
  const f = new Parser().parse(src);
  return (x: number) => {
    try {
      const v = f.evaluate({ x });
      return typeof v === "number" ? v : NaN;
    } catch {
      return NaN;
    }
  };
}

export function Plot({ spec }: { spec: PlotSpec }) {
  const W = 600;
  const H = 360;
  const m = { l: 52, r: 18, t: spec.title ? 34 : 16, b: 44 };
  const pw = W - m.l - m.r;
  const ph = H - m.t - m.b;
  const colors = palette();
  const text = css("--text-2");
  const faint = css("--faint");
  const grid = css("--line");

  const { curves, xr, yr, error } = useMemo(() => {
    try {
      const xr: [number, number] = spec.x && spec.x[1] > spec.x[0] ? spec.x : [-10, 10];
      const fns = (spec.functions ?? []).slice(0, 4).map((f) => ({ ...f, f: compile(f.fn) }));
      const N = 480;
      const samples = fns.map((f) =>
        Array.from({ length: N + 1 }, (_, i) => {
          const x = xr[0] + ((xr[1] - xr[0]) * i) / N;
          return [x, f.f(x)] as [number, number];
        }),
      );
      let yr: [number, number];
      if (spec.y && spec.y[1] > spec.y[0]) yr = spec.y;
      else {
        const ys = samples.flat().map((p) => p[1]).filter(Number.isFinite).sort((a, b) => a - b);
        const extra = [...(spec.points ?? []).map((p) => p.y), ...(spec.hlines ?? []).map((h) => h.y)];
        const lo = Math.min(ys[Math.floor(ys.length * 0.03)] ?? -1, ...extra);
        const hi = Math.max(ys[Math.floor(ys.length * 0.97)] ?? 1, ...extra);
        const pad = (hi - lo || 2) * 0.12;
        yr = [lo - pad, hi + pad];
      }
      return { curves: fns.map((f, i) => ({ ...f, pts: samples[i] })), xr, yr, error: "" };
    } catch (e: any) {
      return { curves: [], xr: [0, 1] as [number, number], yr: [0, 1] as [number, number], error: e.message };
    }
  }, [spec]);

  if (error) return <FigureError text={`This plot couldn't be drawn (${error}).`} />;
  const sx = (x: number) => m.l + ((x - xr[0]) / (xr[1] - xr[0])) * pw;
  const sy = (y: number) => m.t + ph - ((y - yr[0]) / (yr[1] - yr[0])) * ph;
  const span = yr[1] - yr[0];
  const path = (pts: [number, number][]) => {
    let d = "";
    let pen = false;
    let prev: number | null = null;
    for (const [x, y] of pts) {
      const ok = Number.isFinite(y) && y > yr[0] - span * 3 && y < yr[1] + span * 3;
      const jump = prev != null && Math.abs(y - prev) > span * 2;
      if (!ok || jump) {
        pen = false;
        prev = ok ? y : null;
        if (!ok) continue;
      }
      d += `${pen ? "L" : "M"}${sx(x).toFixed(1)},${sy(y).toFixed(1)}`;
      pen = true;
      prev = y;
    }
    return d;
  };
  const clipId = "c" + Math.random().toString(36).slice(2, 8);
  const xt = niceTicks(xr[0], xr[1]);
  const yt = niceTicks(yr[0], yr[1], 5);
  const x0 = yr[0] <= 0 && yr[1] >= 0 ? sy(0) : null;
  const y0 = xr[0] <= 0 && xr[1] >= 0 ? sx(0) : null;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ maxWidth: W }} role="img" aria-label={spec.title ?? "Plot"} fontFamily="Inter, system-ui, sans-serif">
      <defs>
        <clipPath id={clipId}>
          <rect x={m.l} y={m.t} width={pw} height={ph} />
        </clipPath>
      </defs>
      {spec.title && (
        <text x={m.l} y={20} fontSize={14} fontWeight={600} fill={text}>
          {spec.title}
        </text>
      )}
      {xt.map((v) => (
        <g key={`x${v}`}>
          <line x1={sx(v)} x2={sx(v)} y1={m.t} y2={m.t + ph} stroke={grid} strokeWidth={1} />
          <text x={sx(v)} y={m.t + ph + 16} fontSize={11.5} fill={faint} textAnchor="middle">{fmt(v)}</text>
        </g>
      ))}
      {yt.map((v) => (
        <g key={`y${v}`}>
          <line x1={m.l} x2={m.l + pw} y1={sy(v)} y2={sy(v)} stroke={grid} strokeWidth={1} />
          <text x={m.l - 8} y={sy(v) + 4} fontSize={11.5} fill={faint} textAnchor="end">{fmt(v)}</text>
        </g>
      ))}
      {x0 != null && <line x1={m.l} x2={m.l + pw} y1={x0} y2={x0} stroke={faint} strokeWidth={1.2} />}
      {y0 != null && <line x1={y0} x2={y0} y1={m.t} y2={m.t + ph} stroke={faint} strokeWidth={1.2} />}
      <g clipPath={`url(#${clipId})`}>
        {(spec.vlines ?? []).map((v, i) => (
          <line key={`v${i}`} x1={sx(v.x)} x2={sx(v.x)} y1={m.t} y2={m.t + ph} stroke={text} strokeDasharray="4 4" strokeWidth={1.2} opacity={0.7} />
        ))}
        {(spec.hlines ?? []).map((h, i) => (
          <line key={`h${i}`} x1={m.l} x2={m.l + pw} y1={sy(h.y)} y2={sy(h.y)} stroke={text} strokeDasharray="4 4" strokeWidth={1.2} opacity={0.7} />
        ))}
        {curves.map((c, i) => (
          <path key={i} d={path(c.pts)} fill="none" stroke={c.color ?? colors[i % 4]} strokeWidth={2.4} strokeDasharray={c.dashed ? "7 5" : undefined} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {(spec.points ?? []).map((p, i) => (
          <circle key={`p${i}`} cx={sx(p.x)} cy={sy(p.y)} r={4.5} fill={text} />
        ))}
      </g>
      {(spec.points ?? []).map((p, i) =>
        p.label ? (
          <text key={`pl${i}`} x={sx(p.x) + 8} y={sy(p.y) - 8} fontSize={12.5} fill={text}>
            {p.label}
          </text>
        ) : null,
      )}
      {(spec.vlines ?? []).map((v, i) =>
        v.label ? (
          <text key={`vl${i}`} x={sx(v.x) + 5} y={m.t + 13} fontSize={12} fill={text}>
            {v.label}
          </text>
        ) : null,
      )}
      {(spec.hlines ?? []).map((h, i) =>
        h.label ? (
          <text key={`hl${i}`} x={m.l + pw - 4} y={sy(h.y) - 6} fontSize={12} fill={text} textAnchor="end">
            {h.label}
          </text>
        ) : null,
      )}
      {curves.some((c) => c.label) &&
        curves.map((c, i) => (
          <g key={`lg${i}`} transform={`translate(${m.l + 10}, ${m.t + 12 + i * 18})`}>
            <line x1={0} x2={18} y1={0} y2={0} stroke={c.color ?? colors[i % 4]} strokeWidth={2.4} strokeDasharray={c.dashed ? "5 3" : undefined} />
            <text x={24} y={4} fontSize={12.5} fill={text}>
              {c.label ?? c.fn}
            </text>
          </g>
        ))}
      {spec.xLabel && (
        <text x={m.l + pw / 2} y={H - 6} fontSize={12.5} fill={text} textAnchor="middle">{spec.xLabel}</text>
      )}
      {spec.yLabel && (
        <text x={14} y={m.t + ph / 2} fontSize={12.5} fill={text} textAnchor="middle" transform={`rotate(-90 14 ${m.t + ph / 2})`}>
          {spec.yLabel}
        </text>
      )}
    </svg>
  );
}

// ── Timeline ───────────────────────────────────────────────────────────────
export function Timeline({ spec }: { spec: { events?: { when: string; label: string; detail?: string }[] } }) {
  const events = spec.events ?? [];
  if (!events.length) return <FigureError text="This timeline has no events." />;
  return (
    <ol className="timeline">
      {events.map((e, i) => (
        <li key={i}>
          <span className="tl-when">{e.when}</span>
          <span className="tl-dot" />
          <span className="tl-body">
            <span className="tl-label">{e.label}</span>
            {e.detail && <span className="tl-detail">{e.detail}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

// ── SVG ────────────────────────────────────────────────────────────────────
export function SvgFigure({ source }: { source: string }) {
  const html = useMemo(() => {
    const clean = DOMPurify.sanitize(source, { USE_PROFILES: { svg: true, svgFilters: true } });
    return clean.includes("<svg") ? clean : "";
  }, [source]);
  if (!html) return <FigureError text="This diagram couldn't be drawn." />;
  return <div className="svg-fig" dangerouslySetInnerHTML={{ __html: html }} />;
}

// ── Mermaid ────────────────────────────────────────────────────────────────
let mermaidReady: Promise<typeof import("mermaid").default> | null = null;
function loadMermaid() {
  mermaidReady ??= import("mermaid").then((m) => m.default);
  return mermaidReady.then((m) => {
    m.initialize({
      startOnLoad: false,
      theme: "base",
      securityLevel: "strict",
      // Plain SVG text (no HTML labels) so the figure can be rasterised for checking.
      htmlLabels: false,
      flowchart: { htmlLabels: false },
      themeVariables: {
        fontFamily: "Inter, system-ui, sans-serif",
        fontSize: "14px",
        background: css("--bg-side"),
        primaryColor: css("--surface"),
        primaryBorderColor: css("--surface-2"),
        primaryTextColor: css("--text"),
        secondaryColor: css("--surface-2"),
        tertiaryColor: css("--bg-side"),
        lineColor: css("--muted"),
        textColor: css("--text"),
        mainBkg: css("--surface"),
        nodeBorder: css("--surface-2"),
        clusterBkg: css("--bg-side"),
        edgeLabelBackground: css("--bg-side"),
      },
    });
    return m;
  });
}

export function MermaidFigure({ code }: { code: string }) {
  const id = "m" + useId().replace(/[^a-z0-9]/gi, "");
  const ref = useRef<HTMLDivElement>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let alive = true;
    loadMermaid()
      .then((m) => m.render(id, code))
      .then(({ svg }) => {
        if (alive && ref.current) ref.current.innerHTML = svg;
      })
      .catch(() => alive && setErr(true));
    return () => {
      alive = false;
    };
  }, [code, id]);
  if (err) return <FigureError text="This diagram couldn't be drawn." />;
  return <div className="mermaid-fig" ref={ref} />;
}

// ── Interactive (sandboxed) ────────────────────────────────────────────────
export function Interactive({ source }: { source: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(320);
  const [nonce, setNonce] = useState(0);
  const doc = useMemo(() => {
    const vars = ["--bg-side", "--text", "--text-2", "--muted", "--accent", "--teal", "--rose", "--amber", "--line", "--surface"]
      .map((v) => `${v === "--bg-side" ? "--bg" : v}:${css(v)};`)
      .join("");
    // No network, no navigation, no access to the app: scripts run in an opaque origin.
    return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:">
<style>:root{${vars}color-scheme:${document.documentElement.dataset.theme === "light" ? "light" : "dark"}}
html,body{margin:0;background:var(--bg);color:var(--text);font:14px/1.5 Inter,system-ui,-apple-system,sans-serif}
body{padding:16px}input[type=range]{accent-color:var(--accent);width:100%}button{font:inherit;color:var(--text);background:var(--surface);border:1px solid var(--line);border-radius:7px;padding:5px 12px;cursor:pointer}
canvas,svg{max-width:100%}</style></head><body>${source}
<script>(function(){function s(){parent.postMessage({__fig:1,h:Math.ceil(document.documentElement.scrollHeight)},"*")}
window.addEventListener("load",s);new ResizeObserver(s).observe(document.body);setTimeout(s,50)})();</script></body></html>`;
  }, [source]);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source === frame.current?.contentWindow && e.data?.__fig) setHeight(Math.max(160, Math.min(760, e.data.h)));
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, []);
  return (
    <div className="interactive">
      <iframe key={nonce} ref={frame} sandbox="allow-scripts" srcDoc={doc} style={{ height }} title="Interactive figure" />
      <button className="icon-btn interactive-reset" onClick={() => setNonce((n) => n + 1)} title="Reset" aria-label="Reset interactive">
        <RotateCw size={14} />
      </button>
    </div>
  );
}


// ── Animation (sandboxed, app-controlled timeline) ─────────────────────────
// The author's code defines DURATION, CAPTIONS and draw(t); this runtime drives it. Because draw(t)
// is a pure function of t, the app can play, pause, scrub, change speed, and photograph any moment.
const ANIM_RUNTIME = `<script>(function(){
var D=(typeof DURATION==="number"&&DURATION>0)?DURATION:5,C=(typeof CAPTIONS!=="undefined"&&Array.isArray(CAPTIONS))?CAPTIONS:[];
var t=0,playing=false,speed=1,last=null;
function send(m){m.__anim=1;parent.postMessage(m,"*")}
function render(){try{draw(t)}catch(e){send({error:String(e&&e.message||e)})}}
function state(){send({t:t,playing:playing})}
function loop(ts){if(!playing){last=null;return}if(last!=null){t+=(ts-last)/1000*speed;if(t>=D){t=D;playing=false}}last=ts;render();state();if(playing)requestAnimationFrame(loop);else last=null}
function el(){return document.querySelector("canvas")||document.querySelector("svg")}
window.addEventListener("message",function(e){var m=e.data||{};
if(m.cmd==="play"){if(t>=D)t=0;playing=true;last=null;requestAnimationFrame(loop)}
else if(m.cmd==="pause"){playing=false;state()}
else if(m.cmd==="seek"){playing=false;t=Math.max(0,Math.min(D,m.t));render();state()}
else if(m.cmd==="speed"){speed=m.v}
else if(m.cmd==="snapshot"){var was=t,out=[];for(var i=0;i<m.times.length;i++){t=m.times[i];render();var n=el();
if(!n)out.push(null);else if(n.tagName==="CANVAS")out.push(n.toDataURL("image/png"));
else out.push("svg:"+new XMLSerializer().serializeToString(n))}t=was;render();send({snapshot:out,id:m.id})}});
function size(){send({h:Math.ceil(document.documentElement.scrollHeight)})}
window.addEventListener("load",function(){render();send({ready:1,duration:D,captions:C});size();new ResizeObserver(size).observe(document.body)});
})();<\/script>`;

function themeVars() {
  return ["--bg-side", "--text", "--text-2", "--muted", "--accent", "--teal", "--rose", "--amber", "--line", "--surface"]
    .map((v) => `${v === "--bg-side" ? "--bg" : v}:${css(v)};`)
    .join("");
}

function sandboxDoc(body: string, extra = "") {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:">
<style>:root{${themeVars()}color-scheme:${document.documentElement.dataset.theme === "light" ? "light" : "dark"}}
html,body{margin:0;background:var(--bg);color:var(--text);font:14px/1.5 Inter,system-ui,-apple-system,sans-serif}
body{padding:12px;display:flex;justify-content:center}canvas,svg{max-width:100%;height:auto;display:block}</style></head><body>${body}${extra}</body></html>`;
}

const fmtT = (t: number) => `${t.toFixed(1)}s`;

/** Load image sources and lay them out in a labelled grid, for the checker to look at. */
async function contactSheet(frames: (string | null)[], times: number[], color: string) {
  const imgs = await Promise.all(
    frames.map(
      (f) =>
        new Promise<HTMLImageElement | null>((res) => {
          if (!f) return res(null);
          const img = new Image();
          img.onload = () => res(img);
          img.onerror = () => res(null);
          if (f.startsWith("svg:")) {
            let m = f.slice(4);
            if (!m.includes("xmlns=")) m = m.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
            m = m.replace("<svg", `<svg style="color:${color}"`);
            img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(m);
          } else img.src = f;
        }),
    ),
  );
  const ok = imgs.filter(Boolean) as HTMLImageElement[];
  if (!ok.length) return null;
  const cw = 420;
  const ch = Math.round((cw * (ok[0].naturalHeight || 1)) / (ok[0].naturalWidth || 1));
  const cols = Math.min(3, imgs.length);
  const rows = Math.ceil(imgs.length / cols);
  const canvas = document.createElement("canvas");
  canvas.width = cols * (cw + 16) + 16;
  canvas.height = rows * (ch + 40) + 16;
  const g = canvas.getContext("2d")!;
  g.fillStyle = css("--bg-side");
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.font = "600 15px Inter, system-ui, sans-serif";
  imgs.forEach((img, i) => {
    const x = 16 + (i % cols) * (cw + 16);
    const y = 16 + Math.floor(i / cols) * (ch + 40);
    g.fillStyle = css("--text");
    g.fillText(`t = ${fmtT(times[i])}`, x, y + 16);
    g.strokeStyle = css("--line");
    g.strokeRect(x - 0.5, y + 24 - 0.5, cw + 1, ch + 1);
    if (img) g.drawImage(img, x, y + 24, cw, ch);
  });
  return canvas.toDataURL("image/png");
}

export function Animation({ source, captureRef }: { source: string; captureRef?: MutableRefObject<(() => Promise<string | null>) | null> }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(340);
  const [ready, setReady] = useState(false);
  const [duration, setDuration] = useState(5);
  const [captions, setCaptions] = useState<[number, string][]>([]);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [error, setError] = useState("");
  const pending = useRef(new Map<number, (frames: (string | null)[]) => void>());
  const autoplayed = useRef(false);
  const doc = useMemo(() => sandboxDoc(source, ANIM_RUNTIME), [source]);
  const post = useCallback((m: object) => frame.current?.contentWindow?.postMessage(m, "*"), []);

  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || !e.data?.__anim) return;
      const d = e.data;
      if (d.ready) {
        setReady(true);
        setDuration(d.duration);
        setCaptions((d.captions ?? []).filter((c: any) => Array.isArray(c) && typeof c[0] === "number").sort((a: any, b: any) => a[0] - b[0]));
      }
      if (typeof d.h === "number") setHeight(Math.max(140, Math.min(720, d.h)));
      if (typeof d.t === "number") setT(d.t);
      if (typeof d.playing === "boolean") setPlaying(d.playing);
      if (d.error) setError(d.error);
      if (d.snapshot) {
        pending.current.get(d.id)?.(d.snapshot);
        pending.current.delete(d.id);
      }
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, []);

  // Start playing the first time it scrolls into view (never with reduced motion).
  useEffect(() => {
    if (!ready || autoplayed.current || !wrap.current) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting && !autoplayed.current) {
        autoplayed.current = true;
        post({ cmd: "play" });
      }
    }, { threshold: 0.6 });
    io.observe(wrap.current);
    return () => io.disconnect();
  }, [ready, post]);

  // Lets <Figure> photograph several moments for the checker.
  useEffect(() => {
    if (!captureRef) return;
    captureRef.current = async () => {
      for (let i = 0; i < 50 && !frame.current?.contentWindow; i++) await new Promise((r) => setTimeout(r, 100));
      const D = duration;
      const marks = captions.map((c) => Math.min(D, c[0] + 0.6));
      const even = [0, 0.2, 0.4, 0.6, 0.8, 1].map((f) => f * D);
      const times = [...new Set([...(marks.length >= 3 ? marks : even), D].map((x) => +x.toFixed(2)))].sort((a, b) => a - b).slice(0, 6);
      const id = Math.random();
      const frames = await new Promise<(string | null)[]>((res) => {
        pending.current.set(id, res);
        post({ cmd: "snapshot", times, id });
        setTimeout(() => res([]), 5000);
      });
      return frames.length ? contactSheet(frames, times, css("--text")) : null;
    };
  }, [captureRef, duration, captions, post]);

  const toggle = () => post({ cmd: playing ? "pause" : "play" });
  const seek = (v: number) => post({ cmd: "seek", t: v });
  const caption = [...captions].reverse().find((c) => c[0] <= t + 0.001)?.[1];

  return (
    <div
      ref={wrap}
      className="animation"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === " " && e.target === e.currentTarget) {
          e.preventDefault();
          toggle();
        }
      }}
      aria-label="Animation. Space to play or pause."
    >
      <iframe ref={frame} sandbox="allow-scripts" srcDoc={doc} style={{ height }} title="Animation" />
      {error && <FigureError text={`The animation hit an error: ${error}`} />}
      <div className="anim-caption" aria-live="polite">{caption ?? " "}</div>
      <div className="anim-controls">
        <button className="anim-play" onClick={toggle} disabled={!ready} aria-label={playing ? "Pause" : t >= duration ? "Replay" : "Play"}>
          {playing ? <Pause size={15} /> : t >= duration - 0.01 && t > 0 ? <RotateCcw size={15} /> : <Play size={15} />}
        </button>
        <div className="anim-track">
          <input
            type="range"
            min={0}
            max={duration}
            step={0.01}
            value={t}
            disabled={!ready}
            onChange={(e) => seek(Number(e.target.value))}
            aria-label="Scrub"
            style={{ ["--p" as any]: `${(t / duration) * 100}%` }}
          />
          {captions.map((c, i) => (
            <button
              key={i}
              className="anim-mark"
              style={{ left: `${(c[0] / duration) * 100}%` }}
              onClick={() => seek(c[0])}
              title={c[1]}
              aria-label={`Jump to: ${c[1]}`}
            />
          ))}
        </div>
        <span className="anim-time">{fmtT(t)} / {fmtT(duration)}</span>
        <button
          className="anim-speed"
          onClick={() => {
            const next = speed === 1 ? 0.5 : speed === 0.5 ? 2 : 1;
            setSpeed(next);
            post({ cmd: "speed", v: next });
          }}
          aria-label="Playback speed"
        >
          {speed}×
        </button>
      </div>
    </div>
  );
}

function FigureError({ text }: { text: string }) {
  return (
    <div className="fig-error">
      <AlertTriangle size={14} /> {text}
    </div>
  );
}

function parseJSON(src: string) {
  return parseTutorJson(src);
}

/** Render one figure by kind. */
export function FigureBody({ spec, captureRef, startAt }: { spec: FigureSpec; captureRef?: MutableRefObject<(() => Promise<string | null>) | null>; startAt?: number }) {
  switch (spec.kind) {
    case "plot": {
      const p = parseJSON(spec.source);
      return p ? <Plot spec={p} /> : <FigureError text="This plot couldn't be read." />;
    }
    case "timeline": {
      const t = parseJSON(spec.source);
      return t ? <Timeline spec={t} /> : <FigureError text="This timeline couldn't be read." />;
    }
    case "svg":
      return <SvgFigure source={spec.source} />;
    case "mermaid":
      return <MermaidFigure code={spec.source} />;
    case "interactive":
      return <Interactive source={spec.source} />;
    case "animation":
      return <Animation source={spec.source} captureRef={captureRef} />;
    case "trace":
      return <Trace source={spec.source} captureRef={captureRef} startAt={startAt} />;
  }
}

// ── Rasterise + check ─────────────────────────────────────────────────────
/** Render the first <svg> inside `root` to a PNG data URL, inlining theme colour for currentColor. */
export async function rasterise(root: HTMLElement): Promise<string | null> {
  const svg = root.querySelector("svg");
  if (!svg) return null;
  const box = svg.getBoundingClientRect();
  const w = Math.max(1, Math.round(box.width));
  const h = Math.max(1, Math.round(box.height));
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(w));
  clone.setAttribute("height", String(h));
  clone.style.color = getComputedStyle(svg).color;
  if (clone.querySelector("foreignObject")) return null; // can't be drawn to canvas reliably
  const data = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(clone));
  const img = new Image();
  await new Promise((res, rej) => {
    img.onload = res;
    img.onerror = rej;
    img.src = data;
  });
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = w * scale;
  canvas.height = h * scale;
  const g = canvas.getContext("2d")!;
  g.fillStyle = css("--bg-side");
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.scale(scale, scale);
  g.drawImage(img, 0, 0, w, h);
  return canvas.toDataURL("image/png");
}

export type CheckStatus = "checking" | "ok" | "fixed" | "flag" | "error";
const inflight = new Set<string>();

export interface CheckTarget {
  key: string; // stable id so each figure is only checked once
  body: Record<string, unknown>; // messageId+block or questionId
  context: string;
  done?: { status: string; note?: string } | null;
  onResult?: (r: any) => void;
}

/** A figure in a frame with an optional "Claude looked at this" check. */
export function Figure({ spec, check, caption, startAt }: { spec: FigureSpec; check?: CheckTarget; caption?: ReactNode; startAt?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<CheckStatus | null>((check?.done?.status as CheckStatus) ?? null);
  const [note, setNote] = useState(check?.done?.note ?? "");
  const checkable = spec.kind === "plot" || spec.kind === "svg" || spec.kind === "mermaid" || spec.kind === "animation" || spec.kind === "trace";
  const capture = useRef<(() => Promise<string | null>) | null>(null);

  useEffect(() => {
    if (check?.done) {
      setStatus(check.done.status as CheckStatus);
      setNote(check.done.note ?? "");
    }
  }, [check?.done]);

  useEffect(() => {
    if (!check || !checkable || check.done || inflight.has(check.key)) return;
    inflight.add(check.key);
    setStatus("checking");
    let alive = true;
    // Give mermaid a moment to finish laying out before we photograph it.
    const t = setTimeout(async () => {
      try {
        let png: string | null = null;
        // A trace is checked from a written account of the run (what it returned, printed, or where it failed).
        let report: string | null = null;
        if (spec.kind === "trace") {
          for (let i = 0; i < 60 && !capture.current; i++) await new Promise((r) => setTimeout(r, 100));
          report = capture.current ? await capture.current() : null;
        } else if (spec.kind === "animation") {
          for (let i = 0; i < 60 && !capture.current; i++) await new Promise((r) => setTimeout(r, 100));
          png = capture.current ? await capture.current() : null;
        } else if (ref.current) png = await rasterise(ref.current);
        if (!png && !report) {
          if (alive) setStatus(null);
          return;
        }
        const res = await fetch("/api/figure-check", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...check.body, kind: spec.kind, source: spec.source, context: check.context, png, report }),
        }).then((r) => r.json());
        if (!alive) return;
        setStatus(res.status ?? "error");
        setNote(res.note ?? "");
        check.onResult?.(res);
      } catch {
        if (alive) setStatus("error");
      }
    }, spec.kind === "mermaid" ? 900 : spec.kind === "animation" ? 1500 : 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [check?.key, check?.done, spec.source]);

  return (
    <figure className={`fig fig-${spec.kind}`}>
      <div ref={ref} className="fig-body">
        <FigureBody spec={spec} captureRef={capture} startAt={startAt} />
      </div>
      {(caption || (status && status !== "error")) && (
        <figcaption>
          {caption}
          {status === "checking" && (
            <span className="fig-check"><Loader2 size={12} className="spin" /> {spec.kind === "trace" ? "Checking the run" : "Checking the diagram"}</span>
          )}
          {status === "ok" && (
            <span className="fig-check ok" title="Claude looked at the rendered figure and confirmed it"><CheckCircle2 size={12} /> Checked</span>
          )}
          {status === "fixed" && (
            <span className="fig-check ok" title={note}><Wand2 size={12} /> Corrected after a check</span>
          )}
          {status === "flag" && (
            <span className="fig-check warn"><AlertTriangle size={12} /> May be inaccurate{note ? `: ${note}` : ""}</span>
          )}
        </figcaption>
      )}
    </figure>
  );
}
