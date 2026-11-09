import { ingestGithub } from "@/lib/github-ingest";
import { MAX_BODY_BYTES, parseGithubEvent, signatureValid } from "@/lib/github";

export const dynamic = "force-dynamic";

const json = (body: Record<string, unknown>, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Webhook for GitHub (repository or organisation > Settings > Webhooks; events: Releases, Pushes, Deployment statuses).
 * Not behind the sign-in: authenticated by GitHub's HMAC signature over the raw body with GITHUB_WEBHOOK_SECRET.
 * Without that secret the endpoint is switched off.
 */
export async function POST(req: Request) {
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  if (!secret) return json({ error: "disabled" }, 404);
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return json({ error: "too large" }, 413);
  // The signature covers the exact bytes, so the body is read as text first and parsed only after it checks out.
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) return json({ error: "too large" }, 413);
  if (!signatureValid(text, req.headers.get("x-hub-signature-256"), secret)) return json({ error: "unauthorized" }, 401);

  let body: unknown;
  try { body = JSON.parse(text); } catch { return json({ error: "invalid json" }, 400); }
  const parsed = parseGithubEvent(req.headers.get("x-github-event") ?? "", body);
  if (parsed.kind === "ping") return json({ ok: true, ping: true }, 200);
  if (parsed.kind === "invalid") return json({ error: parsed.error }, 400);
  if (parsed.kind === "ignored") return json({ ok: true, ignored: parsed.reason }, 200);
  try {
    const r = await ingestGithub(parsed);
    return json({ ok: true, ...r }, 200);
  } catch (e) {
    console.error("github webhook failed", e);
    // A 5xx shows as a failed delivery in GitHub, which can redeliver it; the event is not lost silently.
    return json({ error: "could not be recorded" }, 500);
  }
}
