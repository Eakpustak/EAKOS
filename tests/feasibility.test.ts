import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canAnswerFeasibility, canAskFeasibility, currentChecks, feasibilityKindsFor, handoverStop } from "../lib/feasibility";
import { navGroups, type NavCounts } from "../lib/nav";

const at = (n: number) => new Date(2027, 0, n);
const row = (kind: string, status: string, day = 1) => ({ kind, status, createdAt: at(day) });
const u = (id: string, slug: string, type = "MEMBER") => ({ id, systemRole: "MEMBER", memberships: [{ departmentId: slug, type, department: { slug } }] });
const SALES = "sales-and-marketing";

test("a deal is handed over only after a yes, with nothing unanswered or negative; the newest answer counts", () => {
  assert.match(handoverStop([])!, /Nobody has confirmed/);
  assert.match(handoverStop([row("OPERATIONS", "WITHDRAWN")])!, /Nobody has confirmed/, "a withdrawn question is not a yes");
  assert.equal(handoverStop([row("ENGINEERING", "FEASIBLE")]), null, "one team is enough when only one was asked");
  assert.match(handoverStop([row("OPERATIONS", "FEASIBLE"), row("ENGINEERING", "PENDING")])!, /Engineering has not answered/);
  assert.match(handoverStop([row("OPERATIONS", "PENDING")])!, /Operations has not answered/);
  assert.match(handoverStop([row("OPERATIONS", "FEASIBLE"), row("ENGINEERING", "NOT_FEASIBLE")])!, /Engineering said/);
  assert.equal(handoverStop([row("OPERATIONS", "NOT_FEASIBLE", 1), row("OPERATIONS", "FEASIBLE", 2)]), null);
  assert.match(handoverStop([row("OPERATIONS", "NOT_FEASIBLE", 1), row("OPERATIONS", "WITHDRAWN", 2)])!, /not feasible/, "withdrawing a new question does not erase a no");
  assert.equal(currentChecks([row("OPERATIONS", "WITHDRAWN")]).length, 0);
});

test("the deal's owner or the Sales head asks; the head of the asked team answers, never the person who asked", () => {
  const deal = (stage: string) => ({ ownerId: "o", createdById: "c", stage });
  assert.deepEqual(["NEW", "RESEARCHING", "CONTACTED", "QUALIFIED", "MEETING", "PROPOSAL", "NEGOTIATION", "WON", "DELIVERY", "LOST"].filter((s) => canAskFeasibility(u("o", SALES), deal(s))), ["QUALIFIED", "MEETING", "PROPOSAL", "NEGOTIATION", "WON"]);
  assert.equal(canAskFeasibility(u("c", SALES), deal("WON")), false);
  assert.deepEqual(feasibilityKindsFor(u("x", "operations")), [], "a member is not enough");
  assert.deepEqual(feasibilityKindsFor(u("x", "technology", "HEAD")), ["ENGINEERING"]);
  const ops = u("h", "operations", "HEAD");
  assert.equal(canAnswerFeasibility(ops, { kind: "OPERATIONS", requestedById: "o" }), true);
  assert.equal(canAnswerFeasibility(ops, { kind: "ENGINEERING", requestedById: "o" }), false);
  assert.equal(canAnswerFeasibility(ops, { kind: "OPERATIONS", requestedById: "h" }), false);
});

test("the menu shows feasibility checks only to those who answer them", () => {
  const none = {} as NavCounts;
  const has = (v: ReturnType<typeof u>) => navGroups(v, false, none).some((g) => g.items.some((i) => i.href === "/feasibility"));
  assert.deepEqual([has(u("h", "operations", "HEAD")), has(u("h", "technology", "HEAD")), has(u("m", "operations")), has(u("s", SALES, "HEAD"))], [true, true, false, false]);
});

test("the answering page never loads the deal, and the handover asks the gate", () => {
  assert.doesNotMatch(readFileSync("app/feasibility/page.tsx", "utf8"), /lead(Id)?:|organizationName|contactName/);
  assert.match(readFileSync("app/handovers/actions.ts", "utf8"), /handoverStop\(await db\.feasibilityCheck\.findMany/);
});
