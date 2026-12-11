import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEFAULT_TEMPLATE, MIN_CONTRAST, canManageTemplate, changedFields, contrastOnWhite, docCounterKey, exampleNumbers, formatDocNumber, templateFrom, validateTemplate } from "../lib/doc-template";
import type { TemplateForm } from "../lib/doc-template";
import { counterKey, formatNumber } from "../lib/sales-invoices";
import { formatQuoteNumber, quoteCounterKey } from "../lib/quotations";

const m = (slug: string, type = "MEMBER") => ({ departmentId: `d-${slug}`, type, department: { slug } });
const fin = { id: "f", memberships: [m("finance-and-administration", "HEAD")] };
const ops = { id: "o", memberships: [m("operations", "HEAD")] };
const admin = { id: "a", systemRole: "ADMIN", memberships: [] };

const form = (over: Partial<TemplateForm> = {}): TemplateForm => ({
  companyName: "EAK PUSTAK", tagline: "", address: "", email: "", phone: "", taxId: "", footerText: "", paymentInfo: "", quoteTerms: "",
  accentColor: "#1F4E79", invoicePrefix: "INV", quotePrefix: "QUO", numberYear: "yes", numberDigits: "4", ...over,
});
const err = (over: Partial<TemplateForm>) => { const r = validateTemplate(form(over)); assert.ok(!r.ok, JSON.stringify(over)); return (r as { error: string }).error; };

test("access: only the Finance head edits the template; Operations head, Admin role and others cannot", () => {
  assert.ok(canManageTemplate(fin));
  for (const u of [ops, admin, { id: "x", memberships: [] }]) assert.ok(!canManageTemplate(u));
});

test("numbering: the defaults reproduce the numbers already issued, and the counter keys already in use", () => {
  const d = DEFAULT_TEMPLATE;
  for (const seq of [1, 7, 1234, 12345]) {
    assert.equal(formatDocNumber(d.invoicePrefix, d, 2026, seq), formatNumber(2026, seq));
    assert.equal(formatDocNumber(d.quotePrefix, d, 2026, seq), formatQuoteNumber(2026, seq));
  }
  assert.equal(docCounterKey(d.invoicePrefix, d, 2026), counterKey(2026));
  assert.equal(docCounterKey(d.quotePrefix, d, 2026), quoteCounterKey(2026));
});

test("numbering: year left out gives one running count that cannot repeat across years; prefix is part of the key", () => {
  const t = { numberYear: false, numberDigits: 5 };
  assert.equal(formatDocNumber("FIN", t, 2026, 42), "FIN-00042");
  assert.equal(docCounterKey("FIN", t, 2026), docCounterKey("FIN", t, 2027), "same count in every year");
  assert.notEqual(docCounterKey("FIN", { numberYear: true }, 2026), docCounterKey("FIN", { numberYear: true }, 2027), "restarts each year with the year");
  assert.notEqual(docCounterKey("INV", { numberYear: true }, 2026), docCounterKey("FIN", { numberYear: true }, 2026), "different prefix, different count");
  assert.equal(formatDocNumber("INV", { numberYear: true, numberDigits: 3 }, 2026, 12345), "INV-2026-12345", "a longer count is never cut");
});

test("validation: a good form is accepted, trimmed, empty optionals become null, prefix and colour normalised", () => {
  const r = validateTemplate(form({ companyName: "  Eak Pustak  ", address: " 1 Road\r\nCity ", email: "a@b.co", accentColor: "#1f4e79", invoicePrefix: " fin ", numberYear: "no", numberDigits: "6" }));
  assert.ok(r.ok);
  const v = (r as Extract<typeof r, { ok: true }>).value;
  assert.deepEqual([v.companyName, v.address, v.tagline, v.accentColor, v.invoicePrefix, v.numberYear, v.numberDigits], ["Eak Pustak", "1 Road\nCity", null, "#1F4E79", "FIN", false, 6]);
});

test("validation: company name, email, lengths and control characters", () => {
  assert.match(err({ companyName: "   " }), /company name/i);
  assert.match(err({ email: "not-an-email" }), /email/i);
  assert.match(err({ companyName: "x".repeat(121) }), /120/);
  assert.match(err({ paymentInfo: "x".repeat(601) }), /600/);
  assert.match(err({ quoteTerms: "x".repeat(2001) }), /2000/);
  assert.match(err({ footerText: "x".repeat(301) }), /300/);
  assert.match(err({ tagline: "line\nbreak" }), /not allowed/, "single-line fields refuse line breaks");
  assert.match(err({ address: "a\u0000b" }), /not allowed/);
  assert.match(err({ footerText: "a‮b" }), /not allowed/, "bidi override refused");
  assert.ok(validateTemplate(form({ address: "a\nb", footerText: "a\nb", paymentInfo: "a\nb", quoteTerms: "a\nb" })).ok, "multi-line fields accept line breaks");
});

test("validation: accent colour must be hex and readable on white", () => {
  for (const bad of ["red", "#FFF", "1F4E79", "#GGGGGG", "#1F4E79;x", "url(x)", ""]) assert.match(err({ accentColor: bad }), /hex colour/, bad);
  assert.match(err({ accentColor: "#FFFF00" }), /too light/);
  assert.match(err({ accentColor: "#AAAAAA" }), /too light/);
  assert.ok(contrastOnWhite("#000000") > 20 && contrastOnWhite("#FFFFFF") < 1.1);
  assert.ok(contrastOnWhite("#1F4E79") >= MIN_CONTRAST);
  assert.ok(validateTemplate(form({ accentColor: "#767676" })).ok, "the lightest grey that still reaches 4.5:1 is accepted");
  assert.match(err({ accentColor: "#777777" }), /too light/, "one step lighter is refused");
});

test("validation: numbering rules", () => {
  assert.match(err({ invoicePrefix: "I" }), /invoice prefix/i);
  assert.match(err({ invoicePrefix: "INV1" }), /invoice prefix/i);
  assert.match(err({ quotePrefix: "Q-U" }), /quotation prefix/i);
  assert.match(err({ invoicePrefix: "ABCDEFGHIJK" }), /invoice prefix/i);
  assert.match(err({ invoicePrefix: "quo" }), /different prefixes/);
  assert.match(err({ numberYear: "maybe" }), /year/);
  for (const d of ["2", "9", "", "abc", "4.5", "-4"]) assert.match(err({ numberDigits: d }), /3 to 8/, d);
  for (const d of ["3", "8"]) assert.ok(validateTemplate(form({ numberDigits: d })).ok, d);
});

test("changedFields lists names only; templateFrom falls back to defaults and the COMPANY_NAME env", () => {
  const a = templateFrom(null);
  assert.deepEqual(a, DEFAULT_TEMPLATE);
  assert.equal(templateFrom(null, "  Acme  ").companyName, "Acme");
  const b = { ...a, paymentInfo: "Bank XYZ 123", footerText: "f" };
  assert.deepEqual(changedFields(a, b).sort(), ["footerText", "paymentInfo"]);
  assert.deepEqual(changedFields(a, a), []);
  assert.equal(templateFrom({ ...b, id: "default" }).paymentInfo, "Bank XYZ 123");
  assert.deepEqual(exampleNumbers(a, 2026), { invoice: "INV-2026-0001", quotation: "QUO-2026-0001" });
});

// ---- wiring (static checks of the files that cannot run here) ---------------------------------------------

const read = (f: string) => readFileSync(f, "utf8");

test("pages and action are gated by canManageTemplate; a refused write is audited; the audit lists names, not values", () => {
  for (const f of ["app/document-templates/page.tsx", "app/document-templates/preview/page.tsx"]) assert.ok(read(f).includes("can(user, \"finance.templates.manage\")"), f);
  const a = read("app/document-templates/actions.ts");
  assert.ok(a.includes("can(user, \"finance.templates.manage\")") && a.includes('"doc-template.write"') && a.includes('"denied"'));
  assert.ok(a.includes('"doc-template.update"') && a.includes("metadata: { changed }"), "success audit carries field names only");
  assert.ok(!/metadata:[^}]*paymentInfo/.test(a), "payment details never go into the audit log");
});

test("save is guarded by the version that was read, and a concurrent first save is reported as stale", () => {
  const a = read("app/document-templates/actions.ts");
  assert.ok(a.includes("where: { id: \"default\", version: seen }") && a.includes("version: seen + 1"));
  assert.ok(a.includes('(row?.version ?? 0) !== seen') && a.includes('code === "P2002"'));
  assert.ok(read("app/document-templates/page.tsx").includes("row?.version ?? 0"));
});

test("both print views and the preview use the template; no print view reads COMPANY_NAME directly any more", () => {
  for (const f of ["app/sales-invoices/[id]/print/page.tsx", "app/quotations/[id]/print/page.tsx", "app/document-templates/preview/page.tsx"]) {
    const s = read(f);
    assert.ok(s.includes("loadTemplate()") && s.includes("<Letterhead t={tpl}>") && s.includes("<DocFooter t={tpl}"), f);
    assert.ok(!s.includes("COMPANY_NAME"), f);
  }
  assert.ok(read("app/sales-invoices/[id]/print/page.tsx").includes("<DocFooter t={tpl} payment />"), "payment details print on invoices");
  assert.ok(!/payment/.test(read("app/quotations/[id]/print/page.tsx")), "payment details never print on quotations");
  assert.ok(!/x\.notes/.test(read("app/quotations/[id]/print/page.tsx")), "internal notes are still never printed on quotations");
});

test("all three numbering sites use the template inside the transaction", () => {
  const inv = read("app/sales-invoices/actions.ts");
  const quo = read("app/quotations/actions.ts");
  assert.ok(inv.includes("loadTemplate(tx)") && inv.includes("docCounterKey(tpl.invoicePrefix") && inv.includes("formatDocNumber(tpl.invoicePrefix"));
  assert.equal((quo.match(/loadTemplate\(tx\)/g) ?? []).length, 2);
  assert.ok(quo.includes("formatDocNumber(tpl.quotePrefix") && quo.includes("formatDocNumber(tpl.invoicePrefix"), "quotation and the invoice made from it use their own prefixes");
  for (const s of [inv, quo]) assert.ok(!/formatNumber\(|formatQuoteNumber\(|counterKey\(/.test(s), "no hard-coded numbering left in actions");
});

test("new quotations are pre-filled with the default terms without overriding what was typed; nav item is for managers only", () => {
  // Template terms come first and ...searchParams last, so text typed before an error is never overwritten (V3 may add a deal's client preselect between them).
  assert.match(read("app/quotations/new/page.tsx"), /v=\{\{ terms: tpl\.quoteTerms \?\? "",.*\.\.\.searchParams \}\}/);
  assert.match(read("lib/nav.ts"), /can\(u, "finance.records.manage"\), e\("doc-templates", "\/document-templates"/);
});

test("migration and schema agree on the columns, the single row and the checks", () => {
  // The table was created by one migration and extended by later ones (the logo columns, then the GST switch), so all are read.
  const sql = read("prisma/migrations/20261209000000_doc_template/migration.sql") + read("prisma/migrations/20261215000000_template_logo/migration.sql") + read("prisma/migrations/20270101000000_gst/migration.sql");
  const schema = read("prisma/schema.prisma");
  const start = schema.indexOf("model DocTemplate");
  const model = schema.slice(start, schema.indexOf("\n}\n", start)); // this model only, not every model written after it
  const cols = [...model.matchAll(/^\s{2}(\w+)\s+(String|Int|Boolean|DateTime)(\?)?/gm)].map((x) => x[1]);
  for (const c of cols) assert.ok(sql.includes(`"${c}"`), `column ${c} in the migration`);
  assert.ok(model.includes('@relation("DocTemplateEditor"') && schema.includes('@relation("DocTemplateEditor")'), "relation on both sides");
  for (const k of ["single_row", "accent", "prefixes", "digits", "company", "lengths"]) assert.ok(sql.includes(`"DocTemplate_${k}"`), k);
  assert.ok(sql.includes(`"invoicePrefix" <> "quotePrefix"`));
});
