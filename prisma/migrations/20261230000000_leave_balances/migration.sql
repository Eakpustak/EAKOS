-- Leave balances (lib/leave-balance.ts): leave types with a yearly quota, and the HR head's per-person adjustments.
-- Additive only: two new tables. No existing row is changed; with no type defined the app behaves exactly as before.

CREATE TABLE "LeavePolicy" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "annualDays" INTEGER,
    "carryForwardMax" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "LeavePolicy_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "LeavePolicy_name_chk" CHECK (length(btrim("name")) BETWEEN 1 AND 40),
    CONSTRAINT "LeavePolicy_annual_chk" CHECK ("annualDays" IS NULL OR "annualDays" BETWEEN 0 AND 365),
    CONSTRAINT "LeavePolicy_carry_chk" CHECK ("carryForwardMax" BETWEEN 0 AND 365 AND ("annualDays" IS NOT NULL OR "carryForwardMax" = 0)),
    CONSTRAINT "LeavePolicy_order_chk" CHECK ("sortOrder" BETWEEN 0 AND 999)
);

CREATE TABLE "LeaveBalanceAdjustment" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "days" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LeaveBalanceAdjustment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "LeaveBalanceAdjustment_days_chk" CHECK ("days" <> 0 AND "days" BETWEEN -365 AND 365),
    CONSTRAINT "LeaveBalanceAdjustment_year_chk" CHECK ("year" BETWEEN 2000 AND 2200),
    CONSTRAINT "LeaveBalanceAdjustment_reason_chk" CHECK (length(btrim("reason")) BETWEEN 1 AND 300),
    -- The HR head adjusts others, never their own balance.
    CONSTRAINT "LeaveBalanceAdjustment_not_self_chk" CHECK ("userId" <> "createdById")
);

CREATE UNIQUE INDEX "LeavePolicy_name_key" ON "LeavePolicy"("name");
CREATE INDEX "LeaveBalanceAdjustment_userId_year_idx" ON "LeaveBalanceAdjustment"("userId", "year");

ALTER TABLE "LeavePolicy" ADD CONSTRAINT "LeavePolicy_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LeaveBalanceAdjustment" ADD CONSTRAINT "LeaveBalanceAdjustment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LeaveBalanceAdjustment" ADD CONSTRAINT "LeaveBalanceAdjustment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LeaveBalanceAdjustment" ADD CONSTRAINT "LeaveBalanceAdjustment_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "LeavePolicy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
