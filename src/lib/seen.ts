/**
 * Server side of the "new changes" banner (src/lib/seen-cookie.ts): count
 * what changed in a crew since this device last looked, and keep this
 * device's own writes out of it.
 */
import "server-only";
import { cookies } from "next/headers";
import { execute, listActivity, type CommandContext } from "@/core/commands";
import { COOKIES } from "./cookie-names";
import { addMine, countNew, parseSeen, SEEN_MAX_AGE } from "./seen-cookie";

export interface NewChanges {
  /** Changes by others (people, agents, links, other devices) since this device last looked. */
  count: number;
  /** More than `count`: only the first page was read. */
  more: boolean;
  /** The newest entry now, for MarkSeen. Null when the crew has no activity yet. */
  cursor: string | null;
}

const PAGE = 50;

/** Like read() in run.ts (which imports this file): the log, or throw. */
async function activity(ctx: CommandContext, input: { since?: string; limit: number }) {
  const r = await execute(ctx, listActivity, input);
  if (r.ok && r.status === "done") return r.result;
  throw new Error(r.ok ? "list_activity returned a preview" : r.error.message);
}

export async function newChanges(ctx: CommandContext): Promise<NewChanges> {
  const entry = parseSeen((await cookies()).get(COOKIES.seen)?.value)[ctx.crewId];
  const [latest, after] = await Promise.all([
    activity(ctx, { limit: 1 }),
    entry ? activity(ctx, { since: entry.c, limit: PAGE }) : null,
  ]);
  if (!entry || !after) return { count: 0, more: false, cursor: latest.cursor };
  return { count: countNew(entry, after.entries), more: after.hasMore, cursor: latest.cursor };
}

/** After a write from this device's server action: never show it as someone else's change. */
export async function rememberOwnWrite(crewId: string, activityId: string): Promise<void> {
  const jar = await cookies();
  const seen = parseSeen(jar.get(COOKIES.seen)?.value);
  const next = addMine(seen, crewId, activityId);
  if (next === seen) return;
  jar.set(COOKIES.seen, JSON.stringify(next), {
    path: "/",
    maxAge: SEEN_MAX_AGE,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
}
