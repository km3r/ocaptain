# 0016: Opt-in web push notifications for players

- Status: accepted (2026-12-05)
- Decided by: the owner (build it, overriding DESIGN §8's "no notifications" for opt-in push only; a 15-minute scheduler on GitHub Actions; "you moved up" sent right after the change; every kind on by default) and Claude (the rest)
- Source: [ideation review](../reviews/2026-12-05-ideation-review.md) B2

## Context

ocaptain has always drafted messages and left sending to people and their agents (DESIGN §8, §11.1.6). The ideation review found that the one thing Partiful, Luma, TeamSnap and Spond all do that ocaptain can't is chase: remind people of a game, tell them a spot opened. Calendar alarms (Q5) and reminder drafts (M5) cover part of it. The owner approved opt-in push to players as the exception.

Constraints: no SMS or email (cost, carrier rules, and a phone number or email as identity is a non-goal), players have no accounts by default, and the app is a PWA on Vercel Hobby, whose cron runs once a day.

## Decision

**Web Push, opt-in per device.** On a player link or at /me, "Turn on notifications" asks the browser for permission and stores that browser's push subscription for that person. On iPhone this needs the page added to the Home Screen first (iOS 16.4+); the card says so. Shared RSVP links (ADR 0013, 0014) can't subscribe: they aren't a person.

**Three kinds, chosen per crew.** `game_reminder` (a day before, to people who are in), `moved_up` (when an organizer or their agent moves someone from the waitlist to in) and `rsvp_closing` (2 hours before the deadline of a players-mode event, to maybes and people who haven't answered). All are on by default (owner's call); organizers turn kinds off in Settings → Notifications to players, and agents with `update_crew`'s `pushKinds` (admin). `get_crew` shows which kinds are on, whether the server is set up, and how many people turned notifications on. Each notification goes out once (a dedupe key per kind, event and person).

**No library: RFC 8291 and RFC 8292 on node:crypto** (`src/core/webpush.ts`). The encryption reproduces the RFC's worked example byte for byte in its unit test, and a round-trip test decrypts it as a browser would. VAPID JWTs are ES256, valid 12 hours, `sub` = `VAPID_SUBJECT` or `BETTER_AUTH_URL`.

**Keys.** `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` from `npm run push:keys`, set in the environment (Production). `src/lib/env.ts` refuses one without the other or keys that aren't P-256, and warns in production when they're missing (push off) or when `CRON_SECRET` is (no reminders). Changing the keys means every player has to turn notifications on again.

**Storage and privacy.**

- `push_subscriptions`: person, crew, endpoint (unique), the browser's public key and auth secret, and whether it came through the player link or an account. The endpoint is a capability URL at the browser's push service; only known push services (Apple, Google, Mozilla, Microsoft) are accepted, so the server never POSTs to an arbitrary host. At most 10 devices per person. A subscription is deleted when the player turns it off, when the push service answers 404 or 410, when the player link it came through is replaced or turned off (like the calendar feed, ADR 0008), when the account it came through is unlinked, and with the person.
- Subscribing isn't a command (like claiming a link in `src/core/account.ts`): it's about a device, not crew data, and its keys shouldn't sit in the activity log. It's rate limited like other player writes.
- `push_deliveries`: what was queued and sent (title and body, person, event, kind), for dedupe and retries. Pruned after a week by the daily housekeeping.
- What a notification says: the game's title and time and the player's own status ("You're in", "You said maybe"). Never other people's names, notes or money. The payload is encrypted for the receiving browser; push services see only ciphertext. Tapping opens the player's link (or /me), on our origin only.

**How sends are triggered (never inside a command).**

- `moved_up` is queued by `set_rsvps` in its own transaction. The server action or `/mcp` request then delivers this crew's queue right after the response, with Next's `after()` (owner's call). If that fails, the next scheduled run retries it.
- `/api/push` (with `Authorization: Bearer $CRON_SECRET`) plans game reminders and closing reminders, then delivers everything queued. `.github/workflows/push.yml` calls it every 15 minutes (owner's call; Vercel Hobby's cron is daily). GitHub may start scheduled runs a few minutes late; the windows (24 hours, 2 hours) absorb that. Any scheduler that can send the header works (`docs/DEPLOY.md`).
- A notification is retried up to 3 times and dropped after a day rather than sent late. It is also dropped when its game was cancelled or its moment passed (the game started, RSVPs closed).
- A run claims each notification before sending it (`claimed_at`, a 5-minute lease), so a scheduled run and a send after a response never send the same one twice. A crash mid-send leaves it for the next run once the lease runs out.
- Without `PLAYER_LINK_SECRET`, devices that came through a player link wait rather than being deleted; only a link turned off or replaced removes them.

## Consequences

- DESIGN §8 changes: ocaptain still never sends chat messages, email or SMS, and still drafts everything for the group chat; the one exception is these opt-in notifications to a player's own device.
- A new outbound dependency on the browsers' push services and a second scheduler (GitHub Actions) next to Vercel Cron. Without the VAPID keys or `CRON_SECRET`, push is simply off.
- ~~No waitlist auto-promote (M6 was not built), so `moved_up` follows an organizer's move, not an automatic one.~~ Since [ADR 0021](0021-waitlist-auto-promote.md) (2026-12-09) the waitlist moves up by itself while RSVPs are open, and `moved_up` follows that too, whoever's write opened the spot.
- Subscriptions are per browser: someone with a phone and a laptop turns it on twice. A player who clears site data loses theirs silently; the push service's 410 cleans it up.
- `after()` is best effort: a request that's cut off leaves `moved_up` for the next run (at most ~15 minutes late).

## Addendum (2026-12-06): one switch per account, and invite notices (ADR 0017)

- At `/me`, "Turn on notifications" now subscribes the browser for the **account** (`account_push_subscriptions`), not one person: a notification for any person linked to the account goes to its devices, crews joined later included. Each crew's kinds still apply to its own games. Per-person rows (player links, and `/me` before this) keep working; saving an account subscription replaces the same browser's per-person `/me` rows, and a person's devices are deduplicated by endpoint when sending. Unlinking a person stops it at once (the link between person and account is what's followed).
- A fourth thing can be sent, only to someone who turned it on in their profile: "Maya invited you to Thursday Crew" (ADR 0017). The invite row is its own queue (`crew_player_invites.notified_at`, claimed before sending), sent right after `invite_player` like `moved_up`, or by the next scheduled run; not announced if more than a day old. It names the inviter and the crew, nothing else.

## Addendum (2026-12-07): offering notifications at the right moment

The settings card sat at the bottom of the page, where few people found it. Now ocaptain offers notifications twice, each time with a "Not now" that this device remembers (`localStorage`, one key for both). The settings card stays either way.

- **Right after an answer.** On a player link or at /me, an In or Maybe that saves shows a small offer under that game: what this crew sends, in one sentence (`pushPitch` in `src/app/_ui/voice.ts`), with Turn on and Not now. It appears on the latest answer only, never after a Can't, and not when this device is already on or has blocked notifications. On an iPhone in a Safari tab it explains Add to Home Screen instead, with "Got it".
- **A captain who plays.** On Home, a captain who is also a player in the current crew (a new crew with "I play too", or added later) sees the same offer. It turns on the account's switch, the same one as at /me. Captains who don't play aren't asked: nothing would be sent to them.
- **On shared RSVP links too**, once someone has picked their name: the same offer under a game, and the settings card at the bottom. See below.

One client provider per page (`PushProvider` in `src/app/_ui/PushToggle.tsx`) keeps this device's state, so the offer and the settings card always agree. Without push set up, or with every kind off, neither shows.

### Shared RSVP links can turn notifications on (owner's call, 2026-12-07)

This reverses "Shared RSVP links can't subscribe: they aren't a person". Most players answer on the group chat's link, never on a player link, so without this the offer reached few of them. A shared link is an honor system (ADR 0014): anyone with it can pick any name. Notifications follow the same honor system, with limits so it can't be used against someone:

- **For the picked name, on this device** (`saveSharedPushSubscription`, `via = "shared"`). They get the same kinds as on a player link. What a notification says is no more than the link already shows about that person (a game, a time, their own answer), though it can name a game of theirs that isn't on that particular link (an event link only shows one game).
- **Someone's own device is never taken over.** A browser already on through a player link or an account stays theirs; turning on through their own link or account later makes a shared row theirs.
- **At most 3 devices per person through shared links**, the oldest going first, never counting or pushing out their own devices. Someone picking another's name can at worst push out that person's other shared-link devices, not their player link or account.
- **The device follows whoever is picked.** When a shared link opens on a device that's already on, it saves the device again for the name picked now (rate limited like other link writes), so a phone several people answer on doesn't keep notifying the first one.
- **It belongs to the link it came through** (`rsvp_link_kind`, `rsvp_link_nonce`). Replacing or turning off that link deletes those devices at once, and delivery checks again and drops any whose link no longer works. A notification opens the game's own shared link if it has one, else the link it came through.
- **On iPhone**, notifications need the app on the Home Screen; installing from a shared link starts at that crew's link (see the next addendum). The name has to be picked again there: the installed app has its own cookies.

## Addendum (2026-12-08): one app for everyone, and notifications to captains (owner's call)

**One installable app.** "Add to Home Screen" from any page installs the same "ocaptain" app (one manifest, `id: "/"`, the app icon), replacing the per-link apps ("My games" with the crew's emoji, ADR 0015). It opens `/start` (`src/app/start/route.ts`), which sends each person to their place:

- signed in and a captain of a crew: that crew's Home;
- signed in and only a player: My games;
- no account: the link the app was installed from, if it still works: their player link, or for a shared link the crew's link (all their games) when the crew has one, else that link;
- otherwise: sign in.

A Home Screen app on iPhone doesn't share Safari's cookies, so a player without an account can't be recognised by a cookie. Player and shared link pages link the manifest as `/manifest.webmanifest?home=<their link>`, and the manifest puts it in the start URL (`/start?home=…`). It's the same credential as the page's own URL; `/start` only accepts a player or shared link path (`src/lib/app-home.ts`) and checks it still works, so it can't redirect anywhere else.

**Captains get their own notifications**, on their account's devices (the same switch as at /me, now also in Settings and offered on Home to every captain, not only those who play). The owner chose three kinds (`CAPTAIN_PUSH_KINDS`), all on by default; each captain turns them off per crew in Settings → Notifications to you (`crew_members.push_off`):

- `attention_urgent`: a "Needs attention" item turned urgent: a game soon that's short a position or has no lineup, RSVPs about to close with people unanswered, maybes pending (`URGENT_ATTENTION` in `src/core/captain-push.ts`). Not money items: "a player says they paid" was offered and not chosen.
- `waitlist_spot`: a spot opened on a full game and someone is on the waitlist.
- `new_name`: someone new added their name on a shared RSVP link (queued by `join_by_link`, like `set_rsvps` queues "you moved up").

The first two come from the same brief as Home's attention card and `get_attention` (read as one of the crew's captains), planned by the scheduled run and right after a player answers (`flushPushSoon(crewId, { captains: true })`), so a drop that opens a spot doesn't wait 15 minutes. Each goes once per captain and item (`captain_push_deliveries`, same claim, retry and one-day drop rules as players'), and is dropped if the game was cancelled or started, the account is no longer a captain there, or it turned that kind off since. Tapping opens where Home's item would (`attentionPath`), or the new person.

Choosing kinds is the captain's own preference about their devices, so like account push it isn't a command; agents can't change it.
