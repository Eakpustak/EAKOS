/**
 * Company logo for invoice and quotation templates (V2 Phase 4.3 "Company logo"). Pure: no DB, no session, no file system.
 *
 * Decisions NOT confirmed by stakeholders:
 *  - PNG and JPEG only. SVG is refused on purpose: it can carry scripts and external references, and a printed document has
 *    no use for them. The type is decided from the file's own bytes (signature and header), never from the file name or the
 *    browser's content type.
 *  - Up to 512 KB, 32 to 4000 pixels on each side, no more than 12 million pixels and a width:height ratio of at most 8:1.
 *    Big enough for a crisp logo, small enough that the PDF stays light and the header cannot be wrecked by a banner image.
 *  - Interlaced PNG and CMYK JPEG are refused: the PDF library cannot embed the first, and browsers show the second with
 *    inverted colours, so the print view and the PDF would disagree.
 *  - The original file name is never stored. The file lives under a random name in the same private store as documents.
 */

export const MAX_LOGO_BYTES = 512 * 1024;
export const MIN_LOGO_SIDE = 32;
export const MAX_LOGO_SIDE = 4000;
export const MAX_LOGO_PIXELS = 12_000_000;
export const MAX_LOGO_RATIO = 8;

/** Largest area the logo may fill in the print view (CSS pixels) and in the PDF (points). The logo is never enlarged. */
export const PRINT_BOX = { w: 180, h: 64 } as const;
export const PDF_BOX = { w: 150, h: 54 } as const;

export type LogoMime = "image/png" | "image/jpeg";
export type LogoMeta = { key: string; mime: LogoMime; width: number; height: number; bytes: number; sha256: string };
export type LogoOk = { ok: true; mime: LogoMime; ext: "png" | "jpg"; width: number; height: number };
export type LogoResult = LogoOk | { ok: false; error: string };

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_IEND = [0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];

const startsWith = (b: Uint8Array, sig: number[]) => b.length >= sig.length && sig.every((v, i) => b[i] === v);
const endsWith = (b: Uint8Array, sig: number[]) => b.length >= sig.length && sig.every((v, i) => b[b.length - sig.length + i] === v);
const u32 = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const u16 = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];

const BAD = (error: string): { ok: false; error: string } => ({ ok: false, error });
const NOT_IMAGE = "That file is not a PNG or JPEG image. Save the logo as a PNG or JPEG and try again.";

function pngInfo(b: Uint8Array): { width: number; height: number } | { error: string } {
  // 8 signature bytes + IHDR chunk (4 length, 4 type, 13 data, 4 CRC) = 33.
  if (b.length < 33 + PNG_IEND.length || u32(b, 8) !== 13 || String.fromCharCode(b[12], b[13], b[14], b[15]) !== "IHDR") return { error: NOT_IMAGE };
  if (!endsWith(b, PNG_IEND)) return { error: "That PNG file looks damaged or cut short. Export it again and retry." };
  if (b[28] !== 0) return { error: "Interlaced PNG files are not supported. Export the logo again without interlacing." };
  return { width: u32(b, 16), height: u32(b, 20) };
}

function jpegInfo(b: Uint8Array): { width: number; height: number } | { error: string } {
  if (b.length < 4 || b[b.length - 2] !== 0xff || b[b.length - 1] !== 0xd9) return { error: "That JPEG file looks damaged or cut short. Export it again and retry." };
  let i = 2;
  while (i + 3 < b.length) {
    if (b[i] !== 0xff) return { error: NOT_IMAGE };
    let marker = b[i + 1];
    while (marker === 0xff && i + 2 < b.length) { i++; marker = b[i + 1]; } // fill bytes
    i += 2;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue; // markers without a length
    if (marker === 0xd9 || marker === 0xda) return { error: NOT_IMAGE }; // image data or end before any frame header
    if (i + 2 > b.length) return { error: NOT_IMAGE };
    const len = u16(b, i);
    if (len < 2 || i + len > b.length) return { error: NOT_IMAGE };
    const sof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (sof) {
      if (len < 8) return { error: NOT_IMAGE };
      const components = b[i + 7];
      if (components !== 1 && components !== 3) return { error: "That JPEG uses a colour mode that is not supported (CMYK). Export it as RGB and retry." };
      return { height: u16(b, i + 3), width: u16(b, i + 5) };
    }
    i += len;
  }
  return { error: NOT_IMAGE };
}

/** Decide whether these bytes are an acceptable logo. Everything is read from the bytes; the name and declared type play no part. */
export function validateLogo(bytes: Uint8Array): LogoResult {
  if (bytes.length === 0) return BAD("Choose an image file.");
  if (bytes.length > MAX_LOGO_BYTES) return BAD(`The logo is larger than ${MAX_LOGO_BYTES / 1024} KB. Reduce its size and try again.`);
  let mime: LogoMime;
  let info: { width: number; height: number } | { error: string };
  if (startsWith(bytes, PNG_SIG)) { mime = "image/png"; info = pngInfo(bytes); }
  else if (bytes[0] === 0xff && bytes[1] === 0xd8) { mime = "image/jpeg"; info = jpegInfo(bytes); }
  else return BAD(NOT_IMAGE);
  if ("error" in info) return BAD(info.error);
  const { width, height } = info;
  if (width < MIN_LOGO_SIDE || height < MIN_LOGO_SIDE) return BAD(`The logo is too small. Each side must be at least ${MIN_LOGO_SIDE} pixels.`);
  if (width > MAX_LOGO_SIDE || height > MAX_LOGO_SIDE || width * height > MAX_LOGO_PIXELS) return BAD(`The logo is too large. Each side must be at most ${MAX_LOGO_SIDE} pixels.`);
  if (width / height > MAX_LOGO_RATIO || height / width > MAX_LOGO_RATIO) return BAD(`The logo is too wide or too tall. Its proportions must be within ${MAX_LOGO_RATIO} to 1.`);
  return { ok: true, mime, ext: mime === "image/png" ? "png" : "jpg", width, height };
}

/** Size to draw a logo in a box: shrunk to fit, proportions kept, never enlarged. */
export function fitLogo(width: number, height: number, box: { w: number; h: number }): { w: number; h: number } {
  const scale = Math.min(box.w / width, box.h / height, 1);
  return { w: Math.round(width * scale * 100) / 100, h: Math.round(height * scale * 100) / 100 };
}

/** Response headers for the logo image. Private (it is shown only to people who may see invoices), revalidated by hash. */
export function logoHeaders(l: Pick<LogoMeta, "mime" | "sha256">, byteLength: number): Record<string, string> {
  return {
    "Content-Type": l.mime,
    "Content-Length": String(byteLength),
    "Content-Disposition": "inline",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cache-Control": "private, no-cache",
    ETag: `"${l.sha256}"`,
  };
}

/** True when an If-None-Match header names this logo, so the browser can reuse its copy. */
export function logoNotModified(ifNoneMatch: string | null, sha256: string): boolean {
  if (!ifNoneMatch) return false;
  return ifNoneMatch.split(",").some((t) => t.trim().replace(/^W\//, "") === `"${sha256}"`);
}

/** Cache-busting token for the image address, so a replaced logo shows at once. Not a secret. */
export const logoVersion = (l: Pick<LogoMeta, "sha256">) => l.sha256.slice(0, 12);
