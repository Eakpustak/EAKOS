import { redirect } from "next/navigation";
import { PackageCheck } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canAnswerFeasibility, FEASIBILITY_LABEL, FEASIBILITY_TEXT_MAX, feasibilityKindsFor, KIND_LABEL } from "@/lib/feasibility";
import { SubmitButton } from "@/lib/submit-button";
import { Flash } from "@/lib/task-ui";
import { fmtDate } from "@/lib/tasks";
import { EmptyState, Field, PageHeader } from "@/lib/ui";
import { answerFeasibility } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Feasibility checks" };

/** For the heads of Operations and Engineering. They cannot open deals, so only what Sales wrote for them is loaded: no client, no price. */
export default async function Feasibility(props: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const kinds = feasibilityKindsFor(user);
  if (!kinds.length) redirect("/");
  const select = { id: true, kind: true, brief: true, status: true, note: true, createdAt: true, decidedAt: true, requestedById: true, requestedBy: { select: { displayName: true } }, decidedBy: { select: { displayName: true } } } as const;
  const [waiting, answered] = await Promise.all([
    db.feasibilityCheck.findMany({ where: { kind: { in: kinds }, status: "PENDING" }, orderBy: { createdAt: "asc" }, take: 50, select }),
    db.feasibilityCheck.findMany({ where: { kind: { in: kinds }, status: { in: ["FEASIBLE", "NOT_FEASIBLE"] } }, orderBy: { decidedAt: "desc" }, take: 20, select }),
  ]);
  return (
    <Shell>
      <PageHeader title="Feasibility checks" description="Sales asks whether your team can deliver something. A deal you were asked about goes to delivery only after you say it is feasible." />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      <div className="stack">
        {waiting.length === 0 && <div className="table-wrap"><EmptyState icon={PackageCheck} title="Nothing is waiting for you">New questions from Sales appear here.</EmptyState></div>}
        {waiting.map((c) => (
          <section key={c.id} className="card"><div className="card-body">
            <p className="muted">{KIND_LABEL[c.kind]} · asked by {c.requestedBy.displayName} on {fmtDate(c.createdAt)}</p>
            <p className="pre-line">{c.brief}</p>
            {canAnswerFeasibility(user, c) ? (
              <form action={answerFeasibility} className="action-block">
                <input type="hidden" name="checkId" value={c.id} />
                <Field id={`n-${c.id}`} label="Your answer" required hint="If feasible: what it depends on. If not: why, and what would make it possible."><textarea id={`n-${c.id}`} name="note" rows={3} minLength={10} maxLength={FEASIBILITY_TEXT_MAX} required /></Field>
                <div className="btn-row"><SubmitButton name="answer" value="yes">Feasible</SubmitButton><SubmitButton name="answer" value="no" className="quiet">Not feasible</SubmitButton></div>
              </form>
            ) : <p className="hint m-0">You asked this question, so someone else has to answer it.</p>}
          </div></section>
        ))}
        {answered.length > 0 && (
          <section className="card" aria-labelledby="done-h"><div className="card-head"><h2 id="done-h">Answered</h2></div>
            <ul className="list">{answered.map((c) => (
              <li key={c.id}><div className="grow"><span className="pre-line">{c.brief}</span>
                <span className="sub-line muted">{FEASIBILITY_LABEL[c.status]} · {c.decidedBy?.displayName} · {fmtDate(c.decidedAt)}{c.note ? ` · ${c.note}` : ""}</span></div></li>
            ))}</ul>
          </section>
        )}
      </div>
    </Shell>
  );
}
