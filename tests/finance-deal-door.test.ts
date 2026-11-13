import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canAccessDeal, dealAccess, visibleDealTabs, type DealAccessInput } from "../lib/deal-access";
import { dealsWhere } from "../lib/deal-search";
import { notificationKind, notificationPath } from "../lib/notification-link";
import { toInvoiceItems } from "../lib/my-work";

const FIN = "dept-fin", SALES = "dept-sales";
const user = (id: string, memberships: { departmentId: string; type: string; slug: string }[] = []) => ({
  id, memberships: memberships.map((m) => ({ departmentId: m.departmentId, type: m.type, department: { slug: m.slug } })),
});
const finHead = user("fin", [{ departmentId: FIN, type: "HEAD", slug: "finance-and-administration" }]);
const base = (stage: string, invoiceCount = 0): DealAccessInput => ({ lead: { ownerId: "owner", createdById: "owner", stage }, handovers: [], projects: [], invoiceCount });

test("Finance opens a COMPLETED deal that has no invoice yet (the gap from section 74)", () => {
  const a = dealAccess(finHead, base("COMPLETED"), true);
  assert.equal(a.any, true);
  assert.equal(a.invoice, true);
  assert.equal(a.lead, false, "the lead door stays closed: Finance still cannot read call notes or the owner's pipeline");
  assert.deepEqual(visibleDealTabs(a).includes("financials"), true);
});

test("Finance still cannot open a deal in any earlier stage with no invoice", () => {
  for (const s of ["NEW", "CONTACTED", "QUALIFIED", "PROPOSAL", "WON", "DELIVERY", "ON_HOLD", "LOST", "CANCELLED"]) {
    assert.equal(canAccessDeal(finHead, base(s), true), false, s);
  }
});

test("a deal with an invoice is still open to Finance in any stage", () => {
  assert.equal(canAccessDeal(finHead, base("DELIVERY", 1), true), true);
});

test("without the finance read right a COMPLETED deal opens nothing, and a stranger or the Administrator get nothing", () => {
  assert.equal(canAccessDeal(finHead, base("COMPLETED"), false), false);
  assert.equal(canAccessDeal(user("x", [{ departmentId: SALES, type: "MEMBER", slug: "sales-and-marketing" }]), base("COMPLETED"), false), false);
  assert.equal(canAccessDeal(user("admin"), base("COMPLETED"), false), false);
});

test("search follows the same door: a Finance reader's filter has the COMPLETED branch, a non-reader's does not", () => {
  const withFin = JSON.stringify(dealsWhere(finHead as never, "acme", true));
  const without = JSON.stringify(dealsWhere(finHead as never, "acme", false));
  assert.match(withFin, /"stage":"COMPLETED"/);
  assert.doesNotMatch(without, /"stage":"COMPLETED"/);
});

test("a deal.* notification points at the deal page and reads as a Deal; other lead notifications are unchanged", () => {
  assert.equal(notificationPath({ type: "deal.delivered", leadId: "abc" }), "/deals/abc");
  assert.deepEqual(notificationKind({ type: "deal.delivered", leadId: "abc" }), { kind: "lead", label: "Deal" });
  assert.equal(notificationPath({ type: "lead.assigned", leadId: "abc" }), "/leads/abc");
  assert.equal(notificationPath({ type: "deal.delivered" }), null, "no id, no link");
  assert.equal(notificationPath({ type: "deal.delivered", leadId: "a/b?c" }), "/deals/a%2Fb%3Fc");
});

test("the Finance queue: completed, un-invoiced deals, late at exactly 3 days, draft wording", () => {
  const d = (s: string) => new Date(`${s}T00:00:00Z`);
  const items = toInvoiceItems([
    { id: "a", organizationName: "Acme", lastActivityAt: d("2026-11-11"), draftInvoices: 0 },
    { id: "b", organizationName: "Beta", lastActivityAt: d("2026-11-09"), draftInvoices: 1 },
    { id: "c", organizationName: "  ", lastActivityAt: d("2026-11-08"), draftInvoices: 0 },
  ], "2026-11-12");
  assert.deepEqual(items.map((i) => [i.key, i.overdue]), [["ti-a", false], ["ti-b", true], ["ti-c", true]]);
  assert.equal(items[1].detail, "Delivery complete: the invoice is still a draft");
  assert.equal(items[0].href, "/deals/a");
  assert.equal(items[2].title, "A client");
});

test("the project-completion action stores the deal id on the Finance notification", () => {
  const src = readFileSync("app/projects/actions.ts", "utf8");
  assert.match(src, /type: "deal\.delivered", title: financeInvoiceNotice\(lead\.organizationName\), leadId: lead\.id/);
});
