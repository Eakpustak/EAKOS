import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canDecideStep, requestsToDecideWhere, visibleRequestWhere } from "../lib/approval-requests";
import { classifyNotification } from "../lib/delivery-policy";
import { notificationPath } from "../lib/notification-link";

const u = (id: string, type: string) => ({ id, memberships: [{ type }] });

test("only the named approver decides, in their turn, while they lead a department, and never on their own request", () => {
  const s = { approverId: "h", requesterId: "r", state: "OPEN" };
  assert.equal(canDecideStep(u("h", "HEAD"), s), true);
  assert.equal(canDecideStep(u("h", "MEMBER"), s), false);
  assert.equal(canDecideStep(u("x", "HEAD"), s), false);
  assert.equal(canDecideStep(u("h", "HEAD"), { ...s, requesterId: "h" }), false);
  for (const state of ["WAITING", "APPROVED", "REJECTED", "SKIPPED"]) assert.equal(canDecideStep(u("h", "HEAD"), { ...s, state }), false, state);
});

test("a request is visible to the person who asked and the named approvers; there is no administrator exception", () => {
  assert.deepEqual(visibleRequestWhere({ id: "a" }), { OR: [{ requesterId: "a" }, { steps: { some: { approverId: "a" } } }] });
  assert.deepEqual(requestsToDecideWhere(u("a", "MEMBER")), { id: { in: [] } });
  assert.doesNotMatch(readFileSync("lib/approval-requests.ts", "utf8") + readFileSync("lib/services/approvals.ts", "utf8"), /ADMIN|systemRole/);
  for (const f of ["app/requests/[id]/page.tsx", "lib/services/approvals.ts"]) assert.match(readFileSync(f, "utf8"), /visibleRequestWhere\(/, f);
});

test("notifications are confidential outside the app and open the right list", () => {
  assert.equal(classifyNotification("approval.requested"), "CONFIDENTIAL");
  assert.equal(notificationPath({ type: "approval.requested" }), "/requests?view=decide");
  assert.equal(notificationPath({ type: "approval.decided" }), "/requests");
  assert.equal(notificationPath({ type: "feasibility.requested" }), "/feasibility");
  assert.equal(notificationPath({ type: "other" }), null);
});

test("leave, expenses and purchases do not use the new tables", () => {
  for (const f of ["app/leave/actions.ts", "app/expenses/actions.ts", "app/purchases/actions.ts"]) assert.doesNotMatch(readFileSync(f, "utf8"), /approvalRequest|approvalStep/, f);
});
