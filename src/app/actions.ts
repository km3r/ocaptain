"use server";
/**
 * Server actions: thin adapters from forms to commands (ADR 0005). Each one
 * parses FormData into a command input and calls write(), which authorizes
 * the caller itself. No rules live here.
 */
import { answered } from "@/app/_ui/voice";
import { APIError } from "better-auth/api";
import { ZodError } from "zod";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AccountError, acceptInvite, claimPlayerLink, createCrew, newCrewInput, unlinkMyAccount } from "@/core/account";
import {
  addMe,
  archivePerson,
  archiveSeries,
  cancelEvent,
  removeRsvps,
  repeatEvent,
  createEvent,
  createPerson,
  createSeries,
  addCharge,
  claimPaid,
  createVenue,
  updateVenue,
  deleteCharge,
  deleteLineup,
  execute,
  finalizeCharge,
  inviteCoCaptain,
  invitePlayer,
  issuePlayerLink,
  issueRsvpLink,
  removeCoCaptain,
  revokeCoCaptainInvite,
  revokePlayerInvite,
  transferOwnership,
  unlinkAccount,
  markPaid,
  mergePeople,
  revokePlayerLink,
  updateCrew,
  updateSeries,
  resplitCharge,
  unmarkPaid,
  updateCharge,
  setPrimaryLineup,
  applyLineupTemplate,
  deleteLineupTemplate,
  saveLineupTemplate,
  setRsvps,
  suggestLineupCommand,
  upsertLineup,
  setSeriesRoster,
  setMyRsvp,
  undo,
  dismissAttentionItem,
  updateEvent,
  updatePerson,
  type MergePreview,
} from "@/core/commands";
import {
  answerPlayerInvite,
  hideAccount,
  hideInviter,
  setAccountCalendarFeed,
  unhideAccount,
  updateProfile,
  type InviteAnswer,
} from "@/core/community";
import { playerLinkSecret } from "@/core/player-links";
import {
  CAPTAIN_PUSH_KINDS,
  PushError,
  removeAccountPushSubscription,
  saveAccountPushSubscription,
  setCaptainPushKinds,
} from "@/core/push";
import type { DismissableKind } from "@/domain/attention";
import type { SelfRsvpChoice } from "@/domain/selfRsvp";
import type { LineupSystem, Position } from "@/domain/formats";
import { isCrewColor, type CrewColor } from "@/domain/look";
import { parseCents } from "@/domain/money";
import type { RsvpStatus } from "@/domain/types";
import type { PushKind } from "@/db/schema";
import { db } from "@/db/client";
import { auth } from "@/lib/auth";
import { all, bool, int, intOrNull, safeNext, str, strOrNull, type FormState } from "@/lib/forms";
import { clientIp, overLimit } from "@/lib/rate-limit";
import { flushPushSoon } from "@/lib/push";
import { failMessage, write } from "@/lib/run";
import { actingCrew, rememberCrew, requireCrew, requirePlayer, requireUser } from "@/lib/session";

// ── Account ──────────────────────────────────────────────────────────────

function authError(e: unknown): FormState {
  if (e instanceof APIError) return { error: e.body?.message ?? "That didn't work. Check your details." };
  throw e;
}

export async function signInAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const oauthQuery = str(fd, "oauth_query");
  const limited = await overLimit(["signInIp", await clientIp()], ["signInEmail", str(fd, "email") ?? ""]);
  if (limited) return { error: limited };
  let result: unknown;
  try {
    result = await auth.api.signInEmail({
      body: {
        email: str(fd, "email") ?? "",
        password: String(fd.get("password") ?? ""),
        // Mid-OAuth (an agent connecting): the plugin resumes the flow and answers with where to go next.
        ...(oauthQuery ? { oauth_query: oauthQuery } : {}),
      },
      headers: await headers(),
    });
  } catch (e) {
    return authError(e);
  }
  const next = oauthQuery ? oauthRedirect(result) : undefined;
  redirect(next ?? safeNext(str(fd, "next")));
}

/** The `{ redirect: true, url }` answer the OAuth provider gives mid-flow, if this is one. */
function oauthRedirect(result: unknown): string | undefined {
  if (result && typeof result === "object" && "url" in result && typeof result.url === "string") return result.url;
  return undefined;
}

const SIGN_UP_TAKEN =
  "Couldn't create an account with that email. If you already have one, sign in or reset your password.";

export async function signUpAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const limited = await overLimit(["signUpIp", await clientIp()]);
  if (limited) return { error: limited };
  try {
    await auth.api.signUpEmail({
      body: { name: str(fd, "name") ?? "", email: str(fd, "email") ?? "", password: String(fd.get("password") ?? "") },
      headers: await headers(),
    });
  } catch (e) {
    // Don't say "that email has an account" outright (the forgot-password form doesn't either).
    if (e instanceof APIError && e.body?.code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL")
      return { error: SIGN_UP_TAKEN };
    return authError(e);
  }
  // Coming from an invite or a player link: go back there. Otherwise, start a crew.
  const next = str(fd, "next");
  redirect(next ? safeNext(next) : "/welcome");
}

/** Same answer whether or not the email has an account, so the form can't be used to find accounts. */
export async function forgotPasswordAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const email = str(fd, "email") ?? "";
  const limited = await overLimit(["resetIp", await clientIp()], ["resetEmail", email]);
  if (limited) return { error: limited };
  try {
    await auth.api.requestPasswordReset({ body: { email, redirectTo: "/reset-password" }, headers: await headers() });
  } catch (e) {
    if (!(e instanceof APIError)) throw e;
  }
  return { ok: "If that email has an account, a reset link is on its way. It works for one hour." };
}

export async function resetPasswordAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const limited = await overLimit(["resetSubmitIp", await clientIp()]);
  if (limited) return { error: limited };
  try {
    await auth.api.resetPassword({
      body: { token: str(fd, "token") ?? "", newPassword: String(fd.get("password") ?? "") },
      headers: await headers(),
    });
  } catch (e) {
    return authError(e);
  }
  redirect("/sign-in?reset=1");
}

export async function changePasswordAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const limited = await overLimit(["changePasswordUser", user.id]);
  if (limited) return { error: limited };
  try {
    await auth.api.changePassword({
      body: {
        currentPassword: String(fd.get("currentPassword") ?? ""),
        newPassword: String(fd.get("newPassword") ?? ""),
        revokeOtherSessions: true,
      },
      headers: await headers(),
    });
  } catch (e) {
    return authError(e);
  }
  return { ok: "Password changed. Other devices are signed out." };
}

/** Signs out; a form can send `next` to come back (e.g. "Not you?" on an invite). */
export async function signOutAction(fd?: FormData): Promise<void> {
  await auth.api.signOut({ headers: await headers() });
  const next = fd ? str(fd, "next") : undefined;
  redirect(next ? safeNext(next) : "/sign-in");
}

export async function createCrewAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const parsed = newCrewInput.safeParse({
    name: str(fd, "name") ?? "",
    timezone: str(fd, "timezone") ?? "",
    addMe: bool(fd, "addMe"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const crew = await createCrew(db(), user.id, parsed.data);
  await rememberCrew(crew.crewId);
  revalidatePath("/", "layout");
  redirect("/");
}

/**
 * Open another crew; only crews the account organizes. Every page shows a
 * different crew now, so drop what the browser kept of the old one.
 */
export async function switchCrewAction(fd: FormData): Promise<void> {
  const { memberships } = await requireCrew();
  const id = str(fd, "crewId");
  if (id && memberships.some((m) => m.crewId === id)) await rememberCrew(id);
  revalidatePath("/", "layout");
  redirect("/");
}

// ── RSVPs ────────────────────────────────────────────────────────────────

/** The inline In / Maybe / Out / ? choice on an event page. */
export async function setRsvpAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const r = await write(fd, setRsvps, {
    eventId: str(fd, "eventId") ?? "",
    rsvps: [
      {
        person: str(fd, "personId") ?? "",
        status: (str(fd, "status") ?? "") as RsvpStatus,
        // Only the note form sends `note`; an empty one clears it.
        ...(fd.has("note") ? { note: str(fd, "note") ?? null } : {}),
      },
    ],
  });
  return r.ok ? { ok: r.status === "done" ? r.summary : undefined } : { error: failMessage(r) };
}

/**
 * Event · take people off the list: one person from their status popover, or everyone still
 * invited with no answer (`unanswered`), to tidy up once the game has enough.
 */
export async function removeRsvpsAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const personId = str(fd, "personId");
  const r = await write(fd, removeRsvps, {
    eventId: str(fd, "eventId") ?? "",
    ...(personId ? { people: [personId] } : { unanswered: true }),
  });
  if (!r.ok) return { error: failMessage(r) };
  if (r.status !== "done") return {};
  return { ok: r.activityId ? `${r.summary}. Undo in Activity.` : r.summary };
}

/** "Add people": several names at once, comma or newline separated, one status. */
/**
 * Event · Add people. Names pasted from the group chat that aren't in the crew yet don't block the
 * rest (UX review 2026-12-05 #2): the ones that match are saved, and the form offers one tap to add
 * the others to the crew with the same answer (`addNew` + `newNames`).
 */
export async function addRsvpsAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const eventId = str(fd, "eventId") ?? "";
  const status = (str(fd, "status") ?? "in") as RsvpStatus;
  if (fd.get("addNew") === "1") {
    const names = jsonNames(str(fd, "newNames"));
    const newStatus = (str(fd, "newStatus") ?? status) as RsvpStatus;
    const added: string[] = [];
    for (const name of names) {
      const r = await write(fd, createPerson, { name });
      if (!r.ok) return { error: failMessage(r) };
      if (r.status === "done") added.push(r.result.id);
    }
    const r = await write(fd, setRsvps, { eventId, rsvps: added.map((person) => ({ person, status: newStatus })) });
    if (!r.ok) return { error: failMessage(r) };
    return { ok: `Added ${listNames(names)} to the crew and marked them ${STATUS_WORD[newStatus]}.` };
  }
  const names = [...all(fd, "personId"), ...(str(fd, "names") ?? "").split(/[,\n]/)]
    .map((n) => n.trim())
    .filter(Boolean);
  if (!names.length) return { error: "Pick or type at least one person." };
  const save = (refs: string[]) => write(fd, setRsvps, { eventId, rsvps: refs.map((person) => ({ person, status })) });
  const r = await save(names);
  if (r.ok) return { ok: r.status === "done" ? r.summary : undefined };
  const unknown = unknownNames(r);
  if (!unknown) return { error: failMessage(r) };
  const known = names.filter((n) => !unknown.includes(n));
  let saved: string | undefined;
  if (known.length) {
    const again = await save(known);
    if (!again.ok) return { error: failMessage(again) };
    saved = again.status === "done" ? again.summary : undefined;
  }
  return {
    ...(saved ? { ok: saved } : {}),
    unknown: { names: unknown, status },
  };
}

const STATUS_WORD: Record<RsvpStatus, string> = {
  in: "In",
  maybe: "Maybe",
  out: "Out",
  invited: "invited",
  waitlist: "on the waitlist",
};

/** The list the "add them" button carries back (a JSON array of names). */
function jsonNames(raw: string | undefined): string[] {
  try {
    const v: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(v) ? v.filter((n): n is string => typeof n === "string" && n.trim() !== "") : [];
  } catch {
    return [];
  }
}

const listNames = (names: readonly string[]) =>
  names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/** The names set_rsvps couldn't find, if that's the only problem (an ambiguous name needs a pick). */
function unknownNames(r: { error: { code: string; details?: unknown } }): string[] | null {
  if (r.error.code !== "not_found") return null;
  const d = r.error.details as { unresolved?: { ref: string; problem: string }[] } | undefined;
  const list = d?.unresolved;
  if (!list?.length || list.some((u) => u.problem !== "not_found")) return null;
  return list.map((u) => u.ref);
}

// ── Events ───────────────────────────────────────────────────────────────

function eventFields(fd: FormData, clearable: boolean) {
  const t = (k: string) => (clearable ? strOrNull(fd, k) : str(fd, k));
  const deadlineDate = str(fd, "rsvpDeadlineDate");
  const deadlineTime = str(fd, "rsvpDeadlineTime");
  return {
    venue: t("venue"),
    court: t("court"),
    opponent: t("opponent"),
    notes: t("notes"),
    chatUrl: t("chatUrl"),
    chatLabel: t("chatLabel"),
    albumUrl: t("albumUrl"),
    albumLabel: t("albumLabel"),
    coverEmoji: t("coverEmoji"),
    capacity: clearable ? intOrNull(fd, "capacity") : int(fd, "capacity"),
    ...(fd.has("hideFromCrewLinkShown") ? { hideFromCrewLink: bool(fd, "hideFromCrewLink") } : {}),
    rsvpDeadline:
      deadlineDate && deadlineTime
        ? { date: deadlineDate, time: deadlineTime }
        : clearable && fd.has("rsvpDeadlineDate")
          ? null
          : undefined,
  };
}

export async function createEventAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const r = await write(fd, createEvent, {
    seriesId: str(fd, "seriesId"),
    title: str(fd, "title"),
    kind: str(fd, "kind") as never,
    format: str(fd, "format") as never,
    allowTypewriter: fd.has("allowTypewriterShown") ? bool(fd, "allowTypewriter") : undefined,
    date: str(fd, "date") ?? "",
    time: str(fd, "time") ?? "",
    durationMinutes: int(fd, "durationMinutes"),
    ...eventFields(fd, false),
    // The form prefills the series' venue, so an empty one means "no venue", not "the series' one".
    venue: strOrNull(fd, "venue"),
  });
  if (!r.ok) return { error: failMessage(r) };
  redirect(r.status === "done" ? `/events/${r.result.id}` : "/events");
}

export async function updateEventAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const eventId = str(fd, "eventId") ?? "";
  const r = await write(fd, updateEvent, {
    eventId,
    expectedVersion: int(fd, "version"),
    title: str(fd, "title"),
    format: str(fd, "format") as never,
    ...(fd.has("allowTypewriterShown") ? { allowTypewriter: bool(fd, "allowTypewriter") } : {}),
    date: str(fd, "date"),
    time: str(fd, "time"),
    durationMinutes: int(fd, "durationMinutes"),
    ...eventFields(fd, true),
  });
  if (!r.ok) return { error: failMessage(r) };
  redirect(`/events/${eventId}`);
}

/** "Run it back" (repeat_event): the copy opens next, with its RSVP link ready to share (ADR 0018). */
export async function repeatEventAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const invite = str(fd, "invite");
  const r = await write(fd, repeatEvent, {
    eventId: str(fd, "eventId") ?? "",
    date: str(fd, "date"),
    invite: invite === "answered" || invite === "none" ? invite : "in",
  });
  if (!r.ok) return { error: failMessage(r) };
  redirect(r.status === "done" ? `/events/${r.result.event.id}` : "/events");
}

/** Two steps: the first submit previews (and returns a token); the second, with the token, cancels. */
export async function cancelEventAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const input = { eventId: str(fd, "eventId") ?? "", reason: str(fd, "reason") };
  const r = await write(fd, cancelEvent, input, { confirmToken: str(fd, "confirmToken") });
  if (!r.ok) return { error: failMessage(r) };
  if (r.status === "preview") {
    const changes = r.changes as { peopleIn: string[] };
    return {
      preview: {
        summary: r.summary,
        token: r.confirmToken,
        lines: changes.peopleIn.length ? [`In: ${changes.peopleIn.join(", ")}`] : [],
        echo: { reason: input.reason ?? "" },
      },
    };
  }
  redirect(`/events/${input.eventId}`);
}

// ── People ───────────────────────────────────────────────────────────────

const positionsOf = (fd: FormData) => all(fd, "positions") as Position[];

/** People → Add → From your other crews: name and positions only (create_person copyFrom, ADR 0017). */
export async function copyPersonAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const r = await write(fd, createPerson, { copyFrom: str(fd, "copyFrom") ?? "" });
  return r.ok ? { ok: r.status === "done" ? r.summary : undefined } : { error: failMessage(r) };
}

/** Person page: take the positions from their profile (an undoable update_person). */
export async function takeProfilePositionsAction(fd: FormData): Promise<void> {
  const r = await write(fd, updatePerson, { person: str(fd, "personId") ?? "", positions: positionsOf(fd) });
  if (!r.ok) throw new Error(failMessage(r));
}

export async function createPersonAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const r = await write(fd, createPerson, {
    name: str(fd, "name") ?? "",
    nickname: str(fd, "nickname"),
    positions: positionsOf(fd),
    phone: str(fd, "phone"),
    paymentHandle: str(fd, "paymentHandle"),
  });
  return r.ok ? { ok: r.status === "done" ? r.summary : undefined } : { error: failMessage(r) };
}

export async function updatePersonAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const r = await write(fd, updatePerson, {
    person: str(fd, "personId") ?? "",
    name: str(fd, "name"),
    nickname: strOrNull(fd, "nickname"),
    positions: positionsOf(fd),
    phone: strOrNull(fd, "phone"),
    paymentHandle: strOrNull(fd, "paymentHandle"),
    showPaymentHandle: bool(fd, "showPaymentHandle"),
    notes: strOrNull(fd, "notes"),
    expectedVersion: int(fd, "version"),
  });
  return r.ok ? { ok: "Saved." } : { error: failMessage(r) };
}

export async function archivePersonAction(fd: FormData): Promise<void> {
  const archived = str(fd, "archived") !== "false";
  const r = await write(fd, archivePerson, { person: str(fd, "personId") ?? "", archived });
  if (!r.ok) throw new Error(failMessage(r));
  if (archived) redirect("/people");
}

/**
 * Person page → More options: merge another person into this one (merge_people, ADR 0023). Preview, then
 * confirm, like an agent; the preview lists every change and says it can't be undone.
 */
export async function mergePeopleAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const input = { keep: str(fd, "keep") ?? "", duplicate: str(fd, "duplicate") ?? "" };
  const r = await write(fd, mergePeople, input, { confirmToken: str(fd, "confirmToken") });
  if (!r.ok) return { error: failMessage(r) };
  if (r.status === "preview") {
    const { lines } = r.changes as MergePreview;
    return { preview: { summary: r.summary, token: r.confirmToken, lines, echo: { duplicate: input.duplicate } } };
  }
  return { ok: r.summary };
}

// ── Series & venues ──────────────────────────────────────────────────────

export async function createSeriesAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const weeks = int(fd, "weeks");
  const firstDate = str(fd, "firstDate");
  const time = str(fd, "time");
  const r = await write(fd, createSeries, {
    kind: str(fd, "kind") as never,
    name: str(fd, "name") ?? "",
    format: str(fd, "format") as never,
    venue: str(fd, "venue"),
    chatUrl: str(fd, "chatUrl"),
    chatLabel: str(fd, "chatLabel"),
    coverEmoji: str(fd, "coverEmoji"),
    allowTypewriter: bool(fd, "allowTypewriter"),
    roster: [...fd.entries()].flatMap(([k, v]) =>
      k.startsWith("role:") && (v === "regular" || v === "sub")
        ? [{ person: k.slice(5), role: v as "regular" | "sub" }]
        : [],
    ),
    schedule:
      firstDate && time && weeks
        ? {
            firstDate,
            time,
            weeks,
            durationMinutes: int(fd, "durationMinutes"),
            skipDates: [...all(fd, "skipDate"), ...(str(fd, "skipDates") ?? "").split(/[\s,]+/)].filter(Boolean),
          }
        : undefined,
  });
  if (!r.ok) return { error: failMessage(r) };
  redirect(r.status === "done" ? `/series/${r.result.id}` : "/series");
}

export async function setRosterAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const role = str(fd, "role") === "sub" ? ("sub" as const) : ("regular" as const);
  const r = await write(fd, setSeriesRoster, {
    seriesId: str(fd, "seriesId") ?? "",
    add: all(fd, "add").map((person) => ({ person, role })),
    remove: all(fd, "remove"),
  });
  return r.ok ? { ok: r.status === "done" ? r.summary : undefined } : { error: failMessage(r) };
}

/** Archive or restore a series. Its events stay as they are; the page lists any still scheduled. */
export async function archiveSeriesAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const r = await write(fd, archiveSeries, {
    seriesId: str(fd, "seriesId") ?? "",
    archived: str(fd, "archived") !== "false",
    expectedVersion: int(fd, "version"),
  });
  return r.ok ? { ok: r.status === "done" ? r.summary : undefined } : { error: failMessage(r) };
}

export async function createVenueAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const r = await write(fd, createVenue, {
    name: str(fd, "name") ?? "",
    address: str(fd, "address"),
    mapUrl: str(fd, "mapUrl"),
    notes: str(fd, "notes"),
  });
  return r.ok ? { ok: r.status === "done" ? r.summary : undefined } : { error: failMessage(r) };
}

/**
 * "+ New venue…" on the event and series forms (complexity review 2.2): adds the venue in the crew of the
 * form's page (`crewId`, from CrewScope), and hands it back so the form selects it without leaving.
 */
export async function addVenueAction(
  crewId: string | undefined,
  name: string,
  address: string,
): Promise<{ venue: { id: string; name: string } } | { error: string }> {
  const r = await write(crewId, createVenue, { name: name.trim(), address: address.trim() || undefined });
  // One with that name already: pick it rather than refuse.
  const existing = !r.ok && (r.error.details as { existingId?: unknown } | undefined)?.existingId;
  if (typeof existing === "string") return { venue: { id: existing, name: name.trim() } };
  if (!r.ok) return { error: failMessage(r) };
  if (r.status !== "done") return { error: "Couldn’t add the venue. Try again." };
  return { venue: { id: r.result.id, name: r.result.name } };
}

export async function updateVenueAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const r = await write(fd, updateVenue, {
    venue: str(fd, "venueId") ?? "",
    name: str(fd, "name"),
    address: strOrNull(fd, "address"),
    mapUrl: strOrNull(fd, "mapUrl"),
    notes: strOrNull(fd, "notes"),
    expectedVersion: int(fd, "version"),
  });
  return r.ok ? { ok: r.status === "done" ? r.summary : undefined } : { error: failMessage(r) };
}

// ── Lineups ──────────────────────────────────────────────────────────────

/** "+" on the builder, or "Build a lineup" on an event: start from a suggestion (or empty), then open it. */
export async function newLineupAction(fd: FormData): Promise<void> {
  const eventId = str(fd, "eventId") ?? "";
  const empty = str(fd, "start") === "empty";
  let slots: Record<string, string> = {};
  let system: LineupSystem | undefined;
  if (!empty) {
    const sug = await write(fd, suggestLineupCommand, { eventId });
    if (!sug.ok) throw new Error(failMessage(sug));
    if (sug.status === "done") ({ saveAs: slots, system } = sug.result);
  }
  const r = await write(fd, upsertLineup, { eventId, slots, system });
  if (!r.ok) throw new Error(failMessage(r));
  redirect(r.status === "done" ? `/events/${eventId}/lineups/${r.result.id}` : `/events/${eventId}`);
}

/** Save the lineup (as last saved) as a template on its series. */
export async function saveLineupTemplateAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const r = await write(fd, saveLineupTemplate, { lineupId: str(fd, "lineupId") ?? "", name: str(fd, "name") });
  return r.ok ? { ok: r.status === "done" ? r.summary : undefined } : { error: failMessage(r) };
}

/** A new option from a series template, then open it. */
export async function applyLineupTemplateAction(fd: FormData): Promise<void> {
  const eventId = str(fd, "eventId") ?? "";
  const r = await write(fd, applyLineupTemplate, { eventId, templateId: str(fd, "templateId") ?? "" });
  if (!r.ok) throw new Error(failMessage(r));
  redirect(r.status === "done" ? `/events/${eventId}/lineups/${r.result.id}` : `/events/${eventId}`);
}

export async function deleteLineupTemplateAction(fd: FormData): Promise<void> {
  const r = await write(fd, deleteLineupTemplate, { templateId: str(fd, "templateId") ?? "" });
  if (!r.ok) throw new Error(failMessage(r));
}

export interface SaveLineupResult {
  error?: string;
  version?: number;
  checks?: string[];
  /** For the "Saved · Undo" bar. */
  activityId?: string;
}

/** The builder's Save: the whole lineup at once, guarded by the version it was opened at. */
export async function saveLineupAction(input: {
  /** The crew the builder was opened in (CrewScope). */
  crewId: string;
  lineupId: string;
  version: number;
  name: string;
  system: LineupSystem;
  startRotation: number;
  slots: Record<string, string>;
}): Promise<SaveLineupResult> {
  const r = await write(input.crewId, upsertLineup, {
    lineupId: input.lineupId,
    expectedVersion: input.version,
    name: input.name,
    system: input.system,
    startRotation: input.startRotation,
    slots: input.slots,
    replaceSlots: true,
  });
  if (!r.ok) return { error: failMessage(r) };
  return r.status === "done"
    ? { version: r.result.version, checks: r.result.checks, ...(r.activityId ? { activityId: r.activityId } : {}) }
    : {};
}

/** The lineup builder's "Undo" right after a save. */
export async function undoLineupSaveAction(input: { crewId: string; activityId: string }): Promise<{ error?: string }> {
  const r = await write(input.crewId, undo, { activityId: input.activityId });
  return r.ok ? {} : { error: failMessage(r) };
}

export async function makePrimaryLineupAction(fd: FormData): Promise<void> {
  const r = await write(fd, setPrimaryLineup, { lineupId: str(fd, "lineupId") ?? "" });
  if (!r.ok) throw new Error(failMessage(r));
}

export async function deleteLineupAction(fd: FormData): Promise<void> {
  const eventId = str(fd, "eventId") ?? "";
  const r = await write(fd, deleteLineup, { lineupId: str(fd, "lineupId") ?? "" });
  if (!r.ok) throw new Error(failMessage(r));
  redirect(`/events/${eventId}/lineups`);
}

// ── Money ────────────────────────────────────────────────────────────────

const centsOf = (fd: FormData, k: string) => {
  const raw = str(fd, k);
  return raw === undefined ? undefined : (parseCents(raw) ?? -1);
};

export async function addChargeAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const split = str(fd, "split") === "per_head" ? ("per_head" as const) : ("even" as const);
  const amount = centsOf(fd, "amount");
  if (amount === undefined || amount < 0) return { error: "Enter an amount like 96 or 12.50." };
  const r = await write(fd, addCharge, {
    eventId: str(fd, "eventId"),
    seriesId: str(fd, "seriesId"),
    label: str(fd, "label") ?? "",
    split,
    over: (str(fd, "over") as "attendees" | "roster" | undefined) ?? undefined,
    totalCents: split === "even" ? amount : undefined,
    perHeadCents: split === "per_head" ? amount : undefined,
    collector: str(fd, "collector") ?? null,
  });
  return r.ok ? { ok: r.status === "done" ? `${r.summary}.` : undefined } : { error: failMessage(r) };
}

export async function updateChargeAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const amount = centsOf(fd, "amount");
  if (amount !== undefined && amount < 0) return { error: "Enter an amount like 96 or 12.50." };
  const perHead = str(fd, "split") === "per_head";
  const r = await write(fd, updateCharge, {
    chargeId: str(fd, "chargeId") ?? "",
    label: str(fd, "label"),
    totalCents: perHead ? undefined : amount,
    perHeadCents: perHead ? amount : undefined,
    collector: fd.has("collector") ? (str(fd, "collector") ?? null) : undefined,
  });
  return r.ok ? { ok: "Saved." } : { error: failMessage(r) };
}

export async function deleteChargeAction(fd: FormData): Promise<void> {
  const r = await write(fd, deleteCharge, { chargeId: str(fd, "chargeId") ?? "" });
  if (!r.ok) throw new Error(failMessage(r));
}

type ShareLine = { name: string; amount: string; note: string | null };
const shareLines = (shares: ShareLine[]) =>
  shares.map((sh) => `${sh.name}: ${sh.amount}${sh.note ? ` (${sh.note})` : ""}`);

/** Preview → confirm, like an agent: the preview lists every share. */
export async function finalizeChargeAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const r = await write(
    fd,
    finalizeCharge,
    { chargeId: str(fd, "chargeId") ?? "" },
    { confirmToken: str(fd, "confirmToken") },
  );
  if (!r.ok) return { error: failMessage(r) };
  if (r.status === "preview")
    return {
      preview: {
        summary: r.summary,
        token: r.confirmToken,
        lines: shareLines((r.changes as { shares: ShareLine[] }).shares),
        echo: {},
      },
    };
  return { ok: r.summary };
}

export async function resplitChargeAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const total = centsOf(fd, "total");
  if (total !== undefined && total < 0) return { error: "Enter a total like 160 or 96.50." };
  const r = await write(
    fd,
    resplitCharge,
    { chargeId: str(fd, "chargeId") ?? "", totalCents: total },
    { confirmToken: str(fd, "confirmToken") },
  );
  if (!r.ok) return { error: failMessage(r) };
  if (r.status === "preview")
    return {
      preview: {
        summary: r.summary,
        token: r.confirmToken,
        lines: shareLines((r.changes as { shares: ShareLine[] }).shares),
        echo: total === undefined ? {} : { total: str(fd, "total") ?? "" },
      },
    };
  return { ok: r.summary };
}

/**
 * Mark paid / unmark from a tap. These are consequential for agents (preview,
 * then confirm); here the organizer's tap is the confirmation, so the action
 * previews and confirms in one go. Undo is in Activity.
 */
export async function setPaidAction(fd: FormData): Promise<void> {
  const chargeId = str(fd, "chargeId") ?? "";
  const person = str(fd, "personId") ?? "";
  const paid = str(fd, "paid") !== "false";
  const method = str(fd, "method") ?? null;
  const run = (token?: string) =>
    paid
      ? write(fd, markPaid, { chargeId, people: [{ person, method }] }, { confirmToken: token })
      : write(fd, unmarkPaid, { chargeId, people: [person] }, { confirmToken: token });
  const preview = await run();
  if (!preview.ok) throw new Error(failMessage(preview));
  if (preview.status !== "preview") return;
  const done = await run(preview.confirmToken);
  if (!done.ok) throw new Error(failMessage(done));
}

// ── Player links and settings (M4) ───────────────────────────────────────

/**
 * Create, replace or turn off a player link: preview, then confirm with the token (ConfirmForm).
 * Creating a first link is one tap (`oneStep`): nothing is lost, and turning it off is one tap too.
 * Replacing and turning off keep the preview, which says what else stops (calendar feed, account).
 */
export async function issuePlayerLinkAction(_prev: FormState, fd: FormData): Promise<FormState> {
  return playerLinkStep(fd, issuePlayerLink);
}

export async function revokePlayerLinkAction(_prev: FormState, fd: FormData): Promise<FormState> {
  return playerLinkStep(fd, revokePlayerLink);
}

async function playerLinkStep(fd: FormData, cmd: typeof issuePlayerLink | typeof revokePlayerLink): Promise<FormState> {
  const unlinkAccount = fd.get("unlinkAccount") === "on";
  const run = (confirmToken?: string) =>
    write(fd, cmd, { person: str(fd, "personId") ?? "", unlinkAccount }, { confirmToken });
  const r = await run(str(fd, "confirmToken"));
  if (!r.ok) return { error: failMessage(r) };
  if (r.status === "preview") {
    const creating = cmd === issuePlayerLink && (r.changes as { replaces?: boolean }).replaces === false;
    if (str(fd, "oneStep") === "1" && creating) {
      const done = await run(r.confirmToken);
      return done.ok ? { ok: done.summary } : { error: failMessage(done) };
    }
    return {
      preview: { summary: r.summary, token: r.confirmToken, echo: unlinkAccount ? { unlinkAccount: "on" } : {} },
    };
  }
  return { ok: r.summary };
}

// ── Shared RSVP links (ADR 0013, always on: ADR 0018) ─────────────────────

const linkTarget = (fd: FormData) => {
  const eventId = str(fd, "eventId");
  const seriesId = str(fd, "seriesId");
  if (str(fd, "crew") === "1") return { crew: true };
  return eventId ? { eventId } : { seriesId: seriesId ?? "" };
};

/** Replace a shared RSVP link (one that leaked): preview, then confirm. Links are always on, so there's no "make". */
export async function issueRsvpLinkAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const r = await write(fd, issueRsvpLink, linkTarget(fd), { confirmToken: str(fd, "confirmToken") });
  if (!r.ok) return { error: failMessage(r) };
  if (r.status === "preview") return { preview: { summary: r.summary, token: r.confirmToken, echo: {} } };
  return { ok: r.summary };
}

const crewColorOf = (fd: FormData): CrewColor | undefined => {
  const c = str(fd, "color");
  return isCrewColor(c) ? c : undefined;
};

export async function updateCrewAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const r = await write(fd, updateCrew, {
    name: str(fd, "name"),
    timezone: str(fd, "timezone"),
    // An empty box clears the emoji (back to the default).
    emoji: fd.has("emoji") ? (str(fd, "emoji") ?? "") : undefined,
    color: crewColorOf(fd),
  });
  return r.ok ? { ok: r.status === "done" ? r.summary : undefined } : { error: failMessage(r) };
}

/** Settings → Links and notifications: which kinds the crew sends (update_crew pushKinds, ADR 0016). */
export async function updatePushKindsAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const r = await write(fd, updateCrew, { pushKinds: all(fd, "pushKinds") as PushKind[] });
  return r.ok ? { ok: r.status === "done" ? r.summary : undefined } : { error: failMessage(r) };
}

/**
 * Settings → Your account → Notifications to you: which captain notifications this account gets for the page's crew (ADR 0016
 * addendum 2026-12-08). The captain's own preference, like account push: not a command.
 */
export async function updateCaptainPushAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const session = await actingCrew(fd);
  if (!session) return { error: "You’re not a captain of that crew anymore." };
  const limited = await overLimit(["accountWrite", session.user.id]);
  if (limited) return { error: limited };
  const chosen = all(fd, "captainKinds");
  await setCaptainPushKinds(
    db(),
    session.user.id,
    session.crew.crewId,
    CAPTAIN_PUSH_KINDS.filter((k) => chosen.includes(k)),
  );
  revalidatePath("/settings/account");
  return { ok: "Saved." };
}

export async function updateSeriesAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const r = await write(fd, updateSeries, {
    seriesId: str(fd, "seriesId") ?? "",
    name: str(fd, "name"),
    chatUrl: strOrNull(fd, "chatUrl"),
    chatLabel: strOrNull(fd, "chatLabel"),
    coverEmoji: strOrNull(fd, "coverEmoji"),
    ...(fd.has("albumUrl") ? { albumUrl: strOrNull(fd, "albumUrl"), albumLabel: strOrNull(fd, "albumLabel") } : {}),
    ...(fd.has("allowTypewriterShown") ? { allowTypewriter: bool(fd, "allowTypewriter") } : {}),
    ...(fd.has("hideFromCrewLinkShown") ? { hideFromCrewLink: bool(fd, "hideFromCrewLink") } : {}),
    expectedVersion: int(fd, "version"),
  });
  return r.ok ? { ok: r.status === "done" ? r.summary : undefined } : { error: failMessage(r) };
}

/** Settings: whether this crew's games count for played-with suggestions (ADR 0017). */
export async function updatePlayedWithAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const r = await write(fd, updateCrew, { playedWithSuggestions: bool(fd, "playedWithSuggestions") });
  return r.ok ? { ok: r.status === "done" ? r.summary : undefined } : { error: failMessage(r) };
}

// ── Community (ADR 0017) ─────────────────────────────────────────────────

/** Invite someone from suggestions to this crew, optionally for one game. */
export async function invitePlayerAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const limited = await overLimit(["inviteUser", user.id]);
  if (limited) return { error: limited };
  const eventId = str(fd, "eventId");
  const personId = str(fd, "personId");
  const r = await write(fd, invitePlayer, {
    profileId: str(fd, "profileId") ?? "",
    ...(eventId ? { eventId } : {}),
    ...(personId ? { personId } : {}),
  });
  if (!r.ok) return { error: failMessage(r) };
  return { ok: r.status === "done" ? `Invited. ${r.result.name} sees it at My games.` : undefined };
}

export async function revokePlayerInviteAction(fd: FormData): Promise<void> {
  const r = await write(fd, revokePlayerInvite, { inviteId: str(fd, "inviteId") ?? "" });
  if (!r.ok) throw new Error(failMessage(r));
}

/** An organizer: "Don't suggest us to each other" from a suggestion list. Account-level, silent. */
export async function hideSuggestionAction(fd: FormData): Promise<void> {
  const user = await requireUser();
  if (await overLimit(["accountWrite", user.id])) return;
  try {
    await hideAccount(db(), user.id, str(fd, "profileId") ?? "");
  } catch (e) {
    // Gone since the page loaded: nothing left to hide.
    if (!(e instanceof AccountError)) throw e;
  }
  revalidatePath("/", "layout");
}

/** /me/profile. */
export async function updateProfileAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const limited = await overLimit(["accountWrite", user.id]);
  if (limited) return { error: limited };
  try {
    await updateProfile(db(), user.id, {
      displayName: str(fd, "displayName") ?? "",
      emoji: str(fd, "emoji") ?? null,
      positions: positionsOf(fd),
      paymentHandle: str(fd, "paymentHandle") ?? null,
      showPaymentHandle: bool(fd, "showPaymentHandle"),
      openToSub: bool(fd, "openToSub"),
      subNote: str(fd, "subNote") ?? null,
      findable: bool(fd, "findable") ? "played_with" : "off",
      inviteNotices: bool(fd, "inviteNotices"),
      expectedVersion: int(fd, "version"),
    });
  } catch (e) {
    if (e instanceof AccountError) return { error: e.message };
    if (e instanceof ZodError) return { error: e.issues[0]?.message ?? "Check the form." };
    throw e;
  }
  revalidatePath("/", "layout");
  return { ok: "Saved. Your crews see the change." };
}

export async function unhideAction(fd: FormData): Promise<void> {
  const user = await requireUser();
  await unhideAccount(db(), user.id, str(fd, "profileId") ?? "");
  revalidatePath("/me/profile");
}

/** /me: answer a captain's invite. "hide" also says "Don't suggest us to each other". */
export async function answerInviteAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const limited = await overLimit(["accountWrite", user.id]);
  if (limited) return { error: limited };
  const op = str(fd, "answer") ?? "";
  try {
    if (op === "hide") {
      await hideInviter(db(), user.id, str(fd, "inviteId") ?? "");
      revalidatePath("/me");
      return { ok: "Done. You won’t see each other in suggestions." };
    }
    if (op !== "join" && op !== "join_in" && op !== "not_now") return { error: "Pick Join or Not now." };
    const r = await answerPlayerInvite(db(), user.id, str(fd, "inviteId") ?? "", op as InviteAnswer);
    revalidatePath("/", "layout");
    if (op === "not_now") return { ok: "Okay. Nothing more about it." };
    return { ok: r.closed ? `You’re on the list. ${r.closed}` : "You’re on the list. Welcome!" };
  } catch (e) {
    if (e instanceof AccountError) return { error: e.message };
    throw e;
  }
}

/** /me: notifications on this device for every crew this account plays in (ADR 0016 addendum). */
export async function myAccountPushAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const limited = await overLimit(["accountWrite", user.id]);
  if (limited) return { error: limited };
  const endpoint = str(fd, "endpoint") ?? "";
  if (str(fd, "op") === "off") {
    await removeAccountPushSubscription(db(), user.id, endpoint);
    return { ok: "Notifications off on this device." };
  }
  try {
    await saveAccountPushSubscription(db(), user.id, {
      endpoint,
      p256dh: str(fd, "p256dh") ?? "",
      auth: str(fd, "auth") ?? "",
    });
  } catch (e) {
    if (e instanceof PushError) return { error: e.message };
    throw e;
  }
  return { ok: "Notifications on." };
}

/** /me: make or reset the account's calendar link (every crew). */
export async function myAccountCalendarAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const reset = bool(fd, "reset");
  const url = await setAccountCalendarFeed(db(), user.id, reset);
  return { secret: url, ...(reset ? { ok: "New link made. Subscribe with this one." } : {}) };
}

// ── Activity ─────────────────────────────────────────────────────────────

export async function undoAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const r = await write(fd, undo, { activityId: str(fd, "activityId") ?? "" });
  return r.ok ? { ok: r.status === "done" ? r.summary : undefined } : { error: failMessage(r) };
}

/** Home's Needs attention: put a reminder away for the crew (ADR 0021). Undo lives in Activity. */
export async function dismissAttentionAction(fd: FormData): Promise<void> {
  const r = await write(fd, dismissAttentionItem, {
    // Checked by the command's schema: only reminder kinds pass.
    kind: (str(fd, "kind") ?? "") as DismissableKind,
    eventId: str(fd, "eventId") ?? "",
  });
  if (!r.ok) throw new Error(failMessage(r));
}

// ── Captains (ADR 0011) ──────────────────────────────────────────────────

export async function addMeAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const person = str(fd, "person");
  const r = await write(fd, addMe, { ...(person ? { person } : {}), positions: all(fd, "positions") as Position[] });
  if (!r.ok) return { error: failMessage(r) };
  return { ok: r.status === "done" ? `${r.result.name} is you now. You can RSVP and play like anyone.` : undefined };
}

export async function unlinkAccountAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const r = await write(fd, unlinkAccount, { person: str(fd, "personId") ?? "" });
  return r.ok ? { ok: r.status === "done" ? r.summary : undefined } : { error: failMessage(r) };
}

/** Preview, then confirm; the link comes back once, as `secret`. */
export async function inviteCoCaptainAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const r = await write(fd, inviteCoCaptain, {}, { confirmToken: str(fd, "confirmToken") });
  if (!r.ok) return { error: failMessage(r) };
  if (r.status === "preview") return { preview: { summary: r.summary, token: r.confirmToken, echo: {} } };
  return {
    ok: "Copy the link now and send it to your co-captain. It won't be shown again, works once, and expires in 7 days.",
    secret: r.result.url,
  };
}

export async function transferOwnershipAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const r = await write(
    fd,
    transferOwnership,
    { organizer: str(fd, "organizer") ?? "" },
    { confirmToken: str(fd, "confirmToken") },
  );
  if (!r.ok) return { error: failMessage(r) };
  if (r.status === "preview") return { preview: { summary: r.summary, token: r.confirmToken, echo: {} } };
  return { ok: `${r.result.owner.name} owns the crew now. You're a co-captain.` };
}

export async function revokeInviteAction(fd: FormData): Promise<void> {
  const r = await write(fd, revokeCoCaptainInvite, { inviteId: str(fd, "inviteId") ?? "" });
  if (!r.ok) throw new Error(failMessage(r));
}

export async function removeCoCaptainAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const organizer = str(fd, "organizer") ?? "";
  // The form only offers the choice when they made invites; unticked means "keep them".
  const cancelInvites = !fd.has("invitesChoice") || fd.get("cancelInvites") === "on";
  const r = await write(fd, removeCoCaptain, { organizer, cancelInvites }, { confirmToken: str(fd, "confirmToken") });
  if (!r.ok) return { error: failMessage(r) };
  if (r.status === "preview")
    return {
      preview: {
        summary: r.summary,
        token: r.confirmToken,
        echo: { invitesChoice: "1", ...(cancelInvites ? { cancelInvites: "on" } : {}) },
      },
    };
  if (r.result.removed.id === (await requireUser()).id) redirect("/");
  return { ok: r.summary };
}

/** /join/<token>: become a co-captain. The page shows the invite; this spends it. */
export async function acceptInviteAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const limited = await overLimit(["joinIp", await clientIp()], ["joinUser", user.id]);
  if (limited) return { error: limited };
  let crewId: string;
  try {
    ({ crewId } = await acceptInvite(db(), user.id, str(fd, "token") ?? ""));
  } catch (e) {
    if (e instanceof AccountError) return { error: e.message };
    throw e;
  }
  await rememberCrew(crewId);
  revalidatePath("/", "layout");
  redirect("/?joined=1");
}

// ── Player accounts (ADR 0011) ───────────────────────────────────────────

/** From /p/<token>/account: the link proves who they are, the session which account. */
export async function claimPlayerLinkAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await requireUser();
  const limited = await overLimit(["playerIp", await clientIp()], ["claimUser", user.id]);
  if (limited) return { error: limited };
  try {
    await claimPlayerLink(db(), user.id, playerLinkSecret(), str(fd, "token") ?? "");
  } catch (e) {
    if (e instanceof AccountError) return { error: e.message };
    throw e;
  }
  redirect("/me");
}

/** An answer from /me: same command and rules as a player link, as the person this account is. */
export async function myRsvpAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const { ctx, player } = await requirePlayer(str(fd, "personId") ?? "");
  const limited = await overLimit(["playerWrite", player.personId]);
  if (limited) return { error: limited };
  const r = await execute(ctx, setMyRsvp, {
    eventId: str(fd, "eventId") ?? "",
    status: (str(fd, "status") ?? "") as SelfRsvpChoice,
    note: strOrNull(fd, "note"),
  });
  if (!r.ok) return { error: failMessage(r) };
  revalidatePath("/me");
  revalidatePath("/"); // Home's Next up can be a game this account plays in another crew.
  if (r.status !== "done") return null;
  flushPushSoon(player.crewId, { captains: true });
  return { ok: answered((str(fd, "status") ?? "") as SelfRsvpChoice, r.result.waitlisted) };
}

/** /me: "I sent it" for a share this account's person owes (claim_paid, M7), or take it back. */
export async function myClaimAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const { ctx, player } = await requirePlayer(str(fd, "personId") ?? "");
  const limited = await overLimit(["playerWrite", player.personId]);
  if (limited) return { error: limited };
  const claimed = str(fd, "claimed") !== "false";
  const r = await execute(ctx, claimPaid, { chargeId: str(fd, "chargeId") ?? "", claimed });
  if (!r.ok) return { error: failMessage(r) };
  revalidatePath("/me");
  return { ok: claimed ? "Thanks! Your organizer will check and mark it paid." : "Okay, taken back." };
}

export async function unlinkMeAction(fd: FormData): Promise<void> {
  const { user, player } = await requirePlayer(str(fd, "personId") ?? "");
  await unlinkMyAccount(db(), user.id, player.personId);
  revalidatePath("/me");
  redirect("/me");
}
