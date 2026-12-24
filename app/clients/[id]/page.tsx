import Link from "next/link";
import { redirect } from "next/navigation";
import { can } from "@/lib/permissions";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { Field, PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { STATE_OPTIONS } from "@/lib/gst";
import { updateClient } from "../../sales-invoices/actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Client" };

/** Edit a client's contact and GST details. Finance managers only; others are sent to the list. */
export default async function EditClient(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; ok?: string }> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const user = await requireUser();
  if (!can(user, "finance.records.manage")) redirect("/clients");
  const c = await db.client.findUnique({ where: { id: params.id } });
  if (!c) redirect("/clients");
  return (
    <Shell>
      <PageHeader title={c.name} crumbs={[{ label: "Clients", href: "/clients" }, { label: c.name }]} description="Contact and tax details used on new and draft invoices." />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      <form action={updateClient} className="panel form-narrow">
        <input type="hidden" name="id" value={c.id} />
        <div className="form-grid">
          <Field id="email" label="Email"><input id="email" name="email" type="email" maxLength={200} defaultValue={c.email ?? ""} /></Field>
          <Field id="phone" label="Phone"><input id="phone" name="phone" maxLength={40} defaultValue={c.phone ?? ""} /></Field>
          <Field id="taxId" label="Tax number / GSTIN"><input id="taxId" name="taxId" maxLength={40} defaultValue={c.taxId ?? ""} /></Field>
          <Field id="stateCode" label="GST state" hint="Place of supply. Filled from the GSTIN when left empty.">
            <select id="stateCode" name="stateCode" defaultValue={c.stateCode ?? ""}><option value="">—</option>{STATE_OPTIONS.map(([code, n]) => <option key={code} value={code}>{n} ({code})</option>)}</select>
          </Field>
          <div className="full"><Field id="address" label="Address"><textarea id="address" name="address" rows={3} maxLength={500} defaultValue={c.address ?? ""} /></Field></div>
        </div>
        <div className="btn-row"><SubmitButton>Save client</SubmitButton><Link className="btn ghost" href="/clients">Back</Link></div>
      </form>
    </Shell>
  );
}
