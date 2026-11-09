import Link from "next/link";
import { redirect } from "next/navigation";
import { Activity } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { EmptyState, PageHeader } from "@/lib/ui";
import { fmtDateTime } from "@/lib/tasks";
import { MonitorStatusBadge, pingLabel } from "@/lib/monitoring-ui";
import { canViewMonitoring } from "@/lib/monitoring";
import { param } from "@/lib/list-ui";
import { visibleProjectWhere } from "@/lib/projects";

export const dynamic = "force-dynamic";
export const metadata = { title: "Monitoring" };
type SP = Record<string, string | string[] | undefined>;

export default async function Monitoring({ searchParams }: { searchParams: SP }) {
  const user = await requireUser();
  if (!canViewMonitoring(user)) redirect("/");
  const monitors = await db.monitor.findMany({
    orderBy: [{ name: "asc" }], take: 500,
    select: { id: true, name: true, url: true, status: true, lastStatusChangeAt: true, lastEventAt: true, lastPingMs: true, projectId: true, asset: { select: { name: true } } },
  });
  // A project's name is shown only to people who may open that project.
  const pids = monitors.map((m) => m.projectId).filter((x): x is string => !!x);
  const visible = pids.length ? await db.project.findMany({ where: { AND: [visibleProjectWhere(user), { id: { in: pids } }] }, select: { id: true, name: true } }) : [];
  const projectName = new Map(visible.map((p) => [p.id, p.name]));
  const count = (s: string) => monitors.filter((m) => m.status === s).length;
  // Down first, then unknown, then maintenance, then up, so a problem is never below the fold.
  const rank: Record<string, number> = { DOWN: 0, UNKNOWN: 1, MAINTENANCE: 2, UP: 3 };
  const rows = [...monitors].sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9) || a.name.localeCompare(b.name));
  return (
    <Shell>
      <PageHeader title="Monitoring" description="Service state as reported by Uptime Kuma. A state is only as recent as the last event Kuma sent; this page does not check services itself." />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <div className="stats">
        <div className={`stat${count("DOWN") > 0 ? " bad" : ""}`}><span className="stat-top">Down</span><span className="stat-num">{count("DOWN")}</span></div>
        <div className="stat"><span className="stat-top">Up</span><span className="stat-num">{count("UP")}</span></div>
        <div className="stat"><span className="stat-top">Maintenance</span><span className="stat-num">{count("MAINTENANCE")}</span></div>
        <div className="stat"><span className="stat-top">Unknown</span><span className="stat-num">{count("UNKNOWN")}</span></div>
      </div>
      <div className="table-wrap">
        {rows.length === 0 ? (
          <EmptyState icon={Activity} title="No monitors yet">Monitors appear here after Uptime Kuma sends its first event to the webhook (set KUMA_WEBHOOK_SECRET, then add a webhook notification in Uptime Kuma).</EmptyState>
        ) : (
          <div className="table-scroll">
            <table className="responsive">
              <thead><tr><th>Monitor</th><th>Status</th><th>Since</th><th>Last ping</th><th>Asset</th><th>Project</th></tr></thead>
              <tbody>
                {rows.map((m) => (
                  <tr key={m.id}>
                    <td className="primary"><Link className="row-link" href={`/monitoring/${m.id}`}>{m.name}</Link>{m.url && <span className="sub-line">{m.url}</span>}</td>
                    <td data-label="Status"><MonitorStatusBadge status={m.status} /></td>
                    <td data-label="Since" className="num">{m.lastStatusChangeAt ? fmtDateTime(m.lastStatusChangeAt) : "—"}</td>
                    <td data-label="Last ping" className="num">{pingLabel(m.lastPingMs)}</td>
                    <td data-label="Asset">{m.asset?.name ?? "—"}</td>
                    <td data-label="Project">{m.projectId ? projectName.get(m.projectId) ?? "—" : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Shell>
  );
}
