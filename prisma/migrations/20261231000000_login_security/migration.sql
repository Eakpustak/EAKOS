-- Login security (lib/login-guard.ts, lib/totp.ts): lockout and throttling, optional two-step sign-in, forgot-password links.
-- Additive only: five nullable/defaulted User columns and two new tables. No existing row changes behaviour.

ALTER TABLE "User" ADD COLUMN "totpSecretEnc" TEXT;
ALTER TABLE "User" ADD COLUMN "totpEnabledAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "totpLastStep" INTEGER;
ALTER TABLE "User" ADD COLUMN "totpRecoveryHashes" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "User" ADD COLUMN "totpPendingEnc" TEXT;
-- Two-step sign-in is on exactly when a secret and an enabled time are both set.
ALTER TABLE "User" ADD CONSTRAINT "User_totp_chk" CHECK (("totpSecretEnc" IS NULL) = ("totpEnabledAt" IS NULL));

CREATE TABLE "LoginAttempt" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "emailHash" TEXT NOT NULL,
    "ipHash" TEXT NOT NULL,
    "success" BOOLEAN NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LoginAttempt_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "LoginAttempt_kind_chk" CHECK ("kind" IN ('login', 'reset'))
);
CREATE INDEX "LoginAttempt_emailHash_at_idx" ON "LoginAttempt"("emailHash", "at");
CREATE INDEX "LoginAttempt_ipHash_at_idx" ON "LoginAttempt"("ipHash", "at");

CREATE TABLE "PasswordResetToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PasswordResetToken_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PasswordResetToken_tokenHash_key" ON "PasswordResetToken"("tokenHash");
CREATE INDEX "PasswordResetToken_userId_createdAt_idx" ON "PasswordResetToken"("userId", "createdAt");
ALTER TABLE "PasswordResetToken" ADD CONSTRAINT "PasswordResetToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
