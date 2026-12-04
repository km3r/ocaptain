"use server";
/**
 * Shared RSVP link actions (ADR 0013). No session: the token in the form is
 * the credential, re-checked on every call, and the command layer keeps a
 * link to its own event or series. Who's answering is the picked person,
 * sent with each answer.
 */
import { revalidatePath } from "next/cache";
import { answerByLink, execute, getRsvpLinkView, joinByLink } from "@/core/commands";
import { rsvpLinkPath } from "@/core/player-links";
import type { SelfRsvpChoice } from "@/domain/selfRsvp";
import { str, strOrNull, type FormState } from "@/lib/forms";
import { clientIp, overLimit } from "@/lib/rate-limit";
import { DEAD_RSVP_LINK, forgetPick, linkSession, rememberPick } from "@/lib/rsvp-link";
import { failMessage } from "@/lib/run";

/** Pick a name from the list: remembered on this device for this link. */
export async function pickNameAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const token = str(fd, "token") ?? "";
  const limited = await overLimit(["linkIp", await clientIp()]);
  if (limited) return { error: limited };
  const session = await linkSession(token);
  if (!session) return { error: DEAD_RSVP_LINK };
  const r = await execute(session.ctx, getRsvpLinkView, { person: str(fd, "personId") ?? "" });
  if (!r.ok) return { error: failMessage(r) };
  if (r.status !== "done" || !r.result.me) return { error: "That name isn't in the crew anymore. Pick again." };
  await rememberPick(token, r.result.me.id);
  revalidatePath(rsvpLinkPath(token));
  return null;
}

export async function forgetNameAction(fd: FormData): Promise<void> {
  const token = str(fd, "token") ?? "";
  await forgetPick(token);
  revalidatePath(rsvpLinkPath(token));
}

/** "Not on the list?": add a name (or find the person who has it) and pick it. */
export async function joinAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const token = str(fd, "token") ?? "";
  const ip = await clientIp();
  const ipLimited = await overLimit(["linkIp", ip], ["linkJoinIp", ip]);
  if (ipLimited) return { error: ipLimited };
  const session = await linkSession(token);
  if (!session) return { error: DEAD_RSVP_LINK };
  const limited = await overLimit(["linkJoin", `${session.target.kind}:${session.target.id}`]);
  if (limited) return { error: limited };
  const r = await execute(session.ctx, joinByLink, { name: str(fd, "name") ?? "" });
  if (!r.ok) return { error: failMessage(r) };
  if (r.status !== "done") return null;
  await rememberPick(token, r.result.person.id);
  revalidatePath(rsvpLinkPath(token));
  return {
    ok: r.result.created ? `Added ${r.result.person.name}. Now answer below.` : `Found you, ${r.result.person.name}.`,
  };
}

export async function linkRsvpAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const token = str(fd, "token") ?? "";
  const ip = await clientIp();
  const ipLimited = await overLimit(["linkIp", ip], ["linkWrite", ip]);
  if (ipLimited) return { error: ipLimited };
  const session = await linkSession(token);
  if (!session) return { error: DEAD_RSVP_LINK };
  const r = await execute(session.ctx, answerByLink, {
    person: str(fd, "personId") ?? "",
    eventId: str(fd, "eventId") ?? "",
    status: (str(fd, "status") ?? "") as SelfRsvpChoice,
    note: strOrNull(fd, "note"),
  });
  if (!r.ok) return { error: failMessage(r) };
  revalidatePath(rsvpLinkPath(token));
  if (r.status !== "done") return null;
  return { ok: r.result.waitlisted ? "It's full, so you're on the waitlist." : "Got it." };
}
