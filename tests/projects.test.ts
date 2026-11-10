import { test } from "node:test";
import assert from "node:assert/strict";
import {
  acceptsMaintenanceWork, canAccessProject, canAddTask, canChangeMembers, canCreateFromHandover, canManageProject, decideProjectStatus,
  isProjectOpen, milestoneOverdue, milestoneProgress, nextProjectStatuses, progressPoint, projectEventText, projectStatusLabel,
  projectView, visibleProjectWhere,
} from "../lib/projects";

const mem = (dep: string, type = "MEMBER") => ({ departmentId: dep, type });
const owner = { id: "o", memberships: [mem("tech")] };
const member = { id: "m", memberships: [mem("tech")] };
const creator = { id: "c", memberships: [mem("tech")] };
const stranger = { id: "s", memberships: [mem("tech")] };
const techHead = { id: "th", memberships: [mem("tech", "HEAD")] };
const salesHead = { id: "sh", memberships: [mem("sales", "HEAD")] };
const p = (status = "ACTIVE") => ({ ownerId: "o", createdById: "c", departmentId: "tech", status, members: [{ userId: "m" }] });

test("owner, member, creator and department head can read; a plain department colleague cannot (RULES 2.7)", () => {
  for (const u of [owner, member, creator, techHead]) assert.equal(canAccessProject(u, p()), true, u.id);
  assert.equal(canAccessProject(stranger, p()), false);
  assert.equal(canAccessProject(salesHead, p()), false, "another department's head");
  assert.equal(canAccessProject({ id: "m", memberships: [] }, { ...p(), members: [] }), false);
});

test("only owner and department head manage; members and creators do not", () => {
  assert.equal(canManageProject(owner, p()), true);
  assert.equal(canManageProject(techHead, p()), true);
  for (const u of [member, creator, stranger, salesHead]) assert.equal(canManageProject(u, p()), false, u.id);
});

test("visibleProjectWhere mirrors the access rule", () => {
  const w = visibleProjectWhere(techHead).OR!;
  assert.equal(w.length, 4);
  assert.equal(visibleProjectWhere(stranger).OR!.length, 3);
});

test("project from a handover: receiver only, ACCEPTED only, once", () => {
  const h = { receiverId: "o", status: "ACCEPTED" };
  assert.equal(canCreateFromHandover(owner, h, false).ok, true);
  assert.equal(canCreateFromHandover(owner, h, true).ok, false);
  assert.equal(canCreateFromHandover(owner, { ...h, status: "PENDING" }, false).ok, false);
  for (const s of ["REJECTED", "CANCELLED", "COMPLETED", "CLARIFICATION_REQUESTED"]) assert.equal(canCreateFromHandover(owner, { ...h, status: s }, false).ok, false, s);
  assert.equal(canCreateFromHandover({ id: "sender" }, h, false).ok, false, "sender cannot start the receiver's project");
  assert.equal(canCreateFromHandover(techHead, h, false).ok, false, "even the head, unless named receiver");
});

test("status machine: legal moves, final states, and completion blocked by open milestones", () => {
  assert.deepEqual(nextProjectStatuses("ACTIVE"), ["ON_HOLD", "COMPLETED", "CANCELLED"]);
  assert.deepEqual(nextProjectStatuses("PLANNING"), ["ACTIVE", "ON_HOLD", "CANCELLED"]);
  assert.deepEqual(nextProjectStatuses("COMPLETED"), ["MAINTENANCE"]);
  assert.deepEqual(nextProjectStatuses("MAINTENANCE"), ["COMPLETED"]);
  assert.deepEqual(nextProjectStatuses("CANCELLED"), []);
  assert.deepEqual(nextProjectStatuses("toString"), []);
  assert.equal(decideProjectStatus(owner, p(), "COMPLETED", 0).ok, true);
  const blocked = decideProjectStatus(owner, p(), "COMPLETED", 2);
  assert.equal(blocked.ok, false);
  assert.equal(!blocked.ok && blocked.code, "OPEN_MILESTONES");
  assert.equal(decideProjectStatus(owner, p("ON_HOLD"), "COMPLETED", 0).ok, false, "on hold must resume first");
  assert.equal(decideProjectStatus(owner, p("COMPLETED"), "ACTIVE", 0).ok, false, "completed cannot silently go back to active");
  assert.equal(decideProjectStatus(owner, p("CANCELLED"), "ACTIVE", 0).ok, false);
  assert.equal(!decideProjectStatus(owner, p(), "ACTIVE", 0).ok && (decideProjectStatus(owner, p(), "ACTIVE", 0) as { code: string }).code, "ALREADY_DONE");
  assert.equal(decideProjectStatus(owner, p(), "ARCHIVED", 0).ok, false);
  assert.equal(decideProjectStatus(owner, p(), "__proto__", 0).ok, false);
});

test("members cannot change status", () => {
  const r = decideProjectStatus(member, p(), "ON_HOLD", 0);
  assert.equal(!r.ok && r.code, "FORBIDDEN");
});

test("delivery is open in Planning, Active and On hold only", () => {
  for (const s of ["PLANNING", "ACTIVE", "ON_HOLD"]) assert.equal(isProjectOpen(s), true, s);
  for (const s of ["COMPLETED", "MAINTENANCE", "CANCELLED", "constructor"]) assert.equal(isProjectOpen(s), false, s);
});

test("Completed does not mean dead: delivered projects still accept maintenance work, tasks and people", () => {
  for (const s of ["COMPLETED", "MAINTENANCE"]) {
    assert.equal(acceptsMaintenanceWork(s), true, s);
    assert.equal(canAddTask(s), true, s);
    assert.equal(canChangeMembers(s), true, s);
  }
  for (const s of ["PLANNING", "ACTIVE", "ON_HOLD"]) assert.equal(acceptsMaintenanceWork(s), false, s);
  assert.equal(canAddTask("CANCELLED"), false);
  assert.equal(canChangeMembers("CANCELLED"), false);
});

test("Completed -> Maintenance -> Completed is allowed, repeatedly, and never blocked by milestones", () => {
  const enter = decideProjectStatus(owner, p("COMPLETED"), "MAINTENANCE", 0);
  assert.equal(enter.ok && enter.enteringMaintenance, true);
  assert.equal(enter.ok && enter.completes, false, "entering maintenance keeps the delivery date as it is");
  const back = decideProjectStatus(owner, p("MAINTENANCE"), "COMPLETED", 3);
  assert.equal(back.ok, true, "maintenance work is tasks, so open milestones do not block returning to completed");
  assert.equal(decideProjectStatus(owner, p("ACTIVE"), "MAINTENANCE", 0).ok, false, "only a delivered project can enter maintenance");
  assert.equal(decideProjectStatus(owner, p("PLANNING"), "COMPLETED", 0).ok, false, "planning must start first");
  assert.equal(decideProjectStatus(member, p("COMPLETED"), "MAINTENANCE", 0).ok, false, "members cannot move it");
  assert.equal(decideProjectStatus(techHead, p("COMPLETED"), "MAINTENANCE", 0).ok, true, "the department head can");
});

test("history lines read as sentences", () => {
  assert.equal(projectEventText({ type: "status", fromStatus: "COMPLETED", toStatus: "MAINTENANCE" }), "Entered maintenance");
  assert.equal(projectEventText({ type: "status", fromStatus: "MAINTENANCE", toStatus: "COMPLETED" }), "Maintenance finished, back to completed");
  assert.equal(projectEventText({ type: "status", fromStatus: "PLANNING", toStatus: "ACTIVE" }), "Started");
  assert.equal(projectEventText({ type: "created", toStatus: "PLANNING" }), "Project created as planning");
});

test("the list has a tab for completed and for maintenance projects, and unknown tabs fall back to in-progress", () => {
  assert.deepEqual([...projectView("completed").statuses], ["COMPLETED"]);
  assert.deepEqual([...projectView("maintenance").statuses], ["MAINTENANCE"]);
  assert.equal(projectView("nope").key, "open");
  assert.ok(!(projectView("open").statuses as readonly string[]).includes("COMPLETED"));
  assert.equal(projectView("all").statuses.length, 6);
});

test("progress points that are worth telling the company about", () => {
  assert.equal(progressPoint(10), null);
  assert.equal(progressPoint(25), 25);
  assert.equal(progressPoint(49), 25);
  assert.equal(progressPoint(75), 75);
  assert.equal(progressPoint(100), 100);
});

test("milestone progress and overdue", () => {
  assert.deepEqual(milestoneProgress([]), { done: 0, total: 0, pct: 0 });
  assert.deepEqual(milestoneProgress([{ status: "DONE" }, { status: "OPEN" }, { status: "OPEN" }]), { done: 1, total: 3, pct: 33 });
  const past = new Date("2026-01-01T00:00:00Z");
  assert.equal(milestoneOverdue({ status: "OPEN", dueAt: past }, "2026-11-07"), true);
  assert.equal(milestoneOverdue({ status: "DONE", dueAt: past }, "2026-11-07"), false);
  assert.equal(milestoneOverdue({ status: "OPEN", dueAt: null }, "2026-11-07"), false);
  assert.equal(milestoneOverdue({ status: "OPEN", dueAt: new Date("2026-11-07T00:00:00Z") }, "2026-11-07"), false);
});

test("label lookup ignores prototype keys", () => {
  assert.equal(projectStatusLabel("ON_HOLD"), "On hold");
  assert.equal(projectStatusLabel("constructor"), "constructor");
});
