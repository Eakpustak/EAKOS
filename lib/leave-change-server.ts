import type { Prisma } from "@prisma/client";
import { HR_SLUG } from "./leave";
import { monthsBetween, payAdjustment } from "./leave-change";
import { unpaidDaysInPeriod, periodEnd, periodStart } from "./salary";

type Tx = Prisma.TransactionClient;
const at = (s: string) => new Date(`${s}T00:00:00.000Z`);

/** Active heads of the approving department and of HR, minus the requester: the people told about a date change. */
export async function changeWatchers(tx: Tx, l: { requesterId: string; approverDepartmentId: string }): Promise<{ approvers: string[]; hr: string[] }> {
  const rows = await tx.departmentMembership.findMany({
    where: { type: "HEAD", userId: { not: l.requesterId }, user: { status: "ACTIVE" }, OR: [{ departmentId: l.approverDepartmentId }, { department: { slug: HR_SLUG } }] },
    select: { userId: true, departmentId: true },
  });
  const approvers = [...new Set(rows.filter((r) => r.departmentId === l.approverDepartmentId).map((r) => r.userId))];
  const hr = [...new Set(rows.filter((r) => r.departmentId !== l.approverDepartmentId).map((r) => r.userId))];
  return { approvers, hr };
}

/**
 * Unpaid leave only: after the end date moves from `oldEnd` to `newEnd`, find each month in between whose payslip was already issued
 * (PUBLISHED or PAID) and record what it got wrong as a PayAdjustment. The issued payslip is not touched; the next payslip carries it.
 * Adjustments already recorded for that month are counted first, so two changes in a row never pay the same days twice.
 * Months that only have a DRAFT are returned in `drafts`: HR should discard and remake those, since a draft is not issued yet.
 * Runs inside the caller's transaction, after the leave row has been updated.
 */
export async function recordPayAdjustments(
  tx: Tx, l: { id: string; requesterId: string; leaveType: string }, oldEnd: Date, newEnd: Date, leaveChangeId: string,
): Promise<{ adjusted: string[]; drafts: string[] }> {
  if (l.leaveType !== "Unpaid") return { adjusted: [], drafts: [] };
  const adjusted: string[] = [], drafts: string[] = [];
  for (const period of monthsBetween(oldEnd, newEnd)) {
    const slips = await tx.payslip.findMany({ where: { employeeId: l.requesterId, period, status: { in: ["DRAFT", "PUBLISHED", "PAID"] } }, select: { id: true, status: true, grossMinor: true, daysInMonth: true, unpaidLeaveDays: true, lopMinor: true, currency: true } });
    const issued = slips.find((s) => s.status !== "DRAFT");
    if (!issued) { if (slips.length) drafts.push(period); continue; }
    // The truth now: every approved Unpaid leave of this person in the month, with this leave's new end already saved.
    const leaves = await tx.leaveRequest.findMany({
      where: { requesterId: l.requesterId, status: "APPROVED", leaveType: "Unpaid", startDate: { lte: at(periodEnd(period)) }, endDate: { gte: at(periodStart(period)) } },
      select: { startDate: true, endDate: true },
    });
    const before = await tx.payAdjustment.aggregate({ where: { employeeId: l.requesterId, period }, _sum: { days: true, amountMinor: true } });
    // Pay owed back from EARLIER months that this payslip carried raised its gross; loss of pay was worked out without it.
    const carriedIn = await tx.payAdjustment.aggregate({ where: { appliedPayslipId: issued.id, amountMinor: { gt: 0 } }, _sum: { amountMinor: true } });
    const eff = { grossMinor: issued.grossMinor - (carriedIn._sum.amountMinor ?? 0), daysInMonth: issued.daysInMonth, unpaidLeaveDays: issued.unpaidLeaveDays - (before._sum.days ?? 0), lopMinor: issued.lopMinor - (before._sum.amountMinor ?? 0) };
    const adj = payAdjustment(eff, unpaidDaysInPeriod(leaves, period));
    if (!adj) continue;
    await tx.payAdjustment.create({ data: { employeeId: l.requesterId, leaveChangeId, period, days: adj.days, amountMinor: adj.amountMinor, currency: issued.currency } });
    adjusted.push(period);
  }
  return { adjusted, drafts };
}
