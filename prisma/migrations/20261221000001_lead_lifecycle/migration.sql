-- V3 slice 1.2: what a paused or cancelled deal remembers, and the rules that keep those rows honest.
-- Existing leads are NEW..LOST, so every new column is NULL for them and every rule below already holds. Nothing to backfill.
ALTER TABLE "Lead" ADD COLUMN "heldFromStage" "LeadStage";
ALTER TABLE "Lead" ADD COLUMN "closeReason" TEXT;

-- LOST already needs lostReason (Lead_lost_reason_chk, unchanged). CANCELLED and ON_HOLD need a reason too.
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_close_reason_chk"
  CHECK ("stage" NOT IN ('CANCELLED', 'ON_HOLD') OR ("closeReason" IS NOT NULL AND length(btrim("closeReason")) > 0));

-- An ON_HOLD lead says which stage it paused from; no other lead carries one; it can never be "paused from paused".
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_held_from_chk"
  CHECK ((("stage" = 'ON_HOLD') = ("heldFromStage" IS NOT NULL)) AND "heldFromStage" IS DISTINCT FROM 'ON_HOLD');

-- closedAt is set exactly when the deal is won (WON, DELIVERY, COMPLETED), LOST or CANCELLED. A paused deal keeps whatever it had
-- (empty if it paused before it was won, the date it was won if it paused after), so resuming restores it exactly.
ALTER TABLE "Lead" DROP CONSTRAINT "Lead_closed_chk";
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_closed_chk"
  CHECK ("stage" = 'ON_HOLD' OR (("stage" IN ('WON', 'DELIVERY', 'COMPLETED', 'LOST', 'CANCELLED')) = ("closedAt" IS NOT NULL)));
