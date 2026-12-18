/** What a captain's device would get from push (ADR 0016). Sending after a write is in after-write.ts. */
import "server-only";
import { captainPitch } from "@/app/_ui/voice";
import {
  CAPTAIN_PUSH_KIND_LABELS,
  captainPushKinds,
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
