import { canManageProject, isProjectOpen, type ProjectLike, type ProjectViewer } from "./projects";

/**
 * How a project is going: health, risks and deliverables. Pure: no database, no session.
 *
 *  - Health is what the project's manager says, with the reason unless it is on track. It is never calculated.
 *  - Anyone on the project may raise a risk. It has one owner, and is closed by that person or a manager, saying how it ended.
 *  - A deliverable goes planned -> delivered -> accepted. Accepting records who accepted it (usually the client) and how.
 *  - A project with deliverables is completed only when each is accepted or dropped. Projects without any are not affected.
 */
export const HEALTHS = ["ON_TRACK", "AT_RISK", "OFF_TRACK"] as const;
export const HEALTH_LABEL: Record<string, string> = { ON_TRACK: "On track", AT_RISK: "At risk", OFF_TRACK: "Off track" };
export const RISK_LEVELS = ["LOW", "MEDIUM", "HIGH"] as const;
export const RISK_LEVEL_LABEL: Record<string, string> = { LOW: "Low", MEDIUM: "Medium", HIGH: "High" };
export const DELIVERABLE_STATUSES = ["PLANNED", "DELIVERED", "ACCEPTED", "DROPPED"] as const;
export type DeliverableStatus = (typeof DELIVERABLE_STATUSES)[number];
export const DELIVERABLE_LABEL: Record<string, string> = { PLANNED: "Planned", DELIVERED: "Delivered", ACCEPTED: "Accepted", DROPPED: "Dropped" };
export const DELIVERY_NOTE_MAX = 1000;

/** Each allowed step: its button, whether it needs a note and what the note is for. */
export type DeliverableStep = { to: DeliverableStatus; label: string; ask: string; required: boolean; event: string };
const STEPS: Record<DeliverableStatus, DeliverableStep[]> = {
  PLANNED: [
    { to: "DELIVERED", label: "Mark delivered", ask: "Where it is, or how it was sent", required: false, event: "deliverable_delivered" },
    { to: "DROPPED", label: "Drop", ask: "Why it is no longer needed", required: true, event: "deliverable_dropped" },
  ],
  DELIVERED: [
    { to: "ACCEPTED", label: "Record acceptance", ask: "Who accepted it, and how (for example: email from the client on 3 March)", required: true, event: "deliverable_accepted" },
    { to: "PLANNED", label: "Changes needed", ask: "What has to change", required: true, event: "deliverable_changes" },
  ],
  ACCEPTED: [],
  DROPPED: [{ to: "PLANNED", label: "Bring back", ask: "Why it is needed after all", required: true, event: "deliverable_restored" }],
};
export const deliverableSteps = (status: string): DeliverableStep[] => (Object.prototype.hasOwnProperty.call(STEPS, status) ? STEPS[status as DeliverableStatus] : []);
export const UNFINISHED_DELIVERABLE: DeliverableStatus[] = ["PLANNED", "DELIVERED"];

export const canCloseRisk = (u: ProjectViewer, p: ProjectLike, r: { ownerId: string }) => isProjectOpen(p.status) && (r.ownerId === u.id || canManageProject(u, p));

const EVENT_TEXT: Record<string, string> = {
  health: "Health updated", risk_raised: "Risk raised", risk_closed: "Risk closed", deliverable_added: "Deliverable added", deliverable_delivered: "Delivered",
  deliverable_accepted: "Accepted", deliverable_changes: "Changes needed on a deliverable", deliverable_dropped: "Deliverable dropped", deliverable_restored: "Deliverable brought back",
  change_approved: "Change approved", change_rejected: "Change rejected",
};
/** A line for the project history. */
export const deliveryEventText = (type: string): string | null => (Object.prototype.hasOwnProperty.call(EVENT_TEXT, type) ? EVENT_TEXT[type] : null);
