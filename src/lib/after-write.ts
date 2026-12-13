/**
 * What happens after a write commits (architecture review 2026-12-12 #3): every context the app builds
 * (session.ts, player.ts, rsvp-link.ts, mcp-auth.ts) passes `afterWrite` as its `onWrite`, so no adapter
 * decides by itself, or by command name, when to send notifications.
 *
 * Push (ADR 0016): what a write queued goes out right after the response; "you moved up" shouldn't wait for
 * the next scheduled run, and shouldn't slow the tap either. Best effort: anything this misses goes out on
 * the next run of /api/push.
 */
import "server-only";
import { after } from "next/server";
import type { CommittedWrite } from "@/core/commands";
import { planCaptainNotices } from "@/core/captain-push";
import { deliverCaptainPending, deliverInviteNotices, deliverPending, pushConfig } from "@/core/push";
import { db } from "@/db/client";

export function afterWrite(w: CommittedWrite) {
  // A player's or link holder's answer may have opened a spot or made something urgent: check captains'
  // "Needs attention" now (ADR 0016 addendum 2026-12-08), not at the next scheduled run.
  const captains = !w.noop && (w.actor.kind === "player" || w.actor.kind === "link");
  if (w.pushQueued || captains) flushPushSoon(w.crewId, { captains });
}

/**
 * After this response, send what's queued for this crew (no-op when push isn't configured). With
 * `captains`, first plan the crew's urgent "Needs attention" notices for captains.
 */
export function flushPushSoon(crewId: string, { captains = false }: { captains?: boolean } = {}) {
  const keys = pushConfig();
  if (!keys) return;
  after(async () => {
    if (captains)
      try {
        await planCaptainNotices(db(), new Date(), { crewId });
      } catch (e) {
        console.error("[push]", e);
      }
    // Separately, so a failure in one doesn't hold up the others; the scheduled run retries them.
    for (const send of [deliverPending, deliverInviteNotices, deliverCaptainPending])
      try {
        await send(db(), keys, new Date(), { crewId });
      } catch (e) {
        console.error("[push]", e);
      }
  });
}
