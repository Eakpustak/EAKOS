import { Send } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { Alert, Avatar, Field, PageHeader, Person, PriorityBadge, StatusBadge } from "@/lib/ui";
import { BLOCKER_REASON_MAX, taskBlockedReason } from "@/lib/blockers";
import {
  STATUSES, STATUS_LABEL, canAccessTask, dueStr, fmtDate, fmtDateTime, isOverdue, parseDueDate,
} from "@/lib/tasks";
import { canReassignTask, sortPeople } from "@/lib/assignment";
import { ackPending, canAcknowledge } from "@/lib/task-ack";
import { canDecideReview, canSendForReview, canSetReviewer, latestReviewNote, mayBeReviewer, pickableStatuses, REVIEW_NOTE_MAX } from "@/lib/task-review";
import { acknowledgeTask, addComment, decideReview, editTask, reassignTask, sendForReview, setReviewer, updateStatus } from "../actions";
import { SubmitButton } from "@/lib/submit-button";

import { AttachmentsCard } from "@/lib/attachments-ui";

import { isTaskHelper } from "@/lib/task-helpers";
import { TaskHelpers } from "@/lib/task-helpers-ui";
import { TaskLinks } from "@/lib/task-links-ui";
import { splitMentions } from "@/lib/mentions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Task" };

export default async function TaskDetail(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; ok?: string }> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const user = await requireUser();
  const task = await db.task.findUnique({
    where: { id: params.id },
    include: {
      creator: { select: { displayName: true } },
      assignee: { select: { displayName: true } },
      reviewer: { select: { displayName: true } },
      department: { select: { name: true } },
      helpers: { orderBy: { createdAt: "asc" }, select: { userId: true, user: { select: { displayName: true } } } },
      comments: { orderBy: { createdAt: "asc" }, take: 200, include: { author: { select: { displayName: true } } } },
      events: { orderBy: { createdAt: "desc" }, take: 100, include: { actor: { select: { displayName: true } } } },
    },
  });
  if (!task) redirect("/tasks");
  // A helper reads, comments, attaches files and logs time. Everything that changes the task is for `involvedHere` only.
  const involvedHere = canAccessTask(user, task);
  if (!involvedHere && !isTaskHelper(user, task)) redirect("/tasks");

  await db.notification.updateMany({ where: { userId: user.id, taskId: task.id, readAt: null }, data: { readAt: new Date() } });
  // Names for the history only. Who the task may be reassigned to is a separate, department-limited list below.
  const involved = [...new Set(task.events.flatMap((e) => { const d = (e.detail ?? {}) as Record<string, unknown>; return [d.assigneeId, d.from, d.to].filter((x): x is string => typeof x === "string"); }))];
  const people = involved.length ? await db.user.findMany({ where: { id: { in: involved } }, select: { id: true, displayName: true } }) : [];
  const names = new Map(people.map((p) => [p.id, p.displayName]));
  const mayReassign = canReassignTask(user, task);
  const isHeadHere = !!task.departmentId && user.memberships.some((m) => m.departmentId === task.departmentId && m.type === "HEAD");
  const reassignTo = !mayReassign ? [] : task.departmentId
    ? sortPeople((await db.departmentMembership.findMany({
        where: { departmentId: task.departmentId, user: { status: "ACTIVE" } },
        select: { type: true, user: { select: { id: true, displayName: true } } },
      })).map((m) => ({ id: m.user.id, name: m.user.displayName, isHead: m.type === "HEAD" })))
    : [{ id: task.creatorId, name: task.creator.displayName, isHead: false }, { id: task.assigneeId, name: task.assignee.displayName, isHead: false }]
        .filter((p, i, a) => a.findIndex((x) => x.id === p.id) === i);
  // Only people who can already open this task (its creator and the heads of its department) can be asked to check it.
  const reviewers = canSetReviewer(user, task) && !(task.reviewerId && task.assigneeId === user.id)
    ? (await db.user.findMany({
        where: { status: "ACTIVE", OR: [{ id: task.creatorId }, ...(task.departmentId ? [{ memberships: { some: { departmentId: task.departmentId, type: "HEAD" as const } } }] : [])] },
        orderBy: { displayName: "asc" }, select: { id: true, displayName: true, status: true, memberships: { select: { departmentId: true, type: true } } },
      })).filter((p) => mayBeReviewer(p, task))
    : [];
  const nm = (id: unknown) => (typeof id === "string" ? names.get(id) ?? "a former user" : "?");

  function describe(e: NonNullable<typeof task>["events"][number]): string {
    const d = (e.detail ?? {}) as Record<string, unknown>;
    switch (e.type) {
      case "created": return `created the task for ${nm(d.assigneeId)}`;
      case "status": return `changed status from ${STATUS_LABEL[String(d.from)]} to ${STATUS_LABEL[String(d.to)]}${typeof d.reason === "string" && d.reason ? `. Reason: ${d.reason}` : ""}`;
      case "reassigned": return `reassigned from ${nm(d.from)} to ${nm(d.to)}`;
      case "acknowledged": return "confirmed they have seen this task";
      case "reviewer": return d.to ? `asked ${nm(d.to)} to review this task` : "removed the reviewer";
      case "review_requested": return `sent the task for review. ${typeof d.note === "string" ? d.note : ""}`;
      case "review_approved": return "approved the work. The task is done";
      case "review_changes": return `asked for changes: ${typeof d.note === "string" ? d.note : ""}`;
      case "comment": return "added a comment";
      case "edited": return "edited the title, description or due date";
      case "start": return `changed the start date from ${fmtDate(parseDueDate(String(d.fromStart ?? "")))} to ${fmtDate(parseDueDate(String(d.toStart ?? "")))}`;
      case "due": return `changed the due date from ${fmtDate(parseDueDate(String(d.fromDue ?? "")))} to ${fmtDate(parseDueDate(String(d.toDue ?? "")))}`;
      case "helper_added": return `added ${nm(d.to)} as a helper`;
      case "helper_removed": return d.from === e.actorId ? "stopped helping" : `removed ${nm(d.from)} as a helper`;
      case "waits_added": return "marked this task as waiting for another one";
      case "waits_removed": return "removed a task this one waited for";
      default: return e.type;
    }
  }

  const HISTORY_SHOWN = 5;
  const historyItem = (e: NonNullable<typeof task>["events"][number]) => (
    <li key={e.id}><b>{e.actor.displayName}</b> {describe(e)}<time dateTime={e.createdAt.toISOString()}>{fmtDateTime(e.createdAt)}</time></li>
  );
  const overdue = isOverdue(task);
  // Events are newest first, so the first status event is the one that set the current status.
  const blockedReason = taskBlockedReason(task.status, task.events.find((e) => e.type === "status")?.detail);
  // Shown only until the task is sent again: the newest review event decides.
  const lastReview = task.events.find((e) => e.type.startsWith("review_"));
  const changesAsked = lastReview?.type === "review_changes" ? latestReviewNote([lastReview], "review_changes") : null;
  return (
    <Shell>
      <PageHeader title={task.title} crumbs={[{ label: "Tasks", href: "/tasks" }, { label: "Task" }]}>
        <div className="meta-row">
          <StatusBadge status={task.status} />
          <PriorityBadge priority={task.priority} />
          {overdue && <span className="badge pr-urgent">Overdue</span>}
        </div>
      </PageHeader>
      <Flash error={searchParams.error} ok={searchParams.ok} />
      {task.status === "BLOCKED" && <Alert kind="info">{blockedReason ? `Blocked: ${blockedReason}` : "Blocked. No reason was recorded: it was blocked before reasons were required."}</Alert>}
      {canAcknowledge(user.id, task) && (
        <section className="card next-action" aria-labelledby="ack-h">
          <div className="card-body">
            <div className="grow">
              <b id="ack-h">Confirm you have seen this task</b>
              <span className="sub-line muted">The person who assigned it is told. Changing the status also counts.</span>
            </div>
            <form action={acknowledgeTask}><input type="hidden" name="taskId" value={task.id} /><SubmitButton>I have seen it</SubmitButton></form>
          </div>
        </section>
      )}
      {canSendForReview(user.id, task) && (
        <section className="card" aria-labelledby="send-h">
          <div className="card-head"><h2 id="send-h">Finished? Send it for review</h2></div>
          <div className="card-body">
            {changesAsked && <Alert kind="info">{`Changes asked for: ${changesAsked}`}</Alert>}
            <form action={sendForReview} className="action-block">
              <input type="hidden" name="taskId" value={task.id} />
              <Field id="review-note" label="What is finished, and where to see it" required hint={`${task.reviewer?.displayName ?? "The reviewer"} reads this before deciding. Add files under Attachments first.`}>
                <textarea id="review-note" name="note" rows={3} minLength={3} maxLength={REVIEW_NOTE_MAX} required />
              </Field>
              <div><SubmitButton>Send for review</SubmitButton></div>
            </form>
          </div>
        </section>
      )}
      {task.status === "IN_REVIEW" && (
        <section className="card" aria-labelledby="review-h">
          <div className="card-head"><h2 id="review-h">{canDecideReview(user, task) ? "Check this work" : "Waiting for review"}</h2></div>
          <div className="card-body">
            <p className="desc">{latestReviewNote(task.events, "review_requested") ?? "No note was added."}</p>
            {canDecideReview(user, task) ? (
              <>
                <form action={decideReview}><input type="hidden" name="taskId" value={task.id} /><input type="hidden" name="decision" value="approve" /><SubmitButton>Approve, it is done</SubmitButton></form>
                <form action={decideReview} className="action-block mt-3">
                  <input type="hidden" name="taskId" value={task.id} /><input type="hidden" name="decision" value="changes" />
                  <Field id="changes-note" label="Or say what needs to change" required>
                    <textarea id="changes-note" name="note" rows={2} minLength={3} maxLength={REVIEW_NOTE_MAX} required />
                  </Field>
                  <div><SubmitButton className="quiet sm">Ask for changes</SubmitButton></div>
                </form>
              </>
            ) : <p className="hint m-0">{task.reviewer?.displayName ?? "The reviewer"} has been asked to check it.</p>}
          </div>
        </section>
      )}
      <div className="layout-2">
        <div className="stack">
          <section className="card" aria-labelledby="desc-h">
            <div className="card-head"><h2 id="desc-h">Description</h2></div>
            <div className="card-body">
              {task.description ? <p className="desc">{task.description}</p> : <p className="muted">No description was added.</p>}
            </div>
          </section>

          <TaskLinks user={user} task={task} manage={involvedHere} />

          <section className="card" aria-labelledby="comments-h">
            <div className="card-head"><h2 id="comments-h">Comments <span className="muted num">({task.comments.length})</span></h2></div>
            <div className="card-body">
              {task.comments.length === 0 ? <p className="muted" style={{ margin: "0 0 1rem" }}>No comments yet.</p> : (
                <ul className="comments mb-5">
                  {task.comments.map((c) => (
                    <li key={c.id}>
                      <Avatar name={c.author.displayName} />
                      <div className="comment-body">
                        <header><b>{c.author.displayName}</b><time className="muted" dateTime={c.createdAt.toISOString()}>{fmtDateTime(c.createdAt)}</time></header>
                        <p className="desc">{splitMentions(c.body).map((part, i) => part.mention ? <b key={i} className="mention">{part.text}</b> : part.text)}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <form action={addComment}>
                <input type="hidden" name="taskId" value={task.id} />
                <Field id="body" label="Add a comment" required hint="To tell a colleague, type @ and the part of their email before the @ (for example @asha). Only people who can open this task are told.">
                  <textarea id="body" name="body" rows={3} maxLength={4000} required placeholder="Share an update or ask a question" />
                </Field>
                <div className="btn-row mt-3"><SubmitButton ><Send className="ic" aria-hidden="true" />Post comment</SubmitButton></div>
              </form>
            </div>
          </section>

          <section className="card" aria-labelledby="activity-h">
            <div className="card-head"><h2 id="activity-h">Activity</h2></div>
            <div className="card-body">
              <ol className="timeline compact">
                {task.events.slice(0, HISTORY_SHOWN).map(historyItem)}
              </ol>
              {task.events.length > HISTORY_SHOWN && (
                <details className="more history">
                  <summary><span className="more-l">Show {task.events.length - HISTORY_SHOWN} earlier {task.events.length - HISTORY_SHOWN === 1 ? "event" : "events"}</span><span className="less">Show fewer</span></summary>
                  <ol className="timeline compact" style={{ marginTop: ".85rem" }}>{task.events.slice(HISTORY_SHOWN).map(historyItem)}</ol>
                </details>
              )}
            </div>
          </section>
        </div>

        <aside className="stack" aria-label="Task details">
          <section className="card">
            <div className="card-head"><h2>Details</h2></div>
            <div className="card-body">
              <dl className="props tight">
                <div><dt>Owner</dt><dd><Person name={task.assignee.displayName} /></dd></div>
                {task.ackRequired && (ackPending(task) || task.acknowledgedAt) && <div><dt>Seen by owner</dt><dd className="num">{task.acknowledgedAt ? fmtDateTime(task.acknowledgedAt) : "Not confirmed yet"}</dd></div>}
                {task.reviewer && <div><dt>Reviewer</dt><dd><Person name={task.reviewer.displayName} /></dd></div>}
                <div><dt>Created by</dt><dd><Person name={task.creator.displayName} /></dd></div>
                {task.startAt && <div><dt>Starts</dt><dd className="num">{fmtDate(task.startAt)}</dd></div>}
                <div><dt>Due</dt><dd className={`num${overdue ? " overdue" : ""}`}>{fmtDate(task.dueAt)}{overdue ? " · overdue" : ""}</dd></div>
                <div><dt>Department</dt><dd>{task.department?.name ?? "—"}</dd></div>
                <div><dt>Created</dt><dd className="num">{fmtDateTime(task.createdAt)}</dd></div>
              </dl>
              {(task.creatorId === user.id || task.assigneeId === user.id) && (
                <p style={{ margin: ".85rem 0 0" }}><Link className="btn quiet sm" href={`/handovers/new?taskId=${task.id}`}>Hand over to another department</Link></p>
              )}
            </div>
          </section>

          <TaskHelpers user={user} task={task} />

          {involvedHere && <section className="card" aria-labelledby="manage-h">
            <div className="card-head"><h2 id="manage-h">Manage</h2></div>

            <details className="disclosure" open>
              <summary>Change status</summary>
              <div className="disclosure-body">
                <form action={updateStatus} className="action-block status-form">
                  <input type="hidden" name="taskId" value={task.id} />
                  <Field id="status" label="Status">
                    <select id="status" name="status" defaultValue={task.status} autoComplete="off">
                      {pickableStatuses(STATUSES, task).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                    </select>
                  </Field>
                  <div className="reason-when-blocked">
                    <Field id="reason" label="Reason" hint="If blocked: what is in the way and who or what is needed. If cancelled: why. Shown in the task history.">
                      <textarea id="reason" name="reason" rows={2} maxLength={BLOCKER_REASON_MAX} />
                    </Field>
                  </div>
                  <div><SubmitButton className="quiet sm">Save status</SubmitButton></div>
                </form>
              </div>
            </details>

            {mayReassign && reassignTo.length > 0 && (
              <details className="disclosure">
                <summary>{isHeadHere ? "Assign to a team member" : "Change owner"}</summary>
                <div className="disclosure-body">
                  <form action={reassignTask} className="action-block">
                    <input type="hidden" name="taskId" value={task.id} />
                    <Field id="assigneeId" label={isHeadHere ? "Team member" : "Owner"}
                      hint={task.departmentId ? `Only people in ${task.department?.name ?? "this department"} are listed. The new owner is notified.` : "This task has no department, so it can only go back to its creator."}>
                      <select id="assigneeId" name="assigneeId" defaultValue={task.assigneeId}>
                        {reassignTo.map((p) => <option key={p.id} value={p.id}>{p.name}{p.isHead ? " (Department head)" : ""}{p.id === task.assigneeId ? " (current)" : ""}</option>)}
                      </select>
                    </Field>
                    <div><SubmitButton className="quiet sm">{isHeadHere ? "Assign" : "Reassign"}</SubmitButton></div>
                  </form>
                </div>
              </details>
            )}

            {reviewers.length > 0 && (
              <details className="disclosure">
                <summary>{task.reviewerId ? "Change reviewer" : "Ask for a review"}</summary>
                <div className="disclosure-body">
                  <form action={setReviewer} className="action-block">
                    <input type="hidden" name="taskId" value={task.id} />
                    <Field id="reviewerId" label="Reviewer" hint="The task is done only when this person approves it. They must be the creator or a department head, and not the owner.">
                      <select id="reviewerId" name="reviewerId" defaultValue={task.reviewerId ?? ""}>
                        {task.status !== "IN_REVIEW" && <option value="">No review needed</option>}
                        {reviewers.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}
                      </select>
                    </Field>
                    <div><SubmitButton className="quiet sm">Save reviewer</SubmitButton></div>
                  </form>
                </div>
              </details>
            )}

            {task.creatorId === user.id && (
              <details className="disclosure">
                <summary>Edit task</summary>
                <div className="disclosure-body">
                  <form action={editTask} className="action-block">
                    <input type="hidden" name="taskId" value={task.id} />
                    <Field id="edit-title" label="Title" required>
                      <input id="edit-title" name="title" defaultValue={task.title} maxLength={200} required />
                    </Field>
                    <Field id="edit-description" label="Description">
                      <textarea id="edit-description" name="description" defaultValue={task.description ?? ""} rows={4} maxLength={5000} />
                    </Field>
                    <Field id="edit-startAt" label="Start date"><input id="edit-startAt" name="startAt" type="date" defaultValue={dueStr(task.startAt)} /></Field>
                    <Field id="edit-dueAt" label="Due date"><input id="edit-dueAt" name="dueAt" type="date" defaultValue={dueStr(task.dueAt)} /></Field>
                    <div><SubmitButton className="quiet sm">Save changes</SubmitButton></div>
                  </form>
                </div>
              </details>
            )}
          </section>}
          <AttachmentsCard type="task" id={task.id} userId={user.id} status={task.status} />
        </aside>
      </div>
    </Shell>
  );
}
