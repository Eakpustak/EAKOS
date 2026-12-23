import { can } from "@/lib/permissions";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { Field, PageHeader } from "@/lib/ui";
import { DOC_KINDS, DOC_VISIBILITIES, DOC_VISIBILITY_HELP, DOC_VISIBILITY_LABEL, MAX_DOC_NOTE, docKindLabel } from "@/lib/documents";
import { uploadDocument } from "../actions";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Add document" };

type P = { error?: string; subjectId?: string; kind?: string; note?: string; clientToken?: string; visibility?: string; expiresOn?: string };

export default async function NewDocument(props: { searchParams: Promise<P> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  if (!can(user, "hr.documents.read_all")) redirect("/");
  const people = await db.user.findMany({ where: { status: "ACTIVE", id: { not: user.id } }, orderBy: { displayName: "asc" }, select: { id: true, displayName: true, email: true } });
  const v = searchParams;
  return (
    <Shell>
      <PageHeader title="Add document" crumbs={[{ label: "Employee documents", href: "/documents" }, { label: "Add document" }]}
        description="PDF, PNG or JPEG, up to 5 MB. Stored privately. You choose below who else can open it." />
      <Flash error={v.error} />
      <form action={uploadDocument} encType="multipart/form-data" className="panel form-narrow">
        <input type="hidden" name="clientToken" value={v.clientToken || randomUUID()} />
        <div className="form-grid">
          <Field id="subjectId" label="Person" required>
            <select id="subjectId" name="subjectId" required defaultValue={v.subjectId ?? ""}>
              <option value="" disabled>Choose a person…</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.displayName} ({p.email})</option>)}
            </select>
          </Field>
          <Field id="kind" label="Type" required>
            <select id="kind" name="kind" required defaultValue={v.kind ?? ""}>
              <option value="" disabled>Choose a type…</option>
              {DOC_KINDS.map((k) => <option key={k} value={k}>{docKindLabel(k)}</option>)}
            </select>
          </Field>
          <Field id="file" label="File" required hint="You will need to choose the file again if the form is returned with an error.">
            <input id="file" name="file" type="file" required accept="application/pdf,image/png,image/jpeg,.pdf,.png,.jpg,.jpeg" />
          </Field>
          <Field id="expiresOn" label="Expiry date" hint="Optional. Shown as valid, expiring soon (30 days) or expired.">
            <input id="expiresOn" name="expiresOn" type="date" min="1980-01-01" max="2100-12-31" defaultValue={v.expiresOn ?? ""} />
          </Field>
          <Field id="note" label="Note" hint={`Optional, up to ${MAX_DOC_NOTE} characters. Visible to the employee.`}>
            <input id="note" name="note" type="text" maxLength={MAX_DOC_NOTE} defaultValue={v.note ?? ""} />
          </Field>
        </div>
        <fieldset className="field" style={{ border: 0, padding: 0, margin: "1rem 0 0" }}>
          <legend style={{ fontWeight: 600, marginBottom: ".4rem" }}>Who can open it</legend>
          {DOC_VISIBILITIES.map((o) => (
            <label key={o} className="check items-start">
              <input type="radio" name="visibility" value={o} required defaultChecked={(v.visibility || "EMPLOYEE") === o} />
              <span><b>{DOC_VISIBILITY_LABEL[o]}</b><span className="hint mt-0">{DOC_VISIBILITY_HELP[o]}</span></span>
            </label>
          ))}
        </fieldset>
        <div className="btn-row">
          <SubmitButton >Add document</SubmitButton>
          <Link className="btn ghost" href="/documents">Cancel</Link>
        </div>
      </form>
    </Shell>
  );
}
