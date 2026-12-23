import Link from "next/link";
import { redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { Flash } from "@/lib/task-ui";
import { PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { ConfirmSubmit } from "@/lib/confirm";
import { fmtDate } from "@/lib/tasks";
import { reviewStage } from "@/lib/reviews";
import { closeCycle, openCycle } from "../../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Review cycle" };

/** Head of HR: progress of a cycle. Ratings and text are opened per review (the head's own review stays hidden until shared). */
export default async function CyclePage(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; ok?: string }> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const user = await requireUser();
  if (!can(user, "hr.reviews.manage")) redirect("/reviews");
  const c = await db.reviewCycle.findUnique({ where: { id: params.id }, include: { reviews: { include: { employee: { select: { displayName: true } }, reviewer: { select: { displayName: true } } }, orderBy: { employee: { displayName: "asc" } } } } });
  if (!c) redirect("/reviews");
  const done = c.reviews.filter((r) => r.acknowledgedAt || r.sharedAt).length;
  return (
    <Shell>
      <PageHeader title={c.name} crumbs={[{ label: "Performance reviews", href: "/reviews" }, { label: c.name }]}
        description={`Period ${fmtDate(c.periodStart)} – ${fmtDate(c.periodEnd)} · due ${fmtDate(c.dueOn)} · ${c.status === "DRAFT" ? "not opened yet" : c.status === "OPEN" ? "open" : "closed"}`} />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      {c.status === "DRAFT" && (
        <form action={openCycle} className="panel stack mb-4">
          <input type="hidden" name="id" value={c.id} />
          <p>Opening creates a review for every active person. The reviewer is the head of their main department; for heads, the head of Management; for the head of Management, the head of HR. Everyone is told.</p>
          <div className="btn-row"><SubmitButton>Open the cycle</SubmitButton></div>
        </form>
      )}
      {c.status === "OPEN" && (
        <form className="mb-4" action={closeCycle}>
          <input type="hidden" name="id" value={c.id} />
          <ConfirmSubmit label="Close the cycle" title="Close this cycle?" message="Everything becomes read-only. Reviews not shared by now stay unshared." confirmLabel="Close" />
        </form>
      )}
      {c.reviews.length > 0 && (
        <div className="table-wrap"><div className="table-scroll"><table className="responsive">
          <caption className="sr-only">Reviews in this cycle</caption>
          <thead><tr><th>Person</th><th>Reviewer</th><th>Stage</th></tr></thead>
          <tbody>{c.reviews.map((r) => (
            <tr key={r.id}><td className="primary">{r.employeeId === user.id ? r.employee.displayName : <Link className="row-link" href={`/reviews/${r.id}`}>{r.employee.displayName}</Link>}</td><td data-label="Reviewer">{r.reviewer.displayName}</td><td data-label="Stage">{reviewStage(r)}</td></tr>
          ))}</tbody>
        </table></div><p className="muted" style={{ padding: ".5rem 1rem" }}>{done} of {c.reviews.length} shared.</p></div>
      )}
    </Shell>
  );
}
