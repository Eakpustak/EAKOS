/**
 * Holiday calendar views (V2 3.1). Pure: no database, so recurrence, the month grid and the URL
 * parameters are unit tested. Month view, year view, the dashboard and the leave form all read the
 * SAME `Holiday` rows and expand them with `occurrencesForYear`, so they cannot disagree.
 *
 * Recurrence rule: a recurring row repeats on the same month and day in every LATER year (never
 * earlier). A row that exists on a specific date overrides a repeated one on that date, which is how
 * "configure holidays for specific years" works: add a one-off row for that year.
 */
import { isHolidayType, type HolidayKind } from "./holidays";

export type HolidayRow = { id: string; date: Date; name: string; type: string; recurring: boolean };
export type Occurrence = {
  id: string;          // id of the stored row (for a repeat: the row it repeats)
  date: string;        // YYYY-MM-DD, the day it falls on in the viewed year
  name: string;
  type: HolidayKind;
  recurring: boolean;
  repeated: boolean;   // true when generated from an earlier year's recurring row
  sourceYear: number;  // year of the stored row
};

export const MIN_YEAR = 2000;
export const MAX_YEAR = 2100;
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const kind = (t: string): HolidayKind => (isHolidayType(t) ? t : "COMPANY");

/** Every holiday that falls in `year`, in date order. Stored rows win over repeats on the same day. */
export function occurrencesForYear(rows: HolidayRow[], year: number): Occurrence[] {
  const byDate = new Map<string, Occurrence>();
  const prefix = `${year}-`;
  // Repeats first (the latest source year wins when two recurring rows share a month/day), then stored rows overwrite.
  for (const r of [...rows].sort((a, b) => a.date.getTime() - b.date.getTime())) {
    const d = ymd(r.date);
    const sourceYear = Number(d.slice(0, 4));
    if (!r.recurring || sourceYear >= year) continue;
    const mmdd = d.slice(5);
    if (mmdd === "02-29") continue;
    byDate.set(prefix + mmdd, { id: r.id, date: prefix + mmdd, name: r.name, type: kind(r.type), recurring: true, repeated: true, sourceYear });
  }
  for (const r of rows) {
    const d = ymd(r.date);
    if (!d.startsWith(prefix)) continue;
    byDate.set(d, { id: r.id, date: d, name: r.name, type: kind(r.type), recurring: r.recurring, repeated: false, sourceYear: year });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export type OccurrenceFilter = { q?: string; type?: string };

/** Case-insensitive name search and type filter. An unknown type is ignored. */
export function filterOccurrences(list: Occurrence[], f: OccurrenceFilter): Occurrence[] {
  const q = (f.q ?? "").trim().toLowerCase();
  const t = f.type && isHolidayType(f.type) ? f.type : null;
  return list.filter((o) => (!t || o.type === t) && (!q || o.name.toLowerCase().includes(q)));
}

/** Next holidays on or after `today`, across the year boundary, soonest first. */
export function upcomingOccurrences(rows: HolidayRow[], today: string, limit = 5): Occurrence[] {
  const y = Number(today.slice(0, 4));
  return [...occurrencesForYear(rows, y), ...occurrencesForYear(rows, y + 1)].filter((o) => o.date >= today).slice(0, Math.max(0, limit));
}

/** The query that fetches every row that could produce an occurrence on or after `from`. */
export function relevantHolidayWhere(from: Date) {
  return { OR: [{ date: { gte: from } }, { recurring: true }] };
}

// ---- Month grid ---------------------------------------------------------------------------------------

export type Cell = { date: string; inMonth: boolean };

/** Weeks (Monday first) covering the month; days outside the month are marked and not highlighted. */
export function monthGrid(year: number, month: number): Cell[][] {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const lead = (first.getUTCDay() + 6) % 7; // Monday = 0
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const total = Math.ceil((lead + days) / 7) * 7;
  const cells: Cell[] = [];
  for (let i = 0; i < total; i++) {
    const d = new Date(Date.UTC(year, month - 1, 1 - lead + i));
    cells.push({ date: ymd(d), inMonth: d.getUTCMonth() === month - 1 });
  }
  const weeks: Cell[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

export function monthName(month: number, style: "long" | "short" = "long"): string {
  return new Intl.DateTimeFormat("en-GB", { month: style, timeZone: "UTC" }).format(new Date(Date.UTC(2001, month - 1, 1)));
}

export function weekdayName(dateStr: string, style: "long" | "short" = "long"): string {
  return new Intl.DateTimeFormat("en-GB", { weekday: style, timeZone: "UTC" }).format(new Date(`${dateStr}T00:00:00Z`));
}

/** Previous/next month, or null when it would leave the supported years. */
export function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } | null {
  const idx = year * 12 + (month - 1) + delta;
  const y = Math.floor(idx / 12);
  const m = (idx % 12) + 1;
  return y < MIN_YEAR || y > MAX_YEAR ? null : { year: y, month: m };
}

// ---- URL parameters -----------------------------------------------------------------------------------

export type CalendarParams = { view: "month" | "year"; year: number; month: number; q: string; type: HolidayKind | "" };

/** Anything malformed falls back to today's month; the URL is never trusted. */
export function parseCalendarParams(sp: { view?: string; year?: string; month?: string; q?: string; type?: string }, today: string): CalendarParams {
  const ty = Number(today.slice(0, 4));
  const tm = Number(today.slice(5, 7));
  const y = Number(sp.year);
  const m = Number(sp.month);
  const year = Number.isInteger(y) && y >= MIN_YEAR && y <= MAX_YEAR ? y : ty;
  const month = Number.isInteger(m) && m >= 1 && m <= 12 ? m : year === ty ? tm : 1;
  return {
    view: sp.view === "year" ? "year" : "month",
    year, month,
    q: (sp.q ?? "").trim().slice(0, 60),
    type: sp.type && isHolidayType(sp.type) ? sp.type : "",
  };
}

/** Query string for a calendar link; empty values are left out. */
export function calendarHref(p: Partial<CalendarParams>): string {
  const u = new URLSearchParams();
  if (p.view === "year") u.set("view", "year");
  if (p.year) u.set("year", String(p.year));
  if (p.view !== "year" && p.month) u.set("month", String(p.month));
  if (p.q) u.set("q", p.q);
  if (p.type) u.set("type", p.type);
  const s = u.toString();
  return s ? `/holidays?${s}` : "/holidays";
}

/** Holidays inside an inclusive date range (YYYY-MM-DD), repeats included. */
export function occurrencesInRange(rows: HolidayRow[], start: string, end: string): Occurrence[] {
  const out: Occurrence[] = [];
  for (let y = Number(start.slice(0, 4)); y <= Number(end.slice(0, 4)); y++) {
    out.push(...occurrencesForYear(rows, y).filter((o) => o.date >= start && o.date <= end));
  }
  return out;
}
