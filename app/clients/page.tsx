import { can } from "@/lib/permissions";
import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { Users } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { EmptyState, Field, PageHeader } from "@/lib/ui";

import Link from "next/link";
import { MAX_CLIENT_NAME } from "@/lib/clients";
import { STATE_OPTIONS } from "@/lib/gst";
import { SubmitButton } from "@/lib/submit-button";
import { ConfirmSubmit } from "@/lib/confirm";
import { createClient, setClientStatus } from "../sales-invoices/actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Clients" };

type P = { error?: string; ok?: string; name?: string; email?: string; phone?: string; address?: string; taxId?: string; stateCode?: string };

export default async function Clients(props: { searchParams: Promise<P> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  if (!can(user, "finance.records.read")) redirect("/");
  const manage = can(user, "finance.records.manage");
  const rows = await db.client.findMany({ orderBy: { name: "asc" }, take: 300, select: { id: true, name: true, email: true, phone: true, status: true, _count: { select: { invoices: true } } } });
  const v = searchParams;
  return (
    <Shell>
      <PageHeader title="Clients" description={manage ? "People and companies you invoice." : "Read-only. Finance maintains this list."} />
      <Flash error={v.error} ok={v.ok} />
      {manage && (
        <form action={createClient} className="panel form-narrow mb-6">
          <input type="hidden" name="clientToken" value={randomUUID()} />
          <div className="form-grid">
            <div className="full"><Field id="name" label="Client name" required><input id="name" name="name" required maxLength={MAX_CLIENT_NAME} autoComplete="off" defaultValue={v.name ?? ""} /></Field></div>
            <Field id="email" label="Email"><input id="email" name="email" type="email" maxLength={200} defaultValue={v.email ?? ""} /></Field>
            <Field id="phone" label="Phone"><input id="phone" name="phone" maxLength={40} defaultValue={v.phone ?? ""} /></Field>
            <Field id="taxId" label="Tax number / GSTIN" hint="A GSTIN is checked for typos."><input id="taxId" name="taxId" maxLength={40} defaultValue={v.taxId ?? ""} /></Field>
            <Field id="stateCode" label="GST state" hint="Place of supply for GST. Filled from the GSTIN when left empty.">
              <select id="stateCode" name="stateCode" defaultValue={v.stateCode ?? ""}><option value="">—</option>{STATE_OPTIONS.map(([c, n]) => <option key={c} value={c}>{n} ({c})</option>)}</select>
            </Field>
            <div className="full"><Field id="address" label="Address"><textarea id="address" name="address" rows={2} maxLength={500} defaultValue={v.address ?? ""} /></Field></div>
          </div>
          <div className="btn-row"><SubmitButton>Add client</SubmitButton></div>
        </form>
      )}
      {rows.length === 0 ? (
        <div className="table-wrap"><EmptyState icon={Users} title="No clients yet">{manage ? "Add a client above to start invoicing." : "Finance has not added any clients."}</EmptyState></div>
      ) : (
        <div className="table-wrap"><div className="table-scroll">
          <table className="responsive">
            <thead><tr><th>Name</th><th>Email</th><th>Phone</th><th>Invoices</th><th>Status</th>{manage && <th><span className="sr-only">Actions</span></th>}</tr></thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <td className="primary">{manage ? <Link className="row-link" href={`/clients/${c.id}`}>{c.name}</Link> : c.name}</td>
                  <td data-label="Email">{c.email ?? "—"}</td>
                  <td data-label="Phone">{c.phone ?? "—"}</td>
                  <td data-label="Invoices" className="num">{c._count.invoices}</td>
                  <td data-label="Status">{c.status === "ACTIVE" ? "Active" : "Inactive"}</td>
                  {manage && (
                    <td>
                      <form action={setClientStatus}>
                        <input type="hidden" name="id" value={c.id} />
                        <input type="hidden" name="to" value={c.status === "ACTIVE" ? "INACTIVE" : "ACTIVE"} />
                        {c.status === "ACTIVE"
                          ? <ConfirmSubmit danger label="Deactivate" title="Deactivate this client?" message={`${c.name} can no longer be picked for new invoices or quotations. You can reactivate it later.`} confirmLabel="Deactivate" />
                          : <SubmitButton className="quiet sm">Reactivate</SubmitButton>}
                      </form>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div></div>
      )}
    </Shell>
  );
}
