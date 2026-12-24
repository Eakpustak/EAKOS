import { can } from "@/lib/permissions";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Plus } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { Field, PageHeader } from "@/lib/ui";
import { forecastTotals } from "@/lib/deal-forecast";
import { OPEN_STAGES } from "@/lib/lead-stages";
import { LEAD_SOURCES, LEAD_STAGES, STAGE_LABEL, SALES_SLUG, visibleLeadWhere } from "@/lib/leads";
import { PAGE_SIZE, isFiltered, leadFilterWhere, parseLeadFilters } from "@/lib/lead-search";
import { LeadTable } from "@/lib/lead-ui";
import { Pager, Segmented, listHref, param } from "@/lib/list-ui";
import { todayStr } from "@/lib/tasks";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Leads" };
type SP = Record<string, string | string[] | undefined>;
const TZ = process.env.APP_TZ || "Asia/Kolkata";

export default async function Leads(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  if (!can(user, "sales.leads.read")) redirect("/");
  const head = can(user, "sales.leads.read_all");
  const raw = Object.fromEntries(["scope", "stage", "fu", "q", "owner", "source", "from", "to", "page"].map((k) => [k, param(searchParams[k], 120)]));
  const f = parseLeadFilters(raw, head);
  const today = new Date(`${todayStr()}T00:00:00.000Z`);
  // Always intersected with what this person may read: a hand-typed owner id cannot widen access.
  const visible = visibleLeadWhere(user);
  const where = { AND: [visible, ...leadFilterWhere(f, user.id, today, TZ)] };
  const [total, rows, owners, values] = await Promise.all([
    db.lead.count({ where }),
    db.lead.findMany({
      where, orderBy: [{ lastActivityAt: "desc" }], skip: (f.page - 1) * PAGE_SIZE, take: PAGE_SIZE,
      select: { id: true, organizationName: true, contactName: true, stage: true, nextFollowUpAt: true, lastActivityAt: true, owner: { select: { displayName: true } } },
    }),
    head ? db.user.findMany({ where: { status: "ACTIVE", memberships: { some: { department: { slug: SALES_SLUG } } } }, orderBy: { displayName: "asc" }, select: { id: true, displayName: true } }) : Promise.resolve([]),
    db.lead.groupBy({ by: ["valueCurrency"], where: { AND: [where, { stage: { in: OPEN_STAGES } }] }, _sum: { valueMinor: true } }),
  ]);
  const forecast = forecastTotals(values.map((v) => ({ currency: v.valueCurrency, minor: v._sum.valueMinor })));
  const keep = { scope: f.scope, stage: f.stage === "open" ? "" : f.stage, fu: f.fu, q: f.q, owner: f.owner, source: f.source, from: f.from, to: f.to };
  return (
    <Shell>
      <PageHeader title="Leads" description="Sales leads, their stage and the next follow-up. Sales members see their own leads; the Sales head sees all."
        actions={can(user, "sales.leads.create") && <Link className="btn" href="/leads/new"><Plus className="ic" aria-hidden="true" />New lead</Link>} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      {head && <Segmented label="Lead scope" items={[{ label: "My leads", href: listHref("/leads", {}), active: f.scope === "mine" }, { label: "All leads", href: listHref("/leads", { scope: "all" }), active: f.scope === "all" }]} />}
      <form className="filters card" method="get" action="/leads">
        <input type="hidden" name="scope" value={f.scope} />
        <Field id="q" label="Search"><input id="q" name="q" defaultValue={f.q} maxLength={100} placeholder="Company, contact, email, phone" /></Field>
        <Field id="stage" label="Stage">
          <select id="stage" name="stage" defaultValue={f.stage}><option value="open">Open</option><option value="all">All</option>{LEAD_STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}</select>
        </Field>
        <Field id="fu" label="Follow-up"><select id="fu" name="fu" defaultValue={f.fu}><option value="">Any</option><option value="overdue">Overdue</option><option value="none">Not set</option></select></Field>
        <Field id="source" label="Source"><select id="source" name="source" defaultValue={f.source}><option value="">Any</option>{LEAD_SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}</select></Field>
        {head && <Field id="owner" label="Owner"><select id="owner" name="owner" defaultValue={f.owner}><option value="">Anyone</option>{owners.map((o) => <option key={o.id} value={o.id}>{o.displayName}</option>)}</select></Field>}
        <Field id="from" label="Created from"><input id="from" name="from" type="date" defaultValue={f.from} /></Field>
        <Field id="to" label="Created to"><input id="to" name="to" type="date" defaultValue={f.to} /></Field>
        <div className="btn-row"><SubmitButton className="btn">Apply</SubmitButton>{isFiltered(f) && <Link className="btn quiet" href={listHref("/leads", { scope: f.scope === "all" ? "all" : "" })}>Clear</Link>}</div>
      </form>
      {forecast && <p className="hint">Expected value of the open leads in this list: <b className="num">{forecast}</b>. Estimates; leads without a value are not counted.</p>}
      <LeadTable rows={rows} emptyAction={!isFiltered(f) && can(user, "sales.leads.create") && <Link className="btn" href="/leads/new"><Plus className="ic" aria-hidden="true" />New lead</Link>} empty={isFiltered(f) ? "No lead matches these filters." : "No leads yet. Add the first one."} />
      <Pager page={f.page} total={total} pageSize={PAGE_SIZE} href={(p) => listHref("/leads", { ...keep, page: p > 1 ? p : null })} />
    </Shell>
  );
}
