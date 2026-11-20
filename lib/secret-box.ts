import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Encrypts small secrets (the Google refresh token) before they go in the database. AES-256-GCM, random 12-byte nonce per value,
 * format `v1.<nonce>.<tag>.<ciphertext>` (base64url). The key comes from GOOGLE_TOKEN_KEY, or else NEXTAUTH_SECRET, so a database
 * backup on its own does not reveal the token. Changing that key makes stored tokens unreadable: the admin simply reconnects.
 */
export function secretKey(env: Record<string, string | undefined> = process.env): Buffer {
  const raw = (env.GOOGLE_TOKEN_KEY ?? "").trim() || (env.NEXTAUTH_SECRET ?? "").trim();
  if (!raw || raw === "change-me") throw new Error("Set GOOGLE_TOKEN_KEY (or a real NEXTAUTH_SECRET) before connecting Google");
  return createHash("sha256").update(`eakos-secret-box:${raw}`).digest();
}

export function seal(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), enc.toString("base64url")].join(".");
}

/** Returns null (never throws) when the value is damaged or the key changed. */
export function open(sealed: string, key: Buffer): string | null {
  try {
    const [v, iv, tag, enc] = sealed.split(".");
    if (v !== "v1" || !iv || !tag || !enc) return null;
    const d = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(enc, "base64url")), d.final()]).toString("utf8");
  } catch { return null; }
}
