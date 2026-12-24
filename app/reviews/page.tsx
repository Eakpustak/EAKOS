import Link from "next/link";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { Flash } from "@/lib/task-ui";
import { Field, PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { fmtDate } from "@/lib/tasks";
import { reviewStage } from "@/lib/reviews";
import { createCycle } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Performance reviews" };

/** Your own reviews, the ones you write, and (head of HR) the cycles. */
export default async function Reviews(props: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const hr = can(user, "hr.reviews.manage");
  const [mine, toWrite, cycles] = await Promise.all([
    db.performanceReview.findMany({ where: { employeeId: user.id, cycle: { status: { not: "DRAFT" } } }, orderBy: { createdAt: "desc" }, include: { cycle: { select: { name: true, dueOn: true, status: true } } } }),
    db.performanceReview.findMany({ where: { reviewerId: user.id, cycle: { status: { not: "DRAFT" } } }, orderBy: [{ sharedAt: { sort: "asc", nulls: "first" } }, { createdAt: "desc" }], take: 200, include: { cycle: { select: { name: true, status: true } }, employee: { select: { displayName: true } } } }),
    hr ? db.reviewCycle.findMany({ orderBy: { createdAt: "desc" }, include: { _count: { select: { reviews: true } } } }) : Promise.resolve([]),
  ]);
  return (
    <Shell>
      <PageHeader title="Performance reviews" description="Your self review, your reviewer's view, and the reviews you write." />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      <div className="stack">
        <section className="card"><div className="card-body">
          <h2>Your reviews</h2>
          <ul className="list">
            {mine.map((r) => <li key={r.id}><div className="grow"><Link href={`/reviews/${r.id}`}><b>{r.cycle.name}</b></Link><span className="sub-line muted">{r.cycle.status === "CLOSED" ? "Closed" : `Due ${fmtDate(r.cycle.dueOn)}`} · {reviewStage(r)}</span></div></li>)}
            {mine.length === 0 && <li className="muted">No reviews yet.</li>}
          </ul>
        </div></section>
        {toWrite.length > 0 && (
          <section className="card"><div className="card-body">
            <h2>Reviews you write</h2>
            <ul className="list">
              {toWrite.map((r) => <li key={r.id}><div className="grow"><Link href={`/reviews/${r.id}`}><b>{r.employee.displayName}</b></Link><span className="sub-line muted">{r.cycle.name} · {reviewStage(r)}</span></div></li>)}
            </ul>
          </div></section>
        )}
        {hr && (
          <section className="card"><div className="card-body stack">
            <h2>Review cycles</h2>
            <ul className="list">
              {cycles.map((c) => <li key={c.id}><div className="grow"><Link href={`/reviews/cycles/${c.id}`}><b>{c.name}</b></Link><span className="sub-line muted">{c.status === "DRAFT" ? "Not opened yet" : c.status === "OPEN" ? "Open" : "Closed"} · {c._count.reviews} reviews · due {fmtDate(c.dueOn)}</span></div></li>)}
              {cycles.length === 0 && <li className="muted">No cycles yet.</li>}
            </ul>
            <form action={createCycle} className="form-grid">
              <div className="full"><Field id="name" label="New cycle" required><input id="name" name="name" required maxLength={120} placeholder="For example: 2026 annual review" /></Field></div>
              <Field id="periodStart" label="Period from" required><input id="periodStart" name="periodStart" type="date" required /></Field>
              <Field id="periodEnd" label="Period to" required><input id="periodEnd" name="periodEnd" type="date" required /></Field>
              <Field id="dueOn" label="Due by" required><input id="dueOn" name="dueOn" type="date" required /></Field>
              <div className="full btn-row"><SubmitButton>Create cycle</SubmitButton></div>
            </form>
          </div></section>
        )}
      </div>
    </Shell>
  );
}
