import Link from "next/link";
import { Plus } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { Field, PageHeader } from "@/lib/ui";
import { PROJECT_VIEWS, projectView, visibleProjectWhere } from "@/lib/projects";
import { ProjectTable } from "@/lib/project-ui";
import { Pager, Segmented, listHref, pageParam, param } from "@/lib/list-ui";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Projects" };
const PAGE_SIZE = 25;
type SP = Record<string, string | string[] | undefined>;

export default async function Projects(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const scopes: [string, string][] = [["mine", "My projects"], ["all", "Everything I can see"]];
  const scope = param(searchParams.scope) === "all" ? "all" : "mine";
  const view = projectView(param(searchParams.view));
  const q = param(searchParams.q, 80);
  const page = pageParam(searchParams.page);

  const and: Prisma.ProjectWhereInput[] = [visibleProjectWhere(user)];
  if (scope === "mine") and.push({ OR: [{ ownerId: user.id }, { members: { some: { userId: user.id } } }] });
  // Completed projects are never hidden: they have their own tab, and Maintenance has one too.
  if (view.key !== "all") and.push({ status: { in: [...view.statuses] } });
  if (q) and.push({ name: { contains: q, mode: "insensitive" } });
  const where = { AND: and };
  const [total, rows, counts] = await Promise.all([
    db.project.count({ where }),
    db.project.findMany({
      where, orderBy: [{ updatedAt: "desc" }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
      select: { id: true, name: true, status: true, health: true, dueAt: true, owner: { select: { displayName: true } }, department: { select: { name: true } }, milestones: { select: { status: true } } },
    }),
    db.project.groupBy({ by: ["status"], where: { AND: and.filter((c) => !("status" in c)) }, _count: { _all: true } }),
  ]);
  const countFor = (statuses: readonly string[]) => counts.filter((c) => statuses.includes(c.status)).reduce((n, c) => n + c._count._all, 0);
  const keep = { scope, view: view.key === "open" ? "" : view.key, q };
  return (
    <Shell>
      <PageHeader title="Projects" description="Delivery work with an owner, members and milestones. Completed projects stay here with their full history and can move into Maintenance for support work."
        actions={(user.memberships.length > 0 || user.systemRole === "ADMIN") && <Link className="btn" href="/projects/new"><Plus className="ic" aria-hidden="true" />New project</Link>} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <Segmented label="Project scope" items={scopes.map(([k, l]) => ({ label: l, href: listHref("/projects", { scope: k === "all" ? "all" : "" }), active: k === scope }))} />
      <Segmented label="Project stage" items={PROJECT_VIEWS.map((v) => ({
        label: `${v.label} (${countFor(v.statuses)})`, href: listHref("/projects", { scope: scope === "all" ? "all" : "", view: v.key === "open" ? "" : v.key, q }), active: v.key === view.key,
      }))} />
      <form className="filters card" method="get" action="/projects">
        <input type="hidden" name="scope" value={scope} />
        <Field id="q" label="Search name"><input id="q" name="q" defaultValue={q} maxLength={80} /></Field>
        <input type="hidden" name="view" value={view.key} />
        <div className="btn-row"><SubmitButton className="btn">Apply</SubmitButton><Link className="btn quiet" href={listHref("/projects", { scope: scope === "all" ? "all" : "" })}>Clear</Link></div>
      </form>
      <ProjectTable rows={rows} emptyAction={!q && view.key === "open" && (user.memberships.length > 0 || user.systemRole === "ADMIN") && <Link className="btn" href="/projects/new"><Plus className="ic" aria-hidden="true" />New project</Link>} empty={q || view.key !== "open" ? "No project matches these filters." : "No projects here yet."} />
      <Pager page={page} total={total} pageSize={PAGE_SIZE} href={(p) => listHref("/projects", { ...keep, page: p > 1 ? p : null })} />
    </Shell>
  );
}
