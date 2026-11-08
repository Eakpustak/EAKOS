import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { AlarmClock, Briefcase, CalendarX, ChevronLeft, ChevronRight, Plus, Search } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { LeadTable } from "@/lib/lead-ui";
import { Flash } from "@/lib/task-ui";
import { EmptyState, PageHeader } from "@/lib/ui";
import { LEAD_SOURCES, LEAD_STAGES, OPEN_STAGES, SALES_SLUG, STAGE_LABEL, canCreateLead, isSalesHead, isSalesMember, visibleLeadWhere } from "@/lib/leads";
import { PAGE_SIZE, isFiltered, leadFilterWhere, parseLeadFilters } from "@/lib/lead-search";
import { todayStr } from "@/lib/tasks";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";

type SP = { scope?: string; stage?: string; fu?: string; q?: string; owner?: string; source?: string; from?: string; to?: string; page?: string; error?: string; ok?: string };

export default async function Leads({ searchParams }: { searchParams: SP }) {
  const user = await requireUser();
  if (!isSalesMember(user)) {
    return (
      <Shell>
        <PageHeader title="Leads" />
        <div className="table-wrap">
          <EmptyState icon={Briefcase} title="Leads are for Sales & Marketing">You are not a member of that department, so there are no leads for you to see.</EmptyState>
        </div>
      </Shell>
    );
  }
  const head = isSalesHead(user);
  const f = parseLeadFilters(searchParams, head);
  const { scope, stage, fu, q, page } = f;
  const today = new Date(`${todayStr()}T00:00:00.000Z`);

  const visible = visibleLeadWhere(user);
  const open: Prisma.LeadWhereInput = { stage: { in: OPEN_STAGES } };
  const overdue: Prisma.LeadWhereInput = { AND: [open, { nextFollowUpAt: { lt: today } }] };
  const none: Prisma.LeadWhereInput = { AND: [open, { nextFollowUpAt: null }] };

  const where: Prisma.LeadWhereInput = { AND: [visible, ...leadFilterWhere(f, user.id, today, process.env.APP_TZ || "Asia/Kolkata")] };
  const scoped = scope === "mine" ? [visible, { ownerId: user.id }] : [visible];
  const salesPeople = await db.user.findMany({
    where: { status: "ACTIVE", memberships: { some: { department: { slug: SALES_SLUG } } } },
    orderBy: { displayName: "asc" }, select: { id: true, displayName: true },
  });

  const [rows, total, nOpen, nOverdue, nNone] = await Promise.all([
    db.lead.findMany({
      where, include: { owner: { select: { displayName: true } } },
      // Overdue follow-ups first, then the soonest; leads with no follow-up date come after.
      orderBy: [{ nextFollowUpAt: { sort: "asc", nulls: "last" } }, { lastActivityAt: "desc" }],
      skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
    }),
    db.lead.count({ where }),
    db.lead.count({ where: { AND: [...scoped, open] } }),
    db.lead.count({ where: { AND: [...scoped, overdue] } }),
    db.lead.count({ where: { AND: [...scoped, none] } }),
  ]);

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const qs = (over: Partial<SP>) => {
    const p = new URLSearchParams();
    const m = { scope, stage, fu, q, owner: f.owner, source: f.source, from: f.from, to: f.to, page: "1", ...over };
    for (const [k, v] of Object.entries(m)) if (v) p.set(k, String(v));
    return `/leads?${p.toString()}`;
  };
  const from = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const to = Math.min(page * PAGE_SIZE, total);
  const scopes = [["mine", "My leads"], ...(head ? [["all", "Everyone's leads"]] : [])] as const;

  return (
    <Shell>
      <PageHeader
        title="Leads"
        description="Every lead has one owner and a planned next step. You see leads you own or created; the Sales head sees them all."
        actions={canCreateLead(user) && <Link className="btn" href="/leads/new"><Plus className="ic" aria-hidden="true" />New lead</Link>}
      />
      <Flash error={searchParams.error} ok={searchParams.ok} />

      <div className="stats" style={{ marginBottom: "1.5rem" }}>
        <Link className="stat" href={qs({ stage: "open", fu: "" })}>
          <span className="stat-top">Open leads<Briefcase className="ic" aria-hidden="true" /></span>
          <span className="stat-num">{nOpen}</span>
          <span className="stat-note">New through proposal</span>
        </Link>
        <Link className={`stat${nOverdue > 0 ? " bad" : ""}`} href={qs({ stage: "open", fu: "overdue" })}>
          <span className="stat-top">Follow-up overdue<AlarmClock className="ic" aria-hidden="true" /></span>
          <span className="stat-num">{nOverdue}</span>
          <span className="stat-note">Planned date has passed</span>
        </Link>
        <Link className={`stat${nNone > 0 ? " warn" : ""}`} href={qs({ stage: "open", fu: "none" })}>
          <span className="stat-top">No follow-up planned<CalendarX className="ic" aria-hidden="true" /></span>
          <span className="stat-num">{nNone}</span>
          <span className="stat-note">Open, with no next step</span>
        </Link>
      </div>

      <div style={{ marginBottom: "1rem", display: "flex", gap: ".75rem", flexWrap: "wrap", alignItems: "center" }}>
        {scopes.length > 1 && (
          <div className="segmented" role="navigation" aria-label="Scope">
            {scopes.map(([v, label]) => <Link key={v} href={qs({ scope: v })} aria-current={scope === v ? "true" : undefined}>{label}</Link>)}
          </div>
        )}
        <div className="segmented" role="navigation" aria-label="Stage">
          {[["open", "Open"], ...LEAD_STAGES.filter((s) => s === "WON" || s === "LOST").map((s) => [s, STAGE_LABEL[s]]), ["all", "All"]].map(([v, label]) => (
            <Link key={v} href={qs({ stage: v })} aria-current={stage === v ? "true" : undefined}>{label}</Link>
          ))}
        </div>
      </div>

      <form action="/leads" method="get" role="search" className="panel filters" aria-label="Search and filter leads">
        <input type="hidden" name="scope" value={scope} />
        <input type="hidden" name="stage" value={stage} />
        {fu && <input type="hidden" name="fu" value={fu} />}
        <div className="field" style={{ maxWidth: "22rem", flex: "2 1 14rem" }}>
          <label htmlFor="q">Search</label>
          <input id="q" name="q" type="search" defaultValue={q} maxLength={100} placeholder="Company, contact, email or phone" />
        </div>
        <div className="field"><label htmlFor="owner">Assigned to</label>
          <select id="owner" name="owner" defaultValue={f.owner}>
            <option value="">Anyone</option>
            {salesPeople.map((p) => <option key={p.id} value={p.id}>{p.displayName}{p.id === user.id ? " (you)" : ""}</option>)}
          </select></div>
        <div className="field"><label htmlFor="source">Source</label>
          <select id="source" name="source" defaultValue={f.source}>
            <option value="">Any source</option>
            {LEAD_SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select></div>
        <div className="field"><label htmlFor="from">Created from</label><input id="from" name="from" type="date" defaultValue={f.from} /></div>
        <div className="field"><label htmlFor="to">Created to</label><input id="to" name="to" type="date" defaultValue={f.to} /></div>
        <div className="btn-row">
          <SubmitButton className="quiet"><Search className="ic" aria-hidden="true" />Search</SubmitButton>
          {isFiltered(f) && <Link className="btn ghost" href={`/leads?scope=${scope}`}>Clear</Link>}
        </div>
      </form>

      <LeadTable rows={rows} empty={isFiltered(f) ? "No leads match these filters." : scope === "mine" ? "You don't own any open leads. Create one to get started." : "No open leads."} />

      {total > 0 && (
        <nav aria-label="Pagination" style={{ display: "flex", alignItems: "center", gap: ".75rem", marginTop: "1rem" }}>
          <span className="muted">Showing {from}–{to} of {total}</span>
          {page > 1 && <Link className="btn quiet" href={qs({ page: String(page - 1) })}><ChevronLeft className="ic" aria-hidden="true" />Previous</Link>}
          {page < pages && <Link className="btn quiet" href={qs({ page: String(page + 1) })}>Next<ChevronRight className="ic" aria-hidden="true" /></Link>}
        </nav>
      )}
    </Shell>
  );
}
