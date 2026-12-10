# 0024: Accounts from shared links, and the same games however you came in

- Status: **accepted** (2026-12-10), the owner's answers to the [player entry review](../reviews/2026-12-10-player-entry-review.md)
- Decided by: the owner ("private single player links are a higher friction way in, so more common will be the other options"); written up by Claude
- Builds on: ADR 0011 (player accounts), ADR 0013, 0014 and 0018 (shared links, always on), ADR 0017 (invites, `/me`)

## Context

ADR 0011 let a player put their **private** link on an account. Since ADR 0018, every event, series and crew has a shared link for the group chat, and that's how most players come in. Private links stay off until a captain turns one on. So most players had no way to get an account, and `/me` told them to use a link they never got.

The same review found four smaller seams:

- A signed-in player still had to find their name on a shared link.
- A captain who plays in someone else's crew had no way to `/me` or to an invite waiting there.
- `/me` looked 14 days ahead while the crew link looks 30.
- "Join · I'm in" on an invite skipped the RSVP deadline.

## Decision

**A shared link can put a name on an account.** On `/r`, once a name is picked:

- Signed in, and the account isn't anyone in that crew yet: "This is me: keep it on my account" (`claimFromSharedLink` in `src/core/account.ts`, account-level like claiming a private link).
- Not signed in: "Keep your games on an account (optional)" goes to sign-in and comes back to the link.
- "Add me" while signed in keeps a **brand-new** name on the account straight away. An existing name is someone's history, so it waits for the explicit "This is me".

The same rules as a private-link claim apply: one account per person, one person per account in a crew. This includes a captain who isn't on their own list yet: claiming or adding a name on the shared link is how they get there.

**It's an honor system, like the link, so it's easy to undo.** The player takes their account off at My games ("Your crews"), and a captain unlinks it on the person page. Both already existed (ADR 0011). The activity row names the account: "Sam (signed in as Robin)". A private-link claim now does too, so a captain who claimed someone else's link by mistake shows as themselves.

**A signed-in account is who's answering by default.** With no name picked on the device, `/r` opens as the account's own person in that crew ("Answering as Sam · on your account"). A name picked on the device still wins, and "Not Sam?" still switches.

**An archived name comes back instead of being added again.** "Add me" with the name or nickname of an archived person restores that person (the most recently archived, if two match). Their history, links and account come back with them. Captains who turned on "new name" notices hear "Sam is back". Undo archives them again. This applies to every link holder, signed in or not.

**One look-ahead.** The crew link stays at 30 days. A series link shows the whole rest of the series, up to 100 games, instead of 120 days. `/me` and private links start at 30 days, with "Show the next 3 months", then 6 months (`get_player_view days` now defaults to 30, up to 180).

**Captains reach their own games.** Captain Home shows a "My games" link next to "All events" when the account plays anywhere (a banner until 2026-12-10). It shows "Sam invited you to play in … · Open My games" while an invite is open.

**Invites follow the answer rules.** "Join · I'm in" runs `selfRsvpBlock`. When the game's RSVPs are closed it joins without the answer and says why, and the card offers only Join.

## Alternatives

- **Captain approves each claim.** Safer against someone claiming a name that isn't theirs. But it puts a chore on every captain for the common, honest case. The owner preferred an easy undo to an approval step.
- **Claims only from private links (as before).** Safe, but most players never get one.
- **Refuse claims from captains of the crew.** Would stop a captain linking themselves to a player by mistake. It would also block the normal way a captain gets on their own list from a shared link. The activity row naming the account, plus Unlink, covers the mistake.
- **Restore the account's archived person on any "Add me".** It would bring someone back even when they were adding a friend's name. Matching on the name keeps it predictable.

## Consequences

- Someone holding the group-chat link and an account can attach any unclaimed name to their account. They can then see that person's money at `/me`, which the shared link itself never shows. Accepted: it's the same honor system as answering, it shows in Activity with the account's name, and either side can undo it. In TECH_DEBT.
- The TECH_DEBT row "a player account starts from a player link" is gone.
- No new commands or MCP tools: claiming is account-level, as in ADR 0011. `join_by_link` gains `restored`, and `get_player_view` takes `days` up to 180.
