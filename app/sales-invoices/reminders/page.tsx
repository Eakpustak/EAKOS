import Link from "next/link";
import { redirect } from "next/navigation";
import { can } from "@/lib/permissions";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { Flash } from "@/lib/task-ui";
import { Field, PageHeader } from "@/lib/ui";
import { SubmitButton } from "@/lib/submit-button";
import { loadSmtpConfig } from "@/lib/mail";
import { LIMITS } from "@/lib/invoice-reminders";
import { loadReminderSettings } from "@/lib/invoice-reminders-server";
import { saveReminderSettings } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Payment reminders" };

/** Payment reminder settings. Finance managers only. */
export default async function ReminderSettingsPage(props: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  if (!can(user, "finance.records.manage")) redirect("/sales-invoices");
  const s = await loadReminderSettings();
  const smtp = !!loadSmtpConfig();
  return (
    <Shell>
      <PageHeader title="Payment reminders" crumbs={[{ label: "Sales invoices", href: "/sales-invoices" }, { label: "Payment reminders" }]}
        description="Whoever created an invoice is always told the day after it falls due. Emails to clients are optional." />
      <Flash error={searchParams.error} ok={searchParams.ok} />
      {!smtp && <p className="panel muted mb-4">Email (SMTP) is not set up on this server, so client reminders cannot be sent yet. The overdue notices inside the app still work.</p>}
      <form action={saveReminderSettings} className="panel form-narrow stack">
        <label className="check"><input type="checkbox" name="clientEmails" defaultChecked={s.clientEmails} /> Email clients about unpaid invoices</label>
        <div className="form-grid">
          <Field id="daysBefore" label="Days before the due date" hint="A friendly note before it is due. 0 = none.">
            <input id="daysBefore" name="daysBefore" type="number" min={LIMITS.daysBefore[0]} max={LIMITS.daysBefore[1]} defaultValue={s.daysBefore} required />
          </Field>
          <Field id="repeatDays" label="Days between overdue reminders">
            <input id="repeatDays" name="repeatDays" type="number" min={LIMITS.repeatDays[0]} max={LIMITS.repeatDays[1]} defaultValue={s.repeatDays} required />
          </Field>
          <Field id="maxOverdue" label="Overdue reminders" hint="How many after the due date. 0 = none.">
            <input id="maxOverdue" name="maxOverdue" type="number" min={LIMITS.maxOverdue[0]} max={LIMITS.maxOverdue[1]} defaultValue={s.maxOverdue} required />
          </Field>
        </div>
        <p className="muted">Also sent on the due date itself. Each reminder goes out once, only for sent invoices with money still owed, to the client&apos;s email address, with the payment details from the <Link href="/document-templates">document template</Link>. Replies go to the template&apos;s email.</p>
        <div className="btn-row"><SubmitButton>Save</SubmitButton></div>
      </form>
    </Shell>
  );
}
