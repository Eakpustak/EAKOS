-- Project lifecycle: Planning -> Active -> On hold -> Completed -> Maintenance.
-- New enum values are added alone: PostgreSQL cannot use a new value in the same transaction that adds it, so the default
-- and constraints that use them are in the next migration.
ALTER TYPE "ProjectStatus" ADD VALUE IF NOT EXISTS 'PLANNING' BEFORE 'ACTIVE';
ALTER TYPE "ProjectStatus" ADD VALUE IF NOT EXISTS 'MAINTENANCE' BEFORE 'CANCELLED';
