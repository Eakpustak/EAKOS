"use server";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { auditMeta, canManageDocuments, isDocKind, MAX_DOC_BYTES, MAX_DOC_NOTE, newStorageKey, validateDocMeta, validateUpload } from "@/lib/documents";
import { putFile, removeFile, sha256 } from "@/lib/document-storage";
import { DOCUMENT_ADDED_TITLE, DOCUMENT_VISIBLE_TITLE, documentUploadRecipient, documentVisibleRecipient } from "@/lib/new-item-notifications";

/** Redirect back with a message. Never call inside try/catch (redirect throws). */
function back(path: string, kind: "error" | "ok", msg: string, keep?: Record<string, string>): never {
  redirect(`${path}?${new URLSearchParams({ [kind]: msg, ...(keep ?? {}) }).toString()}`);
}
const g = (f: FormData, k: string) => String(f.get(k) ?? "");

/** Add a document for one person. HR head only, never about themselves. The file itself is never echoed back into the form. */
export async function uploadDocument(formData: FormData) {
  const user = await requireUser();
  const raw = { subjectId: g(formData, "subjectId"), kind: g(formData, "kind"), note: g(formData, "note"), clientToken: g(formData, "clientToken"), visibility: g(formData, "visibility"), expiresOn: g(formData, "expiresOn") };
  const keep = { subjectId: raw.subjectId, kind: raw.kind, note: raw.note, clientToken: raw.clientToken, visibility: raw.visibility, expiresOn: raw.expiresOn };
  const fail = (m: string): never => back("/documents/new", "error", m, keep);

  // Same answer whether the person exists or not, so this form cannot be used to probe.
  if (!raw.subjectId || !canManageDocuments(user, raw.subjectId)) {
    await db.auditEvent.create({ data: { actorUserId: user.id, action: "document.upload", resourceType: "document", outcome: "denied" } });
    redirect("/");
  }
  if (raw.clientToken.length < 8 || raw.clientToken.length > 80) fail("Could not submit the form. Reload and try again.");
  const dup = await db.employeeDocument.findUnique({ where: { clientToken: raw.clientToken }, select: { uploadedById: true, subjectId: true } });
  if (dup) {
    if (dup.uploadedById !== user.id) fail("Could not submit the form.");
    back("/documents", "ok", "Document added.", { person: dup.subjectId });
  }

  const meta = validateDocMeta({ visibility: raw.visibility, expiresOn: raw.expiresOn });
  if (!meta.ok) fail(meta.error);

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) fail("Choose a file.");
  if ((file as File).size > MAX_DOC_BYTES) fail("The file is larger than 5 MB.");
  const subject = await db.user.findUnique({ where: { id: raw.subjectId }, select: { id: true, status: true } });
  if (!subject || subject.status !== "ACTIVE") fail("Choose an active person.");

  const bytes = new Uint8Array(await (file as File).arrayBuffer());
  const v = validateUpload({ kind: raw.kind, fileName: (file as File).name, bytes, note: raw.note });
  if (!v.ok) return fail(v.error);

  const key = newStorageKey(v.ext);
  try {
    await putFile(key, bytes);
  } catch (e) {
    console.error("uploadDocument: storage write failed", e);
    fail("The file could not be stored. Nothing was saved; please try again.");
  }
  try {
    await db.$transaction(async (tx) => {
      const d = await tx.employeeDocument.create({
        data: {
          subjectId: subject!.id, kind: v.kind, fileName: v.name, mimeType: v.mime, sizeBytes: bytes.length, sha256: sha256(bytes),
          storageKey: key, note: v.note, visibility: meta.ok ? meta.visibility : "EMPLOYEE", expiresOn: meta.ok ? meta.expiresOn : null, uploadedById: user.id, clientToken: raw.clientToken,
        },
      });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "document.upload", resourceType: "document", resourceId: d.id, outcome: "success", metadata: { ...auditMeta({ kind: v.kind, sizeBytes: bytes.length }), subjectId: subject!.id, visibility: meta.ok ? meta.visibility : null, hasExpiry: meta.ok ? !!meta.expiresOn : false } } });
      // Same transaction as the row, so there is never a notification for a document that did not commit. Generic title, no file name.
      const to = documentUploadRecipient({ visibility: meta.ok ? meta.visibility : "EMPLOYEE", subjectId: subject!.id, actorId: user.id });
      if (to) await tx.notification.create({ data: { userId: to, type: "document.added", title: DOCUMENT_ADDED_TITLE, documentId: d.id } });
    });
  } catch (e) {
    // The row did not commit, so the stored file would be an orphan with no owner.
    await removeFile(key).catch((x) => console.error("uploadDocument: could not remove orphan file", x));
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const again = await db.employeeDocument.findUnique({ where: { clientToken: raw.clientToken }, select: { uploadedById: true, subjectId: true } });
      if (again && again.uploadedById === user.id) back("/documents", "ok", "Document added.", { person: again.subjectId });
    }
    console.error("uploadDocument failed", e);
    fail("The document could not be saved. Nothing was added; please try again.");
  }
  back("/documents", "ok", "Document added.", { person: subject!.id });
}

/** Remove a document and its file. HR head only, never about themselves. The audit event keeps kind and size, not the name. */
export async function deleteDocument(formData: FormData) {
  const user = await requireUser();
  const id = g(formData, "id");
  const doc = id ? await db.employeeDocument.findUnique({ where: { id } }) : null;
  if (!doc || !canManageDocuments(user, doc.subjectId)) {
    if (doc) await db.auditEvent.create({ data: { actorUserId: user.id, action: "document.delete", resourceType: "document", resourceId: doc.id, outcome: "denied" } });
    back("/documents", "error", "That document is not available.");
  }
  const d = doc!;
  try {
    await db.$transaction(async (tx) => {
      await tx.employeeDocument.delete({ where: { id: d.id } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "document.delete", resourceType: "document", resourceId: d.id, outcome: "success", metadata: { ...auditMeta(d), subjectId: d.subjectId } } });
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2025") back("/documents", "ok", "Document removed.", { person: d.subjectId });
    console.error("deleteDocument failed", e);
    back("/documents", "error", "The document could not be removed. Nothing changed; please try again.", { person: d.subjectId });
  }
  await removeFile(d.storageKey).catch((x) => console.error("deleteDocument: row removed but file remains", d.id, x));
  back("/documents", "ok", "Document removed.", { person: d.subjectId });
}

/**
 * Change a document's type, visibility, expiry or note. HR head only, never about themselves (same rule as add/remove).
 * The file is not replaced. The audit event records which fields changed with before/after for the non-free-text ones;
 * the note's text is never written to the audit trail.
 */
export async function updateDocument(formData: FormData) {
  const user = await requireUser();
  const id = g(formData, "id");
  const doc = id ? await db.employeeDocument.findUnique({ where: { id } }) : null;
  if (!doc || !canManageDocuments(user, doc.subjectId)) {
    if (doc) await db.auditEvent.create({ data: { actorUserId: user.id, action: "document.update", resourceType: "document", resourceId: doc.id, outcome: "denied" } });
    back("/documents", "error", "That document is not available.");
  }
  const d = doc!;
  const here = `/documents/${d.id}`;
  const kind = g(formData, "kind");
  const note = g(formData, "note").trim();
  if (!isDocKind(kind)) back(here, "error", "Choose a document type.");
  if (note.length > MAX_DOC_NOTE) back(here, "error", `The note is longer than ${MAX_DOC_NOTE} characters.`);
  const meta = validateDocMeta({ visibility: g(formData, "visibility"), expiresOn: g(formData, "expiresOn") });
  if (!meta.ok) back(here, "error", meta.error);
  const m = meta as Extract<typeof meta, { ok: true }>;
  const beforeExp = d.expiresOn ? d.expiresOn.toISOString().slice(0, 10) : null;
  const afterExp = m.expiresOn ? m.expiresOn.toISOString().slice(0, 10) : null;
  const changed: string[] = [];
  if (kind !== d.kind) changed.push("kind");
  if (m.visibility !== d.visibility) changed.push("visibility");
  if (afterExp !== beforeExp) changed.push("expiresOn");
  if ((note || null) !== (d.note ?? null)) changed.push("note");
  if (changed.length === 0) back(here, "ok", "No changes to save.");
  try {
    await db.$transaction(async (tx) => {
      await tx.employeeDocument.update({ where: { id: d.id }, data: { kind: kind as typeof d.kind, visibility: m.visibility, expiresOn: m.expiresOn, note: note || null } });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "document.update", resourceType: "document", resourceId: d.id, outcome: "success", metadata: { subjectId: d.subjectId, changed, ...(changed.includes("visibility") ? { visibility: { from: d.visibility, to: m.visibility } } : {}), ...(changed.includes("kind") ? { kind: { from: d.kind, to: kind } } : {}), ...(changed.includes("expiresOn") ? { expiresOn: { from: beforeExp, to: afterExp } } : {}) } } });
      // Only when the edit newly lets the person in (PRIVATE -> EMPLOYEE/ORGANIZATION); any other edit is silent.
      const to = documentVisibleRecipient({ from: d.visibility, to: m.visibility, subjectId: d.subjectId, actorId: user.id });
      if (to) await tx.notification.create({ data: { userId: to, type: "document.visible", title: DOCUMENT_VISIBLE_TITLE, documentId: d.id } });
    });
  } catch (e) {
    console.error("updateDocument failed", e);
    back(here, "error", "The document could not be saved. Nothing changed; please try again.");
  }
  back(here, "ok", "Document updated.");
}
