/**
 * Leave balances (feature: leave types and yearly quotas). Pure: no DB, no session.
 *
 * - An Administrator or the HR head defines leave TYPES (LeavePolicy) with a yearly quota in days, or no quota (e.g. Unpaid).
 *   The table starts empty: while no active type exists, the old fixed list in lib/leave.ts is offered and nothing is limited.
 * - A balance is never stored. It is worked out on read from the quota, carry-forward, the HR head's adjustments and the person's
 *   PENDING and APPROVED requests, so returning early, shortening, cancelling or rejecting gives days back with nothing to update.
 * - A request is matched to its type by name (LeaveRequest.leaveType is a plain string), so a type's name cannot change once created.
 * - Pending requests hold their days: a new request or an approval is refused when it would take a year's balance below zero.
 * - Days are charged per calendar year: a request over New Year charges each year for its own days.
 * - Carry-forward: unused days of a year move into the next, at most `carryForwardMax`. Counted from the year the type was created.
 * - Day count (company setting): every calendar day (the old behaviour), or Monday-Friday / Monday-Saturday skipping company holidays.
 */

export type DayCount = "calendar" | "mon-fri" | "mon-sat";
export const DAY_COUNTS: DayCount[] = ["calendar", "mon-fri", "mon-sat"];
export const DAY_COUNT_LABEL: Record<DayCount, string> = {
  calendar: "Every calendar day (weekends and holidays count)",
  "mon-fri": "Working days, Monday to Friday (weekends and company holidays are not charged)",
  "mon-sat": "Working days, Monday to Saturday (Sundays and company holidays are not charged)",
};
export const DAY_COUNT_SETTING = "leave.dayCount";
export function parseDayCount(v: string | null | undefined): DayCount {
  return (DAY_COUNTS as string[]).includes(v ?? "") ? (v as DayCount) : "calendar";
}

export const MAX_TYPE_NAME = 40;
export const MAX_QUOTA = 365;
export const MAX_ADJUST = 365;
export const MAX_ADJUST_REASON = 300;
/** Requests that take days from a balance. Rejected and cancelled ones give them back. */
export const COUNTED_STATUSES = ["PENDING", "APPROVED"] as const;

const DAY = 86_400_000;
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const at = (s: string) => new Date(`${s}T00:00:00.000Z`);

/** Is this date charged? `holidays` holds YYYY-MM-DD strings of company holidays (ignored for "calendar"). */
export function isChargeable(dateStr: string, mode: DayCount, holidays: ReadonlySet<string>): boolean {
  if (mode === "calendar") return true;
  const dow = at(dateStr).getUTCDay(); // 0 = Sunday
  if (dow === 0) return false;
  if (dow === 6 && mode === "mon-fri") return false;
  return !holidays.has(dateStr);
}

/** Charged days of an inclusive date range, split by calendar year. */
export function daysByYear(start: Date, end: Date, mode: DayCount, holidays: ReadonlySet<string>): Map<number, number> {
  const out = new Map<number, number>();
  for (let t = start.getTime(); t <= end.getTime(); t += DAY) {
    const s = ymd(new Date(t));
    if (isChargeable(s, mode, holidays)) {
      const y = Number(s.slice(0, 4));
      out.set(y, (out.get(y) ?? 0) + 1);
    }
  }
  return out;
}

export function chargeableDays(start: Date, end: Date, mode: DayCount, holidays: ReadonlySet<string>): number {
  let n = 0;
  for (const v of daysByYear(start, end, mode, holidays).values()) n += v;
  return n;
}

export type PolicyLike = { id: string; name: string; annualDays: number | null; carryForwardMax: number; active: boolean; createdAt: Date };
export type LeaveRowLike = { id?: string; leaveType: string; startDate: Date; endDate: Date; status: string };
export type AdjustmentLike = { policyId: string; year: number; days: number };

export type Balance = {
  policyId: string;
  name: string;
  year: number;
  /** null = no limit for this type. */
  quota: number | null;
  carried: number;
  adjusted: number;
  /** quota + carried + adjusted, or null with no limit. */
  entitled: number | null;
  used: number;
  pending: number;
  /** entitled - used - pending, or null with no limit. Can be negative only through old data or a reduced quota. */
  available: number | null;
};

/** Balance of one type for one year. Carry-forward runs from the type's creation year, so it needs every counted row since then. */
export function balanceFor(
  p: PolicyLike, leaves: LeaveRowLike[], adjustments: AdjustmentLike[], year: number, mode: DayCount, holidays: ReadonlySet<string>,
): Balance {
  const mine = leaves.filter((l) => l.leaveType === p.name && (COUNTED_STATUSES as readonly string[]).includes(l.status));
  const usedIn = (y: number, status: string) =>
    mine.filter((l) => l.status === status).reduce((s, l) => s + (daysByYear(l.startDate, l.endDate, mode, holidays).get(y) ?? 0), 0);
  const adjIn = (y: number) => adjustments.filter((a) => a.policyId === p.id && a.year === y).reduce((s, a) => s + a.days, 0);

  let carried = 0;
  const first = p.createdAt.getUTCFullYear();
  if (p.annualDays !== null && p.carryForwardMax > 0) {
    for (let y = first; y < year; y++) {
      const left = p.annualDays + carried + adjIn(y) - usedIn(y, "APPROVED") - usedIn(y, "PENDING");
      carried = Math.min(p.carryForwardMax, Math.max(0, left));
    }
  }
  const adjusted = adjIn(year);
  const used = usedIn(year, "APPROVED");
  const pending = usedIn(year, "PENDING");
  const entitled = p.annualDays === null ? null : p.annualDays + carried + adjusted;
  return {
    policyId: p.id, name: p.name, year, quota: p.annualDays, carried, adjusted, entitled, used, pending,
    available: entitled === null ? null : entitled - used - pending,
  };
}

export function balancesFor(
  policies: PolicyLike[], leaves: LeaveRowLike[], adjustments: AdjustmentLike[], year: number, mode: DayCount, holidays: ReadonlySet<string>,
): Balance[] {
  return policies.filter((p) => p.active).map((p) => balanceFor(p, leaves, adjustments, year, mode, holidays));
}

/**
 * Would these rows overdraw a type? `leaves` must already contain the request as it would be (new, approved, or extended), counted
 * as PENDING or APPROVED. Only the years the request touches are checked, so an old overdraft elsewhere never blocks a new request.
 * Returns a message for the person, or null when it fits (or the type has no limit, or no type matches the name).
 */
export function overdraft(
  policies: PolicyLike[], leaves: LeaveRowLike[], adjustments: AdjustmentLike[], request: { leaveType: string; startDate: Date; endDate: Date },
  mode: DayCount, holidays: ReadonlySet<string>,
): string | null {
  const p = policies.find((x) => x.name === request.leaveType);
  if (!p || p.annualDays === null) return null;
  const need = daysByYear(request.startDate, request.endDate, mode, holidays);
  for (const [y, n] of need) {
    const b = balanceFor(p, leaves, adjustments, y, mode, holidays);
    if (b.available !== null && b.available < 0) {
      const left = Math.max(0, b.available + n);
      return `Not enough ${p.name} leave in ${y}: ${left} day${left === 1 ? "" : "s"} left, and this needs ${n}. Pending requests hold their days until they are decided.`;
    }
  }
  return null;
}

/** Which type names may a new request use? Active types when any exist, otherwise the legacy list. */
export function offeredTypes(policies: { name: string; active: boolean; sortOrder?: number }[], legacy: readonly string[]): string[] {
  const active = policies.filter((p) => p.active).sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name));
  return active.length ? active.map((p) => p.name) : [...legacy];
}

// ---- Forms ---------------------------------------------------------------------------------------------------------

export type PolicyInput = { name: string; annualDays: number | null; carryForwardMax: number; sortOrder: number };
export type Parsed<T> = { ok: true; value: T } | { ok: false; message: string; field: string };

function wholeNumber(raw: string, min: number, max: number): number | null {
  const s = raw.trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n >= min && n <= max ? n : null;
}

/** Create/edit form for a type. `withName` is false on edit: the name is fixed once created. Blank quota = no limit. */
export function parsePolicyForm(raw: Record<string, string>, withName: boolean): Parsed<PolicyInput> {
  const name = (raw.name ?? "").trim().replace(/\s+/g, " ");
  if (withName) {
    if (!name) return { ok: false, message: "Give the leave type a name.", field: "name" };
    if (name.length > MAX_TYPE_NAME) return { ok: false, message: `The name is too long (max ${MAX_TYPE_NAME}).`, field: "name" };
    if (!/^[\p{L}\p{N} ()'&/-]+$/u.test(name)) return { ok: false, message: "Use letters, numbers, spaces and ( ) ' & / - only.", field: "name" };
  }
  const q = (raw.annualDays ?? "").trim();
  const annualDays = q === "" ? null : wholeNumber(q, 0, MAX_QUOTA);
  if (q !== "" && annualDays === null) return { ok: false, message: `Days per year must be a whole number from 0 to ${MAX_QUOTA}, or blank for no limit.`, field: "annualDays" };
  const c = (raw.carryForwardMax ?? "").trim() || "0";
  const carryForwardMax = wholeNumber(c, 0, MAX_QUOTA);
  if (carryForwardMax === null) return { ok: false, message: `Carry forward must be a whole number from 0 to ${MAX_QUOTA}.`, field: "carryForwardMax" };
  if (annualDays === null && carryForwardMax > 0) return { ok: false, message: "A type with no limit has nothing to carry forward. Set days per year, or carry forward 0.", field: "carryForwardMax" };
  const o = (raw.sortOrder ?? "").trim() || "0";
  const sortOrder = wholeNumber(o, 0, 999);
  if (sortOrder === null) return { ok: false, message: "Order must be a whole number from 0 to 999.", field: "sortOrder" };
  return { ok: true, value: { name, annualDays, carryForwardMax, sortOrder } };
}

export type AdjustmentInput = { days: number; year: number; reason: string };

/** HR head's adjustment: a signed whole number of days (not 0), a year near today, and a reason. */
export function parseAdjustmentForm(raw: Record<string, string>, currentYear: number): Parsed<AdjustmentInput> {
  const d = (raw.days ?? "").trim();
  if (!/^[+-]?\d+$/.test(d)) return { ok: false, message: "Days must be a whole number, for example 2 or -1.", field: "days" };
  const days = Number(d);
  if (days === 0 || Math.abs(days) > MAX_ADJUST) return { ok: false, message: `Days must be from -${MAX_ADJUST} to ${MAX_ADJUST}, and not 0.`, field: "days" };
  const year = Number((raw.year ?? "").trim());
  if (!Number.isInteger(year) || year < currentYear - 1 || year > currentYear + 1) return { ok: false, message: `The year must be ${currentYear - 1}, ${currentYear} or ${currentYear + 1}.`, field: "year" };
  const reason = (raw.reason ?? "").trim();
  if (!reason) return { ok: false, message: "Give a reason. The person can read it.", field: "reason" };
  if (reason.length > MAX_ADJUST_REASON) return { ok: false, message: `The reason is too long (max ${MAX_ADJUST_REASON}).`, field: "reason" };
  return { ok: true, value: { days, year, reason } };
}

/** "12 of 15 left" / "No limit (3 used)". */
export function describeBalance(b: Balance): string {
  if (b.available === null) return `No limit · ${b.used + b.pending} used`;
  return `${b.available} of ${b.entitled} left`;
}
