import "./setup";
import { makePerson } from "./setup";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { db } from "../../lib/db";
import { handoverStop } from "../../lib/feasibility";
import * as feasibility from "../../lib/services/feasibility";
import { ServiceError } from "../../lib/services/errors";

// Asking and answering "can we deliver this?" on a real PostgreSQL.

after(() => db.$disconnect());
const refused = (code: string, m = /./) => (e: unknown) => e instanceof ServiceError && e.code === code && m.test(e.message);
const dept = (slug: string) => db.department.upsert({ where: { slug }, update: {}, create: { slug, name: slug } });
const brief = "500 boxed kits, delivered in Pune by June";

async function scene() {
  const [sales, ops, tech] = [await dept("sales-and-marketing"), await dept("operations"), await dept("technology")];
  const [owner, other, opsHead, techHead] = [await makePerson({ departmentId: sales.id }), await makePerson({ departmentId: sales.id }), await makePerson({ departmentId: ops.id, head: true }), await makePerson({ departmentId: tech.id, head: true })];
  const lead = await db.lead.create({ data: { organizationName: "Secret Client", contactName: "Asha", source: "Referral", stage: "PROPOSAL", ownerId: owner.id, createdById: owner.id } });
  const rows = () => db.feasibilityCheck.findMany({ where: { leadId: lead.id }, orderBy: { createdAt: "asc" } });
  return { ops, owner, other, opsHead, techHead, id: lead.id, rows };
}

test("asked once, answered by that team's head, and the no stands until there is a yes", async () => {
  const s = await scene();
  await assert.rejects(feasibility.askFeasibility(s.other, s.id, { kind: "OPERATIONS", brief }), refused("NOT_FOUND"));
  await assert.rejects(feasibility.askFeasibility(s.owner, s.id, { kind: "FINANCE", brief }), refused("INVALID"));
  await assert.rejects(feasibility.askFeasibility(s.owner, s.id, { kind: "OPERATIONS", brief: "kits" }), refused("INVALID"));
  const twice = await Promise.allSettled([1, 2].map(() => feasibility.askFeasibility(s.owner, s.id, { kind: "OPERATIONS", brief })));
  assert.equal(twice.filter((r) => r.status === "fulfilled").length, 1, "one open question per team");
  const told = await db.notification.findMany({ where: { userId: s.opsHead.id } });
  assert.ok(told.length === 1 && told[0].leadId === null && !/Secret|kits/.test(told[0].title));

  const [c] = await s.rows();
  assert.match(handoverStop(await s.rows())!, /has not answered/);
  await assert.rejects(feasibility.answerFeasibility(s.techHead, c.id, { feasible: true, note: "Looks fine to me" }), refused("NOT_FOUND"));
  await assert.rejects(feasibility.answerFeasibility(s.owner, c.id, { feasible: true, note: "Looks fine to me" }), refused("FORBIDDEN"));
  await assert.rejects(feasibility.answerFeasibility(s.opsHead, c.id, { feasible: false, note: "no" }), refused("INVALID", /why not/));
  await feasibility.answerFeasibility(s.opsHead, c.id, { feasible: false, note: "No packing capacity before July" });
  await assert.rejects(feasibility.answerFeasibility(s.opsHead, c.id, { feasible: true, note: "Changed my mind on it" }), refused("STALE"));
  assert.match(handoverStop(await s.rows())!, /not feasible/);
  assert.equal(await db.notification.count({ where: { userId: s.owner.id, type: "deal.feasibility", leadId: s.id } }), 1);

  await feasibility.askFeasibility(s.owner, s.id, { kind: "OPERATIONS", brief: `${brief}, now in August` });
  const second = (await s.rows())[1];
  await feasibility.answerFeasibility(s.opsHead, second.id, { feasible: true, note: "Possible with two extra packers" });
  assert.equal(handoverStop(await s.rows()), null);
});

test("someone who leads both teams cannot answer their own question; the database refuses it too", async () => {
  const s = await scene();
  await db.departmentMembership.create({ data: { userId: s.owner.id, departmentId: s.ops.id, type: "HEAD" } });
  const both = await db.user.findUniqueOrThrow({ where: { id: s.owner.id }, include: { memberships: { include: { department: true } } } });
  await feasibility.askFeasibility(both, s.id, { kind: "OPERATIONS", brief });
  const [c] = await s.rows();
  await assert.rejects(feasibility.answerFeasibility(both, c.id, { feasible: true, note: "Of course we can do it" }), refused("FORBIDDEN"));
  await assert.rejects(db.feasibilityCheck.update({ where: { id: c.id }, data: { status: "FEASIBLE", decidedById: both.id, decidedAt: new Date() } }), /FeasibilityCheck_not_own_chk/);
  await assert.rejects(feasibility.withdrawFeasibility(s.other, c.id), refused("NOT_FOUND"));
  await feasibility.withdrawFeasibility(both, c.id);
  await assert.rejects(feasibility.withdrawFeasibility(both, c.id), refused("STALE"));
  assert.match(handoverStop(await s.rows())!, /Nobody has confirmed/);
});
