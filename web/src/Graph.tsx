// Two views of the knowledge graph:
//  - DagMap: layered prerequisite map (foundations on top) for a subject or lesson plan.
//  - ForceGraph: Obsidian-style canvas graph across everything you've learned.
import dagre from "@dagrejs/dagre";
import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Concept } from "./api";

export type MapConcept = Pick<Concept, "id" | "label" | "state" | "inferred" | "root"> &
  Partial<Concept> & { subject_id?: number; subject?: string };
type Edge = { from_id: number; to_id: number };

export const tone = (c: MapConcept) =>
  c.state === "known"
    ? "known"
    : c.state === "taught"
      ? "taught"
      : c.state === "weak" || c.inferred === "weak"
        ? "weak"
        : "new";

export const STATE_LABEL = { known: "Known", taught: "Learning", weak: "Needs work", new: "Not started" } as const;

/** Drop edges implied by longer paths (a→c when a→b→c exists): same meaning, far less clutter. */
export function reduce(edges: Edge[]) {
  const out = new Map<number, number[]>();
  for (const e of edges) out.set(e.from_id, [...(out.get(e.from_id) ?? []), e.to_id]);
  const reachIndirect = (from: number, to: number) => {
    const stack = (out.get(from) ?? []).filter((n) => n !== to);
    const seen = new Set<number>();
    while (stack.length) {
      const n = stack.pop()!;
      if (n === to) return true;
      if (seen.has(n)) continue;
      seen.add(n);
      stack.push(...(out.get(n) ?? []));
    }
    return false;
  };
  return edges.filter((e) => !reachIndirect(e.from_id, e.to_id));
}

// ── DagMap ────────────────────────────────────────────────────────────────
const FONT = '500 13px "Inter Variable", "Inter", system-ui, sans-serif';
let ctx: CanvasRenderingContext2D | null = null;
function measure(t: string) {
  ctx ??= document.createElement("canvas").getContext("2d");
  if (!ctx) return t.length * 7;
  ctx.font = FONT;
  return ctx.measureText(t).width;
}
function wrap(label: string, max: number): string[] {
  const lines: string[] = [];
  let cur = "";
  for (const w of label.split(/\s+/)) {
    const next = cur ? `${cur} ${w}` : w;
    if (measure(next) > max && cur) {
      lines.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines.length > 2 ? [lines[0], lines.slice(1).join(" ").slice(0, 22) + "…"] : lines;
}
function curve(pts: { x: number; y: number }[]) {
  if (pts.length < 3) return `M${pts[0].x},${pts[0].y} L${pts.at(-1)!.x},${pts.at(-1)!.y}`;
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i].x + pts[i + 1].x) / 2;
    const my = (pts[i].y + pts[i + 1].y) / 2;
    d += ` Q${pts[i].x},${pts[i].y} ${mx},${my}`;
  }
  return d + ` L${pts.at(-1)!.x},${pts.at(-1)!.y}`;
}

export function DagMap({
  concepts,
  edges,
  onSelect,
  selected,
  animate = false,
  fit = false,
  narrow = false,
  maxHeight,
  badEdges,
  keepAllEdges = false,
}: {
  badEdges?: Set<string>; // "from-to" pairs to highlight as mistakes
  keepAllEdges?: boolean;
  concepts: MapConcept[];
  edges: Edge[];
  onSelect?: (c: MapConcept) => void;
  selected?: number;
  animate?: boolean;
  fit?: boolean;
  narrow?: boolean;
  maxHeight?: number;
}) {
  const LINE = 17;
  const PX = 12;
  const PY = 8;
  const DOT = 14; // room for the state dot
  const layout = useMemo(() => {
    const g = new dagre.graphlib.Graph();
    // In a narrow pane, a sparsely linked map reads better stacked than as one wide row.
    const sparse = narrow && edges.length < concepts.length / 2;
    g.setGraph({
      rankdir: sparse ? "LR" : "TB",
      nodesep: narrow ? 12 : 22,
      ranksep: narrow ? 34 : 48,
      marginx: 10,
      marginy: 10,
    });
    g.setDefaultEdgeLabel(() => ({}));
    const lines = new Map<number, string[]>();
    for (const c of concepts) {
      const l = wrap(c.label, narrow ? 104 : 160);
      lines.set(c.id, l);
      g.setNode(String(c.id), { width: Math.max(...l.map(measure)) + PX * 2 + DOT, height: l.length * LINE + PY * 2 });
    }
    for (const e of keepAllEdges ? edges : reduce(edges)) g.setEdge(String(e.from_id), String(e.to_id));
    dagre.layout(g);
    const gr = g.graph();
    return {
      w: gr.width ?? 0,
      h: gr.height ?? 0,
      nodes: concepts.map((c) => ({ c, lines: lines.get(c.id) as string[], ...g.node(String(c.id)) })),
      edges: g.edges().map((e) => ({ id: `${e.v}-${e.w}`, y: g.node(e.v).y, points: g.edge(e).points })),
    };
  }, [concepts, edges, narrow, keepAllEdges]);

  const box = useRef<HTMLDivElement>(null);
  const [avail, setAvail] = useState(0);
  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setAvail(e.contentRect.width));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  // Wide maps scroll horizontally: open them centred rather than flush left.
  useEffect(() => {
    const el = box.current;
    if (el && el.scrollWidth > el.clientWidth) el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
  }, [avail, layout]);
  let scale = 1;
  if (avail) {
    const byW = avail / (layout.w || 1);
    scale = fit
      ? Math.max(0.5, Math.min(1, byW, maxHeight ? maxHeight / (layout.h || 1) : Infinity))
      : Math.min(1, Math.max(0.85, byW));
  }
  if (!concepts.length) return null;
  const maxY = layout.h || 1;

  return (
    <div ref={box} className={`dag${animate ? " draw" : ""}`} style={{ maxHeight: fit ? undefined : maxHeight }}>
      <svg
        viewBox={`0 0 ${layout.w} ${layout.h}`}
        width={layout.w * scale}
        height={layout.h * scale}
        role="img"
        aria-label={`Map of ${concepts.length} concepts`}
      >
        {layout.edges.map((e) => (
          <path key={e.id} className={`dag-edge${badEdges?.has(e.id) ? " bad" : ""}`} d={curve(e.points)} pathLength={1} style={{ animationDelay: `${200 + (e.y / maxY) * 800}ms` }} />
        ))}
        {layout.nodes.map(({ c, lines, x, y, width, height }) => {
          const t = tone(c);
          const left = x - width / 2;
          const top = y - height / 2;
          return (
            <g
              key={c.id}
              className={`dag-node ${t}${c.root ? " root" : ""}${(c as any).external ? " ext" : ""}${onSelect ? " clickable" : ""}${selected === c.id ? " sel" : ""}`}
              style={{ animationDelay: `${(y / maxY) * 800}ms` }}
              onClick={onSelect ? () => onSelect(c) : undefined}
              onKeyDown={onSelect ? (e) => (e.key === "Enter" || e.key === " ") && onSelect(c) : undefined}
              tabIndex={onSelect ? 0 : undefined}
              role={onSelect ? "button" : undefined}
              aria-label={onSelect ? `${c.label}: ${STATE_LABEL[t]}` : undefined}
            >
              <title>{(c as any).external ? `${c.label}: from ${(c as any).external.title}. Click to open.` : `${c.label}${c.root ? " (foundation)" : ""}: ${STATE_LABEL[t]}`}</title>
              <rect className="pill" x={left} y={top} width={width} height={height} rx={height > 36 ? 10 : height / 2} />
              <circle className={`sdot ${t}`} cx={left + PX + 3} cy={y} r={3.5} />
              {lines.map((l: string, i: number) => (
                <text key={i} x={left + PX + DOT} y={top + PY + LINE * (i + 0.74)}>
                  {l}
                </text>
              ))}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** Subject/lesson wrapper with an empty state. */
export function Graph({
  concepts,
  edges,
  small,
  onSelect,
  selected,
}: {
  concepts: Concept[];
  edges: Edge[];
  small?: boolean;
  onSelect?: (c: Concept) => void;
  selected?: number;
}) {
  if (!concepts.length)
    return <p className="map-empty">Concepts appear here as the tutor maps the topic, with foundations at the top.</p>;
  return (
    <DagMap
      concepts={concepts}
      edges={edges}
      fit={small}
      narrow={small}
      onSelect={onSelect as (c: MapConcept) => void}
      selected={selected}
      maxHeight={small ? 420 : 760}
      animate={!small}
    />
  );
}

export function Legend() {
  return (
    <div className="legend">
      {(["known", "taught", "weak", "new"] as const).map((k) => (
        <span key={k}>
          <i className={`dot ${k}`} />
          {STATE_LABEL[k]}
        </span>
      ))}
    </div>
  );
}

// ── ForceGraph ────────────────────────────────────────────────────────────
interface FNode extends SimulationNodeDatum {
  id: number;
  c: MapConcept;
  r: number;
  deg: number;
}
type FLink = SimulationLinkDatum<FNode> & { kind?: string };

function readColors() {
  const s = getComputedStyle(document.documentElement);
  const v = (n: string) => s.getPropertyValue(n).trim();
  return {
    bg: v("--bg"),
    line: v("--surface-2"),
    text: v("--text-2"),
    faint: v("--faint"),
    known: v("--accent"),
    taught: v("--teal"),
    weak: v("--rose"),
    newc: v("--muted"),
  };
}

export type CrossLink = { from_id: number; to_id: number; kind: string; note?: string };

/** Andrew's monotone chain convex hull. */
function convexHull(points: [number, number][]): [number, number][] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [];
  for (const pt of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], pt) <= 0) lower.pop();
    lower.push(pt);
  }
  const upper: [number, number][] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const pt = p[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], pt) <= 0) upper.pop();
    upper.push(pt);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

export function fieldPalette() {
  const css = (v: string) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  return [css("--accent"), css("--teal"), "#f2b45a", "#6aa9ff", css("--rose"), "#7bd88f", "#c38bff", "#ffb86b"];
}

/** Fallback tint per field when no library-wide assignment is given: derived from the name. */
export function fieldColor(field: string, _fields?: string[], _colors?: unknown) {
  const css = (v: string) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const palette = [css("--accent"), css("--teal"), "#f2b45a", "#6aa9ff", "#7bd88f", "#c38bff", "#ffb86b", css("--rose")];
  let h = 0;
  for (const ch of field) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return palette[h % palette.length];
}

export function ForceGraph({
  concepts,
  edges,
  links: cross = [],
  groupPath,
  showGroups = true,
  colorOfField,
  ambient = false,
  onSelect,
  selected,
  padLeft = 0,
}: {
  padLeft?: number; // px covered by an overlay panel on the left; the view fits beside it
  concepts: MapConcept[];
  edges: Edge[];
  links?: CrossLink[]; // connections across subjects
  // Library position of a concept: [field, area, subject]. Drives clustering and the group regions.
  groupPath?: (c: MapConcept) => string[];
  showGroups?: boolean;
  colorOfField?: (field: string) => string;

  ambient?: boolean; // slow drift, no interaction (home background)
  onSelect?: (c: MapConcept | null) => void;
  selected?: number | null;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const state = useRef({
    k: 1,
    tx: 0,
    ty: 0,
    hover: null as FNode | null,
    drag: null as FNode | null,
    pan: null as { x: number; y: number; tx: number; ty: number } | null,
    moved: false,
    angle: 0,
    selected: null as number | null,
  });
  state.current.selected = selected ?? null;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  useEffect(() => {
    const cv = canvas.current!;
    const g = cv.getContext("2d")!;
    let colors = readColors();
    const mo = new MutationObserver(() => (colors = readColors()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    const byId = new Map<number, FNode>();
    const nodes: FNode[] = concepts.map((c) => {
      const n: FNode = { id: c.id, c, r: 4, deg: 0 };
      byId.set(c.id, n);
      return n;
    });
    const links: FLink[] = [
      ...edges
        .filter((e) => byId.has(e.from_id) && byId.has(e.to_id))
        .map((e) => ({ source: byId.get(e.from_id)!, target: byId.get(e.to_id)! })),
      ...cross
        .filter((e) => byId.has(e.from_id) && byId.has(e.to_id))
        .map((e) => ({ source: byId.get(e.from_id)!, target: byId.get(e.to_id)!, kind: e.kind })),
    ];
    // Clusters: areas (field › area) sit on a ring, ordered so a field's areas are neighbours; each
    // subject gets its own anchor around its area's. Nodes drift toward their subject's anchor.
    const pathOf = new Map<number, { field: string; area: string; subject: string }>();
    for (const c of concepts) {
      const p = groupPath ? groupPath(c) : [];
      const field = p[0] ?? "Unfiled";
      const area = p.length >= 2 ? `${p[0]} › ${p[1]}` : field;
      pathOf.set(c.id, { field, area, subject: `${area}|${p[2] ?? p[p.length - 1] ?? ""}` });
    }
    const areaKeys = [...new Set([...pathOf.values()].map((x) => x.area))].sort();
    const ring = areaKeys.length > 1 ? 170 + 95 * Math.sqrt(areaKeys.length) : 0;
    const anchors = new Map<string, { x: number; y: number }>();
    areaKeys.forEach((area, i) => {
      const a = (i / Math.max(1, areaKeys.length)) * Math.PI * 2;
      const ax = Math.cos(a) * ring;
      const ay = Math.sin(a) * ring;
      const subjects = [...new Set([...pathOf.values()].filter((x) => x.area === area).map((x) => x.subject))].sort();
      const r2 = subjects.length > 1 ? 70 + 34 * Math.sqrt(subjects.length) : 0;
      subjects.forEach((sub, j) => {
        const b = (j / subjects.length) * Math.PI * 2 + a;
        anchors.set(sub, { x: ax + Math.cos(b) * r2, y: ay + Math.sin(b) * r2 });
      });
    });
    const anchorOf = (n: FNode) => (groupPath ? anchors.get(pathOf.get(n.id)!.subject) : undefined) ?? { x: 0, y: 0 };
    const neighbors = new Map<number, Set<number>>();
    for (const l of links) {
      const a = l.source as FNode;
      const b = l.target as FNode;
      a.deg++;
      b.deg++;
      if (!neighbors.has(a.id)) neighbors.set(a.id, new Set());
      if (!neighbors.has(b.id)) neighbors.set(b.id, new Set());
      neighbors.get(a.id)!.add(b.id);
      neighbors.get(b.id)!.add(a.id);
    }
    for (const n of nodes) n.r = 3.2 + Math.sqrt(n.deg) * 1.7 + (n.c.root ? 1 : 0);

    const sim: Simulation<FNode, FLink> = forceSimulation(nodes)
      .force(
        "link",
        forceLink<FNode, FLink>(links)
          .distance((l) => (l.kind ? 90 : 38))
          .strength((l) => (l.kind === "same" ? 0.35 : l.kind ? 0.12 : 0.7)),
      )
      .force("charge", forceManyBody().strength(-70).distanceMax(320))
      .force("center", forceCenter(0, 0))
      .force("x", forceX<FNode>((n) => anchorOf(n).x).strength(groupPath ? 0.13 : 0.07))
      .force("y", forceY<FNode>((n) => anchorOf(n).y).strength(groupPath ? 0.13 : 0.07))
      .force("collide", forceCollide<FNode>().radius((n) => n.r + 4))
      .alphaDecay(0.03)
      .stop();
    for (let i = 0; i < 220; i++) sim.tick(); // settle before the first frame
    sim.restart().alpha(0.05);

    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    let w = 0;
    let h = 0;
    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      w = cv.clientWidth;
      h = cv.clientHeight;
      cv.width = w * dpr;
      cv.height = h * dpr;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const fit = () => {
      if (!nodes.length || !w) return;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const n of nodes) {
        x0 = Math.min(x0, n.x!); y0 = Math.min(y0, n.y!); x1 = Math.max(x1, n.x!); y1 = Math.max(y1, n.y!);
      }
      const pad = ambient ? 60 : 90;
      const k = Math.min((w - padLeft - pad * 2) / (x1 - x0 || 1), (h - pad * 2) / (y1 - y0 || 1));
      const s = state.current;
      s.k = Math.min(ambient ? 2.8 : 1.8, Math.max(0.3, ambient ? k * 1.1 : k));
      s.tx = -((x0 + x1) / 2) * s.k + padLeft / 2;
      s.ty = -((y0 + y1) / 2) * s.k;
    };
    resize();
    fit();
    const ro = new ResizeObserver(() => {
      resize();
      fit();
    });
    ro.observe(cv);

    const toWorld = (px: number, py: number) => {
      const s = state.current;
      let x = (px - w / 2 - s.tx) / s.k;
      let y = (py - h / 2 - s.ty) / s.k;
      if (s.angle) {
        const c = Math.cos(-s.angle), sn = Math.sin(-s.angle);
        [x, y] = [x * c - y * sn, x * sn + y * c];
      }
      return { x, y };
    };
    const hit = (px: number, py: number) => {
      const p = toWorld(px, py);
      let best: FNode | null = null;
      let bd = Infinity;
      for (const n of nodes) {
        const d = Math.hypot(n.x! - p.x, n.y! - p.y);
        if (d < n.r + 6 / state.current.k && d < bd) {
          bd = d;
          best = n;
        }
      }
      return best;
    };

    const draw = () => {
      const s = state.current;
      if (ambient && !reduced) s.angle += 0.0002;
      g.clearRect(0, 0, w, h);
      g.save();
      g.translate(w / 2 + s.tx, h / 2 + s.ty);
      g.scale(s.k, s.k);
      g.rotate(s.angle);

      // Ambient: keep dots a constant on-screen size however far we zoom, and fade
      // everything near the middle so the prompt sits on clear space.
      const rScale = ambient ? Math.min(1, 1.5 / s.k) : 1;
      const centreFade = (x: number, y: number) => {
        if (!ambient) return 1;
        const c = Math.cos(s.angle), sn = Math.sin(s.angle);
        const sx = (x * c - y * sn) * s.k + s.tx;
        const sy = (x * sn + y * c) * s.k + s.ty + h * 0.06;
        const d = Math.hypot(sx / (w * 0.34), sy / (h * 0.3));
        return Math.max(0.06, Math.min(1, (d - 0.55) / 0.6));
      };
      const focus = s.hover ?? (s.selected != null ? (byId.get(s.selected) ?? null) : null);
      const near = focus ? (neighbors.get(focus.id) ?? new Set<number>()) : null;

      // Group regions: a tinted area per field › area, and a fainter outline per subject inside it.
      const regions: { key: string; label: string; field: string; top: number; cx: number; level: number }[] = [];
      if (!ambient && groupPath && showGroups) {
        const drawRegion = (members: FNode[], pad: number, color: string, fillA: number, strokeA: number, dashed: boolean) => {
          const pts: [number, number][] = [];
          for (const n of members)
            for (let i = 0; i < 12; i++) {
              const a = (i / 12) * Math.PI * 2;
              pts.push([n.x! + Math.cos(a) * (pad + n.r), n.y! + Math.sin(a) * (pad + n.r)]);
            }
          const hull = convexHull(pts);
          if (hull.length < 3) return;
          g.beginPath();
          for (let i = 0; i < hull.length; i++) {
            const [x0, y0] = hull[i];
            const [x1, y1] = hull[(i + 1) % hull.length];
            const mx = (x0 + x1) / 2;
            const my = (y0 + y1) / 2;
            if (i === 0) g.moveTo(mx, my);
            else g.quadraticCurveTo(x0, y0, mx, my);
          }
          const [fx, fy] = hull[0];
          const [sx2, sy2] = hull[1];
          g.quadraticCurveTo(fx, fy, (fx + sx2) / 2, (fy + sy2) / 2);
          g.closePath();
          g.globalAlpha = fillA;
          g.fillStyle = color;
          g.fill();
          g.globalAlpha = strokeA;
          g.strokeStyle = color;
          g.lineWidth = 1.2 / s.k;
          g.setLineDash(dashed ? [4 / s.k, 4 / s.k] : []);
          g.stroke();
          g.setLineDash([]);
        };
        for (const area of areaKeys) {
          const members = nodes.filter((n) => pathOf.get(n.id)!.area === area);
          if (!members.length) continue;
          const field = pathOf.get(members[0].id)!.field;
          const color = (colorOfField ?? fieldColor)(field);
          drawRegion(members, 30, color, 0.06, 0.4, false);
          const subjects = [...new Set(members.map((n) => pathOf.get(n.id)!.subject))];
          if (subjects.length > 1)
            for (const sub of subjects) {
              const sm = members.filter((n) => pathOf.get(n.id)!.subject === sub);
              drawRegion(sm, 14, color, 0.05, 0.3, true);
              regions.push({
                key: sub,
                label: sub.split("|")[1],
                field,
                top: Math.min(...sm.map((n) => n.y! - n.r)) - 14,
                cx: sm.reduce((t, n) => t + n.x!, 0) / sm.length,
                level: 2,
              });
            }
          else
            regions.push({
              key: `${area}|sub`,
              label: subjects[0].split("|")[1],
              field,
              top: Math.min(...members.map((n) => n.y! - n.r)) - 14,
              cx: members.reduce((t, n) => t + n.x!, 0) / members.length,
              level: 2,
            });
          regions.push({
            key: area,
            label: area,
            field,
            top: Math.min(...members.map((n) => n.y! - n.r)) - 30,
            cx: members.reduce((t, n) => t + n.x!, 0) / members.length,
            level: 1,
          });
        }
      }

      g.lineWidth = 1 / s.k;
      const dim = ambient ? 0.55 : 1;
      for (const l of links) {
        const a = l.source as FNode;
        const b = l.target as FNode;
        const lit = !!focus && (a === focus || b === focus);
        g.globalAlpha = (focus ? (lit ? 0.95 : 0.12) : l.kind === "related" ? 0.45 : 0.7) * dim * Math.min(centreFade(a.x!, a.y!), centreFade(b.x!, b.y!));
        g.strokeStyle = lit ? colors.known : l.kind === "same" ? colors.known : l.kind === "prerequisite" ? colors.taught : colors.line;
        g.setLineDash(l.kind ? [5 / s.k, 4 / s.k] : []);
        g.beginPath();
        g.moveTo(a.x!, a.y!);
        g.lineTo(b.x!, b.y!);
        g.stroke();
        g.setLineDash([]);
      }
      for (const n of nodes) {
        const t = tone(n.c);
        const isFocus = focus === n;
        const fade = (focus && !isFocus && !near?.has(n.id) ? 0.22 : 1) * dim * centreFade(n.x!, n.y!);
        const r = n.r * rScale;
        if (t === "known") {
          g.globalAlpha = 0.2 * fade;
          g.fillStyle = colors.known;
          g.beginPath();
          g.arc(n.x!, n.y!, r + 4.5 * rScale, 0, Math.PI * 2);
          g.fill();
        }
        g.globalAlpha = fade;
        g.beginPath();
        g.arc(n.x!, n.y!, r + (isFocus ? 1.5 : 0), 0, Math.PI * 2);
        if (t === "new") {
          g.fillStyle = colors.bg;
          g.fill();
          g.strokeStyle = colors.newc;
          g.lineWidth = 1.3 / s.k;
          g.stroke();
        } else {
          g.fillStyle = colors[t];
          g.fill();
        }
      }
      // Region labels: field › area above each region; subject names inside, once zoomed in a little.
      if (regions.length) {
        g.textAlign = "center";
        g.textBaseline = "bottom";
        for (const r of regions) {
          if (r.level === 1) {
            g.globalAlpha = 0.95;
            g.fillStyle = (colorOfField ?? fieldColor)(r.field);
            g.font = `600 ${13 / s.k}px 'Inter Variable', Inter, system-ui, sans-serif`;
            g.fillText(r.label, r.cx, r.top - 6 / s.k);
          } else {
            const a = Math.max(0, Math.min(0.85, (s.k - 0.55) / 0.4));
            if (a < 0.03) continue;
            g.globalAlpha = a;
            g.fillStyle = colors.text;
            g.font = `500 ${11.5 / s.k}px 'Inter Variable', Inter, system-ui, sans-serif`;
            g.fillText(r.label, r.cx, r.top + 2 / s.k);
          }
        }
      }
      // Labels fade in with zoom (as in Obsidian); the hovered neighbourhood is always labelled.
      // Ambient mode is pure atmosphere: no labels.
      if (!ambient) {
        g.textAlign = "center";
        g.textBaseline = "top";
        const zoomAlpha = Math.max(0, Math.min(1, (s.k - 1.05) / 0.6));
        // Greedy collision avoidance: the hovered neighbourhood first, then the best-connected concepts;
        // a label that would overlap one already drawn is skipped (hover a node to see its name).
        const order = [...nodes].sort((a, b) => {
          const pa = a === focus ? 2 : near?.has(a.id) ? 1 : 0;
          const pb = b === focus ? 2 : near?.has(b.id) ? 1 : 0;
          return pb - pa || b.deg - a.deg;
        });
        const placed: [number, number, number, number][] = [];
        const size = 12 / Math.max(s.k, 0.7);
        for (const n of order) {
          const isFocus = focus === n;
          const isNear = !!near?.has(n.id);
          const a = isFocus || isNear ? 1 : focus ? zoomAlpha * 0.2 : zoomAlpha * 0.8;
          if (a < 0.02) continue;
          g.font = `${isFocus ? 600 : 500} ${size}px 'Inter Variable', Inter, system-ui, sans-serif`;
          const tw = g.measureText(n.c.label).width;
          const x0 = n.x! - tw / 2 - 2 / s.k;
          const y0 = n.y! + n.r + 4 / s.k;
          const box: [number, number, number, number] = [x0, y0, x0 + tw + 4 / s.k, y0 + size * 1.2];
          const hits = placed.some((p) => box[0] < p[2] && box[2] > p[0] && box[1] < p[3] && box[3] > p[1]);
          if (hits && !isFocus) continue;
          placed.push(box);
          g.globalAlpha = a;
          g.fillStyle = isFocus || isNear ? colors.text : colors.faint;
          g.fillText(n.c.label, n.x!, y0);
        }
      }
      g.restore();
      g.globalAlpha = 1;
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);

    const pos = (e: MouseEvent) => {
      const r = cv.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const onDown = (e: MouseEvent) => {
      const p = pos(e);
      const n = hit(p.x, p.y);
      const s = state.current;
      s.moved = false;
      if (n) {
        s.drag = n;
        n.fx = n.x;
        n.fy = n.y;
        sim.alphaTarget(0.25).restart();
      } else {
        s.pan = { x: p.x, y: p.y, tx: s.tx, ty: s.ty };
        cv.style.cursor = "grabbing";
      }
    };
    const onMove = (e: MouseEvent) => {
      const p = pos(e);
      const s = state.current;
      if (s.drag) {
        const wpt = toWorld(p.x, p.y);
        s.drag.fx = wpt.x;
        s.drag.fy = wpt.y;
        s.moved = true;
      } else if (s.pan) {
        s.tx = s.pan.tx + (p.x - s.pan.x);
        s.ty = s.pan.ty + (p.y - s.pan.y);
        if (Math.abs(p.x - s.pan.x) + Math.abs(p.y - s.pan.y) > 3) s.moved = true;
      } else if (e.target === cv) {
        s.hover = hit(p.x, p.y);
        cv.style.cursor = s.hover ? "pointer" : "grab";
      }
    };
    const onUp = () => {
      const s = state.current;
      if (s.drag) {
        s.drag.fx = null;
        s.drag.fy = null;
        sim.alphaTarget(0);
        if (!s.moved) onSelectRef.current?.(s.drag.c);
      } else if (s.pan && !s.moved) onSelectRef.current?.(null);
      if (s.pan) cv.style.cursor = "grab";
      s.drag = null;
      s.pan = null;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const s = state.current;
      const p = pos(e);
      const k = Math.min(4, Math.max(0.2, s.k * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018))));
      const cx = p.x - w / 2;
      const cy = p.y - h / 2;
      s.tx = cx - ((cx - s.tx) * k) / s.k;
      s.ty = cy - ((cy - s.ty) * k) / s.k;
      s.k = k;
    };
    const onLeave = () => (state.current.hover = null);
    if (!ambient) {
      cv.addEventListener("mousedown", onDown);
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
      cv.addEventListener("wheel", onWheel, { passive: false });
      cv.addEventListener("mouseleave", onLeave);
      cv.style.cursor = "grab";
    }
    return () => {
      cancelAnimationFrame(raf);
      sim.stop();
      ro.disconnect();
      mo.disconnect();
      cv.removeEventListener("mousedown", onDown);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      cv.removeEventListener("wheel", onWheel);
      cv.removeEventListener("mouseleave", onLeave);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [concepts, edges, cross, ambient, showGroups]);

  return <canvas ref={canvas} aria-label={`Graph of ${concepts.length} concepts`} role="img" />;
}
