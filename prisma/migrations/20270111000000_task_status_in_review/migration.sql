-- A finished task can wait for someone to check it. The value ships alone: PostgreSQL cannot use a new enum value in the
-- transaction that adds it. Before going back to an image older than this one, move such tasks on first:
--   UPDATE "Task" SET "status" = 'IN_PROGRESS' WHERE "status" = 'IN_REVIEW';
ALTER TYPE "TaskStatus" ADD VALUE IF NOT EXISTS 'IN_REVIEW' BEFORE 'DONE';
