# 0013: Shared RSVP links for an event or a series: pick your name, honor system

- Status: accepted (2026-12-04); extended by [ADR 0014](0014-crew-rsvp-link.md) (a crew link, hiding games from it, and one remembered name per crew instead of the per-link cookie below); amended by [ADR 0018](0018-links-always-on.md) (no RSVP mode, links always on, readable URLs)
- Decided by: the owner (pick your name; people not on the list can add themselves) and Claude (the rest)

## Context

Player links (ADR 0008) are one private URL per person. To collect RSVPs that way, an organizer sends each person their own link, one at a time. In practice the RSVP request goes to the group chat: one message, one link. The owner asked for links that aren't per person, for one event and for a whole series (a league season, weekly open gym).

A shared link doesn't say who is answering, so:

1. How does someone say who they are?
2. What about people who aren't in the crew yet (a friend at pickup)?
3. How is it kept from becoming a second, weaker player link (seeing someone's money, other events)?
4. How does it fit the RSVP mode (event → series → crew), where "organizer" means organizers record RSVPs?

## Decision

**One signed link per event and per series.** `events.rsvp_link_token` and `series.rsvp_link_token` hold a nonce; the URL is `/r/<nonce>.<HMAC>`, the same scheme as player links (`src/core/player-links.ts`) with its own signature purpose per kind (`event-rsvp`, `series-rsvp`). A link can't pass as another kind, as a player link, or as a calendar feed. Organizers copy it again at any time; replacing or turning it off is consequential and admin-only (`issue_rsvp_link`, `revoke_rsvp_link`). Like player links, neither can be undone (2026-12-05): an undo would bring back a link turned off because it leaked, and making a new one is one tap. A cancelled event's link still opens and says it's cancelled. An archived series' link stops working.

**Pick your name. An honor system, on purpose** (owner's choice). The page lists names: the roster plus anyone who answered, or the whole crew when there's no roster (pickup, open gym). Tapping one remembers it on that device in a cookie scoped to the link's path (`/r/<token>`), so it doesn't follow someone to another link. Anyone with the link can answer for anyone listed, and the page says so. The organizer sees every answer in Activity as "Shared RSVP link" and can undo it. Personal player links stay the private option.

**People can add their name** (owner's choice). "Not on the list?" (`join_by_link`) adds a person to the crew and picks them. If an active person already has that name or nickname, it picks that person instead of adding a duplicate (so a crew member who isn't on a series roster can find themselves). It only works while someone can answer on the link. Names that look like links or handles are refused, and it's rate limited per IP (5 an hour) and per link (30 a day). Undo archives the person.

**A link is an actor, not a person.** `src/lib/rsvp-link.ts` builds a `CommandContext` with `actor: {kind: "link", link: {kind, id}}` and `LINK_SCOPES` (read, rsvp). `execute()` refuses a link actor on any command not marked `forLinks`, **including `forPlayers` ones**: picking Jordan's name must not open Jordan's player view (what they owe, their other games). The person is an input to each call, and commands keep to the link's own event or series. Activity rows have `actor_kind = "link"`.

**Commands.**

- `get_rsvp_link` (read, needs `admin`): the URL, or null. `issue_rsvp_link` / `revoke_rsvp_link` (consequential, `admin`).
- `get_rsvp_link_view` (read, `forLinks`, also an agent tool): what the page shows. Organizers pass `eventId` or `seriesId`, and optionally `person`.
- `answer_by_link` and `join_by_link` (write, `forLinks`, link-only, not MCP tools, like `set_my_rsvp`). `answer_by_link` runs the same self-RSVP rules as player links (`src/domain/selfRsvp.ts`) and delegates to `set_rsvps`, so answers are marked as the player's own (`setBy: "player"`) and undo the same way.
- `draft_chat_update` ends with the event's link, or else its series' link, when the caller has `admin`.

**RSVP mode still rules.** People answer only where the mode resolves to "players", until the event starts or its deadline passes; "in" on a full event joins the waitlist. On organizer-mode events the link shows who's in, read-only. The preview when making a link, and the card on the event or series page, say so.

**What a series link shows:** its events from 3 hours ago to 120 days ahead, at most 20, cancelled ones marked.

**Privacy.** Names and counts, like a player link. Never contact details, other people's notes, lineup categories, or what anyone personally owes (`playerEvent(…, { ownShares: false })`; a draft's per-head estimate still shows). `/r/*` gets the same no-referrer, noindex, no-store headers as `/p/*`.

## Consequences

- Anyone holding a shared link can answer for anyone on it, and can add names to the crew. That's the trade-off the owner chose for one-message RSVPs. Remedies: Activity shows every answer and join with Undo, and Replace link takes effect at once.
- A link to a series with a roster lists only the roster and people who answered. Others find themselves by typing their name.
- People added through a link have no positions; organizers fill them in on the person's page.
- There's no per-crew switch to turn off "add your name" yet (TECH_DEBT). Organizers who don't want it can use player links instead, or turn the shared link off.
- A fourth module now decides who is acting and in which crew (`src/lib/rsvp-link.ts`, next to `session.ts`, `mcp-auth.ts` and `player.ts`).
