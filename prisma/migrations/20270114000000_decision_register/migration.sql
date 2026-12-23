-- Decision register (lib/decisions.ts). One new table; nothing existing changes.
CREATE TABLE "Decision" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "decision" TEXT NOT NULL,
    "context" TEXT,
    "scope" TEXT NOT NULL,
    "departmentId" TEXT,
    "projectId" TEXT,
    "meetingId" TEXT,
    "replacesId" TEXT,
    "decidedOn" DATE NOT NULL,
    "decidedById" TEXT NOT NULL,
    "clientToken" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Decision_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Decision_scope_chk" CHECK (
        ("scope" = 'COMPANY' AND "departmentId" IS NULL AND "projectId" IS NULL) OR
        ("scope" = 'DEPARTMENT' AND "departmentId" IS NOT NULL AND "projectId" IS NULL) OR
        ("scope" = 'PROJECT' AND "projectId" IS NOT NULL AND "departmentId" IS NULL)),
    CONSTRAINT "Decision_not_itself_chk" CHECK ("replacesId" IS NULL OR "replacesId" <> "id")
);
CREATE UNIQUE INDEX "Decision_replacesId_key" ON "Decision"("replacesId");
CREATE UNIQUE INDEX "Decision_clientToken_key" ON "Decision"("clientToken");
CREATE INDEX "Decision_decidedOn_idx" ON "Decision"("decidedOn");
CREATE INDEX "Decision_departmentId_idx" ON "Decision"("departmentId");
CREATE INDEX "Decision_projectId_idx" ON "Decision"("projectId");
ALTER TABLE "Decision" ADD CONSTRAINT "Decision_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Decision" ADD CONSTRAINT "Decision_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Decision" ADD CONSTRAINT "Decision_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Decision" ADD CONSTRAINT "Decision_replacesId_fkey" FOREIGN KEY ("replacesId") REFERENCES "Decision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Decision" ADD CONSTRAINT "Decision_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
