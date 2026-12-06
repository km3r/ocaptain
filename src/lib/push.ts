/**
 * Sending queued push notifications right after a response (ADR 0016): "you moved up" shouldn't wait for
 * the next scheduled run, and shouldn't slow the organizer's tap either. Best effort: anything this misses
 * goes out on the next run of /api/push.
 */
import "server-only";
import { after } from "next/server";
import { deliverInviteNotices, deliverPending, pushConfig } from "@/core/push";
import { db } from "@/db/client";

/** After this response, send what's queued for this crew (no-op when push isn't configured). */
export function flushPushSoon(crewId: string) {
  const keys = pushConfig();
  if (!keys) return;
  after(async () => {
    // Separately, so a failure in one doesn't hold up the other; the scheduled run retries both.
    for (const send of [deliverPending, deliverInviteNotices])
      try {
        await send(db(), keys, new Date(), { crewId });
      } catch (e) {
        console.error("[push]", e);
      }
  });
}
