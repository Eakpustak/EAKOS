/**
 * Assignment policy: Department -> Department head -> Employees of THAT department. Pure: no database, no session, so every rule
 * is unit tested and the server actions and the picker agree on one definition.
 *
 *  - Work is assigned INSIDE a department. The assignee must belong to the department the work is filed under.
 *  - An administrator may assign into any department. Everyone else only into a department they belong to; work that must go to
 *    another department travels through a Handover, which has its own acceptance step.
 *  - A department head receives work assigned to the department (the head is the default assignee for an administrator), reviews it
 *    and sub-assigns it to employees of the department.
 *  - Work with no department is personal: it can only be assigned to yourself.
 *  - The front end only filters the list. These checks are repeated on the server and are the ones that decide.
 */

export type Membership = { departmentId: string; type: string };
export type Actor = { id: string; systemRole?: string | null; memberships: Membership[] };
export type Candidate = { id: string; status: string; memberships: Membership[] };

export const isAdminActor = (a: Pick<Actor, "systemRole">): boolean => a.systemRole === "ADMIN";
export const isMemberOfDepartment = (u: { memberships: Membership[] }, departmentId: string): boolean => u.memberships.some((m) => m.departmentId === departmentId);
export const isHeadOfDepartment = (u: { memberships: Membership[] }, departmentId: string): boolean => u.memberships.some((m) => m.departmentId === departmentId && m.type === "HEAD");
export const headDepartmentIdsOf = (u: { memberships: Membership[] }): string[] => u.memberships.filter((m) => m.type === "HEAD").map((m) => m.departmentId);

/** Departments this person may assign work into. `null` means every department (administrator). */
export function assignableDepartmentIds(a: Actor): string[] | null {
  return isAdminActor(a) ? null : a.memberships.map((m) => m.departmentId);
}

export function canAssignInto(a: Actor, departmentId: string): boolean {
  return isAdminActor(a) || isMemberOfDepartment(a, departmentId);
}

export type AssignmentCheck = { ok: true } | { ok: false; code: "NO_ASSIGNEE" | "NO_DEPARTMENT" | "DEPARTMENT_NOT_ALLOWED" | "NOT_IN_DEPARTMENT" | "PERSONAL_ONLY"; message: string };

/**
 * Can `actor` file work under `departmentId` (null = no department) and give it to `assignee`?
 * `departmentExists` comes from the database: a posted id is never trusted.
 */
export function checkAssignment(input: { actor: Actor; departmentId: string | null; departmentExists: boolean; departmentName?: string; assignee: Candidate | null }): AssignmentCheck {
  const { actor, departmentId, assignee } = input;
  if (!assignee || assignee.status !== "ACTIVE") return { ok: false, code: "NO_ASSIGNEE", message: "The chosen person is not an active user." };
  if (!departmentId) {
    if (assignee.id === actor.id) return { ok: true };
    return { ok: false, code: "PERSONAL_ONLY", message: "Choose a department to give work to someone else. Work without a department can only be assigned to yourself." };
  }
  if (!input.departmentExists) return { ok: false, code: "NO_DEPARTMENT", message: "The chosen department does not exist." };
  if (!canAssignInto(actor, departmentId)) {
    return { ok: false, code: "DEPARTMENT_NOT_ALLOWED", message: "You can only assign work inside a department you belong to. To give work to another department, send it as a handover." };
  }
  if (!isMemberOfDepartment(assignee, departmentId)) {
    return { ok: false, code: "NOT_IN_DEPARTMENT", message: `That person does not belong to ${input.departmentName ?? "the chosen department"}. Choose someone from that department.` };
  }
  return { ok: true };
}

/** The task's department when reassigning: the new owner must belong to it. */
export function checkReassignment(input: {
  actor: Actor; task: { creatorId: string; assigneeId: string; departmentId: string | null };
  departmentName?: string; assignee: Candidate | null;
}): AssignmentCheck {
  const { actor, task, assignee } = input;
  if (!canReassignTask(actor, task)) {
    return { ok: false, code: "DEPARTMENT_NOT_ALLOWED", message: "Only the person who created the task or the head of its department can change who owns it." };
  }
  if (!assignee || assignee.status !== "ACTIVE") return { ok: false, code: "NO_ASSIGNEE", message: "The chosen person is not an active user." };
  if (!task.departmentId) {
    // A personal task can only move between the two people it already involves.
    if (assignee.id === task.creatorId || assignee.id === task.assigneeId) return { ok: true };
    return { ok: false, code: "PERSONAL_ONLY", message: "This task has no department, so it can only be handed back to the person who created it." };
  }
  if (!isMemberOfDepartment(assignee, task.departmentId)) {
    return { ok: false, code: "NOT_IN_DEPARTMENT", message: `That person does not belong to ${input.departmentName ?? "the task's department"}. Choose someone from that department.` };
  }
  return { ok: true };
}

/** Creator, or head of the task's department (that is the sub-assignment step). The assignee alone cannot pass work on. */
export function canReassignTask(a: Actor, t: { creatorId: string; assigneeId: string; departmentId: string | null }): boolean {
  return t.creatorId === a.id || (!!t.departmentId && isHeadOfDepartment(a, t.departmentId));
}

// ---- Picker data ------------------------------------------------------------------------------------------

export type DirectoryPerson = { id: string; name: string; isHead: boolean };
export type DirectoryDepartment = { id: string; name: string; heads: DirectoryPerson[]; people: DirectoryPerson[] };

/** Heads first, then alphabetical: the order the picker shows. */
export function sortPeople(p: DirectoryPerson[]): DirectoryPerson[] {
  return [...p].sort((a, b) => Number(b.isHead) - Number(a.isHead) || a.name.localeCompare(b.name));
}

/**
 * The department a form should start on: the requested one if allowed, a department the actor heads (a head assigns inside their own
 * department), their primary one, else the first available.
 */
export function defaultDepartmentId(a: Actor, available: { id: string }[], requested?: string, primaryId?: string): string {
  const ids = new Set(available.map((d) => d.id));
  if (requested && ids.has(requested)) return requested;
  const headOf = headDepartmentIdsOf(a).find((id) => ids.has(id));
  if (headOf) return headOf;
  if (primaryId && ids.has(primaryId)) return primaryId;
  return available[0]?.id ?? "";
}

/**
 * Who is selected first. A department head assigning works down to their team starts on themselves only when nobody else exists;
 * an administrator or colleague assigning INTO a department starts on that department's head, who then sub-assigns.
 */
export function defaultAssigneeId(a: Actor, dep: DirectoryDepartment | undefined, requested?: string): string {
  if (!dep) return a.id;
  if (requested && dep.people.some((p) => p.id === requested)) return requested;
  if (isHeadOfDepartment(a, dep.id)) return dep.people.find((p) => p.id === a.id)?.id ?? dep.people[0]?.id ?? a.id;
  if (!isAdminActor(a) && isMemberOfDepartment(a, dep.id)) return a.id;
  return dep.heads[0]?.id ?? dep.people[0]?.id ?? a.id;
}
