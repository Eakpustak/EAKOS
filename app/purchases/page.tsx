import Link from "next/link";
import { Plus } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { PageHeader } from "@/lib/ui";
import { purchaseViews, purchaseWhere } from "@/lib/purchases";
import { PurchaseTable } from "@/lib/purchase-ui";
import { Pager, Segmented, listHref, pageParam, param } from "@/lib/list-ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Purchase requests" };
const PAGE_SIZE = 25;
type SP = Record<string, string | string[] | undefined>;

export default async function Purchases(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const views = purchaseViews(user);
  const view = views.some(([k]) => k === param(searchParams.view)) ? param(searchParams.view) : "mine";
  const page = pageParam(searchParams.page);
  // The view comes from the URL but is only honoured when this person is offered it; purchaseWhere falls back to "own records".
  const where = purchaseWhere(user, view);
  const [total, rows, counts] = await Promise.all([
    db.purchaseRequest.count({ where }),
    db.purchaseRequest.findMany({
      where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
      select: { id: true, title: true, quantity: true, estimatedMinor: true, currency: true, createdAt: true, status: true, requester: { select: { displayName: true } } },
    }),
    Promise.all(views.map(([k]) => (k === "mine" ? Promise.resolve(null) : db.purchaseRequest.count({ where: purchaseWhere(user, k) })))),
  ]);
  const personal = view === "mine";
  return (
    <Shell>
      <PageHeader title="Purchase requests" description="Ask for something to be bought. Your department head approves; the Operations head places the order."
        actions={<Link className="btn" href="/purchases/new"><Plus className="ic" aria-hidden="true" />New request</Link>} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <Segmented label="Purchase requests view" items={views.map(([k, l], i) => ({ label: l, href: listHref("/purchases", { view: k }), active: k === view, count: k === "mine" || k === "all" ? undefined : counts[i] ?? undefined }))} />
      <PurchaseTable rows={rows} emptyAction={personal && <Link className="btn" href="/purchases/new"><Plus className="ic" aria-hidden="true" />New request</Link>} showPerson={!personal} empty={personal ? "You have not made any purchase requests." : "Nothing is waiting here."} />
      <Pager page={page} total={total} pageSize={PAGE_SIZE} href={(p) => listHref("/purchases", { view, page: p > 1 ? p : null })} />
    </Shell>
  );
}
