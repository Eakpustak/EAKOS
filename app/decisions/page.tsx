import Link from "next/link";
import { Gavel, Plus } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { decisionPlaceLabel, visibleDecisionWhere } from "@/lib/decisions";
import { listHref, pageParam, Pager, param } from "@/lib/list-ui";
import { decisionPlaces } from "@/lib/services/decisions";
import { SubmitButton } from "@/lib/submit-button";
import { fmtDate } from "@/lib/tasks";
import { EmptyState, Field, PageHeader } from "@/lib/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Decisions" };
const PAGE_SIZE = 25;

export default async function Decisions(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const q = param(searchParams.q, 80), all = param(searchParams.show) === "all", page = pageParam(searchParams.page);
  const where: Prisma.DecisionWhereInput = { AND: [
    visibleDecisionWhere(user),
    ...(all ? [] : [{ replacedBy: { is: null } }]),
    ...(q ? [{ OR: [{ title: { contains: q, mode: "insensitive" as const } }, { decision: { contains: q, mode: "insensitive" as const } }] }] : []),
  ] };
  const [total, rows, places] = await Promise.all([
    db.decision.count({ where }),
    db.decision.findMany({
      where, orderBy: [{ decidedOn: "desc" }, { createdAt: "desc" }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
      include: { department: { select: { name: true } }, project: { select: { name: true } }, decidedBy: { select: { displayName: true } }, replacedBy: { select: { id: true } } },
    }),
    decisionPlaces(user),
  ]);
  const record = places.length > 0 && <Link className="btn" href="/decisions/new"><Plus className="ic" aria-hidden="true" />Record a decision</Link>;
  return (
    <Shell>
      <PageHeader title="Decisions" description="What was decided, by whom and why. Decisions are never edited: a later one replaces an earlier one." actions={record} />
      <form className="filters card" method="get" action="/decisions">
        <Field id="q" label="Search"><input id="q" name="q" defaultValue={q} maxLength={80} placeholder="Title or decision" /></Field>
        <Field id="show" label="Show"><select id="show" name="show" defaultValue={all ? "all" : ""}><option value="">Current decisions</option><option value="all">Also replaced ones</option></select></Field>
        <div className="btn-row"><SubmitButton className="btn">Apply</SubmitButton><Link className="btn quiet" href="/decisions">Clear</Link></div>
      </form>
      <div className="table-wrap">
        {rows.length === 0 ? <EmptyState icon={Gavel} title="No decisions found" action={!q && record}>{q ? "No decision matches this search." : "Decisions for the company, your departments and your projects appear here."}</EmptyState> : (
          <div className="table-scroll"><table className="responsive">
            <thead><tr><th>Decision</th><th>For</th><th>Decided by</th><th>Date</th></tr></thead>
            <tbody>{rows.map((d) => (
              <tr key={d.id}>
                <td className="primary"><Link className="row-link" href={`/decisions/${d.id}`}>{d.title}</Link>{d.replacedBy && <> <span className="badge off">Replaced</span></>}</td>
                <td data-label="For">{decisionPlaceLabel(d)}</td>
                <td data-label="Decided by">{d.decidedBy.displayName}</td>
                <td data-label="Date" className="num">{fmtDate(d.decidedOn)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        <Pager page={page} total={total} pageSize={PAGE_SIZE} href={(p) => listHref("/decisions", { q, show: all ? "all" : null, page: p > 1 ? p : null })} />
      </div>
    </Shell>
  );
}
