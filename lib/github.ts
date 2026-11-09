import { createHmac, timingSafeEqual } from "node:crypto";
import { findSecret, isTechHead, isTechMember } from "./assets";

/**
 * GitHub integration (V2 Phase 6, slice 1). Pure: signature check, payload parsing, repository input.
 *
 * GitHub stays the source of truth for code and releases (PHASES 6.2). EAKOS keeps a read-only MIRROR of what GitHub told it:
 * registered repositories, the releases published on them and recent push / deployment activity. It never writes to GitHub and
 * holds no GitHub credential: GitHub calls us (webhook signed with GITHUB_WEBHOOK_SECRET, HMAC-SHA256), we never call GitHub.
 * UNCONFIRMED by stakeholders:
 *  - Read: any member of Technology. Register, link to a project, switch on/off: the Technology head. Everyone else, including the
 *    Administrator role, sees nothing on the repository pages (RULES 2.3, 2.7). People who may open a project see its linked repositories'
 *    releases on the project page.
 *  - Events from a repository that is not registered, or is switched off, are ignored (nothing is created from a stranger's event).
 *  - Draft releases are never stored. Only the first line of a commit message is kept, never diffs or file names.
 *  - OAuth / GitHub App sign-in (to read repository metadata or private data on demand) is NOT built; the webhook supplies the metadata.
 */

export const canViewRepos = isTechMember;
export const canManageRepos = isTechHead;

export const MAX_BODY_BYTES = 1024 * 1024; // GitHub payloads (push with many commits) are far larger than Uptime Kuma's.
export const MIN_SECRET_LENGTH = 16;
export const MAX_NOTES = 1000;
export const MAX_SUMMARY = 200;

// ---- Authentication -------------------------------------------------------------------------------------

/**
 * `X-Hub-Signature-256: sha256=<hex>` over the RAW body. Constant-time. A missing or short configured secret never matches,
 * so a forgotten setting cannot open the endpoint.
 */
export function signatureValid(rawBody: string, header: string | null | undefined, secret: string | null | undefined): boolean {
  if (!secret || secret.length < MIN_SECRET_LENGTH || !header) return false;
  const m = /^sha256=([0-9a-f]{64})$/i.exec(header.trim());
  if (!m) return false;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest();
  const given = Buffer.from(m[1], "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// ---- Repository names -----------------------------------------------------------------------------------

const REPO = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})$/;
export const repoKey = (fullName: string) => fullName.toLowerCase();
export const repoUrl = (fullName: string) => `https://github.com/${fullName}`;

/** Accepts `owner/name`, `https://github.com/owner/name` (optionally `.git` or a trailing slash). Anything else is refused. */
export function parseRepoInput(raw: string): { ok: true; fullName: string; key: string } | { ok: false; error: string } {
  let t = raw.trim();
  if (!t) return { ok: false, error: "Enter the repository as owner/name, for example eakos/portal." };
  const url = /^https:\/\/github\.com\/([^/?#\s]+\/[^/?#\s]+?)(?:\.git)?\/?$/i.exec(t);
  if (url) t = url[1];
  const m = REPO.exec(t);
  if (!m || m[2] === "." || m[2] === ".." || m[2].endsWith(".git")) return { ok: false, error: "That is not a GitHub repository name. Use owner/name or a github.com link." };
  const fullName = `${m[1]}/${m[2]}`;
  return { ok: true, fullName, key: repoKey(fullName) };
}

/** Only a github.com address is kept. If GitHub sent anything else, build the address ourselves from the repository name. */
export function githubUrl(raw: unknown, fallback: string): string {
  if (typeof raw === "string") {
    try {
      const u = new URL(raw.trim());
      if (u.protocol === "https:" && u.hostname === "github.com" && !u.username && !u.password) {
        const out = `https://github.com${u.pathname}`;
        if (out.length <= 300 && !findSecret(out)) return out;
      }
    } catch { /* use the fallback */ }
  }
  return fallback;
}

// ---- Payloads -------------------------------------------------------------------------------------------

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f‪-‮⁦-⁩]/g;
const flat = (v: string) => v.replace(CONTROL, " ").replace(/\s+/g, " ").trim();
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const WITHHELD = "(withheld: it looked like a secret)";

/** Free text from GitHub: control characters removed, length capped, secrets never stored. Keeps line breaks when `multiline`. */
export function safeText(v: unknown, max: number, multiline = false): string | null {
  if (typeof v !== "string") return null;
  const t = (multiline ? v.replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ").replace(/[\u0000-\u0008\u000b-\u001f\u007f‪-‮⁦-⁩]/g, "").replace(/\n{3,}/g, "\n\n") : flat(v)).trim();
  if (!t) return null;
  if (findSecret(t)) return WITHHELD;
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}
const login = (v: unknown) => (typeof v === "string" && /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\[bot\])?$/.test(v) ? v : null);

export type RepoInfo = { fullName: string; key: string; description: string | null; defaultBranch: string | null; isPrivate: boolean; htmlUrl: string };
export type ReleaseData = {
  githubId: string; tag: string; name: string | null; notes: string | null; htmlUrl: string; prerelease: boolean; publishedAt: Date; authorLogin: string | null;
};
export type ActivityData = {
  kind: "PUSH" | "DEPLOYMENT"; ref: string | null; sha: string | null; summary: string | null; actorLogin: string | null;
  environment: string | null; state: string | null; occurredAt: Date; dedupeKey: string;
};
export type ParsedEvent =
  | { kind: "ping" }
  | { kind: "ignored"; reason: string }
  | { kind: "invalid"; error: string }
  | { kind: "release"; repo: RepoInfo; release: ReleaseData }
  | { kind: "activity"; repo: RepoInfo; activity: ActivityData };

function repoInfo(body: Record<string, unknown>): RepoInfo | null {
  const r = body.repository;
  if (!isObj(r)) return null;
  const p = parseRepoInput(str(r.full_name));
  if (!p.ok) return null;
  const branch = str(r.default_branch);
  return {
    fullName: p.fullName, key: p.key,
    description: safeText(r.description, 300),
    defaultBranch: /^[A-Za-z0-9._\/-]{1,100}$/.test(branch) ? branch : null,
    isPrivate: r.private === true,
    htmlUrl: githubUrl(r.html_url, repoUrl(p.fullName)),
  };
}

function when(v: unknown, now: Date): Date {
  const d = typeof v === "string" || typeof v === "number" ? new Date(typeof v === "number" ? v * 1000 : v) : null;
  if (!d || Number.isNaN(d.getTime())) return now;
  return d.getTime() > now.getTime() + 5 * 60_000 ? now : d; // a clock running ahead must not pin "latest"
}

const RELEASE_ACTIONS = new Set(["published", "released", "prereleased", "edited"]);

/** `event` is the X-GitHub-Event header; `body` the parsed JSON. Never throws on odd input. */
export function parseGithubEvent(event: string, body: unknown, now: Date = new Date()): ParsedEvent {
  if (event === "ping") return { kind: "ping" };
  if (!isObj(body)) return { kind: "invalid", error: "The body must be a JSON object." };
  if (event !== "release" && event !== "push" && event !== "deployment_status") return { kind: "ignored", reason: "event type not used" };
  const repo = repoInfo(body);
  if (!repo) return { kind: "invalid", error: "The repository is missing or its name is not valid." };

  if (event === "release") {
    if (!RELEASE_ACTIONS.has(str(body.action))) return { kind: "ignored", reason: "release action not used" };
    const r = body.release;
    if (!isObj(r)) return { kind: "invalid", error: "The release is missing." };
    if (r.draft === true) return { kind: "ignored", reason: "draft release" };
    const id = typeof r.id === "number" && Number.isInteger(r.id) && r.id > 0 ? String(r.id) : "";
    const tag = str(r.tag_name).trim();
    if (!id || !/^[A-Za-z0-9][A-Za-z0-9._\/+-]{0,99}$/.test(tag)) return { kind: "invalid", error: "The release id or tag is missing or not valid." };
    const name = safeText(r.name, 200);
    return {
      kind: "release", repo,
      release: {
        githubId: id, tag, name: name && name !== tag ? name : null, notes: safeText(r.body, MAX_NOTES, true),
        htmlUrl: githubUrl(r.html_url, `${repo.htmlUrl}/releases/tag/${encodeURIComponent(tag)}`),
        prerelease: r.prerelease === true, publishedAt: when(r.published_at ?? r.created_at, now),
        authorLogin: isObj(r.author) ? login(r.author.login) : null,
      },
    };
  }

  if (event === "push") {
    const ref = str(body.ref);
    const m = /^refs\/heads\/([A-Za-z0-9._\/-]{1,100})$/.exec(ref);
    if (!m) return { kind: "ignored", reason: "not a branch push" };
    if (body.deleted === true) return { kind: "ignored", reason: "branch deleted" };
    const after = str(body.after).toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(after) || /^0+$/.test(after)) return { kind: "invalid", error: "The commit id is missing or not valid." };
    const head = isObj(body.head_commit) ? body.head_commit : null;
    const pusher = isObj(body.pusher) ? login(body.pusher.name) : null;
    const sender = isObj(body.sender) ? login(body.sender.login) : null;
    const msg = head ? safeText(str(head.message).split("\n")[0], MAX_SUMMARY) : null;
    return {
      kind: "activity", repo,
      activity: { kind: "PUSH", ref: m[1], sha: after, summary: msg, actorLogin: sender ?? pusher, environment: null, state: null, occurredAt: when(head?.timestamp, now), dedupeKey: `push:${repo.key}:${after}` },
    };
  }

  // deployment_status
  const ds = body.deployment_status, dep = body.deployment;
  if (!isObj(ds) || !isObj(dep)) return { kind: "invalid", error: "The deployment or its status is missing." };
  const state = str(ds.state).toLowerCase();
  if (!["success", "failure", "error", "inactive", "in_progress", "queued", "pending"].includes(state)) return { kind: "ignored", reason: "deployment state not used" };
  const dsId = typeof ds.id === "number" && Number.isInteger(ds.id) && ds.id > 0 ? String(ds.id) : "";
  if (!dsId) return { kind: "invalid", error: "The deployment status id is missing." };
  const sha = str(dep.sha).toLowerCase();
  const env = safeText(str(ds.environment) || str(dep.environment), 60);
  const ref = str(dep.ref);
  return {
    kind: "activity", repo,
    activity: {
      kind: "DEPLOYMENT", ref: /^[A-Za-z0-9._\/-]{1,100}$/.test(ref) ? ref : null, sha: /^[0-9a-f]{40}$/.test(sha) ? sha : null,
      summary: safeText(ds.description, MAX_SUMMARY), actorLogin: isObj(ds.creator) ? login(ds.creator.login) : null,
      environment: env, state, occurredAt: when(ds.created_at, now), dedupeKey: `deploy:${repo.key}:${dsId}`,
    },
  };
}

export const shortSha = (sha: string | null) => (sha ? sha.slice(0, 7) : "");
export const DEPLOY_STATE_LABEL: Record<string, string> = { success: "Succeeded", failure: "Failed", error: "Errored", inactive: "Replaced", in_progress: "In progress", queued: "Queued", pending: "Pending" };
export const deployStateLabel = (s: string | null) => (s && Object.prototype.hasOwnProperty.call(DEPLOY_STATE_LABEL, s) ? DEPLOY_STATE_LABEL[s] : s ?? "");

// ---- Manage form ----------------------------------------------------------------------------------------

export function validateLink(i: { projectId: string; active: string }): { ok: true; projectId: string | null; active: boolean } | { ok: false; error: string } {
  const a = i.active.trim();
  if (a !== "yes" && a !== "no") return { ok: false, error: "Choose whether the repository is switched on." };
  const p = i.projectId.trim();
  if (p.length > 64) return { ok: false, error: "Choose a project from the list." };
  return { ok: true, projectId: p || null, active: a === "yes" };
}
