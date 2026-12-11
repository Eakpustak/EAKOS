import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  gstModeFor, gstSettingsProblem, gstSummaryText, gstTaxRows, gstinCheckChar, gstinProblem, hsnProblem, invoiceGstFacts, isStateCode,
  missingHsn, placeOfSupply, rateSummary, splitLineTax, stateLabel,
} from "../lib/gst";
import { computeTotals, validateLines } from "../lib/sales-invoices";
import { validateClient } from "../lib/clients";
import { templateFrom, DEFAULT_TEMPLATE, changedFields } from "../lib/doc-template";
import { invoicePdf } from "../lib/pdf-model";

const GOOD = "27AAPFU0939F1ZV"; // Maharashtra
const KA = "29AAGCB7383J1Z4"; // Karnataka

test("GSTIN: format, state code and check character", () => {
  assert.equal(gstinProblem(GOOD), null);
  assert.equal(gstinProblem(KA.toLowerCase()), null, "case and spaces do not matter");
  assert.equal(gstinProblem(` ${GOOD.slice(0, 7)} ${GOOD.slice(7)} `), null);
  assert.match(gstinProblem("27AAPFU0939F1ZW") ?? "", /mistyped/);
  assert.match(gstinProblem("99AAPFU0939F1ZV") ?? "", /state code/);
  assert.match(gstinProblem("27AAPFU0939F1Z") ?? "", /15 characters/);
  assert.equal(gstinCheckChar(GOOD.slice(0, 14)), "V");
});

test("states and HSN/SAC", () => {
  assert.equal(isStateCode("29"), true);
  assert.equal(isStateCode("25"), false, "25 (old Daman and Diu) is merged into 26");
  assert.equal(stateLabel("29"), "Karnataka (29)");
  assert.equal(hsnProblem(""), null);
  for (const ok of ["9983", "998313", "84713010"]) assert.equal(hsnProblem(ok), null, ok);
  for (const bad of ["99", "12345", "1234567", "ABCD", "123456789"]) assert.notEqual(hsnProblem(bad), null, bad);
});

test("place of supply and supply type", () => {
  assert.equal(placeOfSupply("29", "27"), "27");
  assert.equal(placeOfSupply("29", null), "29", "no client state: the company's own state");
  assert.equal(placeOfSupply("29", "zz"), "29");
  assert.equal(gstModeFor("29", "29"), "INTRA");
  assert.equal(gstModeFor("29", "27"), "INTER");
  const company = { gstin: KA, stateCode: "29" };
  assert.deepEqual(invoiceGstFacts(company, { taxId: GOOD, stateCode: "29" }), { gstMode: "INTER", placeOfSupply: "27", sellerGstin: KA, buyerGstin: GOOD }, "a valid buyer GSTIN's state wins");
  assert.deepEqual(invoiceGstFacts(company, { taxId: "not a gstin", stateCode: null }), { gstMode: "INTRA", placeOfSupply: "29", sellerGstin: KA, buyerGstin: null });
  assert.deepEqual(invoiceGstFacts(company, { taxId: null, stateCode: "27" }), { gstMode: "INTER", placeOfSupply: "27", sellerGstin: KA, buyerGstin: null });
});

test("tax split: CGST + SGST always equals the stored tax; odd paisa to SGST; IGST takes it all", () => {
  assert.deepEqual(splitLineTax(1801, "INTRA"), { cgstMinor: 900, sgstMinor: 901, igstMinor: 0 });
  assert.deepEqual(splitLineTax(1800, "INTER"), { cgstMinor: 0, sgstMinor: 0, igstMinor: 1800 });
  const lines = [
    { quantityMilli: 1000, unitPriceMinor: 100_000, taxBps: 1800 },
    { quantityMilli: 3000, unitPriceMinor: 3_333, taxBps: 1800 },
    { quantityMilli: 1000, unitPriceMinor: 50_000, taxBps: 500 },
    { quantityMilli: 1000, unitPriceMinor: 10_000, taxBps: 0 },
  ];
  const t = computeTotals(lines, 750);
  for (const mode of ["INTRA", "INTER"] as const) {
    const rows = gstTaxRows(mode, lines, t.lines);
    assert.equal(rows.reduce((s, r) => s + r.minor, 0), t.taxMinor, mode);
  }
  const summary = rateSummary(lines.map((l, i) => ({ taxBps: l.taxBps, ...t.lines[i] })), "INTRA");
  assert.deepEqual(summary.map((r) => r.rateBps), [0, 500, 1800]);
  assert.equal(summary.reduce((s, r) => s + r.taxableMinor, 0), t.subtotalMinor - t.discountMinor);
  assert.match(gstSummaryText("INTRA", lines, t.lines, (n) => String(n)), /18%: taxable \d+ · CGST 9% \d+ · SGST 9% \d+/);
  assert.match(gstSummaryText("INTER", lines, t.lines, (n) => String(n)), /5%: taxable \d+ · IGST 5% \d+/);
});

test("settings check and HSN required on taxed lines", () => {
  assert.equal(gstSettingsProblem(false, null, null), null);
  assert.match(gstSettingsProblem(true, null, "29") ?? "", /GSTIN/);
  assert.match(gstSettingsProblem(true, KA, null) ?? "", /state/);
  assert.match(gstSettingsProblem(true, KA, "27") ?? "", /different state/);
  assert.equal(gstSettingsProblem(true, KA, "29"), null);
  assert.equal(missingHsn([{ taxBps: 0, hsnSac: null }, { taxBps: 1800, hsnSac: "9983" }]), null);
  assert.match(missingHsn([{ taxBps: 0, hsnSac: null }, { taxBps: 1800, hsnSac: null }]) ?? "", /^Line 2/);
});

test("line validation reads the HSN/SAC column and rejects a bad code", () => {
  const ok = validateLines([{ d: "Consulting", q: "1", p: "1000", t: "18", h: "998313" }], "INR", 0);
  assert.equal(ok.ok && ok.lines[0].hsnSac, "998313");
  const bad = validateLines([{ d: "Consulting", q: "1", p: "1000", t: "18", h: "12" }], "INR", 0);
  assert.equal(bad.ok, false);
  const none = validateLines([{ d: "Consulting", q: "1", p: "1000", t: "" }], "INR", 0);
  assert.equal(none.ok && none.lines[0].hsnSac, null, "no column: still works (GST off)");
});

test("client: GSTIN checked, state filled from it, mismatch refused", () => {
  const base = { name: "Acme", email: "", phone: "", address: "" };
  const a = validateClient({ ...base, taxId: GOOD.toLowerCase() });
  assert.equal(a.ok && a.taxId, GOOD);
  assert.equal(a.ok && a.stateCode, "27");
  assert.equal(validateClient({ ...base, taxId: "27AAPFU0939F1ZW" }).ok, false, "typo caught");
  assert.equal(validateClient({ ...base, taxId: GOOD, stateCode: "29" }).ok, false);
  assert.equal(validateClient({ ...base, taxId: "VAT-123", stateCode: "" }).ok, true, "a non-GST tax number is still allowed");
  assert.equal(validateClient({ ...base, taxId: "", stateCode: "99" }).ok, false);
});

test("template: GST only when switched on AND valid; never listed as a changed field", () => {
  const row = { ...DEFAULT_TEMPLATE, taxId: KA, gstEnabled: true, gstStateCode: "29" };
  assert.deepEqual(templateFrom(row).gst, { gstin: KA, stateCode: "29" });
  assert.equal(templateFrom({ ...row, gstEnabled: false }).gst, undefined);
  assert.equal(templateFrom({ ...row, taxId: "junk" }).gst, undefined, "a later bad tax number turns GST off rather than printing nonsense");
  assert.deepEqual(changedFields(templateFrom(row), templateFrom(row)), []);
});

test("PDF: tax invoice title, GSTINs, place of supply, HSN and split tax rows", () => {
  const tpl = templateFrom({ ...DEFAULT_TEMPLATE, taxId: KA, gstEnabled: true, gstStateCode: "29" });
  const lines = [{ description: "Design", quantityMilli: 1000, unitPriceMinor: 100_000, taxBps: 1800, hsnSac: "998391" }];
  const t = computeTotals(lines, 0);
  const x = {
    number: "INV-2027-0001", status: "SENT", currency: "INR", issueDate: new Date("2027-01-02T00:00:00Z"), dueDate: new Date("2027-01-16T00:00:00Z"), notes: null,
    subtotalMinor: t.subtotalMinor, discountMinor: 0, discountBps: 0, taxMinor: t.taxMinor, totalMinor: t.totalMinor, paidMinor: 0,
    client: { name: "Acme", email: null, address: null, taxId: GOOD }, lines,
  };
  const intra = invoicePdf({ ...x, gstMode: "INTRA", placeOfSupply: "29", sellerGstin: KA, buyerGstin: null }, tpl);
  assert.equal(intra.title, "Tax invoice");
  assert.equal(intra.company.taxId, `GSTIN ${KA}`);
  assert.ok(intra.party.includes("Place of supply: Karnataka (29)"));
  assert.ok(intra.party.includes("Unregistered buyer (no GSTIN)"));
  assert.deepEqual(intra.totals.map((r) => r.label), ["Subtotal", "CGST", "SGST", "Total"]);
  assert.match(intra.lines[0].description, /\(SAC 998391\)$/);
  assert.ok(intra.sections.some((s) => s.heading === "GST summary"));
  const inter = invoicePdf({ ...x, gstMode: "INTER", placeOfSupply: "27", sellerGstin: KA, buyerGstin: GOOD }, tpl);
  assert.deepEqual(inter.totals.map((r) => r.label), ["Subtotal", "IGST", "Total"]);
  assert.ok(inter.party.includes(`GSTIN ${GOOD}`));
  const plain = invoicePdf(x, templateFrom(DEFAULT_TEMPLATE));
  assert.equal(plain.title, "Invoice");
  assert.deepEqual(plain.totals.map((r) => r.label), ["Subtotal", "Tax", "Total"], "GST off: unchanged");
});

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
test("wiring: invoice and quotation saves need HSN while GST is on; facts fixed on the draft; conversion copies HSN", () => {
  const inv = read("app/sales-invoices/actions.ts");
  assert.match(inv, /if \(tplNow\.gst\) \{[\s\S]*missingHsn\(v\.lines\)/);
  assert.match(inv, /\.\.\.gstFacts \}/);
  assert.match(read("app/quotations/actions.ts"), /missingHsn\(v\.lines\)/);
  assert.match(read("app/quotations/actions.ts"), /taxBps: l\.taxBps, hsnSac: l\.hsnSac \}\)\) \}\)/, "quotation lines copied with their code");
  const mig = read("prisma/migrations/20270101000000_gst/migration.sql");
  assert.doesNotMatch(mig, /DROP /);
  for (const col of mig.split("\n").filter((l) => l.includes("ADD COLUMN"))) assert.ok(!/NOT NULL/.test(col) || /NOT NULL DEFAULT false/.test(col), col);
  assert.match(read("app/document-templates/actions.ts"), /finance\.templates\.manage/);
});
