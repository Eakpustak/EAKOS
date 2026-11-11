-- V3 slice 1.2: four new lead stages. Enum values are added alone: PostgreSQL cannot use a new value in the same
-- transaction that adds it, so the columns and constraints that use them are in the next migration.
ALTER TYPE "LeadStage" ADD VALUE IF NOT EXISTS 'ON_HOLD' AFTER 'PROPOSAL';
ALTER TYPE "LeadStage" ADD VALUE IF NOT EXISTS 'DELIVERY' AFTER 'WON';
ALTER TYPE "LeadStage" ADD VALUE IF NOT EXISTS 'COMPLETED' AFTER 'DELIVERY';
ALTER TYPE "LeadStage" ADD VALUE IF NOT EXISTS 'CANCELLED' AFTER 'LOST';
