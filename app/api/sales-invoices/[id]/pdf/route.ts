import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { loadLogoBytes, loadTemplate } from "@/lib/doc-template-store";
import { invoicePdf } from "@/lib/pdf-model";
import { renderPdf } from "@/lib/pdf-document";
import { pdfFailed, pdfHeaders, pdfNotFound } from "@/lib/pdf-response";

export const dynamic = "force-dynamic";

const audit = (userId: string, id: string, outcome: string, metadata?: Record<string, number | boolean>) =>
  db.auditEvent.create({ data: { actorUserId: userId, action: "sales-invoice.pdf", resourceType: "sales-invoice", resourceId: id, outcome, ...(metadata ? { metadata } : {}) } });

/** PDF download of a sales invoice. Same readers as the invoice page; a missing invoice and a forbidden one look the same. */
export async function GET(_req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const user = await requireUser();
  if (!can(user, "finance.records.read")) {
    await audit(user.id, params.id, "denied");
    return pdfNotFound();
  }
  const x = await db.salesInvoice.findUnique({
    where: { id: params.id },
    include: { client: { select: { name: true, email: true, address: true, taxId: true } }, lines: { orderBy: { position: "asc" } } },
  });
  if (!x) return pdfNotFound();
  try {
    const tpl = await loadTemplate();
    const out = await renderPdf(invoicePdf(x, tpl), { logo: await loadLogoBytes(tpl) });
    await audit(user.id, x.id, "success", { pages: out.pages, unsupportedCharacters: out.replaced, logo: out.logoDrawn });
    return new Response(out.bytes, { headers: pdfHeaders(x.number, out.bytes.length) });
  } catch (e) {
    console.error("sales invoice pdf failed", x.id, e);
    await audit(user.id, x.id, "error");
    return pdfFailed();
  }
}
