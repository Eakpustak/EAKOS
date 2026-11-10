"use client";
import { useId, useMemo, useState } from "react";
import { UserCheck } from "lucide-react";
import type { DirectoryDepartment } from "./assignment";

type Props = {
  /** Departments the person may assign into, each with its active people (heads first). Built on the server. */
  departments: DirectoryDepartment[];
  /** Who is selected first in each department (see defaultAssigneeId). */
  defaults: Record<string, string>;
  currentUserId: string;
  currentUserName: string;
  initialDepartmentId: string;
  initialAssigneeId: string;
  departmentName?: string;
  assigneeName?: string;
  departmentLabel?: string;
  assigneeLabel?: string;
  /** Offer "No department (only me)": personal work. The server still refuses any other assignee without a department. */
  allowPersonal?: boolean;
  departmentRequired?: boolean;
  hint?: string;
};

/**
 * Department -> Department head -> that department's employees. Choosing a department replaces the employee list with the people of
 * THAT department only; nobody from another department is ever offered. The server repeats the check, this is only the guide.
 */
export function AssigneePicker({
  departments, defaults, currentUserId, currentUserName, initialDepartmentId, initialAssigneeId,
  departmentName = "departmentId", assigneeName = "assigneeId", departmentLabel = "Department", assigneeLabel = "Owner",
  allowPersonal = true, departmentRequired = false, hint,
}: Props) {
  const uid = useId();
  const [dept, setDept] = useState(initialDepartmentId);
  const [person, setPerson] = useState(initialAssigneeId);
  const current = useMemo(() => departments.find((d) => d.id === dept), [departments, dept]);

  function pickDepartment(id: string) {
    setDept(id);
    const d = departments.find((x) => x.id === id);
    setPerson(d ? defaults[id] ?? d.people[0]?.id ?? currentUserId : currentUserId);
  }

  const people = current?.people ?? [];
  const valid = !current || people.some((p) => p.id === person);
  const value = current ? (valid ? person : defaults[current.id] ?? people[0]?.id ?? "") : currentUserId;

  return (
    <>
      <div className="field">
        <label htmlFor={`${uid}-dept`}>{departmentLabel}{departmentRequired && <span className="req" aria-hidden="true"> *</span>}</label>
        <select id={`${uid}-dept`} name={departmentName} value={dept} onChange={(e) => pickDepartment(e.target.value)} required={departmentRequired}>
          {allowPersonal && <option value="">No department (only me)</option>}
          {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        {current && (
          <span className="hint assign-head" id={`${uid}-head`}>
            <UserCheck className="ic" aria-hidden="true" />
            {current.heads.length > 0
              ? <>Department head: <b>{current.heads.map((h) => h.name).join(", ")}</b>. Work given to the head is reviewed and sub-assigned to the team.</>
              : <>This department has no head yet. Choose an employee directly.</>}
          </span>
        )}
      </div>
      <div className="field">
        <label htmlFor={`${uid}-who`}>{assigneeLabel}<span className="req" aria-hidden="true"> *</span></label>
        {current ? (
          <select id={`${uid}-who`} name={assigneeName} value={value} onChange={(e) => setPerson(e.target.value)} required aria-describedby={`${uid}-head`}>
            {people.length === 0 && <option value="">No active people in this department</option>}
            {people.map((p) => (
              <option key={p.id} value={p.id}>{p.name}{p.isHead ? " (Department head)" : ""}{p.id === currentUserId ? " (me)" : ""}</option>
            ))}
          </select>
        ) : (
          <select id={`${uid}-who`} name={assigneeName} value={currentUserId} onChange={() => undefined} required>
            <option value={currentUserId}>{currentUserName} (me)</option>
          </select>
        )}
        <span className="hint" id={`${uid}-who-hint`}>
          {hint ?? (current ? `Only people in ${current.name} are listed.` : "Choose a department to give this to someone else.")}
        </span>
      </div>
    </>
  );
}
