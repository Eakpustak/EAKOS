import Link from "next/link";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { ActionForm } from "@/lib/action-form";
import { Field, PageHeader } from "@/lib/ui";
import { PRIORITIES, PRIORITY_LABEL, todayStr } from "@/lib/tasks";
import { loadAssignmentDirectory } from "@/lib/assignment-server";
import { defaultAssigneeId, defaultDepartmentId } from "@/lib/assignment";
import { AssigneePicker } from "@/lib/assignee-picker";
import { SubmitButton } from "@/lib/submit-button";
import { FREQUENCIES, FREQUENCY_LABEL } from "@/lib/task-schedules";
import { createSchedule } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "New recurring task" };

export default async function NewRecurring() {
  const user = await requireUser();
  const directory = await loadAssignmentDirectory(user);
  const primary = user.memberships.find((m) => m.isPrimary)?.departmentId;
  const initialDept = defaultDepartmentId(user, directory, undefined, primary);
  const defaults = Object.fromEntries(directory.map((d) => [d.id, defaultAssigneeId(user, d)]));
  return (
    <Shell>
      <PageHeader title="New recurring task" crumbs={[{ label: "Tasks", href: "/tasks" }, { label: "Recurring", href: "/tasks/recurring" }, { label: "New" }]} />
      <ActionForm action={createSchedule} className="panel form-narrow">
        <div className="form-grid">
          <div className="full"><Field id="title" label="Title" required><input id="title" name="title" maxLength={200} required placeholder="For example: Send the weekly status report" /></Field></div>
          <div className="full"><Field id="description" label="Description"><textarea id="description" name="description" rows={4} maxLength={5000} /></Field></div>
          <div className="full">
            <AssigneePicker departments={directory} defaults={defaults} currentUserId={user.id} currentUserName={user.displayName}
              initialDepartmentId={initialDept} initialAssigneeId={initialDept ? defaults[initialDept] ?? user.id : user.id} assigneeLabel="Owner" />
          </div>
          <Field id="frequency" label="Repeats" required>
            <select id="frequency" name="frequency" defaultValue="WEEKLY">{FREQUENCIES.map((f) => <option key={f} value={f}>{FREQUENCY_LABEL[f]}</option>)}</select>
          </Field>
          <Field id="interval" label="Every" hint="1 = every time, 2 = every other day, week or month."><input id="interval" name="interval" type="number" min={1} max={12} defaultValue={1} /></Field>
          <Field id="startOn" label="First due date" required hint="Monthly tasks repeat on this day of the month."><input id="startOn" name="startOn" type="date" min={todayStr()} defaultValue={todayStr()} required /></Field>
          <Field id="leadDays" label="Create it this many days early"><input id="leadDays" name="leadDays" type="number" min={0} max={30} defaultValue={0} /></Field>
          <Field id="priority" label="Priority"><select id="priority" name="priority" defaultValue="NORMAL">{PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}</select></Field>
        </div>
        <div className="btn-row"><SubmitButton>Save</SubmitButton><Link className="btn ghost" href="/tasks/recurring">Cancel</Link></div>
      </ActionForm>
    </Shell>
  );
}
