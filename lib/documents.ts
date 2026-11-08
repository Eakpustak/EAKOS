import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";

/**
 * Restricted employee document register (PHASES 6, ARCHITECTURE 6 `hr.documents.read`). Pure: no DB, no session, no disk.
 *
 * UNCONFIRMED by stakeholders (PRD: "file storage provider, retention and allowed document types" are open):
 *  - Types are an allowlist of PDF, PNG and JPEG, at most 5 MB. The type is decided from the file's own first bytes, never from the
 *    browser's content type or the file name.
 *  - Who may read: the HR head, and the employee for their OWN documents. Nobody else. The Administrator role, Management heads,
 *    department heads and plain HR members get nothing (RULES 2.3, 2.7; ARCHITECTURE 6).
 *  - Who may add or remove: the HR head only, and never for themselves (so nobody can quietly edit their own record; the HR head's own
 *    documents have to be handled by someone outside this slice).
 *  - Kinds are placeholders and are checked in code and by a DB CHECK.
 *  - The register keeps no version history and no retention timer.
 */

export const DOC_KINDS = ["ID_PROOF", "CONTRACT", "OFFER_LETTER", "CERTIFICATE", "OTHER"] as const;
export type DocKind = (typeof DOC_KINDS)[number];
export const DOC_KIND_LABEL: Record<string, string> = {
  ID_PROOF: "Identity proof", CONTRACT: "Contract", OFFER_LETTER: "Offer letter", CERTIFICATE: "Certificate", OTHER: "Other",
};
export function docKindLabel(k: string): string {
  return Object.prototype.hasOwnProperty.call(DOC_KIND_LABEL, k) ? DOC_KIND_LABEL[k] : k;
}
export function isDocKind(v: string): v is DocKind {
  return (DOC_KINDS as readonly string[]).includes(v);
}

export const MAX_DOC_BYTES = 5 * 1024 * 1024;
export const MAX_DOC_NOTE = 300;
export const MAX_NAME = 120;

export type DocViewer = { id: string; memberships: { departmentId: string; type: string; department?: { slug: string } | null }[] };
export const HR_SLUG = "human-resources";

export function isDocHrHead(u: DocViewer): boolean {
  return u.memberships.some((m) => m.type === "HEAD" && m.department?.slug === HR_SLUG);
}

// ---- Visibility (V2 3.3) ------------------------------------------------------------------------------------
//
// UNCONFIRMED decisions: "authorized administrators" means the HR head, because the Administrator role alone grants nothing
// (RULES 2.7). "Authorized organizational users" means every signed-in active employee. The HR head always reads and manages.

export const DOC_VISIBILITIES = ["PRIVATE", "EMPLOYEE", "ORGANIZATION"] as const;
export type DocVisibility = (typeof DOC_VISIBILITIES)[number];
export const DOC_VISIBILITY_LABEL: Record<DocVisibility, string> = { PRIVATE: "Private", EMPLOYEE: "Employee", ORGANIZATION: "Organization" };
export const DOC_VISIBILITY_HELP: Record<DocVisibility, string> = {
  PRIVATE: "Only the HR head can open it.",
  EMPLOYEE: "The HR head and the employee it is about.",
  ORGANIZATION: "Everyone in the company can open it.",
};
export function isDocVisibility(v: string): v is DocVisibility {
  return (DOC_VISIBILITIES as readonly string[]).includes(v);
}
export function visibilityLabel(v: string): string {
  return isDocVisibility(v) ? DOC_VISIBILITY_LABEL[v] : v;
}

/** The HR head reads everything. Others: Organization documents, and Employee documents about themselves. Unknown values deny. */
export function canReadDocument(u: DocViewer, d: { subjectId: string; visibility: string }): boolean {
  if (isDocHrHead(u)) return true;
  if (d.visibility === "ORGANIZATION") return true;
  if (d.visibility === "EMPLOYEE") return u.id === d.subjectId;
  return false;
}

/** Prisma filter equivalent of `canReadDocument`. Keep in step with it. Every list and count ANDs this first. */
export function documentReadWhere(u: DocViewer): Prisma.EmployeeDocumentWhereInput {
  if (isDocHrHead(u)) return {};
  return { OR: [{ visibility: "ORGANIZATION" }, { visibility: "EMPLOYEE", subjectId: u.id }] };
}

// ---- Expiry and status --------------------------------------------------------------------------------------

export const EXPIRING_DAYS = 30;
export type DocStatus = "NO_EXPIRY" | "VALID" | "EXPIRING" | "EXPIRED";
export const DOC_STATUSES: DocStatus[] = ["VALID", "EXPIRING", "EXPIRED", "NO_EXPIRY"];
export const DOC_STATUS_LABEL: Record<DocStatus, string> = { NO_EXPIRY: "No expiry", VALID: "Valid", EXPIRING: "Expires soon", EXPIRED: "Expired" };
const DAY_MS = 86_400_000;
const addDays = (s: string, n: number) => new Date(new Date(`${s}T00:00:00.000Z`).getTime() + n * DAY_MS).toISOString().slice(0, 10);

/** Valid through the expiry date itself. "Soon" is today up to 30 days ahead. Never stored. */
export function documentStatus(expiresOn: string | null, today: string): DocStatus {
  if (!expiresOn) return "NO_EXPIRY";
  if (expiresOn < today) return "EXPIRED";
  return expiresOn <= addDays(today, EXPIRING_DAYS) ? "EXPIRING" : "VALID";
}

const dateRe = /^\d{4}-\d{2}-\d{2}$/;
export type MetaResult = { ok: true; visibility: DocVisibility; expiresOn: Date | null } | { ok: false; error: string };
/** Boundary validation for visibility and expiry, shared by upload and edit. */
export function validateDocMeta(i: { visibility: string; expiresOn: string }): MetaResult {
  if (!isDocVisibility(i.visibility)) return { ok: false, error: "Choose who can open this document." };
  const e = i.expiresOn.trim();
  if (!e) return { ok: true, visibility: i.visibility, expiresOn: null };
  const d = new Date(`${e}T00:00:00.000Z`);
  if (!dateRe.test(e) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== e) return { ok: false, error: "The expiry date is not valid." };
  const y = Number(e.slice(0, 4));
  if (y < 1980 || y > 2100) return { ok: false, error: "Choose an expiry year between 1980 and 2100." };
  return { ok: true, visibility: i.visibility, expiresOn: d };
}

// ---- Library search and filters -----------------------------------------------------------------------------

export type DocFilters = { q: string; kind: DocKind | ""; visibility: DocVisibility | ""; status: DocStatus | ""; person: string; page: number };
export const DOC_PAGE_SIZE = 25;

/** The URL is never trusted. Visibility and person filters are HR-head tools; for anyone else they are dropped. */
export function parseDocFilters(sp: { q?: string; kind?: string; visibility?: string; status?: string; person?: string; page?: string }, hr: boolean): DocFilters {
  const page = Number.parseInt(sp.page ?? "1", 10);
  return {
    q: (sp.q ?? "").trim().slice(0, 60),
    kind: sp.kind && isDocKind(sp.kind) ? sp.kind : "",
    visibility: hr && sp.visibility && isDocVisibility(sp.visibility) ? sp.visibility : "",
    status: sp.status && (DOC_STATUSES as string[]).includes(sp.status) ? (sp.status as DocStatus) : "",
    person: hr ? (sp.person ?? "").slice(0, 40) : "",
    page: Number.isInteger(page) && page >= 1 && page <= 1000 ? page : 1,
  };
}

/** Filters only narrow. The caller must AND `documentReadWhere(user)` with this, so no filter can widen access. */
export function documentFilterWhere(f: DocFilters, today: string): Prisma.EmployeeDocumentWhereInput {
  const and: Prisma.EmployeeDocumentWhereInput[] = [];
  const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
  if (f.q) and.push({ OR: [{ fileName: { contains: f.q, mode: "insensitive" } }, { note: { contains: f.q, mode: "insensitive" } }, { subject: { displayName: { contains: f.q, mode: "insensitive" } } }] });
  if (f.kind) and.push({ kind: f.kind });
  if (f.visibility) and.push({ visibility: f.visibility });
  if (f.person) and.push({ subjectId: f.person });
  if (f.status === "NO_EXPIRY") and.push({ expiresOn: null });
  if (f.status === "EXPIRED") and.push({ expiresOn: { lt: day(today) } });
  if (f.status === "EXPIRING") and.push({ expiresOn: { gte: day(today), lte: day(addDays(today, EXPIRING_DAYS)) } });
  if (f.status === "VALID") and.push({ expiresOn: { gt: day(addDays(today, EXPIRING_DAYS)) } });
  return and.length ? { AND: and } : {};
}
/** Only the HR head adds or removes documents, and never for themselves. */
export function canManageDocuments(u: DocViewer, subjectId: string): boolean {
  return isDocHrHead(u) && u.id !== subjectId;
}

// ---- File content -----------------------------------------------------------------------------------------

export type Sniffed = { mime: "application/pdf" | "image/png" | "image/jpeg"; ext: "pdf" | "png" | "jpg" };
export function sniffType(b: Uint8Array): Sniffed | null {
  if (b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) return { mime: "application/pdf", ext: "pdf" };
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return { mime: "image/png", ext: "png" };
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  return null;
}

/** A display name: no path, no control or bidi characters, bounded, extension forced to the real type. */
export function safeFileName(raw: string, ext: string): string {
  const base = (raw.split(/[\\/]/).pop() ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069"<>:*?|]/g, "")
    .replace(/\.[A-Za-z0-9]{1,5}$/, "")
    .trim()
    .replace(/^\.+/, "")
    .slice(0, MAX_NAME - 5)
    .trim();
  return `${base || "document"}.${ext}`;
}

export type UploadOk = { ok: true; kind: DocKind; mime: Sniffed["mime"]; ext: Sniffed["ext"]; name: string; note: string | null };
export type UploadResult = UploadOk | { ok: false; error: string };

export function validateUpload(input: { kind: string; fileName: string; bytes: Uint8Array; note: string }): UploadResult {
  if (!isDocKind(input.kind)) return { ok: false, error: "Choose a document type." };
  if (input.bytes.length === 0) return { ok: false, error: "Choose a file." };
  if (input.bytes.length > MAX_DOC_BYTES) return { ok: false, error: "The file is larger than 5 MB." };
  const s = sniffType(input.bytes);
  if (!s) return { ok: false, error: "Only PDF, PNG or JPEG files are accepted." };
  const note = input.note.trim();
  if (note.length > MAX_DOC_NOTE) return { ok: false, error: `The note is longer than ${MAX_DOC_NOTE} characters.` };
  return { ok: true, kind: input.kind, mime: s.mime, ext: s.ext, name: safeFileName(input.fileName, s.ext), note: note || null };
}

// ---- Storage keys and download headers --------------------------------------------------------------------

/** Keys are generated here, never taken from a user. The pattern is also the traversal guard before any disk access. */
export function newStorageKey(ext: string): string {
  return `${randomUUID()}.${ext}`;
}
const KEY_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|png|jpg)$/;
export function isSafeStorageKey(k: string): boolean {
  return KEY_RE.test(k);
}

/** Preview variant: same sanitised name, inline. Only used when the viewer asked for a preview of a document they may read. */
export function inlineHeader(name: string): string {
  return attachmentHeader(name).replace(/^attachment/, "inline");
}

/** Always a download, never inline unless a preview was asked for. The ASCII fallback has no quotes or separators; the real name goes in filename*. */
export function attachmentHeader(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\;%]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}

export function fmtSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** Audit metadata. Deliberately no file name, note or content: names often carry personal data. */
export function auditMeta(d: { kind: string; sizeBytes: number }): { kind: string; sizeBytes: number } {
  return { kind: d.kind, sizeBytes: d.sizeBytes };
}
