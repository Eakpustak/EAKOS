"use client";
import { Children, cloneElement, isValidElement, type ReactElement } from "react";
import { AlertCircle } from "lucide-react";
import { useFormError } from "./action-form";

type InputProps = { id?: string; name?: string; "aria-describedby"?: string; "aria-invalid"?: boolean | "true" | "false" };

/**
 * Label + control + hint + error. The control (a single <input>/<select>/<textarea> whose id is `id`) is given
 * aria-describedby (hint and error) and aria-invalid, so screen readers read both when it gets focus.
 * The error comes from `error`, or from the surrounding <ActionForm> when its failing field is this control's `name`.
 */
export function Field({
  id, label, required, hint, error, children,
}: { id: string; label: string; required?: boolean; hint?: string; error?: string | null; children: React.ReactNode }) {
  const form = useFormError();
  const only = Children.count(children) === 1 && isValidElement(children) ? (children as ReactElement<InputProps>) : null;
  const control = only && only.props.id === id ? only : null;
  const name = control?.props.name ?? id;
  const message = error ?? (form.error && form.field === name ? form.error : null);
  const hintId = hint ? `${id}-hint` : null;
  const errId = message ? `${id}-err` : null;
  const describedBy = [control?.props["aria-describedby"], hintId, errId].filter(Boolean).join(" ") || undefined;
  const body = control ? cloneElement(control, { "aria-describedby": describedBy, "aria-invalid": message ? true : control.props["aria-invalid"] }) : children;
  return (
    <div className={`field${message ? " has-error" : ""}`}>
      <label htmlFor={id}>{label}{required && <span className="req" aria-hidden="true"> *</span>}</label>
      {body}
      {hint && <span className="hint" id={hintId!}>{hint}</span>}
      {message && <p className="field-error" id={errId!} data-error-for={name}><AlertCircle className="ic" aria-hidden="true" />{message}</p>}
    </div>
  );
}
