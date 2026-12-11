-- File attachments on tasks, projects, service requests, expenses and purchase requests (lib/attachments.ts). Additive only.
CREATE TABLE "Attachment" (
    "id" TEXT NOT NULL,
    "parentType" TEXT NOT NULL,
    "parentId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Attachment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Attachment_parent_chk" CHECK ("parentType" IN ('task', 'project', 'service', 'expense', 'purchase')),
    CONSTRAINT "Attachment_size_chk" CHECK ("sizeBytes" > 0 AND "sizeBytes" <= 5242880),
    CONSTRAINT "Attachment_mime_chk" CHECK ("mimeType" IN ('application/pdf', 'image/png', 'image/jpeg'))
);
CREATE UNIQUE INDEX "Attachment_storageKey_key" ON "Attachment"("storageKey");
CREATE INDEX "Attachment_parentType_parentId_createdAt_idx" ON "Attachment"("parentType", "parentId", "createdAt");
ALTER TABLE "Attachment" ADD CONSTRAINT "Attachment_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
