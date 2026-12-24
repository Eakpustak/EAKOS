import Link from "next/link";
import { can } from "@/lib/permissions";
import { redirect } from "next/navigation";
import { Plus, RefreshCw } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { EmptyState, PageHeader } from "@/lib/ui";
import { attentionCount, cycleLabel, daysUntil, formatMoney, renewalState } from "@/lib/renewals";
import { fmtDate, todayStr } from "@/lib/tasks";
import { Segmented, listHref, param } from "@/lib/list-ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Renewals" };
type SP = Record<string, string | string[] | undefined>;
const iso = (d: Date) => d.toISOString().slice(0, 10);

export default async function Renewals(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  if (!can(user, "operations.renewals.read")) redirect("/");
  const view = param(searchParams.view) === "cancelled" ? "cancelled" : "active";
  const today = todayStr();
  const all = await db.renewal.findMany({
    orderBy: [{ renewalDate: "asc" }, { name: "asc" }], take: 500,
    select: { id: true, name: true, category: true, amountMinor: true, currency: true, cycle: true, renewalDate: true, reminderDays: true, status: true, vendor: { select: { name: true } } },
  });
  const active = all.filter((r) => r.status === "ACTIVE");
  const attention = attentionCount(active.map((r) => ({ status: r.status, renewalDate: iso(r.renewalDate), reminderDays: r.reminderDays })), today);
  const rows = all.filter((r) => (view === "active" ? r.status === "ACTIVE" : r.status === "CANCELLED"));
  return (
    <Shell>
      <PageHeader title="Renewals" description="Subscriptions, domains and hosting. There is no scheduler, so nothing is sent: overdue and due-soon items are flagged here and in the sidebar. Never store logins or licence keys."
        actions={can(user, "operations.renewals.manage") && <Link className="btn" href="/renewals/new"><Plus className="ic" aria-hidden="true" />Add renewal</Link>} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <Segmented label="Renewal status" items={[
        { label: "Active", href: listHref("/renewals", {}), active: view === "active", count: active.length },
        { label: "Cancelled", href: listHref("/renewals", { view: "cancelled" }), active: view === "cancelled" },
      ]} />
      {view === "active" && attention > 0 && <p className="muted mt-3">{attention} need{attention === 1 ? "s" : ""} attention (overdue or inside the reminder window).</p>}
      <div className="table-wrap" style={{ marginTop: ".9rem" }}>
        {rows.length === 0 ? (
          <EmptyState icon={RefreshCw} title={view === "active" ? "No active renewals" : "No cancelled renewals"} action={view === "active" && can(user, "operations.renewals.manage") && <Link className="btn" href="/renewals/new"><Plus className="ic" aria-hidden="true" />Add renewal</Link>}>{view === "active" ? "Add the subscriptions, domains and hosting you pay for." : "Cancelled renewals appear here."}</EmptyState>
        ) : (
          <div className="table-scroll">
            <table className="responsive">
              <thead><tr><th>Name</th><th>Category</th><th>Cost</th><th>Next renewal</th><th>State</th></tr></thead>
              <tbody>
                {rows.map((r) => {
                  const cur = iso(r.renewalDate);
                  const st = renewalState({ status: r.status, renewalDate: cur, reminderDays: r.reminderDays }, today);
                  const d = daysUntil(cur, today);
                  return (
                    <tr key={r.id}>
                      <td className="primary"><Link className="row-link" href={`/renewals/${r.id}`}>{r.name}</Link>{r.vendor && <span className="sub-line">{r.vendor.name}</span>}</td>
                      <td data-label="Category">{r.category}</td>
                      <td data-label="Cost" className="num">{formatMoney(r.amountMinor, r.currency)} · {cycleLabel(r.cycle)}</td>
                      <td data-label="Next renewal" className={`num${st === "overdue" ? " overdue" : ""}`}>{fmtDate(r.renewalDate)}</td>
                      <td data-label="State">
                        {st === "overdue" && <span className="badge pr-urgent">Overdue by {-d} day{-d === 1 ? "" : "s"}</span>}
                        {st === "due-soon" && <span className="badge pr-high">{d === 0 ? "Due today" : `Due in ${d} day${d === 1 ? "" : "s"}`}</span>}
                        {st === "scheduled" && <span className="badge ok">Scheduled</span>}
                        {st === "cancelled" && <span className="badge off">Cancelled</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Shell>
  );
}
