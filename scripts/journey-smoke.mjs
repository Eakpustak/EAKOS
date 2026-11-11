// V3 Phase 1 gate: runs the whole deal journey against a REAL Postgres, with no record made by hand between steps.
//
//   Enquiry -> Qualification -> Quotation -> Acceptance -> Handover -> Project -> Invoice -> Closure
//
// What it exercises: the migrations (enums, CHECK constraints, unique keys), the pure workflow (lib/workflow.ts) and the write helpers
// (applyEffects, createProjectFromHandover, loadDealWork) inside real transactions, exactly as the server actions call them.
// What it does NOT exercise: the Next server actions themselves (they need a session and redirect()), the pages, permissions at the
// HTTP layer. Click through those once by hand (docs/V3-Phases.md "Before Phase 1" item 2).
//
// Run on a SCRATCH database only, after `npx prisma migrate deploy`:
//   SMOKE_CONFIRM_SCRATCH=1 DATABASE_URL=postgresql://eakos:...@localhost:5432/eakos_scratch npx tsx scripts/journey-smoke.mjs
// It refuses a non-local host, and it leaves its rows behind (all tagged with the run id), so use a throwaway database.
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { decideTransition, decideQuoteAcceptance, decideHandoverAcceptance, decideProjectCompletion } from "../lib/workflow.ts";
import { applyEffects, createProjectFromHandover, loadDealWork } from "../lib/workflow-server.ts";
import { financialStatus } from "../lib/deal-finance.ts";
import { closedOutcomes, winRatePercent } from "../lib/pipeline.ts";

if (process.env.SMOKE_CONFIRM_SCRATCH !== "1") { console.error("Set SMOKE_CONFIRM_SCRATCH=1 to confirm DATABASE_URL is a scratch database."); process.exit(2); }
const url = new URL(process.env.DATABASE_URL ?? "postgresql://missing");
if (!["localhost", "127.0.0.1", "::1", "[::1]", "db"].includes(url.hostname)) { console.error(`Refusing to run against host "${url.hostname}".`); process.exit(2); }

const db = new PrismaClient();
const run = Date.now().toString(36);
let step = 0;
const ok = (msg) => console.log(`  ok ${String(++step).padStart(2, "0")}  ${msg}`);

// ---- fixtures: people and a client (the journey itself creates everything else) --------------------------------------------------
async function dept(name, slug) { return db.department.upsert({ where: { slug }, update: {}, create: { name, slug } }); }
async function person(label, d, type) {
  const u = await db.user.create({ data: { email: `${label}.${run}@smoke.test`, displayName: `Smoke ${label}`, memberships: { create: { departmentId: d.id, type, isPrimary: true } } } });
  return db.user.findUnique({ where: { id: u.id }, include: { memberships: { include: { department: { select: { slug: true } } } } } });
}
const salesD = await dept("Sales & Marketing", "sales-and-marketing");
const techD = await dept("Technology", "technology");
const finD = await dept("Finance & Administration", "finance-and-administration");
const owner = await person("owner", salesD, "MEMBER");
const recv = await person("receiver", techD, "MEMBER");
const fin = await person("finance", finD, "HEAD");
const client = await db.client.create({ data: { name: `Smoke Client ${run}`, nameKey: `smoke-client-${run}`, createdById: fin.id } });
console.log(`Run ${run}: fixtures ready (owner, receiver, finance head, client)`);

// ---- the same shape every action uses: load -> decide -> apply, in one transaction --------------------------------------------------
async function move(leadId, id, who, extra = {}) {
  return db.$transaction(async (tx) => {
    const lead = await tx.lead.findUnique({ where: { id: leadId } });
    const work = await loadDealWork(tx, leadId);
    const d = decideTransition(id, who, { lead, reason: extra.reason, actorName: who.displayName, handover: work.handover, project: work.project, ...(extra.ctx ?? {}) });
    if (!d.ok) throw new Error(`${id} refused: ${d.message}`);
    await applyEffects(tx, d.effects, who.id);
    return d;
  });
}
const stageOf = async (id) => (await db.lead.findUniqueOrThrow({ where: { id } }));

/** Runs the journey for one deal up to `until` ("delivery" stops after the handover is accepted). Returns the ids it made. */
async function journey(label, until = "end") {
  // 1. Enquiry
  const lead = await db.lead.create({ data: { organizationName: `${label} Ltd`, contactName: "Rita", source: "Referral", ownerId: owner.id, createdById: owner.id, clientId: client.id } });
  assert.equal(lead.stage, "NEW"); ok(`${label}: enquiry creates a NEW lead`);

  // 2. Qualification (two steps: stages cannot be skipped)
  await move(lead.id, "contact", owner); await move(lead.id, "qualify", owner);
  assert.equal((await stageOf(lead.id)).stage, "QUALIFIED"); ok(`${label}: contacted, qualified`);

  // 3. Quotation made for the deal: QUALIFIED -> PROPOSAL
  const q = await db.quotation.create({ data: {
    number: `SMK-Q-${run}-${label}`, clientId: client.id, currency: "INR", issueDate: new Date(), validUntil: new Date(Date.now() + 30 * 864e5),
    subtotalMinor: 100000, discountMinor: 0, taxMinor: 18000, totalMinor: 118000, createdById: owner.id, leadId: lead.id,
  } });
  await move(lead.id, "quote_created", owner);
  assert.equal((await stageOf(lead.id)).stage, "PROPOSAL"); ok(`${label}: quotation made, deal at PROPOSAL`);

  // 4. Acceptance by the Finance head wins the deal in the same transaction
  await db.quotation.update({ where: { id: q.id }, data: { status: "SENT", sentAt: new Date() } });
  await db.$transaction(async (tx) => {
    const res = await tx.quotation.updateMany({ where: { id: q.id, status: "SENT" }, data: { status: "ACCEPTED", decidedAt: new Date() } });
    assert.equal(res.count, 1);
    const l = await tx.lead.findUnique({ where: { id: lead.id } });
    const acc = decideQuoteAcceptance(fin, { lead: l, quotation: { id: q.id, number: q.number, status: "ACCEPTED" }, actorName: fin.displayName });
    assert.equal(acc.kind, "apply");
    await applyEffects(tx, acc.decision.effects, fin.id);
  });
  const won = await stageOf(lead.id);
  assert.equal(won.stage, "WON"); assert.ok(won.closedAt, "win date stamped"); ok(`${label}: quotation accepted, deal WON with a win date`);

  // 5. Handover from Sales to Technology (only from WON)
  const h = await db.handover.create({ data: {
    title: `${label} build`, context: "Scope as quoted", deliverable: "Working site", fromDepartmentId: salesD.id, toDepartmentId: techD.id,
    senderId: owner.id, receiverId: recv.id, leadId: lead.id, clientToken: `smk-ho-${run}-${label}`,
  } });
  assert.equal(h.status, "PENDING"); ok(`${label}: delivery handover sent`);

  // 6. Accept: handover -> project -> deal DELIVERY, one transaction, exactly as actOnHandover does it
  const accept = () => db.$transaction(async (tx) => {
    const now = new Date();
    const res = await tx.handover.updateMany({ where: { id: h.id, status: "PENDING" }, data: { status: "ACCEPTED", respondedAt: now } });
    if (res.count !== 1) throw new Error("STALE");
    await tx.handoverEvent.create({ data: { handoverId: h.id, actorId: recv.id, type: "accepted", detail: { from: "PENDING", to: "ACCEPTED" } } });
    await tx.notification.create({ data: { userId: owner.id, type: "handover.accepted", title: "Your handover was accepted", handoverId: h.id } });
    const l = await tx.lead.findUnique({ where: { id: lead.id } });
    const acc = decideHandoverAcceptance(recv, { lead: l, handover: { id: h.id, receiverId: recv.id, senderId: owner.id, status: "PENDING", title: h.title }, actorName: recv.displayName });
    if (acc.kind === "block") throw new Error(`BLOCKED:${acc.message}`);
    const project = await createProjectFromHandover(tx, h, recv, recv.id, now);
    if (acc.kind === "start") {
      const fx = acc.decision.effects;
      await applyEffects(tx, { ...fx, notifications: fx.notifications.filter((n) => n.userId !== h.senderId) }, recv.id, now);
    }
    return project;
  });
  const project = await accept();
  const delivering = await stageOf(lead.id);
  assert.equal(delivering.stage, "DELIVERY"); assert.equal(delivering.closedAt?.getTime(), won.closedAt.getTime(), "win date kept through DELIVERY");
  const p = await db.project.findUniqueOrThrow({ where: { id: project.id } });
  assert.equal(p.handoverId, h.id); assert.equal(p.status, "PLANNING"); assert.equal(p.ownerId, recv.id);
  assert.equal(await db.project.count({ where: { handoverId: h.id } }), 1);
  const told = await db.notification.count({ where: { userId: owner.id, handoverId: h.id } });
  assert.equal(told, 1, "the sender is told once, not twice"); ok(`${label}: accept created exactly one project and moved the deal to DELIVERY`);

  // idempotency: a second accept is stale, and a second project for the same handover is refused by the database and rolls back
  await assert.rejects(accept(), /STALE/);
  await assert.rejects(db.$transaction((tx) => createProjectFromHandover(tx, h, recv, recv.id)), (e) => e?.code === "P2002");
  assert.equal(await db.project.count({ where: { handoverId: h.id } }), 1); ok(`${label}: a second accept is refused and no second project exists`);

  const ids = { leadId: lead.id, handoverId: h.id, projectId: project.id, quotationId: q.id };
  if (until === "delivery") return ids;

  // 7. Delivery: project goes ACTIVE, then COMPLETED; the deal follows and Finance is told (as changeProjectStatus does)
  await db.project.update({ where: { id: project.id }, data: { status: "ACTIVE" } });
  await db.$transaction(async (tx) => {
    const cur = await tx.project.findUniqueOrThrow({ where: { id: project.id } });
    const r = await tx.project.updateMany({ where: { id: cur.id, status: "ACTIVE" }, data: { status: "COMPLETED", completedAt: new Date() } });
    assert.equal(r.count, 1);
    const link = await tx.project.findUnique({ where: { id: cur.id }, select: { handover: { select: { leadId: true } } } });
    const l = await tx.lead.findUnique({ where: { id: link.handover.leadId } });
    const done = decideProjectCompletion(recv, { lead: l, actorName: recv.displayName, project: { id: cur.id, ownerId: cur.ownerId, status: cur.status, name: cur.name, viewerManages: true } });
    assert.equal(done.kind, "complete");
    await applyEffects(tx, done.decision.effects, recv.id);
    const heads = await tx.departmentMembership.findMany({ where: { type: "HEAD", department: { slug: "finance-and-administration" }, user: { status: "ACTIVE" }, userId: { not: recv.id } }, select: { userId: true } });
    for (const m of new Set(heads.map((x) => x.userId))) await tx.notification.create({ data: { userId: m, type: "deal.delivered", title: "Delivery is complete: raise the invoice" } });
  });
  const completed = await stageOf(lead.id);
  assert.equal(completed.stage, "COMPLETED"); assert.equal(completed.closedAt?.getTime(), won.closedAt.getTime());
  assert.ok(await db.notification.count({ where: { userId: fin.id, type: "deal.delivered" } }) >= 1); ok(`${label}: project completed, deal COMPLETED, Finance told`);

  // 8. Invoice for the deal: the stage must not move; financial status is derived from the invoices
  const inv = await db.salesInvoice.create({ data: {
    number: `SMK-I-${run}-${label}`, clientId: client.id, status: "SENT", currency: "INR", issueDate: new Date(), dueDate: new Date(Date.now() + 15 * 864e5),
    subtotalMinor: 100000, discountMinor: 0, taxMinor: 18000, totalMinor: 118000, createdById: fin.id, leadId: lead.id, projectId: project.id, quotationId: q.id,
  } });
  const rows = () => db.salesInvoice.findMany({ where: { leadId: lead.id }, select: { status: true, currency: true, totalMinor: true, paidMinor: true } });
  assert.equal(financialStatus(await rows()), "invoiced");
  await db.salesInvoice.update({ where: { id: inv.id }, data: { status: "PARTIALLY_PAID", paidMinor: 50000 } });
  assert.equal(financialStatus(await rows()), "partially_paid");
  await db.salesInvoice.update({ where: { id: inv.id }, data: { status: "PAID", paidMinor: 118000 } });
  assert.equal(financialStatus(await rows()), "paid");
  assert.equal((await stageOf(lead.id)).stage, "COMPLETED", "invoicing never moves the deal"); ok(`${label}: invoice sent, part-paid, paid; status derived; stage untouched`);

  // 9. Closure: the finished deal counts as won in the pipeline
  const groups = (await db.lead.groupBy({ by: ["stage"], where: { id: lead.id }, _count: { _all: true } })).map((g) => ({ key: g.stage, count: g._count._all }));
  const { won: w, lost } = closedOutcomes(groups);
  assert.deepEqual([w, lost, winRatePercent(w, lost)], [1, 0, 100]); ok(`${label}: COMPLETED counts as won`);
  return { ...ids, invoiceId: inv.id };
}

// ---- A. the full journey ---------------------------------------------------------------------------------------------------------------
await journey("A");

// ---- B. a deal in DELIVERY can be paused, resumed and cancelled; open delivery work is flagged, never closed -----------------------------
const b = await journey("B", "delivery");
const hold = await move(b.leadId, "hold", owner, { reason: "Client paused" });
assert.equal(hold.to, "ON_HOLD");
let l = await stageOf(b.leadId);
assert.equal(l.heldFromStage, "DELIVERY"); assert.equal(l.closeReason, "Client paused");
assert.ok(await db.handoverEvent.count({ where: { handoverId: b.handoverId, type: "deal_review" } }) >= 1, "handover flagged");
assert.ok(await db.projectEvent.count({ where: { projectId: b.projectId, type: "deal_review" } }) >= 1, "project flagged");
assert.equal((await db.project.findUniqueOrThrow({ where: { id: b.projectId } })).status, "PLANNING", "the project itself was not touched");
assert.ok(await db.notification.count({ where: { userId: recv.id, type: "lead.stage" } }) >= 1); ok("B: paused in DELIVERY: handover and project flagged, nothing closed, receiver told");
await move(b.leadId, "resume", owner);
l = await stageOf(b.leadId); assert.equal(l.stage, "DELIVERY"); assert.equal(l.heldFromStage, null); ok("B: resumed back to DELIVERY");
await move(b.leadId, "cancel", owner, { reason: "Contract ended" });
l = await stageOf(b.leadId); assert.equal(l.stage, "CANCELLED"); assert.equal(l.closeReason, "Contract ended"); ok("B: cancelled with a reason");

// ---- C. what the database itself must refuse ---------------------------------------------------------------------------------------------
const c = await db.lead.create({ data: { organizationName: `C Ltd ${run}`, contactName: "Sam", source: "Web", ownerId: owner.id, createdById: owner.id } });
await assert.rejects(db.lead.update({ where: { id: c.id }, data: { stage: "DELIVERY", closedAt: null } }), "a won stage without a win date");
await assert.rejects(db.lead.update({ where: { id: c.id }, data: { stage: "ON_HOLD", heldFromStage: "QUALIFIED", closeReason: null } }), "a pause without a reason");
await assert.rejects(db.lead.update({ where: { id: c.id }, data: { stage: "CANCELLED", closeReason: "  ", closedAt: new Date() } }), "a cancellation with a blank reason");
ok("C: the CHECK constraints refuse a won stage with no date, a pause with no reason, a blank cancellation reason");
const stale = await db.$transaction(async (tx) => {
  const lead = await tx.lead.findUnique({ where: { id: c.id } });
  return decideTransition("contact", owner, { lead, actorName: owner.displayName });
});
assert.ok(stale.ok);
await db.lead.update({ where: { id: c.id }, data: { stage: "CONTACTED" } });
await assert.rejects(db.$transaction((tx) => applyEffects(tx, stale.effects, owner.id)), /STALE/);
assert.equal((await stageOf(c.id)).stage, "CONTACTED"); ok("C: a decision made on an old stage is refused (STALE) and writes nothing");

await db.$disconnect();
console.log(`\nJourney smoke passed (${step} checks). Rows tagged "${run}" were left in the scratch database.`);
