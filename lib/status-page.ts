import { safeHttpUrl } from "./app-links";

/**
 * The Service status page shows the company's Uptime Kuma status page inside the Workspace, for everyone who is signed in.
 * Pure: no DB, no session. The address is stored by the Administrator in AppSetting (key below); KUMA_STATUS_PAGE_URL is the fallback.
 *
 * Monitoring itself stays in Uptime Kuma. A DOWN alert Kuma sends to /api/monitoring/kuma still opens an incident automatically,
 * and people work it on the Incidents page. There is no second monitors list inside the Workspace any more.
 */
export const STATUS_URL_KEY = "status_page_url";

/** Empty input clears the setting (returns ""). Otherwise a clean http(s) address, or null when it is not acceptable. */
export function validateStatusUrl(raw: string): string | "" | null {
  const s = raw.trim();
  if (s === "") return "";
  return safeHttpUrl(s);
}

/** Saved setting wins; the environment value is only a fallback. Returns a safe address or null. */
export function resolveStatusUrl(saved: string | null | undefined, env: string | undefined): string | null {
  return (saved ? safeHttpUrl(saved) : null) ?? (env ? safeHttpUrl(env) : null);
}

/** A browser refuses to show an http:// page inside an https:// page. `proto` is the protocol this Workspace is served over. */
export function isMixedContent(proto: string | null | undefined, url: string): boolean {
  return (proto ?? "").split(",")[0].trim().toLowerCase() === "https" && /^http:\/\//i.test(url);
}
