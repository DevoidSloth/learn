// A coding exercise inside a lesson: write a function, run the tutor's tests, step through your own code.
import { Check, Footprints, Play, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { highlight } from "./code";
import { Markdown } from "./Markdown";
import { Trace } from "./trace/Trace";
import { runTests, type TestCase, type TestResult } from "./trace/run";
import type { BlockAnswer } from "./widgets";

export interface CodeData {
  concept?: string;
  prompt: string;
  starter?: string;
  tests: TestCase[];
  solution?: string;
  explanation?: string;
}

const want = (t: TestCase) => JSON.stringify(t.expect) ?? "undefined";

/** A textarea with highlighted code painted underneath it. */
export function CodeEditor({ value, onChange, onRun, label }: { value: string; onChange: (v: string) => void; onRun?: () => void; label: string }) {
  const pre = useRef<HTMLPreElement>(null);
  const html = useMemo(() => highlight(value, "javascript") + "\n", [value]);
  return (
    <div className="code-edit-wrap">
      <pre ref={pre} aria-hidden="true" dangerouslySetInnerHTML={{ __html: html }} />
      <textarea
        className="code-edit"
        value={value}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        aria-label={label}
        rows={Math.max(5, value.split("\n").length + 1)}
        onChange={(e) => onChange(e.target.value)}
        onScroll={(e) => {
          if (pre.current) pre.current.scrollLeft = e.currentTarget.scrollLeft;
        }}
        onKeyDown={(e) => {
          const t = e.currentTarget;
          const s = t.selectionStart;
          const put = (text: string, caret: number) => {
            onChange(value.slice(0, s) + text + value.slice(t.selectionEnd));
            requestAnimationFrame(() => t.setSelectionRange(caret, caret));
          };
          if (e.key === "Tab" && !e.shiftKey) {
            e.preventDefault();
            put("  ", s + 2);
          } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            onRun?.();
          } else if (e.key === "Enter" && !e.shiftKey) {
            // Keep the indentation of the current line; go one level deeper after an opening brace.
            e.preventDefault();
            const line = value.slice(value.lastIndexOf("\n", s - 1) + 1, s);
            const indent = (/^\s*/.exec(line)?.[0] ?? "") + (/[{([]\s*$/.test(line) ? "  " : "");
            put("\n" + indent, s + 1 + indent.length);
          }
        }}
      />
    </div>
  );
}

export function CodeExercise({ data, answered, onAnswer }: { data: CodeData; answered?: BlockAnswer; onAnswer: (a: BlockAnswer) => void }) {
  const tests = useMemo(() => (Array.isArray(data.tests) ? data.tests.filter((t) => t && typeof t.call === "string") : []), [data]);
  const [code, setCode] = useState(data.starter ?? "");
  const [results, setResults] = useState<TestResult[] | null>(null);
  const [error, setError] = useState("");
  const [ranCode, setRanCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [stepping, setStepping] = useState<string | null>(null);
  const [showSolution, setShowSolution] = useState(false);
  const done = answered;

  const run = async () => {
    setBusy(true);
    const r = await runTests(code, tests);
    setResults(r.error ? null : r.results);
    setError(r.error ?? "");
    setRanCode(code);
    setBusy(false);
    return r;
  };
  const submit = async () => {
    const r = results && ranCode === code && !error ? { results, error: undefined } : await run();
    const passed = r.results.filter((x) => x.pass).length;
    const failures = r.error
      ? [r.error]
      : r.results.flatMap((x, i) => (x.pass ? [] : [`${tests[i].call} should be ${want(tests[i])} but ${x.error ? `threw ${x.error}` : `was ${x.got}`}`]));
    onAnswer({ choice: [], code, passed, total: tests.length, failures: failures.slice(0, 6) });
  };
  const fresh = results && ranCode === code;
  const passed = results?.filter((x) => x.pass).length ?? 0;
  const allPass = !!fresh && tests.length > 0 && passed === tests.length;
  const firstFail = results?.findIndex((x) => !x.pass) ?? -1;
  const stepCall = tests[firstFail >= 0 ? firstFail : 0]?.call;
  const shownCode = done?.code ?? code;
  const result = done && (done.dontKnow ? "dontknow" : (done.result ?? (done.total && done.passed === done.total ? "correct" : done.passed ? "partial" : "wrong")));

  return (
    <div className="qw code-ex">
      <div className="q">
        <Markdown text={data.prompt ?? ""} />
      </div>
      {done ? (
        !done.dontKnow && shownCode.trim() && (
          <div className="md">
            <pre>
              <code dangerouslySetInnerHTML={{ __html: highlight(shownCode, "javascript") }} />
            </pre>
          </div>
        )
      ) : (
        <CodeEditor value={code} onChange={setCode} onRun={run} label="Your code" />
      )}
      {error && !done && <div className="code-err">{error}</div>}
      {results && !done && !error && (
        <ul className={`code-tests${fresh ? "" : " stale"}`} aria-label="Test results">
          {results.map((r, i) => (
            <li key={i} className={r.pass ? "pass" : "fail"}>
              {r.pass ? <Check size={14} /> : <X size={14} />}
              <code>{tests[i].call}</code>
              {r.pass ? (
                <span className="got">→ {r.got}</span>
              ) : (
                <span className="got">
                  {r.error ? r.error : `→ ${r.got}`}, expected <b>{want(tests[i])}</b>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {!done ? (
        <div className="qw-actions">
          <button className="btn sm" onClick={allPass ? submit : run} disabled={busy || !code.trim()}>
            {allPass ? (
              <>
                <Check size={14} /> Submit
              </>
            ) : (
              <>
                <Play size={13} /> Run tests
              </>
            )}
          </button>
          {fresh && !allPass && (
            <button className="btn sm ghost" onClick={submit} disabled={busy}>
              Submit anyway and get help
            </button>
          )}
          {stepCall && code.trim() && (
            <button className="btn sm quiet" onClick={() => setStepping(stepping == null ? `${code}\n${stepCall};` : null)}>
              <Footprints size={14} /> {stepping == null ? "Step through my code" : "Hide the steps"}
            </button>
          )}
          <button className="btn sm quiet" onClick={() => onAnswer({ choice: [], dontKnow: true, code, passed: 0, total: tests.length })}>
            I don't know
          </button>
          <span className="keys">
            <kbd>⌘</kbd>
            <kbd>↵</kbd> run
          </span>
        </div>
      ) : (
        <>
          <div className={`verdict ${result}`}>
            {result === "correct" ? <Check size={16} /> : <X size={16} />}
            {result === "correct" ? "All tests pass" : result === "dontknow" ? "Here's one way to do it" : `${done.passed ?? 0} of ${done.total ?? tests.length} tests pass`}
          </div>
          {data.solution && (result !== "correct" || showSolution) && (
            <div className="md" style={{ marginTop: 10 }}>
              <pre>
                <code dangerouslySetInnerHTML={{ __html: highlight(data.solution, "javascript") }} />
              </pre>
            </div>
          )}
          {data.solution && result === "correct" && !showSolution && (
            <button className="linkish" style={{ marginTop: 8 }} onClick={() => setShowSolution(true)}>
              Compare with the tutor's solution
            </button>
          )}
          {data.explanation && (
            <div className="explain">
              <Markdown text={data.explanation} />
            </div>
          )}
        </>
      )}
      {stepping != null && !done && (
        <div className="fig fig-trace" style={{ marginBottom: 0 }}>
          <div className="fig-body">
            <Trace key={stepping} source={stepping} autoPlay={false} />
          </div>
        </div>
      )}
    </div>
  );
}
