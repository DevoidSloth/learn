// Rewrites a JavaScript program so that running it records what happens, statement by statement.
// Nothing about the algorithm is described by hand: the visualiser shows the program's real state.
//
// Inserted calls (the runtime lives in run.ts):
//   __t.s(line, $=>eval($), n)         about to run a statement; names[n] lists the variables in scope
//   __t.q(test)                        result of an if/loop condition
//   __t.e(name, $=>eval($), n, line)   function entered (names[n] = its parameters)
//   __t.r(value)                       value being returned
//   __t.t() / __t.x()                  function left by a throw / function left
//   __t.c(name, ev, n, line, fn)       call of an expression-bodied arrow function
import { parse } from "acorn";

export interface Directives {
  title?: string;
  bars: string[];
  heap: string[];
  hide: string[];
  skip: string[];
  graph: { name: string; directed: boolean }[];
  range: [string, string, string][];
}

export interface Instrumented {
  /** The code as shown to the learner (directive comments removed). Line numbers refer to this. */
  display: string;
  /** The rewritten program. */
  code: string;
  names: string[][];
  /** [collection, index] pairs seen in the source, e.g. a[i], s.charAt(i), seen.has(v). */
  pairs: [string, string][];
  /** [grid, row, col] seen as g[r][c]. */
  cells: [string, string, string][];
  directives: Directives;
}

const DIRECTIVE = /^\s*\/\/\s*@(title|bars|heap|hide|skip|graph|range)\b[ \t]*(.*)$/;

export function readDirectives(source: string): { display: string; directives: Directives } {
  const d: Directives = { bars: [], heap: [], hide: [], skip: [], graph: [], range: [] };
  const kept: string[] = [];
  for (const line of source.replace(/\r\n?/g, "\n").split("\n")) {
    const m = DIRECTIVE.exec(line);
    if (!m) {
      kept.push(line);
      continue;
    }
    const words = m[2].trim().split(/[\s,]+/).filter(Boolean);
    if (m[1] === "title") d.title = m[2].trim();
    else if (m[1] === "bars") d.bars.push(...words);
    else if (m[1] === "heap") d.heap.push(...words);
    else if (m[1] === "hide") d.hide.push(...words);
    else if (m[1] === "skip") d.skip.push(...words);
    else if (m[1] === "graph" && words[0]) d.graph.push({ name: words[0], directed: words.includes("directed") });
    else if (m[1] === "range" && words.length >= 3) d.range.push([words[0], words[1], words[2]]);
  }
  while (kept.length && !kept[0].trim()) kept.shift();
  while (kept.length && !kept[kept.length - 1].trim()) kept.pop();
  return { display: kept.join("\n"), directives: d };
}

interface Scope {
  names: string[];
  fn: boolean;
  self: boolean;
}
type Node = any;

const INDEX_METHODS = new Set(["charAt", "charCodeAt", "at", "get", "has", "add", "set", "delete"]);

function patternNames(p: Node, out: string[] = []): string[] {
  if (!p) return out;
  if (p.type === "Identifier") out.push(p.name);
  else if (p.type === "ObjectPattern") for (const q of p.properties) patternNames(q.type === "RestElement" ? q.argument : q.value, out);
  else if (p.type === "ArrayPattern") for (const q of p.elements) patternNames(q, out);
  else if (p.type === "AssignmentPattern") patternNames(p.left, out);
  else if (p.type === "RestElement") patternNames(p.argument, out);
  return out;
}

/** `i`, `i + 1`, `i - 1` all point at i. */
function indexName(n: Node): string | null {
  if (!n) return null;
  if (n.type === "Identifier") return n.name;
  if (n.type === "BinaryExpression" && (n.operator === "+" || n.operator === "-") && n.left.type === "Identifier" && n.right.type === "Literal")
    return n.left.name;
  return null;
}

export function instrument(source: string, opts: { keepDirectives?: boolean } = {}): Instrumented {
  const { display, directives } = opts.keepDirectives
    ? { display: source, directives: readDirectives(source).directives }
    : readDirectives(source);
  const ast = parse(display, { ecmaVersion: "latest", locations: true, allowReturnOutsideFunction: false }) as Node;

  const edits: { pos: number; text: string; close: boolean; seq: number }[] = [];
  let seq = 0;
  const open = (pos: number, text: string) => edits.push({ pos, text, close: false, seq: seq++ });
  const close = (pos: number, text: string) => edits.push({ pos, text, close: true, seq: seq++ });

  const names: string[][] = [];
  const nameIndex = new Map<string, number>();
  const pairs = new Map<string, [string, string]>();
  const cells = new Map<string, [string, string, string]>();

  const scopeNames = (scopes: Scope[]) => {
    const out: string[] = [];
    // Inside a function: everything it can see except globals (so closures show the variables they use).
    let near = scopes.length - 1;
    for (; near > 0 && !scopes[near].fn; near--);
    const self = scopes[near].self;
    let i = 1;
    for (; i < scopes.length && !scopes[i].fn; i++);
    if (i >= scopes.length) i = 0;
    for (; i < scopes.length; i++) for (const n of scopes[i].names) if (!out.includes(n)) out.push(n);
    if (self) out.push("this");
    const key = out.join(",");
    let idx = nameIndex.get(key);
    if (idx == null) {
      idx = names.length;
      names.push(out);
      nameIndex.set(key, idx);
    }
    return idx;
  };
  const step = (line: number, scopes: Scope[]) => `__t.s(${line},$=>eval($),${scopeNames(scopes)})`;
  const block = (): Scope => ({ names: [], fn: false, self: false });

  function wrapTest(test: Node, line: number, scopes: Scope[], withStep: boolean) {
    open(test.start, withStep ? `(${step(line, scopes)},__t.q(` : "__t.q(");
    close(test.end, withStep ? "))" : ")");
    expr(test, scopes);
  }

  function fn(node: Node, scopes: Scope[], hint?: string) {
    const name = String(node.id?.name ?? hint ?? "(anonymous)").replace(/[^\w$.()#]/g, "");
    // Constructors and @skip'd helpers run at full speed: they are set-up, not the algorithm.
    if (name === "constructor" || directives.skip.includes(name)) return;
    const src = display.slice(node.start, node.end);
    const scope: Scope = {
      names: patternNames({ type: "ArrayPattern", elements: node.params }),
      fn: true,
      self: node.type !== "ArrowFunctionExpression" && /\bthis\b/.test(src),
    };
    const inner = [...scopes, scope];
    for (const p of node.params) if (p.type === "AssignmentPattern") expr(p.right, inner);
    const line = node.loc.start.line;
    if (node.generator || node.async) {
      // Generators and async functions interleave with their callers, so they are not shown as frames.
      if (node.body.type === "BlockStatement") statements(node.body.body, inner);
      else expr(node.body, inner);
      return;
    }
    const idx = scopeNames(inner);
    if (node.body.type === "BlockStatement") {
      open(node.body.start + 1, `__t.e(${JSON.stringify(name)},$=>eval($),${idx},${line});try{`);
      close(node.body.end - 1, "}catch(__e){__t.t();throw __e}finally{__t.x()}");
      statements(node.body.body, inner);
    } else if (hint) {
      open(node.body.start, `__t.c(${JSON.stringify(name)},$=>eval($),${idx},${line},()=>(`);
      close(node.body.end, "))");
      expr(node.body, inner);
    } else expr(node.body, inner);
  }

  /** Walk an expression (or any non-statement node), looking for functions and index pairs. */
  function expr(node: Node, scopes: Scope[], hint?: string) {
    if (!node || typeof node.type !== "string") return;
    switch (node.type) {
      case "FunctionExpression":
      case "ArrowFunctionExpression":
      case "FunctionDeclaration":
        return fn(node, scopes, hint);
      case "MemberExpression": {
        if (node.computed) {
          const i = indexName(node.property);
          if (i && node.object.type === "Identifier") pairs.set(`${node.object.name}|${i}`, [node.object.name, i]);
          const o = node.object;
          if (i && o.type === "MemberExpression" && o.computed && o.object.type === "Identifier") {
            const r = indexName(o.property);
            if (r) cells.set(`${o.object.name}|${r}|${i}`, [o.object.name, r, i]);
          }
          // this.items[i] -> pair on the property name
          if (i && o.type === "MemberExpression" && !o.computed && o.property.type === "Identifier")
            pairs.set(`${o.property.name}|${i}`, [o.property.name, i]);
        }
        break;
      }
      case "CallExpression": {
        const c = node.callee;
        if (c.type === "MemberExpression" && !c.computed && INDEX_METHODS.has(c.property.name) && node.arguments[0]) {
          const i = indexName(node.arguments[0]);
          const target = c.object.type === "Identifier" ? c.object.name : c.object.type === "MemberExpression" && !c.object.computed ? c.object.property.name : null;
          if (i && target) pairs.set(`${target}|${i}`, [target, i]);
        }
        break;
      }
      case "VariableDeclarator":
        expr(node.init, scopes, node.id.type === "Identifier" ? node.id.name : undefined);
        return;
      case "AssignmentExpression":
        expr(node.left, scopes);
        expr(node.right, scopes, node.left.type === "Identifier" ? node.left.name : undefined);
        return;
      case "Property":
      case "MethodDefinition":
      case "PropertyDefinition": {
        if (node.computed) expr(node.key, scopes);
        const key = node.key?.name ?? node.key?.value;
        expr(node.value, scopes, key != null ? String(key) : undefined);
        return;
      }
      case "BlockStatement":
        return statements(node.body, [...scopes, block()]);
    }
    for (const k in node) {
      if (k === "type" || k === "loc" || k === "start" || k === "end") continue;
      const v = node[k];
      if (Array.isArray(v)) for (const c of v) expr(c, scopes);
      else if (v && typeof v.type === "string") expr(v, scopes);
    }
  }

  /** A statement in a position that takes exactly one statement (if/else/loop body). */
  function body(node: Node, scopes: Scope[], first?: string) {
    if (node.type === "BlockStatement") {
      const inner = [...scopes, block()];
      if (first) open(node.start + 1, first.replace("§", String(scopeNames(inner))) + ";");
      return statements(node.body, inner);
    }
    const inner = [...scopes, block()];
    open(node.start, "{" + (first ? first.replace("§", String(scopeNames(inner))) + ";" : ""));
    close(node.end, "}");
    statement(node, inner);
  }

  function statements(list: Node[], scopes: Scope[]) {
    for (const s of list) statement(s, scopes);
  }

  function statement(node: Node, scopes: Scope[]) {
    const here = scopes[scopes.length - 1];
    const line = node.loc.start.line;
    const mark = () => open(node.start, step(line, scopes) + ";");
    switch (node.type) {
      case "FunctionDeclaration":
        return fn(node, scopes);
      case "ClassDeclaration":
        return expr(node.body, scopes);
      case "EmptyStatement":
        return;
      case "BlockStatement":
        return statements(node.body, [...scopes, block()]);
      case "LabeledStatement":
        return statement(node.body, scopes);
      case "WhileStatement":
        wrapTest(node.test, line, scopes, true);
        return body(node.body, scopes);
      case "DoWhileStatement":
        body(node.body, scopes);
        return wrapTest(node.test, node.test.loc.start.line, scopes, true);
      case "ForStatement": {
        const loop = block();
        const inner = [...scopes, loop];
        if (node.init) {
          expr(node.init, inner);
          if (node.init.type === "VariableDeclaration") for (const d of node.init.declarations) patternNames(d.id, loop.names);
        }
        if (node.update) {
          // The update gets its own stop, so "i++" is seen separately from the last line of the body.
          open(node.update.start, `(${step(line, inner)},`);
          close(node.update.end, ")");
          expr(node.update, inner);
        }
        if (node.test) {
          wrapTest(node.test, line, inner, true);
          return body(node.body, inner);
        }
        return body(node.body, inner, `__t.s(${line},$=>eval($),§)`);
      }
      case "ForOfStatement":
      case "ForInStatement": {
        const loop = block();
        expr(node.right, scopes);
        if (node.left.type === "VariableDeclaration") for (const d of node.left.declarations) patternNames(d.id, loop.names);
        return body(node.body, [...scopes, loop], `__t.s(${line},$=>eval($),§)`);
      }
      case "IfStatement":
        mark();
        wrapTest(node.test, line, scopes, false);
        body(node.consequent, scopes);
        if (node.alternate) body(node.alternate, scopes);
        return;
      case "ReturnStatement":
        mark();
        if (node.argument) {
          open(node.argument.start, "__t.r(");
          close(node.argument.end, ")");
          expr(node.argument, scopes);
        }
        return;
      case "VariableDeclaration":
        mark();
        for (const d of node.declarations) expr(d, scopes);
        for (const d of node.declarations) patternNames(d.id, here.names);
        return;
      case "TryStatement":
        statements(node.block.body, [...scopes, block()]);
        if (node.handler) {
          const c = block();
          patternNames(node.handler.param, c.names);
          statements(node.handler.body.body, [...scopes, c]);
        }
        if (node.finalizer) statements(node.finalizer.body, [...scopes, block()]);
        return;
      case "SwitchStatement": {
        mark();
        expr(node.discriminant, scopes);
        const inner = [...scopes, block()];
        for (const c of node.cases) {
          if (c.test) expr(c.test, inner);
          statements(c.consequent, inner);
        }
        return;
      }
      default:
        mark();
        expr(node, scopes);
    }
  }

  statements(ast.body, [{ names: [], fn: true, self: false }]);

  // Apply edits back to front. At one position: closers (innermost first) come before openers (outermost first).
  edits.sort((a, b) => a.pos - b.pos || Number(b.close) - Number(a.close) || (a.close ? b.seq - a.seq : a.seq - b.seq));
  let code = "";
  let at = 0;
  for (const e of edits) {
    code += display.slice(at, e.pos) + e.text;
    at = e.pos;
  }
  code += display.slice(at);
  return { display, code, names, pairs: [...pairs.values()], cells: [...cells.values()], directives };
}
