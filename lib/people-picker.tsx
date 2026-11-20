"use client";
import { useMemo, useState } from "react";

export type PickerPerson = { id: string; name: string; group: string };

const ini = (n: string) => n.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "?";

/** Searchable multi-select for colleagues. Selected people are posted as repeated `colleagueIds` hidden inputs, so the server action is unchanged. */
export function PeoplePicker({ people, initial, name = "colleagueIds" }: { people: PickerPerson[]; initial: string[]; name?: string }) {
  const [q, setQ] = useState("");
  const [group, setGroup] = useState("");
  const [sel, setSel] = useState<Set<string>>(() => new Set(initial));
  const groups = useMemo(() => [...new Set(people.map((p) => p.group))].sort((a, b) => a.localeCompare(b)), [people]);
  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return people.filter((p) => (!group || p.group === group) && (!t || p.name.toLowerCase().includes(t) || p.group.toLowerCase().includes(t)));
  }, [people, q, group]);

  const toggle = (id: string) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const addShown = () => setSel((s) => { const n = new Set(s); shown.forEach((p) => n.add(p.id)); return n; });
  const clear = () => setSel(new Set());
  const chosen = [...sel].map((id) => byId.get(id)).filter((p): p is PickerPerson => !!p);

  return (
    <div className="picker">
      {[...sel].map((id) => <input key={id} type="hidden" name={name} value={id} />)}
      <div className="picker-top">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or department" aria-label="Search colleagues" autoComplete="off"
          onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
        <select value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Filter by department">
          <option value="">All departments</option>
          {groups.map((g) => <option key={g} value={g}>{g}</option>)}
        </select>
      </div>

      <div className="picker-sel" aria-live="polite">
        {chosen.length === 0 ? <span className="muted">Nobody selected yet.</span> : chosen.map((p) => (
          <span key={p.id} className="chip">{p.name}<button type="button" onClick={() => toggle(p.id)} aria-label={`Remove ${p.name}`}>×</button></span>
        ))}
      </div>

      <div className="picker-bar">
        <span className="muted">{sel.size} selected · showing {shown.length} of {people.length}</span>
        <span className="picker-actions">
          <button type="button" className="linkish" onClick={addShown} disabled={shown.length === 0}>Select all shown</button>
          <button type="button" className="linkish" onClick={clear} disabled={sel.size === 0}>Clear</button>
        </span>
      </div>

      <ul className="picker-list" role="listbox" aria-multiselectable="true" aria-label="Colleagues">
        {people.length === 0 && <li className="muted picker-empty">There is nobody else to invite yet.</li>}
        {people.length > 0 && shown.length === 0 && <li className="muted picker-empty">No one matches “{q}”.</li>}
        {shown.map((p) => (
          <li key={p.id}>
            <label className={`picker-row${sel.has(p.id) ? " on" : ""}`}>
              <input type="checkbox" checked={sel.has(p.id)} onChange={() => toggle(p.id)} />
              <span className="avatar sm" aria-hidden="true">{ini(p.name)}</span>
              <span className="picker-name">{p.name}</span>
              <span className="picker-dept">{p.group}</span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}
