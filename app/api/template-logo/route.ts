import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { logoFrom, templateFrom } from "@/lib/doc-template";
import { logoHeaders, logoNotModified } from "@/lib/doc-logo";
import { loadLogoBytes } from "@/lib/doc-template-store";

export const dynamic = "force-dynamic";

const notFound = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });

/**
 * The company logo, for the print views, the template page and its preview. Shown only to people who may read invoices or manage
 * the template; everyone else (and a missing logo) gets the same 404. Successful loads are not audited (every print would add a row);
 * a refused one is.
 */
export async function GET(req: Request) {
  const user = await requireUser();
  if (!can(user, "finance.records.read") && !can(user, "finance.templates.manage")) {
    await db.auditEvent.create({ data: { actorUserId: user.id, action: "doc-template.logo.read", resourceType: "doc-template", resourceId: "default", outcome: "denied" } });
    return notFound();
  }
  const row = await db.docTemplate.findUnique({ where: { id: "default" } });
  const logo = row ? logoFrom(row) : undefined;
  if (!logo) return notFound();
  if (logoNotModified(req.headers.get("if-none-match"), logo.sha256)) return new Response(null, { status: 304, headers: { ETag: `"${logo.sha256}"`, "Cache-Control": "private, no-cache" } });
  const bytes = await loadLogoBytes(templateFrom(row, process.env.COMPANY_NAME));
  if (!bytes) return notFound();
  return new Response(bytes, { headers: logoHeaders(logo, bytes.length) });
}
