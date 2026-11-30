import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  adjustmentLineName, changeOptions, decideExtension, decideLeaveChange, leavePhase, monthsBetween, onLeaveBanner, payAdjustment, returnPreview,
} from "../lib/leave-change";
import { computePayslip, lossOfPay, unpaidDaysInPeriod, withAdjustments } from "../lib/salary";
import { MAX_DAYS } from "../lib/leave";

// UI/UX Phase 6b (docs/UI-UX-AUDIT.md §8.1): return early, shorten and extend approved leave; pay carried to the next payslip.

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const TODAY = "2026-12-10";
const me = { id: "u1" };
const head = { id: "h1", memberships: [{ departmentId: "dep", type: "HEAD" }] };
const leave = (start: string, end: string, o: Partial<{ status: string; requesterId: string }> = {}) =>
  ({ requesterId: "u1", approverDepartmentId: "dep", status: "APPROVED", startDate: d(start), endDate: d(end), ...o });
const ask = (l: ReturnType<typeof leave>, kind: string, date: string, reason = "", pending = false, who = me) => decideLeaveChange(who, l, kind, date, reason, TODAY, pending);

test("phase: only approved leave has one; upcoming, in progress (including its last day) and ended", () => {
  assert.equal(leavePhase(leave("2026-12-12", "2026-12-14"), TODAY), "upcoming");
  assert.equal(leavePhase(leave("2026-12-08", "2026-12-12"), TODAY), "in_progress");
  assert.equal(leavePhase(leave("2026-12-08", "2026-12-10"), TODAY), "in_progress", "the last day is still leave");
  assert.equal(leavePhase(leave("2026-12-01", "2026-12-09"), TODAY), "ended");
  assert.equal(leavePhase(leave("2026-12-12", "2026-12-14", { status: "PENDING" }), TODAY), null);
});

test("return early: only the requester, only in progress, back from tomorrow to the current last day; applied at once", () => {
  const l = leave("2026-12-08", "2026-12-14");
  const ok = ask(l, "RETURN_EARLY", "2026-12-11");
  assert.ok(ok.ok && ok.status === "APPLIED" && ok.kind === "RETURN_EARLY");
  assert.equal(ok.ok && ok.toEnd.toISOString().slice(0, 10), "2026-12-10", "the new last day is the day before the return");
  assert.equal(ask(l, "RETURN_EARLY", "2026-12-14").ok, true, "back on the current last day");
  assert.equal(ask(l, "RETURN_EARLY", TODAY).ok, false, "not today: the day has started");
  assert.equal(ask(l, "RETURN_EARLY", "2026-12-15").ok, false, "not after the leave");
  assert.equal(ask(l, "RETURN_EARLY", "2026-12-11", "", false, { id: "someone" }).ok, false, "never someone else");
  assert.equal(ask(leave("2026-12-12", "2026-12-14"), "RETURN_EARLY", "2026-12-13").ok, false, "not before it starts");
  assert.equal(ask(leave("2026-12-08", "2026-12-10"), "RETURN_EARLY", "2026-12-11").ok, false, "already due back tomorrow");
});

test("shorten: only before it starts, a last day before the current one; applied at once", () => {
  const l = leave("2026-12-12", "2026-12-16");
  const ok = ask(l, "SHORTEN", "2026-12-13");
  assert.ok(ok.ok && ok.status === "APPLIED" && ok.toEnd.toISOString().slice(0, 10) === "2026-12-13");
  assert.equal(ask(l, "SHORTEN", "2026-12-16").ok, false, "same last day is not a change");
  assert.equal(ask(l, "SHORTEN", "2026-12-11").ok, false, "not before the start");
  assert.equal(ask(leave("2026-12-08", "2026-12-14"), "SHORTEN", "2026-12-12").ok, false, "started: use return early");
  assert.equal(ask(leave("2026-12-12", "2026-12-12"), "SHORTEN", "2026-12-12").ok, false, "a one-day leave can only be cancelled");
});

test("extend: needs a reason, a later last day within the longest leave, waits for approval; one pending at a time", () => {
  const l = leave("2026-12-08", "2026-12-14");
  assert.equal(ask(l, "EXTEND", "2026-12-16").ok, false, "reason required");
  const ok = ask(l, "EXTEND", "2026-12-16", "Fever is back");
  assert.ok(ok.ok && ok.status === "PENDING" && ok.reason === "Fever is back");
  assert.equal(ask(l, "EXTEND", "2026-12-14", "x").ok, false, "must be later");
  const limit = new Date(d("2026-12-08").getTime() + (MAX_DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
  assert.equal(ask(l, "EXTEND", limit, "x").ok, true, "up to the longest single leave");
  const over = new Date(d(limit).getTime() + 86_400_000).toISOString().slice(0, 10);
  assert.equal(ask(l, "EXTEND", over, "x").ok, false, "not beyond it");
  assert.equal(ask(l, "EXTEND", "2026-12-16", "x", true).ok, false, "one waiting extension at a time");
  assert.equal(ask(leave("2026-12-01", "2026-12-09"), "EXTEND", "2026-12-12", "x").ok, false, "ended leave cannot change");
  assert.equal(ask(leave("2026-12-12", "2026-12-14", { status: "PENDING" }), "EXTEND", "2026-12-16", "x").ok, false, "only approved leave");
  assert.equal(ask(l, "toString", "2026-12-16", "x").ok, false, "unknown kind");
  assert.equal(ask(l, "EXTEND", "2026-02-30", "x").ok, false, "impossible date");
});

test("options: the requester sees only what applies now; a waiting extension blocks further changes with a reason", () => {
  const inProgress = changeOptions(me, leave("2026-12-08", "2026-12-14"), TODAY, false);
  assert.deepEqual(inProgress.returnEarly, { min: "2026-12-11", max: "2026-12-14" });
  assert.equal(inProgress.shorten, null);
  assert.equal(inProgress.extend?.min, "2026-12-15");
  const upcoming = changeOptions(me, leave("2026-12-12", "2026-12-16"), TODAY, false);
  assert.equal(upcoming.returnEarly, null);
  assert.deepEqual(upcoming.shorten, { min: "2026-12-12", max: "2026-12-15" });
  assert.match(changeOptions(me, leave("2026-12-08", "2026-12-14"), TODAY, true).blocked ?? "", /waiting/);
  const other = changeOptions({ id: "x" }, leave("2026-12-08", "2026-12-14"), TODAY, false);
  assert.deepEqual([other.returnEarly, other.shorten, other.extend, other.blocked], [null, null, null, null]);
  const atLimit = leave("2026-12-01", new Date(d("2026-12-01").getTime() + (MAX_DAYS - 1) * 86_400_000).toISOString().slice(0, 10));
  assert.equal(changeOptions(me, atLimit, TODAY, false).extend, null, "already the longest leave");
});

test("extension decision: same approving department, never the requester; reject needs a reason; stale dates are refused", () => {
  const l = leave("2026-12-08", "2026-12-14");
  const c = { status: "PENDING", fromEnd: d("2026-12-14") };
  assert.deepEqual(decideExtension(head, l, c, "approve", ""), { ok: true, to: "APPROVED", note: null });
  assert.equal(decideExtension(head, l, c, "reject", " ").ok, false);
  assert.equal(decideExtension(head, l, c, "reject", "Need you on the release").ok, true);
  assert.equal(decideExtension({ id: "h2", memberships: [{ departmentId: "other", type: "HEAD" }] }, l, c, "approve", "").ok, false, "another department's head");
  assert.equal(decideExtension({ id: "u1", memberships: [{ departmentId: "dep", type: "HEAD" }] }, l, c, "approve", "").ok, false, "a head deciding their own leave");
  assert.equal(decideExtension(head, { ...l, endDate: d("2026-12-12") }, c, "approve", "").ok, false, "dates moved since it was asked");
  assert.equal(decideExtension(head, l, { ...c, status: "APPROVED" }, "approve", "").ok, false, "already decided");
  assert.equal(decideExtension(head, l, c, "cancel", "").ok, false);
});

test("preview and banner text", () => {
  const l = { startDate: d("2026-12-08"), endDate: d("2026-12-12") };
  assert.equal(returnPreview(l, "2026-12-11"), "You'll use 3 of 5 days; 2 days return to you.");
  assert.equal(returnPreview(l, "2026-12-12"), "You'll use 4 of 5 days; 1 day returns to you.");
  assert.equal(onLeaveBanner(l, (x) => x.toISOString().slice(0, 10)), "On leave until 2026-12-12 · Back on 2026-12-13");
});

test("months between two dates, inclusive, across a year end", () => {
  assert.deepEqual(monthsBetween(d("2026-11-28"), d("2027-01-03")), ["2026-11", "2026-12", "2027-01"]);
  assert.deepEqual(monthsBetween(d("2026-12-20"), d("2026-12-05")), ["2026-12"], "order of the arguments does not matter");
});

test("pay adjustment: from the issued payslip's own figures; returned days pay back exactly the loss of pay they caused", () => {
  // 31-day month, gross 31,000.00, 5 unpaid days were on the issued payslip.
  const issued = { grossMinor: 3_100_000, daysInMonth: 31, unpaidLeaveDays: 5, lopMinor: lossOfPay(3_100_000, 5, 31) };
  assert.equal(issued.lopMinor, 500_000);
  assert.deepEqual(payAdjustment(issued, 3), { days: 2, amountMinor: 200_000 });
  assert.deepEqual(payAdjustment(issued, 6), { days: -1, amountMinor: -100_000 }, "an approved extension recovers pay");
  assert.equal(payAdjustment(issued, 5), null);
  // Rounding: the sum of two partial adjustments equals one adjustment for both.
  const odd = { grossMinor: 1_000_001, daysInMonth: 30, unpaidLeaveDays: 4, lopMinor: lossOfPay(1_000_001, 4, 30) };
  const first = payAdjustment(odd, 3)!;
  const second = payAdjustment({ ...odd, unpaidLeaveDays: 3, lopMinor: odd.lopMinor - first.amountMinor }, 1)!;
  assert.equal(first.amountMinor + second.amountMinor, payAdjustment(odd, 1)!.amountMinor);
  assert.equal(adjustmentLineName({ period: "2026-11", days: 2 }, () => "November 2026"), "Unpaid leave returned (November 2026, 2 days)");
  assert.equal(adjustmentLineName({ period: "2026-11", days: -1 }, () => "November 2026"), "Unpaid leave added (November 2026, 1 day)");
});

test("next payslip: carried adjustments become lines without changing the month's own loss of pay", () => {
  const base = computePayslip({ period: "2026-12", basicMinor: 3_100_000, lines: [], unpaidLeaveDays: 1 });
  assert.ok(base.ok);
  const f = base.ok ? base.figures : null!;
  const r = withAdjustments(f, [], [{ name: "Unpaid leave returned (November 2026, 2 days)", amountMinor: 206_667 }]);
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.figures.lopMinor, f.lopMinor, "loss of pay unchanged");
    assert.equal(r.figures.netMinor, f.netMinor + 206_667);
    assert.equal(r.figures.grossMinor, r.figures.basicMinor + r.figures.allowancesMinor, "gross stays basic + allowances");
    assert.deepEqual(r.lines.at(-1), { kind: "ALLOWANCE", name: "Unpaid leave returned (November 2026, 2 days)", amountMinor: 206_667 });
  }
  const neg = withAdjustments(f, [], [{ name: "x", amountMinor: -100 }]);
  assert.ok(neg.ok && neg.lines.at(-1)?.kind === "DEDUCTION" && neg.figures.netMinor === f.netMinor - 100);
  assert.equal(withAdjustments(f, [], [{ name: "x", amountMinor: -(f.netMinor + 1) }]).ok, false, "never a negative net");
  assert.equal(unpaidDaysInPeriod([{ startDate: d("2026-11-28"), endDate: d("2026-12-02") }], "2026-12"), 2);
});

const read = (p: string) => readFileSync(p, "utf8");

test("wiring: guarded writes, one transaction, the right people told, and issued payslips never rewritten", () => {
  const a = read("app/leave/actions.ts");
  const req = a.slice(a.indexOf("export async function requestLeaveChange"), a.indexOf("export async function decideLeaveExtension"));
  assert.match(req, /decideLeaveChange\(user, l, kind,/);
  assert.match(req, /updateMany\(\{\s*where: \{ id: l\.id, status: "APPROVED", endDate: l\.endDate \}/);
  assert.match(req, /originalEndDate: l\.endDate/);
  assert.match(req, /recordPayAdjustments\(tx, l, l\.endDate, ok\.toEnd, change\.id\)/);
  assert.match(req, /status: \{ in: \["PENDING", "APPROVED"\] \}/, "an extension is checked for overlap");
  const dec = a.slice(a.indexOf("export async function decideLeaveExtension"));
  assert.match(dec, /decideExtension\(user, l, c, action,/);
  assert.match(dec, /where: \{ id: c\.id, status: "PENDING" \}/);
  assert.match(dec, /where: \{ id: l\.id, status: "APPROVED", endDate: c\.fromEnd \}/);
  assert.match(dec, /returnPath\(formData, /);
  const srv = read("lib/leave-change-server.ts");
  assert.doesNotMatch(srv, /payslip\.(update|delete)/, "an issued payslip is never changed");
  assert.match(srv, /leaveType !== "Unpaid"/);
  const sal = read("app/salary/actions.ts");
  assert.match(sal, /period: \{ lt: period \}/, "a month never adjusts itself");
  assert.match(sal, /appliedPayslip: \{ status: "VOID" \}/, "a voided payslip's adjustments are picked up again");
  const mig = read("prisma/migrations/20261229000000_leave_changes/migration.sql");
  assert.match(mig, /CREATE UNIQUE INDEX "LeaveChange_one_pending_idx" ON "LeaveChange"\("leaveId"\) WHERE "status" = 'PENDING'/);
  assert.match(mig, /LeaveChange_direction_chk/);
  assert.doesNotMatch(mig, /DROP /, "additive only");
});
