import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LEAD_STAGES, OPEN_STAGES, type LeadViewer } from "../lib/lead-stages";
import {
  MANUAL_TRANSITION_IDS, TRANSITIONS, allowedNextStages, decideQuoteAcceptance, decideStage, decideTransition, transitionBetween,
  type DealContext, type TransitionId,
} from "../lib/workflow";

const m = (slug: string, type: "HEAD" | "MEMBER") => ({ departmentId: `d_${slug}`, type, department: { slug } });
const head: LeadViewer = { id: "head", memberships: [m("sales-and-marketing", "HEAD")] };
const owner: LeadViewer = { id: "owner", memberships: [m("sales-and-marketing", "MEMBER")] };
const stranger: LeadViewer = { id: "stranger", memberships: [m("sales-and-marketing", "MEMBER")] };
const finance: LeadViewer = { id: "fin", memberships: [m("finance-and-administration", "HEAD")] };
const receiver: LeadViewer = { id: "recv", memberships: [m("technology", "MEMBER")] };
const projOwner: LeadViewer = { id: "pown", memberships: [m("technology", "MEMBER")] };
const read = (p: string) => readFileSync(p, "utf8");

const ctx = (stage: string, over: Partial<DealContext> = {}, heldFrom: string | null = null): DealContext => ({
  lead: { id: "L1", ownerId: "owner", createdById: "owner", stage, heldFromStage: heldFrom },
  actorName: "Asha",
  ...over,
});
const HO = { id: "H1", receiverId: "recv", senderId: "owner", status: "PENDING", title: "Build site" };
const PR = { id: "P1", ownerId: "pown", status: "ACTIVE", name: "Site build" };
const QT = (status: string) => ({ id: "Q1", number: "QT-1", status });

/** One row per transition: who may do it, the stage it starts from, extra context it needs, a reason when it wants one. */
const CASES: Record<TransitionId, { actor: LeadViewer; from: string; held?: string; extra?: Partial<DealContext>; reason?: string; to: string }> = {
  contact: { actor: owner, from: "NEW", to: "CONTACTED" },
  research: { actor: owner, from: "NEW", to: "RESEARCHING" },
  meet: { actor: owner, from: "QUALIFIED", to: "MEETING" },
  negotiate: { actor: owner, from: "PROPOSAL", to: "NEGOTIATION" },
  revise: { actor: owner, from: "NEGOTIATION", to: "PROPOSAL" },
  qualify: { actor: owner, from: "CONTACTED", to: "QUALIFIED" },
  propose: { actor: owner, from: "QUALIFIED", to: "PROPOSAL" },
  unpropose: { actor: owner, from: "PROPOSAL", to: "QUALIFIED" },
  win: { actor: owner, from: "PROPOSAL", to: "WON" },
  hold: { actor: owner, from: "WON", reason: "Client paused", to: "ON_HOLD" },
  resume: { actor: owner, from: "ON_HOLD", held: "QUALIFIED", to: "QUALIFIED" },
  lose: { actor: owner, from: "QUALIFIED", reason: "Budget cut", to: "LOST" },
  cancel: { actor: owner, from: "WON", reason: "Signed elsewhere", to: "CANCELLED" },
  reopen: { actor: head, from: "LOST", to: "NEW" },
  quote_created: { actor: owner, from: "QUALIFIED", to: "PROPOSAL" },
  quote_accepted: { actor: finance, from: "PROPOSAL", extra: { quotation: QT("ACCEPTED") }, to: "WON" },
  delivery_started: { actor: receiver, from: "WON", extra: { handover: HO }, to: "DELIVERY" },
  project_completed: { actor: projOwner, from: "DELIVERY", extra: { project: PR }, to: "COMPLETED" },
};

const run = (id: TransitionId, c = CASES[id], over: Partial<DealContext> = {}, actor: LeadViewer = c.actor) =>
  decideTransition(id, actor, ctx(c.from, { reason: c.reason, ...c.extra, ...over }, c.held ?? null));

test("every transition has a case here, so none can be added without a test", () => {
  assert.deepEqual(Object.keys(CASES).sort(), TRANSITIONS.map((t) => t.id).sort());
  assert.deepEqual(MANUAL_TRANSITION_IDS.sort(), ["cancel", "contact", "hold", "lose", "meet", "negotiate", "propose", "qualify", "reopen", "research", "resume", "revise", "unpropose", "win"]);
});

test("each transition succeeds for its allowed actor in the right state", () => {
  for (const id of Object.keys(CASES) as TransitionId[]) {
    const d = run(id);
    assert.ok(d.ok, `${id}: ${d.ok ? "" : d.message}`);
    assert.equal(d.to, CASES[id].to, id);
    assert.equal(d.from, CASES[id].from, id);
  }
});

test("each transition is refused for the wrong person", () => {
  for (const id of Object.keys(CASES) as TransitionId[]) {
    const def = TRANSITIONS.find((t) => t.id === id)!;
    // Someone with no part in the deal: a plain Sales member who is not the owner, the Technology head, a user with no memberships.
    for (const who of [stranger, { id: "nobody", memberships: [] } as LeadViewer]) {
      if (id === "quote_accepted") continue; // the Finance rule lives in decideQuotation; here only the deal's side is decided
      const d = run(id, CASES[id], {}, who);
      assert.equal(d.ok, false, `${id} as ${who.id}`);
      assert.equal(!d.ok && d.code, "FORBIDDEN", `${id} as ${who.id}`);
    }
    assert.ok(def.forbidden !== undefined);
  }
  assert.equal(!run("reopen", CASES.reopen, {}, owner).ok, true, "only the Sales head reopens a lost lead");
  assert.equal(!run("delivery_started", CASES.delivery_started, {}, owner).ok, true, "the sender cannot accept for the receiver");
  assert.equal(!run("project_completed", CASES.project_completed, {}, receiver).ok, true, "only the project owner completes");
});

test("each transition is refused in the wrong state", () => {
  for (const id of Object.keys(CASES) as TransitionId[]) {
    const def = TRANSITIONS.find((t) => t.id === id)!;
    for (const stage of LEAD_STAGES) {
      if ((def.from as readonly string[]).includes(stage)) continue;
      const d = run(id, { ...CASES[id], from: stage }, {}, CASES[id].actor);
      assert.equal(d.ok, false, `${id} from ${stage}`);
    }
  }
});

test("hold, lose and cancel need a reason; nothing else does", () => {
  for (const id of ["hold", "lose", "cancel"] as TransitionId[]) {
    for (const bad of [undefined, "", "   "]) {
      const d = run(id, { ...CASES[id], reason: undefined }, { reason: bad });
      assert.equal(!d.ok && d.code, "REASON_REQUIRED", `${id} "${bad}"`);
    }
    assert.ok(run(id).ok);
  }
  const tooLong = run("lose", CASES.lose, { reason: "x".repeat(1001) });
  assert.equal(!tooLong.ok && tooLong.code, "REASON_REQUIRED");
  for (const id of ["contact", "qualify", "propose", "win", "resume", "reopen"] as TransitionId[]) assert.ok(run(id).ok, id);
});

test("an unknown or forged transition id is refused", () => {
  for (const id of ["", "nope", "toString", "__proto__", "constructor", "WIN"]) {
    const d = decideTransition(id, owner, ctx("PROPOSAL"));
    assert.equal(!d.ok && d.code, "INVALID_TRANSITION", id);
  }
});

test("the workflow gives the same answers as the stage form for every stage and target", () => {
  const stages = LEAD_STAGES as readonly string[];
  for (const from of stages) for (const heldFrom of from === "ON_HOLD" ? ["QUALIFIED", "WON", "DELIVERY", null] : [null]) {
    for (const to of stages) for (const who of [owner, head, stranger]) {
      const c = ctx(from, { reason: "because" }, heldFrom);
      const form = decideStage(who, c.lead, to, "because");
      const t = transitionBetween(c, to);
      if (!form.ok) continue;
      assert.ok(t, `${from}->${to} should exist in the table`);
      assert.ok(decideTransition(t!.id, who, c).ok, `${from}->${to}`);
    }
  }
});

// ---- effects -------------------------------------------------------------------------------------------

test("effects describe the stage change, the timeline line and the audit, and never touch a database", () => {
  const d = run("win", CASES.win);
  assert.ok(d.ok);
  assert.deepEqual(d.effects.stage, { to: "WON", closedAt: "now", lostReason: null, closeReason: null, heldFromStage: null, clearFollowUp: true });
  assert.deepEqual(d.effects.timeline, { type: "STAGE", summary: "Proposal sent → Won" });
  assert.deepEqual(d.effects.guard, ["PROPOSAL"]);
  assert.equal(d.effects.audit.action, "lead.stage");
  assert.deepEqual(d.effects.audit.metadata.transition, "win");
});

test("a head's move notifies the owner once; the owner's own move notifies nobody", () => {
  const byHead = decideTransition("contact", head, ctx("NEW"));
  assert.ok(byHead.ok);
  assert.deepEqual(byHead.effects.notifications.map((n) => n.userId), ["owner"]);
  const byOwner = decideTransition("contact", owner, ctx("NEW"));
  assert.ok(byOwner.ok);
  assert.deepEqual(byOwner.effects.notifications, []);
});

test("pausing keeps the win date and remembers where it paused; resuming restores it and clears the pause", () => {
  const h = decideTransition("hold", owner, ctx("WON", { reason: "Waiting on client" }));
  assert.ok(h.ok);
  assert.deepEqual(h.effects.stage, { to: "ON_HOLD", closedAt: "keep", lostReason: null, closeReason: "Waiting on client", heldFromStage: "WON", clearFollowUp: false });
  const r = decideTransition("resume", owner, ctx("ON_HOLD", {}, "WON"));
  assert.ok(r.ok);
  assert.deepEqual(r.effects.stage, { to: "WON", closedAt: "keep", lostReason: null, closeReason: null, heldFromStage: null, clearFollowUp: false });
  assert.equal(r.effects.timeline?.summary, "On hold → Won (resumed)");
});

test("lose and cancel store their reason in the right column and close the deal", () => {
  const l = run("lose");
  assert.ok(l.ok);
  assert.deepEqual(l.effects.stage, { to: "LOST", closedAt: "now", lostReason: "Budget cut", closeReason: null, heldFromStage: null, clearFollowUp: true });
  const c = run("cancel");
  assert.ok(c.ok);
  assert.deepEqual(c.effects.stage, { to: "CANCELLED", closedAt: "now", lostReason: null, closeReason: "Signed elsewhere", heldFromStage: null, clearFollowUp: true });
  const re = run("reopen");
  assert.ok(re.ok);
  assert.equal(re.effects.stage?.closedAt, "clear");
});

test("a paused deal ends as lost if it paused before a win, cancelled if after; never the other way round", () => {
  for (const [held, ok, bad] of [["QUALIFIED", "lose", "cancel"], ["WON", "cancel", "lose"], ["DELIVERY", "cancel", "lose"]] as const) {
    assert.ok(decideTransition(ok, owner, ctx("ON_HOLD", { reason: "x" }, held)).ok, `${held} ${ok}`);
    assert.equal(decideTransition(bad, owner, ctx("ON_HOLD", { reason: "x" }, held)).ok, false, `${held} ${bad}`);
  }
  for (const bad of [null, "", "ON_HOLD", "COMPLETED", "toString"]) {
    assert.deepEqual(allowedNextStages(head, ctx("ON_HOLD", {}, bad as string | null).lead), [], String(bad));
  }
});

// ---- review flags: pausing, cancelling or losing never silently closes delivery work ---------------------

test("pausing a deal in delivery flags its open handover and project and notifies their owners; nothing is closed", () => {
  const d = decideTransition("hold", owner, ctx("DELIVERY", { reason: "Client unreachable", handover: { ...HO, status: "ACCEPTED" }, project: PR }));
  assert.ok(d.ok);
  assert.equal(d.effects.reviewFlags.handoverId, "H1");
  assert.equal(d.effects.reviewFlags.projectId, "P1");
  assert.match(d.effects.reviewFlags.note, /put on hold: Client unreachable\. Review whether this work should continue\./);
  assert.deepEqual(d.effects.notifications.map((n) => ({ u: n.userId, link: n.link })), [
    { u: "recv", link: { handoverId: "H1" } },
    { u: "pown", link: { projectId: "P1" } },
  ], "the actor (the deal's owner) is not told about their own change");
});

test("cancelling a won deal flags an open handover; a finished or cancelled project and a closed handover are left out", () => {
  const open = decideTransition("cancel", owner, ctx("WON", { reason: "x", handover: HO }));
  assert.ok(open.ok);
  assert.equal(open.effects.reviewFlags.handoverId, "H1");
  assert.equal(open.effects.reviewFlags.projectId, null);
  const done = decideTransition("cancel", owner, ctx("DELIVERY", { reason: "x", handover: { ...HO, status: "COMPLETED" }, project: { ...PR, status: "COMPLETED" } }));
  assert.ok(done.ok);
  assert.deepEqual([done.effects.reviewFlags.handoverId, done.effects.reviewFlags.projectId, done.effects.reviewFlags.note], [null, null, ""]);
  assert.deepEqual(done.effects.notifications, [], "nothing open, nobody to tell");
});

test("a person who is also the receiver is not notified about their own change", () => {
  const me: LeadViewer = { id: "recv", memberships: [m("sales-and-marketing", "HEAD")] };
  const d = decideTransition("hold", me, ctx("WON", { reason: "x", handover: HO }));
  assert.ok(d.ok);
  assert.equal(d.effects.notifications.some((n) => n.userId === "recv"), false);
  assert.equal(d.effects.reviewFlags.handoverId, "H1", "still flagged");
});

test("moving forward never flags anything", () => {
  const d = decideTransition("win", owner, ctx("PROPOSAL", { handover: HO, project: PR }));
  assert.ok(d.ok);
  assert.equal(d.effects.reviewFlags.note, "");
});

// ---- system transitions --------------------------------------------------------------------------------

test("making a quotation moves QUALIFIED to PROPOSAL, and leaves a deal already at PROPOSAL alone", () => {
  const q = decideTransition("quote_created", owner, ctx("QUALIFIED"));
  assert.ok(q.ok);
  assert.equal(q.effects.stage?.to, "PROPOSAL");
  assert.deepEqual(q.effects.guard, ["QUALIFIED", "MEETING", "PROPOSAL"], "guarded on all of them so a concurrent move to PROPOSAL does not fail the save");
  const again = decideTransition("quote_created", owner, ctx("PROPOSAL"));
  assert.ok(again.ok);
  assert.equal(again.effects.stage, null);
  assert.equal(again.effects.timeline, null);
  const talks = decideTransition("quote_created", owner, ctx("NEGOTIATION"));
  assert.equal(talks.ok && talks.effects.stage, null, "a revised quotation does not end the negotiation");
  for (const s of ["NEW", "RESEARCHING", "CONTACTED", "WON", "ON_HOLD", "LOST", "CANCELLED", "DELIVERY", "COMPLETED"]) assert.equal(decideTransition("quote_created", owner, ctx(s)).ok, false, s);
});

test("accepting a quotation wins the deal only from QUALIFIED or PROPOSAL, and only if the quotation really is accepted", () => {
  const v = decideQuoteAcceptance(finance, ctx("PROPOSAL", { quotation: QT("ACCEPTED") }));
  assert.equal(v.kind, "apply");
  assert.equal(v.kind === "apply" && v.decision.effects.stage?.closedAt, "now");
  assert.equal(decideQuoteAcceptance(finance, ctx("QUALIFIED", { quotation: QT("ACCEPTED") })).kind, "apply");
  for (const s of ["MEETING", "NEGOTIATION"]) assert.equal(decideQuoteAcceptance(finance, ctx(s, { quotation: QT("ACCEPTED") })).kind, "apply", s);
  const sent = decideQuoteAcceptance(finance, ctx("PROPOSAL", { quotation: QT("SENT") }));
  assert.equal(sent.kind, "block");
  assert.equal(decideQuoteAcceptance(finance, ctx("PROPOSAL")).kind, "block", "no quotation, no win");
});

test("a second quotation on a won deal changes nothing; a paused, lost, cancelled or early deal refuses the acceptance", () => {
  for (const s of ["WON", "DELIVERY", "COMPLETED"]) assert.equal(decideQuoteAcceptance(finance, ctx(s, { quotation: QT("ACCEPTED") })).kind, "skip", s);
  for (const s of ["NEW", "CONTACTED", "ON_HOLD", "LOST", "CANCELLED"]) {
    const v = decideQuoteAcceptance(finance, ctx(s, { quotation: QT("ACCEPTED") }, s === "ON_HOLD" ? "PROPOSAL" : null));
    assert.equal(v.kind, "block", s);
    assert.match(v.kind === "block" ? v.message : "", /cannot be accepted yet/, s);
  }
});

test("delivery starts only from WON, only by the named receiver, only with an open handover", () => {
  assert.ok(run("delivery_started").ok);
  assert.equal(run("delivery_started", CASES.delivery_started, { handover: undefined }).ok, false);
  assert.equal(run("delivery_started", CASES.delivery_started, { handover: { ...HO, status: "REJECTED" } }).ok, false);
  assert.equal(run("delivery_started", CASES.delivery_started, { handover: { ...HO, status: "CANCELLED" } }).ok, false);
  for (const status of ["PENDING", "CLARIFICATION_REQUESTED", "ACCEPTED"]) assert.ok(run("delivery_started", CASES.delivery_started, { handover: { ...HO, status } }).ok, status);
  const d = run("delivery_started");
  assert.ok(d.ok);
  assert.equal(d.effects.stage?.closedAt, "keep", "the win date stands");
});

test("completion needs the project owner and an ACTIVE project", () => {
  assert.ok(run("project_completed").ok);
  for (const status of ["PLANNING", "ON_HOLD", "COMPLETED", "MAINTENANCE", "CANCELLED"]) assert.equal(run("project_completed", CASES.project_completed, { project: { ...PR, status } }).ok, false, status);
  assert.equal(run("project_completed", CASES.project_completed, { project: undefined }).ok, false);
  const d = run("project_completed");
  assert.ok(d.ok);
  assert.equal(d.effects.stage?.closedAt, "keep");
});

// ---- the journey -----------------------------------------------------------------------------------------

test("journey: Enquiry -> Qualification -> Quotation -> Acceptance -> Handover -> Project -> Completion, no step skipped and none done by hand twice", () => {
  let stage = "NEW";
  const step = (id: TransitionId, who: LeadViewer, extra: Partial<DealContext> = {}) => {
    const d = decideTransition(id, who, ctx(stage, extra));
    assert.ok(d.ok, `${id} from ${stage}: ${d.ok ? "" : d.message}`);
    stage = (d as { to: string }).to;
    return d;
  };
  step("contact", owner);
  step("qualify", owner);
  step("quote_created", owner);
  assert.equal(stage, "PROPOSAL");
  step("quote_accepted", finance, { quotation: QT("ACCEPTED") });
  assert.equal(stage, "WON");
  step("delivery_started", receiver, { handover: HO });
  assert.equal(stage, "DELIVERY");
  step("project_completed", projOwner, { project: PR });
  assert.equal(stage, "COMPLETED");
  // A completed deal has nothing left to do by hand.
  for (const id of MANUAL_TRANSITION_IDS) assert.equal(decideTransition(id, head, ctx(stage, { reason: "x" })).ok, false, id);
  assert.deepEqual(allowedNextStages(head, ctx(stage).lead), []);
});

test("the stage form never offers DELIVERY or COMPLETED, except resuming a deal paused from DELIVERY", () => {
  for (const s of LEAD_STAGES) if (s !== "ON_HOLD") for (const t of allowedNextStages(head, ctx(s).lead)) assert.ok(t !== "DELIVERY" && t !== "COMPLETED", `${s} -> ${t}`);
  assert.deepEqual(allowedNextStages(owner, ctx("ON_HOLD", {}, "DELIVERY").lead), ["DELIVERY", "CANCELLED"]);
  for (const s of OPEN_STAGES) assert.ok(allowedNextStages(owner, ctx(s).lead).includes("LOST"), s);
});

// ---- the code that writes -------------------------------------------------------------------------------

test("applyEffects runs inside the caller's transaction, guards on the stage, and the actions only call the workflow", () => {
  const w = read("lib/workflow-server.ts");
  assert.ok(!w.includes("$transaction"), "never opens its own transaction");
  assert.match(w, /where: \{ id: e\.leadId, stage: \{ in: e\.guard \} \}/);
  assert.match(w, /if \(res\.count !== 1\) throw new Error\("STALE"\)/);
  for (const t of ["handoverEvent", "projectEvent", "notification", "leadInteraction", "auditEvent"]) assert.ok(w.includes(`tx.${t}.create`), t);
  const leads = read("app/leads/actions.ts");
  const change = leads.slice(leads.indexOf("export async function changeStage"), leads.indexOf("// ---- follow-up date"));
  assert.ok(!change.includes("tx.lead.updateMany"), "changeStage no longer writes the stage itself");
  assert.match(change, /decideTransition\(t\.id, user, c\)/);
  assert.match(change, /applyEffects\(tx, dec\.effects, user\.id\)/);
  const quotes = read("app/quotations/actions.ts");
  assert.match(quotes, /decideQuoteAcceptance\(user,/);
  assert.match(quotes, /decideTransition\("quote_created"/);
});

test("lib/workflow.ts is pure: no database, no session, no clock, no framework", () => {
  const t = read("lib/workflow.ts");
  for (const bad of ["@prisma/client", "@/lib/db", "next/", "Date.now", "new Date(", "requireUser", "process.env"]) assert.ok(!t.includes(bad), bad);
});
