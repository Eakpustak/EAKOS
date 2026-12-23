import type { Prisma } from "@prisma/client";

/**
 * General requests that need someone's approval: hiring, access, a change of scope, a discount and so on. Pure: no database, no session.
 * Leave, expenses and purchases are NOT here: they keep their own tables, rules and pages.
 *
 *  - The person who asks names one to three approvers, who decide in that order. An approver is an active department head.
 *  - Nobody approves their own request, whatever their role. The database refuses it too.
 *  - One "no" ends the request. The person who asked may withdraw it until the last decision.
 *  - Only the person who asked and the named approvers can read it. Being an administrator is not enough.
 *  - An approval records a decision. It changes nothing by itself: no access is given and no order is placed.
 *  - WHO must approve which type is a company policy that has not been decided, so nothing here enforces one.
 */
export const REQUEST_TYPES = ["HIRING", "ACCESS", "SCOPE_CHANGE", "DISCOUNT", "DEPLOYMENT", "VENDOR", "OTHER"] as const;
export type RequestType = (typeof REQUEST_TYPES)[number];
export const REQUEST_TYPE_LABEL: Record<string, string> = {
  HIRING: "Hiring", ACCESS: "Access", SCOPE_CHANGE: "Change to a project", DISCOUNT: "Discount", DEPLOYMENT: "Deployment", VENDOR: "New vendor", OTHER: "Something else",
};
export const REQUEST_STATUS_LABEL: Record<string, string> = { PENDING: "Waiting", APPROVED: "Approved", REJECTED: "Rejected", CANCELLED: "Withdrawn" };
export const STEP_STATE_LABEL: Record<string, string> = { WAITING: "Not their turn yet", OPEN: "Deciding now", APPROVED: "Approved", REJECTED: "Rejected", SKIPPED: "Not needed" };
export const MAX_APPROVERS = 3;
export const MAX_REQUEST_TITLE = 200;
export const MAX_REQUEST_TEXT = 4000;
export const MAX_REQUEST_NOTE = 1000;

export type RequestViewer = { id: string; memberships: { type: string }[] };
/** Checked when named AND when deciding: someone who no longer leads a department no longer decides. */
export const canApproveRequests = (u: { memberships: { type: string }[] }) => u.memberships.some((m) => m.type === "HEAD");
export const canDecideStep = (u: RequestViewer, s: { approverId: string; requesterId: string; state: string }) =>
  s.state === "OPEN" && s.approverId === u.id && s.requesterId !== u.id && canApproveRequests(u);

export const visibleRequestWhere = (u: { id: string }): Prisma.ApprovalRequestWhereInput => ({ OR: [{ requesterId: u.id }, { steps: { some: { approverId: u.id } } }] });
/** Requests whose current step is this person's. The same filter counts them and lists them. */
export const requestsToDecideWhere = (u: RequestViewer): Prisma.ApprovalRequestWhereInput =>
  canApproveRequests(u) ? { status: "PENDING", requesterId: { not: u.id }, steps: { some: { approverId: u.id, state: "OPEN" } } } : { id: { in: [] } };
