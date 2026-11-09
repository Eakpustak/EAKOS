import { ingestEvent } from "@/lib/monitoring-ingest";
import { MAX_BODY_BYTES, extractToken, parseKumaPayload, tokenMatches } from "@/lib/monitoring";

export const dynamic = "force-dynamic";

const json = (body: Record<string, unknown>, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Webhook for Uptime Kuma (Settings > Notifications > Webhook, JSON preset). Not behind the sign-in: it is authenticated by the shared
 * secret KUMA_WEBHOOK_SECRET instead. Without that secret the endpoint is switched off.
 */
export async function POST(req: Request) {
  const secret = process.env.KUMA_WEBHOOK_SECRET;
  if (!secret) return json({ error: "disabled" }, 404);
  // Check the secret BEFORE reading or parsing anything the caller sent.
  if (!tokenMatches(extractToken(req.headers, new URL(req.url).search), secret)) return json({ error: "unauthorized" }, 401);

  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return json({ error: "too large" }, 413);
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) return json({ error: "too large" }, 413);
  let body: unknown;
  try { body = JSON.parse(text); } catch { return json({ error: "invalid json" }, 400); }

  const parsed = parseKumaPayload(body);
  if (!parsed.ok) return json({ error: parsed.error }, 400);
  if (parsed.test) return json({ ok: true, test: true }, 200);
  try {
    const r = await ingestEvent(parsed.event);
    return json({ ok: true, duplicate: r.duplicate, status: r.status, opened: r.opened }, 200);
  } catch (e) {
    console.error("kuma webhook failed", e);
    // A 5xx lets Uptime Kuma show the failure; the event is not lost silently.
    return json({ error: "could not be recorded" }, 500);
  }
}
