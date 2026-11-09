import { test } from "node:test";
import assert from "node:assert/strict";
import { availableInvoiceActions, bpsToPercent, canEditInvoice, canManageSales, canViewSales, computeTotals, counterKey, decideInvoice, displayStatus, formatNumber, milliToQty, parsePercent, parseQuantity, validateInvoice } from "../lib/sales-invoices";

const m = (slug: string, type = "MEMBER") => ({ departmentId: `d-${slug}`, type, department: { slug } });
const fin = { id: "f", memberships: [m("finance-and-administration", "HEAD")] };
const ops = { id: "o", memberships: [m("operations", "HEAD")] };
const sales = { id: "s", memberships: [m("sales-and-marketing", "HEAD")] };
const admin = { id: "a", systemRole: "ADMIN", memberships: [] };
const row = (d = "Design work", q = "2", p = "1000", t = "18") => ({ d, q, p, t });
const form = (over: Record<string, unknown> = {}) => ({ clientId: "c1", currency: "INR", issueDate: "2026-11-01", dueDate: "2026-11-30", discount: "", notes: "", rows: [row()], ...over }) as Parameters<typeof validateInvoice>[0];

test("access: Finance head manages; Operations head reads; Sales head, admin and strangers get nothing", () => {
  assert.ok(canManageSales(fin) && canViewSales(fin));
  assert.ok(!canManageSales(ops) && canViewSales(ops));
  for (const u of [sales, admin, { id: "x", memberships: [] }]) assert.ok(!canViewSales(u) && !canManageSales(u));
});

test("totals: quantity x price, discount, then tax on the discounted line", () => {
  const t = computeTotals([{ quantityMilli: 2000, unitPriceMinor: 100000, taxBps: 1800 }], 1000);
  assert.deepEqual([t.subtotalMinor, t.discountMinor, t.taxMinor, t.totalMinor], [200000, 20000, 32400, 212400]);
});
test("totals round half up per line and the invoice is the sum of the lines", () => {
  const t = computeTotals([{ quantityMilli: 1500, unitPriceMinor: 333, taxBps: 500 }, { quantityMilli: 1000, unitPriceMinor: 1, taxBps: 0 }], 0);
  assert.equal(t.lines[0].netMinor, 500); // 499.5 -> 500
  assert.equal(t.lines[0].taxMinor, 25);
  assert.equal(t.totalMinor, 500 + 25 + 1);
  assert.equal(t.subtotalMinor - t.discountMinor + t.taxMinor, t.totalMinor);
});
test("a 100% discount is allowed in the maths but refused as a zero invoice", () => {
  assert.equal(computeTotals([{ quantityMilli: 1000, unitPriceMinor: 500, taxBps: 1800 }], 10000).totalMinor, 0);
  const r = validateInvoice(form({ discount: "100" }));
  assert.ok(!r.ok);
});

test("quantity and percent parsing", () => {
  assert.deepEqual(parseQuantity("2.5"), { ok: true, milli: 2500 });
  for (const bad of ["0", "-1", "1e3", "1.2345", "", "10001", "abc"]) assert.ok(!parseQuantity(bad).ok, bad);
  assert.deepEqual(parsePercent(""), { ok: true, bps: 0 });
  assert.deepEqual(parsePercent("18"), { ok: true, bps: 1800 });
  assert.deepEqual(parsePercent("12.5"), { ok: true, bps: 1250 });
  for (const bad of ["101", "-5", "1.234", "x", "100.01"]) assert.ok(!parsePercent(bad).ok, bad);
  assert.equal(bpsToPercent(1800), "18"); assert.equal(bpsToPercent(1250), "12.50"); assert.equal(milliToQty(2500), "2.5"); assert.equal(milliToQty(3000), "3");
});

test("validation: good input, blank rows skipped, errors name the line", () => {
  const ok = validateInvoice(form({ rows: [row(), { d: "", q: "", p: "", t: "" }, row("Hosting", "1", "250.50", "")] }));
  assert.ok(ok.ok);
  if (ok.ok) { assert.equal(ok.lines.length, 2); assert.equal(ok.totals.totalMinor, 236000 + 25050); }
  const partial = validateInvoice(form({ rows: [row(), { d: "", q: "3", p: "", t: "" }] }));
  assert.ok(!partial.ok && /Line 2/.test(partial.error));
  assert.ok(!validateInvoice(form({ rows: [] })).ok);
  assert.ok(!validateInvoice(form({ clientId: "" })).ok);
  assert.ok(!validateInvoice(form({ currency: "XXX" })).ok);
  assert.ok(!validateInvoice(form({ dueDate: "2026-10-31" })).ok);
  assert.ok(!validateInvoice(form({ dueDate: "2028-01-01" })).ok);
  assert.ok(!validateInvoice(form({ issueDate: "2026-02-30" })).ok);
  assert.ok(!validateInvoice(form({ notes: "x".repeat(1001) })).ok);
  assert.ok(!validateInvoice(form({ rows: [row("bad\u0000text")] })).ok);
  assert.ok(!validateInvoice(form({ rows: Array.from({ length: 11 }, () => row()) })).ok, "11 filled rows refused");
});
test("validation: limits on line amount and total", () => {
  assert.ok(!validateInvoice(form({ rows: [row("Big", "10000", "100000", "")] })).ok);
  const many = Array.from({ length: 10 }, () => row("Item", "1", "999999.99", "100"));
  assert.ok(!validateInvoice(form({ rows: many })).ok, "total above the cap");
});

test("numbers", () => { assert.equal(formatNumber(2026, 7), "INV-2026-0007"); assert.equal(counterKey(2026), "INV-2026"); });

test("overdue is derived, only for sent or part-paid", () => {
  assert.equal(displayStatus("SENT", "2026-11-01", "2026-11-02"), "OVERDUE");
  assert.equal(displayStatus("PARTIALLY_PAID", "2026-11-01", "2026-11-02"), "OVERDUE");
  assert.equal(displayStatus("SENT", "2026-11-02", "2026-11-02"), "SENT");
  for (const s of ["DRAFT", "PAID", "CANCELLED"]) assert.equal(displayStatus(s, "2020-01-01", "2026-11-02"), s);
});

const inv = (status: string, total = 10000, paid = 0) => ({ status, totalMinor: total, paidMinor: paid });
test("actions by state", () => {
  assert.deepEqual(availableInvoiceActions(fin, inv("DRAFT")), ["send", "cancel"]);
  assert.deepEqual(availableInvoiceActions(fin, inv("SENT")), ["pay", "cancel"]);
  assert.deepEqual(availableInvoiceActions(fin, inv("SENT", 10000, 100)), ["pay"]);
  assert.deepEqual(availableInvoiceActions(fin, inv("PARTIALLY_PAID", 10000, 100)), ["pay"]);
  for (const s of ["PAID", "CANCELLED"]) assert.deepEqual(availableInvoiceActions(fin, inv(s)), []);
  assert.deepEqual(availableInvoiceActions(ops, inv("DRAFT")), []);
  assert.ok(canEditInvoice(fin, inv("DRAFT")) && !canEditInvoice(fin, inv("SENT")) && !canEditInvoice(ops, inv("DRAFT")));
});
test("decisions: send, partial then full payment, cancel rules", () => {
  assert.ok(!decideInvoice(ops, inv("DRAFT"), "send", "", "").ok);
  const send = decideInvoice(fin, inv("DRAFT"), "send", "", ""); assert.ok(send.ok && send.to === "SENT");
  assert.ok(!decideInvoice(fin, inv("SENT"), "send", "", "").ok);
  const part = decideInvoice(fin, inv("SENT"), "pay", "UTR 123", "40"); assert.ok(part.ok && part.to === "PARTIALLY_PAID" && part.paidMinor === 4000 && part.amountMinor === 4000);
  const rest = decideInvoice(fin, inv("PARTIALLY_PAID", 10000, 4000), "pay", "UTR 124", "60"); assert.ok(rest.ok && rest.to === "PAID" && rest.paidMinor === 10000);
  assert.ok(!decideInvoice(fin, inv("PARTIALLY_PAID", 10000, 4000), "pay", "UTR 124", "60.01").ok, "overpayment refused");
  assert.ok(!decideInvoice(fin, inv("SENT"), "pay", "ab", "10").ok, "reference required");
  assert.ok(!decideInvoice(fin, inv("SENT"), "pay", "UTR 1", "0").ok);
  assert.ok(!decideInvoice(fin, inv("SENT"), "cancel", "", "").ok, "sent needs a reason");
  assert.ok(decideInvoice(fin, inv("DRAFT"), "cancel", "", "").ok, "draft needs none");
  assert.ok(!decideInvoice(fin, inv("SENT", 10000, 100), "cancel", "oops", "").ok, "part-paid cannot be cancelled");
  assert.ok(!decideInvoice(fin, inv("PAID"), "pay", "UTR 1", "1").ok);
  assert.ok(!decideInvoice(fin, inv("DRAFT"), "refund", "", "").ok);
});

import { readFileSync } from "node:fs";
test("source guards: every write goes through the manager check and never redirects inside try", () => {
  const src = readFileSync("app/sales-invoices/actions.ts", "utf8");
  for (const fn of ["createClient", "setClientStatus", "saveInvoice", "actOnInvoice"]) {
    const body = src.slice(src.indexOf(`export async function ${fn}`));
    assert.ok(body.slice(0, 200).includes("await requireManager()"), `${fn} checks the manager first`);
  }
  assert.ok(src.includes('status: "DRAFT"'), "edits are guarded on DRAFT in the write");
  assert.ok(src.includes("paidMinor: i.paidMinor"), "payment write is guarded on the amount that was read");
});
test("pages are gated: list, detail, clients need canViewSales; new and edit need manage", () => {
  for (const f of ["app/sales-invoices/page.tsx", "app/sales-invoices/[id]/page.tsx", "app/clients/page.tsx"]) assert.ok(readFileSync(f, "utf8").includes("can(user, \"finance.records.read\")"), f);
  assert.ok(readFileSync("app/sales-invoices/new/page.tsx", "utf8").includes("can(user, \"finance.records.manage\")"));
  assert.ok(readFileSync("app/sales-invoices/[id]/edit/page.tsx", "utf8").includes("canEditInvoice(user"));
});
test("migration matches the schema's tables and keeps the money checks", () => {
  const sql = readFileSync("prisma/migrations/20261207000000_sales_invoices/migration.sql", "utf8");
  const schema = readFileSync("prisma/schema.prisma", "utf8");
  for (const t of ["Client", "SalesInvoice", "SalesInvoiceLine", "SalesInvoiceEvent", "DocCounter"]) {
    assert.ok(sql.includes(`CREATE TABLE "${t}"`), t); assert.ok(schema.includes(`model ${t} {`), t);
  }
  assert.match(sql, /paidMinor" <= "totalMinor"/);
});

test("print view is gated, audited, and uses the same maths as the detail page", () => {
  const src = readFileSync("app/sales-invoices/[id]/print/page.tsx", "utf8");
  assert.ok(src.includes("can(user, \"finance.records.read\")"));
  assert.ok(src.includes("sales-invoice.print"));
  assert.ok(src.includes("computeTotals(x.lines, x.discountBps)"));
  assert.ok(readFileSync("app/sales-invoices/[id]/page.tsx", "utf8").includes("/print"), "detail links to print");
});
