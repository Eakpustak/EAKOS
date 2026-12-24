import Link from "next/link";
import { db } from "./db";
import { visibleDecisionWhere } from "./decisions";
import type { HubViewer } from "./hub";
import { fmtDate } from "./tasks";

const SHOWN = 5;

/** The decisions that hold for a project now. Replaced ones stay in the register. */
export async function ProjectDecisions({ viewer, projectId, canRecord }: { viewer: HubViewer; projectId: string; canRecord: boolean }) {
  const where = { AND: [visibleDecisionWhere(viewer), { projectId, replacedBy: { is: null } }] };
  const [total, rows] = await Promise.all([
    db.decision.count({ where }),
    db.decision.findMany({ where, orderBy: [{ decidedOn: "desc" }, { createdAt: "desc" }], take: SHOWN, select: { id: true, title: true, decidedOn: true, decidedBy: { select: { displayName: true } } } }),
  ]);
  if (!total && !canRecord) return null;
  return (
    <section className="card" aria-labelledby="dec-h">
      <div className="card-head"><h2 id="dec-h">Decisions</h2>{total > 0 && <span className="head-note num">{total}</span>}</div>
      <ul className="list">
        {rows.map((d) => (
          <li key={d.id}><div className="grow"><Link href={`/decisions/${d.id}`}>{d.title}</Link><span className="sub-line muted">{d.decidedBy.displayName} · {fmtDate(d.decidedOn)}</span></div></li>
        ))}
        {total === 0 && <li className="muted">No decisions recorded for this project.</li>}
      </ul>
      {(canRecord || total > SHOWN) && (
        <div className="card-body btn-row">
          {canRecord && <Link className="btn ghost sm" href={`/decisions/new?place=PROJECT:${projectId}`}>Record a decision</Link>}
          {total > SHOWN && <Link className="btn quiet sm" href="/decisions">All decisions</Link>}
        </div>
      )}
    </section>
  );
}
