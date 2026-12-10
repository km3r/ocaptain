# 0017: Player profiles across crews, and "people you've played with" by invite only

- Status: **accepted** (2026-12-06), with the owner's answers below. It revisits the ideation review's "Don't copy: a mutuals graph across crews".
- Owner's answers (review §11): build Parts B, C and D, skip Part A for now; `findable` **on** by default; the profile name follows automatically (a crew nickname still wins); `invite_player` is an ordinary write, no preview; "happy to sub" shows to captains of crews the player is already in; the window is **2 years**.
- Proposed by: Claude, from the owner's request ("player profiles that exist between crews, recommendations to add to crew based on who you have played with in the past")
- Source: [community review](../reviews/2026-12-06-community-review.md) (Parts C and D; Parts A and B need no ADR)

## Context

A person is a row in one crew. The same player in three crews is three rows with three copies of their positions and payment handle, joined only by `people.user_id` when they hold an account (ADR 0011). Captains find subs and new players by memory and other group chats. Nothing helps them ask the people they already play with.

The [ideation review](../reviews/2026-12-05-ideation-review.md) rejected a cross-crew "mutuals" graph because "suggesting people from other crews would leak who plays where", and ADR 0012 keeps crews apart. Any design here has to answer that objection, not work around it.

Constraints: player accounts stay optional (DESIGN §2); ocaptain never sends messages besides opt-in push (DESIGN §8, ADR 0016); no stats, streaks or attendance shaming (§6.1, §8); `lineupCategory` never leaves a crew; agent grants are for one crew; every crew-side action has a command, UI and MCP tool (§11).

## Decision

**1. Profiles are optional, per account, edited only by their owner** (`profiles`, keyed by `user_id`). They hold what a crew would ask anyway: display name, emoji, ranked positions, a default payment handle and its visibility, "happy to sub" with a short note, and `findable` (on by default; the owner chose this over opt-in, see Alternatives). Nothing else: no photo, location, age, gender, bio or ratings. Editing one is account-level (`src/core/account.ts`), not a command, like claiming a link.

**2. A profile informs crews; it doesn't overrule them.** For a linked person: the profile's display name becomes the person's name in every crew (written through when it changes; a crew nickname still shows where nicknames do); the profile's payment handle fills in where the crew has none (and follows the profile until a captain types another); positions are a hint the captain can accept ("Use these", an undoable `update_person`). Notes, `lineupCategory` and rosters are crew-only. Organizers see the hints and "happy to sub" for people in their own crew, never the email, `findable` or other crews. Accounts without a saved profile behave as the defaults (name from the account, findable, nothing else).

**3. "Played with" only reaches through crews you are in.** Account `U` has played with account `V` when, in the last 2 years, both their linked people in the same crew were `in` for the same past, non-cancelled event; `V` is findable; that crew allows it (`crews.playedWithSuggestions`, default on); and neither hid the other (`profile_hides`, symmetric and silent). So `U` only learns of `V` from a game `U` was at, where `U` already saw `V`'s name. People without accounts are never suggested across crews. There is no directory and no search.

**4. Crossing crews is always an invite the player accepts** (`crew_player_invites`). `invite_player` is an ordinary, undoable write (the owner's call: no preview; undo takes it back while unanswered). The player sees it at `/me` (and as a push only if they turned invite notices on) and chooses Join or Not now. Join creates their person in the crew from the profile, linked to the account (or links an unlinked person with exactly that name), plus the RSVP when the invite was for one game. The captain sees "Invited", then "Invite expired", never "declined". One open invite per crew and account, a 60-day cool-off after one lapses, at most 10 open per inviter, rate-limited.

**5. A new opt-in agent scope, `community`**, unticked by default like `money` and `admin`. It's needed to read beyond the grant's crew (the organizer's own play history, their other crews) and to invite. Without it, `suggest_people`, `invite_player` and `create_person`'s `copyFrom` are refused (Part A, in-crew suggestions that wouldn't need it, isn't built yet).

**6. Organizers of two crews may copy a person between them** (`create_person` with `copyFrom`): name and positions only, unlinked. If that person has an account, the UI offers "Invite instead".

## Alternatives

- **Keep crews sealed (the ideation review's position).** Safest, and Parts A and B of the review (in-crew "Could fill", one `/me`) still ship. But P2, P4 and P6 (re-typing people, new crews not reaching `/me`, finding subs) stay unsolved.
- **One global person per human, shared by crews.** Removes duplication outright, but a captain's edits would change other crews, crew-private fields would need splitting out of a shared row, and players without accounts can't be matched without guessing by name or phone. The profile-plus-hints split keeps every crew's data its own.
- **Match people across crews by phone number.** Contact discovery by phone is exactly the leak the ideation review warned about, and phone is admin-only data.
- **Findable off by default (opt-in).** What this ADR first proposed: players claimed their links for `/me`, not to be found. The owner chose on by default for more suggestions on day one; the switch is the first thing on the profile page, `/me` says suggestions are on until a profile is saved, and turning it off removes someone everywhere at once.
- **Add people across crews directly (no invite).** Faster for captains, but it pulls someone's account into a crew without asking. The invite costs one tap for the player.
- **Organizer-visible suggestions of non-account co-players by name.** Would cover more of the pool, but moves one crew's rows into another without anyone's consent. Typing the name is the same effort for a captain who remembers them.

## Consequences

- New tables `profiles`, `profile_hides`, `crew_player_invites`; `crews.played_with_suggestions`. All additive (ADR 0010).
- New commands `suggest_people` (read), `invite_player` (write), `revoke_player_invite`; `get_person` gains `profile`; `create_person` gains `copyFrom`; `update_crew` gains `playedWithSuggestions`. All with MCP tools; the parity, scope and privacy tests extend to them (a played-with suggestion must never contain `lineupCategory`, contact details or another crew's name the caller isn't in).
- New public-facing writes (answering an invite, editing a profile, hiding someone) are rate-limited (ADR 0009).
- The ideation review's "Don't copy" entry gets a note pointing here. DESIGN §2, §3, §6 and §11 change when this is built.
- TECH_DEBT: `in` is a proxy for having played; the 2-year window and the counts are approximate and only used for ordering and plain facts.

## Addendum (2026-12-09): someone you already added by hand

A captain who typed "Sam" into People, then played with Sam Rivera's account in another crew, saw Sam suggested as if new: suggestions skip people linked to an account, and the hand-typed Sam has none. Joining only linked an unlinked person with _exactly_ the profile's name, so a "Sam" / "Sam Rivera" pair became two people.

**The invite carries who they are on the list** (`crew_player_invites.person_id`, `invite_player personId`). Joining links the account to that person (restored if archived) instead of adding one: their games, money and history stay. The order on joining: the account's own person here, else the person the captain picked (if still unlinked), else an exact name match, else a new person. `suggest_people` gives each suggestion with an account an `onList` guess (the same name, else the only unlinked person with that first name) and the crew's `unlinked` people; the UI shows "Already on your list as Sam?" under the suggestion, open with the guess picked, or folded with "Not on my list" when there's no guess. The player's invite card says "You're already on their list as Sam", so they know what joining does.

- **Still an invite, never a silent link.** A captain can't attach someone's account to a row; the player's Join is the consent, as in Decision §4. A wrong pick costs the player nothing: they see the name before joining.
- **Not a general "merge two people".** Two people already on one crew's list (both with history) would need RSVPs, lineups, rosters, charges and finalised shares moved, which ADR 0003 forbids recomputing. Left for when someone needs it (TECH_DEBT).
- Additive column, nullable, `ON DELETE SET NULL` (ADR 0010).
