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

import { QuoteTable } from "@/lib/quotation-ui";
import { parseDueDate, todayStr } from "@/lib/tasks";
import { Pager, Segmented, listHref, pageParam, param } from "@/lib/list-ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Quotations" };
const PAGE_SIZE = 25;
type SP = Record<string, string | string[] | undefined>;

export default async function Quotations(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  if (!can(user, "finance.records.read")) redirect("/");
  const views: [string, string][] = [["open", "Awaiting client"], ["draft", "Drafts"], ["accepted", "Accepted"], ["closed", "Closed"], ["all", "All"]];
  const view = views.some(([k]) => k === param(searchParams.view)) ? param(searchParams.view) : "open";
  const page = pageParam(searchParams.page);
  const today = todayStr();
  const todayDate = parseDueDate(today)!;
  const where: Prisma.QuotationWhereInput =
    view === "open" ? { status: "SENT", validUntil: { gte: todayDate } }
    : view === "draft" ? { status: "DRAFT" }
    : view === "accepted" ? { status: "ACCEPTED" }
    // Closed = decided, converted, or sent but past its valid-until date.
    : view === "closed" ? { OR: [{ status: { in: ["REJECTED", "CONVERTED"] } }, { status: "SENT", validUntil: { lt: todayDate } }] }
    : {};
  const [total, rows] = await Promise.all([
    db.quotation.count({ where }),
    db.quotation.findMany({
      where, orderBy: [{ createdAt: "desc" }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
      select: { id: true, number: true, totalMinor: true, currency: true, issueDate: true, validUntil: true, status: true, client: { select: { name: true } } },
    }),
  ]);
  return (
    <Shell>
      <PageHeader title="Quotations" description="Quotes you send to clients. When a client accepts, convert it into a draft invoice."
        actions={can(user, "finance.records.manage") && <span className="btn-row"><Link className="btn quiet" href="/clients">Clients</Link><Link className="btn" href="/quotations/new"><Plus className="ic" aria-hidden="true" />New quotation</Link></span>} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <Segmented label="Quotation view" items={views.map(([k, l]) => ({ label: l, href: listHref("/quotations", { view: k === "open" ? "" : k }), active: k === view }))} />
      <QuoteTable rows={rows} emptyAction={can(user, "finance.records.manage") && <Link className="btn" href="/quotations/new"><Plus className="ic" aria-hidden="true" />New quotation</Link>} today={today} empty="No quotations here." />
      <Pager page={page} total={total} pageSize={PAGE_SIZE} href={(p) => listHref("/quotations", { view: view === "open" ? "" : view, page: p > 1 ? p : null })} />
    </Shell>
  );
}
