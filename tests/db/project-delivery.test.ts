import "./setup";
import { makeDepartment, makePerson } from "./setup";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "../../lib/db";
import * as delivery from "../../lib/services/project-delivery";
import { ServiceError } from "../../lib/services/errors";

// Project health, risks and deliverables on a real PostgreSQL.

after(() => db.$disconnect());
const refused = (code: string, m = /./) => (e: unknown) => e instanceof ServiceError && e.code === code && m.test(e.message);
async function scene() {
  const d = await makeDepartment();
  const [owner, member, colleague] = [await makePerson({ departmentId: d.id }), await makePerson({ departmentId: d.id }), await makePerson({ departmentId: d.id })];
  const role = await db.projectRole.create({ data: { name: "Tester", nameKey: `tester ${randomUUID()}` } });
  const p = await db.project.create({ data: { name: "Atlas", departmentId: d.id, ownerId: owner.id, createdById: owner.id, status: "ACTIVE", members: { create: { userId: member.id, roleId: role.id } } } });
  return { owner, member, colleague, id: p.id };
}
const events = async (id: string) => (await db.projectEvent.findMany({ where: { projectId: id }, orderBy: { createdAt: "asc" } })).map((e) => [e.type, e.note]);
const token = () => randomUUID();

test("deliverables: delivered, sent back, accepted with who accepted it; each step in the history", async () => {
  const s = await scene();
  const add = { title: "Final PDF", dueAt: "2027-03-01", clientToken: token() };
  await assert.rejects(delivery.addDeliverable(s.member, s.id, add), refused("FORBIDDEN"));
  await assert.rejects(delivery.addDeliverable(s.colleague, s.id, add), refused("NOT_FOUND"));
  const twice = await Promise.allSettled([delivery.addDeliverable(s.owner, s.id, add), delivery.addDeliverable(s.owner, s.id, add)]);
  assert.equal(twice.filter((x) => x.status === "fulfilled").length, 1);
  const { id } = await db.deliverable.findFirstOrThrow({ where: { projectId: s.id } });
  const move = (from: string, to: string, note = "") => delivery.moveDeliverable(s.owner, s.id, id, { from, to, note });
  await assert.rejects(move("PLANNED", "ACCEPTED", "Client said yes"), refused("INVALID", /not possible/));
  await move("PLANNED", "DELIVERED");
  await assert.rejects(move("PLANNED", "DELIVERED"), refused("STALE"), "an old screen");
  await assert.rejects(move("DELIVERED", "ACCEPTED"), refused("INVALID", /who accepted/));
  await move("DELIVERED", "PLANNED", "Wrong cover");
  await move("PLANNED", "DELIVERED");
  await move("DELIVERED", "ACCEPTED", "Email from the client");
  const d = await db.deliverable.findUniqueOrThrow({ where: { id } });
  assert.ok(d.status === "ACCEPTED" && d.deliveredAt && d.acceptedAt);
  assert.deepEqual((await events(s.id)).map(([t]) => t), ["deliverable_added", "deliverable_delivered", "deliverable_changes", "deliverable_delivered", "deliverable_accepted"]);
  await assert.rejects(db.deliverable.update({ where: { id }, data: { status: "PLANNED" } }), /Deliverable_(delivered|accepted)_chk/);
});

test("risks: anyone on the project raises one, its owner closes it, notifications do not say what it is", async () => {
  const s = await scene();
  const risk = (over = {}) => ({ title: "Printer may close", plan: "Second printer", level: "HIGH", ownerId: s.member.id, clientToken: token(), ...over });
  await assert.rejects(delivery.raiseRisk(s.colleague, s.id, risk()), refused("NOT_FOUND"));
  await assert.rejects(delivery.raiseRisk(s.member, s.id, risk({ ownerId: s.colleague.id })), refused("INVALID", /owner must be/));
  await assert.rejects(delivery.raiseRisk(s.member, s.id, risk({ level: "HUGE" })), refused("INVALID"));
  await delivery.raiseRisk(s.member, s.id, risk());
  await delivery.raiseRisk(s.member, s.id, risk({ ownerId: "", title: "Late paper" }));
  const [mine, owners] = await db.projectRisk.findMany({ where: { projectId: s.id }, orderBy: { createdAt: "asc" } });
  assert.deepEqual([mine.ownerId, owners.ownerId], [s.member.id, s.owner.id]);
  const told = await db.notification.findMany({ where: { projectId: s.id } });
  assert.ok(told.length === 2 && told.every((n) => n.userId === s.owner.id && !/printer|paper/i.test(n.title)));
  await assert.rejects(delivery.closeRisk(s.member, s.id, owners.id, { outcome: "Fine now" }), refused("FORBIDDEN"));
  await assert.rejects(delivery.closeRisk(s.member, s.id, mine.id, { outcome: "" }), refused("INVALID", /how it ended/));
  await delivery.closeRisk(s.member, s.id, mine.id, { outcome: "Contract signed" });
  await assert.rejects(delivery.closeRisk(s.member, s.id, mine.id, { outcome: "Again" }), refused("STALE"));
});

test("health: a reason unless on track; nothing changes once the project is delivered", async () => {
  const s = await scene();
  await assert.rejects(delivery.setProjectHealth(s.owner, s.id, { health: "AT_RISK", note: "" }), refused("INVALID"));
  await assert.rejects(delivery.setProjectHealth(s.member, s.id, { health: "ON_TRACK", note: "" }), refused("FORBIDDEN"));
  await delivery.setProjectHealth(s.owner, s.id, { health: "AT_RISK", note: "Paper is late" });
  await delivery.setProjectHealth(s.owner, s.id, { health: "ON_TRACK", note: "" });
  assert.deepEqual(await events(s.id), [["health", "At risk: Paper is late"], ["health", "On track"]]);
  await db.project.update({ where: { id: s.id }, data: { status: "COMPLETED", completedAt: new Date() } });
  await assert.rejects(delivery.setProjectHealth(s.owner, s.id, { health: "ON_TRACK", note: "" }), refused("INVALID", /delivery is open/));
  await assert.rejects(delivery.addDeliverable(s.owner, s.id, { title: "Late extra", dueAt: "", clientToken: token() }), refused("INVALID"));
});
