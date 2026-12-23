import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describeRule, firstOccurrence, nextOccurrence, parseScheduleForm, planRun, type Rule } from "../lib/task-schedules";
import { checkEntry, fmtMinutes, isLocked, parseDuration, shiftWeek, weekOf, weekTotals } from "../lib/timesheets";
import { extractHandles, resolveHandles, splitMentions } from "../lib/mentions";
import { monthGrid, parseMonth, shiftMonth } from "../lib/calendar";

const R = (frequency: Rule["frequency"], interval = 1, anchorDay: number | null = null): Rule => ({ frequency, interval, anchorDay });

test("recurrence: daily, weekdays, weekly, monthly with month-end fallback and return", () => {
  assert.equal(nextOccurrence("2027-01-30", R("DAILY", 2)), "2027-02-01");
  assert.equal(nextOccurrence("2027-01-08", R("WEEKDAYS")), "2027-01-11", "Friday -> Monday");
  assert.equal(nextOccurrence("2027-01-05", R("WEEKLY", 2)), "2027-01-19");
  assert.equal(nextOccurrence("2027-01-31", R("MONTHLY", 1, 31)), "2027-02-28");
  assert.equal(nextOccurrence("2027-02-28", R("MONTHLY", 1, 31)), "2027-03-31", "comes back to the 31st");
  assert.equal(nextOccurrence("2027-11-15", R("MONTHLY", 3, 15)), "2028-02-15");
  assert.equal(firstOccurrence("2027-01-09", R("WEEKDAYS")), "2027-01-11", "Saturday start -> Monday");
  assert.equal(describeRule(R("MONTHLY", 1, 5)), "Every month on day 5");
});

test("job plan: nothing early; created leadDays ahead; missed ones skipped, never a burst", () => {
  const w = R("WEEKLY");
  assert.equal(planRun("2027-01-12", 0, w, "2027-01-11"), null);
  assert.deepEqual(planRun("2027-01-12", 2, w, "2027-01-10"), { createDue: "2027-01-12", nextDue: "2027-01-19" });
  assert.deepEqual(planRun("2027-01-12", 0, w, "2027-01-12"), { createDue: "2027-01-12", nextDue: "2027-01-19" });
  assert.deepEqual(planRun("2027-01-05", 0, w, "2027-02-03"), { createDue: "2027-02-02", nextDue: "2027-02-09" }, "a month down: one task, the latest");
});

test("schedule form", () => {
  const base = { title: "Weekly report", description: "", frequency: "WEEKLY", interval: "1", startOn: "2027-01-12", leadDays: "1", priority: "NORMAL" };
  const ok = parseScheduleForm(base, "2027-01-10");
  assert.ok(ok.ok && ok.nextDueOn === "2027-01-12" && ok.leadDays === 1);
  assert.equal(parseScheduleForm({ ...base, startOn: "2027-01-01" }, "2027-01-10").ok, false);
  assert.equal(parseScheduleForm({ ...base, interval: "13" }, "2027-01-10").ok, false);
  assert.equal(parseScheduleForm({ ...base, frequency: "HOURLY" }, "2027-01-10").ok, false);
  const m = parseScheduleForm({ ...base, frequency: "MONTHLY", startOn: "2027-01-31" }, "2027-01-10");
  assert.ok(m.ok && m.rule.anchorDay === 31);
});

test("timesheets: durations, limits, lock, weeks", () => {
  for (const [s, n] of [["1:30", 90], ["1.5", 90], ["1,25", 75], ["2h", 120], ["45m", 45], ["2h 15m", 135], ["8", 480]] as const) assert.equal(parseDuration(s), n, s);
  for (const s of ["", "0", "25", "abc", "1:75", "-1"]) assert.equal(parseDuration(s), null, s);
  assert.equal(fmtMinutes(135), "2:15");
  assert.equal(isLocked("2027-01-01", "2027-03-15"), true);
  assert.equal(isLocked("2027-02-01", "2027-03-15"), false);
  assert.deepEqual(weekOf("2027-01-07").slice(0, 1), ["2027-01-04"], "Monday first");
  assert.equal(shiftWeek("2027-01-04", -1), "2026-12-28");
  assert.equal(checkEntry({ date: "2027-01-08", duration: "1", note: "" }, "2027-01-07", 0).ok, false, "future");
  assert.match((checkEntry({ date: "2027-01-07", duration: "2", note: "" }, "2027-01-07", 1380) as { error: string }).error, /24 hours/);
  assert.deepEqual(checkEntry({ date: "2027-01-07", duration: "1:15", note: " x " }, "2027-01-07", 0), { ok: true, date: "2027-01-07", minutes: 75, note: "x" });
  const t = weekTotals([{ userId: "a", workDate: new Date("2027-01-05Z"), minutes: 60 }, { userId: "a", workDate: new Date("2027-01-05Z"), minutes: 30 }, { userId: "a", workDate: new Date("2027-02-05Z"), minutes: 30 }], weekOf("2027-01-05"));
  assert.deepEqual(t.get("a"), [0, 90, 0, 0, 0, 0, 0]);
});

test("mentions: handles from email local parts, ambiguous ones ignored, emails are not mentions", () => {
  assert.deepEqual(extractHandles("Hi @Asha and @ravi.k, also mail me@x.com. @asha again @ravi."), ["asha", "ravi.k", "ravi"]);
  const people = [{ id: "1", email: "asha@eak.in" }, { id: "2", email: "ravi.k@eak.in" }, { id: "3", email: "sam@eak.in" }, { id: "4", email: "sam@other.in" }];
  assert.deepEqual([...resolveHandles(["asha", "ravi.k", "sam", "nobody"], people)], [["asha", "1"], ["ravi.k", "2"]]);
  assert.deepEqual(splitMentions("ok @asha, see"), [{ text: "ok ", mention: false }, { text: "@asha", mention: true }, { text: ", see", mention: false }]);
  assert.deepEqual(splitMentions("mail a@b.com"), [{ text: "mail a@b.com", mention: false }]);
});

test("calendar grid: Monday-first weeks, multi-day items on each day, items sorted", () => {
  assert.equal(parseMonth("2027-13", "2027-01-05"), "2027-01");
  assert.equal(shiftMonth("2027-01", -1), "2026-12");
  const g = monthGrid("2027-02", [
    { date: "2027-02-10", kind: "task", label: "B" },
    { date: "2027-02-10", kind: "holiday", label: "A" },
    { date: "2027-02-27", endDate: "2027-03-02", kind: "leave", label: "Leave" },
  ]);
  assert.equal(g[0][0].date, "2027-02-01", "Feb 2027 starts on a Monday");
  assert.equal(g.length, 4);
  const d10 = g.flat().find((d) => d.date === "2027-02-10")!;
  assert.deepEqual(d10.items.map((i) => i.kind), ["holiday", "task"]);
  assert.equal(g.flat().filter((d) => d.items.some((i) => i.kind === "leave")).length, 2, "27 and 28 Feb inside the grid");
});

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
test("wiring", () => {
  const job = read("lib/task-schedules-server.ts");
  assert.match(job, /updateMany\(\{ where: \{ id: s\.id, active: true, nextDueOn: s\.nextDueOn \}/, "guarded advance");
  assert.match(read("lib/housekeeping-worker.ts"), /runTaskSchedules/);
  assert.match(read("app/tasks/recurring/actions.ts"), /verifyAssignment\(user, departmentId/);
  assert.doesNotMatch(read("app/tasks/recurring/actions.ts"), /export (async )?function canManage/, "not a server action endpoint");
  const act = read("lib/services/tasks.ts");
  assert.match(act, /canAccessTask\(p as unknown as/, "mentions only notify people who can open the task");
  assert.match(act, /title: "You were mentioned in a task comment"/);
  const ts = read("app/timesheets/actions.ts");
  assert.match(ts, /canAccessTask\(user, t\)/);
  assert.match(ts, /canAccessProject\(user, p\)/);
  assert.match(ts, /deleteMany\(\{ where: \{ id: e\.id, userId: user\.id \} \}\)/);
  const cal = read("app/calendar/page.tsx");
  assert.match(cal, /assigneeId: user\.id/);
  assert.match(cal, /requester: \{ memberships: \{ some: \{ departmentId: \{ in: heads \} \} \} \}/);
  assert.doesNotMatch(cal, /reason/, "leave reasons are never shown");
});
