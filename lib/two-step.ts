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
