import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { attachmentHeader, inlineHeader } from "@/lib/documents";
import { getFile } from "@/lib/document-storage";
import { isParentType } from "@/lib/attachments";
import { parentAccess } from "@/lib/attachments-server";

export const dynamic = "force-dynamic";

const notFound = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });

/** Download an attachment. The parent's access rule is checked on every request; missing and forbidden look the same. */
export async function GET(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const user = await requireUser();
  const preview = new URL(req.url).searchParams.get("inline") === "1";
  const a = await db.attachment.findUnique({ where: { id: params.id } });
  if (!a || !isParentType(a.parentType)) return notFound();
  if (!(await parentAccess(user, a.parentType, a.parentId))) {
    await db.auditEvent.create({ data: { actorUserId: user.id, action: "attachment.download", resourceType: "attachment", resourceId: a.id, outcome: "denied" } });
    return notFound();
  }
  let bytes: Buffer | null;
  try { bytes = await getFile(a.storageKey); } catch (e) {
    console.error("attachment download: storage read failed", a.id, e);
    return new Response("Storage error", { status: 500, headers: { "Cache-Control": "no-store" } });
  }
  if (!bytes) return notFound();
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": a.mimeType,
      "Content-Length": String(bytes.length),
      "Content-Disposition": preview ? inlineHeader(a.fileName) : attachmentHeader(a.fileName),
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": preview && a.mimeType === "application/pdf" ? "default-src 'none'" : "default-src 'none'; sandbox",
      "Cache-Control": "private, no-store",
    },
  });
}
