import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument, rgb } from "pdf-lib";
import type { PDFFont, PDFPage, RGB } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import type { PdfDoc } from "./pdf-model";
import { PDF_BOX, fitLogo } from "./doc-logo";

/**
 * Draws a `PdfDoc` as an A4 PDF. No network, no browser, no stored file: the bytes are built on request and returned.
 *
 * Fonts: DejaVu Sans (regular and bold), shipped in `assets/fonts` and embedded as subsets, so names and addresses with
 * accents, Greek or Cyrillic print correctly. A character the font cannot draw (for example Devanagari or Odia script) is
 * printed as "?" and counted in `replaced`, instead of producing an empty box or failing the whole download.
 *
 * Layout rules: a table row is never split across pages; the column header repeats on a new page; the totals block is kept
 * together; free text (notes, terms, payment information) flows across pages line by line; every page carries the template's
 * footer text, the document number and "Page x of y" (the footer's height is reserved up front, so it never lands alone on a page).
 */

export const PAGE_W = 595.28;
export const PAGE_H = 841.89;
const M = 48; // margin
const CONTENT_W = PAGE_W - 2 * M;
const PAGE_NO_BAND = M + 22; // keeps clear of the page-number line
export const MAX_PAGES = 30;
const MAX_TEXT = 20_000; // characters of any one free-text block
const FALLBACK_ACCENT = "#1F4E79";

const FONT_DIR = () => process.env.PDF_FONT_DIR || path.join(process.cwd(), "assets", "fonts");
let fontBytes: Promise<{ regular: Uint8Array; bold: Uint8Array }> | null = null;
function loadFontBytes() {
  if (!fontBytes) {
    const dir = FONT_DIR();
    fontBytes = Promise.all([readFile(path.join(dir, "DejaVuSans.ttf")), readFile(path.join(dir, "DejaVuSans-Bold.ttf"))])
      .then(([regular, bold]) => ({ regular, bold }))
      .catch((e) => { fontBytes = null; throw e; }); // do not cache a failure
  }
  return fontBytes;
}

export function hexToRgb(hex: string): RGB {
  const h = /^#[0-9A-Fa-f]{6}$/.test(hex) ? hex : FALLBACK_ACCENT;
  return rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
}

/** Text the PDF can safely draw: single spaces for tabs, no control characters, no characters the font lacks. */
export function cleanText(s: string, has: (cp: number) => boolean): { text: string; replaced: number } {
  let replaced = 0;
  let out = "";
  for (const ch of s.normalize("NFC").slice(0, MAX_TEXT).replace(/\r\n?/g, "\n")) {
    const cp = ch.codePointAt(0)!;
    if (ch === "\n") { out += ch; continue; }
    if (ch === "\t") { out += " "; continue; }
    if (cp < 0x20 || (cp >= 0x7f && cp < 0xa0) || cp === 0x200b || cp === 0xfeff || (cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069)) continue; // control and bidi characters
    if (has(cp)) out += ch; else { out += "?"; replaced++; }
  }
  return { text: out, replaced };
}

/** Greedy word wrap by measured width. A single word wider than the line is broken by characters. */
export function wrapText(text: string, width: number, measure: (s: string) => number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    if (para.trim() === "") { out.push(""); continue; }
    let line = "";
    for (const word of para.split(/ +/)) {
      if (!word) continue;
      const tryLine = line ? `${line} ${word}` : word;
      if (measure(tryLine) <= width) { line = tryLine; continue; }
      if (line) { out.push(line); line = ""; }
      if (measure(word) <= width) { line = word; continue; }
      let chunk = "";
      for (const ch of word) {
        if (measure(chunk + ch) > width && chunk) { out.push(chunk); chunk = ch; } else chunk += ch;
      }
      line = chunk;
    }
    out.push(line);
  }
  return out;
}

export type RenderOptions = { now?: Date; /** The template logo's file bytes. Used only when `doc.logo` says there is one; an image that cannot be embedded is skipped. */ logo?: Uint8Array | null };
export type RenderResult = { bytes: Uint8Array; pages: number; replaced: number; /** Whether the logo was drawn. */ logoDrawn: boolean };

export async function renderPdf(doc: PdfDoc, opts: RenderOptions = {}): Promise<RenderResult> {
  const fonts = await loadFontBytes();
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const regular = await pdf.embedFont(fonts.regular, { subset: true });
  const bold = await pdf.embedFont(fonts.bold, { subset: true });
  const chars = new Set<number>([...regular.getCharacterSet(), ...bold.getCharacterSet()]);
  const has = (cp: number) => chars.has(cp);

  let replaced = 0;
  const clean = (s: string) => { const r = cleanText(s, has); replaced += r.replaced; return r.text; };
  const accent = hexToRgb(doc.accent);
  const ink = rgb(0.07, 0.07, 0.07);
  const grey = rgb(0.35, 0.35, 0.35);
  const rule = rgb(0.8, 0.8, 0.8);
  const red = rgb(0.69, 0, 0.13);

  const number = clean(doc.number);
  const companyName = clean(doc.company.name);
  const mark = doc.mark ? clean(doc.mark) : null;
  const w = (f: PDFFont, size: number) => (s: string) => f.widthOfTextAtSize(s, size);

  const footerLines = doc.footer ? wrapText(clean(doc.footer), CONTENT_W, w(regular, 9)) : [];
  const FOOT_LH = 9 * 1.35;
  const footerH = footerLines.length ? footerLines.length * FOOT_LH + 12 : 0;
  const BOTTOM = PAGE_NO_BAND + footerH;

  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let y = 0;

  const text = (s: string, x: number, yy: number, size: number, f: PDFFont = regular, color: RGB = ink) => {
    if (s) page.drawText(s, { x, y: yy, size, font: f, color });
  };
  const textRight = (s: string, xRight: number, yy: number, size: number, f: PDFFont = regular, color: RGB = ink) =>
    text(s, xRight - f.widthOfTextAtSize(s, size), yy, size, f, color);
  const hline = (yy: number, color: RGB, thickness = 0.6, x1 = M, x2 = PAGE_W - M) =>
    page.drawLine({ start: { x: x1, y: yy }, end: { x: x2, y: yy }, thickness, color });
  const lh = (size: number) => size * 1.35;

  function newPage(first: boolean) {
    if (pages.length >= MAX_PAGES) throw new Error(`The document is longer than ${MAX_PAGES} pages.`);
    page = pdf.addPage([PAGE_W, PAGE_H]);
    pages.push(page);
    y = PAGE_H - M;
    if (!first) {
      // Running header: who and what, so a loose page can be identified.
      text(`${doc.title} ${number}`, M, y - 9, 9, bold, grey);
      textRight(companyName, PAGE_W - M, y - 9, 9, regular, grey);
      if (mark) textRight(mark, PAGE_W - M, y - 21, 8, bold, red);
      y -= 18;
      hline(y, accent, 1.2);
      y -= 14;
    }
  }
  const ensure = (h: number, onBreak?: () => void) => {
    if (y - h < BOTTOM) { newPage(false); onBreak?.(); }
  };

  // ---- Letterhead -------------------------------------------------------------------------------------
  newPage(true);
  const leftW = CONTENT_W * 0.58;
  const leftLines: { t: string; size: number; f: PDFFont; color: RGB }[] = [];
  const addLeft = (s: string | null, size: number, f: PDFFont, color: RGB) => {
    if (!s) return;
    for (const l of wrapText(clean(s), leftW, w(f, size))) leftLines.push({ t: l, size, f, color });
  };
  addLeft(doc.company.name, 16, bold, accent);
  addLeft(doc.company.tagline, 9.5, regular, ink);
  addLeft(doc.company.address, 9.5, regular, ink);
  addLeft(doc.company.contact, 9.5, regular, ink);
  addLeft(doc.company.taxId, 9.5, regular, ink);
  let ly = y;
  let logoDrawn = false;
  if (doc.logo && opts.logo) {
    try {
      const img = doc.logo.mime === "image/png" ? await pdf.embedPng(opts.logo) : await pdf.embedJpg(opts.logo);
      // Size from the image itself, not from the record, so a stale record can never stretch it.
      const size = fitLogo(img.width, img.height, PDF_BOX);
      page.drawImage(img, { x: M, y: y - size.h, width: size.w, height: size.h });
      ly = y - size.h - 6;
      logoDrawn = true;
    } catch (e) {
      console.error("pdf: logo could not be embedded, printing without it", e);
    }
  }
  for (const l of leftLines) { ly -= lh(l.size); text(l.t, M, ly + l.size * 0.28, l.size, l.f, l.color); }

  let ry = y;
  const right = (s: string, size: number, f: PDFFont, color: RGB = ink) => { ry -= lh(size); textRight(clean(s), PAGE_W - M, ry + size * 0.28, size, f, color); };
  right(doc.title.toUpperCase(), 13, bold);
  right(doc.number, 11, regular);
  right(doc.statusLine, 9.5, regular, grey);
  y = Math.min(ly, ry) - 10;
  hline(y, accent, 2);
  y -= 16;

  if (mark) { text(mark, M, y - 10, 11, bold, red); y -= 24; }

  // ---- Party and dates --------------------------------------------------------------------------------
  const partyTop = y;
  text(clean(doc.partyLabel), M, y - 9, 9.5, bold);
  let py = y - 9 - lh(10.5);
  doc.party.forEach((p, i) => {
    for (const l of wrapText(clean(p), leftW, w(regular, 10.5))) { text(l, M, py + 3, 10.5, i === 0 ? bold : regular); py -= lh(10.5); }
  });
  let dy = partyTop - 9;
  for (const d of doc.dates) {
    const label = `${clean(d.label)}:`;
    textRight(clean(d.value), PAGE_W - M, dy, 10.5, regular);
    textRight(label, PAGE_W - M - 90, dy, 10.5, regular, grey);
    dy -= lh(10.5);
  }
  y = Math.min(py, dy) - 12;

  // ---- Line table -------------------------------------------------------------------------------------
  const cols = { qty: 50, unit: 92, tax: 44, amount: 92 };
  const descW = CONTENT_W - cols.qty - cols.unit - cols.tax - cols.amount - 8;
  const xQtyR = M + descW + 8 + cols.qty;
  const xUnitR = xQtyR + cols.unit;
  const xTaxR = xUnitR + cols.tax;
  const xAmtR = PAGE_W - M;
  const FS = 9.5;
  const drawHeader = () => {
    y -= 4;
    text("Description", M, y - FS, FS, bold, grey);
    textRight("Qty", xQtyR, y - FS, FS, bold, grey);
    textRight("Unit price", xUnitR, y - FS, FS, bold, grey);
    textRight("Tax", xTaxR, y - FS, FS, bold, grey);
    textRight("Amount", xAmtR, y - FS, FS, bold, grey);
    y -= FS + 7;
    hline(y, ink, 0.8);
    y -= 3;
  };
  ensure(60);
  drawHeader();
  for (const l of doc.lines) {
    const desc = wrapText(clean(l.description), descW, w(regular, FS));
    const h = Math.max(1, desc.length) * lh(FS) + 8;
    ensure(h + 4, drawHeader);
    let ty = y - 4 - FS;
    for (const d of desc) { text(d, M, ty, FS); ty -= lh(FS); }
    const first = y - 4 - FS;
    textRight(clean(l.qty), xQtyR, first, FS);
    textRight(clean(l.unit), xUnitR, first, FS);
    textRight(clean(l.tax), xTaxR, first, FS);
    textRight(clean(l.amount), xAmtR, first, FS);
    y -= h;
    hline(y, rule, 0.5);
  }
  y -= 8;

  // ---- Totals (kept together) -------------------------------------------------------------------------
  const tSize = 10;
  const totalsH = doc.totals.length * lh(tSize) + 10;
  ensure(totalsH);
  const labelRight = PAGE_W - M - 110;
  for (const t of doc.totals) {
    y -= lh(tSize);
    const f = t.bold ? bold : regular;
    if (t.bold) hline(y + lh(tSize) - 1, ink, 0.8, labelRight - 150, PAGE_W - M);
    textRight(clean(t.label), labelRight, y + 3, tSize, f);
    textRight(clean(t.value), PAGE_W - M, y + 3, tSize, f);
  }
  y -= 14;

  // ---- Free text sections -----------------------------------------------------------------------------
  const bSize = 9.5;
  for (const s of doc.sections) {
    ensure(lh(bSize) * 3);
    text(clean(s.heading), M, y - bSize, bSize, bold);
    y -= lh(bSize) + 2;
    for (const l of wrapText(clean(s.text), CONTENT_W, w(regular, bSize))) {
      ensure(lh(bSize), () => { text(clean(s.heading) + " (continued)", M, y - bSize, bSize, bold, grey); y -= lh(bSize) + 2; });
      y -= lh(bSize);
      text(l, M, y + 3, bSize, regular);
    }
    y -= 12;
  }

  // ---- Footer text and page numbers on every page ------------------------------------------------------
  pages.forEach((p, i) => {
    page = p;
    if (footerLines.length) {
      const top = PAGE_NO_BAND + footerH - 4;
      hline(top, accent, 1);
      footerLines.forEach((l, k) => text(l, M, top - 4 - (k + 1) * FOOT_LH + 3, 9, regular, grey));
    }
    const label = `Page ${i + 1} of ${pages.length}`;
    textRight(label, PAGE_W - M, M - 6, 8.5, regular, grey);
    text(`${doc.title} ${number}`, M, M - 6, 8.5, regular, grey);
  });

  const now = opts.now ?? new Date();
  pdf.setTitle(`${doc.title} ${number}`);
  pdf.setSubject(`${doc.title} ${number}`);
  pdf.setProducer("EAKOS");
  pdf.setCreator("EAKOS");
  pdf.setAuthor(companyName);
  pdf.setCreationDate(now);
  pdf.setModificationDate(now);
  const bytes = await pdf.save({ useObjectStreams: false });
  return { bytes, pages: pages.length, replaced, logoDrawn };
}
