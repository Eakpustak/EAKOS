-- Payment reminders (lib/invoice-reminders.ts): a log of reminders sent, and notifications that point at a sales invoice.
-- Additive only.

ALTER TABLE "Notification" ADD COLUMN "salesInvoiceId" TEXT;
CREATE INDEX "Notification_salesInvoiceId_idx" ON "Notification"("salesInvoiceId");
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_salesInvoiceId_fkey" FOREIGN KEY ("salesInvoiceId") REFERENCES "SalesInvoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "InvoiceReminder" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SENT',
    "sentTo" TEXT,
    "error" TEXT,
    "sentById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "InvoiceReminder_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "InvoiceReminder_channel_chk" CHECK ("channel" IN ('email', 'internal')),
    CONSTRAINT "InvoiceReminder_status_chk" CHECK ("status" IN ('SENDING', 'SENT', 'FAILED'))
);
CREATE UNIQUE INDEX "InvoiceReminder_invoiceId_stage_channel_key" ON "InvoiceReminder"("invoiceId", "stage", "channel");
CREATE INDEX "InvoiceReminder_createdAt_idx" ON "InvoiceReminder"("createdAt");
ALTER TABLE "InvoiceReminder" ADD CONSTRAINT "InvoiceReminder_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "SalesInvoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
