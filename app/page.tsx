import Link from "next/link";
import { ChevronLeft, ChevronRight, FileText, Plus } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { EmptyState, PageHeader, Person } from "@/lib/ui";
import { fmtDate, todayStr } from "@/lib/tasks";
import {
  DOC_KINDS, DOC_PAGE_SIZE, DOC_STATUSES, DOC_STATUS_LABEL, DOC_VISIBILITIES, DOC_VISIBILITY_LABEL, docKindLabel, documentFilterWhere, documentReadWhere,
  documentStatus, fmtSize, isDocHrHead, parseDocFilters, visibilityLabel,
} from "@/lib/documents";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";

type SP = { q?: string; kind?: string; visibility?: string; status?: string; person?: string; page?: string; error?: string; ok?: string };

export default async function Documents({ searchParams }: { searchParams: SP }) {
  const user = await requireUser();
  const hr = isDocHrHead(user);
  const today = todayStr();
  const f = parseDocFilters(searchParams, hr);
  // Access first, in the query: filters can only narrow what this person may already read.
  const where = { AND: [documentReadWhere(user), documentFilterWhere(f, today)] };
  const [docs, total, people] = await Promise.all([
    db.employeeDocument.findMany({
      where, orderBy: { createdAt: "desc" }, skip: (f.page - 1) * DOC_PAGE_SIZE, take: DOC_PAGE_SIZE,
      select: { id: true, kind: true, fileName: true, sizeBytes: true, note: true, createdAt: true, expiresOn: true, visibility: true, subjectId: true, subject: { select: { displayName: true } } },
    }),
    db.employeeDocument.count({ where }),
    hr ? db.user.findMany({ where: { status: "ACTIVE" }, orderBy: { displayName: "asc" }, select: { id: true, displayName: true } }) : Promise.resolve([] as { id: string; displayName: string }[]),
  ]);
  const pages = Math.max(1, Math.ceil(total / DOC_PAGE_SIZE));
  const filtered = !!(f.q || f.kind || f.visibility || f.status || f.person);
  const qs = (page: number) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries({ q: f.q, kind: f.kind, visibility: f.visibility, status: f.status, person: f.person, page: page > 1 ? String(page) : "" })) if (v) u.set(k, v);
    const s = u.toString();
    return s ? `/documents?${s}` : "/documents";
  };

  return (
    <Shell>
      <PageHeader
        title={hr ? "Employee documents" : "Documents"}
        description={hr ? "Restricted. Each document says who can open it; every open, download and change is recorded." : "Documents you are allowed to open: those about you that HR shared with you, and company-wide ones."}
        actions={hr && <Link className="btn" href="/documents/new"><Plus className="ic" aria-hidden="true" />Add document</Link>}
      />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      <form method="get" action="/documents" className="panel filters" aria-label="Search documents">
        <div className="field"><label htmlFor="q">Search</label><input id="q" name="q" type="search" maxLength={60} defaultValue={f.q} placeholder="File name, note or person" /></div>
        <div className="field"><label htmlFor="kind">Category</label>
          <select id="kind" name="kind" defaultValue={f.kind}><option value="">All</option>{DOC_KINDS.map((k) => <option key={k} value={k}>{docKindLabel(k)}</option>)}</select></div>
        <div className="field"><label htmlFor="status">Status</label>
          <select id="status" name="status" defaultValue={f.status}><option value="">Any</option>{DOC_STATUSES.map((s) => <option key={s} value={s}>{DOC_STATUS_LABEL[s]}</option>)}</select></div>
        {hr && (
          <>
            <div className="field"><label htmlFor="visibility">Visibility</label>
              <select id="visibility" name="visibility" defaultValue={f.visibility}><option value="">Any</option>{DOC_VISIBILITIES.map((v) => <option key={v} value={v}>{DOC_VISIBILITY_LABEL[v]}</option>)}</select></div>
            <div className="field"><label htmlFor="person">Person</label>
              <select id="person" name="person" defaultValue={f.person}><option value="">Everyone</option>{people.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}</select></div>
          </>
        )}
        <div className="btn-row"><SubmitButton className="quiet">Apply</SubmitButton>{filtered && <Link className="btn ghost" href="/documents">Clear</Link>}</div>
      </form>
      {docs.length === 0 ? (
        <div className="table-wrap"><EmptyState icon={FileText} title={filtered ? "No documents match" : "No documents"}>{filtered ? "Try a different search or filter." : hr ? "Add a document to start the register." : "Nothing has been shared with you yet."}</EmptyState></div>
      ) : (
        <div className="table-wrap"><div className="table-scroll">
          <table className="responsive">
            <thead><tr><th>Document</th><th>Person</th><th>Category</th><th>Status</th><th>Visibility</th><th>Size</th><th>Added</th></tr></thead>
            <tbody>
              {docs.map((d) => {
                const exp = d.expiresOn ? d.expiresOn.toISOString().slice(0, 10) : null;
                const st = documentStatus(exp, today);
                return (
                  <tr key={d.id}>
                    <td className="primary"><Link className="row-link" href={`/documents/${d.id}`}>{d.fileName}</Link>{d.note && <div className="muted">{d.note}</div>}</td>
                    <td data-label="Person"><Person name={d.subject.displayName} /></td>
                    <td data-label="Category">{docKindLabel(d.kind)}</td>
                    <td data-label="Status"><span className={`badge${st === "EXPIRED" ? " ho-rejected" : st === "EXPIRING" ? " ho-pending" : " plain"}`}>{DOC_STATUS_LABEL[st]}</span>{exp && <span className="sub-line muted">{st === "EXPIRED" ? "Expired" : "Expires"} {fmtDate(d.expiresOn)}</span>}</td>
                    <td data-label="Visibility">{visibilityLabel(d.visibility)}</td>
                    <td data-label="Size" className="num">{fmtSize(d.sizeBytes)}</td>
                    <td data-label="Added" className="num">{fmtDate(d.createdAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div></div>
      )}
      {pages > 1 && (
        <nav aria-label="Pages" className="btn-row" style={{ marginTop: "1rem" }}>
          {f.page > 1 && <Link className="btn ghost" href={qs(f.page - 1)}><ChevronLeft className="ic" aria-hidden="true" />Previous</Link>}
          <span className="muted">Page {f.page} of {pages}</span>
          {f.page < pages && <Link className="btn ghost" href={qs(f.page + 1)}>Next<ChevronRight className="ic" aria-hidden="true" /></Link>}
        </nav>
      )}
    </Shell>
  );
}
