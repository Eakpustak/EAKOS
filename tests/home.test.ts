import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { HOME_BLOCK_ORDER, STALLED_AFTER_DAYS, homeBlocks, splitWork, stalledDeals, waitingDays, workHeadline } from "../lib/home";
import type { WorkItem } from "../lib/my-work";

const dept = (slug: string, type: "HEAD" | "MEMBER") => ({ departmentId: `d-${slug}`, type, department: { slug } });
const user = (id: string, ...m: ReturnType<typeof dept>[]) => ({ id, systemRole: "USER", memberships: m });
const SALES = "sales-and-marketing", TECH = "technology", FIN = "finance-and-administration", MGMT = "management", OPS = "operations", HR = "human-resources";

test("a Sales member gets My deals; the Sales head gets that and the team block", () => {
  assert.deepEqual(homeBlocks(user("u", dept(SALES, "MEMBER"))), ["sales"]);
  assert.deepEqual(homeBlocks(user("u", dept(SALES, "HEAD"))), ["sales", "sales-head"]);
});

test("Technology: the head sees incoming requests, a member sees delivery work, never both", () => {
  assert.deepEqual(homeBlocks(user("u", dept(TECH, "HEAD"))), ["tech-lead"]);
  assert.deepEqual(homeBlocks(user("u", dept(TECH, "MEMBER"))), ["tech-member"]);
});

test("Finance block follows the finance records right; Management block is the Management head only", () => {
  assert.deepEqual(homeBlocks(user("u", dept(FIN, "HEAD"))), ["finance"]);
  assert.deepEqual(homeBlocks(user("u", dept(OPS, "HEAD"))), ["finance"]);
  assert.deepEqual(homeBlocks(user("u", dept(FIN, "MEMBER"))), [], "a plain Finance member has no finance records right");
  assert.deepEqual(homeBlocks(user("u", dept(MGMT, "HEAD"))), ["management"]);
  assert.deepEqual(homeBlocks(user("u", dept(MGMT, "MEMBER"))), []);
});

test("people with no role in these areas, and the Administrator role alone, get no role block (RULES 2.7)", () => {
  assert.deepEqual(homeBlocks(user("u", dept(HR, "HEAD"))), []);
  assert.deepEqual(homeBlocks(user("u")), []);
  const admin = { id: "a", systemRole: "ADMIN", memberships: [] };
  assert.deepEqual(homeBlocks(admin), []);
});

test("a department whose record was not loaded matches nothing (fails closed)", () => {
  const unloaded = { id: "u", systemRole: "USER", memberships: [{ departmentId: "x", type: "HEAD" as const, department: null }] };
  assert.deepEqual(homeBlocks(unloaded), []);
});

test("several roles give several blocks, always in the fixed order", () => {
  const b = homeBlocks(user("u", dept(MGMT, "HEAD"), dept(FIN, "HEAD"), dept(SALES, "HEAD"), dept(TECH, "MEMBER")));
  assert.deepEqual(b, ["sales", "sales-head", "tech-member", "finance", "management"]);
  assert.deepEqual(b, HOME_BLOCK_ORDER.filter((x) => b.includes(x)));
});

const NOW = new Date("2026-11-30T12:00:00Z");
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

test("stalled deals: open stages only, idle at least the threshold, longest idle first", () => {
  const rows = [
    { id: "a", organizationName: "Acme", stage: "QUALIFIED", lastActivityAt: ago(20) },
    { id: "b", organizationName: "Beta", stage: "NEW", lastActivityAt: ago(14) },
    { id: "c", organizationName: "Cobalt", stage: "PROPOSAL", lastActivityAt: ago(13) },
    { id: "d", organizationName: "Delta", stage: "WON", lastActivityAt: ago(90) },
    { id: "e", organizationName: "Echo", stage: "ON_HOLD", lastActivityAt: ago(90) },
    { id: "f", organizationName: "Foxtrot", stage: "LOST", lastActivityAt: ago(90) },
    { id: "g", organizationName: "Gamma", stage: "CONTACTED", lastActivityAt: ago(40) },
  ];
  assert.equal(STALLED_AFTER_DAYS, 14);
  assert.deepEqual(stalledDeals(rows, NOW).map((r) => [r.id, r.idleDays]), [["g", 40], ["a", 20], ["b", 14]]);
  assert.deepEqual(stalledDeals(rows, NOW, 30).map((r) => r.id), ["g"]);
});

test("stalled deals: ties break by name, then id, so the order never flickers", () => {
  const r = (id: string, name: string) => ({ id, organizationName: name, stage: "NEW", lastActivityAt: ago(20) });
  assert.deepEqual(stalledDeals([r("2", "Zed"), r("3", "Abe"), r("1", "Abe")], NOW).map((x) => x.id), ["1", "3", "2"]);
});

const item = (key: string, over: Partial<WorkItem> = {}): WorkItem => ({ key, kind: "task", title: key, detail: "", href: "/x", dueAt: null, overdue: false, at: NOW, ...over });

test("splitWork keeps every item: the first N shown, the rest behind show more", () => {
  const items = Array.from({ length: 11 }, (_, i) => item(`k${i}`));
  const { shown, rest } = splitWork(items, 8);
  assert.equal(shown.length, 8);
  assert.equal(rest.length, 3);
  assert.deepEqual([...shown, ...rest].map((i) => i.key), items.map((i) => i.key));
  assert.deepEqual(splitWork([], 8), { shown: [], rest: [] });
});

test("workHeadline counts overdue and due-today separately, and is empty when neither", () => {
  const today = "2026-11-30";
  const items = [item("a", { overdue: true, dueAt: "2026-11-01" }), item("b", { overdue: true, dueAt: today }), item("c", { dueAt: today }), item("d", { dueAt: "2026-12-05" }), item("e")];
  assert.equal(workHeadline(items, today), "2 overdue · 1 due today");
  assert.equal(workHeadline([item("d", { dueAt: "2026-12-05" })], today), "");
  assert.equal(workHeadline([item("a", { overdue: true, dueAt: "2026-11-01" })], today), "1 overdue");
});

test("waitingDays words", () => {
  assert.equal(waitingDays(ago(0), NOW), "Arrived today");
  assert.equal(waitingDays(ago(1), NOW), "Waiting 1 day");
  assert.equal(waitingDays(ago(3), NOW), "Waiting 3 days");
  assert.equal(waitingDays(new Date(NOW.getTime() + 86_400_000), NOW), "Arrived today", "a clock skew never gives a negative wait");
});

test("the home page leads with My Work, then role blocks, and each loader is gated by homeBlocks", () => {
  const page = readFileSync("app/page.tsx", "utf8");
  assert.ok(page.indexOf("<MyWorkSection") > 0 && page.indexOf("<MyWorkSection") < page.indexOf("<RoleBlocks"), "My Work comes first");
  assert.ok(page.indexOf("<RoleBlocks") < page.indexOf('label="Open tasks"'), "role blocks come before the at-a-glance tiles");
  const server = readFileSync("lib/home-server.ts", "utf8");
  assert.match(server, /if \(!has\(b\)\) return;/, "a block is only loaded for a role the viewer holds");
  const mgmt = server.slice(server.indexOf('run("management"'));
  assert.doesNotMatch(mgmt, /findMany|select:/, "the Management block is counts only");
});
