-- Holiday calendar: a type for filtering, and yearly recurrence (same month/day in later years).
CREATE TYPE "HolidayType" AS ENUM ('PUBLIC', 'COMPANY', 'OPTIONAL');
ALTER TABLE "Holiday" ADD COLUMN "type" "HolidayType" NOT NULL DEFAULT 'COMPANY';
ALTER TABLE "Holiday" ADD COLUMN "recurring" BOOLEAN NOT NULL DEFAULT false;
-- A yearly repeat of 29 Feb has no meaning in most years, so it is refused at the database too.
ALTER TABLE "Holiday" ADD CONSTRAINT "Holiday_recurring_not_feb29"
  CHECK (NOT ("recurring" AND EXTRACT(MONTH FROM "date") = 2 AND EXTRACT(DAY FROM "date") = 29));
