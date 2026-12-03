"use server";
/**
 * Player-link actions. No session: the token in the form is the credential,
 * re-checked on every call, and the command layer limits what it can do.
 */
import { revalidatePath } from "next/cache";
import { execute, setMyRsvp } from "@/core/commands";
import type { SelfRsvpChoice } from "@/domain/selfRsvp";
import { str, strOrNull, type FormState } from "@/lib/forms";
import { DEAD_LINK, playerSession } from "@/lib/player";
import { clientIp, overLimit } from "@/lib/rate-limit";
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
  return { ok: r.result.waitlisted ? "It's full, so you're on the waitlist." : "Got it." };
}
