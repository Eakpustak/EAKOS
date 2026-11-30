import Link from "next/link";
import { AlertTriangle, CheckCircle2, ClipboardCheck, HandHelping, TrendingUp } from "lucide-react";
import { EmptyState } from "./ui";
import { HOME_BLOCK_LABEL, splitWork, waitingDays, workHeadline, type HomeBlock } from "./home";
import type { WorkItem } from "./my-work";
import type { HomeData } from "./home-server";
import { stageLabel } from "./lead-stages";
import { fmtDate } from "./tasks";
import { MAX_OUTCOME, MAX_REASON as MAX_CANCEL_REASON } from "./meetings";
import { ReasonSubmit } from "./confirm";
import { cancelMeeting, completeMeeting, markMeetingMissed } from "@/app/meetings/actions";

/** V3 slice 3.2: the Home sections. Presentation only; every rule is in lib/home.ts and every query in lib/home-server.ts. */

const KIND_LABEL: Record<WorkItem["kind"], string> = {
  handover: "Handover", followup: "Follow-up", task: "Task", approval: "Approval", quote: "Quotation", invoice: "Invoice", incident: "Incident", blocker: "Blocked delivery", meeting: "Meeting",
};

function WorkRow({ item, today }: { item: WorkItem; today: string }) {
  const flag = item.overdue ? <span className="badge st-blocked">Overdue</span> : item.dueAt === today ? <span className="badge ho-pending">Due today</span> : null;
  return (
    <li>
      <div className="grow">
        <Link href={item.href}><b>{item.title}</b></Link>
        <span className="sub-line muted">{KIND_LABEL[item.kind]} · {item.detail}{item.dueAt ? ` · due ${fmtDate(new Date(`${item.dueAt}T00:00:00Z`))}` : ""}</span>
      </div>
      {flag}
      {item.meetingId && <MeetingOutcome id={item.meetingId} title={item.title} />}
    </li>
  );
}

/**
 * B4: the organizer closes an ended meeting from Home. Same server actions as the meeting page (they check the organizer, the
 * timing and the status again), and the reply comes back to Home. Rescheduling needs the full form, so it opens the meeting.
 */
function MeetingOutcome({ id, title }: { id: string; title: string }) {
  const hidden = <><input type="hidden" name="id" value={id} /><input type="hidden" name="returnTo" value="/" /></>;
  return (
    <div className="row-actions" aria-label={`Outcome for ${title}`} role="group">
      <form action={completeMeeting}>{hidden}
        <ReasonSubmit label="Held" buttonClass="sm" name="outcome" title={`What came out of "${title}"?`} fieldLabel="Outcome" placeholder="What was decided or agreed" maxLength={MAX_OUTCOME} confirmLabel="Record outcome" />
      </form>
      <form action={markMeetingMissed}>{hidden}
        <ReasonSubmit label="Not held" name="outcome" required={false} title={`"${title}" did not take place`} fieldLabel="Note (optional)" maxLength={MAX_OUTCOME} confirmLabel="Record as not held" />
      </form>
      <form action={cancelMeeting}>{hidden}
        <ReasonSubmit label="Cancelled" name="reason" title={`Cancel "${title}"?`} message="Everyone is told, and Google removes it from their calendars." fieldLabel="Reason" maxLength={MAX_CANCEL_REASON} confirmLabel="Cancel meeting" danger />
      </form>
      <Link className="btn sm quiet" href={`/meetings/${encodeURIComponent(id)}/edit`}>Reschedule</Link>
    </div>
  );
}

/** Everything waiting on the viewer, sorted by lib/my-work. The first few are shown; the rest are one click away, so nothing is hidden. */
export function MyWorkSection({ items, failed, today }: { items: WorkItem[]; failed: string[]; today: string }) {
  const { shown, rest } = splitWork(items);
  const headline = workHeadline(items, today);
  return (
    <section className="section" aria-labelledby="mywork-h">
      <div className="section-head"><h2 id="mywork-h">Needs you{items.length > 0 ? ` (${items.length})` : ""}</h2>{headline && <span className="muted">{headline}</span>}</div>
      {failed.length > 0 && <p role="alert" className="muted">Some items could not be loaded ({failed.join(", ")}). Reload to try again.</p>}
      <div className="table-wrap">
        {items.length === 0 ? (
          failed.length > 0 ? <EmptyState icon={AlertTriangle} title="Could not load your work">Reload the page to try again.</EmptyState>
            : <EmptyState icon={CheckCircle2} title="Nothing is waiting for you">New requests, follow-ups and approvals appear here.</EmptyState>
        ) : (
          <>
            <ul className="list">{shown.map((i) => <WorkRow key={i.key} item={i} today={today} />)}</ul>
            {rest.length > 0 && (
              <details>
                <summary>Show {rest.length} more</summary>
                <ul className="list">{rest.map((i) => <WorkRow key={i.key} item={i} today={today} />)}</ul>
              </details>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function Stat({ href, label, value, tone, note }: { href: string; label: string; value: number; tone?: "warn" | "bad"; note?: string }) {
  return (
    <Link href={href} className={`stat${tone ? ` ${tone}` : ""}`}>
      <span className="stat-top">{label}</span>
      <span className="stat-num">{value}</span>
      {note && <span className="stat-note">{note}</span>}
    </Link>
  );
}

function Block({ id, block, action, children }: { id: string; block: HomeBlock; action?: { href: string; label: string }; children: React.ReactNode }) {
  return (
    <section className="section" aria-labelledby={id}>
      <div className="section-head"><h2 id={id}>{HOME_BLOCK_LABEL[block]}</h2>{action && <Link href={action.href}>{action.label}</Link>}</div>
      {children}
    </section>
  );
}

function Unavailable({ block }: { block: HomeBlock }) {
  return <section className="section"><div className="section-head"><h2>{HOME_BLOCK_LABEL[block]}</h2></div><p role="alert" className="muted">This section could not be loaded. Reload to try again.</p></section>;
}

/** One block per role the viewer holds (`data.blocks`), in lib/home.ts order. A block whose query failed says so instead of vanishing. */
export function RoleBlocks({ data, now }: { data: HomeData; now: Date }) {
  return (
    <>
      {data.blocks.map((b) => {
        if (data.failed.includes(b)) return <Unavailable key={b} block={b} />;
        switch (b) {
          case "sales": {
            const d = data.sales!;
            return (
              <Block key={b} id="blk-sales" block={b} action={{ href: "/leads", label: "All my leads" }}>
                {d.deals.length === 0 ? <div className="table-wrap"><EmptyState icon={TrendingUp} title="No open deals">Leads you own appear here.</EmptyState></div> : (
                  <div className="table-wrap"><ul className="list">
                    {d.deals.map((l) => (
                      <li key={l.id}><div className="grow"><Link href={`/deals/${encodeURIComponent(l.id)}`}><b>{l.organizationName}</b></Link>
                        <span className="sub-line muted">{stageLabel(l.stage)} · {l.nextFollowUpAt ? `follow up ${fmtDate(new Date(`${l.nextFollowUpAt}T00:00:00Z`))}` : "no follow-up planned"}</span></div></li>
                    ))}
                  </ul></div>
                )}
                {d.open > d.deals.length && <p className="muted">{d.open - d.deals.length} more open deals in your list.</p>}
              </Block>
            );
          }
          case "sales-head": {
            const d = data.salesHead!;
            return (
              <Block key={b} id="blk-sales-head" block={b} action={{ href: "/pipeline", label: "Pipeline summary" }}>
                <div className="stats dash-stats">
                  {d.stages.map((s) => <Stat key={s.stage} href="/leads" label={s.label} value={s.count} />)}
                  <Stat href="/leads" label="Stalled deals" value={d.stalledTotal} tone={d.stalledTotal > 0 ? "warn" : undefined} note={`No activity for ${d.stalledDays} ${d.stalledDays === 1 ? "day" : "days"}`} />
                </div>
                {d.stalled.length > 0 && (
                  <div className="table-wrap" style={{ marginTop: ".75rem" }}><ul className="list">
                    {d.stalled.map((s) => (
                      <li key={s.id}><div className="grow"><Link href={`/deals/${encodeURIComponent(s.id)}`}><b>{s.organizationName}</b></Link>
                        <span className="sub-line muted">{stageLabel(s.stage)} · idle {s.idleDays} days</span></div></li>
                    ))}
                  </ul></div>
                )}
              </Block>
            );
          }
          case "tech-lead": {
            const d = data.techLead!;
            return (
              <Block key={b} id="blk-tech-lead" block={b} action={{ href: "/handovers", label: "All handovers" }}>
                {d.incoming.length === 0 ? <div className="table-wrap"><EmptyState icon={HandHelping} title="No delivery requests waiting">New requests for Technology appear here.</EmptyState></div> : (
                  <div className="table-wrap"><ul className="list">
                    {d.incoming.map((h) => (
                      <li key={h.id}><div className="grow"><Link href={`/handovers/${encodeURIComponent(h.id)}`}><b>{h.title}</b></Link>
                        <span className="sub-line muted">From {h.fromDepartment} · {waitingDays(h.sentAt, now)}</span></div>
                        {h.overdue && <span className="badge st-blocked">Overdue</span>}</li>
                    ))}
                  </ul></div>
                )}
                {d.total > d.incoming.length && <p className="muted">{d.total - d.incoming.length} more waiting.</p>}
              </Block>
            );
          }
          case "tech-member": {
            const d = data.techMember!;
            return (
              <Block key={b} id="blk-tech-member" block={b} action={{ href: "/tasks?status=BLOCKED", label: "Blocked tasks" }}>
                {d.blocked.length === 0 ? <div className="table-wrap"><EmptyState icon={ClipboardCheck} title="Nothing is blocked">Tasks you mark as blocked appear here.</EmptyState></div> : (
                  <div className="table-wrap"><ul className="list">
                    {d.blocked.map((t) => (
                      <li key={t.id}><div className="grow"><Link href={`/tasks/${encodeURIComponent(t.id)}`}><b>{t.title}</b></Link>
                        <span className="sub-line muted">Blocked{t.dueAt ? ` · due ${fmtDate(new Date(`${t.dueAt}T00:00:00Z`))}` : ""}</span></div></li>
                    ))}
                  </ul></div>
                )}
                {d.blockedTotal > d.blocked.length && <p className="muted">{d.blockedTotal - d.blocked.length} more blocked.</p>}
              </Block>
            );
          }
          case "finance": {
            const d = data.finance!;
            return (
              <Block key={b} id="blk-finance" block={b} action={{ href: "/sales-invoices", label: "Sales invoices" }}>
                <div className="stats dash-stats">
                  <Stat href="/sales-invoices" label="Overdue invoices" value={d.overdue} tone={d.overdue > 0 ? "bad" : undefined} />
                  <Stat href="/sales-invoices" label="Awaiting payment" value={d.outstanding} />
                  <Stat href="/sales-invoices" label="Drafts to send" value={d.drafts} tone={d.drafts > 0 ? "warn" : undefined} />
                  <Stat href="/quotations" label="Quotations expiring" value={d.expiring} tone={d.expiring > 0 ? "warn" : undefined} note="Within 7 days" />
                </div>
              </Block>
            );
          }
          case "management": {
            const d = data.management!;
            return (
              <Block key={b} id="blk-management" block={b} action={{ href: "/pipeline", label: "Pipeline summary" }}>
                <div className="stats dash-stats">
                  <Stat href="/pipeline" label="Open leads" value={d.openLeads} note="Counts only" />
                  <Stat href="/pipeline" label="Requests not acknowledged" value={d.unacknowledged} tone={d.unacknowledged > 0 ? "warn" : undefined} />
                  <Stat href="/pipeline" label="Projects in progress" value={d.projects} />
                </div>
              </Block>
            );
          }
        }
      })}
    </>
  );
}
