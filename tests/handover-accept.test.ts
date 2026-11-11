import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { LeadViewer } from "../lib/lead-stages";
import { decideHandoverAcceptance, decideTransition, type DealContext } from "../lib/workflow";
import { decide } from "../lib/handovers";
import { MAX_DESCRIPTION, MAX_NAME, projectDraftFromHandover, resolveProjectOwner } from "../lib/projects";

const m = (slug: string, type: "HEAD" | "MEMBER") => ({ departmentId: `d_${slug}`, type, department: { slug } });
const receiver: LeadViewer = { id: "recv", memberships: [m("technology", "MEMBER")] };
const sender: LeadViewer = { id: "owner", memberships: [m("sales-and-marketing", "MEMBER")] };
const techHead: LeadViewer = { id: "thead", memberships: [m("technology", "HEAD")] };
const otherDept: LeadViewer = { id: "fin", memberships: [m("finance-and-administration", "MEMBER")] };
const read = (p: string) => readFileSync(p, "utf8");

const HO = (status = "PENDING") => ({ id: "H1", receiverId: "recv", senderId: "owner", status, title: "Build site" });
const deal = (stage: string, over: Partial<DealContext> = {}): DealContext => ({
  lead: { id: "L1", ownerId: "owner", createdById: "owner", stage, heldFromStage: null }, handover: HO(), actorName: "Rita", ...over,
});

test("accepting a delivery handover on a WON deal starts delivery: stage, timeline and guard come from the workflow", () => {
  const r = decideHandoverAcceptance(receiver, deal("WON"));
  assert.equal(r.kind, "start");
  if (r.kind !== "start") return;
  const fx = r.decision.effects;
  assert.equal(r.decision.id, "delivery_started");
  assert.equal(fx.stage?.to, "DELIVERY");
  assert.equal(fx.stage?.closedAt, "keep", "the win date is kept");
  assert.deepEqual(fx.guard, ["WON"]);
  assert.match(fx.timeline?.summary ?? "", /Won → Delivery/);
  assert.ok(fx.notifications.some((n) => n.userId === "owner" && "leadId" in n.link), "the Sales owner hears the deal moved");
});

test("clarification-requested and already-accepted handovers still start delivery (the receiver may accept once clarified)", () => {
  for (const s of ["PENDING", "CLARIFICATION_REQUESTED", "ACCEPTED"]) assert.equal(decideHandoverAcceptance(receiver, deal("WON", { handover: HO(s) })).kind, "start", s);
});

test("only the named receiver may start delivery: not the sender, not a department head, not another department", () => {
  for (const v of [sender, techHead, otherDept]) {
    const r = decideHandoverAcceptance(v, deal("WON"));
    assert.equal(r.kind, "block", v.id);
    if (r.kind === "block") assert.match(r.message, /named receiver/);
  }
  // and the system transition itself refuses them too (defence in depth)
  for (const v of [sender, techHead, otherDept]) assert.equal(decideTransition("delivery_started", v, deal("WON")).ok, false, v.id);
});

test("outside WON the receiver check still holds: nobody else gets a project out of someone's handover", () => {
  for (const stage of ["DELIVERY", "COMPLETED", "QUALIFIED", "PROPOSAL"]) {
    for (const v of [sender, techHead, otherDept]) assert.equal(decideHandoverAcceptance(v, deal(stage)).kind, "block", `${stage}/${v.id}`);
  }
});

test("a closed, rejected or missing handover never starts delivery", () => {
  for (const s of ["REJECTED", "CANCELLED", "COMPLETED"]) assert.equal(decideHandoverAcceptance(receiver, deal("WON", { handover: HO(s) })).kind, "block", s);
  assert.equal(decideHandoverAcceptance(receiver, deal("WON", { handover: null })).kind, "block");
});

test("a deal already delivering or completed, or a pre-D9 handover from an open stage, gets its project and keeps its stage", () => {
  for (const s of ["DELIVERY", "COMPLETED", "NEW", "CONTACTED", "QUALIFIED", "PROPOSAL"]) assert.equal(decideHandoverAcceptance(receiver, deal(s)).kind, "project_only", s);
});

test("a paused, lost or cancelled deal refuses the acceptance with a way forward", () => {
  const on = decideHandoverAcceptance(receiver, deal("ON_HOLD", { lead: { id: "L1", ownerId: "owner", createdById: "owner", stage: "ON_HOLD", heldFromStage: "WON" } }));
  const lost = decideHandoverAcceptance(receiver, deal("LOST"));
  const cancelled = decideHandoverAcceptance(receiver, deal("CANCELLED"));
  for (const r of [on, lost, cancelled]) assert.equal(r.kind, "block");
  assert.match((on as { message: string }).message, /resume/);
  assert.match((lost as { message: string }).message, /Sales head to reopen/);
  assert.match((cancelled as { message: string }).message, /final/);
});

test("a second accept is rejected by the handover rules, so it cannot create a second project", () => {
  const h = { status: "ACCEPTED", senderId: "owner", receiverId: "recv" };
  const again = decide(h, "recv", "accept");
  assert.equal(again.ok, false);
  if (!again.ok) assert.equal(again.code, "ALREADY_DONE");
  const bySender = decide({ ...h, status: "PENDING" }, "owner", "accept");
  assert.equal(bySender.ok, false, "the sender cannot accept");
  const byOther = decide({ ...h, status: "PENDING" }, "fin", "accept");
  assert.equal(byOther.ok, false, "a user from another department cannot accept");
  assert.equal(decide({ ...h, status: "PENDING" }, "recv", "accept").ok, true);
});

test("the project owner is the receiver unless another active member of the delivering department is named", () => {
  assert.deepEqual(resolveProjectOwner("recv", "", false), { ok: true, ownerId: "recv" });
  assert.deepEqual(resolveProjectOwner("recv", undefined, false), { ok: true, ownerId: "recv" });
  assert.deepEqual(resolveProjectOwner("recv", "recv", false), { ok: true, ownerId: "recv" });
  assert.deepEqual(resolveProjectOwner("recv", " mate ", true), { ok: true, ownerId: "mate" });
  const bad = resolveProjectOwner("recv", "stranger", false);
  assert.equal(bad.ok, false);
});

test("the project is drafted from the handover: named after it, described by the deliverable, starts in Planning, bounded", () => {
  assert.deepEqual(projectDraftFromHandover({ title: "  Build site ", deliverable: " A 5-page site " }), { name: "Build site", description: "A 5-page site", status: "PLANNING" });
  assert.equal(projectDraftFromHandover({ title: "x".repeat(MAX_NAME + 50), deliverable: "y".repeat(MAX_DESCRIPTION + 50) }).name.length, MAX_NAME);
  assert.equal(projectDraftFromHandover({ title: "x", deliverable: "y".repeat(MAX_DESCRIPTION + 50) }).description?.length, MAX_DESCRIPTION);
  assert.equal(projectDraftFromHandover({ title: "   ", deliverable: "   " }).name, "Delivery project");
  assert.equal(projectDraftFromHandover({ title: "x", deliverable: "   " }).description, null);
});

test("write path: accept starts the project inside the handover transaction, once, and the sender is not told twice", () => {
  const act = read("app/handovers/actions.ts");
  const srv = read("lib/workflow-server.ts");
  const body = act.slice(act.indexOf("export async function actOnHandover"));
  // one transaction, with the project and the stage written inside it, after the guarded status update
  const tx = body.slice(body.indexOf("db.$transaction"));
  assert.ok(tx.indexOf("updateMany") < tx.indexOf("createProjectFromHandover"), "project is created after the guarded handover update succeeds");
  assert.ok(tx.indexOf("createProjectFromHandover") < tx.indexOf("applyEffects"), "stage change follows the project");
  assert.match(body, /startsDelivery = act === "accept" && !!h\.leadId/);
  assert.match(body, /decideHandoverAcceptance/);
  assert.doesNotMatch(body, /db\.project\.create/, "the project is never created outside the transaction");
  assert.match(body, /n\.userId !== h\.senderId/, "the sender is not notified twice");
  assert.match(body, /P2002/, "a repeat is treated as already created");
  assert.match(body, /BLOCKED:/);
  assert.ok(tx.indexOf('acc.kind === "block"') > -1 && tx.indexOf('acc.kind === "block"') < tx.indexOf("createProjectFromHandover"), "the deal is re-checked inside the transaction before the project is written");
  // the helper writes with the caller's transaction and never opens one
  const fn = srv.slice(srv.indexOf("export async function createProjectFromHandover"));
  assert.match(fn, /tx\.project\.create/);
  assert.match(fn, /handoverId: h\.id/);
  assert.doesNotMatch(srv, /\$transaction/);
  // idempotency rests on the unique handover link
  assert.match(read("prisma/schema.prisma"), /handoverId\s+String\?\s+@unique/);
});

test("a handover without a lead keeps the manual project step", () => {
  const act = read("app/handovers/actions.ts");
  assert.match(act, /act === "accept" && !!h\.leadId/);
  assert.match(read("app/handovers/[id]/page.tsx"), /\/projects\/new\?handoverId=/);
});

test("the accept screen offers the owner choice only for a lead's handover, and the action re-checks it server-side", () => {
  const page = read("app/handovers/[id]/page.tsx");
  assert.match(page, /name="projectOwnerId"/);
  assert.match(page, /startsDelivery = actions\.includes\("accept"\) && !!h\.leadId/);
  const act = read("app/handovers/actions.ts");
  assert.match(act, /memberships: \{ some: \{ departmentId: h\.toDepartmentId \} \}/);
  assert.match(act, /status: "ACTIVE"/);
});
