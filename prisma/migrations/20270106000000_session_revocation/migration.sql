-- Sign out everywhere (lib/account.ts isSessionStale). Additive only: null means never used, so nobody is signed out by this migration.
ALTER TABLE "User" ADD COLUMN "sessionsRevokedAt" TIMESTAMP(3);
