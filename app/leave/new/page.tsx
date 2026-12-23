import { randomUUID } from "node:crypto";
import Link from "next/link";
import { Shell } from "@/lib/shell";
import { db } from "@/lib/db";
import { fmtDate } from "@/lib/tasks";
import { relevantHolidayWhere, upcomingOccurrences } from "@/lib/holiday-calendar";
import { requireUser } from "@/lib/auth";
import { ActionForm } from "@/lib/action-form";
import { Field, PageHeader } from "@/lib/ui";
import { todayStr } from "@/lib/tasks";
import { MAX_BACKDATE_DAYS, MAX_DAYS, MAX_REASON } from "@/lib/leave";
import { DAY_COUNT_LABEL } from "@/lib/leave-balance";
import { balancesForUser, loadDayCount, loadOfferedTypes } from "@/lib/leave-balance-server";
import { submitLeave } from "../actions";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Request leave" };

type P = { leaveType?: string; startDate?: string; endDate?: string; reason?: string; clientToken?: string };

export default async function NewLeave(props: { searchParams: Promise<P> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const v = searchParams;
  const [types, balances, dayCount] = await Promise.all([loadOfferedTypes(), balancesForUser(user.id, new Date().getUTCFullYear()), loadDayCount()]);
  const left = (t: string) => { const b = balances.find((x) => x.name === t); return b && b.available !== null ? ` (${b.available} left)` : ""; };
  const today = todayStr();
  const holidays = upcomingOccurrences(await db.holiday.findMany({ where: relevantHolidayWhere(new Date(`${today}T00:00:00.000Z`)), orderBy: { date: "asc" }, take: 500 }), today, 3);
  const earliest = new Date(new Date(`${today}T00:00:00.000Z`).getTime() - MAX_BACKDATE_DAYS * 86_400_000).toISOString().slice(0, 10);
  return (
    <Shell>
      <PageHeader title="Request leave" crumbs={[{ label: "Leave", href: "/leave" }, { label: "Request leave" }]}
        description="Your department head decides. You are told the outcome here; nothing is approved until they respond." />
      {holidays.length > 0 && <p className="hint mb-4">Upcoming company holidays: {holidays.map((h) => `${fmtDate(new Date(`${h.date}T00:00:00.000Z`))} ${h.name}`).join(" · ")}. {dayCount === "calendar" ? " They still count as leave days." : " They are not charged to your balance."}</p>}
      <ActionForm action={submitLeave} className="panel form-narrow">
        <p className="form-legend"><span className="req" aria-hidden="true">*</span> Required field</p>
        <input type="hidden" name="clientToken" value={v.clientToken || randomUUID()} />
        <div className="form-grid">
          <Field id="leaveType" label="Leave type" required>
            <select id="leaveType" name="leaveType" required defaultValue={v.leaveType ?? ""}>
              <option value="" disabled>Choose a type…</option>
              {types.map((t) => <option key={t} value={t}>{t}{left(t)}</option>)}
            </select>
          </Field>
          <span />
          <Field id="startDate" label="First day" required><input id="startDate" name="startDate" type="date" min={earliest} required defaultValue={v.startDate ?? ""} /></Field>
          <Field id="endDate" label="Last day" required hint={`Inclusive. Up to ${MAX_DAYS} days.${balances.length ? ` Days charged: ${DAY_COUNT_LABEL[dayCount].toLowerCase()}.` : ""}`}><input id="endDate" name="endDate" type="date" min={earliest} required defaultValue={v.endDate ?? ""} /></Field>
          <div className="full"><Field id="reason" label="Reason" hint="Optional. Only you, the approver and the HR head can read it.">
            <textarea id="reason" name="reason" rows={4} maxLength={MAX_REASON} defaultValue={v.reason ?? ""} />
          </Field></div>
        </div>
        <div className="btn-row">
          <SubmitButton >Send request</SubmitButton>
          <Link className="btn ghost" href="/leave">Cancel</Link>
        </div>
      </ActionForm>
    </Shell>
  );
}
