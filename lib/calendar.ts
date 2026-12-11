/**
 * Month calendar grid. Pure: the page loads only what the viewer may see and places it here.
 */
export type CalItem = { date: string; endDate?: string; kind: "task" | "meeting" | "leave" | "holiday" | "team-leave"; label: string; href?: string; time?: string; done?: boolean };

const DAY = 86_400_000;
const at = (s: string) => Date.parse(`${s}T00:00:00Z`);
const ymd = (t: number) => new Date(t).toISOString().slice(0, 10);

export function parseMonth(raw: string | undefined, todayISO: string): string {
  if (raw && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) { const y = Number(raw.slice(0, 4)); if (y >= 2000 && y <= 2100) return raw; }
  return todayISO.slice(0, 7);
}
export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

/** Weeks (Monday first) covering the month, each day with its items. Multi-day items (leave) appear on every day they cover. */
export function monthGrid(month: string, items: CalItem[]): { date: string; inMonth: boolean; items: CalItem[] }[][] {
  const first = at(`${month}-01`);
  const start = first - ((new Date(first).getUTCDay() + 6) % 7) * DAY;
  const [y, m] = month.split("-").map(Number);
  const last = Date.UTC(y, m, 0);
  const end = last + ((7 - new Date(last).getUTCDay()) % 7) * DAY;
  const byDay = new Map<string, CalItem[]>();
  for (const it of items) {
    const s = Math.max(at(it.date), start), e = Math.min(at(it.endDate ?? it.date), end);
    for (let t = s; t <= e; t += DAY) { const k = ymd(t); byDay.set(k, [...(byDay.get(k) ?? []), it]); }
  }
  const ORDER = { holiday: 0, leave: 1, "team-leave": 2, meeting: 3, task: 4 } as const;
  const weeks: { date: string; inMonth: boolean; items: CalItem[] }[][] = [];
  for (let t = start; t <= end; t += 7 * DAY) {
    weeks.push(Array.from({ length: 7 }, (_, i) => {
      const d = ymd(t + i * DAY);
      const list = (byDay.get(d) ?? []).sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || (a.time ?? "").localeCompare(b.time ?? "") || a.label.localeCompare(b.label));
      return { date: d, inMonth: d.slice(0, 7) === month, items: list };
    }));
  }
  return weeks;
}
