-- "I have read this" for the company hub (lib/content-ack.ts). Existing items ask nobody.
ALTER TABLE "ContentItem" ADD COLUMN "ackFromVersion" INTEGER;
ALTER TABLE "ContentItem" ADD CONSTRAINT "ContentItem_ack_from_version_chk" CHECK ("ackFromVersion" IS NULL OR "ackFromVersion" BETWEEN 1 AND "version");
CREATE TABLE "ContentAcknowledgement" (
    "id" TEXT NOT NULL,
    "contentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ContentAcknowledgement_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ContentAcknowledgement_contentId_userId_version_key" ON "ContentAcknowledgement"("contentId", "userId", "version");
CREATE INDEX "ContentAcknowledgement_userId_idx" ON "ContentAcknowledgement"("userId");
ALTER TABLE "ContentAcknowledgement" ADD CONSTRAINT "ContentAcknowledgement_contentId_fkey" FOREIGN KEY ("contentId") REFERENCES "ContentItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ContentAcknowledgement" ADD CONSTRAINT "ContentAcknowledgement_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
