# Player entry review: four ways in (2026-12-10)

Owner's question: does an invited player get the same experience whichever way they come in, are there data or
functionality gaps between the ways, and can anyone end up in a bad state?

The four ways in:

| #   | Who                                                       | Enters through                                                          | Acts as                                      |
| --- | --------------------------------------------------------- | ----------------------------------------------------------------------- | -------------------------------------------- |
| A   | No account, first visit                                   | Shared link `/r/…` (pick or add a name), or `/p/<token>`                | `link` actor (`/r`) or `player` actor (`/p`) |
| B   | No account, name remembered on `/r`                       | Shared link with the `rsvpPicks` cookie (per crew, 180 days, path `/r`) | `link` actor, person from the cookie         |
| C   | Player account (claimed a link, or joined from an invite) | `/me`, plus any link they still open                                    | `player` actor with `viaUserId`              |
| D   | Captain account who plays (`add_me`)                      | Captain Home and event pages; `/me` from Settings                       | `user` actor (organizer); `player` at `/me`  |

## What holds up

- **One set of data.** Every path writes the same `rsvps` row on the same `people` row. `/p`, `/r` and `/me` all
  use `selfRsvpStatus` and `selfRsvpBlock`, so the waitlist, capacity and deadline rules are the same. An answer
  given on the group-chat link shows at `/me` and on the captain's event page. Nothing forks.
- **Attribution.** Activity tells the paths apart: "Shared RSVP link", the player, or "Sam (signed in as Robin)"
  (`viaUserId`).
- **Devices.** Push keeps one row per endpoint. A shared-link subscription won't take over a device that already
  belongs to the person's own link or account, and replacing a link, unlinking an account or archiving a person
  stops the devices that came through it.
- **Duplicates have a way out.** "Sam" from the shared link and "Sam R" from People can now be merged (ADR 0023),
  and the merge carries links, account, devices and open invites.
- **Archived or merged picks.** A cookie that points at an archived or merged-away person just shows the name list
  again. That costs one tap and corrupts nothing.

## Findings

### 1. Players who only get the shared link can never get an account (gap, needs the owner's decision)

The only ways to link an account to a person are claiming a **player link** (`/p/<token>/account`), accepting a
captain's cross-crew invite, or `add_me`. Since ADR 0018 the shared link is the default way in, and player links
stay off until a captain turns one on. So the most common player (path A or B) has no route to `/me`.

The copy assumes otherwise:

- `/me` with no crews says "Open the player link your organizer sent you and choose Keep this on an account".
- The person page says "No account. Sam can keep their games on one from the link" even while the private link is
  off.

TECH_DEBT lists "a player account starts from a player link", but that was written before shared links became the
default. Claiming from `/r` as it stands isn't safe: a shared link is an honour system, and the account would then
see that person's money, which `/r` deliberately hides.

Options (owner's call):

- **(a) Captain-approved link.** On `/r`, a signed-in player taps "This is me" next to their name. The captain sees
  "Sam wants to link an account" in Needs attention, with Approve. Safe, but it adds work for the captain.
- **(b) Fix the copy only.** Point captains at "Turn on private link" whenever a player asks, and keep the rule as
  it is. Cheap, but not seamless.
- **(c) Link only names added while signed in.** See finding 3. This covers newcomers, not people already on the
  list.

### 2. A captain can accidentally become one of their players (bad state, small fix)

The person page's Private link card has **Open**, which opens `/p/<token>` while the captain is signed in. That
page offers "Keep this on an account", and `claimPlayerLink` doesn't check whether the account organizes the crew.
A captain who isn't on their own list taps through and links Sam to the captain's account:

- People shows "Sam (you)".
- The captain's `/me` shows Sam's games and money.
- The claim's activity row reads "Sam saved their games to an account" (`actorUserId` is null), so nothing shows a
  captain did it.

This also sidesteps ADR 0011's rule that marking an existing person as yourself needs `add_me` with `admin`.

Fix: in `claimPlayerLink`, refuse when the account is an organizer of the person's crew ("You're a captain here. To
put yourself on the list, use Add me on People"), and record `actorUserId` on claim rows. Add a test in
`account.test.ts`.

### 3. Shared links don't recognise a signed-in player (seamlessness)

`/r` never reads the session, which affects path C:

- A player who is signed in and linked in that crew, on a new device or browser, still has to find their name in
  the list.
- In a crew that's new to them, "Add me" creates an unlinked person. Their games there never reach `/me`, and
  nothing they can do will link them.

Fix: when there's no pick cookie, `/r` preselects the session account's person in that crew ("Answering as Sam ·
signed in"). `joinByLink` from a signed-in session links the **newly created** person to the account when the
account has no person in that crew. A brand-new row has no history to take over, so this is safe. An exact name
match stays a plain pick, never a link. This is option (c) of finding 1.

### 4. Captains who play elsewhere can't find My games or their invites (gap)

- `/start` sends any organizer to `/`, never `/me`.
- The only link to `/me` is in Settings → Captains, and only when the captain is on the **current** crew's list.
  A captain who plays in someone else's crew (claimed or invited) has no way there except typing the URL.
- Cross-crew invites (ADR 0017) show only at `/me`. A captain invited to sub elsewhere never sees the invite,
  unless they turned on invite push and tap it.

Fix: a small Home card when `myPlayers` or `listMyInvites` isn't empty: "You play in Beach 2s · My games", or "Sam
invited you to play in Beach 2s · Open". Also show the "My games" link in Captains whenever the account plays
anywhere.

### 5. `/me` looks less far ahead than the group-chat link (data gap)

`/me` and `/p` ask for 14 days (`getPlayerView { days: 14 }`). The crew link shows 30 days, and a series link 120.
A game three weeks out can be answered by anyone on the shared link, but not by the account holder at `/me`, where
it doesn't appear.

Fix: `/me` asks for 30 days, the same as the crew link. Its header copy changes with it.

### 6. "Join and I'm in" ignores a closed RSVP (small bug)

`answerPlayerInvite("join_in")` checks that the game is scheduled and in the future, but not `rsvpDeadline`. Every
other self-answer runs `selfRsvpBlock`. It also doesn't flush captain push the way the other answer paths do.

Fix: run `selfRsvpBlock`. When it's blocked, join without the answer and say why. Then `flushPushSoon(crewId, {
captains: true })` from `answerInviteAction`.

### 7. Smaller notes (fine as they are)

- If a captain archives an account-linked person, and that person later adds their name on `/r`, a second unlinked
  person appears. A later invite restores the archived one, leaving two. Merge handles it.
- A captain answering for themselves on the event page acts as organizer: no waitlist, no deadline. At `/me` the
  player rules apply. That's consistent with organizer powers; mentioned only so it isn't mistaken for a bug.

## Verdict

No path corrupts or splits data, and the merge tool cleans up the duplicates the honour system allows. As things
stand nothing is broken, but it isn't seamless:

- **Fix now:** finding 2 is a real bad state with a small, contained fix, and 5 and 6 are one-liners.
- **Worth doing next:** finding 3 and finding 4 are what make "however you came in" feel the same.
- **Needs the owner:** finding 1 decides whether shared-link players can ever get an account. Choose (a), (b) or
  (c) before building 3.

## Owner's answers (2026-12-10) and what was built

Private links take the most effort to set up, so most players come in through the shared links. Recorded in
[ADR 0024](../decisions/0024-accounts-from-shared-links.md).

1. **Claim from a shared link: yes, with an easy undo.** "This is me: keep it on my account" on `/r`. The player
   undoes it at My games, a captain with Unlink on the person page, and Activity names the account.
2. **Captains:** a captain is either already someone on their list, or the shared link lets them claim or add
   that person. No refusal. Claim rows now name the account.
3. **Preselect: yes.** The link opens as the signed-in account's own person. A name picked on the device still
   wins, unless it's another account's person. A name added while signed in is kept on the account.
4. **Done:** Captain Home links to My games, and says when an invite to play is waiting.
5. **Done:** The crew link covers 30 days and a series link the whole series. `/me` and private links start at 30
   days, with "Show the next 3 months", then 6.
6. **Fixed:** "Join · I'm in" follows the RSVP deadline.
7. **Done:** Adding an archived person's name brings that person back instead of adding a duplicate.
