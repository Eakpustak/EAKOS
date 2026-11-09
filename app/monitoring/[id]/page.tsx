import { can } from "@/lib/permissions";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { Field, PageHeader } from "@/lib/ui";
import { fmtDateTime } from "@/lib/tasks";
import { visibleProjectWhere } from "@/lib/projects";
import { SEVERITIES, isUnresolved, severityLabel } from "@/lib/incidents";
import { IncidentStatusBadge, SeverityBadge } from "@/lib/incident-ui";
import { MonitorStatusBadge, pingLabel } from "@/lib/monitoring-ui";
import { WINDOWS, monitorStatusLabel, uptimeLabel, uptimePercent } from "@/lib/monitoring";
import { SubmitButton } from "@/lib/submit-button";
import { updateMonitor } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Monitor" };

export default async function MonitorDetail({ params, searchParams }: { params: { id: string }; searchParams: { error?: string; ok?: string } }) {
  const user = await requireUser();
  if (!can(user, "tech.monitoring.read")) redirect("/");
  const m = await db.monitor.findUnique({
    where: { id: params.id },
    include: { asset: { select: { id: true, name: true } }, department: { select: { id: true, name: true } } },
  });
  if (!m) redirect("/monitoring");
  const manage = can(user, "tech.monitoring.manage");
  const now = new Date();
  const since = new Date(now.getTime() - 31 * 86_400_000);
  const projectScope = visibleProjectWhere(user);

  const [events, changes, incidents, project, assets, projects, departments] = await Promise.all([
    db.monitorEvent.findMany({ where: { monitorId: m.id }, orderBy: { occurredAt: "desc" }, take: 50, select: { id: true, status: true, occurredAt: true, message: true, pingMs: true } }),
    db.monitorEvent.findMany({ where: { monitorId: m.id, previousStatus: { not: null }, occurredAt: { gte: since } }, select: { occurredAt: true, previousStatus: true, status: true } }),
    db.incident.findMany({ where: { monitorId: m.id }, orderBy: { createdAt: "desc" }, take: 10, select: { id: true, title: true, severity: true, status: true, createdAt: true } }),
    // A project's name is shown only to people who may see that project.
    m.projectId ? db.project.findFirst({ where: { AND: [projectScope, { id: m.projectId }] }, select: { id: true, name: true } }) : null,
    manage ? db.techAsset.findMany({ where: { status: "ACTIVE" }, orderBy: { name: "asc" }, take: 300, select: { id: true, name: true } }) : [],
    manage ? db.project.findMany({ where: projectScope, orderBy: { name: "asc" }, take: 300, select: { id: true, name: true } }) : [],
    manage ? db.department.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }) : [],
  ]);
  const transitions = changes.map((c) => ({ at: c.occurredAt, from: c.previousStatus ?? "UNKNOWN", to: c.status }));
  const open = incidents.find((i) => isUnresolved(i.status));

  return (
    <Shell>
      <PageHeader title={m.name} crumbs={[{ label: "Monitoring", href: "/monitoring" }, { label: m.name }]} description={m.url ?? undefined}>
        <div className="meta-row"><MonitorStatusBadge status={m.status} /></div>
      </PageHeader>
      <Flash error={searchParams.error} ok={searchParams.ok} />
      {open && <p className="hint">Open incident: <Link href={`/incidents/${open.id}`}>{open.title}</Link></p>}

      <div className="layout-2">
        <div className="stack">
          <section className="card" aria-labelledby="u-h">
            <div className="card-head"><h2 id="u-h">Uptime</h2></div>
            <div className="card-body">
              <dl className="props">
                {WINDOWS.map(([label, hours]) => (
                  <div key={label}><dt>Last {label}</dt><dd className="num">{uptimeLabel(uptimePercent(transitions, m.status, new Date(now.getTime() - hours * 3_600_000), now))}</dd></div>
                ))}
              </dl>
              <p className="hint">Worked out from the status changes Uptime Kuma reported. Time in maintenance or before the first event is left out.</p>
            </div>
          </section>
          <section className="card" aria-labelledby="e-h">
            <div className="card-head"><h2 id="e-h">Event history</h2></div>
            <div className="card-body">
              {events.length === 0 ? <p className="muted">No events received yet.</p> : (
                <ol className="timeline">
                  {events.map((ev) => (
                    <li key={ev.id}>
                      <b>{monitorStatusLabel(ev.status)}</b> · <span className="num">{fmtDateTime(ev.occurredAt)}</span>{ev.pingMs !== null && <span className="muted"> · {ev.pingMs} ms</span>}
                      {ev.message && <div className="muted">“{ev.message}”</div>}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </section>
          <section className="card" aria-labelledby="i-h">
            <div className="card-head"><h2 id="i-h">Incidents</h2></div>
            <div className="card-body">
              {incidents.length === 0 ? <p className="muted">No incidents opened for this service.</p> : (
                <ul className="plain">
                  {incidents.map((i) => (
                    <li key={i.id}><Link href={`/incidents/${i.id}`}>{i.title}</Link> <SeverityBadge severity={i.severity} /> <IncidentStatusBadge status={i.status} /> <span className="muted num">{fmtDateTime(i.createdAt)}</span></li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </div>
        <aside className="stack" aria-label="Monitor details and settings">
          <section className="card">
            <div className="card-head"><h2>Details</h2></div>
            <div className="card-body">
              <dl className="props">
                <div><dt>Status</dt><dd>{monitorStatusLabel(m.status)}</dd></div>
                <div><dt>Last change</dt><dd className="num">{m.lastStatusChangeAt ? fmtDateTime(m.lastStatusChangeAt) : "—"}</dd></div>
                <div><dt>Response</dt><dd className="num">{pingLabel(m.lastPingMs)}</dd></div>
                {m.kind && <div><dt>Check type</dt><dd>{m.kind}</dd></div>}
                <div><dt>Asset</dt><dd>{m.asset ? <Link href={`/assets/${m.asset.id}`}>{m.asset.name}</Link> : "Not linked"}</dd></div>
                <div><dt>Project</dt><dd>{m.projectId ? (project ? <Link href={`/projects/${project.id}`}>{project.name}</Link> : "A project you cannot see") : "Not linked"}</dd></div>
                <div><dt>Department</dt><dd>{m.department?.name ?? "Not linked"}</dd></div>
                <div><dt>Incident severity</dt><dd>{severityLabel(m.severity)}</dd></div>
                <div><dt>Opens incidents</dt><dd>{m.autoIncidents ? "Automatically" : "No"}</dd></div>
              </dl>
            </div>
          </section>
          {manage && (
            <section className="card" aria-labelledby="m-h">
              <div className="card-head"><h2 id="m-h">Settings</h2></div>
              <div className="card-body">
                <form action={updateMonitor} className="action-block">
                  <input type="hidden" name="id" value={m.id} />
                  <Field id="assetId" label="Asset"><select id="assetId" name="assetId" defaultValue={m.assetId ?? ""}><option value="">Not linked</option>{assets.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
                  <Field id="projectId" label="Project"><select id="projectId" name="projectId" defaultValue={m.projectId ?? ""}><option value="">Not linked</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
                  <Field id="departmentId" label="Department"><select id="departmentId" name="departmentId" defaultValue={m.departmentId ?? ""}><option value="">Not linked</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
                  <Field id="severity" label="Severity of incidents it opens" required><select id="severity" name="severity" defaultValue={m.severity}>{SEVERITIES.map((s) => <option key={s} value={s}>{severityLabel(s)}</option>)}</select></Field>
                  <Field id="auto" label="Open incidents automatically" required hint="Turn off for a service that is being retired or is known to be flaky. Events are still recorded.">
                    <select id="auto" name="auto" defaultValue={m.autoIncidents ? "yes" : "no"}><option value="yes">Yes</option><option value="no">No</option></select>
                  </Field>
                  <SubmitButton>Save settings</SubmitButton>
                </form>
              </div>
            </section>
          )}
        </aside>
      </div>
    </Shell>
  );
}
