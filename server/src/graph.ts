// Graph algorithms over a subject's concept DAG: ordering, adaptive diagnosis,
// and time-budgeted cram planning.
import { q, type Row } from "./db";

export interface G {
  nodes: Row[];
  parents: Map<number, number[]>; // prerequisites
  children: Map<number, number[]>; // dependents
}

export function loadGraph(subjectId: number): G {
  const nodes = q.all("SELECT * FROM concepts WHERE subject_id = ?", subjectId);
  const parents = new Map<number, number[]>();
  const children = new Map<number, number[]>();
  for (const n of nodes) {
    parents.set(n.id, []);
    children.set(n.id, []);
  }
  for (const e of q.all("SELECT from_id, to_id FROM edges WHERE subject_id = ?", subjectId)) {
    parents.get(e.to_id)?.push(e.from_id);
    children.get(e.from_id)?.push(e.to_id);
  }
  return { nodes, parents, children };
}

function closure(start: number, next: Map<number, number[]>): Set<number> {
  const seen = new Set<number>();
  const stack = [...(next.get(start) ?? [])];
  while (stack.length) {
    const n = stack.pop()!;
    if (seen.has(n)) continue;
    seen.add(n);
    stack.push(...(next.get(n) ?? []));
  }
  return seen;
}
export const ancestors = (g: G, id: number) => closure(id, g.parents);
export const descendants = (g: G, id: number) => closure(id, g.children);

/** Kahn's algorithm; cycle members (shouldn't exist) are appended at the end. */
export function topoOrder(g: G): number[] {
  const indeg = new Map(g.nodes.map((n) => [n.id, g.parents.get(n.id)!.length]));
  const ready = g.nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
  const out: number[] = [];
  while (ready.length) {
    const n = ready.shift()!;
    out.push(n);
    for (const c of g.children.get(n) ?? []) {
      indeg.set(c, indeg.get(c)! - 1);
      if (indeg.get(c) === 0) ready.push(c);
    }
  }
  for (const n of g.nodes) if (!out.includes(n.id)) out.push(n.id);
  return out;
}

/**
 * Adaptive diagnosis: find the edge of the learner's knowledge with as few
 * questions as possible. Knowing a concept implies knowing its prerequisites;
 * not knowing it implies not (reliably) knowing its dependents. So each answer
 * resolves a whole cone of the graph, and we ask the question that splits the
 * remaining uncertainty most evenly - binary search on a DAG.
 */
export function nextDiagnostic(g: G): Row | null {
  const open = g.nodes.filter((n) => !n.inferred);
  if (!open.length) return null;
  const openIds = new Set(open.map((n) => n.id));
  let best: Row | null = null;
  let bestScore = -1;
  for (const n of open) {
    const up = [...ancestors(g, n.id)].filter((x) => openIds.has(x)).length;
    const down = [...descendants(g, n.id)].filter((x) => openIds.has(x)).length;
    // Value of the worst-case outcome, tie-broken by exam weight.
    const score = Math.min(up, down) * 10 + Math.max(up, down) + n.weight;
    if (score > bestScore) {
      bestScore = score;
      best = n;
    }
  }
  return best;
}

export function applyDiagnostic(g: G, conceptId: number, knew: boolean) {
  const cone = knew ? ancestors(g, conceptId) : descendants(g, conceptId);
  const label = knew ? "known" : "weak";
  q.run("UPDATE concepts SET inferred = ? WHERE id = ?", label, conceptId);
  for (const id of cone) {
    q.run("UPDATE concepts SET inferred = ? WHERE id = ? AND inferred IS NULL", label, id);
  }
  // Directly tested concepts also seed spaced-repetition state.
  q.run(
    "UPDATE concepts SET state = ? WHERE id = ? AND state = 'new'",
    knew ? "taught" : "weak",
    conceptId,
  );
}

export interface PlanItem {
  conceptId: number;
  key: string;
  label: string;
  minutes: number;
  priority: number;
  mode: "learn" | "refresh";
  reason: string;
}

/**
 * Time-budgeted cram plan. Weak concepts that many others depend on, and that
 * the exam weights heavily, come first; then everything is re-sorted into
 * dependency order so you never study a node before its prerequisites.
 */
export function cramPlan(g: G, hours: number) {
  const items: PlanItem[] = g.nodes.map((n) => {
    const weak = n.inferred !== "known" || n.state === "weak";
    const dependents = descendants(g, n.id).size;
    const leverage = 1 + Math.log2(1 + dependents);
    return {
      conceptId: n.id,
      key: n.key,
      label: n.label,
      minutes: weak ? 8 : 2,
      priority: n.weight * leverage * (weak ? 1 : 0.25),
      mode: weak ? "learn" : "refresh",
      reason: weak
        ? dependents
          ? `Weak, and ${dependents} other concept${dependents > 1 ? "s" : ""} build on it`
          : "Weak"
        : "Looks solid - quick refresh",
    };
  });
  const budget = Math.max(15, hours * 60 * 0.85); // leave slack for breaks
  // A concept is only useful if its weak prerequisites are also in the plan.
  const chosen = new Set<number>();
  let used = 0;
  for (const it of [...items].sort((a, b) => b.priority - a.priority)) {
    const needed = [it.conceptId, ...ancestors(g, it.conceptId)].filter((id) => !chosen.has(id));
    const cost = needed.reduce((s, id) => s + items.find((x) => x.conceptId === id)!.minutes, 0);
    if (used + cost > budget) continue;
    needed.forEach((id) => chosen.add(id));
    used += cost;
  }
  const order = topoOrder(g);
  const plan = items
    .filter((i) => chosen.has(i.conceptId))
    .sort((a, b) => order.indexOf(a.conceptId) - order.indexOf(b.conceptId));
  const skipped = items
    .filter((i) => !chosen.has(i.conceptId))
    .sort((a, b) => b.priority - a.priority);
  return { items: plan, skipped, minutes: used, budgetMinutes: Math.round(budget) };
}
