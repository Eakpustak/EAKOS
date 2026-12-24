import "./setup";
import { makeDepartment, makePerson } from "./setup";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { companyAreas } from "../../lib/company-access";
import { loadDeals, loadProjects, loadWork } from "../../lib/company-view-server";
import { db } from "../../lib/db";
import { endCompanyAccess, giveCompanyAccess, openAccess } from "../../lib/services/company-access";
import { ServiceError } from "../../lib/services/errors";
import { todayStr, visibleTaskWhere, type SessionUser } from "../../lib/tasks";

// Founder and advisor access to the company overview, on a real PostgreSQL.

after(() => db.$disconnect());
const refused = (code: string, m = /./) => (e: unknown) => e instanceof ServiceError && e.code === code && m.test(e.message);
type Input = Parameters<typeof giveCompanyAccess>[1];
const input = (userId: string, over: Partial<Input> = {}): Input => ({ userId, kind: "ADVISOR", areas: ["PROJECTS"], endsOn: "2099-01-01", reason: "Helps with planning", ...over });

test("only another administrator gives it; an advisor needs areas and an end date", async () => {
  const [admin, member, person] = [await makePerson({ admin: true }), await makePerson(), await makePerson()];
  await assert.rejects(giveCompanyAccess(member, input(person.id)), refused("FORBIDDEN"));
  await assert.rejects(giveCompanyAccess(admin, input(admin.id, { kind: "FOUNDER" })), refused("FORBIDDEN", /Another administrator/));
  await assert.rejects(giveCompanyAccess(admin, input(person.id, { endsOn: "" })), refused("INVALID", /end date/));
  await assert.rejects(giveCompanyAccess(admin, input(person.id, { endsOn: "2020-01-01" })), refused("INVALID", /past/));
  await assert.rejects(giveCompanyAccess(admin, input(person.id, { areas: [] })), refused("INVALID", /area/));
  await assert.rejects(giveCompanyAccess(admin, input(person.id, { areas: ["SALARIES"] as unknown as Input["areas"] })), refused("INVALID"));
  assert.equal(await openAccess(person.id), null);

  const row = { userId: person.id, grantedById: admin.id, reason: "x" };
  await assert.rejects(db.companyAccess.create({ data: { ...row, kind: "ADVISOR", areas: ["WORK"] } }), /advisor_ends_chk/);
  await assert.rejects(db.companyAccess.create({ data: { ...row, kind: "FOUNDER", areas: ["SALARIES"] } }), /areas_chk/);
  await assert.rejects(db.companyAccess.create({ data: { ...row, kind: "FOUNDER", areas: [] } }), /areas_chk/);
  await assert.rejects(db.companyAccess.create({ data: { ...row, userId: admin.id, kind: "FOUNDER", areas: ["WORK"] } }), /not_self_chk/);
});

test("a new grant replaces the old one, and ending it works at once", async () => {
  const [admin, person] = [await makePerson({ admin: true }), await makePerson()];
  const areas = async () => companyAreas(await openAccess(person.id), todayStr());
  await giveCompanyAccess(admin, input(person.id));
  assert.deepEqual(await areas(), ["PROJECTS"]);
  await giveCompanyAccess(admin, input(person.id, { kind: "FOUNDER", areas: [], endsOn: "" }));
  assert.deepEqual(await areas(), ["WORK", "PROJECTS", "DEALS"]);
  assert.equal(await db.companyAccess.count({ where: { userId: person.id } }), 2, "the old one is kept as history");
  const { id } = (await openAccess(person.id))!;
  assert.deepEqual([await endCompanyAccess(admin, id), await endCompanyAccess(admin, id)], [{ changed: true }, { changed: false }]);
  assert.deepEqual(await areas(), []);
});

test("the figures: numbers for work, no client names without details, and a founder still cannot open a task", async () => {
  const d = await makeDepartment(), [owner, founder, admin] = [await makePerson({ departmentId: d.id }), await makePerson(), await makePerson({ admin: true })];
  await giveCompanyAccess(admin, input(founder.id, { kind: "FOUNDER", areas: [], endsOn: "" }));
  const t = { creatorId: owner.id, assigneeId: owner.id, departmentId: d.id };
  await db.task.createMany({ data: [{ ...t, title: "Secret A", dueAt: new Date("2020-01-01") }, { ...t, title: "Secret B", status: "BLOCKED" }, { ...t, title: "Old", status: "DONE", completedAt: new Date() }] });
  await db.project.create({ data: { name: "Atlas overview", departmentId: d.id, ownerId: owner.id, createdById: owner.id, status: "ACTIVE" } });
  await db.lead.create({ data: { organizationName: "Hidden Client Ltd", contactName: "Asha", source: "Referral", stage: "QUALIFIED", ownerId: owner.id, createdById: owner.id, valueMinor: 500000, valueCurrency: "INR" } });

  const work = await loadWork();
  const mine = work.find((w) => w.name === d.name)!;
  assert.deepEqual([mine.open, mine.overdue, mine.blocked], [2, 1, 1]);
  assert.doesNotMatch(JSON.stringify(work), /Secret/);
  assert.ok((await loadProjects()).some((p) => p.name === "Atlas overview"));
  const plain = await loadDeals(false), full = await loadDeals(true);
  assert.deepEqual([plain.rows, plain.totals], [[], []]);
  assert.ok(plain.stages.find((s) => s.stage === "QUALIFIED")!.count >= 1);
  assert.ok(full.rows.some((r) => r.organizationName === "Hidden Client Ltd"));
  assert.equal(await db.task.count({ where: { AND: [{ departmentId: d.id }, visibleTaskWhere(founder as unknown as SessionUser)] } }), 0);
});
