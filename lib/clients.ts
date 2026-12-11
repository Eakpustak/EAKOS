import { vendorNameKey } from "./vendors";
import { gstinProblem, gstinState, isStateCode, normaliseGstin } from "./gst";

/** Client records for sales invoices (Phase 4.1). Pure validation; access is the same as sales invoices (lib/sales-invoices.ts). */
export const MAX_CLIENT_NAME = 120;
export const clientNameKey = vendorNameKey;
// eslint-disable-next-line no-control-regex
const BAD = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f‪-‮⁦-⁩]/;

export type ClientInput = { name: string; email: string; phone: string; address: string; taxId: string; stateCode?: string };
export type ClientOk = { ok: true; name: string; nameKey: string; email: string | null; phone: string | null; address: string | null; taxId: string | null; stateCode: string | null };

export function validateClient(i: ClientInput): ClientOk | { ok: false; error: string } {
  const name = i.name.replace(/\s+/g, " ").trim();
  const email = i.email.trim(), phone = i.phone.trim(), address = i.address.trim(), taxId = i.taxId.trim();
  if (!name) return { ok: false, error: "Enter the client's name." };
  if (name.length > MAX_CLIENT_NAME) return { ok: false, error: `The name is limited to ${MAX_CLIENT_NAME} characters.` };
  if (email && (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return { ok: false, error: "Enter a valid email address, or leave it blank." };
  if (phone.length > 40) return { ok: false, error: "The phone number is limited to 40 characters." };
  if (address.length > 500) return { ok: false, error: "The address is limited to 500 characters." };
  if (taxId.length > 40) return { ok: false, error: "The tax number is limited to 40 characters." };
  for (const v of [name, email, phone, address, taxId]) if (BAD.test(v)) return { ok: false, error: "A field contains characters that are not allowed." };
  // GST: a tax number shaped like a GSTIN must be a correct one (catches typos), and agree with the state when both are given.
  const stateCode = (i.stateCode ?? "").trim() || null;
  if (stateCode && !isStateCode(stateCode)) return { ok: false, error: "Choose a state from the list." };
  const looksGstin = /^\d{2}[A-Za-z]{5}/.test(taxId) && taxId.replace(/\s/g, "").length === 15;
  if (looksGstin) {
    const p = gstinProblem(taxId);
    if (p) return { ok: false, error: `GSTIN: ${p}` };
    if (stateCode && gstinState(taxId) !== stateCode) return { ok: false, error: "The GSTIN starts with a different state code than the state chosen." };
  }
  const tax = looksGstin ? normaliseGstin(taxId) : taxId;
  return { ok: true, name, nameKey: clientNameKey(name), email: email || null, phone: phone || null, address: address || null, taxId: tax || null, stateCode: stateCode ?? (looksGstin ? gstinState(tax) : null) };
}
