import { randomUUID } from "node:crypto";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { Field, PageHeader } from "@/lib/ui";
import { MAX_DESCRIPTION, canCreateFromHandover } from "@/lib/projects";
import { loadAssignmentDirectory } from "@/lib/assignment-server";
import { defaultAssigneeId, defaultDepartmentId } from "@/lib/assignment";
import { AssigneePicker } from "@/lib/assignee-picker";
import { createProject } from "../actions";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "New project" };

type P = { error?: string; status?: string; name?: string; description?: string; departmentId?: string; handoverId?: string; ownerId?: string; dueAt?: string; clientToken?: string };

export default async function NewProject(props: { searchParams: Promise<P> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const v = searchParams;
  if (user.memberships.length === 0 && user.systemRole !== "ADMIN") redirect("/projects");

  let handover = null as Awaited<ReturnType<typeof db.handover.findUnique>>;
  if (v.handoverId) {
    handover = await db.handover.findUnique({ where: { id: v.handoverId } });
    if (!handover || handover.receiverId !== user.id) redirect("/projects");
    const existing = await db.project.findUnique({ where: { handoverId: handover.id }, select: { id: true } });
    const ok = canCreateFromHandover(user, handover, !!existing);
    if (!ok.ok) redirect(existing ? `/projects/${existing.id}` : `/handovers/${handover.id}?error=${encodeURIComponent(ok.message)}`);
  }
  // With a handover the department is fixed by it. Otherwise: department first (an administrator may pick any), then that department's people.
  const directory = handover ? [] : await loadAssignmentDirectory(user);
  const departmentId = handover?.toDepartmentId ?? defaultDepartmentId(user, directory, v.departmentId, user.memberships.find((m) => m.isPrimary)?.departmentId);
  const people = handover
    ? await db.user.findMany({ where: { status: "ACTIVE", memberships: { some: { departmentId } } }, orderBy: { displayName: "asc" }, select: { id: true, displayName: true } })
    : [];
  const defaults = Object.fromEntries(directory.map((d) => [d.id, defaultAssigneeId(user, d)]));
  const clientToken = v.clientToken || randomUUID();

  return (
    <Shell>
      <PageHeader
        title="New project"
        crumbs={[{ label: "Projects", href: "/projects" }, { label: "New project" }]}
        description={handover ? "Start delivery for the handover you accepted. The sender is notified." : "Choose the delivering department, then its delivery owner."}
      />
      <Flash error={v.error} />
      <form action={createProject} className="panel form-narrow">
        <input type="hidden" name="clientToken" value={clientToken} />
        {handover && <input type="hidden" name="handoverId" value={handover.id} />}
        <div className="form-grid">
          <div className="full"><Field id="name" label="Project name" required>
            <input id="name" name="name" maxLength={200} required defaultValue={v.name ?? handover?.title ?? ""} />
          </Field></div>
          <div className="full">
            {handover ? (
              <Field id="ownerId" label="Delivery owner" required hint="The one accountable person.">
                <select id="ownerId" name="ownerId" required defaultValue={v.ownerId && people.some((p) => p.id === v.ownerId) ? v.ownerId : user.id}>
                  {people.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}
                </select>
              </Field>
            ) : (
              <AssigneePicker
                departments={directory} defaults={defaults} currentUserId={user.id} currentUserName={user.displayName}
                initialDepartmentId={departmentId} initialAssigneeId={v.ownerId || defaults[departmentId] || user.id}
                departmentLabel="Delivering department" assigneeLabel="Delivery owner" assigneeName="ownerId" allowPersonal={false} departmentRequired
                hint="The one accountable person. Choose the department head to let them pick the owner later."
              />
            )}
          </div>
          <Field id="status" label="Starts as" hint="Planning until delivery begins; you can start it later.">
            <select id="status" name="status" defaultValue={v.status === "ACTIVE" ? "ACTIVE" : "PLANNING"}>
              <option value="PLANNING">Planning</option><option value="ACTIVE">Active (start now)</option>
            </select>
          </Field>
          <Field id="dueAt" label="Target date"><input id="dueAt" name="dueAt" type="date" defaultValue={v.dueAt ?? (handover?.dueAt ? handover.dueAt.toISOString().slice(0, 10) : "")} /></Field>
          <div className="full"><Field id="description" label="Description">
            <textarea id="description" name="description" rows={5} maxLength={MAX_DESCRIPTION} defaultValue={v.description ?? handover?.deliverable ?? ""} />
          </Field></div>
        </div>
        <div className="btn-row">
          <SubmitButton >Create project</SubmitButton>
          <Link className="btn ghost" href={handover ? `/handovers/${handover.id}` : "/projects"}>Cancel</Link>
        </div>
      </form>
    </Shell>
  );
}
