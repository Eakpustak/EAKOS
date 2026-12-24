/** What a sealed `totpPendingEnc` holds: a secret waiting to be confirmed, or recovery codes waiting to be shown once. Pure. */
export type Pending = { secret?: string; codes?: string[] };

export function parsePending(raw: string | null): Pending | null {
  if (!raw) return null;
  try {
    const j = JSON.parse(raw) as unknown;
    if (!j || typeof j !== "object") return null;
    const o = j as Record<string, unknown>;
    const secret = typeof o.secret === "string" && /^[A-Z2-7]{16,64}$/.test(o.secret) ? o.secret : undefined;
    const codes = Array.isArray(o.codes) && o.codes.every((c) => typeof c === "string") ? (o.codes as string[]).slice(0, 20) : undefined;
    return secret || codes ? { secret, codes } : null;
  } catch { return null; }
}

/**
 * Who has to use two-step sign-in (company decision, 2026-12-24: administrators first, then department heads). TWO_STEP_REQUIRED on the
 * server is `off`, `admins` or `heads` (administrators and heads); anything else counts as `off`, so a typing mistake locks nobody out.
 * Someone it covers who has not set it up can open Account settings and nothing else until they do.
 */
export type TwoStepLevel = "off" | "admins" | "heads";
export function twoStepLevel(env: Record<string, string | undefined> = process.env): TwoStepLevel {
  const v = (env.TWO_STEP_REQUIRED ?? "").trim().toLowerCase();
  return v === "admins" || v === "heads" ? v : "off";
}
type Person = { systemRole: string; memberships: { type: string }[] };
export const twoStepRequired = (u: Person, level: TwoStepLevel = twoStepLevel()): boolean =>
  level !== "off" && (u.systemRole === "ADMIN" || (level === "heads" && u.memberships.some((m) => m.type === "HEAD")));
export const mustSetUpTwoStep = (u: Person & { totpEnabledAt: Date | null }, level?: TwoStepLevel): boolean => !u.totpEnabledAt && twoStepRequired(u, level);
