# 0008: Player links are signed tokens: the DB holds a nonce, the URL adds an HMAC

- Status: accepted (2026-12-03); amended by [ADR 0018](0018-links-always-on.md) (no RSVP mode: answer any of your games until it starts or RSVPs close)
- Decided by: Claude (M4)

## Context

DESIGN §4 asks for optional player links: a URL per person, no login, showing their games and what they owe, and letting them answer for themselves where the RSVP mode is "players". The links must be "long, random, revocable and rotatable", must never show other people's contact details, and every screen must still work with links off. The schema from M0 already had `people.player_token` (unique) and `rsvp_mode` on crew, series and event.

The open questions:

1. What gets stored? Hashing the token (like the agent PATs) means an organizer can't copy a link again later. "Copy Jordan's link" is the main way links get sent, so every copy would have to rotate the link and break the one Jordan already has. Storing the token in plain text means a copy of the database is a set of working links.
2. How does a player act without a session or a crew membership?
3. Which commands can a player run, and are they agent tools?

## Decision

**Token = `<nonce>.<HMAC-SHA256(PLAYER_LINK_SECRET, nonce), first 16 bytes>`** (`src/core/player-links.ts`). `people.player_token` stores only the 128-bit nonce.

- The link is derived, so organizers and agents (`get_player_link`, admin scope) can get it again at any time without rotating it.
- A database copy alone can't produce a working link. Changing `PLAYER_LINK_SECRET` turns off every link at once.
- A bad signature is rejected (constant-time compare) before any database read. Archived people's links stop working until they're restored.
- Rotate is `issue_player_link` on someone who already has a link: a new nonce. Revoke is `revoke_player_link`: a null nonce. Both are consequential and admin-only. Neither can be undone (2026-12-05 security review): an undo would bring back a link turned off because it leaked, and making a new link is one tap. Replacing or turning off a link also clears the calendar feed made from it, and the preview says whether an account claimed the link; the organizer can unlink it in the same confirm (`unlinkAccount`). Claims aren't cut silently, because the claim is usually the real player. Write results and activity rows never contain the URL. Previews and confirm tokens use a hash of the nonce as the version.

**A player is an actor, not a session** (`src/lib/player.ts`). The page and its server action resolve the token on every request and build a `CommandContext` with `actor: {kind: "player", personId}` and scopes `read` + `rsvp` (`PLAYER_SCOPES`). `execute()` refuses a player on any command not marked `forPlayers`, whatever the scopes. So the restriction lives in the command layer, not in the page.

**Two player commands.**

- `get_player_view` (read, `forPlayers`) is the whole page as data. It is also an agent tool: an organizer or agent passes `person` and sees exactly what that person sees. The collector's handle follows `showPaymentHandle` even when the caller has admin. A player only ever gets themselves.
- `set_my_rsvp` (write, `forPlayers`, player-only) answers in / maybe / out for one event. It runs the pure rules in `src/domain/selfRsvp.ts`: the mode resolves event → series → crew; no answers once cancelled, started or past `rsvpDeadline`; "in" on a full event becomes "waitlist". Then it delegates to `set_rsvps` (same write, `setBy: "player"`, same undo). It is **not** an MCP tool: agents act for an organizer and use `set_rsvps`. The registry keeps it in `playerOnlyCommands()`. `getCommand()` still finds it, so organizers can undo a player's answer from Activity.

**Which events a player sees:** any event they've answered, any event in a series they're rostered on, and players-mode events with no roster (pickup, open gym: open to the crew). Cancelled events show only to people who were in or maybe.

**Privacy on the page.** Players see names of who's in and counts. They never see contact details, other people's notes, other people's shares or lineup categories. `/p/*` sends `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex` and `Cache-Control: private, no-store` (next.config.ts), and the page sets the same referrer and robots metadata.

**Calendar.** `/p/<token>/calendar.ics` serves the next 60 days as iCalendar (`src/domain/ics.ts`). It's subscribable, and the same token rules apply.

## Consequences

- A leaked link lets someone see one person's games and answer for them until an organizer replaces it. That's the accepted trade-off for "no login", as DESIGN §4 says. Replace takes effect at once, for the link and the calendar feed made from it. An account that claimed the leaked link keeps `/me` unless the organizer ticks "Also unlink the account".
- Links in URLs end up in browser history and chat apps. That's by design. Rotation is the remedy.
- There's no rate limiting on `/p/*` yet. With a 128-bit nonce and a signature check, guessing isn't practical, but abuse could still cost queries (TECH_DEBT, M5).
- A new env var, `PLAYER_LINK_SECRET`, is required wherever player links are used.
- DESIGN §9 Q2 (per-event availability notes) is answered by the optional note on `set_my_rsvp`. Q3 (calendar export) shipped.
