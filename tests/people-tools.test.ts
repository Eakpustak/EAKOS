import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { availableReviewActions, parseCycleForm, parseRating, reviewRole, reviewerFor, visibleParts, type Heads, type ReviewLike } from "../lib/reviews";
import { availableEquipmentActions, canManageEquipment, nextStatus, validateEquipment } from "../lib/equipment";
import { canSeeResults, isOpen, parsePollForm, tally } from "../lib/polls";

const heads: Heads = { byDept: new Map([["design", ["hd"]], ["mgmt", ["ceo"]], ["hr", ["hrh"]]]), management: ["ceo"], hr: ["hrh"] };

test("reviewer: own department head, then Management, then HR; never yourself; none at all -> null", () => {
  assert.equal(reviewerFor({ id: "e1", primaryDeptId: "design" }, heads), "hd");
  assert.equal(reviewerFor({ id: "hd", primaryDeptId: "design" }, heads), "ceo", "a head is reviewed by Management");
  assert.equal(reviewerFor({ id: "e2", primaryDeptId: null }, heads), "ceo");
  assert.equal(reviewerFor({ id: "ceo", primaryDeptId: "mgmt" }, heads), "hrh", "the head of Management by HR");
  assert.equal(reviewerFor({ id: "solo", primaryDeptId: null }, { byDept: new Map(), management: [], hr: [] }), null);
});

const R = (o: Partial<ReviewLike> = {}): ReviewLike => ({ employeeId: "e", reviewerId: "m", selfSubmittedAt: null, sharedAt: null, acknowledgedAt: null, managerText: null, managerRating: null, ...o });
test("review visibility and steps", () => {
  assert.equal(reviewRole("e", true, R()), "employee", "the HR head's own review is read as an employee");
  assert.equal(reviewRole("x", false, R()), null);
  assert.deepEqual(visibleParts("employee", R({ managerText: "draft" })), { self: true, manager: false }, "a draft is never shown to the person");
  assert.deepEqual(visibleParts("reviewer", R()), { self: false, manager: true }, "self review hidden until submitted");
  assert.deepEqual(availableReviewActions("employee", R(), "OPEN"), ["self"]);
  assert.deepEqual(availableReviewActions("reviewer", R(), "OPEN"), ["manager"]);
  assert.deepEqual(availableReviewActions("reviewer", R({ managerText: "x", managerRating: 4 }), "OPEN"), ["manager", "share"]);
  assert.deepEqual(availableReviewActions("employee", R({ selfSubmittedAt: new Date(), sharedAt: new Date() }), "OPEN"), ["acknowledge"]);
  assert.deepEqual(availableReviewActions("reviewer", R(), "CLOSED"), [], "closed = read-only");
  assert.deepEqual(availableReviewActions("hr", R(), "OPEN"), [], "HR reads, never writes");
  assert.equal(parseRating("6"), null);
  assert.equal(parseCycleForm({ name: "2026", periodStart: "2026-12-31", periodEnd: "2026-01-01", dueOn: "2027-01-15" }).ok, false);
});

test("equipment: transitions, validation, who manages", () => {
  assert.deepEqual(availableEquipmentActions("IN_STOCK"), ["assign", "repair", "retire"]);
  assert.deepEqual(availableEquipmentActions("ASSIGNED"), ["return", "repair"], "an assigned item is returned before it is retired");
  assert.deepEqual(availableEquipmentActions("RETIRED"), []);
  assert.equal(nextStatus("repaired"), "IN_STOCK");
  const ok = validateEquipment({ tag: " lt-014 ", name: "MacBook", category: "Laptop", serial: "", purchasedOn: "", notes: "" });
  assert.ok(ok.ok && ok.tag === "LT-014");
  assert.equal(validateEquipment({ tag: "a b", name: "x", category: "Laptop", serial: "", purchasedOn: "", notes: "" }).ok, false);
  assert.equal(validateEquipment({ tag: "LT-1", name: "x", category: "Car", serial: "", purchasedOn: "", notes: "" }).ok, false);
  const ops = { systemRole: "EMPLOYEE", memberships: [{ type: "HEAD", department: { slug: "operations" } }] };
  assert.equal(canManageEquipment(ops), true);
  assert.equal(canManageEquipment({ systemRole: "ADMIN", memberships: [] }), true);
  assert.equal(canManageEquipment({ systemRole: "EMPLOYEE", memberships: [{ type: "MEMBER", department: { slug: "operations" } }] }), false);
});

test("polls: form, open/closed, who sees results, tally", () => {
  const p = parsePollForm({ question: "Lunch?", options: "Pizza\nDosa\n\nPizza", closesOn: "2027-01-10", anonymous: true, showResults: false }, "2027-01-05");
  assert.ok(p.ok && p.options.length === 2, "blank and duplicate options dropped");
  assert.equal(parsePollForm({ question: "Q", options: "only one", closesOn: "2027-01-10", anonymous: true, showResults: true }, "2027-01-05").ok, false);
  assert.equal(parsePollForm({ question: "Q", options: "a\nb", closesOn: "2027-01-01", anonymous: true, showResults: true }, "2027-01-05").ok, false);
  const now = new Date("2027-01-06T10:00:00Z");
  const poll = { closesAt: new Date("2027-01-10T23:59:59Z"), closedAt: null, showResults: false, createdById: "c" };
  assert.equal(isOpen(poll, now), true);
  assert.equal(canSeeResults(poll, "v", true, now), false, "hidden until close when the creator said so");
  assert.equal(canSeeResults(poll, "c", false, now), true, "creator always");
  assert.equal(canSeeResults({ ...poll, closedAt: now }, "v", false, now), true, "everyone once closed");
  assert.equal(canSeeResults({ ...poll, showResults: true }, "v", false, now), false, "must vote first");
  assert.deepEqual(tally([{ id: "a", label: "A" }, { id: "b", label: "B" }], new Map([["a", 3], ["b", 1]])).map((r) => r.pct), [75, 25]);
});

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
test("wiring: guards, one vote, no voter names on anonymous polls, HR views audited", () => {
  const rv = read("app/reviews/actions.ts");
  assert.match(rv, /updateMany\(\{ where: \{ id, status: "DRAFT" \}/, "a cycle opens once");
  assert.match(rv, /availableReviewActions\(role, r, r\.cycle\.status\)\.includes/);
  assert.match(read("app/reviews/[id]/page.tsx"), /action: "review\.view"/);
  assert.match(read("prisma/schema.prisma"), /@@unique\(\[pollId, userId\]\)/);
  const pollsPage = read("app/polls/page.tsx");
  assert.match(pollsPage, /!p\.anonymous && p\.createdById === user\.id/, "names only on named polls, only for the creator");
  const eq = read("app/equipment/actions.ts");
  assert.match(eq, /updateMany\(\{ where: \{ id, status: e\.status \}/);
  assert.match(eq, /can\(user, "people\.equipment\.manage"\)/);
  assert.match(read("prisma/migrations/20270104000000_people_tools/migration.sql"), /"Equipment_holder_chk" CHECK \(\("status" = 'ASSIGNED'\) = \("holderId" IS NOT NULL\)\)/);
});
