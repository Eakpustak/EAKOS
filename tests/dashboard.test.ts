import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { OPEN_LEAD_STAGES, approvalQueues, leaveReviewWhere, outstandingLabel, severeNote, visibleWidgets } from "../lib/dashboard";

type M = { departmentId: string; type: string; department: { slug: string } };
const m = (slug: string, type: "MEMBER" | "HEAD" = "MEMBER"): M => ({ departmentId: `d-${slug}`, type, department: { slug } });
const user = (id: string, ...memberships: M[]) => ({ id, memberships });

const plain = user("u1", m("operations"));
const salesIntern = user("u2", m("sales-and-marketing"));
const salesHead = user("u3", m("sales-and-marketing", "HEAD"));
const techMember = user("u4", m("technology"));
const financeHead = user("u5", m("finance-and-administration", "HEAD"));
const opsHead = user("u6", m("operations", "HEAD"));
const nobody = user("u7");

test("a plain member sees only people and projects", () => {
  assert.deepEqual(visibleWidgets(plain), ["employees", "projects"]);
  assert.deepEqual(approvalQueues(plain), []);
});

test("a person with no department sees only the open widgets (an ADMIN role alone grants nothing)", () => {
  assert.deepEqual(visibleWidgets(nobody), ["employees", "projects"]);
});

test("leads appear for Sales members only", () => {
  assert.ok(visibleWidgets(salesIntern).includes("leads"));
  assert.ok(visibleWidgets(salesHead).includes("leads"));
  assert.ok(!visibleWidgets(plain).includes("leads"));
  assert.ok(!visibleWidgets(techMember).includes("leads"));
});

test("incidents appear for Technology members only", () => {
  assert.ok(visibleWidgets(techMember).includes("incidents"));
  assert.ok(!visibleWidgets(salesHead).includes("incidents"));
  assert.ok(!visibleWidgets(financeHead).includes("incidents"));
});

test("invoices follow the same readers as /invoices (Finance and Operations heads)", () => {
  assert.ok(visibleWidgets(financeHead).includes("invoices"));
  assert.ok(visibleWidgets(opsHead).includes("invoices"));
  assert.ok(!visibleWidgets(salesHead).includes("invoices"));
  assert.ok(!visibleWidgets(plain).includes("invoices"));
});

test("approvals appear only for department heads", () => {
  assert.ok(visibleWidgets(salesHead).includes("approvals"));
  assert.ok(!visibleWidgets(salesIntern).includes("approvals"));
  assert.ok(!visibleWidgets(techMember).includes("approvals"));
});

test("a head sees leave and expense and purchase approvals; Finance also pays, Operations also orders", () => {
  assert.deepEqual(approvalQueues(salesHead).map((q) => q.key), ["leave", "leave-extension", "expense-approve", "purchase-approve", "request"]);
  assert.ok(approvalQueues(financeHead).map((q) => q.key).includes("expense-pay"));
  assert.ok(!approvalQueues(financeHead).map((q) => q.key).includes("purchase-order"));
  assert.ok(approvalQueues(opsHead).map((q) => q.key).includes("purchase-order"));
  assert.ok(!approvalQueues(opsHead).map((q) => q.key).includes("expense-pay"));
});

test("every queue links to a view that exists on its page", () => {
  for (const q of approvalQueues(user("x", m("finance-and-administration", "HEAD"), m("operations", "HEAD")))) {
    // Leave extensions have no list of their own: they are decided on /approvals (UI/UX Phase 6b).
    assert.match(q.href, /^\/(leave|expenses|purchases|requests)\?view=(review|pay|order|decide)$|^\/approvals#leave-extension$/);
  }
});

test("leave to decide: own requests excluded, only departments I head, pending only", () => {
  const w = leaveReviewWhere(salesHead) as { approverDepartmentId: { in: string[] }; requesterId: { not: string }; status: string };
  assert.deepEqual(w.approverDepartmentId.in, ["d-sales-and-marketing"]);
  assert.equal(w.requesterId.not, "u3");
  assert.equal(w.status, "PENDING");
});

test("leave to decide matches nothing for a non-head", () => {
  assert.deepEqual(leaveReviewWhere(plain), { id: { in: [] } });
});

test("open leads are exactly the open pipeline stages", () => {
  assert.deepEqual(OPEN_LEAD_STAGES, ["NEW", "RESEARCHING", "CONTACTED", "QUALIFIED", "MEETING", "PROPOSAL", "NEGOTIATION"]);
});

test("outstanding invoices are never summed across currencies", () => {
  assert.equal(outstandingLabel([]), "None");
  assert.equal(outstandingLabel([{ currency: "INR", minor: 120000, count: 2 }]), "INR 1,200.00");
  const two = outstandingLabel([{ currency: "USD", minor: 4000, count: 1 }, { currency: "INR", minor: 120000, count: 2 }]);
  assert.equal(two, "INR 1,200.00 · USD 40.00");
  const three = outstandingLabel([{ currency: "USD", minor: 1, count: 1 }, { currency: "INR", minor: 1, count: 3 }, { currency: "EUR", minor: 1, count: 2 }]);
  assert.match(three, /\+1 more$/);
  assert.equal(outstandingLabel([{ currency: "INR", minor: 0, count: 0 }]), "None");
});

test("severe incident note", () => {
  assert.equal(severeNote(0), "");
  assert.equal(severeNote(1), "1 high or critical");
  assert.equal(severeNote(3), "3 high or critical");
});

// Source guard: a company widget's query must sit behind its visibility check, so a person who may not see
// invoices or incidents never triggers (or receives) that data.
test("home page queries each restricted widget only behind its visibility check", () => {
  const src = readFileSync("app/page.tsx", "utf8");
  for (const [needle, w] of [["db.financeRecord", "invoices"], ["db.incident", "incidents"], ["db.lead.", "leads"]] as const) {
    for (const line of src.split("\n").filter((l) => l.includes(needle))) {
      assert.ok(line.includes(`has("${w}")`), `${needle} must be guarded by has("${w}"): ${line.trim()}`);
    }
  }
  assert.ok(src.includes("visibleLeadWhere(user)") && src.includes("visibleProjectWhere(user)"), "leads and projects use their module's visibility filter");
  assert.match(src, /title="My work"/);
});
