// Runs instrumented code in a sandboxed frame (opaque origin, no network) and returns the recording.
import { instrument, type Instrumented } from "./instrument";

/** A value as recorded: primitives as themselves, everything else tagged. */
export type Val = number | string | boolean | null | ["u"] | ["r", number] | ["n", string] | ["x"];
export type HeapObj =
  | { t: "a"; v: Val[] }
  | { t: "o"; c?: string; e: [string, Val][] }
  | { t: "m"; e: [Val, Val][] }
  | { t: "s"; v: Val[] };
export interface Frame {
  id: number;
  name: string;
  line: number;
  args: string;
  vars: Record<string, Val>;
  ret?: Val;
  retText?: string;
  retShort?: string;
}
export interface Step {
  ev: "step" | "call" | "return" | "end" | "error";
  line: number | null;
  frames: Frame[];
  heap: Record<number, HeapObj>;
  out: number;
  cond?: boolean;
}
export interface Recording {
  steps: Step[];
  out: string[];
  error?: string;
  errorLine?: number | null;
  truncated?: "limit" | "time";
}
export interface TestResult {
  pass: boolean;
  got?: string;
  error?: string;
}

// Plain JavaScript on purpose: this text is evaluated inside the frame (and by the tests).
export const RUNTIME = String.raw`
(function () {
  var steps, stack, out, ids, nid, fid, names, t0, max, quiet, count, budget, halted;
  function Stop(m) { this.m = m; }
  function rep(v, d, top) {
    var t = typeof v;
    if (v === null) return "null";
    if (t === "undefined") return "undefined";
    if (t === "string") return top ? v : JSON.stringify(v);
    if (t === "number" || t === "boolean" || t === "bigint") return String(v);
    if (t === "function") return "ƒ " + (v.name || "");
    if (t === "symbol") return v.toString();
    if (d > 2) return Array.isArray(v) ? "[…]" : "{…}";
    try {
      if (Array.isArray(v)) return "[" + v.slice(0, 24).map(function (x) { return rep(x, d + 1); }).join(", ") + (v.length > 24 ? ", …" : "") + "]";
      if (v instanceof Map) return "Map{" + Array.from(v).slice(0, 12).map(function (e) { return rep(e[0], d + 1) + " → " + rep(e[1], d + 1); }).join(", ") + "}";
      if (v instanceof Set) return "Set{" + Array.from(v).slice(0, 16).map(function (x) { return rep(x, d + 1); }).join(", ") + "}";
      var c = v.constructor && v.constructor !== Object ? v.constructor.name : "";
      return c + "{" + Object.keys(v).slice(0, 8).map(function (k) { return k + ": " + rep(v[k], d + 1); }).join(", ") + "}";
    } catch (e) { return "{…}"; }
  }
  // A short name for a value, for call labels: fib(4), insert(‹8›, 6), sort([9 items]).
  function brief(v) {
    if (v === null || typeof v !== "object") return rep(v, 1);
    var s = rep(v, 1);
    if (Array.isArray(v)) return s.length <= 16 ? s : "[" + v.length + " items]";
    if (v instanceof Map || v instanceof Set) return s.length <= 16 ? s : (v instanceof Map ? "Map(" : "Set(") + v.size + ")";
    var L = ["val", "value", "data", "key", "item", "char", "name", "id", "label"];
    for (var i = 0; i < L.length; i++) if (L[i] in v && (v[L[i]] === null || typeof v[L[i]] !== "object")) return "‹" + rep(v[L[i]], 1) + "›";
    return s.length <= 16 ? s : "{…}";
  }
  function ser(v, heap, st) {
    var t = typeof v;
    if (v === null || t === "boolean") return v;
    if (t === "string") return v.length > 300 ? v.slice(0, 300) + "…" : v;
    if (t === "number") return isFinite(v) ? v : ["n", String(v)];
    if (t === "undefined") return ["u"];
    if (t === "function") return ["n", "ƒ " + (v.name || "")];
    if (t !== "object") return ["n", String(v)];
    var id = ids.get(v);
    if (!id) { id = nid++; ids.set(v, id); }
    if (heap[id]) return ["r", id];
    if (++st.n > 500) return ["x"];
    var o;
    try {
      if (Array.isArray(v)) {
        o = heap[id] = { t: "a", v: [] };
        for (var i = 0; i < v.length && i < 400; i++) o.v.push(ser(v[i], heap, st));
      } else if (v instanceof Map) {
        o = heap[id] = { t: "m", e: [] };
        var n = 0;
        v.forEach(function (val, key) { if (n++ < 200) o.e.push([ser(key, heap, st), ser(val, heap, st)]); });
      } else if (v instanceof Set) {
        o = heap[id] = { t: "s", v: [] };
        var m = 0;
        v.forEach(function (val) { if (m++ < 200) o.v.push(ser(val, heap, st)); });
      } else {
        o = heap[id] = { t: "o", e: [] };
        var cn = v.constructor && v.constructor !== Object ? v.constructor.name : "";
        if (cn) o.c = cn;
        var keys = Object.keys(v);
        for (var k = 0; k < keys.length && k < 60; k++) {
          var val = v[keys[k]];
          if (typeof val !== "function") o.e.push([keys[k], ser(val, heap, st)]);
        }
      }
    } catch (e) { heap[id] = { t: "o", e: [] }; }
    return ["r", id];
  }
  function vars(f, heap, st) {
    var o = {};
    if (!f.ev) return o;
    var ns = names[f.ni] || [];
    for (var i = 0; i < ns.length; i++) {
      var val;
      try { val = f.ev(ns[i]); } catch (e) { continue; }
      if (typeof val === "function") continue;
      if (ns[i] === "this" && (val == null || val === self)) continue;
      o[ns[i]] = ser(val, heap, st);
    }
    return o;
  }
  function snap(ev, line) {
    if (halted) return;
    if (quiet) { if (++count > budget) { halted = true; throw new Stop("limit"); } return; }
    if (steps.length >= max) { halted = true; throw new Stop("limit"); }
    if ((steps.length & 31) === 0 && Date.now() - t0 > 4000) { halted = true; throw new Stop("time"); }
    var heap = {}, st = { n: 0 }, fr = [];
    for (var i = 0; i < stack.length; i++) {
      var f = stack[i];
      var g = { id: f.id, name: f.name, line: f.line, args: f.args, vars: vars(f, heap, st) };
      if (f.hasRet) { g.ret = ser(f.ret, heap, st); g.retText = rep(f.ret, 1); g.retShort = brief(f.ret); }
      fr.push(g);
    }
    steps.push({ ev: ev, line: line, frames: fr, heap: heap, out: out.length });
  }
  var T = {
    s: function (line, ev, ni) {
      var f = stack[stack.length - 1];
      f.ev = ev; f.ni = ni; f.line = line;
      snap("step", line);
      f.last = steps.length - 1;
    },
    q: function (v) {
      var f = stack[stack.length - 1];
      if (!quiet && !halted && f.last != null && steps[f.last]) steps[f.last].cond = !!v;
      return v;
    },
    e: function (name, ev, ni, line) {
      if (stack.length > 300) throw new RangeError("Too much recursion: the call stack passed 300 frames");
      var a = [], ns = names[ni] || [];
      if (!quiet) for (var i = 0; i < ns.length; i++) if (ns[i] !== "this") { try { a.push(brief(ev(ns[i]))); } catch (e) {} }
      stack.push({ id: ++fid, name: name, ev: ev, ni: ni, line: line, args: a.join(", ") });
      snap("call", line);
    },
    r: function (v) { var f = stack[stack.length - 1]; f.hasRet = true; f.ret = v; return v; },
    t: function () { stack[stack.length - 1].threw = true; },
    x: function () {
      var f = stack[stack.length - 1];
      try { if (!f.threw) snap("return", f.line); } finally { stack.pop(); }
    },
    c: function (name, ev, ni, line, fn) {
      T.e(name, ev, ni, line);
      try { return T.r(fn()); } catch (e) { T.t(); throw e; } finally { T.x(); }
    },
    eq: function eq(a, b) {
      if (a === b) return true;
      if (typeof a === "number" && typeof b === "number") return (a !== a && b !== b) || Math.abs(a - b) < 1e-9;
      if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
      if (a instanceof Set) a = Array.from(a);
      if (a instanceof Map) { var m = {}; a.forEach(function (v, k) { m[k] = v; }); a = m; }
      if (Array.isArray(a) !== Array.isArray(b)) return false;
      var ka = Object.keys(a), kb = Object.keys(b);
      if (ka.length !== kb.length) return false;
      for (var i = 0; i < ka.length; i++) if (!eq(a[ka[i]], b[ka[i]])) return false;
      return true;
    },
    tests: function (fns, expected) {
      var res = [];
      for (var i = 0; i < fns.length; i++) {
        count = 0; halted = false; stack.length = 1;
        try {
          var v = fns[i]();
          res.push({ pass: T.eq(v, expected[i]), got: rep(v, 0) });
        } catch (e) {
          res.push({ pass: false, error: e instanceof Stop ? "Ran too long (an infinite loop?)" : String((e && e.name ? e.name + ": " : "") + (e && e.message || e)) });
        }
      }
      T.results = res;
    }
  };
  self.__t = T;
  self.__run = function (msg) {
    steps = []; out = []; ids = new WeakMap(); nid = 1; fid = 0; names = msg.names; t0 = Date.now();
    max = msg.max || 1500; quiet = !!msg.quiet; count = 0; budget = 3e6; halted = false;
    stack = [{ id: 0, name: "global", ev: null, ni: -1, line: 0, args: "" }];
    T.results = null;
    var log = function () { if (out.length < 300) out.push(Array.prototype.map.call(arguments, function (x) { return rep(x, 0, true); }).join(" ")); };
    self.console = { log: log, info: log, warn: log, error: log, debug: log, table: log };
    var res = { steps: steps, out: out };
    try {
      (0, eval)(msg.code);
      snap("end", null);
    } catch (e) {
      if (e instanceof Stop) res.truncated = e.m;
      else {
        res.error = String((e && e.name && e.name !== "Error" ? e.name + ": " : "") + (e && e.message || e));
        var lastLine = null;
        for (var i = steps.length - 1; i >= 0 && lastLine == null; i--) if (steps[i].ev === "step") lastLine = steps[i].line;
        res.errorLine = lastLine;
        halted = false; stack.length = 1;
        try { snap("error", lastLine); } catch (e2) {}
      }
    }
    if (T.results) res.tests = T.results;
    return res;
  };
})();
`;

const FRAME_DOC = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'">
</head><body><script>${RUNTIME}
window.addEventListener("message",function(e){var m=e.data||{};if(!m.__run)return;var r;
try{r=__run(m)}catch(err){r={steps:[],out:[],error:String(err&&err.message||err)}}
r.__trace=m.__run;try{parent.postMessage(r,"*")}catch(err){parent.postMessage({__trace:m.__run,steps:[],out:[],error:"The run could not be read back: "+String(err&&err.message||err)},"*")}});parent.postMessage({__traceReady:1},"*");<\/script></body></html>`;

function runInFrame(msg: Record<string, unknown>): Promise<any> {
  return new Promise((resolve) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = "position:fixed;width:0;height:0;border:0;visibility:hidden";
    const id = Math.random();
    const done = (r: any) => {
      clearTimeout(timer);
      window.removeEventListener("message", on);
      frame.remove();
      resolve(r);
    };
    const on = (e: MessageEvent) => {
      if (e.source !== frame.contentWindow) return;
      if (e.data?.__traceReady) frame.contentWindow!.postMessage({ ...msg, __run: id }, "*");
      else if (e.data?.__trace === id) done(e.data);
    };
    const timer = setTimeout(() => done({ steps: [], out: [], error: "The code took too long to run." }), 12000);
    window.addEventListener("message", on);
    frame.srcdoc = FRAME_DOC;
    document.body.appendChild(frame);
  });
}

export interface Traced {
  program: Instrumented | null;
  display: string;
  recording: Recording;
}

function syntaxError(e: any, what = "This code") {
  const at = e?.loc ? ` (line ${e.loc.line})` : "";
  return `${what} has a syntax error${at}: ${String(e?.message ?? e).replace(/\s*\(\d+:\d+\)$/, "")}`;
}

/** Instrument and run a program, recording every step. */
export async function trace(source: string, max = 1500): Promise<Traced> {
  let program: Instrumented;
  try {
    program = instrument(source);
  } catch (e: any) {
    return { program: null, display: source, recording: { steps: [], out: [], error: syntaxError(e), errorLine: e?.loc?.line ?? null } };
  }
  const recording: Recording = await runInFrame({ code: program.code, names: program.names, max });
  return { program, display: program.display, recording };
}

export interface TestCase {
  call: string;
  expect: unknown;
}

/** Run a learner's code against test calls. Loops are budgeted, so an infinite loop fails instead of hanging. */
export async function runTests(code: string, tests: TestCase[]): Promise<{ results: TestResult[]; error?: string }> {
  let program: Instrumented;
  try {
    program = instrument(code, { keepDirectives: true });
  } catch (e: any) {
    return { results: [], error: syntaxError(e, "Your code") };
  }
  const calls = tests.map((t) => `()=>(${t.call})`).join(",");
  const res = await runInFrame({
    code: `${program.code}\n;__t.tests([${calls}],${JSON.stringify(tests.map((t) => t.expect ?? null))});`,
    names: program.names,
    quiet: true,
  });
  if (!res.tests) return { results: [], error: res.truncated ? "Your code ran too long before the tests started (an infinite loop?)." : res.error || "The tests could not run." };
  return { results: res.tests };
}
