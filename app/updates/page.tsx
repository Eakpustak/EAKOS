import { NotebookPen } from "lucide-react";
import { Shell } from "@/lib/shell";
import { ActionForm } from "@/lib/action-form";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { listHref, pageParam, Pager, param, Segmented } from "@/lib/list-ui";
import { todaysUpdate } from "@/lib/services/updates";
import { SubmitButton } from "@/lib/submit-button";
import { Flash } from "@/lib/task-ui";
import { fmtDate } from "@/lib/tasks";
import { EmptyState, Field, PageHeader } from "@/lib/ui";
import { MAX_UPDATE_TEXT, updateHeadOf, visibleUpdateWhere } from "@/lib/work-updates";
import { saveToday } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Work updates" };
const PAGE_SIZE = 25;

export default async function Updates(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const head = updateHeadOf(user).length > 0, team = head && param(searchParams.view) === "team", page = pageParam(searchParams.page);
  const where = { AND: [visibleUpdateWhere(user), team ? { userId: { not: user.id } } : { userId: user.id }] };
  const [today, total, rows] = await Promise.all([
    team ? null : todaysUpdate(user.id),
    db.workUpdate.count({ where }),
    db.workUpdate.findMany({ where, orderBy: [{ day: "desc" }, { updatedAt: "desc" }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE, include: { user: { select: { displayName: true } } } }),
  ]);
  return (
    <Shell>
      <PageHeader title="Work updates" description="A short note about your day, if you want to write one. You and your department head can read it." />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      {head && <Segmented label="Whose updates" items={[{ label: "Mine", href: "/updates", active: !team }, { label: "My team", href: "/updates?view=team", active: team }]} />}
      <div className="stack">
        {!team && (
          <ActionForm action={saveToday} className="panel form-narrow">
            <div className="form-grid">
              <div className="full"><Field id="done" label="What did you get done today?" required><textarea id="done" name="done" rows={3} minLength={3} maxLength={MAX_UPDATE_TEXT} required defaultValue={today?.done ?? ""} /></Field></div>
              <div className="full"><Field id="next" label="What is next?"><textarea id="next" name="next" rows={2} maxLength={MAX_UPDATE_TEXT} defaultValue={today?.next ?? ""} /></Field></div>
              <div className="full"><Field id="blockers" label="Is anything in the way?" hint="If it stops a task, also mark that task as blocked, so the person who gave it to you is told."><textarea id="blockers" name="blockers" rows={2} maxLength={MAX_UPDATE_TEXT} defaultValue={today?.blockers ?? ""} /></Field></div>
            </div>
            <div className="btn-row"><SubmitButton>{today ? "Save changes" : "Save today's update"}</SubmitButton></div>
            <p className="hint">You can change it until the day ends.</p>
          </ActionForm>
        )}
        <section className="card" aria-labelledby="list-h">
          <div className="card-head"><h2 id="list-h">{team ? "From your team" : "Your updates"}</h2></div>
          {rows.length === 0 ? <EmptyState icon={NotebookPen} title="No updates yet">{team ? "Updates your team writes appear here." : "What you save appears here."}</EmptyState> : (
            <ul className="list">{rows.map((r) => (
              <li key={r.id}><div className="grow">
                <b>{team ? `${r.user.displayName} · ` : ""}{fmtDate(r.day)}</b>
                <p className="pre-line m-0">{r.done}</p>
                {r.next && <p className="pre-line m-0"><span className="muted">Next: </span>{r.next}</p>}
                {r.blockers && <p className="pre-line m-0"><span className="muted">In the way: </span>{r.blockers}</p>}
              </div></li>
            ))}</ul>
          )}
          <Pager page={page} total={total} pageSize={PAGE_SIZE} href={(p) => listHref("/updates", { view: team ? "team" : null, page: p > 1 ? p : null })} />
        </section>
      </div>
    </Shell>
  );
}
