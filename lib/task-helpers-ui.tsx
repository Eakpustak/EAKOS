import { addHelper, removeHelper } from "@/app/tasks/helper-actions";
import { ConfirmSubmit } from "./confirm";
import { db } from "./db";
import { SubmitButton } from "./submit-button";
import { canSetHelpers, MAX_HELPERS } from "./task-helpers";
import type { SessionUser } from "./tasks";
import { Field, Person } from "./ui";

type T = { id: string; creatorId: string; assigneeId: string; departmentId: string | null; status: string; helpers: { userId: string; user: { displayName: string } }[] };

/** The page has already checked that `user` may open the task. */
export async function TaskHelpers({ user, task }: { user: SessionUser; task: T }) {
  const add = canSetHelpers(user, task) && task.helpers.length < MAX_HELPERS, remove = canSetHelpers(user, { ...task, status: "TODO" });
  const people = add ? await db.user.findMany({
    where: { status: "ACTIVE", id: { notIn: [task.assigneeId, ...task.helpers.map((h) => h.userId)] }, memberships: { some: { departmentId: task.departmentId! } } },
    orderBy: { displayName: "asc" }, select: { id: true, displayName: true },
  }) : [];
  if (!task.helpers.length && !people.length) return null;
  return (
    <section className="card" aria-labelledby="help-h">
      <div className="card-head"><h2 id="help-h">Helpers</h2></div>
      <div className="card-body">
        {task.helpers.length === 0 ? <p className="muted m-0">Nobody is helping on this task.</p> : (
          <ul className="list">{task.helpers.map((h) => (
            <li key={h.userId}><div className="grow"><Person name={h.user.displayName} /></div>
              {(remove || h.userId === user.id) && <form action={removeHelper}><input type="hidden" name="taskId" value={task.id} /><input type="hidden" name="userId" value={h.userId} /><ConfirmSubmit label={h.userId === user.id ? "Stop helping" : "Remove"} title="Remove this helper?" message="They can no longer open the task, unless they have another reason to. Their comments, files and logged time stay." confirmLabel="Remove" /></form>}
            </li>
          ))}</ul>
        )}
        {people.length > 0 && (
          <details className="add-more"><summary>Add a helper</summary><div className="disclosure-body">
            <form action={addHelper} className="action-block">
              <input type="hidden" name="taskId" value={task.id} />
              <Field id="helper" label="Who" hint="They can read everything on this task, comment, attach files and log time. The owner stays responsible."><select id="helper" name="userId" required defaultValue=""><option value="" disabled>Choose…</option>{people.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}</select></Field>
              <div><SubmitButton className="quiet sm">Add helper</SubmitButton></div>
            </form>
          </div></details>
        )}
      </div>
    </section>
  );
}
