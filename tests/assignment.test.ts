import test from "node:test";
import assert from "node:assert/strict";
import {
  assignableDepartmentIds, canAssignInto, canReassignTask, checkAssignment, checkReassignment, defaultAssigneeId, defaultDepartmentId, sortPeople,
  type Actor, type Candidate, type DirectoryDepartment,
} from "../lib/assignment";

const admin: Actor = { id: "admin", systemRole: "ADMIN", memberships: [] };
const engHead: Actor = { id: "eh", systemRole: "USER", memberships: [{ departmentId: "eng", type: "HEAD" }] };
const engDev: Actor = { id: "ed", systemRole: "USER", memberships: [{ departmentId: "eng", type: "MEMBER" }] };
const person = (id: string, ...deps: string[]): Candidate => ({ id, status: "ACTIVE", memberships: deps.map((d) => ({ departmentId: d, type: "MEMBER" })) });
const base = { departmentExists: true, departmentName: "Engineering" };

test("an employee of another department is never a valid assignee", () => {
  const r = checkAssignment({ ...base, actor: admin, departmentId: "eng", assignee: person("s1", "sales") });
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.code, "NOT_IN_DEPARTMENT");
});

test("the department head and its employees are valid assignees", () => {
  assert.equal(checkAssignment({ ...base, actor: admin, departmentId: "eng", assignee: person("eh", "eng") }).ok, true);
  assert.equal(checkAssignment({ ...base, actor: engHead, departmentId: "eng", assignee: person("ed", "eng") }).ok, true);
});

test("someone in two departments is valid for either", () => {
  assert.equal(checkAssignment({ ...base, actor: admin, departmentId: "eng", assignee: person("x", "sales", "eng") }).ok, true);
});

test("the administrator may assign into any department, others only into their own", () => {
  assert.equal(canAssignInto(admin, "sales"), true);
  assert.equal(canAssignInto(engDev, "eng"), true);
  assert.equal(canAssignInto(engDev, "sales"), false);
  const r = checkAssignment({ ...base, actor: engDev, departmentId: "sales", assignee: person("s1", "sales") });
  assert.equal(!r.ok && r.code, "DEPARTMENT_NOT_ALLOWED");
  assert.equal(assignableDepartmentIds(admin), null);
  assert.deepEqual(assignableDepartmentIds(engDev), ["eng"]);
});

test("a department that does not exist, or an inactive or missing person, is refused", () => {
  assert.equal(!checkAssignment({ ...base, departmentExists: false, actor: admin, departmentId: "ghost", assignee: person("a", "ghost") }).ok, true);
  assert.equal(!checkAssignment({ ...base, actor: admin, departmentId: "eng", assignee: { ...person("a", "eng"), status: "DISABLED" } }).ok, true);
  assert.equal(!checkAssignment({ ...base, actor: admin, departmentId: "eng", assignee: null }).ok, true);
});

test("work without a department can only be assigned to yourself", () => {
  assert.equal(checkAssignment({ ...base, actor: engDev, departmentId: null, assignee: person("ed") }).ok, true);
  const r = checkAssignment({ ...base, actor: engDev, departmentId: null, assignee: person("someone", "eng") });
  assert.equal(!r.ok && r.code, "PERSONAL_ONLY");
});

test("reassigning: only the creator or the department head, and only inside the task's department", () => {
  const task = { creatorId: "admin", assigneeId: "eh", departmentId: "eng" };
  assert.equal(canReassignTask(engHead, task), true, "the head sub-assigns");
  assert.equal(canReassignTask(admin, task), true, "the creator");
  assert.equal(canReassignTask(engDev, task), false, "an employee cannot pass work on");
  assert.equal(canReassignTask({ id: "sh", systemRole: "USER", memberships: [{ departmentId: "sales", type: "HEAD" }] }, task), false, "another department's head");
  assert.equal(checkReassignment({ actor: engHead, task, departmentName: "Engineering", assignee: person("ed", "eng") }).ok, true);
  const out = checkReassignment({ actor: engHead, task, departmentName: "Engineering", assignee: person("s1", "sales") });
  assert.equal(!out.ok && out.code, "NOT_IN_DEPARTMENT");
  const nope = checkReassignment({ actor: engDev, task, assignee: person("ed", "eng") });
  assert.equal(nope.ok, false);
});

test("a task without a department can only go back to the two people it already involves", () => {
  const task = { creatorId: "ed", assigneeId: "ed", departmentId: null };
  assert.equal(checkReassignment({ actor: engDev, task, assignee: person("ed", "eng") }).ok, true);
  assert.equal(checkReassignment({ actor: engDev, task, assignee: person("other", "eng") }).ok, false);
});

const dep = (id: string, heads: string[], people: string[]): DirectoryDepartment => {
  const ppl = sortPeople(people.map((p) => ({ id: p, name: p, isHead: heads.includes(p) })));
  return { id, name: id, people: ppl, heads: ppl.filter((p) => p.isHead) };
};

test("heads come first in the picker", () => {
  assert.deepEqual(dep("eng", ["zed"], ["amy", "zed", "bob"]).people.map((p) => p.id), ["zed", "amy", "bob"]);
});

test("defaults: an administrator starts on the head, a member on themselves, a head on their own department", () => {
  const eng = dep("eng", ["eh"], ["eh", "ed", "ee"]);
  assert.equal(defaultAssigneeId(admin, eng), "eh");
  assert.equal(defaultAssigneeId(engDev, eng), "ed");
  assert.equal(defaultAssigneeId(engHead, eng), "eh");
  assert.equal(defaultAssigneeId(admin, eng, "ee"), "ee", "a requested person in the department wins");
  assert.equal(defaultAssigneeId(admin, eng, "nobody-here"), "eh", "a requested person outside the department is ignored");
  assert.equal(defaultDepartmentId(engHead, [{ id: "sales" }, { id: "eng" }]), "eng", "a head starts in the department they head");
  assert.equal(defaultDepartmentId(admin, [{ id: "a" }, { id: "b" }], "b"), "b");
  assert.equal(defaultDepartmentId(admin, [{ id: "a" }], "zzz"), "a");
});
