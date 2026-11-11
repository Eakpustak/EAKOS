import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dealHitTitle, dealsWhere, parseDealRef, type DealHitRow } from "../lib/deal-search";
import { visibleLeadWhere } from "../lib/leads";
import { visibleHandoverWhere } from "../lib/handovers";
import { visibleProjectWhere } from "../lib/projects";
import { dealRef } from "../lib/deal-access";
import { allowedGroups, hitHref } from "../lib/search";

const m = (slug: string, type = "MEMBER") => ({ departmentId: `d-${slug}`, type, department: { slug } });
const u = (id: string, ...ms: ReturnType<typeof m>[]) => ({ id, systemRole: "MEMBER", memberships: ms });
const sales = u("s1", m("sales-and-marketing"));
const tech = u("t1", m("technology"));
const nobody = u("n1");
type Branch = { AND?: unknown[]; OR?: unknown[] };
const branches = (w: object) => (w as { OR: Branch[] }).OR;
const json = (x: unknown) => JSON.stringify(x);

test("deal number: only the D-XXXXXX form, prefix required", () => {
  assert.equal(parseDealRef("D-AB12CD"), "AB12CD");
  assert.equal(parseDealRef(" d-ab12cd "), "ab12cd");
  assert.equal(parseDealRef("D-123"), "123");
  for (const bad of ["AB12CD", "D-", "D-12", "D-1234567", "D-AB 12", "XD-ABCDEF", "acme", ""]) assert.equal(parseDealRef(bad), null, bad);
  const id = "ckx9abc123def456ghi";
  assert.equal(dealRef(id), `D-${id.slice(-6).toUpperCase()}`);
  assert.equal(parseDealRef(dealRef(id)), id.slice(-6).toUpperCase(), "what the deal page shows is what search accepts");
});

test("every branch is `access AND term` or a term inside the access; a bare term never opens a door", () => {
  const w = dealsWhere(sales, "SECRET", false);
  const [lead, handover, project] = branches(w);
  assert.equal(json((lead.AND as unknown[])[0]), json(visibleLeadWhere(sales)), "lead door ANDs the Leads page's own filter first");
  assert.ok(json(handover).includes(json(visibleHandoverWhere(sales))), "handover door uses the Handovers page's filter");
  assert.ok(json(project).includes(json(visibleProjectWhere(sales))), "project door uses the Projects page's filter");
  // the term appears under the handover access and the project access, never beside them
  for (const b of [handover, project]) for (const part of b.OR as object[]) assert.ok(json(part).includes("some"), "term sits inside a relation filter");
});

test("the invoice door exists only with the finance right", () => {
  assert.equal(branches(dealsWhere(sales, "x1", false)).length, 3);
  assert.ok(!json(dealsWhere(sales, "INV-001", false)).includes('"invoices"'), "no invoice term without the right");
  const fin = branches(dealsWhere(sales, "INV-001", true));
  assert.equal(fin.length, 4);
  assert.ok(json(fin[3]).includes('"invoices":{"some":{}}'), "only deals that have an invoice");
  assert.ok(json(fin[3]).includes("INV-001"));
});

test("a Technology viewer cannot find a deal by its client or company", () => {
  const [lead] = branches(dealsWhere(tech, "Acme", false));
  assert.deepEqual((lead.AND as unknown[])[0], { id: { in: [] } }, "no lead door for a non-Sales viewer");
  const rest = json(branches(dealsWhere(tech, "Acme", false)).slice(1));
  assert.ok(!rest.includes("organizationName") && !rest.includes('"client"'), "no company or client term outside the lead door");
  assert.deepEqual(allowedGroups(nobody).includes("deals"), true, "the group is open; rows are filtered");
});

test("deal number matches the end of the id, only when the query is a deal number", () => {
  assert.ok(json(dealsWhere(sales, "D-AB12CD", false)).includes('"endsWith":"AB12CD"'));
  assert.ok(!json(dealsWhere(sales, "ab12cd", false)).includes("endsWith"));
  assert.ok(json(dealsWhere(tech, "D-AB12CD", false)).includes("endsWith"), "any door may match by number, still inside its access");
});

test("the typed text never replaces access: it is always paired with a visibility filter", () => {
  for (const viewer of [sales, tech, nobody]) {
    const [lead, handover, project] = branches(dealsWhere(viewer, "SECRET", false));
    assert.ok(Array.isArray(lead.AND) && lead.AND.length === 2);
    assert.ok(json(handover).includes(json(visibleHandoverWhere(viewer))));
    assert.ok(json(project).includes(json(visibleProjectWhere(viewer))));
  }
});

const row = (over: Partial<DealHitRow> = {}): DealHitRow => ({
  id: "x", organizationName: "Acme Ltd", stage: "WON", heldFromStage: null, ownerId: "s1", createdById: "s1", invoiceCount: 0,
  handovers: [{ title: "Build portal", project: { name: "Acme portal" } }], ...over,
});

test("result title: the company only for people who may already see it", () => {
  assert.equal(dealHitTitle(sales, row(), false), "Acme Ltd", "the owner");
  assert.equal(dealHitTitle(tech, row(), false), "Build portal", "a Technology receiver gets the handover title, like the deal page");
  assert.equal(dealHitTitle(tech, row({ handovers: [] }), false), "Delivery");
  const fin = u("f1", m("finance-and-administration", "HEAD"));
  assert.equal(dealHitTitle(fin, row({ invoiceCount: 2 }), true), "Acme Ltd", "Finance sees the company through an invoice");
  assert.equal(dealHitTitle(fin, row({ invoiceCount: 0 }), true), "Build portal", "Finance without an invoice does not");
  assert.equal(dealHitTitle(nobody, row(), false), "Build portal");
});

test("a result opens the deal page; the data layer handles it with a narrow select", () => {
  assert.equal(hitHref("deals", "a/b"), "/deals/a%2Fb");
  const src = readFileSync("lib/search-data.ts", "utf8");
  const deals = src.slice(src.indexOf('case "deals"'), src.indexOf('case "people"') > 0 ? src.indexOf('case "documents"') : undefined);
  for (const banned of ["contactEmail", "contactPhone", "contactName", "notes", "lossReason", "closeReason", "totalMinor"]) assert.ok(!deals.includes(banned), banned);
  assert.ok(deals.includes("dealHitTitle(") && deals.includes("dealsWhere("));
});

test("a deal number is matched only inside the handover and project doors, never bare", () => {
  const [, handover, project] = branches(dealsWhere(tech, "D-AB12CD", false));
  assert.equal(handover.OR!.length, 2);
  assert.ok(json(handover.OR![1]).includes(json(visibleHandoverWhere(tech))), "number AND a handover the viewer may open");
  assert.equal(project.OR!.length, 2);
  assert.ok(json(project.OR![1]).includes(json(visibleProjectWhere(tech))), "number AND a project the viewer may open");
});
