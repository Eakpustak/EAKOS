-- V2 Phase 4.3: one company-wide template for printed invoices and quotations (details, accent colour, footer, payment info, default quotation terms, numbering).
-- Single row. A missing row means the built-in defaults, which reproduce the numbers already issued, so nothing is inserted here.
CREATE TABLE "DocTemplate" (
  "id" TEXT NOT NULL DEFAULT 'default', "companyName" TEXT NOT NULL, "tagline" TEXT, "address" TEXT, "email" TEXT, "phone" TEXT, "taxId" TEXT,
  "footerText" TEXT, "paymentInfo" TEXT, "quoteTerms" TEXT,
  "accentColor" TEXT NOT NULL DEFAULT '#1F4E79', "invoicePrefix" TEXT NOT NULL DEFAULT 'INV', "quotePrefix" TEXT NOT NULL DEFAULT 'QUO',
  "numberYear" BOOLEAN NOT NULL DEFAULT true, "numberDigits" INTEGER NOT NULL DEFAULT 4,
  "version" INTEGER NOT NULL DEFAULT 1, "updatedById" TEXT NOT NULL, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DocTemplate_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DocTemplate_single_row" CHECK ("id" = 'default'),
  CONSTRAINT "DocTemplate_company" CHECK (char_length(btrim("companyName")) BETWEEN 1 AND 120),
  CONSTRAINT "DocTemplate_lengths" CHECK (
    (char_length("tagline") <= 160 OR "tagline" IS NULL) AND (char_length("address") <= 300 OR "address" IS NULL) AND
    (char_length("email") <= 120 OR "email" IS NULL) AND (char_length("phone") <= 120 OR "phone" IS NULL) AND (char_length("taxId") <= 40 OR "taxId" IS NULL) AND
    (char_length("footerText") <= 300 OR "footerText" IS NULL) AND (char_length("paymentInfo") <= 600 OR "paymentInfo" IS NULL) AND
    (char_length("quoteTerms") <= 2000 OR "quoteTerms" IS NULL)),
  CONSTRAINT "DocTemplate_accent" CHECK ("accentColor" ~ '^#[0-9A-F]{6}$'),
  CONSTRAINT "DocTemplate_prefixes" CHECK ("invoicePrefix" ~ '^[A-Z]{2,10}$' AND "quotePrefix" ~ '^[A-Z]{2,10}$' AND "invoicePrefix" <> "quotePrefix"),
  CONSTRAINT "DocTemplate_digits" CHECK ("numberDigits" BETWEEN 3 AND 8),
  CONSTRAINT "DocTemplate_version" CHECK ("version" >= 1)
);
ALTER TABLE "DocTemplate" ADD CONSTRAINT "DocTemplate_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
