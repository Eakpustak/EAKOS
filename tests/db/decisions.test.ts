import "./setup";
import { makeDepartment, makePerson } from "./setup";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "../../lib/db";
import { mayReadDecision, visibleDecisionWhere, type DecisionPlace } from "../../lib/decisions";
import { decisionPlaces, recordDecision } from "../../lib/services/decisions";
import { ServiceError } from "../../lib/services/errors";
import { searchGroup } from "../../lib/search-data";
import { todayStr } from "../../lib/tasks";

// The decision register on a real PostgreSQL.

after(() => db.$disconnect());
const refused = (code: string, m = /./) => (e: unknown) => e instanceof ServiceError && e.code === code && m.test(e.message);
const input = (place: string, over = {}) => ({ title: "Use one printer", decision: "All catalogues go to one printer", context: "", place, decidedOn: todayStr(), clientToken: randomUUID(), ...over });

async function scene() {
  const [d, other] = [await makeDepartment(), await makeDepartment()];
  const [head, member, outsider] = [await makePerson({ departmentId: d.id, head: true }), await makePerson({ departmentId: d.id }), await makePerson({ departmentId: other.id, head: true })];
  const project = await db.project.create({ data: { name: "Atlas", departmentId: d.id, ownerId: member.id, createdById: head.id, status: "ACTIVE" }, include: { members: true } });
  return { d, other, head, member, outsider, project };
}

test("recording: once per submission, by those who decide there, for a real day", async () => {
  const s = await scene(), i = input(`DEPARTMENT:${s.d.id}`);
  const both = await Promise.all([recordDecision(s.head, i), recordDecision(s.head, i)]);
  assert.equal(both[0].id, both[1].id);
  assert.equal(await db.decision.count({ where: { clientToken: i.clientToken } }), 1);
  await assert.rejects(recordDecision(s.member, i), refused("INVALID"), "someone else's submission");
  for (const [who, place] of [[s.member, `DEPARTMENT:${s.d.id}`], [s.outsider, `DEPARTMENT:${s.d.id}`], [s.outsider, `PROJECT:${s.project.id}`], [s.head, "COMPANY"], [s.head, "DEPARTMENT:nope"], [s.head, "ELSEWHERE:x"], [s.head, ""]] as const) await assert.rejects(recordDecision(who, input(place)), refused("FORBIDDEN"));
  await assert.rejects(recordDecision(s.head, input(`DEPARTMENT:${s.d.id}`, { decidedOn: "2999-01-01" })), refused("INVALID", /future/));
  await assert.rejects(recordDecision(s.head, input(`DEPARTMENT:${s.d.id}`, { title: " " })), refused("INVALID", /title/));
  assert.deepEqual((await decisionPlaces(s.member)).map((p) => p.value), [`PROJECT:${s.project.id}`]);
});

test("replacing: stays in the same place, only once, and the old one is kept as it was", async () => {
  const s = await scene();
  const { id } = await recordDecision(s.head, input(`DEPARTMENT:${s.d.id}`));
  const next = (over = {}) => input("COMPANY", { title: "Use two printers", replacesId: id, ...over });
  await assert.rejects(recordDecision(s.member, next()), refused("FORBIDDEN"));
  await assert.rejects(recordDecision(s.outsider, next()), refused("NOT_FOUND"));
  const r = await Promise.allSettled([recordDecision(s.head, next()), recordDecision(s.head, next())]);
  assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
  const rows = await db.decision.findMany({ where: { departmentId: s.d.id }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(rows.map((x) => [x.title, x.scope, x.replacesId]), [["Use one printer", "DEPARTMENT", null], ["Use two printers", "DEPARTMENT", id]]);
  await assert.rejects(recordDecision(s.head, next()), refused("STALE"));
});

test("reading: the filter and the rule agree, and the database refuses a mixed-up place", async () => {
  const s = await scene(), admin = await makePerson({ admin: true });
  const dept = await recordDecision(s.head, input(`DEPARTMENT:${s.d.id}`)), proj = await recordDecision(s.member, input(`PROJECT:${s.project.id}`)), all = await recordDecision(admin, input("COMPANY"));
  const places: [string, DecisionPlace][] = [[dept.id, { scope: "DEPARTMENT", departmentId: s.d.id }], [proj.id, { scope: "PROJECT", project: s.project }], [all.id, { scope: "COMPANY" }]];
  const seen: Record<string, number> = {};
  for (const [name, who] of Object.entries({ head: s.head, member: s.member, outsider: s.outsider, admin })) {
    const rows = new Set((await db.decision.findMany({ where: { AND: [{ id: { in: places.map(([id]) => id) } }, visibleDecisionWhere(who)] } })).map((x) => x.id));
    for (const [id, place] of places) assert.equal(rows.has(id), mayReadDecision(who, place), `${name} ${place.scope}`);
    seen[name] = rows.size;
  }
  assert.deepEqual(seen, { head: 3, member: 3, outsider: 1, admin: 1 });
  await assert.rejects(db.decision.create({ data: { title: "x", decision: "x", scope: "COMPANY", departmentId: s.d.id, decidedOn: new Date(), decidedById: s.head.id, clientToken: randomUUID() } }), /Decision_scope_chk/);
});

test("a meeting can be named only by someone who was part of it", async () => {
  const s = await scene(), at = new Date();
  const m = await db.meeting.create({ data: { title: "Weekly", startsAt: at, endsAt: new Date(at.getTime() + 60_000), organizerId: s.member.id } });
  await assert.rejects(recordDecision(s.head, input(`DEPARTMENT:${s.d.id}`, { meetingId: m.id })), refused("INVALID", /not part of it/));
  const { id } = await recordDecision(s.member, input(`PROJECT:${s.project.id}`, { meetingId: m.id }));
  assert.equal((await db.decision.findUniqueOrThrow({ where: { id } })).meetingId, m.id);
});

test("search: finds a decision only for people who may read it, and says when it was replaced", async () => {
  const s = await scene(), word = `zebra${randomUUID().slice(0, 8)}`;
  const { id } = await recordDecision(s.member, input(`PROJECT:${s.project.id}`, { title: `Paper ${word}` }));
  const find = async (u: typeof s.member) => (await searchGroup("decisions", u, word.toUpperCase(), 0, 5)).hits.map((h) => [h.id, h.detail]);
  assert.deepEqual(await find(s.member), [[id, "Atlas"]]);
  assert.deepEqual(await find(s.outsider), []);
  await recordDecision(s.member, input("COMPANY", { title: "Other paper", replacesId: id }));
  assert.deepEqual(await find(s.member), [[id, "Atlas · Replaced"]]);
});
