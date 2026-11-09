-- V2 Phase 7 slice 1: application launcher (registry, access grants, access history).
-- The launcher stores addresses and labels only, never a credential. Constraints mirror the app rules and are the last line of defence.

CREATE TYPE "LauncherAppStatus" AS ENUM ('ENABLED', 'DISABLED');
CREATE TYPE "LauncherGrantKind" AS ENUM ('DEPARTMENT', 'HEAD', 'USER');
CREATE TYPE "LauncherOutcome" AS ENUM ('OPENED', 'DENIED');

CREATE TABLE "LauncherApp" (
  "id" TEXT NOT NULL, "name" TEXT NOT NULL, "nameKey" TEXT NOT NULL, "url" TEXT NOT NULL, "description" TEXT,
  "icon" TEXT NOT NULL DEFAULT 'globe', "category" TEXT NOT NULL DEFAULT 'General',
  "status" "LauncherAppStatus" NOT NULL DEFAULT 'ENABLED', "everyone" BOOLEAN NOT NULL DEFAULT false,
  "monitorId" TEXT, "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LauncherApp_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LauncherApp_name_len" CHECK (char_length("name") BETWEEN 2 AND 60),
  -- http(s) only; no spaces, no user:password@, no query string or fragment (where a token would hide).
  CONSTRAINT "LauncherApp_url_shape" CHECK ("url" ~ '^https?://[^\s@?#]+$' AND char_length("url") <= 300),
  CONSTRAINT "LauncherApp_description_len" CHECK ("description" IS NULL OR char_length("description") <= 200),
  CONSTRAINT "LauncherApp_icon_shape" CHECK ("icon" ~ '^[a-z][a-z-]{0,29}$'),
  CONSTRAINT "LauncherApp_category_len" CHECK (char_length("category") BETWEEN 2 AND 40)
);

CREATE TABLE "LauncherGrant" (
  "id" TEXT NOT NULL, "appId" TEXT NOT NULL, "kind" "LauncherGrantKind" NOT NULL,
  "departmentId" TEXT, "userId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LauncherGrant_pkey" PRIMARY KEY ("id"),
  -- A department rule names a department and no person; a person rule names a person and no department.
  CONSTRAINT "LauncherGrant_kind_target" CHECK (
    ("kind" IN ('DEPARTMENT', 'HEAD') AND "departmentId" IS NOT NULL AND "userId" IS NULL)
    OR ("kind" = 'USER' AND "userId" IS NOT NULL AND "departmentId" IS NULL)
  )
);

CREATE TABLE "LauncherEvent" (
  "id" TEXT NOT NULL, "appId" TEXT, "appName" TEXT NOT NULL, "userId" TEXT NOT NULL,
  "outcome" "LauncherOutcome" NOT NULL, "reason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LauncherEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LauncherEvent_reason_known" CHECK ("reason" IS NULL OR "reason" IN ('no_access', 'disabled', 'bad_address')),
  CONSTRAINT "LauncherEvent_reason_iff_denied" CHECK (("outcome" = 'DENIED') = ("reason" IS NOT NULL))
);

CREATE UNIQUE INDEX "LauncherApp_nameKey_key" ON "LauncherApp"("nameKey");
CREATE INDEX "LauncherApp_status_category_idx" ON "LauncherApp"("status", "category");
CREATE INDEX "LauncherApp_monitorId_idx" ON "LauncherApp"("monitorId");
CREATE INDEX "LauncherGrant_appId_idx" ON "LauncherGrant"("appId");
CREATE INDEX "LauncherGrant_departmentId_idx" ON "LauncherGrant"("departmentId");
CREATE INDEX "LauncherGrant_userId_idx" ON "LauncherGrant"("userId");
-- Partial unique indexes: one rule per (application, kind, department) and one per (application, person). Prisma cannot express them; do not drop them.
CREATE UNIQUE INDEX "LauncherGrant_app_kind_dept_key" ON "LauncherGrant"("appId", "kind", "departmentId") WHERE "departmentId" IS NOT NULL;
CREATE UNIQUE INDEX "LauncherGrant_app_user_key" ON "LauncherGrant"("appId", "userId") WHERE "userId" IS NOT NULL;
CREATE INDEX "LauncherEvent_appId_createdAt_idx" ON "LauncherEvent"("appId", "createdAt");
CREATE INDEX "LauncherEvent_userId_createdAt_idx" ON "LauncherEvent"("userId", "createdAt");
CREATE INDEX "LauncherEvent_createdAt_idx" ON "LauncherEvent"("createdAt");

ALTER TABLE "LauncherApp" ADD CONSTRAINT "LauncherApp_monitorId_fkey" FOREIGN KEY ("monitorId") REFERENCES "Monitor"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LauncherApp" ADD CONSTRAINT "LauncherApp_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LauncherGrant" ADD CONSTRAINT "LauncherGrant_appId_fkey" FOREIGN KEY ("appId") REFERENCES "LauncherApp"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LauncherGrant" ADD CONSTRAINT "LauncherGrant_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LauncherGrant" ADD CONSTRAINT "LauncherGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LauncherEvent" ADD CONSTRAINT "LauncherEvent_appId_fkey" FOREIGN KEY ("appId") REFERENCES "LauncherApp"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LauncherEvent" ADD CONSTRAINT "LauncherEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
