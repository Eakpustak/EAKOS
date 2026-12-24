import { can } from "@/lib/permissions";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { Briefcase } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { ActionForm } from "@/lib/action-form";
import { EmptyState, Field, PageHeader } from "@/lib/ui";
import { LEAD_SOURCES } from "@/lib/leads";
import { createLead } from "../actions";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "New lead" };

type P = {
  organizationName?: string; contactName?: string; contactEmail?: string; contactPhone?: string;
  source?: string; nextFollowUpAt?: string; clientToken?: string;
};

export default async function NewLead(props: { searchParams: Promise<P> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const crumbs = [{ label: "Leads", href: "/leads" }, { label: "New lead" }];
  if (!can(user, "sales.leads.create")) {
    return (
      <Shell>
        <PageHeader title="New lead" crumbs={crumbs} />
        <div className="table-wrap"><EmptyState icon={Briefcase} title="Only Sales & Marketing can create leads">Ask the Sales head if you need access.</EmptyState></div>
      </Shell>
    );
  }
  const v = searchParams;
  return (
    <Shell>
      <PageHeader title="New lead" crumbs={crumbs} description={`You will be the owner of this lead (${user.displayName}). The Sales head can reassign it later. Add a first follow-up date so it is never left without a next step.`} />
      <ActionForm action={createLead} className="panel form-narrow">
        <p className="form-legend"><span className="req" aria-hidden="true">*</span> Required field</p>
        <input type="hidden" name="clientToken" value={v.clientToken || randomUUID()} />
        <div className="form-grid">
          <div className="full"><Field id="organizationName" label="Organisation" required>
            <input id="organizationName" name="organizationName" defaultValue={v.organizationName ?? ""} maxLength={200} required placeholder="e.g. Greenfield Public School" />
          </Field></div>
          <Field id="contactName" label="Contact person" required>
            <input id="contactName" name="contactName" defaultValue={v.contactName ?? ""} maxLength={120} required />
          </Field>
          <Field id="source" label="Source" required>
            <select id="source" name="source" defaultValue={v.source ?? ""} required>
              <option value="" disabled>Choose…</option>
              {LEAD_SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </Field>
          <Field id="contactEmail" label="Email" hint="Email or phone is required.">
            <input id="contactEmail" name="contactEmail" type="email" defaultValue={v.contactEmail ?? ""} maxLength={254} />
          </Field>
          <Field id="contactPhone" label="Phone">
            <input id="contactPhone" name="contactPhone" type="tel" defaultValue={v.contactPhone ?? ""} maxLength={25} />
          </Field>
          <Field id="nextFollowUpAt" label="First follow-up">
            <input id="nextFollowUpAt" name="nextFollowUpAt" type="date" defaultValue={v.nextFollowUpAt ?? ""} />
          </Field>
        </div>
        <div className="btn-row">
          <SubmitButton >Create lead</SubmitButton>
          <Link className="btn ghost" href="/leads">Cancel</Link>
        </div>
      </ActionForm>
    </Shell>
  );
}
