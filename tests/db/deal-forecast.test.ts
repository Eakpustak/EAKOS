import "./setup";
import { makePerson } from "./setup";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { db } from "../../lib/db";
import { setDealForecast } from "../../lib/services/deals";
import { ServiceError } from "../../lib/services/errors";
import { decideTransition, transitionBetween } from "../../lib/workflow";
import { applyEffects } from "../../lib/workflow-server";

// The new pipeline stages and the forecast on a real PostgreSQL.

after(() => db.$disconnect());
const refused = (code: string) => (e: unknown) => e instanceof ServiceError && e.code === code;

async function scene() {
  const sales = await db.department.upsert({ where: { slug: "sales-and-marketing" }, update: {}, create: { slug: "sales-and-marketing", name: "sales-and-marketing" } });
  const [owner, creator, other] = [await makePerson({ departmentId: sales.id }), await makePerson({ departmentId: sales.id }), await makePerson({ departmentId: sales.id })];
  const lead = await db.lead.create({ data: { organizationName: "Client", contactName: "Asha", source: "Referral", ownerId: owner.id, createdById: creator.id } });
  return { owner, creator, other, id: lead.id };
}

test("a deal walks through every stage, and a pause returns to a new one", async () => {
  const s = await scene();
  const move = async (to: string, reason?: string) => {
    const lead = await db.lead.findUniqueOrThrow({ where: { id: s.id } });
    const t = transitionBetween({ lead, reason }, to)!;
    const d = decideTransition(t.id, s.owner, { lead, reason });
    assert.ok(d.ok, to);
    await db.$transaction((tx) => applyEffects(tx, d.effects, s.owner.id));
    return (await db.lead.findUniqueOrThrow({ where: { id: s.id } })).stage;
  };
  for (const to of ["RESEARCHING", "CONTACTED", "QUALIFIED", "MEETING", "PROPOSAL", "NEGOTIATION"]) assert.equal(await move(to), to);
  assert.equal(await move("ON_HOLD", "Client is away"), "ON_HOLD");
  assert.equal(await move("NEGOTIATION"), "NEGOTIATION");
  assert.equal(await move("WON"), "WON");
});

test("the owner saves the forecast; others cannot, and the amount is not in the audit log", async () => {
  const s = await scene();
  const input = { value: "250000", currency: "INR", expectedCloseOn: "2099-03-01" };
  await assert.rejects(setDealForecast(s.other, s.id, input), refused("NOT_FOUND"));
  await assert.rejects(setDealForecast(s.creator, s.id, input), refused("FORBIDDEN"));
  await setDealForecast(s.owner, s.id, input);
  const l = await db.lead.findUniqueOrThrow({ where: { id: s.id }, include: { interactions: true } });
  assert.deepEqual([l.valueMinor, l.valueCurrency, l.expectedCloseOn?.toISOString().slice(0, 10)], [25000000, "INR", "2099-03-01"]);
  assert.match(l.interactions[0].summary, /^Forecast: INR 2,50,000\.00/);
  assert.doesNotMatch(JSON.stringify(await db.auditEvent.findMany({ where: { resourceId: s.id } })), /250000|2,50,000/);
  await setDealForecast(s.owner, s.id, { value: "", currency: "INR", expectedCloseOn: "" });
  assert.equal((await db.lead.findUniqueOrThrow({ where: { id: s.id } })).valueCurrency, null);
  await assert.rejects(db.lead.update({ where: { id: s.id }, data: { valueMinor: 5 } }), /Lead_value_chk/);
  await db.lead.update({ where: { id: s.id }, data: { stage: "WON", closedAt: new Date() } });
  await assert.rejects(setDealForecast(s.owner, s.id, input), refused("INVALID"));
});
