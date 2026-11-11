-- EAKOS V3 phase 1, slice 1.1: link the records of one deal. Additive only: five nullable columns, five indexes, five FKs.
-- Nothing is backfilled and nothing is deleted; V2 rows keep NULL and keep working. SET NULL means removing a lead,
-- client or project never removes a quotation or an invoice.
ALTER TABLE "Lead" ADD COLUMN "clientId" TEXT;
ALTER TABLE "Quotation" ADD COLUMN "leadId" TEXT;
ALTER TABLE "SalesInvoice" ADD COLUMN "leadId" TEXT;
ALTER TABLE "SalesInvoice" ADD COLUMN "projectId" TEXT;

CREATE INDEX "Lead_clientId_idx" ON "Lead"("clientId");
CREATE INDEX "Quotation_leadId_idx" ON "Quotation"("leadId");
CREATE INDEX "SalesInvoice_leadId_idx" ON "SalesInvoice"("leadId");
CREATE INDEX "SalesInvoice_projectId_idx" ON "SalesInvoice"("projectId");

ALTER TABLE "Lead" ADD CONSTRAINT "Lead_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SalesInvoice" ADD CONSTRAINT "SalesInvoice_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SalesInvoice" ADD CONSTRAINT "SalesInvoice_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;
