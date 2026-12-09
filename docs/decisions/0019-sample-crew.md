# 0019: A sample crew to look around in

- Status: accepted (2026-12-09)
- Decided by: the owner (build 6.3, the sample crew, and only that item of §6) and Claude (the rest)
- Source: [complexity review](../reviews/2026-12-09-complexity-review.md) 6.3

## Context

A new captain lands on `/welcome` with one choice: name a crew and start it. Everything they then learn, they learn on their real crew, in front of their real players, and an empty crew shows little of what the app does (no coverage, no lineups, no costs). The demo crew that shows all of it only exists for developers, through `npm run db:seed`. The review's question was whether a captain can learn the app without the owner explaining it; a place to try things without fear is the cheapest teacher we have.

The review offered "read-only or throwaway". Read-only would need every form and button to know about it, and it teaches less: the point is to press the buttons.

## Decision

**A throwaway copy of the demo crew, owned by the account.** `/welcome` offers "Look around a sample crew first", under the Start crew form and styled as the secondary choice. It makes, for this account only, the demo seed's crew: 14 made-up people with positions, the Coed 6s Winter league with a roster and eight weeks around now, a Saturday pickup with a shared RSVP link and a draft court charge, the Snowball Classic tournament with a finalized entry fee, an open gym series, RSVPs, three lineup options, a season fee, and a few Activity lines. The account is its owner, so every captain's action works, and it switches to it like starting a crew does (ADR 0012).

- **Built by the seed.** `seedDemo(db, now, { timezone, sampleUntil })` is the one builder: `npm run db:seed` calls it as before (America/Chicago, not a sample), and `src/core/sample.ts` calls it inside a transaction with the browser's time zone, so the league plays at 7 pm wherever the captain is. Dates are relative to now, so Home always has a week. Nothing else from the seed comes along: **no other accounts** (no Noa, no Dee, no Tuesday coed), no played-with history, no push subscriptions. The few contact-like values are fakes (`example.com` handles, placeholder chat links).
- **Marked by one column.** `crews.sample_until` (UTC ms, nullable): set means a sample, and when it goes. Additive (ADR 0010); the batch's only migration (`0017_sample_crew.sql`).
- **One per account.** Made in a write transaction that first looks for the account's sample, so two quick clicks can't make two; once it has one, `/welcome` says "Open your sample crew" instead.
- **Says so on every page.** `CrewScope` (which every crew page already wraps its content in, and which knows the crew the page shows, even for a record of another crew) adds a slim banner: "This is a sample crew. Try anything; nothing here is real.", with **Start your own crew** (to `/welcome`) and **Delete sample**. Delete asks once, in a fold, so it works without JavaScript. Not in the app layout: the layout doesn't know which crew a page shows (ADR 0012), and the banner belongs to the crew, not to the account.
- **Labelled "(sample)"** wherever this account's crews are listed (`Membership.label`: the switcher, page headers, `/connect/crew`), so it never reads as a second crew of the same name. `Membership.sample` says it's one.
- **Quiet.** A sample starts with every notification kind off, for its players and for its captain, and its games don't count for "people you've played with" (ADR 0016, 0017): "Week 4 is short: 1 MB" on a lock screen would read as real. Settings can turn notifications on, as in any crew, for a captain who wants to see them.
- **Gone after 14 days, or when deleted.** `pruneSamples` in `pruneStale` (daily `/api/maintenance` and `npm run db:prune`) deletes samples past `sample_until`, reported as `sampleCrews`. Deleting removes the crew and everything in it: charges first (a charge share holds on to its person with `restrict`), then the crew, whose cascade takes the rest. Only the owner can delete a sample from the banner, and `deleteSample` refuses a crew that isn't one, so a real crew can never go this way.
- **Account-level, not a command** (like starting or joining a crew, `account.ts`): `startSample`, `deleteSample` and `mySample` in `src/core/sample.ts`, with server actions in `src/app/sample-actions.ts`. Making one counts against the account's `accountWrite` rate limit (30 per 15 minutes), since each is a crew's worth of rows. No new public paths.
- **Starting a real crew leaves the sample alone**: it stays in the switcher, labelled, until it's deleted or expires.
- **Links work.** Its people have player links and its pickup a shared RSVP link, so a captain can open what players see. Nobody real is behind them.
- **Agents can be connected to it.** `/connect/crew` lists it like any crew (labelled "(sample)"); an agent can be tried on made-up data the same way the UI can. Its grants and tokens go with the crew (`/mcp` re-checks membership on every call, and `agent_tokens` cascades).

## Consequences

- Every new captain who tries it writes about 130 rows that live up to two weeks. At our scale that's nothing; the daily prune keeps it bounded.
- Anyone the captain invites as a co-captain of a sample sees the banner too, but only the owner can delete it; the sample's notifications are off for the owner only, so an invited co-captain keeps the defaults.
- A captain who adds themselves to the sample's people ("Playing too?") sees its games at `/me` until the sample goes. That's their choice, and the games are labelled by crew there.
- The sample is the demo crew, so whatever the demo shows the sample shows: a change to the seed changes what new captains see first. The unit test checks its shape (people, charges, local times).
- Agents don't get a tool to make or delete a sample. They're for running a crew; trying the app is something a person does on `/welcome`.
