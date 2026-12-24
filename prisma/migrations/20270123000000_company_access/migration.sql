-- Read access to the company overview for founders and advisors (lib/company-access.ts). Rows are ended, never deleted.
CREATE TABLE "CompanyAccess" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "areas" TEXT[],
    "reason" TEXT NOT NULL,
    "endsOn" DATE,
    "grantedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,
    CONSTRAINT "CompanyAccess_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CompanyAccess_kind_chk" CHECK ("kind" IN ('FOUNDER', 'ADVISOR')),
    CONSTRAINT "CompanyAccess_areas_chk" CHECK (cardinality("areas") > 0 AND "areas" <@ ARRAY['WORK', 'PROJECTS', 'DEALS']),
    CONSTRAINT "CompanyAccess_advisor_ends_chk" CHECK ("kind" <> 'ADVISOR' OR "endsOn" IS NOT NULL),
    CONSTRAINT "CompanyAccess_not_self_chk" CHECK ("grantedById" <> "userId")
);
CREATE INDEX "CompanyAccess_userId_idx" ON "CompanyAccess"("userId");
-- One at a time per person; an expired one is ended when the next is given.
CREATE UNIQUE INDEX "CompanyAccess_one_open_key" ON "CompanyAccess"("userId") WHERE "revokedAt" IS NULL;
ALTER TABLE "CompanyAccess" ADD CONSTRAINT "CompanyAccess_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CompanyAccess" ADD CONSTRAINT "CompanyAccess_grantedById_fkey" FOREIGN KEY ("grantedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CompanyAccess" ADD CONSTRAINT "CompanyAccess_revokedById_fkey" FOREIGN KEY ("revokedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
