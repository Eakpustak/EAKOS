import Link from "next/link";
import { notFound } from "next/navigation";
import { Download, ExternalLink } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { ConfirmSubmit } from "@/lib/confirm";
import { Flash } from "@/lib/task-ui";
import { Field, PageHeader, Person } from "@/lib/ui";
import { fmtDate, todayStr } from "@/lib/tasks";
import {
  DOC_KINDS, DOC_STATUS_LABEL, DOC_VISIBILITIES, DOC_VISIBILITY_HELP, DOC_VISIBILITY_LABEL, MAX_DOC_NOTE, canManageDocuments, canReadDocument,
  docKindLabel, documentStatus, fmtSize, visibilityLabel,
} from "@/lib/documents";
import { deleteDocument, updateDocument } from "../actions";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";

export default async function DocumentPage(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; ok?: string }> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const user = await requireUser();
  const d = await db.employeeDocument.findUnique({ where: { id: params.id }, include: { subject: { select: { displayName: true } }, uploadedBy: { select: { displayName: true } } } });
  // A missing document and a forbidden one look the same.
  if (!d || !canReadDocument(user, d)) notFound();
  const manage = canManageDocuments(user, d.subjectId);
  const exp = d.expiresOn ? d.expiresOn.toISOString().slice(0, 10) : null;
  const st = documentStatus(exp, todayStr());
  const isImage = d.mimeType === "image/png" || d.mimeType === "image/jpeg";
  const src = `/api/documents/${d.id}`;

  return (
    <Shell>
      <PageHeader title={d.fileName} crumbs={[{ label: "Documents", href: "/documents" }, { label: d.fileName }]} actions={<a className="btn" href={src} download><Download className="ic" aria-hidden="true" />Download</a>} />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      <div className="dash-cols">
        <section className="panel" aria-labelledby="doc-meta">
          <h2 id="doc-meta" style={{ margin: "0 0 .75rem" }}>Details</h2>
          <dl className="props">
            <div><dt>Person</dt><dd><Person name={d.subject.displayName} /></dd></div>
            <div><dt>Category</dt><dd>{docKindLabel(d.kind)}</dd></div>
            <div><dt>Visibility</dt><dd>{visibilityLabel(d.visibility)}<span className="hint">{DOC_VISIBILITY_HELP[d.visibility]}</span></dd></div>
            <div><dt>Status</dt><dd>{DOC_STATUS_LABEL[st]}{exp ? ` · ${st === "EXPIRED" ? "expired" : "expires"} ${fmtDate(d.expiresOn)}` : ""}</dd></div>
            <div><dt>File</dt><dd>{d.mimeType} · {fmtSize(d.sizeBytes)}</dd></div>
            <div><dt>Uploaded</dt><dd>{fmtDate(d.createdAt)} by {d.uploadedBy.displayName}</dd></div>
            {d.note && <div><dt>Note</dt><dd>{d.note}</dd></div>}
          </dl>
        </section>
        <section className="panel" aria-labelledby="doc-prev">
          <h2 id="doc-prev" style={{ margin: "0 0 .75rem" }}>Preview</h2>
          {isImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`${src}?inline=1`} alt={`Preview of ${d.fileName}`} style={{ maxWidth: "100%", height: "auto", border: "1px solid var(--border)", borderRadius: "var(--radius)" }} />
          ) : (
            <>
              <p className="muted">PDFs open in a new tab. The preview is recorded like a download.</p>
              <a className="btn" href={`${src}?inline=1`} target="_blank" rel="noopener noreferrer"><ExternalLink className="ic" aria-hidden="true" />Open preview</a>
            </>
          )}
        </section>
      </div>

      {manage && (
        <>
          <form action={updateDocument} className="panel form-narrow" style={{ marginTop: "1.5rem" }}>
            <input type="hidden" name="id" value={d.id} />
            <h2 style={{ margin: "0 0 .75rem" }}>Edit details</h2>
            <p className="muted" style={{ marginTop: 0 }}>The file itself cannot be replaced. Add a new document and remove this one instead.</p>
            <div className="form-grid">
              <Field id="e-kind" label="Category" required><select id="e-kind" name="kind" defaultValue={d.kind}>{DOC_KINDS.map((k) => <option key={k} value={k}>{docKindLabel(k)}</option>)}</select></Field>
              <Field id="e-exp" label="Expiry date" hint="Leave empty if it does not expire."><input id="e-exp" name="expiresOn" type="date" min="1980-01-01" max="2100-12-31" defaultValue={exp ?? ""} /></Field>
              <Field id="e-note" label="Note" hint={`Up to ${MAX_DOC_NOTE} characters.`}><input id="e-note" name="note" maxLength={MAX_DOC_NOTE} defaultValue={d.note ?? ""} /></Field>
            </div>
            <fieldset className="field" style={{ border: 0, padding: 0, margin: "1rem 0 0" }}>
              <legend style={{ fontWeight: 600, marginBottom: ".4rem" }}>Who can open it</legend>
              {DOC_VISIBILITIES.map((o) => (
                <label key={o} className="check" style={{ alignItems: "flex-start" }}>
                  <input type="radio" name="visibility" value={o} required defaultChecked={d.visibility === o} />
                  <span><b>{DOC_VISIBILITY_LABEL[o]}</b><span className="hint" style={{ marginTop: 0 }}>{DOC_VISIBILITY_HELP[o]}</span></span>
                </label>
              ))}
            </fieldset>
            <div className="btn-row"><SubmitButton>Save changes</SubmitButton><Link className="btn ghost" href="/documents">Back</Link></div>
          </form>
          <form action={deleteDocument} className="panel form-narrow" style={{ marginTop: "1.5rem" }}>
            <input type="hidden" name="id" value={d.id} />
            <h2 style={{ margin: "0 0 .5rem" }}>Remove this document</h2>
            <p className="muted">The file is deleted and cannot be recovered. The removal is recorded without the file name.</p>
            <ConfirmSubmit danger label="Remove" title="Remove this document?" message="The file is deleted and cannot be recovered. The removal is recorded without the file name." confirmLabel="Remove document" />
          </form>
        </>
      )}
    </Shell>
  );
}
