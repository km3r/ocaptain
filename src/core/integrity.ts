/**
 * Cross-crew integrity (architecture review 2026-12-12 #5). Child rows (RSVPs, roster places, lineup spots,
 * shares, …) point at a parent and a person without a crew of their own, so the database would accept an RSVP
 * joining one crew's event to another crew's person. Every write path resolves within its crew, so that never
 * happens; this check is the backstop. The guarantees suite runs it after every command and undo, and
 * /api/maintenance runs it daily and logs anything it finds.
 */
import { and, eq, isNotNull, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import * as s from "@/db/schema";
import type { Queryable } from "./commands/core";

export interface CrossCrewFinding {
  /** Which relation is broken, e.g. "rsvps: event and person". */
  check: string;
  /** Up to 20 identifying keys of the offending rows. */
  rows: string[];
}

const LIMIT = 20;

/** Every row whose parents sit in different crews; [] when everything holds. */
export async function crossCrewRows(db: Queryable): Promise<CrossCrewFinding[]> {
  const ev = alias(s.events, "ev");
  const se = alias(s.series, "se");
  const pe = alias(s.people, "pe");
  const ve = alias(s.venues, "ve");
  const lineupCrew = sql<string>`coalesce(${ev.crewId}, ${se.crewId})`;

  const checks: [string, Promise<{ k: string }[]>][] = [
    [
      "rsvps: event and person",
      db
        .select({ k: sql<string>`${s.rsvps.eventId} || '/' || ${s.rsvps.personId}` })
        .from(s.rsvps)
        .innerJoin(ev, eq(ev.id, s.rsvps.eventId))
        .innerJoin(pe, eq(pe.id, s.rsvps.personId))
        .where(ne(ev.crewId, pe.crewId))
        .limit(LIMIT),
    ],
    [
      "series_roster: series and person",
      db
        .select({ k: sql<string>`${s.seriesRoster.seriesId} || '/' || ${s.seriesRoster.personId}` })
        .from(s.seriesRoster)
        .innerJoin(se, eq(se.id, s.seriesRoster.seriesId))
        .innerJoin(pe, eq(pe.id, s.seriesRoster.personId))
        .where(ne(se.crewId, pe.crewId))
        .limit(LIMIT),
    ],
    [
      "lineups: event and series",
      db
        .select({ k: s.lineups.id })
        .from(s.lineups)
        .innerJoin(ev, eq(ev.id, s.lineups.eventId))
        .innerJoin(se, eq(se.id, s.lineups.seriesId))
        .where(ne(ev.crewId, se.crewId))
        .limit(LIMIT),
    ],
    [
      "lineup_slots: lineup and person",
      db
        .select({ k: sql<string>`${s.lineupSlots.lineupId} || '/' || ${s.lineupSlots.slotKey}` })
        .from(s.lineupSlots)
        .innerJoin(s.lineups, eq(s.lineups.id, s.lineupSlots.lineupId))
        .leftJoin(ev, eq(ev.id, s.lineups.eventId))
        .leftJoin(se, eq(se.id, s.lineups.seriesId))
        .innerJoin(pe, eq(pe.id, s.lineupSlots.personId))
        .where(ne(lineupCrew, pe.crewId))
        .limit(LIMIT),
    ],
    [
      "events: series or venue",
      db
        .select({ k: s.events.id })
        .from(s.events)
        .leftJoin(se, eq(se.id, s.events.seriesId))
        .leftJoin(ve, eq(ve.id, s.events.venueId))
        .where(
          or(
            and(isNotNull(se.id), ne(se.crewId, s.events.crewId)),
            and(isNotNull(ve.id), ne(ve.crewId, s.events.crewId)),
          ),
        )
        .limit(LIMIT),
    ],
    [
      "series: default venue",
      db
        .select({ k: s.series.id })
        .from(s.series)
        .innerJoin(ve, eq(ve.id, s.series.defaultVenueId))
        .where(ne(ve.crewId, s.series.crewId))
        .limit(LIMIT),
    ],
    [
      "charges: event, series or collector",
      db
        .select({ k: s.charges.id })
        .from(s.charges)
        .leftJoin(ev, eq(ev.id, s.charges.eventId))
        .leftJoin(se, eq(se.id, s.charges.seriesId))
        .leftJoin(pe, eq(pe.id, s.charges.collectorPersonId))
        .where(
          or(
            and(isNotNull(ev.id), ne(ev.crewId, s.charges.crewId)),
            and(isNotNull(se.id), ne(se.crewId, s.charges.crewId)),
            and(isNotNull(pe.id), ne(pe.crewId, s.charges.crewId)),
          ),
        )
        .limit(LIMIT),
    ],
    [
      "charge_shares: charge and person",
      db
        .select({ k: sql<string>`${s.chargeShares.chargeId} || '/' || ${s.chargeShares.personId}` })
        .from(s.chargeShares)
        .innerJoin(s.charges, eq(s.charges.id, s.chargeShares.chargeId))
        .innerJoin(pe, eq(pe.id, s.chargeShares.personId))
        .where(ne(s.charges.crewId, pe.crewId))
        .limit(LIMIT),
    ],
    [
      "crew_player_invites: event or person",
      db
        .select({ k: s.crewPlayerInvites.id })
        .from(s.crewPlayerInvites)
        .leftJoin(ev, eq(ev.id, s.crewPlayerInvites.eventId))
        .leftJoin(pe, eq(pe.id, s.crewPlayerInvites.personId))
        .where(
          or(
            and(isNotNull(ev.id), ne(ev.crewId, s.crewPlayerInvites.crewId)),
            and(isNotNull(pe.id), ne(pe.crewId, s.crewPlayerInvites.crewId)),
          ),
        )
        .limit(LIMIT),
    ],
    [
      "attention_dismissals: event",
      db
        .select({ k: sql<string>`${s.attentionDismissals.crewId} || '/' || ${s.attentionDismissals.eventId}` })
        .from(s.attentionDismissals)
        .innerJoin(ev, eq(ev.id, s.attentionDismissals.eventId))
        .where(ne(ev.crewId, s.attentionDismissals.crewId))
        .limit(LIMIT),
    ],
    [
      "activity: acting person",
      db
        .select({ k: s.activity.id })
        .from(s.activity)
        .innerJoin(pe, eq(pe.id, s.activity.actorPersonId))
        .where(ne(pe.crewId, s.activity.crewId))
        .limit(LIMIT),
    ],
  ];

  const out: CrossCrewFinding[] = [];
  for (const [check, query] of checks) {
    const rows = await query;
    if (rows.length) out.push({ check, rows: rows.map((r) => r.k) });
  }
  return out;
}
