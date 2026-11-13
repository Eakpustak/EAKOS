-- Slice 7.2: presence tracking for a remote team (docs/PRESENCE.md). Records when someone was last seen in the portal, their last sign-in,
-- and active / away seconds per day. It measures time with the portal open and in use; it is not proof of work done elsewhere.
CREATE TABLE "PresenceStatus" (
    "userId" TEXT NOT NULL,
    "lastSeenAt" TIMESTAMP(3),
    "lastState" TEXT NOT NULL DEFAULT 'AWAY',
    "lastActiveAt" TIMESTAMP(3),
    "lastLoginAt" TIMESTAMP(3),
    "loginCount" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PresenceStatus_pkey" PRIMARY KEY ("userId")
);

CREATE TABLE "PresenceDay" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "firstSeenAt" TIMESTAMP(3) NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,
    "activeSeconds" INTEGER NOT NULL DEFAULT 0,
    "awaySeconds" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "PresenceDay_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PresenceDay_userId_day_key" ON "PresenceDay"("userId", "day");
CREATE INDEX "PresenceDay_day_idx" ON "PresenceDay"("day");

ALTER TABLE "PresenceStatus" ADD CONSTRAINT "PresenceStatus_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PresenceDay" ADD CONSTRAINT "PresenceDay_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Invariants in the database, not only in the code. 90000 s = 25 h: a day total can slightly pass 24 h when a beat spans midnight.
ALTER TABLE "PresenceStatus" ADD CONSTRAINT "PresenceStatus_state_chk" CHECK ("lastState" IN ('ACTIVE', 'AWAY'));
ALTER TABLE "PresenceStatus" ADD CONSTRAINT "PresenceStatus_logins_chk" CHECK ("loginCount" >= 0);
ALTER TABLE "PresenceDay" ADD CONSTRAINT "PresenceDay_day_chk" CHECK ("day" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$');
ALTER TABLE "PresenceDay" ADD CONSTRAINT "PresenceDay_seconds_chk" CHECK ("activeSeconds" >= 0 AND "awaySeconds" >= 0 AND "activeSeconds" + "awaySeconds" <= 90000);
ALTER TABLE "PresenceDay" ADD CONSTRAINT "PresenceDay_seen_chk" CHECK ("lastSeenAt" >= "firstSeenAt");
