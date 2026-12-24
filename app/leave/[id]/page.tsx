import { redirect } from "next/navigation";
import { Alert, Field, PageHeader, Person } from "@/lib/ui";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { LeaveStatusBadge } from "@/lib/leave-ui";
import { Flash } from "@/lib/task-ui";
import { fmtDate, fmtDateTime, todayStr } from "@/lib/tasks";
import { occurrencesInRange } from "@/lib/holiday-calendar";
import { MAX_REASON, availableLeaveActions, canViewLeave, leaveDays } from "@/lib/leave";
import { chargeableDays } from "@/lib/leave-balance";
import { balancesForUser, loadDayCount, loadHolidaySet } from "@/lib/leave-balance-server";
import { BalanceList } from "@/lib/leave-balance-ui";
import { actOnLeave, decideLeaveExtension, requestLeaveChange, withdrawLeaveExtension } from "../actions";
import { CHANGE_KIND_LABEL, CHANGE_STATUS_LABEL, addDaysStr, changeOptions, decideExtension, isWithdrawn, leavePhase, onLeaveBanner, type ChangeKind } from "@/lib/leave-change";
import { LeaveChangeDialog } from "@/lib/leave-change-ui";
import { ReasonSubmit, ConfirmSubmit } from "@/lib/confirm";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Leave request" };

export default async function LeaveDetail(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; ok?: string }> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const user = await requireUser();
  const l = await db.leaveRequest.findUnique({
    where: { id: params.id },
    include: {
      requester: { select: { displayName: true } },
      decidedBy: { select: { displayName: true } },
      approverDepartment: { select: { name: true } },
      changes: { orderBy: { createdAt: "desc" }, include: { requestedBy: { select: { displayName: true } }, decidedBy: { select: { displayName: true } } } },
    },
  });
  // Same response for "missing" and "forbidden" so IDs cannot be probed.
  if (!l || !canViewLeave(user, l)) redirect("/leave");
  await db.notification.updateMany({ where: { userId: user.id, leaveId: l.id, readAt: null }, data: { readAt: new Date() } });

  const today = todayStr();
  const actions = availableLeaveActions(user, l, today);
  // Phase 6b: date changes on approved leave.
  const pendingChange = l.changes.find((c) => c.status === "PENDING") ?? null;
  const phase = leavePhase(l, today);
  const opts = changeOptions(user, l, today, !!pendingChange);
  const canDecideExt = !!pendingChange && decideExtension(user, l, pendingChange, "approve", null).ok;
  const ymd = (d: Date) => d.toISOString().slice(0, 10);
  const mine = l.requesterId === user.id;
  const days = leaveDays(l.startDate, l.endDate);
  // Leave balances: the requester's balance for the year the leave starts, for the person, the approver and HR (all may read this request).
  const balYear = l.startDate.getUTCFullYear();
  const [balances, dayCount] = await Promise.all([balancesForUser(l.requesterId, balYear), loadDayCount()]);
  const charged = dayCount === "calendar" ? days : chargeableDays(l.startDate, l.endDate, dayCount, await loadHolidaySet(balYear, l.endDate.getUTCFullYear(), dayCount));
  const holidays = occurrencesInRange(await db.holiday.findMany({ where: { OR: [{ date: { gte: l.startDate, lte: l.endDate } }, { recurring: true }] } }), l.startDate.toISOString().slice(0, 10), l.endDate.toISOString().slice(0, 10));

  return (
    <Shell>
      <PageHeader
        title={`${l.leaveType} leave · ${days} day${days === 1 ? "" : "s"}`}
        crumbs={[{ label: "Leave", href: "/leave" }, { label: "Request" }]}
        description={`${fmtDate(l.startDate)} – ${fmtDate(l.endDate)}`}
      >
        <div className="meta-row"><LeaveStatusBadge status={l.status} /></div>
      </PageHeader>
      <Flash error={searchParams.error} ok={searchParams.ok} />
      {l.status === "PENDING" && mine && <Alert kind="info">Waiting for a head of {l.approverDepartment.name}. You will be notified when they decide.</Alert>}
      {l.status === "REJECTED" && l.decisionNote && <Alert kind="err">Rejected by {l.decidedBy?.displayName ?? "the approver"}: “{l.decisionNote}”</Alert>}
      {phase === "in_progress" && <Alert kind="info">{onLeaveBanner(l, fmtDate)}</Alert>}
      {pendingChange && <Alert kind="info">Extension pending: to {fmtDate(pendingChange.toEnd)}. The current dates stay until a head of {l.approverDepartment.name} decides.</Alert>}

      <div className="layout-2">
        <div className="stack">
          <section className="card" aria-labelledby="r-h">
            <div className="card-head"><h2 id="r-h">Reason</h2></div>
            <div className="card-body">{l.reason ? <p className="desc">{l.reason}</p> : <p className="muted">No reason given.</p>}</div>
          </section>
          {l.changes.length > 0 && (
            <section className="card" aria-labelledby="h-h">
              <div className="card-head"><h2 id="h-h">Date changes</h2></div>
              <ul className="list">
                {l.changes.map((c) => (
                  <li key={c.id}>
                    <div className="grow">
                      <b>{CHANGE_KIND_LABEL[c.kind as ChangeKind]}</b>: last day {fmtDate(c.fromEnd)} → {fmtDate(c.toEnd)}
                      {c.kind === "RETURN_EARLY" && <span className="muted"> (back on {fmtDate(new Date(`${addDaysStr(ymd(c.toEnd), 1)}T00:00:00.000Z`))})</span>}
                      <span className="sub-line muted">{isWithdrawn(l, c) ? "Withdrawn" : CHANGE_STATUS_LABEL[c.status] ?? c.status} · asked by {c.requestedBy.displayName} {fmtDateTime(c.createdAt)}{c.decidedBy && c.decidedAt ? isWithdrawn(l, c) ? ` · ${fmtDateTime(c.decidedAt)}` : ` · decided by ${c.decidedBy.displayName} ${fmtDateTime(c.decidedAt)}` : ""}</span>
                      {c.reason && <p className="desc">“{c.reason}”</p>}
                      {c.decisionNote && !isWithdrawn(l, c) && <p className="desc">Reply: “{c.decisionNote}”</p>}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <aside className="stack" aria-label="Request details and actions">
          {actions.length > 0 && (
            <section className="card" aria-labelledby="a-h">
              <div className="card-head"><h2 id="a-h">{mine ? "Actions" : "Your decision"}</h2></div>
              <div className="card-body">
                {actions.includes("approve") && (
                  <form action={actOnLeave} className="action-block">
                    <input type="hidden" name="leaveId" value={l.id} /><input type="hidden" name="action" value="approve" />
                    <h3>Approve</h3>
                    <SubmitButton >Approve leave</SubmitButton>
                  </form>
                )}
                {actions.includes("reject") && (
                  <form action={actOnLeave} className="action-block">
                    <input type="hidden" name="leaveId" value={l.id} /><input type="hidden" name="action" value="reject" />
                    <Field id="rej" label="Reject with a reason" required hint="The requester is told why.">
                      <textarea id="rej" name="text" rows={3} maxLength={MAX_REASON} required />
                    </Field>
                    <SubmitButton  className="quiet danger-text">Reject leave</SubmitButton>
                  </form>
                )}
                {actions.includes("cancel") && (
                  <form action={actOnLeave} className="action-block">
                    <input type="hidden" name="leaveId" value={l.id} /><input type="hidden" name="action" value="cancel" />
                    <h3>Cancel</h3>
                    <p className="muted">Withdraws the request. The history is kept.</p>
                    <ConfirmSubmit danger buttonClass="quiet danger-text" label="Cancel request" title="Cancel this leave request?" message="The request is withdrawn. The history is kept." confirmLabel="Cancel request" />
                  </form>
                )}
              </div>
            </section>
          )}
          {(opts.returnEarly || opts.shorten || opts.extend || opts.blocked) && (
            <section className="card" aria-labelledby="c-h">
              <div className="card-head"><h2 id="c-h">Change dates</h2></div>
              <div className="card-body">
                {opts.blocked ? (
                  <>
                    <p className="muted">{opts.blocked}</p>
                    {mine && pendingChange && (
                      <form action={withdrawLeaveExtension}>
                        <input type="hidden" name="changeId" value={pendingChange.id} />
                        <ConfirmSubmit buttonClass="quiet" label="Withdraw extension" title="Withdraw this extension?" message="Your leave keeps its current dates. The approvers are told." confirmLabel="Withdraw extension" />
                      </form>
                    )}
                  </>
                ) : (
                  <div className="btn-row">
                    {opts.returnEarly && <LeaveChangeDialog action={requestLeaveChange} leaveId={l.id} kind="RETURN_EARLY" primary label="Return early" title="Return early" dateLabel="I'm back on" min={opts.returnEarly.min} max={opts.returnEarly.max} defaultDate={opts.returnEarly.min} start={ymd(l.startDate)} end={ymd(l.endDate)} reasonRequired={false} />}
                    {opts.shorten && <LeaveChangeDialog action={requestLeaveChange} leaveId={l.id} kind="SHORTEN" label="Shorten" title="Shorten this leave" dateLabel="New last day of leave" min={opts.shorten.min} max={opts.shorten.max} defaultDate={opts.shorten.max} start={ymd(l.startDate)} end={ymd(l.endDate)} reasonRequired={false} />}
                    {opts.extend && <LeaveChangeDialog action={requestLeaveChange} leaveId={l.id} kind="EXTEND" label="Request extension" title="Request an extension" dateLabel="New last day of leave" min={opts.extend.min} max={opts.extend.max} defaultDate={opts.extend.min} start={ymd(l.startDate)} end={ymd(l.endDate)} reasonRequired />}
                  </div>
                )}
                {!opts.blocked && <p className="muted mt-2">Returning early or shortening applies straight away. An extension needs a head of {l.approverDepartment.name} to approve it.</p>}
              </div>
            </section>
          )}
          {canDecideExt && pendingChange && (
            <section className="card" aria-labelledby="x-h">
              <div className="card-head"><h2 id="x-h">Extension to decide</h2></div>
              <div className="card-body">
                <p>{l.requester.displayName} asks to extend to <b>{fmtDate(pendingChange.toEnd)}</b> ({leaveDays(l.startDate, pendingChange.toEnd)} days in total).</p>
                {pendingChange.reason && <p className="desc">“{pendingChange.reason}”</p>}
                <div className="row-actions mt-3">
                  <form action={decideLeaveExtension}><input type="hidden" name="changeId" value={pendingChange.id} /><input type="hidden" name="action" value="approve" /><SubmitButton>Approve extension</SubmitButton></form>
                  <form action={decideLeaveExtension}><input type="hidden" name="changeId" value={pendingChange.id} /><input type="hidden" name="action" value="reject" />
                    <ReasonSubmit label="Reject" danger title="Reject this extension?" message="The leave keeps its current dates. The requester is told your reason." fieldLabel="Reason" maxLength={MAX_REASON} confirmLabel="Reject extension" />
                  </form>
                </div>
              </div>
            </section>
          )}
          {actions.length === 0 && !mine && !canDecideExt && <Alert kind="info">You can read this request. Only a head of {l.approverDepartment.name} can decide it.</Alert>}
          {balances.length > 0 && <BalanceList balances={balances} year={balYear} title={mine ? "Your leave balance" : `${l.requester.displayName}'s balance`} />}
          <section className="card">
            <div className="card-head"><h2>Details</h2></div>
            <div className="card-body">
              <dl className="props">
                <div><dt>Person</dt><dd><Person name={l.requester.displayName} /></dd></div>
                <div><dt>Type</dt><dd>{l.leaveType}</dd></div>
                {charged !== days && <div><dt>Charged to balance</dt><dd>{charged} working day{charged === 1 ? "" : "s"}</dd></div>}
                {holidays.length > 0 && <div><dt>Company holidays inside</dt><dd>{holidays.map((h) => `${fmtDate(new Date(`${h.date}T00:00:00.000Z`))} ${h.name}`).join(", ")}</dd></div>}
                {l.originalEndDate && <div><dt>First approved until</dt><dd>{fmtDate(l.originalEndDate)}</dd></div>}
                <div><dt>Approver</dt><dd>Head of {l.approverDepartment.name}</dd></div>
                <div><dt>Requested</dt><dd className="num">{fmtDateTime(l.createdAt)}</dd></div>
                {l.decidedAt && <div><dt>Decided</dt><dd className="num">{fmtDateTime(l.decidedAt)}{l.decidedBy ? ` by ${l.decidedBy.displayName}` : ""}</dd></div>}
              </dl>
            </div>
          </section>
        </aside>
      </div>
    </Shell>
  );
}
