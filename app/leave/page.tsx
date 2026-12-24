import { can } from "@/lib/permissions";
import Link from "next/link";
import { Plus, Scale, Settings2 } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { PageHeader } from "@/lib/ui";
import { visibleLeaveWhere } from "@/lib/leave";
import { leaveReviewWhere } from "@/lib/dashboard";
import { LeaveTable } from "@/lib/leave-ui";
import { Pager, Segmented, listHref, pageParam, param } from "@/lib/list-ui";
import { balancesForUser } from "@/lib/leave-balance-server";
import { BalanceList } from "@/lib/leave-balance-ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Leave" };
const PAGE_SIZE = 25;
type SP = Record<string, string | string[] | undefined>;

export default async function Leave(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const isHead = user.memberships.some((m) => m.type === "HEAD");
  const hr = can(user, "hr.leave.read_all");
  const views: [string, string][] = [["mine", "My leave"], ...(isHead ? [["review", "To decide"] as [string, string]] : []), ...(hr ? [["all", "Everyone"] as [string, string]] : [])];
  const view = views.some(([k]) => k === param(searchParams.view)) ? param(searchParams.view) : "mine";
  const page = pageParam(searchParams.page);

  // Every view is intersected with what this person may read, so a hand-typed ?view= cannot widen access.
  const viewWhere: Prisma.LeaveRequestWhereInput = view === "review" ? leaveReviewWhere(user) : view === "all" ? {} : { requesterId: user.id };
  const where: Prisma.LeaveRequestWhereInput = { AND: [visibleLeaveWhere(user), viewWhere] };
  const year = new Date().getUTCFullYear();
  const [total, rows, toDecide, balances] = await Promise.all([
    db.leaveRequest.count({ where }),
    db.leaveRequest.findMany({
      where, orderBy: [{ startDate: "desc" }, { createdAt: "desc" }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
      select: { id: true, leaveType: true, startDate: true, endDate: true, status: true, requester: { select: { displayName: true } } },
    }),
    isHead ? db.leaveRequest.count({ where: leaveReviewWhere(user) }) : Promise.resolve(0),
    view === "mine" ? balancesForUser(user.id, year) : Promise.resolve([]),
  ]);

  return (
    <Shell>
      <PageHeader title="Leave" description="Request leave and follow its decision. Your department head decides; the Management head decides for heads."
        actions={<>
          {can(user, "hr.leave_balances.manage") && <Link className="btn ghost" href="/leave/balances"><Scale className="ic" aria-hidden="true" />Balances</Link>}
          {can(user, "hr.leave_types.manage") && <Link className="btn ghost" href="/leave/types"><Settings2 className="ic" aria-hidden="true" />Leave types</Link>}
          <Link className="btn" href="/leave/new"><Plus className="ic" aria-hidden="true" />Request leave</Link>
        </>} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <Segmented label="Leave view" items={views.map(([k, l]) => ({ label: l, href: listHref("/leave", { view: k }), active: k === view, count: k === "review" ? toDecide : undefined }))} />
      {balances.length > 0 && <div className="mb-4"><BalanceList balances={balances} year={year} title="My leave balance" /></div>}
      <LeaveTable rows={rows} emptyAction={view === "mine" && <Link className="btn" href="/leave/new"><Plus className="ic" aria-hidden="true" />Request leave</Link>} showPerson={view !== "mine"} empty={view === "review" ? "Nothing is waiting for your decision." : view === "all" ? "No leave has been requested." : "You have not requested any leave."} />
      <Pager page={page} total={total} pageSize={PAGE_SIZE} href={(p) => listHref("/leave", { view, page: p > 1 ? p : null })} />
    </Shell>
  );
}
