import Link from "next/link";
import { Plus } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { Field, PageHeader } from "@/lib/ui";
import { HANDOVER_STATUSES, HANDOVER_STATUS_LABEL, ackCutoff, visibleHandoverWhere } from "@/lib/handovers";
import { HandoverTable } from "@/lib/handover-ui";
import { Pager, Segmented, listHref, pageParam, param } from "@/lib/list-ui";
import { SubmitButton } from "@/lib/submit-button";
import { loadSla } from "@/lib/sla-server";

export const dynamic = "force-dynamic";
const PAGE_SIZE = 25;
type SP = Record<string, string | string[] | undefined>;

export default async function Handovers({ searchParams }: { searchParams: SP }) {
  const user = await requireUser();
  const isHead = user.memberships.some((m) => m.type === "HEAD");
  const scopes: [string, string][] = [["inbox", "Sent to me"], ["sent", "Sent by me"], ...(isHead ? [["oversight", "My departments"] as [string, string]] : [])];
  const scope = scopes.some(([k]) => k === param(searchParams.scope)) ? param(searchParams.scope) : "inbox";
  const status = (HANDOVER_STATUSES as readonly string[]).includes(param(searchParams.status)) ? param(searchParams.status) : "";
  const page = pageParam(searchParams.page);
  const heads = user.memberships.filter((m) => m.type === "HEAD").map((m) => m.departmentId);

  const scopeWhere: Prisma.HandoverWhereInput =
    scope === "sent" ? { senderId: user.id }
    : scope === "oversight" ? { OR: [{ fromDepartmentId: { in: heads } }, { toDepartmentId: { in: heads } }] }
    : { receiverId: user.id };
  const where: Prisma.HandoverWhereInput = { AND: [visibleHandoverWhere(user), scopeWhere, ...(status ? [{ status: status as (typeof HANDOVER_STATUSES)[number] }] : [])] };

  const base = { AND: [visibleHandoverWhere(user), scopeWhere] };
  const { ackHours } = (await loadSla()).values;
  const [total, rows, awaiting, notAck, active, done] = await Promise.all([
    db.handover.count({ where }),
    db.handover.findMany({
      where, orderBy: { sentAt: "desc" }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
      select: {
        id: true, title: true, status: true, dueAt: true, sentAt: true,
        fromDepartment: { select: { name: true } }, toDepartment: { select: { name: true } },
        sender: { select: { displayName: true } }, receiver: { select: { displayName: true } },
      },
    }),
    db.handover.count({ where: { AND: [base, { status: { in: ["PENDING", "CLARIFICATION_REQUESTED"] } }] } }),
    db.handover.count({ where: { AND: [base, { status: "PENDING", sentAt: { lt: ackCutoff(new Date(), ackHours) } }] } }),
    db.handover.count({ where: { AND: [base, { status: "ACCEPTED" }] } }),
    db.handover.count({ where: { AND: [base, { status: "COMPLETED" }] } }),
  ]);
  const href = (p: number) => listHref("/handovers", { scope, status, page: p > 1 ? p : null });

  return (
    <Shell>
      <PageHeader title="Handovers" description="Work passed between departments. Only the named receiver can accept, ask for clarification or reject."
        actions={<Link className="btn" href="/handovers/new"><Plus className="ic" aria-hidden="true" />New handover</Link>} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <div className="stats">
        <div className="stat"><span className="stat-top">Awaiting response</span><span className="stat-num">{awaiting}</span></div>
        <div className={`stat${notAck > 0 ? " bad" : ""}`}><span className="stat-top">Not acknowledged</span><span className="stat-num">{notAck}</span></div>
        <div className="stat"><span className="stat-top">Accepted, in progress</span><span className="stat-num">{active}</span></div>
        <div className="stat"><span className="stat-top">Completed</span><span className="stat-num">{done}</span></div>
      </div>
      <Segmented label="Handover scope" items={scopes.map(([k, l]) => ({ label: l, href: listHref("/handovers", { scope: k }), active: k === scope }))} />
      <form className="filters card" method="get" action="/handovers">
        <input type="hidden" name="scope" value={scope} />
        <Field id="status" label="Status">
          <select id="status" name="status" defaultValue={status}><option value="">Any</option>{HANDOVER_STATUSES.map((s) => <option key={s} value={s}>{HANDOVER_STATUS_LABEL[s]}</option>)}</select>
        </Field>
        <div className="btn-row"><SubmitButton className="btn">Apply</SubmitButton><Link className="btn quiet" href={listHref("/handovers", { scope })}>Clear</Link></div>
      </form>
      <HandoverTable rows={rows} ackHours={ackHours} empty={status ? "No handovers match this status." : "No handovers here yet."}>
        <Pager page={page} total={total} pageSize={PAGE_SIZE} href={href} />
      </HandoverTable>
    </Shell>
  );
}
