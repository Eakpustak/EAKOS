import { can } from "@/lib/permissions";
import { redirect } from "next/navigation";
import { Alert, Field, PageHeader, Person } from "@/lib/ui";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { IncidentStatusBadge, SeverityBadge } from "@/lib/incident-ui";
import { MAX_TEXT, availableIncidentActions, canAssignIncident } from "@/lib/incidents";
import { TECHNOLOGY_SLUG } from "@/lib/checklists";
import { Flash } from "@/lib/task-ui";
import { fmtDateTime } from "@/lib/tasks";
import { actOnIncident, assignIncident, deleteIncident } from "../actions";
import { ConfirmSubmit } from "@/lib/confirm";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Incident" };
const EVENT_LABEL: Record<string, string> = { report: "Reported", assign: "Assignment changed", start: "Investigation started", identify: "Root cause identified", monitor: "Fix applied, monitoring", mitigate: "Mitigated", close: "Closed", resolve: "Resolved", reopen: "Reopened", note: "Note", detected: "Detected by monitoring", recovered: "Service recovered" };

function duration(a: Date, b: Date): string {
  const mins = Math.max(0, Math.round((b.getTime() - a.getTime()) / 60000));
  return mins < 60 ? `${mins} min` : mins < 1440 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${Math.floor(mins / 1440)} d ${Math.floor((mins % 1440) / 60)} h`;
}

export default async function IncidentDetail(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; ok?: string }> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const user = await requireUser();
  if (!can(user, "tech.incidents.read")) redirect("/");
  const x = await db.incident.findUnique({
    where: { id: params.id },
    include: {
      reporter: { select: { displayName: true } }, assignee: { select: { displayName: true } }, asset: { select: { id: true, name: true } },
      events: { orderBy: { createdAt: "asc" }, include: { actor: { select: { displayName: true } } } },
    },
  });
  if (!x) redirect("/incidents");
  const actions = availableIncidentActions(user, x);
  const canAssign = canAssignIncident(user, x);
  const members = canAssign ? await db.user.findMany({ where: { status: "ACTIVE", memberships: { some: { department: { slug: TECHNOLOGY_SLUG } } } }, orderBy: { displayName: "asc" }, select: { id: true, displayName: true } }) : [];
  const textForm = (action: string, label: string, required: boolean, button: string, danger = false) => (
    <form action={actOnIncident} className="action-block" key={action}>
      <input type="hidden" name="incidentId" value={x.id} /><input type="hidden" name="action" value={action} />
      <Field id={`t-${action}`} label={label} required={required}><textarea id={`t-${action}`} name="text" rows={3} maxLength={MAX_TEXT} required={required} /></Field>
      <SubmitButton  className={danger ? "quiet danger-text" : undefined}>{button}</SubmitButton>
    </form>
  );
  return (
    <Shell>
      <PageHeader title={x.title} crumbs={[{ label: "Incidents", href: "/incidents" }, { label: "Incident" }]} description={x.asset ? `Affects ${x.asset.name}` : "No asset linked"}>
        <div className="meta-row"><SeverityBadge severity={x.severity} /><IncidentStatusBadge status={x.status} /></div>
      </PageHeader>
      <Flash error={searchParams.error} ok={searchParams.ok} />
      {x.status === "OPEN" && !x.assignee && <Alert kind="info">Nobody is assigned yet. The Technology head assigns incidents.</Alert>}
      {x.status === "RESOLVED" && x.resolvedAt && <Alert kind="ok">Resolved after {duration(x.createdAt, x.resolvedAt)}: “{x.resolutionNote}”. Waiting for the Technology head to verify and close it.</Alert>}
      {x.status === "CLOSED" && <Alert kind="ok">Closed{x.closedAt ? ` on ${fmtDateTime(x.closedAt)}` : ""}.{x.resolutionNote ? ` Resolution: “${x.resolutionNote}”` : ""}</Alert>}
      <div className="layout-2">
        <div className="stack">
          <section className="card"><div className="card-head"><h2>What is happening</h2></div><div className="card-body"><p className="desc pre-line">{x.description}</p></div></section>
          <section className="card" aria-labelledby="rc-h"><div className="card-head"><h2 id="rc-h">Root cause and resolution</h2></div><div className="card-body"><dl className="props">
            <div><dt>Root cause</dt><dd>{x.rootCause ?? <span className="muted">Not recorded yet</span>}</dd></div>
            <div><dt>Resolution notes</dt><dd>{x.resolutionNote ?? <span className="muted">Not recorded yet</span>}</dd></div>
          </dl></div></section>
          <section className="card" aria-labelledby="h-h">
            <div className="card-head"><h2 id="h-h">History</h2></div>
            <div className="card-body"><ol className="timeline">{x.events.map((ev) => (
              <li key={ev.id}><b>{EVENT_LABEL[ev.action] ?? ev.action}</b> by {ev.actor?.displayName ?? "Monitoring (automatic)"} · <span className="num">{fmtDateTime(ev.createdAt)}</span>
                {ev.comment && <div className="muted">“{ev.comment}”</div>}</li>
            ))}</ol></div>
          </section>
        </div>
        <aside className="stack" aria-label="Incident details and actions">
          <section className="card"><div className="card-head"><h2>Details</h2></div><div className="card-body"><dl className="props">
            <div><dt>Reported by</dt><dd>{x.reporter ? <Person name={x.reporter.displayName} /> : "Uptime Kuma (automatic)"}</dd></div>
            <div><dt>Reported</dt><dd className="num">{fmtDateTime(x.createdAt)}</dd></div>
            <div><dt>Assigned to</dt><dd>{x.assignee ? <Person name={x.assignee.displayName} /> : "Unassigned"}</dd></div>
            {x.resolvedAt && <div><dt>Resolved</dt><dd className="num">{fmtDateTime(x.resolvedAt)}</dd></div>}
            {x.closedAt && <div><dt>Closed</dt><dd className="num">{fmtDateTime(x.closedAt)}</dd></div>}
          </dl></div></section>
          {canAssign && (
            <section className="card"><div className="card-head"><h2>Assign</h2></div><div className="card-body">
              <form action={assignIncident} className="action-block">
                <input type="hidden" name="incidentId" value={x.id} />
                <Field id="assigneeId" label="Assign to" required>
                  <select id="assigneeId" name="assigneeId" required defaultValue={x.assigneeId ?? ""}><option value="" disabled>Choose…</option>{members.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}</select>
                </Field>
                <SubmitButton >Assign</SubmitButton>
              </form>
            </div></section>
          )}
          {can(user, "tech.incidents.delete") && (
            <section className="card"><div className="card-head"><h2>Delete</h2></div><div className="card-body">
              <p className="muted mt-0">For false alarms, tests and duplicates. A real incident should be resolved and closed so its history is kept.</p>
              <form action={deleteIncident}>
                <input type="hidden" name="incidentId" value={x.id} />
                <ConfirmSubmit label="Delete this incident" title="Delete this incident?" message="The incident, its history and the notifications about it are removed for everyone. The audit log keeps a record that you deleted it. This cannot be undone." confirmLabel="Delete incident" danger />
              </form>
            </div></section>
          )}
          {actions.length > 0 && (
            <section className="card"><div className="card-head"><h2>Update</h2></div><div className="card-body">
              {actions.includes("start") && textForm("start", "Note", false, "Start investigating")}
              {actions.includes("identify") && textForm("identify", "What is the root cause?", true, "Record root cause")}
              {actions.includes("monitor") && textForm("monitor", "What was done to fix or reduce it?", true, "Fix applied, monitor")}
              {actions.includes("resolve") && textForm("resolve", "What fixed it? (kept with the incident)", true, "Resolve incident")}
              {actions.includes("close") && textForm("close", "Verification note (optional)", false, "Verify and close")}
              {actions.includes("reopen") && textForm("reopen", "Why is it reopened?", true, "Reopen incident", true)}
              {actions.includes("note") && textForm("note", "Add a note", true, "Add note")}
            </div></section>
          )}
        </aside>
      </div>
    </Shell>
  );
}
