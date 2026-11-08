-- Phase 4 slice 1: clients and sales invoices.
CREATE TYPE "ClientStatus" AS ENUM ('ACTIVE', 'INACTIVE');
CREATE TYPE "SalesInvoiceStatus" AS ENUM ('DRAFT', 'SENT', 'PARTIALLY_PAID', 'PAID', 'CANCELLED');

CREATE TABLE "Client" (
  "id" TEXT NOT NULL, "name" TEXT NOT NULL, "nameKey" TEXT NOT NULL, "email" TEXT, "phone" TEXT, "address" TEXT, "taxId" TEXT,
  "status" "ClientStatus" NOT NULL DEFAULT 'ACTIVE', "createdById" TEXT NOT NULL, "clientToken" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Client_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Client_nameKey_key" ON "Client"("nameKey");
CREATE UNIQUE INDEX "Client_clientToken_key" ON "Client"("clientToken");
ALTER TABLE "Client" ADD CONSTRAINT "Client_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "SalesInvoice" (
  "id" TEXT NOT NULL, "number" TEXT NOT NULL, "clientId" TEXT NOT NULL, "status" "SalesInvoiceStatus" NOT NULL DEFAULT 'DRAFT',
  "currency" TEXT NOT NULL, "issueDate" DATE NOT NULL, "dueDate" DATE NOT NULL, "discountBps" INTEGER NOT NULL DEFAULT 0,
  "subtotalMinor" INTEGER NOT NULL, "discountMinor" INTEGER NOT NULL, "taxMinor" INTEGER NOT NULL, "totalMinor" INTEGER NOT NULL,
  "paidMinor" INTEGER NOT NULL DEFAULT 0, "notes" TEXT, "createdById" TEXT NOT NULL, "clientToken" TEXT, "sentAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SalesInvoice_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SalesInvoice_discount_range" CHECK ("discountBps" BETWEEN 0 AND 10000),
  CONSTRAINT "SalesInvoice_amounts" CHECK ("subtotalMinor" >= 0 AND "discountMinor" >= 0 AND "taxMinor" >= 0 AND "totalMinor" > 0),
  CONSTRAINT "SalesInvoice_paid_range" CHECK ("paidMinor" >= 0 AND "paidMinor" <= "totalMinor"),
  CONSTRAINT "SalesInvoice_due_after_issue" CHECK ("dueDate" >= "issueDate")
);
CREATE UNIQUE INDEX "SalesInvoice_number_key" ON "SalesInvoice"("number");
CREATE UNIQUE INDEX "SalesInvoice_clientToken_key" ON "SalesInvoice"("clientToken");
CREATE INDEX "SalesInvoice_status_dueDate_idx" ON "SalesInvoice"("status", "dueDate");
CREATE INDEX "SalesInvoice_clientId_idx" ON "SalesInvoice"("clientId");
ALTER TABLE "SalesInvoice" ADD CONSTRAINT "SalesInvoice_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SalesInvoice" ADD CONSTRAINT "SalesInvoice_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "SalesInvoiceLine" (
  "id" TEXT NOT NULL, "invoiceId" TEXT NOT NULL, "position" INTEGER NOT NULL, "description" TEXT NOT NULL,
  "quantityMilli" INTEGER NOT NULL, "unitPriceMinor" INTEGER NOT NULL, "taxBps" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "SalesInvoiceLine_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SalesInvoiceLine_positive" CHECK ("quantityMilli" > 0 AND "unitPriceMinor" > 0 AND "taxBps" BETWEEN 0 AND 10000)
);
CREATE INDEX "SalesInvoiceLine_invoiceId_position_idx" ON "SalesInvoiceLine"("invoiceId", "position");
ALTER TABLE "SalesInvoiceLine" ADD CONSTRAINT "SalesInvoiceLine_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "SalesInvoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "SalesInvoiceEvent" (
  "id" TEXT NOT NULL, "invoiceId" TEXT NOT NULL, "actorId" TEXT NOT NULL, "action" TEXT NOT NULL, "fromStatus" TEXT, "toStatus" TEXT NOT NULL,
  "amountMinor" INTEGER, "comment" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SalesInvoiceEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SalesInvoiceEvent_invoiceId_createdAt_idx" ON "SalesInvoiceEvent"("invoiceId", "createdAt");
ALTER TABLE "SalesInvoiceEvent" ADD CONSTRAINT "SalesInvoiceEvent_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "SalesInvoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SalesInvoiceEvent" ADD CONSTRAINT "SalesInvoiceEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "DocCounter" ("key" TEXT NOT NULL, "next" INTEGER NOT NULL DEFAULT 1, CONSTRAINT "DocCounter_pkey" PRIMARY KEY ("key"));
