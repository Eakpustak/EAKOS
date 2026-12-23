import "./setup";
import { makeDepartment, makePerson } from "./setup";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { requestsToDecideWhere } from "../../lib/approval-requests";
import { db } from "../../lib/db";
import { decideRequest, requestApproval, withdrawRequest } from "../../lib/services/approvals";
import { ServiceError } from "../../lib/services/errors";

// Requests for approval on a real PostgreSQL.

after(() => db.$disconnect());
const refused = (code: string, m = /./) => (e: unknown) => e instanceof ServiceError && e.code === code && m.test(e.message);

async function scene() {
  const d = await makeDepartment();
  const [asker, first, second, other, admin] = [await makePerson({ departmentId: d.id, head: true }), await makePerson({ departmentId: d.id, head: true }), await makePerson({ departmentId: d.id, head: true }), await makePerson({ departmentId: d.id }), await makePerson({ admin: true })];
  const input = (approverIds: string[], over = {}) => ({ type: "HIRING", title: "Hire an editor", details: "We need one more editor from March", projectId: "", approverIds, clientToken: randomUUID(), ...over });
  const load = (id: string) => db.approvalRequest.findUniqueOrThrow({ where: { id }, include: { steps: { orderBy: { position: "asc" } } } });
  return { d, asker, first, second, other, admin, input, load };
}

test("two approvers decide in order; only the last yes approves", async () => {
  const s = await scene();
  const input = s.input([s.first.id, s.second.id]);
  const { id } = await requestApproval(s.asker, input);
  assert.deepEqual(await requestApproval(s.asker, input), { id, created: false }, "sending the form twice makes one request");
  const [a, b] = (await s.load(id)).steps;
  assert.deepEqual([await db.approvalRequest.count({ where: requestsToDecideWhere(s.first) }), await db.approvalRequest.count({ where: requestsToDecideWhere(s.second) })], [1, 0]);
  await assert.rejects(decideRequest(s.second, id, { stepId: b.id, approve: true, note: "" }), refused("STALE"), "not their turn");
  await assert.rejects(decideRequest(s.second, id, { stepId: a.id, approve: true, note: "" }), refused("FORBIDDEN"), "someone else's step");
  for (const who of [s.other, s.admin]) await assert.rejects(decideRequest(who, id, { stepId: a.id, approve: true, note: "" }), refused("NOT_FOUND"));
  const twice = await Promise.allSettled([1, 2].map(() => decideRequest(s.first, id, { stepId: a.id, approve: true, note: "" })));
  assert.equal(twice.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal((await s.load(id)).status, "PENDING");
  assert.deepEqual(await decideRequest(s.second, id, { stepId: b.id, approve: true, note: "From April" }), { status: "APPROVED" });
  const told = await db.notification.findMany({ where: { userId: { in: [s.asker.id, s.first.id, s.second.id] } } });
  assert.deepEqual(told.map((n) => n.type).sort(), ["approval.decided", "approval.requested", "approval.requested"]);
  assert.ok(told.every((n) => !/hire|editor/i.test(n.title)));
});

test("nobody approves their own request: refused by the service and by the database", async () => {
  const s = await scene();
  await assert.rejects(requestApproval(s.asker, s.input([s.asker.id])), refused("INVALID", /your own/));
  await assert.rejects(requestApproval(s.asker, s.input([s.first.id, s.asker.id])), refused("INVALID", /your own/));
  await assert.rejects(requestApproval(s.asker, s.input([s.other.id])), refused("INVALID", /department head/));
  await assert.rejects(requestApproval(s.asker, s.input([s.first.id, s.first.id])), refused("INVALID", /only once/));
  const { id } = await requestApproval(s.asker, s.input([s.first.id]));
  const [step] = (await s.load(id)).steps;
  await assert.rejects(db.approvalStep.update({ where: { id: step.id }, data: { approverId: s.asker.id } }), /ApprovalStep_not_own_chk/);
  await assert.rejects(db.$executeRaw`UPDATE "ApprovalStep" SET "requesterId" = ${s.second.id} WHERE "id" = ${step.id}`, /requesterId_fkey|23503/, "the copy cannot drift from the request");
});

test("one no ends it and needs a reason; a withdrawal and a decision cannot both win", async () => {
  const s = await scene();
  const { id } = await requestApproval(s.asker, s.input([s.first.id, s.second.id]));
  const [a] = (await s.load(id)).steps;
  await assert.rejects(decideRequest(s.first, id, { stepId: a.id, approve: false, note: " " }), refused("INVALID", /Say why/));
  await decideRequest(s.first, id, { stepId: a.id, approve: false, note: "No budget" });
  assert.deepEqual((await s.load(id)).steps.map((x) => x.state), ["REJECTED", "SKIPPED"]);
  await assert.rejects(withdrawRequest(s.asker, id), refused("STALE"));

  const two = await requestApproval(s.asker, s.input([s.first.id]));
  const [step] = (await s.load(two.id)).steps;
  await assert.rejects(withdrawRequest(s.first, two.id), refused("FORBIDDEN"));
  const race = await Promise.allSettled([withdrawRequest(s.asker, two.id), decideRequest(s.first, two.id, { stepId: step.id, approve: true, note: "" })]);
  assert.equal(race.filter((x) => x.status === "fulfilled").length, 1);
  const end = await s.load(two.id);
  assert.equal(`${end.status} ${end.steps[0].state}`, race[0].status === "fulfilled" ? "CANCELLED SKIPPED" : "APPROVED APPROVED");
});

test("someone who no longer leads a department cannot decide", async () => {
  const s = await scene();
  const { id } = await requestApproval(s.asker, s.input([s.first.id]));
  const [step] = (await s.load(id)).steps;
  const now = { ...s.first, memberships: s.first.memberships.map((m) => ({ ...m, type: "MEMBER" as const })) };
  await assert.rejects(decideRequest(now, id, { stepId: step.id, approve: true, note: "" }), refused("FORBIDDEN", /current department head/));
});

test("a change to a project needs a project the person can open, and the result is in its history", async () => {
  const s = await scene();
  const p = await db.project.create({ data: { name: "Atlas", departmentId: s.d.id, ownerId: s.other.id, createdById: s.other.id, status: "ACTIVE" } });
  const outsider = await makePerson({ departmentId: (await makeDepartment()).id });
  const change = (projectId: string) => s.input([s.first.id], { type: "SCOPE_CHANGE", title: "Add a teacher guide", projectId });
  await assert.rejects(requestApproval(s.other, change("")), refused("INVALID", /open project/));
  await assert.rejects(requestApproval(outsider, change(p.id)), refused("INVALID", /open project/));
  const { id } = await requestApproval(s.other, change(p.id));
  await decideRequest(s.first, id, { stepId: (await s.load(id)).steps[0].id, approve: true, note: "" });
  assert.deepEqual((await db.projectEvent.findMany({ where: { projectId: p.id } })).map((e) => [e.type, e.note]), [["change_approved", "Add a teacher guide"]]);
});
