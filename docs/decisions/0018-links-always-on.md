# 0018: Links always on, no "who answers RSVPs", readable link URLs, one share card

- Status: accepted (2026-12-09)
- Amends: [ADR 0008](0008-player-links.md) (player links answer everywhere), [ADR 0013](0013-shared-rsvp-links.md) and [ADR 0014](0014-crew-rsvp-link.md) (no RSVP mode, no "make" or "turn off", readable URLs)
- Decided by: the owner (retire the mode, links always on, readable names in URLs, one share card with "game details" and "names" options; [complexity review](../reviews/2026-12-09-complexity-review.md) §1 and 3.2) and Claude (the rest)

## Context

A new captain who wanted "a link for the chat" had to learn a setting first. "Who answers RSVPs" (organizer or players) lived on the crew, on each series and on each event, resolved event → series → crew, and the crew default was `organizer`. So the first link a captain made led to _"Organizers record RSVPs for this event now. This switches it to 'Players answer'…"_. Then they met three kinds of link, each with a Make button, a paragraph, and a Turn off. The review found this the biggest thing a captain had to learn (findings 1.1–1.3), and two share cards on the event page saying nearly the same thing (3.2).

The mode protected nothing a captain needs: an organizer can always set anyone's answer, and nobody can answer on a link they never got.

## Decision

**No RSVP mode.** Anyone can answer for themselves on a link, a player link or a shared RSVP link, until the event starts or its RSVP deadline passes. Organizers can still set anyone. In code the rule lost its first case (`selfRsvpBlock` no longer has `organizer_tracks`) and `resolveRsvpMode` is gone.

- **Columns stay** (`crews`, `series`, `events.rsvp_mode`), unread: migrations are backward compatible, so dropping them waits for a later release. The demo seed still stores "organizer" on purpose: tests check it's ignored.
- **Commands keep accepting `rsvpMode`** on `update_crew`, `create_series`, `update_series`, `create_event` and `update_event`, and ignore it, so an agent that passes it doesn't break. Passing only `rsvpMode` is a no-op (no activity). The schema says "Deprecated and ignored", and so do the tool descriptions and the MCP server instructions.
- **Outputs keep the field, neutral**: `get_crew.rsvpMode` and `get_event.rsvpMode` are always `"players"`, `rsvpModeOverride` and `get_series.rsvpMode` always null. Dropping them would have broken the forms other sessions are rewriting in the same batch and agents that read them; they go with the columns. `get_player_view` and `get_rsvp_link_view` events lose `rsvpMode` (only our own player-link UI read it). `get_rsvp_link` loses `playersAnswer`.
- **What a player link shows** follows: answered, rostered, or any game with no roster (before: only "players" games with no roster). The crew link lists every game in the next 30 days not hidden from it.
- "RSVPs close soon" push reminders go to every game with a deadline, not only players-mode ones. `get_attention`'s reminder kinds no longer need "somewhere to post": every event has a link.
- The forms' `rsvpMode` fields are being removed by other sessions; the server actions already ignore the field, so either order merges cleanly.

**Links are always on.** The crew, every series and every event has its shared link without anyone pressing Make. Not sharing it is how you don't use it. An archived series' link stays off, as before.

- **Lazily, not by migration.** A row with no nonce gets one the first time its link is asked for: `ensureRsvpLinkNonce` sets it only where it's still null and re-reads, so two pages asking at once get the same link. Callers: `get_rsvp_link`, `draft_chat_update` and `draft_recap` (with admin), `repeat_event` (which also stores one on the copy), and the installed app's crew start page. No link can be pasted before it exists, so nothing else needs one. We chose this over a backfill migration because the sample-crew session owns this batch's only migration, and over deriving a default nonce from the id because lookup is by nonce.
- `get_rsvp_link` is a read that may write a nonce. It records no activity and bumps no version: making a link that was conceptually there all along isn't an edit. Its `readOnlyHint` stays true.
- **No Turn off.** The UI has **Replace link** under a small "More" fold, for a link that leaked (preview, then confirm; can't be undone, as before). `issue_rsvp_link` replaces. `revoke_rsvp_link` stays as a tool, **deprecated**: it now replaces the link too, which is what anyone turning off a leaked link wanted (the old URL stops at once), rather than leaving a hole that the next read would fill anyway. `repeat_event`'s `rsvpLink` is ignored.
- `draft_chat_update` always ends with **the event's own link** (before: its own, else its series', else the crew's). With every event having one, the most specific link is the right default; the series and crew links are for pinning.

**Readable URLs.** `/r/<slug>/<token>`: `thursday-crew` for the crew, `coed-6s-winter` for a series, `week-4-vs-net-results-dec-10` for an event (title plus its crew-local date, so this week's link doesn't read like last week's). Slugs are lowercase ASCII words, at most 48 characters, accents folded, emoji dropped (`src/domain/linkSlug.ts`). A series whose slug equals the crew's gets `-series`, so the two can't be confused; events always carry a date, so they can't collide with either.

- **The slug is cosmetic.** Lookup is by the token only, so a slug left stale by a rename still works, and links already pasted as `/r/<token>` keep working, as do `/r/<token>/e/<id>/game.ics` files.
- Routes: `src/app/r/[ref]/page.tsx` (`ref` is the token: the old form) and `src/app/r/[ref]/[token]/page.tsx` (`ref` is the slug, ignored), both rendering `src/app/r/LinkPage.tsx`. Next requires one name per dynamic segment level, hence `[ref]`. Each has an `opengraph-image.tsx` over `linkImage.tsx`, so chat previews work in both forms. Link actions refresh `/r/[ref]` as a layout, which covers both.
- Push tap URLs and the seed script still print the short form; it works the same.

**One share card** (`RsvpLinkCard`). On the event page it replaces "Update for the chat" and "RSVP link for the chat": the event's link; **Include game details** (on: the update text; off: one short line and the link, `draft_chat_update` `details: false`); when on, a nested **Name who hasn't answered** (`nudge`); **Copy**, **Share** (the share sheet where there is one) and **Open GroupMe** when there's a chat link. The series page and the crew link (Settings) use the same card, link only. Each card says what it's for in one line, with "How this works" folded below (the honor system, Activity and Undo, the crew link's hiding). Its props are just `get_rsvp_link`'s result, plus the messages and chat link for an event, so it can sit on any page. Home's per-card "Copy update" stays as it was.

## Consequences

- A captain never meets a setting before sharing a link, and nothing in the app is "off" by default.
- **Wider honor system.** Every game, including league nights a captain used to keep "organizer only", is answerable on its links and on rostered players' player links. A tournament team with no roster now shows on everyone's player link. Remedies: organizers can change any answer, Activity shows every link answer with Undo, Replace stops a leaked link at once, and "Keep off the crew link" still keeps a game off the crew link. A roster keeps a series' games to its players on player links and the crew link.
- Crews that had "organizer" stored change behaviour without anyone touching anything: players see In / Maybe / Can't where they saw "the organizer tracks this one". That's the owner's decision; DESIGN §2 says so.
- Reads can write (a nonce, once per row). Harmless, idempotent, and invisible in Activity, but worth knowing when reading `get_rsvp_link`.
- Dead fields linger in outputs and the schema until a later release drops `rsvp_mode` and the `rsvpMode` fields together (TECH_DEBT).
- A URL now carries a game's or series' name. It's in the chat already, next to the link; the token is still the only credential.

## Addendum (2026-12-09): the fields go, the columns follow

With this ADR live in production, the `rsvpMode` fields leave every command input and output (`get_crew`, `get_event`, `get_series`, `update_*`, `create_*`), the MCP instructions, the seed and `src/db/schema.ts`. Command inputs are plain `z.object`s, which drop unknown keys, so an agent that still sends `rsvpMode` gets the same result as before, minus the field in the output. Crew-settings undo data from before this ADR may still hold `rsvpMode`; it's dropped the same way.

The columns are dropped in two releases (ADR 0010, expand then contract). CI migrates production while the previous deployment still serves, and that deployment selects `rsvp_mode` on every crew, series and event read, so dropping it in the same release would break every page for a minute or two (and break `vercel rollback` for good). So:

1. **This release**: `schema.ts` no longer maps the columns. Migration `0020_unmap_rsvp_mode` keeps drizzle's snapshot in step (CI's drift check) but runs `SELECT 1`; the database keeps the columns, and the `NOT NULL DEFAULT 'organizer'` on `crews` fills them on insert.
2. **Next release**, once this one is live: `npm run db:generate -- --custom --name drop_rsvp_mode` and put the three `ALTER TABLE … DROP COLUMN rsvp_mode` statements in it (they're listed in `0020`'s comment; checked against libSQL on 2026-12-09). TECH_DEBT tracks it.
