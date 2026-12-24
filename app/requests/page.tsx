import Link from "next/link";
import { FileCheck, Plus } from "lucide-react";
import { Shell } from "@/lib/shell";
import { canApproveRequests, REQUEST_STATUS_LABEL, REQUEST_TYPE_LABEL, requestsToDecideWhere, visibleRequestWhere } from "@/lib/approval-requests";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { listHref, pageParam, Pager, param, Segmented } from "@/lib/list-ui";
import { fmtDate } from "@/lib/tasks";
import { EmptyState, PageHeader } from "@/lib/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Requests" };
const PAGE_SIZE = 25;

export default async function Requests(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const approver = canApproveRequests(user), page = pageParam(searchParams.page), v = param(searchParams.view);
  const view = approver && (v === "decide" || v === "decided") ? v : "mine";
  const where = view === "decide" ? requestsToDecideWhere(user) : view === "mine" ? { requesterId: user.id } : { AND: [visibleRequestWhere(user), { requesterId: { not: user.id } }] };
  const [total, rows] = await Promise.all([
    db.approvalRequest.count({ where }),
    db.approvalRequest.findMany({ where, orderBy: { createdAt: view === "decide" ? "asc" : "desc" }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE, select: { id: true, type: true, title: true, status: true, createdAt: true, requester: { select: { displayName: true } } } }),
  ]);
  const add = <Link className="btn" href="/requests/new"><Plus className="ic" aria-hidden="true" />New request</Link>;
  return (
    <Shell>
      <PageHeader title="Requests" description="Ask a department head to approve something. Leave, expenses and purchases have their own pages." actions={add} />
      {approver && <Segmented label="Which requests" items={[
        { label: "My requests", href: "/requests", active: view === "mine" }, { label: "To decide", href: "/requests?view=decide", active: view === "decide" }, { label: "Where I am an approver", href: "/requests?view=decided", active: view === "decided" },
      ]} />}
      <div className="table-wrap">
        {rows.length === 0 ? <EmptyState icon={FileCheck} title={view === "decide" ? "Nothing is waiting for you" : "No requests yet"} action={view === "mine" && add}>Only the person who asks and the approvers they name can see a request.</EmptyState> : (
          <div className="table-scroll"><table className="responsive">
            <thead><tr><th>Request</th><th>Kind</th><th>Asked by</th><th>Status</th><th>Date</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id}>
                <td className="primary"><Link className="row-link" href={`/requests/${r.id}`}>{r.title}</Link></td>
                <td data-label="Kind">{REQUEST_TYPE_LABEL[r.type] ?? r.type}</td>
                <td data-label="Asked by">{r.requester.displayName}</td>
                <td data-label="Status"><span className={r.status === "APPROVED" ? "badge ok" : r.status === "REJECTED" ? "badge pr-urgent" : "badge off"}>{REQUEST_STATUS_LABEL[r.status]}</span></td>
                <td data-label="Date" className="num">{fmtDate(r.createdAt)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        <Pager page={page} total={total} pageSize={PAGE_SIZE} href={(p) => listHref("/requests", { view: view === "mine" ? null : view, page: p > 1 ? p : null })} />
      </div>
    </Shell>
  );
}
