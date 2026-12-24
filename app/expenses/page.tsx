import Link from "next/link";
import { Plus } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { PageHeader } from "@/lib/ui";
import { expenseViews, expenseWhere } from "@/lib/expenses";
import { ExpenseTable } from "@/lib/expense-ui";
import { Pager, Segmented, listHref, pageParam, param } from "@/lib/list-ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Expenses" };
const PAGE_SIZE = 25;
type SP = Record<string, string | string[] | undefined>;

export default async function Expenses(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const views = expenseViews(user);
  const view = views.some(([k]) => k === param(searchParams.view)) ? param(searchParams.view) : "mine";
  const page = pageParam(searchParams.page);
  // The view comes from the URL but is only honoured when this person is offered it; expenseWhere falls back to "own records".
  const where = expenseWhere(user, view);
  const [total, rows, counts] = await Promise.all([
    db.expense.count({ where }),
    db.expense.findMany({
      where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
      select: { id: true, amountMinor: true, currency: true, category: true, expenseDate: true, status: true, submittedBy: { select: { displayName: true } } },
    }),
    Promise.all(views.map(([k]) => (k === "mine" ? Promise.resolve(null) : db.expense.count({ where: expenseWhere(user, k) })))),
  ]);
  const personal = view === "mine";
  return (
    <Shell>
      <PageHeader title="Expenses" description="Claim money you spent for the company. Your department head approves; the Finance head records payment."
        actions={<Link className="btn" href="/expenses/new"><Plus className="ic" aria-hidden="true" />New expense</Link>} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <Segmented label="Expenses view" items={views.map(([k, l], i) => ({ label: l, href: listHref("/expenses", { view: k }), active: k === view, count: k === "mine" || k === "all" ? undefined : counts[i] ?? undefined }))} />
      <ExpenseTable rows={rows} emptyAction={personal && <Link className="btn" href="/expenses/new"><Plus className="ic" aria-hidden="true" />New expense</Link>} showPerson={!personal} empty={personal ? "You have not submitted any expenses." : "Nothing is waiting here."} />
      <Pager page={page} total={total} pageSize={PAGE_SIZE} href={(p) => listHref("/expenses", { view, page: p > 1 ? p : null })} />
    </Shell>
  );
}
