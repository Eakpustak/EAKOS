import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { addDaysISO, availableQuoteActions, canConvert, canEditQuotation, canManageQuotes, canViewQuotes, decideQuotation, displayQuoteStatus, formatQuoteNumber, quoteCounterKey, quoteStatusLabel, validateConversion, validateQuotation } from "../lib/quotations";
import { computeTotals, validateInvoice } from "../lib/sales-invoices";

const m = (slug: string, type = "MEMBER") => ({ departmentId: `d-${slug}`, type, department: { slug } });
const fin = { id: "f", memberships: [m("finance-and-administration", "HEAD")] };
const ops = { id: "o", memberships: [m("operations", "HEAD")] };
const sales = { id: "s", memberships: [m("sales-and-marketing", "HEAD")] };
const admin = { id: "a", systemRole: "ADMIN", memberships: [] };
const TODAY = "2026-11-10";
const row = (d = "Website design", q = "2", p = "1000", t = "18") => ({ d, q, p, t });
const form = (over: Record<string, unknown> = {}) => ({ clientId: "c1", currency: "INR", issueDate: "2026-11-01", validUntil: "2026-11-30", discount: "", terms: "", notes: "", rows: [row()], ...over }) as Parameters<typeof validateQuotation>[0];
const q = (status: string, validUntilISO = "2026-12-31") => ({ status, validUntilISO });

test("access: the same people as sales invoices (Finance head manages, Operations head reads, others nothing)", () => {
  assert.ok(canManageQuotes(fin) && canViewQuotes(fin));
  assert.ok(!canManageQuotes(ops) && canViewQuotes(ops));
  for (const u of [sales, admin, { id: "x", memberships: [] }]) assert.ok(!canViewQuotes(u) && !canManageQuotes(u));
});

test("numbers", () => { assert.equal(formatQuoteNumber(2026, 7), "QUO-2026-0007"); assert.equal(quoteCounterKey(2026), "QUO-2026"); });
test("addDaysISO crosses month and year ends", () => {
  assert.equal(addDaysISO("2026-11-10", 30), "2026-12-10");
  assert.equal(addDaysISO("2026-12-31", 1), "2027-01-01");
  assert.equal(addDaysISO("2028-02-28", 1), "2028-02-29");
});

test("validation: good input keeps terms and notes, blank rows skipped", () => {
  const ok = validateQuotation(form({ terms: "  50% advance.\nValid for 30 days.  ", notes: "internal", rows: [row(), { d: "", q: "", p: "", t: "" }, row("Hosting", "1", "250.50", "")] }));
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.lines.length, 2);
    assert.equal(ok.terms, "50% advance.\nValid for 30 days.");
    assert.equal(ok.totals.totalMinor, 236000 + 25050);
    assert.equal(ok.validUntil, "2026-11-30");
  }
  const none = validateQuotation(form());
  assert.ok(none.ok && none.terms === null && none.notes === null);
});
test("validation: dates, client, currency, limits", () => {
  assert.ok(!validateQuotation(form({ clientId: "" })).ok);
  assert.ok(!validateQuotation(form({ currency: "XXX" })).ok);
  assert.ok(!validateQuotation(form({ validUntil: "2026-10-31" })).ok, "valid-until before issue");
  assert.ok(validateQuotation(form({ validUntil: "2026-11-01" })).ok, "valid through the issue day is allowed");
  assert.ok(!validateQuotation(form({ validUntil: "2028-01-01" })).ok, "more than 365 days");
  assert.ok(!validateQuotation(form({ validUntil: "2026-02-30" })).ok, "impossible date");
  assert.ok(!validateQuotation(form({ issueDate: "" })).ok);
  assert.ok(!validateQuotation(form({ discount: "101" })).ok);
  assert.ok(!validateQuotation(form({ terms: "x".repeat(2001) })).ok);
  assert.ok(validateQuotation(form({ terms: "x".repeat(2000) })).ok);
  assert.ok(!validateQuotation(form({ terms: "bad\u0000text" })).ok);
  assert.ok(!validateQuotation(form({ terms: "a\u202Eb" })).ok, "bidi override refused");
  assert.ok(!validateQuotation(form({ notes: "x".repeat(1001) })).ok);
  assert.ok(!validateQuotation(form({ rows: [] })).ok);
});
test("validation: the shared line rules say 'quotation', not 'invoice'", () => {
  const eleven = validateQuotation(form({ rows: Array.from({ length: 11 }, () => row()) }));
  assert.ok(!eleven.ok && /quotation/i.test(eleven.error) && !/invoice/i.test(eleven.error));
  const zero = validateQuotation(form({ discount: "100" }));
  assert.ok(!zero.ok && /quotation total/.test(zero.error));
  const inv = validateInvoice({ clientId: "c", currency: "INR", issueDate: "2026-11-01", dueDate: "2026-11-30", discount: "100", notes: "", rows: [row()] });
  assert.ok(!inv.ok && /invoice total/.test(inv.error), "invoice wording unchanged by the refactor");
  const partial = validateQuotation(form({ rows: [row(), { d: "", q: "3", p: "", t: "" }] }));
  assert.ok(!partial.ok && /Line 2/.test(partial.error));
});

test("expiry is derived: valid through the last day, only for SENT", () => {
  assert.equal(displayQuoteStatus("SENT", "2026-11-10", "2026-11-10"), "SENT");
  assert.equal(displayQuoteStatus("SENT", "2026-11-09", "2026-11-10"), "EXPIRED");
  for (const s of ["DRAFT", "ACCEPTED", "REJECTED", "CONVERTED"]) assert.equal(displayQuoteStatus(s, "2020-01-01", TODAY), s, s);
  assert.equal(quoteStatusLabel("EXPIRED"), "Expired");
  assert.equal(quoteStatusLabel("toString"), "toString", "prototype keys are not labels");
});

test("actions by state", () => {
  assert.deepEqual(availableQuoteActions(fin, q("DRAFT"), TODAY), ["send"]);
  assert.deepEqual(availableQuoteActions(fin, q("SENT"), TODAY), ["accept", "reject"]);
  assert.deepEqual(availableQuoteActions(fin, q("SENT", TODAY), TODAY), ["accept", "reject"], "still open on the last day");
  assert.deepEqual(availableQuoteActions(fin, q("SENT", "2026-11-09"), TODAY), [], "expired: nothing");
  assert.deepEqual(availableQuoteActions(fin, q("ACCEPTED", "2020-01-01"), TODAY), ["convert"], "acceptance is not time limited");
  for (const s of ["REJECTED", "CONVERTED"]) assert.deepEqual(availableQuoteActions(fin, q(s), TODAY), [], s);
  for (const s of ["DRAFT", "SENT", "ACCEPTED"]) assert.deepEqual(availableQuoteActions(ops, q(s), TODAY), [], `Operations head cannot act on ${s}`);
  assert.ok(canEditQuotation(fin, q("DRAFT")) && !canEditQuotation(fin, q("SENT")) && !canEditQuotation(ops, q("DRAFT")));
});

test("decisions: send, accept, reject", () => {
  assert.ok(!decideQuotation(ops, q("DRAFT"), "send", "", TODAY).ok);
  const send = decideQuotation(fin, q("DRAFT"), "send", "", TODAY); assert.ok(send.ok && send.to === "SENT");
  assert.ok(!decideQuotation(fin, q("SENT"), "send", "", TODAY).ok, "cannot send twice");
  const acc = decideQuotation(fin, q("SENT"), "accept", " by email ", TODAY); assert.ok(acc.ok && acc.to === "ACCEPTED" && acc.comment === "by email");
  const acc2 = decideQuotation(fin, q("SENT"), "accept", "", TODAY); assert.ok(acc2.ok && acc2.comment === null, "accept needs no note");
  assert.ok(!decideQuotation(fin, q("DRAFT"), "accept", "", TODAY).ok, "a draft was never offered");
  assert.ok(!decideQuotation(fin, q("SENT", "2026-11-09"), "accept", "", TODAY).ok, "expired cannot be accepted");
  assert.ok(!decideQuotation(fin, q("SENT", "2026-11-09"), "reject", "too late", TODAY).ok, "expired cannot be rejected");
  assert.ok(!decideQuotation(fin, q("SENT"), "reject", "", TODAY).ok, "reject needs a reason");
  assert.ok(!decideQuotation(fin, q("SENT"), "reject", "no", TODAY).ok, "reason of 2 characters is too short");
  const rej = decideQuotation(fin, q("SENT"), "reject", "went elsewhere", TODAY); assert.ok(rej.ok && rej.to === "REJECTED");
  assert.ok(!decideQuotation(fin, q("REJECTED"), "accept", "", TODAY).ok, "rejected is final");
  assert.ok(!decideQuotation(fin, q("ACCEPTED"), "reject", "changed mind", TODAY).ok, "accepted is final");
  assert.ok(!decideQuotation(fin, q("ACCEPTED"), "convert", "", TODAY).ok, "convert has its own step, not this one");
  for (const bad of ["toString", "constructor", "__proto__", "", "cancel"]) assert.ok(!decideQuotation(fin, q("SENT"), bad, "x y z", TODAY).ok, bad);
  assert.ok(!decideQuotation(fin, q("SENT"), "reject", "bad\u0000text", TODAY).ok);
  assert.ok(!decideQuotation(fin, q("SENT"), "reject", "x".repeat(1001), TODAY).ok);
});

test("conversion: the due date must be today..a year out", () => {
  assert.deepEqual(validateConversion(TODAY, "2026-12-10"), { ok: true, dueDate: "2026-12-10" });
  assert.ok(validateConversion(TODAY, TODAY).ok, "due today is allowed");
  assert.ok(!validateConversion(TODAY, "2026-11-09").ok, "past");
  assert.ok(!validateConversion(TODAY, "2027-11-11").ok, "366 days");
  assert.ok(validateConversion(TODAY, "2027-11-10").ok, "exactly 365 days");
  for (const bad of ["", "tomorrow", "2026-02-30", "10/12/2026"]) assert.ok(!validateConversion(TODAY, bad).ok, bad);
});
test("conversion: only an accepted quotation, once, for an active client, by the manager", () => {
  const active = { status: "ACTIVE" };
  assert.ok(canConvert(fin, q("ACCEPTED"), active, TODAY).ok);
  assert.ok(canConvert(fin, q("ACCEPTED", "2020-01-01"), active, TODAY).ok, "accepted before it expired");
  for (const s of ["DRAFT", "SENT", "REJECTED", "CONVERTED"]) assert.ok(!canConvert(fin, q(s), active, TODAY).ok, `${s} cannot be converted`);
  assert.ok(!canConvert(ops, q("ACCEPTED"), active, TODAY).ok, "read-only head");
  assert.ok(!canConvert(sales, q("ACCEPTED"), active, TODAY).ok);
  assert.ok(!canConvert(fin, q("ACCEPTED"), { status: "INACTIVE" }, TODAY).ok, "deactivated client");
  assert.ok(!canConvert(fin, q("ACCEPTED"), null, TODAY).ok, "missing client");
});
test("conversion keeps the amount: the invoice made from the stored lines has the quotation's total", () => {
  const v = validateQuotation(form({ discount: "12.5", rows: [row("A", "3", "199.99", "18"), row("B", "1.5", "333", "5"), row("C", "10", "0.01", "")] }));
  assert.ok(v.ok);
  if (!v.ok) return;
  const again = computeTotals(v.lines, v.discountBps);
  assert.deepEqual([again.subtotalMinor, again.discountMinor, again.taxMinor, again.totalMinor], [v.totals.subtotalMinor, v.totals.discountMinor, v.totals.taxMinor, v.totals.totalMinor]);
});

// ---- Source guards (no database here, so the wiring is pinned by reading the files) -----------------------

test("source guards: every write goes through the manager check", () => {
  const src = readFileSync("app/quotations/actions.ts", "utf8");
  for (const fn of ["actOnQuotation", "convertQuotation"]) {
    const body = src.slice(src.indexOf(`export async function ${fn}`));
    assert.ok(body.slice(0, 200).includes("await requireManager()"), `${fn} checks the manager first`);
  }
  // Saving a draft is also open to the deal's owner: no deal, no write for them, and editing needs the loaded deal to allow it. Both refuse through deny().
  const save = src.slice(src.indexOf("export async function saveQuotation"), src.indexOf("const v = validateQuotation"));
  assert.ok(save.includes('can(user, "finance.records.manage")') && save.includes("!editing && !form.leadId") && save.includes("canEditDealQuotation(user, row, own)"), "saveQuotation checks Finance or the deal before anything else");
  assert.equal((save.match(/return deny\(user\.id\)/g) ?? []).length, 2, "both refusals are audited and redirect");
  assert.equal((src.match(/export async function/g) ?? []).length, 3, "no unreviewed exported action");
});
test("source guards: writes are status-guarded and conversion is atomic and single-use", () => {
  const src = readFileSync("app/quotations/actions.ts", "utf8");
  assert.ok(src.includes('status: "DRAFT"'), "edits are guarded on DRAFT in the write");
  assert.ok(src.includes("where: { id: cur.id, status: cur.status }"), "send/accept/reject guarded on the status that was read");
  const conv = src.slice(src.indexOf("export async function convertQuotation"));
  assert.ok(conv.includes('where: { id: cur.id, status: "ACCEPTED" }'), "convert guarded on ACCEPTED");
  assert.ok(conv.indexOf("$transaction") < conv.indexOf("salesInvoice.create"), "invoice is created inside the transaction");
  assert.ok(conv.indexOf('status: "ACCEPTED"') < conv.indexOf("salesInvoice.create"), "the status guard runs before the invoice is created");
  assert.ok(conv.includes("quotationId: cur.id"), "the invoice records its quotation");
  assert.ok(conv.includes("totals.totalMinor !== cur.totalMinor"), "refuses to invoice a different amount");
  assert.ok(!/notes:/.test(conv.slice(conv.indexOf("salesInvoice.create"), conv.indexOf("salesInvoiceLine.createMany"))), "internal notes are not copied onto the invoice");
  assert.ok(!/redirect\(|back\(/.test(src.slice(src.indexOf("await db.$transaction"), src.indexOf("} catch (e) {"))), "no redirect inside the first try block");
});
test("pages are gated and the print view hides internal notes", () => {
  for (const f of ["app/quotations/page.tsx", "app/quotations/[id]/page.tsx", "app/quotations/[id]/print/page.tsx"]) assert.ok(readFileSync(f, "utf8").includes("can(user, \"finance.records.read\")"), f);
  assert.ok(readFileSync("app/quotations/new/page.tsx", "utf8").includes("can(user, \"finance.records.manage\")"));
  assert.ok(readFileSync("app/quotations/[id]/edit/page.tsx", "utf8").includes("canEditQuotation(user"));
  const print = readFileSync("app/quotations/[id]/print/page.tsx", "utf8");
  assert.ok(print.includes("quotation.print") && print.includes("computeTotals(x.lines, x.discountBps)"));
  assert.ok(!/x\.notes/.test(print), "internal notes are never printed");
  assert.ok(readFileSync("app/quotations/[id]/page.tsx", "utf8").includes("/print"), "detail links to print");
});
test("the nav item and the invoice back-link point at pages that exist", () => {
  const shell = readFileSync("lib/shell.tsx", "utf8");
  assert.match(shell, /can\(user, "finance.records.read"\) && <NavItem key="quotations" href="\/quotations"/);
  const inv = readFileSync("app/sales-invoices/[id]/page.tsx", "utf8");
  assert.ok(inv.includes("/quotations/${x.quotation.id}") && inv.includes("quotation: { select"));
  for (const f of ["page.tsx", "new/page.tsx", "[id]/page.tsx", "[id]/edit/page.tsx", "[id]/print/page.tsx", "actions.ts"]) assert.ok(readFileSync(`app/quotations/${f}`, "utf8").length > 100, f);
});
test("migration and schema agree on the tables, the unique invoice link and the checks", () => {
  const sql = readFileSync("prisma/migrations/20261208000000_quotations/migration.sql", "utf8");
  const schema = readFileSync("prisma/schema.prisma", "utf8");
  for (const t of ["Quotation", "QuotationLine", "QuotationEvent"]) { assert.ok(sql.includes(`CREATE TABLE "${t}"`), t); assert.ok(schema.includes(`model ${t} {`), t); }
  assert.ok(sql.includes('CREATE UNIQUE INDEX "SalesInvoice_quotationId_key"'), "one invoice per quotation");
  assert.match(schema, /quotationId\s+String\?\s+@unique/);
  assert.match(sql, /"validUntil" >= "issueDate"/);
  assert.match(sql, /"totalMinor" > 0/);
  // every scalar column of the Quotation model exists in the migration, and the other way round
  const model = schema.slice(schema.indexOf("model Quotation {"), schema.indexOf("model QuotationLine {"));
  const cols = [...model.matchAll(/^\s{2}(\w+)\s+(String|Int|DateTime|QuotationStatus)\??\b/gm)].map((x) => x[1]);
  const table = sql.slice(sql.indexOf('CREATE TABLE "Quotation" ('), sql.indexOf('CREATE UNIQUE INDEX "Quotation_number_key"'))
    // V3 slice 1.1 added Quotation.leadId in its own migration
    + readFileSync("prisma/migrations/20261220000000_v3_deal_links/migration.sql", "utf8");
  for (const c of cols) assert.ok(table.includes(`"${c}"`), `column ${c} is in the migration`);
  assert.equal(cols.length, 21, "Quotation has 21 scalar columns (20 from the quotations migration + leadId from V3)");
});
