import { DEPT } from "./dept-rules";

/**
 * Who is told when an employee document is added or a release appears (PHASES V2 3.2). Pure: rows in, recipient ids and fixed
 * texts out. The actions and the GitHub ingest call these, so the rules live in one tested place.
 *
 * Titles are generic on purpose (RULES 3): no file name, document type, version, tag or repository name in the preview or the email.
 * A notification is not an acknowledgement and is not access: the page it links to still decides who may open it.
 *
 * UNCONFIRMED: Technology MEMBERS (not only heads) are told about releases, because they can already read /releases and
 * /repositories; the person who recorded the release is never told about their own action; pre-releases are announced like others.
 */

export const DOCUMENT_ADDED_TITLE = "A document was added for you";
export const DOCUMENT_VISIBLE_TITLE = "A document is now available to you";
export const RELEASE_DEPLOYED_TITLE = "A release was deployed";
export const GITHUB_RELEASE_TITLE = "A new release was published on GitHub";

/** Upper bound on one fan-out, so a mis-configured department cannot create thousands of rows in one request. */
export const MAX_RECIPIENTS = 200;

export const TECH_SLUG = DEPT.TECHNOLOGY;

type Visibility = string;

/**
 * An employee is told only if they can actually open the document afterwards. PRIVATE means HR head only, so telling the
 * person about it would show them a link that ends in "not available" and would reveal that the document exists.
 * Never told about a document they uploaded themselves (HR never uploads about themselves, so this is a second guard).
 */
export function documentUploadRecipient(d: { visibility: Visibility; subjectId: string; actorId: string }): string | null {
  if (d.visibility !== "EMPLOYEE" && d.visibility !== "ORGANIZATION") return null;
  if (d.subjectId === d.actorId) return null;
  return d.subjectId;
}

/** A visibility change tells the person only when it newly lets them in: PRIVATE -> EMPLOYEE/ORGANIZATION. Not on any other edit. */
export function documentVisibleRecipient(d: { from: Visibility; to: Visibility; subjectId: string; actorId: string }): string | null {
  if (d.from !== "PRIVATE") return null;
  return documentUploadRecipient({ visibility: d.to, subjectId: d.subjectId, actorId: d.actorId });
}

/**
 * People told about a release: active Technology members, each once, never the person who caused it, capped.
 * `members` comes from a query already limited to the Technology department; the slug check here is a second guard so a
 * wrong query cannot widen the audience.
 */
export function releaseRecipients(
  members: { userId: string; status?: string; departmentSlug?: string }[],
  actorId: string | null,
): string[] {
  const out = new Set<string>();
  for (const m of members) {
    if (m.departmentSlug !== undefined && m.departmentSlug !== TECH_SLUG) continue;
    if (m.status !== undefined && m.status !== "ACTIVE") continue;
    if (actorId && m.userId === actorId) continue;
    out.add(m.userId);
    if (out.size >= MAX_RECIPIENTS) break;
  }
  return [...out];
}

/** A GitHub release is "new" only when no row existed for that GitHub release id. A re-delivery or an edit of the notes is not. */
export function isNewGithubRelease(existing: { id: string } | null): boolean {
  return existing === null;
}
