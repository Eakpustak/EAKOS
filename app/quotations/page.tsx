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
import { canManageQuotes, canViewQuotes } from "@/lib/quotations";
import { QuoteTable } from "@/lib/quotation-ui";

export const dynamic = "force-dynamic";
const PAGE = 25;
const VIEWS = [["all", "All"], ["draft", "Drafts"], ["sent", "Awaiting reply"], ["accepted", "Accepted"], ["rejected", "Rejected"], ["expired", "Expired"], ["converted", "Converted"]] as const;

export default async function Quotations({ searchParams }: { searchParams: { view?: string; page?: string; error?: string; ok?: string } }) {
  const user = await requireUser();
  if (!canViewQuotes(user)) redirect("/");
  const view = VIEWS.some(([v]) => v === searchParams.view) ? searchParams.view! : "all";
  const page = Math.max(1, Number.parseInt(searchParams.page ?? "1", 10) || 1);
  const today = todayStr();
  const todayDate = new Date(`${today}T00:00:00.000Z`);
  // "Expired" is derived: still SENT after the valid-until date. "Awaiting reply" is SENT and still valid, so the two never overlap.
  const where: Prisma.QuotationWhereInput =
    view === "draft" ? { status: "DRAFT" }
    : view === "sent" ? { status: "SENT", validUntil: { gte: todayDate } }
    : view === "expired" ? { status: "SENT", validUntil: { lt: todayDate } }
    : view === "accepted" ? { status: "ACCEPTED" } : view === "rejected" ? { status: "REJECTED" } : view === "converted" ? { status: "CONVERTED" } : {};
  const [rows, total] = await Promise.all([
    db.quotation.findMany({
      where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE,
      select: { id: true, number: true, totalMinor: true, currency: true, issueDate: true, validUntil: true, status: true, client: { select: { name: true } } },
    }),
    db.quotation.count({ where }),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const qs = (o: { view?: string; page?: number }) => `/quotations?${new URLSearchParams({ view: o.view ?? view, page: String(o.page ?? 1) }).toString()}`;
  return (
    <Shell>
      <PageHeader title="Sales quotations" description="Offers you send to clients. An accepted quotation becomes a draft invoice." actions={canManageQuotes(user) && <Link className="btn" href="/quotations/new"><Plus className="ic" aria-hidden="true" />New quotation</Link>} />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      <nav aria-label="View" className="btn-row" style={{ margin: "1rem 0" }}>
        {VIEWS.map(([v, l]) => <Link key={v} className={view === v ? "btn" : "btn ghost"} href={qs({ view: v })} aria-current={view === v ? "page" : undefined}>{l}</Link>)}
      </nav>
      <QuoteTable rows={rows} today={today} empty="No quotations in this view." />
      {pages > 1 && (
        <p className="hint" style={{ marginTop: "1rem" }}>
          Page {page} of {pages} · {page > 1 && <Link href={qs({ page: page - 1 })}>Previous</Link>}{page > 1 && page < pages && " · "}{page < pages && <Link href={qs({ page: page + 1 })}>Next</Link>}
        </p>
      )}
    </Shell>
  );
}
