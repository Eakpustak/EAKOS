import { can } from "@/lib/permissions";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { ConfirmSubmit } from "@/lib/confirm";
import { Flash } from "@/lib/task-ui";
import { Field, PageHeader } from "@/lib/ui";
import { HOLIDAY_TYPES, HOLIDAY_TYPE_LABEL, MAX_HOLIDAY_NAME } from "@/lib/holidays";
import { MAX_YEAR, MIN_YEAR, calendarHref } from "@/lib/holiday-calendar";
import { removeHoliday, updateHoliday } from "../actions";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Edit holiday" };

export default async function EditHoliday(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const user = await requireUser();
  // Only the HR head edits the calendar; everyone else is sent back to read it.
  if (!can(user, "hr.holidays.manage")) redirect("/holidays");
  const h = await db.holiday.findUnique({ where: { id: params.id } });
  if (!h) notFound();
  const date = h.date.toISOString().slice(0, 10);
  const back = calendarHref({ view: "month", year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) });
  return (
    <Shell>
      <PageHeader title="Edit holiday" crumbs={[{ label: "Holidays", href: back }, { label: h.name }]} />
      <Flash error={searchParams.error} />
      <form action={updateHoliday} className="panel form-narrow">
        <input type="hidden" name="id" value={h.id} />
        <div className="form-grid">
          <Field id="e-date" label="Date" required><input id="e-date" name="date" type="date" required min={`${MIN_YEAR}-01-01`} max={`${MAX_YEAR}-12-31`} defaultValue={date} /></Field>
          <Field id="e-name" label="Holiday" required><input id="e-name" name="name" maxLength={MAX_HOLIDAY_NAME} required defaultValue={h.name} /></Field>
          <Field id="e-type" label="Type" required>
            <select id="e-type" name="type" defaultValue={h.type}>{HOLIDAY_TYPES.map((t) => <option key={t} value={t}>{HOLIDAY_TYPE_LABEL[t]}</option>)}</select>
          </Field>
        </div>
        <label className="check"><input type="checkbox" name="recurring" defaultChecked={h.recurring} /> Repeat every year on this date</label>
        {h.recurring && <span className="hint">This repeats from {date.slice(0, 4)} onward. Changes here apply to every repeat.</span>}
        <div className="btn-row"><SubmitButton>Save changes</SubmitButton><Link className="btn ghost" href={back}>Cancel</Link></div>
      </form>
      <form action={removeHoliday} className="panel form-narrow mt-6">
        <input type="hidden" name="id" value={h.id} />
        <h2 className="m-0 mb-2">Remove this holiday</h2>
        <p className="muted">{h.recurring ? "It will disappear from every year, including past years it repeated in." : "It will disappear from the calendar."} The removal is recorded in the audit log.</p>
        <ConfirmSubmit label="Remove holiday" title={`Remove ${h.name}?`} message={h.recurring ? "This holiday repeats every year. Removing it removes it from all years." : "This removes the holiday from the calendar."} confirmLabel="Remove" danger />
      </form>
    </Shell>
  );
}
