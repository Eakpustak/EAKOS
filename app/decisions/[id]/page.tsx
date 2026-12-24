import Link from "next/link";
import { redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canDecideFor, decisionPlaceLabel, visibleDecisionWhere, type DecisionPlace } from "@/lib/decisions";
import { splitParagraphs } from "@/lib/hub";
import { canAccessMeeting } from "@/lib/meetings";
import { fmtDate } from "@/lib/tasks";
import { Alert, PageHeader, Person } from "@/lib/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Decision" };

export default async function DecisionPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const user = await requireUser();
  const d = await db.decision.findFirst({
    where: { AND: [{ id: params.id }, visibleDecisionWhere(user)] },
    include: {
      department: { select: { name: true } }, decidedBy: { select: { displayName: true } },
      project: { select: { id: true, name: true, ownerId: true, createdById: true, departmentId: true, status: true, members: { select: { userId: true } } } },
      meeting: { select: { id: true, title: true, organizerId: true, participants: { select: { userId: true } } } },
      replaces: { select: { id: true, title: true } }, replacedBy: { select: { id: true, title: true } },
    },
  });
  if (!d) redirect("/decisions");
  const place: DecisionPlace = d.project ? { scope: "PROJECT", project: d.project } : d.departmentId ? { scope: "DEPARTMENT", departmentId: d.departmentId } : { scope: "COMPANY" };
  const meeting = d.meeting && canAccessMeeting(user, d.meeting) ? d.meeting : null;
  return (
    <Shell>
      <PageHeader title={d.title} crumbs={[{ label: "Decisions", href: "/decisions" }, { label: d.title }]}
        actions={!d.replacedBy && canDecideFor(user, place) && <Link className="btn ghost" href={`/decisions/new?replaces=${d.id}`}>Replace this decision</Link>} />
      {d.replacedBy && <Alert kind="info">This decision was replaced. <Link href={`/decisions/${d.replacedBy.id}`}>{d.replacedBy.title}</Link></Alert>}
      <article className="card"><div className="card-body">
        <h2>What was decided</h2>
        {splitParagraphs(d.decision).map((p, i) => <p className="pre-line" key={i}>{p}</p>)}
        {d.context && <><h2>Why</h2>{splitParagraphs(d.context).map((p, i) => <p className="pre-line" key={i}>{p}</p>)}</>}
        <dl className="props">
          <div><dt>For</dt><dd>{d.project ? <Link href={`/projects/${d.project.id}`}>{d.project.name}</Link> : decisionPlaceLabel(d)}</dd></div>
          <div><dt>Decided by</dt><dd><Person name={d.decidedBy.displayName} /></dd></div>
          <div><dt>Date</dt><dd className="num">{fmtDate(d.decidedOn)}</dd></div>
          {meeting && <div><dt>Meeting</dt><dd><Link href={`/meetings/${meeting.id}`}>{meeting.title}</Link></dd></div>}
          {d.replaces && <div><dt>Replaces</dt><dd><Link href={`/decisions/${d.replaces.id}`}>{d.replaces.title}</Link></dd></div>}
        </dl>
      </div></article>
    </Shell>
  );
}
