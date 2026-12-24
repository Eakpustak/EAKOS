import Link from "next/link";
import { redirect } from "next/navigation";
import { Alert, Field, PageHeader, Person } from "@/lib/ui";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { HandoverStatusBadge } from "@/lib/handover-ui";
import { Flash } from "@/lib/task-ui";
import { canAccessTask, fmtDate, fmtDateTime } from "@/lib/tasks";
import { canAccessLead } from "@/lib/leads";
import {
  MAX_TEXT, ageLabel, availableActions, canAccessHandover, isAckOverdue,
} from "@/lib/handovers";
import { canCreateFromHandover, canAccessProject } from "@/lib/projects";
import { actOnHandover, reassignReceiver } from "../actions";
import { SubmitButton } from "@/lib/submit-button";
import { ConfirmSubmit } from "@/lib/confirm";
import { loadSla } from "@/lib/sla-server";
import { Combobox } from "@/lib/combobox";

export const dynamic = "force-dynamic";
export const metadata = { title: "Handover" };

const EVENT_TEXT: Record<string, string> = {
  created: "sent the handover",
  deal_review: "flagged this handover for review because its deal changed",
  accepted: "accepted the handover and took ownership",
  clarification_requested: "asked for clarification",
  clarification_answered: "answered the clarification request",
  rejected: "rejected the handover",
  completed: "marked the handover complete",
  cancelled: "cancelled the handover",
  project_created: "started the delivery project",
  receiver_changed: "changed the receiver",
};

export default async function HandoverDetail(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; ok?: string }> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const user = await requireUser();
  const h = await db.handover.findUnique({
    where: { id: params.id },
    include: {
      sender: { select: { displayName: true } },
      receiver: { select: { displayName: true } },
      fromDepartment: { select: { name: true } },
      toDepartment: { select: { name: true } },
      linkedTask: { select: { id: true, title: true, creatorId: true, assigneeId: true, departmentId: true } },
      lead: { select: { id: true, organizationName: true, ownerId: true, createdById: true, stage: true } },
      project: { select: { id: true, name: true, ownerId: true, createdById: true, departmentId: true, status: true, members: { select: { userId: true } } } },
      events: { orderBy: { createdAt: "desc" }, take: 100, include: { actor: { select: { displayName: true } } } },
    },
  });
  // Same response for "missing" and "forbidden" so IDs cannot be probed.
  if (!h || !canAccessHandover(user, h)) redirect("/handovers");

  // Opening the handover marks its notifications as read (reading is not acknowledging).
  await db.notification.updateMany({ where: { userId: user.id, handoverId: h.id, readAt: null }, data: { readAt: new Date() } });

  const actions = availableActions(h, user.id);
  // V3 slice 4.4: pass a PENDING handover on. The current receiver or a head of the receiving department; the picker holds only people the action would accept.
  const mayPassOn = h.status === "PENDING" && (h.receiverId === user.id || user.memberships.some((m) => m.type === "HEAD" && m.departmentId === h.toDepartmentId));
  const passOnTo = mayPassOn
    ? await db.user.findMany({
        where: { status: "ACTIVE", id: { notIn: [h.senderId, h.receiverId] }, memberships: { some: { departmentId: h.toDepartmentId } } },
        orderBy: { displayName: "asc" }, select: { id: true, displayName: true },
      })
    : [];
  const isReceiver = h.receiverId === user.id;
  const isSender = h.senderId === user.id;
  const { ackHours } = (await loadSla()).values;
  const ackLate = isAckOverdue(h, new Date(), ackHours);
  const reasonText = (t: string) => {
    const e = h.events.find((x) => x.type === t);
    const d = (e?.detail ?? {}) as { text?: string };
    return e && d.text ? { by: e.actor.displayName, text: d.text } : null;
  };
  const latestClar = h.status === "CLARIFICATION_REQUESTED" ? reasonText("clarification_requested") : null;
  const rejection = h.status === "REJECTED" ? reasonText("rejected") : null;
  // The source lead is only linked for people who may open it; everyone else just sees that one exists.
  const leadVisible = !!h.lead && canAccessLead(user, h.lead);
  const canStartProject = canCreateFromHandover(user, h, !!h.project).ok;
  const projectVisible = !!h.project && canAccessProject(user, h.project);
  const taskVisible = !!h.linkedTask && canAccessTask(user, h.linkedTask);
  // Accepting a handover that came from a lead starts the delivery project too; the receiver may name another owner from their department.
  const startsDelivery = actions.includes("accept") && !!h.leadId && !h.project;
  const deptMembers = startsDelivery
    ? await db.user.findMany({
        where: { status: "ACTIVE", memberships: { some: { departmentId: h.toDepartmentId } } },
        orderBy: { displayName: "asc" }, select: { id: true, displayName: true }, take: 200,
      })
    : [];

  return (
    <Shell>
      <PageHeader title={h.title} crumbs={[{ label: "Handovers", href: "/handovers" }, { label: "Handover" }]}>
        <div className="meta-row">
          <HandoverStatusBadge status={h.status} />
          {ackLate && <span className="badge pr-urgent">Not acknowledged in {ackHours}h</span>}
        </div>
      </PageHeader>
      <Flash error={searchParams.error} ok={searchParams.ok} />

      {h.status === "PENDING" && isReceiver && (
        <Alert kind="info">This was sent to you and is waiting for your response. It is not accepted until you accept it.</Alert>
      )}
      {h.status === "PENDING" && isSender && (
        <Alert kind={ackLate ? "err" : "info"}>
          {h.receiver.displayName} has not responded yet ({ageLabel(h.sentAt)} since sent). Being notified is not the same as acknowledging, so follow up directly if it is urgent.
        </Alert>
      )}
      {latestClar && (
        <Alert kind="info">
          {latestClar.by} asked: “{latestClar.text}”{isSender ? " Answer below to send it back for acknowledgement." : ""}
        </Alert>
      )}
      {rejection && <Alert kind="err">Rejected by {rejection.by}: “{rejection.text}”</Alert>}

      <div className="layout-2">
        <div className="stack">
          <section className="card" aria-labelledby="ctx-h">
            <div className="card-head"><h2 id="ctx-h">Context</h2></div>
            <div className="card-body"><p className="desc">{h.context}</p></div>
          </section>
          <section className="card" aria-labelledby="del-h">
            <div className="card-head"><h2 id="del-h">Expected deliverable</h2></div>
            <div className="card-body"><p className="desc">{h.deliverable}</p></div>
          </section>
          {h.completionSummary && (
            <section className="card" aria-labelledby="sum-h">
              <div className="card-head"><h2 id="sum-h">Completion summary</h2></div>
              <div className="card-body"><p className="desc">{h.completionSummary}</p></div>
            </section>
          )}
          <section className="card" aria-labelledby="activity-h">
            <div className="card-head"><h2 id="activity-h">Activity</h2></div>
            <div className="card-body">
              <ol className="timeline">
                {h.events.map((e) => {
                  const text = ((e.detail ?? {}) as { text?: string }).text;
                  return (
                    <li key={e.id}>
                      <b>{e.actor.displayName}</b> {EVENT_TEXT[e.type] ?? e.type}
                      {text && <p className="reason">{text}</p>}
                      <time dateTime={e.createdAt.toISOString()}>{fmtDateTime(e.createdAt)}</time>
                    </li>
                  );
                })}
              </ol>
            </div>
          </section>
        </div>

        <aside className="stack" aria-label="Handover details">
          {actions.length > 0 && (
            <section className="card" aria-labelledby="act-h">
              <div className="card-head"><h2 id="act-h">{isReceiver ? "Your response" : "Actions"}</h2></div>
              <div className="card-body">
                {actions.includes("accept") && (
                  <form action={actOnHandover} className="action-block">
                    <input type="hidden" name="handoverId" value={h.id} />
                    <input type="hidden" name="action" value="accept" />
                    <h3>Accept</h3>
                    <p className="muted">You become the accountable owner of this work.</p>
                    {startsDelivery && (
                      <>
                        <p className="muted">Accepting also starts the delivery project and moves the deal to Delivery.</p>
                        <Field id="proj-owner" label="Project owner" hint="You by default. Pick someone else from your department if they will run delivery.">
                          <select id="proj-owner" name="projectOwnerId" defaultValue={h.receiverId}>
                            {deptMembers.map((m) => <option key={m.id} value={m.id}>{m.displayName}{m.id === h.receiverId ? " (you)" : ""}</option>)}
                          </select>
                        </Field>
                      </>
                    )}
                    <SubmitButton>{startsDelivery ? "Accept and start project" : "Accept handover"}</SubmitButton>
                  </form>
                )}
                {actions.includes("request_clarification") && (
                  <form action={actOnHandover} className="action-block">
                    <input type="hidden" name="handoverId" value={h.id} />
                    <input type="hidden" name="action" value="request_clarification" />
                    <Field id="clar-text" label="Ask for clarification" required>
                      <textarea id="clar-text" name="text" rows={3} maxLength={MAX_TEXT} required placeholder="What is unclear or missing?" />
                    </Field>
                    <SubmitButton  className="quiet">Request clarification</SubmitButton>
                  </form>
                )}
                {actions.includes("reject") && (
                  <form action={actOnHandover} className="action-block">
                    <input type="hidden" name="handoverId" value={h.id} />
                    <input type="hidden" name="action" value="reject" />
                    <Field id="rej-text" label="Reject with a reason" required hint="Rejecting ends this handover. The sender is told why.">
                      <textarea id="rej-text" name="text" rows={3} maxLength={MAX_TEXT} required />
                    </Field>
                    <SubmitButton  className="quiet danger-text">Reject handover</SubmitButton>
                  </form>
                )}
                {actions.includes("respond") && (
                  <form action={actOnHandover} className="action-block">
                    <input type="hidden" name="handoverId" value={h.id} />
                    <input type="hidden" name="action" value="respond" />
                    <Field id="resp-text" label="Answer the clarification request" required hint="Sending this asks the receiver to acknowledge again.">
                      <textarea id="resp-text" name="text" rows={4} maxLength={MAX_TEXT} required />
                    </Field>
                    <SubmitButton >Send answer</SubmitButton>
                  </form>
                )}
                {actions.includes("complete") && (
                  <form action={actOnHandover} className="action-block">
                    <input type="hidden" name="handoverId" value={h.id} />
                    <input type="hidden" name="action" value="complete" />
                    <Field id="done-text" label="Completion summary" required hint="What was delivered, with links or evidence where useful.">
                      <textarea id="done-text" name="text" rows={4} maxLength={MAX_TEXT} required />
                    </Field>
                    <SubmitButton >Mark complete</SubmitButton>
                  </form>
                )}
                {actions.includes("cancel") && (
                  <form action={actOnHandover} className="action-block">
                    <input type="hidden" name="handoverId" value={h.id} />
                    <input type="hidden" name="action" value="cancel" />
                    <h3>Cancel</h3>
                    <p className="muted">Withdraws the handover. The receiver is notified and the history is kept.</p>
                    <ConfirmSubmit danger buttonClass="quiet danger-text" label="Cancel handover" title="Cancel this handover?" message="The receiver can no longer accept it. The history is kept." confirmLabel="Cancel handover" />
                  </form>
                )}
              </div>
            </section>
          )}
          {passOnTo.length > 0 && (
            <section className="card" aria-labelledby="pass-h">
              <div className="card-head"><h2 id="pass-h">Pass to someone else</h2></div>
              <div className="card-body">
                <form action={reassignReceiver} className="action-block">
                  <input type="hidden" name="handoverId" value={h.id} />
                  <Field id="pass-user" label="New receiver" hint={`Members of ${h.toDepartment.name} only. They get a full acknowledgement window; the history keeps who had it before.`}>
                    <Combobox id="pass-user" name="receiverId" required defaultValue={""} placeholder="Search people" options={passOnTo.map((x) => ({ value: x.id, label: x.displayName }))} />
                  </Field>
                  <SubmitButton className="quiet">Pass on</SubmitButton>
                </form>
              </div>
            </section>
          )}
          {canStartProject && (
            <section className="card" aria-labelledby="pj-h">
              <div className="card-head"><h2 id="pj-h">Delivery project</h2></div>
              <div className="card-body">
                <p className="muted">You accepted this. Start a project to track milestones and tasks.</p>
                <p><Link className="btn" href={`/projects/new?handoverId=${h.id}`}>Create project</Link></p>
              </div>
            </section>
          )}
          {actions.length === 0 && !isSender && !isReceiver && (
            <Alert kind="info">You can see this as a department head. Only the sender and the named receiver can act on it.</Alert>
          )}

          <section className="card">
            <div className="card-head"><h2>Details</h2></div>
            <div className="card-body">
              <dl className="props">
                <div><dt>From</dt><dd><Person name={h.sender.displayName} sub={h.fromDepartment.name} /></dd></div>
                <div><dt>To</dt><dd><Person name={h.receiver.displayName} sub={h.toDepartment.name} /></dd></div>
                <div><dt>Due</dt><dd className="num">{fmtDate(h.dueAt)}</dd></div>
                <div><dt>Sent</dt><dd className="num">{fmtDateTime(h.sentAt)}</dd></div>
                {h.respondedAt && <div><dt>First response</dt><dd className="num">{fmtDateTime(h.respondedAt)}</dd></div>}
                {h.completedAt && <div><dt>Completed</dt><dd className="num">{fmtDateTime(h.completedAt)}</dd></div>}
                {h.project && (
                  <div><dt>Delivery project</dt><dd>
                    {projectVisible ? <Link href={`/projects/${h.project.id}`}>{h.project.name}</Link> : <span className="muted">A delivery project has started</span>}
                  </dd></div>
                )}
                {h.lead && (
                  <div><dt>Source lead</dt><dd>
                    {leadVisible ? <Link href={`/deals/${h.lead.id}`}>{h.lead.organizationName}</Link> : <span className="muted">A sales lead (the details are in the context above)</span>}
                  </dd></div>
                )}
                {h.linkedTask && (
                  <div><dt>Linked task</dt><dd>
                    {taskVisible ? <Link href={`/tasks/${h.linkedTask.id}`}>{h.linkedTask.title}</Link> : <span className="muted">A task you don’t have access to</span>}
                  </dd></div>
                )}
              </dl>
            </div>
          </section>
        </aside>
      </div>
    </Shell>
  );
}
