import Link from "next/link";
import { CalendarDays, ChevronLeft, ChevronRight, Pencil, Repeat } from "lucide-react";
import { Shell } from "@/lib/shell";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/lib/task-ui";
import { EmptyState, Field, PageHeader } from "@/lib/ui";
import { fmtDate, todayStr } from "@/lib/tasks";
import { HOLIDAY_TYPES, HOLIDAY_TYPE_LABEL, MAX_HOLIDAY_NAME, canManageHolidays, untilLabel } from "@/lib/holidays";
import {
  MAX_YEAR, MIN_YEAR, calendarHref, filterOccurrences, monthGrid, monthName, occurrencesForYear, parseCalendarParams, shiftMonth, weekdayName,
  type Occurrence,
} from "@/lib/holiday-calendar";
import { addHoliday } from "./actions";
import { SubmitButton } from "@/lib/submit-button";

export const dynamic = "force-dynamic";

type SP = { view?: string; year?: string; month?: string; q?: string; type?: string; error?: string; ok?: string };

function Tag({ o }: { o: Occurrence }) {
  return <span className={`badge plain`}>{HOLIDAY_TYPE_LABEL[o.type]}{o.recurring ? " · yearly" : ""}</span>;
}

export default async function Holidays({ searchParams }: { searchParams: SP }) {
  const user = await requireUser();
  const today = todayStr();
  const p = parseCalendarParams(searchParams, today);
  const manage = canManageHolidays(user);
  // Every row that can matter to the viewed year: that year's own rows plus recurring rows from earlier years.
  const rows = await db.holiday.findMany({
    where: { OR: [{ date: { gte: new Date(`${p.year}-01-01T00:00:00.000Z`), lt: new Date(`${p.year + 1}-01-01T00:00:00.000Z`) } }, { recurring: true, date: { lt: new Date(`${p.year}-01-01T00:00:00.000Z`) } }] },
    orderBy: { date: "asc" },
  });
  const all = occurrencesForYear(rows, p.year);
  const shown = filterOccurrences(all, p);
  const filtered = !!p.q || !!p.type;
  const byDate = new Map(shown.map((o) => [o.date, o]));
  const monthPrefix = `${p.year}-${String(p.month).padStart(2, "0")}-`;
  const monthRows = shown.filter((o) => o.date.startsWith(monthPrefix));
  const prev = shiftMonth(p.year, p.month, -1);
  const next = shiftMonth(p.year, p.month, 1);
  const keep = { q: p.q, type: p.type };
  const list = p.view === "year" ? shown : monthRows;

  return (
    <Shell>
      <PageHeader title="Company holidays" description="Days the company is closed. Informational: leave requests are still counted in calendar days." />
      <Flash error={searchParams.error} ok={searchParams.ok} />

      <div className="btn-row" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
        <nav aria-label="Calendar view">
          <div className="segmented">
            <Link href={calendarHref({ view: "month", year: p.year, month: p.month, ...keep })} aria-current={p.view === "month" ? "true" : undefined}>Month</Link>
            <Link href={calendarHref({ view: "year", year: p.year, ...keep })} aria-current={p.view === "year" ? "true" : undefined}>Year</Link>
          </div>
        </nav>
        <nav aria-label={p.view === "year" ? "Year" : "Month"} className="btn-row">
          {p.view === "year" ? (
            <>
              {p.year > MIN_YEAR ? <Link className="btn ghost" href={calendarHref({ view: "year", year: p.year - 1, ...keep })}><ChevronLeft className="ic" aria-hidden="true" />{p.year - 1}</Link> : null}
              <span className="badge plain" aria-current="page">{p.year}</span>
              {p.year < MAX_YEAR ? <Link className="btn ghost" href={calendarHref({ view: "year", year: p.year + 1, ...keep })}>{p.year + 1}<ChevronRight className="ic" aria-hidden="true" /></Link> : null}
            </>
          ) : (
            <>
              {prev ? <Link className="btn ghost" href={calendarHref({ view: "month", ...prev, ...keep })} aria-label={`${monthName(prev.month)} ${prev.year}`}><ChevronLeft className="ic" aria-hidden="true" />{monthName(prev.month, "short")}</Link> : null}
              <span className="badge plain" aria-current="page">{monthName(p.month)} {p.year}</span>
              {next ? <Link className="btn ghost" href={calendarHref({ view: "month", ...next, ...keep })} aria-label={`${monthName(next.month)} ${next.year}`}>{monthName(next.month, "short")}<ChevronRight className="ic" aria-hidden="true" /></Link> : null}
              <Link className="btn ghost" href={calendarHref({ view: "month", year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)), ...keep })}>Today</Link>
            </>
          )}
        </nav>
      </div>

      <form method="get" action="/holidays" className="panel filters" aria-label="Search holidays">
        <input type="hidden" name="view" value={p.view} />
        <input type="hidden" name="year" value={p.year} />
        {p.view === "month" && <input type="hidden" name="month" value={p.month} />}
        <div className="field"><label htmlFor="q">Search {p.year}</label><input id="q" name="q" type="search" maxLength={60} defaultValue={p.q} placeholder="Holiday name" /></div>
        <div className="field"><label htmlFor="ftype">Type</label>
          <select id="ftype" name="type" defaultValue={p.type}>
            <option value="">All types</option>
            {HOLIDAY_TYPES.map((t) => <option key={t} value={t}>{HOLIDAY_TYPE_LABEL[t]}</option>)}
          </select></div>
        <div className="btn-row"><SubmitButton className="quiet">Apply</SubmitButton>{filtered && <Link className="btn ghost" href={calendarHref({ view: p.view, year: p.year, month: p.month })}>Clear</Link>}</div>
      </form>

      {p.view === "month" && (
        <div className="cal-wrap" style={{ marginBottom: "1.25rem" }}>
          <table className="cal">
            <caption className="sr-only">{monthName(p.month)} {p.year}</caption>
            <thead><tr>{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <th key={d} scope="col">{d}</th>)}</tr></thead>
            <tbody>
              {monthGrid(p.year, p.month).map((week) => (
                <tr key={week[0].date}>
                  {week.map((c) => {
                    const o = c.inMonth ? byDate.get(c.date) : undefined;
                    return (
                      <td key={c.date} className={`${c.inMonth ? "" : "out"}${c.date === today ? " today" : ""}`}>
                        <time dateTime={c.date} className="cal-num" aria-current={c.date === today ? "date" : undefined}>{Number(c.date.slice(8))}</time>
                        {o && <span className={`cal-hol t-${o.type.toLowerCase()}`}>{o.name}{o.recurring ? " ↻" : ""}</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {p.view === "year" && (
        <div className="year-grid" style={{ marginBottom: "1.25rem" }}>
          {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => {
            const pre = `${p.year}-${String(m).padStart(2, "0")}-`;
            const rs = shown.filter((o) => o.date.startsWith(pre));
            return (
              <section key={m} className="panel year-month" aria-label={`${monthName(m)} ${p.year}`}>
                <h3><Link href={calendarHref({ view: "month", year: p.year, month: m, ...keep })}>{monthName(m)}</Link><span className="muted">{rs.length}</span></h3>
                {rs.length === 0 ? <p className="none">No holidays</p> : (
                  <ul>{rs.map((o) => <li key={o.date}><span className="d">{Number(o.date.slice(8))}</span><span>{o.name}</span></li>)}</ul>
                )}
              </section>
            );
          })}
        </div>
      )}

      {list.length === 0 ? (
        <div className="table-wrap"><EmptyState icon={CalendarDays} title={filtered ? "No holidays match" : p.view === "year" ? `No holidays set for ${p.year}` : `No holidays in ${monthName(p.month)} ${p.year}`}>{filtered ? "Try a different name or type." : manage ? "Add one below." : "The HR head has not added any yet."}</EmptyState></div>
      ) : (
        <div className="table-wrap">
          <div className="table-scroll">
            <table className="responsive">
              <thead><tr><th>Date</th><th>Day</th><th>Holiday</th><th>Type</th>{manage && <th><span className="sr-only">Actions</span></th>}</tr></thead>
              <tbody>
                {list.map((o) => (
                  <tr key={o.date}>
                    <td className="primary num">{fmtDate(new Date(`${o.date}T00:00:00.000Z`))}{o.date >= today && <span className="sub-line muted">{untilLabel(o.date, today)}</span>}</td>
                    <td data-label="Day">{weekdayName(o.date)}</td>
                    <td data-label="Holiday">{o.name}{o.repeated && <span className="sub-line muted"><Repeat className="ic" aria-hidden="true" /> Repeats every year from {o.sourceYear}</span>}</td>
                    <td data-label="Type"><Tag o={o} /></td>
                    {manage && (
                      <td>
                        <Link className="btn quiet sm" href={`/holidays/${o.id}`} aria-label={`Edit ${o.name}`}><Pencil className="ic" aria-hidden="true" />Edit</Link>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {manage && (
        <form action={addHoliday} className="panel form-narrow" style={{ marginTop: "1.5rem" }}>
          <input type="hidden" name="view" value={p.view} />
          <input type="hidden" name="q" value={p.q} />
          <input type="hidden" name="ftype" value={p.type} />
          <h2 style={{ margin: "0 0 .75rem" }}>Add a holiday</h2>
          <div className="form-grid">
            <Field id="h-date" label="Date" required><input id="h-date" name="date" type="date" required min={`${MIN_YEAR}-01-01`} max={`${MAX_YEAR}-12-31`} defaultValue={p.view === "month" ? `${monthPrefix}01` : `${p.year}-01-01`} /></Field>
            <Field id="h-name" label="Holiday" required><input id="h-name" name="name" maxLength={MAX_HOLIDAY_NAME} required /></Field>
            <Field id="h-type" label="Type" required>
              <select id="h-type" name="type" defaultValue="COMPANY">{HOLIDAY_TYPES.map((t) => <option key={t} value={t}>{HOLIDAY_TYPE_LABEL[t]}</option>)}</select>
            </Field>
          </div>
          <label className="check"><input type="checkbox" name="recurring" /> Repeat every year on this date</label>
          <span className="hint">A repeat starts the year after this date. To change one year, add a holiday on that date in that year: it replaces the repeat for that year only.</span>
          <div className="btn-row"><SubmitButton>Add holiday</SubmitButton></div>
        </form>
      )}
    </Shell>
  );
}
