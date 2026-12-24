import Link from "next/link";
import { Plus } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { EmptyState, PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { ConfirmSubmit } from "@/lib/confirm";
import { fmtDate } from "@/lib/tasks";
import { describeRule, type Frequency } from "@/lib/task-schedules";
import { changeSchedule } from "./actions";
import { Repeat } from "lucide-react";

export const dynamic = "force-dynamic";
export const metadata = { title: "Recurring tasks" };

/** Recurring tasks this person created, owns, or whose department they head. */
export default async function Recurring(props: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const heads = user.memberships.filter((m) => m.type === "HEAD").map((m) => m.departmentId);
  const rows = await db.taskSchedule.findMany({
    where: { OR: [{ creatorId: user.id }, { assigneeId: user.id }, ...(heads.length ? [{ departmentId: { in: heads } }] : [])] },
    orderBy: [{ active: "desc" }, { nextDueOn: "asc" }], take: 200,
    include: { assignee: { select: { displayName: true } }, department: { select: { name: true } } },
  });
  const canChange = (s: { creatorId: string; departmentId: string | null }) => s.creatorId === user.id || (!!s.departmentId && heads.includes(s.departmentId));
  return (
    <Shell>
      <PageHeader title="Recurring tasks" crumbs={[{ label: "Tasks", href: "/tasks" }, { label: "Recurring" }]}
        description="Work that comes back on a schedule. Each time, a normal task is created for its owner."
        actions={<Link className="btn" href="/tasks/recurring/new"><Plus className="ic" aria-hidden="true" />New recurring task</Link>} />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      {rows.length === 0 ? (
        <div className="table-wrap"><EmptyState icon={Repeat} title="No recurring tasks" action={<Link className="btn" href="/tasks/recurring/new"><Plus className="ic" aria-hidden="true" />New recurring task</Link>}>Make one for weekly reports, monthly filings or anything that repeats.</EmptyState></div>
      ) : (
        <div className="table-wrap"><div className="table-scroll"><table className="responsive">
          <thead><tr><th>Task</th><th>Repeats</th><th>Owner</th><th>Next due</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{rows.map((s) => (
            <tr key={s.id}>
              <td className="primary">{s.title}{s.department && <span className="sub-line muted">{s.department.name}</span>}</td>
              <td data-label="Repeats">{describeRule({ frequency: s.frequency as Frequency, interval: s.interval, anchorDay: s.anchorDay })}{s.leadDays ? ` · created ${s.leadDays} day${s.leadDays > 1 ? "s" : ""} ahead` : ""}</td>
              <td data-label="Owner">{s.assignee.displayName}</td>
              <td data-label="Next due">{fmtDate(s.nextDueOn)}</td>
              <td data-label="Status">{s.active ? "Active" : "Paused"}</td>
              <td>{canChange(s) && (
                <span className="btn-row">
                  <form action={changeSchedule}><input type="hidden" name="id" value={s.id} /><input type="hidden" name="op" value={s.active ? "pause" : "resume"} /><SubmitButton className="quiet sm">{s.active ? "Pause" : "Resume"}</SubmitButton></form>
                  <form action={changeSchedule}><input type="hidden" name="id" value={s.id} /><input type="hidden" name="op" value="delete" /><ConfirmSubmit danger label="Delete" title="Delete this recurring task?" message="No more tasks will be made from it. Tasks it already made stay." confirmLabel="Delete" /></form>
                </span>
              )}</td>
            </tr>
          ))}</tbody>
        </table></div></div>
      )}
    </Shell>
  );
}
