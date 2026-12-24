import Link from "next/link";
import { Plus } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash, TaskTable } from "@/lib/task-ui";
import { Field, PageHeader } from "@/lib/ui";
import { OPEN_STATUSES, PRIORITIES, PRIORITY_LABEL, STATUSES, STATUS_LABEL, parseDueDate, todayStr, visibleTaskWhere } from "@/lib/tasks";
import { Pager, Segmented, listHref, pageParam, param } from "@/lib/list-ui";
import { SubmitButton } from "@/lib/submit-button";
import { helpedTaskWhere } from "@/lib/task-helpers";
import { ackPendingWhere } from "@/lib/task-ack";

export const dynamic = "force-dynamic";
export const metadata = { title: "Tasks" };
const PAGE_SIZE = 25;
type SP = Record<string, string | string[] | undefined>;

export default async function Tasks(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const isHead = user.memberships.some((m) => m.type === "HEAD");
  const scopes = [["mine", "Assigned to me"], ["created", "Created by me"], ["helping", "Helping"], ["unconfirmed", "Not confirmed"], ...(isHead ? [["team", "My departments"] as [string, string]] : []), ["all", "Everything I can see"]] as [string, string][];
  const scope = scopes.some(([k]) => k === param(searchParams.scope)) ? param(searchParams.scope) : "mine";
  const status = (STATUSES as readonly string[]).includes(param(searchParams.status)) ? param(searchParams.status) : "";
  const priority = (PRIORITIES as readonly string[]).includes(param(searchParams.priority)) ? param(searchParams.priority) : "";
  const due = ["overdue", "week", "none"].includes(param(searchParams.due)) ? param(searchParams.due) : "";
  const q = param(searchParams.q, 80);
  const page = pageParam(searchParams.page);

  const today = parseDueDate(todayStr())!;
  const weekEnd = new Date(today.getTime() + 7 * 86_400_000);
  const heads = user.memberships.filter((m) => m.type === "HEAD").map((m) => m.departmentId);
  const and: Prisma.TaskWhereInput[] = [scope === "helping" ? helpedTaskWhere(user) : visibleTaskWhere(user)];
  if (scope === "mine") and.push({ assigneeId: user.id });
  if (scope === "created") and.push({ creatorId: user.id });
  // Work given to others (by me, or in a department I head) that its owner has not confirmed seeing.
  if (scope === "unconfirmed") and.push({ ...ackPendingWhere, assigneeId: { not: user.id } });
  if (scope === "team") and.push({ departmentId: { in: heads } });
  if (status) and.push({ status: status as (typeof STATUSES)[number] });
  if (priority) and.push({ priority: priority as (typeof PRIORITIES)[number] });
  if (due === "overdue") and.push({ dueAt: { lt: today }, status: { in: [...OPEN_STATUSES] } });
  if (due === "week") and.push({ dueAt: { gte: today, lte: weekEnd }, status: { in: [...OPEN_STATUSES] } });
  if (due === "none") and.push({ dueAt: null });
  if (q) and.push({ title: { contains: q, mode: "insensitive" } });
  const where = { AND: and };

  const [total, rows] = await Promise.all([
    db.task.count({ where }),
    db.task.findMany({
      where, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
      orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
      select: { id: true, title: true, status: true, priority: true, dueAt: true, ackRequired: true, acknowledgedAt: true, assignee: { select: { displayName: true } } },
    }),
  ]);
  const keep = { scope, status, priority, due, q };
  const href = (p: number) => listHref("/tasks", { ...keep, page: p > 1 ? p : null });

  return (
    <Shell>
      <PageHeader title="Tasks" description="Work assigned to you, work you gave to others, and your departments' work if you head one."
        actions={<span className="btn-row"><Link className="btn quiet" href="/tasks/recurring">Recurring</Link><Link className="btn" href="/tasks/new"><Plus className="ic" aria-hidden="true" />New task</Link></span>} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <Segmented label="Task scope" items={scopes.map(([k, l]) => ({ label: l, href: listHref("/tasks", { scope: k }), active: k === scope }))} />
      <form className="filters card" method="get" action="/tasks">
        <input type="hidden" name="scope" value={scope} />
        <Field id="q" label="Search title"><input id="q" name="q" defaultValue={q} maxLength={80} /></Field>
        <Field id="status" label="Status">
          <select id="status" name="status" defaultValue={status}><option value="">Any</option>{STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select>
        </Field>
        <Field id="priority" label="Priority">
          <select id="priority" name="priority" defaultValue={priority}><option value="">Any</option>{PRIORITIES.map((s) => <option key={s} value={s}>{PRIORITY_LABEL[s]}</option>)}</select>
        </Field>
        <Field id="due" label="Due">
          <select id="due" name="due" defaultValue={due}><option value="">Any</option><option value="overdue">Overdue</option><option value="week">Next 7 days</option><option value="none">No due date</option></select>
        </Field>
        <div className="btn-row"><SubmitButton className="btn">Apply</SubmitButton><Link className="btn quiet" href={listHref("/tasks", { scope })}>Clear</Link></div>
      </form>
      <TaskTable rows={rows} emptyAction={!(q || status || priority || due) && <Link className="btn" href="/tasks/new"><Plus className="ic" aria-hidden="true" />New task</Link>} empty={q || status || priority || due ? "No tasks match these filters." : scope === "unconfirmed" ? "Everyone has confirmed the work you gave them." : "No tasks here yet."}>
        <Pager page={page} total={total} pageSize={PAGE_SIZE} href={href} />
      </TaskTable>
    </Shell>
  );
}
