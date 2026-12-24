import { can } from "@/lib/permissions";
import Link from "next/link";
import { FileText, Plus } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { EmptyState, Field, PageHeader, Person } from "@/lib/ui";
import { fmtDate, todayStr } from "@/lib/tasks";
import { DOC_KINDS, DOC_PAGE_SIZE, DOC_STATUSES, DOC_STATUS_LABEL, DOC_VISIBILITIES, DOC_VISIBILITY_LABEL, docKindLabel, documentFilterWhere, documentReadWhere, documentStatus, fmtSize, parseDocFilters, visibilityLabel } from "@/lib/documents";
import { Pager, listHref, param } from "@/lib/list-ui";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Documents" };
type SP = Record<string, string | string[] | undefined>;

export default async function Documents(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const hr = can(user, "hr.documents.read_all");
  const today = todayStr();
  const f = parseDocFilters(Object.fromEntries(["q", "kind", "visibility", "status", "person", "page"].map((k) => [k, param(searchParams[k], 80)])), hr);
  // Read access is ANDed first, so no filter can widen what this person may see.
  const where = { AND: [documentReadWhere(user), documentFilterWhere(f, today)] };
  const [total, docs, people] = await Promise.all([
    db.employeeDocument.count({ where }),
    db.employeeDocument.findMany({
      where, orderBy: { createdAt: "desc" }, skip: (f.page - 1) * DOC_PAGE_SIZE, take: DOC_PAGE_SIZE,
      select: { id: true, kind: true, fileName: true, sizeBytes: true, note: true, visibility: true, expiresOn: true, createdAt: true, subject: { select: { displayName: true } } },
    }),
    hr ? db.user.findMany({ where: { status: "ACTIVE" }, orderBy: { displayName: "asc" }, select: { id: true, displayName: true } }) : Promise.resolve([]),
  ]);
  const keep = { q: f.q, kind: f.kind, visibility: f.visibility, status: f.status, person: f.person };
  const filtered = !!(f.q || f.kind || f.visibility || f.status || f.person);
  return (
    <Shell>
      <PageHeader title="Documents" description={hr ? "Restricted. Every open and download is recorded." : "Company documents and documents HR holds about you."}
        actions={hr && <Link className="btn" href="/documents/new"><Plus className="ic" aria-hidden="true" />Add document</Link>} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <form className="filters card" method="get" action="/documents">
        <Field id="q" label="Search"><input id="q" name="q" defaultValue={f.q} maxLength={60} placeholder="File, note or person" /></Field>
        <Field id="kind" label="Category"><select id="kind" name="kind" defaultValue={f.kind}><option value="">Any</option>{DOC_KINDS.map((k) => <option key={k} value={k}>{docKindLabel(k)}</option>)}</select></Field>
        <Field id="status" label="Status"><select id="status" name="status" defaultValue={f.status}><option value="">Any</option>{DOC_STATUSES.map((s) => <option key={s} value={s}>{DOC_STATUS_LABEL[s]}</option>)}</select></Field>
        {hr && <Field id="visibility" label="Visibility"><select id="visibility" name="visibility" defaultValue={f.visibility}><option value="">Any</option>{DOC_VISIBILITIES.map((v) => <option key={v} value={v}>{DOC_VISIBILITY_LABEL[v]}</option>)}</select></Field>}
        {hr && <Field id="person" label="Person"><select id="person" name="person" defaultValue={f.person}><option value="">Everyone</option>{people.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}</select></Field>}
        <div className="btn-row"><SubmitButton className="btn">Apply</SubmitButton>{filtered && <Link className="btn quiet" href="/documents">Clear</Link>}</div>
      </form>
      <div className="table-wrap">
        {docs.length === 0 ? (
          <EmptyState icon={FileText} title="No documents" action={!filtered && hr && <Link className="btn" href="/documents/new"><Plus className="ic" aria-hidden="true" />Add document</Link>}>{filtered ? "No document matches these filters." : hr ? "Add a document to start the register." : "Nothing has been shared with you yet."}</EmptyState>
        ) : (
          <div className="table-scroll">
            <table className="responsive">
              <thead><tr><th>Document</th><th>Person</th><th>Category</th><th>Status</th>{hr && <th>Visibility</th>}<th>Size</th><th>Added</th></tr></thead>
              <tbody>
                {docs.map((d) => {
                  const st = documentStatus(d.expiresOn ? d.expiresOn.toISOString().slice(0, 10) : null, today);
                  return (
                    <tr key={d.id}>
                      <td className="primary"><Link className="row-link" href={`/documents/${d.id}`}>{d.fileName}</Link>{d.note && <span className="sub-line">{d.note}</span>}</td>
                      <td data-label="Person"><Person name={d.subject.displayName} /></td>
                      <td data-label="Category">{docKindLabel(d.kind)}</td>
                      <td data-label="Status" className={st === "EXPIRED" ? "overdue" : undefined}>{DOC_STATUS_LABEL[st]}</td>
                      {hr && <td data-label="Visibility">{visibilityLabel(d.visibility)}</td>}
                      <td data-label="Size" className="num">{fmtSize(d.sizeBytes)}</td>
                      <td data-label="Added" className="num">{fmtDate(d.createdAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={f.page} total={total} pageSize={DOC_PAGE_SIZE} href={(p) => listHref("/documents", { ...keep, page: p > 1 ? p : null })} />
      </div>
    </Shell>
  );
}
