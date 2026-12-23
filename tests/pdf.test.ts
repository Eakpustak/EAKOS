import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { MAX_PAGES, cleanText, hexToRgb, renderPdf, wrapText } from "../lib/pdf-document";
import { invoicePdf, pdfDisposition, pdfFileName, quotationPdf } from "../lib/pdf-model";
import type { InvoiceRow, PdfDoc, QuotationRow } from "../lib/pdf-model";
import { pdfHeaders } from "../lib/pdf-response";
import { DEFAULT_TEMPLATE } from "../lib/doc-template";
import { computeTotals, formatMoney } from "../lib/sales-invoices";

const tpl = {
  ...DEFAULT_TEMPLATE, address: "12 Link Road\nCuttack", email: "a@example.com", phone: "+91 1", taxId: "21ABC", footerText: "Thank you.",
  paymentInfo: "Bank: Example\nA/C 123", accentColor: "#0F766E",
};
const client = { name: "Acme Ltd", email: "ap@acme.example", address: "Plot 5\nBhubaneswar", taxId: "21AAAAA" };
const lines = (n: number) => Array.from({ length: n }, (_, i) => ({ description: `Item ${i + 1}`, quantityMilli: 1000 * (i + 1), unitPriceMinor: 1234500 + i * 50000, taxBps: i % 2 ? 1800 : 0 }));
const money = (ls: ReturnType<typeof lines>, discountBps: number) => { const t = computeTotals(ls, discountBps); return { subtotalMinor: t.subtotalMinor, discountMinor: t.discountMinor, discountBps, taxMinor: t.taxMinor, totalMinor: t.totalMinor }; };
const invoice = (over: Partial<InvoiceRow> = {}): InvoiceRow => {
  const ls = lines(4);
  return { number: "INV-2026-0042", status: "SENT", currency: "INR", issueDate: new Date("2026-11-01T00:00:00Z"), dueDate: new Date("2026-12-01T00:00:00Z"), notes: "PO 7788", ...money(ls, 1000), paidMinor: 0, client, lines: ls, ...over };
};
const quotation = (over: Partial<QuotationRow> = {}): QuotationRow => {
  const ls = lines(3);
  return { number: "QUO-2026-0007", status: "SENT", currency: "USD", issueDate: new Date("2026-11-02T00:00:00Z"), validUntil: new Date("2026-11-30T00:00:00Z"), terms: "Valid for 30 days.", ...money(ls, 0), client, lines: ls, ...over };
};
const NOW = new Date("2026-11-09T10:00:00Z");

// ---- Model: the PDF says what the print page says -------------------------------------------------------

test("model: invoice totals are the stored-line maths, with Paid and Balance due only after a payment", () => {
  const x = invoice();
  const d = invoicePdf(x, tpl);
  const t = computeTotals(x.lines, x.discountBps);
  assert.deepEqual(d.totals.map((r) => r.label), ["Subtotal", "Discount (10%)", "Tax", "Total"]);
  assert.equal(d.totals.at(-1)!.value, formatMoney(t.totalMinor, "INR"));
  assert.equal(d.lines[1].amount, formatMoney(t.lines[1].netMinor, "INR"));
  const paid = invoicePdf(invoice({ paidMinor: 100000 }), tpl);
  assert.deepEqual(paid.totals.slice(-2).map((r) => r.label), ["Paid", "Balance due"]);
  assert.equal(paid.totals.at(-1)!.value, formatMoney(x.totalMinor - 100000, "INR"));
  assert.ok(!invoicePdf(invoice({ discountBps: 0, discountMinor: 0 }), tpl).totals.some((r) => r.label.startsWith("Discount")));
});

test("model: marks for draft and cancelled invoices; none for a normal one", () => {
  assert.equal(invoicePdf(invoice({ status: "DRAFT" }), tpl).mark, "DRAFT — not sent");
  assert.equal(invoicePdf(invoice({ status: "CANCELLED" }), tpl).mark, "CANCELLED");
  assert.equal(invoicePdf(invoice({ status: "PAID" }), tpl).mark, null);
  assert.equal(invoicePdf(invoice({ status: "PARTIALLY_PAID" }), tpl).statusLine, "Status: Partially paid");
});

test("model: payment information is printed on invoices only, and quotation internal notes never appear", () => {
  assert.ok(invoicePdf(invoice(), tpl).sections.some((s) => s.heading === "Payment information" && s.text.includes("A/C 123")));
  const q = quotationPdf({ ...quotation(), notes: "INTERNAL-ONLY-MARGIN-NOTE" } as QuotationRow, tpl, "SENT");
  assert.ok(!q.sections.some((s) => s.heading === "Payment information"));
  assert.ok(!JSON.stringify(q).includes("INTERNAL-ONLY"));
  assert.ok(q.sections.some((s) => s.heading === "Terms and conditions"));
  assert.equal(quotationPdf(quotation({ terms: null }), tpl, "SENT").sections.length, 0);
});

test("model: quotation marks follow the derived status (expired is not a stored status)", () => {
  assert.equal(quotationPdf(quotation(), tpl, "EXPIRED").mark, "EXPIRED");
  assert.equal(quotationPdf(quotation({ status: "REJECTED" }), tpl, "REJECTED").mark, "REJECTED");
  assert.equal(quotationPdf(quotation({ status: "DRAFT" }), tpl, "DRAFT").mark, "DRAFT — not sent");
  assert.equal(quotationPdf(quotation(), tpl, "SENT").mark, null);
  assert.equal(quotationPdf(quotation(), tpl, "EXPIRED").statusLine, "Status: Expired");
});

test("model: client lines skip empty fields; template contact line joins email and phone", () => {
  const d = invoicePdf(invoice({ client: { name: "Solo", email: null, address: null, taxId: null } }), tpl);
  assert.deepEqual(d.party, ["Solo"]);
  assert.equal(d.company.contact, "a@example.com · +91 1");
  assert.equal(invoicePdf(invoice(), { ...tpl, email: null, phone: null }).company.contact, null);
});

// ---- File name and headers ------------------------------------------------------------------------------

test("file name: numbers keep their shape; anything dangerous is cleaned before it reaches a header", () => {
  assert.equal(pdfFileName("INV-2026-0042"), "INV-2026-0042.pdf");
  for (const evil of ['a"b', "a\r\nSet-Cookie: x=1", "../../etc/passwd", "ünï", "", "   ", "x".repeat(300)]) {
    const n = pdfFileName(evil);
    assert.match(n, /^[A-Za-z0-9._-]+\.pdf$/, evil);
    assert.ok(n.length <= 64);
    assert.ok(!n.includes(".."), n) ;
  }
  assert.equal(pdfFileName(""), "document.pdf");
  const h = pdfDisposition('a"\r\nX: y');
  assert.ok(!/[\r\n]/.test(h));
  assert.equal(h.match(/"/g)!.length, 2);
});

test("headers: attachment, exact type, no sniffing, locked-down CSP, never cached", () => {
  const h = pdfHeaders("INV-2026-0001", 1234);
  assert.equal(h["Content-Type"], "application/pdf");
  assert.equal(h["Content-Length"], "1234");
  assert.match(h["Content-Disposition"], /^attachment; filename="INV-2026-0001\.pdf"$/);
  assert.equal(h["X-Content-Type-Options"], "nosniff");
  assert.match(h["Content-Security-Policy"], /default-src 'none'/);
  assert.match(h["Cache-Control"], /no-store/);
});

// ---- Text helpers ---------------------------------------------------------------------------------------

test("cleanText: control and bidi characters go, tabs become spaces, CRLF becomes one newline, missing glyphs become ?", () => {
  const has = (cp: number) => cp < 0x250; // pretend the font covers Latin only
  const r = cleanText("a\tb\r\nc\u0007d\u202Ee\u200bf\u0915g", has);
  assert.equal(r.text, "a b\ncdef?g");
  assert.equal(r.replaced, 1);
  assert.equal(cleanText("x".repeat(30_000), () => true).text.length, 20_000);
  assert.equal(cleanText("ünï", has).replaced, 0);
});

test("wrapText: never wider than the line, keeps blank lines, breaks a word that cannot fit", () => {
  const measure = (s: string) => s.length * 5;
  const out = wrapText("alpha beta gamma\n\ndelta " + "z".repeat(40), 60, measure);
  for (const l of out) assert.ok(measure(l) <= 60, `"${l}" too wide`);
  assert.ok(out.includes(""), "paragraph break kept");
  assert.equal(out.join("").replace(/\s/g, ""), "alphabetagammadelta" + "z".repeat(40));
  assert.deepEqual(wrapText("", 60, measure), [""]);
});

test("hexToRgb: a bad colour falls back instead of throwing or drawing NaN", () => {
  const ok = hexToRgb("#0F766E");
  assert.ok(Math.abs(ok.red - 15 / 255) < 1e-9 && Math.abs(ok.green - 118 / 255) < 1e-9);
  for (const bad of ["red", "#12", "#GGGGGG", "", "#0F766E; background:url(x)"]) {
    const c = hexToRgb(bad);
    assert.ok([c.red, c.green, c.blue].every((v) => Number.isFinite(v) && v >= 0 && v <= 1), bad);
  }
});

// ---- Renderer -------------------------------------------------------------------------------------------

const sizeOf = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).getPageCount();

test("render: a real, re-readable A4 PDF with the document title and no generator noise", async () => {
  const r = await renderPdf(invoicePdf(invoice(), tpl), { now: NOW });
  assert.equal(Buffer.from(r.bytes.slice(0, 5)).toString(), "%PDF-");
  const doc = await PDFDocument.load(r.bytes, { updateMetadata: false }); // the default would overwrite Producer on load
  assert.equal(doc.getPageCount(), r.pages);
  assert.equal(doc.getTitle(), "Invoice INV-2026-0042");
  assert.equal(doc.getProducer(), "EAKOS");
  const { width, height } = doc.getPage(0).getSize();
  assert.ok(Math.abs(width - 595.28) < 0.01 && Math.abs(height - 841.89) < 0.01);
  assert.equal(r.replaced, 0);
  assert.ok(r.bytes.length > 5_000 && r.bytes.length < 400_000, `size ${r.bytes.length}`);
});

test("render: same input and time give the same bytes (no random ids, no clock reads)", async () => {
  const a = await renderPdf(invoicePdf(invoice(), tpl), { now: NOW });
  const b = await renderPdf(invoicePdf(invoice(), tpl), { now: NOW });
  assert.deepEqual(Buffer.from(a.bytes), Buffer.from(b.bytes));
});

test("render: characters the font lacks are counted and drawn as ?, the download still succeeds", async () => {
  const x = invoice({ client: { ...client, name: "ग्राहक Test" } });
  const r = await renderPdf(invoicePdf(x, tpl), { now: NOW });
  assert.ok(r.replaced >= 5);
  assert.equal((await renderPdf(invoicePdf(invoice({ client: { ...client, name: "Zoë Ünal Ωmega Привет" } }), tpl), { now: NOW })).replaced, 0);
});

test("render: a long document flows to more pages, every page numbered, and the page limit is enforced", async () => {
  const d = quotationPdf(quotation({ terms: Array.from({ length: 120 }, (_, i) => `${i + 1}. Clause ${i + 1} of the terms and conditions of this quotation.`).join("\n") }), tpl, "SENT");
  const r = await renderPdf(d, { now: NOW });
  assert.ok(r.pages >= 3, `pages ${r.pages}`);
  assert.equal(await sizeOf(r.bytes), r.pages);
  const huge: PdfDoc = { ...d, sections: Array.from({ length: 60 }, (_, i) => ({ heading: `S${i}`, text: "word ".repeat(4000) })) };
  await assert.rejects(() => renderPdf(huge, { now: NOW }), new RegExp(`${MAX_PAGES} pages`));
});

test("render: ten lines with a long description, discount, tax and payment still fit and nothing throws", async () => {
  const ls = lines(10); ls[2].description = "Long description ".repeat(30);
  const r = await renderPdf(invoicePdf(invoice({ lines: ls, ...money(ls, 1000), paidMinor: 5000, status: "PARTIALLY_PAID" }), tpl), { now: NOW });
  assert.ok(r.pages >= 1 && r.pages <= 3);
});

const hasPdftotext = spawnSync("pdftotext", ["-v"]).status !== null;
test("render: the text inside the file carries the numbers, the totals, the mark and the footer on every page", { skip: !hasPdftotext && "pdftotext is not installed" }, async () => {
  const x = invoice({ status: "DRAFT", paidMinor: 0 });
  const t = computeTotals(x.lines, x.discountBps);
  const r = await renderPdf(invoicePdf(x, tpl), { now: NOW });
  const dir = mkdtempSync(path.join(tmpdir(), "pdf-"));
  const f = path.join(dir, "a.pdf");
  writeFileSync(f, r.bytes);
  const txt = spawnSync("pdftotext", ["-enc", "UTF-8", "-layout", f, "-"], { encoding: "utf8" }).stdout;
  for (const must of ["INVOICE", "INV-2026-0042", "DRAFT — not sent", "Acme Ltd", formatMoney(t.totalMinor, "INR"), formatMoney(t.subtotalMinor, "INR"), "Payment information", "Thank you.", "Page 1 of 1"]) assert.ok(txt.includes(must), `missing "${must}"`);
  const long = quotationPdf(quotation({ terms: Array.from({ length: 150 }, (_, i) => `Clause ${i + 1}`).join("\n") }), tpl, "SENT");
  const r2 = await renderPdf(long, { now: NOW });
  writeFileSync(f, r2.bytes);
  const pagesTxt = spawnSync("pdftotext", ["-enc", "UTF-8", "-layout", f, "-"], { encoding: "utf8" }).stdout.split("\f").filter((p) => p.trim());
  assert.equal(pagesTxt.length, r2.pages);
  pagesTxt.forEach((p, i) => { assert.ok(p.includes("Thank you."), `footer on page ${i + 1}`); assert.ok(p.includes(`Page ${i + 1} of ${r2.pages}`)); assert.ok(p.includes("QUO-2026-0007")); });
});

// ---- Fonts and wiring -----------------------------------------------------------------------------------

test("assets: both fonts and their licence are in the repository, and the Docker context keeps them", () => {
  for (const f of ["DejaVuSans.ttf", "DejaVuSans-Bold.ttf"]) assert.ok(statSync(path.join("assets", "fonts", f)).size > 100_000, f);
  assert.ok(existsSync("assets/fonts/LICENSE-DejaVu.txt"));
  const ignore = readFileSync(".dockerignore", "utf8").split("\n").map((l) => l.trim());
  assert.ok(!ignore.some((l) => l === "assets" || l.startsWith("assets/") || l === "*.ttf"), ".dockerignore would drop the fonts");
  assert.ok(/pdf-lib/.test(readFileSync("package.json", "utf8")) && /fontkit/.test(readFileSync("package.json", "utf8")));
});

for (const [name, file, action, table] of [
  ["invoice", "app/api/sales-invoices/[id]/pdf/route.ts", "sales-invoice.pdf", "salesInvoice"],
  ["quotation", "app/api/quotations/[id]/pdf/route.ts", "quotation.pdf", "quotation"],
] as const) {
  test(`route (${name}): session first, then the finance read permission, and only then the record; denied and failed attempts are audited`, () => {
    const s = readFileSync(file, "utf8");
    const iUser = s.indexOf("await requireUser()"), iCan = s.indexOf('can(user, "finance.records.read")'), iRead = s.indexOf(`db.${table}.findUnique`);
    if (name === "quotation") {
      // The deal's owner may also read it, and that needs the quotation's deal, so the record is read first and the check follows before anything is rendered.
      assert.ok(iUser > 0 && iRead > iUser && iCan > iRead && s.indexOf("canReadDealQuotation(user, x.lead)") > iRead, "order: requireUser, findUnique, can or deal owner");
      assert.ok(s.indexOf("renderPdf(") > iCan, "nothing is rendered before the check");
    } else assert.ok(iUser > 0 && iCan > iUser && iRead > iCan, "order: requireUser, can, findUnique");
    assert.ok(s.includes(`action: "${action}"`));
    for (const o of ['"denied"', '"success"', '"error"']) assert.ok(s.includes(o), o);
    assert.ok(s.includes("pdfNotFound()"), "a forbidden caller gets the same 404 as a missing record");
    assert.ok(!/fetch\(|searchParams|req\.url|request\.url/.test(s), "nothing from the query string or the network shapes the file");
    assert.ok(/\{ pages: out\.pages, unsupportedCharacters: out\.replaced, logo: out\.logoDrawn \}/.test(s), "audit metadata is counts and a yes/no for the logo, nothing else");
  });
}

test("route (quotation): the route never touches internal notes; the client select is the narrow one", () => {
  const s = readFileSync("app/api/quotations/[id]/pdf/route.ts", "utf8");
  assert.ok(!/notes/.test(s));
  assert.ok(/include: \{ lead: \{ select: \{ ownerId: true, createdById: true, stage: true \} \}, client: \{ select: \{ name: true, email: true, address: true, taxId: true \}/.test(s));
});

test("pages: both detail pages and both print pages link to the PDF route with a plain anchor", () => {
  for (const [dir, api] of [["sales-invoices", "/api/sales-invoices/"], ["quotations", "/api/quotations/"]]) {
    for (const f of [`app/${dir}/[id]/page.tsx`, `app/${dir}/[id]/print/page.tsx`]) {
      const s = readFileSync(f, "utf8");
      assert.ok(s.includes(`<a className=`) && s.includes(`href={\`${api}\${x.id}/pdf\`}`), f);
      assert.ok(!new RegExp(`<Link[^>]*href=\\{\`${api}`).test(s), `${f}: a Link would let the router prefetch the download`);
    }
  }
});
