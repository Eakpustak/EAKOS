import { randomUUID } from "node:crypto";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { History, Mail, Phone } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { FollowUp, StageBadge } from "@/lib/lead-ui";
import { Flash } from "@/lib/task-ui";
import { Alert, EmptyState, Field, PageHeader, Person } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { Disclosure } from "@/lib/disclosure";
import { PanelSkeleton } from "@/lib/section-skeleton";
import { APP_TIME_ZONE, fmtDate, fmtDateTime, todayStr, visibleTaskWhere, STATUS_LABEL, dueStr, isOpenTask } from "@/lib/tasks";
import {
  INTERACTION_LABEL, MANUAL_INTERACTIONS, MAX_REASON, MAX_SUMMARY, SALES_SLUG, STAGE_LABEL,
  allowedNextStages, canHandOverLead, canManageLead, isOpenStage, validEmail, validPhone,
} from "@/lib/leads";
import { canQuoteLead } from "@/lib/deal-links";
import { quoteStatusLabel } from "@/lib/quotations";
import { askFeasibility, withdrawFeasibility } from "@/app/feasibility/actions";
import { canAskFeasibility, FEASIBILITY_KINDS, FEASIBILITY_LABEL, FEASIBILITY_TEXT_MAX, handoverStop, KIND_LABEL } from "@/lib/feasibility";
import { canForecast, DEAL_CURRENCIES } from "@/lib/deal-forecast";
import { HandoverStatusBadge } from "@/lib/handover-ui";
import { ProjectStatusBadge } from "@/lib/project-ui";
import { SalesStatusBadge } from "@/lib/sales-invoice-ui";
import { formatMoney } from "@/lib/sales-invoices";
import { formatMeetingRange, visibleMeetingWhere } from "@/lib/meetings";
import { MeetingStatusBadge } from "@/lib/meeting-ui";
import { can } from "@/lib/permissions";
import { FINANCIAL_LABEL, dealTotals } from "@/lib/deal-finance";
import { DEAL_TAB_LABEL, dealRef, parseDealTab, visibleDealTabs } from "@/lib/deal-access";
import { nextAction, waitingLabel } from "@/lib/workflow";
import { loadDeal } from "@/lib/deal-page-server";
import { blockedFor, taskBlockedReason } from "@/lib/blockers";
import { loadDealTimeline } from "@/lib/deal-timeline-server";
import { changeStage, createFollowUpTask, logInteraction, reassignLead, setForecast, setFollowUp } from "../../leads/actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Deal" };

export default async function DealPage(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; error?: string; ok?: string }> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const user = await requireUser();
  const deal = await loadDeal(user, params.id);
  // One answer for "no such deal" and "not yours", so ids cannot be probed.
  if (!deal) notFound();
  const { lead, access, bar } = deal;

  const tabs = visibleDealTabs(access);
  const requested = parseDealTab(searchParams.tab);
  const tab = tabs.includes(requested) ? requested : "overview";

  // Own notifications about this deal are read once the deal is opened: by its Sales people, or by Finance (told to raise the invoice).
  if (access.lead || access.invoice) await db.notification.updateMany({ where: { userId: user.id, leadId: lead.id, readAt: null }, data: { readAt: new Date() } });

  const manage = access.lead && canManageLead(user, lead);
  const open = isOpenStage(lead.stage);
  const today = todayStr();
  const base = `/deals/${lead.id}`;
  // Only what this viewer may read goes in; links only to pages they may open (the same checks the buttons use), so the banner never leaks or dead-ends.
  const h0 = deal.handovers[0], q0 = deal.quotations[0], p0 = deal.projects[0];
  const now = new Date();
  const next = nextAction({
    stage: lead.stage, heldFromStage: lead.heldFromStage, salesOwner: lead.owner.displayName, lastActivityAt: lead.lastActivityAt,
    quotation: q0 ? { number: q0.number, status: q0.status } : null,
    handover: h0 ? { status: h0.status, receiver: h0.receiver.displayName, sentAt: h0.sentAt } : null,
    project: p0 ? { status: p0.status, owner: p0.owner.displayName } : null,
    financial: deal.financial,
    links: {
      newQuotation: access.lead && canQuoteLead(user, lead).ok ? `/quotations/new?leadId=${lead.id}` : undefined,
      quotation: q0 ? `/quotations/${q0.id}` : undefined,
      newHandover: access.lead && canHandOverLead(user, lead) ? `/handovers/new?leadId=${lead.id}` : undefined,
      handover: h0 ? `/handovers/${h0.id}` : undefined,
      project: p0 ? `/projects/${p0.id}` : undefined,
      newInvoice: can(user, "finance.records.manage") ? `/sales-invoices/new?leadId=${lead.id}` : undefined,
    },
  });

  return (
    <Shell>
      <PageHeader
        title={deal.title}
        crumbs={[{ label: access.lead ? "Leads" : "Home", href: access.lead ? "/leads" : "/" }, { label: deal.title }]}
        description={`Deal ${dealRef(lead.id)}`}
      >
        <div className="meta-row">
          <StageBadge stage={lead.stage} />
          <span className="badge plain">Sales owner: {lead.owner.displayName}</span>
          <span className="badge plain">Delivery owner: {deal.deliveryOwner ?? "not assigned yet"}</span>
          {access.lead && open && <span className="badge plain"><FollowUp lead={lead} /></span>}
        </div>
        <ol className="lifecycle" aria-label="Deal progress">
          {bar.steps.map((s) => (
            <li key={s.key} className={s.state === "locked" ? "locked" : s.state} aria-current={s.state === "current" ? "step" : undefined}>
              {s.label}<span className="sr-only"> ({s.state === "done" ? "done" : s.state === "current" ? "current step" : "not reached"})</span>
            </li>
          ))}
        </ol>
      </PageHeader>
      <Flash error={searchParams.error} ok={searchParams.ok} />
      {bar.note && <Alert kind="info">{bar.note}</Alert>}
      {next && (
        // B1: who owns the next step, in one place, with one primary button. Sticky, so it stays in view across the tabs below.
        <section className="card next-action" aria-labelledby="next-h">
          <div className="card-body">
            <div className="grow">
              <span className="eyebrow" id="next-h">Next step · {next.owner === user.displayName ? "you" : next.owner}</span>
              <b>{next.label}</b>
              {next.waitingSince && <span className="sub-line muted">Waiting {waitingLabel(next.waitingSince, now)}</span>}
            </div>
            {next.href && <Link className="btn" href={next.href}>{next.label}</Link>}
          </div>
        </section>
      )}

      {/* P3: the header, next step and tabs answer first; meetings and the open tab stream in. */}
      {access.lead && <Suspense fallback={<div className="skeleton sk-tile mb-4" aria-hidden="true" />}><MeetingsCard userId={user.id} leadId={lead.id} /></Suspense>}

      <nav aria-label="Deal sections">
        <ul className="deal-tabs">
          {tabs.map((t) => (
            <li key={t}><Link href={t === "overview" ? base : `${base}?tab=${t}`} aria-current={t === tab ? "page" : undefined}>{DEAL_TAB_LABEL[t]}</Link></li>
          ))}
        </ul>
      </nav>

      {/* Keyed by tab, so switching tabs shows the skeleton at once instead of the old tab. */}
      <Suspense key={tab} fallback={<PanelSkeleton heading={false} />}>
      {tab === "overview" && <Overview user={user} deal={deal} manage={manage} today={today} />}
      {tab === "timeline" && <TimelineTab user={user} id={lead.id} />}
      {tab === "scope" && <ScopeTab user={user} deal={deal} />}
      {tab === "delivery" && <DeliveryTab user={user} deal={deal} />}
      {tab === "financials" && <FinancialsTab user={user} deal={deal} today={today} />}
      {tab === "activity" && <ActivityTab user={user} deal={deal} />}
      </Suspense>
    </Shell>
  );
}

type User = Awaited<ReturnType<typeof requireUser>>;
type Deal = NonNullable<Awaited<ReturnType<typeof loadDeal>>>;

// ---- Overview: contact, summary and the lead's own actions (these are the old lead page's forms; their server actions are unchanged) ----

async function Overview({ user, deal, manage, today }: { user: User; deal: Deal; manage: boolean; today: string }) {
  const { lead, access } = deal;
  const open = isOpenStage(lead.stage);
  const nextStages = access.lead ? allowedNextStages(user, lead) : [];
  const salesPeople = manage && open
    ? await db.user.findMany({
        where: { status: "ACTIVE", memberships: { some: { department: { slug: SALES_SLUG } } } },
        orderBy: { displayName: "asc" }, select: { id: true, displayName: true },
      })
    : [];

  return (
    <div className="layout-2">
      <div className="stack">
        {access.lead && (
          <section className="card" aria-labelledby="contact-h">
            <div className="card-head"><h2 id="contact-h">Contact</h2></div>
            <div className="card-body">
              <dl className="props">
                <div><dt>Organisation</dt><dd>{lead.organizationName}</dd></div>
                <div><dt>Person</dt><dd>{lead.contactName}</dd></div>
                {lead.contactEmail && (
                  <div><dt>Email</dt><dd>
                    {validEmail(lead.contactEmail) ? <a href={`mailto:${lead.contactEmail}`}><Mail className="ic" aria-hidden="true" /> {lead.contactEmail}</a> : lead.contactEmail}
                  </dd></div>
                )}
                {lead.contactPhone && (
                  <div><dt>Phone</dt><dd>
                    {validPhone(lead.contactPhone) ? <a href={`tel:${lead.contactPhone.replace(/[^\d+]/g, "")}`}><Phone className="ic" aria-hidden="true" /> {lead.contactPhone}</a> : lead.contactPhone}
                  </dd></div>
                )}
                <div><dt>Source</dt><dd>{lead.source}</dd></div>
                {lead.lostReason && <div><dt>Reason lost</dt><dd>{lead.lostReason}</dd></div>}
                {lead.closeReason && <div><dt>{lead.stage === "CANCELLED" ? "Reason cancelled" : "Reason on hold"}</dt><dd>{lead.closeReason}</dd></div>}
                {lead.stage === "ON_HOLD" && lead.heldFromStage && <div><dt>Paused from</dt><dd>{STAGE_LABEL[lead.heldFromStage]}</dd></div>}
              </dl>
            </div>
          </section>
        )}

        <section className="card" aria-labelledby="sum-h">
          <div className="card-head"><h2 id="sum-h">Where this deal stands</h2></div>
          <div className="card-body">
            <dl className="props">
              <div><dt>Stage</dt><dd><StageBadge stage={lead.stage} /></dd></div>
              {access.lead && lead.valueMinor !== null && lead.valueCurrency && <div><dt>Expected value</dt><dd className="num">{formatMoney(lead.valueMinor, lead.valueCurrency)}</dd></div>}
              {access.lead && lead.expectedCloseOn && <div><dt>Expected to close</dt><dd className="num">{fmtDate(lead.expectedCloseOn)}{open && dueStr(lead.expectedCloseOn) < today ? " (passed)" : ""}</dd></div>}
              <div><dt>Handovers</dt><dd>{deal.handovers.length ? deal.handovers.map((h) => h.title).join(", ") : "None yet"}</dd></div>
              <div><dt>Projects</dt><dd>{deal.projects.length ? deal.projects.map((p) => p.name).join(", ") : "None yet"}</dd></div>
              {deal.financial && <div><dt>Money</dt><dd>{FINANCIAL_LABEL[deal.financial]}</dd></div>}
            </dl>
          </div>
        </section>
      </div>

      <aside className="stack" aria-label="Deal details and actions">
        <section className="card" aria-labelledby="det-h">
          <div className="card-head"><h2 id="det-h">Details</h2></div>
          <div className="card-body">
            <dl className="props tight">
              <div><dt>Owner</dt><dd><Person name={lead.owner.displayName} /></dd></div>
              {access.lead && <div><dt>Created by</dt><dd>{lead.createdBy.displayName}</dd></div>}
              <div><dt>Created</dt><dd className="num">{fmtDateTime(lead.createdAt)}</dd></div>
              <div><dt>Last activity</dt><dd className="num">{fmtDateTime(lead.lastActivityAt)}</dd></div>
              {lead.closedAt && <div><dt>Closed</dt><dd className="num">{fmtDateTime(lead.closedAt)}</dd></div>}
            </dl>
          </div>
        </section>

        {manage && (
          <section className="card" aria-labelledby="act-h">
            <div className="card-head"><h2 id="act-h">Actions</h2></div>

            <Disclosure title="Log an interaction">
              <form action={logInteraction} className="action-block">
                <input type="hidden" name="leadId" value={lead.id} />
                <div className="field-pair">
                  <Field id="i-type" label="What happened" required>
                    <select id="i-type" name="type" defaultValue="CALL" required autoComplete="off">
                      {MANUAL_INTERACTIONS.map((t) => <option key={t} value={t}>{INTERACTION_LABEL[t]}</option>)}
                    </select>
                  </Field>
                  <Field id="i-date" label="Date"><input id="i-date" name="date" type="date" defaultValue={today} max={today} /></Field>
                </div>
                <Field id="i-summary" label="Summary" required hint="What was discussed and what was agreed.">
                  <textarea id="i-summary" name="summary" rows={3} maxLength={MAX_SUMMARY} required />
                </Field>
                <div><SubmitButton>Log it</SubmitButton></div>
              </form>
            </Disclosure>

            {nextStages.length > 0 && (
              <Disclosure title="Move stage">
                <form action={changeStage} className="action-block">
                  <input type="hidden" name="leadId" value={lead.id} />
                  <Field id="s-stage" label="New stage" required>
                    <select id="s-stage" name="stage" required defaultValue={nextStages[0]} autoComplete="off">
                      {nextStages.map((s) => <option key={s} value={s}>{lead.stage === "LOST" ? "Reopen as " : lead.stage === "ON_HOLD" && s === lead.heldFromStage ? "Resume as " : ""}{STAGE_LABEL[s]}</option>)}
                    </select>
                  </Field>
                  <Field id="s-reason" label="Reason" hint="Required when marking a lead lost or cancelled, or putting it on hold.">
                    <textarea id="s-reason" name="reason" rows={2} maxLength={MAX_REASON} />
                  </Field>
                  <div><SubmitButton className="quiet">Change stage</SubmitButton></div>
                </form>
              </Disclosure>
            )}

            {canForecast(lead) && (
              <Disclosure title="Forecast" hint={lead.valueMinor === null ? "No value set" : undefined}>
                <form action={setForecast} className="action-block">
                  <input type="hidden" name="leadId" value={lead.id} />
                  <div className="field-pair">
                    <Field id="fv-value" label="Expected value" hint="Your estimate. Leave empty if unknown."><input id="fv-value" name="value" inputMode="decimal" maxLength={14} defaultValue={lead.valueMinor === null ? "" : (lead.valueMinor / 100).toFixed(2)} /></Field>
                    <Field id="fv-currency" label="Currency"><select id="fv-currency" name="currency" defaultValue={lead.valueCurrency ?? DEAL_CURRENCIES[0]} autoComplete="off">{DEAL_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}</select></Field>
                  </div>
                  <Field id="fv-close" label="Expected to close"><input id="fv-close" name="expectedCloseOn" type="date" defaultValue={lead.expectedCloseOn ? dueStr(lead.expectedCloseOn) : ""} /></Field>
                  <div><SubmitButton className="quiet">Save forecast</SubmitButton></div>
                </form>
              </Disclosure>
            )}

            {open && (
              <Disclosure title="Follow-up" hint={lead.nextFollowUpAt ? `Next: ${fmtDate(lead.nextFollowUpAt)}` : "No date set"}>
                <form action={setFollowUp} className="action-block">
                  <input type="hidden" name="leadId" value={lead.id} />
                  <Field id="f-date" label="Next follow-up date" hint="Leave empty to clear it.">
                    <input id="f-date" name="nextFollowUpAt" type="date" min={today} defaultValue={lead.nextFollowUpAt ? dueStr(lead.nextFollowUpAt) : ""} />
                  </Field>
                  <div><SubmitButton className="quiet">Save date</SubmitButton></div>
                </form>
                <form action={createFollowUpTask} className="action-block">
                  <input type="hidden" name="leadId" value={lead.id} />
                  <input type="hidden" name="clientToken" value={randomUUID()} />
                  <h3>Assign a follow-up task</h3>
                  <Field id="t-title" label="Task" required>
                    <input id="t-title" name="title" maxLength={200} required defaultValue={`Follow up with ${lead.organizationName}`} />
                  </Field>
                  <div className="field-pair">
                    <Field id="t-assignee" label="Who will do it" required>
                      <select id="t-assignee" name="assigneeId" defaultValue={lead.ownerId} required autoComplete="off">
                        {salesPeople.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}
                      </select>
                    </Field>
                    <Field id="t-due" label="Due" required><input id="t-due" name="dueAt" type="date" min={today} required /></Field>
                  </div>
                  <div><SubmitButton>Create task</SubmitButton></div>
                </form>
              </Disclosure>
            )}

            {open && (
              <Disclosure title="Change owner">
                <form action={reassignLead} className="action-block">
                  <input type="hidden" name="leadId" value={lead.id} />
                  <Field id="o-owner" label="Reassign to" hint="The new owner is notified and the change is recorded in the timeline.">
                    <select id="o-owner" name="ownerId" defaultValue={lead.ownerId} autoComplete="off">
                      {salesPeople.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}
                    </select>
                  </Field>
                  <div><SubmitButton className="quiet">Reassign</SubmitButton></div>
                </form>
              </Disclosure>
            )}
          </section>
        )}
      </aside>
    </div>
  );
}

// ---- Timeline: one merged history; each line is already filtered for this viewer (lib/deal-timeline.ts) ----

async function TimelineTab({ user, id }: { user: User; id: string }) {
  const entries = await loadDealTimeline(user, id);
  return (
    <section className="card" aria-labelledby="tl-h">
      <div className="card-head"><h2 id="tl-h">Timeline</h2></div>
      <div className="card-body">
        {entries.length === 0 ? (
          <EmptyState icon={History} title="Nothing to show yet">Events from the parts of this deal you can see will appear here.</EmptyState>
        ) : (
          <ol className="timeline">
            {entries.map((e) => (
              <li key={e.key}>
                <span className="kind">{e.kind}</span>
                {e.actor && <b>{e.actor}</b>}
                <p className="reason">{e.href ? <Link href={e.href}>{e.title}</Link> : e.title}</p>
                {e.detail && <span className="note">{e.detail}</span>}
                <time dateTime={e.at.toISOString()}>{fmtDateTime(e.at)}</time>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}

// ---- Scope and documents: quotations (the deal's priced scope) ----

function ScopeTab({ user, deal }: { user: User; deal: Deal }) {
  const { lead, quotations } = deal;
  // The same check the quotation form and its save use, so this is never a dead link.
  const quotable = deal.access.lead && canQuoteLead(user, lead).ok;
  return (
    <section className="card" aria-labelledby="quote-h">
      <div className="card-head"><h2 id="quote-h">Quotations</h2></div>
      <div className="card-body">
        {quotations.length === 0 && <p className="muted">No quotation has been made for this deal.</p>}
        {quotations.length > 0 && (
          <ul className="list" style={{ margin: "-.5rem -1rem .75rem" }}>
            {quotations.map((q) => (
              <li key={q.id}>
                <div className="grow"><Link href={`/quotations/${q.id}`}>{q.number}</Link><span className="sub-line muted num">{formatMoney(q.totalMinor, q.currency)}</span></div>
                <span className="muted">{quoteStatusLabel(q.status)}</span>
              </li>
            ))}
          </ul>
        )}
        {quotable && <p><Link className="btn" href={`/quotations/new?leadId=${lead.id}`}>Create quotation for this deal</Link></p>}
        {quotable && <p className="muted">The client is taken from this deal. It is saved as a draft: the Finance head marks it sent. Nothing is sent to the customer.</p>}
      </div>
    </section>
  );
}

// ---- Delivery: handovers and the project ----

async function DeliveryTab({ user, deal }: { user: User; deal: Deal }) {
  const { lead, handovers, projects, blockers } = deal;
  const checks = deal.access.lead ? await db.feasibilityCheck.findMany({ where: { leadId: lead.id }, orderBy: { createdAt: "desc" }, take: 20, include: { decidedBy: { select: { displayName: true } } } }) : [];
  const mayAsk = deal.access.lead && canAskFeasibility(user, lead), stop = handoverStop(checks);
  const toAsk = FEASIBILITY_KINDS.filter((k) => !checks.some((c) => c.kind === k && c.status === "PENDING"));
  const handable = deal.access.lead && canHandOverLead(user, lead);
  // V3 slice 4.3: blocked tasks of this deal or its projects, only those the viewer may already open (task rules still apply).
  const blockedTasks = await db.task.findMany({
    where: { AND: [{ status: "BLOCKED" }, { OR: [{ leadId: lead.id }, { projectId: { in: deal.projectIds } }] }, visibleTaskWhere(user)] },
    orderBy: { updatedAt: "desc" }, take: 20,
    select: {
      id: true, title: true, status: true, assignee: { select: { displayName: true } },
      events: { where: { type: "status" }, orderBy: { createdAt: "desc" }, take: 1, select: { detail: true } },
    },
  });
  const now = new Date();
  return (
    <div className="stack">
      {(blockers.length > 0 || blockedTasks.length > 0) && (
        <section className="card" aria-labelledby="bl-h">
          <div className="card-head"><h2 id="bl-h">Blocked</h2></div>
          <div className="card-body">
            <ul className="list" style={{ margin: "-.5rem -1rem" }}>
              {blockers.map((b) => (
                <li key={b.projectId}>
                  <div className="grow">
                    {b.projectName ? <Link href={`/projects/${b.projectId}`}>{b.projectName}</Link> : <span>Delivery</span>}
                    <span className="sub-line">Blocked{blockedFor(b.since, now)}{b.by ? ` · noted by ${b.by}` : ""}: {b.reason}</span>
                  </div>
                </li>
              ))}
              {blockedTasks.map((t) => {
                const reason = taskBlockedReason(t.status, t.events[0]?.detail);
                return (
                  <li key={t.id}>
                    <div className="grow">
                      <Link href={`/tasks/${t.id}`}>{t.title}</Link>
                      <span className="sub-line muted">{t.assignee.displayName} · blocked task: {reason ?? "no reason recorded"}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>
      )}
      {deal.access.lead && (checks.length > 0 || mayAsk) && (
        <section className="card" aria-labelledby="fc-h">
          <div className="card-head"><h2 id="fc-h">Can we deliver this?</h2></div>
          <div className="card-body">
            {checks.length === 0 ? <p className="muted">Nobody has been asked yet. Operations or Engineering has to confirm it before this deal can be handed over. Ask before promising dates.</p> : (
              <ul className="list">{checks.map((c) => (
                <li key={c.id}>
                  <div className="grow"><b>{KIND_LABEL[c.kind]}</b> <span className={c.status === "FEASIBLE" ? "badge ok" : c.status === "NOT_FEASIBLE" ? "badge pr-urgent" : "badge off"}>{FEASIBILITY_LABEL[c.status]}</span>
                    <span className="sub-line muted">{c.note ? `${c.decidedBy?.displayName}: ${c.note}` : c.brief}</span></div>
                  {c.status === "PENDING" && canManageLead(user, lead) && <form action={withdrawFeasibility}><input type="hidden" name="leadId" value={lead.id} /><input type="hidden" name="checkId" value={c.id} /><SubmitButton className="quiet sm">Withdraw</SubmitButton></form>}
                </li>
              ))}</ul>
            )}
            {mayAsk && toAsk.length > 0 && (
              <details className="add-more"><summary>Ask a team</summary><div className="disclosure-body">
                <form action={askFeasibility} className="action-block">
                  <input type="hidden" name="leadId" value={lead.id} />
                  <Field id="fc-kind" label="Team"><select id="fc-kind" name="kind">{toAsk.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select></Field>
                  <Field id="fc-brief" label="What has to be delivered, how much and by when" required hint="They cannot open the deal. They see only this text, so leave out prices and the client's name unless they need them."><textarea id="fc-brief" name="brief" rows={4} minLength={10} maxLength={FEASIBILITY_TEXT_MAX} required /></Field>
                  <div><SubmitButton>Ask</SubmitButton></div>
                </form>
              </div></details>
            )}
          </div>
        </section>
      )}
      <section className="card" aria-labelledby="ho-h">
        <div className="card-head"><h2 id="ho-h">Delivery handover</h2></div>
        <div className="card-body">
          {handovers.length === 0 && <p className="muted">No handover has been sent for this deal.</p>}
          {handovers.length > 0 && (
            <ul className="list" style={{ margin: "-.5rem -1rem 0" }}>
              {handovers.map((h) => (
                <li key={h.id}>
                  <div className="grow">
                    <Link href={`/handovers/${h.id}`}>{h.title}</Link>
                    <span className="sub-line muted">{h.receiver.displayName} · {h.toDepartment.name}</span>
                  </div>
                  <HandoverStatusBadge status={h.status} />
                </li>
              ))}
            </ul>
          )}
          {handable && stop && <p className="hint">{stop}</p>}
          {handable && !stop && <p style={{ marginTop: handovers.length ? "1rem" : 0 }}><Link className="btn" href={`/handovers/new?leadId=${lead.id}`}>Hand over for delivery</Link></p>}
        </div>
      </section>

      <section className="card" aria-labelledby="pj-h">
        <div className="card-head"><h2 id="pj-h">Project</h2></div>
        <div className="card-body">
          {projects.length === 0 ? (
            <p className="muted">No project has been started yet. The receiver starts it once the handover is accepted.</p>
          ) : (
            <ul className="list" style={{ margin: "-.5rem -1rem" }}>
              {projects.map((p) => (
                <li key={p.id}>
                  <div className="grow"><Link href={`/projects/${p.id}`}>{p.name}</Link><span className="sub-line muted">Owner {p.owner.displayName}</span></div>
                  <ProjectStatusBadge status={p.status} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}

// ---- Financials: invoices, read by Finance only ----

function FinancialsTab({ user, deal, today }: { user: User; deal: Deal; today: string }) {
  const { lead, invoices } = deal;
  const totals = dealTotals(invoices);
  return (
    <div className="stack">
      <section className="card" aria-labelledby="fin-h">
        <div className="card-head"><h2 id="fin-h">Money</h2></div>
        <div className="card-body">
          <p><b>{deal.financial ? FINANCIAL_LABEL[deal.financial] : "Not available"}</b></p>
          {totals.length === 0 ? (
            <p className="muted">Nothing has been sent to the client yet. Drafts and cancelled invoices are not counted.</p>
          ) : (
            <dl className="props">
              {totals.map((t) => (
                <div key={t.currency}>
                  <dt>{t.currency}</dt>
                  <dd className="num">Billed {formatMoney(t.billedMinor, t.currency)} · received {formatMoney(t.paidMinor, t.currency)} · outstanding {formatMoney(t.outstandingMinor, t.currency)}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </section>
      <section className="card" aria-labelledby="inv-h">
        <div className="card-head"><h2 id="inv-h">Invoices</h2></div>
        <div className="card-body">
          {invoices.length === 0 && <p className="muted">No invoice has been made for this deal.</p>}
          {invoices.length > 0 && (
            <ul className="list" style={{ margin: "-.5rem -1rem .75rem" }}>
              {invoices.map((i) => (
                <li key={i.id}>
                  <div className="grow"><Link href={`/sales-invoices/${i.id}`}>{i.number}</Link><span className="sub-line muted num">{formatMoney(i.totalMinor, i.currency)} · due {fmtDate(i.dueDate)}</span></div>
                  <SalesStatusBadge status={i.status} dueDate={i.dueDate} today={today} />
                </li>
              ))}
            </ul>
          )}
          {can(user, "finance.records.manage") && <p><Link className="btn" href={`/sales-invoices/new?leadId=${lead.id}`}>Create invoice for this deal</Link></p>}
        </div>
      </section>
    </div>
  );
}

// ---- Activity: follow-up work on the deal (Sales only; task access rules still apply) ----

async function ActivityTab({ user, deal }: { user: User; deal: Deal }) {
  const { lead } = deal;
  const today = todayStr();
  const tasks = await db.task.findMany({
    where: { AND: [{ leadId: lead.id }, visibleTaskWhere(user)] },
    orderBy: [{ dueAt: "asc" }], take: 20,
    select: { id: true, title: true, status: true, dueAt: true, assignee: { select: { displayName: true } } },
  });
  return (
    <section className="card" aria-labelledby="tasks-h">
      <div className="card-head"><h2 id="tasks-h">Follow-up tasks</h2></div>
      <div className="card-body">
        {tasks.length === 0 ? (
          <p className="muted">No follow-up tasks for this deal.</p>
        ) : (
          <ul className="list" style={{ margin: "-.5rem -1rem" }}>
            {tasks.map((t) => (
              <li key={t.id}>
                <div className="grow">
                  <Link href={`/tasks/${t.id}`}>{t.title}</Link>
                  <span className="sub-line muted">
                    {t.assignee.displayName} · {STATUS_LABEL[t.status] ?? t.status} · due {fmtDate(t.dueAt)}
                    {t.dueAt && dueStr(t.dueAt) < today && isOpenTask(t.status) ? " · overdue" : ""}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

// ---- Meetings: only the ones this viewer organises or is invited to (a deal meeting is not visible to the whole Sales team) ----------
async function MeetingsCard({ userId, leadId }: { userId: string; leadId: string }) {
  const rows = await db.meeting.findMany({
    where: { AND: [visibleMeetingWhere({ id: userId }), { leadId }] }, orderBy: { startsAt: "desc" }, take: 5,
    select: { id: true, title: true, status: true, startsAt: true, endsAt: true },
  });
  return (
    <section className="card mb-4" aria-labelledby="mtg-h">
      <div className="card-head"><h2 id="mtg-h">Meetings</h2><Link className="btn sm" href={`/meetings/new?leadId=${encodeURIComponent(leadId)}`}>Schedule meeting</Link></div>
      <div className="card-body">
        {rows.length === 0 ? <p className="muted">No meeting is linked to this deal that you organise or are invited to.</p> : (
          <ul className="list">{rows.map((m) => <li key={m.id}><div className="grow"><Link href={`/meetings/${m.id}`}>{m.title}</Link><span className="sub-line muted">{formatMeetingRange(m.startsAt, m.endsAt, APP_TIME_ZONE)}</span></div><MeetingStatusBadge status={m.status} /></li>)}</ul>
        )}
      </div>
    </section>
  );
}
