/** The crew itself: name, defaults and organizers (DESIGN §7 Settings). */
import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import * as s from "@/db/schema";
import { CommandError, defineRead, defineWrite, type RunContext } from "./core";
import { rsvpMode } from "./schemas";

export interface CrewView {
  id: string;
  name: string;
  /** IANA zone; event times display in it. */
  timezone: string;
  currency: string;
  /** Default for series and events that don't set their own. */
  rsvpMode: s.RsvpMode;
  organizers: { name: string; role: "owner" | "organizer"; email?: string }[];
  people: number;
  /** Active people with a player link. */
  playerLinks: number;
}

async function crewView(ctx: RunContext): Promise<CrewView> {
  const [organizers, people] = await Promise.all([
    ctx.db
      .select({ name: s.user.name, email: s.user.email, role: s.crewMembers.role })
      .from(s.crewMembers)
      .innerJoin(s.user, eq(s.user.id, s.crewMembers.userId))
      .where(eq(s.crewMembers.crewId, ctx.crewId))
      .orderBy(asc(s.crewMembers.role), asc(s.user.name)),
    ctx.db
      .select({ token: s.people.playerToken })
      .from(s.people)
      .where(and(eq(s.people.crewId, ctx.crewId), isNull(s.people.archivedAt))),
  ]);
  const admin = ctx.scopes.has("admin");
  return {
    id: ctx.crew.id,
    name: ctx.crew.name,
    timezone: ctx.crew.timezone,
    currency: ctx.crew.currency,
    rsvpMode: ctx.crew.rsvpMode,
    organizers: organizers.map((o) => ({ name: o.name, role: o.role, ...(admin ? { email: o.email } : {}) })),
    people: people.length,
    playerLinks: people.filter((p) => p.token !== null).length,
  };
}

export const getCrew = defineRead({
  name: "get_crew",
  title: "Get the crew",
  description:
    "The crew's name, time zone, currency, default RSVP mode (organizer, or players answering on their links), organizers (emails with admin) and how many people have player links.",
  scope: "read",
  input: z.object({}),
  run: (ctx) => crewView(ctx),
});

type CrewPatch = { name?: string; rsvpMode?: s.RsvpMode };

export const updateCrew = defineWrite({
  name: "update_crew",
  title: "Edit crew settings",
  description:
    'Rename the crew or change its default RSVP mode. "organizer": organizers record RSVPs. "players": people answer on their player links. Series and events can override the default.',
  scope: "admin",
  idempotent: true,
  destructive: false,
  input: z.object({ name: z.string().trim().min(1).max(80).optional(), rsvpMode: rsvpMode.optional() }),
  async run(ctx, input) {
    const changes: CrewPatch = {};
    if (input.name !== undefined && input.name !== ctx.crew.name) changes.name = input.name;
    if (input.rsvpMode !== undefined && input.rsvpMode !== ctx.crew.rsvpMode) changes.rsvpMode = input.rsvpMode;
    if (!Object.keys(changes).length)
      return { result: await crewView(ctx), summary: `No changes to ${ctx.crew.name}`, noop: true };
    const before: CrewPatch = {
      ...(changes.name ? { name: ctx.crew.name } : {}),
      ...(changes.rsvpMode ? { rsvpMode: ctx.crew.rsvpMode } : {}),
    };
    await ctx.db.update(s.crews).set(changes).where(eq(s.crews.id, ctx.crewId));
    const what = [
      changes.name ? `renamed to ${changes.name}` : null,
      changes.rsvpMode
        ? changes.rsvpMode === "players"
          ? "players RSVP on their links by default"
          : "organizers record RSVPs by default"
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
    const patch = z.object({ name: z.string().optional(), rsvpMode: rsvpMode.optional() });
    const { before, after } = z.object({ before: patch, after: patch }).parse(data);
    const moved =
      (after.name !== undefined && after.name !== ctx.crew.name) ||
      (after.rsvpMode !== undefined && after.rsvpMode !== ctx.crew.rsvpMode);
    if (moved) throw new CommandError("conflict", "Crew settings changed again since. Change them directly instead.");
    await ctx.db.update(s.crews).set(before).where(eq(s.crews.id, ctx.crewId));
    return { summary: "Restored the previous crew settings" };
  },
});
