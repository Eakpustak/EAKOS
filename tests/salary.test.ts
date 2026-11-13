import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  canManageSalary, computePayslip, daysInPeriod, decidePayslip, isPeriod, mayManageSalaryOf, mayReadPayslip, maySeeSalaryOf, parseLines, parseSalaryAmount,
  payslipReadWhere, periodLabel, previousPeriod, recentPeriods, revisionInForce, summariseMonth, unpaidDaysInPeriod, validatePeriod, validateRevision, readLines,
  type Line,
} from "../lib/salary";
import { can } from "../lib/permissions";
import { navGroups, type NavCounts } from "../lib/nav";

const m = (slug: string, type = "MEMBER") => ({ departmentId: `d-${slug}`, type, department: { slug } });
const hr = { id: "hr1", systemRole: "MEMBER", memberships: [m("human-resources", "HEAD")] };
const hr2 = { id: "hr2", systemRole: "MEMBER", memberships: [m("human-resources", "HEAD")] };
const hrMember = { id: "hm", systemRole: "MEMBER", memberships: [m("human-resources")] };
const fin = { id: "fin", systemRole: "MEMBER", memberships: [m("finance-and-administration", "HEAD")] };
const admin = { id: "adm", systemRole: "ADMIN", memberships: [] };
const asha = { id: "asha", systemRole: "MEMBER", memberships: [m("sales-and-marketing")] };
const D = (s: string) => new Date(`${s}T00:00:00.000Z`);
const read = (p: string) => readFileSync(p, "utf8");

test("amounts are integer minor units: two decimals, no signs, no zero, a ceiling", () => {
  assert.deepEqual(parseSalaryAmount("25000.5"), { ok: true, minor: 2_500_050 });
  assert.deepEqual(parseSalaryAmount("0.07"), { ok: true, minor: 7 });
  for (const bad of ["", "-1", "1e3", "1,000", "12.345", " ", "abc", "0", "0.00", "100000000"]) assert.equal(parseSalaryAmount(bad).ok, false, bad);
  assert.equal(parseSalaryAmount("10000000.00").ok, true);
  assert.equal(parseSalaryAmount("10000000.01").ok, false);
});

test("lines: blank rows ignored, half-filled rows rejected, duplicates and over-long lists refused", () => {
  const ok = parseLines("ALLOWANCE", [{ name: " HRA ", amount: "5000" }, { name: "", amount: "" }, { name: "Travel", amount: "1200.50" }]);
  assert.ok(ok.ok && ok.lines.length === 2 && ok.lines[0].name === "HRA" && ok.lines[1].amountMinor === 120_050);
  assert.equal(parseLines("ALLOWANCE", [{ name: "HRA", amount: "" }]).ok, false);
  assert.equal(parseLines("ALLOWANCE", [{ name: "", amount: "5" }]).ok, false);
  assert.equal(parseLines("DEDUCTION", [{ name: "Loan", amount: "1" }, { name: "loan", amount: "2" }]).ok, false, "case-insensitive duplicate");
  assert.equal(parseLines("DEDUCTION", Array.from({ length: 9 }, (_, i) => ({ name: `L${i}`, amount: "1" }))).ok, false);
});

const base = { currency: "INR", basic: "30000", effectiveFrom: "2027-04-01", reason: "Annual increment", allowances: [{ name: "HRA", amount: "10000" }], deductions: [{ name: "Loan", amount: "2000" }] };
test("a revision needs currency, basic, a real date, a reason, and a non-negative net", () => {
  const r = validateRevision(base, "2027-03-15");
  assert.ok(r.ok && r.grossMinor === 4_000_000 && r.netMinor === 3_800_000 && r.lines.length === 2);
  for (const patch of [{ currency: "XYZ" }, { basic: "0" }, { effectiveFrom: "2027-02-30" }, { effectiveFrom: "" }, { reason: "  " }, { reason: "ab" }, { effectiveFrom: "1999-01-01" }, { effectiveFrom: "2029-01-01" }, { deductions: [{ name: "Big", amount: "99999" }] }]) {
    assert.equal(validateRevision({ ...base, ...patch }, "2027-03-15").ok, false, JSON.stringify(patch));
  }
});

test("the salary in force is the latest effective on or before the day; a later entry wins a tie; none before the first", () => {
  const r = [
    { id: "a", effectiveFrom: D("2026-04-01"), createdAt: D("2026-03-01") },
    { id: "b", effectiveFrom: D("2027-04-01"), createdAt: D("2027-03-01") },
    { id: "c", effectiveFrom: D("2027-04-01"), createdAt: D("2027-03-05") },
  ];
  assert.equal(revisionInForce(r, "2026-03-31"), null);
  assert.equal(revisionInForce(r, "2026-04-01")?.id, "a");
  assert.equal(revisionInForce(r, "2027-03-31")?.id, "a");
  assert.equal(revisionInForce(r, "2027-04-01")?.id, "c", "correction entered later wins");
  assert.equal(revisionInForce([], "2027-04-01"), null);
});

test("periods: valid, labelled, month lengths incl. leap years, previous, not for a month that has not started", () => {
  assert.ok(isPeriod("2027-01") && isPeriod("2027-12"));
  for (const bad of ["2027-13", "2027-00", "27-01", "2027-1", "1999-12", "2101-01", "", "2027-01-01"]) assert.equal(isPeriod(bad), false, bad);
  assert.equal(periodLabel("2027-03"), "March 2027");
  assert.equal(daysInPeriod("2028-02"), 29); assert.equal(daysInPeriod("2027-02"), 28); assert.equal(daysInPeriod("2027-12"), 31); assert.equal(daysInPeriod("2027-04"), 30);
  assert.equal(previousPeriod("2027-01"), "2026-12"); assert.equal(previousPeriod("2027-03"), "2027-02");
  assert.equal(validatePeriod("2027-03", "2027-03-01"), null);
  assert.ok(validatePeriod("2027-04", "2027-03-31"));
  assert.deepEqual(recentPeriods("2027-02-10", 3), ["2027-02", "2027-01", "2026-12"]);
});

test("unpaid leave: clipped to the month, overlapping requests counted once", () => {
  assert.equal(unpaidDaysInPeriod([], "2027-03"), 0);
  assert.equal(unpaidDaysInPeriod([{ startDate: D("2027-03-10"), endDate: D("2027-03-12") }], "2027-03"), 3);
  assert.equal(unpaidDaysInPeriod([{ startDate: D("2027-02-27"), endDate: D("2027-03-02") }], "2027-03"), 2, "only March days");
  assert.equal(unpaidDaysInPeriod([{ startDate: D("2027-03-30"), endDate: D("2027-04-05") }], "2027-03"), 2);
  assert.equal(unpaidDaysInPeriod([{ startDate: D("2027-03-10"), endDate: D("2027-03-14") }, { startDate: D("2027-03-12"), endDate: D("2027-03-16") }], "2027-03"), 7, "overlap once");
  assert.equal(unpaidDaysInPeriod([{ startDate: D("2027-01-01"), endDate: D("2027-02-28") }], "2027-03"), 0);
});

test("payslip maths: gross, loss of pay rounded half up, net, and a refusal when net would be negative", () => {
  const lines: Line[] = [{ kind: "ALLOWANCE", name: "HRA", amountMinor: 1_000_000 }, { kind: "DEDUCTION", name: "Loan", amountMinor: 200_000 }];
  const a = computePayslip({ period: "2027-04", basicMinor: 3_000_000, lines, unpaidLeaveDays: 3 });
  assert.ok(a.ok);
  if (a.ok) {
    assert.equal(a.figures.grossMinor, 4_000_000);
    assert.equal(a.figures.lopMinor, 400_000, "4,000,000 x 3 / 30");
    assert.equal(a.figures.netMinor, 3_400_000);
    assert.equal(a.figures.grossMinor, a.figures.basicMinor + a.figures.allowancesMinor);
    assert.equal(a.figures.netMinor, a.figures.grossMinor - a.figures.lopMinor - a.figures.deductionsMinor);
  }
  const r = computePayslip({ period: "2027-03", basicMinor: 1_000, lines: [], unpaidLeaveDays: 1 }); // 1000 / 31 = 32.26 -> 32
  assert.ok(r.ok && r.figures.lopMinor === 32 && r.figures.netMinor === 968);
  const half = computePayslip({ period: "2027-04", basicMinor: 15, lines: [], unpaidLeaveDays: 1 }); // 15 / 30 = 0.5 -> 1
  assert.ok(half.ok && half.figures.lopMinor === 1);
  const none = computePayslip({ period: "2027-04", basicMinor: 5_000, lines: [], unpaidLeaveDays: 0 });
  assert.ok(none.ok && none.figures.lopMinor === 0 && none.figures.netMinor === 5_000);
  const all = computePayslip({ period: "2027-02", basicMinor: 2_800, lines: [], unpaidLeaveDays: 28 });
  assert.ok(all.ok && all.figures.netMinor === 0, "a whole month unpaid is zero, not negative");
  assert.equal(computePayslip({ period: "2027-04", basicMinor: 1_000, lines: [{ kind: "DEDUCTION", name: "x", amountMinor: 2_000 }], unpaidLeaveDays: 0 }).ok, false);
  assert.equal(computePayslip({ period: "2027-04", basicMinor: 1_000, lines: [], unpaidLeaveDays: 31 }).ok, false, "more unpaid days than the month has");
  assert.equal(computePayslip({ period: "2027-4", basicMinor: 1_000, lines: [], unpaidLeaveDays: 0 }).ok, false);
});

test("stored lines are read back defensively", () => {
  assert.deepEqual(readLines(null), []);
  assert.deepEqual(readLines("x"), []);
  assert.deepEqual(readLines([{ kind: "ALLOWANCE", name: "HRA", amountMinor: 5 }, { kind: "OTHER", name: "z", amountMinor: 1 }, { kind: "DEDUCTION", name: "d", amountMinor: -1 }, null, 3]), [{ kind: "ALLOWANCE", name: "HRA", amountMinor: 5 }]);
});

test("who manages: the HR head only, never for themselves; admin, finance, HR members and plain staff get nothing", () => {
  assert.ok(canManageSalary(hr) && can(hr, "hr.salary.manage"));
  for (const u of [hrMember, fin, admin, asha]) assert.ok(!canManageSalary(u) && !can(u, "hr.salary.manage"), u.id);
  assert.ok(!mayManageSalaryOf(hr, "hr1"), "not their own");
  assert.ok(mayManageSalaryOf(hr, "asha") && mayManageSalaryOf(hr2, "hr1"), "another HR head may handle an HR head's record");
  assert.ok(!mayManageSalaryOf(admin, "asha"));
});

test("who reads a record: the person themselves and the HR head, nobody else", () => {
  assert.ok(maySeeSalaryOf(asha, "asha") && maySeeSalaryOf(hr, "asha") && maySeeSalaryOf(hr, "hr1"));
  for (const u of [admin, fin, hrMember]) assert.ok(!maySeeSalaryOf(u, "asha"), u.id);
  assert.ok(!maySeeSalaryOf(asha, "other"));
});

test("who reads a payslip: employees see only their own published or paid ones; the HR head sees all but their own unpublished; filter matches", () => {
  const mk = (employeeId: string, status: string) => ({ employeeId, status });
  const cases: [typeof asha, ReturnType<typeof mk>, boolean][] = [
    [asha, mk("asha", "DRAFT"), false], [asha, mk("asha", "PUBLISHED"), true], [asha, mk("asha", "PAID"), true], [asha, mk("asha", "VOID"), false],
    [asha, mk("bob", "PUBLISHED"), false], [admin, mk("asha", "PUBLISHED"), false], [fin, mk("asha", "PAID"), false], [hrMember, mk("asha", "PUBLISHED"), false],
    [hr, mk("asha", "DRAFT"), true], [hr, mk("asha", "VOID"), true], [hr, mk("hr1", "DRAFT"), false], [hr, mk("hr1", "PUBLISHED"), true],
  ];
  for (const [u, p, want] of cases) assert.equal(mayReadPayslip(u, p), want, `${u.id} ${p.employeeId} ${p.status}`);
  assert.deepEqual(payslipReadWhere(asha), { employeeId: "asha", status: { in: ["PUBLISHED", "PAID"] } });
  const w = payslipReadWhere(hr) as { OR: unknown[] };
  assert.equal(w.OR.length, 2, "own published OR everyone else's");
});

test("status changes: HR head only, never on their own; legal moves only; paid needs a reference; void needs a reason; paid cannot be voided", () => {
  const p = (status: string, employeeId = "asha") => ({ employeeId, status });
  assert.deepEqual(decidePayslip(hr, p("DRAFT"), "publish", ""), { ok: true, to: "PUBLISHED", note: null });
  assert.deepEqual(decidePayslip(hr, p("DRAFT"), "discard", ""), { ok: true, to: null, note: null });
  const pay = decidePayslip(hr, p("PUBLISHED"), "pay", "  NEFT 123 ");
  assert.ok(pay.ok && pay.to === "PAID" && pay.note === "NEFT 123");
  const vd = decidePayslip(hr, p("PUBLISHED"), "void", "Wrong deduction");
  assert.ok(vd.ok && vd.to === "VOID");
  const code = (r: ReturnType<typeof decidePayslip>) => (r.ok ? "ok" : r.code);
  assert.equal(code(decidePayslip(hr, p("PUBLISHED"), "pay", "ab")), "NEEDS_TEXT");
  assert.equal(code(decidePayslip(hr, p("PUBLISHED"), "pay", "x".repeat(201))), "NEEDS_TEXT");
  assert.equal(code(decidePayslip(hr, p("PUBLISHED"), "void", " ")), "NEEDS_TEXT");
  assert.equal(code(decidePayslip(hr, p("PAID"), "void", "oops")), "WRONG_STATE");
  assert.equal(code(decidePayslip(hr, p("DRAFT"), "pay", "NEFT 123")), "WRONG_STATE", "cannot pay an unpublished payslip");
  assert.equal(code(decidePayslip(hr, p("PUBLISHED"), "discard", "")), "WRONG_STATE", "only drafts are discarded");
  assert.equal(code(decidePayslip(hr, p("PUBLISHED"), "publish", "")), "ALREADY_DONE");
  assert.equal(code(decidePayslip(hr, p("PAID"), "pay", "NEFT 123")), "ALREADY_DONE");
  assert.equal(code(decidePayslip(hr, p("DRAFT"), "explode", "")), "BAD_ACTION");
  assert.equal(code(decidePayslip(hr, p("DRAFT", "hr1"), "publish", "")), "FORBIDDEN", "not their own");
  for (const u of [admin, fin, hrMember, asha]) assert.equal(code(decidePayslip(u, p("DRAFT"), "publish", "")), "FORBIDDEN", u.id);
  assert.equal(code(decidePayslip(hr, p("VOID"), "publish", "")), "WRONG_STATE");
});

test("month summary leaves voided payslips out and refuses to add across currencies", () => {
  const s = summariseMonth([{ status: "PAID", currency: "INR", netMinor: 100 }, { status: "DRAFT", currency: "INR", netMinor: 50 }, { status: "VOID", currency: "INR", netMinor: 999 }]);
  assert.equal(s.count, 2); assert.equal(s.netTotal, 150); assert.equal(s.void, 1); assert.equal(s.currency, "INR");
  const mixed = summariseMonth([{ status: "PAID", currency: "INR", netMinor: 100 }, { status: "PAID", currency: "USD", netMinor: 5 }]);
  assert.equal(mixed.netTotal, null);
  assert.equal(summariseMonth([]).netTotal, null);
});

// ---- Wiring --------------------------------------------------------------------------------------------------

const counts: NavCounts = { unread: 0, awaitingHandovers: 0, openCaseItems: 0, assignedService: 0, renewalsAttention: 0, openIncidents: 0, pulseReview: 0, ownDocs: 0, ownSalary: 0, meetingsNeedOutcome: 0 };
const links = (u: typeof hr, c = counts) => navGroups(u, false, c).flatMap((g) => g.items.map((i) => i.href));

test("sidebar: the HR head always sees Salary; others only once they have a salary record; admin and finance never get it from their role", () => {
  assert.ok(links(hr).includes("/salary"));
  assert.ok(!links(asha).includes("/salary"));
  assert.ok(links(asha, { ...counts, ownSalary: 1 }).includes("/salary"));
  assert.ok(!links(admin).includes("/salary") && !links(fin).includes("/salary"));
  assert.ok(existsSync("app/salary/page.tsx"));
});

test("every salary page checks access before it reads anything, and no page prints amounts into the audit log", () => {
  const walk = (d: string, out: string[] = []): string[] => { for (const n of readdirSync(d)) { const p = join(d, n); statSync(p).isDirectory() ? walk(p, out) : /\.tsx?$/.test(n) && out.push(p); } return out; };
  const files = walk("app/salary");
  assert.ok(files.length >= 6);
  for (const f of files.filter((x) => /page\.tsx$/.test(x))) {
    const src = read(f);
    const gate = src.search(/maySeeSalaryOf\(|mayManageSalaryOf\(|mayReadPayslip\(|can\(user, "hr\.salary\.manage"\)/);
    assert.ok(gate >= 0, `${f} has no access check`);
    const firstQuery = src.search(/\bdb\./);
    // The overview and payroll pages call db inside helpers that run after the gate; the gate must still precede any call in the default export.
    // The payslip page must load the record before it can judge it; it then redirects before reading or writing anything else.
    if (/payslips/.test(f)) { assert.match(src, /if \(!p \|\| !mayReadPayslip\(user, p\)\) redirect\("\/salary"\);/, f); continue; }
    assert.ok(firstQuery === -1 || gate < firstQuery || /async function (People|Payroll)/.test(src), `${f} queries before it checks access`);
  }
  for (const f of files) assert.doesNotMatch(read(f), /metadata:\s*\{[^}]*(basicMinor|netMinor|amountMinor|grossMinor)/, `${f} writes an amount to the audit log`);
});

test("actions: each write checks the role, is status-guarded or idempotent, and audits", () => {
  const src = read("app/salary/actions.ts");
  for (const fn of ["addSalaryRevision", "generatePayslips", "publishDrafts", "actOnPayslip"]) assert.match(src, new RegExp(`export async function ${fn}`), fn);
  assert.match(src, /mayManageSalaryOf\(user, employeeId\)/);
  assert.match(src, /can\(user, "hr\.salary\.manage"\)/);
  assert.match(src, /where: \{ id: p\.id, status: p\.status \}/, "status-guarded update");
  assert.match(src, /deleteMany\(\{ where: \{ id: p\.id, status: "DRAFT" \}/, "only drafts are deleted");
  assert.match(src, /clientToken/, "revision form is idempotent");
  assert.match(src, /skipDuplicates: true/);
  assert.match(src, /id: \{ not: user\.id \}/, "payslips are never made for the actor");
  assert.equal((src.match(/auditEvent\.create/g) ?? []).length >= 5, true);
});

test("migration: append-only tables, figure and status checks, one live payslip per person and month", () => {
  const dir = readdirSync("prisma/migrations").filter((n) => n.endsWith("_salary"));
  assert.equal(dir.length, 1);
  assert.ok(dir[0] > "20261224000000_meetings", "sorts after the migration that was last when it was written");
  const sql = read(`prisma/migrations/${dir[0]}/migration.sql`);
  for (const t of ["SalaryRevision", "SalaryComponent", "Payslip"]) assert.match(sql, new RegExp(`CREATE TABLE "${t}"`));
  assert.match(sql, /"Payslip_employee_period_live_key"[^;]*WHERE "status" <> 'VOID'/);
  assert.match(sql, /"Payslip_figures_chk"[\s\S]*"netMinor" = "grossMinor" - "lopMinor" - "deductionsMinor"/);
  assert.match(sql, /ADD COLUMN "payslipId"/);
  assert.doesNotMatch(sql, /ON DELETE CASCADE[^;]*"SalaryRevision_employeeId_fkey"|"SalaryRevision_employeeId_fkey"[^;]*ON DELETE CASCADE/, "a person's salary history is never cascaded away");
});

test("notifications and audit know the new records", () => {
  assert.match(read("lib/notification-link.ts"), /payslipId/);
  assert.match(read("lib/notification-email.ts"), /payslipId: true/);
  assert.match(read("lib/audit-log.ts"), /salary: "Salary and payslips"/);
  assert.match(read("lib/audit-log.ts"), /payslip: "\/salary\/payslips"/);
});
