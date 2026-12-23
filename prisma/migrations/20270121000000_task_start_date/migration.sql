-- When work on a task is meant to begin. Optional; existing tasks have none (lib/services/tasks.ts keeps it on or before the due date).
ALTER TABLE "Task" ADD COLUMN "startAt" TIMESTAMP(3);
