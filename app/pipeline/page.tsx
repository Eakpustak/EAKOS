import { Suspense } from "react";
import { can } from "@/lib/permissions";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AlarmClock, CalendarX, Hourglass, Timer, Target, Trophy } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { PageHeader } from "@/lib/ui";
import { PanelSkeleton, TileSkeletons } from "@/lib/section-skeleton";
import { todayStr } from "@/lib/tasks";
import { OPEN_STAGES, WON_STAGES } from "@/lib/leads";
import { HANDOVER_STATUSES, HANDOVER_STATUS_LABEL, ackCutoff } from "@/lib/handovers";
import { loadSla } from "@/lib/sla-server";
import { formatLimit } from "@/lib/sla";
import { PROJECT_STATUSES, projectStatusLabel } from "@/lib/projects";
import { loadPipelineInsights } from "@/lib/pipeline-insights-server";
import { formatSpan } from "@/lib/pipeline-insights";
import { closedOutcomes, closedWindowStart, CLOSED_WINDOW_DAYS, countFor, openLeadTotal, sharePercent, stageBreakdown, winRatePercent } from "@/lib/pipeline";

export const dynamic = "force-dynamic";
export const metadata = { title: "Pipeline summary" };

/**
 * Management summary of the sales pipeline: COUNTS ONLY (RULES 1.9, 2.7). The queries below are
 * company-wide aggregates, which is safe only because nothing identifying is selected and the
 * page is limited to the Sales head and the Management head. Do not add names, organisations,
 * owners or notes here without a new decision.
 */
export default async function PipelineSummary() {
  const user = await requireUser();
  if (!can(user, "sales.pipeline.read")) redirect("/");

  const today = todayStr();
  const { ackHours, dealStageDays } = (await loadSla()).values;
  const t = new Date(`${today}T00:00:00.000Z`);
  // P3: the insights read every deal's history, so they stream in; the plain counts below answer first.
  const insightsP = loadPipelineInsights(new Date(), dealStageDays);
  insightsP.catch(() => {}); // still thrown where it is awaited; this only stops an early failure counting as unhandled
  const [byStage, overdue, none, closedGroups, handoverGroups, unacknowledged, projectGroups] = await Promise.all([
    db.lead.groupBy({ by: ["stage"], _count: { _all: true } }),
    db.lead.count({ where: { stage: { in: OPEN_STAGES }, nextFollowUpAt: { lt: t } } }),
    db.lead.count({ where: { stage: { in: OPEN_STAGES }, nextFollowUpAt: null } }),
    db.lead.groupBy({ by: ["stage"], where: { stage: { in: [...WON_STAGES, "LOST"] }, closedAt: { gte: closedWindowStart() } }, _count: { _all: true } }),
    db.handover.groupBy({ by: ["status"], where: { leadId: { not: null } }, _count: { _all: true } }),
    db.handover.count({ where: { leadId: { not: null }, status: "PENDING", sentAt: { lt: ackCutoff(new Date(), ackHours) } } }),
    db.project.groupBy({ by: ["status"], where: { handover: { is: { leadId: { not: null } } } }, _count: { _all: true } }),
  ]);

  const rows = stageBreakdown(byStage.map((g) => ({ stage: g.stage, count: g._count._all })));
  const open = openLeadTotal(rows);
  const closed = closedGroups.map((g) => ({ key: g.stage as string, count: g._count._all }));
  const { won, lost } = closedOutcomes(closed);
  const rate = winRatePercent(won, lost);
  const handovers = handoverGroups.map((g) => ({ key: g.status as string, count: g._count._all }));
  const projects = projectGroups.map((g) => ({ key: g.status as string, count: g._count._all }));
  const handoverTotal = handovers.reduce((n, g) => n + g.count, 0);
  const projectTotal = projects.reduce((n, g) => n + g.count, 0);

  return (
    <Shell>
      <PageHeader
        title="Pipeline summary"
        description="Counts only. Organisations, contacts, owners and notes stay with each lead's owner and the Sales head."
      />
      <div className="stats mb-6">
        <div className="stat">
          <span className="stat-top">Open leads<Target className="ic" aria-hidden="true" /></span>
          <span className="stat-num">{open}</span><span className="stat-note">New through Negotiation</span>
        </div>
        <div className={`stat${overdue > 0 ? " bad" : ""}`}>
          <span className="stat-top">Follow-ups overdue<AlarmClock className="ic" aria-hidden="true" /></span>
          <span className="stat-num">{overdue}</span><span className="stat-note">Open leads past their follow-up date</span>
        </div>
        <div className={`stat${none > 0 ? " warn" : ""}`}>
          <span className="stat-top">No follow-up planned<CalendarX className="ic" aria-hidden="true" /></span>
          <span className="stat-num">{none}</span><span className="stat-note">Open leads with no date set</span>
        </div>
        <div className="stat">
          <span className="stat-top">Won / lost<Trophy className="ic" aria-hidden="true" /></span>
          <span className="stat-num">{won} / {lost}</span>
          <span className="stat-note">{rate === null ? `Nothing closed in the last ${CLOSED_WINDOW_DAYS} days` : `${rate}% won, last ${CLOSED_WINDOW_DAYS} days`}</span>
        </div>
      </div>

      <div className="stats mb-6">
        <Suspense fallback={<TileSkeletons count={2} />}><InsightTiles insights={insightsP} open={open} dealStageDays={dealStageDays} /></Suspense>
      </div>

      {can(user, "sales.leads.read_all") && <p className="hint mb-6">You are the Sales head, so you can open the individual leads from the <Link href="/leads">Leads list</Link>.</p>}

      <section className="section" aria-labelledby="stage-h">
        <div className="section-head"><h2 id="stage-h">Leads by stage</h2></div>
        <div className="table-wrap"><div className="table-scroll">
          <table className="responsive">
            <thead><tr><th>Stage</th><th>Leads</th><th>Share of open pipeline</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.stage}>
                  <td className="primary">{r.label}</td>
                  <td data-label="Leads" className="num">{r.count}</td>
                  <td data-label="Share of open pipeline" className="num">{r.open ? `${sharePercent(r.count, open)}%` : r.stage === "ON_HOLD" ? "Paused" : "Closed"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div></div>
      </section>

      <Suspense fallback={<><PanelSkeleton /><PanelSkeleton /></>}><InsightSections insights={insightsP} open={open} dealStageDays={dealStageDays} /></Suspense>

      <section className="section" aria-labelledby="handover-h">
        <div className="section-head"><h2 id="handover-h">Delivery handovers from leads <span className="muted num">({handoverTotal})</span></h2></div>
        <p className="hint mb-3">
          {unacknowledged} awaiting acknowledgement for more than {formatLimit(ackHours, "hours")}.
        </p>
        <div className="table-wrap"><div className="table-scroll">
          <table className="responsive">
            <thead><tr><th>Status</th><th>Handovers</th></tr></thead>
            <tbody>
              {HANDOVER_STATUSES.map((s) => (
                <tr key={s}><td className="primary">{HANDOVER_STATUS_LABEL[s]}</td><td data-label="Handovers" className="num">{countFor(handovers, s)}</td></tr>
              ))}
            </tbody>
          </table>
        </div></div>
      </section>

      <section className="section" aria-labelledby="project-h">
        <div className="section-head"><h2 id="project-h">Delivery projects started from those handovers <span className="muted num">({projectTotal})</span></h2></div>
        <div className="table-wrap"><div className="table-scroll">
          <table className="responsive">
            <thead><tr><th>Status</th><th>Projects</th></tr></thead>
            <tbody>
              {PROJECT_STATUSES.map((s) => (
                <tr key={s}><td className="primary">{projectStatusLabel(s)}</td><td data-label="Projects" className="num">{countFor(projects, s)}</td></tr>
              ))}
            </tbody>
          </table>
        </div></div>
      </section>
    </Shell>
  );
}

type InsightProps = { insights: ReturnType<typeof loadPipelineInsights>; open: number; dealStageDays: number };

async function InsightTiles({ insights, open, dealStageDays }: InsightProps) {
  const { stalled, sources: { overall } } = await insights;
  return (
    <>
      <div className={`stat${stalled.total > 0 ? " warn" : ""}`}>
        <span className="stat-top">Stalled deals<Hourglass className="ic" aria-hidden="true" /></span>
        <span className="stat-num">{stalled.total}</span>
        <span className="stat-note">{open === 0 ? "No open deals" : `Open, no activity for ${formatLimit(dealStageDays, "days")}`}</span>
      </div>
      <div className="stat">
        <span className="stat-top">Enquiry to project<Timer className="ic" aria-hidden="true" /></span>
        <span className="stat-num">{overall.medianToProjectMs === null ? "No data yet" : formatSpan(overall.medianToProjectMs)}</span>
        <span className="stat-note">{overall.medianToProjectMs === null ? "No deal has reached a project" : `Median of ${overall.projects} ${overall.projects === 1 ? "deal" : "deals"}, first project`}</span>
      </div>
    </>
  );
}

async function InsightSections({ insights, open, dealStageDays }: InsightProps) {
  const { stalled, sources } = await insights;
  return (
    <>
      <section className="section" aria-labelledby="stalled-h">
        <div className="section-head"><h2 id="stalled-h">Stalled deals <span className="muted num">({stalled.total})</span></h2></div>
        <p className="hint mb-3">Open deals with no activity for {formatLimit(dealStageDays, "days")} or more. Counts only; the Sales head sets the limit on the Time limits page.</p>
        {open === 0 ? <p className="muted" role="status">No open deals yet.</p> : (
          <div className="table-wrap"><div className="table-scroll">
            <table className="responsive">
              <thead><tr><th>Stage</th><th>Stalled deals</th></tr></thead>
              <tbody>
                {stalled.rows.map((r) => (
                  <tr key={r.stage}><td className="primary">{r.label}</td><td data-label="Stalled deals" className="num">{r.count}</td></tr>
                ))}
              </tbody>
            </table>
          </div></div>
        )}
      </section>

      <section className="section" aria-labelledby="source-h">
        <div className="section-head"><h2 id="source-h">Deals by source</h2></div>
        <p className="hint mb-3">
          Every deal ever created, by where it came from. Win rate is won out of won plus lost, so deals still open do not count against a source.
          Time to project is the median from a deal being created to its first project starting.
        </p>
        {sources.rows.length === 0 ? <p className="muted" role="status">No data yet. Deals appear here as they are created.</p> : (
          <div className="table-wrap"><div className="table-scroll">
            <table className="responsive">
              <thead><tr><th>Source</th><th>Deals</th><th>Open</th><th>On hold or cancelled</th><th>Won</th><th>Lost</th><th>Win rate</th><th>Projects started</th><th>Median time to project</th></tr></thead>
              <tbody>
                {sources.rows.map((r) => (
                  <tr key={r.source}>
                    <td className="primary">{r.source}</td>
                    <td data-label="Deals" className="num">{r.deals}</td>
                    <td data-label="Open" className="num">{r.open}</td>
                    <td data-label="On hold or cancelled" className="num">{r.paused}</td>
                    <td data-label="Won" className="num">{r.won}</td>
                    <td data-label="Lost" className="num">{r.lost}</td>
                    <td data-label="Win rate" className="num">{r.winRate === null ? "No data yet" : `${r.winRate}%`}</td>
                    <td data-label="Projects started" className="num">{r.projects}</td>
                    <td data-label="Median time to project" className="num">{r.medianToProjectMs === null ? "No data yet" : formatSpan(r.medianToProjectMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div></div>
        )}
      </section>
    </>
  );
}
