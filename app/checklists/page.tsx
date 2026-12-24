import { can } from "@/lib/permissions";
import Link from "next/link";
import { ClipboardCheck, Plus } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { EmptyState, PageHeader, Person } from "@/lib/ui";
import { Progress } from "@/lib/project-ui";
import { caseProgress, caseDateLabel, caseStatusLabel, caseTypeLabel, itemOverdue, visibleCaseWhere } from "@/lib/checklists";
import { fmtDate, todayStr } from "@/lib/tasks";
import { Pager, Segmented, listHref, pageParam, param } from "@/lib/list-ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Checklists" };
const PAGE_SIZE = 25;
type SP = Record<string, string | string[] | undefined>;

export default async function Checklists(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const manage = can(user, "hr.checklists.manage");
  const view = param(searchParams.view) === "closed" ? "closed" : "open";
  const page = pageParam(searchParams.page);
  const today = todayStr();
  // The subject of a checklist never sees it; HR head sees all others; step owners see the cases they own steps in.
  const where: Prisma.PeopleCaseWhereInput = { AND: [visibleCaseWhere(user), view === "open" ? { status: "OPEN" } : { status: { not: "OPEN" } }] };
  const [total, rows] = await Promise.all([
    db.peopleCase.count({ where }),
    db.peopleCase.findMany({
      where, orderBy: view === "open" ? [{ effectiveDate: "asc" }] : [{ closedAt: "desc" }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
      select: { id: true, type: true, status: true, effectiveDate: true, subject: { select: { displayName: true } }, items: { select: { status: true, dueAt: true, ownerId: true } } },
    }),
  ]);
  return (
    <Shell>
      <PageHeader title="Checklists" description="Onboarding and offboarding steps, each with one responsible person. You never see a checklist about yourself."
        actions={manage && <Link className="btn" href="/checklists/new"><Plus className="ic" aria-hidden="true" />New checklist</Link>} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <Segmented label="Checklist state" items={[{ label: "Open", href: listHref("/checklists", {}), active: view === "open" }, { label: "Closed", href: listHref("/checklists", { view: "closed" }), active: view === "closed" }]} />
      <div className="table-wrap" style={{ marginTop: ".9rem" }}>
        {rows.length === 0 ? (
          <EmptyState icon={ClipboardCheck} title={view === "open" ? "No open checklists" : "No closed checklists"} action={manage && view === "open" && <Link className="btn" href="/checklists/new"><Plus className="ic" aria-hidden="true" />New checklist</Link>}>{manage ? "Start one when someone joins or leaves." : "A checklist appears here when you are given a step in it."}</EmptyState>
        ) : (
          <div className="table-scroll">
            <table className="responsive">
              <thead><tr><th>Person</th><th>Type</th><th>Date</th><th>Progress</th><th>{view === "open" ? "Your open steps" : "Outcome"}</th></tr></thead>
              <tbody>
                {rows.map((c) => {
                  const p = caseProgress(c.items);
                  const mine = c.items.filter((i) => i.ownerId === user.id && i.status === "OPEN");
                  const late = c.items.some((i) => itemOverdue(i, today));
                  return (
                    <tr key={c.id}>
                      <td className="primary"><Link className="row-link" href={`/checklists/${c.id}`}><Person name={c.subject.displayName} /></Link></td>
                      <td data-label="Type">{caseTypeLabel(c.type)}</td>
                      <td data-label={caseDateLabel(c.type)} className="num">{fmtDate(c.effectiveDate)}</td>
                      <td data-label="Progress"><Progress done={p.done} total={p.total} pct={p.pct} />{late && c.status === "OPEN" && <span className="sub-line overdue">A step is overdue</span>}</td>
                      <td data-label="Steps" className="num">{view === "open" ? mine.length : caseStatusLabel(c.status)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={page} total={total} pageSize={PAGE_SIZE} href={(p) => listHref("/checklists", { view: view === "closed" ? "closed" : "", page: p > 1 ? p : null })} />
      </div>
    </Shell>
  );
}
