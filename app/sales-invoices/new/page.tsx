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

export default async function NewSalesInvoice({ searchParams }: { searchParams: Record<string, string | undefined> }) {
  const user = await requireUser();
  if (!can(user, "finance.records.manage")) redirect("/");
  const clients = await db.client.findMany({ where: { status: "ACTIVE" }, orderBy: { name: "asc" }, take: 300, select: { id: true, name: true } });
  return (
    <Shell>
      <PageHeader title="New invoice" crumbs={[{ label: "Sales invoices", href: "/sales-invoices" }, { label: "New" }]} description="Saved as a draft. Nothing is sent to the client." />
      <Flash error={searchParams.error} />
      <form action={saveInvoice} className="panel">
        <input type="hidden" name="clientToken" value={searchParams.clientToken || randomUUID()} />
        <InvoiceFields v={searchParams} clients={clients} today={todayStr()} />
        <div className="btn-row" style={{ marginTop: "1rem" }}><SubmitButton>Save draft</SubmitButton><Link className="btn ghost" href="/sales-invoices">Cancel</Link></div>
      </form>
    </Shell>
  );
}
