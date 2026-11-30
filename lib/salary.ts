import { DEPT, isHeadOf } from "./dept-rules";
import { CURRENCIES, formatMoney, isCurrency } from "./expenses";
import type { Prisma } from "@prisma/client";

/**
 * Salary maintenance, salary structure and monthly payslip tracking (docs/SALARY.md). Pure: no DB, no session.
 *
 * This is ADMINISTRATIVE RECORD-KEEPING. It is not statutory payroll: no PF, ESI, professional tax or income tax, no bank file and no
 * money movement. "Paid" records that someone paid it; nothing here pays anything. Deductions are typed lines HR enters by hand.
 *
 * UNCONFIRMED by stakeholders (PRD listed payroll as out of scope; this slice is a deliberate, narrow addition):
 *  - Who may manage: the head of Human Resources, and never for themselves (same rule as employee documents, RULES 2.6, 2.7).
 *    The Administrator role, Management heads, department heads and the Finance head get nothing of their own.
 *  - Who may read: HR head (everything but their own unpublished payslips) and each employee for their OWN salary and their OWN
 *    published payslips. A draft or voided payslip is never shown to its employee.
 *  - A salary is an append-only list of REVISIONS (basic + allowance lines + deduction lines + effective date + reason). Nothing is
 *    edited or deleted; a correction is a new revision. A payslip keeps its own snapshot, so later revisions never rewrite history.
 *  - A payslip uses the revision in force on the FIRST day of its month. A mid-month change applies from the next month, and a person
 *    who joins mid-month has no payslip for that month until HR sets an effective date on or before the 1st. There is no proration.
 *  - Tie to leave: approved leave of type "Unpaid" reduces pay. Unpaid calendar days in the month are counted once even if requests
 *    overlap. Loss of pay = gross x unpaid days / days in the month, rounded half up. Other leave types change nothing.
 *  - Money is integer minor units (two decimals), one currency per revision. Net pay must not be negative.
 */

export const SALARY_CURRENCIES = CURRENCIES;
export const MAX_SALARY_MINOR = 1_000_000_000; // 10,000,000.00 a month, per line
export const MAX_LINES = 8; // allowance lines, and deduction lines, per revision
export const MAX_LINE_NAME = 60;
export const MAX_REASON = 300;
export const MAX_PAYREF = 200;
export const MIN_PAYREF = 3;
export const MAX_VOID_REASON = 300;
export const FUTURE_EFFECTIVE_DAYS = 366;

export const SALARY_SLUG = DEPT.HR;
export type SalaryViewer = { id: string; memberships: { departmentId: string; type: string; department?: { slug: string } | null }[] };

// ---- Access -----------------------------------------------------------------------------------------------

/** Role level: may run salary records and payroll at all. Listed in the access catalogue as `hr.salary.manage`. */
export function canManageSalary(u: Pick<SalaryViewer, "memberships">): boolean {
  return isHeadOf(u, SALARY_SLUG);
}
/** Record level: HR head, and never about themselves. */
export function mayManageSalaryOf(u: SalaryViewer, subjectId: string): boolean {
  return canManageSalary(u) && u.id !== subjectId;
}
/** A person's salary record (current structure and revision history): themselves, or the HR head. */
export function maySeeSalaryOf(u: SalaryViewer, subjectId: string): boolean {
  return u.id === subjectId || canManageSalary(u);
}
export function salaryRevisionReadWhere(u: SalaryViewer): Prisma.SalaryRevisionWhereInput {
  return canManageSalary(u) ? {} : { employeeId: u.id };
}

export const PAYSLIP_STATUSES = ["DRAFT", "PUBLISHED", "PAID", "VOID"] as const;
export type PayslipStatus = (typeof PAYSLIP_STATUSES)[number];
export const PAYSLIP_STATUS_LABEL: Record<string, string> = { DRAFT: "Draft", PUBLISHED: "Published", PAID: "Paid", VOID: "Voided" };
export function payslipStatusLabel(s: string): string {
  return Object.prototype.hasOwnProperty.call(PAYSLIP_STATUS_LABEL, s) ? PAYSLIP_STATUS_LABEL[s] : s;
}
const EMPLOYEE_VISIBLE = ["PUBLISHED", "PAID"];

/** The HR head reads every payslip but their own unpublished ones; everyone else only their own published or paid ones. */
export function mayReadPayslip(u: SalaryViewer, p: { employeeId: string; status: string }): boolean {
  if (p.employeeId === u.id) return EMPLOYEE_VISIBLE.includes(p.status);
  return canManageSalary(u);
}
/** Prisma filter equal to `mayReadPayslip`. Every list and count ANDs this first. */
export function payslipReadWhere(u: SalaryViewer): Prisma.PayslipWhereInput {
  const own: Prisma.PayslipWhereInput = { employeeId: u.id, status: { in: EMPLOYEE_VISIBLE as PayslipStatus[] } };
  return canManageSalary(u) ? { OR: [own, { employeeId: { not: u.id } }] } : own;
}

// ---- Money ------------------------------------------------------------------------------------------------

export { isCurrency, formatMoney };

/** "1250.5" -> 125050. Digits, optional point, at most two decimals. Zero is allowed only where the caller says so. */
export function parseSalaryAmount(input: string, opts: { allowZero?: boolean } = {}): { ok: true; minor: number } | { ok: false; error: string } {
  const s = input.trim();
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(s)) return { ok: false, error: "Enter the amount as a number with at most two decimals, for example 25000.50." };
  const [whole, frac = ""] = s.split(".");
  const minor = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  if (minor === 0 && !opts.allowZero) return { ok: false, error: "The amount must be more than zero." };
  if (minor > MAX_SALARY_MINOR) return { ok: false, error: "The amount is above the 10,000,000.00 limit." };
  return { ok: true, minor };
}

// ---- Structure --------------------------------------------------------------------------------------------

export type LineKind = "ALLOWANCE" | "DEDUCTION";
export type Line = { kind: LineKind; name: string; amountMinor: number };
export const LINE_KIND_LABEL: Record<LineKind, string> = { ALLOWANCE: "Allowance", DEDUCTION: "Deduction" };

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/** Rows the form sent. A row with neither name nor amount is ignored; a row with only one of them is an error. */
export function parseLines(kind: LineKind, rows: { name: string; amount: string }[]): { ok: true; lines: Line[] } | { ok: false; error: string } {
  const word = kind === "ALLOWANCE" ? "allowance" : "deduction";
  const lines: Line[] = [];
  for (const r of rows) {
    const name = clean(r.name);
    const amount = r.amount.trim();
    if (!name && !amount) continue;
    if (!name) return { ok: false, error: `Give every ${word} a name.` };
    if (name.length > MAX_LINE_NAME) return { ok: false, error: `A ${word} name can be at most ${MAX_LINE_NAME} characters.` };
    const a = parseSalaryAmount(amount);
    if (!a.ok) return { ok: false, error: `${name}: ${a.error}` };
    lines.push({ kind, name, amountMinor: a.minor });
  }
  if (lines.length > MAX_LINES) return { ok: false, error: `Use at most ${MAX_LINES} ${word} lines.` };
  const seen = new Set<string>();
  for (const l of lines) {
    const k = l.name.toLowerCase();
    if (seen.has(k)) return { ok: false, error: `The ${word} "${l.name}" is listed twice.` };
    seen.add(k);
  }
  return { ok: true, lines };
}

export function sumMinor(lines: { amountMinor: number }[]): number {
  return lines.reduce((s, l) => s + l.amountMinor, 0);
}

const dateRe = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 86_400_000;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
export function validDateStr(s: string): boolean {
  if (!dateRe.test(s)) return false;
  const d = new Date(`${s}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && isoDay(d) === s;
}

export type RevisionInput = {
  currency: string; basic: string; effectiveFrom: string; reason: string;
  allowances: { name: string; amount: string }[]; deductions: { name: string; amount: string }[];
};
export type RevisionOk = { ok: true; currency: string; basicMinor: number; effectiveFrom: Date; reason: string; lines: Line[]; grossMinor: number; netMinor: number };

/** Boundary validation for one new salary revision. `todayStr` is passed in so this stays pure. */
export function validateRevision(i: RevisionInput, todayStr: string): RevisionOk | { ok: false; error: string } {
  if (!isCurrency(i.currency)) return { ok: false, error: "Choose a currency." };
  const basic = parseSalaryAmount(i.basic);
  if (!basic.ok) return { ok: false, error: `Basic pay: ${basic.error}` };
  if (!validDateStr(i.effectiveFrom)) return { ok: false, error: "Choose the date this salary takes effect." };
  const y = Number(i.effectiveFrom.slice(0, 4));
  if (y < 2000 || y > 2100) return { ok: false, error: "Choose an effective year between 2000 and 2100." };
  const latest = new Date(new Date(`${todayStr}T00:00:00.000Z`).getTime() + FUTURE_EFFECTIVE_DAYS * DAY);
  if (new Date(`${i.effectiveFrom}T00:00:00.000Z`) > latest) return { ok: false, error: "The effective date is more than a year ahead." };
  const reason = clean(i.reason);
  if (reason.length < 3) return { ok: false, error: "Say why the salary is being set or changed, for example \"Annual increment\"." };
  if (reason.length > MAX_REASON) return { ok: false, error: `The reason can be at most ${MAX_REASON} characters.` };
  const al = parseLines("ALLOWANCE", i.allowances);
  if (!al.ok) return al;
  const de = parseLines("DEDUCTION", i.deductions);
  if (!de.ok) return de;
  const grossMinor = basic.minor + sumMinor(al.lines);
  const netMinor = grossMinor - sumMinor(de.lines);
  if (grossMinor > MAX_SALARY_MINOR) return { ok: false, error: "Basic pay and allowances together are above the 10,000,000.00 limit." };
  if (netMinor < 0) return { ok: false, error: "Deductions are more than basic pay and allowances." };
  return { ok: true, currency: i.currency, basicMinor: basic.minor, effectiveFrom: new Date(`${i.effectiveFrom}T00:00:00.000Z`), reason, lines: [...al.lines, ...de.lines], grossMinor, netMinor };
}

/** The revision in force on `dateStr`: latest effective date on or before it; the most recently entered wins a tie. Null if none. */
export function revisionInForce<T extends { effectiveFrom: Date; createdAt: Date }>(revisions: T[], dateStr: string): T | null {
  const day = new Date(`${dateStr}T00:00:00.000Z`).getTime();
  let best: T | null = null;
  for (const r of revisions) {
    if (r.effectiveFrom.getTime() > day) continue;
    if (!best || r.effectiveFrom.getTime() > best.effectiveFrom.getTime() || (r.effectiveFrom.getTime() === best.effectiveFrom.getTime() && r.createdAt.getTime() > best.createdAt.getTime())) best = r;
  }
  return best;
}

// ---- Periods ----------------------------------------------------------------------------------------------

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const isPeriod = (s: string): boolean => /^\d{4}-(0[1-9]|1[0-2])$/.test(s) && Number(s.slice(0, 4)) >= 2000 && Number(s.slice(0, 4)) <= 2100;
export function periodLabel(p: string): string {
  return isPeriod(p) ? `${MONTHS[Number(p.slice(5)) - 1]} ${p.slice(0, 4)}` : p;
}
export const periodStart = (p: string): string => `${p}-01`;
export function daysInPeriod(p: string): number {
  return new Date(Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5)), 0)).getUTCDate();
}
export const periodEnd = (p: string): string => `${p}-${String(daysInPeriod(p)).padStart(2, "0")}`;
export const periodOf = (dateStr: string): string => dateStr.slice(0, 7);
export function previousPeriod(p: string): string {
  const y = Number(p.slice(0, 4)), m = Number(p.slice(5));
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}
/** Payslips may be made for the current month and earlier ones, not for a month that has not started. */
export function validatePeriod(p: string, todayStr: string): string | null {
  if (!isPeriod(p)) return "Choose a month.";
  if (periodStart(p) > todayStr) return "A payslip cannot be made for a month that has not started.";
  return null;
}

// ---- Tie to leave -----------------------------------------------------------------------------------------

/** Unpaid calendar days inside the month: the union of the approved Unpaid ranges, so overlapping requests count each day once. */
export function unpaidDaysInPeriod(leaves: { startDate: Date; endDate: Date }[], p: string): number {
  const from = new Date(`${periodStart(p)}T00:00:00.000Z`).getTime();
  const to = new Date(`${periodEnd(p)}T00:00:00.000Z`).getTime();
  const days = new Set<number>();
  for (const l of leaves) {
    const s = Math.max(l.startDate.getTime(), from);
    const e = Math.min(l.endDate.getTime(), to);
    for (let t = s; t <= e; t += DAY) days.add(Math.round(t / DAY));
  }
  return days.size;
}

// ---- Payslip maths ----------------------------------------------------------------------------------------

export type PayslipFigures = { basicMinor: number; allowancesMinor: number; deductionsMinor: number; grossMinor: number; unpaidLeaveDays: number; daysInMonth: number; lopMinor: number; netMinor: number };

/** Loss of pay for `days` unpaid days in a month of `dim` days: gross x days / dim, rounded half up, integer arithmetic only. */
export function lossOfPay(grossMinor: number, days: number, dim: number): number {
  return Math.floor((grossMinor * days * 2 + dim) / (2 * dim));
}

/** Integer arithmetic only. Rounds the loss of pay half up. Fails when the month's net would be below zero. */
export function computePayslip(i: { period: string; basicMinor: number; lines: Line[]; unpaidLeaveDays: number }): { ok: true; figures: PayslipFigures } | { ok: false; error: string } {
  if (!isPeriod(i.period)) return { ok: false, error: "Choose a month." };
  const dim = daysInPeriod(i.period);
  if (!Number.isInteger(i.unpaidLeaveDays) || i.unpaidLeaveDays < 0 || i.unpaidLeaveDays > dim) return { ok: false, error: "The unpaid leave days do not fit in the month." };
  const allowancesMinor = sumMinor(i.lines.filter((l) => l.kind === "ALLOWANCE"));
  const deductionsMinor = sumMinor(i.lines.filter((l) => l.kind === "DEDUCTION"));
  const grossMinor = i.basicMinor + allowancesMinor;
  const lopMinor = lossOfPay(grossMinor, i.unpaidLeaveDays, dim);
  const netMinor = grossMinor - lopMinor - deductionsMinor;
  if (netMinor < 0) return { ok: false, error: "Deductions and unpaid leave are more than the month's pay." };
  return { ok: true, figures: { basicMinor: i.basicMinor, allowancesMinor, deductionsMinor, grossMinor, unpaidLeaveDays: i.unpaidLeaveDays, daysInMonth: dim, lopMinor, netMinor } };
}

/**
 * UI/UX Phase 6b: add carried pay adjustments (unpaid leave that changed after an earlier payslip was issued) to freshly computed
 * figures. Each becomes one line: an allowance when pay is owed back, a deduction when it is recovered. Loss of pay was already
 * worked out on the salary alone, so the adjustment never changes it. Fails when the month's net would be below zero.
 */
export function withAdjustments(f: PayslipFigures, lines: Line[], adjustments: { name: string; amountMinor: number }[]):
  { ok: true; figures: PayslipFigures; lines: Line[] } | { ok: false; error: string } {
  if (adjustments.length === 0) return { ok: true, figures: f, lines };
  const extra: Line[] = adjustments.filter((a) => a.amountMinor !== 0).map((a) => ({ kind: a.amountMinor > 0 ? "ALLOWANCE" : "DEDUCTION", name: a.name.slice(0, MAX_LINE_NAME * 2), amountMinor: Math.abs(a.amountMinor) }));
  const plus = sumMinor(extra.filter((l) => l.kind === "ALLOWANCE")), minus = sumMinor(extra.filter((l) => l.kind === "DEDUCTION"));
  const figures = { ...f, allowancesMinor: f.allowancesMinor + plus, grossMinor: f.grossMinor + plus, deductionsMinor: f.deductionsMinor + minus, netMinor: f.netMinor + plus - minus };
  if (figures.netMinor < 0) return { ok: false, error: "Recovered pay is more than the month's pay." };
  return { ok: true, figures, lines: [...lines, ...extra] };
}

/** Lines are stored on the payslip as JSON. Read them back defensively; anything malformed is dropped. */
export function readLines(v: unknown): Line[] {
  if (!Array.isArray(v)) return [];
  const out: Line[] = [];
  for (const x of v) {
    if (!x || typeof x !== "object") continue;
    const o = x as Record<string, unknown>;
    if ((o.kind === "ALLOWANCE" || o.kind === "DEDUCTION") && typeof o.name === "string" && Number.isInteger(o.amountMinor) && (o.amountMinor as number) >= 0) out.push({ kind: o.kind, name: o.name, amountMinor: o.amountMinor as number });
  }
  return out;
}

// ---- Status changes ---------------------------------------------------------------------------------------

export type PayslipAction = "publish" | "pay" | "void" | "discard";
export const PAYSLIP_TARGET: Record<PayslipAction, PayslipStatus | null> = { publish: "PUBLISHED", pay: "PAID", void: "VOID", discard: null };
const FROM: Record<PayslipAction, PayslipStatus[]> = { publish: ["DRAFT"], pay: ["PUBLISHED"], void: ["PUBLISHED"], discard: ["DRAFT"] };
export const payslipReadyTitle = (period: string) => `Your payslip for ${periodLabel(period)} is ready`;
export const payslipPaidTitle = (period: string) => `Your salary for ${periodLabel(period)} has been marked as paid`;
/** No link: the payslip is no longer readable by its employee once voided. */
export const payslipVoidedTitle = (period: string) => `Your payslip for ${periodLabel(period)} was withdrawn. HR will issue a corrected one.`;

export type PayslipDecision =
  | { ok: true; to: PayslipStatus | null; note: string | null }
  | { ok: false; code: "FORBIDDEN" | "BAD_ACTION" | "WRONG_STATE" | "NEEDS_TEXT" | "ALREADY_DONE"; message: string };

/** One place that says whether an action is allowed on a payslip right now. HR head only, never on their own payslip. */
export function decidePayslip(u: SalaryViewer, p: { employeeId: string; status: string }, action: string, text: string): PayslipDecision {
  if (!mayManageSalaryOf(u, p.employeeId)) return { ok: false, code: "FORBIDDEN", message: "You cannot change this payslip." };
  if (!Object.prototype.hasOwnProperty.call(FROM, action)) return { ok: false, code: "BAD_ACTION", message: "Unknown action." };
  const a = action as PayslipAction;
  const target = PAYSLIP_TARGET[a];
  if (target && p.status === target) return { ok: false, code: "ALREADY_DONE", message: `Already ${payslipStatusLabel(target).toLowerCase()}.` };
  if (!FROM[a].includes(p.status as PayslipStatus)) return { ok: false, code: "WRONG_STATE", message: a === "void" && p.status === "PAID" ? "A paid payslip cannot be voided. Add a correction in the next month's deductions or allowances." : "That is not possible for a payslip in this state." };
  const t = clean(text);
  if (a === "pay") {
    if (t.length < MIN_PAYREF) return { ok: false, code: "NEEDS_TEXT", message: "Enter a payment reference, for example a transfer or cheque number." };
    if (t.length > MAX_PAYREF) return { ok: false, code: "NEEDS_TEXT", message: `The payment reference can be at most ${MAX_PAYREF} characters.` };
    return { ok: true, to: "PAID", note: t };
  }
  if (a === "void") {
    if (t.length < 3) return { ok: false, code: "NEEDS_TEXT", message: "Say why the payslip is being voided." };
    if (t.length > MAX_VOID_REASON) return { ok: false, code: "NEEDS_TEXT", message: `The reason can be at most ${MAX_VOID_REASON} characters.` };
    return { ok: true, to: "VOID", note: t };
  }
  return { ok: true, to: target, note: null };
}

// ---- Month summary ----------------------------------------------------------------------------------------

export type MonthSummary = { count: number; draft: number; published: number; paid: number; void: number };
/** Totals for the payslips that count (not voided). Only added when they share one currency, otherwise `netMinor` is null. */
export function summariseMonth(rows: { status: string; currency: string; netMinor: number }[]): MonthSummary & { currency: string | null; netTotal: number | null } {
  const live = rows.filter((r) => r.status !== "VOID");
  const currencies = new Set(live.map((r) => r.currency));
  const n = (s: string) => rows.filter((r) => r.status === s).length;
  const one = currencies.size === 1 ? [...currencies][0] : null;
  return {
    count: live.length, draft: n("DRAFT"), published: n("PUBLISHED"), paid: n("PAID"), void: n("VOID"),
    currency: one, netTotal: one ? live.reduce((s, r) => s + r.netMinor, 0) : null,
  };
}

/** Last twelve months, newest first, ending with the month of `todayStr`. */
export function recentPeriods(todayStr: string, n = 12): string[] {
  const out: string[] = [periodOf(todayStr)];
  while (out.length < n) out.push(previousPeriod(out[out.length - 1]));
  return out;
}
