import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  balanceFor, balancesFor, chargeableDays, daysByYear, describeBalance, isChargeable, offeredTypes, overdraft, parseAdjustmentForm,
  parseDayCount, parsePolicyForm, type LeaveRowLike, type PolicyLike,
} from "../lib/leave-balance";
import { can } from "../lib/permissions";

const D = (s: string) => new Date(`${s}T00:00:00.000Z`);
const none = new Set<string>();
const casual: PolicyLike = { id: "c", name: "Casual", annualDays: 12, carryForwardMax: 0, active: true, createdAt: D("2026-01-01") };
const earned: PolicyLike = { id: "e", name: "Earned", annualDays: 15, carryForwardMax: 10, active: true, createdAt: D("2025-01-01") };
const unpaid: PolicyLike = { id: "u", name: "Unpaid", annualDays: null, carryForwardMax: 0, active: true, createdAt: D("2026-01-01") };
const L = (leaveType: string, start: string, end: string, status = "APPROVED", id?: string): LeaveRowLike => ({ id, leaveType, startDate: D(start), endDate: D(end), status });

test("day count: calendar counts every day; working-day modes skip weekends and holidays", () => {
  // 2026-12-11 is a Friday; 12 Sat, 13 Sun.
  assert.equal(chargeableDays(D("2026-12-11"), D("2026-12-14"), "calendar", none), 4);
  assert.equal(chargeableDays(D("2026-12-11"), D("2026-12-14"), "mon-fri", none), 2);
  assert.equal(chargeableDays(D("2026-12-11"), D("2026-12-14"), "mon-sat", none), 3);
  assert.equal(chargeableDays(D("2026-12-11"), D("2026-12-14"), "mon-fri", new Set(["2026-12-14"])), 1, "holiday skipped");
  assert.equal(isChargeable("2026-12-14", "calendar", new Set(["2026-12-14"])), true, "calendar ignores holidays");
  assert.equal(parseDayCount("mon-fri"), "mon-fri");
  assert.equal(parseDayCount("junk"), "calendar");
  assert.equal(parseDayCount(undefined), "calendar");
});

test("days are charged to the calendar year they fall in", () => {
  const m = daysByYear(D("2026-12-30"), D("2027-01-02"), "calendar", none);
  assert.equal(m.get(2026), 2);
  assert.equal(m.get(2027), 2);
});

test("balance: quota minus approved minus pending; rejected and cancelled give days back", () => {
  const rows = [L("Casual", "2026-03-02", "2026-03-04"), L("Casual", "2026-05-01", "2026-05-01", "PENDING"), L("Casual", "2026-06-01", "2026-06-05", "REJECTED"), L("Casual", "2026-07-01", "2026-07-02", "CANCELLED"), L("Sick", "2026-08-01", "2026-08-03")];
  const b = balanceFor(casual, rows, [], 2026, "calendar", none);
  assert.deepEqual([b.entitled, b.used, b.pending, b.available], [12, 3, 1, 8]);
  assert.equal(describeBalance(b), "8 of 12 left");
});

test("balance: adjustments add or take away days for their own type and year only", () => {
  const adj = [{ policyId: "c", year: 2026, days: -6 }, { policyId: "c", year: 2027, days: 5 }, { policyId: "e", year: 2026, days: 3 }];
  const b = balanceFor(casual, [], adj, 2026, "calendar", none);
  assert.deepEqual([b.adjusted, b.entitled, b.available], [-6, 6, 6]);
});

test("carry forward: unused days move on, capped, and never negative", () => {
  // 2025: 15 quota, 3 used -> 12 left, capped at 10. 2026: 15 + 10 = 25.
  const rows = [L("Earned", "2025-04-01", "2025-04-03")];
  assert.equal(balanceFor(earned, rows, [], 2026, "calendar", none).carried, 10);
  assert.equal(balanceFor(earned, rows, [], 2026, "calendar", none).entitled, 25);
  // Overspent 2025 (through an old request) carries 0, not a debt.
  const over = [L("Earned", "2025-04-01", "2025-04-20")];
  assert.equal(balanceFor(earned, over, [], 2026, "calendar", none).carried, 0);
  // No carry for a type created this year, and none when the cap is 0.
  assert.equal(balanceFor(casual, [], [], 2026, "calendar", none).carried, 0);
  assert.equal(balanceFor({ ...earned, carryForwardMax: 0 }, rows, [], 2026, "calendar", none).carried, 0);
});

test("no-limit type: counted, never limited", () => {
  const b = balanceFor(unpaid, [L("Unpaid", "2026-02-01", "2026-02-10")], [], 2026, "calendar", none);
  assert.equal(b.available, null);
  assert.equal(b.used, 10);
  assert.equal(overdraft([unpaid], [L("Unpaid", "2026-02-01", "2026-03-31", "PENDING")], [], L("Unpaid", "2026-02-01", "2026-03-31"), "calendar", none), null);
});

test("overdraft: a request that fits passes; one more day is refused with the days left", () => {
  const taken = [L("Casual", "2026-03-02", "2026-03-11")]; // 10 used, 2 left
  const fits = L("Casual", "2026-04-01", "2026-04-02", "PENDING");
  assert.equal(overdraft([casual], [...taken, fits], [], fits, "calendar", none), null);
  const tooMany = L("Casual", "2026-04-01", "2026-04-03", "PENDING");
  const msg = overdraft([casual], [...taken, tooMany], [], tooMany, "calendar", none);
  assert.match(msg ?? "", /Not enough Casual leave in 2026: 2 days left, and this needs 3/);
});

test("overdraft: pending requests hold their days", () => {
  const held = [L("Casual", "2026-03-02", "2026-03-11", "PENDING")];
  const next = L("Casual", "2026-04-01", "2026-04-03", "PENDING");
  assert.notEqual(overdraft([casual], [...held, next], [], next, "calendar", none), null);
});

test("overdraft: working-day counting lets a request over a weekend fit", () => {
  const taken = [L("Casual", "2026-03-02", "2026-03-11")]; // calendar 10 days
  const req = L("Casual", "2026-12-11", "2026-12-14", "PENDING"); // Fri-Mon: 4 calendar, 2 working
  assert.notEqual(overdraft([casual], [...taken, req], [], req, "calendar", none), null);
  // In mon-fri mode the taken range is 8 working days (Mar 2-11 2026: Mon-Wed next week), so 4 left and 2 needed.
  assert.equal(overdraft([casual], [...taken, req], [], req, "mon-fri", none), null);
});

test("overdraft: only the years the request touches are checked", () => {
  const old = [L("Casual", "2026-01-05", "2026-02-20")]; // way over in 2026 through old data
  const req = L("Casual", "2027-01-05", "2027-01-06", "PENDING");
  assert.equal(overdraft([{ ...casual }], [...old, req], [], req, "calendar", none), null);
  const span = L("Casual", "2026-12-31", "2027-01-01", "PENDING");
  assert.notEqual(overdraft([casual], [...old, span], [], span, "calendar", none), null, "the 2026 day is refused");
});

test("overdraft: a type name with no policy is never limited", () => {
  const req = L("Other", "2026-04-01", "2026-04-30", "PENDING");
  assert.equal(overdraft([casual], [req], [], req, "calendar", none), null);
});

test("offered types: active ones in order, else the legacy list", () => {
  assert.deepEqual(offeredTypes([], ["Casual", "Sick"]), ["Casual", "Sick"]);
  assert.deepEqual(offeredTypes([{ name: "Sick", active: true, sortOrder: 2 }, { name: "Casual", active: true, sortOrder: 1 }, { name: "Old", active: false }], ["X"]), ["Casual", "Sick"]);
  assert.deepEqual(offeredTypes([{ name: "Old", active: false }], ["X"]), ["X"], "only archived types: legacy list");
  assert.deepEqual(balancesFor([casual, { ...unpaid, active: false }], [], [], 2026, "calendar", none).map((b) => b.name), ["Casual"]);
});

test("type form: name rules, blank quota = no limit, carry needs a quota", () => {
  const ok = parsePolicyForm({ name: "  Casual   leave ", annualDays: "12", carryForwardMax: "", sortOrder: "" }, true);
  assert.deepEqual(ok, { ok: true, value: { name: "Casual leave", annualDays: 12, carryForwardMax: 0, sortOrder: 0 } });
  assert.deepEqual(parsePolicyForm({ name: "Unpaid", annualDays: "" }, true), { ok: true, value: { name: "Unpaid", annualDays: null, carryForwardMax: 0, sortOrder: 0 } });
  for (const [raw, field] of [
    [{ name: "" }, "name"], [{ name: "x".repeat(41) }, "name"], [{ name: "<b>" }, "name"],
    [{ name: "A", annualDays: "1.5" }, "annualDays"], [{ name: "A", annualDays: "-1" }, "annualDays"], [{ name: "A", annualDays: "366" }, "annualDays"],
    [{ name: "A", annualDays: "", carryForwardMax: "5" }, "carryForwardMax"], [{ name: "A", sortOrder: "abc" }, "sortOrder"],
  ] as [Record<string, string>, string][]) {
    const r = parsePolicyForm(raw, true);
    assert.equal(r.ok, false, JSON.stringify(raw));
    if (!r.ok) assert.equal(r.field, field, JSON.stringify(raw));
  }
  assert.equal(parsePolicyForm({ name: "", annualDays: "5" }, false).ok, true, "edit form ignores the name");
});

test("adjustment form: signed whole days, not zero, a near year and a reason", () => {
  assert.deepEqual(parseAdjustmentForm({ days: "-3", year: "2026", reason: "Joined in July" }, 2026), { ok: true, value: { days: -3, year: 2026, reason: "Joined in July" } });
  assert.equal(parseAdjustmentForm({ days: "+2", year: "2027", reason: "Comp-off" }, 2026).ok, true);
  for (const raw of [{ days: "0", year: "2026", reason: "r" }, { days: "1.5", year: "2026", reason: "r" }, { days: "400", year: "2026", reason: "r" }, { days: "1", year: "2024", reason: "r" }, { days: "1", year: "2026", reason: " " }, { days: "1", year: "2026", reason: "x".repeat(301) }]) {
    assert.equal(parseAdjustmentForm(raw, 2026).ok, false, JSON.stringify(raw));
  }
});

const m = (slug: string, type = "MEMBER") => ({ departmentId: slug, type, department: { slug } });
test("permissions: types by an Administrator or the HR head; balances by the HR head only", () => {
  const admin = { id: "a", systemRole: "ADMIN", memberships: [] };
  const hr = { id: "h", systemRole: "USER", memberships: [m("human-resources", "HEAD")] };
  const hrMember = { id: "hm", systemRole: "USER", memberships: [m("human-resources")] };
  const techHead = { id: "t", systemRole: "USER", memberships: [m("technology", "HEAD")] };
  assert.equal(can(admin, "hr.leave_types.manage"), true);
  assert.equal(can(hr, "hr.leave_types.manage"), true);
  assert.equal(can(hrMember, "hr.leave_types.manage"), false);
  assert.equal(can(techHead, "hr.leave_types.manage"), false);
  assert.equal(can(hr, "hr.leave_balances.manage"), true);
  assert.equal(can(admin, "hr.leave_balances.manage"), false, "RULES 2.7: administration grants no HR records");
  assert.equal(can(techHead, "hr.leave_balances.manage"), false);
});

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
test("source guards: balance checked inside the write transactions, under a per-person lock, never self-adjusted", () => {
  const actions = read("app/leave/actions.ts");
  assert.equal(actions.split("await checkBalance(tx,").length - 1, 4, "submit, approve, extension asked, extension approved");
  assert.match(read("lib/leave-balance-server.ts"), /pg_advisory_xact_lock\(hashtext\(\$\{`leave-balance:\$\{userId\}`\}\)\)/);
  const adj = read("app/leave/balances/actions.ts");
  assert.match(adj, /userId === user\.id/);
  assert.match(adj, /hr\.leave_balances\.manage/);
  assert.match(read("prisma/migrations/20261230000000_leave_balances/migration.sql"), /"userId" <> "createdById"/);
  const person = read("app/leave/balances/[userId]/page.tsx");
  assert.match(person, /if \(!hr && !self\) redirect\("\/leave"\)/, "only the person or the HR head");
  assert.match(read("app/leave/types/actions.ts"), /hr\.leave_types\.manage/);
  assert.doesNotMatch(read("app/leave/types/actions.ts"), /name: v\.name[^}]*update/, "the name is never updated");
});
