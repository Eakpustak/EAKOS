import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import {
  GROUP_LABEL, MAX_QUERY, SEARCH_GROUPS, allowedGroups, countLabel, documentsWhere, groupHref, hitHref, hubWhere, humanize, incidentsWhere,
  isSearchGroup, joinDetail, leadsWhere, parseSearchQuery, peopleWhere, projectsWhere, quotationsWhere, salesInvoicesWhere, vendorRecordsWhere,
  type SearchViewer,
} from "../lib/search";
import { visibleLeadWhere } from "../lib/leads";
import { visibleProjectWhere } from "../lib/projects";
import { visibleContentWhere } from "../lib/hub";
import { documentReadWhere } from "../lib/documents";

const m = (slug: string, type = "MEMBER") => ({ departmentId: `d-${slug}`, type, department: { slug } });
const viewer = (id: string, systemRole: string, ...ms: ReturnType<typeof m>[]): SearchViewer => ({ id, systemRole, memberships: ms });
const nobody = viewer("n", "MEMBER");
const admin = viewer("a", "ADMIN");
const tech = viewer("t", "MEMBER", m("technology"));
const salesMember = viewer("s", "MEMBER", m("sales-and-marketing"));
const salesHead = viewer("sh", "MEMBER", m("sales-and-marketing", "HEAD"));
const financeHead = viewer("f", "MEMBER", m("finance-and-administration", "HEAD"));
const hrHead = viewer("h", "MEMBER", m("human-resources", "HEAD"));

// ---- Query text ------------------------------------------------------------------------------------------------

test("query: empty, too short, ok, capped, collapsed", () => {
  assert.equal(parseSearchQuery(undefined).state, "empty");
  assert.equal(parseSearchQuery("   ").state, "empty");
  assert.equal(parseSearchQuery("a").state, "too-short");
  assert.equal(parseSearchQuery(" a ").state, "too-short");
  assert.deepEqual(parseSearchQuery("  acme   corp "), { q: "acme corp", state: "ok" });
  assert.equal(parseSearchQuery("x".repeat(500)).q.length, MAX_QUERY);
  assert.equal(parseSearchQuery(["first", "second"]).q, "first", "an array parameter uses its first value only");
  assert.equal(parseSearchQuery("ab").state, "ok");
  assert.equal(parseSearchQuery("名").state, "too-short", "length counts characters, not bytes");
  assert.equal(parseSearchQuery("名前").state, "ok");
});

// ---- Role gate -------------------------------------------------------------------------------------------------

test("groups: who may search what", () => {
  const open = ["people", "projects", "documents", "hub"];
  assert.deepEqual(allowedGroups(nobody), open);
  assert.deepEqual(allowedGroups(admin), open, "the Administrator role alone adds no group (RULES 2.7)");
  assert.deepEqual(allowedGroups(tech), [...open, "incidents"]);
  assert.deepEqual(allowedGroups(salesMember), ["people", "projects", "leads", "documents", "hub"], "a Sales member gets leads but no finance");
  assert.deepEqual(allowedGroups(financeHead), [...open, "sales-invoices", "quotations", "vendor-records"]);
  assert.ok(!allowedGroups(hrHead).includes("incidents"));
  assert.ok(!allowedGroups(hrHead).includes("leads"));
  for (const v of [nobody, admin, tech, salesMember, salesHead, financeHead, hrHead]) {
    for (const g of allowedGroups(v)) assert.ok(isSearchGroup(g));
  }
});

test("groups: every group has a label, a detail route and a case in the data layer", () => {
  const data = readFileSync("lib/search-data.ts", "utf8");
  for (const g of SEARCH_GROUPS) {
    assert.ok(GROUP_LABEL[g], `label for ${g}`);
    assert.ok(data.includes(`case "${g}":`), `data layer handles ${g}`);
    const href = hitHref(g, "abc");
    const dir = href.replace(/\/abc$/, "");
    assert.ok(existsSync(`app${dir}/[id]/page.tsx`), `${dir}/[id]/page.tsx exists for ${g}`);
  }
  assert.equal(isSearchGroup("toString"), false);
  assert.equal(isSearchGroup("__proto__"), false);
});

// ---- Access first, typed words second ------------------------------------------------------------------------

test("access filter is ANDed FIRST and equals the module's own filter", () => {
  for (const v of [nobody, tech, salesMember, salesHead, hrHead]) {
    assert.deepEqual((leadsWhere(v, "acme") as { AND: unknown[] }).AND[0], visibleLeadWhere(v), "leads");
    assert.deepEqual((projectsWhere(v, "acme") as { AND: unknown[] }).AND[0], visibleProjectWhere(v), "projects");
    assert.deepEqual((hubWhere(v, "acme") as { AND: unknown[] }).AND[0], visibleContentWhere(v), "hub");
    assert.deepEqual((documentsWhere(v, "acme") as { AND: unknown[] }).AND[0], documentReadWhere(v), "documents");
  }
});

test("a non-Sales viewer's lead search can match nothing, even if someone queries the group anyway", () => {
  assert.deepEqual((leadsWhere(tech, "acme") as { AND: unknown[] }).AND[0], { id: { in: [] } });
});

test("typed text never appears outside the access AND (it cannot widen access)", () => {
  const w = JSON.stringify(projectsWhere(nobody, "SECRET"));
  const accessPart = JSON.stringify(visibleProjectWhere(nobody));
  assert.ok(!accessPart.includes("SECRET"));
  assert.ok(w.startsWith(`{"AND":[${accessPart},`));
});

test("documents: a private document is hidden from a non-HR searcher and shown to the HR head", () => {
  assert.deepEqual((documentsWhere(hrHead, "x") as { AND: unknown[] }).AND[0], {}, "the HR head's read filter is open");
  const plain = (documentsWhere(tech, "x") as { AND: { OR: { visibility: string }[] }[] }).AND[0];
  assert.ok(!JSON.stringify(plain).includes("PRIVATE"), "a plain employee's filter has no PRIVATE branch");
});

test("people: active only, name / designation / email", () => {
  const w = JSON.stringify(peopleWhere("ann"));
  assert.ok(w.includes('"status":"ACTIVE"'));
  for (const f of ["displayName", "designation", "email"]) assert.ok(w.includes(f), f);
});

test("leads: a phone-like query also matches on digits", () => {
  assert.ok(JSON.stringify(leadsWhere(salesMember, "+91 98765")).includes("contactPhoneDigits"));
  assert.ok(!JSON.stringify(leadsWhere(salesMember, "acme")).includes("contactPhoneDigits"));
});

test("finance and incident filters search the intended fields only", () => {
  assert.ok(JSON.stringify(salesInvoicesWhere("a1")).includes("number"));
  assert.ok(JSON.stringify(quotationsWhere("a1")).includes("client"));
  assert.ok(JSON.stringify(vendorRecordsWhere("a1")).includes("vendor"));
  const inc = JSON.stringify(incidentsWhere("a1"));
  assert.ok(inc.includes("title") && inc.includes("description"));
  for (const w of [salesInvoicesWhere("a1"), quotationsWhere("a1"), vendorRecordsWhere("a1"), incidentsWhere("a1")]) {
    assert.ok(JSON.stringify(w).includes('"mode":"insensitive"'));
  }
});

// ---- Output safety --------------------------------------------------------------------------------------------------

test("data layer selects titles and labels only: no amounts, bodies, notes, contact details or secrets", () => {
  const src = readFileSync("lib/search-data.ts", "utf8");
  const selects = [...src.matchAll(/select: \{([^}]*(?:\{[^}]*\}[^}]*)*)\}/g)].map((x) => x[1]).join(" ");
  for (const banned of ["email", "phone", "contactEmail", "contactPhone", "body", "note", "totalMinor", "paidMinor", "amountMinor", "description", "resolutionNote", "rootCause", "storageKey", "taxId", "address", "terms"]) {
    assert.ok(!new RegExp(`\\b${banned}:`).test(selects), `search-data must not select ${banned}`);
  }
  assert.ok(selects.length > 100, "found the selects");
});

test("every query in the data layer has a where clause and a bounded take", () => {
  const src = readFileSync("lib/search-data.ts", "utf8");
  const finds = src.match(/\.findMany\(\{[^\n]*/g) ?? [];
  assert.equal(finds.length, SEARCH_GROUPS.length);
  for (const f of finds) assert.ok(f.includes("where") && f.includes("take"), f);
});

test("page: only queries groups the viewer is allowed, and falls back when ?in= names a forbidden one", () => {
  const src = readFileSync("app/search/page.tsx", "utf8");
  assert.ok(src.includes("allowedGroups(user)"));
  assert.ok(src.includes("allowed.includes(inRaw)"));
  assert.ok(src.includes("only ? [only] : allowed"));
  assert.ok(!/db\./.test(src), "the page does not talk to the database directly");
});

test("nav and top bar point at the search page", () => {
  assert.ok(existsSync("app/search/page.tsx"));
  assert.ok(readFileSync("lib/shell.tsx", "utf8").includes('href="/search"'));
  assert.ok(readFileSync("lib/shell-client.tsx", "utf8").includes('href="/search"'));
});

// ---- Small helpers ------------------------------------------------------------------------------------------------

test("hrefs encode ids and the query", () => {
  assert.equal(hitHref("projects", "a/b?c"), "/projects/a%2Fb%3Fc");
  assert.equal(groupHref("leads", "a&b=c"), "/search?q=a%26b%3Dc&in=leads");
});

test("labels: humanize, joinDetail, countLabel", () => {
  assert.equal(humanize("IN_PROGRESS"), "In progress");
  assert.equal(humanize(""), "");
  assert.equal(joinDetail("a", null, "", "b"), "a · b");
  assert.equal(countLabel(1), "1 result");
  assert.equal(countLabel(0), "0 results");
  assert.equal(countLabel(12), "12 results");
});
