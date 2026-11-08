-- Employee profile: designation and joining date (both optional).
ALTER TABLE "User"
  ADD COLUMN "designation" TEXT,
  ADD COLUMN "joinedOn" TIMESTAMP(3);

ALTER TABLE "User"
  ADD CONSTRAINT "User_designation_length" CHECK ("designation" IS NULL OR (char_length("designation") BETWEEN 1 AND 80));
