import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  calendarHref, filterOccurrences, monthGrid, occurrencesForYear, occurrencesInRange, parseCalendarParams, shiftMonth, upcomingOccurrences,
  type HolidayRow,
} from "../lib/holiday-calendar";
import { validateHolidayInput } from "../lib/holidays";

const row = (date: string, name: string, over: Partial<HolidayRow> = {}): HolidayRow => ({ id: `id-${date}`, date: new Date(`${date}T00:00:00Z`), name, type: "COMPANY", recurring: false, ...over });

test("a one-off holiday appears only in its own year", () => {
  const rows = [row("2026-03-04", "Founders day")];
  assert.deepEqual(occurrencesForYear(rows, 2026).map((o) => o.date), ["2026-03-04"]);
  assert.deepEqual(occurrencesForYear(rows, 2027), []);
  assert.deepEqual(occurrencesForYear(rows, 2025), []);
});

test("a recurring holiday repeats in later years only, never earlier", () => {
  const rows = [row("2026-01-26", "Republic Day", { type: "PUBLIC", recurring: true })];
  assert.equal(occurrencesForYear(rows, 2025).length, 0);
  const own = occurrencesForYear(rows, 2026)[0];
  assert.equal(own.repeated, false);
  const later = occurrencesForYear(rows, 2029)[0];
  assert.equal(later.date, "2029-01-26");
  assert.equal(later.repeated, true);
  assert.equal(later.sourceYear, 2026);
  assert.equal(later.id, "id-2026-01-26");
  assert.equal(later.type, "PUBLIC");
});

test("a stored row on the same day overrides the repeat for that year only", () => {
  const rows = [row("2026-01-26", "Republic Day", { recurring: true }), row("2028-01-26", "Republic Day (bridge)")];
  assert.equal(occurrencesForYear(rows, 2027)[0].name, "Republic Day");
  const y28 = occurrencesForYear(rows, 2028);
  assert.equal(y28.length, 1);
  assert.equal(y28[0].name, "Republic Day (bridge)");
  assert.equal(y28[0].repeated, false);
  assert.equal(occurrencesForYear(rows, 2029)[0].name, "Republic Day");
});

test("two recurring rows on the same month/day: the latest source year wins", () => {
  const rows = [row("2024-05-01", "Old name", { recurring: true }), row("2026-05-01", "New name", { recurring: true })];
  assert.equal(occurrencesForYear(rows, 2030)[0].name, "New name");
  assert.equal(occurrencesForYear(rows, 2025)[0].name, "Old name");
});

test("a recurring 29 Feb row never generates repeats", () => {
  const rows = [row("2024-02-29", "Leap day", { recurring: true })];
  assert.equal(occurrencesForYear(rows, 2028).length, 0);
  assert.equal(occurrencesForYear(rows, 2025).length, 0);
});

test("results are sorted by date and unknown types fall back to company", () => {
  const rows = [row("2026-12-25", "Xmas"), row("2026-01-01", "New year", { type: "WEIRD" })];
  const o = occurrencesForYear(rows, 2026);
  assert.deepEqual(o.map((x) => x.date), ["2026-01-01", "2026-12-25"]);
  assert.equal(o[0].type, "COMPANY");
});

test("search is case-insensitive and type filter ignores unknown values", () => {
  const o = occurrencesForYear([row("2026-01-26", "Republic Day", { type: "PUBLIC" }), row("2026-11-08", "Diwali", { type: "OPTIONAL" })], 2026);
  assert.deepEqual(filterOccurrences(o, { q: "  REPUB " }).map((x) => x.name), ["Republic Day"]);
  assert.deepEqual(filterOccurrences(o, { type: "OPTIONAL" }).map((x) => x.name), ["Diwali"]);
  assert.equal(filterOccurrences(o, { type: "nonsense" }).length, 2);
  assert.equal(filterOccurrences(o, { q: "zzz" }).length, 0);
});

test("upcoming crosses the year boundary and includes repeats", () => {
  const rows = [row("2026-12-25", "Xmas", { recurring: true }), row("2026-01-26", "Republic Day", { recurring: true })];
  const u = upcomingOccurrences(rows, "2026-12-30", 3);
  assert.deepEqual(u.map((x) => x.date), ["2027-01-26", "2027-12-25"]);
  assert.deepEqual(upcomingOccurrences(rows, "2026-12-25", 1).map((x) => x.date), ["2026-12-25"]);
  assert.equal(upcomingOccurrences(rows, "2026-12-30", 0).length, 0);
});

test("range lookup includes repeats and spans years", () => {
  const rows = [row("2026-12-25", "Xmas", { recurring: true }), row("2026-01-01", "New year", { recurring: true })];
  assert.deepEqual(occurrencesInRange(rows, "2027-12-24", "2028-01-02").map((o) => o.date), ["2027-12-25", "2028-01-01"]);
  assert.equal(occurrencesInRange(rows, "2027-12-26", "2027-12-31").length, 0);
});

test("month grid is Monday-first, full weeks, and flags days outside the month", () => {
  const g = monthGrid(2026, 11); // 1 Nov 2026 is a Sunday
  assert.equal(g[0][0].date, "2026-10-26");
  assert.equal(g[0][6].date, "2026-11-01");
  assert.equal(g[0][6].inMonth, true);
  assert.equal(g[0][0].inMonth, false);
  assert.ok(g.every((w) => w.length === 7));
  assert.equal(g.flat().filter((c) => c.inMonth).length, 30);
  const feb = monthGrid(2027, 2); // 1 Feb 2027 is a Monday, 28 days: exactly four weeks
  assert.equal(feb.length, 4);
  assert.equal(feb[0][0].date, "2027-02-01");
  assert.equal(monthGrid(2028, 2).flat().filter((c) => c.inMonth).length, 29);
});

test("month navigation crosses years and stops at the supported range", () => {
  assert.deepEqual(shiftMonth(2026, 12, 1), { year: 2027, month: 1 });
  assert.deepEqual(shiftMonth(2026, 1, -1), { year: 2025, month: 12 });
  assert.equal(shiftMonth(2000, 1, -1), null);
  assert.equal(shiftMonth(2100, 12, 1), null);
});

test("URL parameters: bad values fall back, valid ones are kept", () => {
  const today = "2026-11-08";
  assert.deepEqual(parseCalendarParams({}, today), { view: "month", year: 2026, month: 11, q: "", type: "" });
  assert.deepEqual(parseCalendarParams({ view: "year", year: "2030", month: "3", q: " diwali ", type: "PUBLIC" }, today), { view: "year", year: 2030, month: 3, q: "diwali", type: "PUBLIC" });
  const bad = parseCalendarParams({ view: "<script>", year: "1999", month: "13", type: "x" }, today);
  assert.equal(bad.view, "month"); assert.equal(bad.year, 2026); assert.equal(bad.month, 11); assert.equal(bad.type, "");
  assert.equal(parseCalendarParams({ year: "2030" }, today).month, 1, "another year opens at January");
  assert.equal(parseCalendarParams({ q: "x".repeat(200) }, today).q.length, 60);
});

test("calendar links keep the view, year, month and filters", () => {
  assert.equal(calendarHref({}), "/holidays");
  assert.equal(calendarHref({ view: "month", year: 2026, month: 3, q: "a", type: "PUBLIC" }), "/holidays?year=2026&month=3&q=a&type=PUBLIC");
  assert.equal(calendarHref({ view: "year", year: 2026, month: 3 }), "/holidays?view=year&year=2026");
});

test("input validation: type, 29 Feb recurrence, and the existing name/date rules", () => {
  const ok = { name: "Diwali", date: "2026-11-08", type: "PUBLIC", recurring: true };
  assert.equal(validateHolidayInput(ok), null);
  assert.notEqual(validateHolidayInput({ ...ok, type: "SECRET" }), null);
  assert.notEqual(validateHolidayInput({ ...ok, date: "2028-02-29", recurring: true }), null);
  assert.equal(validateHolidayInput({ ...ok, date: "2028-02-29", recurring: false }), null);
  assert.notEqual(validateHolidayInput({ ...ok, name: " " }), null);
  assert.notEqual(validateHolidayInput({ ...ok, date: "2026-02-30" }), null);
});

// Source guards: authorization is enforced inside every action (RULES 2.2), not by hiding buttons.
test("every holiday action checks canManageHolidays before touching data", () => {
  const src = readFileSync("app/holidays/actions.ts", "utf8");
  for (const name of ["addHoliday", "updateHoliday", "removeHoliday"]) {
    const body = src.slice(src.indexOf(`export async function ${name}`));
    const head = body.slice(0, body.indexOf("db.") === -1 ? body.length : body.indexOf("db."));
    assert.ok(head.includes("can(user, \"hr.holidays.manage\")"), `${name} must check permission first`);
  }
  assert.match(src, /holiday\.update/);
});

test("the edit page redirects non-managers and the redirect target is built, not echoed", () => {
  const page = readFileSync("app/holidays/[id]/page.tsx", "utf8");
  assert.ok(page.indexOf("can(user, \"hr.holidays.manage\")") < page.indexOf("db.holiday.findUnique"));
  const actions = readFileSync("app/holidays/actions.ts", "utf8");
  assert.ok(!/redirect\(String\(formData/.test(actions), "never redirect to a client-supplied URL");
});

test("dashboard, HR overview and leave pages read holidays through the recurrence-aware helpers", () => {
  for (const f of ["app/page.tsx", "app/hr/page.tsx", "app/leave/new/page.tsx", "app/leave/[id]/page.tsx"]) {
    const src = readFileSync(f, "utf8");
    assert.ok(src.includes("lib/holiday-calendar"), `${f} must use holiday-calendar`);
  }
});
