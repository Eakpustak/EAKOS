/**
 * Report maths. Pure: the reports page loads rows the viewer may already see and these helpers summarise them.
 * Money is never added across currencies.
 */
export const monthKey = (d: Date) => d.toISOString().slice(0, 7);

/** The last `n` month keys ending with the month of `todayISO`, oldest first. */
export function lastMonths(todayISO: string, n: number): string[] {
  const [y, m] = todayISO.split("-").map(Number);
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const t = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(t.toISOString().slice(0, 7));
  }
  return out;
}

export function monthLabel(key: string): string {
  const [y, m] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" });
}

/** Count per month over the given months; dates outside them are ignored. */
export function countByMonth(dates: Date[], months: string[]): number[] {
  const idx = new Map(months.map((k, i) => [k, i]));
  const out = months.map(() => 0);
  for (const d of dates) { const i = idx.get(monthKey(d)); if (i !== undefined) out[i]++; }
  return out;
}

/** Sum per currency per month: Map<currency, number[]>. */
export function sumByCurrencyMonth(rows: { at: Date; currency: string; minor: number }[], months: string[]): Map<string, number[]> {
  const idx = new Map(months.map((k, i) => [k, i]));
  const out = new Map<string, number[]>();
  for (const r of rows) {
    const i = idx.get(monthKey(r.at));
    if (i === undefined) continue;
    if (!out.has(r.currency)) out.set(r.currency, months.map(() => 0));
    out.get(r.currency)![i] += r.minor;
  }
  return new Map([...out].sort((a, b) => a[0].localeCompare(b[0])));
}

export const AGE_BUCKETS = ["Not yet due", "1–30 days", "31–60 days", "61–90 days", "Over 90 days"] as const;
/** Outstanding money by how late it is, per currency. */
export function agingByCurrency(rows: { dueISO: string; currency: string; outstandingMinor: number }[], todayISO: string): Map<string, number[]> {
  const out = new Map<string, number[]>();
  const t = Date.parse(`${todayISO}T00:00:00Z`);
  for (const r of rows) {
    if (r.outstandingMinor <= 0) continue;
    const late = Math.round((t - Date.parse(`${r.dueISO}T00:00:00Z`)) / 86_400_000);
    const b = late <= 0 ? 0 : late <= 30 ? 1 : late <= 60 ? 2 : late <= 90 ? 3 : 4;
    if (!out.has(r.currency)) out.set(r.currency, AGE_BUCKETS.map(() => 0));
    out.get(r.currency)![b] += r.outstandingMinor;
  }
  return new Map([...out].sort((a, b) => a[0].localeCompare(b[0])));
}

export type PersonTasks = { name: string; open: number; overdue: number; doneRecent: number };
/** Per assignee: open (to do, in progress, blocked), overdue (open and past due) and done in the last `days` days. Busiest first. */
export function tasksByPerson(rows: { assignee: string; status: string; dueISO: string | null; completedAt: Date | null }[], todayISO: string, days = 30): PersonTasks[] {
  const since = Date.parse(`${todayISO}T00:00:00Z`) - days * 86_400_000;
  const m = new Map<string, PersonTasks>();
  for (const r of rows) {
    const p = m.get(r.assignee) ?? { name: r.assignee, open: 0, overdue: 0, doneRecent: 0 };
    if (r.status === "TODO" || r.status === "IN_PROGRESS" || r.status === "BLOCKED") {
      p.open++;
      if (r.dueISO && r.dueISO < todayISO) p.overdue++;
    } else if (r.status === "DONE" && r.completedAt && r.completedAt.getTime() >= since) p.doneRecent++;
    m.set(r.assignee, p);
  }
  return [...m.values()].sort((a, b) => b.open - a.open || b.overdue - a.overdue || a.name.localeCompare(b.name));
}

/** Sum per (key, currency), largest first within each currency. */
export function sumByKey(rows: { key: string; currency: string; minor: number }[]): { key: string; currency: string; minor: number }[] {
  const m = new Map<string, { key: string; currency: string; minor: number }>();
  for (const r of rows) {
    const k = `${r.currency}\u0000${r.key}`;
    const cur = m.get(k) ?? { key: r.key, currency: r.currency, minor: 0 };
    cur.minor += r.minor; m.set(k, cur);
  }
  return [...m.values()].sort((a, b) => a.currency.localeCompare(b.currency) || b.minor - a.minor);
}
