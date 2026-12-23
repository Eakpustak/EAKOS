-- Who checks a task before it is done (lib/task-review.ts). Empty for every existing task, which keeps working as before.
ALTER TABLE "Task" ADD COLUMN "reviewerId" TEXT;
ALTER TABLE "Task" ADD CONSTRAINT "Task_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- Nobody checks their own work, whichever screen or job makes the change.
ALTER TABLE "Task" ADD CONSTRAINT "Task_reviewer_not_owner_chk" CHECK ("reviewerId" IS NULL OR "reviewerId" <> "assigneeId");
ALTER TABLE "Task" ADD CONSTRAINT "Task_in_review_has_reviewer_chk" CHECK ("status" <> 'IN_REVIEW' OR "reviewerId" IS NOT NULL);
CREATE INDEX "Task_reviewerId_status_idx" ON "Task"("reviewerId", "status");
