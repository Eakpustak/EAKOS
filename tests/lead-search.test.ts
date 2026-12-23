import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dayStartUtc, isFiltered, leadFilterWhere, looksLikePhone, parseLeadFilters, phoneDigits, searchWhere } from "../lib/lead-search";

const TZ = "Asia/Kolkata";
const today = new Date("2026-11-08T00:00:00.000Z");

test("filters: invalid input is dropped, not trusted", () => {
  const f = parseLeadFilters({ stage: "bogus", fu: "x", source: "Telepathy", from: "2026-13-40", to: "nope", page: "-3", scope: "all" }, false);
  assert.deepEqual(f, { scope: "mine", stage: "open", fu: "", q: "", owner: "", source: "", from: "", to: "", page: 1 });
  assert.equal(parseLeadFilters({ scope: "all" }, true).scope, "all");
  assert.equal(parseLeadFilters({ stage: "WON" }, false).stage, "WON");
  assert.equal(parseLeadFilters({ source: "Referral" }, false).source, "Referral");
});

test("filters: reversed dates are swapped; query is trimmed and bounded", () => {
  const f = parseLeadFilters({ from: "2026-11-10", to: "2026-11-01", q: "  a   b " + "z".repeat(200) }, false);
  assert.equal(f.from, "2026-11-01");
  assert.equal(f.to, "2026-11-10");
  assert.ok(f.q.startsWith("a b z") && f.q.length <= 100);
});

test("search covers company, contact name and email, case-insensitively", () => {
  const w = searchWhere("green") as { OR: Record<string, { mode: string }>[] };
  assert.deepEqual(w.OR.map((c) => Object.keys(c)[0]), ["organizationName", "contactName", "contactEmail"]);
  assert.ok(w.OR.every((c) => Object.values(c)[0].mode === "insensitive"));
  assert.equal(searchWhere(""), null);
});

test("phone search uses digits only and only for phone-looking text", () => {
  assert.equal(phoneDigits("+91 98765-43210"), "919876543210");
  assert.ok(looksLikePhone("+91 98765"));
  assert.ok(looksLikePhone("(022) 1234"));
  assert.ok(!looksLikePhone("12"), "too short to be a phone");
  assert.ok(!looksLikePhone("acme 123"));
  const withPhone = searchWhere("98765 43210") as { OR: object[] };
  assert.deepEqual(withPhone.OR.at(-1), { contactPhoneDigits: { contains: "9876543210" } });
  assert.equal((searchWhere("acme") as { OR: object[] }).OR.length, 3);
});

test("creation-date range is inclusive of the last day, in the company timezone", () => {
  assert.equal(dayStartUtc("2026-11-08", TZ).toISOString(), "2026-11-07T18:30:00.000Z");
  assert.equal(dayStartUtc("2026-11-08", "UTC").toISOString(), "2026-11-08T00:00:00.000Z");
  const f = parseLeadFilters({ from: "2026-11-01", to: "2026-11-08" }, false);
  const and = leadFilterWhere(f, "u1", today, TZ) as any[];
  const gte = and.find((c) => c.createdAt?.gte).createdAt.gte as Date;
  const lt = and.find((c) => c.createdAt?.lt).createdAt.lt as Date;
  assert.equal(gte.toISOString(), "2026-10-31T18:30:00.000Z");
  assert.equal(lt.toISOString(), "2026-11-08T18:30:00.000Z", "end of 8 Nov IST, exclusive");
});

test("scope, stage, owner, source, follow-up combine; owner filter replaces My leads", () => {
  const mine = leadFilterWhere(parseLeadFilters({}, false), "u1", today, TZ);
  assert.deepEqual(mine[0], { ownerId: "u1" });
  assert.deepEqual(mine[1], { stage: { in: ["NEW", "RESEARCHING", "CONTACTED", "QUALIFIED", "MEETING", "PROPOSAL", "NEGOTIATION"] } });
  const head = leadFilterWhere(parseLeadFilters({ scope: "mine", owner: "u9", source: "Event", stage: "LOST", fu: "overdue" }, true), "u1", today, TZ);
  assert.ok(!head.some((c) => JSON.stringify(c) === JSON.stringify({ ownerId: "u1" })), "my-leads scope dropped when an owner is chosen");
  assert.ok(head.some((c) => JSON.stringify(c) === JSON.stringify({ ownerId: "u9" })));
  assert.ok(head.some((c) => JSON.stringify(c) === JSON.stringify({ source: "Event" })));
  assert.ok(head.some((c) => JSON.stringify(c) === JSON.stringify({ stage: "LOST" })));
  assert.deepEqual(leadFilterWhere(parseLeadFilters({ scope: "all", stage: "all" }, true), "u1", today, TZ), []);
});

test("isFiltered", () => {
  assert.equal(isFiltered(parseLeadFilters({}, false)), false);
  assert.equal(isFiltered(parseLeadFilters({ q: "x" }, false)), true);
  assert.equal(isFiltered(parseLeadFilters({ stage: "all" }, false)), true);
});

test("the list always applies the visibility rule before the filters", () => {
  const src = readFileSync("app/leads/page.tsx", "utf8");
  assert.match(src, /AND: \[visible, \.\.\.leadFilterWhere\(/);
});

test("creating a lead: the creator is the owner and no owner field is read or shown", () => {
  const action = readFileSync("app/leads/actions.ts", "utf8");
  const create = action.slice(action.indexOf("export async function createLead"), action.indexOf("export async function logInteraction"));
  assert.ok(!create.includes('"ownerId"'), "createLead must not read a posted ownerId");
  assert.match(create, /eligibleSalesUser\(user\.id\)/);
  assert.match(create, /ownerId: owner!\.id, createdById: user\.id/);
  assert.match(create, /contactPhoneDigits/);
  const form = readFileSync("app/leads/new/page.tsx", "utf8");
  assert.ok(!/name="ownerId"|id="ownerId"/.test(form), "owner picker removed from the form");
});

test("reassigning stays an audited, timeline-recorded action", () => {
  const action = readFileSync("app/leads/actions.ts", "utf8");
  const re = action.slice(action.indexOf("export async function reassignLead"));
  assert.match(re, /type: "OWNER"/);
  assert.match(re, /action: "lead\.reassign"/);
});
