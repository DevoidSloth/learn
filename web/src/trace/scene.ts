// Turns a recording into what to draw at each step. Everything here is derived from the program's
// real state: which structures exist, where the index variables point, what the last line changed.
import dagre from "@dagrejs/dagre";
import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation } from "d3-force";
import type { Instrumented } from "./instrument";
import type { Frame, HeapObj, Recording, Step, Val } from "./run";

// ── Values ─────────────────────────────────────────────────────────────────
export const isRef = (v: Val | undefined): v is ["r", number] => Array.isArray(v) && v[0] === "r";
const isInt = (v: Val | undefined): v is number => typeof v === "number" && Number.isInteger(v);
const same = (a: Val | undefined, b: Val | undefined) => a === b || JSON.stringify(a) === JSON.stringify(b);

const LABELS = ["val", "value", "data", "key", "item", "char", "ch", "name", "id", "label"];
const STRUCT = new Set(["next", "prev", "left", "right", "children", "parent"]);

type Heap = Record<number, HeapObj>;

function nodeKind(o: HeapObj | undefined, heap: Heap): "list" | "tree" | null {
  if (!o || o.t !== "o") return null;
  let list = false;
  for (const [k, v] of o.e) {
    const link = v === null || (isRef(v) && heap[v[1]]?.t === "o");
    if ((k === "left" || k === "right") && link) return "tree";
    if (k === "children" && isRef(v)) return "tree";
    if (k === "next" && link) list = true;
  }
  return list ? "list" : null;
}

function nodeLabel(o: HeapObj): string {
  if (o.t !== "o") return "";
  for (const l of LABELS) {
    const f = o.e.find(([k, v]) => k === l && !isRef(v));
    if (f) return show(f[1]);
  }
  const f = o.e.find(([k, v]) => !STRUCT.has(k) && !isRef(v) && typeof v !== "boolean");
  return f ? show(f[1]) : "";
}

/** Text for a value. Strings are quoted unless `bare`. */
export function show(v: Val | undefined, heap?: Heap, bare = true, depth = 0): string {
  if (v === undefined) return "";
  if (v === null) return "null";
  if (typeof v === "string") return bare ? v : JSON.stringify(v);
  if (typeof v !== "object") return String(v);
  if (v[0] === "u") return "undefined";
  if (v[0] === "n") return v[1];
  if (v[0] === "x") return "…";
  const o = heap?.[v[1]];
  if (!o) return "{…}";
  if (depth > 1) return o.t === "a" ? "[…]" : "{…}";
  if (o.t === "a") return `[${o.v.slice(0, 8).map((x) => show(x, heap, false, depth + 1)).join(", ")}${o.v.length > 8 ? ", …" : ""}]`;
  if (o.t === "s") return `{${o.v.slice(0, 8).map((x) => show(x, heap, false, depth + 1)).join(", ")}}`;
  if (o.t === "m") return `{${o.e.slice(0, 6).map(([k, x]) => `${show(k, heap, true, depth + 1)} → ${show(x, heap, false, depth + 1)}`).join(", ")}}`;
  if (nodeKind(o, heap!)) return `node ${nodeLabel(o) || "•"}`;
  return `${o.c ?? ""}{${o.e.slice(0, 4).map(([k, x]) => `${k}: ${show(x, heap, false, depth + 1)}`).join(", ")}${o.e.length > 4 ? ", …" : ""}}`;
}
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

// ── What gets drawn ────────────────────────────────────────────────────────
export const COLORS = ["var(--accent)", "var(--teal)", "var(--amber)", "var(--rose)"];
export interface Pointer {
  name: string;
  at: number | string; // cell index or node id
  color: string;
  dim?: boolean;
}
export interface Cell {
  key: string;
  text: string;
  changed: boolean;
  num?: number;
}
export interface ArrayPanel {
  kind: "array";
  key: string;
  label: string;
  cells: Cell[];
  pointers: Pointer[];
  range: [number, number] | null;
  bars: number; // max value when drawn as bars, else 0
  tags: { index: number; text: string }[];
  cw: number;
  w: number;
  h: number;
}
export interface GridPanel {
  kind: "grid";
  key: string;
  label: string;
  rows: Cell[][];
  cursors: { r: number; c: number; color: string; label: string }[];
  rowPtrs: Pointer[];
  cw: number;
  ch: number;
  w: number;
  h: number;
}
export interface NodeBox {
  id: string;
  text: string;
  sub: string;
  x: number;
  y: number;
  changed: boolean;
  ring?: boolean;
  fill?: string;
  notes?: string[];
}
export interface Link {
  key: string;
  from: string;
  to: string;
  label?: string;
  back?: boolean;
  hot?: boolean;
  directed?: boolean;
  changed?: boolean;
}
export interface NodesPanel {
  kind: "list" | "tree" | "graph" | "calls";
  key: string;
  label: string;
  nodes: NodeBox[];
  links: Link[];
  nulls: string[]; // list nodes whose next is null
  pointers: Pointer[];
  legend: { color: string; text: string; ring?: boolean }[];
  states?: Record<string, "top" | "active" | "done" | "future">;
  nw: number; // node width (half-width for circles is r)
  w: number;
  h: number;
}
export interface DictPanel {
  kind: "dict";
  key: string;
  label: string;
  set: boolean;
  entries: { key: string; k: string; v: string; changed: boolean }[];
  more: number;
  h: number;
}
export type Panel = ArrayPanel | GridPanel | NodesPanel | DictPanel;
export interface VarChip {
  name: string;
  text: string;
  changed: boolean;
  color?: string;
  group: string;
}
export interface Scene {
  panels: Panel[];
  vars: VarChip[];
  stack: { id: number; text: string; ret?: string; top: boolean }[];
  out: string[];
  newOut: number;
  h: number;
}
export interface DFrame {
  line: number | null;
  kind: "step" | "return" | "error";
  cond?: boolean;
  pre: Step;
  post: Step;
  preIdx: number;
  postIdx: number;
  caption: string;
}

interface CallNode {
  id: number;
  name: string;
  args: string;
  parent: number;
  kids: number[];
  callIdx: number;
  retIdx: number | null;
  ret?: string;
  x: number;
  y: number;
}
interface GraphLayout {
  pos: Map<string, { x: number; y: number }>;
  w: number;
  h: number;
  directed: boolean;
}
export interface Model {
  frames: DFrame[];
  scenes: Scene[];
  height: number;
  showStack: boolean;
  /** Some drawing needs the full width: put the code above it instead of beside it. */
  wide: boolean;
}

// ── Pre-passes over the whole recording ────────────────────────────────────
/** Stable keys for array cells, so a swap is drawn as two cells trading places. */
function trackCells(steps: Step[]) {
  const out: Record<number, string[]>[] = [];
  const last = new Map<number, { sig: string[]; keys: string[] }>();
  const max = new Map<number, number>();
  let n = 0;
  const fresh = () => `c${n++}`;
  for (const s of steps) {
    const rec: Record<number, string[]> = {};
    for (const id in s.heap) {
      const o = s.heap[id];
      if (o.t !== "a") continue;
      const sig = o.v.map((v) => (typeof v === "object" && v !== null ? JSON.stringify(v) : `${typeof v}:${v}`));
      for (const v of o.v) if (typeof v === "number") max.set(+id, Math.max(max.get(+id) ?? 0, v));
      const p = last.get(+id);
      let keys: string[];
      if (!p) keys = sig.map(fresh);
      else if (sig.length === p.sig.length) {
        const diff: number[] = [];
        for (let i = 0; i < sig.length; i++) if (sig[i] !== p.sig[i]) diff.push(i);
        if (!diff.length) keys = p.keys;
        else {
          keys = [...p.keys];
          if (diff.length === 2 && sig[diff[0]] === p.sig[diff[1]] && sig[diff[1]] === p.sig[diff[0]]) {
            keys[diff[0]] = p.keys[diff[1]];
            keys[diff[1]] = p.keys[diff[0]];
          } else for (const i of diff) keys[i] = fresh();
        }
      } else {
        const a = p.sig;
        const eq = (x: string[], y: string[]) => x.length === y.length && x.every((v, i) => v === y[i]);
        const d = sig.length - a.length;
        if (d > 0 && eq(sig.slice(0, a.length), a)) keys = [...p.keys, ...sig.slice(a.length).map(fresh)];
        else if (d > 0 && eq(sig.slice(d), a)) keys = [...sig.slice(0, d).map(fresh), ...p.keys];
        else if (d < 0 && eq(a.slice(0, sig.length), sig)) keys = p.keys.slice(0, sig.length);
        else if (d < 0 && eq(a.slice(-d), sig)) keys = p.keys.slice(-d);
        else {
          // One element inserted or removed somewhere in the middle.
          let i = 0;
          while (i < Math.min(a.length, sig.length) && a[i] === sig[i]) i++;
          if (d === 1 && eq(sig.slice(i + 1), a.slice(i))) keys = [...p.keys.slice(0, i), fresh(), ...p.keys.slice(i)];
          else if (d === -1 && eq(a.slice(i + 1), sig.slice(i))) keys = [...p.keys.slice(0, i), ...p.keys.slice(i + 1)];
          else keys = sig.map((v, j) => (a[j] === v ? p.keys[j] : fresh()));
        }
      }
      last.set(+id, { sig, keys });
      rec[+id] = keys;
    }
    out.push(rec);
  }
  return { keys: out, max };
}

/** Linked-list nodes keep the slot they were first drawn in, so re-pointing an arrow doesn't move nodes. */
function trackSlots(steps: Step[]) {
  const slots = new Map<number, { row: number; col: number }>();
  const out: Map<number, { row: number; col: number }>[] = [];
  let snapshot = new Map(slots);
  for (const s of steps) {
    const nodes: number[] = [];
    for (const id in s.heap) if (nodeKind(s.heap[id], s.heap) === "list") nodes.push(+id);
    const next = (id: number) => {
      const o = s.heap[id];
      const v = o.t === "o" ? o.e.find(([k]) => k === "next")?.[1] : undefined;
      return isRef(v) ? v[1] : null;
    };
    const taken = () => new Set([...slots.values()].map((p) => `${p.row},${p.col}`));
    const place = (id: number, row: number, col: number) => {
      const t = taken();
      if (t.has(`${row},${col}`)) row = Math.max(-1, ...[...slots.values()].map((p) => p.row)) + 1;
      slots.set(id, { row, col });
    };
    let changed = false;
    if (!slots.size && nodes.length) {
      // First structure: lay the first chain along row 0.
      const pointed = new Set(nodes.map(next).filter((x) => x != null));
      const head = nodes.find((id) => !pointed.has(id)) ?? nodes[0];
      let col = 0;
      for (let id: number | null = head; id != null && !slots.has(id); id = next(id)) slots.set(id, { row: 0, col: col++ });
      changed = true;
    }
    for (let moved = true; moved; ) {
      moved = false;
      for (const id of nodes) {
        if (slots.has(id)) continue;
        const pred = nodes.find((p) => slots.has(p) && next(p) === id);
        const succ = next(id);
        if (pred != null) {
          const p = slots.get(pred)!;
          place(id, p.row, p.col + 1);
        } else if (succ != null && slots.has(succ)) {
          const q = slots.get(succ)!;
          place(id, q.row, q.col - 1);
        } else continue;
        moved = changed = true;
      }
    }
    if (changed) snapshot = new Map(slots);
    out.push(snapshot);
  }
  return out;
}

function findVar(s: Step, name: string): Val | undefined {
  const top = s.frames[s.frames.length - 1];
  if (top && name in top.vars) return top.vars[name];
  for (let i = s.frames.length - 2; i >= 0; i--) if (name in s.frames[i].vars) return s.frames[i].vars[name];
  return undefined;
}

/** Read an adjacency structure: array/object/Map of neighbour lists; a neighbour may be [node, weight]. */
function readGraph(v: Val | undefined, heap: Heap) {
  const nodes: string[] = [];
  const edges: { a: string; b: string; w?: string }[] = [];
  if (!isRef(v)) return null;
  const o = heap[v[1]];
  if (!o) return null;
  const entries: [string, Val][] =
    o.t === "a" ? o.v.map((x, i) => [String(i), x]) : o.t === "o" ? o.e : o.t === "m" ? o.e.map(([k, x]) => [show(k), x]) : [];
  for (const [k, list] of entries) {
    nodes.push(k);
    const l = isRef(list) ? heap[list[1]] : null;
    const items = l?.t === "a" || l?.t === "s" ? l.v : [];
    for (const it of items) {
      if (isRef(it)) {
        const p = heap[it[1]];
        if (p?.t === "a" && p.v.length >= 1 && !isRef(p.v[0])) edges.push({ a: k, b: show(p.v[0]), w: p.v.length > 1 ? show(p.v[1]) : undefined });
        else if (p?.t === "o") {
          const to = p.e.find(([f]) => ["to", "node", "v", "id", "target"].includes(f));
          const w = p.e.find(([f]) => ["w", "weight", "cost", "dist"].includes(f));
          if (to) edges.push({ a: k, b: show(to[1]), w: w ? show(w[1]) : undefined });
        }
      } else edges.push({ a: k, b: show(it) });
    }
  }
  for (const e of edges) if (!nodes.includes(e.b)) nodes.push(e.b);
  return { nodes, edges };
}

function layoutGraph(steps: Step[], name: string, directed: boolean): GraphLayout | null {
  const nodes: string[] = [];
  const edges = new Map<string, [string, string]>();
  for (const s of steps) {
    const g = readGraph(findVar(s, name), s.heap);
    if (!g) continue;
    for (const n of g.nodes) if (!nodes.includes(n)) nodes.push(n);
    for (const e of g.edges) {
      const k = directed ? `${e.a}>${e.b}` : [e.a, e.b].sort().join("~");
      if (e.a !== e.b) edges.set(k, [e.a, e.b]);
    }
  }
  if (!nodes.length || nodes.length > 40) return null;
  const pos = new Map<string, { x: number; y: number }>();
  if (directed) {
    const g = new dagre.graphlib.Graph();
    g.setGraph({ rankdir: "LR", nodesep: 46, ranksep: 70, marginx: 34, marginy: 34 });
    g.setDefaultEdgeLabel(() => ({}));
    for (const n of nodes) g.setNode(n, { width: 40, height: 40 });
    for (const [a, b] of edges.values()) g.setEdge(a, b);
    dagre.layout(g);
    for (const n of nodes) pos.set(n, { x: g.node(n).x, y: g.node(n).y });
    return { pos, w: (g.graph() as any).width ?? 300, h: (g.graph() as any).height ?? 200, directed };
  }
  const R = 40 + nodes.length * 9;
  const sim = nodes.map((id, i) => ({ id, x: R * Math.cos((2 * Math.PI * i) / nodes.length - Math.PI / 2), y: R * Math.sin((2 * Math.PI * i) / nodes.length - Math.PI / 2) }));
  forceSimulation(sim as any)
    .force("link", forceLink([...edges.values()].map(([a, b]) => ({ source: a, target: b }))).id((d: any) => d.id).distance(74).strength(0.9))
    .force("charge", forceManyBody().strength(-340))
    .force("collide", forceCollide(30))
    .force("center", forceCenter(0, 0))
    .stop()
    .tick(300);
  const xs = sim.map((n) => n.x);
  const ys = sim.map((n) => n.y);
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  // Wide rather than tall: the figure sits in a reading column.
  const tall = Math.max(...ys) - y0 > Math.max(...xs) - x0;
  for (const n of sim) pos.set(n.id, tall ? { x: n.y - y0 + 34, y: n.x - x0 + 34 } : { x: n.x - x0 + 34, y: n.y - y0 + 34 });
  const w = (tall ? Math.max(...ys) - y0 : Math.max(...xs) - x0) + 68;
  const h = (tall ? Math.max(...xs) - x0 : Math.max(...ys) - y0) + 68;
  return { pos, w, h, directed };
}

function buildCalls(steps: Step[]) {
  const calls = new Map<number, CallNode>();
  steps.forEach((s, i) => {
    const top = s.frames[s.frames.length - 1];
    if (s.ev === "call") {
      const parent = s.frames[s.frames.length - 2]?.id ?? 0;
      calls.set(top.id, { id: top.id, name: top.name, args: top.args, parent, kids: [], callIdx: i, retIdx: null, x: 0, y: 0 });
      calls.get(parent)?.kids.push(top.id);
    } else if (s.ev === "return") {
      const c = calls.get(top.id);
      if (c) {
        c.retIdx = i;
        c.ret = top.retShort ?? top.retText;
      }
    }
  });
  // Keep only functions that call themselves (directly or not); helpers they use would swamp the tree.
  const rec = new Set<string>();
  for (const c of calls.values()) for (let p = calls.get(c.parent); p; p = calls.get(p.parent)) if (p.name === c.name) rec.add(c.name);
  if (!rec.size) return null;
  for (const c of [...calls.values()]) {
    if (rec.has(c.name)) continue;
    const parent = calls.get(c.parent);
    if (parent) parent.kids = parent.kids.flatMap((k) => (k === c.id ? c.kids : [k]));
    for (const k of c.kids) calls.get(k)!.parent = c.parent;
    calls.delete(c.id);
  }
  if (calls.size > 160) return null;
  const names = new Set([...calls.values()].map((c) => c.name));
  const label = (c: CallNode) => clip(names.size > 1 ? `${c.name}(${c.args})` : c.args || "()", 18);
  const inline = [...calls.values()].every((c) => label(c).length + (c.ret != null ? clip(c.ret, 10).length + 3 : 0) <= 12);
  const slot = Math.min(150, Math.max(34, ...[...calls.values()].map((c) => (inline ? label(c).length + (c.ret != null ? clip(c.ret, 10).length + 3 : 0) : Math.max(label(c).length, c.ret != null ? clip(c.ret, 14).length + 2 : 0)) * 7 + 16)));
  const gap = inline ? 46 : 62;
  let leaf = 0;
  let depth = 0;
  const place = (c: CallNode, d: number) => {
    depth = Math.max(depth, d);
    c.y = 22 + d * gap;
    if (!c.kids.length) c.x = slot / 2 + 6 + leaf++ * (slot + 8);
    else {
      for (const k of c.kids) place(calls.get(k)!, d + 1);
      c.x = (calls.get(c.kids[0])!.x + calls.get(c.kids[c.kids.length - 1])!.x) / 2;
    }
  };
  for (const c of calls.values()) if (!calls.has(c.parent)) place(c, 0);
  const w = leaf * (slot + 8) + 12;
  if (w > 1400) return null;
  return { calls, label, slot, inline, w, h: depth * gap + (inline ? 44 : 58), title: names.size > 1 ? "calls" : `calls to ${[...names][0]}` };
}

// ── Building one scene ─────────────────────────────────────────────────────
interface Ctx {
  program: Instrumented;
  steps: Step[];
  cellKeys: Record<number, string[]>[];
  arrMax: Map<number, number>;
  slots: Map<number, { row: number; col: number }>[];
  graphs: Map<string, GraphLayout>;
  calls: ReturnType<typeof buildCalls>;
  colors: Map<string, string>;
  showStack: boolean;
}

const RANGES: [string, string][] = [["lo", "hi"], ["low", "high"], ["left", "right"], ["l", "r"], ["start", "end"], ["begin", "end"]];

function buildScene(d: DFrame, ctx: Ctx): Scene {
  const { program } = ctx;
  const { pre, post: S } = d;
  const heap = S.heap;
  const top = S.frames[S.frames.length - 1];
  const global = S.frames[0];
  const hidden = new Set(program.directives.hide);
  const keys = ctx.cellKeys[d.postIdx] ?? {};
  const color = (name: string) => {
    let c = ctx.colors.get(name);
    if (!c) ctx.colors.set(name, (c = COLORS[ctx.colors.size % COLORS.length]));
    return c;
  };
  const changedAt = (id: number, i: number) => {
    const a = pre.heap[id];
    const b = heap[id];
    if (!a || !b || a.t !== "a" || b.t !== "a") return false;
    return i < a.v.length ? !same(a.v[i], b.v[i]) : true;
  };
  /** Value of a variable as the running function sees it. */
  const lookup = (name: string): Val | undefined => (top && name in top.vars ? top.vars[name] : global && name in global.vars ? global.vars[name] : undefined);

  // 1. Name every structure reachable from a variable: the running function first, then globals, then callers.
  const order = [...new Set([top, global, ...[...S.frames].reverse()])].filter(Boolean) as Frame[];
  const labels = new Map<number, { label: string; frame: Frame; name: string }>();
  const nodePtrs: { name: string; id: number; frame: Frame }[] = [];
  const panels: Panel[] = [];
  const graphNames = new Map(program.directives.graph.map((g) => [g.name, g]));
  const queue: { id: number; label: string; frame: Frame; depth: number; name: string }[] = [];
  for (const f of order)
    for (const [name, v] of Object.entries(f.vars)) {
      if (hidden.has(name) || !isRef(v)) continue;
      queue.push({ id: v[1], label: f === top || f === global ? name : `${name} (${f.name})`, frame: f, depth: 0, name });
    }
  const structures: { id: number; label: string; name: string; frame: Frame }[] = [];
  while (queue.length) {
    const it = queue.shift()!;
    const o = heap[it.id];
    if (!o) continue;
    const kind = nodeKind(o, heap);
    if (kind) {
      if (it.frame === top || it.frame === global || it.depth === 0) nodePtrs.push({ name: it.label.replace(/ \(.*\)$/, ""), id: it.id, frame: it.frame });
      continue;
    }
    // Callers' arrays and tables would crowd the picture; only their node pointers are kept.
    if (it.frame !== top && it.frame !== global) continue;
    if (labels.has(it.id)) continue;
    labels.set(it.id, { label: it.label, frame: it.frame, name: it.name });
    if (it.depth === 0 && graphNames.has(it.name)) continue;
    structures.push({ id: it.id, label: it.label, name: it.name, frame: it.frame });
    if (o.t === "a" && it.depth < 2 && o.v.length <= 12 && o.v.every((v) => isRef(v) && nodeKind(heap[v[1]], heap)))
      o.v.forEach((v, i) => queue.push({ id: (v as ["r", number])[1], label: `${it.label}[${i}]`, frame: it.frame, depth: it.depth + 1, name: it.name }));
    if (o.t === "o" && it.depth < 2) {
      const refs = o.e.filter(([, v]) => isRef(v));
      if (o.c || refs.length <= 4)
        for (const [k, v] of refs) queue.push({ id: (v as ["r", number])[1], label: `${it.label === "this" ? "this" : it.label}.${k}`, frame: it.frame, depth: it.depth + 1, name: k });
    }
  }

  /** Index variables that point into the structure called `name` (by its variable or field name). */
  const pointersInto = (name: string, len: number): Pointer[] => {
    const out: Pointer[] = [];
    for (const [arr, idx] of program.pairs) {
      if (arr !== name || hidden.has(idx)) continue;
      const v = lookup(idx);
      if (isInt(v) && v >= -1 && v <= len && !out.some((p) => p.name === idx)) out.push({ name: idx, at: v, color: color(idx) });
    }
    return out;
  };
  /** The live window of an array: an @range directive, or a lo/hi-style pair of variables. */
  const rangeFor = (name: string, len: number): { lo: number; hi: number; names: [string, string] } | null => {
    const explicit = program.directives.range.find((r) => r[0] === name);
    const indexed = program.pairs.some((p) => p[0] === name);
    const cands: [string, string][] = explicit ? [[explicit[1], explicit[2]]] : indexed ? RANGES : [];
    for (const [a, b] of cands) {
      const lo = lookup(a);
      const hi = lookup(b);
      if (isInt(lo) && isInt(hi) && lo >= -1 && hi <= len && hi >= lo - 1) return { lo, hi, names: [a, b] };
    }
    return null;
  };

  const arrayPanel = (key: string, label: string, name: string, cells: Cell[], isBars: boolean, max: number): ArrayPanel => {
    const n = cells.length;
    const pointers = pointersInto(name, n);
    const range = rangeFor(name, n);
    if (range)
      for (const [nm, at] of [[range.names[0], range.lo], [range.names[1], range.hi]] as [string, number][])
        if (!pointers.some((p) => p.name === nm) && !hidden.has(nm)) pointers.push({ name: nm, at, color: color(nm) });
    const longest = Math.max(1, ...cells.map((c) => c.text.length));
    const cw = Math.max(Math.min(46, Math.floor(350 / (n + 2))), Math.min(120, longest > 3 ? longest * 7.6 + 12 : 0), 30);
    const rows = Math.max(0, ...pointers.map((p) => pointers.filter((q) => q.at === p.at).length));
    const tags: ArrayPanel["tags"] = [];
    if (n && /stack/i.test(name)) tags.push({ index: n - 1, text: "top" });
    if (n && /queue|^q$|deque/i.test(name)) {
      tags.push({ index: 0, text: "front" });
      if (n > 1) tags.push({ index: n - 1, text: "back" });
    }
    const bars = isBars && cells.every((c) => typeof c.num === "number" && c.num >= 0) && max > 0 ? max : 0;
    return {
      kind: "array", key, label, cells, pointers, range: range ? [range.lo, range.hi] : null, bars, tags, cw,
      w: (n + 2) * cw,
      h: 8 + rows * 18 + (bars ? 96 : 0) + 40 + 18 + (tags.length ? 14 : 0),
    };
  };

  // 2. One panel per structure.
  for (const st of structures) {
    const o = heap[st.id];
    const name = st.name;
    if (o.t === "a") {
      const rowsOk = o.v.length > 0 && o.v.every((v) => isRef(v) && heap[v[1]]?.t === "a" && (heap[v[1]] as any).v.every((x: Val) => !isRef(x)));
      if (rowsOk) {
        const rows = o.v.map((v) => {
          const id = (v as ["r", number])[1];
          return (heap[id] as { t: "a"; v: Val[] }).v.map((x, c) => ({ key: `${id}:${c}`, text: clip(show(x), 6), changed: d.preIdx >= 0 && !!pre.heap[id] && changedAt(id, c) }));
        });
        const cols = Math.max(1, ...rows.map((r) => r.length));
        const longest = Math.max(1, ...rows.flat().map((c) => c.text.length));
        const cw = Math.max(26, Math.min(44, Math.floor(560 / cols)), longest * 7.4 + 10);
        const ch = rows.length > 9 ? 26 : 32;
        const cursors: GridPanel["cursors"] = [];
        for (const [g, r, c] of program.cells) {
          if (g !== name) continue;
          const rv = lookup(r);
          const cv = lookup(c);
          if (isInt(rv) && isInt(cv) && rv >= 0 && rv < rows.length && cv >= 0 && cv < cols && !cursors.some((q) => q.label === `${r},${c}`))
            cursors.push({ r: rv, c: cv, color: color(`${r},${c}`), label: `${r},${c}` });
        }
        const inCursor = new Set(program.cells.filter((x) => x[0] === name).flatMap((x) => [x[1], x[2]]));
        const rowPtrs = pointersInto(name, rows.length).filter((p) => !inCursor.has(p.name) && (p.at as number) >= 0 && (p.at as number) < rows.length);
        panels.push({ kind: "grid", key: `g${st.id}`, label: st.label, rows, cursors, rowPtrs, cw, ch, w: 34 + cols * cw + 60, h: 22 + 18 + rows.length * ch + 8 });
        continue;
      }
      const k = keys[st.id] ?? o.v.map((_, i) => `i${i}`);
      const cells = o.v.map((v, i) => ({ key: k[i] ?? `i${i}`, text: clip(show(v, heap), 14), changed: !!pre.heap[st.id] && changedAt(st.id, i), num: typeof v === "number" ? v : undefined }));
      if (program.directives.heap.includes(name) && cells.length) {
        const nodes: NodeBox[] = cells.map((c, i) => {
          const depth = Math.floor(Math.log2(i + 1));
          const levels = Math.floor(Math.log2(cells.length)) + 1;
          const span = 2 ** (levels - 1) * 44;
          const per = span / 2 ** depth;
          return { id: c.key, text: c.text, sub: "", x: 16 + per * (i - (2 ** depth - 1)) + per / 2, y: 26 + depth * 52, changed: c.changed };
        });
        const links: Link[] = cells.slice(1).map((c, j) => ({ key: `${j + 1}`, from: cells[Math.floor(j / 2)].key, to: c.key }));
        const levels = Math.floor(Math.log2(cells.length)) + 1;
        panels.push({
          kind: "tree", key: `h${st.id}`, label: `${st.label} as a heap`, nodes, links, nulls: [], legend: [], nw: 17,
          pointers: pointersInto(name, cells.length).filter((p) => (p.at as number) >= 0 && (p.at as number) < cells.length).map((p) => ({ ...p, at: cells[p.at as number].key })),
          w: 2 ** (levels - 1) * 44 + 32, h: levels * 52 + 14,
        });
      }
      panels.push(arrayPanel(`a${st.id}`, st.label, name, cells, program.directives.bars.includes(name), ctx.arrMax.get(st.id) ?? 0));
    } else if (o.t === "m" || o.t === "s" || o.t === "o") {
      const p = pre.heap[st.id];
      const raw: [string, Val | undefined][] =
        o.t === "s" ? o.v.map((v) => [show(v, heap, false), undefined]) : o.t === "m" ? o.e.map(([k, v]) => [show(k, heap, true), v]) : o.e.filter(([, v]) => !isRef(v) || !o.c).map(([k, v]) => [k, v]);
      if (!raw.length && o.t === "o" && o.e.length) continue; // an object that only holds other structures
      const before = new Map<string, string>();
      if (p?.t === "s") for (const v of p.v) before.set(show(v, pre.heap, false), "");
      else if (p?.t === "m") for (const [k, v] of p.e) before.set(show(k, pre.heap, true), show(v, pre.heap, false));
      else if (p?.t === "o") for (const [k, v] of p.e) before.set(k, show(v, pre.heap, false));
      const entries = raw.slice(0, 28).map(([k, v]) => {
        const text = v === undefined ? "" : clip(show(v, heap, false), 22);
        return { key: k, k: clip(k, 16), v: text, changed: !!p && (!before.has(k) || (v !== undefined && before.get(k) !== show(v, heap, false))) };
      });
      const perRow = o.t === "s" ? 9 : 5;
      panels.push({
        kind: "dict", key: `d${st.id}`, label: st.label + (o.t === "o" && o.c ? `: ${o.c}` : ""), set: o.t === "s", entries, more: raw.length - entries.length,
        h: 24 + Math.max(1, Math.ceil(entries.length / perRow)) * (o.t === "s" ? 34 : 50),
      });
    }
  }

  // Strings walked by an index variable are drawn as cells too.
  for (const f of new Set([top, global])) {
    if (!f) continue;
    for (const [name, v] of Object.entries(f.vars)) {
      if (typeof v !== "string" || v.length === 0 || v.length > 40 || hidden.has(name)) continue;
      if (f !== top && top && name in top.vars) continue;
      if (!program.pairs.some((p) => p[0] === name && isInt(lookup(p[1])))) continue;
      const cells = [...v].map((ch, i) => ({ key: `${i}`, text: ch === " " ? "␣" : ch, changed: false }));
      panels.push(arrayPanel(`s${f.id}:${name}`, name, name, cells, false, 0));
    }
  }

  // 3. Linked nodes: lists and trees.
  const reach = new Map<number, "list" | "tree">();
  const kidsOf = (id: number): { id: number; label?: string }[] => {
    const o = heap[id];
    if (o?.t !== "o") return [];
    const out: { id: number; label?: string }[] = [];
    for (const [k, v] of o.e) {
      if (!isRef(v)) continue;
      if (k === "left" || k === "right" || k === "next") out.push({ id: v[1], label: k });
      else if (k === "children") {
        const c = heap[v[1]];
        if (c?.t === "a") for (const x of c.v) if (isRef(x)) out.push({ id: x[1] });
        if (c?.t === "o") for (const [ck, x] of c.e) if (isRef(x)) out.push({ id: x[1], label: ck });
        if (c?.t === "m") for (const [ck, x] of c.e) if (isRef(x)) out.push({ id: x[1], label: show(ck) });
      }
    }
    return out;
  };
  const visit = [...nodePtrs.map((p) => p.id)];
  while (visit.length) {
    const id = visit.pop()!;
    if (reach.has(id)) continue;
    const k = nodeKind(heap[id], heap);
    if (!k) continue;
    reach.set(id, k);
    for (const c of kidsOf(id)) visit.push(c.id);
    const o = heap[id] as { t: "o"; e: [string, Val][] };
    const prev = o.e.find(([key]) => key === "prev")?.[1];
    if (isRef(prev)) visit.push(prev[1]);
  }
  const nodeChanged = (id: number) => {
    const a = pre.heap[id];
    const b = heap[id];
    if (!a || a.t !== "o" || b.t !== "o") return false;
    return b.e.some(([k, v]) => !STRUCT.has(k) && !isRef(v) && !same(v, a.e.find(([x]) => x === k)?.[1]));
  };
  const linkChanged = (id: number, field: string) => {
    const a = pre.heap[id];
    const b = heap[id];
    if (!a || a.t !== "o" || b.t !== "o") return false;
    return !same(a.e.find(([x]) => x === field)?.[1], b.e.find(([x]) => x === field)?.[1]);
  };
  const subOf = (o: HeapObj) => {
    if (o.t !== "o") return { sub: "", ring: false };
    const lab = LABELS.find((l) => o.e.some(([k, v]) => k === l && !isRef(v)));
    const rest = o.e.filter(([k, v]) => !STRUCT.has(k) && k !== lab && !isRef(v));
    return {
      sub: rest.filter(([, v]) => typeof v !== "boolean").slice(0, 2).map(([k, v]) => `${clip(k, 6)} ${show(v)}`).join("  "),
      ring: rest.some(([, v]) => v === true),
    };
  };
  const ptrsFor = (kind: "list" | "tree"): Pointer[] => {
    const out: Pointer[] = [];
    for (const p of nodePtrs) {
      if (reach.get(p.id) !== kind || hidden.has(p.name)) continue;
      const dim = p.frame !== top && p.frame !== global;
      if (out.some((q) => q.name === p.name && !!q.dim === dim && (dim ? q.at === String(p.id) : true))) continue;
      out.push({ name: p.name, at: String(p.id), color: color(p.name), dim });
    }
    return out;
  };

  const listIds = [...reach].filter(([, k]) => k === "list").map(([id]) => id).sort((a, b) => a - b);
  if (listIds.length) {
    const slots = new Map(ctx.slots[d.postIdx] ?? []);
    const nextOf = (id: number) => {
      const v = (heap[id] as { t: "o"; e: [string, Val][] }).e.find(([k]) => k === "next")?.[1];
      return isRef(v) ? v[1] : null;
    };
    // Nodes not yet attached to anything drawn wait on a row below.
    const loose = listIds.filter((id) => !slots.has(id));
    const placedRows = listIds.filter((id) => slots.has(id)).map((id) => slots.get(id)!.row);
    let row = Math.max(-1, ...placedRows) + 1;
    const minCol = Math.min(0, ...listIds.filter((id) => slots.has(id)).map((id) => slots.get(id)!.col));
    const pointed = new Set(loose.map(nextOf));
    for (const head of [...loose.filter((id) => !pointed.has(id)), ...loose]) {
      if (slots.has(head)) continue;
      let col = minCol;
      for (let id: number | null = head; id != null && !slots.has(id) && loose.includes(id); id = nextOf(id)) slots.set(id, { row, col: col++ });
      row++;
    }
    const used = listIds.map((id) => slots.get(id)!);
    const rows = [...new Set(used.map((p) => p.row))].sort((a, b) => a - b);
    const c0 = Math.min(...used.map((p) => p.col));
    const c1 = Math.max(...used.map((p) => p.col));
    const GX = 72;
    const GY = 86;
    const ptrs = ptrsFor("list");
    const nodes: NodeBox[] = listIds.map((id) => {
      const p = slots.get(id)!;
      return { id: String(id), text: clip(nodeLabel(heap[id]) || "•", 6), ...subOf(heap[id]), x: 30 + (p.col - c0) * GX, y: 44 + rows.indexOf(p.row) * GY, changed: nodeChanged(id) };
    });
    const links: Link[] = [];
    const nulls: string[] = [];
    for (const id of listIds) {
      const n = nextOf(id);
      if (n == null) nulls.push(String(id));
      else if (reach.has(n)) {
        const a = slots.get(id)!;
        const b = slots.get(n)!;
        links.push({ key: `${id}n`, from: String(id), to: String(n), directed: true, back: a.row === b.row && Math.abs(b.col - a.col) !== 1, changed: linkChanged(id, "next") });
      }
      const pv = (heap[id] as { t: "o"; e: [string, Val][] }).e.find(([k]) => k === "prev")?.[1];
      if (isRef(pv) && reach.has(pv[1])) {
        const a = slots.get(id)!;
        const b = slots.get(pv[1])!;
        links.push({ key: `${id}p`, from: String(id), to: String(pv[1]), directed: true, label: "prev", back: a.row === b.row && Math.abs(b.col - a.col) !== 1, changed: linkChanged(id, "prev") });
      }
    }
    panels.push({ kind: "list", key: "list", label: "", nodes, links, nulls, pointers: ptrs, legend: [], nw: 42, w: 60 + (c1 - c0) * GX + 24, h: rows.length * GY + 20 });
  }

  const treeIds = [...reach].filter(([, k]) => k === "tree").map(([id]) => id).sort((a, b) => a - b);
  if (treeIds.length) {
    const childIds = new Set(treeIds.flatMap((id) => kidsOf(id).map((c) => c.id)));
    const roots = treeIds.filter((id) => !childIds.has(id));
    if (!roots.length) roots.push(treeIds[0]);
    const binary = treeIds.some((id) => (heap[id] as any).e.some(([k]: [string]) => k === "left" || k === "right"));
    const pos = new Map<number, { x: number; y: number }>();
    const links: Link[] = [];
    let cursor = 0;
    let depthMax = 0;
    const GX = binary ? 40 : 50;
    const place = (id: number, depth: number) => {
      if (pos.has(id)) return;
      pos.set(id, { x: 0, y: 0 });
      depthMax = Math.max(depthMax, depth);
      const kids = kidsOf(id).filter((c) => reach.get(c.id) === "tree" && !pos.has(c.id));
      let x: number;
      if (binary) {
        const l = kids.find((c) => c.label === "left");
        const r = kids.find((c) => c.label === "right");
        if (l) place(l.id, depth + 1);
        x = cursor++;
        if (r) place(r.id, depth + 1);
        for (const c of [l, r]) if (c) links.push({ key: `${id}>${c.id}`, from: String(id), to: String(c.id), changed: linkChanged(id, c.label!) });
      } else {
        for (const c of kids) {
          place(c.id, depth + 1);
          links.push({ key: `${id}>${c.id}`, from: String(id), to: String(c.id), label: c.label });
        }
        x = kids.length ? (pos.get(kids[0].id)!.x + pos.get(kids[kids.length - 1].id)!.x) / 2 : cursor++;
      }
      pos.set(id, { x, y: depth });
    };
    for (const r of roots) {
      place(r, 0);
      cursor += 0.4;
    }
    const nodes: NodeBox[] = treeIds.filter((id) => pos.has(id)).map((id) => {
      const p = pos.get(id)!;
      return { id: String(id), text: clip(nodeLabel(heap[id]) || "", 5), ...subOf(heap[id]), x: 30 + p.x * GX, y: 34 + p.y * 58, changed: nodeChanged(id) };
    });
    panels.push({ kind: "tree", key: "tree", label: "", nodes, links, nulls: [], pointers: ptrsFor("tree"), legend: [], nw: 17, w: Math.max(1, cursor) * GX + 40, h: depthMax * 58 + 78 });
  }

  // 4. Graphs named by an @graph directive.
  for (const [name, lay] of ctx.graphs) {
    const g = readGraph(findVar(S, name), heap);
    if (!g) continue;
    const isNode = (v: Val | undefined) => v != null && !isRef(v) && typeof v !== "boolean" && lay.pos.has(show(v));
    const numeric = g.nodes.every((n) => /^\d+$/.test(n));
    const legend: NodesPanel["legend"] = [];
    const fill = new Map<string, string>();
    const ring = new Set<string>();
    const notes = new Map<string, string[]>();
    const collections = new Set<string>([name]);
    const overlaid: number[] = [];
    const note = (n: string, t: string) => notes.set(n, [...(notes.get(n) ?? []), t]);
    for (const f of new Set([top, global])) {
      if (!f) continue;
      for (const [vn, v] of Object.entries(f.vars)) {
        if (vn === name || hidden.has(vn) || !isRef(v) || collections.has(vn)) continue;
        const o = heap[v[1]];
        if (!o) continue;
        const listy = /queue|stack|frontier|order|path|todo|result|^q$/i.test(vn);
        if (o.t === "s" && o.v.every(isNode)) {
          collections.add(vn);
          if (!legend.some((l) => !l.ring)) {
            legend.push({ color: "var(--teal)", text: vn });
            for (const x of o.v) fill.set(show(x), "var(--teal)");
            overlaid.push(v[1]);
          }
        } else if (o.t === "a" && numeric && !listy && o.v.length === lay.pos.size && o.v.every((x) => !isRef(x))) {
          collections.add(vn);
          if (o.v.every((x) => typeof x === "boolean")) {
            if (!legend.some((l) => !l.ring)) {
              legend.push({ color: "var(--teal)", text: vn });
              o.v.forEach((x, i) => x && fill.set(String(i), "var(--teal)"));
            }
          } else {
            o.v.forEach((x, i) => (notes.get(String(i))?.length ?? 0) < 2 && note(String(i), `${clip(vn, 6)} ${show(x) === "Infinity" ? "∞" : clip(show(x), 5)}`));
            overlaid.push(v[1]);
          }
        } else if (o.t === "a" && o.v.length > 0 && o.v.every(isNode)) {
          collections.add(vn);
          if (!legend.some((l) => l.ring)) {
            legend.push({ color: "var(--amber)", text: vn, ring: true });
            for (const x of o.v) ring.add(show(x));
          }
        } else if ((o.t === "m" || o.t === "o") && o.e.length > 0 && o.e.every(([k, x]) => lay.pos.has(show(k as Val)) && !isRef(x))) {
          collections.add(vn);
          if (o.e.every(([, x]) => typeof x === "boolean")) {
            if (!legend.some((l) => !l.ring)) {
              legend.push({ color: "var(--teal)", text: vn });
              for (const [k, x] of o.e) if (x) fill.set(show(k as Val), "var(--teal)");
            }
          } else {
            for (const [k, x] of o.e) if ((notes.get(show(k as Val))?.length ?? 0) < 2) note(show(k as Val), `${clip(vn, 6)} ${show(x) === "Infinity" ? "∞" : clip(show(x), 5)}`);
            overlaid.push(v[1]);
          }
        }
      }
    }
    const pointers: Pointer[] = [];
    for (const [coll, idx] of program.pairs) {
      if (!collections.has(coll) || hidden.has(idx)) continue;
      const v = lookup(idx);
      if (isNode(v) && !pointers.some((p) => p.name === idx)) pointers.push({ name: idx, at: show(v), color: color(idx) });
    }
    const here = new Set(pointers.map((p) => p.at));
    const seen = new Set<string>();
    const links: Link[] = [];
    for (const e of g.edges) {
      const k = lay.directed ? `${e.a}>${e.b}` : [e.a, e.b].sort().join("~");
      if (seen.has(k) || e.a === e.b) continue;
      seen.add(k);
      links.push({ key: k, from: e.a, to: e.b, label: e.w, directed: lay.directed, hot: here.has(e.a) && here.has(e.b) });
    }
    const nodes: NodeBox[] = g.nodes.filter((n) => lay.pos.has(n)).map((n) => ({
      id: n, text: clip(n, 4), sub: "", ...lay.pos.get(n)!, changed: false, fill: fill.get(n), ring: ring.has(n), notes: notes.get(n),
    }));
    // What is drawn on the graph needs no table of its own.
    for (const id of overlaid) {
      const at = panels.findIndex((q) => q.key === `d${id}` || q.key === `a${id}`);
      if (at >= 0) panels.splice(at, 1);
    }
    const noteRows = Math.max(0, ...nodes.map((n) => n.notes?.length ?? 0));
    panels.push({ kind: "graph", key: `G${name}`, label: name, nodes, links, nulls: [], pointers, legend, nw: 17, w: lay.w, h: lay.h + noteRows * 13 + (legend.length ? 22 : 0) + 18 });
  }

  // 5. The tree of recursive calls made so far.
  if (ctx.calls) {
    const c = ctx.calls;
    const onStack = new Set(S.frames.map((f) => f.id));
    const states: NodesPanel["states"] = {};
    const nodes: NodeBox[] = [];
    const links: Link[] = [];
    for (const n of c.calls.values()) {
      const st = n.callIdx > d.postIdx ? "future" : n.id === top?.id ? "top" : onStack.has(n.id) ? "active" : "done";
      states[n.id] = st;
      const ret = n.retIdx != null && n.retIdx <= d.postIdx && n.ret != null ? clip(n.ret, c.inline ? 10 : 14) : "";
      nodes.push({ id: String(n.id), text: ret && c.inline ? `${c.label(n)} ↩ ${ret}` : c.label(n), sub: ret && !c.inline ? `↩ ${ret}` : "", x: n.x, y: n.y, changed: n.retIdx === d.postIdx });
      if (c.calls.has(n.parent)) links.push({ key: `${n.id}`, from: String(n.parent), to: String(n.id) });
    }
    panels.push({ kind: "calls", key: "calls", label: c.title, nodes, links, nulls: [], pointers: [], legend: [], states, nw: c.slot, w: c.w, h: c.h });
  }

  // 6. Plain variables of the running function (and globals).
  const vars: VarChip[] = [];
  const preTop = pre.frames.find((f) => f.id === top?.id);
  const ptrColor = (n: string) => (panels.some((p) => "pointers" in p && p.pointers.some((q) => q.name === n)) ? ctx.colors.get(n) : undefined);
  const add = (f: Frame | undefined, before: Frame | undefined, group: string) => {
    if (!f) return;
    for (const [name, v] of Object.entries(f.vars)) {
      if (name === "this" || hidden.has(name)) continue;
      if (isRef(v)) continue;
      vars.push({ name, text: clip(show(v, heap, false), 30), changed: !!before && !same(before.vars[name], v), color: ptrColor(name), group });
    }
  };
  add(top, preTop ?? (top && top.id !== 0 ? ({ vars: top.vars } as Frame) : undefined), top && top.id !== 0 ? top.name : "");
  if (top !== global) add(global, pre.frames[0], "global");

  const stack = ctx.showStack && !ctx.calls ? S.frames.slice(1).map((f, i, a) => ({ id: f.id, text: clip(`${f.name}(${f.args})`, 34), ret: f.retText, top: i === a.length - 1 })) : [];
  const h = panels.reduce((a, p) => a + p.h + 14, 0) + (vars.length ? 34 + Math.floor(vars.length / 5) * 30 : 0) + stack.length * 24;
  return { panels, vars, stack, out: [], newOut: S.out - pre.out, h };
}

// ── Captions: what the line that just ran did ──────────────────────────────
function describe(d: DFrame, error?: string): string {
  const { pre, post } = d;
  if (d.kind === "error") return error ?? "The program stopped with an error";
  const parts: string[] = [];
  const top = post.frames[post.frames.length - 1];
  if (post.ev === "call") parts.push(`calls ${top.name}(${clip(top.args, 28)})`);
  if (post.ev === "return") parts.push(top.retText != null ? `${top.name} returns ${clip(top.retText, 28)}` : `${top.name} finishes`);
  if (d.kind === "return") parts.push(`back in ${top.name === "global" ? "the main program" : top.name}`);
  if (d.cond != null && post.ev !== "call") parts.push(`condition is ${d.cond}`);
  // Names for things in the heap, so writes can be described.
  const names = new Map<number, string>();
  for (const f of [top, post.frames[0]]) for (const [n, v] of Object.entries(f?.vars ?? {})) if (isRef(v) && !names.has(v[1])) names.set(v[1], n);
  for (const [id, n] of [...names])
    if (post.heap[id]?.t === "o") for (const [k, v] of (post.heap[id] as any).e as [string, Val][]) if (isRef(v) && !names.has(v[1]) && !nodeKind(post.heap[v[1]], post.heap)) names.set(v[1], `${n}.${k}`);
  const before = pre.frames.find((f) => f.id === top.id);
  if (before && post.ev !== "call")
    for (const [n, v] of Object.entries(top.vars)) {
      if (n === "this" || same(before.vars[n], v)) continue;
      const now = clip(show(v, post.heap, false), 22);
      parts.push(n in before.vars && !isRef(v) && !isRef(before.vars[n]) ? `${n}: ${clip(show(before.vars[n], pre.heap, false), 14)} → ${now}` : `${n} = ${now}`);
    }
  for (const id in post.heap) {
    const a = pre.heap[id];
    const b = post.heap[id];
    if (!a || a.t !== b.t) continue;
    const name = names.get(+id);
    if (a.t === "a" && b.t === "a") {
      if (!name) continue;
      const diff: number[] = [];
      for (let i = 0; i < Math.min(a.v.length, b.v.length); i++) if (!same(a.v[i], b.v[i])) diff.push(i);
      if (a.v.length === b.v.length) {
        if (diff.length === 2 && same(a.v[diff[0]], b.v[diff[1]]) && same(a.v[diff[1]], b.v[diff[0]])) parts.push(`swaps ${name}[${diff[0]}] and ${name}[${diff[1]}]`);
        else for (const i of diff.slice(0, 2)) parts.push(`${name}[${i}] = ${clip(show(b.v[i], post.heap, false), 14)}`);
      } else if (b.v.length > a.v.length && !diff.length) parts.push(`adds ${clip(b.v.slice(a.v.length).map((v) => show(v, post.heap, false)).join(", "), 18)} to ${name}`);
      else if (b.v.length < a.v.length) parts.push(`removes ${clip(show(diff.length ? a.v[0] : a.v[a.v.length - 1], pre.heap, false), 14)} from ${name}`);
      else parts.push(`${name} changes`);
    } else if (a.t === "o" && b.t === "o") {
      const kind = nodeKind(b, post.heap);
      const who = name ?? (kind ? `node ${nodeLabel(b) || "•"}` : null);
      if (!who) continue;
      for (const [k, v] of b.e) {
        const old = a.e.find(([x]) => x === k);
        if (old && same(old[1], v)) continue;
        parts.push(`${who}.${k} = ${clip(show(v, post.heap, false), 16)}`);
      }
    } else if (name && a.t === "s" && b.t === "s" && a.v.length !== b.v.length) {
      parts.push(b.v.length > a.v.length ? `adds ${clip(show(b.v[b.v.length - 1], post.heap, false), 14)} to ${name}` : `removes from ${name}`);
    } else if (name && a.t === "m" && b.t === "m") {
      for (const [k, v] of b.e) {
        const old = a.e.find(([x]) => same(x, k));
        if (!old || !same(old[1], v)) parts.push(`${name}[${clip(show(k, post.heap, true), 10)}] = ${clip(show(v, post.heap, false), 14)}`);
      }
    }
  }
  return parts.slice(0, 3).join("  ·  ");
}

// ── Putting it together ────────────────────────────────────────────────────
export function buildModel(program: Instrumented, rec: Recording): Model {
  const steps = rec.steps;
  const frames: DFrame[] = [];
  for (let i = 0; i + 1 < steps.length; i++) {
    const s = steps[i];
    const next = steps[i + 1];
    if (s.ev === "call" || s.ev === "end" || s.ev === "error") continue;
    const topId = (x: Step) => x.frames[x.frames.length - 1]?.id;
    // A loop header and a one-line body on the same line: one stop is enough.
    if (s.ev === "step" && s.cond == null && next.ev === "step" && next.cond == null && next.line === s.line && topId(s) === topId(next)) continue;
    const line = next.ev === "error" ? (rec.errorLine ?? s.line) : s.ev === "return" ? (s.frames[s.frames.length - 2]?.line ?? s.line) : s.line;
    // The line that failed: keep showing the state it failed in.
    const failed = next.ev === "error";
    frames.push({ line, kind: failed ? "error" : s.ev === "return" ? "return" : "step", cond: failed ? undefined : s.cond, pre: s, post: failed ? s : next, preIdx: i, postIdx: failed ? i : i + 1, caption: "" });
  }
  const { keys, max } = trackCells(steps);
  const graphs = new Map<string, GraphLayout>();
  for (const g of program.directives.graph) {
    const lay = layoutGraph(steps, g.name, g.directed);
    if (lay) graphs.set(g.name, lay);
  }
  const ctx: Ctx = {
    program, steps, cellKeys: keys, arrMax: max, slots: trackSlots(steps), graphs, calls: buildCalls(steps), colors: new Map(),
    showStack: steps.some((s) => s.frames.length >= 3),
  };
  const scenes = frames.map((d) => {
    d.caption = describe(d, rec.error);
    const sc = buildScene(d, ctx);
    sc.out = rec.out.slice(0, d.post.out);
    return sc;
  });
  const wide = scenes.some((s) => s.panels.some((p) => "w" in p && p.w > 420));
  return { frames, scenes, height: Math.max(0, ...scenes.map((s) => s.h)), showStack: ctx.showStack, wide };
}

/** A plain-text account of the run, for the checker (and for telling the tutor what happened). */
export function report(program: Instrumented | null, rec: Recording): string {
  const lines: string[] = [];
  if (!program) return `The code did not run. ${rec.error ?? ""}`;
  lines.push(`Ran ${rec.steps.filter((s) => s.ev === "step").length} statements.`);
  if (rec.error) lines.push(`STOPPED WITH AN ERROR at line ${rec.errorLine ?? "?"}: ${rec.error}`);
  if (rec.truncated) lines.push("STOPPED EARLY: the run was longer than the app records (too many steps, or an infinite loop). The learner sees only the first part.");
  const calls = buildCallsFlat(rec.steps).slice(0, 12);
  if (calls.length) lines.push("Top-level calls: " + calls.join("; "));
  const last = rec.steps[rec.steps.length - 1];
  if (last) {
    const g = last.frames[0];
    const vars = Object.entries(g?.vars ?? {}).map(([k, v]) => `${k} = ${clip(show(v, last.heap, false), 120)}`);
    if (vars.length) lines.push("Final values: " + vars.join("; "));
  }
  if (rec.out.length) lines.push("Printed:\n" + rec.out.slice(0, 20).join("\n"));
  const kinds = new Set<string>();
  const sample = buildModelSafe(program, rec);
  for (const sc of sample) for (const p of sc.panels) kinds.add(p.kind === "calls" ? "recursion tree" : p.kind === "dict" ? "table" : p.kind);
  lines.push(`Drawn for the learner: the code with the running line highlighted${kinds.size ? ", plus " + [...kinds].join(", ") : ""}.`);
  return lines.join("\n");
}

function buildCallsFlat(steps: Step[]) {
  const out: string[] = [];
  const open = new Map<number, number>();
  for (const s of steps) {
    const top = s.frames[s.frames.length - 1];
    if (s.ev === "call" && s.frames.length === 2) {
      open.set(top.id, out.length);
      out.push(`${top.name}(${clip(top.args, 80)})`);
    } else if (s.ev === "return" && open.has(top.id) && top.retText != null) out[open.get(top.id)!] += ` → ${clip(top.retText, 80)}`;
  }
  return out;
}

function buildModelSafe(program: Instrumented, rec: Recording): Scene[] {
  try {
    return buildModel(program, rec).scenes;
  } catch {
    return [];
  }
}
