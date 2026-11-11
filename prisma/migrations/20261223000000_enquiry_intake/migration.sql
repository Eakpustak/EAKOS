-- V3 slice 5.1: public enquiry form. One table, no change to existing data.
-- The form counts recent attempts per network address, per email and overall to throttle abuse. It stores keyed hashes only
-- (see lib/enquiry.ts hashFor), so nothing here identifies a person if the table leaks. Existing rows need nothing.
CREATE TABLE "EnquiryAttempt" (
    "id" TEXT NOT NULL,
    "ipHash" TEXT NOT NULL,
    "emailHash" TEXT,
    "outcome" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EnquiryAttempt_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EnquiryAttempt_ipHash_createdAt_idx" ON "EnquiryAttempt"("ipHash", "createdAt");
CREATE INDEX "EnquiryAttempt_emailHash_createdAt_idx" ON "EnquiryAttempt"("emailHash", "createdAt");
CREATE INDEX "EnquiryAttempt_createdAt_idx" ON "EnquiryAttempt"("createdAt");

ALTER TABLE "EnquiryAttempt" ADD CONSTRAINT "EnquiryAttempt_outcome_chk" CHECK ("outcome" IN ('accepted', 'honeypot', 'invalid', 'failed'));
