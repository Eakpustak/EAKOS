import Link from "next/link";
import { redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { PageHeader } from "@/lib/ui";
import { todayStr } from "@/lib/tasks";
import { bpsToPercent, milliToQty, minorToInput } from "@/lib/sales-invoices";
import { addDaysISO, canEditQuotation } from "@/lib/quotations";
import { canEditDealQuotation } from "@/lib/deal-links";
import { QuoteFields } from "@/lib/quotation-ui";
import { SubmitButton } from "@/lib/submit-button";
import { saveQuotation } from "../../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Edit quotation" };

export default async function EditQuotation(
  props: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const user = await requireUser();
  const q = await db.quotation.findUnique({ where: { id: params.id }, include: { lines: { orderBy: { position: "asc" } }, lead: { select: { ownerId: true, createdById: true, stage: true } } } });
  if (!q || !(canEditQuotation(user, q) || canEditDealQuotation(user, q, q.lead))) redirect(q ? `/quotations/${q.id}` : "/");
  // The client currently on the draft stays selectable even if it was deactivated since.
  const clients = await db.client.findMany({ where: { OR: [{ status: "ACTIVE" }, { id: q.clientId }] }, orderBy: { name: "asc" }, take: 300, select: { id: true, name: true } });
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  // After a rejected save the URL carries what was typed; otherwise show the stored draft.
  const stored: Record<string, string | undefined> = {
    clientId: q.clientId, currency: q.currency, issueDate: iso(q.issueDate), validUntil: iso(q.validUntil),
    discount: q.discountBps ? bpsToPercent(q.discountBps) : "", terms: q.terms ?? "", notes: q.notes ?? "",
  };
  q.lines.forEach((l, i) => { stored[`d${i}`] = l.description; stored[`q${i}`] = milliToQty(l.quantityMilli); stored[`p${i}`] = minorToInput(l.unitPriceMinor); stored[`t${i}`] = l.taxBps ? bpsToPercent(l.taxBps) : ""; stored[`h${i}`] = l.hsnSac ?? ""; });
  const v = searchParams.error ? searchParams : stored;
  return (
    <Shell>
      <PageHeader title={`Edit ${q.number}`} crumbs={[{ label: q.number, href: `/quotations/${q.id}` }, { label: "Edit" }]} description="Only a draft can be edited." />
      <Flash error={searchParams.error} />
      <form action={saveQuotation} className="panel">
        <input type="hidden" name="quotationId" value={q.id} />
        <QuoteFields v={v} clients={clients} today={todayStr()} defaultValidUntil={addDaysISO(todayStr(), 30)} />
        <div className="btn-row mt-4"><SubmitButton>Save draft</SubmitButton><Link className="btn ghost" href={`/quotations/${q.id}`}>Cancel</Link></div>
      </form>
    </Shell>
  );
}
