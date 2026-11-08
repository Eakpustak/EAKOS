-- Configurable project roles; every project member has exactly one role from the list.
CREATE TABLE "ProjectRole" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ProjectRole_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ProjectRole_name_length" CHECK (char_length("name") BETWEEN 2 AND 40)
);
CREATE UNIQUE INDEX "ProjectRole_nameKey_key" ON "ProjectRole"("nameKey");

INSERT INTO "ProjectRole" ("id", "name", "nameKey", "sortOrder") VALUES
  ('prole_manager',  'Project Manager', 'project manager', 10),
  ('prole_developer','Developer',       'developer',       20),
  ('prole_designer', 'Designer',        'designer',        30),
  ('prole_tester',   'Tester',          'tester',          40),
  ('prole_reviewer', 'Reviewer',        'reviewer',        50),
  ('prole_stake',    'Stakeholder',     'stakeholder',     60),
  ('prole_member',   'Member',          'member',          70);

-- Existing members keep working: they become plain "Member" until someone assigns a real role.
ALTER TABLE "ProjectMember" ADD COLUMN "roleId" TEXT;
UPDATE "ProjectMember" SET "roleId" = 'prole_member';
ALTER TABLE "ProjectMember" ALTER COLUMN "roleId" SET NOT NULL;
ALTER TABLE "ProjectMember" ADD CONSTRAINT "ProjectMember_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "ProjectRole"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "ProjectMember_roleId_idx" ON "ProjectMember"("roleId");
