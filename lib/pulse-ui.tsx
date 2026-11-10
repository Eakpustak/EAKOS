import Link from "next/link";
import { Bell, Building2, CalendarDays, ExternalLink, Handshake, Megaphone, Radio, Rocket, Target, Users, type LucideIcon } from "lucide-react";
import { categoryLabel, PULSE_CATEGORIES, MAX_SUMMARY, MAX_TITLE, pulseStatusLabel, relativeDay, type DayGroup } from "./pulse";
import { fmtDate } from "./tasks";
import { EmptyState, Field } from "./ui";
import { SubmitButton } from "./submit-button";

export function PulseStatusBadge({ status, live }: { status: string; live?: boolean }) {
  return <span className={`badge pulse-${status.toLowerCase()}`}>{status === "SCHEDULED" && live ? "Live (scheduled)" : pulseStatusLabel(status)}</span>;
}

const CATEGORY_ICON: Record<string, LucideIcon> = {
  COMPANY: Building2, PROJECT: Rocket, CLIENT: Handshake, MEETING: CalendarDays, MILESTONE: Target, PEOPLE: Users, ANNOUNCEMENT: Megaphone, IMPORTANT: Bell,
};
/** One consistent icon family instead of OS-dependent emoji. The text label always sits beside it. */
export function CategoryIcon({ category }: { category: string }) {
  const Icon = Object.prototype.hasOwnProperty.call(CATEGORY_ICON, category) ? CATEGORY_ICON[category] : Megaphone;
  return <Icon className="ic" aria-hidden="true" />;
}

export type FeedItem = {
  id: string; title: string; summary: string; category: string; eventDay: string; eventTime: string | null;
  linkUrl: string | null; linkLabel: string | null; progressPct: number | null;
  department: string | null; project: string | null; client: string | null; author: string;
};

/** The employee view: a plain, readable company activity feed grouped by day. No tables, no charts. */
export function PulseFeed({ groups, today, empty }: { groups: { group: DayGroup; label: string; rows: FeedItem[] }[]; today: string; empty?: string }) {
  if (groups.length === 0) {
    return <div className="table-wrap"><EmptyState icon={Radio} title="Nothing to report yet">{empty ?? "Company updates will appear here when they are published."}</EmptyState></div>;
  }
  return (
    <div className="pulse-feed">
      {groups.map((g) => (
        <section key={g.group} aria-labelledby={`pulse-${g.group}`} className="pulse-group">
          <h2 id={`pulse-${g.group}`} className="pulse-day">{g.label}</h2>
          <ol className="pulse-list">
            {g.rows.map((r) => (
              <li key={r.id} className={`pulse-item cat-${r.category.toLowerCase()}`}>
                <span className="pulse-ico" aria-hidden="true"><CategoryIcon category={r.category} /></span>
                <article>
                  <h3>{r.title}</h3>
                  <p className="pulse-meta">
                    <span className="pulse-cat">{categoryLabel(r.category)}</span>
                    {r.department && <> · {r.department}</>}
                    {" · "}{relativeDay(r.eventDay, today, fmtDate)}{r.eventTime ? ` · ${r.eventTime}` : ""}
                    {r.project && <> · Project: {r.project}</>}
                    {r.client && <> · Client: {r.client}</>}
                  </p>
                  <p className="pulse-body">{r.summary}</p>
                  {r.progressPct !== null && r.progressPct < 100 && (
                    <span className="progress" role="img" aria-label={`${r.progressPct}% complete`}><span style={{ width: `${r.progressPct}%` }} /></span>
                  )}
                  {r.linkUrl && (
                    <a className="pulse-link" href={r.linkUrl} target="_blank" rel="noopener noreferrer">
                      {r.linkLabel || "Open link"}<ExternalLink className="ic" aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span>
                    </a>
                  )}
                </article>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

type Opt = { id: string; name: string };
export type PulseFormValues = {
  id?: string; title?: string; summary?: string; category?: string; eventAt?: string; eventTime?: string; linkUrl?: string; linkLabel?: string;
  projectId?: string; clientId?: string; departmentId?: string; scheduleDate?: string; scheduleTime?: string;
};

/** Create / edit form. Contributors see "Save draft" and "Send for review"; only the Administrator sees Publish and Schedule. */
export function PulseForm({
  action, values, token, canPublish, projects, clients, departments, today,
}: {
  action: (fd: FormData) => Promise<void>; values: PulseFormValues; token?: string; canPublish: boolean;
  projects: Opt[]; clients: Opt[] | null; departments: Opt[]; today: string;
}) {
  const v = values;
  return (
    <form action={action} className="panel form-narrow">
      {v.id ? <input type="hidden" name="id" value={v.id} /> : <input type="hidden" name="clientToken" value={token} />}
      <div className="form-grid">
        <div className="full"><Field id="title" label="Title" required hint="One plain line, written for the whole company.">
          <input id="title" name="title" defaultValue={v.title ?? ""} maxLength={MAX_TITLE} required placeholder="e.g. Project Aurora reached 75%" />
        </Field></div>
        <div className="full"><Field id="summary" label="Short description" required hint="Business level only. Do not paste client details, prices or internal notes.">
          <textarea id="summary" name="summary" defaultValue={v.summary ?? ""} rows={4} maxLength={MAX_SUMMARY} required />
        </Field></div>
        <Field id="category" label="Category" required>
          <select id="category" name="category" defaultValue={v.category || "ANNOUNCEMENT"} required>
            {PULSE_CATEGORIES.map((c) => <option key={c} value={c}>{categoryLabel(c)}</option>)}
          </select>
        </Field>
        <Field id="eventAt" label="Date" required hint="The day it happens or happened."><input id="eventAt" name="eventAt" type="date" defaultValue={v.eventAt || today} required /></Field>
        <Field id="eventTime" label="Time (optional)" hint="Free text, for example 11:00 AM."><input id="eventTime" name="eventTime" defaultValue={v.eventTime ?? ""} maxLength={40} /></Field>
        <Field id="departmentId" label="Department (optional)">
          <select id="departmentId" name="departmentId" defaultValue={v.departmentId ?? ""}>
            <option value="">None</option>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </Field>
        <Field id="projectId" label="Related project (optional)" hint="Only projects you can open are listed.">
          <select id="projectId" name="projectId" defaultValue={v.projectId ?? ""}>
            <option value="">None</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        {clients && (
          <Field id="clientId" label="Related client (optional)">
            <select id="clientId" name="clientId" defaultValue={v.clientId ?? ""}>
              <option value="">None</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        )}
        <Field id="linkUrl" label="Link (optional)" hint="http:// or https:// only."><input id="linkUrl" name="linkUrl" type="url" defaultValue={v.linkUrl ?? ""} maxLength={500} /></Field>
        <Field id="linkLabel" label="Link text (optional)"><input id="linkLabel" name="linkLabel" defaultValue={v.linkLabel ?? ""} maxLength={80} /></Field>
        {canPublish && (
          <>
            <Field id="scheduleDate" label="Schedule: date" hint="Only used with “Schedule”."><input id="scheduleDate" name="scheduleDate" type="date" min={today} defaultValue={v.scheduleDate ?? ""} /></Field>
            <Field id="scheduleTime" label="Schedule: time"><input id="scheduleTime" name="scheduleTime" type="time" defaultValue={v.scheduleTime ?? "09:00"} /></Field>
          </>
        )}
      </div>
      <div className="btn-row">
        {canPublish ? (
          <>
            <SubmitButton name="intent" value="publish">Publish now</SubmitButton>
            <SubmitButton name="intent" value="schedule" className="quiet">Schedule</SubmitButton>
            <SubmitButton name="intent" value="draft" className="quiet">Save as draft</SubmitButton>
          </>
        ) : (
          <>
            <SubmitButton name="intent" value="submit">Send for review</SubmitButton>
            <SubmitButton name="intent" value="draft" className="quiet">Save draft</SubmitButton>
          </>
        )}
        <Link className="btn ghost" href="/pulse/manage">Cancel</Link>
      </div>
      <p className="hint" style={{ marginTop: "1rem" }}><span className="req" aria-hidden="true">*</span> Required. {canPublish ? "Publishing makes it visible to everyone in the company." : "The Administrator reviews and publishes it."}</p>
    </form>
  );
}
