import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nextAction, waitingLabel, type NextActionInput } from "../lib/workflow";

const t0 = new Date("2026-11-01T00:00:00Z");
const base: NextActionInput = { stage: "NEW", salesOwner: "Asha", lastActivityAt: t0 };
const na = (o: Partial<NextActionInput>) => nextAction({ ...base, ...o });

test("early stages point at the Sales owner", () => {
  assert.deepEqual([na({}), na({ stage: "CONTACTED" })].map((a) => a?.label), ["Make first contact", "Qualify the lead"]);
  assert.equal(na({})?.owner, "Asha");
  assert.equal(na({ stage: "QUALIFIED", links: { newQuotation: "/q/new" } })?.href, "/q/new");
  assert.equal(na({ stage: "QUALIFIED" })?.href, null, "no link when the viewer may not use it");
});

test("proposal: draft waits on Finance, sent waits on the client follow-up, none asks for the answer", () => {
  assert.equal(na({ stage: "PROPOSAL", quotation: { number: "QUO-1", status: "DRAFT" } })?.owner, "Finance head");
  assert.match(na({ stage: "PROPOSAL", quotation: { number: "QUO-1", status: "SENT" } })?.label ?? "", /Follow up on quotation QUO-1/);
  assert.equal(na({ stage: "PROPOSAL" })?.label, "Record the client's answer");
});

test("won: handover states each name the right person and keep the wait from when it was sent", () => {
  const sentAt = new Date("2026-11-09T00:00:00Z");
  assert.equal(na({ stage: "WON" })?.label, "Hand over for delivery");
  const pending = na({ stage: "WON", handover: { status: "PENDING", receiver: "Ravi", sentAt } })!;
  assert.deepEqual([pending.owner, pending.label, pending.waitingSince], ["Ravi (delivery)", "Accept the delivery request", sentAt]);
  assert.equal(na({ stage: "WON", handover: { status: "CLARIFICATION_REQUESTED", receiver: "Ravi", sentAt } })?.owner, "Asha");
  assert.equal(na({ stage: "WON", handover: { status: "REJECTED", receiver: "Ravi", sentAt } })?.owner, "Asha");
  assert.equal(na({ stage: "WON", handover: { status: "ACCEPTED", receiver: "Ravi", sentAt } })?.label, "Start the project");
});

test("delivery and completed", () => {
  assert.equal(na({ stage: "DELIVERY", project: { status: "ACTIVE", owner: "Ravi" } })?.owner, "Ravi (delivery)");
  assert.equal(na({ stage: "DELIVERY" })?.owner, "Delivery team", "a viewer who cannot see the project still gets a generic answer");
  assert.equal(na({ stage: "COMPLETED", financial: "none" })?.label, "Raise the invoice");
  assert.equal(na({ stage: "COMPLETED" })?.label, "Raise the invoice");
  assert.equal(na({ stage: "COMPLETED", financial: "partially_paid" })?.label, "Collect the payment");
  assert.equal(na({ stage: "COMPLETED", financial: "paid" }), null);
});

test("nothing is expected of a lost or cancelled deal; a paused one asks for a decision", () => {
  assert.equal(na({ stage: "LOST" }), null);
  assert.equal(na({ stage: "CANCELLED" }), null);
  const p = na({ stage: "ON_HOLD", heldFromStage: "DELIVERY" })!;
  assert.match(p.label, /resume or cancel.*Delivery/);
  assert.equal(na({ stage: "bogus" }), null);
});

test("waitingLabel", () => {
  const n = (ms: number) => new Date(t0.getTime() + ms);
  assert.equal(waitingLabel(t0, n(30_000)), "just now");
  assert.equal(waitingLabel(t0, n(10 * 60_000)), "10 minutes");
  assert.equal(waitingLabel(t0, n(3_600_000)), "1 hour");
  assert.equal(waitingLabel(t0, n(5 * 3_600_000)), "5 hours");
  assert.equal(waitingLabel(t0, n(72 * 3_600_000)), "3 days");
  assert.equal(waitingLabel(n(1000), t0), "just now", "a future date never goes negative");
});

test("the page passes only viewer-readable facts and checks before linking", () => {
  const page = readFileSync("app/deals/[id]/page.tsx", "utf8");
  assert.match(page, /nextAction\(\{/);
  assert.match(page, /newQuotation: access\.lead && canQuoteLead/);
  assert.match(page, /newHandover: access\.lead && canHandOverLead/);
  assert.match(page, /financial: deal\.financial/, "null for anyone without finance read");
});
