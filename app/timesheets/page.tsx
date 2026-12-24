import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { Field, PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { ConfirmSubmit } from "@/lib/confirm";
import { helpedTaskWhere } from "@/lib/task-helpers";
import { OPEN_STATUSES, todayStr } from "@/lib/tasks";
import { MAX_NOTE, fmtMinutes, isLocked, shiftWeek, weekOf, weekTotals } from "@/lib/timesheets";
import { addTimeEntry, removeTimeEntry } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Timesheet" };

const dayLabel = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** Your week of logged time. Department heads also see their members' weekly totals. */
export default async function Timesheets(
  props: { searchParams: Promise<{ w?: string; error?: string; ok?: string }> }
) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const today = todayStr();
  const week = weekOf(/^\d{4}-\d{2}-\d{2}$/.test(searchParams.w ?? "") ? searchParams.w! : today);
  const from = new Date(`${week[0]}T00:00:00Z`), to = new Date(`${week[6]}T00:00:00Z`);
  const heads = user.memberships.filter((m) => m.type === "HEAD").map((m) => m.departmentId);
  const [mine, tasks, projects, team] = await Promise.all([
    db.timeEntry.findMany({ where: { userId: user.id, workDate: { gte: from, lte: to } }, orderBy: [{ workDate: "asc" }, { createdAt: "asc" }], include: { task: { select: { id: true, title: true } }, project: { select: { id: true, name: true } } } }),
    db.task.findMany({ where: { OR: [{ assigneeId: user.id }, helpedTaskWhere(user)], status: { in: [...OPEN_STATUSES] } }, orderBy: { updatedAt: "desc" }, take: 50, select: { id: true, title: true } }),
    db.project.findMany({ where: { OR: [{ ownerId: user.id }, { members: { some: { userId: user.id } } }], status: { notIn: ["COMPLETED", "CANCELLED"] } }, orderBy: { name: "asc" }, take: 50, select: { id: true, name: true } }),
    heads.length ? db.user.findMany({
      where: { status: "ACTIVE", id: { not: user.id }, memberships: { some: { departmentId: { in: heads } } } }, orderBy: { displayName: "asc" },
      select: { id: true, displayName: true, timeEntries: { where: { workDate: { gte: from, lte: to } }, select: { userId: true, workDate: true, minutes: true } } },
    }) : Promise.resolve([]),
  ]);
  const myDays = weekTotals(mine, week).get(user.id) ?? [0, 0, 0, 0, 0, 0, 0];
  const total = myDays.reduce((a, b) => a + b, 0);
  const defaultDay = week.includes(today) ? today : week[0] <= today ? week[6] : today;
  return (
    <Shell>
      <PageHeader title="Timesheet" description="Log the time you spend, optionally against a task or project." />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      <div className="btn-row mb-4 items-center">
        <Link className="btn quiet sm" href={`/timesheets?w=${shiftWeek(week[0], -1)}`} aria-label="Previous week"><ChevronLeft className="ic" aria-hidden="true" /></Link>
        <b>{dayLabel(week[0])} – {dayLabel(week[6])}</b>
        <Link className="btn quiet sm" href={`/timesheets?w=${shiftWeek(week[0], 1)}`} aria-label="Next week"><ChevronRight className="ic" aria-hidden="true" /></Link>
        {!week.includes(today) && <Link className="btn ghost sm" href="/timesheets">This week</Link>}
      </div>
      <div className="layout-2">
        <div className="stack">
          <section className="card"><div className="card-body">
            <h2>Your week · {fmtMinutes(total)} h</h2>
            <div className="table-scroll"><table>
              <thead><tr>{week.map((d) => <th key={d} className="num">{dayLabel(d)}</th>)}</tr></thead>
              <tbody><tr>{myDays.map((m, i) => <td key={i} className="num">{m ? fmtMinutes(m) : "—"}</td>)}</tr></tbody>
            </table></div>
            <ul className="list mt-4">
              {mine.map((e) => {
                const iso = e.workDate.toISOString().slice(0, 10);
                return (
                  <li key={e.id}>
                    <div className="grow"><b className="num">{fmtMinutes(e.minutes)}</b> · {dayLabel(iso)}
                      {e.task ? <> · <Link href={`/tasks/${e.task.id}`}>{e.task.title}</Link></> : e.project ? <> · <Link href={`/projects/${e.project.id}`}>{e.project.name}</Link></> : null}
                      {e.note && <span className="sub-line muted">{e.note}</span>}
                    </div>
                    {!isLocked(iso, today) && <form action={removeTimeEntry}><input type="hidden" name="id" value={e.id} /><ConfirmSubmit danger label="Remove" title="Remove this time entry?" message="The hours are taken off your timesheet." confirmLabel="Remove" /></form>}
                  </li>
                );
              })}
              {mine.length === 0 && <li className="muted">Nothing logged this week.</li>}
            </ul>
          </div></section>
          {team.length > 0 && (
            <section className="card"><div className="card-body">
              <h2>Your team this week</h2>
              <div className="table-scroll"><table className="responsive">
                <thead><tr><th>Person</th>{week.map((d) => <th key={d} className="num">{dayLabel(d).split(" ")[0]}</th>)}<th className="num">Total</th></tr></thead>
                <tbody>{team.map((p) => {
                  const days = weekTotals(p.timeEntries, week).get(p.id) ?? [0, 0, 0, 0, 0, 0, 0];
                  return <tr key={p.id}><td className="primary">{p.displayName}</td>{days.map((m, i) => <td key={i} data-label={dayLabel(week[i])} className="num">{m ? fmtMinutes(m) : "—"}</td>)}<td data-label="Total" className="num"><b>{fmtMinutes(days.reduce((a, b) => a + b, 0))}</b></td></tr>;
                })}</tbody>
              </table></div>
            </div></section>
          )}
        </div>
        <aside className="stack">
          <section className="card"><div className="card-body">
            <h2>Log time</h2>
            <form action={addTimeEntry} className="stack">
              <Field id="date" label="Day" required><input id="date" name="date" type="date" max={today} defaultValue={defaultDay > today ? today : defaultDay} required /></Field>
              <Field id="duration" label="Time" required hint="For example 1:30, 1.5 or 45m."><input id="duration" name="duration" required inputMode="decimal" maxLength={10} /></Field>
              <Field id="on" label="On">
                <select id="on" name="on" defaultValue="">
                  <option value="">General work</option>
                  {tasks.length > 0 && <optgroup label="My open tasks">{tasks.map((t) => <option key={t.id} value={`task:${t.id}`}>{t.title}</option>)}</optgroup>}
                  {projects.length > 0 && <optgroup label="My projects">{projects.map((p) => <option key={p.id} value={`project:${p.id}`}>{p.name}</option>)}</optgroup>}
                </select>
              </Field>
              <Field id="note" label="Note"><input id="note" name="note" maxLength={MAX_NOTE} /></Field>
              <div className="btn-row"><SubmitButton>Log time</SubmitButton></div>
            </form>
          </div></section>
        </aside>
      </div>
    </Shell>
  );
}
