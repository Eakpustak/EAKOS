"use client";
import { useId, useRef, useState } from "react";
import { SubmitButton } from "./submit-button";
import { returnPreview } from "./leave-change";
import { leaveDays } from "./leave";

/**
 * UI/UX Phase 6b: one dialog for Return early, Shorten and Request extension on /leave/[id]. It posts to `requestLeaveChange`; every
 * rule is checked again on the server (lib/leave-change.ts). The date input is limited to the allowed range, and the line under it
 * says what the change means in days before anything is sent.
 */
export function LeaveChangeDialog({
  action, leaveId, kind, label, title, dateLabel, min, max, defaultDate, start, end, reasonRequired, primary,
}: {
  action: (f: FormData) => Promise<void>;
  leaveId: string; kind: "RETURN_EARLY" | "SHORTEN" | "EXTEND"; label: string; title: string; dateLabel: string;
  min: string; max: string; defaultDate: string; start: string; end: string; reasonRequired: boolean; primary?: boolean;
}) {
  const dlg = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [date, setDate] = useState(defaultDate);
  const at = (s: string) => new Date(`${s}T00:00:00.000Z`);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= min && date <= max;
  const total = leaveDays(at(start), at(end));
  const preview = !valid ? `Choose a day from ${min} to ${max}.`
    : kind === "RETURN_EARLY" ? returnPreview({ startDate: at(start), endDate: at(end) }, date)
    : kind === "SHORTEN" ? `${leaveDays(at(start), at(date))} of ${total} days kept; ${total - leaveDays(at(start), at(date))} returned to you.`
    : `${leaveDays(at(start), at(date))} days in total, ${leaveDays(at(start), at(date)) - total} more than now. Your current dates stay until it is approved.`;
  const open = () => { setDate(defaultDate); const r = dlg.current?.querySelector("textarea"); if (r) r.value = ""; dlg.current?.showModal(); };
  const close = () => dlg.current?.close();
  return (
    <>
      <button type="button" className={primary ? "" : "quiet"} onClick={open}>{label}</button>
      <dialog ref={dlg} aria-labelledby={`${id}-t`} onClick={(e) => { if (e.target === dlg.current) close(); }}>
        <form action={action}>
          <input type="hidden" name="leaveId" value={leaveId} />
          <input type="hidden" name="kind" value={kind} />
          <div className="dlg-body">
            <h2 id={`${id}-t`}>{title}</h2>
            <div className="field">
              <label htmlFor={`${id}-d`}>{dateLabel}<span className="req" aria-hidden="true"> *</span></label>
              <input id={`${id}-d`} type="date" name="date" required min={min} max={max} value={date} onChange={(e) => setDate(e.target.value)} aria-describedby={`${id}-p`} autoFocus />
              <span className="hint" id={`${id}-p`} aria-live="polite">{preview}</span>
            </div>
            <div className="field">
              <label htmlFor={`${id}-r`}>{reasonRequired ? "Why do you need more days?" : "Note (optional)"}{reasonRequired && <span className="req" aria-hidden="true"> *</span>}</label>
              <textarea id={`${id}-r`} name="reason" rows={3} maxLength={1000} required={reasonRequired} />
            </div>
          </div>
          <div className="dlg-foot">
            <button type="button" className="quiet" onClick={close}>Cancel</button>
            <SubmitButton disabled={!valid}>{kind === "EXTEND" ? "Ask for extension" : "Confirm"}</SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}
