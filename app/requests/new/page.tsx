import { randomUUID } from "node:crypto";
import Link from "next/link";
import { Shell } from "@/lib/shell";
import { ActionForm } from "@/lib/action-form";
import { MAX_REQUEST_TEXT, MAX_REQUEST_TITLE, REQUEST_TYPE_LABEL, REQUEST_TYPES } from "@/lib/approval-requests";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { param } from "@/lib/list-ui";
import { OPEN_PROJECT_STATUSES, visibleProjectWhere } from "@/lib/projects";
import { SubmitButton } from "@/lib/submit-button";
import { Field, PageHeader } from "@/lib/ui";
import { createRequest } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "New request" };

export default async function NewRequest(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const [heads, projects] = await Promise.all([
    db.user.findMany({
      where: { id: { not: user.id }, status: "ACTIVE", memberships: { some: { type: "HEAD" } } }, orderBy: { displayName: "asc" },
      select: { id: true, displayName: true, memberships: { where: { type: "HEAD" }, select: { department: { select: { name: true } } } } },
    }),
    db.project.findMany({ where: { AND: [visibleProjectWhere(user), { status: { in: OPEN_PROJECT_STATUSES } }] }, orderBy: { name: "asc" }, take: 200, select: { id: true, name: true } }),
  ]);
  const wanted = param(searchParams.projectId, 60), projectId = projects.some((p) => p.id === wanted) ? wanted : "";
  const people = heads.map((h) => <option key={h.id} value={h.id}>{h.displayName} ({h.memberships.map((m) => m.department.name).join(", ")})</option>);
  return (
    <Shell>
      <PageHeader title="New request" crumbs={[{ label: "Requests", href: "/requests" }, { label: "New" }]} description="Only you and the approvers you name can read it. An approval is a recorded decision: someone still has to carry it out." />
      <ActionForm action={createRequest} className="panel form-narrow">
        <input type="hidden" name="clientToken" value={randomUUID()} />
        <div className="form-grid">
          <Field id="type" label="What is it about" required><select id="type" name="type" required defaultValue={projectId ? "SCOPE_CHANGE" : ""}><option value="" disabled>Choose…</option>{REQUEST_TYPES.map((t) => <option key={t} value={t}>{REQUEST_TYPE_LABEL[t]}</option>)}</select></Field>
          <Field id="projectId" label="Project" hint="Only for a change to a project. Its members see the title and the result."><select id="projectId" name="projectId" defaultValue={projectId}><option value="">None</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          <div className="full"><Field id="title" label="Title" required><input id="title" name="title" minLength={3} maxLength={MAX_REQUEST_TITLE} required /></Field></div>
          <div className="full"><Field id="details" label="What you need, and why" required hint="Never write passwords or keys here."><textarea id="details" name="details" rows={6} minLength={10} maxLength={MAX_REQUEST_TEXT} required /></Field></div>
          <Field id="approverIds" label="Who approves it" required><select id="approverIds" name="approverIds" required defaultValue=""><option value="" disabled>Choose…</option>{people}</select></Field>
          <Field id="approver2" label="Then"><select id="approver2" name="approver2" defaultValue=""><option value="">Nobody else</option>{people}</select></Field>
          <Field id="approver3" label="Then"><select id="approver3" name="approver3" defaultValue=""><option value="">Nobody else</option>{people}</select></Field>
        </div>
        <div className="btn-row"><SubmitButton>Send request</SubmitButton><Link className="btn ghost" href="/requests">Cancel</Link></div>
      </ActionForm>
    </Shell>
  );
}
