-- V2 Phase 5 slice 2: full incident lifecycle (PHASES 5.3). MITIGATED becomes MONITORING (same meaning: a fix is in and being watched);
-- IDENTIFIED and CLOSED are new. New enum values cannot be used in the same transaction that adds them, so the index and checks that
-- mention CLOSED are in the next migration.
ALTER TYPE "IncidentStatus" RENAME VALUE 'MITIGATED' TO 'MONITORING';
ALTER TYPE "IncidentStatus" ADD VALUE 'IDENTIFIED';
ALTER TYPE "IncidentStatus" ADD VALUE 'CLOSED';

ALTER TABLE "Incident" ADD COLUMN "rootCause" TEXT, ADD COLUMN "closedAt" TIMESTAMP(3);
ALTER TABLE "Incident" ADD CONSTRAINT "Incident_rootCause_len" CHECK ("rootCause" IS NULL OR char_length("rootCause") <= 1000);

-- History keeps reading correctly after the rename.
UPDATE "IncidentEvent" SET "fromStatus" = 'MONITORING' WHERE "fromStatus" = 'MITIGATED';
UPDATE "IncidentEvent" SET "toStatus" = 'MONITORING' WHERE "toStatus" = 'MITIGATED';
