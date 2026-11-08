"use client";
import { useFormStatus } from "react-dom";
import { Loader2 } from "lucide-react";
import type { ButtonHTMLAttributes } from "react";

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
  const { pending } = useFormStatus();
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
