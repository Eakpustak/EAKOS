import Link from "next/link";
import { redirect } from "next/navigation";
import { Activity } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { appBaseUrl } from "@/lib/mail";
import { EmptyState, PageHeader } from "@/lib/ui";
import { fmtDateTime } from "@/lib/tasks";
import { visibleProjectWhere } from "@/lib/projects";
import { MonitorStatusBadge, pingLabel } from "@/lib/monitoring-ui";
import { canManageMonitoring, canViewMonitoring, uptimeLabel, uptimePercent } from "@/lib/monitoring";

export const dynamic = "force-dynamic";
export const metadata = { title: "Monitoring" };

const RANK: Record<string, number> = { DOWN: 0, MAINTENANCE: 1, UNKNOWN: 2, UP: 3 };

export default async function Monitoring() {
  const user = await requireUser();
  if (!canViewMonitoring(user)) redirect("/");
  const now = new Date();
  const since = new Date(now.getTime() - 31 * 86_400_000);
  const monitors = await db.monitor.findMany({
    take: 300, orderBy: { name: "asc" },
    select: {
      id: true, name: true, status: true, lastStatusChangeAt: true, lastPingMs: true, url: true,
      projectId: true, asset: { select: { name: true } }, department: { select: { name: true } },
    },
  });
  // A project name is shown only to people who may see that project.
  const projectIds = [...new Set(monitors.map((m) => m.projectId).filter((x): x is string => !!x))];
  const visibleProjects = projectIds.length ? await db.project.findMany({ where: { AND: [visibleProjectWhere(user), { id: { in: projectIds } }] }, select: { id: true, name: true } }) : [];
  const projectName = new Map(visibleProjects.map((p) => [p.id, p.name]));
  const changes = monitors.length
    ? await db.monitorEvent.findMany({
        where: { monitorId: { in: monitors.map((m) => m.id) }, previousStatus: { not: null }, occurredAt: { gte: since } },
        select: { monitorId: true, occurredAt: true, previousStatus: true, status: true },
      })
    : [];
  const by = new Map<string, { at: Date; from: string; to: string }[]>();
  for (const c of changes) by.set(c.monitorId, [...(by.get(c.monitorId) ?? []), { at: c.occurredAt, from: c.previousStatus ?? "UNKNOWN", to: c.status }]);
  const pct = (id: string, status: string, hours: number) => uptimePercent(by.get(id) ?? [], status, new Date(now.getTime() - hours * 3_600_000), now);

  const rows = [...monitors].sort((a, b) => (RANK[a.status] ?? 9) - (RANK[b.status] ?? 9) || a.name.localeCompare(b.name));
  const count = (s: string) => monitors.filter((m) => m.status === s).length;
  const endpoint = `${appBaseUrl() || "https://your-domain"}/api/monitoring/kuma`;
  const secretSet = (process.env.KUMA_WEBHOOK_SECRET ?? "").length >= 16;

  return (
    <Shell>
      <PageHeader title="Monitoring" description="Service status as reported by Uptime Kuma. Uptime Kuma does the checking; EAKOS keeps the status, the history and the incidents." />
      <div className="stats" style={{ marginBottom: "1.5rem" }}>
        <div className="stat"><span className="stat-top">Up</span><span className="stat-num">{count("UP")}</span></div>
        <div className={`stat${count("DOWN") > 0 ? " warn" : ""}`}><span className="stat-top">Down</span><span className="stat-num">{count("DOWN")}</span></div>
        <div className="stat"><span className="stat-top">Maintenance or no data</span><span className="stat-num">{count("MAINTENANCE") + count("UNKNOWN")}</span></div>
      </div>
      {rows.length === 0 ? (
        <div className="table-wrap"><EmptyState icon={Activity} title="No monitors yet">A monitor appears here the first time Uptime Kuma sends an event for it. {canManageMonitoring(user) ? "Set up the webhook below." : "The Technology head sets up the webhook."}</EmptyState></div>
      ) : (
        <div className="table-wrap"><div className="table-scroll">
          <table className="responsive">
            <thead><tr><th>Service</th><th>Status</th><th>Last change</th><th>Response</th><th>Uptime 24 h</th><th>Uptime 30 d</th><th>Related to</th></tr></thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id}>
                  <td className="primary"><Link className="row-link" href={`/monitoring/${m.id}`}>{m.name}</Link></td>
                  <td data-label="Status"><MonitorStatusBadge status={m.status} /></td>
                  <td data-label="Last change" className="num">{m.lastStatusChangeAt ? fmtDateTime(m.lastStatusChangeAt) : "—"}</td>
                  <td data-label="Response" className="num">{pingLabel(m.lastPingMs)}</td>
                  <td data-label="Uptime 24 h" className="num">{uptimeLabel(pct(m.id, m.status, 24))}</td>
                  <td data-label="Uptime 30 d" className="num">{uptimeLabel(pct(m.id, m.status, 24 * 30))}</td>
                  <td data-label="Related to">{[m.asset?.name, m.projectId ? (projectName.get(m.projectId) ?? "A project you cannot see") : null, m.department?.name].filter(Boolean).join(" · ") || "Not linked"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div></div>
      )}
      <p className="hint" style={{ marginTop: "1rem" }}>Uptime is worked out here from the status changes Uptime Kuma reported, so it can differ slightly from Uptime Kuma&apos;s own figure. Response time is from the latest event received.</p>

      {canManageMonitoring(user) && (
        <section className="card" style={{ marginTop: "1.5rem" }} aria-labelledby="setup-h">
          <div className="card-head"><h2 id="setup-h">Connect Uptime Kuma</h2></div>
          <div className="card-body">
            {!secretSet && <p className="hint"><b>Not active:</b> set <code>KUMA_WEBHOOK_SECRET</code> (16 characters or more) in the server&apos;s <code>.env</code> and restart. Until then the address below refuses every call.</p>}
            <ol>
              <li>In Uptime Kuma open Settings, then Notifications, then Setup Notification, and choose Webhook.</li>
              <li>Post URL: <code>{endpoint}</code></li>
              <li>Request body: Preset, application/json.</li>
              <li>Additional header: <code>{`{"X-Webhook-Token": "<the value of KUMA_WEBHOOK_SECRET>"}`}</code>. Older versions without custom headers can add <code>?token=…</code> to the URL, but that puts the secret in access logs.</li>
              <li>Turn on &ldquo;Default enabled&rdquo; or attach it to each monitor, then press Test.</li>
            </ol>
            <p className="hint">If Uptime Kuma runs on the same server, use the internal address of the app container instead of the public one so the call never leaves the machine.</p>
          </div>
        </section>
      )}
    </Shell>
  );
}
