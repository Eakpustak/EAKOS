import { randomUUID } from "node:crypto";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Progress, ProjectStatusBadge } from "@/lib/project-ui";
import { Flash } from "@/lib/task-ui";
import { peopleRows } from "@/lib/project-roles";
import { Alert, Field, PageHeader, Person } from "@/lib/ui";
import { STATUS_LABEL, dueStr, isOpenTask, fmtDate, fmtDateTime, todayStr, visibleTaskWhere } from "@/lib/tasks";
import { canAccessHandover } from "@/lib/handovers";
import {
  LIFECYCLE_STEPS, acceptsMaintenanceWork, canAccessProject, canAddTask, canChangeMembers, canManageProject, isProjectOpen, milestoneOverdue,
  milestoneProgress, nextProjectStatuses, projectEventText, projectStatusLabel,
} from "@/lib/projects";
import { addMember, addMilestone, changeMemberRole, changeProjectStatus, clearProjectBlocker, createProjectTask, reassignProjectOwner, removeMember, setMilestone, setProjectBlocker } from "../actions";
import { LIVE_PROJECT_STATUSES } from "@/lib/projects";
import { BLOCKER_REASON_MAX, blockedFor, currentProjectBlocker } from "@/lib/blockers";
import { HealthBadge, ProjectDelivery } from "@/lib/project-delivery-ui";
import { SubmitButton } from "@/lib/submit-button";
import { ConfirmSubmit } from "@/lib/confirm";

import { AttachmentsCard } from "@/lib/attachments-ui";
import { Combobox } from "@/lib/combobox";
import { ProjectDecisions } from "@/lib/project-decisions-ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Project" };

export default async function ProjectDetail(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; ok?: string }> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const user = await requireUser();
  const p = await db.project.findUnique({
    where: { id: params.id },
    include: {
      owner: { select: { id: true, displayName: true, status: true } },
      createdBy: { select: { displayName: true } },
      department: { select: { name: true } },
      members: { include: { user: { select: { id: true, displayName: true, status: true } }, role: { select: { id: true, name: true } } }, orderBy: { createdAt: "asc" } },
      milestones: { orderBy: [{ status: "asc" }, { dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }] },
      handover: { select: { id: true, title: true, senderId: true, receiverId: true, fromDepartmentId: true, toDepartmentId: true } },
      events: { orderBy: { createdAt: "desc" }, take: 100, include: { actor: { select: { displayName: true } } } },
    },
  });
  // Same response for "missing" and "forbidden" so IDs cannot be probed.
  if (!p || !canAccessProject(user, p)) redirect("/projects");
  await db.notification.updateMany({ where: { userId: user.id, projectId: p.id, readAt: null }, data: { readAt: new Date() } });

  const manage = canManageProject(user, p);
  const open = isProjectOpen(p.status);
  const delivered = acceptsMaintenanceWork(p.status);
  const taskOk = canAddTask(p.status);
  const membersOk = canChangeMembers(p.status);
  const today = todayStr();
  const prog = milestoneProgress(p.milestones);
  const nextStatuses = manage ? nextProjectStatuses(p.status) : [];
  const blocker = currentProjectBlocker(p.events.map((e) => ({ type: e.type, note: e.note, createdAt: e.createdAt, actorName: e.actor.displayName })));

  const [tasks, deptPeople] = await Promise.all([
    // Only tasks this user may already see (task access rules still apply).
    db.task.findMany({
      where: { AND: [{ projectId: p.id }, visibleTaskWhere(user)] },
      orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }], take: 50,
      select: { id: true, title: true, status: true, dueAt: true, maintenance: true, assignee: { select: { displayName: true } } },
    }),
    manage && membersOk
      ? db.user.findMany({ where: { status: "ACTIVE", memberships: { some: { departmentId: p.departmentId } } }, orderBy: { displayName: "asc" }, select: { id: true, displayName: true } })
      : Promise.resolve([]),
  ]);
  const roles = await db.projectRole.findMany({ where: { active: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true } });
  const rows = peopleRows(p.owner, p.members);
  const memberIds = new Set(p.members.map((m) => m.userId));
  const addable = deptPeople.filter((x) => x.id !== p.ownerId && !memberIds.has(x.id));
  const ownerCandidates = manage && (LIVE_PROJECT_STATUSES as string[]).includes(p.status) ? deptPeople.filter((x) => x.id !== p.ownerId) : [];
  const assignable = deptPeople.filter((x) => x.id === p.ownerId || memberIds.has(x.id));
  const handoverVisible = !!p.handover && canAccessHandover(user, p.handover);
  const deliveryTasks = tasks.filter((t) => !t.maintenance);
  const maintenanceTasks = tasks.filter((t) => t.maintenance);
  const maintenanceSince = p.status === "MAINTENANCE" ? p.events.find((e) => e.toStatus === "MAINTENANCE")?.createdAt ?? null : null;
  const stepIndex = LIFECYCLE_STEPS.indexOf(p.status === "ON_HOLD" ? "ACTIVE" : (p.status as (typeof LIFECYCLE_STEPS)[number]));
  // Long descriptions show the first few lines; the rest opens in place instead of stretching the page.
  const descCut = (() => {
    const d = p.description ?? "";
    let nl = -1;
    for (let k = 0; k < 5; k++) { nl = d.indexOf("\n", nl + 1); if (nl === -1) break; }
    const cut = nl === -1 ? d.length : nl;
    return Math.min(cut, 420);
  })();
  const descHead = (p.description ?? "").slice(0, descCut);
  const descRest = (p.description ?? "").slice(descCut);
  const HISTORY_SHOWN = 5;
  const eventsShown = p.events.slice(0, HISTORY_SHOWN);
  const eventsMore = p.events.slice(HISTORY_SHOWN);
  const historyItem = (e: (typeof p.events)[number]) => (
    <li key={e.id}>
      <b>{projectEventText(e)}</b> by {e.actor.displayName}
      <time dateTime={e.createdAt.toISOString()}>{fmtDateTime(e.createdAt)}</time>
      {e.note && <span className="note">{e.note}</span>}
    </li>
  );
  const taskRow = (t: (typeof tasks)[number]) => (
    <li key={t.id}>
      <div className="grow">
        <Link href={`/tasks/${t.id}`}>{t.title}</Link>
        <span className="sub-line muted">
          {t.assignee.displayName} · {STATUS_LABEL[t.status] ?? t.status} · due {fmtDate(t.dueAt)}
          {t.dueAt && dueStr(t.dueAt) < today && isOpenTask(t.status) ? " · overdue" : ""}
        </span>
      </div>
    </li>
  );

  return (
    <Shell>
      <PageHeader title={p.name} crumbs={[{ label: "Projects", href: "/projects" }, { label: p.name }]} description={`${p.department.name} · project owner ${p.owner.displayName}`}>
        <div className="meta-row"><ProjectStatusBadge status={p.status} />{open && <HealthBadge health={p.health} />}<Progress {...prog} /></div>
        {p.status !== "CANCELLED" && (
          <ol className="lifecycle" aria-label="Project lifecycle">
            {LIFECYCLE_STEPS.map((st, i) => (
              <li key={st} className={i < stepIndex ? "done" : i === stepIndex ? "current" : undefined} aria-current={i === stepIndex ? "step" : undefined}>
                {projectStatusLabel(st)}
              </li>
            ))}
          </ol>
        )}
      </PageHeader>
      <Flash error={searchParams.error} ok={searchParams.ok} />
      {blocker && open && <Alert kind="err">{`Blocked${blockedFor(blocker.since, new Date())}${blocker.by ? ` (noted by ${blocker.by})` : ""}: ${blocker.reason}`}</Alert>}
      {p.status === "ON_HOLD" && <Alert kind="info">This project is on hold. Resume it to continue delivery.</Alert>}
      {p.status === "CANCELLED" && <Alert kind="info">This project was cancelled. Its history stays available.</Alert>}
      {p.status === "COMPLETED" && <Alert kind="ok">Delivered {p.completedAt ? fmtDate(p.completedAt) : ""}. The project stays open for support and follow-up work: add a maintenance task, or move it to Maintenance when there is ongoing work.</Alert>}
      {p.status === "MAINTENANCE" && <Alert kind="info">In maintenance{maintenanceSince ? ` since ${fmtDate(maintenanceSince)}` : ""}. Follow-up work stays on this project; mark it Completed again when support work is done.</Alert>}

      <div className="layout-2">
        <div className="stack">
          {p.description && (
            <section className="card" aria-labelledby="desc-h">
              <div className="card-head"><h2 id="desc-h">About</h2></div>
              <div className="card-body">
                <p className="desc">{descHead}</p>
                {descRest.trim() && (
                  <details className="more">
                    <summary><span className="more-l">Show the rest</span><span className="less">Show less</span></summary>
                    <p className="desc">{descRest}</p>
                  </details>
                )}
              </div>
            </section>
          )}

          <section className="card" aria-labelledby="ms-h">
            <div className="card-head">
              <h2 id="ms-h">Milestones</h2>
              {p.milestones.length > 0 && <span className="head-note num">{prog.done} of {prog.total} done</span>}
            </div>
            <div className="card-body">
              {p.milestones.length === 0 ? <p className="muted">No milestones yet.</p> : (
                <ul className="list scroll-list">
                  {p.milestones.map((m) => (
                    <li key={m.id}>
                      <div className="grow">
                        <span className={m.status === "DONE" ? "ms-done" : undefined}>{m.title}</span>
                        <span className="sub-line muted">
                          {m.status === "DONE" ? `Done ${fmtDate(m.doneAt)}` : `Due ${fmtDate(m.dueAt)}`}{milestoneOverdue(m, today) ? " · overdue" : ""}
                        </span>
                      </div>
                      {manage && open && (
                        <form action={setMilestone} className="row-actions">
                          <input type="hidden" name="projectId" value={p.id} />
                          <input type="hidden" name="milestoneId" value={m.id} />
                          <SubmitButton name="to" value={m.status === "DONE" ? "OPEN" : "DONE"} className="quiet sm">{m.status === "DONE" ? "Reopen" : "Mark done"}</SubmitButton>
                          <ConfirmSubmit danger name="to" value="REMOVE" ariaLabel={`Remove milestone ${m.title}`} label="Remove" title="Remove this milestone?" message={`"${m.title}" is taken off the project.`} confirmLabel="Remove" />
                        </form>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {manage && open && (
                <details className="add-more">
                  <summary>Add a milestone</summary>
                  <div className="disclosure-body">
                    <form action={addMilestone} className="action-block">
                      <input type="hidden" name="projectId" value={p.id} />
                      <div className="field-pair">
                        <Field id="m-title" label="Milestone" required><input id="m-title" name="title" maxLength={200} required /></Field>
                        <Field id="m-due" label="Due"><input id="m-due" name="dueAt" type="date" min={today} /></Field>
                      </div>
                      <div><SubmitButton>Add milestone</SubmitButton></div>
                    </form>
                  </div>
                </details>
              )}
            </div>
          </section>

          <ProjectDelivery viewer={user} project={p} people={[{ id: p.ownerId, name: p.owner.displayName }, ...p.members.filter((m) => m.userId !== p.ownerId && m.user.status === "ACTIVE").map((m) => ({ id: m.userId, name: m.user.displayName }))]} />

          <ProjectDecisions viewer={user} projectId={p.id} canRecord={manage} />

          <section className="card" aria-labelledby="tk-h">
            <div className="card-head">
              <h2 id="tk-h">{delivered ? "Delivery tasks" : "Tasks"}</h2>
              {deliveryTasks.length > 0 && <span className="head-note num">{deliveryTasks.length}</span>}
            </div>
            <div className="card-body">
              {deliveryTasks.length === 0 ? <p className="muted">No tasks you can see are linked to this project.</p> : (
                <ul className="list scroll-list">{deliveryTasks.map(taskRow)}</ul>
              )}
              {manage && open && (
                <details className="add-more">
                  <summary>New task</summary>
                  <div className="disclosure-body">
                    <form action={createProjectTask} className="action-block">
                      <input type="hidden" name="projectId" value={p.id} />
                      <input type="hidden" name="clientToken" value={randomUUID()} />
                      <Field id="t-title" label="What needs doing" required><input id="t-title" name="title" maxLength={200} required /></Field>
                      <div className="field-pair">
                        <Field id="t-assignee" label="Who will do it" required hint={`Owner and project members from ${p.department.name}.`}>
                          <select id="t-assignee" name="assigneeId" defaultValue={p.ownerId} required autoComplete="off">
                            {assignable.map((x) => <option key={x.id} value={x.id}>{x.displayName}</option>)}
                          </select>
                        </Field>
                        <Field id="t-due" label="Due"><input id="t-due" name="dueAt" type="date" min={today} /></Field>
                      </div>
                      <div><SubmitButton>Create task</SubmitButton></div>
                    </form>
                  </div>
                </details>
              )}
            </div>
          </section>

          {(delivered || maintenanceTasks.length > 0) && (
            <section className="card" aria-labelledby="mt-h">
              <div className="card-head">
                <h2 id="mt-h">Maintenance and support</h2>
                {maintenanceTasks.length > 0 && <span className="head-note num">{maintenanceTasks.length}</span>}
              </div>
              <div className="card-body">
                {maintenanceTasks.length === 0 ? <p className="muted">No maintenance work yet. Support requests, small changes, renewals and follow-ups are added here and stay with this project.</p> : (
                  <ul className="list scroll-list">{maintenanceTasks.map(taskRow)}</ul>
                )}
                {manage && delivered && taskOk && (
                  <details className="add-more">
                    <summary>New maintenance task</summary>
                    <div className="disclosure-body">
                      <form action={createProjectTask} className="action-block">
                        <input type="hidden" name="projectId" value={p.id} />
                        <input type="hidden" name="clientToken" value={randomUUID()} />
                        <Field id="mt-title" label="What needs doing" required><input id="mt-title" name="title" maxLength={200} required placeholder="e.g. Client reported a login issue" /></Field>
                        <div className="field-pair">
                          <Field id="mt-assignee" label="Who will do it" required hint={`Owner and project members from ${p.department.name}.`}>
                            <select id="mt-assignee" name="assigneeId" defaultValue={p.ownerId} required autoComplete="off">
                              {assignable.map((x) => <option key={x.id} value={x.id}>{x.displayName}</option>)}
                            </select>
                          </Field>
                          <Field id="mt-due" label="Due"><input id="mt-due" name="dueAt" type="date" min={today} /></Field>
                        </div>
                        <div><SubmitButton>Add maintenance task</SubmitButton></div>
                      </form>
                    </div>
                  </details>
                )}
              </div>
            </section>
          )}
        </div>

        <aside className="stack" aria-label="Project details and actions">
          <section className="card" aria-labelledby="det-h">
            <div className="card-head"><h2 id="det-h">Details</h2></div>
            <div className="card-body">
              <dl className="props tight">
                <div><dt>Department</dt><dd>{p.department.name}</dd></div>
                <div><dt>Target date</dt><dd className="num">{fmtDate(p.dueAt)}</dd></div>
                <div><dt>Created by</dt><dd>{p.createdBy.displayName}</dd></div>
                <div><dt>Created</dt><dd className="num">{fmtDateTime(p.createdAt)}</dd></div>
                {p.completedAt && <div><dt>Delivered</dt><dd className="num">{fmtDateTime(p.completedAt)}</dd></div>}
                {maintenanceSince && <div><dt>Maintenance since</dt><dd className="num">{fmtDateTime(maintenanceSince)}</dd></div>}
                {p.handover && (
                  <div><dt>Source handover</dt><dd>
                    {handoverVisible ? <Link href={`/handovers/${p.handover.id}`}>{p.handover.title}</Link> : <span className="muted">A handover you can’t open</span>}
                  </dd></div>
                )}
              </dl>
            </div>
          </section>

          {(nextStatuses.length > 0 || (manage && open) || ownerCandidates.length > 0) && (
            <section className="card" aria-labelledby="mg-h">
              <div className="card-head"><h2 id="mg-h">Manage</h2></div>

              {nextStatuses.length > 0 && (
                <details className="disclosure">
                  <summary>Change status</summary>
                  <div className="disclosure-body">
                    <form action={changeProjectStatus} className="action-block">
                      <input type="hidden" name="projectId" value={p.id} />
                      <Field id="p-status" label="Move to" hint={p.status === "COMPLETED" ? "Maintenance keeps the project, its history and its completion date." : p.status === "MAINTENANCE" ? "Back to Completed when support work is finished. History is kept." : "Completing needs every milestone done and every deliverable accepted or dropped. Only cancelling is final."}>
                        <select id="p-status" name="status" defaultValue={nextStatuses[0]} autoComplete="off">
                          {nextStatuses.map((s) => <option key={s} value={s}>{projectStatusLabel(s)}</option>)}
                        </select>
                      </Field>
                      <Field id="p-note" label="Note (optional)" hint="Shown in the project history.">
                        <textarea id="p-note" name="note" rows={2} maxLength={1000} />
                      </Field>
                      <div><SubmitButton className="quiet">Update status</SubmitButton></div>
                    </form>
                  </div>
                </details>
              )}

              {manage && open && (
                <details className="disclosure">
                  <summary>{blocker ? "Blocked: update or clear" : "Report a blocker"}</summary>
                  <div className="disclosure-body">
                    <form action={setProjectBlocker} className="action-block">
                      <input type="hidden" name="projectId" value={p.id} />
                      <Field id="bl-reason" label={blocker ? "Update the reason" : "What is blocking delivery?"} hint="Sales sees this on the deal, so write it for them: what is in the way and what is needed. Not shown in notifications.">
                        <textarea id="bl-reason" name="reason" rows={2} maxLength={BLOCKER_REASON_MAX} required />
                      </Field>
                      <div><SubmitButton className="quiet">{blocker ? "Update blocker" : "Mark as blocked"}</SubmitButton></div>
                    </form>
                    {blocker && (
                      <form className="mt-3" action={clearProjectBlocker}>
                        <input type="hidden" name="projectId" value={p.id} />
                        <SubmitButton className="quiet">Clear blocker</SubmitButton>
                      </form>
                    )}
                  </div>
                </details>
              )}

              {ownerCandidates.length > 0 && (
                <details className="disclosure">
                  <summary>Change owner</summary>
                  <div className="disclosure-body">
                    <form action={reassignProjectOwner} className="action-block">
                      <input type="hidden" name="projectId" value={p.id} />
                      <Field id="own-user" label="Hand ownership to" hint={`Members of ${p.department.name} only. Both of you are told; the history keeps who owned it before.`}>
                        <Combobox id="own-user" name="ownerId" required defaultValue={""} placeholder="Search people" options={ownerCandidates.map((x) => ({ value: x.id, label: x.displayName }))} />
                      </Field>
                      <div><SubmitButton className="quiet">Change owner</SubmitButton></div>
                    </form>
                  </div>
                </details>
              )}
            </section>
          )}

          <section className="card" aria-labelledby="mem-h">
            <div className="card-head"><h2 id="mem-h">People</h2><span className="head-note num">{rows.length}</span></div>
            <ul className="people">
              {rows.map((r) => {
                const m = p.members.find((x) => x.userId === r.userId);
                const canEdit = manage && membersOk && !!m;
                return (
                  <li key={r.userId}>
                    <div className="p-top">
                      <Person name={r.name} sub={r.deactivated ? `${r.label} (deactivated)` : r.label} />
                      {canEdit && m && (
                        <form action={removeMember}>
                          <input type="hidden" name="projectId" value={p.id} />
                          <input type="hidden" name="userId" value={m.userId} />
                          <ConfirmSubmit danger ariaLabel={`Remove ${r.name}`} label="Remove" title="Remove from the project?" message={`${r.name} stops being a member of this project.`} confirmLabel="Remove" />
                        </form>
                      )}
                    </div>
                    {canEdit && m && (
                      <form action={changeMemberRole} className="role-edit">
                        <input type="hidden" name="projectId" value={p.id} />
                        <input type="hidden" name="userId" value={m.userId} />
                        <select name="roleId" defaultValue={m.roleId} aria-label={`Role for ${r.name}`} autoComplete="off">
                          {!roles.some((x) => x.id === m.roleId) && <option value={m.roleId} disabled>{m.role.name} (retired)</option>}
                          {roles.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                        </select>
                        <SubmitButton className="quiet sm">Save</SubmitButton>
                      </form>
                    )}
                  </li>
                );
              })}
            </ul>
            {manage && membersOk && addable.length > 0 && (
              <details className="disclosure">
                <summary>Add a member</summary>
                <div className="disclosure-body">
                  <form action={addMember} className="action-block">
                    <input type="hidden" name="projectId" value={p.id} />
                    <Field id="a-user" label="Person" hint="Members of the department only. They are notified.">
                      <Combobox id="a-user" name="userId" required defaultValue={""} placeholder="Search people" options={addable.map((x) => ({ value: x.id, label: x.displayName }))} />
                    </Field>
                    <Field id="a-role" label="Project role">
                      <select id="a-role" name="roleId" required defaultValue="" autoComplete="off">
                        <option value="" disabled>Choose a role…</option>
                        {roles.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </select>
                    </Field>
                    <div><SubmitButton className="quiet">Add</SubmitButton></div>
                  </form>
                </div>
              </details>
            )}
          </section>

          <section className="card" aria-labelledby="hist-h">
            <div className="card-head"><h2 id="hist-h">History</h2>{p.events.length > 0 && <span className="head-note num">{p.events.length}</span>}</div>
            <div className="card-body">
              <ol className="timeline compact">
                {eventsShown.map(historyItem)}
                {p.events.length === 0 && <li>Created<time dateTime={p.createdAt.toISOString()}>{fmtDateTime(p.createdAt)}</time></li>}
              </ol>
              {eventsMore.length > 0 && (
                <details className="more history">
                  <summary><span className="more-l">Show {eventsMore.length} earlier {eventsMore.length === 1 ? "event" : "events"}</span><span className="less">Show fewer</span></summary>
                  <ol className="timeline compact" style={{ marginTop: ".85rem" }}>{eventsMore.map(historyItem)}</ol>
                </details>
              )}
            </div>
          </section>
          <AttachmentsCard type="project" id={p.id} userId={user.id} status={p.status} />
        </aside>
      </div>
    </Shell>
  );
}
