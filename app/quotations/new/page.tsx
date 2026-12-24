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
import { addDaysISO } from "@/lib/quotations";
import { QuoteFields, type QuoteDeal } from "@/lib/quotation-ui";
import { LEAD_CLIENT, canQuoteLead, leadClientKey } from "@/lib/deal-links";
import { SubmitButton } from "@/lib/submit-button";
import { loadTemplate } from "@/lib/doc-template-store";
import { saveQuotation } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "New quotation" };

export default async function NewQuotation(props: { searchParams: Promise<Record<string, string | undefined>> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const leadId = (searchParams.leadId ?? "").slice(0, 60);
  // The Finance head may start any quotation. A Sales owner or head may start one only for a deal (the deal is checked below and again on save).
  const isFinance = can(user, "finance.records.manage");
  if (!isFinance && !leadId) redirect("/");
  const clients = await db.client.findMany({ where: { status: "ACTIVE" }, orderBy: { name: "asc" }, take: 300, select: { id: true, name: true } });
  const today = todayStr();
  const tpl = await loadTemplate();

  // V3: /quotations/new?leadId=... starts a quotation for a deal. The deal is read here only to prefill; the action checks it again.
  let deal: QuoteDeal | undefined;
  let preselect: string | undefined;
  if (leadId) {
    const lead = await db.lead.findUnique({ where: { id: leadId }, select: { id: true, ownerId: true, createdById: true, stage: true, organizationName: true, clientId: true } });
    const may = lead ? canQuoteLead(user, lead) : { ok: false as const, message: "That deal is not available." };
    if (!lead || !may.ok) {
      const message = may.ok ? "That deal is not available." : may.message;
      redirect(isFinance ? `/quotations/new?${new URLSearchParams({ error: message })}` : `/leads${lead ? `/${lead.id}` : ""}?${new URLSearchParams({ error: message })}`);
    }
    const matched = lead.clientId ? null : await db.client.findUnique({ where: { nameKey: leadClientKey(lead.organizationName) }, select: { id: true, status: true } });
    const mode: QuoteDeal["clientMode"] = lead.clientId ? "linked" : matched ? (matched.status === "ACTIVE" ? "matched" : "blocked") : "create";
    preselect = lead.clientId ?? (mode === "matched" ? matched!.id : mode === "create" ? LEAD_CLIENT : undefined);
    deal = { leadId: lead.id, organizationName: lead.organizationName, clientMode: mode };
  }
  return (
    <Shell>
      <PageHeader title="New quotation" crumbs={[isFinance ? { label: "Sales quotations", href: "/quotations" } : { label: "Deal", href: `/deals/${deal!.leadId}` }, { label: "New quotation" }]} description={deal ? `For the deal with ${deal.organizationName}. Saved as a draft. Nothing is sent to the client.` : "Saved as a draft. Nothing is sent to the client."} />
      <Flash error={searchParams.error} />
      <form action={saveQuotation} className="panel">
        <input type="hidden" name="clientToken" value={searchParams.clientToken || randomUUID()} />
        <QuoteFields v={{ terms: tpl.quoteTerms ?? "", ...(preselect ? { clientId: preselect } : {}), ...searchParams }} clients={clients} today={today} defaultValidUntil={addDaysISO(today, 30)} deal={deal} />
        <div className="btn-row mt-4"><SubmitButton>Save draft</SubmitButton><Link className="btn ghost" href={isFinance ? "/quotations" : `/deals/${deal!.leadId}`}>Cancel</Link></div>
      </form>
    </Shell>
  );
}
