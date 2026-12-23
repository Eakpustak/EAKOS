import { can } from "@/lib/permissions";
import Link from "next/link";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { Field, PageHeader } from "@/lib/ui";
import { fmtDate, todayStr } from "@/lib/tasks";
import { HOLIDAY_TYPES, HOLIDAY_TYPE_LABEL, MAX_HOLIDAY_NAME, untilLabel } from "@/lib/holidays";
import { MAX_YEAR, MIN_YEAR, calendarHref, filterOccurrences, monthGrid, monthName, occurrencesForYear, parseCalendarParams, shiftMonth, upcomingOccurrences, weekdayName } from "@/lib/holiday-calendar";
import { SubmitButton } from "@/lib/submit-button";
import { param } from "@/lib/list-ui";
import { addHoliday } from "./actions";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;

export default async function Holidays(props: { searchParams: Promise<SP> }) {
  const searchParams = await props.searchParams;
  const user = await requireUser();
  const manage = can(user, "hr.holidays.manage");
  const today = todayStr();
  const p = parseCalendarParams({ view: param(searchParams.view), year: param(searchParams.year), month: param(searchParams.month), q: param(searchParams.q, 60), type: param(searchParams.type) }, today);
  const rows = await db.holiday.findMany({ orderBy: { date: "asc" }, select: { id: true, date: true, name: true, type: true, recurring: true } });
  const year = filterOccurrences(occurrencesForYear(rows, p.year), p);
  const upcoming = upcomingOccurrences(rows, today, 5);
  const byDate = new Map<string, typeof year>();
  for (const o of year) byDate.set(o.date, [...(byDate.get(o.date) ?? []), o]);
  const prev = p.view === "month" ? shiftMonth(p.year, p.month, -1) : p.year > MIN_YEAR ? { year: p.year - 1, month: p.month } : null;
  const next = p.view === "month" ? shiftMonth(p.year, p.month, 1) : p.year < MAX_YEAR ? { year: p.year + 1, month: p.month } : null;
  const keep = { q: p.q, type: p.type };
  const months = p.view === "year" ? Array.from({ length: 12 }, (_, i) => i + 1) : [p.month];

  return (
    <Shell>
      <PageHeader title="Holidays" description="The company holiday calendar. Leave days that fall on a holiday are not counted against the person." />
      <Flash error={param(searchParams.error, 300)} ok={param(searchParams.ok, 300)} />
      <div className="dash-cols">
        <section aria-label="Calendar">
          <div className="section-head">
            <h2>{p.view === "year" ? p.year : `${monthName(p.month)} ${p.year}`}</h2>
            <span className="btn-row">
              {prev ? <Link className="btn quiet sm" href={calendarHref({ view: p.view, ...prev, ...keep })}>Previous</Link> : null}
              <Link className="btn quiet sm" href={calendarHref({ view: p.view, ...keep })}>Today</Link>
              {next ? <Link className="btn quiet sm" href={calendarHref({ view: p.view, ...next, ...keep })}>Next</Link> : null}
              <Link className="btn quiet sm" href={calendarHref({ view: p.view === "year" ? "month" : "year", year: p.year, month: p.month, ...keep })}>{p.view === "year" ? "Month view" : "Year view"}</Link>
            </span>
          </div>
          <form className="filters card" method="get" action="/holidays">
            <input type="hidden" name="view" value={p.view} /><input type="hidden" name="year" value={p.year} /><input type="hidden" name="month" value={p.month} />
            <Field id="q" label="Search"><input id="q" name="q" defaultValue={p.q} maxLength={60} /></Field>
            <Field id="type" label="Type"><select id="type" name="type" defaultValue={p.type}><option value="">Any</option>{HOLIDAY_TYPES.map((t) => <option key={t} value={t}>{HOLIDAY_TYPE_LABEL[t]}</option>)}</select></Field>
            <div className="btn-row"><SubmitButton className="btn">Apply</SubmitButton></div>
          </form>
          {months.map((m) => (
            <div key={m} className="table-wrap" style={{ marginBottom: "1rem" }}>
              {p.view === "year" && <h3 style={{ padding: ".6rem .9rem 0" }}>{monthName(m)}</h3>}
              <div className="table-scroll">
                <table aria-label={`${monthName(m)} ${p.year}`}>
                  <thead><tr>{[...Array(7)].map((_, i) => <th key={i}>{weekdayName(monthGrid(p.year, m)[0][i].date, "short")}</th>)}</tr></thead>
                  <tbody>
                    {monthGrid(p.year, m).map((week, wi) => (
                      <tr key={wi}>
                        {week.map((c) => {
                          const hs = c.inMonth ? byDate.get(c.date) ?? [] : [];
                          return (
                            <td key={c.date} style={{ verticalAlign: "top", opacity: c.inMonth ? 1 : 0.35, background: c.date === today ? "var(--accent-soft, transparent)" : undefined }}>
                              <span className="num">{Number(c.date.slice(8))}</span>
                              {hs.map((h) => (manage ? <Link key={h.id + h.date} className="sub-line row-link" href={`/holidays/${h.id}`}>{h.name}</Link> : <span key={h.id + h.date} className="sub-line">{h.name}</span>))}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </section>
        <aside aria-label="Upcoming and add">
          <div className="section-head"><h2>Coming up</h2></div>
          <div className="table-wrap">
            {upcoming.length === 0 ? <p className="muted" style={{ padding: ".9rem" }}>No upcoming holidays.</p> : (
              <ul className="list">{upcoming.map((o) => <li key={o.id + o.date}><div className="grow"><b>{o.name}</b><span className="sub-line muted">{fmtDate(new Date(`${o.date}T00:00:00Z`))} · {untilLabel(o.date, today)}</span></div></li>)}</ul>
            )}
          </div>
          {manage && (
            <form action={addHoliday} className="panel" style={{ marginTop: "1rem" }}>
              <h3>Add a holiday</h3>
              <Field id="a-date" label="Date" required><input id="a-date" name="date" type="date" required min={`${MIN_YEAR}-01-01`} max={`${MAX_YEAR}-12-31`} /></Field>
              <Field id="a-name" label="Holiday" required><input id="a-name" name="name" maxLength={MAX_HOLIDAY_NAME} required /></Field>
              <Field id="a-type" label="Type" required><select id="a-type" name="type" defaultValue="PUBLIC">{HOLIDAY_TYPES.map((t) => <option key={t} value={t}>{HOLIDAY_TYPE_LABEL[t]}</option>)}</select></Field>
              <label className="check"><input type="checkbox" name="recurring" /> Repeat every year on this date</label>
              <div className="btn-row"><SubmitButton>Add holiday</SubmitButton></div>
            </form>
          )}
        </aside>
      </div>
    </Shell>
  );
}
