import type { Prisma } from "@prisma/client";
import { canReassignTask, isMemberOfDepartment, type Actor, type Membership } from "./assignment";
import { isOpenTask } from "./tasks";

/**
 * People who help on a task without owning it. Pure: no database, no session.
 *
 *  - A helper may open the task, comment, attach files and log time (company decision, 2026-12-24). Nothing else: status, owner, reviewer,
 *    dates, smaller tasks and links stay with `canAccessTask`, which knows nothing of helpers. New task features are therefore closed to them
 *    unless they ask `isTaskHelper` on purpose.
 *  - Chosen by whoever may change the owner, and only from the task's department. Leaving that department ends the access at once.
 */
export const MAX_HELPERS = 10;
type Person = { id: string; memberships: Membership[] };
type HelpedTask = { departmentId: string | null; helpers: { userId: string }[] };

export const isTaskHelper = (u: Person, t: HelpedTask): boolean =>
  !!t.departmentId && isMemberOfDepartment(u, t.departmentId) && t.helpers.some((h) => h.userId === u.id);

/** The same rule as `isTaskHelper`, as a filter. */
export const helpedTaskWhere = (u: Person): Prisma.TaskWhereInput => ({ departmentId: { in: u.memberships.map((m) => m.departmentId) }, helpers: { some: { userId: u.id } } });

export const canSetHelpers = (a: Actor, t: { creatorId: string; assigneeId: string; departmentId: string | null; status: string }) =>
  !!t.departmentId && isOpenTask(t.status) && canReassignTask(a, t);

export const mayHelp = (p: Person & { status: string }, t: { assigneeId: string; departmentId: string | null }) =>
  p.status === "ACTIVE" && p.id !== t.assigneeId && !!t.departmentId && isMemberOfDepartment(p, t.departmentId);
