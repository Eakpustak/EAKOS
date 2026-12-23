import { z } from "zod";
import { db } from "../db";
import { parseDueDate, todayStr } from "../tasks";
import { MAX_UPDATE_TEXT } from "../work-updates";
import { ServiceError } from "./errors";

/** Saving today's work update (lib/work-updates.ts), from the website or Discord. Saving the same text twice changes nothing. */
const line = z.string().trim().max(MAX_UPDATE_TEXT, `That is too long (max ${MAX_UPDATE_TEXT})`);
const schema = z.object({ done: line.min(3, "Say what you worked on today"), next: line, blockers: line });

export const todaysUpdate = (userId: string) => db.workUpdate.findUnique({ where: { userId_day: { userId, day: parseDueDate(todayStr())! } } });

/** Always for the acting person and always for today: neither can be chosen. */
export async function saveUpdate(actor: { id: string }, input: { done: string; next: string; blockers: string }): Promise<void> {
  const r = schema.safeParse(input);
  if (!r.success) throw new ServiceError("INVALID", r.error.issues[0].message, String(r.error.issues[0].path[0]));
  const text = { done: r.data.done, next: r.data.next || null, blockers: r.data.blockers || null };
  const day = parseDueDate(todayStr())!;
  try {
    await db.workUpdate.upsert({ where: { userId_day: { userId: actor.id, day } }, create: { userId: actor.id, day, ...text }, update: text });
  } catch (e) {
    console.error("saveUpdate failed", e instanceof Error ? e.name : "error");
    throw new ServiceError("FAILED", "Your update could not be saved. Please try again.");
  }
}
