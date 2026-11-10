import { db } from "./db";
import {
  assignableDepartmentIds, checkAssignment, checkReassignment, sortPeople,
  type Actor, type AssignmentCheck, type DirectoryDepartment,
} from "./assignment";

/** Active people of every department the actor may assign into, grouped by department, heads first. One query. */
export async function loadAssignmentDirectory(actor: Actor): Promise<DirectoryDepartment[]> {
  const ids = assignableDepartmentIds(actor);
  const rows = await db.department.findMany({
    where: ids ? { id: { in: ids } } : {},
    orderBy: { name: "asc" },
    select: {
      id: true, name: true,
      memberships: { where: { user: { status: "ACTIVE" } }, select: { type: true, user: { select: { id: true, displayName: true } } } },
    },
  });
  return rows.map((d) => {
    const people = sortPeople(d.memberships.map((m) => ({ id: m.user.id, name: m.user.displayName, isHead: m.type === "HEAD" })));
    return { id: d.id, name: d.name, people, heads: people.filter((p) => p.isHead) };
  });
}

async function candidate(userId: string) {
  if (!userId) return null;
  return db.user.findUnique({ where: { id: userId }, select: { id: true, status: true, memberships: { select: { departmentId: true, type: true } } } });
}

/** The server-side decision. Reads the department and the assignee from the database, then applies the pure policy. */
export async function verifyAssignment(actor: Actor, departmentId: string | null, assigneeId: string): Promise<AssignmentCheck & { assignee?: { id: string; displayName: string } }> {
  const [dept, person] = await Promise.all([
    departmentId ? db.department.findUnique({ where: { id: departmentId }, select: { id: true, name: true } }) : Promise.resolve(null),
    assigneeId ? db.user.findUnique({ where: { id: assigneeId }, select: { id: true, displayName: true, status: true, memberships: { select: { departmentId: true, type: true } } } }) : Promise.resolve(null),
  ]);
  const res = checkAssignment({ actor, departmentId, departmentExists: !!dept, departmentName: dept?.name, assignee: person });
  return res.ok && person ? { ...res, assignee: { id: person.id, displayName: person.displayName } } : res;
}

export async function verifyReassignment(
  actor: Actor, task: { creatorId: string; assigneeId: string; departmentId: string | null }, assigneeId: string,
): Promise<AssignmentCheck> {
  const [dept, person] = await Promise.all([
    task.departmentId ? db.department.findUnique({ where: { id: task.departmentId }, select: { name: true } }) : Promise.resolve(null),
    candidate(assigneeId),
  ]);
  return checkReassignment({ actor, task, departmentName: dept?.name, assignee: person });
}
