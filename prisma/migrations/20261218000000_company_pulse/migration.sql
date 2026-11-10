-- Company Pulse: a curated, business-level company activity feed. Additive only.
CREATE TYPE "PulseCategory" AS ENUM ('COMPANY', 'PROJECT', 'CLIENT', 'MEETING', 'MILESTONE', 'PEOPLE', 'ANNOUNCEMENT', 'IMPORTANT');
CREATE TYPE "PulseStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'SCHEDULED', 'PUBLISHED', 'ARCHIVED');

CREATE TABLE "PulseUpdate" (
  "id" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "summary" TEXT NOT NULL,
  "category" "PulseCategory" NOT NULL DEFAULT 'ANNOUNCEMENT',
  "status" "PulseStatus" NOT NULL DEFAULT 'DRAFT',
  "eventAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "eventTime" TEXT,
  "publishAt" TIMESTAMP(3),
  "publishedAt" TIMESTAMP(3),
  "publishedById" TEXT,
  "authorId" TEXT NOT NULL,
  "projectId" TEXT,
  "clientId" TEXT,
  "departmentId" TEXT,
  "linkUrl" TEXT,
  "linkLabel" TEXT,
  "progressPct" INTEGER,
  "sourceKey" TEXT,
  "clientToken" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PulseUpdate_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PulseUpdate_title_len" CHECK (char_length("title") BETWEEN 3 AND 140),
  CONSTRAINT "PulseUpdate_summary_len" CHECK (char_length("summary") BETWEEN 1 AND 1000),
  CONSTRAINT "PulseUpdate_link_shape" CHECK ("linkUrl" IS NULL OR ("linkUrl" ~ '^https?://[^\s@]+$' AND char_length("linkUrl") <= 500)),
  CONSTRAINT "PulseUpdate_progress_chk" CHECK ("progressPct" IS NULL OR "progressPct" IN (25, 50, 75, 100)),
  CONSTRAINT "PulseUpdate_scheduled_chk" CHECK ("status" <> 'SCHEDULED' OR "publishAt" IS NOT NULL),
  CONSTRAINT "PulseUpdate_published_chk" CHECK ("status" <> 'PUBLISHED' OR ("publishedAt" IS NOT NULL AND "publishedById" IS NOT NULL))
);
CREATE UNIQUE INDEX "PulseUpdate_sourceKey_key" ON "PulseUpdate"("sourceKey");
CREATE UNIQUE INDEX "PulseUpdate_clientToken_key" ON "PulseUpdate"("clientToken");
CREATE INDEX "PulseUpdate_status_eventAt_idx" ON "PulseUpdate"("status", "eventAt");
CREATE INDEX "PulseUpdate_authorId_idx" ON "PulseUpdate"("authorId");
CREATE INDEX "PulseUpdate_projectId_idx" ON "PulseUpdate"("projectId");
ALTER TABLE "PulseUpdate" ADD CONSTRAINT "PulseUpdate_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PulseUpdate" ADD CONSTRAINT "PulseUpdate_publishedById_fkey" FOREIGN KEY ("publishedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PulseUpdate" ADD CONSTRAINT "PulseUpdate_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PulseUpdate" ADD CONSTRAINT "PulseUpdate_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PulseUpdate" ADD CONSTRAINT "PulseUpdate_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "PulseContributor" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "addedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PulseContributor_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PulseContributor_userId_key" ON "PulseContributor"("userId");
ALTER TABLE "PulseContributor" ADD CONSTRAINT "PulseContributor_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PulseContributor" ADD CONSTRAINT "PulseContributor_addedById_fkey" FOREIGN KEY ("addedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
