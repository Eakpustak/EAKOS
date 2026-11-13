import { Alert } from "./ui";
import { APP_TIME_ZONE, fmtDateTime } from "./tasks";
import { PRESENCE_LIMITS, PRESENCE_NOTICE, ago, presenceLabel, type PresenceStatusName } from "./presence";

const clock = new Intl.DateTimeFormat("en-GB", { timeZone: APP_TIME_ZONE, hour: "numeric", minute: "2-digit", hour12: true });
/** "9:42 am" in the company timezone. */
export const fmtClock = (d: Date): string => clock.format(d).replace(/\s?(am|pm)$/i, (_, m: string) => ` ${m.toLowerCase()}`);

export function PresenceBadge({ status }: { status: PresenceStatusName | "LEAVE" }) {
  return <span className={`badge pres-${status.toLowerCase()}`}>{status === "LEAVE" ? "On leave" : presenceLabel(status)}</span>;
}

/** "Just now / 12 min ago / 3 h ago", or the date and time when older; an em dash when never. */
export function LastSeen({ at, now }: { at: Date | null | undefined; now: Date }) {
  if (!at) return <span className="muted">Never</span>;
  const rel = ago(at, now);
  return <time dateTime={at.toISOString()} title={fmtDateTime(at)}>{rel ?? fmtDateTime(at)}</time>;
}

export function PresenceNotice({ own }: { own: boolean }) {
  return (
    <>
      <Alert kind="info">{own ? PRESENCE_NOTICE : PRESENCE_LIMITS}</Alert>
      {own && <p className="muted" style={{ margin: ".5rem 0 1rem" }}>{PRESENCE_LIMITS}</p>}
    </>
  );
}
