-- Completed no longer means finished forever: a completed project may enter Maintenance and come back to Completed.
-- completedAt is KEPT through Maintenance (it is the delivery date), so the old "COMPLETED <=> completedAt" rule becomes one-directional.
ALTER TABLE "Project" DROP CONSTRAINT IF EXISTS "Project_completed_chk";
ALTER TABLE "Project" ADD CONSTRAINT "Project_completed_chk" CHECK ("status" NOT IN ('COMPLETED', 'MAINTENANCE') OR "completedAt" IS NOT NULL);
-- Projects completed before this release (and any Maintenance row) already satisfy it; nothing to backfill.

-- New projects start in Planning. Existing rows keep their status.
ALTER TABLE "Project" ALTER COLUMN "status" SET DEFAULT 'PLANNING';

-- Post-delivery work stays on the original project.
ALTER TABLE "Task" ADD COLUMN "maintenance" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "ProjectEvent" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "fromStatus" "ProjectStatus",
  "toStatus" "ProjectStatus",
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProjectEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProjectEvent_note_len" CHECK ("note" IS NULL OR char_length("note") <= 1000)
);
CREATE INDEX "ProjectEvent_projectId_createdAt_idx" ON "ProjectEvent"("projectId", "createdAt");
ALTER TABLE "ProjectEvent" ADD CONSTRAINT "ProjectEvent_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectEvent" ADD CONSTRAINT "ProjectEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Give every existing project a history line so its timeline does not start empty.
INSERT INTO "ProjectEvent" ("id", "projectId", "actorId", "type", "toStatus", "createdAt")
SELECT 'pe_c_' || md5("id" || 'created'), "id", "createdById", 'created', 'ACTIVE', "createdAt" FROM "Project";
INSERT INTO "ProjectEvent" ("id", "projectId", "actorId", "type", "fromStatus", "toStatus", "createdAt")
SELECT 'pe_s_' || md5("id" || 'completed'), "id", "ownerId", 'status', 'ACTIVE', "status", COALESCE("completedAt", "updatedAt")
FROM "Project" WHERE "status" IN ('COMPLETED', 'CANCELLED', 'ON_HOLD');
