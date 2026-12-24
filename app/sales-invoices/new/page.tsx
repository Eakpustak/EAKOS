import { can } from "@/lib/permissions";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { PageHeader } from "@/lib/ui";
import { todayStr } from "@/lib/tasks";

import { InvoiceFields } from "@/lib/sales-invoice-ui";
import { SubmitButton } from "@/lib/submit-button";
import { saveInvoice } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "New invoice" };

export default async function NewSalesInvoice(props: { searchParams: Promise<Record<string, string | undefined>> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  if (!can(user, "finance.records.manage")) redirect("/");
  const clients = await db.client.findMany({ where: { status: "ACTIVE" }, orderBy: { name: "asc" }, take: 300, select: { id: true, name: true } });
  // V3: /sales-invoices/new?leadId=&projectId= starts an invoice for a deal. Only the deal's client id is read here (to preselect it);
  // nothing else about the deal is shown to the Finance head, and the action checks the links again.
  const leadId = (searchParams.leadId ?? "").slice(0, 60), projectId = (searchParams.projectId ?? "").slice(0, 60);
  const dealClient = leadId ? (await db.lead.findUnique({ where: { id: leadId }, select: { clientId: true } }))?.clientId : undefined;
  return (
    <Shell>
      <PageHeader title="New invoice" crumbs={[{ label: "Sales invoices", href: "/sales-invoices" }, { label: "New" }]} description="Saved as a draft. Nothing is sent to the client." />
      <Flash error={searchParams.error} />
      <form action={saveInvoice} className="panel">
        <input type="hidden" name="clientToken" value={searchParams.clientToken || randomUUID()} />
        {leadId ? <input type="hidden" name="leadId" value={leadId} /> : null}
        {projectId ? <input type="hidden" name="projectId" value={projectId} /> : null}
        <InvoiceFields v={{ ...(dealClient ? { clientId: dealClient } : {}), ...searchParams }} clients={clients} today={todayStr()} />
        <div className="btn-row mt-4"><SubmitButton>Save draft</SubmitButton><Link className="btn ghost" href="/sales-invoices">Cancel</Link></div>
      </form>
    </Shell>
  );
}
