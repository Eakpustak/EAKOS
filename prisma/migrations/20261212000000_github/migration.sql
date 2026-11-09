-- V2 Phase 6 slice 1: read-only GitHub mirror (registered repositories, published releases, push / deployment activity).
-- GitHub stays the source of truth. Constraints mirror the app rules; they are also the last line of defence against odd webhook input.

CREATE TYPE "GithubActivityKind" AS ENUM ('PUSH', 'DEPLOYMENT');

CREATE TABLE "GithubRepo" (
  "id" TEXT NOT NULL, "fullName" TEXT NOT NULL, "fullNameKey" TEXT NOT NULL, "htmlUrl" TEXT NOT NULL,
  "description" TEXT, "defaultBranch" TEXT, "isPrivate" BOOLEAN NOT NULL DEFAULT false, "active" BOOLEAN NOT NULL DEFAULT true,
  "projectId" TEXT, "registeredById" TEXT NOT NULL, "lastEventAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GithubRepo_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "GithubRepo_fullName_shape" CHECK ("fullName" ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$'),
  CONSTRAINT "GithubRepo_key_matches" CHECK ("fullNameKey" = lower("fullName")),
  CONSTRAINT "GithubRepo_url_github" CHECK ("htmlUrl" LIKE 'https://github.com/%' AND char_length("htmlUrl") <= 300),
  CONSTRAINT "GithubRepo_description_len" CHECK ("description" IS NULL OR char_length("description") <= 300),
  CONSTRAINT "GithubRepo_branch_len" CHECK ("defaultBranch" IS NULL OR char_length("defaultBranch") <= 100)
);

CREATE TABLE "GithubRelease" (
  "id" TEXT NOT NULL, "repoId" TEXT NOT NULL, "githubId" TEXT NOT NULL, "tag" TEXT NOT NULL, "name" TEXT, "notes" TEXT,
  "htmlUrl" TEXT NOT NULL, "prerelease" BOOLEAN NOT NULL DEFAULT false, "publishedAt" TIMESTAMP(3) NOT NULL, "authorLogin" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GithubRelease_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "GithubRelease_githubId_shape" CHECK ("githubId" ~ '^[0-9]{1,20}$'),
  CONSTRAINT "GithubRelease_tag_shape" CHECK ("tag" ~ '^[A-Za-z0-9][A-Za-z0-9._/+-]{0,99}$'),
  CONSTRAINT "GithubRelease_name_len" CHECK ("name" IS NULL OR char_length("name") <= 200),
  CONSTRAINT "GithubRelease_notes_len" CHECK ("notes" IS NULL OR char_length("notes") <= 1000),
  CONSTRAINT "GithubRelease_url_github" CHECK ("htmlUrl" LIKE 'https://github.com/%' AND char_length("htmlUrl") <= 300)
);

CREATE TABLE "GithubActivity" (
  "id" TEXT NOT NULL, "repoId" TEXT NOT NULL, "kind" "GithubActivityKind" NOT NULL, "ref" TEXT, "sha" TEXT, "summary" TEXT,
  "actorLogin" TEXT, "environment" TEXT, "state" TEXT, "occurredAt" TIMESTAMP(3) NOT NULL, "dedupeKey" TEXT NOT NULL,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GithubActivity_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "GithubActivity_sha_shape" CHECK ("sha" IS NULL OR "sha" ~ '^[0-9a-f]{40}$'),
  CONSTRAINT "GithubActivity_summary_len" CHECK ("summary" IS NULL OR char_length("summary") <= 200),
  CONSTRAINT "GithubActivity_ref_len" CHECK ("ref" IS NULL OR char_length("ref") <= 100),
  CONSTRAINT "GithubActivity_env_len" CHECK ("environment" IS NULL OR char_length("environment") <= 60),
  CONSTRAINT "GithubActivity_deploy_state" CHECK ("kind" = 'PUSH' OR "state" IN ('success', 'failure', 'error', 'inactive', 'in_progress', 'queued', 'pending'))
);

CREATE UNIQUE INDEX "GithubRepo_fullNameKey_key" ON "GithubRepo"("fullNameKey");
CREATE INDEX "GithubRepo_projectId_idx" ON "GithubRepo"("projectId");
CREATE UNIQUE INDEX "GithubRelease_repoId_githubId_key" ON "GithubRelease"("repoId", "githubId");
CREATE INDEX "GithubRelease_repoId_publishedAt_idx" ON "GithubRelease"("repoId", "publishedAt");
CREATE UNIQUE INDEX "GithubActivity_dedupeKey_key" ON "GithubActivity"("dedupeKey");
CREATE INDEX "GithubActivity_repoId_occurredAt_idx" ON "GithubActivity"("repoId", "occurredAt");

ALTER TABLE "GithubRepo" ADD CONSTRAINT "GithubRepo_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "GithubRepo" ADD CONSTRAINT "GithubRepo_registeredById_fkey" FOREIGN KEY ("registeredById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "GithubRelease" ADD CONSTRAINT "GithubRelease_repoId_fkey" FOREIGN KEY ("repoId") REFERENCES "GithubRepo"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GithubActivity" ADD CONSTRAINT "GithubActivity_repoId_fkey" FOREIGN KEY ("repoId") REFERENCES "GithubRepo"("id") ON DELETE CASCADE ON UPDATE CASCADE;
