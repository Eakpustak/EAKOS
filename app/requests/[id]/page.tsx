import Link from "next/link";
import { notFound } from "next/navigation";
import { Shell } from "@/lib/shell";
import { canApproveRequests, canDecideStep, MAX_REQUEST_NOTE, REQUEST_STATUS_LABEL, REQUEST_TYPE_LABEL, STEP_STATE_LABEL, visibleRequestWhere } from "@/lib/approval-requests";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { param } from "@/lib/list-ui";
import { canAccessProject } from "@/lib/projects";
import { SubmitButton } from "@/lib/submit-button";
import { Flash } from "@/lib/task-ui";
import { fmtDate } from "@/lib/tasks";
import { Alert, Field, PageHeader } from "@/lib/ui";
import { decide, withdraw } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Request" };

export default async function Request(props: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await props.params;
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const r = await db.approvalRequest.findFirst({
    where: { AND: [{ id: params.id }, visibleRequestWhere(user)] },
    include: {
      requester: { select: { displayName: true } }, project: { include: { members: { select: { userId: true } } } },
      steps: { orderBy: { position: "asc" }, include: { approver: { select: { displayName: true, status: true, memberships: { select: { type: true } } } } } },
    },
  });
  if (!r) notFound();
  const mine = r.requesterId === user.id, step = r.steps.find((s) => canDecideStep(user, s)), current = r.steps.find((s) => s.state === "OPEN");
  const stuck = current && (current.approver.status !== "ACTIVE" || !canApproveRequests(current.approver));
  return (
    <Shell>
      <PageHeader title={r.title} crumbs={[{ label: "Requests", href: "/requests" }, { label: "Request" }]} description={`${REQUEST_TYPE_LABEL[r.type] ?? r.type} · asked by ${r.requester.displayName} on ${fmtDate(r.createdAt)} · ${REQUEST_STATUS_LABEL[r.status]}`} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      {stuck && <Alert kind="info">{`${current.approver.displayName} can no longer decide requests. ${mine ? "Withdraw this one and ask someone else." : "The person who asked has to withdraw it and ask someone else."}`}</Alert>}
      <div className="stack">
        <section className="card" aria-labelledby="what-h">
          <div className="card-head"><h2 id="what-h">What is asked</h2></div>
          <div className="card-body">
            <p className="pre-line">{r.details}</p>
            {r.project && <p className="muted">Project: {canAccessProject(user, r.project) ? <Link href={`/projects/${r.project.id}`}>{r.project.name}</Link> : r.project.name}</p>}
          </div>
        </section>
        <section className="card" aria-labelledby="who-h">
          <div className="card-head"><h2 id="who-h">Approvers, in order</h2></div>
          <ul className="list">{r.steps.map((s) => (
            <li key={s.id}><div className="grow"><b>{s.approver.displayName}</b><span className="sub-line muted">{STEP_STATE_LABEL[s.state]}{s.decidedAt ? ` on ${fmtDate(s.decidedAt)}` : ""}{s.note ? ` · ${s.note}` : ""}</span></div></li>
          ))}</ul>
        </section>
        {step && (
          <section className="card" aria-labelledby="dec-h">
            <div className="card-head"><h2 id="dec-h">Your decision</h2></div>
            <div className="card-body">
              <form action={decide} className="action-block">
                <input type="hidden" name="requestId" value={r.id} /><input type="hidden" name="stepId" value={step.id} />
                <Field id="note" label="Note" hint="Required when you reject. The person who asked and the other approvers can read it."><textarea id="note" name="note" rows={3} maxLength={MAX_REQUEST_NOTE} /></Field>
                <div className="btn-row"><SubmitButton name="answer" value="approve">Approve</SubmitButton><SubmitButton name="answer" value="reject" className="quiet">Reject</SubmitButton></div>
              </form>
            </div>
          </section>
        )}
        {mine && r.status === "PENDING" && <form action={withdraw}><input type="hidden" name="requestId" value={r.id} /><SubmitButton className="quiet">Withdraw this request</SubmitButton></form>}
      </div>
    </Shell>
  );
}
