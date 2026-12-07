# 0011: Captains on the roster, co-captains by invite link, optional player accounts

- Status: accepted (2026-12-03)
- Decided by: Claude, from the owner's request ("the captain should be able to add themselves easily; support co-captains, and players who want to properly (but optionally) create an account")

## Context

Until now an account meant "organizer", and a player was only a row in `people`. Three gaps followed:

- The captain usually plays too, but had to add themselves as a stranger, and nothing knew that person was them.
- `crew_members` already had `owner | organizer` roles, but there was no way to add a second organizer.
- A player's only way in was their link: lose it, or change phones, and they had to ask for it again.

Constraints: player accounts must stay optional (DESIGN §2, every screen works with links off); ocaptain never sends messages (DESIGN §8); a player never sees more than their link shows (ADR 0008); and adding an organizer hands over the whole crew.

## Decision

**One new link: `people.user_id`** (nullable, unique per crew, `ON DELETE SET NULL`). A person with a `user_id` is "that account, in this crew". Organizers stay in `crew_members`. A user can be an organizer in one crew, a player in another, or both in the same crew (a captain who plays).

**The captain adds themselves** with `add_me` (UI: "Add me" on People and on crew setup, which is ticked by default). It creates a person with the account's name, linked to the account. Or, given an existing person, it marks that person as them; that needs `admin` (2026-12-05 security review), and answers given at `/me` show in Activity as "Jordan (signed in as Robin)", so an organizer can't pass as someone else. One person per account per crew. Undo unlinks, and archives the person if `add_me` created them.

**Co-captains join by invite link.** The UI calls them co-captains; the role stays `organizer`.

- `invite_co_captain` (admin scope, consequential, since it hands over the crew) returns a link once: `/join/<token>`. Only a SHA-256 of the token is stored (`crew_invites`), like agent tokens. It works once and expires in 7 days. The organizer sends it themselves, or their agent does with its own connectors.
- Opening the link: sign in or create an account (both come back to the link), then "Join". Joining is account-level (`acceptInvite` in `core/account.ts`), not a command: the person joining isn't in the crew yet.
- Any organizer can invite and revoke open invites. Only the owner removes other co-captains (`remove_co_captain`, consequential). A co-captain can remove themselves (leave). The owner can't leave or be removed. There's no ownership transfer yet (TECH_DEBT).
- Removing a co-captain revokes their agent tokens for the crew. Their sessions and OAuth grants lose access on the next request anyway, because every entry point checks membership.
- Invite links, not email invites: no email is needed, it matches how player links are shared, and the token is the proof. A forwarded invite lets the wrong person in, so links are single-use and short-lived, and the activity log shows who joined.

**Players can claim their link into an account, optionally.**

- On their player link, a player can choose "Keep this on an account". They sign in or create an account, then confirm. Claiming needs both a valid link and a signed-in account, and sets `people.user_id`. A person can have one account, and an account one person per crew.
- A signed-in player's games are at `/me`, one section per crew. They run as the same player actor and scopes as a link (`read`, `rsvp`, commands marked `forPlayers`), so the account shows exactly what the link does. Nothing more.
- An account with no organizer role lands on `/me`. Organizers who play reach it from Settings.
- The link keeps working after a claim, and turning the link off doesn't touch the account. Archiving the person turns both off.
- Organizers see only that a person "has an account", never its email (privacy, as for `lineupCategory`). An organizer can unlink it (`unlink_account`, admin). A player can unlink their own from `/me`.

**Who acts** is still decided in three places. `session.ts` gains `requirePlayer(personId)`: a signed-in account plus a linked, active person gives a player context. `player.ts` (links) and `mcp-auth.ts` (agents) are unchanged.

## Consequences

- Sign-up is no longer "for organizers"; a new account with no crew sees "Start a crew" and, if they play somewhere, "My games".
- New public paths `/join/<token>` and `/p/<token>/account`: rate-limited per IP and per account, and kept out of Referer headers and search engines like `/p`.
- Agents can invite co-captains only with the `admin` scope and a confirm token, and get the link back once to send.
- No players-only sign-up: an account becomes a player only by claiming a link, or by a captain adding themselves. A "request to join" flow can come later.
- Calendar subscriptions: see the addendum.

## Addendum (2026-12-03): handing over, calendar feeds

**The owner can step down.** `transfer_ownership` (consequential, `admin`, owner only) makes a co-captain the owner and the old owner a co-captain, who can then leave. It's one-sided: the new owner is already trusted with everything but removing co-captains, and only they can hand it back.

**Calendar feeds are their own read-only link.** Calendar apps store a subscribed URL and fetch it for years, and subscribing to a player link put an RSVP-capable credential in them. So each person can make a separate feed URL (`/cal/<token>/games.ics`), from `/me` or their player link:

- Same `nonce.HMAC` scheme as player links (`people.calendar_token` holds the nonce), signed for a different purpose, so neither token works as the other.
- It serves the player view's next 60 days and nothing else (`read` only).
- Reset replaces it; archiving the person turns it off. Organizers and agents never see it, and it's never written to the activity log.
- `set_my_calendar_feed` is player-only, like `set_my_rsvp`.
- The old `/p/<token>/calendar.ics` keeps working for calendars already subscribed to it.
