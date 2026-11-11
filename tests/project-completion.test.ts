import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { LeadViewer } from "../lib/lead-stages";
import { decideProjectCompletion, decideTransition, financeInvoiceNotice, type DealContext } from "../lib/workflow";
import { dealTotals, financialStatus, FINANCIAL_LABEL, type DealInvoice } from "../lib/deal-finance";

const m = (slug: string, type: "HEAD" | "MEMBER") => ({ departmentId: `d_${slug}`, type, department: { slug } });
const projOwner: LeadViewer = { id: "pown", memberships: [m("technology", "MEMBER")] };
const techHead: LeadViewer = { id: "thead", memberships: [m("technology", "HEAD")] };
const stranger: LeadViewer = { id: "x", memberships: [m("technology", "MEMBER")] };
const read = (p: string) => readFileSync(p, "utf8");

const PR = { id: "P1", ownerId: "pown", status: "ACTIVE", name: "Site build" };
const deal = (stage: string, project: DealContext["project"] = PR): DealContext => ({
  lead: { id: "L1", ownerId: "owner", createdById: "owner", stage, heldFromStage: null }, actorName: "Dev", project,
});

test("completing the project of a deal in DELIVERY completes the deal and keeps the win date", () => {
  const r = decideProjectCompletion(projOwner, deal("DELIVERY"));
  assert.equal(r.kind, "complete");
  if (r.kind !== "complete") return;
  const fx = r.decision.effects;
  assert.equal(fx.stage?.to, "COMPLETED");
  assert.equal(fx.stage?.closedAt, "keep");
  assert.deepEqual(fx.guard, ["DELIVERY"]);
  assert.match(fx.timeline?.summary ?? "", /Delivery → Completed/);
  assert.ok(fx.notifications.some((n) => n.userId === "owner"), "the Sales owner hears it");
  assert.equal(fx.notifications.some((n) => n.userId === "pown"), false, "the actor is not told about their own click");
});

test("the department head may complete it too, a stranger may not", () => {
  assert.equal(decideProjectCompletion(techHead, deal("DELIVERY", { ...PR, viewerManages: true })).kind, "complete");
  assert.equal(decideProjectCompletion(techHead, deal("DELIVERY")).kind, "skip", "without the project action's own manage check the workflow refuses");
  assert.equal(decideProjectCompletion(stranger, deal("DELIVERY")).kind, "skip");
  assert.equal(decideTransition("project_completed", stranger, deal("DELIVERY")).ok, false);
});

test("a deal that is not in DELIVERY is left alone, so the project can still complete", () => {
  for (const s of ["NEW", "CONTACTED", "QUALIFIED", "PROPOSAL", "WON", "ON_HOLD", "COMPLETED", "LOST", "CANCELLED"]) assert.equal(decideProjectCompletion(projOwner, deal(s)).kind, "skip", s);
  assert.equal(decideProjectCompletion(projOwner, deal("DELIVERY", null)).kind, "skip");
  assert.equal(decideProjectCompletion(projOwner, deal("DELIVERY", { ...PR, status: "MAINTENANCE" })).kind, "skip", "returning from maintenance never re-completes or re-notifies");
});

test("the Finance notice names the client only, and is bounded", () => {
  assert.equal(financeInvoiceNotice(" Acme Ltd "), "Delivery is complete for Acme Ltd: raise the invoice");
  assert.equal(financeInvoiceNotice("   "), "Delivery is complete for a client: raise the invoice");
  assert.ok(financeInvoiceNotice("x".repeat(500)).length < 200);
});

const inv = (status: string, total: number, paid = 0, currency = "INR"): DealInvoice => ({ status, currency, totalMinor: total, paidMinor: paid });

test("financial status: none, invoiced, partially paid, paid", () => {
  assert.equal(financialStatus([]), "none");
  assert.equal(financialStatus([inv("DRAFT", 1000), inv("CANCELLED", 500)]), "none", "drafts and cancelled invoices are not owed");
  assert.equal(financialStatus([inv("SENT", 1000)]), "invoiced");
  assert.equal(financialStatus([inv("PARTIALLY_PAID", 1000, 400)]), "partially_paid");
  assert.equal(financialStatus([inv("PAID", 1000, 1000)]), "paid");
  assert.equal(financialStatus([inv("PAID", 1000, 1000), inv("SENT", 500)]), "partially_paid", "one paid and one unpaid invoice is partly paid");
  assert.equal(financialStatus([inv("PAID", 1000, 1000), inv("SENT", 500), inv("CANCELLED", 900)]), "partially_paid");
  assert.equal(financialStatus([inv("PAID", 1000, 1000), inv("DRAFT", 500)]), "paid", "an unsent draft does not make a paid deal unpaid");
  assert.equal(financialStatus([inv("SENT", 1000), inv("SENT", 500)]), "invoiced");
  for (const s of ["none", "invoiced", "partially_paid", "paid"] as const) assert.ok(FINANCIAL_LABEL[s]);
});

test("currencies are never mixed: paying one does not settle another", () => {
  assert.equal(financialStatus([inv("PAID", 1000, 1000, "USD"), inv("SENT", 1000, 0, "EUR")]), "partially_paid");
  assert.equal(financialStatus([inv("PAID", 1000, 1000, "USD"), inv("PAID", 500, 500, "EUR")]), "paid");
  assert.deepEqual(dealTotals([inv("PAID", 1000, 1000, "USD"), inv("SENT", 1000, 250, "EUR"), inv("SENT", 200, 0, "EUR"), inv("DRAFT", 99, 0, "EUR")]), [
    { currency: "EUR", billedMinor: 1200, paidMinor: 250, outstandingMinor: 950 },
    { currency: "USD", billedMinor: 1000, paidMinor: 1000, outstandingMinor: 0 },
  ]);
});

test("a bad paid amount cannot push a deal into 'paid' or negative", () => {
  assert.equal(financialStatus([inv("SENT", 1000, 5000)]), "paid", "overpayment counts as settled, not more");
  assert.deepEqual(dealTotals([inv("SENT", 1000, 5000)]), [{ currency: "INR", billedMinor: 1000, paidMinor: 1000, outstandingMinor: 0 }]);
  assert.equal(financialStatus([inv("SENT", 1000, -50)]), "invoiced");
});

test("lib/deal-finance.ts is pure", () => {
  const src = read("lib/deal-finance.ts").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(src, /import |new Date|Date\.now|@prisma|next\//);
});

test("write path: the project action moves the deal and tells Finance inside the status transaction, only on a first completion", () => {
  const act = read("app/projects/actions.ts");
  const fn = act.slice(act.indexOf("export async function changeProjectStatus"), act.indexOf("// ---- members"));
  const tx = fn.slice(fn.indexOf("db.$transaction"));
  assert.ok(tx.indexOf("updateMany") < tx.indexOf("decideProjectCompletion"), "after the guarded project update");
  assert.ok(tx.indexOf("decideProjectCompletion") < tx.indexOf("applyEffects"));
  assert.ok(tx.indexOf("applyEffects") < tx.indexOf("deal.delivered"), "Finance is told only after the deal moved");
  assert.match(fn, /ok\.completes && project\.status !== "MAINTENANCE"/);
  assert.match(fn, /viewerManages: true/);
  assert.match(fn, /type: "HEAD", department: \{ slug: FINANCE_SLUG \}, user: \{ status: "ACTIVE" \}, userId: \{ not: user\.id \}/);
  assert.doesNotMatch(fn, /db\.lead\./, "the deal is only touched through the workflow, inside the transaction");
  assert.match(fn, /done\.kind === "complete"/, "a deal that cannot move never stops the project completing");
});

test("an invoice made or sent for a deal never changes the deal's stage", () => {
  const act = read("app/sales-invoices/actions.ts");
  assert.doesNotMatch(act, /applyEffects|decideTransition|decideStage|stage:/);
  assert.match(act, /tx\.lead\.updateMany\(\{ where: \{ id: leadId \}, data: \{ lastActivityAt: new Date\(\) \} \}\)/);
});
