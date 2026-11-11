import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canAccessDeal, dealAccess, dealRef, parseDealTab, visibleDealTabs, type DealAccessInput } from "../lib/deal-access";
import { buildStageBar } from "../lib/deal-stage-bar";

const SALES = "dept-sales", TECH = "dept-tech", FIN = "dept-fin";
const user = (id: string, memberships: { departmentId: string; type: string; slug: string }[] = []) => ({
  id, memberships: memberships.map((m) => ({ departmentId: m.departmentId, type: m.type, department: { slug: m.slug } })),
});
const owner = user("owner", [{ departmentId: SALES, type: "MEMBER", slug: "sales-and-marketing" }]);
const salesHead = user("sh", [{ departmentId: SALES, type: "HEAD", slug: "sales-and-marketing" }]);
const receiver = user("recv", [{ departmentId: TECH, type: "MEMBER", slug: "technology" }]);
const techHead = user("th", [{ departmentId: TECH, type: "HEAD", slug: "technology" }]);
const stranger = user("x", [{ departmentId: TECH, type: "MEMBER", slug: "technology" }]);
const admin = user("admin");

const deal: DealAccessInput = {
  lead: { ownerId: "owner", createdById: "owner", stage: "DELIVERY" },
  handovers: [{ senderId: "owner", receiverId: "recv", fromDepartmentId: SALES, toDepartmentId: TECH }],
  projects: [{ ownerId: "recv", createdById: "recv", departmentId: TECH, status: "ACTIVE", members: [] }],
  invoiceCount: 1,
};

test("the Sales owner and Sales head open the deal through the lead", () => {
  assert.equal(dealAccess(owner, deal, false).lead, true);
  assert.equal(dealAccess(salesHead, deal, false).lead, true);
});

test("a Technology receiver opens it through the handover and project, not the lead", () => {
  const a = dealAccess(receiver, deal, false);
  assert.deepEqual({ lead: a.lead, handover: a.handover, project: a.project, invoice: a.invoice, any: a.any }, { lead: false, handover: true, project: true, invoice: false, any: true });
  assert.equal(canAccessDeal(techHead, deal, false), true);
});

test("Finance sees a deal only through an invoice it can read", () => {
  const fin = user("fin", [{ departmentId: FIN, type: "HEAD", slug: "finance" }]);
  assert.equal(canAccessDeal(fin, deal, true), true);
  assert.equal(canAccessDeal(fin, { ...deal, invoiceCount: 0 }, true), false, "no invoice, no door");
  assert.equal(canAccessDeal(fin, deal, false), false, "without finance.records.read the invoice grants nothing");
});

test("a stranger and the Administrator role are refused", () => {
  assert.equal(canAccessDeal(stranger, deal, false), false);
  assert.equal(canAccessDeal(admin, deal, false), false);
});

test("someone moved out of Sales loses the lead door at once", () => {
  const moved = user("owner", [{ departmentId: TECH, type: "MEMBER", slug: "technology" }]);
  assert.equal(dealAccess(moved, deal, false).lead, false);
});

test("tabs follow the door that opened: a receiver gets no Sales, Activity or Financials tab", () => {
  assert.deepEqual(visibleDealTabs(dealAccess(receiver, deal, false)), ["overview", "timeline", "delivery"]);
  assert.deepEqual(visibleDealTabs(dealAccess(owner, deal, false)), ["overview", "timeline", "scope", "delivery", "activity"]);
  const fin = dealAccess(user("fin"), deal, true);
  assert.deepEqual(visibleDealTabs(fin), ["overview", "timeline", "scope", "financials"]);
});

test("parseDealTab falls back to overview for anything unknown, including prototype names", () => {
  assert.equal(parseDealTab("timeline"), "timeline");
  assert.equal(parseDealTab("constructor"), "overview");
  assert.equal(parseDealTab(undefined), "overview");
  assert.equal(parseDealTab(""), "overview");
});

test("dealRef is stable, prefixed and uses the end of the id", () => {
  assert.equal(dealRef("clx0abc123def"), "D-123DEF");
  assert.equal(dealRef("clx0abc123def"), dealRef("clx0abc123def"));
  assert.equal(dealRef("!!"), "D-000000");
});

const states = (i: Parameters<typeof buildStageBar>[0]) => buildStageBar(i).steps.map((s) => `${s.key}:${s.state}`).join(" ");

test("stage bar: an early deal is at Lead, then Quote, with the rest locked", () => {
  assert.equal(states({ stage: "NEW" }), "lead:current quote:locked handover:locked project:locked invoice:locked");
  assert.equal(states({ stage: "QUALIFIED" }), "lead:done quote:current handover:locked project:locked invoice:locked");
  assert.equal(states({ stage: "PROPOSAL" }), "lead:done quote:current handover:locked project:locked invoice:locked");
});

test("stage bar: won waits for the handover; delivery has the project current; completed waits for the invoice", () => {
  assert.equal(states({ stage: "WON" }), "lead:done quote:done handover:current project:locked invoice:locked");
  assert.equal(states({ stage: "DELIVERY" }), "lead:done quote:done handover:done project:current invoice:locked");
  assert.equal(states({ stage: "COMPLETED" }), "lead:done quote:done handover:done project:done invoice:current");
  assert.equal(states({ stage: "COMPLETED", financial: "paid" }), "lead:done quote:done handover:done project:done invoice:done");
});

test("stage bar: partly paid keeps Invoice current; a viewer with no finance facts still sees the stage-based bar", () => {
  assert.equal(buildStageBar({ stage: "COMPLETED", financial: "partially_paid" }).steps[4].state, "current");
  assert.equal(buildStageBar({ stage: "DELIVERY", financial: null }).steps[4].state, "locked");
});

test("stage bar: a paused deal keeps the place it paused from and says so", () => {
  const b = buildStageBar({ stage: "ON_HOLD", heldFromStage: "DELIVERY" });
  assert.equal(b.steps.map((s) => s.state).join(), "done,done,done,current,locked");
  assert.match(b.note ?? "", /Paused/);
  assert.equal(buildStageBar({ stage: "ON_HOLD", heldFromStage: null }).steps.some((s) => s.state === "done"), false);
});

test("stage bar: a lost or cancelled deal reaches nothing and says it is closed", () => {
  for (const stage of ["LOST", "CANCELLED"]) {
    const b = buildStageBar({ stage, projectStatus: "ACTIVE", handoverAccepted: true });
    assert.ok(b.steps.every((s) => s.state === "locked"));
    assert.match(b.note ?? "", /closed/);
  }
});

test("stage bar: an accepted handover or a delivered project moves the bar even if the stage lags", () => {
  assert.equal(buildStageBar({ stage: "WON", handoverAccepted: true }).steps[2].state, "done");
  assert.equal(buildStageBar({ stage: "DELIVERY", projectStatus: "MAINTENANCE" }).steps[3].state, "done");
});

test("the pure modules import no database, session or framework", () => {
  for (const f of ["lib/deal-access.ts", "lib/deal-stage-bar.ts"]) {
    const src = readFileSync(f, "utf8");
    assert.doesNotMatch(src, /from "\.\/db"|next\/|next-auth|@prisma\/client|\.\/auth"|\.\/permissions"/, f);
  }
});

test("the deal page: missing and forbidden both 404, lead page only redirects, loader is read-only", () => {
  const page = readFileSync("app/deals/[id]/page.tsx", "utf8");
  assert.match(page, /if \(!deal\) notFound\(\)/);
  assert.ok(existsLoadingAndError());
  const lead = readFileSync("app/leads/[id]/page.tsx", "utf8");
  assert.doesNotMatch(lead, /db\./, "the old lead URL reads nothing");
  assert.match(lead, /redirect\(`\/deals\//);
  const loader = readFileSync("lib/deal-page-server.ts", "utf8");
  assert.doesNotMatch(loader, /\.(create|update|updateMany|delete|upsert)\(/);
  assert.match(loader, /dealAccess\(/);
});

test("the page shows the organisation name only to people who already see the client", () => {
  const loader = readFileSync("lib/deal-page-server.ts", "utf8");
  assert.match(loader, /nameVisible = access\.lead \|\| access\.invoice/);
});

test("the deal page reuses the unchanged lead actions", () => {
  const page = readFileSync("app/deals/[id]/page.tsx", "utf8");
  for (const a of ["changeStage", "createFollowUpTask", "logInteraction", "reassignLead", "setFollowUp"]) assert.ok(page.includes(a), a);
  assert.match(page, /"\.\.\/\.\.\/leads\/actions"/);
});

function existsLoadingAndError(): boolean {
  try { readFileSync("app/deals/[id]/loading.tsx", "utf8"); readFileSync("app/deals/[id]/error.tsx", "utf8"); return true; } catch { return false; }
}
