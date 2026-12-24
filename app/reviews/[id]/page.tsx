import { redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { Flash } from "@/lib/task-ui";
import { Field, PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { ConfirmSubmit } from "@/lib/confirm";
import { fmtDate, fmtDateTime } from "@/lib/tasks";
import { MAX_REVIEW_TEXT, RATING_LABEL, availableReviewActions, reviewRole, reviewStage, visibleParts } from "@/lib/reviews";
import { actOnReview } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Performance review" };

const Rating = ({ name, value, required }: { name: string; value?: number | null; required?: boolean }) => (
  <fieldset className="radio-list"><legend>Rating{required ? " *" : ""}</legend>
    {[1, 2, 3, 4, 5].map((n) => <label key={n}><input type="radio" name={name} value={n} defaultChecked={value === n} required={required} /> {n} – {RATING_LABEL[n]}</label>)}
  </fieldset>
);

export default async function ReviewPage(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; ok?: string }> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const user = await requireUser();
  const r = await db.performanceReview.findUnique({
    where: { id: params.id },
    include: { cycle: true, employee: { select: { displayName: true } }, reviewer: { select: { displayName: true } } },
  });
  // Missing and forbidden look the same; the head of HR never opens their own review through the HR role.
  const role = r ? reviewRole(user.id, can(user, "hr.reviews.manage"), r) : null;
  if (!r || !role || r.cycle.status === "DRAFT") redirect("/reviews");
  if (role === "hr") await db.auditEvent.create({ data: { actorUserId: user.id, action: "review.view", resourceType: "review", resourceId: r.id, outcome: "success" } });
  const see = visibleParts(role, r);
  const acts = availableReviewActions(role, r, r.cycle.status);
  return (
    <Shell>
      <PageHeader title={role === "employee" ? `Your review · ${r.cycle.name}` : `${r.employee.displayName} · ${r.cycle.name}`}
        crumbs={[{ label: "Performance reviews", href: "/reviews" }, { label: r.cycle.name }]}
        description={`Period ${fmtDate(r.cycle.periodStart)} – ${fmtDate(r.cycle.periodEnd)} · due ${fmtDate(r.cycle.dueOn)} · reviewer ${r.reviewer.displayName} · ${reviewStage(r)}`} />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      <div className="stack">
        <section className="card"><div className="card-body stack">
          <h2>Self review</h2>
          {acts.includes("self") ? (
            <form action={actOnReview} className="stack">
              <input type="hidden" name="id" value={r.id} /><input type="hidden" name="action" value="self" />
              <Field id="self-text" label="What went well, what was hard, what you want to do next" required><textarea id="self-text" name="text" rows={8} maxLength={MAX_REVIEW_TEXT} required /></Field>
              <Rating name="rating" required />
              <ConfirmSubmit label="Submit self review" title="Submit your self review?" message="You cannot change it afterwards. Your reviewer will see it." confirmLabel="Submit" />
            </form>
          ) : see.self && r.selfSubmittedAt ? (
            <><p className="pre-line">{r.selfText}</p><p className="muted">Rating {r.selfRating} – {RATING_LABEL[r.selfRating ?? 0]} · submitted {fmtDateTime(r.selfSubmittedAt)}</p></>
          ) : <p className="muted">{role === "employee" ? "Not submitted." : "Not submitted yet."}</p>}
        </div></section>

        <section className="card"><div className="card-body stack">
          <h2>Reviewer&apos;s review</h2>
          {acts.includes("manager") ? (
            <form action={actOnReview} className="stack">
              <input type="hidden" name="id" value={r.id} /><input type="hidden" name="action" value="manager" />
              <Field id="mgr-text" label="Your review" hint="Saved as a draft: the person sees it only after you share it."><textarea id="mgr-text" name="text" rows={8} maxLength={MAX_REVIEW_TEXT} defaultValue={r.managerText ?? ""} /></Field>
              <Rating name="rating" value={r.managerRating} />
              <div className="btn-row"><SubmitButton className="ghost">Save draft</SubmitButton></div>
            </form>
          ) : see.manager && r.managerText ? (
            <><p className="pre-line">{r.managerText}</p><p className="muted">Rating {r.managerRating} – {RATING_LABEL[r.managerRating ?? 0]}{r.sharedAt ? ` · shared ${fmtDateTime(r.sharedAt)}` : " · draft, not shared"}</p></>
          ) : <p className="muted">{role === "employee" ? "Not shared with you yet." : "Not written yet."}</p>}
          {acts.includes("share") && (
            <form action={actOnReview}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="action" value="share" />
              <ConfirmSubmit label="Share with the person" title="Share this review?" message="It becomes final and the person is told." confirmLabel="Share" /></form>
          )}
        </div></section>

        {(r.sharedAt || r.acknowledgedAt) && (
          <section className="card"><div className="card-body stack">
            <h2>Acknowledgement</h2>
            {acts.includes("acknowledge") ? (
              <form action={actOnReview} className="stack">
                <input type="hidden" name="id" value={r.id} /><input type="hidden" name="action" value="acknowledge" />
                <Field id="ack" label="Your comment (optional)"><textarea id="ack" name="text" rows={3} maxLength={MAX_REVIEW_TEXT} /></Field>
                <div className="btn-row"><SubmitButton>I have read my review</SubmitButton></div>
              </form>
            ) : r.acknowledgedAt ? (
              <><p className="muted">Acknowledged {fmtDateTime(r.acknowledgedAt)}</p>{r.employeeComment && <p className="pre-line">{r.employeeComment}</p>}</>
            ) : <p className="muted">Waiting for {r.employee.displayName} to read it.</p>}
          </div></section>
        )}
      </div>
    </Shell>
  );
}
