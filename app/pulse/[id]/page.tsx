import { redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { PageHeader } from "@/lib/ui";
import { canEditPulse, isPulseAdmin } from "@/lib/pulse";
import { isPulseContributor } from "@/lib/pulse-server";
import { PulseForm, PulseStatusBadge } from "@/lib/pulse-ui";
import { loadPulseFormOptions } from "@/lib/pulse-form-data";
import { todayStr } from "@/lib/tasks";
import { savePulse } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Edit company update" };

export default async function EditPulse(
  props: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const user = await requireUser();
  const contributor = await isPulseContributor(user.id);
  const row = await db.pulseUpdate.findUnique({ where: { id: params.id } });
  // Same redirect for missing and not-yours so ids cannot be probed.
  if (!row || !canEditPulse(user, contributor, row)) redirect("/pulse/manage");
  const opts = await loadPulseFormOptions(user);
  // A project or client already on the row stays selectable even if the editor could not pick it themselves.
  const projects = row.projectId && !opts.projects.some((p) => p.id === row.projectId)
    ? [...opts.projects, ...(await db.project.findMany({ where: { id: row.projectId }, select: { id: true, name: true } }))] : opts.projects;
  const saved = {
    id: row.id, title: row.title, summary: row.summary, category: row.category, eventAt: row.eventAt.toISOString().slice(0, 10), eventTime: row.eventTime ?? "",
    linkUrl: row.linkUrl ?? "", linkLabel: row.linkLabel ?? "", projectId: row.projectId ?? "", clientId: row.clientId ?? "", departmentId: row.departmentId ?? "",
    scheduleDate: row.publishAt ? row.publishAt.toISOString().slice(0, 10) : "",
  };
  return (
    <Shell>
      <PageHeader title="Edit company update" crumbs={[{ label: "Company Pulse", href: "/pulse" }, { label: "Manage", href: "/pulse/manage" }, { label: "Edit" }]}>
        <div className="meta-row"><PulseStatusBadge status={row.status} /></div>
      </PageHeader>
      <Flash error={searchParams.error} />
      <PulseForm action={savePulse} values={{ ...saved, ...Object.fromEntries(Object.entries(searchParams).filter(([k, v]) => k in saved && v !== undefined)) }}
        canPublish={isPulseAdmin(user)} projects={projects} clients={opts.clients} departments={opts.departments} today={todayStr()} />
    </Shell>
  );
}
