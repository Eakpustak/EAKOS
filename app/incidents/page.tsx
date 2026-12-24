import { can } from "@/lib/permissions";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Plus } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { PageHeader } from "@/lib/ui";

import { IncidentTable } from "@/lib/incident-ui";
import { Pager, Segmented, listHref, pageParam, param } from "@/lib/list-ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Incidents" };
const PAGE_SIZE = 25;
type SP = Record<string, string | string[] | undefined>;
const UNRESOLVED = ["OPEN", "INVESTIGATING", "IDENTIFIED", "MONITORING"] as const;

export default async function Incidents(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  if (!can(user, "tech.incidents.read")) redirect("/");
  const views: [string, string][] = [["open", "Open"], ["mine", "Assigned to me"], ["resolved", "Resolved"], ["all", "All"]];
  const view = views.some(([k]) => k === param(searchParams.view)) ? param(searchParams.view) : "open";
  const page = pageParam(searchParams.page);
  const whereFor = (v: string): Prisma.IncidentWhereInput =>
    v === "mine" ? { assigneeId: user.id, status: { in: [...UNRESOLVED] } }
    : v === "resolved" ? { status: { in: ["RESOLVED", "CLOSED"] } }
    : v === "all" ? {} : { status: { in: [...UNRESOLVED] } };
  const where = whereFor(view);
  const [total, rows, openN, mineN] = await Promise.all([
    db.incident.count({ where }),
    db.incident.findMany({
      where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
      select: { id: true, title: true, severity: true, status: true, createdAt: true, assignee: { select: { displayName: true } }, asset: { select: { name: true } } },
    }),
    db.incident.count({ where: whereFor("open") }),
    db.incident.count({ where: whereFor("mine") }),
  ]);
  return (
    <Shell>
      <PageHeader title="Incidents" description="Technology incidents and automatic records from monitoring. Never put passwords or customer data in an incident."
        actions={can(user, "tech.incidents.report") && <Link className="btn" href="/incidents/new"><Plus className="ic" aria-hidden="true" />Report incident</Link>} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <Segmented label="Incident view" items={views.map(([k, l]) => ({ label: l, href: listHref("/incidents", { view: k }), active: k === view, count: k === "open" ? openN : k === "mine" ? mineN : undefined }))} />
      <IncidentTable rows={rows} emptyAction={view !== "resolved" && can(user, "tech.incidents.report") && <Link className="btn" href="/incidents/new"><Plus className="ic" aria-hidden="true" />Report incident</Link>} empty={view === "resolved" ? "Nothing has been resolved yet." : "No incidents here."} />
      <Pager page={page} total={total} pageSize={PAGE_SIZE} href={(p) => listHref("/incidents", { view, page: p > 1 ? p : null })} />
    </Shell>
  );
}
