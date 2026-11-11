-- V3 slice 4.2: the record that makes an escalation notice go out once. One row per item, per level, per "episode" (the clock start:
-- when the handover was sent, or the deal's or project's last activity). New activity changes the clock start, so a later stall is a new
-- episode and may notify again; a job that runs every minute never repeats itself. No foreign keys: the history outlives the item.
-- Existing data needs nothing: no rows means nothing has been escalated yet.
CREATE TABLE "Escalation" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "level" INTEGER NOT NULL,
    "clockStart" TIMESTAMP(3) NOT NULL,
    "recipientIds" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Escalation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Escalation_kind_itemId_level_clockStart_key" ON "Escalation"("kind", "itemId", "level", "clockStart");
CREATE INDEX "Escalation_createdAt_idx" ON "Escalation"("createdAt");

ALTER TABLE "Escalation" ADD CONSTRAINT "Escalation_kind_chk" CHECK ("kind" IN ('handover', 'deal', 'project'));
ALTER TABLE "Escalation" ADD CONSTRAINT "Escalation_level_chk" CHECK ("level" IN (1, 2));
