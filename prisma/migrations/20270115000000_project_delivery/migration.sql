-- Project health, risks and deliverables (lib/project-delivery.ts). Existing projects have none of these and work as before.
ALTER TABLE "Project" ADD COLUMN "health" TEXT, ADD COLUMN "healthNote" TEXT, ADD COLUMN "healthAt" TIMESTAMP(3);
ALTER TABLE "Project" ADD CONSTRAINT "Project_health_chk" CHECK ("health" IS NULL OR "health" IN ('ON_TRACK', 'AT_RISK', 'OFF_TRACK'));

CREATE TABLE "ProjectRisk" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "plan" TEXT,
    "level" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "raisedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "outcome" TEXT,
    "clientToken" TEXT NOT NULL,
    CONSTRAINT "ProjectRisk_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ProjectRisk_level_chk" CHECK ("level" IN ('LOW', 'MEDIUM', 'HIGH')),
    CONSTRAINT "ProjectRisk_closed_chk" CHECK (("closedAt" IS NULL) = ("outcome" IS NULL))
);
CREATE UNIQUE INDEX "ProjectRisk_clientToken_key" ON "ProjectRisk"("clientToken");
CREATE INDEX "ProjectRisk_projectId_closedAt_idx" ON "ProjectRisk"("projectId", "closedAt");
ALTER TABLE "ProjectRisk" ADD CONSTRAINT "ProjectRisk_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectRisk" ADD CONSTRAINT "ProjectRisk_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProjectRisk" ADD CONSTRAINT "ProjectRisk_raisedById_fkey" FOREIGN KEY ("raisedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "Deliverable" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PLANNED',
    "dueAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "clientToken" TEXT NOT NULL,
    CONSTRAINT "Deliverable_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Deliverable_status_chk" CHECK ("status" IN ('PLANNED', 'DELIVERED', 'ACCEPTED', 'DROPPED')),
    CONSTRAINT "Deliverable_delivered_chk" CHECK (("deliveredAt" IS NOT NULL) = ("status" IN ('DELIVERED', 'ACCEPTED'))),
    CONSTRAINT "Deliverable_accepted_chk" CHECK (("acceptedAt" IS NOT NULL) = ("status" = 'ACCEPTED'))
);
CREATE UNIQUE INDEX "Deliverable_clientToken_key" ON "Deliverable"("clientToken");
CREATE INDEX "Deliverable_projectId_status_idx" ON "Deliverable"("projectId", "status");
ALTER TABLE "Deliverable" ADD CONSTRAINT "Deliverable_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
