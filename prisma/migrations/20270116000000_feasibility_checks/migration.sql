-- Can we deliver this deal? Asked by Sales, answered by Operations and Engineering (lib/feasibility.ts). One new table.
CREATE TABLE "FeasibilityCheck" (
    "id" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "brief" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "requestedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "note" TEXT,
    CONSTRAINT "FeasibilityCheck_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "FeasibilityCheck_kind_chk" CHECK ("kind" IN ('OPERATIONS', 'ENGINEERING')),
    CONSTRAINT "FeasibilityCheck_status_chk" CHECK ("status" IN ('PENDING', 'FEASIBLE', 'NOT_FEASIBLE', 'WITHDRAWN')),
    CONSTRAINT "FeasibilityCheck_decided_chk" CHECK (("status" = 'PENDING') = ("decidedAt" IS NULL) AND ("decidedAt" IS NULL) = ("decidedById" IS NULL)),
    -- Whoever asks does not answer, whatever departments they lead. Withdrawing is done by Sales.
    CONSTRAINT "FeasibilityCheck_not_own_chk" CHECK ("status" NOT IN ('FEASIBLE', 'NOT_FEASIBLE') OR "decidedById" <> "requestedById")
);
CREATE UNIQUE INDEX "FeasibilityCheck_one_pending_key" ON "FeasibilityCheck"("leadId", "kind") WHERE "status" = 'PENDING';
CREATE INDEX "FeasibilityCheck_leadId_createdAt_idx" ON "FeasibilityCheck"("leadId", "createdAt");
CREATE INDEX "FeasibilityCheck_kind_status_idx" ON "FeasibilityCheck"("kind", "status");
ALTER TABLE "FeasibilityCheck" ADD CONSTRAINT "FeasibilityCheck_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FeasibilityCheck" ADD CONSTRAINT "FeasibilityCheck_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FeasibilityCheck" ADD CONSTRAINT "FeasibilityCheck_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
