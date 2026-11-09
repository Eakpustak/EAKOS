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
import { QuoteFields } from "@/lib/quotation-ui";
import { SubmitButton } from "@/lib/submit-button";
import { loadTemplate } from "@/lib/doc-template-store";
import { saveQuotation } from "../actions";

export const dynamic = "force-dynamic";

export default async function NewQuotation({ searchParams }: { searchParams: Record<string, string | undefined> }) {
  const user = await requireUser();
  if (!can(user, "finance.records.manage")) redirect("/");
  const clients = await db.client.findMany({ where: { status: "ACTIVE" }, orderBy: { name: "asc" }, take: 300, select: { id: true, name: true } });
  const today = todayStr();
  const tpl = await loadTemplate();
  return (
    <Shell>
      <PageHeader title="New quotation" crumbs={[{ label: "Sales quotations", href: "/quotations" }, { label: "New" }]} description="Saved as a draft. Nothing is sent to the client." />
      <Flash error={searchParams.error} />
      <form action={saveQuotation} className="panel">
        <input type="hidden" name="clientToken" value={searchParams.clientToken || randomUUID()} />
        <QuoteFields v={{ terms: tpl.quoteTerms ?? "", ...searchParams }} clients={clients} today={today} defaultValidUntil={addDaysISO(today, 30)} />
        <div className="btn-row" style={{ marginTop: "1rem" }}><SubmitButton>Save draft</SubmitButton><Link className="btn ghost" href="/quotations">Cancel</Link></div>
      </form>
    </Shell>
  );
}
