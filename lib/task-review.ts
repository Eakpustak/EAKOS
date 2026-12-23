import { canReassignTask, isHeadOfDepartment, type Actor, type Membership } from "./assignment";

/**
 * Checking a task before it is done. Pure: no database, no session.
 *
 *  - Optional: a task has a reviewer only if someone chose one. Without one it is finished as before.
 *  - A reviewer is someone who can already open the task: its creator or a head of its department. Choosing one gives nobody new access.
 *  - Nobody reviews their own work. The service refuses it, and so does a CHECK constraint in the database.
 *  - With a reviewer, "Done" is reached only through the review.
 */
export type ReviewTask = { creatorId: string; assigneeId: string; departmentId: string | null; reviewerId: string | null; status: string };
type Person = { id: string; memberships: Membership[] };

export const REVIEW_NOTE_MIN = 3;
export const REVIEW_NOTE_MAX = 2000;
const WORKING = ["TODO", "IN_PROGRESS", "BLOCKED"];
export const canSetReviewer = (a: Actor, t: ReviewTask) => canReassignTask(a, t) && (WORKING.includes(t.status) || t.status === "IN_REVIEW");

export const mayBeReviewer = (p: Person & { status: string }, t: Pick<ReviewTask, "creatorId" | "assigneeId" | "departmentId">) =>
  p.status === "ACTIVE" && p.id !== t.assigneeId && (p.id === t.creatorId || (!!t.departmentId && isHeadOfDepartment(p, t.departmentId)));

export const canSendForReview = (userId: string, t: ReviewTask) => t.assigneeId === userId && !!t.reviewerId && WORKING.includes(t.status);

/** The chosen reviewer, or a head of the department when the reviewer is away. Never the owner. */
export const canDecideReview = (p: Person, t: ReviewTask) =>
  t.status === "IN_REVIEW" && p.id !== t.assigneeId && (p.id === t.reviewerId || (!!t.departmentId && isHeadOfDepartment(p, t.departmentId)));

/** Statuses someone can pick by hand. "In review" and, when there is a reviewer, "Done" are reached through the review. */
export const pickableStatuses = <S extends string>(all: readonly S[], t: Pick<ReviewTask, "reviewerId" | "status">): S[] =>
  all.filter((s) => s === t.status || (s !== "IN_REVIEW" && !(s === "DONE" && t.reviewerId)));

/** What the owner last said they finished, or what the reviewer last asked for: newest first in, newest out. */
export function latestReviewNote(events: { type: string; detail: unknown }[], type: "review_requested" | "review_changes"): string | null {
  const d = events.find((e) => e.type === type)?.detail;
  const note = d && typeof d === "object" ? (d as Record<string, unknown>).note : null;
  return typeof note === "string" && note ? note : null;
}
