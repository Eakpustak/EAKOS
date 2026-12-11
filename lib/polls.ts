/**
 * Company polls. Pure.
 *
 * - Created by an Administrator, the head of Management or any department head (same people who may write in the company hub).
 * - One vote per person, final. 2–10 options. Closes at its time, or earlier when its creator closes it.
 * - Anonymous polls: the vote is stored with the voter only to stop a second vote; no page or export shows who voted.
 *   Named polls show the creator who chose what.
 * - Results: everyone once closed; while open, voters see them if the creator allowed it; the creator always does.
 */
export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 10;

export function parsePollForm(i: { question: string; options: string; closesOn: string; anonymous: boolean; showResults: boolean }, todayISO: string):
  { ok: true; question: string; options: string[]; closesAt: Date; anonymous: boolean; showResults: boolean } | { ok: false; error: string } {
  const question = i.question.trim();
  if (!question || question.length > 300) return { ok: false, error: "Ask a question (up to 300 characters)." };
  const options = [...new Set(i.options.split(/\r?\n/).map((o) => o.trim()).filter(Boolean))];
  if (options.length < MIN_OPTIONS || options.length > MAX_OPTIONS) return { ok: false, error: `Give ${MIN_OPTIONS} to ${MAX_OPTIONS} different options, one per line.` };
  if (options.some((o) => o.length > 120)) return { ok: false, error: "Each option is at most 120 characters." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(i.closesOn) || i.closesOn < todayISO) return { ok: false, error: "Choose a closing date from today on." };
  // Closes at the END of the chosen day (23:59:59 UTC on that date; the day is shown to people as a date only).
  return { ok: true, question, options, closesAt: new Date(`${i.closesOn}T23:59:59.000Z`), anonymous: i.anonymous, showResults: i.showResults };
}

export type PollLike = { closesAt: Date; closedAt: Date | null; showResults: boolean; createdById: string };
export const isOpen = (p: PollLike, now: Date) => !p.closedAt && p.closesAt > now;

export function canSeeResults(p: PollLike, userId: string, voted: boolean, now: Date): boolean {
  if (!isOpen(p, now) || p.createdById === userId) return true;
  return p.showResults && voted;
}

export function tally(options: { id: string; label: string }[], counts: Map<string, number>): { id: string; label: string; votes: number; pct: number }[] {
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  return options.map((o) => { const v = counts.get(o.id) ?? 0; return { ...o, votes: v, pct: total ? Math.round((v / total) * 100) : 0 }; });
}
