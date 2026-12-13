# ocaptain — Design

> Status: **v1.1** (2026-12-02), after the [design review](reviews/2026-12-02-design-review.md). Mockups: [ocaptain mockups canvas](https://claude.ai/artifact/VugtXAKYr87uHTCv1jfTSL); the crew look (§6.1) supersedes its link headers ([personality directions](https://claude.ai/artifact/5dQk7nfUoaxUVH6JjSbRU4), "B · Warm"). Living doc: update it when behaviour changes. Decisions with trade-offs go in `docs/decisions/`.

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

| Role                            | Can                                                     | Auth                                                                                                        |
| ------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| **Captain** (owner, 1 per crew) | Everything, including removing co-captains              | Account (email + password)                                                                                  |
| **Co-captain** (organizer)      | Everything except removing other co-captains; can leave | Account, joined through a one-time invite link ([ADR 0011](decisions/0011-captains-and-player-accounts.md)) |
| **Player**                      | See their own upcoming events, RSVP, see what they owe  | **Optional** private link (`/p/<token>`), no account. **Optionally** also an account (`/me`)                |
| **Agent** (e.g. Claude Duet)    | Everything its organizer can, through MCP tools (§11)   | OAuth grant from an organizer, scoped and revocable                                                         |

- A captain who plays is also a person on the list, linked to their account (`add_me`, or "I play too" at crew setup). Players can keep their games on an account: from a private link ("Keep this on an account"), or from any shared link once they pick their name ("This is me: keep it on my account"; a name added while signed in is kept on the account straight away) ([ADR 0025](decisions/0025-accounts-from-shared-links.md)). The account then shows exactly what a private link shows, at `/me`. Either side undoes a mistake: the player takes their account off at `/me`, a captain unlinks it on the person page. Captain Home links to My games when the captain plays anywhere, and says when an invite to play is waiting. Organizers see only that a person has an account, never which one.
- **Across crews** ([ADR 0017](decisions/0017-player-profiles-and-played-with.md)): `/me` is one timeline of every crew the account plays in, with crew chips, a quiet note where two games overlap ("Also 6:30 pm: Tuesday coed · Make-up game"), one calendar feed and one notification switch for all of them. An account may save a **profile** (`/me/profile`): name, emoji, ranked positions, a payment handle, "happy to sub" with a note, and whether people it played with can find it (**on by default**, owner's call). The name and a payment handle the crew hasn't typed carry to its people in every crew (a crew nickname still shows where nicknames do); positions and "happy to sub" are hints on the person page and in `get_person`. Captains see **people they've played with** (both `in` for the same past game, in a crew they're both in, last 2 years) who are findable and not hidden, on People → Add and as "Subs you've played with" on a short game, and invite them; the player answers at `/me` (Join, or Not now). Captains only ever see "Invited" or a lapsed invite, never a no. Crews can turn their games off for this in Settings. People without accounts are never suggested across crews; there's no directory or search.
- **Anyone can answer on a link** ([ADR 0018](decisions/0018-links-always-on.md)): a player link or a shared RSVP link, until the event starts or its `rsvpDeadline` passes. Organizers can always set anyone's answer. There's no "who answers RSVPs" setting anymore (it was per crew, series and event; the columns stay until a later release, unread). **Sharing links is optional**: a captain who never shares one records answers themselves (usually copying from the group chat), and **every screen must work for a captain who never shares a link.**
- Player links are bearer tokens: long, random, revocable and rotatable. They never expose other players' contact info, only names and positions. They're signed (`nonce.HMAC`; the DB stores only the nonce), so organizers can copy a link again without rotating it ([ADR 0008](decisions/0008-player-links.md)).
- On a link (and at `/me`), a player sees the next 30 days, with "Show the next 3 months" and then 6: events they answered, events in series they're rostered on, and events with no roster (open to the crew). They can answer in / maybe / can't, with an optional note, until the event starts or its `rsvpDeadline` passes. "In" on a full event joins the waitlist; when someone in drops (or the capacity goes up) while RSVPs are open, the first in line moves up by themselves, in the same write, and hears about it if they turned notifications on ([ADR 0022](decisions/0022-waitlist-auto-promote.md)). The line is ordered by when people joined it, so a new note keeps your place. After that the page shows the answer and why it's closed. "Add my games to my calendar" subscribes to a read-only feed of the next 60 days (`/cal/<token>/games.ics`). Each game card also has "Add to calendar" (one game's .ics, or Google Calendar's add form), and every calendar file and feed reminds an hour before (`VALARM`). Cards show what the court still needs ("Need: 1 S"), spots left, and a waitlisted player's place. Owed shares with a Venmo collector get "Pay $12 on Venmo" (a prefilled Venmo link), and "I sent it" tells the collector to check (a claim, not a payment). Players can turn on push notifications for their device (§8, [ADR 0016](decisions/0016-web-push.md)); right after an In or Maybe, the card offers them once (Not now is remembered on the device), and so does Home for a captain who plays. On a shared RSVP link, whoever picked a name can turn them on for that name, on that device, with limits (ADR 0016 addendum 2026-12-07).
- A collector's payment handle shows on player links only if that person opted in (`showPaymentHandle`, default off).
- **Shared RSVP links** ([ADR 0013](decisions/0013-shared-rsvp-links.md), [ADR 0018](decisions/0018-links-always-on.md)): every event and every series has one, always on, for the group chat. A series link lists the whole rest of the series. Nothing to make or turn on: not sharing it is how you don't use it (Replace, under More, is for one that leaked; an archived series' link is off). The URL names what it's for: `/r/coed-6s-winter/<token>`, `/r/week-4-vs-net-results-dec-10/<token>` (only the token counts, so a stale name after a rename still works, and so do links pasted as `/r/<token>`). Whoever opens it picks their name (the roster and anyone who answered, or the whole crew when there's no roster), or adds it ("Not on the list?" adds a person to the crew, finds the one with that name, or brings back an archived one), or is already who they're signed in as (ADR 0025), then answers under the same rules as a player link. It's an honor system: anyone with it can answer for anyone listed. It never shows what anyone owes. Activity shows each answer as "Shared RSVP link", with Undo.
- **The crew link** ([ADR 0014](decisions/0014-crew-rsvp-link.md)): one more link, always there too, for the whole crew ("our games", `/r/thursday-crew/<token>`, in Settings). It lists every game in the next 30 days except events and series marked "Keep off the crew link"; once someone picks a name it shows their games by the player-link rule. The picked name is remembered per crew for all of a crew's links on that device ("Answering as Sam · Not Sam?"). People who answered lately are listed first. Shared links unfurl in chats with the game, when, and counts (never names).

## 3. Concepts (domain model)

```
Crew ──< Person ──< PersonPosition
  │
  ├──< Venue
  ├──< Series (league season | tournament | recurring open gym | ad-hoc)
  │      └──< Event ──< Rsvp
  │               ├──< Lineup ──< LineupSlot
  │               └──< Charge ──< ChargeShare
  ├──< Organizer (User: owner | organizer) ──< Invite (one-time link)
  └── Person.user? (the account that is this person, optional)
```

- **Crew**: the top-level pool ("Our volleyball people"). Owns everything. One user can belong to multiple crews. Has an optional emoji and a decorative colour (§6.1).
- **Person**: a player in the pool. Name, nickname, **positions ranked by preference**, optional contact (phone), payment handle (Venmo/CashApp/Zelle, free text), optional _lineup category_ for coed rules (see §5), notes, active/archived. One human on the list twice ("Sam" and "Sam R") can be **merged** into one person ([ADR 0023](decisions/0023-merge-people.md)): the kept person's name and details stay (blanks filled from the other), and everything else moves to them: RSVPs (where both answered, the later answer), lineup spots, rosters, shares as they are (two shares of one charge become one line with both amounts), links, account and devices. Refused when each has their own account, or when one charge has a paid and an unpaid share of theirs. It can't be undone; the preview lists every change.
- **Venue**: name, address, map link, court notes ("court 3 is the bad one", parking).
- **Series**: a group of events that share settings. Kind (`league | tournament | pickup | open_gym`), **format** (see §5), default venue, **chat link** (+ label like "GroupMe"), season roster (subset of people), fee, **house rules** (coed minimum; whether single-middle typewriter lineups are allowed, §5.1). A finished season can be **archived**: hidden from the series list, its shared RSVP link off, history and money kept, events left as they are.
  - Pickup events can live without a series (ad-hoc).
- **Event**: one occurrence. Start/end, venue, opponent/court (league), notes, **chat link override**, capacity, RSVP deadline, status (`scheduled | cancelled`). Inherits format, chat and venue from its series. A one-off event (no series) picks its own format and can carry its own single-middle house rule (§5.1). The format can change only while the event has no lineups.
- **Rsvp**: (event, person) → `in | maybe | out | invited | waitlist`, plus a note ("late, 7:30"), who set it (organizer/self) and when.
- **Lineup**: a _named option_ for an event ("Plan A — 5-1", "No Sam"). An event can have many, and one can be marked **primary**. Each lineup has a **system**: `standard` or `typewriter` (§5.1), so Plan A can be a normal 5-1 and Plan C a single-middle option for the same night. Lineups can also be saved as **series templates** and applied to any event in that series as a new option (people since archived are left out). The UI says "plan" for an option, "★ (using this one)" for the primary, and "starting lineup for the season" for a template; code and tools keep the domain names.
- **LineupSlot**: (lineup, slot key, person). Slot keys come from the format (e.g. `S`, `OH1`, `MB2`, `L`). The format's order is the serve order, which is where everyone stands in rotation 1. Each lineup also has a **starting rotation** (1-6).
- **Charge**: money attached to an event _or_ a series. Total amount, label ("court rental", "league fee"), split rule, who collects (a person), status `draft | final`.
- **ChargeShare**: (charge, person) → amount owed (cents), `paid_at`, method note, `marked_by` (audit and undo). Shares are **materialised**, so changing the attendee list prompts "re-split?" instead of silently changing what people owe.

### Money rules

- All amounts are integer cents. Currency per crew (default USD).
- Split rules: `even_attendees` (people with RSVP `in` when finalised), `even_roster` (series roster), `per_head` (fixed amount × attendees), `custom`. In the UI an event's cost always splits over who's in and a series fee over the roster; the only choice is whether the amount is the total or per person ([complexity review](reviews/2026-12-09-complexity-review.md) 2.7). `add_charge` keeps every rule for agents.
- UI words (review 5.3): a draft is an **estimate**, finalising is **Lock amounts**, a re-split is **Change the split**, and the collector is **Who collects** (whoever paid the venue). Commands, tool fields and stored values keep `draft`, `finalize`, `resplit` and `collector`. Who collects defaults to the signed-in captain when they're on the crew's list.
- Rounding: remainder cents go to the collector's own share (or the first shares) so the total always reconciles exactly. Covered by unit tests.
- A charge is **draft** until finalised. Finalising locks the shares, and any re-split later is explicit.
- Draft charges store **no shares**. Estimates are computed live from current RSVPs (total ÷ current attendees for `even`) and labelled as such to players ("Est. $12 · final when RSVPs close"). Only finalised shares count as owed.
- The collector's own share auto-settles on finalise.
- "Mark paid" is undoable (from Activity), and the row records who marked it and when.
- **Re-split keeps paid shares as they are**: what's left is divided among people who haven't paid ([ADR 0003](decisions/0003-money-shares.md) addendum).
- A custom re-split may list people who already paid only with the amount they paid (ignored); a different amount is refused by name.
- Finalise and re-split previews are bound to the exact shares shown: if RSVPs or the roster change before confirming, the preview must be redone.
- Someone archived after saying "in" still gets a share of that event (they played). Roster splits count active regulars only.
- Amount input: commas only group thousands ("1,250.50"); "12,50" is refused rather than guessed.
- The collector's payment handle shows only if they opted in (`showPaymentHandle`) or to `admin`. A Venmo handle also becomes a pay link with the amount and a note naming the game, never people.
- A player's "I sent it" (`claim_paid`) is a claim: the share still counts as owed until an organizer marks it paid. `mark_paid` settles it; `unmark_paid` clears it.

## 4. Key flows

1. **Plan the week**: Home shows the next ~10 days. Each event card shows headcount vs. needed, **position coverage chips** (S ✓, OH 3/2, MB ⚠ 1/2) and unpaid count, plus a one-tap **Chat** button.
2. **Collect RSVPs**: either players tap their link, or the organizer taps a player's status to open an inline In / Maybe / Out / ? choice (two taps, no cycling). **Add people** takes several names at once, typed or pasted from the group chat, with one answer; names that aren't in the crew yet don't block the rest, and one tap adds them. Once the game has enough, "Remove the N with no answer" (or Remove in one person's popover) takes people off the list ([ADR 0024](decisions/0024-remove-from-event.md)); series regulars come from the roster and stay.
3. **Post to chat**: "Copy update" builds a paste-ready summary for the external chat:
   `Thu 7:00 @ Rec Center Ct 2 — IN (8): … · Need: 1 middle · $12/each, Venmo @kyle`. This is how we "integrate" with chat without integrating.
4. **Build lineups**: drag (or tap-to-place on mobile) confirmed players onto a court diagram. Create alternate options. Warnings show unconfirmed players, off-position players and coed rule violations.
5. **Split costs**: add a charge → pick a split → finalise → tick off who's paid. Copy a "who owes" message for chat.
6. **Season setup**: create a league series → roster → generate weekly events (weekday, time, N weeks, skip dates) → season fee charge split by roster.
7. **Run it back**: a one-off game gets "Run it back": the same game a week later, the same people invited, its costs as drafts, and its own RSVP link to share. Home offers it the day after.
8. **After the game**: the event page's Recap card ("Copy recap") drafts who played, what each owes and how to pay, the album link, and the next game.
9. **Look around first** ([ADR 0019](decisions/0019-sample-crew.md)): a new captain can make, from `/welcome`, a **sample crew**: a copy of the demo crew to try anything in, with made-up people and games around now, in their time zone, owned by them, sending no notifications. Every page of it shows a banner ("This is a sample crew…") with Start your own crew and Delete sample, and it's labelled "(sample)" wherever crews are listed. One per account; it deletes itself after 14 days.

## 5. Volleyball specifics

**Formats** define court size and lineup slots. They're data, not code, so we can add more:

| Format   | On court | Slots                         | Notes                                   |
| -------- | -------- | ----------------------------- | --------------------------------------- |
| `6s_5-1` | 6        | S, OH1, MB1, OPP, OH2, MB2, L | Serve order; libero box optional        |
| `6s_6-2` | 6        | S1, OH1, MB1, S2, OH2, MB2, L | Setters double as right side            |
| `6s_rec` | 6        | P1–P6                         | No fixed positions, rotation order only |
| `4s`     | 4        | S, H1, H2, H3                 | Hitters play anywhere                   |
| `2s`     | 2        | Blocker, Defender             | Beach                                   |
| `open`   | n/a      | none                          | Open gym/pickup: headcount only         |

- **Positions** (person preference): `S, OH, MB, OPP, L, DS`, ranked with the first preferred. An empty list means "plays anywhere" and never triggers off-position warnings.
- **Coverage** = for an event, the count of `in` players whose **first choice** is each position, against the format's need. Players who list it as a later choice, or list no positions (play anywhere), show as **flex**. A required spot first choices leave open goes to a flex player who can be spared without opening another required spot (an exact assignment, [ADR 0026](decisions/0026-coverage-counts-later-choices.md)): that position is **flex-covered**, a soft warning (pale orange chip "MB 1/2 · flex", and "Later choices: Diego can cover middle."), not short. **Short** means nobody who's in can fill the spot. Optional slots (libero) are never "short", and neither is the libero spot of a single-middle court (anyone can play it; it counts toward the headcount). A **lineup with someone who's in on every spot** (no empty required spot, nobody out, twice or in a disallowed system; off-position is the lineup's own check) settles it: nothing is short, and coverage uses that lineup's system. The chips are plain text, not a button. Otherwise, with the single-middle house rule on, coverage uses whichever system leaves fewer gaps, then leans less on later choices (§5.1).
- **Coed rules** (optional per series): e.g. "≥ 2 of category F on court" or "reverse coed: men can't attack from front row" (just a note for MVP). The person's _lineup category_ is optional, only used for these checks, never shown to players and never required. The "≥ N on court" rule is set through an agent (`create_series`); the new-series form leaves it out to stay short (owner's call, 2026-12-04; TECH_DEBT).
- **Suggested lineups** (`suggest_lineup`, "Suggest a lineup" in the app): the positional spots get the **best overall fit** from who's in (as many filled as possible, then the lowest total preference rank: first choice before plays-anywhere before second choice before off-position). It's an exact assignment over at most 7 spots, so a player who can play middle isn't spent at outside when they're the only one. Then the libero from people who list it, then the "anyone" spots in name order. With no system given, it picks middle typewriting when the series allows it and exactly one middle is in.
- **Builder**: tap a player, then a spot. Tapping someone on court selects them: tap another spot to move or swap, or send them to the bench. Edits are local until **Save**, which is one activity entry with Undo. The coed check needs lineup categories, which never reach the browser, so it runs on save.
- **Order and rotations** ([ADR 0020](decisions/0020-rotation-lineups.md)): the captain picks the **starting rotation** (1-6) and places players **in order**, starting right back and going counter-clockwise: setter, outside, middle, opposite (a second setter in 6-2), outside, middle. That order is rotation 1; rotation k is k-1 turns later (rotation 2 has the setter middle back). Each rotation everyone moves one zone clockwise. The builder shows the order as six numbered spots and the court in the starting rotation, with ← / → to preview the others. Standard lineups keep a separate libero box; the libero comes in for whichever middle is in the back row.

### 5.1 Middle typewriting (house rule)

Some rec leagues let a team with **one middle** keep that player at the net the whole match. It's off by default and set per series (`allowTypewriter`) and per event (`events.allowTypewriter`): an "Allow middle typewriting in lineups" checkbox right under Format on New/Edit event and New series, whenever the format has it, and `create_event` / `update_event` / `update_series`. A series event follows its series unless it says otherwise; the event's checkbox starts at the series' rule, and a value equal to the series' is stored as "follow the series" (null). Lineups can then pick system `typewriter` (the lineup builder's "Middle typewrites" checkbox; the UI says "middle typewriting" everywhere, never "single middle"). Supported on `6s_5-1` and `6s_6-2`.

- **Who's coming**: with the rule on, coverage tries both systems and uses the one that leaves fewer slots open (then the one leaning less on later choices), so one middle in reads as covered ("Middle typewriting"), not "short 1 MB". A lineup's system only matters once that lineup has someone who's in on every spot (§5). The attention feed does the same.
- **Slots** (ADR 0020): `S, OH1, MB1, OPP, OH2, L`. The one middle keeps `MB1`; the second middle's spot becomes the **libero**, who rotates with everyone. No libero box, no FLEX. With no libero in, anyone can take the spot (the checks say they don't list libero).
- **Rotation**: everyone moves one zone clockwise each rotation. The middle and the libero stand opposite, so one is always in the front row; when the rotation would take the middle to the back row, they **trade places**: the middle stays at the net and the libero never plays front row. Six rotations.
- **Checks**: a single-middle lineup where the house rule is off gets a `system_not_allowed` warning. Formats without the system get `system_unsupported`. Switching a lineup to typewriter benches whoever is in `MB2`; the libero keeps the `L` key in both systems (`switchLineupSystem`).

| Rotation | Z1 (serves) | Z2     | Z3     | Z4     | Z5  | Z6  |
| -------- | ----------- | ------ | ------ | ------ | --- | --- |
| 1        | S           | OH1    | **MB** | OPP    | OH2 | L   |
| 2        | OH1         | **MB** | OPP    | OH2    | L   | S   |
| 3        | L           | OPP    | OH2    | **MB** | S   | OH1 |
| 4        | OPP         | OH2    | **MB** | S      | OH1 | L   |

In rotation 3 the plain rotation would put the middle right back (zone 1) and the libero left front (zone 4); they trade.

## 6. Screens (IA)

```
/                       Home: Next up (your first game, running it or playing it), needs-attention, then the next 10 days in one line each
/events                 The schedule: series, every game by week with Share for the next 10 days, filter by kind, past games, + New
/events/[id]            Event: header · Who's coming (count, coverage chips, what's short; subs folded; the list folded once the lineup is full) · Lineups · Money · Share
/events/[id]/lineups    Opens the ★ plan (or the first), or offers to start one
/events/[id]/lineups/[l] Lineup builder (starting rotation, order, court, options, checks)
/events/new, /events/[id]/edit, /series/new   Forms (essentials first, the rest in More options)
/series                 Redirects to /events, which lists series too
/series/[id]            Series: next games (rest folded), roster (folded), share, settings, season charges
/people                 Roster pool: positions, balance (attendance % later)
/people/[id]            Person: positions, games and money; "Edit details" folded; one "Private link" card (link and account); "More options": merge a duplicate in
/money                  Outstanding balances across everything (who owes, drafts, open, settled)
/events/[id]/money      Event money: collected, charges with shares, mark paid, change the split, who-owes text
/series/[id]/money      Series charges (season fee over the roster)
/settings               A short list of rows, each with a one-line summary, opening:
/settings/crew          Name, emoji, colour, time zone
/settings/captains      Captains, co-captain invites, handing over, leaving
/settings/venues        Add and edit venues
/settings/links         The crew RSVP link, notifications to players
/settings/account       Notifications to you, this device's push switch, password, sign out
/settings/advanced      Agents, people you've played with, invites waiting
/settings/agents        Connected agents and tokens, with scopes and Disconnect (from Advanced)
/settings/help          Help: how the app works, one folded topic each (keep in step with this doc)
/activity               Every change with Undo (a Settings row, and Home's "new changes" banner)
/sign-in, /sign-up, /forgot-password, /reset-password   Captain accounts (Better Auth)
/connect[/crew]         Agent OAuth: pick a crew, approve scopes
/mcp                    MCP endpoint for agents (not a page)
/p/[token]              Player view (mobile): my events, RSVP, what I owe
/p/[token]/account      Keep this player link on an account (optional)
/r/[slug]/[token]       Shared RSVP link for one event, a series or the crew: pick or add your name, then answer (also /r/[token])
/r/[token]/e/[id]/game.ics, /p/[token]/e/[id]/game.ics, /me/[person]/e/[id]/game.ics   One game's calendar file
/p/[token]/calendar.ics The player link's old calendar URL, kept for existing subscriptions (new ones use /cal)
/api/push               Scheduled push run (CRON_SECRET; every 15 minutes, ADR 0016)
/api/maintenance        Daily housekeeping (CRON_SECRET; Vercel Cron, or `npm run db:prune`)
/api/health             Deploy health check ({"ok":true})
/start                  Where the installed app opens: captain Home, a player's My games, or the link it came from
/offline                What the service worker shows when a page can't load
/me                     My games: one timeline across the account's crews, invites from captains on top
/me/profile             The account's profile: name, positions, payment handle, happy to sub, findable, hidden people
/join/[token]           Co-captain invite: sign in or up, then join
/welcome                Start a crew, or look around a sample crew first (ADR 0019)
/cal/[token]/games.ics  Read-only calendar feed for one person (a player link) or an account (every crew, from /me)
```

**Home runs the week, Events is the schedule** (design canvas "Home and Events streamlining", option A with "Next up is whatever's next"). Home's **Next up** is the first game still to come for this account in either role: this crew's (the full card, with Share) or one it plays in another crew (the player card from My games, answered in place). A game under way says **On now**. Needs attention follows with its top three, the rest under "See all". **Then** lists every other game in the next 10 days in time order, one line each: this crew's say how the court looks (Covered, "S short", or how many are in); another crew's say "You play" and your answer, and open My games. So a game you play tonight never sits under one your crew plays on Tuesday. Home has no kind filter and no + New: those, the series and Share on every card are on Events. "Full schedule" and "My games" close the list.

Navigation: a bottom tab bar on mobile (Home, Events, People, Money, Settings), and a left rail on desktop. A record from another crew is a 404, never a 403. **Design for phone first.** Organizers use it courtside.

**New and edit event** ([complexity review](reviews/2026-12-09-complexity-review.md) §2) ask only the essentials: series (or one-off), title, kind, format with the middle typewriting checkbox under it, date, start time and venue. Picking a series fills in its kind, format and venue (a one-off starts as Pickup; format is always asked). The venue picker has "+ New venue…", which adds one inline (name, address) and picks it. Length, court, opponent, capacity, RSVP close, notes, chat and album links, cover and "Keep off the crew link" wait in a collapsed **More options**, which says in one muted line what's set inside ("Court 2 · cap 12 · GroupMe"). The new-series form and the series settings fold keep their chat, album, cover and crew-link options there too; single middle stays visible.

Settings works like a phone's: rows that open sub-pages, each sub-page with a back link to Settings, and the Settings tab stays active on them. A card explains itself in one line; anything longer goes in a "How this works" fold (complexity review 2026-12-09 §5.4).

### 6.1 Look and voice ([ADR 0015](decisions/0015-crew-look.md))

"Courtside": Space Grotesk headings, Inter body, a warm off-white ground, white cards with 16px corners, ink primary buttons. Touch targets ≥ 44px. **Status = text + colour, blue/orange, never red/green**: blue is in/covered, orange is short/owes, and they differ in lightness too.

A little personality, warm but never in the way:

- **Crew emoji and crew colour.** One emoji (default 🏐) and one of four light shades: Sand (default), Sky, Clay, Chalk. The colour is **decorative only**: header bands, emoji tiles, link preview cards. Never buttons, chips, links or anything that shows status.
- **Covers.** An event shows a cover emoji: its own, else its series', else the crew's.
- **Links are where it shows** (`/p`, `/r`): a header band in the crew colour with the crew's emoji and name, the event's cover big on an event link, a cover tile on each game, a spots meter when there's a cap (blue = taken, with the count in words). "Add to Home Screen" anywhere installs the one ocaptain app, which opens a captain's Home, a player's My games, or (with no account) the link it was installed from ([ADR 0016](decisions/0016-web-push.md)).
- **The app stays light**: only Home's header takes the crew colour, with the emoji by the crew name. Captain cards and pages show no covers.
- **Voice**: short and warm, never guilt. After answering: "See you there.", "Noted. Change it once you know.", "Thanks for saying." No "sorry you can't make it", no sad faces, no streaks or attendance shaming.

Less-used fields start in a collapsed **More options**, never as another always-visible field; a card or field group explains itself in one line. Forms that edit or create a record keep **unsaved edits** for the browser tab (sessionStorage): switch tabs, reload, or have the phone drop the page, and they're back when the form opens again, with a note. **Cancel** drops them on purpose; saving clears them. Only the changed fields are kept, each with what it held before, so a field someone else saved in the meantime keeps their value and the form says so. Home's crew picker switches on selection (no button).

## 7. Architecture

- **Next.js (App Router) + TypeScript**, server components by default.
- **One command layer (`src/core/commands`)** for every read and write: typed (Zod in, typed out), crew-scoped, audited. **Server actions (UI) and MCP tools (agents) are thin adapters over it.** Nothing mutates data outside a command. See §11.
- **Drizzle ORM on libSQL everywhere**: a local file in dev, in-memory in tests, Turso hosted ([ADR 0002](decisions/0002-libsql-everywhere.md)). Timestamps are stored as UTC ms, and money as integer cents.
- **Validation**: Zod schemas shared by forms and actions.
- **Auth**: Better Auth (email/password to start), organizer-only. Player links are a separate signed-token path with no session.
- **Styling**: Tailwind CSS. Small in-house component set, no heavy UI kit.
- **Testing**: Vitest for domain logic (splits, coverage, lineup validation, recurrence) and for commands against an in-memory database, and Playwright end-to-end tests (`e2e/`) for core flows, which CI runs before every deploy.
- **Domain logic lives in `src/domain/`** as pure functions with no DB or React. That's where the volleyball and money rules live, and it's heavily tested.
- **Multi-tenancy**: every query is scoped by `crew_id` through a single data-access layer, never ad hoc.

## 8. Non-goals (for now)

- In-app chat, email or SMS (link out instead). **ocaptain never sends chat messages itself**: it drafts them, and the user (or their agent, through its own chat or email connectors, with the user's approval) sends them.
- **One exception, approved by the owner (2026-12-05): opt-in push notifications to a player's own device** ([ADR 0016](decisions/0016-web-push.md)). A player turns them on, per device, on their player link or at /me; organizers choose which kinds their crew sends (game reminders a day before, "you moved up" from the waitlist, "RSVPs close soon"). Nothing goes to anyone who didn't turn it on, and the group chat still gets drafts only. Since 2026-12-08 captains can turn them on too, for their own devices: an urgent "Needs attention" item, a spot opening on a full game, a new name on a shared link (each switchable in Settings).
- Real payments (we track, Venmo moves the money).
- Stats, scorekeeping, standings.
- Native apps (a responsive web app, installable as a PWA).

## 9. Open questions

1. ~~Should waitlist auto-promote when someone drops?~~ Yes, while RSVPs are open ([ADR 0022](decisions/0022-waitlist-auto-promote.md), 2026-12-09). After they close, Needs attention says when a spot opens and the captain moves people by hand.
2. ~~Should player links let players set position availability per event?~~ Yes, as the optional note on their RSVP (M4).
3. ~~Calendar export (.ics per player link)?~~ Shipped in M4.

## 10. Milestones

- **M0** ✅ Scaffold, CI, schema, seed data, domain logic + tests.
- **M1** ✅ Command layer + activity log, auth ([ADR 0006](decisions/0006-auth-better-auth.md)), People, Series, Events, organizer RSVPs, Home with coverage.
- **M1.5** ✅ MCP server (`/mcp`) over the M1 commands, OAuth for agents, `get_attention`, Agents settings page. _Agents can run the crew from here on._
- **M2** ✅ Lineups (builder, options, warnings, suggestions). Series lineup templates followed after M6.
- **M3** ✅ Charges & paid tracking, Money page, copy-to-chat ([ADR 0003](decisions/0003-money-shares.md) addendum: re-split policy).
- **M4** ✅ Player links (optional self-RSVP, waitlist, calendar), crew and series settings, RSVP mode and deadline on events ([ADR 0008](decisions/0008-player-links.md)).
- **M5** ✅ Deploy: start-up env checks, migrations as a deploy step, rate limits, password reset and change, security headers, daily housekeeping, installable PWA with an offline page ([ADR 0009](decisions/0009-hosting-and-hardening.md), [DEPLOY.md](DEPLOY.md)). CI deploys from GitHub ([ADR 0010](decisions/0010-deploy-from-ci.md)). Live since 2026-12-03.
- **M6** ✅ Captains on their own list (`add_me`), co-captains by invite link, optional player accounts (`/me`) ([ADR 0011](decisions/0011-captains-and-player-accounts.md)). Then: ownership transfer, read-only calendar feeds, edit conflicts on people and series, series lineup templates, unpaid season fees in Needs attention, and Playwright end-to-end tests gating deploys.
- Each milestone ships its commands to **both** the UI and MCP (parity test, §11.7).

## 11. Agent interface: run ocaptain from Claude Duet (or any MCP client)

Goal: an agent can do **everything an organizer can**, safely, without a human driving the UI. The motivating client is **Claude Duet**, which acts through apps connected to a Claude account, checks them every few hours, sends a morning brief, and asks for approval before sending, paying, signing or deleting. The design is plain MCP, so Claude Code, Claude Desktop and claude.ai custom connectors work the same way. See [ADR 0005](decisions/0005-agent-interface-mcp.md).

### 11.1 Principles

1. **Parity by construction.** Every UI action is a command, and every command is an MCP tool. No "agent-only" or "UI-only" behaviour. A UI form may offer fewer choices than its tool to stay simple (an event cost always splits over who's in, §3), but never a behaviour the tool lacks.
2. **Same rules for everyone.** Agents hit the same validation, crew scoping, privacy rules and domain checks as the UI. They are not a privileged backdoor.
3. **Preview, then commit** for anything consequential, so the agent can show the user exactly what will happen (Duet's approval moment) before it happens.
4. **Everything is attributable and undoable** where it can be: the activity log records the actor ("Maya via Claude").
5. **Outputs are for reading by a model**: human-readable summaries and stable ids, with no UI-only formatting. Errors say what to do next. Each error has a `code`, a `message` written for people (the UI shows it as is, and the agent can relay it), and an optional `hint` for the agent that names the tool to call next.
6. **ocaptain never sends messages or moves money.** It drafts text and records payments. Sending happens through the agent's own connectors, under the agent's own approval flow. The only exception is opt-in push to players' and captains' own devices (§8, [ADR 0016](decisions/0016-web-push.md)).

### 11.2 Transport & auth

- **Remote MCP server** at `/mcp` (Streamable HTTP, stateless) in the same Next.js app, using `@modelcontextprotocol/server` v2 ([ADR 0007](decisions/0007-mcp-server.md)).
- **OAuth 2.1 per MCP authorization spec** (Better Auth's MCP plugin, [ADR 0006](decisions/0006-auth-better-auth.md)). Clients register themselves. The organizer signs in, picks **one crew** (`/connect/crew`, skipped when they only have one), then approves **scopes** (`/connect`):
  - `read`: events, people (no contact details), lineups, money summaries, attention, activity
  - `rsvp`: set RSVPs and notes
  - `lineup`: create and edit lineups
  - `schedule`: create and edit events, series, venues and people (cancel is consequential)
  - `money`: charges, finalise, mark paid (consequential)
  - `admin`: player links, people contact details, crew settings
  - `community`: people you've played with, across crews (ADR 0017)
- Default grant for a new agent: `read rsvp lineup schedule`. Money, admin and community are opt-in (unticked on the consent screen). `read` is always included.
- **Settings → Advanced → Agents** (`/settings/agents`) lists connected agents for the current crew, with Disconnect, and **personal access tokens** (`ocp_…`, same scopes, shown once) for clients set up with a header, like Claude Code (`claude mcp add --transport http ocaptain <url> --header "Authorization: Bearer <token>"`).
- **Revoking takes effect on the agent's next call.** `/mcp` re-checks the grant (consent or token, plus crew membership) on every request instead of waiting for the token to expire. Activity reads "Maya via <agent name>".
- **Browser fallback**: Duet can also drive the web UI in its own browser. We keep that viable: semantic HTML (real buttons and labels), stable URLs per object, no drag-only interactions (tap-to-place lineups), no CAPTCHA on organizer flows.

### 11.3 Tools (v1)

Names are verbs and inputs take ids or unambiguous names (`person: "Diego"` is resolved, or ambiguity is returned with candidates). Tool names are snake_case, and input fields are camelCase (`eventId`, `expectedVersion`, `confirmToken`), the same objects the UI's server actions pass.

**Shipped in M1** (`src/core/commands`, each with a scope and annotations):

- Read: `get_attention`, `list_events`, `get_event`, `list_people`, `get_person`, `list_series`, `get_series`, `list_venues`, `list_activity`, `draft_chat_update`.
- Write: `set_rsvps` (scope `rsvp`); `create_event`, `update_event`, `create_series`, `set_series_roster`, `create_person`, `update_person`, `archive_person` and `create_venue` (scope `schedule`); `undo` (needs the original action's scope).
- Consequential: `cancel_event` (`schedule`).

**Added in M2** (scope `lineup` for writes): `get_lineup` and `suggest_lineup` (read); `upsert_lineup` (create or patch: `slots` maps spot keys to a person or null, `replaceSlots` for the whole court, `system`, `makePrimary`, `expectedVersion`), `set_primary_lineup`, and `delete_lineup` (all undoable). `get_event` lists each lineup with its checks.

**Added in M3** (scope `money` for writes): `get_money_summary`, `get_charge`, `list_charges` and `draft_who_owes` (read); `add_charge`, `update_charge` and `delete_charge` (drafts; delete also works on finals nobody has paid toward); `finalize_charge`, `resplit_charge`, `mark_paid` and `unmark_paid` (consequential: preview, then confirm). All writes are undoable. Amounts are integer cents. `draft_chat_update` now adds a cost line ("Est. $16 each (court rental), Venmo @…").

**Added in M4**: `get_crew` and `get_player_view` (read); `update_crew` (`admin`: name); `update_series` (`schedule`: name, chat link, single-middle rule; the RSVP mode both had is gone since ADR 0018); `get_player_link` (read, needs `admin`), `issue_player_link` (create or rotate) and `revoke_player_link` (consequential, `admin`). `set_my_rsvp` exists for player links only and is not an agent tool: agents use `set_rsvps` ([ADR 0008](decisions/0008-player-links.md)).

**Added in M6** ([ADR 0011](decisions/0011-captains-and-player-accounts.md)): `add_me` (`schedule`: put the organizer the agent acts for on the people list, or mark an existing person as them); `unlink_account` (`admin`); `invite_co_captain` (consequential, `admin`: returns a one-time `/join/` link once, never logged) and `revoke_co_captain_invite` (`admin`); `remove_co_captain` (consequential, `admin`: only the owner removes others, anyone can leave). `get_crew` now gives organizer ids, open invites (admin) and `you` (your role and person). People show `hasAccount` and `isYou`, never which account. Then: `transfer_ownership` (consequential, `admin`, owner only); `save_lineup_template`, `apply_lineup_template` and `delete_lineup_template` (`lineup`; `get_series` lists `lineupTemplates`); `expectedVersion` on `update_person` and `update_series`. `set_my_calendar_feed` is player-only (a link or an account), like `set_my_rsvp`. `get_attention` items for season fees have `eventId: null` and a `seriesId`.

**Shared RSVP links** ([ADR 0013](decisions/0013-shared-rsvp-links.md)): `get_rsvp_link` (read, needs `admin`), `issue_rsvp_link` (create or replace) and `revoke_rsvp_link` (consequential, `admin`), for an `eventId` or a `seriesId`; `get_rsvp_link_view` (read: what the link shows, optionally as one `person`). `draft_chat_update` ends with the link when the caller has `admin`. `answer_by_link` and `join_by_link` run only on the link and are not agent tools.

**Links always on, no RSVP mode** ([ADR 0018](decisions/0018-links-always-on.md)): `get_rsvp_link` always returns a URL (null only for an archived series), with a readable slug, and makes the nonce the first time it's asked for. `issue_rsvp_link` replaces; `revoke_rsvp_link` is deprecated and replaces too. `draft_chat_update` ends with the event's own link and takes `details` (false: one short line and the link). The `rsvpMode` fields are gone from inputs and outputs (2026-12-09); an agent that still passes one has it dropped, not refused. `repeat_event`'s `rsvpLink` is ignored. The event page has one **Share** card: the link, "Include game details", "Name who hasn't answered", Copy / Share / Open GroupMe, and Replace link under More. The series page and Settings have the same card, link only.

**Added after M6**: `update_venue` (`schedule`: rename, address, map link, court notes; undoable; `expectedVersion` from `list_venues`, which now returns each venue's `version`). Every event at the venue shows the change. Venues are edited under Settings → Venues.
Then `archive_series` (`schedule`: `archived` defaults to true, false restores; idempotent, undoable, `expectedVersion` from `get_series`). An archived series leaves `list_series` (unless `includeArchived`) and its shared RSVP link stops resolving; its events, RSVPs, lineups and charges stay, and its upcoming events are not cancelled (cancel those with `cancel_event`). The series page has Archive series / Restore series at the bottom; Events lists archived series under "Archived". Undo of `create_series` refuses once the series has been used, and suggests archiving.

**Changed after the 2026-12-05 security and UX reviews** ([security](reviews/2026-12-05-security-review.md), [UX](reviews/2026-12-05-ux-ui-review.md)):

- `remove_co_captain` takes `cancelInvites` (default true): the preview says how many unused invites the person made, and the UI asks. Removal always drops their OAuth agent connections for the crew, as well as their tokens.
- `issue_player_link` and `revoke_player_link` take `unlinkAccount`. Replacing or turning off a link also stops the calendar feed made from it. Player and RSVP link changes can't be undone: making a link again is one tap. Replacing keeps the preview. (Shared RSVP links need no first tap since ADR 0018.)
- `update_crew` takes `timezone`. Events keep their moment in time, so local times shift.
- `get_person` adds `recentGames` (the last 60 days and the next 14, with the answer) and `owes`. Coverage positions list `flex` names. Charge shares are ordered by name, so a row doesn't move when it's marked paid, and carry `markedBy`.
- Activity has its own page, `/activity`; Settings has an Activity row (when the last change was) that opens it. Home shows "N new changes since you last looked" only when others (co-captains, agents, player and RSVP links, or your other devices) changed something since this device last opened Home or Activity. A cookie per device keeps the newest entry seen and this device's own writes (`src/lib/seen-cookie.ts`); it's UI state, not crew data, so it has no command. On desktop the tab bar becomes a left rail.

**Crew look** ([ADR 0015](decisions/0015-crew-look.md)): `update_crew` takes `emoji` and `color` (sand, sky, clay, chalk); `create_series`, `update_series`, `create_event` and `update_event` take `coverEmoji` (one emoji; null or "" inherits). Events carry a resolved `cover`, and player and RSVP link views a `look`.

**Added after the 2026-12-05 [ideation review](reviews/2026-12-05-ideation-review.md)** (its Resolutions list each idea):

- `draft_chat_update` takes `nudge` (default true: "No answer yet: …" and "Let us know by …") and returns `rsvpUrl`; the event page's Share card has a box for the names. Share sheets get the RSVP link as the link, so chats show its preview.
- `draft_who_owes` returns `payUrl` (Venmo). `get_player_view` events carry `needs`, `spotsLeft` and `waitlistPlace`; money lines carry `payUrl` and `claimedAt`; the view carries `pushKinds` (so does `get_rsvp_link_view`). `get_money_summary` lists `claims`; charge shares carry `claimedAt`.
- `get_rsvp_link`, `issue_rsvp_link`, `revoke_rsvp_link` and `get_rsvp_link_view` take `crew: true` ([ADR 0014](decisions/0014-crew-rsvp-link.md)). `create_event`, `update_event`, `create_series` and `update_series` take `hideFromCrewLink` and an album link (`albumUrl`, `albumLabel`). `get_rsvp_link_view` people carry `recent`.
- `repeat_event` (`schedule`; its `rsvpLink` needs `admin`): run a one-off game back. `draft_recap` (read): the after-game message. `claim_paid` is player-only, not an agent tool, like `set_my_rsvp`.
- `update_crew` takes `pushKinds` and `get_crew` returns `push` ([ADR 0016](decisions/0016-web-push.md)). Subscribing a device isn't a command (it's about a browser, like claiming a link).

**Added with waitlist auto-promote** ([ADR 0022](decisions/0022-waitlist-auto-promote.md)): `set_rsvps` moves the first waitlisted person up when someone in drops on a full event while RSVPs are open, in the same write; they appear in `changes` with `promoted: true` and undo puts them back. `update_event` does the same when the capacity goes up or is cleared (the summary names them). `get_event` RSVPs carry `waitlistPlace` and list the waitlist in line order.

**Added with community across crews** ([ADR 0017](decisions/0017-player-profiles-and-played-with.md)):

- A new opt-in scope, `community` ("People you've played with"), unticked by default for agents: it reads beyond the grant's crew. Organizers in the UI have it.
- `suggest_people` (read; also checks `community`): people the organizer played with who are findable and not in this crew, with a plain reason and any open invite, plus `fromYourCrews` (people in other crews they organize). With `eventId`: only people happy to sub who'd fill what the game is short of.
- `invite_player` (write, `community` plus `schedule`; not consequential, owner's call; undo takes it back while unanswered; `personId` names an unlinked person already on the list, from `suggest_people` `onList` / `unlinked`, whom joining links instead of adding someone new) and `revoke_player_invite` (`schedule`). `create_person` takes `copyFrom` (needs `community`): name and positions only. `get_person` returns `profile` (positions, happy to sub) for linked people. `update_crew` takes `playedWithSuggestions`; `get_crew` returns it and `playerInvites`.
- Account-level, not commands (like claiming a link): saving a profile, answering an invite, hiding someone, the account calendar feed and account push (`src/core/community.ts`, `src/core/push.ts`).

**Merging people** ([ADR 0023](decisions/0023-merge-people.md)): `merge_people { keep, duplicate }` (consequential, `admin`, plus `money` when shares or collected charges move; not undoable). The preview's `lines` say what moves; `undoable` is false. Refused (`rejected`) for two accounts (hint: `unlink_account`) or a charge with one paid and one unpaid share of theirs (hint: `resplit_charge` without the unpaid one).

- People writes need `schedule`. Setting contact details (phone, payment handle, its visibility, notes) or `lineupCategory` also needs `admin`.

**Added with removing people from an event** ([ADR 0024](decisions/0024-remove-from-event.md)): `remove_rsvps` (`rsvp`, idempotent, undoable; `people` or `unanswered: true`) deletes their RSVP rows, moving the waitlist up if someone in came off. Series regulars with no answer can't be removed per game: naming one is `rejected`, `unanswered` skips them and lists them in `keptRegulars`. `get_event` RSVPs carry `fromRoster`.

**Added with dismissable reminders** ([ADR 0021](decisions/0021-dismissable-reminders.md)): `dismiss_attention_item` (`schedule`, idempotent, undoable; `kind` is `game_soon`, plus `eventId`) takes the reminder off `get_attention` for the whole crew. `get_attention` items carry `dismissable`.

The table below is the full v1 set, including what M2–M4 add.

| Tool                                                                                                                     | Kind              | Notes                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------ | ----------------- | ------------------------------------------------------------------------------------------------------------------- |
| `get_attention`                                                                                                          | read              | The brief: what needs action across the crew (§11.5). Built for a poll every few hours.                             |
| `list_events` / `get_event`                                                                                              | read              | `get_event` returns RSVPs, coverage, lineups and their checks, charge summary, chat link, and the `version`.        |
| `list_people` / `get_person`                                                                                             | read              | No phone or payment handles without `admin`.                                                                        |
| `get_money_summary`                                                                                                      | read              | Outstanding by person and by charge.                                                                                |
| `list_activity`                                                                                                          | read              | `since` cursor, so a polling agent reads only what changed.                                                         |
| `set_rsvps`                                                                                                              | write, idempotent | Batch: `[{person, status, note}]`. The main "copy from the group chat" flow.                                        |
| `remove_rsvps`                                                                                                           | write, idempotent | `people` or `unanswered: true`. Takes people off one event.                                                         |
| `create_event`, `update_event`                                                                                           | write             | `create_series` takes a recurrence (`weeklyDates`).                                                                 |
| `get_lineup`, `upsert_lineup`, `set_primary_lineup`, `delete_lineup`                                                     | read / write      | Return `checkLineup` warnings in plain words. Upsert and set-primary are idempotent.                                |
| `suggest_lineup`                                                                                                         | read              | Fills a lineup from who's in (system-aware: standard or typewriter). Doesn't save.                                  |
| `draft_chat_update`                                                                                                      | read              | Returns paste-ready text **plus the event's chat link and label**, so the agent can send it with its own connector. |
| `add_charge`                                                                                                             | write             | Draft only. Estimates computed live.                                                                                |
| `cancel_event`, `finalize_charge`, `resplit_charge`, `mark_paid`/`unmark_paid`, `issue_player_link`/`revoke_player_link` | **consequential** | Preview → confirm (§11.4).                                                                                          |
| `undo`                                                                                                                   | write             | Reverses an activity entry where supported.                                                                         |

MCP **tool annotations** are set on every tool (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint: false`) so clients can decide what needs approval. The server sends **instructions** (how ocaptain works, and the preview → confirm rule) and a **prompt**, `weekly_plan` ("check attention, fix RSVPs, draft the chat updates, change nothing until I say"). **Resources** (`ocaptain://crew/{id}/week`, `ocaptain://event/{id}`) for clients that prefer them are planned, but not served yet: tools cover the same reads.

### 11.4 Preview → confirm (consequential actions)

1. The agent calls the tool **without** a `confirmToken`, which always previews. ocaptain returns **exactly what would change** (e.g. the five shares with amounts, the collector auto-settle) plus a **`confirmToken`** and its `expiresAt`.
2. The agent shows that to the user. In Duet this is its approval card.
3. The agent calls again with the same input plus `confirmToken`. The token is HMAC-signed and bound to the **tool, the exact params, the actor, and the target's `version`**, and expires after 10 minutes. Any change in between (someone else edited, params differ) makes the token invalid, and the agent must preview again.

- If the client supports MCP **elicitation**, the server may ask the user directly instead, using the same preview text.
- Writes accept `expectedVersion` (optimistic concurrency) and an `idempotencyKey` (safe retries: the same key, input and actor get the same result, with no double write; a reused key with different input is rejected).
- The UI uses the same two steps: Cancel shows the preview, and Confirm posts the token with the previewed fields echoed back.

### 11.5 Attention feed (what Duet surfaces proactively)

`get_attention` returns items sorted by urgency, each with a human sentence, the event, and the tools that resolve it. Titles and details are plain words people and agents read as-is, and never contradict each other: "Week 4 vs Net Results: short a middle", then "7 are in, but only Sam plays middle first (Diego is needed elsewhere)." (a full court can still be short when the one who could cover is needed at another spot).

| Kind              | When                                                                                                                                                                   | Suggested tools                                                 |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `short_positions` | Event in the next 10 days is short (coverage, system-aware): within 3 days on who's in, otherwise only if still short when everyone who hasn't answered comes          | `get_event`, `set_rsvps`, `suggest_lineup`, `draft_chat_update` |
| `rsvp_deadline`   | Deadline within 48h and people haven't answered                                                                                                                        | `draft_chat_update`, `set_rsvps`                                |
| `no_lineup`       | Positional event within 3 days has no lineup                                                                                                                           | `suggest_lineup`, `upsert_lineup`                               |
| `unpaid`          | Finalised charge with unpaid shares, event within 7 days or past (never `high` for a game: past games don't crowd out what's ahead)                                    | `get_money_summary`, `draft_chat_update`                        |
| `game_soon`       | Within a day, and nobody left to chase (every event has a shared RSVP link to post, ADR 0018)                                                                          | `draft_chat_update`                                             |
| `maybes_pending`  | Maybes or people who haven't answered within 48h of the start or deadline (named); not when `rsvp_deadline` already covers it                                          | `draft_chat_update`, `set_rsvps`                                |
| `waitlist_spot`   | A spot under the capacity with someone on the waitlist (names who's next). While RSVPs are open the waitlist fills spots itself (ADR 0022), so mostly after they close | `set_rsvps`, `draft_chat_update`                                |
| `payment_claimed` | A player said "I sent it" on an unpaid share                                                                                                                           | `get_charge`, `mark_paid`                                       |

The feed looks ahead (2026-12-09): from a game that's over, only money still owed (`unpaid`, `payment_claimed`) stays. The recap and locking a draft charge are on the event page, not here. Severity is `high` when it affects an event within 48h, or a season fee unpaid for two weeks. Home's card always starts collapsed; its heading counts the items and the urgent ones. The reminder kinds (ideation review M5) are how ocaptain says when a message is due; the agent or the organizer sends the draft. The same feed powers the Home "Needs attention" card, so agent and UI agree on what matters.

The low-severity reminder, `game_soon`, can be dismissed (`dismiss_attention_item`, ADR 0021): **for the whole crew**, since one captain or agent posting the message is enough. A dismissal is keyed by kind and event, so the next game's reminder still shows, and holds while the event keeps its start time (moving the game brings it back). Undo is in Activity. Everything else stays until it's resolved: problems (short, unpaid, no lineup) and chases that can turn urgent (`maybes_pending`, `waitlist_spot`, `rsvp_deadline`). Home shows **Dismiss** (44px) beside it. Captains' pushes never included reminders, so they're unaffected. `/api/maintenance` prunes dismissals a month after their game.

### 11.6 Activity log

Every **write** command records `activity` (reads aren't logged): crew, actor (`user`, `agent` + client name, `player`, `system`), command, input, one-line summary ("Set 4 RSVPs for Thu vs Net Results"), and undo data where reversible. It's shown on `/activity` (with Undo, and "via Claude" for an agent), and Home says when others changed something since you last looked (§11.3). Agents read it through `list_activity` to avoid redoing work.

### 11.7 Guarantees we test

- **Parity test**: the command registry and the MCP tool list are the same set, and every command has annotations and a scope.
- **Scope test**: each tool rejects calls without its scope.
- **Privacy test**: no tool output contains `lineupCategory` per person, or contact details without `admin`.
- **Confirm-token tests**: mismatched params, version, actor or expiry are rejected.
- **Undo test**: every undoable command's sample, undone, leaves the crew as it was (listed exceptions say why); undo data of another shape is refused (ADR 0027).
- **Push test**: every write reports `pushQueued` exactly when it queued something to send (ADR 0027).
- **Integrity**: no row joins two crews, after every command and undo, and in daily housekeeping (ADR 0027).
- **Account commands**: none takes the acting account as input; each limits per account and answers bad input with a failure (ADR 0027).
