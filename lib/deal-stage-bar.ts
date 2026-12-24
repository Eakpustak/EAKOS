/**
 * V3 slice 2.2: the stage bar on the deal page: Lead, Quote, Handover, Project, Invoice, each done, current or locked.
 * Pure. Derived on read, never stored. The deal's own stage drives it; the optional record facts only sharpen it, and a viewer who cannot
 * see a record passes false/null for it, so the bar never reveals more than the stage chip beside it already does.
 */
export type StepState = "done" | "current" | "locked";
export type StageStep = { key: "lead" | "quote" | "handover" | "project" | "invoice"; label: string; state: StepState };

export type StageBarInput = {
  stage: string;
  heldFromStage?: string | null;
  /** Facts from records the viewer may read. Unknown or hidden = false / null. */
  handoverAccepted?: boolean;
  projectStatus?: string | null;
  financial?: "none" | "invoiced" | "partially_paid" | "paid" | null;
};

const BEFORE_QUOTE = ["NEW", "RESEARCHING", "CONTACTED"];
const QUOTING = ["QUALIFIED", "MEETING", "PROPOSAL", "NEGOTIATION"];
const WON = ["WON", "DELIVERY", "COMPLETED"];

export function buildStageBar(i: StageBarInput): { steps: StageStep[]; note: string | null } {
  const paused = i.stage === "ON_HOLD";
  const closedOut = i.stage === "LOST" || i.stage === "CANCELLED";
  // A paused deal keeps the position it paused from (the stage it will resume to). One that lost its resume stage shows nothing reached.
  const at = paused ? i.heldFromStage ?? "" : i.stage;

  const projectDelivered = i.projectStatus === "COMPLETED" || i.projectStatus === "MAINTENANCE";
  const delivered = at === "COMPLETED" || projectDelivered;
  const inDelivery = at === "DELIVERY" || at === "COMPLETED" || !!i.projectStatus;

  const lead: StepState = closedOut ? "locked" : BEFORE_QUOTE.includes(at) ? "current" : QUOTING.includes(at) || WON.includes(at) ? "done" : "locked";
  const quote: StepState = closedOut ? "locked" : WON.includes(at) ? "done" : QUOTING.includes(at) ? "current" : "locked";
  const handover: StepState = closedOut ? "locked" : inDelivery || i.handoverAccepted ? "done" : at === "WON" ? "current" : "locked";
  const project: StepState = closedOut ? "locked" : delivered ? "done" : at === "DELIVERY" || (!!i.projectStatus && i.projectStatus !== "CANCELLED") ? "current" : "locked";
  const invoice: StepState =
    closedOut ? "locked" : i.financial === "paid" ? "done" : delivered || (i.financial && i.financial !== "none") ? "current" : "locked";

  const note = paused ? "Paused. The bar shows where the deal stood and where it will resume." : closedOut ? "This deal is closed. Nothing further is expected." : null;
  return {
    steps: [
      { key: "lead", label: "Lead", state: lead },
      { key: "quote", label: "Quote", state: quote },
      { key: "handover", label: "Handover", state: handover },
      { key: "project", label: "Project", state: project },
      { key: "invoice", label: "Invoice", state: invoice },
    ],
    note,
  };
}
