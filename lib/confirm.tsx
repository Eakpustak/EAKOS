"use client";
import { useEffect, useId, useRef } from "react";
import { useFormStatus } from "react-dom";
import { Loader2 } from "lucide-react";

/** Confirm button inside the dialog. Must render inside the form so it can see the form's pending state. */
function ConfirmButtons({ confirmLabel, danger, onDone, onCancel, name, value }: {
  confirmLabel: string; danger?: boolean; onDone: () => void; onCancel: () => void; name?: string; value?: string;
}) {
  const { pending } = useFormStatus();
  const was = useRef(false);
  // When the action finishes without leaving the page (e.g. the redirect target is the same route),
  // the modal would otherwise stay open on top of the refreshed page.
  useEffect(() => {
    if (was.current && !pending) onDone();
    was.current = pending;
  }, [pending, onDone]);
  return (
    <div className="dlg-foot">
      <button type="button" className="quiet" autoFocus onClick={onCancel} disabled={pending}>Cancel</button>
      <button type="submit" name={name} value={value} className={danger ? "danger" : ""} disabled={pending} aria-busy={pending || undefined}>
        {pending && <Loader2 className="ic spin" aria-hidden="true" />}{confirmLabel}
      </button>
    </div>
  );
}

/**
 * UI/UX Phase 6: a row button that opens a dialog asking for a written reason (reject, ask for clarification, outcome) and then posts
 * the surrounding form. The textarea is part of that form, so the server action reads it as `name`. When `required`, the browser will
 * not submit an empty reason, and the server checks it again.
 */
export function ReasonSubmit({
  label, title, message, fieldLabel, name = "text", confirmLabel, danger, required = true, maxLength = 2000, placeholder, buttonClass,
}: {
  label: string; title: string; message?: string; fieldLabel: string; name?: string; confirmLabel: string;
  danger?: boolean; required?: boolean; maxLength?: number; placeholder?: string; buttonClass?: string;
}) {
  const dlg = useRef<HTMLDialogElement>(null);
  const id = useId();
  const text = useRef<HTMLTextAreaElement>(null);
  const close = () => dlg.current?.close();
  // Every opening starts empty: text typed before a Cancel must not be sent later with a new reason appended to it.
  const open = () => { if (text.current) text.current.value = ""; dlg.current?.showModal(); };
  return (
    <>
      <button type="button" className={buttonClass ?? `quiet sm${danger ? " danger-text" : ""}`} onClick={open}>{label}</button>
      <dialog ref={dlg} aria-labelledby={`${id}-t`} onClick={(e) => { if (e.target === dlg.current) close(); }} onCancel={(e) => {
        if (dlg.current?.querySelector("[aria-busy='true']")) e.preventDefault();
      }}>
        <div className="dlg-body">
          <h2 id={`${id}-t`}>{title}</h2>
          {message && <p>{message}</p>}
          <div className="field">
            <label htmlFor={`${id}-r`}>{fieldLabel}{required && <span className="req" aria-hidden="true"> *</span>}</label>
            <textarea ref={text} id={`${id}-r`} name={name} rows={3} autoFocus maxLength={maxLength} required={required} placeholder={placeholder} />
          </div>
        </div>
        <ConfirmButtons confirmLabel={confirmLabel} danger={danger} onDone={close} onCancel={close} />
      </dialog>
    </>
  );
}

/**
 * Submit button that asks for confirmation in a dialog before the surrounding form posts.
 * `name`/`value` go on the confirming button, for forms whose buttons choose the action. `buttonClass` replaces the row style.
 */
export function ConfirmSubmit({
  label, title, message, confirmLabel, danger, name, value, buttonClass, ariaLabel,
}: {
  label: string; title: string; message: string; confirmLabel: string; danger?: boolean;
  name?: string; value?: string; buttonClass?: string; ariaLabel?: string;
}) {
  const dlg = useRef<HTMLDialogElement>(null);
  const id = useId();
  const close = () => dlg.current?.close();
  return (
    <>
      <button type="button" className={buttonClass ?? `quiet sm${danger ? " danger-text" : ""}`} aria-label={ariaLabel} onClick={() => dlg.current?.showModal()}>{label}</button>
      <dialog ref={dlg} aria-labelledby={`${id}-t`} onClick={(e) => { if (e.target === dlg.current) close(); }} onCancel={(e) => {
        // Escape must not dismiss a dialog while the action is running.
        if (dlg.current?.querySelector("[aria-busy='true']")) e.preventDefault();
      }}>
        <div className="dlg-body"><h2 id={`${id}-t`}>{title}</h2><p>{message}</p></div>
        <ConfirmButtons confirmLabel={confirmLabel} danger={danger} name={name} value={value} onDone={close} onCancel={close} />
      </dialog>
    </>
  );
}
