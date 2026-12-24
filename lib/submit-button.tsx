"use client";
import { useFormStatus } from "react-dom";
import { Loader2 } from "lucide-react";
import { createContext, useContext, type ButtonHTMLAttributes } from "react";

/**
 * Pending state for forms that dispatch their action by hand (ActionForm, ImportForm). React 19 resets a form after a
 * `<form action>` submission, which would wipe what was typed when the server answers with an error; dispatching from
 * onSubmit avoids the reset, but then useFormStatus never sees the submission, so those forms provide it here.
 */
export const FormPendingContext = createContext(false);

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> & {
  /** Text shown while the surrounding form is submitting. Defaults to the normal label. */
  pendingLabel?: string;
};

/**
 * Submit button for any `<form action={serverAction}>`.
 * While that form is submitting it is disabled (so a double-click cannot post twice),
 * shows a spinner, and tells assistive technology it is busy.
 * `aria-disabled` is not used on purpose: a truly disabled button cannot be activated at all.
 */
export function SubmitButton({ children, pendingLabel, disabled, className, ...rest }: Props) {
  const status = useFormStatus();
  const manual = useContext(FormPendingContext); // always called: hooks never sit behind a condition
  const pending = status.pending || manual;
  return (
    <button
      {...rest}
      type="submit"
      className={className}
      disabled={disabled || pending}
      aria-busy={pending || undefined}
      data-pending={pending || undefined}
    >
      {pending && <Loader2 className="ic spin" aria-hidden="true" />}
      {pending && pendingLabel ? pendingLabel : children}
    </button>
  );
}
