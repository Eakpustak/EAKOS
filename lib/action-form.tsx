"use client";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { useFormState } from "react-dom";
import { AlertCircle } from "lucide-react";
import { INITIAL_FORM_STATE, type FormState } from "./form-state";

const Ctx = createContext<FormState>(INITIAL_FORM_STATE);
/** The current form's error state, for <Field> (empty outside an ActionForm). */
export const useFormError = () => useContext(Ctx);

/**
 * A <form> for a server action that returns FormState. The error appears next to its field (see <Field>), or at the top
 * when it concerns the whole form or no Field on the page shows it. Focus moves to the problem so keyboard and
 * screen-reader users land on it. What was typed stays in the form: nothing goes into the URL.
 */
export function ActionForm({ action, className, children }: {
  action: (prev: FormState, data: FormData) => Promise<FormState>; className?: string; children: React.ReactNode;
}) {
  const [state, formAction] = useFormState(action, INITIAL_FORM_STATE);
  const form = useRef<HTMLFormElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  // true when the error names a field but no <Field> rendered a message for it: show it at the top instead.
  const [orphan, setOrphan] = useState(false);

  useEffect(() => {
    if (!state.error) { setOrphan(false); return; }
    const f = form.current;
    const shown = state.field ? f?.querySelector(`[data-error-for="${CSS.escape(state.field)}"]`) : null;
    setOrphan(!!state.field && !shown);
    const input = shown && state.field ? f?.querySelector<HTMLElement>(`[name="${CSS.escape(state.field)}"]:not([type="hidden"]), [data-field="${CSS.escape(state.field)}"]`) : null;
    if (input) input.focus();
    else requestAnimationFrame(() => summary.current?.focus());
  }, [state]);

  const atTop = !!state.error && (!state.field || orphan);
  return (
    <form ref={form} action={formAction} className={className}>
      {atTop && (
        <div ref={summary} tabIndex={-1} className="alert err" role="alert">
          <AlertCircle className="ic" aria-hidden="true" /><span>{state.error}</span>
        </div>
      )}
      <Ctx.Provider value={state}>{children}</Ctx.Provider>
    </form>
  );
}
