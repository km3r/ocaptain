/**
 * Account commands (architecture review 2026-12-12 #2): what a signed-in account does for itself, outside any
 * one crew. Starting or joining a crew, claiming a link, its profile, hides and invites, its devices and
 * calendar feed. Crew work goes through `execute()`; this is the same contract for the account side:
 *
 * - zod input, checked first; the account acting comes only from the context, never from input;
 * - one rate limit per account (`limit`, default `accountWrite`), counted before anything runs;
 * - one error shape: a `CommandFailure`, like execute()'s, so `failMessage` works for both;
 * - each command checks its own authorization (a link token, a membership, "that invite is yours").
 *
 * The functions in account.ts, community.ts, push.ts and sample.ts stay the implementation (each runs in its
 * own transaction and writes its own activity rows where a crew should see it). App code doesn't call them
 * for writes: eslint.config.mjs refuses those imports in src/app and src/lib. Not MCP tools: agents act in
 * one crew, for an organizer, through crew commands.
 */
import { and, eq } from "drizzle-orm";
import { z, ZodError } from "zod";
import type { Db } from "@/db/client";
import * as s from "@/db/schema";
import {
  acceptInvite,
  AccountError,
  claimFromSharedLink,
  claimPlayerLink,
  createCrew,
  isTimeZone,
  newCrewInput,
  unlinkMyAccount,
} from "./account";
import { CommandError, LINK_SCOPES } from "./commands/core";
import { execute, type CommandFailure } from "./commands/execute";
import { getRsvpLinkView } from "./commands/rsvp-links";
import {
  answerPlayerInvite,
  hideAccount,
  hideInviter,
  profileInput,
  setAccountCalendarFeed,
  unhideAccount,
  updateProfile,
} from "./community";
import { playerLinkSecret, resolveRsvpLink } from "./player-links";
import { PushError, removeAccountPushSubscription, saveAccountPushSubscription, setCaptainPushKinds } from "./push";
import { hit, tooMany, type RateRuleName } from "./rate-limit";
import { deleteSample, startSample } from "./sample";

/** Who is acting: a signed-in account (src/lib/session.ts builds this). */
export interface AccountContext {
  db: Db;
  userId: string;
  /** Injectable clock for tests. */
  now?: Date;
  /** HMAC secret for player and RSVP links; defaults to env PLAYER_LINK_SECRET. */
  playerLinkSecret?: string;
}

export interface AccountRunContext {
  db: Db;
  userId: string;
  now: Date;
  /** The link secret (throws if it isn't set): only commands that read a link call it. */
  linkSecret(): string;
}

export interface AccountCommand<I extends z.ZodType = z.ZodType, O = unknown> {
  name: string;
  /** What it does, in one or two sentences. */
  description: string;
  input: I;
  /** The rate rule counted per account before it runs. */
  limit?: RateRuleName;
  run(ctx: AccountRunContext, input: z.output<I>): Promise<O>;
}

// `any` only erases the generic parameters for the list; each command is checked against its own schema.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyAccountCommand = AccountCommand<any, any>;

export const defineAccount = <I extends z.ZodType, O>(c: AccountCommand<I, O>): AccountCommand<I, O> => c;

export type AccountResult<O> = { ok: true; result: O } | CommandFailure;

const failure = (code: CommandError["code"], message: string, details?: unknown): CommandFailure => ({
  ok: false,
  error: { code, message, ...(details === undefined ? {} : { details }) },
});

/** Run an account command: limit, validate, run; expected failures come back as a `CommandFailure`. */
export async function executeAccount<I extends z.ZodType, O>(
  ctx: AccountContext,
  cmd: AccountCommand<I, O>,
  input: z.input<I>,
): Promise<AccountResult<O>> {
  const now = ctx.now ?? new Date();
  const limited = await hit(ctx.db, cmd.limit ?? "accountWrite", ctx.userId, now);
  if (!limited.ok) return failure("rejected", tooMany(limited.retryAfter));
  const parsed = cmd.input.safeParse(input);
  if (!parsed.success) return failure("invalid_input", z.prettifyError(parsed.error), { issues: parsed.error.issues });
  try {
    const result = await cmd.run(
      { db: ctx.db, userId: ctx.userId, now, linkSecret: () => playerLinkSecret(ctx.playerLinkSecret) },
      parsed.data,
    );
    return { ok: true, result };
  } catch (e) {
    if (e instanceof CommandError) return failure(e.code, e.message, e.details === undefined ? undefined : e.details);
    if (e instanceof AccountError || e instanceof PushError) return failure("rejected", e.message);
    if (e instanceof ZodError)
      return failure("invalid_input", e.issues[0]?.message ?? "Check the form.", { issues: e.issues });
    throw e;
  }
}

const id = (what: string) => z.string().trim().min(1, `${what} is missing.`);

// ── Crews ────────────────────────────────────────────────────────────────

export const startCrew = defineAccount({
  name: "start_crew",
  description: "Start a crew with this account as its owner (and, with addMe, as one of its people).",
  input: newCrewInput,
  run: (ctx, input) => createCrew(ctx.db, ctx.userId, input),
});

export const startSampleCrew = defineAccount({
  name: "start_sample_crew",
  description: "Make this account's sample crew (ADR 0019), or open the one it has. An unknown time zone means UTC.",
  input: z.object({ timezone: z.string().optional() }),
  run: (ctx, { timezone }) =>
    startSample(ctx.db, ctx.userId, timezone && isTimeZone(timezone) ? timezone : "UTC", ctx.now),
});

export const deleteSampleCrew = defineAccount({
  name: "delete_sample_crew",
  description: "Delete this account's sample crew. Only a sample this account owns; anything else is left alone.",
  input: z.object({ crewId: id("The crew") }),
  run: async (ctx, { crewId }) => ({ deleted: await deleteSample(ctx.db, ctx.userId, crewId) }),
});

export const acceptCoCaptainInvite = defineAccount({
  name: "accept_co_captain_invite",
  description: "Join a crew as a co-captain with an invite link's token (ADR 0011). One use.",
  input: z.object({ token: z.string() }),
  limit: "joinUser",
  run: (ctx, { token }) => acceptInvite(ctx.db, ctx.userId, token, ctx.now),
});

/** Captain notifications are the account's own choice per crew, so only in a crew it captains. */
export const setMyCaptainPush = defineAccount({
  name: "set_my_captain_push",
  description: "Which captain notifications this account gets from one crew it captains (ADR 0016).",
  input: z.object({ crewId: id("The crew"), kinds: z.array(z.enum(s.CAPTAIN_PUSH_KINDS)) }),
  async run(ctx, { crewId, kinds }) {
    const [member] = await ctx.db
      .select({ u: s.crewMembers.userId })
      .from(s.crewMembers)
      .where(and(eq(s.crewMembers.crewId, crewId), eq(s.crewMembers.userId, ctx.userId)));
    if (!member) throw new CommandError("forbidden", "You’re not a captain of that crew anymore.");
    await setCaptainPushKinds(ctx.db, ctx.userId, crewId, kinds);
    return { kinds };
  },
});

// ── Player accounts (ADR 0011, 0025) ─────────────────────────────────────

export const claimPlayerLinkCommand = defineAccount({
  name: "claim_player_link",
  description: "Keep a player link's person on this account. The link is the proof.",
  input: z.object({ token: z.string() }),
  limit: "claimUser",
  run: (ctx, { token }) => claimPlayerLink(ctx.db, ctx.userId, ctx.linkSecret(), token, ctx.now),
});

/**
 * Keep a name from a shared RSVP link on this account (ADR 0025). The link decides: its token must work, and
 * the person must be one it lists, checked the way the link page does (get_rsvp_link_view).
 */
export const claimFromSharedLinkCommand = defineAccount({
  name: "claim_from_shared_link",
  description: "Keep a name picked on a shared RSVP link on this account: the link's token and the person.",
  input: z.object({ token: z.string(), person: id("The name") }),
  limit: "claimUser",
  async run(ctx, { token, person }) {
    const target = await resolveRsvpLink(ctx.db, ctx.linkSecret(), token);
    if (!target)
      throw new CommandError("not_found", "This RSVP link doesn't work anymore. Ask your organizer for the new one.");
    const view = await execute(
      {
        db: ctx.db,
        crewId: target.crewId,
        actor: { kind: "link", link: { kind: target.kind, id: target.id } },
        scopes: LINK_SCOPES,
        now: ctx.now,
        playerLinkSecret: ctx.linkSecret(),
      },
      getRsvpLinkView,
      { person },
    );
    if (!view.ok) throw new CommandError(view.error.code, view.error.message);
    if (view.status !== "done" || !view.result.me)
      throw new CommandError("not_found", "That name isn't in the crew anymore. Pick again.");
    return claimFromSharedLink(ctx.db, ctx.userId, target.crewId, view.result.me.id, ctx.now);
  },
});

export const unlinkMe = defineAccount({
  name: "unlink_me",
  description: "Take this account off one of its people (/me). Only its own; anything else changes nothing.",
  input: z.object({ personId: id("The person") }),
  async run(ctx, { personId }) {
    await unlinkMyAccount(ctx.db, ctx.userId, personId, ctx.now);
    return { personId };
  },
});

// ── Community (ADR 0017) ─────────────────────────────────────────────────

export const updateMyProfile = defineAccount({
  name: "update_my_profile",
  description: "Save this account's profile; its crews' person rows follow where they allow (ADR 0017).",
  input: profileInput,
  run: (ctx, input) => updateProfile(ctx.db, ctx.userId, input, ctx.now),
});

export const hideProfile = defineAccount({
  name: "hide_profile",
  description: "“Don't suggest us to each other”: hide another account both ways, and close open invites between them.",
  input: z.object({ profileId: id("The person") }),
  async run(ctx, { profileId }) {
    await hideAccount(ctx.db, ctx.userId, profileId, ctx.now);
    return { hidden: profileId };
  },
});

export const unhideProfile = defineAccount({
  name: "unhide_profile",
  description: "Undo a hide this account made.",
  input: z.object({ profileId: id("The person") }),
  async run(ctx, { profileId }) {
    await unhideAccount(ctx.db, ctx.userId, profileId);
    return { unhidden: profileId };
  },
});

export const answerInvite = defineAccount({
  name: "answer_player_invite",
  description:
    "Answer a captain's invite to this account: join, join for the game it names, not now, or hide (“Don't suggest us to each other”).",
  input: z.object({
    inviteId: id("The invite"),
    answer: z.enum(["join", "join_in", "not_now", "hide"], { error: "Pick Join or Not now." }),
  }),
  async run(ctx, { inviteId, answer }) {
    if (answer === "hide") {
      await hideInviter(ctx.db, ctx.userId, inviteId, ctx.now);
      return { closed: null };
    }
    const r = await answerPlayerInvite(ctx.db, ctx.userId, inviteId, answer, ctx.now);
    return { closed: r.closed };
  },
});

// ── Devices and feeds ────────────────────────────────────────────────────

export const saveMyDevice = defineAccount({
  name: "save_my_device",
  description: "Turn on notifications on this browser for every crew this account plays in or captains.",
  input: z.object({ endpoint: z.string(), p256dh: z.string(), auth: z.string() }),
  async run(ctx, sub) {
    await saveAccountPushSubscription(ctx.db, ctx.userId, sub);
    return { on: true };
  },
});

export const removeMyDevice = defineAccount({
  name: "remove_my_device",
  description: "Turn off notifications on this browser for this account.",
  input: z.object({ endpoint: z.string() }),
  async run(ctx, { endpoint }) {
    await removeAccountPushSubscription(ctx.db, ctx.userId, endpoint);
    return { on: false };
  },
});

export const setMyCalendarLink = defineAccount({
  name: "set_my_calendar_link",
  description: "Make (or, with reset, replace) this account's calendar link for every crew. Returns the URL.",
  input: z.object({ reset: z.boolean().default(false) }),
  run: async (ctx, { reset }) => ({
    url: await setAccountCalendarFeed(ctx.db, ctx.userId, reset, ctx.linkSecret(), ctx.now),
  }),
});

/** Every account command, for the guarantees test (account-commands.test.ts). */
export const ACCOUNT_COMMANDS: readonly AnyAccountCommand[] = [
  startCrew,
  startSampleCrew,
  deleteSampleCrew,
  acceptCoCaptainInvite,
  setMyCaptainPush,
  claimPlayerLinkCommand,
  claimFromSharedLinkCommand,
  unlinkMe,
  updateMyProfile,
  hideProfile,
  unhideProfile,
  answerInvite,
  saveMyDevice,
  removeMyDevice,
  setMyCalendarLink,
];
