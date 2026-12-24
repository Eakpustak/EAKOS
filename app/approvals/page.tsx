import Link from "next/link";
import { CheckCircle2, Stamp } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { EmptyState, PageHeader, Person } from "@/lib/ui";
import { param } from "@/lib/list-ui";
import { fmtDate } from "@/lib/tasks";
import { leaveExtensionReviewWhere, leaveReviewWhere, type QueueKey } from "@/lib/dashboard";
import { REQUEST_TYPE_LABEL, requestsToDecideWhere } from "@/lib/approval-requests";
import { loadQueueCounts } from "@/lib/approvals-server";
import { MAX_REASON, leaveDays } from "@/lib/leave";
import { MAX_NOTE, expenseWhere, formatMoney } from "@/lib/expenses";
import { purchaseWhere } from "@/lib/purchases";
import { SubmitButton } from "@/lib/submit-button";
import { ReasonSubmit } from "@/lib/confirm";
import { actOnLeave, decideLeaveExtension } from "../leave/actions";
import { actOnExpense } from "../expenses/actions";
import { actOnPurchase } from "../purchases/actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Approvals" };

/** Rows shown per queue here; the rest are one click away on the module's own list (the section link says how many). */
const PER_QUEUE = 25;
type SP = Record<string, string | string[] | undefined>;

/**
 * UI/UX Phase 6, B3: every decision waiting on this person, in one place, with Approve and Reject in the row.
 *
 * Nothing here is a new right. The queues are `approvalQueues(user)` and each list uses the same `where` as the module's own
 * "To decide" / "To pay" / "To order" tab, so this page shows exactly what those tabs show. The buttons post to the modules' own
 * server actions, which check the approver again, guard the write on the status that was read, and reply with the same messages.
 * Paying an expense and ordering a purchase need a payment reference or a vendor, so those rows open the record instead.
 */
export default async function Approvals(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const { queues, counts } = await loadQueueCounts(user);
  const has = (k: QueueKey) => queues.some((q) => q.key === k);

  const [leave, extensions, expenses, toPay, purchases, toOrder, requests] = await Promise.all([
    has("leave") ? db.leaveRequest.findMany({
      where: leaveReviewWhere(user), orderBy: { startDate: "asc" }, take: PER_QUEUE,
      select: { id: true, leaveType: true, startDate: true, endDate: true, reason: true, requester: { select: { displayName: true } } },
    }) : Promise.resolve([]),
    has("leave-extension") ? db.leaveChange.findMany({
      where: leaveExtensionReviewWhere(user), orderBy: { createdAt: "asc" }, take: PER_QUEUE,
      select: { id: true, fromEnd: true, toEnd: true, reason: true, leave: { select: { id: true, leaveType: true, startDate: true, requester: { select: { displayName: true } } } } },
    }) : Promise.resolve([]),
    has("expense-approve") ? db.expense.findMany({
      where: expenseWhere(user, "review"), orderBy: { createdAt: "asc" }, take: PER_QUEUE,
      select: { id: true, amountMinor: true, currency: true, category: true, description: true, expenseDate: true, submittedBy: { select: { displayName: true } } },
    }) : Promise.resolve([]),
    has("expense-pay") ? db.expense.findMany({
      where: expenseWhere(user, "pay"), orderBy: { decidedAt: "asc" }, take: PER_QUEUE,
      select: { id: true, amountMinor: true, currency: true, category: true, description: true, expenseDate: true, submittedBy: { select: { displayName: true } } },
    }) : Promise.resolve([]),
    has("purchase-approve") ? db.purchaseRequest.findMany({
      where: purchaseWhere(user, "review"), orderBy: { createdAt: "asc" }, take: PER_QUEUE,
      select: { id: true, title: true, quantity: true, estimatedMinor: true, currency: true, neededBy: true, requester: { select: { displayName: true } } },
    }) : Promise.resolve([]),
    has("purchase-order") ? db.purchaseRequest.findMany({
      where: purchaseWhere(user, "order"), orderBy: { decidedAt: "asc" }, take: PER_QUEUE,
      select: { id: true, title: true, quantity: true, estimatedMinor: true, currency: true, neededBy: true, requester: { select: { displayName: true } } },
    }) : Promise.resolve([]),
    has("request") ? db.approvalRequest.findMany({
      where: requestsToDecideWhere(user), orderBy: { createdAt: "asc" }, take: PER_QUEUE,
      select: { id: true, type: true, title: true, createdAt: true, requester: { select: { displayName: true } } },
    }) : Promise.resolve([]),
  ]);
  const total = counts.reduce((a, b) => a + b, 0);
  const countOf = (k: QueueKey) => counts[queues.findIndex((q) => q.key === k)] ?? 0;
  const hrefOf = (k: QueueKey) => queues.find((q) => q.key === k)?.href ?? "/";
  const labelOf = (k: QueueKey) => queues.find((q) => q.key === k)?.label ?? "";

  const Section = ({ k, children }: { k: QueueKey; children: React.ReactNode }) => {
    const n = countOf(k);
    return (
      <section className="section" aria-labelledby={`q-${k}`} id={k}>
        <div className="section-head">
          <h2 id={`q-${k}`}>{labelOf(k)}{n > 0 ? ` (${n})` : ""}</h2>
          {!hrefOf(k).startsWith("/approvals") && <Link href={hrefOf(k)}>{n > PER_QUEUE ? `See all ${n}` : "Open list"}</Link>}
        </div>
        <div className="table-wrap">
          {n === 0 ? <EmptyState icon={CheckCircle2} title="Nothing waiting">New requests appear here.</EmptyState> : children}
        </div>
      </section>
    );
  };
  const hidden = (name: string, id: string, action: string) => (
    <>
      <input type="hidden" name={name} value={id} />
      <input type="hidden" name="action" value={action} />
      <input type="hidden" name="returnTo" value="/approvals" />
    </>
  );

  return (
    <Shell>
      <PageHeader title="Approvals" description={queues.length === 0 ? "Requests that need your decision appear here." : total === 0 ? "Nothing is waiting for your decision." : `${total} waiting for your decision. Oldest first.`} />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />

      {queues.length === 0 && (
        <div className="table-wrap"><EmptyState icon={Stamp} title="You decide nothing yet">Department heads, Finance and Operations see leave, expense and purchase decisions here.</EmptyState></div>
      )}

      {has("leave") && (
        <Section k="leave">
          <table className="responsive">
            <thead><tr><th>Who</th><th>Dates</th><th>Reason</th><th><span className="sr-only">Decide</span></th></tr></thead>
            <tbody>{leave.map((l) => (
              <tr key={l.id}>
                <td className="primary"><Link className="row-link" href={`/leave/${l.id}`}><Person name={l.requester.displayName} sub={l.leaveType} /></Link></td>
                <td data-label="Dates">{fmtDate(l.startDate)} – {fmtDate(l.endDate)} · {leaveDays(l.startDate, l.endDate)} {leaveDays(l.startDate, l.endDate) === 1 ? "day" : "days"}</td>
                <td data-label="Reason" className="muted">{l.reason || "–"}</td>
                <td data-label="Decide">
                  <div className="row-actions">
                    <form action={actOnLeave}>{hidden("leaveId", l.id, "approve")}<SubmitButton className="sm">Approve</SubmitButton></form>
                    <form action={actOnLeave}>{hidden("leaveId", l.id, "reject")}
                      <ReasonSubmit label="Reject" danger title={`Reject ${l.requester.displayName}'s leave?`} message="They are told, with your reason." fieldLabel="Reason" maxLength={MAX_REASON} confirmLabel="Reject leave" />
                    </form>
                  </div>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </Section>
      )}

      {has("leave-extension") && countOf("leave-extension") > 0 && (
        <Section k="leave-extension">
          <table className="responsive">
            <thead><tr><th>Who</th><th>Extend to</th><th>Why</th><th><span className="sr-only">Decide</span></th></tr></thead>
            <tbody>{extensions.map((c) => (
              <tr key={c.id}>
                <td className="primary"><Link className="row-link" href={`/leave/${c.leave.id}`}><Person name={c.leave.requester.displayName} sub={c.leave.leaveType} /></Link></td>
                <td data-label="Extend to">{fmtDate(c.fromEnd)} → <b>{fmtDate(c.toEnd)}</b> · +{leaveDays(c.fromEnd, c.toEnd) - 1} {leaveDays(c.fromEnd, c.toEnd) - 1 === 1 ? "day" : "days"}</td>
                <td data-label="Why" className="muted">{c.reason || "–"}</td>
                <td data-label="Decide">
                  <div className="row-actions">
                    <form action={decideLeaveExtension}>{hidden("changeId", c.id, "approve")}<SubmitButton className="sm">Approve</SubmitButton></form>
                    <form action={decideLeaveExtension}>{hidden("changeId", c.id, "reject")}
                      <ReasonSubmit label="Reject" danger title={`Reject ${c.leave.requester.displayName}'s extension?`} message="The leave keeps its current dates. They are told, with your reason." fieldLabel="Reason" maxLength={MAX_REASON} confirmLabel="Reject extension" />
                    </form>
                  </div>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </Section>
      )}

      {has("expense-approve") && (
        <Section k="expense-approve">
          <table className="responsive">
            <thead><tr><th>Expense</th><th className="num">Amount</th><th>Date</th><th><span className="sr-only">Decide</span></th></tr></thead>
            <tbody>{expenses.map((x) => (
              <tr key={x.id}>
                <td className="primary"><Link className="row-link" href={`/expenses/${x.id}`}>{x.description}</Link><span className="sub-line muted">{x.submittedBy.displayName} · {x.category}</span></td>
                <td data-label="Amount" className="num">{formatMoney(x.amountMinor, x.currency)}</td>
                <td data-label="Date">{fmtDate(x.expenseDate)}</td>
                <td data-label="Decide">
                  <div className="row-actions">
                    <form action={actOnExpense}>{hidden("expenseId", x.id, "approve")}<SubmitButton className="sm">Approve</SubmitButton></form>
                    <form action={actOnExpense}>{hidden("expenseId", x.id, "reject")}
                      <ReasonSubmit label="Reject" danger title="Reject this expense?" message={`${formatMoney(x.amountMinor, x.currency)} from ${x.submittedBy.displayName}. They are told, with your reason.`} fieldLabel="Reason" maxLength={MAX_NOTE} confirmLabel="Reject expense" />
                    </form>
                  </div>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </Section>
      )}

      {has("expense-pay") && (
        <Section k="expense-pay">
          <table className="responsive">
            <thead><tr><th>Expense</th><th className="num">Amount</th><th><span className="sr-only">Pay</span></th></tr></thead>
            <tbody>{toPay.map((x) => (
              <tr key={x.id}>
                <td className="primary"><Link className="row-link" href={`/expenses/${x.id}`}>{x.description}</Link><span className="sub-line muted">{x.submittedBy.displayName} · {x.category}</span></td>
                <td data-label="Amount" className="num">{formatMoney(x.amountMinor, x.currency)}</td>
                <td data-label="Pay"><Link className="btn sm quiet" href={`/expenses/${x.id}`}>Record payment</Link></td>
              </tr>
            ))}</tbody>
          </table>
        </Section>
      )}

      {has("purchase-approve") && (
        <Section k="purchase-approve">
          <table className="responsive">
            <thead><tr><th>Purchase</th><th className="num">Estimate</th><th>Needed by</th><th><span className="sr-only">Decide</span></th></tr></thead>
            <tbody>{purchases.map((p) => (
              <tr key={p.id}>
                <td className="primary"><Link className="row-link" href={`/purchases/${p.id}`}>{p.title}</Link><span className="sub-line muted">{p.requester.displayName} · qty {p.quantity}</span></td>
                <td data-label="Estimate" className="num">{formatMoney(p.estimatedMinor, p.currency)}</td>
                <td data-label="Needed by">{fmtDate(p.neededBy)}</td>
                <td data-label="Decide">
                  <div className="row-actions">
                    <form action={actOnPurchase}>{hidden("purchaseId", p.id, "approve")}<SubmitButton className="sm">Approve</SubmitButton></form>
                    <form action={actOnPurchase}>{hidden("purchaseId", p.id, "reject")}
                      <ReasonSubmit label="Reject" danger title={`Reject "${p.title}"?`} message={`${p.requester.displayName} is told, with your reason.`} fieldLabel="Reason" maxLength={MAX_NOTE} confirmLabel="Reject purchase" />
                    </form>
                  </div>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </Section>
      )}

      {has("purchase-order") && (
        <Section k="purchase-order">
          <table className="responsive">
            <thead><tr><th>Purchase</th><th className="num">Estimate</th><th><span className="sr-only">Order</span></th></tr></thead>
            <tbody>{toOrder.map((p) => (
              <tr key={p.id}>
                <td className="primary"><Link className="row-link" href={`/purchases/${p.id}`}>{p.title}</Link><span className="sub-line muted">{p.requester.displayName} · qty {p.quantity}</span></td>
                <td data-label="Estimate" className="num">{formatMoney(p.estimatedMinor, p.currency)}</td>
                <td data-label="Order"><Link className="btn sm quiet" href={`/purchases/${p.id}`}>Place order</Link></td>
              </tr>
            ))}</tbody>
          </table>
        </Section>
      )}

      {has("request") && (
        <Section k="request">
          <table className="responsive">
            <thead><tr><th>Request</th><th>Asked on</th><th><span className="sr-only">Decide</span></th></tr></thead>
            <tbody>{requests.map((r) => (
              <tr key={r.id}>
                <td className="primary"><Link className="row-link" href={`/requests/${r.id}`}>{r.title}</Link><span className="sub-line muted">{r.requester.displayName} · {REQUEST_TYPE_LABEL[r.type]}</span></td>
                <td data-label="Asked on">{fmtDate(r.createdAt)}</td>
                <td data-label="Decide"><Link className="btn sm quiet" href={`/requests/${r.id}`}>Read and decide</Link></td>
              </tr>
            ))}</tbody>
          </table>
        </Section>
      )}
    </Shell>
  );
}
