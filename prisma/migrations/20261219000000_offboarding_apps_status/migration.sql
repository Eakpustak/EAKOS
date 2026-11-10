-- 1) Offboarding: who left, why, and when. Plain columns (the actor is also in the audit log).
ALTER TABLE "User" ADD COLUMN "offboardedAt"   TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "offboardReason" TEXT;
ALTER TABLE "User" ADD COLUMN "offboardNote"   TEXT;
ALTER TABLE "User" ADD COLUMN "offboardedById" TEXT;
-- "When" and "why" are set together or not at all; the reason is one of the known codes; the note is short.
ALTER TABLE "User" ADD CONSTRAINT "User_offboarding_shape" CHECK (
  ("offboardedAt" IS NULL AND "offboardReason" IS NULL AND "offboardNote" IS NULL AND "offboardedById" IS NULL)
  OR ("offboardedAt" IS NOT NULL AND "offboardReason" IN ('RESIGNED', 'TERMINATED', 'CONTRACT_ENDED', 'OTHER') AND ("offboardNote" IS NULL OR char_length("offboardNote") <= 500))
);

-- 2) Applications page: one row per internal application (plain links, visible to every signed-in person).
CREATE TABLE "AppLink" (
  "id"          TEXT NOT NULL,
  "name"        TEXT NOT NULL,
  "nameKey"     TEXT NOT NULL,
  "url"         TEXT NOT NULL,
  "description" TEXT,
  "category"    TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AppLink_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AppLink_name_len"        CHECK (char_length("name") BETWEEN 2 AND 60),
  CONSTRAINT "AppLink_category_len"    CHECK (char_length("category") BETWEEN 2 AND 40),
  CONSTRAINT "AppLink_description_len" CHECK ("description" IS NULL OR char_length("description") <= 200),
  CONSTRAINT "AppLink_url_shape"       CHECK ("url" ~ '^https?://[^[:space:]@]+$' AND char_length("url") <= 300)
);
CREATE UNIQUE INDEX "AppLink_nameKey_key" ON "AppLink"("nameKey");
CREATE INDEX "AppLink_category_name_idx" ON "AppLink"("category", "name");

-- 3) Small settings (the Uptime Kuma status page address lives here).
CREATE TABLE "AppSetting" (
  "key"         TEXT NOT NULL,
  "value"       TEXT NOT NULL,
  "updatedById" TEXT,
  "updatedAt"   TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AppSetting_pkey" PRIMARY KEY ("key"),
  CONSTRAINT "AppSetting_key_len"   CHECK (char_length("key") BETWEEN 1 AND 60),
  CONSTRAINT "AppSetting_value_len" CHECK (char_length("value") <= 300)
);
