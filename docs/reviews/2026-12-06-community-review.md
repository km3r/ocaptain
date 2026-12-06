# Community review: player profiles across crews, and "people you've played with"

Date: 2026-12-06 · Scope: review and design proposal, no source changes. Read against `docs/DESIGN.md` v1.1 (§2, §6.1 voice, §8 non-goals, §11 agent parity), ADRs 0008, 0011, 0012, 0013, 0014 and 0016, the [ideation review](2026-12-05-ideation-review.md) (its "Don't copy" list), `src/core/account.ts`, `src/lib/session.ts`, `src/app/me/` and the schema. The decision record is [ADR 0017](../decisions/0017-player-profiles-and-played-with.md) (accepted with the owner's answers in §11). Mockups: [community canvas](https://claude.ai/artifact/FCurtDPb6C4KfUDA7ritto) (event "Could fill S", People → Add, one `/me` with an invite, the profile).

**Effort**: **S** ≤ a day · **M** 2–4 days · **L** a week or more. **Owner call** marks anything that reverses a recorded decision.

> **Owner call up front.** The 2026-12-05 ideation review put "a mutuals graph across crews" on its _Don't copy_ list: "suggesting people from other crews would leak who plays where." This proposal brings the idea back, but only in a form that can't leak that: suggestions come only from crews **you are in yourself**, only for people who **chose to be findable**, and adding someone across crews is an **invite they accept**, never a silent copy. If that isn't enough, Part 2 (in-crew suggestions, account-wide `/me`) stands on its own.

## 1. How identity works today

- **A person is a row in one crew** (`people`, crew-scoped). The same human in three crews is three unrelated rows, each with its own name, positions, payment handle and phone, typed by three captains.
- **The only thread between them is `people.user_id`** (ADR 0011): set when a captain adds themselves (`add_me`) or a player claims a player link ("Keep this on an account"). One person per account per crew.
- **An account knows almost nothing about itself.** `user` has a name and an email. Positions, payment handle and "how I want to be called" live only on the crew rows.
- **`/me`** lists one section per crew (`listMyPlayers` → `CrewGames`), each running as that crew's player actor. Calendar feeds (`people.calendar_token`) and push subscriptions (`push_subscriptions.person_id`) are per person, so per crew.
- **Getting into a new crew with an existing account** takes a player link from that crew, then claiming it again. Joining a crew by name on a shared link (`join_by_link`) makes an unlinked row: it never reaches the account.
- **Within a crew, "who to ask" is thin.** `get_rsvp_link_view` lists people who answered lately first (Q9). `short_positions` in `get_attention` says what's missing, not who could fill it. `get_person.recentGames` shows one person's last 60 days.

## 2. What hurts

| #   | Pain                                                                                                                                                                | Who feels it    |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| P1  | "We're short a setter Thursday." The captain scrolls People and guesses. Nothing ranks who plays S and hasn't answered, or who played with this group before.       | Captain         |
| P2  | A captain starting a new season or a new crew re-types the people they play with elsewhere, and guesses their positions again.                                      | Captain         |
| P3  | A player in three crews tells three captains their positions and Venmo handle, and fixes each separately when they change.                                          | Player          |
| P4  | A player with an account who is added to a new crew by name doesn't see those games at `/me` until someone sends them that crew's link and they claim it.           | Player, captain |
| P5  | `/me` is three separate lists. Two games at 7pm Thursday in two crews don't notice each other. A player subscribes to three calendar feeds.                         | Player          |
| P6  | Good subs are found by asking around in other group chats. A player who'd happily sub has no way to say so, and a captain no way to find them, except knowing them. | Captain, player |

P1, P2 (for a captain's own crews) and P5 need no cross-crew data about _other_ people. P3, P4 and P6 do, and that's where the care goes.

## 3. Principles for anything "community"

1. **No directory.** There is no page that lists or searches everyone on ocaptain. You only ever see people you've already been on a court with, or people in crews you run. This is what keeps "who plays where" from leaking.
2. **Findable is opt-in, per account, default off.** A player turns it on from their profile. Turning it off removes them from every suggestion at once.
3. **Crossing crews is an invite, accepted by the person.** A captain can't pull someone's account into a crew. They send an invite; the player says yes at `/me`. Until then the captain sees "Invited", never "Declined".
4. **The crew still owns its list.** A profile offers; a captain decides. Positions from a profile appear as a hint ("Sam says S, OH · Use"), not an overwrite. `lineupCategory`, notes and roster stay crew-only and never touch a profile.
5. **Facts, not scores.** Reasons read "Played 4 of the last 6 Tuesdays" or "Played with you 6 times", never a percentage, rank, streak or "missed 2" (DESIGN §8 "no stats", §6.1 "no attendance shaming"). Players never see their own numbers.
6. **No messaging.** An invite is a card at `/me` (and a push if they turned that kind on, ADR 0016). No DMs, no comments, no "Alex viewed your profile".
7. **Parity.** Every crew-side read and write is a command and an MCP tool. Account-side actions (editing your own profile, answering an invite) live in `src/core/account.ts` like joining and claiming do today, because the account isn't acting in a crew yet.

## 4. Proposal

Four parts, ordered so each ships alone. Part A and Part D need no owner call.

### A. "Who could fill this?" inside one crew (S–M, no owner call)

Answers P1 with data the captain already has.

- **New pure rule** `src/domain/suggest.ts`: given the event's needs (the existing coverage, system-aware), the crew's active people with ranked positions, everyone's RSVP for this event, and the last 120 days of past, non-cancelled `in` RSVPs, return candidates for each short position:
  1. People whose **first choice** is the position and who **haven't answered** (or are `invited`).
  2. People who list it **later**, same.
  3. **Maybes** who'd cover it ("Maybe · would cover S").
  - Inside each band, order by **how often they've played with who's already in** (shared past games, last 120 days), then by most recent game. Never suggest anyone who said `out`, anyone archived, or anyone already `in`.
- **New read command `suggest_people`** (scope `read`), input `{ eventId, position? }` or `{ seriesId }`:
  - For an event: up to 5 per short position, each `{ person, positions, status, reason }`, where `reason` is one line of facts: "S first · no answer yet · played with 5 of tonight's 7".
  - For a series: **regulars not on the roster**: people who were `in` for at least 3 of the crew's games in the last 120 days and aren't rostered ("Played 6 games since Sept").
- **UI**:
  - Event page, under the coverage chips when something's short: **Could fill S** with up to three names, each with **Mark invited** (existing `set_rsvps`) and the reason in small text. "Copy ask" drafts a line for the chat: "Need a setter Thu 7pm, Jordan or Priya, are you around?" (a draft, §8).
  - Series roster editor: **Played a lot lately, not on the roster** above the full list.
- **Agents**: `get_attention`'s `short_positions` adds `suggest_people` to its suggested tools. The weekly-plan prompt mentions it.
- **Privacy**: organizer-only. Counts of shared games are about the crew's own events. Nothing reaches player links or shared links.

### B. One `/me` for a player in several crews (S–M, no owner call)

Answers P5.

- **One timeline.** `/me` merges every crew's games by date, each card tagged with its crew label (the existing `labelCrews`), instead of a section per crew. A filter row of crew chips (decorative crew colour on the chip's tile only, never as status) narrows it.
- **Clashes.** Two `in` or `maybe` games whose times overlap get a quiet note on both: "Also 7:00 pm: Beach 2s". Never a warning colour: it's information.
- **One calendar feed for the account.** `/cal/<token>/games.ics` already exists per person. Add an account-level feed (`user_calendar_token` on a new `profiles` row, or its own small table) that serves every linked person's next 60 days. Same signing scheme, a different purpose string, reset from `/me`. Per-person feeds keep working.
- **Push per account.** Subscribing at `/me` today subscribes one person. Subscribe once for all the account's crews (each crew's `pushOff` still applies to its own games). Schema: `push_subscriptions.person_id` becomes nullable with a `user_id` alternative (additive migration; ADR 0016 addendum).

### C. Player profiles (M, owner call)

Answers P3, and is the base for Part D.

**A profile is optional, belongs to an account, and is edited only by its owner** at `/me/profile`. It holds what's true about the player everywhere:

| Field                                | Notes                                                                                                                |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `displayName`                        | How they want to be called. Defaults to the account name.                                                            |
| `positions`                          | Ranked, same `Position[]` as people. Empty = plays anywhere.                                                         |
| `emoji`                              | One emoji as an avatar. No photos (the ideation review's reasons for not hosting albums apply).                      |
| `paymentHandle`, `showPaymentHandle` | A default to offer each crew. Shows on links only where `showPaymentHandle`, as today.                               |
| `openToSub`, `subNote`               | "Happy to sub" plus up to 80 characters ("weeknights, not Sundays"). Only seen by people who can find them (Part D). |
| `findable`                           | `off` (default) or `played_with`. Gates Part D entirely.                                                             |
| `inviteNotices`                      | Push for invites (Part D), off by default.                                                                           |

No home address, no city, no age, no gender, no photo, no bio. Every field is something a crew would ask for anyway. `lineupCategory` is never on a profile: it stays a captain's private, crew-only note (DESIGN §5).

**How a profile meets the crews it's in:**

- **Name**: a linked person shows the profile's `displayName` everywhere the crew shows names, **unless the crew set a `nickname`**, which still wins in crew screens. People get to choose their own name; a captain can still call Big Mike "Big Mike". _(Owner call: alternatively, a hint the captain accepts, like positions.)_
- **Positions**: a hint, not a write. The person page and `get_person` show "Sam's profile: S, OH · **Use these**" when they differ from the crew's. Using them is `update_person` (undoable). The crew's ranking is a captain's judgment of how Sam plays _for them_.
- **Payment handle**: when a linked person has no handle in the crew, the profile's is used (and its `showPaymentHandle`). A handle the crew typed wins. Changing the profile handle updates every crew that uses it, which is the point of P3.
- **Organizers see** "Has a profile" (replacing "Has an account"), the hints, and `openToSub` for people in their own crew. Never the account email, never `findable`, never which other crews.
- **Agents** see the same through `get_person` (`profile: { positions, openToSub, subNote } | null`) with the same privacy rules.

Editing a profile is account-level (`updateProfile` in `src/core/account.ts`), like claiming a link: there's no crew to scope it to, so it isn't a command or an MCP tool. It writes one activity row per crew where a visible field changed ("Sam updated their profile: positions"), so captains aren't surprised.

### D. People you've played with, and invites (M–L, owner call)

Answers P2, P4 and P6, under the principles in §3.

**The played-with set.** For an account `U`, the people `U` has played with are accounts `V` such that:

1. There's a past, non-cancelled event where **both** `U`'s person and `V`'s person in that crew had RSVP `in` (we don't track attendance; `in` after the game is the best proxy, and check-in was not picked in the ideation review), within the last **18 months**;
2. `V`'s profile has `findable = played_with`;
3. The crew hasn't turned off **"Let our games count for played-with suggestions"** (`crews.playedWithSuggestions`, default on; a closed or sensitive crew turns it off and its games stop counting for everyone);
4. Neither has **hidden** the other (`profile_hides`, symmetric: "Don't suggest us to each other"; hiding is silent).

The key property: **`U` only learns of `V` through a crew `U` was in, at a game `U` was at.** `U` saw `V`'s name on that game's player view already. Nothing reveals `V`'s other crews, and people without accounts (who can't have consented) are never in it.

The pure rule lives in `src/domain/playedWith.ts`: input the shared games (event id, when, crew), output `{ count, last, crews }` per account, with tests for the window, cancellations and hides.

**Where it shows:**

- **People → Add a person** in crew Z, for an organizer `U`: **People you've played with** (not yet in Z), each with name, emoji, positions, "Played together 9 times · last in Oct · Tuesday coed" (the crew label `U` already sees), and "Happy to sub" if set. One action: **Invite to Thursday Crew**.
- **Event page "Could fill S"** (Part A) gains a second group under the crew's own people: **Subs you've played with** (only `openToSub`, only matching the short position). Action: **Ask to sub this game**.
- Account holders who aren't organizers see nothing new here. Played-with is for adding people to a crew you run.

**Invites (`crew_player_invites`).** Crossing crews is always an invite:

- `invite_player` (write, consequential; scope `community`, and it also checks `schedule` with `requireScope`, as `create_person` does for `admin` fields): `{ profile, eventId? }`. The preview says exactly what Sam will see: "Sam gets an invite to Thursday Crew at My games (and a notification, if they turned those on). If they say yes, they're added to People, linked to their account."
- Sam sees at `/me`: **"Alex invited you to Thursday Crew"** (+ the game card with **In** / **Can't** when it's for one game). **Join** / **Not now**.
  - **Join** creates the person in Z from the profile (displayName, positions, handle), linked to Sam's account, and the RSVP if the invite was for a game. If Z already has an **unlinked** active person with exactly that name, it links that row instead of making a duplicate (same rule as `join_by_link`), and Activity says so.
  - **Not now** closes it. Alex keeps seeing "Invited" until it expires (30 days), then "Invite expired". Never "declined" (§6.1 voice).
- Limits: one open invite per (crew, account). After one expires or is declined, that crew can't invite that account again for 60 days. An inviter gets at most 10 open invites at a time, and the action is rate-limited like other public-facing writes (ADR 0009). Hiding Alex (above) also stops Alex's invites.
- `revoke_player_invite` (`schedule`), listed on Settings → People invites and in `get_crew` (`playerInvites`, admin).
- Activity in Z: "Alex invited Sam" · "Sam joined from an invite" (with Undo = unlink + archive, like `add_me`).

**From your other crews** (a smaller, separate piece: P2 for captains with several crews). An organizer of both Y and Z can add any of Y's people to Z: **Add from your other crews** copies the name and positions only, never phone, handle, notes or `lineupCategory`, and makes an **unlinked** person. If that person has an account, the captain is offered **Invite instead** so it reaches their `/me` (an invite, as above). `create_person` gains `copyFrom: personId` (needs `community` for agents, since it reads another crew).

**The `community` scope.** Agent grants are for one crew (ADR 0012), and Part D reads beyond it: the organizer's own play history, and their other crews. So it gets its own opt-in scope on the consent screen, unticked by default like `money` and `admin`: "Suggest people you've played with and from your other crews, and invite them." `suggest_people` without it returns only Part A. `invite_player` and `copyFrom` require it.

## 5. What this deliberately doesn't do

- **No search, directory, public profile page or "find players near me."** That's a different product (and a stalking surface).
- **No suggestions of people without accounts across crews.** A captain who played with "Sam R" in another crew can type "Sam R"; ocaptain won't move another crew's rows into this one.
- **No "request to join" from the player side.** Crews stay organizer-led (TECH_DEBT row stays; revisit if players ask).
- **No social feed, likes, follows, endorsements, ratings or skill levels.** Ratings of people are a moderation problem and a shaming one.
- **No "who viewed you", no read receipts on invites, no "declined" shown to captains.**
- **No sharing of RSVP history across crews.** Crew Z never learns how often Sam shows up in crew Y. Played-with counts are only shown to the person who was at those games.

## 6. Risks and how the design answers them

| Risk                                                           | Answer                                                                                                                                                                          |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Leaking who plays where (the ideation review's objection)      | Only crews you're in, only games you were at, only people who opted in, only crews that allow it. No directory. See §4D property.                                               |
| Unwanted contact / harassment                                  | Invites only, rate-limited, one open per crew, 60-day cool-off, silent hide that also blocks invites. No messages at all.                                                       |
| A crew's games feeding suggestions against its wishes          | `crews.playedWithSuggestions` off: its games stop counting immediately for everyone.                                                                                            |
| Profiles overwriting a captain's careful data                  | Only name (with nickname override) and an unset payment handle follow the profile. Positions are hints. Everything else is crew-only.                                           |
| Co-captains in crew Z learning about the inviter's other crews | Z's Activity says "Alex invited Sam", not how Alex knows Sam.                                                                                                                   |
| An organizer fabricating "played with" to reach an account     | They'd need that account linked in their crew, which takes the player's own claim or accepted invite. By then they're already in a crew together.                               |
| Agents widening a one-crew grant                               | Separate opt-in `community` scope; outputs follow the same rules as the UI.                                                                                                     |
| `in` isn't attendance                                          | Accepted: counts are "played together", stated as approximate facts, never shown to players, and only used for ordering. Check-in (ideation B3) would sharpen it if ever built. |

## 7. Data (all additive, ADR 0010)

```
profiles            user_id PK → user, display_name, positions json, emoji, payment_handle,
                    show_payment_handle, open_to_sub, sub_note, findable ('off'|'played_with'),
                    invite_notices, calendar_token, version, created_at, updated_at
profile_hides       user_id, hidden_user_id, created_at          PK(user_id, hidden_user_id)
crew_player_invites id, crew_id, user_id (invitee), invited_by (user), event_id?, created_at,
                    expires_at, answered_at?, accepted bool?, revoked_at?
                    index (crew_id, user_id), index (user_id, answered_at)
crews               + played_with_suggestions bool default true
push_subscriptions  person_id nullable, + user_id (one of the two)          (Part B)
```

Played-with is computed, not stored: for one account it's two joins over `rsvps` (indexed by person) and `events`, a few hundred rows at our scale. If it ever gets slow, a nightly table in the `/api/maintenance` run.

## 8. Commands and tools

| Command / function                                                                     | Kind                              | Scope                                     | Part    | Notes                                                                                                                    |
| -------------------------------------------------------------------------------------- | --------------------------------- | ----------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------ |
| `suggest_people`                                                                       | read                              | `read` (+ `community`)                    | A, D    | `{eventId, position?}` or `{seriesId}` or `{crew: true}`; each item carries `source`: `crew`, `played_with`, `my_crews`. |
| `get_person`                                                                           | read (changed)                    | `read`                                    | C       | Adds `profile: {positions, openToSub, subNote} \| null`.                                                                 |
| `invite_player`                                                                        | write, **consequential**          | `community` (+ `schedule`)                | D       | Preview says what the player will see. Undo revokes while unanswered.                                                    |
| `revoke_player_invite`                                                                 | write                             | `schedule`                                | D       |                                                                                                                          |
| `create_person`                                                                        | write (changed)                   | `schedule` (+ `community` for `copyFrom`) | D       | `copyFrom: personId` from another crew the account organizes.                                                            |
| `update_crew`                                                                          | write (changed)                   | `admin`                                   | D       | `playedWithSuggestions`.                                                                                                 |
| `updateProfile`, `hideFromSuggestions`, `answerPlayerInvite`, `setAccountCalendarFeed` | account-level (`core/account.ts`) | n/a                                       | B, C, D | Like `acceptInvite` and `claimPlayerLink`: not commands, not MCP tools. Rate-limited.                                    |

## 9. Screens

```
/me                  One timeline across crews, crew chips, clash notes; invite cards on top
/me/profile          Profile: name, emoji, positions, payment handle, Happy to sub, Findable, hidden people
/people (Add)        + People you've played with · From your other crews
/events/[id]         Could fill S: from your crew · subs you've played with
/series/[id] roster  Played a lot lately, not on the roster
/settings            + "Let our games count for played-with suggestions"; open player invites
```

Copy, in the house voice:

- Findable switch: "**Let people I've played with find me.** Only captains who've been on a court with you, in a crew you're both in, can see your name, positions and whether you're up for subbing. Never your other crews."
- Invite card: "Alex invited you to **Thursday Crew**. Join · Not now". After Not now: nothing more.
- Captain, pending: "Invited Sam · waiting". Expired: "Invite expired. You can invite Sam again from Dec 30."
- Hide: "Don't suggest us to each other". Confirmation: "Done. You won't see each other in suggestions."

## 10. Suggested order

1. **Now, no owner call:** Part A (in-crew "Could fill", roster suggestions, `suggest_people` crew source) and Part B (`/me` timeline, clashes, one feed). Both are useful on day one with the data we have.
2. **With the owner:** decide ADR 0017. Then Part C (profiles), shipping `findable` with only the self-facing parts live.
3. **Then:** Part D (played-with suggestions, invites, `community` scope, "from your other crews"), with an e2e flow: two crews, a player findable in one, invited from the other, accepts at `/me`, sees the game, and the inviter never sees "declined".

## 11. Questions for the owner

**Answered 2026-12-06:** build B, C and D now and leave A for later; `findable` on by default; the profile name follows automatically (nickname still wins); `invite_player` needs no preview; "happy to sub" shows to captains of crews the player is already in; the window is 2 years. ADR 0017 is accepted with these. Where the text above says otherwise (default off, consequential, 18 months), the answers win.

The questions as asked:

1. Bring back the cross-crew idea in this consent-only form (overriding the ideation review's "Don't copy")? Or stop at Parts A and B?
2. `findable` default **off** (recommended) or on for accounts that claimed a link?
3. Profile name follows automatically (nickname still wins), or is it a hint the captain accepts?
4. Is `invite_player` consequential (preview → confirm), as proposed, given it may push to someone outside the crew?
5. Should "Happy to sub" be visible to captains of crews the player is already in (proposed yes), or only to played-with captains?
6. 18-month window for "played with": right, or shorter?
