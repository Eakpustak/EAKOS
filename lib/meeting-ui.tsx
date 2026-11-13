import { Field } from "./ui";
import { MAX_AGENDA, MAX_TITLE, meetingStatusLabel } from "./meetings";

export function MeetingStatusBadge({ status }: { status: string }) {
  const cls = status === "COMPLETED" ? "lv-approved" : status === "CANCELLED" ? "lv-cancelled" : status === "MISSED" ? "lv-rejected" : "lv-pending";
  return <span className={`badge ${cls}`}>{meetingStatusLabel(status)}</span>;
}

export type PersonOption = { id: string; name: string; group: string };
export type MeetingValues = { title?: string; agenda?: string; start?: string; durationMinutes?: string; guests?: string; colleagueIds?: string[] };
export const DURATIONS = [15, 30, 45, 60, 90, 120, 180];

/** The shared fields of the schedule and edit forms. Colleagues are chosen from the list (the server checks every id); guests are typed as email addresses. */
export function MeetingFields({ v, people, minLocal, timeZone }: { v: MeetingValues; people: PersonOption[]; minLocal: string; timeZone: string }) {
  const chosen = new Set(v.colleagueIds ?? []);
  const groups = [...new Set(people.map((p) => p.group))].sort((a, b) => a.localeCompare(b));
  const duration = v.durationMinutes || "30";
  return (
    <div className="form-grid">
      <div className="full"><Field id="title" label="Title" required><input id="title" name="title" type="text" maxLength={MAX_TITLE} required defaultValue={v.title ?? ""} /></Field></div>
      <Field id="start" label="Starts" required hint={`Your company time (${timeZone}).`}>
        <input id="start" name="start" type="datetime-local" min={minLocal} required defaultValue={v.start ?? ""} />
      </Field>
      <Field id="durationMinutes" label="Length" required>
        <select id="durationMinutes" name="durationMinutes" required defaultValue={duration}>
          {DURATIONS.map((d) => <option key={d} value={d}>{d < 60 ? `${d} minutes` : d % 60 === 0 ? `${d / 60} hour${d === 60 ? "" : "s"}` : `${Math.floor(d / 60)} h ${d % 60} min`}</option>)}
          {!DURATIONS.includes(Number(duration)) && <option value={duration}>{duration} minutes</option>}
        </select>
      </Field>
      <div className="full">
        <Field id="agenda" label="Agenda" hint="Sent to everyone invited, including outside guests. Do not put prices, passwords or private notes here.">
          <textarea id="agenda" name="agenda" rows={4} maxLength={MAX_AGENDA} defaultValue={v.agenda ?? ""} />
        </Field>
      </div>
      <div className="full">
        <fieldset className="field" style={{ border: "1px solid var(--border)", borderRadius: "var(--radius, 8px)", padding: ".75rem" }}>
          <legend>Colleagues to invite</legend>
          <div style={{ maxHeight: "16rem", overflow: "auto" }}>
            {people.length === 0 && <p className="muted">There is nobody else to invite yet.</p>}
            {groups.map((g) => (
              <div key={g}>
                <p className="muted" style={{ margin: ".5rem 0 .25rem" }}>{g}</p>
                {people.filter((p) => p.group === g).map((p) => (
                  <label key={p.id} style={{ display: "flex", gap: ".5rem", alignItems: "center", padding: ".15rem 0" }}>
                    <input type="checkbox" name="colleagueIds" value={p.id} defaultChecked={chosen.has(p.id)} />{p.name}
                  </label>
                ))}
              </div>
            ))}
          </div>
        </fieldset>
      </div>
      <div className="full">
        <Field id="guests" label="Outside guests (email addresses)" hint="For example a client's contact. They get the Google Calendar invite with the Meet link, and nothing else from this portal.">
          <textarea id="guests" name="guests" rows={2} defaultValue={v.guests ?? ""} placeholder="name@client.com, other@client.com" />
        </Field>
      </div>
    </div>
  );
}

/** People for the picker, from active users. Department name only: no email addresses or phone numbers are offered here. */
export function toPersonOptions(rows: { id: string; displayName: string; memberships: { isPrimary: boolean; department: { name: string } }[] }[]): PersonOption[] {
  return rows.map((u) => ({ id: u.id, name: u.displayName, group: (u.memberships.find((m) => m.isPrimary) ?? u.memberships[0])?.department.name ?? "No department" }));
}
