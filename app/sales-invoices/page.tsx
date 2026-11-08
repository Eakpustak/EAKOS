import Link from "next/link";
import { redirect } from "next/navigation";
import type { Prisma } from "@prisma/client";
import { Plus } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { PageHeader } from "@/lib/ui";
import { todayStr } from "@/lib/tasks";
import { canManageSales, canViewSales } from "@/lib/sales-invoices";
import { SalesTable } from "@/lib/sales-invoice-ui";

export const dynamic = "force-dynamic";
const PAGE = 25;
const VIEWS = [["all", "All"], ["draft", "Drafts"], ["open", "Awaiting payment"], ["overdue", "Overdue"], ["paid", "Paid"], ["cancelled", "Cancelled"]] as const;

export default async function SalesInvoices({ searchParams }: { searchParams: { view?: string; page?: string; error?: string; ok?: string } }) {
  const user = await requireUser();
  if (!canViewSales(user)) redirect("/");
  const view = VIEWS.some(([v]) => v === searchParams.view) ? searchParams.view! : "all";
  const page = Math.max(1, Number.parseInt(searchParams.page ?? "1", 10) || 1);
  const today = todayStr();
  const todayDate = new Date(`${today}T00:00:00.000Z`);
  const where: Prisma.SalesInvoiceWhereInput =
    view === "draft" ? { status: "DRAFT" } : view === "open" ? { status: { in: ["SENT", "PARTIALLY_PAID"] } }
    : view === "overdue" ? { status: { in: ["SENT", "PARTIALLY_PAID"] }, dueDate: { lt: todayDate } }
    : view === "paid" ? { status: "PAID" } : view === "cancelled" ? { status: "CANCELLED" } : {};
  const [rows, total] = await Promise.all([
    db.salesInvoice.findMany({
      where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE,
      select: { id: true, number: true, totalMinor: true, paidMinor: true, currency: true, issueDate: true, dueDate: true, status: true, client: { select: { name: true } } },
    }),
    db.salesInvoice.count({ where }),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const qs = (o: { view?: string; page?: number }) => `/sales-invoices?${new URLSearchParams({ view, ...(o.view ? { view: o.view } : {}), page: String(o.page ?? 1) }).toString()}`;
  return (
    <Shell>
      <PageHeader title="Sales invoices" description="Invoices you send to clients." actions={canManageSales(user) && <Link className="btn" href="/sales-invoices/new"><Plus className="ic" aria-hidden="true" />New invoice</Link>} />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      <nav aria-label="View" className="btn-row" style={{ margin: "1rem 0" }}>
        {VIEWS.map(([v, l]) => <Link key={v} className={view === v ? "btn" : "btn ghost"} href={qs({ view: v })} aria-current={view === v ? "page" : undefined}>{l}</Link>)}
      </nav>
      <SalesTable rows={rows} today={today} empty="No invoices in this view." />
      {pages > 1 && (
        <p className="hint" style={{ marginTop: "1rem" }}>
          Page {page} of {pages} · {page > 1 && <Link href={qs({ page: page - 1 })}>Previous</Link>}{page > 1 && page < pages && " · "}{page < pages && <Link href={qs({ page: page + 1 })}>Next</Link>}
        </p>
      )}
    </Shell>
  );
}
