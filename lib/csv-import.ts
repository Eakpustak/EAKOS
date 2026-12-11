/**
 * Bulk import from CSV: people, clients, holidays. Pure: the caller passes what already exists.
 *
 * - Always all-or-nothing: if any row has a problem, nothing is created and every problem is listed with its row number
 *   (row 2 = the first data row, as a spreadsheet shows it).
 * - "Check only" runs the same checks and creates nothing.
 * - Existing records are never changed: a row that matches one (same email, client name or holiday date) is an error, not an update.
 */
import { validateClient, clientNameKey } from "./clients";
import { validateHolidayInput, HOLIDAY_TYPES, type HolidayKind } from "./holidays";

export const IMPORT_KINDS = ["people", "clients", "holidays"] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];
export const isImportKind = (v: string): v is ImportKind => (IMPORT_KINDS as readonly string[]).includes(v);

/** Columns, in the order the template file lists them. */
export const COLUMNS: Record<ImportKind, { required: string[]; optional: string[]; example: string[] }> = {
  people: { required: ["email", "name"], optional: ["designation", "departments", "head of"], example: ["asha@example.com", "Asha Rao", "Designer", "Design; Marketing", ""] },
  clients: { required: ["name"], optional: ["email", "phone", "address", "tax number", "gst state"], example: ["Acme Pvt Ltd", "accounts@acme.example", "+91 98000 00000", "12 MG Road, Bengaluru", "29AAGCB7383J1Z4", "29"] },
  holidays: { required: ["date", "name"], optional: ["type", "recurring"], example: ["2027-01-26", "Republic Day", "public", "yes"] },
};
/** Rows a single file may hold. People are fewer because each account needs a password hash. */
export const ROW_LIMIT: Record<ImportKind, number> = { people: 200, clients: 2000, holidays: 400 };

export type ImportResult = { done: boolean; checkOnly: boolean; rows: number; created: number; errors: string[]; ignored: string[] };
export const EMPTY_RESULT: ImportResult = { done: false, checkOnly: true, rows: 0, created: 0, errors: [], ignored: [] };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const splitList = (s: string) => s.split(/[;|]/).map((x) => x.trim()).filter(Boolean);
const rowNo = (i: number) => i + 2;

export type PersonRow = { email: string; displayName: string; designation: string | null; departments: { departmentId: string; type: "MEMBER" | "HEAD"; isPrimary: boolean }[] };
export function checkPeople(records: Record<string, string>[], ctx: { existingEmails: Set<string>; departments: Map<string, string> }): { rows: PersonRow[]; errors: string[] } {
  const rows: PersonRow[] = []; const errors: string[] = []; const seen = new Set<string>();
  records.forEach((r, i) => {
    const n = rowNo(i);
    const email = r.email.trim().toLowerCase();
    const name = r.name.replace(/\s+/g, " ").trim();
    if (!EMAIL.test(email) || email.length > 200) return void errors.push(`Row ${n}: "${r.email}" is not a valid email address.`);
    if (ctx.existingEmails.has(email)) return void errors.push(`Row ${n}: ${email} already has an account.`);
    if (seen.has(email)) return void errors.push(`Row ${n}: ${email} appears twice in the file.`);
    if (!name || name.length > 120) return void errors.push(`Row ${n}: the name is missing or longer than 120 characters.`);
    const designation = r.designation.trim();
    if (designation.length > 120) return void errors.push(`Row ${n}: the designation is longer than 120 characters.`);
    const want = splitList(r.departments); const heads = splitList(r["head of"]);
    const ids = new Map<string, "MEMBER" | "HEAD">();
    for (const dName of [...want, ...heads]) {
      const id = ctx.departments.get(dName.toLowerCase());
      if (!id) return void errors.push(`Row ${n}: there is no department called "${dName}".`);
      ids.set(id, heads.some((h) => h.toLowerCase() === dName.toLowerCase()) ? "HEAD" : (ids.get(id) ?? "MEMBER"));
    }
    seen.add(email);
    rows.push({ email, displayName: name, designation: designation || null, departments: [...ids].map(([departmentId, type], k) => ({ departmentId, type, isPrimary: k === 0 })) });
  });
  return { rows, errors };
}

export type ClientRow = Extract<ReturnType<typeof validateClient>, { ok: true }>;
export function checkClients(records: Record<string, string>[], ctx: { existingKeys: Set<string> }): { rows: ClientRow[]; errors: string[] } {
  const rows: ClientRow[] = []; const errors: string[] = []; const seen = new Set<string>();
  records.forEach((r, i) => {
    const n = rowNo(i);
    const v = validateClient({ name: r.name, email: r.email, phone: r.phone, address: r.address, taxId: r["tax number"], stateCode: r["gst state"] });
    if (!v.ok) return void errors.push(`Row ${n}: ${v.error}`);
    if (ctx.existingKeys.has(v.nameKey)) return void errors.push(`Row ${n}: a client called "${v.name}" already exists.`);
    if (seen.has(v.nameKey)) return void errors.push(`Row ${n}: "${v.name}" appears twice in the file.`);
    seen.add(v.nameKey);
    rows.push(v);
  });
  return { rows, errors };
}

export type HolidayRow = { date: string; name: string; type: HolidayKind; recurring: boolean };
const YES = /^(y|yes|true|1)$/i, NO = /^(n|no|false|0|)$/i;
export function checkHolidays(records: Record<string, string>[], ctx: { existingDates: Set<string> }): { rows: HolidayRow[]; errors: string[] } {
  const rows: HolidayRow[] = []; const errors: string[] = []; const seen = new Set<string>();
  records.forEach((r, i) => {
    const n = rowNo(i);
    const type = (r.type.trim() || "company").toUpperCase();
    if (!(HOLIDAY_TYPES as readonly string[]).includes(type)) return void errors.push(`Row ${n}: type must be public, company or optional.`);
    if (!YES.test(r.recurring.trim()) && !NO.test(r.recurring.trim())) return void errors.push(`Row ${n}: recurring must be yes or no.`);
    const h = { name: r.name.trim(), date: r.date.trim(), type, recurring: YES.test(r.recurring.trim()) };
    const bad = validateHolidayInput(h);
    if (bad) return void errors.push(`Row ${n}: ${bad}`);
    if (ctx.existingDates.has(h.date)) return void errors.push(`Row ${n}: there is already a holiday on ${h.date}.`);
    if (seen.has(h.date)) return void errors.push(`Row ${n}: ${h.date} appears twice in the file.`);
    seen.add(h.date);
    rows.push({ ...h, type: type as HolidayKind });
  });
  return { rows, errors };
}

/** At most this many problems are shown; the rest are counted. */
export function capErrors(errors: string[], max = 50): string[] {
  return errors.length <= max ? errors : [...errors.slice(0, max), `…and ${errors.length - max} more.`];
}

export { clientNameKey };
