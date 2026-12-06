/** The crew itself: name, defaults and organizers (DESIGN §7 Settings). */
import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { crewLook, type CrewColor } from "@/domain/look";
import * as s from "@/db/schema";
import { inviteStatus } from "../invites";
import { pushConfig } from "../push";
import { openPlayerInvites, type PlayerInviteView } from "./community";
import { actorUserId, CommandError, defineRead, defineWrite, type RunContext } from "./core";
import { crewColor, emoji, rsvpMode, storedEmoji } from "./schemas";

export interface CrewView {
  id: string;
  name: string;
  /** IANA zone; event times display in it. */
  timezone: string;
  currency: string;
  /** Default for series and events that don't set their own. */
  rsvpMode: s.RsvpMode;
  /** The crew's emoji, or null for the default (🏐). `look` has it filled in. */
  emoji: string | null;
  /** Decorative only: header bands, emoji tiles, link previews. Never a status colour (ADR 0015). */
  color: CrewColor;
  /** `id` is what remove_co_captain takes. Emails only with admin. */
  organizers: { id: string; name: string; role: "owner" | "organizer"; email?: string; isYou: boolean }[];
  /** Unused co-captain invite links that still work. Admin only. */
  openInvites?: { id: string; invitedBy: string | null; invitedById: string | null; expiresAt: string }[];
  /** The account asking: its role here, and the person that is them, if any (ADR 0011). */
  you: { role: "owner" | "organizer" | null; personId: string | null };
  people: number;
  /** Active people with a player link. */
  playerLinks: number;
  /** Active people someone signed in as. */
  accounts: number;
  /**
   * Opt-in push notifications to players (ADR 0016): whether this server can send them, which kinds the
   * crew allows (update_crew pushKinds), and how many people turned them on on at least one device.
   */
  push: { configured: boolean; kinds: Record<s.PushKind, boolean>; people: number };
  /** The crew's past games count for "people you've played with" suggestions (ADR 0017). */
  playedWithSuggestions: boolean;
  /** Invites to people from outside the crew that are still waiting (invite_player). Names only. */
  playerInvites: PlayerInviteView[];
}

async function crewView(ctx: RunContext): Promise<CrewView> {
  const admin = ctx.scopes.has("admin");
  const [organizers, people, invites, pushPeople, accountPush, playerInvites] = await Promise.all([
    ctx.db
      .select({ id: s.user.id, name: s.user.name, email: s.user.email, role: s.crewMembers.role })
      .from(s.crewMembers)
      .innerJoin(s.user, eq(s.user.id, s.crewMembers.userId))
      .where(eq(s.crewMembers.crewId, ctx.crewId))
      .orderBy(asc(s.user.name)),
    ctx.db
      .select({ id: s.people.id, token: s.people.playerToken, userId: s.people.userId })
      .from(s.people)
      .where(and(eq(s.people.crewId, ctx.crewId), isNull(s.people.archivedAt))),
    admin
      ? ctx.db
          .select({ i: s.crewInvites, by: s.user.name })
          .from(s.crewInvites)
          .leftJoin(s.user, eq(s.user.id, s.crewInvites.createdBy))
          .where(eq(s.crewInvites.crewId, ctx.crewId))
          .orderBy(asc(s.crewInvites.expiresAt))
      : [],
    ctx.db
      .selectDistinct({ personId: s.pushSubscriptions.personId })
      .from(s.pushSubscriptions)
      .where(eq(s.pushSubscriptions.crewId, ctx.crewId)),
    ctx.db
      .selectDistinct({ personId: s.people.id })
      .from(s.people)
      .innerJoin(s.accountPushSubscriptions, eq(s.accountPushSubscriptions.userId, s.people.userId))
      .where(and(eq(s.people.crewId, ctx.crewId), isNull(s.people.archivedAt))),
    openPlayerInvites(ctx),
  ]);
  const me = actorUserId(ctx.actor);
  return {
    id: ctx.crew.id,
    name: ctx.crew.name,
    timezone: ctx.crew.timezone,
    currency: ctx.crew.currency,
    rsvpMode: ctx.crew.rsvpMode,
    emoji: ctx.crew.emoji,
    color: crewLook(ctx.crew).color,
    // The owner first, then co-captains by name.
    organizers: [...organizers.filter((o) => o.role === "owner"), ...organizers.filter((o) => o.role !== "owner")].map(
      (o) => ({
        id: o.id,
        name: o.name,
        role: o.role,
        ...(admin ? { email: o.email } : {}),
        isYou: o.id === me,
      }),
    ),
    ...(admin
      ? {
          openInvites: invites
            .filter(({ i }) => inviteStatus(i, ctx.now) === "open")
            .map(({ i, by }) => ({
              id: i.id,
              invitedBy: by,
              invitedById: i.createdBy,
              expiresAt: i.expiresAt.toISOString(),
            })),
        }
      : {}),
    you: {
      role: organizers.find((o) => o.id === me)?.role ?? null,
      personId: me ? (people.find((p) => p.userId === me)?.id ?? null) : null,
    },
    people: people.length,
    playerLinks: people.filter((p) => p.token !== null).length,
    accounts: people.filter((p) => p.userId !== null).length,
    push: {
      configured: pushConfig() !== null,
      kinds: Object.fromEntries(s.PUSH_KINDS.map((k) => [k, !ctx.crew.pushOff.includes(k)])) as Record<
        s.PushKind,
        boolean
      >,
      people: new Set([...pushPeople, ...accountPush].map((p) => p.personId)).size,
    },
    playedWithSuggestions: ctx.crew.playedWithSuggestions,
    playerInvites,
  };
}

export const getCrew = defineRead({
  name: "get_crew",
  title: "Get the crew",
  description:
    "The crew's name, emoji and colour, time zone, currency, default RSVP mode (organizer, or players answering on their links), organizers with ids (emails and open co-captain invites with admin), who you are here (role, your person id), how many people have player links or accounts, whether the crew's games count for played-with suggestions, and invites to people from outside the crew that are still waiting (playerInvites).",
  scope: "read",
  input: z.object({}),
  run: (ctx) => crewView(ctx),
});

type CrewPatch = {
  name?: string;
  rsvpMode?: s.RsvpMode;
  timezone?: string;
  emoji?: string | null;
  color?: string | null;
  pushOff?: s.PushKind[];
  playedWithSuggestions?: boolean;
};

const isTimeZone = (z: string) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: z });
    return true;
  } catch {
    return false;
  }
};

const timezone = z
  .string()
  .trim()
  .refine(isTimeZone, "Not a time zone. Use an IANA name like America/Chicago.")
  .describe(
    "IANA time zone, e.g. America/Chicago. Events keep their moment in time, so their local times shift: check upcoming events afterwards.",
  );

export const updateCrew = defineWrite({
  name: "update_crew",
  title: "Edit crew settings",
  description:
    'Rename the crew, set its emoji and colour, change its default RSVP mode, fix its time zone, or choose which opt-in push notifications players may get (pushKinds). The emoji and colour show on player and RSVP links, link previews and the app header; the colour is decorative and never marks status. "organizer": organizers record RSVPs. "players": people answer on their player links or a shared RSVP link. Series and events can override the default. A new time zone keeps every event at the same moment, so local times shift.',
  scope: "admin",
  idempotent: true,
  destructive: false,
  input: z.object({
    name: z.string().trim().min(1).max(80).optional(),
    rsvpMode: rsvpMode.optional(),
    timezone: timezone.optional(),
    emoji: emoji.describe('One emoji for the crew, e.g. "🦈". Null or "" = the default volleyball'),
    color: crewColor.optional().describe("Decorative crew colour: sand (default), sky, clay or chalk"),
    pushKinds: z
      .array(z.enum(s.PUSH_KINDS))
      .optional()
      .describe(
        "The push notifications players may get, if they turn them on on their own device: game_reminder (a day before, to people who are in), moved_up (when an organizer moves someone off the waitlist), rsvp_closing (2 hours before RSVPs close, to maybes and people who haven't answered). Kinds left out are off. ocaptain sends nothing else.",
      ),
    playedWithSuggestions: z
      .boolean()
      .optional()
      .describe(
        "Whether this crew's past games count for \"people you've played with\" suggestions in other crews (default on). Off: they stop counting at once, for everyone.",
      ),
  }),
  async run(ctx, input) {
    const changes: CrewPatch = {};
    if (input.pushKinds !== undefined) {
      const off = s.PUSH_KINDS.filter((k) => !input.pushKinds?.includes(k));
      if (
        JSON.stringify(off) !==
        JSON.stringify([...ctx.crew.pushOff].sort((a, z) => s.PUSH_KINDS.indexOf(a) - s.PUSH_KINDS.indexOf(z)))
      )
        changes.pushOff = off;
    }
    if (input.name !== undefined && input.name !== ctx.crew.name) changes.name = input.name;
    if (input.playedWithSuggestions !== undefined && input.playedWithSuggestions !== ctx.crew.playedWithSuggestions)
      changes.playedWithSuggestions = input.playedWithSuggestions;
    if (input.rsvpMode !== undefined && input.rsvpMode !== ctx.crew.rsvpMode) changes.rsvpMode = input.rsvpMode;
    if (input.timezone !== undefined && input.timezone !== ctx.crew.timezone) changes.timezone = input.timezone;
    const nextEmoji = storedEmoji(input.emoji);
    if (nextEmoji !== undefined && nextEmoji !== ctx.crew.emoji) changes.emoji = nextEmoji;
    if (input.color !== undefined && input.color !== crewLook(ctx.crew).color) changes.color = input.color;
    if (!Object.keys(changes).length)
      return { result: await crewView(ctx), summary: `No changes to ${ctx.crew.name}`, noop: true };
    const before: CrewPatch = {
      ...(changes.name ? { name: ctx.crew.name } : {}),
      ...(changes.rsvpMode ? { rsvpMode: ctx.crew.rsvpMode } : {}),
      ...(changes.timezone ? { timezone: ctx.crew.timezone } : {}),
      ...(changes.pushOff ? { pushOff: ctx.crew.pushOff } : {}),
      ...("emoji" in changes ? { emoji: ctx.crew.emoji } : {}),
      ...("color" in changes ? { color: ctx.crew.color } : {}),
      ...(changes.playedWithSuggestions !== undefined ? { playedWithSuggestions: ctx.crew.playedWithSuggestions } : {}),
    };
    await ctx.db.update(s.crews).set(changes).where(eq(s.crews.id, ctx.crewId));
    const what = [
      changes.name ? `renamed to ${changes.name}` : null,
      changes.rsvpMode
        ? changes.rsvpMode === "players"
          ? "players RSVP on their links by default"
          : "organizers record RSVPs by default"
        : null,
      changes.timezone ? `time zone ${changes.timezone} (event times now show in it)` : null,
      "emoji" in changes ? (changes.emoji ? `emoji ${changes.emoji}` : "default emoji") : null,
      changes.color ? `colour ${changes.color}` : null,
      changes.playedWithSuggestions === undefined
        ? null
        : changes.playedWithSuggestions
          ? "games count for played-with suggestions"
          : "games don't count for played-with suggestions",
      changes.pushOff
        ? changes.pushOff.length === s.PUSH_KINDS.length
          ? "no push notifications"
          : `push notifications: ${s.PUSH_KINDS.filter((k) => !changes.pushOff?.includes(k)).join(", ")}`
        : null,
    ].filter(Boolean);
    const next = { ...ctx, crew: { ...ctx.crew, ...changes } };
    return {
      result: await crewView(next),
      summary: `Crew settings: ${what.join("; ")}`,
      undo: { before, after: changes },
    };
  },
  async undo(ctx, data) {
    const patch = z.object({
      name: z.string().optional(),
      rsvpMode: rsvpMode.optional(),
      timezone: z.string().optional(),
      emoji: z.string().nullable().optional(),
      color: z.string().nullable().optional(),
      pushOff: z.array(z.enum(s.PUSH_KINDS)).optional(),
      playedWithSuggestions: z.boolean().optional(),
    });
    const { before, after } = z.object({ before: patch, after: patch }).parse(data);
    const moved =
      (after.name !== undefined && after.name !== ctx.crew.name) ||
      (after.rsvpMode !== undefined && after.rsvpMode !== ctx.crew.rsvpMode) ||
      (after.timezone !== undefined && after.timezone !== ctx.crew.timezone) ||
      (after.emoji !== undefined && after.emoji !== ctx.crew.emoji) ||
      (after.color !== undefined && after.color !== ctx.crew.color) ||
      (after.pushOff !== undefined && JSON.stringify(after.pushOff) !== JSON.stringify(ctx.crew.pushOff)) ||
      (after.playedWithSuggestions !== undefined && after.playedWithSuggestions !== ctx.crew.playedWithSuggestions);
    if (moved) throw new CommandError("conflict", "Crew settings changed again since. Change them directly instead.");
    await ctx.db.update(s.crews).set(before).where(eq(s.crews.id, ctx.crewId));
    return { summary: "Restored the previous crew settings" };
  },
});
