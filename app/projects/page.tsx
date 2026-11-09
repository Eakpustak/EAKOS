import Link from "next/link";
import { Plus } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { Field, PageHeader } from "@/lib/ui";
import { OPEN_PROJECT_STATUSES, PROJECT_STATUSES, PROJECT_STATUS_LABEL, visibleProjectWhere } from "@/lib/projects";
import { ProjectTable } from "@/lib/project-ui";
import { Pager, Segmented, listHref, pageParam, param } from "@/lib/list-ui";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";
const PAGE_SIZE = 25;
type SP = Record<string, string | string[] | undefined>;

export default async function Projects({ searchParams }: { searchParams: SP }) {
  const user = await requireUser();
  const scopes: [string, string][] = [["mine", "My projects"], ["all", "Everything I can see"]];
  const scope = param(searchParams.scope) === "all" ? "all" : "mine";
  const status = param(searchParams.status);
  const statusOk = (PROJECT_STATUSES as readonly string[]).includes(status) ? status : status === "all" ? "all" : "open";
  const q = param(searchParams.q, 80);
  const page = pageParam(searchParams.page);

  const and: Prisma.ProjectWhereInput[] = [visibleProjectWhere(user)];
  if (scope === "mine") and.push({ OR: [{ ownerId: user.id }, { members: { some: { userId: user.id } } }] });
  if (statusOk === "open") and.push({ status: { in: [...OPEN_PROJECT_STATUSES] } });
  else if (statusOk !== "all") and.push({ status: statusOk as (typeof PROJECT_STATUSES)[number] });
  if (q) and.push({ name: { contains: q, mode: "insensitive" } });
  const where = { AND: and };
  const [total, rows] = await Promise.all([
    db.project.count({ where }),
    db.project.findMany({
      where, orderBy: [{ updatedAt: "desc" }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
      select: { id: true, name: true, status: true, dueAt: true, owner: { select: { displayName: true } }, department: { select: { name: true } }, milestones: { select: { status: true } } },
    }),
  ]);
  const keep = { scope, status: statusOk === "open" ? "" : statusOk, q };
  return (
    <Shell>
      <PageHeader title="Projects" description="Delivery work with an owner, members and milestones. You see projects you own, belong to, created, or that your department (as head) runs."
        actions={user.memberships.length > 0 && <Link className="btn" href="/projects/new"><Plus className="ic" aria-hidden="true" />New project</Link>} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <Segmented label="Project scope" items={scopes.map(([k, l]) => ({ label: l, href: listHref("/projects", { scope: k === "all" ? "all" : "" }), active: k === scope }))} />
      <form className="filters card" method="get" action="/projects">
        <input type="hidden" name="scope" value={scope} />
        <Field id="q" label="Search name"><input id="q" name="q" defaultValue={q} maxLength={80} /></Field>
        <Field id="status" label="Status">
          <select id="status" name="status" defaultValue={statusOk}><option value="open">Open (active, on hold)</option><option value="all">All</option>{PROJECT_STATUSES.map((s) => <option key={s} value={s}>{PROJECT_STATUS_LABEL[s]}</option>)}</select>
        </Field>
        <div className="btn-row"><SubmitButton className="btn">Apply</SubmitButton><Link className="btn quiet" href={listHref("/projects", { scope: scope === "all" ? "all" : "" })}>Clear</Link></div>
      </form>
      <ProjectTable rows={rows} empty={q || statusOk !== "open" ? "No project matches these filters." : "No projects here yet."} />
      <Pager page={page} total={total} pageSize={PAGE_SIZE} href={(p) => listHref("/projects", { ...keep, page: p > 1 ? p : null })} />
    </Shell>
  );
}
