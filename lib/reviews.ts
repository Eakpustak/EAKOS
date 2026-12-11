/**
 * Performance reviews. Pure.
 *
 * Flow: the head of Human Resources creates a cycle and opens it -> each active person gets a review with a reviewer -> the person
 * writes a self review -> the reviewer writes theirs (they see the self review once it is submitted) and shares it -> the person
 * reads it and acknowledges, optionally with a comment. Closing the cycle makes everything read-only.
 *
 * Reviewer: the head of the person's primary department; for that head (or someone with no department head), the head of
 * Management; for the head of Management, the head of Human Resources. Never the person themselves. People with no possible
 * reviewer are listed when the cycle opens and get no review.
 *
 * Who reads a review: the person (their self part always; the reviewer's part only once shared), the reviewer, and the head of
 * Human Resources (never their own review before it is shared). Administrators have no access (RULES 2.7).
 */
export const RATING_LABEL: Record<number, string> = { 1: "Below expectations", 2: "Partly meets", 3: "Meets expectations", 4: "Exceeds", 5: "Outstanding" };
export const MAX_REVIEW_TEXT = 6000;

export type PersonForReview = { id: string; primaryDeptId: string | null };
export type Heads = { byDept: Map<string, string[]>; management: string[]; hr: string[] };

export function reviewerFor(p: PersonForReview, h: Heads): string | null {
  const pick = (ids: string[] | undefined) => (ids ?? []).filter((x) => x !== p.id).sort()[0] ?? null;
  if (p.primaryDeptId) { const r = pick(h.byDept.get(p.primaryDeptId)); if (r) return r; }
  return pick(h.management) ?? pick(h.hr);
}

export type ReviewLike = { employeeId: string; reviewerId: string; selfSubmittedAt: Date | null; sharedAt: Date | null; acknowledgedAt: Date | null; managerText: string | null; managerRating: number | null };
export type Role = "employee" | "reviewer" | "hr" | null;

export function reviewRole(userId: string, isHrHead: boolean, r: ReviewLike): Role {
  if (r.employeeId === userId) return "employee";
  if (r.reviewerId === userId) return "reviewer";
  if (isHrHead) return "hr";
  return null;
}

/** What this person may see on the review. */
export function visibleParts(role: Role, r: ReviewLike): { self: boolean; manager: boolean } {
  if (role === "employee") return { self: true, manager: !!r.sharedAt };
  if (role === "reviewer" || role === "hr") return { self: !!r.selfSubmittedAt, manager: true };
  return { self: false, manager: false };
}

export type ReviewAction = "self" | "manager" | "share" | "acknowledge";
export function availableReviewActions(role: Role, r: ReviewLike, cycleStatus: string): ReviewAction[] {
  if (cycleStatus !== "OPEN") return [];
  const out: ReviewAction[] = [];
  if (role === "employee" && !r.selfSubmittedAt) out.push("self");
  if (role === "reviewer" && !r.sharedAt) { out.push("manager"); if (r.managerText && r.managerRating) out.push("share"); }
  if (role === "employee" && r.sharedAt && !r.acknowledgedAt) out.push("acknowledge");
  return out;
}

export function reviewStage(r: ReviewLike): string {
  if (r.acknowledgedAt) return "Acknowledged";
  if (r.sharedAt) return "Shared, waiting for the person";
  if (r.selfSubmittedAt) return r.managerText ? "Reviewer writing" : "Waiting for the reviewer";
  return "Waiting for the self review";
}

export function parseRating(raw: string): number | null {
  return /^[1-5]$/.test(raw.trim()) ? Number(raw.trim()) : null;
}

export function parseCycleForm(i: { name: string; periodStart: string; periodEnd: string; dueOn: string }): { ok: true; name: string; periodStart: string; periodEnd: string; dueOn: string } | { ok: false; error: string } {
  const name = i.name.trim();
  if (!name || name.length > 120) return { ok: false, error: "Give the cycle a name (up to 120 characters)." };
  const d = /^\d{4}-\d{2}-\d{2}$/;
  if (![i.periodStart, i.periodEnd, i.dueOn].every((x) => d.test(x))) return { ok: false, error: "Choose the period and the due date." };
  if (i.periodStart > i.periodEnd) return { ok: false, error: "The period ends before it starts." };
  if (i.dueOn < i.periodStart) return { ok: false, error: "The due date is before the period starts." };
  return { ok: true, name, periodStart: i.periodStart, periodEnd: i.periodEnd, dueOn: i.dueOn };
}
