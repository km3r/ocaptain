/**
 * Read models shared by commands, pages and (later) MCP resources.
 *
 * Every output here is plain JSON (ISO strings, no Dates) because the same
 * value goes to a React page, an MCP client and the activity log.
 *
 * Privacy (CLAUDE.md, DESIGN §11.7): `lineupCategory` never leaves this file
 * per person, and phone / payment handle / notes appear only with `admin`.
 */
import { and, asc, eq, gte, inArray, lt, type SQL } from "drizzle-orm";
import { describeNeeds } from "@/domain/chatUpdate";
import { coverageFor, type Coverage } from "@/domain/coverage";
import {
  getFormat,
  lineupSlots,
  rotationCount,
  supportsSystem,
  type FormatId,
  type LineupSystem,
  type Position,
} from "@/domain/formats";
import { checkLineup, describeWarning, type Assignments } from "@/domain/lineup";
import { resolveCover } from "@/domain/look";
import { summarizeShares, formatCents } from "@/domain/money";
import { formatWhen, localDate, localTime } from "@/domain/time";
import type { EventSnapshot } from "@/domain/attention";
import { RSVP_STATUSES, type Attendee, type RsvpStatus } from "@/domain/types";
import { waitlistOrder } from "@/domain/waitlist";
import * as s from "@/db/schema";
import { actorUserId, type Crew, type Queryable, type RunContext } from "./core";
import type { EventRow, PersonRow } from "./resolve";

// ── People ───────────────────────────────────────────────────────────────

export interface PersonView {
  id: string;
  name: string;
  nickname: string | null;
  positions: Position[];
  archived: boolean;
  hasPlayerLink: boolean;
  /** Someone signed in as this person (a captain who plays, or a player who claimed their link). Never which account. */
  hasAccount: boolean;
  /** This person is the account that's asking (ADR 0011). */
  isYou: boolean;
  /** Pass back as update_person's expectedVersion. */
  version: number;
  /** Only with the `admin` scope. */
  contact?: { phone: string | null; paymentHandle: string | null; showPaymentHandle: boolean; notes: string | null };
}

export function personView(p: PersonRow, ctx: Pick<RunContext, "scopes" | "actor">): PersonView {
  const me = actorUserId(ctx.actor);
  return {
    id: p.id,
    name: p.name,
    nickname: p.nickname,
    positions: p.positions,
    archived: p.archivedAt !== null,
    hasPlayerLink: p.playerToken !== null,
    hasAccount: p.userId !== null,
    isYou: me !== null && p.userId === me,
    version: p.version,
    ...(ctx.scopes.has("admin")
      ? {
          contact: {
            phone: p.phone,
            paymentHandle: p.paymentHandle,
            showPaymentHandle: p.showPaymentHandle,
            notes: p.notes,
          },
        }
      : {}),
  };
}

// ── Events ───────────────────────────────────────────────────────────────

type Venue = typeof s.venues.$inferSelect;
type Series = typeof s.series.$inferSelect;
type Rsvp = typeof s.rsvps.$inferSelect;
/** A lineup row with its slots (slotKey → personId). */
export type LineupWithSlots = typeof s.lineups.$inferSelect & { slots: Record<string, string> };
type Charge = typeof s.charges.$inferSelect;
type Share = typeof s.chargeShares.$inferSelect;

/** An event with everything its views need, loaded in a handful of queries. */
export interface EventBundle {
  ev: EventRow;
  venue: Venue | null;
  series: Series | null;
  rsvps: (Rsvp & { person: PersonRow })[];
  /** Series regulars with no RSVP row yet ("not asked"). */
  rosterWithoutRsvp: PersonRow[];
  lineups: LineupWithSlots[];
  charges: (Charge & { shares: Share[] })[];
  /** Any crew member's display name by id (for share lists). */
  nameOf: (personId: string) => string;
}

export interface EventQuery {
  ids?: readonly string[];
  /** Inclusive lower bound on startsAt. */
  from?: Date;
  /** Exclusive upper bound on startsAt. */
  to?: Date;
  seriesId?: string;
  includeCancelled?: boolean;
  limit?: number;
}

export async function loadEventBundles(db: Queryable, crewId: string, q: EventQuery = {}): Promise<EventBundle[]> {
  const where: SQL[] = [eq(s.events.crewId, crewId)];
  if (q.ids) where.push(inArray(s.events.id, [...q.ids]));
  if (q.from) where.push(gte(s.events.startsAt, q.from));
  if (q.to) where.push(lt(s.events.startsAt, q.to));
  if (q.seriesId) where.push(eq(s.events.seriesId, q.seriesId));
  if (!q.includeCancelled) where.push(eq(s.events.status, "scheduled"));
  const evs = await db
    .select()
    .from(s.events)
    .where(and(...where))
    .orderBy(asc(s.events.startsAt))
    .limit(q.limit ?? 500);
  if (!evs.length) return [];

  const ids = evs.map((e) => e.id);
  const seriesIds = [...new Set(evs.flatMap((e) => (e.seriesId ? [e.seriesId] : [])))];
  const venueIds = [...new Set(evs.flatMap((e) => (e.venueId ? [e.venueId] : [])))];
  const [people, venues, series, rsvps, roster, lineups, charges] = await Promise.all([
    db.select().from(s.people).where(eq(s.people.crewId, crewId)),
    venueIds.length ? db.select().from(s.venues).where(inArray(s.venues.id, venueIds)) : [],
    seriesIds.length ? db.select().from(s.series).where(inArray(s.series.id, seriesIds)) : [],
    db.select().from(s.rsvps).where(inArray(s.rsvps.eventId, ids)),
    seriesIds.length ? db.select().from(s.seriesRoster).where(inArray(s.seriesRoster.seriesId, seriesIds)) : [],
    db.select().from(s.lineups).where(inArray(s.lineups.eventId, ids)),
    db
      .select()
      .from(s.charges)
      .where(and(eq(s.charges.crewId, crewId), inArray(s.charges.eventId, ids))),
  ]);
  const shares = charges.length
    ? await db
        .select()
        .from(s.chargeShares)
        .where(
          inArray(
            s.chargeShares.chargeId,
            charges.map((c) => c.id),
          ),
        )
    : [];
  const slotRows = lineups.length
    ? await db
        .select()
        .from(s.lineupSlots)
        .where(
          inArray(
            s.lineupSlots.lineupId,
            lineups.map((l) => l.id),
          ),
        )
    : [];
  const personById = new Map(people.map((p) => [p.id, p]));
  const nameOf = (id: string) => personById.get(id)?.name ?? "someone";

  return evs.map((ev) => {
    const evRsvps = rsvps.flatMap((r) => {
      const person = personById.get(r.personId);
      return r.eventId === ev.id && person ? [{ ...r, person }] : [];
    });
    const answered = new Set(evRsvps.map((r) => r.personId));
    return {
      ev,
      venue: venues.find((v) => v.id === ev.venueId) ?? null,
      series: series.find((x) => x.id === ev.seriesId) ?? null,
      rsvps: evRsvps,
      rosterWithoutRsvp: roster.flatMap((r) => {
        const p = personById.get(r.personId);
        return r.seriesId === ev.seriesId && r.role === "regular" && p && !p.archivedAt && !answered.has(p.id)
          ? [p]
          : [];
      }),
      lineups: lineups
        .filter((l) => l.eventId === ev.id)
        .sort((a, z) => a.createdAt.getTime() - z.createdAt.getTime() || a.name.localeCompare(z.name))
        .map((l) => ({
          ...l,
          slots: Object.fromEntries(slotRows.filter((x) => x.lineupId === l.id).map((x) => [x.slotKey, x.personId])),
        })),
      charges: charges
        .filter((c) => c.eventId === ev.id)
        .map((c) => ({ ...c, shares: shares.filter((x) => x.chargeId === c.id) })),
      nameOf,
    };
  });
}

const attendee = (r: Rsvp & { person: PersonRow }): Attendee => ({
  id: r.person.id,
  name: r.person.name,
  positions: r.person.positions,
  lineupCategory: r.person.lineupCategory,
  status: r.status,
});

/**
 * The single-middle house rule for an event: the event's own setting, else
 * its series' (DESIGN §5.1).
 */
export function allowsTypewriter(b: Pick<EventBundle, "ev" | "series">): boolean {
  return b.ev.allowTypewriter ?? b.series?.allowTypewriter ?? false;
}

/** The event's lineups as coverage reads them, the primary first (its system wins when several are full). */
const lineupPlans = (b: EventBundle) =>
  [...b.lineups]
    .sort((x, y) => Number(y.isPrimary) - Number(x.isPrimary))
    .map((l) => ({ system: l.system, assignments: l.slots }));

/**
 * Position coverage from who's in, and the system it's for: a lineup's, when one has someone who's in on
 * every spot (then nothing is short); else whichever of standard and single middle (when the house rule
 * allows it) leaves fewer gaps. Null for formats with no court to fill. Counts only.
 */
function coverageAndSystem(b: EventBundle): { coverage: Coverage; system: LineupSystem } | null {
  const format = getFormat(b.ev.format);
  return format.onCourt > 0
    ? coverageFor(format, b.rsvps.map(attendee), { allowTypewriter: allowsTypewriter(b), lineups: lineupPlans(b) })
    : null;
}

export function coverageOf(b: EventBundle): Coverage | null {
  return coverageAndSystem(b)?.coverage ?? null;
}

/** Domain snapshot for computeAttention. */
export function snapshot(b: EventBundle): EventSnapshot {
  return {
    id: b.ev.id,
    title: b.ev.title,
    startsAt: b.ev.startsAt,
    endsAt: b.ev.endsAt,
    rsvpDeadline: b.ev.rsvpDeadline,
    status: b.ev.status,
    format: getFormat(b.ev.format),
    allowTypewriter: allowsTypewriter(b),
    attendees: [
      ...b.rsvps.map(attendee),
      ...b.rosterWithoutRsvp.map((p) => ({
        id: p.id,
        name: p.name,
        positions: p.positions,
        status: "invited" as const,
      })),
    ],
    lineupCount: b.lineups.length,
    lineups: lineupPlans(b),
    capacity: b.ev.capacity,
    waitlist: waitlistOrder(b.rsvps.map((r) => ({ ...r, name: r.person.name }))).map((r) => r.personId),
    charges: b.charges.map((c) => ({ id: c.id, label: c.label, status: c.status, shares: c.shares })),
  };
}

export interface CoverageView {
  inCount: number;
  onCourt: number;
  short: boolean;
  /** Not short, but a required position is only covered by someone's later choice: a warning. */
  flexOnly: boolean;
  /** A lineup has someone who's in on every spot, so nothing is short. */
  byLineup: boolean;
  /** e.g. ["1 MB", "2 more players"]; empty when covered. */
  needs: string[];
  /**
   * `have`: first choices. `filled`: spots filled once later choices count (at most `need`). `short`: spots
   * nobody in can fill, even from a later choice. `flexOnly`: covered, but only by a later choice. `flex`:
   * names of "in" players who list this position later or play anywhere (information only, DESIGN §5).
   */
  positions: {
    position: Position;
    need: number;
    have: number;
    filled: number;
    short: boolean;
    flexOnly: boolean;
    optional: boolean;
    flex: string[];
  }[];
  /** Slots anyone can fill (4s hitters, rec, beach): players beyond the positional slots. */
  anySlots: { need: number; have: number; short: boolean } | null;
  /** The system coverage was computed for: the one that fits who's in (single middle only when the house rule allows it). */
  system: LineupSystem;
}

export function coverageView(
  c: Coverage,
  system: LineupSystem,
  names: ReadonlyMap<string, string> = new Map(),
): CoverageView {
  return {
    inCount: c.inCount,
    onCourt: c.onCourt,
    short: c.short,
    flexOnly: c.flexOnly,
    byLineup: c.byLineup,
    needs: describeNeeds(c),
    positions: c.positions.map((p) => ({
      position: p.position,
      need: p.need,
      have: p.have,
      filled: p.filled,
      short: p.short,
      flexOnly: p.flexOnly,
      optional: p.optional,
      flex: p.flex.map((id) => names.get(id) ?? "someone"),
    })),
    anySlots: c.anySlots,
    system,
  };
}

export type RsvpCounts = Record<RsvpStatus, number>;

export interface EventSummary {
  id: string;
  title: string;
  /** Cover emoji: the event's, else its series', else the crew's (ADR 0015). */
  cover: string;
  kind: s.SeriesKind;
  format: FormatId;
  status: "scheduled" | "cancelled";
  startsAt: string;
  endsAt: string | null;
  /** Crew-local display, e.g. "Thu 12/3 · 7:00 pm". */
  when: string;
  /** Crew-local "YYYY-MM-DD" and "HH:MM", for forms. */
  localDate: string;
  localTime: string;
  venue: { id: string; name: string } | null;
  court: string | null;
  opponent: string | null;
  series: { id: string; name: string } | null;
  /** Event override, else the series link. */
  chat: { url: string; label: string } | null;
  counts: RsvpCounts;
  capacity: number | null;
  /** Null for formats with no court requirement (open gym). */
  coverage: CoverageView | null;
  lineupCount: number;
  unpaidCount: number;
  version: number;
}

export function eventSummary(b: EventBundle, crew: Crew): EventSummary {
  const { ev } = b;
  const counts = Object.fromEntries(RSVP_STATUSES.map((st) => [st, 0])) as RsvpCounts;
  for (const r of b.rsvps) counts[r.status]++;
  counts.invited += b.rosterWithoutRsvp.length;
  const cov = coverageAndSystem(b);
  const chatUrl = ev.chatUrl ?? b.series?.chatUrl ?? null;
  return {
    id: ev.id,
    title: ev.title,
    cover: resolveCover(ev.coverEmoji, b.series?.coverEmoji, crew.emoji),
    kind: ev.kind,
    format: ev.format,
    status: ev.status,
    startsAt: ev.startsAt.toISOString(),
    endsAt: ev.endsAt?.toISOString() ?? null,
    when: formatWhen(ev.startsAt, crew.timezone),
    localDate: localDate(ev.startsAt, crew.timezone),
    localTime: localTime(ev.startsAt, crew.timezone),
    venue: b.venue ? { id: b.venue.id, name: b.venue.name } : null,
    court: ev.court,
    opponent: ev.opponent,
    series: b.series ? { id: b.series.id, name: b.series.name } : null,
    chat: chatUrl ? { url: chatUrl, label: ev.chatLabel ?? b.series?.chatLabel ?? "Chat" } : null,
    counts,
    capacity: ev.capacity,
    coverage: cov
      ? coverageView(
          cov.coverage,
          cov.system,
          new Map(b.rsvps.map((r) => [r.person.id, r.person.nickname ?? r.person.name])),
        )
      : null,
    lineupCount: b.lineups.length,
    unpaidCount: b.charges
      .filter((c) => c.status === "final")
      .reduce((n, c) => n + summarizeShares(c.shares).unpaid.length, 0),
    version: ev.version,
  };
}

export interface RsvpView {
  personId: string;
  name: string;
  positions: Position[];
  status: RsvpStatus;
  note: string | null;
  setBy: "organizer" | "player";
  updatedAt: string;
  /** Their place on the waitlist (1 = next in, ADR 0022), or null. */
  waitlistPlace: number | null;
  /** A series regular not asked yet: on the list through the roster, so remove_rsvps can't take them off. */
  fromRoster: boolean;
}

export interface ChargeLine {
  id: string;
  label: string;
  status: "draft" | "final";
  total: string;
  totalCents: number;
  paidCount: number;
  shareCount: number;
  unpaid: { personId: string; name: string }[];
}

export interface EventDetail extends EventSummary {
  /** The event's own chat link, if it overrides the series (for edit forms). */
  chatOverride: { url: string | null; label: string | null };
  /** The event's own cover emoji (null = inherits), for edit forms. */
  coverOverride: string | null;
  notes: string | null;
  rsvpDeadline: string | null;
  /** Kept off the crew's RSVP link (ADR 0014): `own` is the event's setting, `bySeries` its series'. */
  hideFromCrewLink: { own: boolean; bySeries: boolean };
  /** The shared photo album (the event's, else its series'), for recaps (M9). */
  album: { url: string; label: string } | null;
  /** The event's own album link, for edit forms. */
  albumOverride: { url: string | null; label: string | null };
  venueAddress: string | null;
  mapUrl: string | null;
  /** Grouped in status order; "invited" includes roster regulars not yet asked (`setBy` organizer). */
  rsvps: RsvpView[];
  /**
   * Each option with who's in each slot (serve order, then the libero box) and its checks in plain words
   * (empty = nothing to flag). Rotations and the rest: get_lineup.
   */
  lineups: {
    id: string;
    name: string;
    system: LineupSystem;
    /** Rotation the team starts in (1 = the first spot, right back). */
    startRotation: number;
    isPrimary: boolean;
    slots: LineupSlotView[];
    checks: string[];
  }[];
  charges: ChargeLine[];
  /** allowTypewriter is the rule in force; allowTypewriterOverride is the event's own setting (one-off events). */
  houseRules: {
    allowTypewriter: boolean;
    allowTypewriterOverride: boolean | null;
    coed: { category: string; minOnCourt: number } | null;
  };
}

export function eventDetail(b: EventBundle, crew: Crew): EventDetail {
  const { ev, series } = b;
  const order = (st: RsvpStatus) => RSVP_STATUSES.indexOf(st);
  const line = waitlistOrder(b.rsvps.map((r) => ({ ...r, name: r.person.name }))).map((r) => r.personId);
  const place = (personId: string) => {
    const i = line.indexOf(personId);
    return i < 0 ? null : i + 1;
  };
  const rsvps: RsvpView[] = [
    ...b.rsvps.map((r) => ({
      personId: r.personId,
      name: r.person.name,
      positions: r.person.positions,
      status: r.status,
      note: r.note,
      setBy: r.setBy,
      updatedAt: r.updatedAt.toISOString(),
      waitlistPlace: place(r.personId),
      fromRoster: false,
    })),
    ...b.rosterWithoutRsvp.map((p) => ({
      personId: p.id,
      name: p.name,
      positions: p.positions,
      status: "invited" as const,
      note: null,
      setBy: "organizer" as const,
      updatedAt: ev.createdAt.toISOString(),
      waitlistPlace: null,
      fromRoster: true,
    })),
  ].sort(
    (a, z) =>
      order(a.status) - order(z.status) ||
      (a.waitlistPlace ?? 0) - (z.waitlistPlace ?? 0) ||
      a.name.localeCompare(z.name),
  );
  return {
    ...eventSummary(b, crew),
    chatOverride: { url: ev.chatUrl, label: ev.chatLabel },
    coverOverride: ev.coverEmoji,
    notes: ev.notes,
    rsvpDeadline: ev.rsvpDeadline?.toISOString() ?? null,
    hideFromCrewLink: { own: ev.hideFromCrewLink, bySeries: series?.hideFromCrewLink ?? false },
    album: ev.albumUrl
      ? { url: ev.albumUrl, label: ev.albumLabel ?? "Photos" }
      : series?.albumUrl
        ? { url: series.albumUrl, label: series.albumLabel ?? "Photos" }
        : null,
    albumOverride: { url: ev.albumUrl, label: ev.albumLabel },
    venueAddress: b.venue?.address ?? null,
    mapUrl: b.venue?.mapUrl ?? null,
    rsvps,
    lineups: b.lineups.map((l) => {
      const { slots, checks } = lineupView(b, l);
      return {
        id: l.id,
        name: l.name,
        system: l.system,
        startRotation: l.startRotation,
        isPrimary: l.isPrimary,
        slots,
        checks,
      };
    }),
    charges: b.charges.map((c) => {
      const sum = summarizeShares(c.shares);
      return {
        id: c.id,
        label: c.label,
        status: c.status,
        total: formatCents(c.totalCents, crew.currency),
        totalCents: c.totalCents,
        paidCount: c.shares.length - sum.unpaid.length,
        shareCount: c.shares.length,
        unpaid: sum.unpaid.map((id) => ({ personId: id, name: b.nameOf(id) })),
      };
    }),
    houseRules: {
      allowTypewriter: allowsTypewriter(b),
      allowTypewriterOverride: ev.allowTypewriter,
      coed:
        series?.coedCategory && series.coedMinOnCourt
          ? { category: series.coedCategory, minOnCourt: series.coedMinOnCourt }
          : null,
    },
  };
}

// ── Lineups ──────────────────────────────────────────────────────────────

/** Everyone the checks know about: RSVPs plus roster regulars not yet asked. Categories stay in here. */
function checkAttendees(b: EventBundle): Attendee[] {
  return [
    ...b.rsvps.map(attendee),
    ...b.rosterWithoutRsvp.map((p) => ({
      id: p.id,
      name: p.name,
      positions: p.positions,
      lineupCategory: p.lineupCategory,
      status: "invited" as const,
    })),
  ];
}

/** A lineup's checks in plain words. Coed results are counts only. */
export function lineupChecks(b: EventBundle, system: LineupSystem, assignments: Assignments): string[] {
  const format = getFormat(b.ev.format);
  const series = b.series;
  const warnings = checkLineup(format, assignments, checkAttendees(b), {
    system,
    allowTypewriter: allowsTypewriter(b),
    coedRule:
      series?.coedCategory && series.coedMinOnCourt
        ? { category: series.coedCategory, minOnCourt: series.coedMinOnCourt }
        : null,
  });
  return warnings.map((w) => describeWarning(w, { nameOf: b.nameOf, format, system }));
}

export interface LineupSlotView {
  key: string;
  label: string;
  position: Position | null;
  optional: boolean;
  offRotation: boolean;
  person: { id: string; name: string } | null;
}

export interface LineupView {
  id: string;
  eventId: string;
  eventTitle: string;
  name: string;
  system: LineupSystem;
  /** Rotation the team starts in (1 = the first spot, the setter, right back). */
  startRotation: number;
  /** Rotations before the court repeats (6 for 6s). */
  rotations: number;
  isPrimary: boolean;
  version: number;
  format: FormatId;
  formatLabel: string;
  /** The format has a single-middle variant… */
  supportsTypewriter: boolean;
  /** …and the house rule (the series', or a one-off event's own) allows it. */
  allowTypewriter: boolean;
  /** Serve order first (where everyone stands in rotation 1: zone 1, then counter-clockwise), then the libero box. */
  slots: LineupSlotView[];
  /** Plain words; empty means nothing to flag. */
  checks: string[];
}

export function lineupView(b: EventBundle, l: LineupWithSlots): LineupView {
  const format = getFormat(b.ev.format);
  const system = supportsSystem(format, l.system) ? l.system : "standard";
  return {
    id: l.id,
    eventId: b.ev.id,
    eventTitle: b.ev.title,
    name: l.name,
    system: l.system,
    startRotation: l.startRotation,
    rotations: rotationCount(format, system),
    isPrimary: l.isPrimary,
    version: l.version,
    format: format.id,
    formatLabel: format.label,
    supportsTypewriter: !!format.typewriter,
    allowTypewriter: allowsTypewriter(b),
    slots: lineupSlots(format, system).map((sl) => {
      const pid = l.slots[sl.key];
      return {
        key: sl.key,
        label: sl.label,
        position: sl.position,
        optional: !!sl.optional,
        offRotation: !!sl.offRotation,
        person: pid ? { id: pid, name: b.nameOf(pid) } : null,
      };
    }),
    checks: lineupChecks(b, l.system, l.slots),
  };
}
