import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

// zlib.crc32 only exists from Node 22; a local CRC-32 keeps the test independent of the Node version.
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(buf: Buffer): number { let c = 0xffffffff; for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
import { PDFDocument } from "pdf-lib";
import { MAX_LOGO_BYTES, PDF_BOX, PRINT_BOX, fitLogo, logoHeaders, logoNotModified, logoVersion, validateLogo } from "../lib/doc-logo";
import { DEFAULT_TEMPLATE, changedFields, logoFrom, templateFrom, validateTemplate } from "../lib/doc-template";
import { invoicePdf } from "../lib/pdf-model";
import type { InvoiceRow } from "../lib/pdf-model";
import { renderPdf } from "../lib/pdf-document";
import { isSafeStorageKey } from "../lib/documents";
import { Letterhead } from "../lib/doc-template-ui";

const read = (f: string) => readFileSync(f, "utf8");

// ---- Image builders: real, decodable PNGs; JPEGs with a valid frame header (the PDF library embeds JPEG data as it is) ----
const chunk = (type: string, data: Buffer) => {
  const t = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])) >>> 0);
  return Buffer.concat([len, t, data, crc]);
};
function png(w: number, h: number, o: { interlace?: number; cut?: boolean } = {}): Uint8Array {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[12] = o.interlace ?? 0;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 0x55)]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  const out = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), ...(o.cut ? [] : [chunk("IEND", Buffer.alloc(0))])]);
  return new Uint8Array(out);
}
function jpeg(w: number, h: number, o: { components?: number; marker?: number; cut?: boolean } = {}): Uint8Array {
  const comps = o.components ?? 3;
  const sof = Buffer.alloc(8 + comps * 3); sof.writeUInt16BE(sof.length, 0); sof[2] = 8; sof.writeUInt16BE(h, 3); sof.writeUInt16BE(w, 5); sof[7] = comps;
  const app0 = Buffer.from([0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  return new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), app0, Buffer.from([0xff, o.marker ?? 0xc0]), sof, Buffer.from([0xff, 0xda, 0x00, 0x02]), Buffer.from(o.cut ? [0x01] : [0xff, 0xd9])]));
}
const err = (b: Uint8Array) => { const r = validateLogo(b); assert.ok(!r.ok); return (r as { error: string }).error; };

// ---- Validation -----------------------------------------------------------------------------------------

test("a good PNG and a good JPEG are accepted, with the type and size read from the bytes", () => {
  assert.deepEqual(validateLogo(png(300, 100)), { ok: true, mime: "image/png", ext: "png", width: 300, height: 100 });
  assert.deepEqual(validateLogo(jpeg(400, 120)), { ok: true, mime: "image/jpeg", ext: "jpg", width: 400, height: 120 });
  for (const marker of [0xc0, 0xc1, 0xc2]) assert.ok(validateLogo(jpeg(200, 80, { marker })).ok, `SOF ${marker.toString(16)}`);
  assert.ok(validateLogo(jpeg(200, 80, { components: 1 })).ok, "greyscale JPEG");
});

test("anything that is not a PNG or JPEG is refused by content, whatever it is called", () => {
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><script>alert(1)</script></svg>');
  const html = new TextEncoder().encode("<html><script>alert(1)</script></html>");
  const gif = new TextEncoder().encode("GIF89a" + "x".repeat(200));
  const pdf = new TextEncoder().encode("%PDF-1.7\n" + "x".repeat(200));
  for (const b of [svg, html, gif, pdf, new Uint8Array([1, 2, 3])]) assert.match(err(b), /not a PNG or JPEG/);
  assert.match(err(new Uint8Array(0)), /Choose an image/);
});

test("a PNG or JPEG with a wrong header, cut short, or hiding behind the right signature is refused", () => {
  assert.match(err(png(100, 100, { cut: true })), /damaged or cut short/);
  assert.match(err(jpeg(100, 100, { cut: true })), /damaged or cut short/);
  assert.match(err(new Uint8Array([0xff, 0xd8, 0xff, 0xd9])), /not a PNG or JPEG/);
  const badIhdr = Buffer.from(png(100, 100)); badIhdr.write("XXXX", 12, "ascii");
  assert.match(err(new Uint8Array(badIhdr)), /not a PNG or JPEG/);
  // A JPEG whose frame header claims a longer segment than the file holds must not read past the end.
  const lying = Buffer.from(jpeg(100, 100)); lying.writeUInt16BE(0xffff, 2 + 2 + 0);
  assert.ok(!validateLogo(new Uint8Array(lying)).ok);
  // Every truncation of a valid file is refused without throwing.
  for (const full of [png(64, 64), jpeg(64, 64)]) for (let n = 0; n < full.length; n++) assert.doesNotThrow(() => validateLogo(full.slice(0, n)), `cut at ${n}`);
});

test("interlaced PNG and CMYK JPEG are refused with a reason the person can act on", () => {
  assert.match(err(png(100, 100, { interlace: 1 })), /Interlaced/);
  assert.match(err(jpeg(100, 100, { components: 4 })), /CMYK/);
});

test("size limits: bytes, each side, pixel count and proportions", () => {
  assert.match(err(new Uint8Array(MAX_LOGO_BYTES + 1).fill(1)), /larger than 512 KB/);
  assert.match(err(png(31, 100)), /too small/);
  assert.match(err(png(100, 31)), /too small/);
  assert.match(err(jpeg(4001, 100)), /too large/);
  assert.match(err(jpeg(3999, 3999)), /too large/, "16 million pixels");
  assert.match(err(png(900, 100)), /too wide or too tall/);
  assert.match(err(png(100, 900)), /too wide or too tall/);
  assert.ok(validateLogo(png(800, 100)).ok, "exactly 8:1 is allowed");
  assert.ok(validateLogo(jpeg(32, 32)).ok && validateLogo(jpeg(4000, 3000)).ok);
});

test("fitLogo shrinks to the box, keeps proportions and never enlarges", () => {
  assert.deepEqual(fitLogo(360, 128, PRINT_BOX), { w: 180, h: 64 });
  assert.deepEqual(fitLogo(100, 100, PRINT_BOX), { w: 64, h: 64 });
  assert.deepEqual(fitLogo(40, 40, PRINT_BOX), { w: 40, h: 40 }, "small logos stay small");
  const a = fitLogo(1000, 200, PDF_BOX); assert.ok(a.w <= PDF_BOX.w && a.h <= PDF_BOX.h && Math.abs(a.w / a.h - 5) < 0.05);
});

test("response headers: exact type, no sniffing, sandboxed, private, revalidated by hash; a matching If-None-Match is a 304", () => {
  const sha = "a".repeat(64);
  const h = logoHeaders({ mime: "image/png", sha256: sha }, 99);
  assert.equal(h["Content-Type"], "image/png");
  assert.equal(h["X-Content-Type-Options"], "nosniff");
  assert.match(h["Content-Security-Policy"], /default-src 'none'; sandbox/);
  assert.equal(h["Cache-Control"], "private, no-cache");
  assert.equal(h.ETag, `"${sha}"`);
  assert.ok(logoNotModified(`"${sha}"`, sha) && logoNotModified(`W/"${sha}"`, sha) && logoNotModified(`"x", "${sha}"`, sha));
  assert.ok(!logoNotModified(null, sha) && !logoNotModified('"other"', sha) && !logoNotModified("*", sha));
  assert.equal(logoVersion({ sha256: sha }), "a".repeat(12));
});

// ---- Template -------------------------------------------------------------------------------------------

const row = { ...DEFAULT_TEMPLATE, id: "default", logoKey: "0b8f6c3e-1111-4222-8333-444455556666.png", logoMime: "image/png", logoWidth: 300, logoHeight: 100, logoBytes: 1234, logoSha256: "b".repeat(64) };

test("templateFrom adds the logo only when every column is present and the type is allowed", () => {
  assert.equal(templateFrom({ ...DEFAULT_TEMPLATE, id: "default" }).logo, undefined);
  assert.deepEqual(templateFrom(row).logo, { key: row.logoKey, mime: "image/png", width: 300, height: 100, bytes: 1234, sha256: "b".repeat(64) });
  for (const broken of [{ logoKey: null }, { logoSha256: null }, { logoWidth: 0 }, { logoMime: "image/svg+xml" }, { logoMime: null }]) assert.equal(logoFrom({ ...row, ...broken }), undefined, JSON.stringify(broken));
  assert.ok(!("logo" in templateFrom(null)), "defaults carry no logo key at all");
});

test("the logo is outside the text form: validateTemplate never returns one and changedFields never lists it", () => {
  const f = { companyName: "X", tagline: "", address: "", email: "", phone: "", taxId: "", footerText: "", paymentInfo: "", quoteTerms: "", accentColor: "#1F4E79", invoicePrefix: "INV", quotePrefix: "QUO", numberYear: "yes", numberDigits: "4" };
  const v = validateTemplate(f);
  assert.ok(v.ok && !("logo" in v.value));
  const before = templateFrom(row);
  assert.deepEqual(changedFields(before, { ...before, companyName: "Y" }), ["companyName"]);
  assert.deepEqual(changedFields(before, v.ok ? { ...v.value, companyName: before.companyName } : before), [], "saving the text form leaves a logo alone");
});

// ---- PDF ------------------------------------------------------------------------------------------------

const lines = [{ description: "Item", quantityMilli: 1000, unitPriceMinor: 100000, taxBps: 0 }];
const inv: InvoiceRow = {
  number: "INV-2026-0001", status: "SENT", currency: "INR", issueDate: new Date("2026-11-01T00:00:00Z"), dueDate: new Date("2026-12-01T00:00:00Z"), notes: null,
  subtotalMinor: 100000, discountMinor: 0, discountBps: 0, taxMinor: 0, totalMinor: 100000, paidMinor: 0,
  client: { name: "Acme", email: null, address: null, taxId: null }, lines,
};
const NOW = new Date("2026-11-09T00:00:00Z");
const withLogo = (bytes: Uint8Array, mime: "image/png" | "image/jpeg") => templateFrom({ ...row, logoMime: mime, logoWidth: 300, logoHeight: 100, logoBytes: bytes.length });

test("pdf: a PNG logo is embedded in the file and reported as drawn", async () => {
  const bytes = png(300, 100);
  const tpl = withLogo(bytes, "image/png");
  const plain = await renderPdf(invoicePdf(inv, DEFAULT_TEMPLATE), { now: NOW });
  const out = await renderPdf(invoicePdf(inv, tpl), { now: NOW, logo: bytes });
  assert.equal(out.logoDrawn, true);
  assert.equal(plain.logoDrawn, false);
  assert.ok(out.bytes.length > plain.bytes.length, "the image adds to the file");
  assert.equal((await PDFDocument.load(out.bytes)).getPageCount(), 1);
  assert.match(Buffer.from(out.bytes).toString("latin1"), /\/Subtype\s*\/Image/);
  assert.doesNotMatch(Buffer.from(plain.bytes).toString("latin1"), /\/Subtype\s*\/Image/);
});

test("pdf: a JPEG logo is embedded too", async () => {
  const bytes = jpeg(300, 100);
  const out = await renderPdf(invoicePdf(inv, withLogo(bytes, "image/jpeg")), { now: NOW, logo: bytes });
  assert.equal(out.logoDrawn, true);
  assert.match(Buffer.from(out.bytes).toString("latin1"), /DCTDecode/);
});

test("pdf: no bytes, an unreadable image or a record without a logo all print the document without one instead of failing", async () => {
  const tpl = withLogo(png(300, 100), "image/png");
  const none = await renderPdf(invoicePdf(inv, tpl), { now: NOW, logo: null });
  assert.equal(none.logoDrawn, false);
  assert.equal(none.pages, 1);
  const junk = await renderPdf(invoicePdf(inv, tpl), { now: NOW, logo: new Uint8Array([1, 2, 3, 4]) });
  assert.equal(junk.logoDrawn, false);
  assert.equal(junk.pages, 1);
  const unrecorded = await renderPdf(invoicePdf(inv, DEFAULT_TEMPLATE), { now: NOW, logo: png(300, 100) });
  assert.equal(unrecorded.logoDrawn, false, "bytes without a record are ignored");
});

test("pdf model: carries the logo's shape, never its key or bytes", () => {
  const d = invoicePdf(inv, withLogo(png(300, 100), "image/png"));
  assert.deepEqual(d.logo, { mime: "image/png", width: 300, height: 100 });
  assert.ok(!JSON.stringify(d).includes(row.logoKey));
  assert.equal(invoicePdf(inv, DEFAULT_TEMPLATE).logo, null);
});

// ---- Wiring ---------------------------------------------------------------------------------------------

test("the storage key shape used for logos is one the private store accepts", () => {
  assert.ok(isSafeStorageKey(row.logoKey));
  assert.ok(!isSafeStorageKey("../x.png") && !isSafeStorageKey("logo.svg"));
});

test("letterhead renders the logo from the authenticated route and nothing when there is none", () => {
  const src = read("lib/doc-template-ui.tsx");
  assert.ok(src.includes("/api/template-logo?v=${logoVersion(t.logo)}") && src.includes("t.logo && logo"));
  assert.equal(typeof Letterhead, "function");
});

test("upload and remove: Finance head only, denied attempts audited, version-checked, no file name stored, orphan files cleaned up", () => {
  const a = read("app/document-templates/actions.ts");
  const up = a.slice(a.indexOf("export async function uploadLogo"), a.indexOf("export async function removeLogo"));
  const rm = a.slice(a.indexOf("export async function removeLogo"));
  assert.ok(a.includes('can(user, "finance.templates.manage")') && a.includes('"doc-template.write"') && a.includes('"denied"'));
  for (const fn of [up, rm]) assert.ok(fn.includes("await logoGuard()"));
  assert.ok(up.includes("validateLogo(bytes)") && up.includes("randomUUID()") && !up.includes("f.name") && !up.includes(".name"), "type from bytes, random key, file name never used");
  assert.ok(up.includes("version: seen + 1") && up.includes("STALE") && rm.includes("version: seen + 1") && rm.includes("STALE"));
  assert.ok(up.includes("await removeFile(key)"), "a failed save removes the new file");
  assert.ok(up.includes("removeFile(oldKey)") && rm.includes("removeFile(oldKey)"), "a replaced or removed file is deleted");
  assert.ok(up.includes('"doc-template.logo"') && rm.includes('"doc-template.logo"'));
  assert.ok(!/metadata:[^}]*logoKey/.test(a) && !/metadata:[^}]*sha/i.test(a), "audit rows hold neither the storage key nor the hash");
  // Saving the text fields must not write any logo column.
  const save = a.slice(a.indexOf("export async function saveTemplate"), a.indexOf("// ---- Logo"));
  assert.ok(!save.includes("logo"), "saveTemplate leaves the logo alone");
});

test("the logo route: readers and the template manager only, same 404 for missing and forbidden, 304 by hash, failures audited", () => {
  const r = read("app/api/template-logo/route.ts");
  assert.ok(r.includes('can(user, "finance.records.read")') && r.includes('can(user, "finance.templates.manage")'));
  assert.ok(r.includes('"denied"') && r.includes("notFound()") && r.includes("logoNotModified") && r.includes("loadLogoBytes"));
});

test("both PDF routes load the logo bytes and pass them to the renderer; a missing logo file never fails the download", () => {
  for (const f of ["app/api/sales-invoices/[id]/pdf/route.ts", "app/api/quotations/[id]/pdf/route.ts"]) {
    const s = read(f);
    assert.ok(s.includes("loadLogoBytes(tpl)") && s.includes("{ logo: await loadLogoBytes(tpl) }"), f);
  }
  const store = read("lib/doc-template-store.ts");
  assert.ok(store.includes("sha256(bytes) !== t.logo.sha256") && store.includes("return null"));
});

test("the template page has the logo forms, a confirmation before removal, and the migration/schema agree", () => {
  const p = read("app/document-templates/page.tsx");
  assert.ok(p.includes("action={uploadLogo}") && p.includes("action={removeLogo}") && p.includes("<ConfirmSubmit danger") && p.includes('accept="image/png,image/jpeg"'));
  const sql = read("prisma/migrations/20261215000000_template_logo/migration.sql");
  const schema = read("prisma/schema.prisma");
  const model = schema.slice(schema.indexOf("model DocTemplate"));
  for (const c of ["logoKey", "logoMime", "logoWidth", "logoHeight", "logoBytes", "logoSha256"]) {
    assert.ok(sql.includes(`"${c}"`) && new RegExp(`^\\s{2}${c}\\s+(String|Int)\\?`, "m").test(model), c);
  }
  assert.ok(sql.includes('"DocTemplate_logo_together"') && sql.includes('"DocTemplate_logo_shape"') && sql.includes("524288") && sql.includes("image/png"));
});
