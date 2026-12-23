import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { loadLogoBytes, loadTemplate } from "@/lib/doc-template-store";
import { displayQuoteStatus } from "@/lib/quotations";
import { canReadDealQuotation } from "@/lib/deal-links";
import { quotationPdf } from "@/lib/pdf-model";
import { renderPdf } from "@/lib/pdf-document";
import { pdfFailed, pdfHeaders, pdfNotFound } from "@/lib/pdf-response";
import { todayStr } from "@/lib/tasks";

export const dynamic = "force-dynamic";

const audit = (userId: string, id: string, outcome: string, metadata?: Record<string, number | boolean>) =>
  db.auditEvent.create({ data: { actorUserId: userId, action: "quotation.pdf", resourceType: "quotation", resourceId: id, outcome, ...(metadata ? { metadata } : {}) } });

/** PDF download of a quotation. Same readers as the quotation page (Finance and Operations heads, or the owner of the deal it was made for). What goes into the file is decided in lib/pdf-model.ts. */
export async function GET(_req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const user = await requireUser();
  const x = await db.quotation.findUnique({
    where: { id: params.id },
    include: { lead: { select: { ownerId: true, createdById: true, stage: true } }, client: { select: { name: true, email: true, address: true, taxId: true } }, lines: { orderBy: { position: "asc" } } },
  });
  if (!can(user, "finance.records.read") && !(x && canReadDealQuotation(user, x.lead))) {
    await audit(user.id, params.id, "denied");
    return pdfNotFound();
  }
  if (!x) return pdfNotFound();
  try {
    const shown = displayQuoteStatus(x.status, x.validUntil.toISOString().slice(0, 10), todayStr());
    const tpl = await loadTemplate();
    const out = await renderPdf(quotationPdf(x, tpl, shown), { logo: await loadLogoBytes(tpl) });
    await audit(user.id, x.id, "success", { pages: out.pages, unsupportedCharacters: out.replaced, logo: out.logoDrawn });
    return new Response(out.bytes, { headers: pdfHeaders(x.number, out.bytes.length) });
  } catch (e) {
    console.error("quotation pdf failed", x.id, e);
    await audit(user.id, x.id, "error");
    return pdfFailed();
  }
}
