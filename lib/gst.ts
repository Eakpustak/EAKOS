/**
 * Indian GST on sales invoices and quotations (feature: GST invoices). Pure: no DB, no session.
 *
 * - A company setting turns it on or off (user decision 2026-12-11). Off: everything works exactly as before (one "Tax" line).
 * - On: the company's GSTIN and state come from the document template; a client's GSTIN (optional: unregistered buyers have none) and
 *   state give the place of supply. Same state = intra-state supply, tax split evenly into CGST and SGST; different state = IGST.
 *   No client state = the company's own state (the usual reading for a local, unregistered buyer).
 * - Each line may carry an HSN (goods, 4-8 digits) or SAC (services, 6 digits starting 99) code; required on a line with tax.
 * - The split is worked out per line from the stored tax, so CGST + SGST always equals the tax already on the invoice; any odd paisa
 *   goes to SGST. Nothing here changes how the existing totals are computed.
 */

/** GST state and union-territory codes (first two characters of a GSTIN). */
export const GST_STATES: Record<string, string> = {
  "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand", "06": "Haryana",
  "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland",
  "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal", "20": "Jharkhand",
  "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh", "24": "Gujarat", "26": "Dadra and Nagar Haveli and Daman and Diu",
  "27": "Maharashtra", "29": "Karnataka", "30": "Goa", "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry",
  "35": "Andaman and Nicobar Islands", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh", "97": "Other Territory",
};
export const isStateCode = (s: string | null | undefined): s is string => !!s && Object.prototype.hasOwnProperty.call(GST_STATES, s);
export const stateLabel = (code: string) => (isStateCode(code) ? `${GST_STATES[code]} (${code})` : code);
export const STATE_OPTIONS = Object.entries(GST_STATES).sort((a, b) => a[1].localeCompare(b[1]));

const GSTIN_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** GSTIN check character (the 15th) for the first 14. */
export function gstinCheckChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = GSTIN_CHARS.indexOf(first14[i]);
    const p = v * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36];
}

export function normaliseGstin(s: string): string {
  return s.toUpperCase().replace(/\s/g, "");
}

/** Null when valid, else a message. Format: 2-digit state, 10-character PAN, entity digit, Z, check character. */
export function gstinProblem(raw: string): string | null {
  const g = normaliseGstin(raw);
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) return "A GSTIN has 15 characters, like 29ABCDE1234F1Z5.";
  if (!isStateCode(g.slice(0, 2))) return "The first two digits of the GSTIN are not a GST state code.";
  if (gstinCheckChar(g.slice(0, 14)) !== g[14]) return "That GSTIN is mistyped: its last character does not match.";
  return null;
}
export const gstinState = (g: string) => normaliseGstin(g).slice(0, 2);

export function hsnProblem(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  if (!/^\d{4}(\d{2}){0,2}$/.test(s)) return "HSN/SAC must be 4, 6 or 8 digits.";
  return null;
}

export type GstMode = "INTRA" | "INTER";

/** Place of supply: the client's state, else the company's. */
export function placeOfSupply(companyState: string, clientState: string | null | undefined): string {
  return isStateCode(clientState) ? clientState : companyState;
}
export function gstModeFor(companyState: string, pos: string): GstMode {
  return companyState === pos ? "INTRA" : "INTER";
}

export type Split = { cgstMinor: number; sgstMinor: number; igstMinor: number };

/** Split one line's tax. Intra: half each, the odd paisa to SGST. Inter: all IGST. */
export function splitLineTax(taxMinor: number, mode: GstMode): Split {
  if (mode === "INTER") return { cgstMinor: 0, sgstMinor: 0, igstMinor: taxMinor };
  const c = Math.floor(taxMinor / 2);
  return { cgstMinor: c, sgstMinor: taxMinor - c, igstMinor: 0 };
}

export type RateRow = { rateBps: number; taxableMinor: number } & Split;

/** Rate-wise summary (what a GST invoice prints under the lines). `lines` = computeTotals(...).lines with each line's rate. */
export function rateSummary(lines: { taxBps: number; netMinor: number; discountMinor: number; taxMinor: number }[], mode: GstMode): RateRow[] {
  const by = new Map<number, RateRow>();
  for (const l of lines) {
    const r = by.get(l.taxBps) ?? { rateBps: l.taxBps, taxableMinor: 0, cgstMinor: 0, sgstMinor: 0, igstMinor: 0 };
    const s = splitLineTax(l.taxMinor, mode);
    r.taxableMinor += l.netMinor - l.discountMinor;
    r.cgstMinor += s.cgstMinor; r.sgstMinor += s.sgstMinor; r.igstMinor += s.igstMinor;
    by.set(l.taxBps, r);
  }
  return [...by.values()].sort((a, b) => a.rateBps - b.rateBps);
}

export function totalSplit(rows: RateRow[]): Split {
  return rows.reduce((s, r) => ({ cgstMinor: s.cgstMinor + r.cgstMinor, sgstMinor: s.sgstMinor + r.sgstMinor, igstMinor: s.igstMinor + r.igstMinor }), { cgstMinor: 0, sgstMinor: 0, igstMinor: 0 });
}

/** Template-level settings check when GST is turned on. */
export function gstSettingsProblem(enabled: boolean, companyGstin: string | null, companyState: string | null): string | null {
  if (!enabled) return null;
  if (!companyGstin) return "To turn GST on, enter the company GSTIN.";
  const p = gstinProblem(companyGstin);
  if (p) return `Company GSTIN: ${p}`;
  if (!isStateCode(companyState)) return "Choose the company's GST state.";
  if (gstinState(companyGstin) !== companyState) return "The company GSTIN starts with a different state code than the state chosen.";
  return null;
}

/** Lines with tax need an HSN/SAC code when GST is on. Returns a message naming the first line that lacks one, or null. */
export function missingHsn(lines: { taxBps: number; hsnSac: string | null }[]): string | null {
  const i = lines.findIndex((l) => l.taxBps > 0 && !l.hsnSac);
  return i === -1 ? null : `Line ${i + 1}: add the HSN or SAC code (GST is on).`;
}

export type GstFacts = { gstMode: GstMode | null; placeOfSupply: string | null; sellerGstin: string | null; buyerGstin: string | null };

/** What a draft invoice stores while GST is on. The buyer GSTIN is kept only when it is a valid one; its state wins over the client's state. */
export function invoiceGstFacts(company: { gstin: string; stateCode: string }, client: { taxId: string | null; stateCode: string | null }): GstFacts {
  const buyer = client.taxId && !gstinProblem(client.taxId) ? normaliseGstin(client.taxId) : null;
  const pos = placeOfSupply(company.stateCode, buyer ? gstinState(buyer) : client.stateCode);
  return { gstMode: gstModeFor(company.stateCode, pos), placeOfSupply: pos, sellerGstin: company.gstin, buyerGstin: buyer };
}

/** Tax rows that replace the single "Tax" total on a GST invoice: CGST and SGST, or IGST. Amounts in minor units. */
export function gstTaxRows(mode: GstMode, lines: { taxBps: number }[], computed: { netMinor: number; discountMinor: number; taxMinor: number }[]): { label: string; minor: number }[] {
  const s = totalSplit(rateSummary(lines.map((l, i) => ({ taxBps: l.taxBps, ...computed[i] })), mode));
  return mode === "INTRA" ? [{ label: "CGST", minor: s.cgstMinor }, { label: "SGST", minor: s.sgstMinor }] : [{ label: "IGST", minor: s.igstMinor }];
}

/** "18%: taxable 1,000.00 · CGST 9% 90.00 · SGST 9% 90.00" lines for the PDF's GST summary; `fmt` formats minor units. */
export function gstSummaryText(mode: GstMode, lines: { taxBps: number }[], computed: { netMinor: number; discountMinor: number; taxMinor: number }[], fmt: (n: number) => string): string {
  const pct = (bps: number) => (bps % 100 === 0 ? String(bps / 100) : (bps / 100).toFixed(2).replace(/0+$/, "").replace(/\.$/, ""));
  return rateSummary(lines.map((l, i) => ({ taxBps: l.taxBps, ...computed[i] })), mode)
    .map((r) => mode === "INTRA"
      ? `${pct(r.rateBps)}%: taxable ${fmt(r.taxableMinor)} · CGST ${pct(r.rateBps / 2)}% ${fmt(r.cgstMinor)} · SGST ${pct(r.rateBps / 2)}% ${fmt(r.sgstMinor)}`
      : `${pct(r.rateBps)}%: taxable ${fmt(r.taxableMinor)} · IGST ${pct(r.rateBps)}% ${fmt(r.igstMinor)}`)
    .join("\n");
}
