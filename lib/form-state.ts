/**
 * Result of a form server action used with <ActionForm> (useActionState). No imports on purpose: this file is shared by
 * server actions and client components.
 *
 * - `error`: what went wrong, in words the person can act on.
 * - `field`: the `name` of the input it belongs to, so the message is shown next to that field (null = whole form).
 *
 * Success never returns: the action redirects to the new record. Typed values are NOT echoed back or put in the URL;
 * the browser keeps them in the form, because a failed submit does not reset it.
 */
export type FormState = { error: string | null; field: string | null };
export const INITIAL_FORM_STATE: FormState = { error: null, field: null };
