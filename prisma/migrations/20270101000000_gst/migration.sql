-- GST invoices (lib/gst.ts): a company switch, client state, HSN/SAC per line, and the GST facts fixed on each invoice.
-- Additive only: nullable columns and one defaulted boolean (false = GST off, the old behaviour).

ALTER TABLE "DocTemplate" ADD COLUMN "gstEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "DocTemplate" ADD COLUMN "gstStateCode" TEXT;
ALTER TABLE "Client" ADD COLUMN "stateCode" TEXT;
ALTER TABLE "SalesInvoice" ADD COLUMN "gstMode" TEXT;
ALTER TABLE "SalesInvoice" ADD COLUMN "placeOfSupply" TEXT;
ALTER TABLE "SalesInvoice" ADD COLUMN "sellerGstin" TEXT;
ALTER TABLE "SalesInvoice" ADD COLUMN "buyerGstin" TEXT;
ALTER TABLE "SalesInvoiceLine" ADD COLUMN "hsnSac" TEXT;
ALTER TABLE "QuotationLine" ADD COLUMN "hsnSac" TEXT;

ALTER TABLE "DocTemplate" ADD CONSTRAINT "DocTemplate_gst_state_chk" CHECK ("gstStateCode" IS NULL OR "gstStateCode" ~ '^[0-9]{2}$');
ALTER TABLE "Client" ADD CONSTRAINT "Client_state_chk" CHECK ("stateCode" IS NULL OR "stateCode" ~ '^[0-9]{2}$');
ALTER TABLE "SalesInvoice" ADD CONSTRAINT "SalesInvoice_gst_chk" CHECK (
  ("gstMode" IS NULL AND "placeOfSupply" IS NULL AND "sellerGstin" IS NULL)
  OR ("gstMode" IN ('INTRA', 'INTER') AND "placeOfSupply" ~ '^[0-9]{2}$' AND "sellerGstin" IS NOT NULL)
);
ALTER TABLE "SalesInvoiceLine" ADD CONSTRAINT "SalesInvoiceLine_hsn_chk" CHECK ("hsnSac" IS NULL OR "hsnSac" ~ '^[0-9]{4}([0-9]{2}){0,2}$');
ALTER TABLE "QuotationLine" ADD CONSTRAINT "QuotationLine_hsn_chk" CHECK ("hsnSac" IS NULL OR "hsnSac" ~ '^[0-9]{4}([0-9]{2}){0,2}$');
