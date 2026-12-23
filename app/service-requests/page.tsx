import Link from "next/link";
import { Plus } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { PageHeader } from "@/lib/ui";
import { serviceViews, serviceWhere } from "@/lib/service-requests";
import { ServiceTable } from "@/lib/service-ui";
import { Pager, Segmented, listHref, pageParam, param } from "@/lib/list-ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Service requests" };
const PAGE_SIZE = 25;
type SP = Record<string, string | string[] | undefined>;

export default async function ServiceRequests(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const views = serviceViews(user);
  const view = views.some(([k]) => k === param(searchParams.view)) ? param(searchParams.view) : "mine";
  const page = pageParam(searchParams.page);
  // The view comes from the URL but is only honoured when this person is offered it; serviceWhere falls back to "own records".
  const where = serviceWhere(user, view);
  const [total, rows, counts] = await Promise.all([
    db.serviceRequest.count({ where }),
    db.serviceRequest.findMany({
      where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
      select: { id: true, title: true, category: true, priority: true, createdAt: true, status: true, requester: { select: { displayName: true } } },
    }),
    Promise.all(views.map(([k]) => (k === "mine" ? Promise.resolve(null) : db.serviceRequest.count({ where: serviceWhere(user, k) })))),
  ]);
  const personal = view === "mine";
  return (
    <Shell>
      <PageHeader title="Service requests" description="Ask another department for help, such as IT support or an office need."
        actions={<Link className="btn" href="/service-requests/new"><Plus className="ic" aria-hidden="true" />New request</Link>} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <Segmented label="Service requests view" items={views.map(([k, l], i) => ({ label: l, href: listHref("/service-requests", { view: k }), active: k === view, count: k === "mine" ? undefined : counts[i] ?? undefined }))} />
      <ServiceTable rows={rows} emptyAction={personal && <Link className="btn" href="/service-requests/new"><Plus className="ic" aria-hidden="true" />New request</Link>} showPerson={!personal} empty={personal ? "You have not made any service requests." : "Nothing is waiting here."} />
      <Pager page={page} total={total} pageSize={PAGE_SIZE} href={(p) => listHref("/service-requests", { view, page: p > 1 ? p : null })} />
    </Shell>
  );
}
