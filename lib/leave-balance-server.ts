import type { Prisma, PrismaClient } from "@prisma/client";
import { db } from "./db";
import { occurrencesInRange } from "./holiday-calendar";
import { LEAVE_TYPES } from "./leave";
import {
  COUNTED_STATUSES, DAY_COUNT_SETTING, balancesFor, offeredTypes, overdraft, parseDayCount, type Balance, type DayCount, type LeaveRowLike, type PolicyLike,
} from "./leave-balance";

type Client = Prisma.TransactionClient | PrismaClient;

/** Every type (active and archived), oldest first. */
export async function loadPolicies(c: Client = db) {
  return c.leavePolicy.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
}

export async function loadDayCount(c: Client = db): Promise<DayCount> {
  const row = await c.appSetting.findUnique({ where: { key: DAY_COUNT_SETTING } });
  return parseDayCount(row?.value);
}

/** Leave type names a new request may use. */
export async function loadOfferedTypes(c: Client = db): Promise<string[]> {
  return offeredTypes(await c.leavePolicy.findMany({ where: { active: true }, select: { name: true, active: true, sortOrder: true } }), LEAVE_TYPES);
}

/** Company holiday dates (YYYY-MM-DD) from `fromYear` to `toYear`, recurring ones expanded. Empty for calendar counting. */
export async function loadHolidaySet(fromYear: number, toYear: number, mode: DayCount, c: Client = db): Promise<Set<string>> {
  if (mode === "calendar") return new Set();
  const from = new Date(`${fromYear}-01-01T00:00:00.000Z`), to = new Date(`${toYear}-12-31T00:00:00.000Z`);
  const rows = await c.holiday.findMany({ where: { OR: [{ date: { gte: from, lte: to } }, { recurring: true, date: { lte: to } }] } });
  return new Set(occurrencesInRange(rows, `${fromYear}-01-01`, `${toYear}-12-31`).map((o) => o.date));
}

const firstYear = (policies: PolicyLike[], year: number) => Math.min(year, ...policies.map((p) => p.createdAt.getUTCFullYear()));

/** Counted requests of these people from `from` on, for balances. */
async function countedLeaves(userIds: string[], from: number, to: number, c: Client) {
  return c.leaveRequest.findMany({
    where: {
      requesterId: { in: userIds }, status: { in: [...COUNTED_STATUSES] },
      endDate: { gte: new Date(`${from}-01-01T00:00:00.000Z`) }, startDate: { lte: new Date(`${to}-12-31T00:00:00.000Z`) },
    },
    select: { id: true, requesterId: true, leaveType: true, startDate: true, endDate: true, status: true },
  });
}

/** Balances of active types for several people in one year (HR overview). Map key: user id. */
export async function balancesForUsers(userIds: string[], year: number, c: Client = db): Promise<{ policies: PolicyLike[]; byUser: Map<string, Balance[]>; mode: DayCount }> {
  const [policies, mode] = await Promise.all([c.leavePolicy.findMany({ where: { active: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }), loadDayCount(c)]);
  const byUser = new Map<string, Balance[]>();
  if (!policies.length || !userIds.length) return { policies, byUser, mode };
  const from = firstYear(policies, year);
  const [leaves, adjustments, holidays] = await Promise.all([
    countedLeaves(userIds, from, year, c),
    c.leaveBalanceAdjustment.findMany({ where: { userId: { in: userIds }, year: { gte: from, lte: year } }, select: { userId: true, policyId: true, year: true, days: true } }),
    loadHolidaySet(from, year, mode, c),
  ]);
  for (const id of userIds) {
    byUser.set(id, balancesFor(policies, leaves.filter((l) => l.requesterId === id), adjustments.filter((a) => a.userId === id), year, mode, holidays));
  }
  return { policies, byUser, mode };
}

export async function balancesForUser(userId: string, year: number, c: Client = db): Promise<Balance[]> {
  return (await balancesForUsers([userId], year, c)).byUser.get(userId) ?? [];
}

/**
 * Inside a transaction: would `request` overdraw the person's balance? `replaceId` is the stored request it stands for (an approval or
 * an extension of an existing request), so that row is counted once, as given. Takes a per-person advisory lock first, so two requests
 * sent at the same moment cannot both spend the last days. Returns a message for the person, or null.
 */
export async function checkBalance(
  tx: Prisma.TransactionClient, userId: string, request: LeaveRowLike, replaceId: string | null,
): Promise<string | null> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`leave-balance:${userId}`}))`;
  const policy = await tx.leavePolicy.findUnique({ where: { name: request.leaveType } });
  if (!policy || policy.annualDays === null) return null;
  const mode = await loadDayCount(tx);
  const lastYear = request.endDate.getUTCFullYear();
  const from = firstYear([policy], request.startDate.getUTCFullYear());
  const [stored, adjustments, holidays] = await Promise.all([
    countedLeaves([userId], from, lastYear, tx),
    tx.leaveBalanceAdjustment.findMany({ where: { userId, policyId: policy.id, year: { gte: from, lte: lastYear } }, select: { policyId: true, year: true, days: true } }),
    loadHolidaySet(from, lastYear, mode, tx),
  ]);
  const leaves: LeaveRowLike[] = [...stored.filter((l) => l.id !== replaceId), request];
  return overdraft([policy], leaves, adjustments, request, mode, holidays);
}
