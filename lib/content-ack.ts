import { canPublishItem, isAudienceMember, type HubItem, type HubViewer } from "./hub";

/**
 * "I have read this" for hub items (policies above all). Pure: no database, no session.
 *
 *  - Whoever may publish the item can ask its audience to confirm. Nothing is asked by default.
 *  - A confirmation is for one version. `ackFromVersion` is the oldest version that still counts, so correcting a typo does not ask
 *    everyone again; "Ask again" moves it to the current version when the change matters.
 *  - Confirmations are never edited or removed. Who has not confirmed is shown only to whoever may publish the item.
 */
export type AckItem = HubItem & { version: number; ackFromVersion: number | null };

/** `latest`: the newest version this person confirmed, or null. */
export const hasRead = (i: Pick<AckItem, "ackFromVersion">, latest: number | null) => i.ackFromVersion !== null && latest !== null && latest >= i.ackFromVersion;
export const mustConfirm = (u: HubViewer, i: AckItem, latest: number | null) => i.status === "PUBLISHED" && i.ackFromVersion !== null && isAudienceMember(u, i) && !hasRead(i, latest);
export const canAskToConfirm = (u: HubViewer, i: HubItem) => i.status === "PUBLISHED" && canPublishItem(u, i);

/** Active people the item is addressed to. */
export const audienceWhere = (i: HubItem) => ({
  status: "ACTIVE" as const,
  ...(i.audienceScope === "ALL" ? {} : { memberships: { some: { departmentId: { in: i.audienceDepartmentIds } } } }),
});
