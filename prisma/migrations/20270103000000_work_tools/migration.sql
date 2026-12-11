-- Recurring tasks and timesheets (lib/task-schedules.ts, lib/timesheets.ts). Additive only.
CREATE TABLE "TaskSchedule" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "priority" "TaskPriority" NOT NULL DEFAULT 'NORMAL',
    "creatorId" TEXT NOT NULL,
    "assigneeId" TEXT NOT NULL,
    "departmentId" TEXT,
    "frequency" TEXT NOT NULL,
    "interval" INTEGER NOT NULL DEFAULT 1,
    "anchorDay" INTEGER,
    "nextDueOn" DATE NOT NULL,
    "leadDays" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "lastRunOn" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TaskSchedule_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "TaskSchedule_frequency_chk" CHECK ("frequency" IN ('DAILY', 'WEEKDAYS', 'WEEKLY', 'MONTHLY')),
    CONSTRAINT "TaskSchedule_interval_chk" CHECK ("interval" BETWEEN 1 AND 12),
    CONSTRAINT "TaskSchedule_anchor_chk" CHECK ("anchorDay" IS NULL OR "anchorDay" BETWEEN 1 AND 31),
    CONSTRAINT "TaskSchedule_lead_chk" CHECK ("leadDays" BETWEEN 0 AND 30)
);
CREATE INDEX "TaskSchedule_active_nextDueOn_idx" ON "TaskSchedule"("active", "nextDueOn");
ALTER TABLE "TaskSchedule" ADD CONSTRAINT "TaskSchedule_creatorId_fkey" FOREIGN KEY ("creatorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TaskSchedule" ADD CONSTRAINT "TaskSchedule_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TaskSchedule" ADD CONSTRAINT "TaskSchedule_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Task" ADD COLUMN "scheduleId" TEXT;
CREATE INDEX "Task_scheduleId_idx" ON "Task"("scheduleId");
ALTER TABLE "Task" ADD CONSTRAINT "Task_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "TaskSchedule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "TimeEntry" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "workDate" DATE NOT NULL,
    "minutes" INTEGER NOT NULL,
    "taskId" TEXT,
    "projectId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TimeEntry_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "TimeEntry_minutes_chk" CHECK ("minutes" BETWEEN 1 AND 1440)
);
CREATE INDEX "TimeEntry_userId_workDate_idx" ON "TimeEntry"("userId", "workDate");
CREATE INDEX "TimeEntry_workDate_idx" ON "TimeEntry"("workDate");
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;
