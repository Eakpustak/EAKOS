-- V2 3.2 Notification Center: stored notifications for employee-document uploads and new releases.
-- Additive only: three nullable reference columns. Existing rows are untouched (all three stay NULL).
ALTER TABLE "Notification" ADD COLUMN "documentId" TEXT;
ALTER TABLE "Notification" ADD COLUMN "releaseId" TEXT;
ALTER TABLE "Notification" ADD COLUMN "githubRepoId" TEXT;

ALTER TABLE "Notification" ADD CONSTRAINT "Notification_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "EmployeeDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "Release"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_githubRepoId_fkey" FOREIGN KEY ("githubRepoId") REFERENCES "GithubRepo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A notification points at one thing at most.
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_new_items_single_ref" CHECK (
  ("documentId" IS NOT NULL)::int + ("releaseId" IS NOT NULL)::int + ("githubRepoId" IS NOT NULL)::int <= 1
);
