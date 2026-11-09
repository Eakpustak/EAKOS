import { db } from "./db";
import type { ParsedEvent } from "./github";
import { GITHUB_RELEASE_TITLE, TECH_SLUG, isNewGithubRelease, releaseRecipients } from "./new-item-notifications";

export type GithubIngestResult = { status: "ignored" | "stored" | "duplicate"; reason?: string };
type Storable = Extract<ParsedEvent, { kind: "release" | "activity" }>;

const isUnique = (e: unknown) => typeof e === "object" && !!e && "code" in e && (e as { code: unknown }).code === "P2002";

/**
 * Apply one verified GitHub event. Only registered, switched-on repositories are touched: an event for any other repository is
 * ignored and creates nothing. Repeats are harmless (releases are upserted on GitHub's release id; activity has a unique key).
 */
export async function ingestGithub(p: Storable): Promise<GithubIngestResult> {
  try {
    return await db.$transaction(async (tx) => {
      const repo = await tx.githubRepo.findUnique({ where: { fullNameKey: p.repo.key }, select: { id: true, active: true } });
      if (!repo) return { status: "ignored", reason: "repository not registered" };
      if (!repo.active) return { status: "ignored", reason: "repository switched off" };
      if (p.kind === "activity") {
        const seen = await tx.githubActivity.findUnique({ where: { dedupeKey: p.activity.dedupeKey }, select: { id: true } });
        if (seen) return { status: "duplicate" };
        await tx.githubActivity.create({ data: { repoId: repo.id, ...p.activity } });
      } else {
        const r = p.release;
        const data = { tag: r.tag, name: r.name, notes: r.notes, htmlUrl: r.htmlUrl, prerelease: r.prerelease, publishedAt: r.publishedAt, authorLogin: r.authorLogin };
        const before = await tx.githubRelease.findUnique({ where: { repoId_githubId: { repoId: repo.id, githubId: r.githubId } }, select: { id: true } });
        await tx.githubRelease.upsert({ where: { repoId_githubId: { repoId: repo.id, githubId: r.githubId } }, create: { repoId: repo.id, githubId: r.githubId, ...data }, update: data });
        // Told once, when the release first appears. A re-delivery or an edit of the notes finds the row and stays silent. Two
        // deliveries racing each other: the second hits the unique key, the transaction rolls back (nothing is sent twice).
        if (isNewGithubRelease(before)) {
          const members = await tx.departmentMembership.findMany({
            where: { department: { slug: TECH_SLUG }, user: { status: "ACTIVE" } },
            select: { userId: true, user: { select: { status: true } }, department: { select: { slug: true } } },
            take: 500,
          });
          const to = releaseRecipients(members.map((m) => ({ userId: m.userId, status: m.user.status, departmentSlug: m.department.slug })), null);
          if (to.length) await tx.notification.createMany({ data: to.map((userId) => ({ userId, type: "release.github", title: GITHUB_RELEASE_TITLE, githubRepoId: repo.id })) });
        }
      }
      // Keep the mirror's description and branch fresh from what GitHub sent; the name and address stay as registered.
      await tx.githubRepo.update({ where: { id: repo.id }, data: { lastEventAt: new Date(), description: p.repo.description, defaultBranch: p.repo.defaultBranch, isPrivate: p.repo.isPrivate } });
      return { status: "stored" };
    });
  } catch (e) {
    // Two deliveries of the same push racing each other: the loser hits the unique key. That is a duplicate, not a failure.
    if (isUnique(e)) return { status: "duplicate" };
    throw e;
  }
}
