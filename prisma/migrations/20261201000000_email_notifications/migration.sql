-- Email notifications over SMTP.
-- Each Notification doubles as an outbox row; a background worker sends it and records the outcome.
ALTER TABLE "User"
  ADD COLUMN "emailNotifications" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "Notification"
  ADD COLUMN "emailStatus" TEXT NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "emailAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "emailAttemptedAt" TIMESTAMP(3),
  ADD COLUMN "emailedAt" TIMESTAMP(3),
  ADD COLUMN "emailError" TEXT;

-- Everything that exists before email was switched on must never be mailed out in one burst.
UPDATE "Notification" SET "emailStatus" = 'SKIPPED';

CREATE INDEX "Notification_emailStatus_createdAt_idx" ON "Notification"("emailStatus", "createdAt");
