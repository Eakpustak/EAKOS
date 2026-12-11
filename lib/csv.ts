/**
 * CSV in and out (RFC 4180). Pure.
 *
 * - toCsv: every cell is quoted when needed, and a cell that a spreadsheet would run as a formula (starts with = + - @, a tab or
 *   a carriage return) gets a leading apostrophe, so an exported name like `=HYPERLINK(...)` stays text. A UTF-8 BOM is added so
 *   Excel reads ₹ and accents correctly. Lines end in CRLF.
 * - parseCsv: quoted fields, doubled quotes, commas and line breaks inside quotes, CRLF or LF, a leading BOM. Bounded: at most
 *   MAX_ROWS rows and MAX_CELL characters a cell, so a huge upload cannot exhaust memory.
 */
export const MAX_ROWS = 2000;
export const MAX_CELL = 2000;

export type Cell = string | number | boolean | null | undefined | Date;

function cellText(v: Cell): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
  return String(v);
}

export function csvCell(v: Cell): string {
  let s = cellText(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: Cell[][]): string {
  return "﻿" + [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export type Parsed = { ok: true; header: string[]; rows: string[][] } | { ok: false; error: string };

export function parseCsv(text: string): Parsed {
  const s = text.replace(/^﻿/, "");
  const out: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let i = 0;
  const endCell = () => { row.push(cell); cell = ""; };
  const endRow = () => { endCell(); if (!(row.length === 1 && row[0] === "")) out.push(row); row = []; };
  while (i < s.length) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { cell += '"'; i += 2; continue; }
        quoted = false; i++; continue;
      }
      cell += c; i++;
    } else if (c === '"' && cell === "") { quoted = true; i++; }
    else if (c === ",") { endCell(); i++; }
    else if (c === "\r" || c === "\n") { endRow(); i += c === "\r" && s[i + 1] === "\n" ? 2 : 1; }
    else { cell += c; i++; }
    if (cell.length > MAX_CELL) return { ok: false, error: `A cell is longer than ${MAX_CELL} characters (row ${out.length + 1}).` };
    if (out.length > MAX_ROWS + 1) return { ok: false, error: `The file has more than ${MAX_ROWS} rows. Split it into smaller files.` };
  }
  if (quoted) return { ok: false, error: "A quoted cell is never closed. Check the file was saved as CSV." };
  if (cell !== "" || row.length) endRow();
  if (out.length === 0) return { ok: false, error: "The file is empty." };
  const header = out[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, " "));
  return { ok: true, header, rows: out.slice(1).map((r) => r.map((c) => c.trim())) };
}

/** Rows as objects keyed by the expected columns. Unknown columns are reported; missing required ones are an error. */
export function mapColumns(p: { header: string[]; rows: string[][] }, required: string[], optional: string[]):
  { ok: true; records: Record<string, string>[]; ignored: string[] } | { ok: false; error: string } {
  const missing = required.filter((c) => !p.header.includes(c));
  if (missing.length) return { ok: false, error: `Missing column${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}. The first row must name the columns.` };
  const known = new Set([...required, ...optional]);
  const ignored = p.header.filter((h) => h && !known.has(h));
  const records = p.rows.map((r) => Object.fromEntries([...known].map((k) => [k, p.header.indexOf(k) >= 0 ? (r[p.header.indexOf(k)] ?? "") : ""])));
  return { ok: true, records, ignored };
}

/** Content-Disposition for a download named like `tasks-2027-01-05.csv`. */
export const csvFileName = (kind: string, todayISO: string) => `${kind.replace(/[^a-z0-9-]/g, "")}-${todayISO}.csv`;
