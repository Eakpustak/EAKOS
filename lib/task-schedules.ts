/**
 * Recurring tasks. Pure date maths and form checks; the job is in lib/task-schedules-server.ts.
 *
 * - DAILY every N days, WEEKDAYS Monday to Friday, WEEKLY every N weeks, MONTHLY every N months on the anchor day
 *   (29, 30 or 31 become the last day of a shorter month, and come back in longer months).
 * - The task is created `leadDays` before it is due. If the job was down, missed occurrences are skipped and only the
 *   latest one that is due to be created is made: never a burst of old tasks.
 */
export const FREQUENCIES = ["DAILY", "WEEKDAYS", "WEEKLY", "MONTHLY"] as const;
export type Frequency = (typeof FREQUENCIES)[number];
export const FREQUENCY_LABEL: Record<Frequency, string> = { DAILY: "Every day", WEEKDAYS: "Every weekday (Mon–Fri)", WEEKLY: "Every week", MONTHLY: "Every month" };
export const isFrequency = (v: string): v is Frequency => (FREQUENCIES as readonly string[]).includes(v);

const DAY = 86_400_000;
const at = (s: string) => new Date(`${s}T00:00:00.000Z`);
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const lastDay = (y: number, m0: number) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();

export type Rule = { frequency: Frequency; interval: number; anchorDay: number | null };

/** The occurrence after `dueISO`. */
export function nextOccurrence(dueISO: string, r: Rule): string {
  const d = at(dueISO);
  switch (r.frequency) {
    case "DAILY": return ymd(new Date(d.getTime() + r.interval * DAY));
    case "WEEKLY": return ymd(new Date(d.getTime() + 7 * r.interval * DAY));
    case "WEEKDAYS": {
      let t = d.getTime() + DAY;
      while ([0, 6].includes(new Date(t).getUTCDay())) t += DAY;
      return ymd(new Date(t));
    }
    case "MONTHLY": {
      const y = d.getUTCFullYear(), m0 = d.getUTCMonth() + r.interval;
      const anchor = r.anchorDay ?? d.getUTCDate();
      const ny = y + Math.floor(m0 / 12), nm = ((m0 % 12) + 12) % 12;
      return ymd(new Date(Date.UTC(ny, nm, Math.min(anchor, lastDay(ny, nm)))));
    }
  }
}

/** First occurrence on or after `startISO` (WEEKDAYS moves a weekend start to Monday). */
export function firstOccurrence(startISO: string, r: Rule): string {
  if (r.frequency !== "WEEKDAYS") return startISO;
  let t = at(startISO).getTime();
  while ([0, 6].includes(new Date(t).getUTCDay())) t += DAY;
  return ymd(new Date(t));
}

const createOn = (dueISO: string, leadDays: number) => ymd(new Date(at(dueISO).getTime() - leadDays * DAY));

/**
 * What the job does today: null = nothing yet; otherwise the due date of the ONE task to create now, and the schedule's next
 * due date afterwards. Occurrences whose creation day has passed AND whose successor is also due are skipped.
 */
export function planRun(nextDueISO: string, leadDays: number, r: Rule, todayISO: string): { createDue: string; nextDue: string } | null {
  if (createOn(nextDueISO, leadDays) > todayISO) return null;
  let due = nextDueISO;
  for (let guard = 0; guard < 4000; guard++) {
    const n = nextOccurrence(due, r);
    if (createOn(n, leadDays) > todayISO) return { createDue: due, nextDue: n };
    due = n;
  }
  return { createDue: due, nextDue: nextOccurrence(due, r) };
}

export function describeRule(r: Rule): string {
  const n = r.interval;
  switch (r.frequency) {
    case "DAILY": return n === 1 ? "Every day" : `Every ${n} days`;
    case "WEEKDAYS": return "Every weekday";
    case "WEEKLY": return n === 1 ? "Every week" : `Every ${n} weeks`;
    case "MONTHLY": return `${n === 1 ? "Every month" : `Every ${n} months`}${r.anchorDay ? ` on day ${r.anchorDay}` : ""}`;
  }
}

export type ScheduleInput = { title: string; description: string; frequency: string; interval: string; startOn: string; leadDays: string; priority: string };
export type ScheduleOk = { ok: true; title: string; description: string | null; rule: Rule; nextDueOn: string; leadDays: number };
export function parseScheduleForm(i: ScheduleInput, todayISO: string): ScheduleOk | { ok: false; error: string; field: string } {
  const title = i.title.trim();
  if (!title) return { ok: false, error: "Give the task a title.", field: "title" };
  if (title.length > 200) return { ok: false, error: "The title is too long (max 200).", field: "title" };
  const description = i.description.trim();
  if (description.length > 5000) return { ok: false, error: "The description is too long (max 5000).", field: "description" };
  if (!isFrequency(i.frequency)) return { ok: false, error: "Choose how often it repeats.", field: "frequency" };
  const interval = i.frequency === "WEEKDAYS" ? 1 : Number(i.interval || "1");
  if (!Number.isInteger(interval) || interval < 1 || interval > 12) return { ok: false, error: "Repeat every 1 to 12.", field: "interval" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(i.startOn) || Number.isNaN(at(i.startOn).getTime()) || ymd(at(i.startOn)) !== i.startOn) return { ok: false, error: "Choose the first due date.", field: "startOn" };
  if (i.startOn < todayISO) return { ok: false, error: "The first due date cannot be in the past.", field: "startOn" };
  const leadDays = Number(i.leadDays || "0");
  if (!Number.isInteger(leadDays) || leadDays < 0 || leadDays > 30) return { ok: false, error: "Create it 0 to 30 days ahead.", field: "leadDays" };
  const rule: Rule = { frequency: i.frequency, interval, anchorDay: i.frequency === "MONTHLY" ? at(i.startOn).getUTCDate() : null };
  return { ok: true, title, description: description || null, rule, nextDueOn: firstOccurrence(i.startOn, rule), leadDays };
}
