"use client";
import { useState } from "react";
import { Crown, Star } from "lucide-react";

type Dept = { id: string; name: string };
type Row = { departmentId: string; type: string; isPrimary: boolean };

/**
 * Department picker for one person: tick every department they belong to, mark where they are
 * head, and choose exactly one primary department. Submits repeated `dept` / `head` fields and a
 * single `primary` field, which `readMembershipForm` + `normalizeMemberships` validate on the server.
 * The rules here only keep the form tidy; the server re-checks everything.
 */
export function MembershipEditor({ departments, initial }: { departments: Dept[]; initial: Row[] }) {
  const [member, setMember] = useState<Set<string>>(() => new Set(initial.map((r) => r.departmentId)));
  const [head, setHead] = useState<Set<string>>(() => new Set(initial.filter((r) => r.type === "HEAD").map((r) => r.departmentId)));
  const [primary, setPrimary] = useState<string | null>(() => initial.find((r) => r.isPrimary)?.departmentId ?? initial[0]?.departmentId ?? null);

  const firstOf = (s: Set<string>) => departments.find((d) => s.has(d.id))?.id ?? null;

  function toggleMember(id: string, on: boolean) {
    const m = new Set(member); const h = new Set(head);
    if (on) m.add(id); else { m.delete(id); h.delete(id); }
    setMember(m); setHead(h);
    if (on && !primary) setPrimary(id);
    if (!on && primary === id) setPrimary(firstOf(m));
  }
  function toggleHead(id: string, on: boolean) {
    const m = new Set(member); const h = new Set(head);
    if (on) { h.add(id); m.add(id); } else h.delete(id); // being head implies being a member
    setHead(h); setMember(m);
    if (on && !primary) setPrimary(id);
  }
  function choosePrimary(id: string) {
    if (!member.has(id)) toggleMember(id, true);
    setPrimary(id);
  }

  const count = member.size;
  const primaryName = departments.find((d) => d.id === primary)?.name;

  return (
    <fieldset className="dept-picker">
      <legend>Departments</legend>
      <p className="hint dept-summary" aria-live="polite">
        {count === 0 ? "Choose at least one department." : `Member of ${count} department${count === 1 ? "" : "s"}${primaryName ? ` · primary: ${primaryName}` : ""}`}
      </p>
      <ul className="dept-list">
        {departments.map((d) => {
          const isMember = member.has(d.id);
          return (
            <li key={d.id} className={`dept-row${isMember ? " on" : ""}`}>
              <label className="check dept-name">
                <input type="checkbox" name="dept" value={d.id} checked={isMember} onChange={(e) => toggleMember(d.id, e.target.checked)} />
                <span>{d.name}</span>
              </label>
              <label className="dept-opt" title="Head of this department: approves requests and sees its work">
                <input type="checkbox" name="head" value={d.id} checked={head.has(d.id)} onChange={(e) => toggleHead(d.id, e.target.checked)} />
                <Crown className="ic" aria-hidden="true" /> Head
              </label>
              <label className="dept-opt" title="Primary department: shown first and used as the default in forms">
                <input type="radio" name="primary" value={d.id} checked={primary === d.id} onChange={() => choosePrimary(d.id)} />
                <Star className="ic" aria-hidden="true" /> Primary
              </label>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
