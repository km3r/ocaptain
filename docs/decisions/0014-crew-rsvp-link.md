# 0014: A crew RSVP link ("our games"), hiding games from it, and one remembered name per crew

- Status: accepted (2026-12-05); amended by [ADR 0018](0018-links-always-on.md) (always on, lists every game not hidden from it)
- Extends: [ADR 0013](0013-shared-rsvp-links.md)
- Decided by: the owner (build the crew link; add a way to keep an event or series off it; remember the pick across a crew's links) and Claude (the rest)
- Source: [ideation review](../reviews/2026-12-05-ideation-review.md) M1 and M2

## Context

ADR 0013 gave each event and each series its own shared link. For a standing group that still means a new link and a new post for every pickup or one-off, and because the picked name was remembered per link (cookie path `/r/<token>`), people picked their name again each week.

A group chat would rather pin one link in its description that always shows what's on. But not every game belongs on it: a captain may run a tryout, a private tournament team, or a league they want to keep to its own link.

## Decision

**A third link kind, `crew`.** `crews.rsvp_link_token` holds the nonce; the URL is `/r/<nonce>.<HMAC>` signed with its own purpose (`crew-rsvp`), so it can't pass as an event, series or player link. Commands take `crew: true` where they took `eventId` or `seriesId`: `get_rsvp_link`, `issue_rsvp_link` (create or replace, consequential; the UI makes a first link in one tap, ADR 0013 addendum), `revoke_rsvp_link`, `get_rsvp_link_view`. The actor is `{kind: "link", link: {kind: "crew", id: crewId}}`. The card lives in Settings.

**What it lists.** Games in the next 30 days (from 3 hours ago, at most 30) whose RSVP mode resolves to "players", that aren't hidden, and that aren't in an archived series. Cancelled ones show as cancelled, as on a series link. Before anyone picks a name it shows all of them, and the names to pick from are the whole crew. Once someone picks a name it shows that person's games, by the player-link rule (ADR 0008): ones they answered, ones in a series they're rostered on, and players-mode games with no roster. `answer_by_link` checks the same rule, so a crew link can't answer a league night for someone who isn't on that league's roster. A crew whose default is "organizers record RSVPs" gets a crew link that lists only events and series set to "players answer"; the card says so.

**Hidden from the crew link.** `events.hide_from_crew_link` and `series.hide_from_crew_link` (booleans, default false). An event is off the crew link if it or its series is hidden. It stays answerable on its own event or series link and on player links, exactly as before. Set through `create_event` / `update_event` and `create_series` / `update_series` (`hideFromCrewLink`, scope `schedule`, undoable like the other fields), the "Keep off the crew link" box on the event and series edit forms, and the same MCP tools. `get_event` shows `hideFromCrewLink: {own, bySeries}`; `get_series` and `list_series` show `hideFromCrewLink`.

**Chat updates.** `draft_chat_update` ends with the event's link, else its series' link, else the crew link when the event is on it (admin only, as before).

**One remembered name per crew** (M2, owner's choice, reversing ADR 0013's per-link cookie). The pick is one cookie for all of `/r` (`ocaptain_rsvp_picks`), holding `crewId → personId` for up to 8 crews, signed with `PLAYER_LINK_SECRET` (purpose `rsvp-picks`) so it can't be edited into another crew's or person's ids. Every link of that crew opens as "Answering as Sam · Not Sam?". It's still a convenience, not a credential: commands re-check that the person is active in the link's crew, and anyone can switch names. The old per-link cookie (`ocaptain_rsvp_as`) is no longer read and expires on its own.

**Previews.** The crew link's chat preview (ideation Q1) reads "Thursday Crew: our games", with the next game and how many are coming up. Counts only, never names.

## Consequences

- The honor system widens from one event or series to every open game of the crew. Remedies are ADR 0013's: Activity shows each answer as "Shared RSVP link" with Undo, and Replace takes effect at once. Hiding keeps sensitive games off it.
- A shared phone answers as the last person picked for that crew, on every link of the crew, until someone taps "Not Sam?". That's the trade-off the owner chose to stop people picking their name every week.
- The crew link and a series link can list the same game; answering on either is the same answer.
- "Add your name" works on the crew link while any listed game is open, with the same rate limits (per IP, and per link: `crew:<id>`).
- `rsvp-link.ts` is unchanged as the place that decides who is acting; it now also resolves crew tokens.
