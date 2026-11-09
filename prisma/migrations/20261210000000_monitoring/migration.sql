-- V2 Phase 5 slice 1: Uptime Kuma monitoring (monitors, state-change history), incidents opened automatically, incident links in notifications.
-- Incident.reporterId and IncidentEvent.actorId become nullable for AUTOMATIC records only; the CHECKs below keep human records fully attributed.

CREATE TYPE "MonitorStatus" AS ENUM ('UNKNOWN', 'UP', 'DOWN', 'MAINTENANCE');

CREATE TABLE "Monitor" (
  "id" TEXT NOT NULL, "externalId" TEXT NOT NULL, "name" TEXT NOT NULL, "url" TEXT, "kind" TEXT,
  "status" "MonitorStatus" NOT NULL DEFAULT 'UNKNOWN',
  "lastStatusChangeAt" TIMESTAMP(3), "lastEventAt" TIMESTAMP(3), "lastPingMs" INTEGER,
  "severity" "IncidentSeverity" NOT NULL DEFAULT 'HIGH', "autoIncidents" BOOLEAN NOT NULL DEFAULT true,
  "assetId" TEXT, "projectId" TEXT, "departmentId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Monitor_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Monitor_externalId_shape" CHECK ("externalId" ~ '^[0-9A-Za-z_-]{1,64}$'),
  CONSTRAINT "Monitor_name_len" CHECK (char_length(btrim("name")) BETWEEN 1 AND 200),
  CONSTRAINT "Monitor_url_len" CHECK ("url" IS NULL OR char_length("url") <= 200),
  CONSTRAINT "Monitor_kind_len" CHECK ("kind" IS NULL OR char_length("kind") <= 30),
  CONSTRAINT "Monitor_ping" CHECK ("lastPingMs" IS NULL OR "lastPingMs" >= 0)
);

CREATE TABLE "MonitorEvent" (
  "id" TEXT NOT NULL, "monitorId" TEXT NOT NULL, "status" TEXT NOT NULL, "previousStatus" TEXT,
  "occurredAt" TIMESTAMP(3) NOT NULL, "message" TEXT, "pingMs" INTEGER, "dedupeKey" TEXT NOT NULL,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MonitorEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MonitorEvent_status" CHECK ("status" IN ('UP', 'DOWN', 'PENDING', 'MAINTENANCE')),
  CONSTRAINT "MonitorEvent_previous" CHECK ("previousStatus" IS NULL OR ("previousStatus" IN ('UNKNOWN', 'UP', 'DOWN', 'MAINTENANCE') AND "status" <> 'PENDING')),
  CONSTRAINT "MonitorEvent_message_len" CHECK ("message" IS NULL OR char_length("message") <= 500),
  CONSTRAINT "MonitorEvent_ping" CHECK ("pingMs" IS NULL OR "pingMs" >= 0)
);

CREATE UNIQUE INDEX "Monitor_externalId_key" ON "Monitor"("externalId");
CREATE INDEX "Monitor_status_idx" ON "Monitor"("status");
CREATE INDEX "Monitor_assetId_idx" ON "Monitor"("assetId");
CREATE UNIQUE INDEX "MonitorEvent_dedupeKey_key" ON "MonitorEvent"("dedupeKey");
CREATE INDEX "MonitorEvent_monitorId_occurredAt_idx" ON "MonitorEvent"("monitorId", "occurredAt");

ALTER TABLE "Monitor" ADD CONSTRAINT "Monitor_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "TechAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Monitor" ADD CONSTRAINT "Monitor_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Monitor" ADD CONSTRAINT "Monitor_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "MonitorEvent" ADD CONSTRAINT "MonitorEvent_monitorId_fkey" FOREIGN KEY ("monitorId") REFERENCES "Monitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Incidents: optional reporter / actor (automatic records), link to the monitor that opened them.
ALTER TABLE "Incident" ALTER COLUMN "reporterId" DROP NOT NULL;
ALTER TABLE "Incident" ADD COLUMN "monitorId" TEXT;
ALTER TABLE "IncidentEvent" ALTER COLUMN "actorId" DROP NOT NULL;
ALTER TABLE "Notification" ADD COLUMN "incidentId" TEXT;

CREATE INDEX "Incident_monitorId_status_idx" ON "Incident"("monitorId", "status");
-- At most ONE unresolved incident per monitor, whatever the timing of concurrent webhook deliveries. (Prisma cannot express a partial index; do not drop it.)
CREATE UNIQUE INDEX "Incident_one_open_per_monitor" ON "Incident"("monitorId") WHERE "monitorId" IS NOT NULL AND "status" <> 'RESOLVED';

ALTER TABLE "Incident" ADD CONSTRAINT "Incident_reporter_or_monitor" CHECK ("reporterId" IS NOT NULL OR "monitorId" IS NOT NULL);
ALTER TABLE "IncidentEvent" ADD CONSTRAINT "IncidentEvent_actor_or_automatic" CHECK ("actorId" IS NOT NULL OR "action" IN ('detected', 'recovered'));

ALTER TABLE "Incident" ADD CONSTRAINT "Incident_monitorId_fkey" FOREIGN KEY ("monitorId") REFERENCES "Monitor"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "Incident"("id") ON DELETE CASCADE ON UPDATE CASCADE;
