-- Task acknowledgement (lib/task-ack.ts). Additive only. Existing tasks keep ackRequired = false: they were assigned before
-- acknowledgement existed, so nobody is asked to confirm them and nothing pretends they were confirmed.
ALTER TABLE "Task" ADD COLUMN "ackRequired" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Task" ADD COLUMN "acknowledgedAt" TIMESTAMP(3);
