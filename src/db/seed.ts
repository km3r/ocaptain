/**
 * Demo data matching the mockups ("Thursday Crew"). Dates are relative to
 * `now` so Home always has an upcoming week.
 */
import { localDate, zonedToUtc } from "@/domain/time";
import { parseIsoDate, toIsoDate, weeklyDates } from "@/domain/recurrence";
import { splitCharge } from "@/domain/money";
import type { Position } from "@/domain/formats";
import type { RsvpStatus } from "@/domain/types";
import type { Db } from "./client";
import type { Queryable } from "@/core/commands/core";
import * as s from "./schema";
import { newLinkNonce } from "@/core/player-links";
import { row } from "./util";
import { eq } from "drizzle-orm";

type Venue = typeof s.venues.$inferSelect;

const TZ = "America/Chicago";
const DAY = 86_400_000;

/** Next date (today or later) in local calendar that falls on `weekday` (0 = Sun). */
function nextWeekday(today: string, weekday: number): string {
  const t = parseIsoDate(today);
  const dow = new Date(t).getUTCDay();
  return toIsoDate(t + ((weekday - dow + 7) % 7) * DAY);
}

/**
 * How far ahead the demo's next games stay. Seeded on game day close to (or after) the moment that matters, a
 * game moves to the next week, so "next" is still to come at any hour: the league match can still take subs and
 * the pickup's link still takes answers (the e2e suite seeds with the real clock, ADR 0019's sample crew too).
 */
const LEAD_MS = 3 * 3_600_000;

/** The next `weekday` on or after `today` whose `cutoff` is still LEAD_MS away; otherwise the one a week later. */
function upcomingWeekday(today: string, weekday: number, now: Date, cutoff: (date: string) => Date): string {
  const d = nextWeekday(today, weekday);
  return cutoff(d).getTime() - now.getTime() < LEAD_MS ? toIsoDate(parseIsoDate(d) + 7 * DAY) : d;
}

type PersonSeed = {
  key: PersonKey;
  name: string;
  positions: Position[];
  cat?: string;
  handle?: string;
  show?: boolean;
};

export const PERSON_KEYS = [
  "maya",
  "jordan",
  "priya",
  "diego",
  "sam",
  "alex",
  "tasha",
  "ren",
  "chloe",
  "ben",
  "omar",
  "lena",
  "marcus",
  "jess",
] as const;
export type PersonKey = (typeof PERSON_KEYS)[number];

const PEOPLE: PersonSeed[] = [
  { key: "maya", name: "Maya", positions: ["S"], cat: "F", handle: "Venmo @maya-sets", show: true },
  { key: "jordan", name: "Jordan", positions: ["OH", "OPP"] },
  { key: "priya", name: "Priya", positions: ["OH"], cat: "F", handle: "Zelle priya@example.com" },
  { key: "diego", name: "Diego", positions: ["OH", "MB"] },
  { key: "sam", name: "Sam", positions: ["MB"] },
  { key: "alex", name: "Alex", positions: ["OPP", "OH"] },
  { key: "tasha", name: "Tasha", positions: ["L", "DS"], cat: "F" },
  { key: "ren", name: "Ren", positions: ["MB"] },
  { key: "chloe", name: "Chloe", positions: ["S", "DS"], cat: "F" },
  { key: "ben", name: "Ben", positions: ["OH"] },
  { key: "omar", name: "Omar", positions: ["MB"] },
  { key: "lena", name: "Lena", positions: ["DS"], cat: "F" },
  { key: "marcus", name: "Marcus", positions: [] },
  { key: "jess", name: "Jess", positions: ["OH", "DS"], cat: "F" },
];

/**
 * The demo crew. Also what a sample crew is made of (ADR 0019, src/core/sample.ts): `timezone` puts the
 * games at the same local times in the captain's own zone, and `sampleUntil` marks the crew as a sample.
 */
export async function seedDemo(db: Queryable, now = new Date(), opts: { timezone?: string; sampleUntil?: Date } = {}) {
  const tz = opts.timezone ?? TZ;
  const today = localDate(now, tz);
  const at = (date: string, time: string) => zonedToUtc(date, time, tz);

  const crew = row(
    await db
      .insert(s.crews)
      .values({
        name: "Thursday Crew",
        timezone: tz,
        currency: "USD",
        emoji: "🦈",
        sampleUntil: opts.sampleUntil ?? null,
      })
      .returning(),
  );

  const peopleRows = await db
    .insert(s.people)
    .values(
      PEOPLE.map((p) => ({
        crewId: crew.id,
        name: p.name,
        positions: p.positions,
        lineupCategory: p.cat ?? null,
        paymentHandle: p.handle ?? null,
        showPaymentHandle: !!p.show,
        // Subs Omar and Lena have no link yet, so the "no link" state shows too.
        playerToken: p.key === "omar" || p.key === "lena" ? null : newLinkNonce(),
      })),
    )
    .returning();
  const pid = Object.fromEntries(PEOPLE.map((p, i) => [p.key, row(peopleRows, i).id])) as Record<PersonKey, string>;

  const venueRows = await db
    .insert(s.venues)
    .values([
      {
        crewId: crew.id,
        name: "Rec Center",
        address: "100 Park Ave",
        notes: "Court 2 has the low ceiling on the east side.",
      },
      { crewId: crew.id, name: "Westside Sand Dome", address: "2200 W Lake St" },
      { crewId: crew.id, name: "Harbor Fieldhouse", address: "8 Pier Rd" },
      { crewId: crew.id, name: "Lincoln High", address: "500 Lincoln Way", notes: "Main gym. Enter by door 4." },
    ])
    .returning();
  const [rec, dome, harbor, lincoln] = [0, 1, 2, 3].map((i) => row(venueRows, i)) as [Venue, Venue, Venue, Venue];

  // ── League: Coed 6s Winter, Thursdays 7pm, next match is week 4 ──
  const league = row(
    await db
      .insert(s.series)
      .values({
        crewId: crew.id,
        kind: "league",
        name: "Coed 6s Winter",
        format: "6s_5-1",
        defaultVenueId: rec.id,
        chatUrl: "https://groupme.com/join_group/example",
        chatLabel: "GroupMe",
        coedCategory: "F",
        coedMinOnCourt: 2,
        allowTypewriter: true,
      })
      .returning(),
  );
  const regulars: PersonKey[] = ["maya", "jordan", "priya", "diego", "sam", "alex", "tasha", "ren", "chloe", "ben"];
  await db
    .insert(s.seriesRoster)
    .values([
      ...regulars.map((k) => ({ seriesId: league.id, personId: pid[k], role: "regular" as const })),
      ...(["omar", "lena"] as const).map((k) => ({ seriesId: league.id, personId: pid[k], role: "sub" as const })),
    ]);
  // Kickoff; seedDemoCommunity's make-up game is half an hour before it.
  const nextThu = upcomingWeekday(today, 4, now, (d) => at(d, "19:00"));
  const firstThu = toIsoDate(parseIsoDate(nextThu) - 21 * DAY);
  const opponents = [
    "Set to Kill",
    "Dig Dug",
    "Block Party",
    "Net Results",
    "Ace Ventura",
    "Bump Set Spike",
    "Sideout",
    "Kill Bill",
  ];
  const leagueEvents = await db
    .insert(s.events)
    .values(
      weeklyDates(firstThu, 8).map((d, i) => ({
        crewId: crew.id,
        seriesId: league.id,
        kind: "league" as const,
        title: `Week ${i + 1} vs ${opponents[i]}`,
        format: "6s_5-1" as const,
        venueId: rec.id,
        court: "Court 2",
        opponent: opponents[i],
        startsAt: at(d, "19:00"),
        endsAt: at(d, "21:00"),
        notes: i === 3 ? "Dark jerseys. Ref fee paid by league." : null,
      })),
    )
    .returning();
  const thursday = row(leagueEvents, 3);

  const thuRsvps: Partial<Record<PersonKey, RsvpStatus>> = {
    maya: "in",
    jordan: "in",
    priya: "in",
    diego: "in",
    sam: "in",
    alex: "in",
    tasha: "in",
    ren: "maybe",
    chloe: "maybe",
    ben: "out",
    omar: "invited",
    lena: "invited",
  };
  await db.insert(s.rsvps).values(
    (Object.entries(thuRsvps) as [PersonKey, RsvpStatus][]).map(([k, status]) => ({
      eventId: thursday.id,
      personId: pid[k],
      status,
      setBy: "organizer" as const,
      note: k === "ben" ? "out of town" : null,
    })),
  );

  const lineupRows = await db
    .insert(s.lineups)
    .values([
      { eventId: thursday.id, name: "Plan A · Diego mid", isPrimary: true },
      { eventId: thursday.id, name: "Plan B · if Ren comes", isPrimary: false },
      { eventId: thursday.id, name: "Plan C · typewriting", system: "typewriter" as const, isPrimary: false },
    ])
    .returning();
  const planA = row(lineupRows, 0);
  const planB = row(lineupRows, 1);
  const planC = row(lineupRows, 2);
  const slotRows = (lineupId: string, m: Record<string, PersonKey>) =>
    Object.entries(m).map(([slotKey, k]) => ({ lineupId, slotKey, personId: pid[k] }));
  await db.insert(s.lineupSlots).values([
    ...slotRows(planA.id, {
      S: "maya",
      OH1: "jordan",
      MB1: "sam",
      OPP: "alex",
      OH2: "priya",
      MB2: "diego",
      L: "tasha",
    }),
    ...slotRows(planB.id, {
      S: "maya",
      OH1: "jordan",
      MB1: "sam",
      OPP: "alex",
      OH2: "diego",
      MB2: "ren",
      L: "tasha",
    }),
    // Single middle: Sam stays at the net; Tasha rotates in the second middle's spot.
    ...slotRows(planC.id, {
      S: "maya",
      OH1: "jordan",
      MB1: "sam",
      OPP: "alex",
      OH2: "priya",
      L: "tasha",
    }),
  ]);

  // Season fee: $900 split over the 10 regulars, collected by Maya; Ben unpaid.
  await addCharge(db, {
    crewId: crew.id,
    seriesId: league.id,
    label: "Season fee",
    splitOver: "roster",
    totalCents: 90_000,
    collector: pid.maya,
    participants: regulars.map((k) => pid[k]),
    status: "final",
    paid: regulars.filter((k) => k !== "ben").map((k) => pid[k]),
    now,
  });

  // ── Pickup: Saturday 4s, ad-hoc, players RSVP by link ──
  // RSVPs close the evening before (rsvpDeadline below).
  const sat = upcomingWeekday(today, 6, now, (d) => at(toIsoDate(parseIsoDate(d) - DAY), "18:00"));
  const pickup = row(
    await db
      .insert(s.events)
      .values({
        crewId: crew.id,
        kind: "pickup",
        title: "Saturday 4s",
        coverEmoji: "☀️",
        format: "4s",
        venueId: dome.id,
        startsAt: at(sat, "10:00"),
        endsAt: at(sat, "12:00"),
        capacity: 8,
        rsvpDeadline: at(toIsoDate(parseIsoDate(sat) - DAY), "18:00"),
        chatUrl: "https://chat.whatsapp.com/example",
        chatLabel: "WhatsApp",
        // A shared RSVP link for the group chat (ADR 0013).
        rsvpLinkToken: newLinkNonce(),
      })
      .returning(),
  );
  const satIn: PersonKey[] = ["jordan", "priya", "chloe", "marcus", "jess", "omar"];
  await db.insert(s.rsvps).values([
    ...satIn.map((k) => ({ eventId: pickup.id, personId: pid[k], status: "in" as const, setBy: "player" as const })),
    ...(["sam", "lena", "alex"] as const).map((k) => ({
      eventId: pickup.id,
      personId: pid[k],
      status: "invited" as const,
      setBy: "organizer" as const,
    })),
  ]);
  await addCharge(db, {
    crewId: crew.id,
    eventId: pickup.id,
    label: "Court rental",
    splitOver: "attendees",
    totalCents: 9_600,
    collector: pid.maya,
    participants: satIn.map((k) => pid[k]),
    status: "draft",
    paid: [],
    now,
  });

  // ── Tournament: Snowball Classic, reverse coed 4s ──
  const sun = nextWeekday(toIsoDate(parseIsoDate(today) + DAY), 0);
  const snowSeries = row(
    await db
      .insert(s.series)
      .values({
        crewId: crew.id,
        kind: "tournament",
        name: "Snowball Classic",
        coverEmoji: "❄️",
        format: "4s",
        defaultVenueId: harbor.id,
        chatUrl: "https://groupme.com/join_group/example2",
        chatLabel: "GroupMe",
        coedCategory: "F",
        coedMinOnCourt: 2,
      })
      .returning(),
  );
  const snowRoster: PersonKey[] = ["maya", "jordan", "priya", "diego", "lena"];
  await db.insert(s.seriesRoster).values(snowRoster.map((k) => ({ seriesId: snowSeries.id, personId: pid[k] })));
  const snow = row(
    await db
      .insert(s.events)
      .values({
        crewId: crew.id,
        seriesId: snowSeries.id,
        kind: "tournament",
        title: "Snowball Classic · Reverse coed 4s",
        format: "4s",
        venueId: harbor.id,
        startsAt: at(sun, "08:30"),
        endsAt: at(sun, "17:00"),
        notes: "Check-in by 8:15. Pool play then bracket.",
      })
      .returning(),
  );
  await db.insert(s.rsvps).values(
    snowRoster.map((k) => ({
      eventId: snow.id,
      personId: pid[k],
      status: "in" as const,
      setBy: "organizer" as const,
    })),
  );
  await addCharge(db, {
    crewId: crew.id,
    eventId: snow.id,
    label: "Entry fee",
    splitOver: "roster",
    totalCents: 16_000,
    collector: pid.maya,
    participants: snowRoster.map((k) => pid[k]),
    status: "final",
    paid: [pid.jordan, pid.priya],
    now,
  });

  // ── Open gym: Wednesdays 7:30pm, drop-in $5 at the door ──
  const gym = row(
    await db
      .insert(s.series)
      .values({
        crewId: crew.id,
        kind: "open_gym",
        name: "Lincoln HS open gym",
        format: "open",
        defaultVenueId: lincoln.id,
        chatUrl: "https://discord.gg/example",
        chatLabel: "Discord",
      })
      .returning(),
  );
  const gymEvents = await db
    .insert(s.events)
    .values(
      weeklyDates(nextWeekday(toIsoDate(parseIsoDate(today) + DAY), 3), 4).map((d) => ({
        crewId: crew.id,
        seriesId: gym.id,
        kind: "open_gym" as const,
        title: "Lincoln HS open gym",
        format: "open" as const,
        venueId: lincoln.id,
        startsAt: at(d, "19:30"),
        endsAt: at(d, "21:30"),
        notes: "$5 drop-in, pay at the door.",
      })),
    )
    .returning();
  await db.insert(s.rsvps).values(
    (["sam", "ren", "omar", "jess"] as const).map((k) => ({
      eventId: row(gymEvents, 0).id,
      personId: pid[k],
      status: "in" as const,
      setBy: "player" as const,
    })),
  );

  return { crewId: crew.id, people: pid, thursdayId: thursday.id, pickupId: pickup.id, tournamentId: snow.id };
}

async function addCharge(
  db: Queryable,
  c: {
    crewId: string;
    eventId?: string;
    seriesId?: string;
    label: string;
    splitOver: "attendees" | "roster";
    totalCents: number;
    collector: string;
    participants: string[];
    status: "draft" | "final";
    paid: string[];
    now: Date;
  },
) {
  const charge = row(
    await db
      .insert(s.charges)
      .values({
        crewId: c.crewId,
        eventId: c.eventId ?? null,
        seriesId: c.seriesId ?? null,
        label: c.label,
        splitKind: "even",
        splitOver: c.splitOver,
        totalCents: c.totalCents,
        collectorPersonId: c.collector,
        status: c.status,
        finalizedAt: c.status === "final" ? c.now : null,
      })
      .returning(),
  );
  // Drafts store no shares: estimates are computed live from current RSVPs.
  if (c.status === "draft") return charge;
  const shares = splitCharge({ kind: "even", totalCents: c.totalCents }, c.participants, c.collector);
  await db.insert(s.chargeShares).values(
    shares.map((sh) => {
      const paid = sh.settled || c.paid.includes(sh.personId);
      return {
        chargeId: charge.id,
        personId: sh.personId,
        amountCents: sh.amountCents,
        paidAt: paid ? c.now : null,
        method: sh.settled ? "collector" : paid ? "Venmo" : null,
      };
    }),
  );
  return charge;
}

/**
 * Local-dev organizer login for the demo crew. Test values only: the seed
 * script refuses non-local databases, so this account never reaches hosting.
 */
export const DEMO_LOGIN = { name: "Maya", email: "maya@ocaptain.test", password: "spike-it-home-42" } as const;

export async function seedDemoOrganizer(db: Db, crewId: string): Promise<string> {
  const { hashPassword } = await import("better-auth/crypto");
  const userId = crypto.randomUUID();
  await db.insert(s.user).values({ id: userId, name: DEMO_LOGIN.name, email: DEMO_LOGIN.email, emailVerified: true });
  await db.insert(s.account).values({
    id: crypto.randomUUID(),
    accountId: userId,
    providerId: "credential",
    userId,
    password: await hashPassword(DEMO_LOGIN.password),
  });
  await db.insert(s.crewMembers).values({ crewId, userId, role: "owner" });
  return userId;
}

/** A player account for the community demo (ADR 0017): a sub Maya has played with. Local test values only. */
export const DEMO_SUB_LOGIN = { name: "Noa Brooks", email: "noa@ocaptain.test", password: "set-it-up-high-7" } as const;

async function demoAccount(db: Db, login: { name: string; email: string; password?: string }): Promise<string> {
  const userId = crypto.randomUUID();
  await db.insert(s.user).values({ id: userId, name: login.name, email: login.email, emailVerified: true });
  if (login.password) {
    const { hashPassword } = await import("better-auth/crypto");
    await db.insert(s.account).values({
      id: crypto.randomUUID(),
      accountId: userId,
      providerId: "credential",
      userId,
      password: await hashPassword(login.password),
    });
  }
  return userId;
}

/**
 * Community demo (ADR 0017): another crew, Tuesday coed, run by Dee, where Maya plays alongside Noa, a sub
 * with a profile. So Maya sees Noa under "People you've played with" and "Subs you've played with" on the
 * short league game (1 MB), and Noa (who can sign in) has a game that overlaps it, to show the clash note at /me.
 */
export async function seedDemoCommunity(
  db: Db,
  mayaUserId: string,
  thursday: { id: string },
  now = new Date(),
): Promise<{ crewId: string; subUserId: string }> {
  const dee = await demoAccount(db, { name: "Dee", email: "dee@ocaptain.test" });
  const noa = await demoAccount(db, DEMO_SUB_LOGIN);
  await db.insert(s.profiles).values({
    userId: noa,
    displayName: DEMO_SUB_LOGIN.name,
    emoji: "🌊",
    positions: ["MB", "OPP"],
    openToSub: true,
    subNote: "Weeknights, not Sundays",
    createdAt: now,
    updatedAt: now,
  });
  const tue = row(
    await db
      .insert(s.crews)
      .values({ name: "Tuesday coed", timezone: TZ, currency: "USD", emoji: "🌮", color: "sky" })
      .returning(),
  );
  await db.insert(s.crewMembers).values({ crewId: tue.id, userId: dee, role: "owner" });
  const people = await db
    .insert(s.people)
    .values([
      { crewId: tue.id, name: "Dee", positions: ["MB"] as Position[], userId: dee },
      { crewId: tue.id, name: "Maya", positions: ["S"] as Position[], userId: mayaUserId },
      { crewId: tue.id, name: DEMO_SUB_LOGIN.name, positions: ["MB", "OPP"] as Position[], userId: noa },
      { crewId: tue.id, name: "Kai", positions: ["L"] as Position[] },
    ])
    .returning();
  const everyone = people.map((p) => p.id);
  const noaPerson = row(people, 2).id;
  const today = localDate(now, TZ);
  const past = [7, 14, 21].map((n) => zonedToUtc(toIsoDate(parseIsoDate(today) - n * 86_400_000), "19:00", TZ));
  const [league] = await db.select().from(s.events).where(eq(s.events.id, thursday.id));
  const games = await db
    .insert(s.events)
    .values([
      ...past.map((startsAt) => ({
        crewId: tue.id,
        kind: "pickup" as const,
        title: "Tuesday coed",
        format: "6s_rec" as const,
        startsAt,
      })),
      // Half an hour before the Thursday Crew league game: a clash for Noa once they're in both.
      ...(league
        ? [
            {
              crewId: tue.id,
              kind: "pickup" as const,
              title: "Make-up game",
              format: "6s_rec" as const,
              startsAt: new Date(league.startsAt.getTime() - 30 * 60_000),
            },
          ]
        : []),
    ])
    .returning();
  await db
    .insert(s.rsvps)
    .values([
      ...games
        .filter((g) => g.startsAt < now)
        .flatMap((g) =>
          everyone.map((personId) => ({ eventId: g.id, personId, status: "in" as const, setBy: "organizer" as const })),
        ),
      ...games
        .filter((g) => g.startsAt >= now)
        .map((g) => ({ eventId: g.id, personId: noaPerson, status: "in" as const, setBy: "player" as const })),
    ]);
  return { crewId: tue.id, subUserId: noa };
}
