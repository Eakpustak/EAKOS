-- UI/UX Phase 6b (docs/UI-UX-AUDIT.md §8.1): return early, shorten and extend approved leave; pay carried to the next payslip.
-- Additive only: two enums, one nullable column, two new tables. No existing row is changed.

CREATE TYPE "LeaveChangeKind" AS ENUM ('RETURN_EARLY', 'SHORTEN', 'EXTEND');
CREATE TYPE "LeaveChangeStatus" AS ENUM ('PENDING', 'APPLIED', 'APPROVED', 'REJECTED');

ALTER TABLE "LeaveRequest" ADD COLUMN "originalEndDate" TIMESTAMP(3);

CREATE TABLE "LeaveChange" (
    "id" TEXT NOT NULL,
    "leaveId" TEXT NOT NULL,
    "kind" "LeaveChangeKind" NOT NULL,
    "fromEnd" TIMESTAMP(3) NOT NULL,
    "toEnd" TIMESTAMP(3) NOT NULL,
    "status" "LeaveChangeStatus" NOT NULL,
    "reason" TEXT,
    "requestedById" TEXT NOT NULL,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "LeaveChange_pkey" PRIMARY KEY ("id"),
    -- An extension moves the end later; return early and shorten move it earlier. Never a no-op.
    CONSTRAINT "LeaveChange_direction_chk" CHECK (("kind" = 'EXTEND' AND "toEnd" > "fromEnd") OR ("kind" <> 'EXTEND' AND "toEnd" < "fromEnd")),
    -- Only an extension waits for a decision; the others take effect at once.
    CONSTRAINT "LeaveChange_status_chk" CHECK (("kind" = 'EXTEND' AND "status" IN ('PENDING', 'APPROVED', 'REJECTED')) OR ("kind" <> 'EXTEND' AND "status" = 'APPLIED')),
    -- An extension always says why; a rejection always says why.
    CONSTRAINT "LeaveChange_reason_chk" CHECK ("kind" <> 'EXTEND' OR "reason" IS NOT NULL),
    CONSTRAINT "LeaveChange_reject_chk" CHECK ("status" <> 'REJECTED' OR "decisionNote" IS NOT NULL)
);

CREATE TABLE "PayAdjustment" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "leaveChangeId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "days" INTEGER NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "appliedPayslipId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PayAdjustment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PayAdjustment_nonzero_chk" CHECK ("days" <> 0 AND "amountMinor" <> 0 AND SIGN("days") = SIGN("amountMinor")),
    CONSTRAINT "PayAdjustment_period_chk" CHECK ("period" ~ '^\d{4}-(0[1-9]|1[0-2])$')
);

CREATE INDEX "LeaveChange_leaveId_status_idx" ON "LeaveChange"("leaveId", "status");
CREATE INDEX "LeaveChange_status_idx" ON "LeaveChange"("status");
-- At most one extension waiting per leave.
CREATE UNIQUE INDEX "LeaveChange_one_pending_idx" ON "LeaveChange"("leaveId") WHERE "status" = 'PENDING';
CREATE INDEX "PayAdjustment_employeeId_appliedPayslipId_idx" ON "PayAdjustment"("employeeId", "appliedPayslipId");

ALTER TABLE "LeaveChange" ADD CONSTRAINT "LeaveChange_leaveId_fkey" FOREIGN KEY ("leaveId") REFERENCES "LeaveRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeaveChange" ADD CONSTRAINT "LeaveChange_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LeaveChange" ADD CONSTRAINT "LeaveChange_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PayAdjustment" ADD CONSTRAINT "PayAdjustment_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PayAdjustment" ADD CONSTRAINT "PayAdjustment_leaveChangeId_fkey" FOREIGN KEY ("leaveChangeId") REFERENCES "LeaveChange"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PayAdjustment" ADD CONSTRAINT "PayAdjustment_appliedPayslipId_fkey" FOREIGN KEY ("appliedPayslipId") REFERENCES "Payslip"("id") ON DELETE SET NULL ON UPDATE CASCADE;
