"use server";
/**
 * Player-link actions. No session: the token in the form is the credential,
 * re-checked on every call, and the command layer limits what it can do.
 */
import { answered } from "@/app/_ui/voice";
import { revalidatePath } from "next/cache";
import { claimPaid, execute, setMyCalendarFeed, setMyRsvp } from "@/core/commands";
import { PushError, removePushSubscription, savePushSubscription } from "@/core/push";
import { db } from "@/db/client";
import type { SelfRsvpChoice } from "@/domain/selfRsvp";
import { bool, str, strOrNull, type FormState } from "@/lib/forms";
import { DEAD_LINK, playerSession } from "@/lib/player";
import { clientIp, overLimit } from "@/lib/rate-limit";
import { flushPushSoon } from "@/lib/push";
import { failMessage } from "@/lib/run";

export async function playerRsvpAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const token = str(fd, "token") ?? "";
  const ip = await clientIp();
  const ipLimited = await overLimit(["playerIp", ip]);
  if (ipLimited) return { error: ipLimited };
  const session = await playerSession(token);
  if (!session) return { error: DEAD_LINK };
  const limited = await overLimit(["playerWrite", session.person.id]);
  if (limited) return { error: limited };
  const r = await execute(session.ctx, setMyRsvp, {
    eventId: str(fd, "eventId") ?? "",
    status: (str(fd, "status") ?? "") as SelfRsvpChoice,
    note: strOrNull(fd, "note"),
  });
  if (!r.ok) return { error: failMessage(r) };
  revalidatePath(`/p/${token}`);
  if (r.status !== "done") return null;
  // A drop may have opened a spot: tell captains who turned that on (ADR 0016 addendum 2026-12-08).
  flushPushSoon(session.person.crewId, { captains: true });
  return { ok: answered((str(fd, "status") ?? "") as SelfRsvpChoice, r.result.waitlisted) };
}

/** Make or reset the read-only calendar link; the URL comes back as `secret`. */
export async function playerCalendarAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const token = str(fd, "token") ?? "";
  const limited = await overLimit(["playerIp", await clientIp()]);
  if (limited) return { error: limited };
  const session = await playerSession(token);
  if (!session) return { error: DEAD_LINK };
  const r = await execute(session.ctx, setMyCalendarFeed, { reset: bool(fd, "reset") });
  if (!r.ok) return { error: failMessage(r) };
  if (r.status !== "done") return null;
  return { secret: r.result.url, ...(bool(fd, "reset") ? { ok: "New link made. Subscribe with this one." } : {}) };
}

/** "I sent it" for a share the player owes (claim_paid, ideation review M7), or take it back. */
export async function playerClaimAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const token = str(fd, "token") ?? "";
  const ipLimited = await overLimit(["playerIp", await clientIp()]);
  if (ipLimited) return { error: ipLimited };
  const session = await playerSession(token);
  if (!session) return { error: DEAD_LINK };
  const limited = await overLimit(["playerWrite", session.person.id]);
  if (limited) return { error: limited };
  const claimed = str(fd, "claimed") !== "false";
  const r = await execute(session.ctx, claimPaid, { chargeId: str(fd, "chargeId") ?? "", claimed });
  if (!r.ok) return { error: failMessage(r) };
  revalidatePath(`/p/${token}`);
  return { ok: claimed ? "Thanks! Your organizer will check and mark it paid." : "Okay, taken back." };
}

/** Notifications on this device (ADR 0016): save or remove this browser's push subscription for the player. */
export async function playerPushAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const token = str(fd, "token") ?? "";
  const ipLimited = await overLimit(["playerIp", await clientIp()]);
  if (ipLimited) return { error: ipLimited };
  const session = await playerSession(token);
  if (!session) return { error: DEAD_LINK };
  const limited = await overLimit(["playerWrite", session.person.id]);
  if (limited) return { error: limited };
  const endpoint = str(fd, "endpoint") ?? "";
  if (str(fd, "op") === "off") {
    await removePushSubscription(db(), session.person.id, endpoint);
    return { ok: "Notifications off on this device." };
  }
  try {
    await savePushSubscription(
      db(),
      { crewId: session.person.crewId, personId: session.person.id, via: "link" },
      { endpoint, p256dh: str(fd, "p256dh") ?? "", auth: str(fd, "auth") ?? "" },
    );
  } catch (e) {
    if (e instanceof PushError) return { error: e.message };
    throw e;
  }
  return { ok: "Notifications on." };
}
