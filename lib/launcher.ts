/**
 * Application launcher (V2 Phase 7, slice 1). Pure: who may open an application, input validation, search and filtering, messages.
 *
 * The launcher decides who is SHOWN a link and records who used it. It does not sign anyone in to the application, holds no
 * application credential and distributes no shared password (PHASES 7.4): the application's own sign-in always applies.
 * UNCONFIRMED by stakeholders:
 *  - Registry, access rules and history: the Administrator role only. The Administrator role does NOT see an application on the
 *    launcher unless it is granted to them like anyone else (RULES 2.7).
 *  - "Assigned roles" are expressed as department rules: everyone in a department, or only that department's heads. Individual
 *    employees are named one by one. An application can instead be open to every signed-in employee.
 *  - An application with no rule and not open to everyone is visible to nobody (deny by default). A disabled application is
 *    visible to nobody and cannot be opened, whatever its rules say.
 *  - SSO is NOT built: EAKOS has no identity provider role. Every application opens by direct link and signs people in itself.
 *  - Availability is the latest state of an optionally linked Uptime Kuma monitor. EAKOS never calls the application itself.
 *  - Addresses are http(s) only and may not carry a password, a query string or a fragment, so a token cannot be stored in one.
 */

export const MIN_NAME = 2;
export const MAX_NAME = 60;
export const MAX_URL = 300;
export const MAX_DESCRIPTION = 200;
export const MIN_CATEGORY = 2;
export const MAX_CATEGORY = 40;
export const DEFAULT_CATEGORY = "General";
/** Cap so the launcher can load the whole registry in one query and filter it in one place. */
export const MAX_APPS = 200;
export const MAX_GRANTS_PER_APP = 200;

/** Fixed icon list: the stored value is a key, never markup. The component map lives in launcher-ui.tsx. */
export const APP_ICONS = [
  "globe", "git-branch", "activity", "key-round", "search", "layout-dashboard", "briefcase", "mail",
  "file-text", "server", "database", "bar-chart", "calendar", "message-square", "shield", "wrench",
] as const;
export type AppIconKey = (typeof APP_ICONS)[number];
export const DEFAULT_ICON: AppIconKey = "globe";
export const isIconKey = (v: string): v is AppIconKey => (APP_ICONS as readonly string[]).includes(v);

export const GRANT_KINDS = ["DEPARTMENT", "HEAD", "USER"] as const;
export type GrantKind = (typeof GRANT_KINDS)[number];

// ---- Who may do what ----------------------------------------------------------------------------------------

type Admin = { systemRole: string };
export const canManageLauncher = (u: Admin) => u.systemRole === "ADMIN";

export type Viewer = { id: string; memberships: { departmentId: string; type: string }[] };
export type Grant = { kind: string; departmentId: string | null; userId: string | null };
export type AppAccess = { status: string; everyone: boolean; grants: Grant[] };

/** One rule against one person. A rule with a missing target never matches anyone. */
export function grantMatches(user: Viewer, g: Grant): boolean {
  if (g.kind === "USER") return !!g.userId && g.userId === user.id;
  if (g.kind === "DEPARTMENT") return !!g.departmentId && user.memberships.some((m) => m.departmentId === g.departmentId);
  if (g.kind === "HEAD") return !!g.departmentId && user.memberships.some((m) => m.departmentId === g.departmentId && m.type === "HEAD");
  return false; // unknown kind: deny
}

/** Is this person entitled to the application by its rules? (Ignores the on/off switch.) */
export const entitled = (user: Viewer, app: AppAccess) => app.everyone || app.grants.some((g) => grantMatches(user, g));

/** May this person see and open it right now? */
export const canOpen = (user: Viewer, app: AppAccess) => app.status === "ENABLED" && entitled(user, app);

/** The one place that decides what the launcher shows. The page and the launch route both go through canOpen. */
export const visibleApps = <T extends AppAccess>(user: Viewer, apps: T[]): T[] => apps.filter((a) => canOpen(user, a));

export type LaunchReason = "not_found" | "no_access" | "disabled" | "bad_address";
export type LaunchDecision = { ok: true; url: string } | { ok: false; reason: LaunchReason; message: string };

export function denialMessage(reason: LaunchReason, name?: string): string {
  const n = name ? `“${name}”` : "That application";
  if (reason === "not_found") return "That application is not on the launcher. It may have been removed.";
  if (reason === "disabled") return `${n} is turned off by an administrator at the moment. Ask an administrator if you need it.`;
  if (reason === "bad_address") return `${n} has an address that cannot be opened safely. Ask an administrator to correct it.`;
  return `You do not have access to ${n}. Ask an administrator to give you access.`;
}

/**
 * Decide a launch. Entitlement is checked BEFORE the on/off switch so that a person without access is never told whether an
 * application they cannot use is on or off. The stored address is checked again before anyone is redirected to it.
 */
export function launchDecision(user: Viewer, app: (AppAccess & { name: string; url: string }) | null): LaunchDecision {
  if (!app) return { ok: false, reason: "not_found", message: denialMessage("not_found") };
  if (!entitled(user, app)) return { ok: false, reason: "no_access", message: denialMessage("no_access", app.name) };
  if (app.status !== "ENABLED") return { ok: false, reason: "disabled", message: denialMessage("disabled", app.name) };
  const u = validateUrl(app.url);
  if (!u.ok) return { ok: false, reason: "bad_address", message: denialMessage("bad_address", app.name) };
  return { ok: true, url: u.url };
}

// ---- Text cleaning -------------------------------------------------------------------------------------------

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
const clean = (raw: string) => raw.normalize("NFKC").replace(/\s+/g, " ").trim();
/** Same normalisation as the DB unique key. */
export const nameKey = (name: string) => clean(name).toLowerCase();
const hasControl = (raw: string) => CONTROL.test(raw.replace(/[\t\n\r]/g, " "));

export type Ok<T> = { ok: true } & T;
export type Err = { ok: false; error: string };

export function validateUrl(raw: string): Ok<{ url: string }> | Err {
  const t = raw.trim();
  if (!t) return { ok: false, error: "Enter the application’s address, for example https://vault.example.com." };
  if (t.length > MAX_URL) return { ok: false, error: `The address is too long (max ${MAX_URL} characters).` };
  if (/\s/.test(t) || hasControl(t)) return { ok: false, error: "The address cannot contain spaces." };
  // The host must follow "//" directly: the URL parser would silently accept "https:///host" and read it as "https://host".
  if (!/^https?:\/\/[^/\\]/i.test(t)) return { ok: false, error: "The address must start with https:// or http:// followed by the host name." };
  let u: URL;
  try { u = new URL(t); } catch { return { ok: false, error: "That is not a valid address." }; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { ok: false, error: "The address must start with https:// or http://." };
  if (!u.hostname) return { ok: false, error: "The address needs a host name." };
  if (u.username || u.password) return { ok: false, error: "Remove the user name and password from the address. The launcher never stores credentials." };
  if (t.includes("@")) return { ok: false, error: "The address cannot contain “@”." };
  if (t.includes("?") || t.includes("#")) return { ok: false, error: "Use the plain address of the application. Remove everything after “?” or “#”: a token or password must never be stored in an address." };
  if (u.href.length > MAX_URL) return { ok: false, error: `The address is too long (max ${MAX_URL} characters).` };
  return { ok: true, url: u.href };
}

export const isInsecureUrl = (url: string) => /^http:\/\//i.test(url);

export type AppInput = { name: string; url: string; description: string; icon: string; category: string; audience: string };
export type AppOk = Ok<{ name: string; nameKey: string; url: string; description: string | null; icon: AppIconKey; category: string; everyone: boolean }>;

/** `audience`: "everyone" opens it to every signed-in employee, "listed" only to the people matched by its rules. */
export function validateApp(i: AppInput): AppOk | Err {
  const name = clean(i.name);
  if (hasControl(i.name)) return { ok: false, error: "The name contains characters that are not allowed." };
  if (name.length < MIN_NAME) return { ok: false, error: `The name needs at least ${MIN_NAME} characters.` };
  if (name.length > MAX_NAME) return { ok: false, error: `The name is too long (max ${MAX_NAME}).` };
  const u = validateUrl(i.url);
  if (!u.ok) return u;
  const description = clean(i.description);
  if (hasControl(i.description)) return { ok: false, error: "The description contains characters that are not allowed." };
  if (description.length > MAX_DESCRIPTION) return { ok: false, error: `The description is too long (max ${MAX_DESCRIPTION}).` };
  const icon = i.icon.trim() || DEFAULT_ICON;
  if (!isIconKey(icon)) return { ok: false, error: "Choose an icon from the list." };
  const category = clean(i.category) || DEFAULT_CATEGORY;
  if (hasControl(i.category)) return { ok: false, error: "The category contains characters that are not allowed." };
  if (category.length < MIN_CATEGORY) return { ok: false, error: `The category needs at least ${MIN_CATEGORY} characters.` };
  if (category.length > MAX_CATEGORY) return { ok: false, error: `The category is too long (max ${MAX_CATEGORY}).` };
  if (i.audience !== "everyone" && i.audience !== "listed") return { ok: false, error: "Choose who can open the application." };
  return { ok: true, name, nameKey: nameKey(name), url: u.url, description: description || null, icon, category, everyone: i.audience === "everyone" };
}

/** Reuse the spelling of a category that already exists (case-insensitively), so “engineering” does not split off “Engineering”. */
export function canonicalCategory(category: string, existing: string[]): string {
  const key = category.toLowerCase();
  return existing.find((e) => e.toLowerCase() === key) ?? category;
}

// ---- Access rules (grants) -----------------------------------------------------------------------------------

export type GrantInput = { kind: string; departmentId: string; userId: string };
export type GrantOk = Ok<{ kind: GrantKind; departmentId: string | null; userId: string | null }>;
export function validateGrant(i: GrantInput): GrantOk | Err {
  const kind = i.kind as GrantKind;
  if (!GRANT_KINDS.includes(kind)) return { ok: false, error: "Choose who the rule is for." };
  const departmentId = i.departmentId.trim();
  const userId = i.userId.trim();
  if (kind === "USER") {
    if (!userId) return { ok: false, error: "Choose the person." };
    return { ok: true, kind, departmentId: null, userId };
  }
  if (!departmentId) return { ok: false, error: "Choose the department." };
  return { ok: true, kind, departmentId, userId: null };
}

export function grantLabel(g: { kind: string; department?: { name: string } | null; user?: { displayName: string } | null }): string {
  if (g.kind === "USER") return g.user?.displayName ?? "Unknown person";
  if (g.kind === "HEAD") return `Heads of ${g.department?.name ?? "unknown department"}`;
  return `Everyone in ${g.department?.name ?? "unknown department"}`;
}

/** One line for the admin list: who can open it. */
export function audienceSummary(app: { everyone: boolean; grants: Grant[] }): string {
  if (app.everyone) return "Every employee";
  const n = app.grants.length;
  return n === 0 ? "Nobody yet" : `${n} ${n === 1 ? "rule" : "rules"}`;
}

// ---- Dashboard search and filter -----------------------------------------------------------------------------

const fold = (s: string) => s.normalize("NFKC").toLowerCase();

export function filterApps<T extends { name: string; description: string | null; category: string }>(apps: T[], f: { q?: string; category?: string }): T[] {
  const words = fold(clean(f.q ?? "")).split(" ").filter(Boolean);
  const cat = f.category ? fold(f.category) : "";
  return apps.filter((a) => {
    if (cat && fold(a.category) !== cat) return false;
    const hay = fold(`${a.name} ${a.description ?? ""} ${a.category}`);
    return words.every((w) => hay.includes(w));
  });
}

/** Categories present in the given applications, alphabetical, one spelling each. */
export function categoriesOf(apps: { category: string }[]): string[] {
  const seen = new Map<string, string>();
  for (const a of apps) if (!seen.has(fold(a.category))) seen.set(fold(a.category), a.category);
  return [...seen.values()].sort((x, y) => x.localeCompare(y));
}

// ---- Availability ---------------------------------------------------------------------------------------------

export type Availability = { key: "up" | "down" | "maintenance" | "unknown" | "none"; label: string };
/** From the linked monitor's latest state. No monitor: "Not monitored" (never shown as a fault). */
export function availability(monitor: { status: string } | null | undefined): Availability {
  if (!monitor) return { key: "none", label: "Not monitored" };
  if (monitor.status === "UP") return { key: "up", label: "Available" };
  if (monitor.status === "DOWN") return { key: "down", label: "Unavailable" };
  if (monitor.status === "MAINTENANCE") return { key: "maintenance", label: "Maintenance" };
  return { key: "unknown", label: "Status unknown" };
}

// ---- History labels -------------------------------------------------------------------------------------------

export const outcomeLabel = (outcome: string, reason: string | null): string =>
  outcome === "OPENED" ? "Opened" : reason === "disabled" ? "Refused: turned off" : reason === "bad_address" ? "Refused: bad address" : "Refused: no access";
