import { randomUUID } from "node:crypto";
import Link from "next/link";
import { addDeliverable, closeRisk, moveDeliverable, raiseRisk, setHealth } from "@/app/projects/delivery-actions";
import { db } from "./db";
import { canCloseRisk, deliverableSteps, DELIVERABLE_LABEL, DELIVERY_NOTE_MAX, HEALTH_LABEL, HEALTHS, RISK_LEVEL_LABEL, RISK_LEVELS, UNFINISHED_DELIVERABLE } from "./project-delivery";
import { canManageProject, isProjectOpen, type ProjectLike, type ProjectViewer } from "./projects";
import { SubmitButton } from "./submit-button";
import { dueStr, fmtDate, todayStr } from "./tasks";
import { Field } from "./ui";

const LEVEL_CLASS: Record<string, string> = { LOW: "badge off", MEDIUM: "badge pr-high", HIGH: "badge pr-urgent" };
export function HealthBadge({ health }: { health: string | null }) {
  if (!health) return null;
  return <span className={health === "ON_TRACK" ? "badge ok" : health === "AT_RISK" ? "badge pr-high" : "badge pr-urgent"}>{HEALTH_LABEL[health] ?? health}</span>;
}

type Props = {
  viewer: ProjectViewer;
  project: ProjectLike & { id: string; health: string | null; healthNote: string | null; healthAt: Date | null };
  people: { id: string; name: string }[];
};

/** Deliverables, risks and health of one project. The page has already checked that the viewer may open it. */
export async function ProjectDelivery({ viewer, project, people }: Props) {
  const [deliverables, risks] = await Promise.all([
    db.deliverable.findMany({ where: { projectId: project.id }, orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }], take: 200 }),
    db.projectRisk.findMany({ where: { projectId: project.id }, orderBy: { createdAt: "desc" }, take: 100, include: { owner: { select: { displayName: true } } } }),
  ]);
  const open = isProjectOpen(project.status), manage = open && canManageProject(viewer, project), today = todayStr();
  const openRisks = RISK_LEVELS.slice().reverse().flatMap((l) => risks.filter((r) => !r.closedAt && r.level === l)), closed = risks.filter((r) => r.closedAt);
  const id = <input type="hidden" name="projectId" value={project.id} />;
  return (
    <>
      <section className="card" aria-labelledby="dl-h">
        <div className="card-head"><h2 id="dl-h">Deliverables</h2>{deliverables.length > 0 && <span className="head-note num">{deliverables.filter((d) => d.status === "ACCEPTED").length} of {deliverables.filter((d) => d.status !== "DROPPED").length} accepted</span>}</div>
        <div className="card-body">
          {deliverables.length === 0 ? <p className="muted">No deliverables listed. Add what the client should receive, to record when each was delivered and accepted.</p> : (
            <ul className="list">{deliverables.map((d) => (
              <li key={d.id}>
                <div className="grow">
                  <b>{d.title}</b> <span className={d.status === "ACCEPTED" ? "badge ok" : "badge off"}>{DELIVERABLE_LABEL[d.status] ?? d.status}</span>
                  <span className="sub-line muted">
                    {d.acceptedAt ? `Accepted ${fmtDate(d.acceptedAt)}` : d.deliveredAt ? `Delivered ${fmtDate(d.deliveredAt)}` : `Due ${fmtDate(d.dueAt)}`}
                    {d.dueAt && UNFINISHED_DELIVERABLE.includes(d.status as "PLANNED") && !d.deliveredAt && dueStr(d.dueAt) < today ? " · overdue" : ""}{d.note ? ` · ${d.note}` : ""}
                  </span>
                  {manage && deliverableSteps(d.status).map((s) => (
                    <details className="more" key={s.to}><summary>{s.label}</summary>
                      <form action={moveDeliverable} className="action-block">
                        {id}<input type="hidden" name="deliverableId" value={d.id} /><input type="hidden" name="from" value={d.status} /><input type="hidden" name="to" value={s.to} />
                        <Field id={`dn-${d.id}-${s.to}`} label={s.ask} required={s.required}><input id={`dn-${d.id}-${s.to}`} name="note" maxLength={DELIVERY_NOTE_MAX} required={s.required} /></Field>
                        <div><SubmitButton className="quiet sm">{s.label}</SubmitButton></div>
                      </form>
                    </details>
                  ))}
                </div>
              </li>
            ))}</ul>
          )}
          {open && <p className="hint">Need more time, money or scope? <Link href={`/requests/new?projectId=${project.id}`}>Ask for a change to this project</Link>.</p>}
          {manage && (
            <details className="add-more"><summary>Add a deliverable</summary><div className="disclosure-body">
              <form action={addDeliverable} className="action-block">
                {id}<input type="hidden" name="clientToken" value={randomUUID()} />
                <div className="field-pair">
                  <Field id="deliverableTitle" label="What the client receives" required><input id="deliverableTitle" name="deliverableTitle" minLength={3} maxLength={200} required /></Field>
                  <Field id="deliverableDue" label="Due"><input id="deliverableDue" name="deliverableDue" type="date" /></Field>
                </div>
                <div><SubmitButton>Add deliverable</SubmitButton></div>
              </form>
            </div></details>
          )}
        </div>
      </section>

      <section className="card" aria-labelledby="rk-h">
        <div className="card-head"><h2 id="rk-h">Health and risks</h2><HealthBadge health={project.health} /></div>
        <div className="card-body">
          {project.health ? <p>{project.healthNote ?? HEALTH_LABEL[project.health]}{project.healthAt && <span className="sub-line muted">Updated {fmtDate(project.healthAt)}</span>}</p> : <p className="muted">Nobody has said yet how this project is going.</p>}
          {openRisks.length > 0 && (
            <ul className="list">{openRisks.map((r) => (
              <li key={r.id}>
                <div className="grow">
                  <b>{r.title}</b> <span className={LEVEL_CLASS[r.level]}>{RISK_LEVEL_LABEL[r.level]}</span>
                  <span className="sub-line muted">{r.owner.displayName} · since {fmtDate(r.createdAt)}{r.plan ? ` · Plan: ${r.plan}` : ""}</span>
                  {canCloseRisk(viewer, project, r) && (
                    <details className="more"><summary>Close this risk</summary>
                      <form action={closeRisk} className="action-block">
                        {id}<input type="hidden" name="riskId" value={r.id} />
                        <Field id={`ro-${r.id}`} label="How it ended" required><input id={`ro-${r.id}`} name="outcome" minLength={3} maxLength={DELIVERY_NOTE_MAX} required /></Field>
                        <div><SubmitButton className="quiet sm">Close risk</SubmitButton></div>
                      </form>
                    </details>
                  )}
                </div>
              </li>
            ))}</ul>
          )}
          {closed.length > 0 && <details className="more"><summary>Closed risks ({closed.length})</summary><ul className="list">{closed.map((r) => <li key={r.id}><div className="grow">{r.title}<span className="sub-line muted">Closed {fmtDate(r.closedAt)} · {r.outcome}</span></div></li>)}</ul></details>}
          {manage && (
            <details className="add-more"><summary>Update health</summary><div className="disclosure-body">
              <form action={setHealth} className="action-block">
                {id}
                <Field id="health" label="How is it going?"><select id="health" name="health" defaultValue={project.health ?? "ON_TRACK"} autoComplete="off">{HEALTHS.map((h) => <option key={h} value={h}>{HEALTH_LABEL[h]}</option>)}</select></Field>
                <Field id="healthNote" label="What is wrong, and what is needed" hint="Required unless it is on track."><textarea id="healthNote" name="healthNote" rows={2} maxLength={DELIVERY_NOTE_MAX} /></Field>
                <div><SubmitButton className="quiet">Save health</SubmitButton></div>
              </form>
            </div></details>
          )}
          {open && (
            <details className="add-more"><summary>Raise a risk</summary><div className="disclosure-body">
              <form action={raiseRisk} className="action-block">
                {id}<input type="hidden" name="clientToken" value={randomUUID()} />
                <Field id="riskTitle" label="What could go wrong" required><input id="riskTitle" name="riskTitle" minLength={3} maxLength={200} required /></Field>
                <div className="field-pair">
                  <Field id="riskLevel" label="How serious"><select id="riskLevel" name="riskLevel" defaultValue="MEDIUM">{RISK_LEVELS.map((l) => <option key={l} value={l}>{RISK_LEVEL_LABEL[l]}</option>)}</select></Field>
                  <Field id="riskOwner" label="Who watches it"><select id="riskOwner" name="riskOwner" defaultValue={project.ownerId}>{people.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
                </div>
                <Field id="riskPlan" label="Plan" hint="What you do to avoid it, or if it happens."><textarea id="riskPlan" name="riskPlan" rows={2} maxLength={DELIVERY_NOTE_MAX} /></Field>
                <div><SubmitButton>Add risk</SubmitButton></div>
              </form>
            </div></details>
          )}
        </div>
      </section>
    </>
  );
}
