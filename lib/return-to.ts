/**
 * UI/UX Phase 6: inline actions on lists (Home, /approvals, /handovers) post to the same server actions as the detail pages. After
 * the action, the person should land back on the list they were working through, not on the record.
 *
 * The posted `returnTo` is never used as a URL. It is only compared against this fixed list, and anything else falls back to the
 * record's own page, so a form cannot redirect anywhere the app did not choose (open-redirect safe).
 */
export const RETURN_PATHS = ["/", "/approvals", "/handovers"] as const;
export type ReturnPath = (typeof RETURN_PATHS)[number];

export function returnPath(formData: FormData, fallback: string): string {
  const v = String(formData.get("returnTo") ?? "");
  return (RETURN_PATHS as readonly string[]).includes(v) ? v : fallback;
}
