import Link from "next/link";
import { redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { db } from "@/lib/db";
import { Alert, PageHeader, Person } from "@/lib/ui";
import { Flash } from "@/lib/task-ui";
import { Pager, Segmented, listHref, pageParam, param } from "@/lib/list-ui";
import { balancesForUsers } from "@/lib/leave-balance-server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Leave balances" };
const PAGE_SIZE = 25;
type SP = Record<string, string | string[] | undefined>;

/** HR head: every active person's balance of every active type, for one year. */
export default async function LeaveBalances(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  if (!can(user, "hr.leave_balances.manage")) redirect("/leave");
  const now = new Date().getUTCFullYear();
  const years = [now - 1, now, now + 1];
  const year = years.includes(Number(param(searchParams.year))) ? Number(param(searchParams.year)) : now;
  const page = pageParam(searchParams.page);
  const where = { status: "ACTIVE" as const };
  const [total, people] = await Promise.all([
    db.user.count({ where }),
    db.user.findMany({ where, orderBy: { displayName: "asc" }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE, select: { id: true, displayName: true, designation: true } }),
  ]);
  const { policies, byUser } = await balancesForUsers(people.map((p) => p.id), year);

  return (
    <Shell>
      <PageHeader title="Leave balances" crumbs={[{ label: "Leave", href: "/leave" }, { label: "Balances" }]}
        description="Days left per person and leave type. Pending requests already hold their days. Open a person to adjust their balance with a reason." />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <Segmented label="Year" items={years.map((y) => ({ label: String(y), href: listHref("/leave/balances", { year: y === now ? null : y }), active: y === year }))} />
      {policies.length === 0 ? (
        <Alert kind="info">No leave type with a quota is set up yet. {can(user, "hr.leave_types.manage") ? <Link href="/leave/types">Add leave types</Link> : "An Administrator or the HR head can add them."}</Alert>
      ) : (
        <div className="table-wrap">
          <div className="table-scroll">
            <table className="responsive">
              <thead><tr><th>Person</th>{policies.map((p) => <th key={p.id}>{p.name}</th>)}</tr></thead>
              <tbody>
                {people.map((p) => (
                  <tr key={p.id}>
                    <td className="primary"><Link className="row-link" href={`/leave/balances/${encodeURIComponent(p.id)}?year=${year}`}><Person name={p.displayName} sub={p.designation ?? undefined} /></Link></td>
                    {(byUser.get(p.id) ?? []).map((b) => (
                      <td key={b.policyId} data-label={b.name} className="num">
                        {b.available === null ? <span className="muted">{b.used + b.pending} used</span> : <><b className={b.available < 0 ? "overdue" : undefined}>{b.available}</b><span className="muted"> / {b.entitled}</span></>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <Pager page={page} total={total} pageSize={PAGE_SIZE} href={(p) => listHref("/leave/balances", { year: year === now ? null : year, page: p > 1 ? p : null })} />
    </Shell>
  );
}
