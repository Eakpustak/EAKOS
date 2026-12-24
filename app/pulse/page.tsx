import Link from "next/link";
import { Settings2 } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { PageHeader } from "@/lib/ui";
import { Pager, Segmented, listHref, pageParam, param } from "@/lib/list-ui";
import { PULSE_CATEGORIES, categoryLabel, canWritePulse, groupFeed, livePulseWhere } from "@/lib/pulse";
import { isPulseContributor } from "@/lib/pulse-server";
import { PulseFeed } from "@/lib/pulse-ui";
import { todayStr } from "@/lib/tasks";

export const dynamic = "force-dynamic";
export const metadata = { title: "Company Pulse" };
const PAGE_SIZE = 30;
type SP = Record<string, string | string[] | undefined>;

/** Company Pulse: what is happening in the company, in plain business terms. Everyone signed in sees published updates only. */
export default async function Pulse(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const now = new Date();
  const today = todayStr();
  const cat = (PULSE_CATEGORIES as readonly string[]).includes(param(searchParams.category)) ? param(searchParams.category) : "";
  const page = pageParam(searchParams.page);
  const where = { AND: [livePulseWhere(now), ...(cat ? [{ category: cat as (typeof PULSE_CATEGORIES)[number] }] : [])] };
  const [contributor, total, rows] = await Promise.all([
    isPulseContributor(user.id),
    db.pulseUpdate.count({ where }),
    db.pulseUpdate.findMany({
      where, orderBy: [{ eventAt: "desc" }, { createdAt: "desc" }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
      select: {
        id: true, title: true, summary: true, category: true, eventAt: true, eventTime: true, linkUrl: true, linkLabel: true, progressPct: true,
        department: { select: { name: true } }, project: { select: { name: true } }, client: { select: { name: true } }, author: { select: { displayName: true } },
      },
    }),
  ]);
  const items = rows.map((r) => ({
    id: r.id, title: r.title, summary: r.summary, category: r.category, eventDay: r.eventAt.toISOString().slice(0, 10), eventTime: r.eventTime,
    linkUrl: r.linkUrl, linkLabel: r.linkLabel, progressPct: r.progressPct,
    department: r.department?.name ?? null, project: r.project?.name ?? null, client: r.client?.name ?? null, author: r.author.displayName,
  }));
  return (
    <Shell>
      <PageHeader title="Company Pulse" description="What is happening across the company: new clients, projects, meetings and milestones."
        actions={canWritePulse(user, contributor) && <Link className="btn quiet" href="/pulse/manage"><Settings2 className="ic" aria-hidden="true" />{user.systemRole === "ADMIN" ? "Manage updates" : "My updates"}</Link>} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <Segmented label="Category" items={[
        { label: "All", href: "/pulse", active: !cat },
        ...PULSE_CATEGORIES.map((c) => ({ label: categoryLabel(c), href: listHref("/pulse", { category: c }), active: cat === c })),
      ]} />
      <div style={{ marginTop: "1.1rem" }}>
        <PulseFeed groups={groupFeed(items, today)} today={today} empty={cat ? "No updates in this category yet." : undefined} />
        <Pager page={page} total={total} pageSize={PAGE_SIZE} href={(p) => listHref("/pulse", { category: cat, page: p > 1 ? p : null })} />
      </div>
    </Shell>
  );
}
