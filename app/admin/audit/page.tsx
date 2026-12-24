import Link from "next/link";
import { ScrollText } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { EmptyState, Field, PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { fmtDateTime } from "@/lib/tasks";
import { Pager, listHref, param } from "@/lib/list-ui";
import {
  CATEGORY_LABEL, OUTCOMES, PAGE_SIZE, actionLabel, auditWhere, isFiltered, metadataFields, outcomeLabel, parseAuditFilters, resourceHref,
} from "@/lib/audit-log";

export const dynamic = "force-dynamic";
export const metadata = { title: "Audit log" };
const TZ = process.env.APP_TZ || "Asia/Kolkata";
type SP = Record<string, string | string[] | undefined>;

export default async function AuditLog(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  await requireAdmin();
  const f = parseAuditFilters({ category: param(searchParams.category, 30), outcome: param(searchParams.outcome, 10), actor: param(searchParams.actor, 64), from: param(searchParams.from, 10), to: param(searchParams.to, 10), page: param(searchParams.page, 6) });
  const where = auditWhere(f, TZ);
  const [total, rows, people] = await Promise.all([
    db.auditEvent.count({ where }),
    db.auditEvent.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (f.page - 1) * PAGE_SIZE, take: PAGE_SIZE, select: { id: true, actorUserId: true, action: true, resourceType: true, resourceId: true, outcome: true, metadata: true, createdAt: true } }),
    db.user.findMany({ orderBy: { displayName: "asc" }, take: 500, select: { id: true, displayName: true } }),
  ]);
  const names = new Map<string, string>(people.map((p): [string, string] => [p.id, p.displayName]));
  const keep = { category: f.category, outcome: f.outcome, actor: f.actor, from: f.from, to: f.to };
  return (
    <Shell>
      <PageHeader title="Audit log" crumbs={[{ label: "Administration" }, { label: "Audit log" }]}
        description="Who did what, and when. Read-only. It lists field names that changed, never the values, and only what the application records today." />
      <form method="get" action="/admin/audit" className="filters card" aria-label="Filter the audit log">
        <Field id="category" label="Area"><select id="category" name="category" defaultValue={f.category}><option value="">All areas</option>{Object.entries(CATEGORY_LABEL).sort((a, b) => a[1].localeCompare(b[1])).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field id="outcome" label="Result"><select id="outcome" name="outcome" defaultValue={f.outcome}><option value="">Any</option>{OUTCOMES.map((o) => <option key={o} value={o}>{outcomeLabel(o)}</option>)}</select></Field>
        <Field id="actor" label="Person"><select id="actor" name="actor" defaultValue={f.actor}><option value="">Anyone</option>{people.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}</select></Field>
        <Field id="from" label="From"><input id="from" name="from" type="date" defaultValue={f.from} /></Field>
        <Field id="to" label="To"><input id="to" name="to" type="date" defaultValue={f.to} /></Field>
        <div className="btn-row"><SubmitButton className="btn">Apply</SubmitButton>{isFiltered(f) && <Link className="btn quiet" href="/admin/audit">Clear</Link>}</div>
      </form>
      <div className="table-wrap">
        {rows.length === 0 ? (
          <EmptyState icon={ScrollText} title="No activity found">{isFiltered(f) ? "Nothing matches these filters." : "Nothing has been recorded yet."}</EmptyState>
        ) : (
          <div className="table-scroll">
            <table className="responsive">
              <thead><tr><th>When</th><th>Person</th><th>Action</th><th>Record</th><th>Result</th></tr></thead>
              <tbody>
                {rows.map((e) => {
                  const to = resourceHref(e.resourceType, e.resourceId);
                  const fields = metadataFields(e.metadata);
                  return (
                    <tr key={e.id}>
                      <td data-label="When" className="num"><time dateTime={e.createdAt.toISOString()}>{fmtDateTime(e.createdAt)}</time></td>
                      <td data-label="Person">{e.actorUserId ? names.get(e.actorUserId) ?? "Removed user" : "System"}</td>
                      <td data-label="Action" className="primary">{actionLabel(e.action)}{fields.length > 0 && <span className="sub-line">Fields: {fields.join(", ")}</span>}</td>
                      <td data-label="Record">{to ? <Link className="row-link" href={to}>Open {e.resourceType.replace(/[_-]/g, " ")}</Link> : <span className="muted">{e.resourceType.replace(/[_-]/g, " ")}</span>}</td>
                      <td data-label="Result" className={e.outcome === "success" ? undefined : "overdue"}>{outcomeLabel(e.outcome)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <Pager page={f.page} total={total} pageSize={PAGE_SIZE} href={(p) => listHref("/admin/audit", { ...keep, page: p > 1 ? p : null })} />
    </Shell>
  );
}
