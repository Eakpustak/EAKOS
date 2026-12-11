/**
 * File attachments on work items. Pure: no DB, no disk.
 *
 * - Parents: task, project, service request, expense, purchase request. Whoever may open the parent may see, download and add
 *   files; the parent's own rule (canAccessTask, canViewExpense ...) is checked on every read, so losing access to the item loses
 *   access to its files.
 * - PDF, PNG or JPEG only (checked by content, not by name), at most 5 MB each and 20 per item.
 * - The uploader may remove their own file. On an expense or purchase request, files are evidence once a decision is made, so they
 *   can be removed only while it is still SUBMITTED.
 */
import { safeFileName, sniffType, type Sniffed } from "./documents";

export const PARENT_TYPES = ["task", "project", "service", "expense", "purchase"] as const;
export type ParentType = (typeof PARENT_TYPES)[number];
export const isParentType = (v: string): v is ParentType => (PARENT_TYPES as readonly string[]).includes(v);

export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const MAX_PER_PARENT = 20;

/** The page the item lives on; uploads and removals send the person back here. */
export const PARENT_PATH: Record<ParentType, string> = {
  task: "/tasks", project: "/projects", service: "/service-requests", expense: "/expenses", purchase: "/purchases",
};
export const parentHref = (t: ParentType, id: string) => `${PARENT_PATH[t]}/${encodeURIComponent(id)}`;

export type CheckedFile = { ok: true; mime: Sniffed["mime"]; ext: Sniffed["ext"]; name: string } | { ok: false; error: string };
export function checkAttachment(fileName: string, bytes: Uint8Array, existing: number): CheckedFile {
  if (bytes.length === 0) return { ok: false, error: "Choose a file." };
  if (bytes.length > MAX_ATTACHMENT_BYTES) return { ok: false, error: "The file is larger than 5 MB." };
  if (existing >= MAX_PER_PARENT) return { ok: false, error: `This item already has ${MAX_PER_PARENT} files. Remove one first.` };
  const s = sniffType(bytes);
  if (!s) return { ok: false, error: "Only PDF, PNG or JPEG files are accepted." };
  return { ok: true, mime: s.mime, ext: s.ext, name: safeFileName(fileName, s.ext) };
}

/** Who may remove a file: its uploader, and on an expense or purchase only while the request is still undecided. */
export function canRemoveAttachment(userId: string, a: { uploadedById: string; parentType: string }, parentStatus: string | null): boolean {
  if (a.uploadedById !== userId) return false;
  if (a.parentType === "expense" || a.parentType === "purchase") return parentStatus === "SUBMITTED";
  return true;
}

export function sizeLabel(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
