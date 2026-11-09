-- V2 Phase 4.3: company logo on the invoice and quotation template. The image bytes live in the private document store (never in a row);
-- the row keeps where it is, what it is and a hash to detect a changed or missing file. All six columns are set together or all empty.
ALTER TABLE "DocTemplate"
  ADD COLUMN "logoKey" TEXT, ADD COLUMN "logoMime" TEXT, ADD COLUMN "logoWidth" INTEGER,
  ADD COLUMN "logoHeight" INTEGER, ADD COLUMN "logoBytes" INTEGER, ADD COLUMN "logoSha256" TEXT;
ALTER TABLE "DocTemplate" ADD CONSTRAINT "DocTemplate_logo_together" CHECK (
  ("logoKey" IS NULL AND "logoMime" IS NULL AND "logoWidth" IS NULL AND "logoHeight" IS NULL AND "logoBytes" IS NULL AND "logoSha256" IS NULL) OR
  ("logoKey" IS NOT NULL AND "logoMime" IS NOT NULL AND "logoWidth" IS NOT NULL AND "logoHeight" IS NOT NULL AND "logoBytes" IS NOT NULL AND "logoSha256" IS NOT NULL));
ALTER TABLE "DocTemplate" ADD CONSTRAINT "DocTemplate_logo_shape" CHECK (
  "logoKey" IS NULL OR (
    "logoKey" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg)$' AND "logoMime" IN ('image/png', 'image/jpeg') AND
    "logoWidth" BETWEEN 32 AND 4000 AND "logoHeight" BETWEEN 32 AND 4000 AND "logoBytes" BETWEEN 1 AND 524288 AND "logoSha256" ~ '^[0-9a-f]{64}$'));
