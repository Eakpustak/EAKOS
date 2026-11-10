-- Product decision: no GitHub integration, no application launcher / SSO. External applications are plain links in the Company Hub.
-- Destructive by intent: these tables only held mirrored GitHub data and launcher configuration/history, none of it business records.
-- Take a backup first (scripts/backup.sh) if the launcher access history must be kept.

-- Notification rows that pointed at a repository keep existing; only the dead reference goes.
ALTER TABLE "Notification" DROP CONSTRAINT IF EXISTS "Notification_new_items_single_ref";
ALTER TABLE "Notification" DROP CONSTRAINT IF EXISTS "Notification_githubRepoId_fkey";
ALTER TABLE "Notification" DROP COLUMN IF EXISTS "githubRepoId";
-- A notification points at one thing at most (document OR release).
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_new_items_single_ref" CHECK (
  ("documentId" IS NOT NULL)::int + ("releaseId" IS NOT NULL)::int <= 1
);
-- Stored notifications that only described a GitHub release have nothing left to open.
DELETE FROM "Notification" WHERE "type" = 'release.github';

DROP TABLE IF EXISTS "GithubActivity";
DROP TABLE IF EXISTS "GithubRelease";
DROP TABLE IF EXISTS "GithubRepo";
DROP TYPE IF EXISTS "GithubActivityKind";

DROP TABLE IF EXISTS "LauncherEvent";
DROP TABLE IF EXISTS "LauncherGrant";
DROP TABLE IF EXISTS "LauncherApp";
DROP TYPE IF EXISTS "LauncherOutcome";
DROP TYPE IF EXISTS "LauncherGrantKind";
DROP TYPE IF EXISTS "LauncherAppStatus";
