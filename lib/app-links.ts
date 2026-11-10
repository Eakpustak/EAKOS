/**
 * Applications page: the internal tools the company uses (the CRM, the git server, the wiki, the monitoring dashboard...), as plain links that
 * EVERY signed-in person can see and open. Pure: no DB, no session.
 *
 * EAKOS is not a single-sign-on provider: a link opens the application in a new tab and that application asks for its own sign-in.
 * Only the Administrator adds, edits and deletes entries (permission "admin.apps.manage"). Never put a password, token or a link that contains one into an entry:
 * addresses with a user name, a password, spaces or control characters are refused.
 */

export const MAX_APPS = 200;
export const MAX_NAME = 60;
export const MAX_CATEGORY = 40;
export const MAX_DESCRIPTION = 200;
export const MAX_URL = 300;
export const SUGGESTED_CATEGORIES = ["Work", "Technology", "Sales", "Finance", "HR", "Other"] as const;

// eslint-disable-next-line no-control-regex
const BAD_CHARS = /[\u0000-\u001f\u007f‪-‮⁦-⁩]/;

/** An http(s) address with a host, no user name or password, no spaces, no control characters. Returns the cleaned address or null. */
export function safeHttpUrl(raw: string): string | null {
  const s = raw.trim();
  if (!s || s.length > MAX_URL || BAD_CHARS.test(s) || /\s/.test(s) || s.includes("@")) return null;
  if (!/^https?:\/\/[^/?#]+/i.test(s)) return null;
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username || u.password || !u.hostname) return null;
  return s;
}

export type AppLinkInput = { name: string; url: string; description: string; category: string };
export type AppLinkValid = { ok: true; name: string; nameKey: string; url: string; description: string | null; category: string } | { ok: false; error: string };

export function validateAppLink(raw: AppLinkInput): AppLinkValid {
  const name = raw.name.replace(/\s+/g, " ").trim();
  const category = raw.category.replace(/\s+/g, " ").trim();
  const description = raw.description.replace(/\r\n/g, "\n").trim();
  if (name.length < 2 || name.length > MAX_NAME) return { ok: false, error: `Name must be 2 to ${MAX_NAME} characters.` };
  if (category.length < 2 || category.length > MAX_CATEGORY) return { ok: false, error: `Category must be 2 to ${MAX_CATEGORY} characters.` };
  if (description.length > MAX_DESCRIPTION) return { ok: false, error: `The description is too long (max ${MAX_DESCRIPTION} characters).` };
  if (BAD_CHARS.test(name) || BAD_CHARS.test(category) || BAD_CHARS.test(description.replace(/\n/g, " "))) return { ok: false, error: "The text contains characters that are not allowed." };
  const url = safeHttpUrl(raw.url);
  if (!url) return { ok: false, error: "Enter a full web address starting with http:// or https://, with no spaces and no user name or password in it." };
  return { ok: true, name, nameKey: name.toLowerCase(), url, description: description || null, category };
}

export type AppRow = { id: string; name: string; url: string; description: string | null; category: string };

/** Search by name, description or category; the category filter is exact. Case-insensitive. */
export function filterApps<T extends AppRow>(rows: T[], q: string, category: string): T[] {
  const needle = q.trim().toLowerCase();
  return rows.filter((a) => (!category || a.category === category) && (!needle || `${a.name} ${a.description ?? ""} ${a.category}`.toLowerCase().includes(needle)));
}

/** Group by category (A to Z), entries A to Z inside each. */
export function groupByCategory<T extends AppRow>(rows: T[]): { category: string; items: T[] }[] {
  const map = new Map<string, T[]>();
  for (const r of rows) map.set(r.category, [...(map.get(r.category) ?? []), r]);
  return [...map.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([category, items]) => ({ category, items: [...items].sort((a, b) => a.name.localeCompare(b.name)) }));
}

/** Host shown on a card, so people can tell look-alikes apart. */
export function displayHost(url: string): string {
  try { return new URL(url).host; } catch { return ""; }
}
