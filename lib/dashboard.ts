/**
 * Dashboard ("My work") rules. Pure: no database, so the visibility decisions are unit tested.
 *
 * Nothing here invents a new permission. Every widget is gated by the SAME helper the module's own
 * page uses, and the page counts with the SAME `where` that module uses, so a tile and the list it
 * links to always agree and a person never sees a number for something they cannot open.
 */
import type { Prisma } from "@prisma/client";
import { OPEN_STAGES, isSalesMember } from "./leads";
import { canViewRecords, formatMoney } from "./finance-records";
import { canViewAssets } from "./assets";
import { expenseViews } from "./expenses";
import { purchaseViews } from "./purchases";
import type { LeaveViewer } from "./leave";

export type DashboardViewer = LeaveViewer;

export type Widget = "employees" | "projects" | "leads" | "approvals" | "invoices" | "incidents";

/**
 * Company-level widgets this person may see, in display order.
 * - employees, projects: everyone (the Directory is open to every active user; projects are filtered per person).
 * - leads: Sales members (their own leads; the Sales head sees all, as on /leads).
 * - approvals: anyone who heads a department, or who must pay / order (heads only, by construction).
 * - invoices: same readers as /invoices.
 * - incidents: Technology members, same as /incidents.
 */
export function visibleWidgets(u: DashboardViewer): Widget[] {
  const out: Widget[] = ["employees", "projects"];
  if (isSalesMember(u)) out.push("leads");
  if (approvalQueues(u).length > 0) out.push("approvals");
  if (canViewRecords(u)) out.push("invoices");
  if (canViewAssets(u)) out.push("incidents");
  return out;
}

export type QueueKey = "leave" | "leave-extension" | "expense-approve" | "expense-pay" | "purchase-approve" | "purchase-order" | "request";
export type Queue = { key: QueueKey; label: string; href: string };

const heads = (u: DashboardViewer) => u.memberships.filter((m) => m.type === "HEAD").map((m) => m.departmentId);

/** Same filter as the "To decide" tab of /leave. */
export function leaveReviewWhere(u: DashboardViewer): Prisma.LeaveRequestWhereInput {
  const h = heads(u);
  if (h.length === 0) return { id: { in: [] } };
  return { approverDepartmentId: { in: h }, requesterId: { not: u.id }, status: "PENDING" };
}

/** Same approvers as `leaveReviewWhere`: waiting extensions of approved leave (UI/UX Phase 6b). */
export function leaveExtensionReviewWhere(u: DashboardViewer): Prisma.LeaveChangeWhereInput {
  const h = heads(u);
  if (h.length === 0) return { id: { in: [] } };
  return { status: "PENDING", leave: { status: "APPROVED", approverDepartmentId: { in: h }, requesterId: { not: u.id } } };
}

/** Decisions waiting on this person. Empty for people who decide nothing. */
export function approvalQueues(u: DashboardViewer): Queue[] {
  const out: Queue[] = [];
  if (heads(u).length > 0) out.push({ key: "leave", label: "Leave to decide", href: "/leave?view=review" });
  if (heads(u).length > 0) out.push({ key: "leave-extension", label: "Leave extensions to decide", href: "/approvals#leave-extension" });
  const ev = expenseViews(u).map(([v]) => v);
  if (ev.includes("review")) out.push({ key: "expense-approve", label: "Expenses to approve", href: "/expenses?view=review" });
  if (ev.includes("pay")) out.push({ key: "expense-pay", label: "Expenses to pay", href: "/expenses?view=pay" });
  const pv = purchaseViews(u).map(([v]) => v);
  if (pv.includes("review")) out.push({ key: "purchase-approve", label: "Purchases to approve", href: "/purchases?view=review" });
  if (pv.includes("order")) out.push({ key: "purchase-order", label: "Purchases to order", href: "/purchases?view=order" });
  if (heads(u).length > 0) out.push({ key: "request", label: "Requests to decide", href: "/requests?view=decide" });
  return out;
}

/** Open pipeline statuses counted as "open leads". */
export const OPEN_LEAD_STAGES = [...OPEN_STAGES];

/** Money is never added across currencies: "INR 1,200.00 · USD 40.00". Largest count first, at most `max` shown. */
export function outstandingLabel(groups: { currency: string; minor: number; count: number }[], max = 2): string {
  const rows = groups.filter((g) => g.count > 0).sort((a, b) => b.count - a.count || a.currency.localeCompare(b.currency));
  if (rows.length === 0) return "None";
  const shown = rows.slice(0, max).map((g) => formatMoney(g.minor, g.currency));
  return rows.length > max ? `${shown.join(" · ")} +${rows.length - max} more` : shown.join(" · ");
}

/** "1 high or critical incident" style note; empty string when there is nothing to flag. */
export function severeNote(n: number): string {
  return n <= 0 ? "" : n === 1 ? "1 high or critical" : `${n} high or critical`;
}
