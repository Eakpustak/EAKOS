import type { FormState } from "./form-state";

/** Thrown inside a form action to stop it and show `message` (next to `field` when given). Server-only helper. */
export class FormFailure extends Error {
  constructor(message: string, readonly field: string | null = null) { super(message); }
}

/** Stop the action with a message for the person. Typed `never` so code after it is known to be unreachable. */
export function fail(message: string, field?: string | null): never {
  throw new FormFailure(message, field ?? null);
}

/**
 * Runs a form action body. A FormFailure becomes the state shown in the form; anything else (including the
 * NEXT_REDIRECT that `redirect()` throws on success) is re-thrown untouched.
 */
export async function runForm(body: () => Promise<void>): Promise<FormState> {
  try {
    await body();
    return { error: null, field: null };
  } catch (e) {
    if (e instanceof FormFailure) return { error: e.message, field: e.field };
    throw e;
  }
}

/** Field name of the first zod issue, so a validation message lands on the right input. */
export function issueField(issues: readonly { path: readonly PropertyKey[] }[]): string | null { // zod 4 paths may hold symbols; only string keys name a field
  const p = issues[0]?.path[0];
  return typeof p === "string" ? p : null;
}
