import Link from "next/link";
import { addWait, removeWait } from "@/app/tasks/link-actions";
import { ConfirmSubmit } from "./confirm";
import { db } from "./db";
import { SubmitButton } from "./submit-button";
import { canSplitTask } from "./task-links";
import { canAccessTask, fmtDate, isOpenTask, OPEN_STATUSES, visibleTaskWhere, type SessionUser } from "./tasks";
import { Field, StatusBadge } from "./ui";

const row = { id: true, title: true, status: true, dueAt: true, creatorId: true, assigneeId: true, departmentId: true, assignee: { select: { displayName: true } } } as const;
type Row = { id: string; title: string; status: string; dueAt: Date | null; creatorId: string; assigneeId: string; departmentId: string | null; assignee: { displayName: string } };

/** The title only for someone who can open that task; its status for everyone here, because this task depends on it. */
function Line({ user, t }: { user: SessionUser; t: Row }) {
  const open = canAccessTask(user, t);
  return (
    <div className="grow">
      {open ? <Link href={`/tasks/${t.id}`}>{t.title}</Link> : <span className="muted">A task you cannot open</span>} <StatusBadge status={t.status} />
      {open && <span className="sub-line muted">{t.assignee.displayName}{t.dueAt ? ` · due ${fmtDate(t.dueAt)}` : ""}</span>}
    </div>
  );
}

/** The smaller tasks of a task, the task it belongs to, and what it waits for. The page has already checked access to `task`; `manage` is false for a helper, who only reads. */
export async function TaskLinks({ user, task, manage }: { user: SessionUser; manage: boolean; task: { id: string; status: string; parentId: string | null } }) {
  const [parent, children, waits, choices] = await Promise.all([
    task.parentId ? db.task.findUnique({ where: { id: task.parentId }, select: row }) : null,
    db.task.findMany({ where: { parentId: task.id }, orderBy: { createdAt: "asc" }, take: 50, select: row }),
    db.taskDependency.findMany({ where: { taskId: task.id }, orderBy: { createdAt: "asc" }, take: 20, select: { dependsOn: { select: row } } }),
    manage && isOpenTask(task.status) ? db.task.findMany({ where: { AND: [visibleTaskWhere(user), { id: { not: task.id }, status: { in: [...OPEN_STATUSES] }, dependents: { none: { taskId: task.id } } }] }, orderBy: { updatedAt: "desc" }, take: 100, select: { id: true, title: true } }) : [],
  ]);
  const split = manage && canSplitTask(task);
  if (!parent && !children.length && !waits.length && !split && !choices.length) return null;
  return (
    <section className="card" aria-labelledby="links-h">
      <div className="card-head"><h2 id="links-h">Related tasks</h2>{children.length > 0 && <span className="head-note num">{children.filter((c) => !isOpenTask(c.status)).length} of {children.length} finished</span>}</div>
      <div className="card-body">
        {parent && <><p className="muted m-0">Part of</p><ul className="list"><li><Line user={user} t={parent} /></li></ul></>}
        {children.length > 0 && <><p className="muted m-0">Smaller tasks</p><ul className="list">{children.map((c) => <li key={c.id}><Line user={user} t={c} /></li>)}</ul></>}
        {waits.length > 0 && (
          <><p className="muted m-0">Waits for</p><ul className="list">{waits.map(({ dependsOn: d }) => (
            <li key={d.id}><Line user={user} t={d} />
              {manage && <form action={removeWait}><input type="hidden" name="taskId" value={task.id} /><input type="hidden" name="dependsOnId" value={d.id} /><ConfirmSubmit label="Remove" title="Stop waiting for that task?" message="Neither task is deleted. The owner is no longer told when the other one is finished." confirmLabel="Remove link" /></form>}</li>
          ))}</ul></>
        )}
        {split && <p><Link className="btn quiet sm" href={`/tasks/new?parentId=${task.id}`}>Add a smaller task</Link></p>}
        {choices.length > 0 && (
          <details className="add-more"><summary>This task waits for another one</summary><div className="disclosure-body">
            <form action={addWait} className="action-block">
              <input type="hidden" name="taskId" value={task.id} />
              <Field id="dependsOnId" label="Which task" hint="The owner is told when it is finished. Your 100 most recently changed open tasks are listed."><select id="dependsOnId" name="dependsOnId" required defaultValue=""><option value="" disabled>Choose…</option>{choices.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</select></Field>
              <div><SubmitButton className="quiet sm">Save</SubmitButton></div>
            </form>
          </div></details>
        )}
      </div>
    </section>
  );
}
