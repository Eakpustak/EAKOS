"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { newStorageKey } from "@/lib/documents";
import { putFile, removeFile, sha256 } from "@/lib/document-storage";
import { MAX_ATTACHMENT_BYTES, canRemoveAttachment, checkAttachment, isParentType, parentHref, type ParentType } from "@/lib/attachments";
import { parentAccess } from "@/lib/attachments-server";

const g = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
function back(path: string, kind: "error" | "ok", msg: string): never {
  redirect(`${path}?${kind}=${encodeURIComponent(msg)}`);
}

/** Attach a file to an item the person may open. The file is written first; if the row does not commit, the file is removed. */
export async function uploadAttachment(formData: FormData) {
  const user = await requireUser();
  const type = g(formData, "parentType");
  const id = g(formData, "parentId");
  if (!isParentType(type)) redirect("/");
  const path = parentHref(type, id);
  const access = await parentAccess(user, type, id);
  if (!access) redirect(PARENT_HOME[type]);
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) back(path, "error", "Choose a file.");
  if ((file as File).size > MAX_ATTACHMENT_BYTES) back(path, "error", "The file is larger than 5 MB.");
  const bytes = new Uint8Array(await (file as File).arrayBuffer());
  const count = await db.attachment.count({ where: { parentType: type, parentId: id } });
  const v = checkAttachment((file as File).name, bytes, count);
  if (!v.ok) back(path, "error", v.error);
  const ok = v as Extract<typeof v, { ok: true }>;
  const key = newStorageKey(ok.ext);
  try {
    await putFile(key, bytes);
  } catch (e) {
    console.error("uploadAttachment: storage write failed", e);
    back(path, "error", "The file could not be stored. Nothing was saved; please try again.");
  }
  try {
    await db.$transaction(async (tx) => {
      const a = await tx.attachment.create({
        data: { parentType: type, parentId: id, fileName: ok.name, mimeType: ok.mime, sizeBytes: bytes.length, sha256: sha256(bytes), storageKey: key, uploadedById: user.id },
      });
      await tx.auditEvent.create({ data: { actorUserId: user.id, action: "attachment.upload", resourceType: "attachment", resourceId: a.id, outcome: "success", metadata: { parentType: type, parentId: id, sizeBytes: bytes.length } } });
    });
  } catch (e) {
    await removeFile(key).catch((x) => console.error("uploadAttachment: could not remove orphan file", x));
    console.error("uploadAttachment failed", e);
    back(path, "error", "The file could not be saved. Nothing was added; please try again.");
  }
  revalidatePath(path);
  back(path, "ok", "File attached.");
}

export async function removeAttachment(formData: FormData) {
  const user = await requireUser();
  const a = await db.attachment.findUnique({ where: { id: g(formData, "id") } });
  if (!a || !isParentType(a.parentType)) redirect("/");
  const type = a.parentType as ParentType;
  const path = parentHref(type, a.parentId);
  const access = await parentAccess(user, type, a.parentId);
  if (!access) redirect(PARENT_HOME[type]);
  if (!canRemoveAttachment(user.id, a, access.status)) back(path, "error", "You cannot remove this file.");
  const gone = await db.$transaction(async (tx) => {
    const r = await tx.attachment.deleteMany({ where: { id: a.id } });
    if (r.count) await tx.auditEvent.create({ data: { actorUserId: user.id, action: "attachment.remove", resourceType: "attachment", resourceId: a.id, outcome: "success", metadata: { parentType: type, parentId: a.parentId } } });
    return r.count > 0;
  });
  // The row is gone first; a file left behind by a failed unlink is harmless and unreachable.
  if (gone) await removeFile(a.storageKey).catch((e) => console.error("removeAttachment: file not removed", e));
  revalidatePath(path);
  back(path, "ok", "File removed.");
}

const PARENT_HOME: Record<ParentType, string> = { task: "/tasks", project: "/projects", service: "/service-requests", expense: "/expenses", purchase: "/purchases" };
