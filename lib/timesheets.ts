/**
 * Timesheets. Pure.
 *
 * - A person logs time for a day: hours and minutes ("1:30", "1.5" or "90m"), optionally against a task or project they can open.
 * - Not in the future; entries older than LOCK_DAYS cannot be added or removed (the week is closed).
 * - A day holds at most 24 hours.
 * - Department heads see their department members' weekly totals; everyone sees their own.
 */
export const LOCK_DAYS = 60;
export const MAX_NOTE = 300;

/** Minutes from "1:30", "1.5", "1,5", "2h", "45m", "2h 15m". Null when it cannot be read or is 0 / more than a day. */
export function parseDuration(raw: string): number | null {
  const s = raw.trim().toLowerCase().replace(",", ".");
  let m: RegExpExecArray | null;
  let minutes: number | null = null;
  if ((m = /^(\d{1,2}):([0-5]\d)$/.exec(s))) minutes = Number(m[1]) * 60 + Number(m[2]);
  else if ((m = /^(\d{1,2}(?:\.\d{1,2})?)\s*h?$/.exec(s))) minutes = Math.round(Number(m[1]) * 60);
  else if ((m = /^(\d{1,4})\s*m(in)?$/.exec(s))) minutes = Number(m[1]);
  else if ((m = /^(\d{1,2})\s*h\s*(\d{1,2})\s*m(in)?$/.exec(s))) minutes = Number(m[1]) * 60 + Number(m[2]);
  return minutes && minutes > 0 && minutes <= 1440 ? minutes : null;
}

export const fmtMinutes = (n: number) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;

const DAY = 86_400_000;
const at = (s: string) => Date.parse(`${s}T00:00:00Z`);
export function isLocked(dateISO: string, todayISO: string): boolean {
  return (at(todayISO) - at(dateISO)) / DAY > LOCK_DAYS;
}

/** Monday of the week containing `iso`, and the 7 days. */
export function weekOf(iso: string): string[] {
  const d = new Date(at(iso));
  const back = (d.getUTCDay() + 6) % 7;
  const mon = at(iso) - back * DAY;
  return Array.from({ length: 7 }, (_, i) => new Date(mon + i * DAY).toISOString().slice(0, 10));
}
export const shiftWeek = (mondayISO: string, weeks: number) => new Date(at(mondayISO) + weeks * 7 * DAY).toISOString().slice(0, 10);

export function checkEntry(i: { date: string; duration: string; note: string }, todayISO: string, dayTotalSoFar: number):
  { ok: true; date: string; minutes: number; note: string | null } | { ok: false; error: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(i.date) || Number.isNaN(at(i.date))) return { ok: false, error: "Choose the day." };
  if (i.date > todayISO) return { ok: false, error: "You cannot log time for a future day." };
  if (isLocked(i.date, todayISO)) return { ok: false, error: `Days more than ${LOCK_DAYS} days ago are closed.` };
  const minutes = parseDuration(i.duration);
  if (!minutes) return { ok: false, error: "Enter the time as hours and minutes, for example 1:30 or 1.5." };
  if (dayTotalSoFar + minutes > 1440) return { ok: false, error: "That day would have more than 24 hours." };
  const note = i.note.trim();
  if (note.length > MAX_NOTE) return { ok: false, error: `The note is longer than ${MAX_NOTE} characters.` };
  return { ok: true, date: i.date, minutes, note: note || null };
}

/** Totals per person per day of the week: Map<userId, number[7]>. */
export function weekTotals(rows: { userId: string; workDate: Date; minutes: number }[], week: string[]): Map<string, number[]> {
  const idx = new Map(week.map((d, i) => [d, i]));
  const out = new Map<string, number[]>();
  for (const r of rows) {
    const i = idx.get(r.workDate.toISOString().slice(0, 10));
    if (i === undefined) continue;
    if (!out.has(r.userId)) out.set(r.userId, [0, 0, 0, 0, 0, 0, 0]);
    out.get(r.userId)![i] += r.minutes;
  }
  return out;
}
