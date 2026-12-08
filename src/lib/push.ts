/**
 * Sending queued push notifications right after a response (ADR 0016): "you moved up" shouldn't wait for
 * the next scheduled run, and shouldn't slow the organizer's tap either. Best effort: anything this misses
 * goes out on the next run of /api/push.
 */
import "server-only";
import { after } from "next/server";
import { captainPitch } from "@/app/_ui/voice";
import { planCaptainNotices } from "@/core/captain-push";
import {
  CAPTAIN_PUSH_KIND_LABELS,
  captainPushKinds,
  deliverCaptainPending,
  deliverInviteNotices,
  deliverPending,
  PUSH_KIND_LABELS,
  pushConfig,
  type CaptainPushKind,
  type PushKind,
} from "@/core/push";
import { db } from "@/db/client";
import { myPlayers } from "./session";

export interface CaptainPushOffer {
  vapidPublicKey: string;
  /** This account's captain kinds for the crew. */
  captainKinds: CaptainPushKind[];
  /** What this device would get, in words (captain kinds, then the crew's player kinds if they play). */
  kinds: string[];
  pitch: string;
}

/**
 * What a captain's device gets from this crew if they turn notifications on (ADR 0016 addendum 2026-12-08),
 * for Home's offer and Settings; null when push isn't set up or there's nothing to send them.
 */
export async function captainPushOffer(
  userId: string,
  crewId: string,
  crewPlayerKinds: readonly PushKind[],
): Promise<CaptainPushOffer | null> {
  const keys = pushConfig();
  if (!keys) return null;
  const [captainKinds, plays] = await Promise.all([captainPushKinds(db(), userId, crewId), myPlayers(userId)]);
  const playerKinds = plays.some((p) => p.crewId === crewId) ? [...crewPlayerKinds] : [];
  if (!captainKinds.length && !playerKinds.length) return null;
  return {
    vapidPublicKey: keys.publicKey,
    captainKinds,
    kinds: [
      ...captainKinds.map((k) => CAPTAIN_PUSH_KIND_LABELS[k]),
      ...playerKinds.map((k) => `For your own games: ${PUSH_KIND_LABELS[k]}`),
    ],
    pitch: captainPitch(captainKinds, playerKinds),
  };
}

/**
 * After this response, send what's queued for this crew (no-op when push isn't configured). With
 * `captains`, first check the crew's "Needs attention" for captains (after a player's answer: a spot may
 * have opened), so it doesn't wait for the next scheduled run.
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
