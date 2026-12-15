// Draws the panels of a scene. Positions glide between steps, so a swap looks like a swap and a
// pointer looks like it moves.
import { useEffect, useId, useReducer, useRef } from "react";
import type { ArrayPanel, DictPanel, GridPanel, Link, NodesPanel, Panel, Pointer } from "./scene";

type Pos = Record<string, { x: number; y: number }>;
const ease = (p: number) => (p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2);

/** Interpolate keyed positions towards `target` whenever it changes. New keys appear in place. */
function useGlide(target: Pos, ms: number): Pos {
  const st = useRef({ from: target, to: target, sig: "", t0: 0 });
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const now = performance.now();
  const at = (t: number): Pos => {
    const s = st.current;
    const p = ms <= 0 ? 1 : Math.min(1, (t - s.t0) / ms);
    if (p >= 1) return s.to;
    const e = ease(p);
    const out: Pos = {};
    for (const k in s.to) {
      const a = s.from[k] ?? s.to[k];
      const b = s.to[k];
      out[k] = { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e };
    }
    return out;
  };
  const sig = JSON.stringify(target);
  if (sig !== st.current.sig) {
    const from = st.current.sig ? at(now) : target;
    st.current = { from, to: target, sig, t0: now };
  }
  const moving = ms > 0 && now - st.current.t0 < ms;
  useEffect(() => {
    if (!moving) return;
    const id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  });
  return at(now);
}

const MONO = "var(--mono)";

function PointerLabel({ x, y, p, below = false, arrow = true }: { x: number; y: number; p: Pointer; below?: boolean; arrow?: boolean }) {
  return (
    <g transform={`translate(${x},${y})`} className="tr-ptr">
      <text textAnchor="middle" y={below ? 13 : -6} fontSize={12} fontWeight={600} fontFamily={MONO} fill={p.color}>
        {p.name}
      </text>
      {arrow && <path d={below ? "M0,-4 L-4,2 L4,2 Z" : "M0,3 L-4,-3 L4,-3 Z"} fill={p.color} />}
    </g>
  );
}

// ── Array ──────────────────────────────────────────────────────────────────
function ArrayView({ p, ms }: { p: ArrayPanel; ms: number }) {
  const { cw, cells } = p;
  const rowOf = (q: Pointer) => p.pointers.filter((o) => o.at === q.at).indexOf(q);
  const rows = Math.max(0, ...p.pointers.map((q) => rowOf(q) + 1));
  const ptrZone = 8 + rows * 18;
  const barZone = p.bars ? 96 : 0;
  const top = ptrZone + barZone;
  const CH = 40;
  const target: Pos = {};
  cells.forEach((c, i) => (target[`c${c.key}`] = { x: (i + 1) * cw, y: 0 }));
  for (const q of p.pointers) target[`p${q.name}`] = { x: ((q.at as number) + 1.5) * cw, y: ptrZone - 4 - rowOf(q) * 18 };
  const pos = useGlide(target, ms);
  const pointed = new Map<number, string>();
  for (const q of p.pointers) if (!pointed.has(q.at as number)) pointed.set(q.at as number, q.color);
  const inRange = (i: number) => !p.range || (i >= p.range[0] && i <= p.range[1]);
  const fs = (t: string) => (t.length > 5 ? 11 : t.length > 3 ? 12.5 : 14);
  return (
    <svg viewBox={`0 0 ${p.w} ${p.h}`} width={p.w} className="tr-svg" role="img" aria-label={`${p.label}: ${cells.map((c) => c.text).join(", ")}`}>
      {!cells.length && (
        <text x={cw * 1.5} y={top + 25} fontSize={12.5} fill="var(--faint)" textAnchor="middle">
          empty
        </text>
      )}
      {p.range && p.range[1] >= p.range[0] && (
        <rect x={(p.range[0] + 1) * cw - 3} y={top - 3} width={(p.range[1] - p.range[0] + 1) * cw + 6} height={CH + 6} rx={9} fill="var(--accent-soft)" />
      )}
      {cells.map((c, i) => {
        const at = pos[`c${c.key}`] ?? target[`c${c.key}`];
        const col = pointed.get(i);
        return (
          <g key={c.key} transform={`translate(${at.x},0)`} opacity={inRange(i) ? 1 : 0.38} className="tr-pop">
            {p.bars > 0 && c.num != null && (
              <rect x={cw * 0.18} y={top - 8 - Math.max(3, (c.num / p.bars) * 84)} width={cw * 0.64} height={Math.max(3, (c.num / p.bars) * 84)} rx={3} fill={c.changed ? "var(--amber)" : (col ?? "var(--surface-2)")} opacity={col || c.changed ? 0.9 : 1} />
            )}
            <rect x={2} y={top} width={cw - 4} height={CH} rx={7} fill={c.changed ? "var(--amber-soft)" : "var(--surface)"} stroke={c.changed ? "var(--amber)" : (col ?? "var(--line)")} strokeWidth={col || c.changed ? 1.8 : 1} />
            <text x={cw / 2} y={top + CH / 2 + 5} textAnchor="middle" fontSize={fs(c.text)} fontFamily={MONO} fill="var(--text)">
              {c.text}
            </text>
          </g>
        );
      })}
      {cells.map((_, i) => (
        <text key={i} x={(i + 1.5) * cw} y={top + CH + 14} textAnchor="middle" fontSize={10.5} fill="var(--faint)" fontFamily={MONO}>
          {i}
        </text>
      ))}
      {p.tags.map((t) => (
        <text key={t.text} x={(t.index + 1.5) * cw} y={top + CH + 28} textAnchor="middle" fontSize={10.5} fill="var(--muted)">
          {t.text}
        </text>
      ))}
      {p.pointers.map((q) => {
        const at = pos[`p${q.name}`] ?? target[`p${q.name}`];
        return <PointerLabel key={q.name} x={at.x} y={at.y} p={q} arrow={rowOf(q) === 0} />;
      })}
    </svg>
  );
}

// ── Grid ───────────────────────────────────────────────────────────────────
function GridView({ p, ms }: { p: GridPanel; ms: number }) {
  const { cw, ch, rows } = p;
  const X = 34;
  const Y = 22;
  const cols = Math.max(1, ...rows.map((r) => r.length));
  const target: Pos = {};
  for (const c of p.cursors) target[`k${c.label}`] = { x: X + c.c * cw, y: Y + c.r * ch };
  for (const q of p.rowPtrs) target[`r${q.name}`] = { x: X + cols * cw + 8, y: Y + (q.at as number) * ch + ch / 2 };
  const pos = useGlide(target, ms);
  return (
    <svg viewBox={`0 0 ${p.w} ${p.h}`} width={p.w} className="tr-svg" role="img" aria-label={`${p.label} grid`}>
      {Array.from({ length: cols }, (_, c) => (
        <text key={c} x={X + c * cw + cw / 2} y={Y - 7} textAnchor="middle" fontSize={10.5} fill="var(--faint)" fontFamily={MONO}>
          {c}
        </text>
      ))}
      {rows.map((row, r) => (
        <g key={r}>
          <text x={X - 9} y={Y + r * ch + ch / 2 + 4} textAnchor="end" fontSize={10.5} fill="var(--faint)" fontFamily={MONO}>
            {r}
          </text>
          {row.map((c, i) => (
            <g key={i}>
              <rect x={X + i * cw + 1} y={Y + r * ch + 1} width={cw - 2} height={ch - 2} rx={5} fill={c.changed ? "var(--amber-soft)" : "var(--surface)"} stroke={c.changed ? "var(--amber)" : "var(--line)"} />
              <text x={X + i * cw + cw / 2} y={Y + r * ch + ch / 2 + 4.5} textAnchor="middle" fontSize={c.text.length > 3 ? 11 : 13} fontFamily={MONO} fill="var(--text)">
                {c.text}
              </text>
            </g>
          ))}
        </g>
      ))}
      {p.cursors.map((c) => {
        const at = pos[`k${c.label}`] ?? target[`k${c.label}`];
        return (
          <g key={c.label} transform={`translate(${at.x},${at.y})`}>
            <rect x={-1} y={-1} width={cw + 2} height={ch + 2} rx={6} fill="none" stroke={c.color} strokeWidth={2.2} />
          </g>
        );
      })}
      {p.cursors.map((c, i) => (
        <text key={c.label} x={X + (i * 64)} y={p.h - 1} fontSize={11.5} fontWeight={600} fontFamily={MONO} fill={c.color}>
          [{c.label}]
        </text>
      ))}
      {p.rowPtrs.map((q) => {
        const at = pos[`r${q.name}`] ?? target[`r${q.name}`];
        return (
          <g key={q.name} transform={`translate(${at.x},${at.y})`}>
            <path d="M-6,0 L0,-4 L0,4 Z" fill={q.color} />
            <text x={5} y={4} fontSize={12} fontWeight={600} fontFamily={MONO} fill={q.color}>
              {q.name}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

// ── Nodes and links: lists, trees, graphs, the recursion tree ──────────────
function NodesView({ p, ms }: { p: NodesPanel; ms: number }) {
  const uid = useId().replace(/[^a-z0-9]/gi, "");
  const box = p.kind === "list" || p.kind === "calls";
  const hw = box ? p.nw / 2 : p.nw;
  const hh = p.kind === "list" ? 17 : p.kind === "calls" ? 12 : p.nw;
  const target: Pos = {};
  for (const n of p.nodes) target[n.id] = { x: n.x, y: n.y };
  const byNode = new Map<string, Pointer[]>();
  for (const q of p.pointers) if (!q.dim) byNode.set(String(q.at), [...(byNode.get(String(q.at)) ?? []), q]);
  for (const [id, list] of byNode) {
    const n = target[id];
    if (!n) continue;
    list.forEach((q, i) => {
      target[`p:${q.name}`] = p.kind === "list" ? { x: n.x, y: n.y + hh + 8 + i * 16 + (p.nodes.find((m) => m.id === id)?.sub ? 14 : 0) } : { x: n.x + hw + 4, y: n.y - hh + 2 - i * 14 };
    });
  }
  const pos = useGlide(target, ms);
  const at = (id: string) => pos[id] ?? target[id];
  const dimmed = new Set(p.pointers.filter((q) => q.dim).map((q) => String(q.at)));

  /** Trim a segment so it starts and ends on the node outlines. */
  const edge = (l: Link) => {
    const a = at(l.from);
    const b = at(l.to);
    if (!a || !b) return null;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const cut = (ux: number, uy: number) => (box ? Math.min(Math.abs(ux) > 1e-6 ? hw / Math.abs(ux) : Infinity, Math.abs(uy) > 1e-6 ? hh / Math.abs(uy) : Infinity) : hw);
    const ux = dx / len;
    const uy = dy / len;
    if (l.back) {
      // Curved over the top: a link that skips nodes or runs back along the row.
      const bulge = -(24 + Math.min(40, Math.abs(dx) * 0.12) + (dx < 0 ? 12 : 0));
      const x1 = a.x + (dx > 0 ? 8 : -8);
      const x2 = b.x - (dx > 0 ? 8 : -8);
      return { d: `M${x1},${a.y - hh} C${x1},${a.y - hh + bulge} ${x2},${b.y - hh + bulge} ${x2},${b.y - hh - 3}`, mx: (x1 + x2) / 2, my: a.y - hh + bulge * 0.75 };
    }
    const c1 = cut(ux, uy);
    const c2 = cut(ux, uy) + (l.directed ? 3 : 0);
    // In a list, shift sideways so a next arrow and the arrow coming back don't sit on top of each other.
    const off = p.kind === "list" ? 5 : 0;
    const ox = -uy * off;
    const oy = ux * off;
    return { d: `M${a.x + ux * c1 + ox},${a.y + uy * c1 + oy} L${b.x - ux * c2 + ox},${b.y - uy * c2 + oy}`, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  };
  const state = (id: string) => p.states?.[id];

  return (
    <svg viewBox={`0 0 ${p.w} ${p.h}`} width={p.w} className="tr-svg" role="img" aria-label={p.kind === "calls" ? "Recursion tree" : `${p.kind} diagram`}>
      <defs>
        {(["n", "h", "c"] as const).map((k) => (
          <marker key={k} id={`${uid}${k}`} viewBox="0 0 10 10" refX={8} refY={5} markerWidth={7} markerHeight={7} orient="auto-start-reverse">
            <path d="M1,1 L9,5 L1,9 Z" style={{ fill: k === "n" ? "var(--muted)" : k === "h" ? "var(--accent)" : "var(--amber)" }} />
          </marker>
        ))}
      </defs>
      {p.links.map((l) => {
        if (state(l.to) === "future") return null;
        const e = edge(l);
        if (!e) return null;
        const k = l.hot ? "h" : l.changed ? "c" : "n";
        const color = l.hot ? "var(--accent)" : l.changed ? "var(--amber)" : "var(--muted)";
        return (
          <g key={l.key}>
            <path d={e.d} fill="none" stroke={color} strokeWidth={l.hot || l.changed ? 2.2 : 1.4} strokeDasharray={l.label === "prev" ? "4 3" : undefined} markerEnd={l.directed ? `url(#${uid}${k})` : undefined} opacity={state(l.to) === "done" ? 0.45 : 1} />
            {l.label && l.label !== "prev" && l.label !== "left" && l.label !== "right" && l.label !== "next" && (
              <text x={e.mx} y={e.my - 3} textAnchor="middle" fontSize={11} fontFamily={MONO} fill="var(--text-2)" className="tr-halo">
                {l.label}
              </text>
            )}
          </g>
        );
      })}
      {p.kind === "list" &&
        p.nulls.map((id) => {
          const a = at(id);
          return a ? (
            <text key={`z${id}`} x={a.x + hw + 5} y={a.y - hh + 3} fontSize={12.5} fill="var(--faint)">
              ∅
            </text>
          ) : null;
        })}
      {p.nodes.map((n) => {
        const a = at(n.id);
        const st = state(n.id);
        if (st === "future") return null;
        const ptr = byNode.get(n.id)?.[0];
        const stroke = n.changed ? "var(--amber)" : st === "top" || st === "active" ? "var(--accent)" : (ptr?.color ?? (n.ring && p.kind === "graph" ? "var(--amber)" : "var(--line)"));
        const fill = n.changed ? "var(--amber-soft)" : st === "top" ? "var(--accent-soft)" : "var(--surface)";
        const sw = n.changed || ptr || st === "top" || st === "active" || (n.ring && p.kind === "graph") ? 2 : 1.2;
        return (
          <g key={n.id} transform={`translate(${a.x},${a.y})`} className="tr-pop" opacity={st === "done" ? 0.6 : 1}>
            {dimmed.has(n.id) && !ptr && (box ? <rect x={-hw - 4} y={-hh - 4} width={hw * 2 + 8} height={hh * 2 + 8} rx={11} fill="var(--accent-soft)" /> : <circle r={hw + 5} fill="var(--accent-soft)" />)}
            {box ? (
              <rect x={-hw} y={-hh} width={hw * 2} height={hh * 2} rx={p.kind === "calls" ? 12 : 8} fill={fill} stroke={stroke} strokeWidth={sw} />
            ) : (
              <>
                <circle r={hw} fill={fill} stroke={stroke} strokeWidth={sw} />
                {n.fill && <circle r={hw - 1} fill={n.fill} opacity={0.32} />}
                {n.ring && p.kind !== "graph" && <circle r={hw - 3.5} fill="none" stroke="var(--teal)" strokeWidth={1.4} />}
              </>
            )}
            <text y={p.kind === "calls" ? 4 : 4.5} textAnchor="middle" fontSize={p.kind === "calls" ? 11.5 : n.text.length > 3 ? 11 : 13.5} fontFamily={MONO} fill="var(--text)">
              {n.text}
            </text>
            {n.sub && (
              <text y={hh + 13} textAnchor="middle" fontSize={10.5} fontFamily={MONO} fill={p.kind === "calls" ? "var(--teal)" : "var(--muted)"} fontWeight={p.kind === "calls" ? 600 : 400}>
                {n.sub}
              </text>
            )}
            {n.notes?.map((t, i) => (
              <text key={i} y={hh + 13 + i * 13} textAnchor="middle" fontSize={10.5} fontFamily={MONO} fill="var(--text-2)" className="tr-halo">
                {t}
              </text>
            ))}
          </g>
        );
      })}
      {p.pointers.filter((q) => !q.dim).map((q) => {
        const a = at(`p:${q.name}`);
        if (!a) return null;
        return p.kind === "list" ? (
          <PointerLabel key={q.name} x={a.x} y={a.y} p={q} below arrow={byNode.get(String(q.at))?.[0] === q} />
        ) : (
          <text key={q.name} x={a.x} y={a.y} fontSize={12} fontWeight={600} fontFamily={MONO} fill={q.color} className="tr-halo">
            {q.name}
          </text>
        );
      })}
    </svg>
  );
}

function DictView({ p }: { p: DictPanel }) {
  return (
    <div className={`tr-dict${p.set ? " set" : ""}`}>
      {!p.entries.length && <span className="tr-empty">empty</span>}
      {p.entries.map((e) => (
        <span key={e.key} className={`tr-kv${e.changed ? " changed" : ""}`}>
          <span className="k">{e.k}</span>
          {!p.set && <span className="v">{e.v}</span>}
        </span>
      ))}
      {p.more > 0 && <span className="tr-empty">+{p.more} more</span>}
    </div>
  );
}

export function PanelView({ panel, ms }: { panel: Panel; ms: number }) {
  return (
    <div className={`tr-panel tr-${panel.kind}${panel.kind === "array" || panel.kind === "grid" ? "" : panel.kind === "dict" ? " tr-dict-panel" : " tr-nodes"}`}>
      {panel.label && <div className="tr-label">{panel.label}</div>}
      {panel.kind === "array" ? <ArrayView p={panel} ms={ms} /> : panel.kind === "grid" ? <GridView p={panel} ms={ms} /> : panel.kind === "dict" ? <DictView p={panel} /> : <NodesView p={panel} ms={ms} />}
      {"legend" in panel && panel.legend.length > 0 && (
        <div className="tr-legend">
          {panel.legend.map((l) => (
            <span key={l.text}>
              <i style={l.ring ? { border: `2px solid ${l.color}` } : { background: l.color, opacity: 0.6 }} />
              {l.text}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
