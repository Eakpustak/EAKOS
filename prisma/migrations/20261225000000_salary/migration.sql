-- Salary maintenance, salary structure and monthly payslip tracking (docs/SALARY.md). Administrative record-keeping only: not statutory payroll.
CREATE TYPE "PayslipStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'PAID', 'VOID');

CREATE TABLE "SalaryRevision" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "currency" TEXT NOT NULL,
    "basicMinor" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "clientToken" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SalaryRevision_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SalaryComponent" (
    "id" TEXT NOT NULL,
    "revisionId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    CONSTRAINT "SalaryComponent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Payslip" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "status" "PayslipStatus" NOT NULL DEFAULT 'DRAFT',
    "currency" TEXT NOT NULL,
    "basicMinor" INTEGER NOT NULL,
    "allowancesMinor" INTEGER NOT NULL,
    "deductionsMinor" INTEGER NOT NULL,
    "grossMinor" INTEGER NOT NULL,
    "unpaidLeaveDays" INTEGER NOT NULL,
    "daysInMonth" INTEGER NOT NULL,
    "lopMinor" INTEGER NOT NULL,
    "netMinor" INTEGER NOT NULL,
    "lines" JSONB NOT NULL,
    "revisionId" TEXT,
    "createdById" TEXT NOT NULL,
    "publishedById" TEXT,
    "publishedAt" TIMESTAMP(3),
    "paidById" TEXT,
    "paidAt" TIMESTAMP(3),
    "paymentRef" TEXT,
    "voidedById" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Payslip_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "Notification" ADD COLUMN "payslipId" TEXT;

CREATE UNIQUE INDEX "SalaryRevision_clientToken_key" ON "SalaryRevision"("clientToken");
CREATE INDEX "SalaryRevision_employeeId_effectiveFrom_idx" ON "SalaryRevision"("employeeId", "effectiveFrom");
CREATE INDEX "SalaryComponent_revisionId_position_idx" ON "SalaryComponent"("revisionId", "position");
CREATE INDEX "Payslip_employeeId_period_idx" ON "Payslip"("employeeId", "period");
CREATE INDEX "Payslip_period_status_idx" ON "Payslip"("period", "status");
-- One live payslip per person and month; a voided one frees the month for a corrected payslip.
CREATE UNIQUE INDEX "Payslip_employee_period_live_key" ON "Payslip"("employeeId", "period") WHERE "status" <> 'VOID';

ALTER TABLE "SalaryRevision" ADD CONSTRAINT "SalaryRevision_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SalaryRevision" ADD CONSTRAINT "SalaryRevision_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SalaryComponent" ADD CONSTRAINT "SalaryComponent_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "SalaryRevision"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Payslip" ADD CONSTRAINT "Payslip_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Payslip" ADD CONSTRAINT "Payslip_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Payslip" ADD CONSTRAINT "Payslip_publishedById_fkey" FOREIGN KEY ("publishedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Payslip" ADD CONSTRAINT "Payslip_paidById_fkey" FOREIGN KEY ("paidById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Payslip" ADD CONSTRAINT "Payslip_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Payslip" ADD CONSTRAINT "Payslip_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "SalaryRevision"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_payslipId_fkey" FOREIGN KEY ("payslipId") REFERENCES "Payslip"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Invariants enforced by the database, not only the UI.
ALTER TABLE "SalaryRevision" ADD CONSTRAINT "SalaryRevision_amount_chk" CHECK ("basicMinor" > 0 AND "basicMinor" <= 1000000000);
ALTER TABLE "SalaryRevision" ADD CONSTRAINT "SalaryRevision_currency_chk" CHECK ("currency" IN ('INR', 'USD', 'EUR', 'GBP'));
ALTER TABLE "SalaryRevision" ADD CONSTRAINT "SalaryRevision_reason_chk" CHECK (length(btrim("reason")) >= 3);
ALTER TABLE "SalaryComponent" ADD CONSTRAINT "SalaryComponent_kind_chk" CHECK ("kind" IN ('ALLOWANCE', 'DEDUCTION'));
ALTER TABLE "SalaryComponent" ADD CONSTRAINT "SalaryComponent_amount_chk" CHECK ("amountMinor" > 0 AND "amountMinor" <= 1000000000 AND length(btrim("name")) > 0);
ALTER TABLE "Payslip" ADD CONSTRAINT "Payslip_period_chk" CHECK ("period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
ALTER TABLE "Payslip" ADD CONSTRAINT "Payslip_currency_chk" CHECK ("currency" IN ('INR', 'USD', 'EUR', 'GBP'));
ALTER TABLE "Payslip" ADD CONSTRAINT "Payslip_figures_chk" CHECK (
  "basicMinor" > 0 AND "allowancesMinor" >= 0 AND "deductionsMinor" >= 0 AND "lopMinor" >= 0 AND "netMinor" >= 0
  AND "grossMinor" = "basicMinor" + "allowancesMinor"
  AND "netMinor" = "grossMinor" - "lopMinor" - "deductionsMinor"
  AND "daysInMonth" BETWEEN 28 AND 31 AND "unpaidLeaveDays" BETWEEN 0 AND "daysInMonth"
);
ALTER TABLE "Payslip" ADD CONSTRAINT "Payslip_published_chk" CHECK (
  ("status" IN ('PUBLISHED', 'PAID')) = ("publishedAt" IS NOT NULL AND "publishedById" IS NOT NULL) OR "status" = 'VOID'
);
ALTER TABLE "Payslip" ADD CONSTRAINT "Payslip_paid_chk" CHECK (
  ("status" = 'PAID') = ("paidAt" IS NOT NULL AND "paidById" IS NOT NULL AND length(btrim(coalesce("paymentRef", ''))) >= 3)
);
ALTER TABLE "Payslip" ADD CONSTRAINT "Payslip_void_chk" CHECK (
  ("status" = 'VOID') = ("voidedAt" IS NOT NULL AND "voidedById" IS NOT NULL AND length(btrim(coalesce("voidReason", ''))) >= 3)
);
