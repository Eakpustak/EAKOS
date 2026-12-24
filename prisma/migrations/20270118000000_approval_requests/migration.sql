-- General requests that need approval (lib/approval-requests.ts). Leave, expenses and purchases keep their own tables and rules.
CREATE TABLE "ApprovalRequest" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "details" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "requesterId" TEXT NOT NULL,
    "projectId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "clientToken" TEXT NOT NULL,
    CONSTRAINT "ApprovalRequest_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ApprovalRequest_type_chk" CHECK ("type" IN ('HIRING', 'ACCESS', 'SCOPE_CHANGE', 'DISCOUNT', 'DEPLOYMENT', 'VENDOR', 'OTHER')),
    CONSTRAINT "ApprovalRequest_status_chk" CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
    CONSTRAINT "ApprovalRequest_closed_chk" CHECK (("status" = 'PENDING') = ("closedAt" IS NULL)),
    CONSTRAINT "ApprovalRequest_project_chk" CHECK (("type" = 'SCOPE_CHANGE') = ("projectId" IS NOT NULL))
);
CREATE UNIQUE INDEX "ApprovalRequest_clientToken_key" ON "ApprovalRequest"("clientToken");
CREATE UNIQUE INDEX "ApprovalRequest_id_requesterId_key" ON "ApprovalRequest"("id", "requesterId");
CREATE INDEX "ApprovalRequest_requesterId_createdAt_idx" ON "ApprovalRequest"("requesterId", "createdAt");
CREATE INDEX "ApprovalRequest_projectId_idx" ON "ApprovalRequest"("projectId");
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "ApprovalStep" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    -- Repeated from the request (the foreign key below keeps them equal), so that the database itself refuses self-approval.
    "requesterId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "approverId" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "note" TEXT,
    "decidedAt" TIMESTAMP(3),
    CONSTRAINT "ApprovalStep_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ApprovalStep_not_own_chk" CHECK ("approverId" <> "requesterId"),
    CONSTRAINT "ApprovalStep_state_chk" CHECK ("state" IN ('WAITING', 'OPEN', 'APPROVED', 'REJECTED', 'SKIPPED')),
    CONSTRAINT "ApprovalStep_decided_chk" CHECK (("state" IN ('APPROVED', 'REJECTED')) = ("decidedAt" IS NOT NULL)),
    CONSTRAINT "ApprovalStep_reason_chk" CHECK ("state" <> 'REJECTED' OR length(btrim(coalesce("note", ''))) > 0)
);
CREATE UNIQUE INDEX "ApprovalStep_requestId_position_key" ON "ApprovalStep"("requestId", "position");
CREATE UNIQUE INDEX "ApprovalStep_requestId_approverId_key" ON "ApprovalStep"("requestId", "approverId");
CREATE UNIQUE INDEX "ApprovalStep_one_open_key" ON "ApprovalStep"("requestId") WHERE "state" = 'OPEN';
CREATE INDEX "ApprovalStep_approverId_state_idx" ON "ApprovalStep"("approverId", "state");
ALTER TABLE "ApprovalStep" ADD CONSTRAINT "ApprovalStep_requestId_requesterId_fkey" FOREIGN KEY ("requestId", "requesterId") REFERENCES "ApprovalRequest"("id", "requesterId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ApprovalStep" ADD CONSTRAINT "ApprovalStep_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
