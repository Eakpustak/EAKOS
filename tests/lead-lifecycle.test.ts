import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CLOSED_STAGES, HANDOVER_STAGES, HOLDABLE_STAGES, LEAD_STAGES, OPEN_STAGES, REASON_STAGES, STAGE_LABEL, SYSTEM_STAGES, WON_STAGES,
  allowedNextStages, canHandOverLead, decideStage, followUpState, isOpenStage, type LeadViewer,
} from "../lib/leads";
import { closedOutcomes, stageBreakdown, openLeadTotal, winRatePercent } from "../lib/pipeline";

const m = (slug: string, type: "HEAD" | "MEMBER") => ({ departmentId: `d_${slug}`, type, department: { slug } });
const head: LeadViewer = { id: "head", memberships: [m("sales-and-marketing", "HEAD")] };
const owner: LeadViewer = { id: "owner", memberships: [m("sales-and-marketing", "MEMBER")] };
const other: LeadViewer = { id: "other", memberships: [m("sales-and-marketing", "MEMBER")] };
const lead = (stage: string, heldFromStage: string | null = null) => ({ ownerId: "owner", createdById: "owner", stage, heldFromStage });
const read = (p: string) => readFileSync(p, "utf8");

// ---- the stage set --------------------------------------------------------------------------------------

test("thirteen stages, in pipeline order, each with a label", () => {
  assert.deepEqual([...LEAD_STAGES], ["NEW", "RESEARCHING", "CONTACTED", "QUALIFIED", "MEETING", "PROPOSAL", "NEGOTIATION", "ON_HOLD", "WON", "DELIVERY", "COMPLETED", "LOST", "CANCELLED"]);
  for (const s of LEAD_STAGES) assert.ok(STAGE_LABEL[s], s);
  assert.deepEqual(OPEN_STAGES, ["NEW", "RESEARCHING", "CONTACTED", "QUALIFIED", "MEETING", "PROPOSAL", "NEGOTIATION"], "a paused deal is not an open lead");
  assert.deepEqual(WON_STAGES, ["WON", "DELIVERY", "COMPLETED"]);
  assert.deepEqual(CLOSED_STAGES, ["WON", "DELIVERY", "COMPLETED", "LOST", "CANCELLED"], "ON_HOLD is not closed: it still needs an owner");
});

test("the Prisma enum, the migration and LEAD_STAGES agree", () => {
  const schema = read("prisma/schema.prisma");
  const body = schema.slice(schema.indexOf("enum LeadStage {") + 16, schema.indexOf("}", schema.indexOf("enum LeadStage {")));
  assert.deepEqual(body.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("//")), [...LEAD_STAGES]);
  const mig = read("prisma/migrations/20261221000000_lead_stage_values/migration.sql");
  for (const s of ["ON_HOLD", "DELIVERY", "COMPLETED", "CANCELLED"]) assert.ok(mig.includes(`ADD VALUE IF NOT EXISTS '${s}'`), s);
  const added = read("prisma/migrations/20270117000000_lead_stages_added/migration.sql");
  for (const s of ["RESEARCHING", "MEETING", "NEGOTIATION"]) assert.ok(added.includes(`ADD VALUE IF NOT EXISTS '${s}'`), s);
  assert.ok(!/CREATE|ALTER TABLE|CONSTRAINT/.test(mig + added), "enum values go in a migration of their own (PostgreSQL cannot use a new value in the same transaction)");
});

test("the lifecycle migration backs up the rules in code", () => {
  const sql = read("prisma/migrations/20261221000001_lead_lifecycle/migration.sql");
  assert.ok(sql.includes('ADD COLUMN "heldFromStage" "LeadStage"') && sql.includes('ADD COLUMN "closeReason" TEXT'));
  assert.ok(/stage" NOT IN \('CANCELLED', 'ON_HOLD'\)[^;]*closeReason/.test(sql), "CANCELLED and ON_HOLD need a reason");
  assert.ok(sql.includes(`("stage" = 'ON_HOLD') = ("heldFromStage" IS NOT NULL)`), "only a paused lead has a heldFromStage");
  assert.ok(sql.includes(`'WON', 'DELIVERY', 'COMPLETED', 'LOST', 'CANCELLED'`) && sql.includes(`"stage" = 'ON_HOLD' OR`), "closedAt follows the closed stages and a paused lead is exempt");
  assert.ok(!/DROP COLUMN|DROP TABLE|DELETE|UPDATE "Lead"/.test(sql), "nothing is dropped or rewritten");
  const schema = read("prisma/schema.prisma");
  assert.ok(/closeReason\s+String\?/.test(schema) && /heldFromStage\s+LeadStage\?/.test(schema));
});

// ---- DELIVERY and COMPLETED are system-set ----------------------------------------------------------------

test("DELIVERY and COMPLETED can never be chosen by hand, by anyone, from any stage", () => {
  assert.deepEqual(SYSTEM_STAGES, ["DELIVERY", "COMPLETED"]);
  for (const who of [owner, head]) for (const from of LEAD_STAGES) for (const to of SYSTEM_STAGES) {
    const d = decideStage(who, lead(from, "WON"), to, "reason");
    assert.equal(d.ok, false, `${from} -> ${to}`);
    if (!d.ok && from !== to) assert.equal(d.code, "SYSTEM_STAGE", `${from} -> ${to}`);
    assert.ok(!allowedNextStages(who, lead(from, "WON")).includes(to), `the form must not offer ${to} from ${from}`);
  }
});

test("a completed deal has no manual moves; a cancelled one is final; a deal in delivery can only be paused or cancelled (slice 1.3)", () => {
  assert.deepEqual(allowedNextStages(head, lead("DELIVERY")), ["ON_HOLD", "CANCELLED"]);
  for (const to of LEAD_STAGES) assert.equal(decideStage(head, lead("DELIVERY"), to, "x").ok, to === "ON_HOLD" || to === "CANCELLED", `DELIVERY -> ${to}`);
  for (const s of ["COMPLETED", "CANCELLED"]) {
    assert.deepEqual(allowedNextStages(head, lead(s)), [], s);
    for (const to of LEAD_STAGES) assert.equal(decideStage(head, lead(s), to, "x").ok, false, `${s} -> ${to}`);
  }
});

// ---- pausing --------------------------------------------------------------------------------------------

test("an open or won deal can be paused, with a reason, and remembers nothing but the stage it left", () => {
  for (const from of HOLDABLE_STAGES) {
    assert.ok(allowedNextStages(owner, lead(from)).includes("ON_HOLD"), from);
    const none = decideStage(owner, lead(from), "ON_HOLD");
    assert.equal(!none.ok && none.code, "REASON_REQUIRED", from);
    assert.equal(!decideStage(owner, lead(from), "ON_HOLD", "   ").ok, true, from);
    const d = decideStage(owner, lead(from), "ON_HOLD", " client asked to wait ");
    assert.deepEqual(d, { ok: true, to: "ON_HOLD", reason: "client asked to wait", closes: false, reopens: false, holds: true, resumes: false, closedAt: "keep" }, from);
  }
});

test("a deal in delivery can be paused now that its open work is flagged (slice 1.3); COMPLETED, LOST and CANCELLED cannot", () => {
  assert.equal(decideStage(head, lead("DELIVERY"), "ON_HOLD", "x").ok, true);
  for (const s of ["COMPLETED", "LOST", "CANCELLED"]) assert.equal(decideStage(head, lead(s), "ON_HOLD", "x").ok, false, s);
});

test("a paused deal resumes to exactly the stage it paused from, with no reason needed", () => {
  for (const from of HOLDABLE_STAGES) {
    const l = lead("ON_HOLD", from);
    assert.deepEqual(allowedNextStages(owner, l), [from, from === "WON" || from === "DELIVERY" ? "CANCELLED" : "LOST"], from);
    const d = decideStage(owner, l, from);
    assert.ok(d.ok && d.resumes && d.reason === null && d.holds === false, from);
  }
});

test("resuming never moves a deal to a different stage than it paused from", () => {
  const l = lead("ON_HOLD", "QUALIFIED");
  for (const to of ["NEW", "CONTACTED", "PROPOSAL", "WON"]) assert.equal(decideStage(head, l, to, "x").ok, false, to);
  const back = decideStage(owner, l, "QUALIFIED");
  assert.ok(back.ok && back.resumes && back.closedAt === "keep" && back.reason === null);
});

test("resuming a paused WON deal keeps the date it was won; ending it stamps a new close date", () => {
  const back = decideStage(owner, lead("ON_HOLD", "WON"), "WON");
  assert.ok(back.ok && back.resumes && back.closedAt === "keep", "the stored closedAt is left alone");
  const cancel = decideStage(owner, lead("ON_HOLD", "WON"), "CANCELLED", "client withdrew");
  assert.ok(cancel.ok && cancel.closedAt === "now" && cancel.closes);
  const lost = decideStage(owner, lead("ON_HOLD", "CONTACTED"), "LOST", "no budget");
  assert.ok(lost.ok && lost.closedAt === "now");
});

test("a paused lead with no recorded origin, or an impossible one, offers nothing rather than guessing", () => {
  for (const bad of [null, undefined, "", "ON_HOLD", "COMPLETED", "LOST", "toString", "__proto__"]) {
    assert.deepEqual(allowedNextStages(head, lead("ON_HOLD", bad as string | null)), [], String(bad));
  }
});

// ---- cancelling --------------------------------------------------------------------------------------------

test("only a won deal can be cancelled, and it needs a reason; an open deal is LOST instead", () => {
  const none = decideStage(owner, lead("WON"), "CANCELLED");
  assert.equal(!none.ok && none.code, "REASON_REQUIRED");
  assert.deepEqual(decideStage(owner, lead("WON"), "CANCELLED", " signed off elsewhere "), { ok: true, to: "CANCELLED", reason: "signed off elsewhere", closes: true, reopens: false, holds: false, resumes: false, closedAt: "now" });
  for (const s of OPEN_STAGES) assert.equal(decideStage(owner, lead(s), "CANCELLED", "x").ok, false, s);
});

test("every stage that ends or pauses a deal asks for a reason, with its own wording, and an over-long one is refused", () => {
  assert.deepEqual([...REASON_STAGES], ["LOST", "CANCELLED", "ON_HOLD"]);
  const msgs = new Set<string>();
  for (const [from, to] of [["NEW", "LOST"], ["WON", "CANCELLED"], ["NEW", "ON_HOLD"]] as const) {
    const d = decideStage(owner, lead(from), to);
    assert.ok(!d.ok && d.code === "REASON_REQUIRED"); msgs.add(d.message);
    const long = decideStage(owner, lead(from), to, "x".repeat(1001));
    assert.ok(!long.ok && long.code === "REASON_REQUIRED" && /too long/.test(long.message));
  }
  assert.equal(msgs.size, 3);
});

test("only the owner or the Sales head may do any of it", () => {
  for (const [from, to] of [["NEW", "ON_HOLD"], ["WON", "CANCELLED"], ["NEW", "LOST"]] as const) {
    const d = decideStage(other, lead(from), to, "x");
    assert.ok(!d.ok && d.code === "FORBIDDEN", `${from} -> ${to}`);
  }
  assert.deepEqual(allowedNextStages(other, lead("WON")), []);
  assert.ok(decideStage(head, lead("WON"), "CANCELLED", "x").ok, "the Sales head may act on any deal");
});

test("only the Sales head can still reopen a lost lead; LOST cannot be paused or cancelled", () => {
  assert.deepEqual(allowedNextStages(head, lead("LOST")), ["NEW"]);
  assert.deepEqual(allowedNextStages(owner, lead("LOST")), []);
  assert.deepEqual(decideStage(head, lead("LOST"), "NEW"), { ok: true, to: "NEW", reason: null, closes: false, reopens: true, holds: false, resumes: false, closedAt: "clear" });
});

// ---- the rest of the app agrees ----------------------------------------------------------------------------

test("a paused deal is not an open lead: no follow-up, but it is not closed either", () => {
  assert.equal(isOpenStage("ON_HOLD"), false);
  assert.equal(followUpState({ stage: "ON_HOLD", nextFollowUpAt: null }, "2026-11-11"), "closed");
});

test("D9: a delivery handover starts from a WON deal only", () => {
  assert.deepEqual(HANDOVER_STAGES, ["WON"]);
  for (const s of LEAD_STAGES) assert.equal(canHandOverLead(owner, lead(s)), s === "WON", s);
});

test("D10: won, in delivery and completed all count as won; cancelled and paused count as neither", () => {
  const groups = [{ key: "WON", count: 2 }, { key: "DELIVERY", count: 3 }, { key: "COMPLETED", count: 1 }, { key: "LOST", count: 4 }, { key: "CANCELLED", count: 9 }, { key: "ON_HOLD", count: 9 }];
  assert.deepEqual(closedOutcomes(groups), { won: 6, lost: 4 });
  assert.equal(winRatePercent(6, 4), 60);
  assert.deepEqual(closedOutcomes([]), { won: 0, lost: 0 });
});

test("the breakdown lists every stage, counts only the open ones as the open pipeline, and sorts ON_HOLD after them", () => {
  const rows = stageBreakdown([{ stage: "ON_HOLD", count: 5 }, { stage: "NEW", count: 2 }, { stage: "DELIVERY", count: 3 }]);
  assert.equal(rows.length, 13);
  assert.equal(openLeadTotal(rows), 2);
  assert.deepEqual(rows.filter((r) => r.open).map((r) => r.stage), ["NEW", "RESEARCHING", "CONTACTED", "QUALIFIED", "MEETING", "PROPOSAL", "NEGOTIATION"]);
  assert.equal(rows.find((r) => r.stage === "ON_HOLD")?.count, 5);
});

test("the pipeline page uses the shared won/lost rule, and leaving staff keeps the leads of a paused deal moving", () => {
  const page = read("app/pipeline/page.tsx");
  assert.ok(page.includes("closedOutcomes(closed)") && page.includes("[...WON_STAGES, \"LOST\"]"));
  assert.ok(!/countFor\(closed, "WON"\)/.test(page), "no hard-coded WON count");
  for (const f of ["lib/offboarding-server.ts", "app/admin/users/actions.ts"]) {
    const s = read(f);
    assert.ok(s.includes("stage: { notIn: [...CLOSED_STAGES] }"), f);
    assert.ok(!/notIn: \["WON", "LOST"\]/.test(s), f);
  }
});

test("the workflow writes the new columns and leaves closedAt alone when pausing or resuming", () => {
  const w = read("lib/workflow-server.ts");
  const t = read("lib/workflow.ts");
  assert.ok(w.includes('s.closedAt === "keep" ? {}'), "closedAt is untouched on hold and resume");
  assert.ok(w.includes("closeReason: s.closeReason"));
  assert.ok(t.includes('closeReason: to === "CANCELLED" || to === "ON_HOLD" ? reason : null'));
  assert.ok(t.includes("heldFromStage: holds ? from : null"), "the origin is cleared the moment the deal moves on");
  assert.ok(w.includes("where: { id: e.leadId, stage: { in: e.guard } }"), "still guarded on the stage that was read");
  assert.ok(read("app/leads/actions.ts").includes("applyEffects(tx, dec.effects, user.id)"), "the action only applies what the workflow decided");
});

test("every stage has a badge style", () => {
  const css = read("app/globals.css");
  for (const s of LEAD_STAGES) assert.ok(css.includes(`.badge.ld-${s.toLowerCase()}`) || s === "NEW", s);
});
