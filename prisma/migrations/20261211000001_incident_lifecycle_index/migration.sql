-- One UNRESOLVED incident per monitor: resolved and closed incidents no longer count.
DROP INDEX "Incident_one_open_per_monitor";
CREATE UNIQUE INDEX "Incident_one_open_per_monitor" ON "Incident"("monitorId") WHERE "monitorId" IS NOT NULL AND "status" NOT IN ('RESOLVED', 'CLOSED');

-- A closed incident was resolved first, and both timestamps are set together with their status.
ALTER TABLE "Incident" ADD CONSTRAINT "Incident_closed_after_resolved" CHECK (("closedAt" IS NULL) = ("status" <> 'CLOSED') AND ("status" <> 'CLOSED' OR "resolvedAt" IS NOT NULL));
