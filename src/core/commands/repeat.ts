/**
 * "Run it back" (ideation review M4): the same one-off game again, a week later by default, with the same
 * people asked. Partiful's re-invite-your-mutuals, for pickup that happens every Sunday without being a series.
 */
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { parseIsoDate, toIsoDate } from "@/domain/recurrence";
import { localDate, localTime as toLocalTime, zonedToUtc } from "@/domain/time";
import type { RsvpStatus } from "@/domain/types";
import * as s from "@/db/schema";
import { newLinkNonce, playerLinkSecret, rsvpLinkUrl } from "../player-links";
import { CommandError, defineWrite, requireScope } from "./core";
import { eventDetailById } from "./events";
import { loadEvent } from "./resolve";
import { eventId, isoDate, localTime } from "./schemas";
import type { EventDetail } from "./views";

const DAY = 86_400_000;

/** Who gets asked again: who was in last time, everyone who answered, or nobody. */
const INVITE: Record<"in" | "answered" | "none", RsvpStatus[]> = {
  in: ["in"],
  answered: ["in", "maybe", "out", "waitlist"],
  none: [],
};

export interface RepeatResult {
  event: EventDetail;
  /** People marked "invited" on the new event. */
  invited: string[];
  /** Draft charges copied (label and total; drafts store no shares). */
  charges: string[];
  /** The new event's shared RSVP link, when asked for (admin). */
  rsvpUrl: string | null;
}

export const repeatEvent = defineWrite({
  name: "repeat_event",
  title: "Run it back",
  description:
    'Make the same one-off event again ("run it back"): a copy a week later (or on `date`, at the same time unless `time`), with the same venue, court, format, capacity, RSVP mode, chat link, cover and house rules. Who was in last time (invite: "in", the default), everyone who answered ("answered") or nobody ("none") is marked invited. Its charges come along as drafts (label and total; nobody owes anything until you finalize). rsvpLink: true also makes the new event\'s shared RSVP link (needs admin). Series events come from their series instead. Undo deletes the copy while nobody has touched it.',
  scope: "schedule",
  idempotent: false,
  destructive: false,
  input: z.object({
    eventId,
    date: isoDate.optional().describe("Crew-local date of the copy (default: 7 days after the original)"),
    time: localTime.optional().describe("Crew-local start time (default: the original's)"),
    invite: z.enum(["in", "answered", "none"]).default("in"),
    rsvpLink: z.boolean().default(false).describe("Also make the copy's shared RSVP link (needs admin)"),
  }),
  async run(ctx, input) {
    const ev = await loadEvent(ctx.db, ctx.crewId, input.eventId);
    if (ev.seriesId)
      throw new CommandError(
        "rejected",
        `${ev.title} is part of a series, so its next game comes from the series.`,
        undefined,
        "Use create_event with seriesId to add one more game to the series.",
      );
    if (input.rsvpLink) requireScope(ctx, "admin", "Making an RSVP link");
    const tz = ctx.crew.timezone;
    const date = input.date ?? toIsoDate(parseIsoDate(localDate(ev.startsAt, tz)) + 7 * DAY);
    const startsAt = zonedToUtc(date, input.time ?? toLocalTime(ev.startsAt, tz), tz);
    if (startsAt.getTime() < ctx.now.getTime())
      throw new CommandError("invalid_input", "That's in the past. Pick a date and time from now on.");
    const shift = startsAt.getTime() - ev.startsAt.getTime();
    const deadline = ev.rsvpDeadline ? new Date(ev.rsvpDeadline.getTime() + shift) : null;

    const [copy] = await ctx.db
      .insert(s.events)
      .values({
        crewId: ctx.crewId,
        seriesId: null,
        kind: ev.kind,
        title: ev.title,
        format: ev.format,
        venueId: ev.venueId,
        court: ev.court,
        startsAt,
        endsAt: ev.endsAt ? new Date(ev.endsAt.getTime() + shift) : null,
        chatUrl: ev.chatUrl,
        chatLabel: ev.chatLabel,
        capacity: ev.capacity,
        // A deadline already gone would close RSVPs at once; leave it off then.
        rsvpDeadline: deadline && deadline > ctx.now ? deadline : null,
        rsvpMode: ev.rsvpMode,
        allowTypewriter: ev.allowTypewriter,
        coverEmoji: ev.coverEmoji,
        hideFromCrewLink: ev.hideFromCrewLink,
        rsvpLinkToken: input.rsvpLink ? newLinkNonce() : null,
      })
      .returning();
    if (!copy) throw new Error("insert returned no row");

    const statuses = INVITE[input.invite];
    const asked = statuses.length
      ? await ctx.db
          .select({ personId: s.rsvps.personId, name: s.people.name })
          .from(s.rsvps)
          .innerJoin(s.people, eq(s.people.id, s.rsvps.personId))
          .where(and(eq(s.rsvps.eventId, ev.id), inArray(s.rsvps.status, statuses)))
      : [];
    const active = asked.length
      ? new Set(
          (
            await ctx.db
              .select({ id: s.people.id, archivedAt: s.people.archivedAt })
              .from(s.people)
              .where(
                inArray(
                  s.people.id,
                  asked.map((a) => a.personId),
                ),
              )
          )
            .filter((p) => !p.archivedAt)
            .map((p) => p.id),
        )
      : new Set<string>();
    const invited = asked.filter((a) => active.has(a.personId)).sort((a, z) => a.name.localeCompare(z.name));
    if (invited.length)
      await ctx.db.insert(s.rsvps).values(
        invited.map((a) => ({
          eventId: copy.id,
          personId: a.personId,
          status: "invited" as const,
          setBy: "organizer" as const,
          updatedAt: ctx.now,
        })),
      );

    const charges = await ctx.db
      .select()
      .from(s.charges)
      .where(and(eq(s.charges.eventId, ev.id), eq(s.charges.crewId, ctx.crewId)));
    if (charges.length)
      await ctx.db.insert(s.charges).values(
        charges.map((c) => ({
          crewId: ctx.crewId,
          eventId: copy.id,
          label: c.label,
          splitKind: c.splitKind,
          splitOver: c.splitOver,
          totalCents: c.totalCents,
          perHeadCents: c.perHeadCents,
          collectorPersonId: c.collectorPersonId,
          status: "draft" as const,
        })),
      );

    const detail = await eventDetailById(ctx, copy.id);
    return {
      result: {
        event: detail,
        invited: invited.map((a) => a.name),
        charges: charges.map((c) => c.label),
        rsvpUrl: copy.rsvpLinkToken
          ? rsvpLinkUrl(playerLinkSecret(ctx.playerLinkSecret), "event", copy.rsvpLinkToken)
          : null,
      } satisfies RepeatResult,
      summary: `Ran it back: ${detail.title} on ${detail.when}${invited.length ? ` (${invited.length} invited)` : ""}`,
      undo: { eventId: copy.id, version: copy.version, invited: invited.length, charges: charges.length },
    };
  },
  async undo(ctx, data) {
    const u = z
      .object({ eventId: z.string(), version: z.number(), invited: z.number(), charges: z.number() })
      .parse(data);
    const ev = await loadEvent(ctx.db, ctx.crewId, u.eventId);
    const [rsvps, lineups, charges] = await Promise.all([
      ctx.db.select().from(s.rsvps).where(eq(s.rsvps.eventId, ev.id)),
      ctx.db.select({ id: s.lineups.id }).from(s.lineups).where(eq(s.lineups.eventId, ev.id)),
      ctx.db.select().from(s.charges).where(eq(s.charges.eventId, ev.id)),
    ]);
    const untouched =
      ev.version === u.version &&
      rsvps.length === u.invited &&
      rsvps.every((r) => r.status === "invited" && r.setBy === "organizer") &&
      lineups.length === 0 &&
      charges.length === u.charges &&
      charges.every((c) => c.status === "draft" && c.version === 1);
    if (!untouched)
      throw new CommandError(
        "conflict",
        `${ev.title} has answers, lineups, charges or edits since it was made. Cancel it instead.`,
        undefined,
        "Use cancel_event.",
      );
    await ctx.db.delete(s.events).where(and(eq(s.events.id, ev.id), eq(s.events.crewId, ctx.crewId)));
    return { summary: `Deleted ${ev.title} (${localDate(ev.startsAt, ctx.crew.timezone)})` };
  },
});
