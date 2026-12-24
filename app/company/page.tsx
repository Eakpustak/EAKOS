import { redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { ACCESS_KIND_LABEL, companyAreas, seesDealDetails } from "@/lib/company-access";
import { DEALS_SHOWN, loadDeals, loadProjects, loadWork, PROJECTS_SHOWN } from "@/lib/company-view-server";
import { db } from "@/lib/db";
import { forecastTotals } from "@/lib/deal-forecast";
import { formatMoney } from "@/lib/expenses";
import { stageLabel } from "@/lib/lead-stages";
import { HEALTH_LABEL } from "@/lib/project-delivery";
import { milestoneProgress, projectStatusLabel } from "@/lib/projects";
import { openAccess } from "@/lib/services/company-access";
import { fmtDate, todayStr } from "@/lib/tasks";
import { PageHeader } from "@/lib/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Company overview" };

export default async function CompanyOverview() {
  const user = await requireUser();
  const access = await openAccess(user.id), areas = companyAreas(access, todayStr());
  if (!access || !areas.length) redirect("/");
  const details = seesDealDetails(access);
  // Someone from outside reading company figures leaves a trace.
  if (access.kind === "ADVISOR") await db.auditEvent.create({ data: { actorUserId: user.id, action: "user.company_view", resourceType: "user", resourceId: user.id, outcome: "success", metadata: { areas } } });
  const [work, projects, deals] = await Promise.all([areas.includes("WORK") ? loadWork() : null, areas.includes("PROJECTS") ? loadProjects() : null, areas.includes("DEALS") ? loadDeals(details) : null]);
  const value = deals ? forecastTotals(deals.totals) : "";
  return (
    <Shell>
      <PageHeader title="Company overview" description={`Read-only. You see this as ${access.kind === "FOUNDER" ? "a founder" : "an advisor"}${access.endsOn ? `, until ${fmtDate(access.endsOn)}` : ""}. Salaries, HR files and finance records are not shown here.`}>
        <div className="meta-row"><span className="badge">{ACCESS_KIND_LABEL[access.kind]}</span></div>
      </PageHeader>
      <div className="stack">
        {work && (
          <section className="card" aria-labelledby="work-h">
            <div className="card-head"><h2 id="work-h">Open work by department</h2></div>
            {work.length === 0 ? <div className="card-body"><p className="muted m-0">No open tasks.</p></div> : (
              <div className="table-scroll"><table className="responsive">
                <thead><tr><th>Department</th><th className="num">Open</th><th className="num">Overdue</th><th className="num">Blocked</th></tr></thead>
                <tbody>{work.map((w) => <tr key={w.name}><td className="primary">{w.name}</td><td data-label="Open" className="num">{w.open}</td><td data-label="Overdue" className="num">{w.overdue}</td><td data-label="Blocked" className="num">{w.blocked}</td></tr>)}</tbody>
              </table></div>
            )}
          </section>
        )}
        {projects && (
          <section className="card" aria-labelledby="proj-h">
            <div className="card-head"><h2 id="proj-h">Projects in progress</h2></div>
            {projects.length === 0 ? <div className="card-body"><p className="muted m-0">No projects in progress.</p></div> : (
              <div className="table-scroll"><table className="responsive">
                <thead><tr><th>Project</th><th>Department</th><th>Led by</th><th>Status</th><th>Health</th><th>Milestones</th><th>Due</th></tr></thead>
                <tbody>{projects.map((p) => {
                  const m = milestoneProgress(p.milestones);
                  return <tr key={p.id}><td className="primary">{p.name}</td><td data-label="Department">{p.department.name}</td><td data-label="Led by">{p.owner.displayName}</td><td data-label="Status">{projectStatusLabel(p.status)}</td><td data-label="Health">{p.health ? HEALTH_LABEL[p.health] : "Not set"}</td><td data-label="Milestones" className="num">{m.total ? `${m.done} of ${m.total}` : "None"}</td><td data-label="Due" className="num">{fmtDate(p.dueAt)}</td></tr>;
                })}</tbody>
              </table></div>
            )}
            {projects.length === PROJECTS_SHOWN && <p className="hint card-body m-0">Only the first {PROJECTS_SHOWN} are shown.</p>}
          </section>
        )}
        {deals && (
          <section className="card" aria-labelledby="deal-h">
            <div className="card-head"><h2 id="deal-h">Open deals</h2>{value && <span className="head-note num">Expected value: {value}</span>}</div>
            <div className="table-scroll"><table className="responsive">
              <thead><tr><th>Stage</th><th className="num">Deals</th></tr></thead>
              <tbody>{deals.stages.map((s) => <tr key={s.stage}><td className="primary">{stageLabel(s.stage)}</td><td data-label="Deals" className="num">{s.count}</td></tr>)}</tbody>
            </table></div>
            {deals.rows.length > 0 && (
              <div className="table-scroll"><table className="responsive">
                <thead><tr><th>Client</th><th>Stage</th><th>Owner</th><th className="num">Expected value</th><th>Expected to close</th></tr></thead>
                <tbody>{deals.rows.map((d) => <tr key={d.id}><td className="primary">{d.organizationName}</td><td data-label="Stage">{stageLabel(d.stage)}</td><td data-label="Owner">{d.owner.displayName}</td><td data-label="Expected value" className="num">{d.valueMinor !== null && d.valueCurrency ? formatMoney(d.valueMinor, d.valueCurrency) : "—"}</td><td data-label="Expected to close" className="num">{fmtDate(d.expectedCloseOn)}</td></tr>)}</tbody>
              </table></div>
            )}
            {deals.rows.length === DEALS_SHOWN && <p className="hint card-body m-0">Only the first {DEALS_SHOWN} are shown.</p>}
          </section>
        )}
      </div>
    </Shell>
  );
}
