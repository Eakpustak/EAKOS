-- Direct messages to linked Discord accounts (lib/discord-dm.ts). Additive only.
ALTER TABLE "DiscordUserLink" ADD COLUMN "dmEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "DiscordUserLink" ADD COLUMN "dmChannelId" TEXT;
