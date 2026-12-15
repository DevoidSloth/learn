// Spaced repetition per concept (not per card): we schedule *understanding of a
// node*, and draw a fresh question for it at each review so the learner can't
// memorise a card's wording.
import { createEmptyCard, fsrs, Rating, type Card, type Grade } from "ts-fsrs";
import { getSettings, q } from "./db";

const scheduler = fsrs({ enable_fuzz: true, request_retention: 0.9 });

export type Result = "correct" | "partial" | "wrong" | "dontknow";

const RATING: Record<Result, Grade> = {
  correct: Rating.Good,
  partial: Rating.Hard,
  wrong: Rating.Again,
  dontknow: Rating.Again,
};

const XP: Record<Result, number> = { correct: 10, partial: 5, wrong: 2, dontknow: 1 };

function loadCard(json: string | null): Card {
  if (!json) return createEmptyCard();
  const c = JSON.parse(json);
  return { ...c, due: new Date(c.due), last_review: c.last_review ? new Date(c.last_review) : undefined };
}

/**
 * Record an answer about a concept: logs the attempt, awards XP, and moves the
 * concept's FSRS schedule. Returns XP earned.
 */
export function recordAttempt(
  conceptId: number | null,
  source: "lesson" | "review" | "diagnostic" | "cram",
  result: Result,
  opts: { schedule?: boolean } = {},
): number {
  const xp = XP[result];
  q.run("INSERT INTO attempts (concept_id, source, result, xp) VALUES (?, ?, ?, ?)", conceptId, source, result, xp);
  if (!conceptId || opts.schedule === false) return xp;

  const row = q.get<{ card: string | null; state: string }>("SELECT card, state FROM concepts WHERE id = ?", conceptId);
  if (!row) return xp;
  const now = new Date();
  const next = scheduler.next(loadCard(row.card), now, RATING[result]).card;
  // A concept graduates to "known" once it has survived a review gap of >= 3 days.
  let state = row.state;
  if (result === "correct" || result === "partial") {
    if (state === "new" || state === "weak") state = "taught";
    if (next.stability >= 3 && result === "correct") state = "known";
  } else if (state === "known" || state === "taught") {
    state = "weak";
  } else if (state === "new") {
    state = "weak";
  }
  q.run(
    "UPDATE concepts SET card = ?, due_at = ?, state = ? WHERE id = ?",
    JSON.stringify(next),
    next.due.toISOString(),
    state,
    conceptId,
  );
  return xp;
}

export function mastery(card: string | null): number {
  if (!card) return 0;
  const c = loadCard(card);
  if (!c.last_review) return 0;
  // Current recall probability under FSRS's forgetting curve.
  return scheduler.get_retrievability(c, new Date(), false) as number;
}

export function stats() {
  const totals = q.get<{ xp: number; answered: number; correct: number }>(
    `SELECT COALESCE(SUM(xp),0) xp, COUNT(*) answered,
            COALESCE(SUM(result = 'correct'),0) correct FROM attempts`,
  )!;
  const today = q.get<{ xp: number; n: number }>(
    `SELECT COALESCE(SUM(xp),0) xp, COUNT(*) n FROM attempts WHERE date(created_at,'localtime') = date('now','localtime')`,
  )!;
  const days = q
    .all<{ d: string }>(
      `SELECT DISTINCT date(created_at,'localtime') d FROM attempts ORDER BY d DESC LIMIT 400`,
    )
    .map((r) => r.d);
  // Streak counts back from today (or yesterday, so it doesn't reset before you've studied today).
  let streak = 0;
  const cursor = new Date();
  const fmt = (d: Date) => d.toLocaleDateString("en-CA");
  if (days[0] !== fmt(cursor)) cursor.setDate(cursor.getDate() - 1);
  for (const d of days) {
    if (d !== fmt(cursor)) break;
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  const level = Math.floor(Math.sqrt(totals.xp / 50)) + 1;
  const levelFloor = 50 * (level - 1) ** 2;
  const levelCeil = 50 * level ** 2;
  const due = q.get<{ n: number }>(
    "SELECT COUNT(*) n FROM concepts WHERE due_at IS NOT NULL AND due_at <= ?",
    new Date().toISOString(),
  )!.n;
  const known = q.get<{ n: number }>("SELECT COUNT(*) n FROM concepts WHERE state = 'known'")!.n;
  return {
    xp: totals.xp,
    level,
    levelProgress: (totals.xp - levelFloor) / (levelCeil - levelFloor),
    xpToday: today.xp,
    answeredToday: today.n,
    dailyGoal: getSettings().dailyGoal,
    streak,
    accuracy: totals.answered ? totals.correct / totals.answered : 0,
    due,
    known,
  };
}
