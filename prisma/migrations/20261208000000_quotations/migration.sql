-- V2 Phase 4.2: sales quotations. A quotation converts into a DRAFT sales invoice (one invoice per quotation).
CREATE TYPE "QuotationStatus" AS ENUM ('DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'CONVERTED');

CREATE TABLE "Quotation" (
  "id" TEXT NOT NULL, "number" TEXT NOT NULL, "clientId" TEXT NOT NULL, "status" "QuotationStatus" NOT NULL DEFAULT 'DRAFT',
  "currency" TEXT NOT NULL, "issueDate" DATE NOT NULL, "validUntil" DATE NOT NULL, "discountBps" INTEGER NOT NULL DEFAULT 0,
  "subtotalMinor" INTEGER NOT NULL, "discountMinor" INTEGER NOT NULL, "taxMinor" INTEGER NOT NULL, "totalMinor" INTEGER NOT NULL,
  "terms" TEXT, "notes" TEXT, "createdById" TEXT NOT NULL, "clientToken" TEXT, "sentAt" TIMESTAMP(3), "decidedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Quotation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Quotation_discount_range" CHECK ("discountBps" BETWEEN 0 AND 10000),
  CONSTRAINT "Quotation_amounts" CHECK ("subtotalMinor" >= 0 AND "discountMinor" >= 0 AND "taxMinor" >= 0 AND "totalMinor" > 0),
  CONSTRAINT "Quotation_valid_after_issue" CHECK ("validUntil" >= "issueDate"),
  -- sentAt is set from the moment it is sent; decidedAt exactly when the client accepted or rejected it (CONVERTED came from ACCEPTED, so it keeps it).
  CONSTRAINT "Quotation_sent_stamp" CHECK (("status" = 'DRAFT') = ("sentAt" IS NULL)),
  CONSTRAINT "Quotation_decided_stamp" CHECK (("status" IN ('ACCEPTED', 'REJECTED', 'CONVERTED')) = ("decidedAt" IS NOT NULL))
);
CREATE UNIQUE INDEX "Quotation_number_key" ON "Quotation"("number");
CREATE UNIQUE INDEX "Quotation_clientToken_key" ON "Quotation"("clientToken");
CREATE INDEX "Quotation_status_validUntil_idx" ON "Quotation"("status", "validUntil");
CREATE INDEX "Quotation_clientId_idx" ON "Quotation"("clientId");
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "QuotationLine" (
  "id" TEXT NOT NULL, "quotationId" TEXT NOT NULL, "position" INTEGER NOT NULL, "description" TEXT NOT NULL,
  "quantityMilli" INTEGER NOT NULL, "unitPriceMinor" INTEGER NOT NULL, "taxBps" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "QuotationLine_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "QuotationLine_positive" CHECK ("quantityMilli" > 0 AND "unitPriceMinor" > 0 AND "taxBps" BETWEEN 0 AND 10000)
);
CREATE INDEX "QuotationLine_quotationId_position_idx" ON "QuotationLine"("quotationId", "position");
ALTER TABLE "QuotationLine" ADD CONSTRAINT "QuotationLine_quotationId_fkey" FOREIGN KEY ("quotationId") REFERENCES "Quotation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "QuotationEvent" (
  "id" TEXT NOT NULL, "quotationId" TEXT NOT NULL, "actorId" TEXT NOT NULL, "action" TEXT NOT NULL, "fromStatus" TEXT, "toStatus" TEXT NOT NULL,
  "comment" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "QuotationEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "QuotationEvent_quotationId_createdAt_idx" ON "QuotationEvent"("quotationId", "createdAt");
ALTER TABLE "QuotationEvent" ADD CONSTRAINT "QuotationEvent_quotationId_fkey" FOREIGN KEY ("quotationId") REFERENCES "Quotation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "QuotationEvent" ADD CONSTRAINT "QuotationEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- An invoice may record the quotation it was made from; UNIQUE means a quotation can be converted at most once.
ALTER TABLE "SalesInvoice" ADD COLUMN "quotationId" TEXT;
CREATE UNIQUE INDEX "SalesInvoice_quotationId_key" ON "SalesInvoice"("quotationId");
ALTER TABLE "SalesInvoice" ADD CONSTRAINT "SalesInvoice_quotationId_fkey" FOREIGN KEY ("quotationId") REFERENCES "Quotation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
