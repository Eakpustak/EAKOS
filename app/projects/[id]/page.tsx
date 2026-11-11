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
import { STATUS_LABEL, dueStr, fmtDate, fmtDateTime, todayStr, visibleTaskWhere } from "@/lib/tasks";
import { canAccessHandover } from "@/lib/handovers";
import {
  LIFECYCLE_STEPS, acceptsMaintenanceWork, canAccessProject, canAddTask, canChangeMembers, canManageProject, isProjectOpen, milestoneOverdue,
  milestoneProgress, nextProjectStatuses, projectEventText, projectStatusLabel,
} from "@/lib/projects";
import { addMember, addMilestone, changeMemberRole, changeProjectStatus, clearProjectBlocker, createProjectTask, reassignProjectOwner, removeMember, setMilestone, setProjectBlocker } from "../actions";
import { LIVE_PROJECT_STATUSES } from "@/lib/projects";
import { BLOCKER_REASON_MAX, blockedFor, currentProjectBlocker } from "@/lib/blockers";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";

export default async function ProjectDetail({ params, searchParams }: { params: { id: string }; searchParams: { error?: string; ok?: string } }) {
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
  const taskRow = (t: (typeof tasks)[number]) => (
    <li key={t.id}>
      <div className="grow">
        <Link href={`/tasks/${t.id}`}>{t.title}</Link>
        <span className="sub-line muted">
          {t.assignee.displayName} · {STATUS_LABEL[t.status] ?? t.status} · due {fmtDate(t.dueAt)}
          {t.dueAt && dueStr(t.dueAt) < today && ["TODO", "IN_PROGRESS", "BLOCKED"].includes(t.status) ? " · overdue" : ""}
        </span>
      </div>
    </li>
  );

  return (
    <Shell>
      <PageHeader title={p.name} crumbs={[{ label: "Projects", href: "/projects" }, { label: p.name }]} description={`${p.department.name} · project owner ${p.owner.displayName}`}>
        <div className="meta-row"><ProjectStatusBadge status={p.status} /><Progress {...prog} /></div>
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
              <div className="card-body"><p className="desc">{p.description}</p></div>
            </section>
          )}

          <section className="card" aria-labelledby="ms-h">
            <div className="card-head"><h2 id="ms-h">Milestones</h2></div>
            <div className="card-body">
              {p.milestones.length === 0 ? <p className="muted">No milestones yet.</p> : (
                <ul className="list" style={{ margin: "-.5rem -1rem 0" }}>
                  {p.milestones.map((m) => (
                    <li key={m.id}>
                      <div className="grow">
                        <span className={m.status === "DONE" ? "ms-done" : undefined}>{m.title}</span>
                        <span className="sub-line muted">
                          {m.status === "DONE" ? `Done ${fmtDate(m.doneAt)}` : `Due ${fmtDate(m.dueAt)}`}{milestoneOverdue(m, today) ? " · overdue" : ""}
                        </span>
                      </div>
                      {manage && open && (
                        <form action={setMilestone} className="btn-row">
                          <input type="hidden" name="projectId" value={p.id} />
                          <input type="hidden" name="milestoneId" value={m.id} />
                          <SubmitButton  name="to" value={m.status === "DONE" ? "OPEN" : "DONE"} className="quiet">{m.status === "DONE" ? "Reopen" : "Mark done"}</SubmitButton>
                          <SubmitButton  name="to" value="REMOVE" className="quiet danger-text" aria-label={`Remove milestone ${m.title}`}>Remove</SubmitButton>
                        </form>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {manage && open && (
                <form action={addMilestone} className="action-block" style={{ marginTop: "1rem" }}>
                  <input type="hidden" name="projectId" value={p.id} />
                  <Field id="m-title" label="Add a milestone" required><input id="m-title" name="title" maxLength={200} required /></Field>
                  <Field id="m-due" label="Due"><input id="m-due" name="dueAt" type="date" min={today} /></Field>
                  <SubmitButton >Add milestone</SubmitButton>
                </form>
              )}
            </div>
          </section>

          <section className="card" aria-labelledby="tk-h">
            <div className="card-head"><h2 id="tk-h">{delivered ? "Delivery tasks" : "Tasks"}</h2></div>
            <div className="card-body">
              {deliveryTasks.length === 0 ? <p className="muted">No tasks you can see are linked to this project.</p> : (
                <ul className="list" style={{ margin: "-.5rem -1rem 0" }}>{deliveryTasks.map(taskRow)}</ul>
              )}
              {manage && open && (
                <form action={createProjectTask} className="action-block" style={{ marginTop: "1rem" }}>
                  <input type="hidden" name="projectId" value={p.id} />
                  <input type="hidden" name="clientToken" value={randomUUID()} />
                  <Field id="t-title" label="New task" required><input id="t-title" name="title" maxLength={200} required /></Field>
                  <Field id="t-assignee" label="Who will do it" required hint={`Only the owner and project members from ${p.department.name} are listed.`}>
                    <select id="t-assignee" name="assigneeId" defaultValue={p.ownerId} required>
                      {assignable.map((x) => <option key={x.id} value={x.id}>{x.displayName}</option>)}
                    </select>
                  </Field>
                  <Field id="t-due" label="Due"><input id="t-due" name="dueAt" type="date" min={today} /></Field>
                  <SubmitButton>Create task</SubmitButton>
                </form>
              )}
            </div>
          </section>

          {(delivered || maintenanceTasks.length > 0) && (
            <section className="card" aria-labelledby="mt-h">
              <div className="card-head"><h2 id="mt-h">Maintenance and support</h2></div>
              <div className="card-body">
                {maintenanceTasks.length === 0 ? <p className="muted">No maintenance work yet. Support requests, small changes, renewals and follow-ups are added here and stay with this project.</p> : (
                  <ul className="list" style={{ margin: "-.5rem -1rem 0" }}>{maintenanceTasks.map(taskRow)}</ul>
                )}
                {manage && delivered && taskOk && (
                  <form action={createProjectTask} className="action-block" style={{ marginTop: "1rem" }}>
                    <input type="hidden" name="projectId" value={p.id} />
                    <input type="hidden" name="clientToken" value={randomUUID()} />
                    <Field id="mt-title" label="New maintenance task" required><input id="mt-title" name="title" maxLength={200} required placeholder="e.g. Client reported a login issue" /></Field>
                    <Field id="mt-assignee" label="Who will do it" required hint={`Only the owner and project members from ${p.department.name} are listed.`}>
                      <select id="mt-assignee" name="assigneeId" defaultValue={p.ownerId} required>
                        {assignable.map((x) => <option key={x.id} value={x.id}>{x.displayName}</option>)}
                      </select>
                    </Field>
                    <Field id="mt-due" label="Due"><input id="mt-due" name="dueAt" type="date" min={today} /></Field>
                    <SubmitButton>Add maintenance task</SubmitButton>
                  </form>
                )}
              </div>
            </section>
          )}
        </div>

        <aside className="stack" aria-label="Project details and actions">
          {nextStatuses.length > 0 && (
            <section className="card" aria-labelledby="st-h">
              <div className="card-head"><h2 id="st-h">Status</h2></div>
              <div className="card-body">
                <form action={changeProjectStatus} className="action-block">
                  <input type="hidden" name="projectId" value={p.id} />
                  <Field id="p-status" label="Move to" hint={p.status === "COMPLETED" ? "Maintenance keeps the project, its history and its completion date." : p.status === "MAINTENANCE" ? "Back to Completed when support work is finished. History is kept." : "Completing needs every milestone done. Only cancelling is final."}>
                    <select id="p-status" name="status" defaultValue={nextStatuses[0]}>
                      {nextStatuses.map((s) => <option key={s} value={s}>{projectStatusLabel(s)}</option>)}
                    </select>
                  </Field>
                  <Field id="p-note" label="Note (optional)" hint="Shown in the project history.">
                    <textarea id="p-note" name="note" rows={2} maxLength={1000} />
                  </Field>
                  <SubmitButton className="quiet">Update status</SubmitButton>
                </form>
              </div>
            </section>
          )}

          {manage && open && (
            <section className="card" aria-labelledby="bl-h">
              <div className="card-head"><h2 id="bl-h">Blocker</h2></div>
              <div className="card-body">
                <form action={setProjectBlocker} className="action-block">
                  <input type="hidden" name="projectId" value={p.id} />
                  <Field id="bl-reason" label={blocker ? "Update the reason" : "What is blocking delivery?"} hint="Sales sees this on the deal, so write it for them: what is in the way and what is needed. Not shown in notifications.">
                    <textarea id="bl-reason" name="reason" rows={2} maxLength={BLOCKER_REASON_MAX} required />
                  </Field>
                  <SubmitButton className="quiet">{blocker ? "Update blocker" : "Mark as blocked"}</SubmitButton>
                </form>
                {blocker && (
                  <form action={clearProjectBlocker} style={{ marginTop: ".75rem" }}>
                    <input type="hidden" name="projectId" value={p.id} />
                    <SubmitButton className="quiet">Clear blocker</SubmitButton>
                  </form>
                )}
              </div>
            </section>
          )}

          {ownerCandidates.length > 0 && (
            <section className="card" aria-labelledby="own-h">
              <div className="card-head"><h2 id="own-h">Change owner</h2></div>
              <div className="card-body">
                <form action={reassignProjectOwner} className="action-block">
                  <input type="hidden" name="projectId" value={p.id} />
                  <Field id="own-user" label="Hand ownership to" hint={`Members of ${p.department.name} only. Both of you are told; the history keeps who owned it before.`}>
                    <select id="own-user" name="ownerId" required defaultValue="">
                      <option value="" disabled>Choose a person…</option>
                      {ownerCandidates.map((x) => <option key={x.id} value={x.id}>{x.displayName}</option>)}
                    </select>
                  </Field>
                  <SubmitButton className="quiet">Change owner</SubmitButton>
                </form>
              </div>
            </section>
          )}

          <section className="card" aria-labelledby="mem-h">
            <div className="card-head"><h2 id="mem-h">People</h2></div>
            <div className="card-body">
              <ul className="list" style={{ margin: "-.5rem -1rem 0" }}>
                {rows.map((r) => {
                  const m = p.members.find((x) => x.userId === r.userId);
                  return (
                    <li key={r.userId}>
                      <div className="grow"><Person name={r.name} sub={r.deactivated ? `${r.label} (deactivated)` : r.label} /></div>
                      {manage && membersOk && m && (
                        <>
                          <form action={changeMemberRole} className="inline-form">
                            <input type="hidden" name="projectId" value={p.id} />
                            <input type="hidden" name="userId" value={m.userId} />
                            <select name="roleId" defaultValue={m.roleId} aria-label={`Role for ${r.name}`}>
                              {!roles.some((x) => x.id === m.roleId) && <option value={m.roleId} disabled>{m.role.name} (retired)</option>}
                              {roles.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                            </select>
                            <SubmitButton className="quiet">Save</SubmitButton>
                          </form>
                          <form action={removeMember}>
                            <input type="hidden" name="projectId" value={p.id} />
                            <input type="hidden" name="userId" value={m.userId} />
                            <SubmitButton className="quiet danger-text" aria-label={`Remove ${r.name}`}>Remove</SubmitButton>
                          </form>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
              {manage && membersOk && addable.length > 0 && (
                <form action={addMember} className="action-block" style={{ marginTop: "1rem" }}>
                  <input type="hidden" name="projectId" value={p.id} />
                  <Field id="a-user" label="Add a member" hint="Members of the department only. They are notified.">
                    <select id="a-user" name="userId" required defaultValue="">
                      <option value="" disabled>Choose a person…</option>
                      {addable.map((x) => <option key={x.id} value={x.id}>{x.displayName}</option>)}
                    </select>
                  </Field>
                  <Field id="a-role" label="Project role">
                    <select id="a-role" name="roleId" required defaultValue="">
                      <option value="" disabled>Choose a role…</option>
                      {roles.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </select>
                  </Field>
                  <SubmitButton  className="quiet">Add</SubmitButton>
                </form>
              )}
            </div>
          </section>

          <section className="card">
            <div className="card-head"><h2>Details</h2></div>
            <div className="card-body">
              <dl className="props">
                <div><dt>Department</dt><dd>{p.department.name}</dd></div>
                <div><dt>Target date</dt><dd className="num">{fmtDate(p.dueAt)}</dd></div>
                <div><dt>Created by</dt><dd>{p.createdBy.displayName}</dd></div>
                <div><dt>Created</dt><dd className="num">{fmtDateTime(p.createdAt)}</dd></div>
                {p.completedAt && <div><dt>Delivered</dt><dd className="num">{fmtDateTime(p.completedAt)}</dd></div>}
                {maintenanceSince && <div><dt>In maintenance since</dt><dd className="num">{fmtDateTime(maintenanceSince)}</dd></div>}
                {p.handover && (
                  <div><dt>Source handover</dt><dd>
                    {handoverVisible ? <Link href={`/handovers/${p.handover.id}`}>{p.handover.title}</Link> : <span className="muted">A handover you can’t open</span>}
                  </dd></div>
                )}
              </dl>
            </div>
          </section>

          <section className="card" aria-labelledby="hist-h">
            <div className="card-head"><h2 id="hist-h">History</h2></div>
            <div className="card-body">
              <ol className="timeline">
                {p.events.map((e) => (
                  <li key={e.id}>
                    <b>{projectEventText(e)}</b> by {e.actor.displayName}
                    <time dateTime={e.createdAt.toISOString()}>{fmtDateTime(e.createdAt)}</time>
                    {e.note && <span className="note">{e.note}</span>}
                  </li>
                ))}
                {p.events.length === 0 && <li>Created<time dateTime={p.createdAt.toISOString()}>{fmtDateTime(p.createdAt)}</time></li>}
              </ol>
            </div>
          </section>
        </aside>
      </div>
    </Shell>
  );
}
