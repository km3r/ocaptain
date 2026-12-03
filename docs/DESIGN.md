# ocaptain — Design

> Status: **v1.1** (2026-12-02), after the [design review](reviews/2026-12-02-design-review.md). Mockups: [ocaptain mockups canvas](https://claude.ai/artifact/VugtXAKYr87uHTCv1jfTSL). Living doc: update it when behaviour changes. Decisions with trade-offs go in `docs/decisions/`.

## 1. Problem

Our "team" isn't one team. It's a **pool of players** that forms different line-ups for:

| Kind           | Shape                                                                     | Example                      |
| -------------- | ------------------------------------------------------------------------- | ---------------------------- |
| **League**     | Recurring weekly matches over a season, fixed fee, fixed roster plus subs | Tuesday coed 6s, Fall season |
| **Tournament** | One day (sometimes two), several matches, entry fee, roster lock          | Turkey Bowl 4s               |
| **Pickup**     | One-off, informal, split court rental                                     | Sunday beach 2s              |
| **Open gym**   | Recurring drop-in, pay per visit, no lineup                               | Wednesday rec center         |

Today this lives across group chats, notes apps and Venmo requests. Recurring pain:

1. _Who's actually coming Thursday, and do we have a setter?_
2. _If Sam can't make it, what's our lineup?_
3. _Who still owes for the league fee?_
4. _Which chat is this event in again?_

## 2. Users & access

| Role                         | Can                                                    | Auth                                                 |
| ---------------------------- | ------------------------------------------------------ | ---------------------------------------------------- |
| **Organizer** (1–3 per crew) | Everything                                             | Account (email + password, or magic link later)      |
| **Player**                   | See their own upcoming events, RSVP, see what they owe | **Optional** private link (`/p/<token>`), no account |

- Player self-RSVP is **optional**, set per crew and overridable per series. When it's off, organizers record RSVPs themselves (usually copying from the group chat). **Every screen must work with player links off.**
- Player links are bearer tokens: long, random, revocable and rotatable. They never expose other players' contact info, only names and positions.
- A collector's payment handle shows on player links only if that person opted in (`showPaymentHandle`, default off).

## 3. Concepts (domain model)

```
Crew ──< Person ──< PersonPosition
  │
  ├──< Venue
  ├──< Series (league season | tournament | recurring open gym | ad-hoc)
  │      └──< Event ──< Rsvp
  │               ├──< Lineup ──< LineupSlot
  │               └──< Charge ──< ChargeShare
  └──< Organizer (User)
```

- **Crew**: the top-level pool ("Our volleyball people"). Owns everything. One user can belong to multiple crews.
- **Person**: a player in the pool. Name, nickname, **positions ranked by preference**, optional contact (phone), payment handle (Venmo/CashApp/Zelle, free text), optional _lineup category_ for coed rules (see §5), notes, active/archived.
- **Venue**: name, address, map link, court notes ("court 3 is the bad one", parking).
- **Series**: a group of events that share settings. Kind (`league | tournament | pickup | open_gym`), **format** (see §5), default venue, **chat link** (+ label like "GroupMe"), season roster (subset of people), RSVP mode, fee, **house rules** (coed minimum; whether single-middle typewriter lineups are allowed, §5.1).
  - Pickup events can live without a series (ad-hoc).
- **Event**: one occurrence. Start/end, venue, opponent/court (league), notes, **chat link override**, capacity, RSVP deadline, status (`scheduled | cancelled`). Inherits format, chat and venue from its series.
- **Rsvp**: (event, person) → `in | maybe | out | invited | waitlist`, plus a note ("late, 7:30"), who set it (organizer/self) and when.
- **Lineup**: a _named option_ for an event ("Plan A — 5-1", "No Sam"). An event can have many, and one can be marked **primary**. Each lineup has a **system**: `standard` or `typewriter` (§5.1), so Plan A can be a normal 5-1 and Plan C a single-middle option for the same night. Lineups can also be saved as **series templates** and applied to events.
- **LineupSlot**: (lineup, slot key, person). Slot keys come from the format (e.g. `S`, `OH1`, `MB2`, `L`, `BENCH*`). Order matters for rotation.
- **Charge**: money attached to an event _or_ a series. Total amount, label ("court rental", "league fee"), split rule, who collects (a person), status `draft | final`.
- **ChargeShare**: (charge, person) → amount owed (cents), `paid_at`, method note, `marked_by` (audit and undo). Shares are **materialised**, so changing the attendee list prompts "re-split?" instead of silently changing what people owe.

### Money rules

- All amounts are integer cents. Currency per crew (default USD).
- Split rules: `even_attendees` (people with RSVP `in` when finalised), `even_roster` (series roster), `per_head` (fixed amount × attendees), `custom`.
- Rounding: remainder cents go to the collector's own share (or the first shares) so the total always reconciles exactly. Covered by unit tests.
- A charge is **draft** until finalised. Finalising locks the shares, and any re-split later is explicit.
- Draft charges store **no shares**. Estimates are computed live from current RSVPs (total ÷ current attendees for `even`) and labelled as such to players ("Est. $12 · final when RSVPs close"). Only finalised shares count as owed.
- The collector's own share auto-settles on finalise.
- "Mark paid" is undoable (toast), and the row records who marked it and when.

## 4. Key flows

1. **Plan the week**: Home shows the next ~10 days. Each event card shows headcount vs. needed, **position coverage chips** (S ✓, OH 3/2, MB ⚠ 1/2) and unpaid count, plus a one-tap **Chat** button.
2. **Collect RSVPs**: either players tap their link, or the organizer taps a player's status to open an inline In / Maybe / Out / ? choice (two taps, no cycling). Bulk "mark everyone on roster as invited".
3. **Post to chat**: "Copy update" builds a paste-ready summary for the external chat:
   `Thu 7:00 @ Rec Center Ct 2 — IN (8): … · Need: 1 middle · $12/each, Venmo @kyle`. This is how we "integrate" with chat without integrating.
4. **Build lineups**: drag (or tap-to-place on mobile) confirmed players onto a court diagram. Create alternate options. Warnings show unconfirmed players, off-position players and coed rule violations.
5. **Split costs**: add a charge → pick a split → finalise → tick off who's paid. Copy a "who owes" message for chat.
6. **Season setup**: create a league series → roster → generate weekly events (weekday, time, N weeks, skip dates) → season fee charge split by roster.

## 5. Volleyball specifics

**Formats** define court size and lineup slots. They're data, not code, so we can add more:

| Format   | On court | Slots                         | Notes                                   |
| -------- | -------- | ----------------------------- | --------------------------------------- |
| `6s_5-1` | 6        | S, OH1, OH2, MB1, MB2, OPP, L | Libero optional                         |
| `6s_6-2` | 6        | S1, S2, OH1, OH2, MB1, MB2, L | Setters double as right side            |
| `6s_rec` | 6        | P1–P6                         | No fixed positions, rotation order only |
| `4s`     | 4        | S, H1, H2, H3 (or P1–P4)      |                                         |
| `2s`     | 2        | Blocker, Defender             | Beach                                   |
| `open`   | n/a      | none                          | Open gym/pickup: headcount only         |

- **Positions** (person preference): `S, OH, MB, OPP, L, DS`, ranked with the first preferred. An empty list means "plays anywhere" and never triggers off-position warnings.
- **Coverage** = for an event, the count of `in` players whose **first choice** is each position, against the format's need. Players who list it as a later choice show as **flex** (informational). Optional slots (libero) are never "short". This is a deliberately simple heuristic, not optimal matching. It drives the chips. Needs follow the **primary lineup's system**: a typewriter primary needs 1 MB + 1 FLEX instead of 2 MB. When MB is short and the series allows typewriter, the coverage hint suggests it.
- **Coed rules** (optional per series): e.g. "≥ 2 of category F on court" or "reverse coed: men can't attack from front row" (just a note for MVP). The person's _lineup category_ is optional, only used for these checks, never shown to players and never required.
- **Rotation view**: the court diagram shows zones 1–6 for the selected rotation, with ← / → buttons to rotate. Serve order = slot order. Standard lineups repeat every 6 rotations, typewriter lineups every 15.

### 5.1 Single-middle "typewriter" (house rule)

Some rec leagues let a team with **one middle** keep that player at the net the whole match. It's off by default and enabled per series (`allowTypewriter`). Lineups in that series can then pick system `typewriter`. Supported on `6s_5-1` and `6s_6-2`.

- **Slots**: the format's `MB1` becomes the **locked middle** (shown "Stays front"). `MB2` becomes **FLEX**, which takes anyone and never raises an off-position warning.
- **The middle's path**: zone **4 → 3 → 2 → back to 4** (carriage return), one step per rotation. The middle never reaches the back row and so **never serves**.
- **Everyone else**: the other five keep their serve order and fill the five free zones in zone order (1, 2, 3, 5, 6 when the middle is in 4). Each moves one spot clockwise per rotation, except on the carriage return when a few shift two spots. All five serve in turn.
- **Cycle**: lcm(3, 5) = 15 rotations before the court repeats.
- **Libero**: no automatic replacement (no back-row middle). The libero subs for a back-row player of the captain's choosing.
- **Checks**: a typewriter lineup in a series without the house rule gets a `system_not_allowed` warning. Formats without the system get `system_unsupported`. Switching a lineup's system moves the second middle's player to FLEX and back (`switchLineupSystem`).

| Rotation | Z1 (serves) | Z2     | Z3     | Z4     | Z5  | Z6   |
| -------- | ----------- | ------ | ------ | ------ | --- | ---- |
| 1        | S           | OH1    | FLEX   | **MB** | OPP | OH2  |
| 2        | OH1         | FLEX   | **MB** | OPP    | OH2 | S    |
| 3        | FLEX        | **MB** | OPP    | OH2    | S   | OH1  |
| 4        | OPP         | OH2    | S      | **MB** | OH1 | FLEX |

## 6. Screens (IA)

```
/                       Home: upcoming events, needs-attention, quick add
/events                 List/calendar, filter by kind
/events/[id]            Event: header · RSVPs · Lineups · Money
/events/[id]/lineup/[l] Lineup builder (full-screen court)
/series/[id]            Series: schedule, roster, settings, season charges
/people                 Roster pool: positions, attendance %, balance
/people/[id]            Person detail, history, owed
/money                  Outstanding balances across everything
/settings               Crew, organizers, player links, defaults
/p/[token]              Player view (mobile): my events, RSVP, what I owe
```

Navigation: a bottom tab bar on mobile (Home, Events, People, Money), and a left rail on desktop. **Design for phone first.** Organizers use it courtside.

## 7. Architecture

- **Next.js (App Router) + TypeScript**, server components by default, and server actions for mutations.
- **Drizzle ORM on libSQL everywhere**: a local file in dev, in-memory in tests, Turso hosted ([ADR 0002](decisions/0002-libsql-everywhere.md)). Timestamps are stored as UTC ms, and money as integer cents.
- **Validation**: Zod schemas shared by forms and actions.
- **Auth**: Better Auth (email/password to start), organizer-only. Player links are a separate signed-token path with no session.
- **Styling**: Tailwind CSS. Small in-house component set, no heavy UI kit.
- **Testing**: Vitest for domain logic (splits, coverage, lineup validation, recurrence), and Playwright smoke tests for core flows.
- **Domain logic lives in `src/domain/`** as pure functions with no DB or React. That's where the volleyball and money rules live, and it's heavily tested.
- **Multi-tenancy**: every query is scoped by `crew_id` through a single data-access layer, never ad hoc.

## 8. Non-goals (for now)

- In-app chat or notifications (link out instead; maybe email/SMS reminders later).
- Real payments (we track, Venmo moves the money).
- Stats, scorekeeping, standings.
- Native apps (a responsive web app, PWA later).

## 9. Open questions

1. Should waitlist auto-promote when someone drops? (MVP: manual, with a highlight.)
2. Should player links let players set position availability per event ("can play middle tonight")? (Lean: yes, as an optional note.)
3. Calendar export (.ics per player link)? Cheap and high value. Candidate for v1.1.

## 10. Milestones

- **M0** ✅ Scaffold, CI, schema, seed data, domain logic + tests.
- **M1** People, Series, Events, organizer RSVPs, Home with coverage.
- **M2** Lineups (builder, options, warnings).
- **M3** Charges & paid tracking, Money page, copy-to-chat.
- **M4** Player links (optional RSVP), settings.
- **M5** Hosting (Postgres), auth hardening, PWA.
