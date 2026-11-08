-- Lead search: digits-only phone for matching, and indexes for the new filters.
ALTER TABLE "Lead" ADD COLUMN "contactPhoneDigits" TEXT;
UPDATE "Lead" SET "contactPhoneDigits" = NULLIF(regexp_replace("contactPhone", '\D', '', 'g'), '') WHERE "contactPhone" IS NOT NULL;
CREATE INDEX "Lead_createdAt_idx" ON "Lead"("createdAt");
CREATE INDEX "Lead_source_idx" ON "Lead"("source");
