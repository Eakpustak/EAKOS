-- One row per command, button or form a person used in Discord (lib/discord-interactions.ts). Additive only.
CREATE TABLE "DiscordInteraction" (
    "id" TEXT NOT NULL,
    "discordUserId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'RECEIVED',
    "leaseUntil" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "result" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DiscordInteraction_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "DiscordInteraction_state_chk" CHECK ("state" IN ('RECEIVED', 'PROCESSING', 'RETRY', 'COMPLETED', 'FAILED')),
    CONSTRAINT "DiscordInteraction_lease_chk" CHECK (("state" = 'PROCESSING') = ("leaseUntil" IS NOT NULL))
);
CREATE INDEX "DiscordInteraction_discordUserId_createdAt_idx" ON "DiscordInteraction"("discordUserId", "createdAt");
CREATE INDEX "DiscordInteraction_createdAt_idx" ON "DiscordInteraction"("createdAt");
