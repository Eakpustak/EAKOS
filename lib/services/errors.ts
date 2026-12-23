/**
 * What a service throws when it refuses. `message` is written for the person and is safe to show anywhere (web page or Discord);
 * the cause of a FAILED error is logged on the server and never shown.
 *
 * NOT_FOUND covers "missing" and "not yours to see" alike, so ids cannot be probed.
 */
export type ServiceErrorCode = "INVALID" | "NOT_FOUND" | "FORBIDDEN" | "STALE" | "FAILED";

export class ServiceError extends Error {
  constructor(readonly code: ServiceErrorCode, message: string, readonly field: string | null = null) {
    super(message);
    this.name = "ServiceError";
  }
}
