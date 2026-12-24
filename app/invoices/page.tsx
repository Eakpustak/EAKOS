import { can } from "@/lib/permissions";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Plus } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { Field, PageHeader } from "@/lib/ui";
import { RECORD_KINDS, kindLabel } from "@/lib/finance-records";
import { RecordTable } from "@/lib/finance-record-ui";
import { outstandingLabel } from "@/lib/dashboard";
import { parseDueDate, todayStr } from "@/lib/tasks";
import { Pager, Segmented, listHref, pageParam, param } from "@/lib/list-ui";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Invoices & quotations" };
const PAGE_SIZE = 25;
type SP = Record<string, string | string[] | undefined>;

export default async function Invoices(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  if (!can(user, "finance.records.read")) redirect("/");
  const views: [string, string][] = [["open", "Open"], ["overdue", "Overdue"], ["settled", "Settled"], ["all", "All"]];
  const view = views.some(([k]) => k === param(searchParams.view)) ? param(searchParams.view) : "open";
  const kind = (RECORD_KINDS as readonly string[]).includes(param(searchParams.kind)) ? param(searchParams.kind) : "";
  const page = pageParam(searchParams.page);
  const today = todayStr();
  const todayDate = parseDueDate(today)!;
  const viewWhere = (v: string): Prisma.FinanceRecordWhereInput =>
    v === "open" ? { status: "OPEN" } : v === "overdue" ? { status: "OPEN", dueDate: { lt: todayDate } } : v === "settled" ? { status: { not: "OPEN" } } : {};
  const where: Prisma.FinanceRecordWhereInput = { AND: [viewWhere(view), ...(kind ? [{ kind: kind as (typeof RECORD_KINDS)[number] }] : [])] };
  const [total, rows, overdueN, outstanding] = await Promise.all([
    db.financeRecord.count({ where }),
    db.financeRecord.findMany({
      where, orderBy: view === "settled" || view === "all" ? [{ createdAt: "desc" }] : [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
      skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
      select: { id: true, kind: true, reference: true, amountMinor: true, currency: true, issueDate: true, dueDate: true, status: true, vendor: { select: { name: true } } },
    }),
    db.financeRecord.count({ where: { kind: "INVOICE", ...viewWhere("overdue") } }),
    db.financeRecord.groupBy({ by: ["currency"], where: { kind: "INVOICE", status: "OPEN" }, _sum: { amountMinor: true }, _count: { _all: true } }),
  ]);
  return (
    <Shell>
      <PageHeader title="Invoices & quotations" description="Documents received from vendors. This is a register: no money moves here, and amounts in different currencies are never added together."
        actions={can(user, "finance.records.manage") && <Link className="btn" href="/invoices/new"><Plus className="ic" aria-hidden="true" />Record document</Link>} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <div className="stats">
        <div className="stat"><span className="stat-top">Outstanding invoices</span><span className="stat-num">{outstandingLabel(outstanding.map((g) => ({ currency: g.currency, minor: g._sum.amountMinor ?? 0, count: g._count._all })))}</span></div>
        <div className={`stat${overdueN > 0 ? " bad" : ""}`}><span className="stat-top">Overdue invoices</span><span className="stat-num">{overdueN}</span></div>
      </div>
      <Segmented label="Record view" items={views.map(([k, l]) => ({ label: l, href: listHref("/invoices", { view: k, kind }), active: k === view }))} />
      <form className="filters card" method="get" action="/invoices">
        <input type="hidden" name="view" value={view} />
        <Field id="kind" label="Type"><select id="kind" name="kind" defaultValue={kind}><option value="">Both</option>{RECORD_KINDS.map((k) => <option key={k} value={k}>{kindLabel(k)}</option>)}</select></Field>
        <div className="btn-row"><SubmitButton className="btn">Apply</SubmitButton></div>
      </form>
      <RecordTable rows={rows} emptyAction={view !== "overdue" && can(user, "finance.records.manage") && <Link className="btn" href="/invoices/new"><Plus className="ic" aria-hidden="true" />Record document</Link>} today={today} empty={view === "overdue" ? "Nothing is overdue." : "No records here."} />
      <Pager page={page} total={total} pageSize={PAGE_SIZE} href={(p) => listHref("/invoices", { view, kind, page: p > 1 ? p : null })} />
    </Shell>
  );
}
