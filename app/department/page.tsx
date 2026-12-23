import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AlertTriangle, CheckCircle2, ListTodo, UserCheck } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { EmptyState, Field, PageHeader, Person } from "@/lib/ui";
import { Segmented, listHref, param } from "@/lib/list-ui";
import { SubmitButton } from "@/lib/submit-button";
import { PanelSkeleton, TileSkeletons } from "@/lib/section-skeleton";
import { OPEN_STATUSES, STATUS_LABEL, fmtDate, parseDueDate, todayStr } from "@/lib/tasks";
import { headDepartmentIdsOf, sortPeople } from "@/lib/assignment";
import { reassignTask } from "../tasks/actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Department" };

/**
 * The department head's desk: work that arrived for the department, who is doing what, what is late, what is done.
 * Only for people who head a department; authorization is the head membership itself, the same rule that lets a head open any
 * task of their department (RULES 2.5).
 */
export default async function Department(
  props: { searchParams: Promise<Record<string, string | string[] | undefined>> }
) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const headIds = headDepartmentIdsOf(user);
  if (headIds.length === 0) redirect("/");
  const departments = await db.department.findMany({ where: { id: { in: headIds } }, orderBy: { name: "asc" }, select: { id: true, name: true } });
  const chosen = departments.find((d) => d.id === param(searchParams.dept)) ?? departments[0];
  const today = todayStr();
  const todayDate = parseDueDate(today)!;
  const weekAgo = new Date(Date.now() - 7 * 86_400_000);
  const open = { departmentId: chosen.id, status: { in: [...OPEN_STATUSES] } };

  // P3: the team table counts every task the department ever had, so it streams in with the overdue and done lists.
  // What the head has to assign answers first.
  const workP = loadWork(chosen.id, todayDate, weekAgo);
  workP.catch(() => {}); // still thrown where it is awaited; this only stops an early failure counting as unhandled
  const [members, incoming] = await Promise.all([
    db.departmentMembership.findMany({
      where: { departmentId: chosen.id, user: { status: "ACTIVE" } },
      select: { type: true, user: { select: { id: true, displayName: true } } },
    }),
    // Work given to a head of this department and not yet passed on: the head reviews it and assigns it to the team.
    db.task.findMany({
      where: { ...open, assignee: { memberships: { some: { departmentId: chosen.id, type: "HEAD" } } } },
      orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }], take: 30,
      select: { id: true, title: true, status: true, dueAt: true, assigneeId: true, creator: { select: { displayName: true } } },
    }),
  ]);

  const people = sortPeople(members.map((m) => ({ id: m.user.id, name: m.user.displayName, isHead: m.type === "HEAD" })));
  const incomingForMe = incoming.filter((t) => t.assigneeId === user.id);
  const teamOnly = people.filter((p) => p.id !== user.id);

  return (
    <Shell>
      <PageHeader title={`${chosen.name} department`} description="Review incoming work, assign it to your team, and follow progress."
        actions={<Link className="btn" href={`/tasks/new?departmentId=${chosen.id}`}>New task</Link>} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      {departments.length > 1 && <Segmented label="Department" items={departments.map((d) => ({ label: d.name, href: listHref("/department", { dept: d.id }), active: d.id === chosen.id }))} />}

      <div className="stats dash-stats">
        <div className={`stat${incomingForMe.length ? " warn" : ""}`}><span className="stat-top">To assign<UserCheck className="ic" aria-hidden="true" /></span><span className="stat-num">{incomingForMe.length}</span><span className="stat-note">Waiting for you</span></div>
        <Suspense key={chosen.id} fallback={<TileSkeletons count={3} />}><WorkTiles work={workP} people={people} /></Suspense>
      </div>

      <section className="section" aria-labelledby="incoming-h">
        <div className="section-head"><h2 id="incoming-h">Needs your attention</h2></div>
        <div className="table-wrap">
          {incomingForMe.length === 0 ? <EmptyState icon={UserCheck} title="Nothing to assign">Work given to you as department head will appear here.</EmptyState> : (
            <ul className="list">
              {incomingForMe.map((t) => (
                <li key={t.id}>
                  <div className="grow">
                    <Link href={`/tasks/${t.id}`}>{t.title}</Link>
                    <span className="sub-line muted">From {t.creator.displayName} · {STATUS_LABEL[t.status] ?? t.status} · due {fmtDate(t.dueAt)}</span>
                  </div>
                  {teamOnly.length > 0 && (
                    <form action={reassignTask} className="inline-form">
                      <input type="hidden" name="taskId" value={t.id} />
                      <input type="hidden" name="returnTo" value="/department" />
                      <Field id={`as-${t.id}`} label="Assign to">
                        <select id={`as-${t.id}`} name="assigneeId" defaultValue={teamOnly[0].id}>
                          {teamOnly.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                        </select>
                      </Field>
                      <SubmitButton className="quiet sm">Assign</SubmitButton>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <Suspense key={`${chosen.id}-work`} fallback={<><PanelSkeleton /><PanelSkeleton /></>}><WorkSections work={workP} people={people} /></Suspense>
    </Shell>
  );
}

type Work = Awaited<ReturnType<typeof loadWork>>;
type WorkProps = { work: Promise<Work>; people: { id: string; name: string; isHead: boolean }[] };

/** Overdue, per-person counts and recently done, for a department the caller has already checked the viewer heads. */
async function loadWork(departmentId: string, todayDate: Date, weekAgo: Date) {
  const open = { departmentId, status: { in: [...OPEN_STATUSES] } };
  const [overdue, workload, done] = await Promise.all([
    db.task.findMany({
      where: { ...open, dueAt: { lt: todayDate } }, orderBy: { dueAt: "asc" }, take: 20,
      select: { id: true, title: true, status: true, dueAt: true, assignee: { select: { id: true, displayName: true } } },
    }),
    db.task.groupBy({ by: ["assigneeId", "status"], where: { departmentId }, _count: { _all: true } }),
    db.task.findMany({
      where: { departmentId, status: "DONE", updatedAt: { gte: weekAgo } }, orderBy: { updatedAt: "desc" }, take: 10,
      select: { id: true, title: true, updatedAt: true, assignee: { select: { displayName: true } } },
    }),
  ]);
  return { overdue, workload, done };
}

const countOf = (workload: Work["workload"], uid: string, statuses: readonly string[]) =>
  workload.filter((w) => w.assigneeId === uid && statuses.includes(w.status)).reduce((n, w) => n + w._count._all, 0);

async function WorkTiles({ work, people }: WorkProps) {
  const { overdue, workload, done } = await work;
  const overdueN = overdue.length;
  return (
    <>
        <div className="stat"><span className="stat-top">Open work<ListTodo className="ic" aria-hidden="true" /></span><span className="stat-num">{people.reduce((n, p) => n + countOf(workload, p.id, OPEN_STATUSES), 0)}</span><span className="stat-note">In the department</span></div>
        <div className={`stat${overdueN ? " bad" : ""}`}><span className="stat-top">Overdue<AlertTriangle className="ic" aria-hidden="true" /></span><span className="stat-num">{overdueN}</span></div>
        <div className="stat"><span className="stat-top">Done this week<CheckCircle2 className="ic" aria-hidden="true" /></span><span className="stat-num">{done.length}</span></div>
    </>
  );
}

async function WorkSections({ work, people }: WorkProps) {
  const { overdue, workload, done } = await work;
  return (
    <>
      <section className="section" aria-labelledby="team-h">
        <div className="section-head"><h2 id="team-h">Who is working on what</h2></div>
        <div className="table-wrap"><div className="table-scroll">
          <table className="responsive">
            <thead><tr><th>Person</th><th className="num">Open</th><th className="num">Blocked</th><th className="num">Done</th></tr></thead>
            <tbody>
              {people.map((p) => (
                <tr key={p.id}>
                  <td className="primary"><Person name={p.name} />{p.isHead && <span className="sub-line muted">Department head</span>}</td>
                  <td data-label="Open" className="num">{countOf(workload, p.id, OPEN_STATUSES)}</td>
                  <td data-label="Blocked" className="num">{countOf(workload, p.id, ["BLOCKED"])}</td>
                  <td data-label="Done" className="num">{countOf(workload, p.id, ["DONE"])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div></div>
      </section>

      <div className="dash-cols section">
        <section aria-labelledby="od-h">
          <div className="section-head"><h2 id="od-h">Overdue</h2></div>
          <div className="table-wrap">
            {overdue.length === 0 ? <EmptyState icon={CheckCircle2} title="Nothing overdue">Everything open is on time.</EmptyState> : (
              <ul className="list">{overdue.map((t) => (
                <li key={t.id}><div className="grow"><Link href={`/tasks/${t.id}`}>{t.title}</Link><span className="sub-line muted">{t.assignee.displayName} · was due {fmtDate(t.dueAt)}</span></div></li>
              ))}</ul>
            )}
          </div>
        </section>
        <section aria-labelledby="dn-h">
          <div className="section-head"><h2 id="dn-h">Completed this week</h2></div>
          <div className="table-wrap">
            {done.length === 0 ? <EmptyState icon={CheckCircle2} title="Nothing completed yet">Finished work appears here.</EmptyState> : (
              <ul className="list">{done.map((t) => (
                <li key={t.id}><div className="grow"><Link href={`/tasks/${t.id}`}>{t.title}</Link><span className="sub-line muted">{t.assignee.displayName} · {fmtDate(t.updatedAt)}</span></div></li>
              ))}</ul>
            )}
          </div>
        </section>
      </div>
    </>
  );
}
