import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { attachmentHeader, auditMeta, canReadDocument, inlineHeader } from "@/lib/documents";
import { getFile } from "@/lib/document-storage";

export const dynamic = "force-dynamic";

const notFound = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });

/** Authorized download. A missing document and a forbidden one look the same to the caller; a forbidden attempt is audited. */
export async function GET(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const user = await requireUser();
  const preview = new URL(req.url).searchParams.get("inline") === "1";
  const doc = await db.employeeDocument.findUnique({ where: { id: params.id } });
  if (!doc) return notFound();
  if (!canReadDocument(user, doc)) {
    await db.auditEvent.create({ data: { actorUserId: user.id, action: preview ? "document.preview" : "document.download", resourceType: "document", resourceId: doc.id, outcome: "denied" } });
    return notFound();
  }
  let bytes: Buffer | null;
  try { bytes = await getFile(doc.storageKey); } catch (e) {
    console.error("document download: storage read failed", doc.id, e);
    return new Response("Storage error", { status: 500, headers: { "Cache-Control": "no-store" } });
  }
  if (!bytes) {
    console.error("document download: file missing on disk", doc.id);
    await db.auditEvent.create({ data: { actorUserId: user.id, action: preview ? "document.preview" : "document.download", resourceType: "document", resourceId: doc.id, outcome: "missing" } });
    return notFound();
  }
  await db.auditEvent.create({ data: { actorUserId: user.id, action: preview ? "document.preview" : "document.download", resourceType: "document", resourceId: doc.id, outcome: "success", metadata: { ...auditMeta(doc), subjectId: doc.subjectId } } });
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": doc.mimeType,
      "Content-Length": String(bytes.length),
      "Content-Disposition": preview ? inlineHeader(doc.fileName) : attachmentHeader(doc.fileName),
      "X-Content-Type-Options": "nosniff",
      // A sandboxed response cannot show a PDF in the browser viewer, so a PDF preview gets a locked-down CSP without `sandbox`.
      "Content-Security-Policy": preview && doc.mimeType === "application/pdf" ? "default-src 'none'" : "default-src 'none'; sandbox",
      "Cache-Control": "private, no-store",
    },
  });
}
