-- What a deal is expected to be worth and when it should close (lib/deal-forecast.ts). Empty for every existing lead.
ALTER TABLE "Lead" ADD COLUMN "valueMinor" INTEGER, ADD COLUMN "valueCurrency" TEXT, ADD COLUMN "expectedCloseOn" TIMESTAMP(3);
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_value_chk" CHECK (("valueMinor" IS NULL) = ("valueCurrency" IS NULL) AND ("valueMinor" IS NULL OR "valueMinor" > 0));
