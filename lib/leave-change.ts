import { MAX_DAYS, MAX_REASON, leaveDays, type LeaveViewer } from "./leave";
import { daysInPeriod, lossOfPay, periodEnd, periodStart } from "./salary";

/**
 * UI/UX Phase 6b (docs/UI-UX-AUDIT.md §8.1): changing the end date of APPROVED leave. Pure: no DB, no session, `today` is passed in.
 *
 * Decided with the product owner (2026-11-30):
 *  - RETURN_EARLY: leave in progress. The requester picks the day they are back, from tomorrow up to the current end date. Applied at
 *    once (it only gives days back); the approvers and HR are told.
 *  - SHORTEN: leave not started yet. A new last day before the current one. Applied at once, approvers and HR told.
 *  - EXTEND: leave not ended. A later last day with a reason. It waits for a head of the SAME department that approved the leave
 *    (the original approver department), in the approvals queue. The leave keeps its approved dates until then.
 *  - Unpaid leave that changes inside a month whose payslip was already issued: the payslip is never rewritten. The difference is
 *    carried to the next payslip as one line (`payAdjustment`).
 *
 * Only the requester asks; only a head of the approving department decides, never on their own leave (same rule as the leave itself).
 */

export type ChangeKind = "RETURN_EARLY" | "SHORTEN" | "EXTEND";
export const CHANGE_KIND_LABEL: Record<ChangeKind, string> = { RETURN_EARLY: "Returned early", SHORTEN: "Shortened", EXTEND: "Extension" };
export const CHANGE_STATUS_LABEL: Record<string, string> = { PENDING: "Waiting for a decision", APPLIED: "Applied", APPROVED: "Approved", REJECTED: "Rejected" };

const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const at = (s: string) => new Date(`${s}T00:00:00.000Z`);
export const addDaysStr = (s: string, n: number) => iso(new Date(at(s).getTime() + n * DAY));
const isDateStr = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(at(s).getTime()) && iso(at(s)) === s;

type Leave = { requesterId: string; approverDepartmentId: string; status: string; startDate: Date; endDate: Date };

/** Where approved leave stands today. Only APPROVED leave has a phase. */
export function leavePhase(l: Pick<Leave, "status" | "startDate" | "endDate">, today: string): "upcoming" | "in_progress" | "ended" | null {
  if (l.status !== "APPROVED") return null;
  if (iso(l.endDate) < today) return "ended";
  return iso(l.startDate) <= today ? "in_progress" : "upcoming";
}

/** The date ranges the requester may pick from for each change, or null when that change is not open to them right now. */
export type ChangeOptions = {
  returnEarly: { min: string; max: string } | null;
  shorten: { min: string; max: string } | null;
  extend: { min: string; max: string } | null;
  /** Why nothing is offered, when nothing is. */
  blocked: string | null;
};

export function changeOptions(u: { id: string }, l: Leave, today: string, hasPending: boolean): ChangeOptions {
  const none = (blocked: string | null): ChangeOptions => ({ returnEarly: null, shorten: null, extend: null, blocked });
  if (l.requesterId !== u.id) return none(null);
  const phase = leavePhase(l, today);
  if (!phase || phase === "ended") return none(null);
  if (hasPending) return none("An extension is waiting for a decision. You can change the dates again once it is decided or you withdraw it.");
  const start = iso(l.startDate), end = iso(l.endDate);
  const tomorrow = addDaysStr(today, 1);
  return {
    // Back on any day from tomorrow to the current last day (which makes the day before it the new last day).
    returnEarly: phase === "in_progress" && tomorrow <= end ? { min: tomorrow, max: end } : null,
    shorten: phase === "upcoming" && start < end ? { min: start, max: addDaysStr(end, -1) } : null,
    // Up to the longest single leave (MAX_DAYS from the start). Already at the limit: no extension.
    extend: addDaysStr(start, MAX_DAYS - 1) > end ? { min: addDaysStr(end, 1), max: addDaysStr(start, MAX_DAYS - 1) } : null,
    blocked: null,
  };
}

export type ChangeDecision =
  | { ok: true; kind: ChangeKind; toEnd: Date; status: "APPLIED" | "PENDING"; reason: string | null }
  | { ok: false; code: "FORBIDDEN" | "INVALID_STATE" | "BAD_DATE" | "REASON_REQUIRED" | "PENDING_EXISTS"; message: string };

/**
 * The requester asks for a change. `date` is the RETURN day for RETURN_EARLY (back at work that day) and the new LAST day of leave for
 * SHORTEN and EXTEND. Overlap with the requester's other leave is checked by the caller against stored rows.
 */
export function decideLeaveChange(u: { id: string }, l: Leave, kind: string, date: string, reason: string | null | undefined, today: string, hasPending: boolean): ChangeDecision {
  if (l.requesterId !== u.id) return { ok: false, code: "FORBIDDEN", message: "Only the person on leave can change its dates." };
  const phase = leavePhase(l, today);
  if (!phase) return { ok: false, code: "INVALID_STATE", message: "Only approved leave can be changed this way. A pending request can be cancelled and sent again." };
  if (phase === "ended") return { ok: false, code: "INVALID_STATE", message: "This leave has ended. It can no longer be changed." };
  if (hasPending) return { ok: false, code: "PENDING_EXISTS", message: "An extension is already waiting for a decision." };
  if (!isDateStr(date)) return { ok: false, code: "BAD_DATE", message: "Choose a valid date." };
  const opts = changeOptions(u, l, today, false);
  const text = (reason ?? "").trim();
  if (text.length > MAX_REASON) return { ok: false, code: "REASON_REQUIRED", message: `Keep the note to ${MAX_REASON} characters.` };

  if (kind === "RETURN_EARLY") {
    const r = opts.returnEarly;
    if (!r) return { ok: false, code: "INVALID_STATE", message: phase === "upcoming" ? "This leave has not started. Shorten it instead." : "You are already due back tomorrow." };
    if (date < r.min || date > r.max) return { ok: false, code: "BAD_DATE", message: `Choose a day from ${r.min} to ${r.max}.` };
    return { ok: true, kind: "RETURN_EARLY", toEnd: at(addDaysStr(date, -1)), status: "APPLIED", reason: text || null };
  }
  if (kind === "SHORTEN") {
    const r = opts.shorten;
    if (!r) return { ok: false, code: "INVALID_STATE", message: phase === "in_progress" ? "This leave has started. Use Return early instead." : "A one-day leave cannot be shortened. Cancel it instead." };
    if (date < r.min || date > r.max) return { ok: false, code: "BAD_DATE", message: `Choose a last day from ${r.min} to ${r.max}.` };
    return { ok: true, kind: "SHORTEN", toEnd: at(date), status: "APPLIED", reason: text || null };
  }
  if (kind === "EXTEND") {
    const r = opts.extend;
    if (!r) return { ok: false, code: "INVALID_STATE", message: `This leave already covers the longest single leave (${MAX_DAYS} days).` };
    if (date <= iso(l.endDate)) return { ok: false, code: "BAD_DATE", message: "Choose a last day after the current one." };
    if (date > r.max) return { ok: false, code: "BAD_DATE", message: `A single leave can cover at most ${MAX_DAYS} days, so the latest last day is ${r.max}.` };
    if (!text) return { ok: false, code: "REASON_REQUIRED", message: "Say why you need more days." };
    return { ok: true, kind: "EXTEND", toEnd: at(date), status: "PENDING", reason: text };
  }
  return { ok: false, code: "INVALID_STATE", message: "That change is not valid." };
}

export type ExtensionDecision =
  | { ok: true; to: "APPROVED" | "REJECTED"; note: string | null }
  | { ok: false; code: "FORBIDDEN" | "INVALID_STATE" | "STALE" | "NOTE_REQUIRED" | "ALREADY_DONE"; message: string };

/** A head of the approving department decides an extension. The leave must still end where it did when the extension was asked. */
export function decideExtension(
  u: LeaveViewer, l: Leave, c: { status: string; fromEnd: Date }, action: string, note: string | null | undefined,
): ExtensionDecision {
  const approver = l.requesterId !== u.id && u.memberships.some((m) => m.type === "HEAD" && m.departmentId === l.approverDepartmentId);
  if (!approver) return { ok: false, code: "FORBIDDEN", message: "Only a head of the approving department can decide this, and never on their own leave." };
  if (action !== "approve" && action !== "reject") return { ok: false, code: "INVALID_STATE", message: "That action is not valid." };
  if (c.status === (action === "approve" ? "APPROVED" : "REJECTED")) return { ok: false, code: "ALREADY_DONE", message: `This extension is already ${action === "approve" ? "approved" : "rejected"}.` };
  if (c.status !== "PENDING") return { ok: false, code: "INVALID_STATE", message: "This extension has already been decided." };
  if (l.status !== "APPROVED") return { ok: false, code: "STALE", message: "The leave is no longer approved, so the extension cannot be applied." };
  if (l.endDate.getTime() !== c.fromEnd.getTime()) return { ok: false, code: "STALE", message: "The leave dates changed after the extension was asked. Ask for it again." };
  const text = (note ?? "").trim();
  if (action === "reject" && !text) return { ok: false, code: "NOTE_REQUIRED", message: "Give a reason for rejecting." };
  if (text.length > MAX_REASON) return { ok: false, code: "NOTE_REQUIRED", message: `Text is too long (max ${MAX_REASON}).` };
  return { ok: true, to: action === "approve" ? "APPROVED" : "REJECTED", note: text || null };
}

/**
 * The requester takes back an extension nobody has decided yet. Stored as REJECTED with the requester as the decider, the same way
 * cancelling the leave closes a waiting extension, so no new status is needed. The leave keeps its dates.
 */
export function decideWithdrawExtension(
  u: { id: string }, l: Pick<Leave, "requesterId">, c: { status: string; kind: string; decidedById: string | null },
): { ok: true } | { ok: false; code: "FORBIDDEN" | "INVALID_STATE" | "ALREADY_DONE"; message: string } {
  if (l.requesterId !== u.id) return { ok: false, code: "FORBIDDEN", message: "Only the person on leave can withdraw this extension." };
  if (isWithdrawn(l, c)) return { ok: false, code: "ALREADY_DONE", message: "This extension is already withdrawn." };
  if (c.kind !== "EXTEND" || c.status !== "PENDING") return { ok: false, code: "INVALID_STATE", message: "This extension has already been decided." };
  return { ok: true };
}

/** The database refuses a REJECTED change without a note (CHECK LeaveChange_reject_chk), so a withdrawal always stores this one. */
export const WITHDRAWN_NOTE = "Withdrawn by the requester.";

/** Nobody can reject their own extension, so a REJECTED one closed by the requester was withdrawn. */
export const isWithdrawn = (l: Pick<Leave, "requesterId">, c: { status: string; decidedById: string | null }) =>
  c.status === "REJECTED" && c.decidedById === l.requesterId;

/** "You'll use 3 of 5 days; 2 days return to you." for returning on `returnOn` (the first day back). */
export function returnPreview(l: Pick<Leave, "startDate" | "endDate">, returnOn: string): string {
  const total = leaveDays(l.startDate, l.endDate);
  const used = Math.max(0, Math.min(total, leaveDays(l.startDate, at(returnOn)) - 1));
  const back = total - used;
  return `You'll use ${used} of ${total} ${total === 1 ? "day" : "days"}; ${back} ${back === 1 ? "day returns" : "days return"} to you.`;
}

/** "On leave until 12 Dec · Back on 13 Dec". */
export function onLeaveBanner(l: Pick<Leave, "endDate">, fmt: (d: Date) => string): string {
  return `On leave until ${fmt(l.endDate)} · Back on ${fmt(new Date(l.endDate.getTime() + DAY))}`;
}

// ---- Pay -------------------------------------------------------------------------------------------------------------------------

/** Every month (YYYY-MM) touched by the inclusive range between two dates, in order. */
export function monthsBetween(a: Date, b: Date): string[] {
  const [lo, hi] = a <= b ? [a, b] : [b, a];
  const out: string[] = [];
  let y = lo.getUTCFullYear(), m = lo.getUTCMonth() + 1;
  const endKey = hi.getUTCFullYear() * 12 + hi.getUTCMonth();
  while (y * 12 + (m - 1) <= endKey) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}

/** The days of `p` covered by an inclusive date range. */
export function rangeInPeriod(start: Date, end: Date, p: string): { from: Date; to: Date } | null {
  const from = Math.max(start.getTime(), at(periodStart(p)).getTime());
  const to = Math.min(end.getTime(), at(periodEnd(p)).getTime());
  return from <= to ? { from: new Date(from), to: new Date(to) } : null;
}

/**
 * What an already-issued payslip owes (or over-paid) once the person's unpaid days in that month are `newUnpaidDays`.
 * Positive = pay owed back to the person; negative = pay to recover. Null when nothing changes. Uses the payslip's own snapshot
 * (gross and days in month), so a later salary revision never changes what was owed for that month.
 */
export function payAdjustment(issued: { grossMinor: number; daysInMonth: number; unpaidLeaveDays: number; lopMinor: number }, newUnpaidDays: number): { days: number; amountMinor: number } | null {
  const dim = issued.daysInMonth;
  const nu = Math.max(0, Math.min(dim, newUnpaidDays));
  const days = issued.unpaidLeaveDays - nu;
  if (days === 0) return null;
  const amountMinor = issued.lopMinor - lossOfPay(issued.grossMinor, nu, dim);
  return amountMinor === 0 ? null : { days, amountMinor };
}

/** The payslip line that carries an adjustment, e.g. "Unpaid leave returned (November 2026, 2 days)". */
export function adjustmentLineName(a: { period: string; days: number }, label: (p: string) => string): string {
  const n = Math.abs(a.days);
  return `${a.days > 0 ? "Unpaid leave returned" : "Unpaid leave added"} (${label(a.period)}, ${n} ${n === 1 ? "day" : "days"})`;
}

export { daysInPeriod };

/** Notification titles stay generic: no dates, type or reason (leave can be sensitive). */
export const CHANGE_NOTIFY = {
  applied: "A colleague changed the dates of their approved leave",
  extensionAsked: "A leave extension needs your decision",
  extensionWithdrawn: "A leave extension request was withdrawn",
  extensionApproved: "Your leave extension was approved",
  extensionRejected: "Your leave extension was rejected",
  extensionDecidedHr: "A leave extension was decided",
  payAdjusted: "Unpaid leave changed in a month whose payslip was already issued",
} as const;
