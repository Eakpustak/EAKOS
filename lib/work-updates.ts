import type { Prisma } from "@prisma/client";

/**
 * A short daily note: what got done, what is next, what is in the way. Pure: no database, no session.
 *
 *  - Voluntary. Nothing counts who has not written one, and nobody is reminded.
 *  - One per person and day. It can be changed until the day ends (company time), and is fixed after that.
 *  - Read by the person and by the heads of the departments they are in now: the same rule as timesheets. Administrators get nothing extra.
 *  - It changes no task. Blocking a task is still done on the task, so that its creator is told.
 */
export const MAX_UPDATE_TEXT = 1000;
export type UpdateViewer = { id: string; memberships: { departmentId: string; type: string }[] };
export const updateHeadOf = (u: UpdateViewer): string[] => u.memberships.filter((m) => m.type === "HEAD").map((m) => m.departmentId);

export function visibleUpdateWhere(u: UpdateViewer): Prisma.WorkUpdateWhereInput {
  const heads = updateHeadOf(u);
  return { OR: [{ userId: u.id }, ...(heads.length ? [{ user: { memberships: { some: { departmentId: { in: heads } } } } }] : [])] };
}
