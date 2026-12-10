"use server";
/**
 * Shared RSVP link actions (ADR 0013). No session: the token in the form is
 * the credential, re-checked on every call, and the command layer keeps a
 * link to its own event or series. Who's answering is the picked person,
 * sent with each answer.
 */
import { answered as answeredOne, answeredAll } from "@/app/_ui/voice";
import { revalidatePath } from "next/cache";
import { answerByLink, execute, getRsvpLinkView, joinByLink } from "@/core/commands";
import { PushError, removePushSubscription, saveSharedPushSubscription } from "@/core/push";
import { AccountError, accountPersonIn, claimFromSharedLink } from "@/core/account";
import { db } from "@/db/client";
import type { SelfRsvpChoice } from "@/domain/selfRsvp";
import { str, type FormState } from "@/lib/forms";
import { clientIp, overLimit } from "@/lib/rate-limit";
import { DEAD_RSVP_LINK, linkSession, rememberPick } from "@/lib/rsvp-link";
import { flushPushSoon } from "@/lib/push";
import { failMessage } from "@/lib/run";
import { getSessionUser } from "@/lib/session";

/**
 * Refresh the link page, whichever URL it was opened at: /r/<token> or /r/<slug>/<token> (ADR 0018). Link pages
 * render per request, so this only re-renders the page the action came from.
 */
const refreshLinks = () => revalidatePath("/r/[ref]", "layout");

/** Pick a name from the list: remembered on this device for every link of this crew (ADR 0014). */
export async function pickNameAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const token = str(fd, "token") ?? "";
  const limited = await overLimit(["linkIp", await clientIp()]);
  if (limited) return { error: limited };
  const session = await linkSession(token);
  if (!session) return { error: DEAD_RSVP_LINK };
  const r = await execute(session.ctx, getRsvpLinkView, { person: str(fd, "personId") ?? "" });
  if (!r.ok) return { error: failMessage(r) };
  if (r.status !== "done" || !r.result.me) return { error: "That name isn't in the crew anymore. Pick again." };
  await rememberPick(session.target.crewId, r.result.me.id);
  refreshLinks();
  return null;
}

/**
 * "Not on the list?": add a name, find the person who has it, or bring back an archived one, and pick it.
 * Signed in (ADR 0024), a brand-new name is kept on the account.
 */
export async function joinAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const token = str(fd, "token") ?? "";
  const ip = await clientIp();
  const ipLimited = await overLimit(["linkIp", ip], ["linkJoinIp", ip]);
  if (ipLimited) return { error: ipLimited };
  const session = await linkSession(token);
  if (!session) return { error: DEAD_RSVP_LINK };
  const limited = await overLimit(["linkJoin", `${session.target.kind}:${session.target.id}`]);
  if (limited) return { error: limited };
  const crewId = session.target.crewId;
  const r = await execute(session.ctx, joinByLink, { name: str(fd, "name") ?? "" });
  if (!r.ok) return { error: failMessage(r) };
  if (r.status !== "done") return null;
  const person = r.result.person;
  const user = await getSessionUser();
  // Only a name this account just made: an existing one is someone's history, kept with "This is me" instead.
  if (user && r.result.created && !(await accountPersonIn(db(), user.id, crewId)))
    await claimFromSharedLink(db(), user.id, crewId, person.id).catch((e) => {
      if (!(e instanceof AccountError)) throw e;
    });
  await rememberPick(crewId, person.id);
  refreshLinks();
  // join_by_link queued "new name" (or "is back") for captains who turned it on.
  if (r.result.created || r.result.restored) flushPushSoon(crewId);
  return {
    ok: r.result.created
      ? `Added ${person.name}. Now answer below.`
      : r.result.restored
        ? `Welcome back, ${person.name}. Now answer below.`
        : `Found you, ${person.name}.`,
  };
}

/**
 * "This is me: keep it on my account" (ADR 0024): the picked name, on the signed-in account. An honor system,
 * like the link; undone by taking the account off at My games, or by a captain unlinking it.
 */
export async function linkClaimAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await getSessionUser();
  if (!user) return { error: "Sign in first." };
  const token = str(fd, "token") ?? "";
  const limited = await overLimit(["linkIp", await clientIp()], ["claimUser", user.id]);
  if (limited) return { error: limited };
  const session = await linkSession(token);
  if (!session) return { error: DEAD_RSVP_LINK };
  const view = await execute(session.ctx, getRsvpLinkView, { person: str(fd, "personId") ?? "" });
  if (!view.ok) return { error: failMessage(view) };
  if (view.status !== "done" || !view.result.me) return { error: "That name isn't in the crew anymore. Pick again." };
  try {
    await claimFromSharedLink(db(), user.id, session.target.crewId, view.result.me.id);
  } catch (e) {
    if (e instanceof AccountError) return { error: e.message };
    throw e;
  }
  await rememberPick(session.target.crewId, view.result.me.id);
  refreshLinks();
  return { ok: "Saved. Your games are at My games too. Not you? Take it off there." };
}

/** Series links: one answer for every game the person can still answer. Each is its own answer_by_link. */
export async function answerAllAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const token = str(fd, "token") ?? "";
  const ip = await clientIp();
  const ipLimited = await overLimit(["linkIp", ip], ["linkWrite", ip]);
  if (ipLimited) return { error: ipLimited };
  const session = await linkSession(token);
  if (!session) return { error: DEAD_RSVP_LINK };
  const person = str(fd, "personId") ?? "";
  const status = (str(fd, "status") ?? "") as SelfRsvpChoice;
  const view = await execute(session.ctx, getRsvpLinkView, { person });
  if (!view.ok) return { error: failMessage(view) };
  if (view.status !== "done" || !view.result.me) return { error: "Pick your name first." };
  let waitlisted = 0;
  let answered = 0;
  for (const e of view.result.events.filter((x) => x.canRsvp)) {
    const r = await execute(session.ctx, answerByLink, { person, eventId: e.id, status });
    if (!r.ok) return { error: failMessage(r) };
    answered++;
    if (r.status === "done" && r.result.waitlisted) waitlisted++;
  }
  refreshLinks();
  flushPushSoon(session.target.crewId, { captains: true });
  return {
    ok: answeredAll(status, answered, waitlisted),
  };
}

export async function linkRsvpAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const token = str(fd, "token") ?? "";
  const ip = await clientIp();
  const ipLimited = await overLimit(["linkIp", ip], ["linkWrite", ip]);
  if (ipLimited) return { error: ipLimited };
  const session = await linkSession(token);
  if (!session) return { error: DEAD_RSVP_LINK };
  const note = str(fd, "note");
  const r = await execute(session.ctx, answerByLink, {
    person: str(fd, "personId") ?? "",
    eventId: str(fd, "eventId") ?? "",
    status: (str(fd, "status") ?? "") as SelfRsvpChoice,
    // The page never shows the saved note (ADR 0013), so an empty box means "no change", not "clear it".
    ...(note ? { note } : {}),
  });
  if (!r.ok) return { error: failMessage(r) };
  refreshLinks();
  if (r.status !== "done") return null;
  flushPushSoon(session.target.crewId, { captains: true });
  return { ok: answeredOne((str(fd, "status") ?? "") as SelfRsvpChoice, r.result.waitlisted) };
}

/**
 * Notifications on this device for the picked name (ADR 0016 addendum 2026-12-07). Also sent quietly when the
 * page opens on a device that's already on, so a shared phone follows whoever is answering on it.
 */
export async function linkPushAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const token = str(fd, "token") ?? "";
  const ip = await clientIp();
  const ipLimited = await overLimit(["linkIp", ip], ["linkWrite", ip]);
  if (ipLimited) return { error: ipLimited };
  const session = await linkSession(token);
  if (!session) return { error: DEAD_RSVP_LINK };
  const view = await execute(session.ctx, getRsvpLinkView, { person: str(fd, "personId") ?? "" });
  if (!view.ok) return { error: failMessage(view) };
  if (view.status !== "done" || !view.result.me) return { error: "Pick your name first." };
  if (!view.result.pushKinds.length) return { error: "Your crew doesn’t send notifications." };
  const endpoint = str(fd, "endpoint") ?? "";
  if (str(fd, "op") === "off") {
    await removePushSubscription(db(), view.result.me.id, endpoint);
    return { ok: "Notifications off on this device." };
  }
  try {
    await saveSharedPushSubscription(
      db(),
      {
        crewId: session.target.crewId,
        personId: view.result.me.id,
        link: { kind: session.target.kind, nonce: session.target.nonce },
      },
      { endpoint, p256dh: str(fd, "p256dh") ?? "", auth: str(fd, "auth") ?? "" },
    );
  } catch (e) {
    if (e instanceof PushError) return { error: e.message };
    throw e;
  }
  return { ok: "Notifications on." };
}
