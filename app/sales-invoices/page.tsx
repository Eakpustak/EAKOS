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

import { SalesTable } from "@/lib/sales-invoice-ui";
import { outstandingLabel } from "@/lib/dashboard";
import { parseDueDate, todayStr } from "@/lib/tasks";
import { Pager, Segmented, listHref, pageParam, param } from "@/lib/list-ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sales invoices" };
const PAGE_SIZE = 25;
type SP = Record<string, string | string[] | undefined>;

export default async function SalesInvoices(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  if (!can(user, "finance.records.read")) redirect("/");
  const views: [string, string][] = [["open", "Open"], ["overdue", "Overdue"], ["draft", "Drafts"], ["paid", "Paid"], ["all", "All"]];
  const view = views.some(([k]) => k === param(searchParams.view)) ? param(searchParams.view) : "open";
  const page = pageParam(searchParams.page);
  const today = todayStr();
  const todayDate = parseDueDate(today)!;
  const unpaid: Prisma.SalesInvoiceWhereInput = { status: { in: ["SENT", "PARTIALLY_PAID"] } };
  const whereFor = (v: string): Prisma.SalesInvoiceWhereInput =>
    v === "open" ? unpaid : v === "overdue" ? { ...unpaid, dueDate: { lt: todayDate } } : v === "draft" ? { status: "DRAFT" } : v === "paid" ? { status: "PAID" } : {};
  const where = whereFor(view);
  const [total, rows, overdueN, owed] = await Promise.all([
    db.salesInvoice.count({ where }),
    db.salesInvoice.findMany({
      where, orderBy: view === "open" || view === "overdue" ? [{ dueDate: "asc" }] : [{ createdAt: "desc" }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
      select: { id: true, number: true, totalMinor: true, paidMinor: true, currency: true, issueDate: true, dueDate: true, status: true, client: { select: { name: true } } },
    }),
    db.salesInvoice.count({ where: whereFor("overdue") }),
    db.salesInvoice.findMany({ where: unpaid, select: { currency: true, totalMinor: true, paidMinor: true }, take: 5000 }),
  ]);
  const byCur = new Map<string, { minor: number; count: number }>();
  for (const o of owed) { const g = byCur.get(o.currency) ?? { minor: 0, count: 0 }; g.minor += Math.max(0, o.totalMinor - o.paidMinor); g.count += 1; byCur.set(o.currency, g); }
  return (
    <Shell>
      <PageHeader title="Sales invoices" description="Invoices you send to clients. Amounts in different currencies are never added together."
        actions={can(user, "finance.records.manage") && <span className="btn-row"><Link className="btn quiet" href="/clients">Clients</Link><Link className="btn quiet" href="/sales-invoices/reminders">Reminders</Link><Link className="btn" href="/sales-invoices/new"><Plus className="ic" aria-hidden="true" />New invoice</Link></span>} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <div className="stats">
        <div className="stat"><span className="stat-top">Owed to us</span><span className="stat-num">{outstandingLabel([...byCur].map(([currency, g]) => ({ currency, ...g })))}</span></div>
        <div className={`stat${overdueN > 0 ? " bad" : ""}`}><span className="stat-top">Overdue</span><span className="stat-num">{overdueN}</span></div>
      </div>
      <Segmented label="Invoice view" items={views.map(([k, l]) => ({ label: l, href: listHref("/sales-invoices", { view: k === "open" ? "" : k }), active: k === view }))} />
      <SalesTable rows={rows} emptyAction={view !== "overdue" && can(user, "finance.records.manage") && <Link className="btn" href="/sales-invoices/new"><Plus className="ic" aria-hidden="true" />New invoice</Link>} today={today} empty={view === "overdue" ? "Nothing is overdue." : "No invoices here."} />
      <Pager page={page} total={total} pageSize={PAGE_SIZE} href={(p) => listHref("/sales-invoices", { view: view === "open" ? "" : view, page: p > 1 ? p : null })} />
    </Shell>
  );
}
