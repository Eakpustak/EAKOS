-- Employee documents: explicit visibility and an optional expiry date.
-- Existing documents keep today's behaviour (HR head + the employee), so they become EMPLOYEE.
CREATE TYPE "DocumentVisibility" AS ENUM ('PRIVATE', 'EMPLOYEE', 'ORGANIZATION');
ALTER TABLE "EmployeeDocument" ADD COLUMN "visibility" "DocumentVisibility" NOT NULL DEFAULT 'EMPLOYEE';
ALTER TABLE "EmployeeDocument" ADD COLUMN "expiresOn" DATE;
CREATE INDEX "EmployeeDocument_visibility_idx" ON "EmployeeDocument"("visibility");
CREATE INDEX "EmployeeDocument_expiresOn_idx" ON "EmployeeDocument"("expiresOn");
