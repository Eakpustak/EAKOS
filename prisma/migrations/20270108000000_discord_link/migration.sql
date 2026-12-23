-- Linking a person's Discord account (lib/services/discord-link.ts). Additive only: two new tables.
CREATE TABLE "DiscordUserLink" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "discordUserId" TEXT NOT NULL,
    "discordName" TEXT NOT NULL,
    "linkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DiscordUserLink_pkey" PRIMARY KEY ("id")
);
-- One Discord account for one person, in both directions.
CREATE UNIQUE INDEX "DiscordUserLink_userId_key" ON "DiscordUserLink"("userId");
CREATE UNIQUE INDEX "DiscordUserLink_discordUserId_key" ON "DiscordUserLink"("discordUserId");
ALTER TABLE "DiscordUserLink" ADD CONSTRAINT "DiscordUserLink_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "DiscordLinkState" (
    "id" TEXT NOT NULL,
    "stateHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "verifierEnc" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DiscordLinkState_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DiscordLinkState_stateHash_key" ON "DiscordLinkState"("stateHash");
CREATE INDEX "DiscordLinkState_userId_idx" ON "DiscordLinkState"("userId");
ALTER TABLE "DiscordLinkState" ADD CONSTRAINT "DiscordLinkState_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
