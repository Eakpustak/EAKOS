import { runCommand, suggest } from "@/lib/discord-commands";
import { followUpWith, handleInteraction, loadInteractionConfig, MAX_INTERACTION_BYTES, signatureValid, type Interaction } from "@/lib/discord-interactions";

export const dynamic = "force-dynamic";

const json = (body: unknown, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Discord calls this for every command, button and form. Not behind the sign-in: each request is signed by Discord, and nothing in it is
 * read before the signature is checked. Switched off (404) until Discord is set up.
 */
export async function POST(req: Request) {
  const cfg = loadInteractionConfig();
  if (!cfg) return json({ error: "disabled" }, 404);
  if (Number(req.headers.get("content-length") ?? "0") > MAX_INTERACTION_BYTES) return json({ error: "too large" }, 413);
  const raw = await req.text();
  if (Buffer.byteLength(raw) > MAX_INTERACTION_BYTES) return json({ error: "too large" }, 413);
  if (!signatureValid(cfg.publicKey, { signature: req.headers.get("x-signature-ed25519"), timestamp: req.headers.get("x-signature-timestamp") }, raw)) return json({ error: "invalid request signature" }, 401);
  let body: Interaction;
  try { body = JSON.parse(raw) as Interaction; } catch { return json({ error: "invalid json" }, 400); }
  if (!body || typeof body !== "object") return json({ error: "invalid json" }, 400);
  try {
    const answer = await handleInteraction(body, { cfg, handle: runCommand, suggest, followUp: followUpWith(cfg) });
    return answer ? json(answer, 200) : json({ error: "not for this server" }, 403);
  } catch (e) {
    console.error("[discord] interaction failed:", e instanceof Error ? e.name : "error");
    return json({ error: "could not be handled" }, 500);
  }
}
