-- Three optional steps in the pipeline (lib/workflow.ts). On their own: PostgreSQL cannot use a new value in the transaction that adds it.
ALTER TYPE "LeadStage" ADD VALUE IF NOT EXISTS 'RESEARCHING' AFTER 'NEW';
ALTER TYPE "LeadStage" ADD VALUE IF NOT EXISTS 'MEETING' AFTER 'QUALIFIED';
ALTER TYPE "LeadStage" ADD VALUE IF NOT EXISTS 'NEGOTIATION' AFTER 'PROPOSAL';
