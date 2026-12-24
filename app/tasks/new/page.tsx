import { randomUUID } from "node:crypto";
import Link from "next/link";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { ActionForm } from "@/lib/action-form";
import { Alert, Field, PageHeader } from "@/lib/ui";
import { canSplitTask } from "@/lib/task-links";
import { canAccessTask, PRIORITIES, PRIORITY_LABEL } from "@/lib/tasks";
import { db } from "@/lib/db";
import { loadAssignmentDirectory } from "@/lib/assignment-server";
import { defaultAssigneeId, defaultDepartmentId } from "@/lib/assignment";
import { AssigneePicker } from "@/lib/assignee-picker";
import { createTask } from "../actions";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "New task" };

type NewTaskParams = {
  title?: string; description?: string; assigneeId?: string;
  departmentId?: string; priority?: string; startAt?: string; dueAt?: string; clientToken?: string; parentId?: string;
};

export default async function NewTask(props: { searchParams: Promise<NewTaskParams> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const v = searchParams;
  // Only the departments this person may assign into, each with its own people: nobody from an unrelated department is offered.
  const directory = await loadAssignmentDirectory(user);
  const larger = v.parentId ? await db.task.findUnique({ where: { id: v.parentId } }) : null;
  // Missing, not theirs to open, closed or already a smaller task: a normal new task form.
  const parent = larger && canAccessTask(user, larger) && canSplitTask(larger) ? larger : null;
  const primary = user.memberships.find((m) => m.isPrimary)?.departmentId;
  const initialDept = v.departmentId !== undefined ? v.departmentId : parent?.departmentId && directory.some((d) => d.id === parent.departmentId) ? parent.departmentId : defaultDepartmentId(user, directory, undefined, primary);
  const defaults = Object.fromEntries(directory.map((d) => [d.id, defaultAssigneeId(user, d)]));
  const initialAssignee = v.assigneeId || (initialDept ? defaults[initialDept] ?? user.id : user.id);
  // Reuse the same clientToken across a failed-and-retried submission so retry-safety still applies.
  const clientToken = v.clientToken || randomUUID();
  return (
    <Shell>
      <PageHeader
        title="New task"
        crumbs={[{ label: "Tasks", href: "/tasks" }, { label: "New task" }]}
        description="Choose the department first, then the person. Give work to a department head and they review it and assign it to their team."
      />
      <ActionForm action={createTask} className="panel form-narrow">
        <p className="form-legend"><span className="req" aria-hidden="true">*</span> Required field</p>
        <input type="hidden" name="clientToken" value={clientToken} />
        {parent && <><input type="hidden" name="parentId" value={parent.id} /><Alert kind="info">{`Part of: ${parent.title}. Its owner must be able to finish this on their own; they do not get access to the larger task.`}</Alert></>}
        <div className="form-grid">
          <div className="full"><Field id="title" label="Title" required>
            <input id="title" name="title" defaultValue={v.title ?? ""} maxLength={200} required placeholder="What needs to happen?" />
          </Field></div>
          <div className="full"><Field id="description" label="Description">
            <textarea id="description" name="description" defaultValue={v.description ?? ""} rows={5} maxLength={5000} placeholder="Context, links or acceptance notes (optional)" />
          </Field></div>
          <div className="full">
            <AssigneePicker
              departments={directory} defaults={defaults} currentUserId={user.id} currentUserName={user.displayName}
              initialDepartmentId={initialDept} initialAssigneeId={initialAssignee} assigneeLabel="Owner"
            />
          </div>
          <Field id="priority" label="Priority">
            <select id="priority" name="priority" defaultValue={v.priority || "NORMAL"}>
              {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
            </select>
          </Field>
          <Field id="startAt" label="Start date"><input id="startAt" name="startAt" type="date" defaultValue={v.startAt ?? ""} /></Field>
          <Field id="dueAt" label="Due date"><input id="dueAt" name="dueAt" type="date" defaultValue={v.dueAt ?? ""} /></Field>
        </div>
        <div className="btn-row">
          <SubmitButton >Create task</SubmitButton>
          <Link className="btn ghost" href="/tasks">Cancel</Link>
        </div>
      </ActionForm>
    </Shell>
  );
}
