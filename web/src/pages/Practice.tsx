// Review (spaced repetition), Diagnostic (adaptive gap-finding) and Cram (time-boxed exam prep).
import { ArrowRight, StopCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, stream, type PublicQuestion } from "../api";
import { RichText } from "../Markdown";
import { go } from "../router";
import { TopBar } from "../shell";
import { QuestionCard, useApp } from "../widgets";

function Loading({ text }: { text: string }) {
  return (
    <div className="row muted small" style={{ gap: 12, padding: "18px 0" }}>
      <span className="typing"><i /><i /><i /></span>
      {text}
    </div>
  );
}

export function Review({ subjectId }: { subjectId?: number }) {
  const { refreshTree } = useApp();
  const [q, setQ] = useState<PublicQuestion | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [done, setDone] = useState<{ nextDue: string | null } | null>(null);
  const [tally, setTally] = useState({ n: 0, right: 0 });
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const skip = useRef<number[]>([]);

  const next = useCallback(async () => {
    setLoading(true);
    setErr("");
    try {
      const params = new URLSearchParams();
      if (subjectId) params.set("subject", String(subjectId));
      if (skip.current.length) params.set("skip", skip.current.join(","));
      const r = await api(`/review/next?${params}`);
      if (r.done) {
        setDone(r);
        refreshTree();
      } else {
        setQ(r.question);
        setRemaining(r.remaining);
      }
    } catch (e: any) {
      setErr(e.message);
    }
    setLoading(false);
  }, [subjectId, refreshTree]);

  useEffect(() => {
    next();
  }, [next]);

  const total = tally.n + remaining;
  return (
    <>
      <TopBar crumbs={[{ label: "Review" }]} />
      <div className="scroll">
        <div className="page">
          {done ? (
            <div className="done-hero">
              <div className="big">{tally.n ? `${tally.right} of ${tally.n}` : "All caught up"}</div>
              <p>
                {tally.n ? "Review done. " : ""}
                {done.nextDue
                  ? `The next concept comes due ${new Date(done.nextDue).toLocaleString(undefined, { weekday: "long", hour: "numeric", minute: "2-digit" })}.`
                  : "Learn something new to fill your review queue."}
              </p>
              <a className="btn ghost" href="#/">Back home</a>
            </div>
          ) : (
            <>
              <header className="page-head">
                <h1>Review</h1>
                <p className="lede">A fresh question for each concept, so you practise the idea and not the wording.</p>
              </header>
              <div className="practice-head">
                <div className="progress"><div style={{ width: `${total ? (tally.n / total) * 100 : 0}%` }} /></div>
                <span>{remaining} due</span>
              </div>
              {err && <p className="err">{err}</p>}
              {loading && <Loading text={q ? "Next question…" : "Finding what's due. New questions get written when needed."} />}
              {q && !loading && (
                <QuestionCard
                  key={q.id}
                  q={q}
                  source="review"
                  onNext={(r) => {
                    setTally((t) => ({ n: t.n + 1, right: t.right + (r === "correct" ? 1 : 0) }));
                    if (r !== "correct") skip.current.push(q.concept.id);
                    next();
                  }}
                />
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}

export function Diagnostic({ subjectId }: { subjectId: number }) {
  const { refreshTree } = useApp();
  const [q, setQ] = useState<PublicQuestion | null>(null);
  const [progress, setProgress] = useState({ answered: 0, resolved: 0, total: 1 });
  const [title, setTitle] = useState("");
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api(`/subjects/${subjectId}`).then((s) => setTitle(s.title)).catch(() => {});
  }, [subjectId]);

  const next = useCallback(async () => {
    setLoading(true);
    try {
      for (;;) {
        const r = await api(`/subjects/${subjectId}/diagnostic/next`);
        if (r.retry) continue;
        if (r.done) {
          refreshTree();
          return go(`/subject/${subjectId}`);
        }
        setQ(r.question);
        setProgress(r.progress);
        break;
      }
    } catch (e: any) {
      setErr(e.message);
    }
    setLoading(false);
  }, [subjectId, refreshTree]);

  useEffect(() => {
    next();
  }, [next]);

  const finish = async () => {
    await api(`/subjects/${subjectId}/diagnostic/finish`, { method: "POST" });
    refreshTree();
    go(`/subject/${subjectId}`);
  };

  return (
    <>
      <TopBar
        crumbs={[{ label: title || "Subject", href: `#/subject/${subjectId}` }, { label: "Diagnostic" }]}
        right={
          <button className="btn sm quiet" onClick={finish}>
            <StopCircle size={14} /> Stop and plan
          </button>
        }
      />
      <div className="scroll">
        <div className="page">
          <header className="page-head">
            <h1>Finding your gaps</h1>
            <p className="lede">Answer honestly. "I don't know" tells us more than a lucky guess.</p>
          </header>
          <div className="practice-head">
            <div className="progress"><div style={{ width: `${(progress.resolved / progress.total) * 100}%` }} /></div>
            <span>
              {progress.resolved} of {progress.total} mapped
            </span>
          </div>
          {err && <p className="err">{err}</p>}
          {loading && <Loading text="Picking the most informative next question…" />}
          {q && !loading && <QuestionCard key={q.id} q={q} source="diagnostic" allowExplain={false} onNext={next} />}
        </div>
      </div>
    </>
  );
}

export function Cram({ subjectId }: { subjectId: number }) {
  const [s, setS] = useState<any>(null);
  const [queue, setQueue] = useState<number[]>([]);
  const [stage, setStage] = useState<"card" | "quiz">("card");
  const [card, setCard] = useState("");
  const [cardBusy, setCardBusy] = useState(false);
  const [q, setQ] = useState<PublicQuestion | null>(null);
  const [qCount, setQCount] = useState(0);
  const [misses, setMisses] = useState<Record<number, number>>({});
  const [err, setErr] = useState("");
  const [start] = useState(Date.now());
  const [, tick] = useState(0);

  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 30000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    api(`/subjects/${subjectId}`).then((d) => {
      setS(d);
      const done = new Set(d.plan?.done ?? []);
      setQueue((d.plan?.items ?? []).map((i: any) => i.conceptId).filter((id: number) => !done.has(id)));
    });
  }, [subjectId]);

  const current = queue[0];
  const item = s?.plan?.items.find((i: any) => i.conceptId === current);

  useEffect(() => {
    if (!current) return;
    setStage("card");
    setCard("");
    setQ(null);
    setQCount(0);
    setCardBusy(true);
    setErr("");
    let alive = true;
    stream(`/concepts/${current}/crash`, (e) => alive && e.type === "delta" && setCard((c) => c + e.text))
      .catch((e) => alive && setErr(e.message))
      .finally(() => alive && setCardBusy(false));
    return () => {
      alive = false;
    };
  }, [current]);

  const loadQuestion = async () => {
    setStage("quiz");
    setQ(null);
    try {
      const r = await api(`/concepts/${current}/question`);
      setQ(r.question);
    } catch (e: any) {
      setErr(e.message);
    }
  };

  // Enter on the crash card moves on to the questions.
  useEffect(() => {
    if (stage !== "card" || cardBusy || !card) return;
    const on = (e: KeyboardEvent) => {
      if (e.key === "Enter" && !(e.target as HTMLElement).closest("input,textarea")) {
        e.preventDefault();
        loadQuestion();
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  });

  const afterAnswer = async (result: string) => {
    const n = qCount + 1;
    setQCount(n);
    if (result !== "correct" && (misses[current] ?? 0) < 1) {
      // Interleave: come back to it after a couple of other concepts.
      setMisses((m) => ({ ...m, [current]: (m[current] ?? 0) + 1 }));
      setQueue((qq) => {
        const rest = qq.slice(1);
        rest.splice(Math.min(2, rest.length), 0, current);
        return rest;
      });
      return;
    }
    if (n < (item?.mode === "learn" ? 2 : 1) && result === "correct") return loadQuestion();
    const r = await api(`/subjects/${subjectId}/plan/done`, { json: { conceptId: current } });
    setS((x: any) => ({ ...x, plan: r.plan }));
    setQueue((qq) => qq.slice(1));
  };

  const crumbs = [{ label: s?.title ?? "…", href: `#/subject/${subjectId}` }, { label: "Revise" }];
  if (!s) return <TopBar crumbs={crumbs} />;
  if (!s.plan)
    return (
      <>
        <TopBar crumbs={crumbs} />
        <div className="page"><p className="muted">No revision plan yet. <a href={`#/subject/${subjectId}`}>Back to the subject</a></p></div>
      </>
    );
  const total = s.plan.items.length;
  const doneN = s.plan.done.length;
  const mins = Math.round((Date.now() - start) / 60000);

  return (
    <>
      <TopBar crumbs={crumbs} right={<span className="tiny faint">{mins} min in, {Math.round(s.plan.minutes)} planned</span>} />
      <div className="scroll">
        <div className="page">
          {!current ? (
            <div className="done-hero">
              <div className="big">Plan complete</div>
              <p>All {total} concepts covered. Each one is now scheduled for spaced review.</p>
              <div className="row" style={{ justifyContent: "center" }}>
                <button className="btn" onClick={() => go(`/subject/${subjectId}`)}>Open the cheat sheet</button>
                <button className="btn ghost" onClick={() => go(`/review/${subjectId}`)}>Keep reviewing</button>
              </div>
            </div>
          ) : (
            <>
              <div className="practice-head">
                <div className="progress"><div style={{ width: `${(doneN / total) * 100}%` }} /></div>
                <span>{doneN} of {total}</span>
              </div>
              <header className="page-head" style={{ marginBottom: 24 }}>
                <h1>{item?.label}</h1>
                <p className="lede">{item?.reason}{misses[current] ? ". Second pass." : ""}</p>
              </header>
              {err && <p className="err">{err}</p>}
              {stage === "card" && (
                <div className="crash">
                  {card ? <RichText text={card} /> : <Loading text="Writing a three-minute explainer…" />}
                  {!cardBusy && card && (
                    <div className="qw-actions" style={{ marginTop: 28 }}>
                      <button className="btn" autoFocus onClick={loadQuestion}>
                        Test me <ArrowRight size={15} />
                      </button>
                      <span className="keys"><kbd>↵</kbd></span>
                    </div>
                  )}
                </div>
              )}
              {stage === "quiz" &&
                (q ? <QuestionCard key={q.id} q={q} source="cram" showConcept={false} onNext={afterAnswer} /> : <Loading text="Getting a question…" />)}
            </>
          )}
        </div>
      </div>
    </>
  );
}
