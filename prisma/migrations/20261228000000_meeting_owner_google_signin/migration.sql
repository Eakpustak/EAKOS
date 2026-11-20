-- Slice 6.3: (1) the real Google organizer email is stored on each meeting; (2) Sign in with Google: a person links one Google account
-- (stable "sub" id, never the email alone) and signs in through a short-lived, single-use ticket.
ALTER TABLE "Meeting" ADD COLUMN "googleOrganizerEmail" TEXT;

ALTER TABLE "User" ADD COLUMN "googleSubject" TEXT;
ALTER TABLE "User" ADD COLUMN "googleEmail" TEXT;
ALTER TABLE "User" ADD COLUMN "googleLinkedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "User_googleSubject_key" ON "User"("googleSubject");

CREATE TABLE "GoogleLoginTicket" (
    "id" TEXT NOT NULL,
    "ticketHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GoogleLoginTicket_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "GoogleLoginTicket_ticketHash_key" ON "GoogleLoginTicket"("ticketHash");
CREATE INDEX "GoogleLoginTicket_expiresAt_idx" ON "GoogleLoginTicket"("expiresAt");
ALTER TABLE "GoogleLoginTicket" ADD CONSTRAINT "GoogleLoginTicket_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
