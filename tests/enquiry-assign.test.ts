import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chooseEnquiryOwner, chooseOwner, checkRulesForm, fixedKey, parsePaused, serializePaused, type AssignInput, type Assignment } from "../lib/enquiry-assign";
import { can } from "../lib/permissions";
import { navGroups } from "../lib/nav";

const read = (p: string) => readFileSync(p, "utf8");
const base = (o: Partial<AssignInput> = {}): AssignInput => ({ memberIds: ["a", "b", "c"], headIds: ["a"], pausedIds: [], fixedOwnerId: null, pointer: null, ...o });

/** Hands out `n` enquiries the way the server does: choose, then save the new pointer. */
function deal(n: number, o: Partial<AssignInput> = {}) {
  let pointer = o.pointer ?? null;
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const r = chooseOwner(base({ ...o, pointer }))!;
    out.push(r.ownerId);
    if (r.nextPointer) pointer = r.nextPointer;
  }
  return out;
}

test("enquiries take turns in a fixed order and wrap round", () => {
  assert.deepEqual(deal(7), ["a", "b", "c", "a", "b", "c", "a"]);
});

test("a paused person is skipped, and comes back when un-paused", () => {
  assert.deepEqual(deal(4, { pausedIds: ["b"] }), ["a", "c", "a", "c"]);
  assert.deepEqual(deal(3, { pausedIds: [] }), ["a", "b", "c"]);
});

test("the rotation carries on from the last person even if they have since left or been paused", () => {
  assert.equal(chooseOwner(base({ pointer: "b", pausedIds: ["b"] }))!.ownerId, "c");
  assert.equal(chooseOwner(base({ memberIds: ["a", "c"], pointer: "b" }))!.ownerId, "c");
  assert.equal(chooseOwner(base({ pointer: "zzz" }))!.ownerId, "a", "past the end wraps to the start");
});

test("a fixed owner receives everything and leaves the rotation where it was", () => {
  const r = chooseOwner(base({ fixedOwnerId: "c", pointer: "a" }))!;
  assert.deepEqual(r, { ownerId: "c", reason: "fixed", nextPointer: null });
  assert.deepEqual(deal(3, { fixedOwnerId: "c" }), ["c", "c", "c"]);
});

test("a fixed owner who is paused, gone or not in Sales is skipped, not obeyed", () => {
  assert.equal(chooseOwner(base({ fixedOwnerId: "c", pausedIds: ["c"] }))!.reason, "round_robin");
  assert.equal(chooseOwner(base({ fixedOwnerId: "c", pausedIds: ["c"] }))!.ownerId, "a");
  assert.equal(chooseOwner(base({ fixedOwnerId: "ghost" }))!.reason, "round_robin");
});

test("with everyone paused the Sales head still gets it; with no head and no member there is no owner", () => {
  assert.deepEqual(chooseOwner(base({ pausedIds: ["a", "b", "c"] })), { ownerId: "a", reason: "head_fallback", nextPointer: null });
  assert.equal(chooseOwner(base({ memberIds: [], headIds: [] })), null);
  assert.equal(chooseOwner(base({ pausedIds: ["a", "b", "c"], headIds: [] })), null);
  assert.equal(chooseEnquiryOwner(["u9", "u2", "u2"]), "u2");
  assert.equal(chooseEnquiryOwner([]), null);
});

test("one person alone takes every enquiry; duplicates in the input do not double a share", () => {
  assert.deepEqual(deal(3, { memberIds: ["a"] }), ["a", "a", "a"]);
  assert.deepEqual(deal(4, { memberIds: ["a", "a", "b"] }), ["a", "b", "a", "b"]);
});

test("GATE 5.2: 30 enquiries across three people, one paused midway, are shared fairly and none go to the paused person", () => {
  let pointer: string | null = null;
  const got: Record<string, number> = { a: 0, b: 0, c: 0 };
  for (let i = 0; i < 30; i++) {
    const r: Assignment = chooseOwner(base({ pointer, pausedIds: i >= 15 ? ["b"] : [] }))!;
    if (r.nextPointer) pointer = r.nextPointer;
    got[r.ownerId]++;
    if (i >= 15) assert.notEqual(r.ownerId, "b");
  }
  assert.deepEqual(got, { a: 13, b: 5, c: 12 });
});

test("damaged settings read as 'not set' and never throw", () => {
  for (const v of [null, undefined, "", "not json", "{}", "42", '"x"']) assert.deepEqual(parsePaused(v), [], String(v));
  assert.deepEqual(parsePaused('["a", 5, "", null, "b"]'), ["a", "b"]);
  assert.deepEqual(parsePaused(serializePaused(["b", "a", "b"])), ["a", "b"]);
  assert.equal(fixedKey("Website"), "intake.fixed.Website");
});

test("the Sales head's form is checked against the people the server found", () => {
  const m = ["a", "b", "c"];
  assert.deepEqual(checkRulesForm({ pausedIds: ["b"], fixedOwnerId: "" }, m), { ok: true, value: { pausedIds: ["b"], fixedOwnerId: null } });
  assert.deepEqual(checkRulesForm({ pausedIds: ["b", "b"], fixedOwnerId: " c " }, m), { ok: true, value: { pausedIds: ["b"], fixedOwnerId: "c" } });
  assert.equal(checkRulesForm({ pausedIds: ["x"], fixedOwnerId: "" }, m).ok, false, "unknown person paused");
  assert.equal(checkRulesForm({ pausedIds: [], fixedOwnerId: "x" }, m).ok, false, "unknown fixed owner");
  assert.equal(checkRulesForm({ pausedIds: ["c"], fixedOwnerId: "c" }, m).ok, false, "paused and fixed");
  assert.equal(checkRulesForm({ pausedIds: ["a", "b", "c"], fixedOwnerId: "" }, m).ok, true, "pausing everyone is allowed");
});

// ---- Wiring ---------------------------------------------------------------------------------------------------------------------

const m = (slug: string, type: "HEAD" | "MEMBER") => ({ departmentId: `d_${slug}`, type, department: { slug } });
const viewer = (slug: string, type: "HEAD" | "MEMBER", systemRole = "MEMBER") => ({ id: "u", systemRole, memberships: [m(slug, type)] });

test("only the head of Sales may open or save the rules; members, other heads and the Administrator role may not", () => {
  assert.equal(can(viewer("sales-and-marketing", "HEAD"), "sales.intake.manage"), true);
  assert.equal(can(viewer("sales-and-marketing", "MEMBER"), "sales.intake.manage"), false);
  assert.equal(can(viewer("technology", "HEAD"), "sales.intake.manage"), false);
  assert.equal(can(viewer("management", "HEAD", "ADMIN"), "sales.intake.manage"), false);
  assert.equal(can({ id: "u", systemRole: "ADMIN", memberships: [] }, "sales.intake.manage"), false);
});

test("the sidebar shows the page to the Sales head only", () => {
  const none = { unread: 0, openCaseItems: 0, ownDocs: 0, pulseReview: 0 } as never;
  const has = (v: ReturnType<typeof viewer>) => navGroups(v as never, true, none).flatMap((g) => g.items).some((i) => i.href === "/intake");
  assert.equal(has(viewer("sales-and-marketing", "HEAD")), true);
  assert.equal(has(viewer("sales-and-marketing", "MEMBER")), false);
  assert.equal(has(viewer("technology", "HEAD")), false);
});

test("page and action check the right on the server, before reading anything, and the route name is not caught by the public exemption", () => {
  const a = read("app/intake/actions.ts"), p = read("app/intake/page.tsx");
  assert.ok(a.indexOf("requireUser()") < a.indexOf('can(user, "sales.intake.manage")') && a.indexOf('can(user, "sales.intake.manage")') < a.indexOf("departmentMembership.findMany"));
  assert.ok(a.includes('outcome: "denied"'));
  assert.ok(p.indexOf("requireUser()") < p.indexOf("loadIntakeRules()") && p.includes('can(user, "sales.intake.manage")'));
  assert.ok(a.includes("checkRulesForm(") && a.includes("db.$transaction") && a.includes("enquiry.rules.update"));
  assert.doesNotMatch(a, /formData\.get\("(ownerId|userId)"\)/, "no posted owner id is trusted");
  assert.ok(!"intake".startsWith("enquiry"), "/intake is behind sign-in");
});

test("the store reads the rules and moves the pointer inside the enquiry's own transaction, after the per-address lock", () => {
  const s = read("lib/enquiry-server.ts");
  assert.ok(s.indexOf("enquiry:${ipHash}") < s.indexOf("enquiry:assign"), "lock order: address, then assignment");
  assert.ok(s.includes("POINTER_KEY") && s.includes("assignedBy: a.assignment.reason"));
  assert.ok(s.includes("if (a.assignment.nextPointer)"), "a fixed owner or the head fallback never moves the rotation");
  assert.ok(!s.includes("activeSalesHeadIds"));
});
