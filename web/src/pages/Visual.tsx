// Visual tools: "Rebuild the map" (order concepts by their dependencies) and the visual cheat sheet poster.
import dagre from "@dagrejs/dagre";
import { Download, RefreshCw, Shuffle } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { rasterise } from "../figures";
import { DagMap, Legend, reduce, STATE_LABEL, tone, type MapConcept } from "../Graph";
import { TopBar } from "../shell";
import { OrderList, useApp } from "../widgets";

// ── Rebuild the map ─────────────────────────────────────────────────────────
interface Puzzle {
  concepts: (MapConcept & { summary: string })[];
  edges: { from_id: number; to_id: number }[];
}

export function Rebuild({ subjectId }: { subjectId: number }) {
  const { setStats, toast } = useApp();
  const [title, setTitle] = useState("");
  const [puzzle, setPuzzle] = useState<Puzzle | null>(null);
  const [order, setOrder] = useState<number[]>([]);
  const [result, setResult] = useState<{ wrong: { from_id: number; to_id: number }[]; right: number; total: number } | null>(null);
  const [err, setErr] = useState("");
  const [round, setRound] = useState(0);

  useEffect(() => {
    api(`/subjects/${subjectId}`).then((s) => setTitle(s.title)).catch(() => {});
  }, [subjectId]);

  const load = useCallback(() => {
    setResult(null);
    setErr("");
    api<Puzzle>(`/subjects/${subjectId}/rebuild`)
      .then((p) => {
        setPuzzle(p);
        setOrder(p.concepts.map((_, i) => i));
      })
      .catch((e) => setErr(e.message));
  }, [subjectId]);
  useEffect(load, [load, round]);

  const check = async () => {
    if (!puzzle) return;
    const r = await api(`/subjects/${subjectId}/rebuild`, { json: { order: order.map((i) => puzzle.concepts[i].id) } });
    setResult(r);
    setStats(r.stats);
    if (r.xp) toast(`+${r.xp} XP`);
  };

  const label = (id: number) => puzzle?.concepts.find((c) => c.id === id)?.label ?? "";
  const bad = useMemo(() => new Set((result?.wrong ?? []).map((e) => `${e.from_id}-${e.to_id}`)), [result]);
  // Mark each position right/wrong: wrong if it takes part in a violated dependency.
  const marks = result && puzzle
    ? order.map((i) => {
        const id = puzzle.concepts[i].id;
        return result.wrong.some((e) => e.from_id === id || e.to_id === id) ? "wrong" : "right";
      })
    : undefined;

  return (
    <>
      <TopBar crumbs={[{ label: title || "Subject", href: `#/subject/${subjectId}` }, { label: "Rebuild the map" }]} />
      <div className="scroll">
        <div className="page">
          <header className="page-head">
            <h1>Rebuild the map</h1>
            <p className="lede">
              Put these concepts in an order where each one comes after everything it builds on. Any order that
              respects the dependencies counts.
            </p>
          </header>
          {err && <p className="err">{err}</p>}
          {puzzle && (
            <div className="qw">
              <OrderList
                items={puzzle.concepts.map((c) => c.label)}
                order={order}
                onChange={setOrder}
                disabled={!!result}
                marks={marks as ("right" | "wrong")[] | undefined}
              />
              {!result ? (
                <div className="qw-actions">
                  <button className="btn sm" onClick={check}>Check my map</button>
                  <span className="keys">Foundations go at the top</span>
                </div>
              ) : (
                <>
                  <div className={`verdict ${result.wrong.length ? (result.right / result.total >= 0.7 ? "partial" : "wrong") : "correct"}`}>
                    {result.wrong.length
                      ? `${result.right} of ${result.total} connections in the right direction`
                      : `All ${result.total} connections in the right direction`}
                  </div>
                  {result.wrong.length > 0 && (
                    <ul className="explain">
                      {result.wrong.map((e) => (
                        <li key={`${e.from_id}-${e.to_id}`}>
                          <strong>{label(e.to_id)}</strong> builds on <strong>{label(e.from_id)}</strong>, so{" "}
                          {label(e.from_id)} comes first.
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="map-frame" style={{ marginTop: 16 }}>
                    <DagMap concepts={puzzle.concepts} edges={puzzle.edges} badEdges={bad} keepAllEdges animate />
                  </div>
                  <div className="qw-actions">
                    <button className="btn sm" onClick={() => setRound((r) => r + 1)}>
                      <Shuffle size={14} /> Another cluster
                    </button>
                    <a className="btn sm ghost" href={`#/subject/${subjectId}`}>Back to the subject</a>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

// ── Visual cheat sheet (poster) ────────────────────────────────────────────
const css = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
let mctx: CanvasRenderingContext2D | null = null;
function measure(t: string, font: string) {
  mctx ??= document.createElement("canvas").getContext("2d");
  if (!mctx) return t.length * 7;
  mctx.font = font;
  return mctx.measureText(t).width;
}
function wrapText(t: string, max: number, font: string, maxLines: number) {
  const lines: string[] = [];
  let cur = "";
  for (const w of t.split(/\s+/).filter(Boolean)) {
    const next = cur ? `${cur} ${w}` : w;
    if (measure(next, font) > max && cur) {
      lines.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) return [...lines.slice(0, maxLines - 1), lines.slice(maxLines - 1).join(" ").slice(0, 34) + "…"];
  return lines;
}

interface PosterData {
  title: string;
  concepts: MapConcept[];
  edges: { from_id: number; to_id: number }[];
  poster: { items: { key: string; gist: string; formula: string }[] };
}

const CARD_W = 236;
const PAD = 14;
const F_TITLE = "600 15px Inter, system-ui, sans-serif";
const F_GIST = "400 13px Inter, system-ui, sans-serif";
const F_FORM = "500 13px 'JetBrains Mono', ui-monospace, monospace";

function PosterSvg({ data }: { data: PosterData }) {
  const colors = {
    bg: css("--bg-side"),
    card: css("--bg"),
    line: css("--line"),
    edge: css("--surface-2"),
    text: css("--text"),
    text2: css("--text-2"),
    muted: css("--muted"),
    accent: css("--accent-text"),
    known: css("--accent"),
    taught: css("--teal"),
    weak: css("--rose"),
  };
  const layout = useMemo(() => {
    const byKey = new Map(data.poster.items.map((i) => [i.key, i]));
    const g = new dagre.graphlib.Graph();
    g.setGraph({ rankdir: "TB", nodesep: 26, ranksep: 54, marginx: 40, marginy: 40 });
    g.setDefaultEdgeLabel(() => ({}));
    const cards = data.concepts.map((c) => {
      const it = byKey.get(c.key ?? "") ?? { gist: c.summary ?? "", formula: "" };
      const inner = CARD_W - PAD * 2;
      const title = wrapText(c.label, inner - 14, F_TITLE, 2);
      const gist = wrapText(it.gist, inner, F_GIST, 3);
      const formula = it.formula ? wrapText(it.formula, inner, F_FORM, 2) : [];
      const h = PAD * 2 + title.length * 19 + 6 + gist.length * 17 + (formula.length ? 10 + formula.length * 18 : 0);
      g.setNode(String(c.id), { width: CARD_W, height: h });
      return { c, title, gist, formula, h };
    });
    for (const e of reduce(data.edges)) g.setEdge(String(e.from_id), String(e.to_id));
    dagre.layout(g);
    const gr = g.graph();
    // Header band on top; the map is centred under it.
    const HEAD = 130;
    const w = Math.max(760, gr.width ?? 0);
    const dx = (w - (gr.width ?? 0)) / 2;
    return {
      w,
      h: (gr.height ?? 0) + HEAD + 10,
      cards: cards.map((k) => {
        const n = g.node(String(k.c.id)) as { x: number; y: number };
        return { ...k, x: n.x + dx, y: n.y + HEAD };
      }),
      edges: g.edges().map((e) => g.edge(e).points.map((p: { x: number; y: number }) => ({ x: p.x + dx, y: p.y + HEAD }))),
    };
  }, [data]);

  const path = (pts: { x: number; y: number }[]) => {
    let d = `M${pts[0].x},${pts[0].y}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i].x + pts[i + 1].x) / 2;
      const my = (pts[i].y + pts[i + 1].y) / 2;
      d += ` Q${pts[i].x},${pts[i].y} ${mx},${my}`;
    }
    return d + ` L${pts.at(-1)!.x},${pts.at(-1)!.y}`;
  };
  const stateColor = (t: string) => (t === "new" ? colors.muted : colors[t as "known" | "taught" | "weak"]);

  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${layout.w} ${layout.h}`} width={layout.w} height={layout.h} style={{ maxWidth: "100%", height: "auto" }}>
      <rect width={layout.w} height={layout.h} fill={colors.bg} />
      <text x={40} y={52} fontFamily="Inter, system-ui, sans-serif" fontSize={28} fontWeight={600} fill={colors.text} letterSpacing={-0.6}>
        {data.title}
      </text>
      <text x={40} y={78} fontFamily="Inter, system-ui, sans-serif" fontSize={13} fill={colors.muted}>
        Foundations at the top. Each concept builds on the ones above it.
      </text>
      {(["known", "taught", "weak", "new"] as const).map((k, i) => (
        <g key={k} transform={`translate(${40 + i * 108}, 106)`}>
          <circle cx={5} cy={0} r={4.5} fill={k === "new" ? "none" : stateColor(k)} stroke={k === "new" ? colors.muted : "none"} strokeWidth={1.5} />
          <text x={16} y={4} fontFamily="Inter, system-ui, sans-serif" fontSize={12} fill={colors.muted}>{STATE_LABEL[k]}</text>
        </g>
      ))}
      {layout.edges.map((pts, i) => (
        <path key={i} d={path(pts)} fill="none" stroke={colors.edge} strokeWidth={1.5} />
      ))}
      {layout.cards.map(({ c, title, gist, formula, x, y, h }) => {
        const t = tone(c);
        const left = x - CARD_W / 2;
        const top = y - h / 2;
        let yy = top + PAD + 15;
        return (
          <g key={c.id}>
            <rect x={left} y={top} width={CARD_W} height={h} rx={12} fill={colors.card} stroke={t === "new" ? colors.line : stateColor(t)} strokeOpacity={t === "new" ? 1 : 0.6} strokeWidth={c.root ? 2 : 1} />
            <circle cx={left + PAD + 4} cy={yy - 5} r={4} fill={t === "new" ? "none" : stateColor(t)} stroke={t === "new" ? colors.muted : "none"} strokeWidth={1.4} />
            {title.map((l: string, i: number) => (
              <text key={`t${i}`} x={left + PAD + 14} y={yy + i * 19} fontFamily="Inter, system-ui, sans-serif" fontSize={15} fontWeight={600} fill={colors.text}>{l}</text>
            ))}
            {(() => {
              yy += title.length * 19 + 4;
              return gist.map((l: string, i: number) => (
                <text key={`g${i}`} x={left + PAD} y={yy + i * 17} fontFamily="Inter, system-ui, sans-serif" fontSize={13} fill={colors.text2}>{l}</text>
              ));
            })()}
            {(() => {
              const fy = yy + gist.length * 17 + 10;
              return formula.map((l: string, i: number) => (
                <text key={`f${i}`} x={left + PAD} y={fy + i * 18} fontFamily="'JetBrains Mono', ui-monospace, monospace" fontSize={13} fontWeight={500} fill={colors.accent}>{l}</text>
              ));
            })()}
          </g>
        );
      })}
    </svg>
  );
}

export function Poster({ subjectId }: { subjectId: number }) {
  const { toast } = useApp();
  const [data, setData] = useState<PosterData | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  const load = useCallback(
    (refresh = false) => {
      setBusy(true);
      setErr("");
      api<PosterData>(`/subjects/${subjectId}/poster${refresh ? "?refresh=1" : ""}`)
        .then(setData)
        .catch((e) => setErr(e.message))
        .finally(() => setBusy(false));
    },
    [subjectId],
  );
  useEffect(() => load(), [load]);

  const save = async () => {
    if (!box.current || !data) return;
    setSaving(true);
    try {
      const svg = box.current.querySelector("svg")!;
      // Rasterise at the poster's natural size, not the on-screen scaled size.
      const prev = svg.getAttribute("style");
      svg.setAttribute("style", "");
      const png = await rasterise(box.current);
      if (prev) svg.setAttribute("style", prev);
      if (!png) throw new Error("couldn't render the poster");
      const r = await api("/export", { json: { name: `${data.title} cheat sheet`, png } });
      toast(`Saved to ${r.path.replace(/^.*\/(Downloads\/)/, "$1")}`, true);
    } catch (e: any) {
      setErr(e.message);
    }
    setSaving(false);
  };

  return (
    <>
      <TopBar
        crumbs={[{ label: data?.title ?? "Subject", href: `#/subject/${subjectId}` }, { label: "Visual cheat sheet" }]}
        right={
          data && (
            <>
              <button className="btn sm quiet" onClick={() => load(true)} disabled={busy}>
                <RefreshCw size={14} /> Rewrite
              </button>
              <button className="btn sm" onClick={save} disabled={saving}>
                <Download size={14} /> {saving ? "Saving…" : "Save as PNG"}
              </button>
            </>
          )
        }
      />
      <div className="scroll">
        <div className="page wide" style={{ maxWidth: 1400 }}>
          {err && <p className="err">{err}</p>}
          {busy && !data && (
            <div className="row muted small" style={{ gap: 12, padding: "40px 0" }}>
              <span className="typing"><i /><i /><i /></span>
              Writing a gist and key formula for every concept…
            </div>
          )}
          {data && data.concepts.length === 0 && <p className="muted">This subject has no concepts yet.</p>}
          {data && data.concepts.length > 0 && (
            <>
              <div ref={box} className="poster-frame">
                <PosterSvg data={data} />
              </div>
              <div style={{ marginTop: 14 }}><Legend /></div>
            </>
          )}
        </div>
      </div>
    </>
  );
}
