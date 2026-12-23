import Link from "next/link";
import { redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { PageHeader } from "@/lib/ui";
import { todayStr } from "@/lib/tasks";
import { bpsToPercent, canEditInvoice, milliToQty, minorToInput } from "@/lib/sales-invoices";
import { InvoiceFields } from "@/lib/sales-invoice-ui";
import { SubmitButton } from "@/lib/submit-button";
import { saveInvoice } from "../../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Edit invoice" };

export default async function EditSalesInvoice(
  props: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const user = await requireUser();
  const inv = await db.salesInvoice.findUnique({ where: { id: params.id }, include: { lines: { orderBy: { position: "asc" } } } });
  if (!inv || !canEditInvoice(user, inv)) redirect(inv ? `/sales-invoices/${inv.id}` : "/sales-invoices");
  // The client currently on the draft stays selectable even if it was deactivated since.
  const clients = await db.client.findMany({ where: { OR: [{ status: "ACTIVE" }, { id: inv.clientId }] }, orderBy: { name: "asc" }, take: 300, select: { id: true, name: true } });
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  // After a rejected save the URL carries what was typed; otherwise show the stored draft.
  const stored: Record<string, string | undefined> = {
    clientId: inv.clientId, currency: inv.currency, issueDate: iso(inv.issueDate), dueDate: iso(inv.dueDate),
    discount: inv.discountBps ? bpsToPercent(inv.discountBps) : "", notes: inv.notes ?? "",
  };
  inv.lines.forEach((l, i) => { stored[`d${i}`] = l.description; stored[`q${i}`] = milliToQty(l.quantityMilli); stored[`p${i}`] = minorToInput(l.unitPriceMinor); stored[`t${i}`] = l.taxBps ? bpsToPercent(l.taxBps) : ""; stored[`h${i}`] = l.hsnSac ?? ""; });
  const v = searchParams.error ? searchParams : stored;
  return (
    <Shell>
      <PageHeader title={`Edit ${inv.number}`} crumbs={[{ label: "Sales invoices", href: "/sales-invoices" }, { label: inv.number, href: `/sales-invoices/${inv.id}` }, { label: "Edit" }]} description="Only a draft can be edited." />
      <Flash error={searchParams.error} />
      <form action={saveInvoice} className="panel">
        <input type="hidden" name="invoiceId" value={inv.id} />
        <InvoiceFields v={v} clients={clients} today={todayStr()} />
        <div className="btn-row mt-4"><SubmitButton>Save draft</SubmitButton><Link className="btn ghost" href={`/sales-invoices/${inv.id}`}>Cancel</Link></div>
      </form>
    </Shell>
  );
}
