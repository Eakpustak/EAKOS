-- A short daily note: what got done, what is next, what is in the way (lib/work-updates.ts). One per person and day.
CREATE TABLE "WorkUpdate" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "day" TIMESTAMP(3) NOT NULL,
    "done" TEXT NOT NULL,
    "next" TEXT,
    "blockers" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "WorkUpdate_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "WorkUpdate_day_chk" CHECK ("day" = date_trunc('day', "day"))
);
CREATE UNIQUE INDEX "WorkUpdate_userId_day_key" ON "WorkUpdate"("userId", "day");
CREATE INDEX "WorkUpdate_day_idx" ON "WorkUpdate"("day");
ALTER TABLE "WorkUpdate" ADD CONSTRAINT "WorkUpdate_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
