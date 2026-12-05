/** The crew itself: name, defaults and organizers (DESIGN §7 Settings). */
import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import * as s from "@/db/schema";
import { inviteStatus } from "../invites";
import { actorUserId, CommandError, defineRead, defineWrite, type RunContext } from "./core";
import { rsvpMode } from "./schemas";

export interface CrewView {
  id: string;
  name: string;
  /** IANA zone; event times display in it. */
  timezone: string;
  currency: string;
  /** Default for series and events that don't set their own. */
  rsvpMode: s.RsvpMode;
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
}

async function crewView(ctx: RunContext): Promise<CrewView> {
  const admin = ctx.scopes.has("admin");
  const [organizers, people, invites] = await Promise.all([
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
  ]);
  const me = actorUserId(ctx.actor);
  return {
    id: ctx.crew.id,
    name: ctx.crew.name,
    timezone: ctx.crew.timezone,
    currency: ctx.crew.currency,
    rsvpMode: ctx.crew.rsvpMode,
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
  };
}

export const getCrew = defineRead({
  name: "get_crew",
  title: "Get the crew",
  description:
    "The crew's name, time zone, currency, default RSVP mode (organizer, or players answering on their links), organizers with ids (emails and open co-captain invites with admin), who you are here (role, your person id) and how many people have player links or accounts.",
  scope: "read",
  input: z.object({}),
  run: (ctx) => crewView(ctx),
});

type CrewPatch = { name?: string; rsvpMode?: s.RsvpMode; timezone?: string };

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
    'Rename the crew, change its default RSVP mode, or fix its time zone. "organizer": organizers record RSVPs. "players": people answer on their player links or a shared RSVP link. Series and events can override the default. A new time zone keeps every event at the same moment, so local times shift.',
  scope: "admin",
  idempotent: true,
  destructive: false,
  input: z.object({
    name: z.string().trim().min(1).max(80).optional(),
    rsvpMode: rsvpMode.optional(),
    timezone: timezone.optional(),
  }),
  async run(ctx, input) {
    const changes: CrewPatch = {};
    if (input.name !== undefined && input.name !== ctx.crew.name) changes.name = input.name;
    if (input.rsvpMode !== undefined && input.rsvpMode !== ctx.crew.rsvpMode) changes.rsvpMode = input.rsvpMode;
    if (input.timezone !== undefined && input.timezone !== ctx.crew.timezone) changes.timezone = input.timezone;
    if (!Object.keys(changes).length)
      return { result: await crewView(ctx), summary: `No changes to ${ctx.crew.name}`, noop: true };
    const before: CrewPatch = {
      ...(changes.name ? { name: ctx.crew.name } : {}),
      ...(changes.rsvpMode ? { rsvpMode: ctx.crew.rsvpMode } : {}),
      ...(changes.timezone ? { timezone: ctx.crew.timezone } : {}),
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
    });
    const { before, after } = z.object({ before: patch, after: patch }).parse(data);
    const moved =
      (after.name !== undefined && after.name !== ctx.crew.name) ||
      (after.rsvpMode !== undefined && after.rsvpMode !== ctx.crew.rsvpMode) ||
      (after.timezone !== undefined && after.timezone !== ctx.crew.timezone);
    if (moved) throw new CommandError("conflict", "Crew settings changed again since. Change them directly instead.");
    await ctx.db.update(s.crews).set(before).where(eq(s.crews.id, ctx.crewId));
    return { summary: "Restored the previous crew settings" };
  },
});
