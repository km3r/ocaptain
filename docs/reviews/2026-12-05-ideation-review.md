# Ideation review: Partiful-level friction for a volleyball crew

Date: 2026-12-05 · Scope: product ideas, not bugs. Read against `docs/DESIGN.md` v1.1 (§8 non-goals, §11 agent parity), ADRs 0008, 0011, 0012 and 0013, `docs/TECH_DEBT.md`, the routes in `src/app/` and the command registry in `src/core/commands/`. No source files were changed.

**Effort**: **S** ≤ a day · **M** 2–4 days · **L** a week or more. **Owner call** marks ideas that touch a DESIGN non-goal or reverse a recorded decision. They need the owner's agreement before anyone builds them.

## 1. What makes Partiful low-friction

Partiful revived the e-vite by removing nearly every step between "the host posts a link" and "I'm going." The parts that matter here:

1. **One link, shared anywhere, opened in a browser.** Guests open a party page from a text, enter a name and phone number, and pick yes, no or maybe. No app is needed ([Yahoo/TODAY, Aug 2024](https://ca.style.yahoo.com/party-ill-seriously-want-partiful-090058088.html); [Partiful help: Why use Partiful](https://help.partiful.com/hc/en-us/articles/26526377667739-Why-use-Partiful)). A professor quoted in that article calls it "very low social buy-in."
2. **Identity costs one field.** A phone number is the whole account. It's also the channel: guests who answer are enrolled in the host's Text Blasts and automatic reminders ([help: Why use Partiful](https://help.partiful.com/hc/en-us/articles/26526377667739-Why-use-Partiful)). Text Blasts keep working up to 60 days after the event ([help: messaging after the event](https://help.partiful.com/hc/en-us/articles/27223719536795-How-can-I-message-my-guests-after-the-event)).
3. **Social proof.** Guests can see who else is going, and the host controls whether they can ([help: Why use Partiful](https://help.partiful.com/hc/en-us/articles/26526377667739-Why-use-Partiful)).
4. **Capacity is handled for the host.** RSVP settings cover maximum capacity, a waitlist, a +1 limit, guest approval and "invite mutuals" ([help: RSVP types](https://help.partiful.com/hc/en-us/articles/28901391959963-How-do-I-modify-the-types-of-RSVPs-that-are-allowed)). When a spot opens, the next waitlisted guest is added and texted automatically. The help centre also explains how to turn that off ([help: Managing Guest List](https://help.partiful.com/hc/en-us/sections/30470926071195--Managing-Guest-List)).
5. **Re-inviting the same people is one filter.** Hosts invite "mutuals" by filtering on past events, and can change RSVPs for people they invited that way ([help: changing guests' RSVPs](https://help.partiful.com/hc/en-us/articles/26538470438939-Can-I-change-my-guests-RSVPs-for-them)).
6. **Deciding when is part of the invite.** "Find a Time" lets guests vote on slots, and their votes turn into RSVPs once the host picks one ([2024 year in review](https://info.partiful.com/blog/post/2024-year-in-review); [help: polling](https://help.partiful.com/hc/en-us/articles/24495283288987)).
7. **Personality.** Hosts choose themed posters, title fonts and custom RSVP emoji, and can remove "Maybe" ([2024 year in review](https://info.partiful.com/blog/post/2024-year-in-review)). After the event, guests can add photos to the page ([help: Why use Partiful](https://help.partiful.com/hc/en-us/articles/26526377667739-Why-use-Partiful)).

**What people dislike.** One critic ([things I hate about Partiful](https://worldspiritsockpuppet.substack.com/p/things-i-hate-about-partiful)) lists these: invitations arrive only by SMS; details and the guest list stay hidden until you RSVP, so people answer "maybe" just to look; maybes are forgotten and linger; there are extra confirmation texts; and the copy is guilt-trippy when you decline. That is a list of what not to copy.

**Comparable tools, briefly:**

- **Apple Invites**: anyone can RSVP, without an Apple Account or device, after an emailed verification code. The shared album and playlist need an account ([Apple support](https://support.apple.com/guide/apple-invites/DEVC9D9CDBD5)).
- **Luma**: the confirmation email carries a calendar invite that lands without an "Add to calendar" click. Reminders go out 1 day and 1 hour before. A capacity cap closes registration and starts a waitlist ([Luma help: registration](https://help.luma.com/p/event-registration-process); [waitlist](https://help.luma.com/p/waitlist)).
- **TeamSnap**: reminder emails have one-click availability buttons. Managers send "availability reminders" to people who haven't answered ([TeamSnap help: set availability from email](https://helpme.teamsnap.com/article/95-set-availability-from-automatic-reminder-emails); [send reminders](https://helpme.teamsnap.com/article/258-send-availability-reminders)).
- **Spond**: works without its app over email or SMS, and automatically reminds people who haven't answered ([Spond help: without the app](https://help.spond.com/en/articles/26022-using-spond-without-the-spond-app); [friendly reminder](https://help.spond.com/en/articles/25916-what-is-send-friendly-reminder-and-how-does-it-work)). **Heja** reminds players and parents to answer, but RSVP updates for coaches are a paid feature ([App Store](https://apps.apple.com/app/id1157335714)).
- **Payments**: Venmo profile URLs take `txn=pay|charge`, `amount` and `note`. This is documented only unofficially now ([IndieWeb: Venmo](https://indieweb.org/Venmo)). Cash App launched shareable request links in Feb 2026 but publishes no URL pattern ([Cash App press](https://cash.app/press/cash-app-launches-payment-links)).
- **Link previews**: iMessage and WhatsApp build previews from Open Graph tags. WhatsApp wants a thumbnail of at least 300 px wide and under 600 KB ([Apple TN2444](https://developer.apple.com/library/archive/technotes/tn2444/_index.html); [WhatsApp link previews](https://developers.facebook.com/documentation/business-messaging/whatsapp/link-previews/)).

**The pattern.** These tools win on three things: one link that works in any chat, identity that costs one field or none, and the tool doing the chasing (reminders, waitlist moves, re-invites). ocaptain already matches the first two better than Partiful does: a shared RSVP link (ADR 0013) has no phone number and no login. It loses on the third, because **ocaptain never sends messages** (DESIGN §8). So the opportunity is to make each _draft_ as easy as a tap, to let the phone's own calendar and share sheet do the sending, and to let an agent send through its own connectors.

## 2. Where ocaptain stands today

Already low-friction:

- `/r/<token>` has no login. You pick your name or add it, then make a one-tap optimistic choice of In, Maybe or Can't. "In" on a full event joins the waitlist. Notes are optional.
- The link shows who's in by name.
- `draft_chat_update` produces paste-ready text with the RSVP link.
- Player links offer "Add all to my calendar".
- Payment handles show only when their owner opts in.

Where it still leaks:

| Gap                                                                                                                                                           | Seen in                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| The shared link unfurls in the chat as a bare "RSVP" with the app icon. There is no title, date or count, so it looks like spam next to a Partiful card.      | `src/app/r/[token]/page.tsx` (static `metadata`); `/p` says "Your games" |
| Opening RSVPs to players takes two settings: RSVP mode on the crew or series, then "Make an RSVP link…" plus a confirm step. The crew default is `organizer`. | `RsvpLinkCard.tsx`, `crews.rsvp_mode` default                            |
| Posting to the chat is copy, switch app, paste. There's no native share sheet.                                                                                | `CopyText.tsx` (clipboard only)                                          |
| There's no per-event "Add to calendar" on `/r` or after answering. Calendar feeds carry no alerts.                                                            | `PlayerGames.tsx`, `src/domain/ics.ts` (no `VALARM`)                     |
| Per-event links are new each week, and the name pick is remembered per link path, so people pick their name again every week.                                 | `src/lib/rsvp-link.ts` (cookie path `/r/<token>`)                        |
| In organizer mode, which is the default, the captain copies "I'm in" messages from the chat by hand.                                                          | DESIGN §2, §4.2                                                          |
| Nothing chases. Maybes and people who haven't answered sit until the captain notices, and `get_attention` has no reminder-type items.                         | `src/domain/attention.ts` kinds                                          |

## 3. Ideas

Each idea lists the friction it removes, the behaviour, where it lives, the effort, and any conflicts. They are ordered best first within each group.

### Quick tweaks (≤ a day)

#### Q1. Rich link previews for shared RSVP links (and player links)

- **Friction removed:** the link is the invite. A card reading "Thu 7:00 pm · Rec Center Ct 2 · 7 of 12 in · need a setter" gets taps. A bare "RSVP" doesn't.
- **Behaviour:** `generateMetadata` on `/r/[token]` sets `title` to the event (or series) title and when, and `description` to "7 in so far · need 1 MB · tap to answer". A `src/app/r/[token]/opengraph-image.tsx` (`next/og`, already used by `icon.tsx`) draws the crew name, kind badge, date and counts as a card of about 1200×630 and under 300 KB. A series link shows its next game. A dead link gets a neutral "Link not working" card. The image shows **counts only, never names**: chat services cache preview images, and counts read fine as "so far." `/p` gets the same treatment, but generic ("Your games with Thursday Crew"), because a preview of someone's personal link travels further than they think.
- **Where:** `src/app/r/[token]/page.tsx`, a new `opengraph-image.tsx` next to it, and `getRsvpLinkView` (existing read). No new command. The agent equivalent is `draft_chat_update`, which already returns the link.
- **Effort:** S.
- **Conflicts:** none. The `/r/*` headers (no-store, noindex, no-referrer) don't stop unfurlers. Check that the `linkIp` rate limit doesn't trip on a group chat full of unfurls.

#### Q2. "Share to chat" with the phone's share sheet

- **Friction removed:** copy, switch app, find the chat, paste becomes tap, pick the chat, send.
- **Behaviour:** where `navigator.share` exists, `CopyText` gains a **Share** button that shares `{text, url}` (`url` is the RSVP link). The event page's Copy update, the RSVP link card and Who owes get it, and so does a new one-tap **Share** on Home's event cards. Clipboard copy stays the fallback on desktop.
- **Where:** `src/app/_ui/CopyText.tsx`, `EventCard.tsx`, `RsvpLinkCard.tsx`. Presentation only, over `draft_chat_update` and `draft_who_owes`.
- **Effort:** S.
- **Conflicts:** none. The user sends it, which is exactly DESIGN §8.

#### Q3. One step to "let people answer on a link"

- **Friction removed:** the most Partiful-like flow takes the most steps today: change RSVP mode, make the link, confirm, copy.
- **Behaviour:** when an event or series resolves to organizer mode, the RSVP link card offers **"Let people answer here"**. That sets the event's or series' mode to players and makes the link in one step, then shows Share (Q2). Making a _first_ link is no longer a preview → confirm. Replacing and turning it off stay consequential, because those break a link people already have.
- **Where:** `issue_rsvp_link` gains `openToPlayers: true` (it applies `rsvpMode: "players"` in the same write, one activity entry, undoable), plus `RsvpLinkCard.tsx`. The MCP tool gets the same field.
- **Effort:** S.
- **Owner call (small):** ADR 0013 made `issue_rsvp_link` consequential as a whole. This splits create from replace. Also consider asking at `/welcome` "How does your group answer?", with "They tap a link" as the first option. Self-RSVP stays optional; this only changes which default is easier to pick.

#### Q4. Add to calendar, per event, right after answering

- **Friction removed:** "In" doesn't land on the calendar, so people forget. Luma's lesson is that the calendar entry should arrive without a separate step.
- **Behaviour:** after **In** or **Maybe**, the card shows "You're in · Add to calendar". That serves an `.ics` for that one event (`/r/[token]/e/[eventId].ics`, `/p/[token]/e/[eventId].ics`) and offers a Google Calendar template link built from title, time and venue only. The same button sits on every event card. On `/r` this is **per event only**: subscribing to a person's feed from a shared link would show Jordan's games to whoever picked "Jordan", which ADR 0013 forbids.
- **Where:** `src/domain/ics.ts` (`buildIcs` already exists), two small route handlers, `PlayerRsvp.tsx` and `PlayerGames.tsx`. No new command: the routes read through `get_rsvp_link_view` and `get_player_view`.
- **Effort:** S.
- **Conflicts:** none.

#### Q5. Reminders without sending anything: alarms in calendar files

- **Friction removed:** Partiful and Luma remind people. ocaptain can't send, but the player's own calendar can.
- **Behaviour:** add a `VALARM` (2 hours before by default; per crew later) to single-event `.ics` files (Q4) and to the subscribed feeds (`/cal/[token]/games.ics`, `/p/[token]/calendar.ics`). Mention it in `CalendarSubscribe`: "Your calendar will remind you 2 hours before."
- **Where:** `src/domain/ics.ts` (+ unit test).
- **Effort:** S.
- **Caveat:** some calendar apps drop alarms from _subscribed_ feeds, either by default or by setting. Downloaded single-event files keep them. Test on iOS, macOS and Google Calendar before promising it in the UI copy.
- **Conflicts:** none. Nothing leaves ocaptain.

#### Q6. Say what's needed, and how many spots are left, on the link

- **Friction removed:** social proof plus urgency. "6 in · need a setter · 2 spots left" moves a maybe more than a name list does.
- **Behaviour:** `PlayerEvent` gains `needs` (from `describeNeeds(computeCoverage(...))`, as in `draft_chat_update`) and `spotsLeft`. The card shows "Need: 1 S, 1 MB" and "2 spots left" or "Full, waitlist open". A waitlisted player sees their place ("You're #2 on the waitlist").
- **Where:** `playerEvent()` in `src/core/commands/players.ts`, `PlayerGames.tsx`. Agents see it through `get_player_view` and `get_rsvp_link_view`.
- **Effort:** S.
- **Conflicts:** none. Positions and names are allowed on links (DESIGN §2). Coverage counts never reveal `lineupCategory`.

#### Q7. Name the people who haven't answered in the chat update

- **Friction removed:** maybes linger, and silent roster members are the real problem. TeamSnap and Spond chase non-responders automatically. ocaptain can name them in the text the captain is about to post.
- **Behaviour:** `buildUpdateText` adds "No answer yet: Sam, Ren" for rostered events, and "Maybe → let us know by Wed 6pm" when there's a deadline. A toggle on the sheet leaves the names out for groups that find it pushy.
- **Where:** `src/domain/chatUpdate.ts` (+ tests), `draft_chat_update` (new optional `nudge` input, same in MCP), event page.
- **Effort:** S.
- **Conflicts:** none.

#### Q8. "Pay $12 on Venmo" button

- **Friction removed:** "who owes" ends in "Venmo @maya". The payer still has to open Venmo, search, and type the amount and note.
- **Behaviour:** when a collector's handle looks like Venmo (`@name` or `venmo.com/...`) and `showPaymentHandle` is on, player-link money lines and the "who owes" text get a link of the form `https://venmo.com/<name>?txn=pay&amount=12.00&note=Thu%20court`. Other handles show as today. The note holds the event and label, never names.
- **Where:** a pure `paymentLink()` in `src/domain/money.ts` (tested), `PlayerMoneyLine.payUrl`, `draft_who_owes` (output gains it, so agents can include it).
- **Effort:** S.
- **Caveat:** Venmo documents the URL parameters only unofficially now. Test on iOS and Android before shipping, and fall back to the plain handle.
- **Conflicts:** none. It's a link, not payment processing (§8): Venmo moves the money and ocaptain still only records "paid".

#### Q9. A faster name picker

- **Friction removed:** an open-gym crew of 40 renders 40 buttons in name order.
- **Behaviour:** order by "answered recently in this crew" and then the rest. Above about 12 names, show a type-to-filter box (client-side, no new data). Keep "Not on the list? Add your name" visible.
- **Where:** `get_rsvp_link_view` (sort), `NameChooser` in `src/app/r/[token]/page.tsx`.
- **Effort:** S.
- **Conflicts:** none.

### Medium features

#### M1. One pinned crew link ("our games")

- **Friction removed:** today every pickup or one-off event needs its own link and its own post, and people pick their name again each time. Partiful has no answer for a standing group either. A link pinned in the WhatsApp group's description that always shows "what's on" would beat it.
- **Behaviour:** a third link kind, `crew`, next to `event` and `series`. It lists the crew's upcoming players-mode events over the next 30 days (series events only for people on that series' roster, the same rule as player links) with the same pick-your-name page. With M2 below, the pick sticks.
- **Where:** `crews.rsvp_link_token` (additive migration), `src/core/player-links.ts` (new signature purpose), `rsvp-links.ts` (`get_rsvp_link`, `issue_rsvp_link`, `revoke_rsvp_link` accept `crew: true`), `src/lib/rsvp-link.ts`, `/r/[token]`, and Settings for the card. **New ADR (0014) extending 0013.**
- **Effort:** M.
- **Owner call:** it widens the honor system from one event or series to the whole crew's open games. Same remedies as ADR 0013 (Activity with Undo, Replace).

#### M2. Remember who I am across a crew's links

- **Friction removed:** weekly event links mean picking your name every week.
- **Behaviour:** the pick cookie moves from path `/r/<token>` to `/r`. Its value maps `crewId → personId` (signed, so it can't be edited into another crew's ids). Every link from that crew opens as "Answering as Sam · Not Sam?".
- **Where:** `src/lib/rsvp-link.ts`, `cookie-names.ts`.
- **Effort:** S–M.
- **Owner call:** ADR 0013 scoped the cookie to one link on purpose ("so it doesn't follow someone to another link"). The risk is a shared phone answering as the last person. The "Not Sam?" switch already exists, so the trade-off seems worth it, but it's the owner's decision.

#### M3. Paste from the chat → RSVPs

- **Friction removed:** organizer mode, which is the default, means re-typing the group chat into ocaptain. This is the captain's single biggest chore (DESIGN §2: "usually copying from the group chat").
- **Behaviour:** on the event page, **Paste from chat** takes copied messages (WhatsApp's "Name: message" export lines, iMessage blocks, or a WhatsApp poll result). It matches names and nicknames to the crew and reads in, out and maybe from words and emoji ("in", "count me in", "👍", "can't", "out", "maybe", "late"; "late, 7:30" becomes a note). It shows the proposed `set_rsvps` batch with the lines it couldn't match. One tap applies it, as one activity entry with Undo.
- **Where:** a pure parser `src/domain/chatParse.ts` (heavily unit-tested; deterministic, no LLM), a read command `parse_chat_rsvps` (scope `read`; returns `{proposed: [{person, status, note, line}], unmatched}`), an MCP tool of the same name (agents get the same matching, including ambiguity), and the event page.
- **Effort:** M.
- **Conflicts:** none. It reads text the captain pasted. Nothing connects to the chat.

#### M4. "Run it back": same game next week, same people

- **Friction removed:** Partiful's re-invite-your-mutuals, for pickup. Sunday beach 2s happens every Sunday without being a series.
- **Behaviour:** past and upcoming one-off events get **Run it back**. It creates a copy at +7 days, or a chosen date, with the same venue, format, capacity, RSVP mode and chat link. It marks last time's "in" people as `invited`, copies the draft charge (label and total, no shares), makes an RSVP link and opens Share (Q2). Home shows it on the day after a pickup.
- **Where:** a new command `repeat_event` (scope `schedule`; `eventId`, `date?`, `invite: "in" | "answered" | "none"`, `rsvpLink?`; undoable as one entry), an MCP tool, and the event page plus Home.
- **Effort:** M.
- **Conflicts:** none. The link part needs `admin`, as `issue_rsvp_link` does.

#### M5. Reminder drafts in Needs attention (the agent sends them)

- **Friction removed:** Partiful's automatic reminders, the ocaptain way. ocaptain decides _when_ a reminder is due and drafts it. The captain taps Share, or Claude Duet's morning brief sends it through the user's WhatsApp or iMessage connector after approval.
- **Behaviour:** new attention kinds:
  - `game_soon`: the event is within 24h and has a players-mode link or a chat link. The draft reads "Tomorrow 7pm @ Rec Center · 9 in · need 1 MB. RSVP: …".
  - `maybes_pending`: maybes or people who haven't answered within 48h of the start or deadline. The draft names them (Q7).
  - `waitlist_spot`: a spot opened while someone is waitlisted.

  Each comes with `draft_chat_update` (Q7 nudge) as the suggested tool.

- **Where:** `src/domain/attention.ts` (+ tests), `get_attention`, the Home card. DESIGN §11.5 table.
- **Effort:** M.
- **Conflicts:** none. This is exactly the §8 and §11.1.6 model.

#### M6. Waitlist auto-promote, with a drafted "you're in"

- **Friction removed:** Partiful moves the next waitlisted guest up and texts them. In ocaptain the captain has to notice, promote by hand, and tell them.
- **Behaviour:** on players-mode events with capacity, when an "in" drops, the earliest waitlisted person becomes "in" in the same write. Activity reads "Diego moved up from the waitlist (Sam dropped)", with Undo. Diego's link card says "You moved up from the waitlist". Because ocaptain can't text Diego, M5's `waitlist_spot` becomes "Tell Diego he's in" with a draft. A per-event switch turns auto-promote off.
- **Where:** `src/domain/selfRsvp.ts`, `set_rsvps` / `set_my_rsvp` / `answer_by_link` paths, attention. Resolves DESIGN §9 Q1 and its TECH_DEBT row.
- **Effort:** M.
- **Owner call:** DESIGN §9 Q1 left it manual on purpose. The danger is promoting someone who doesn't know. The drafted message and the link-card banner are the mitigation.

#### M7. "I paid" from the player

- **Friction removed:** after Venmo (Q8), the payer has to tell the collector, and the collector has to find the share and mark it. Splitwise and Venmo-request flows close that loop in one tap.
- **Behaviour:** on a player link or `/me`, an owed line gets **"I sent it"**. That records a _claim_ (`chargeShares.claimedAt`), which counts as unpaid until confirmed. The collector sees "Jordan says they paid $12 · Mark paid" in Needs attention and on Money. Marking paid stays the organizer's consequential action. Shared links never show money (ADR 0013), so this lives on personal links only.
- **Where:** additive column, a player-only command `claim_paid` (`forPlayers`, not an MCP tool, like `set_my_rsvp`), attention kind `payment_claimed`, and `get_money_summary` shows claims.
- **Effort:** M.
- **Conflicts:** none. Tracking only. DESIGN §3 money rules gain one line: claims don't count as paid.

#### M8. Bring a friend (+1 by name)

- **Friction removed:** "can I bring my roommate?" is the most common pickup message. Partiful has +1s with an optional name requirement.
- **Behaviour:** after answering In on a link, "Bringing someone? Add their name" adds them as a person (deduplicated by name like `join_by_link`), sets them in, and notes "with Sam" on the RSVP. They count toward capacity, coverage and attendee splits, because a +1 who plays pays like anyone else. There's a per-event or per-series toggle and a limit (default 1 per answer). Over capacity, they join the waitlist.
- **Where:** `join_by_link` gains `guestOf`. The same goes for `/p` through a new player-only `bring_guest`. Settings toggle on event and series (`update_event` and `update_series` fields, MCP included).
- **Effort:** M.
- **Owner call:** player links can't add people to the crew today; only shared links can (ADR 0013). The rate limits from `join_by_link` apply.

#### M9. Post-game recap draft

- **Friction removed:** the after-party ritual (Partiful's photos, follow-up blasts) for rec volleyball is "thanks all, it's $12 each, same time next week?". Three things to look up, then type.
- **Behaviour:** `draft_recap` returns "Good game! 10 played. Court $120 → $12 each, Venmo @maya (link). Next: Thu 7pm, RSVP: …". It offers to finalise a still-draft charge first. The series or event can store a **shared album link** (label plus URL, like the chat link) that the recap includes, instead of hosting photos.
- **Where:** `src/domain/chatUpdate.ts`, a new read command `draft_recap` (+ MCP), an attention hook (after `charge_not_finalized` resolves), and the event page.
- **Effort:** S–M.
- **Conflicts:** none. It's a draft.

### Bigger bets

#### B1. Find a time

- **Friction removed:** "Sat or Sun this week?" threads. Partiful's Find-a-Time turns votes into RSVPs.
- **Behaviour:** a pickup can be created with 2–4 candidate slots (`events.status = "proposed"`, sharing a `pollId`). The shared link shows each slot with Works, Maybe or Can't. The captain picks one: it becomes scheduled, each vote becomes that event's RSVP, and the others are dropped. Coverage per slot ("Sun has a setter") is the volleyball-specific twist.
- **Where:** schema (additive), `create_event` with `candidates`, a new `pick_slot` command (consequential), link view, `/events/new`. New ADR.
- **Effort:** L.
- **Conflicts:** none, but it touches every place that assumes `scheduled | cancelled`.

#### B2. Opt-in push notifications for players (installed PWA)

- **Friction removed:** reminders and "you're off the waitlist" with no captain involved. This is the closest ocaptain could get to Partiful's texts without SMS.
- **Behaviour:** an installed player link or `/me` can opt in to Web Push for "game tomorrow", "you moved up" and "RSVPs close in 2h". Organizers choose which kinds their crew uses.
- **Where:** service worker (exists), push subscription table, VAPID keys, a scheduled job (the `/api/maintenance` pattern), DESIGN §8.
- **Effort:** L.
- **Owner call (explicit):** §8 rules out "in-app chat or notifications" and says ocaptain never sends messages itself. This would be ocaptain sending. Only consider it after M5 proves that drafted reminders aren't enough.

#### B3. Courtside check-in for open gym

- **Friction removed:** paper sign-in and "who was actually here" for pay-per-visit open gym. Partiful has guest check-in.
- **Behaviour:** the event page shows a QR code to the event's link in check-in mode. Arrivals tap their name, then **I'm here**, which marks attended. The `per_head` charge finalises over who checked in, not who said in.
- **Where:** a new RSVP field or table (`attendedAt`), a check-in command (`forLinks`), a split rule `even_checked_in` in `src/domain/money.ts`, and a QR (client-side lib).
- **Effort:** L.
- **Conflicts:** none, but it is a new money rule, so it needs an ADR 0003 addendum.

#### B4. A little personality

- **Friction removed:** none directly. Partiful's themes make the link feel worth opening. Previews (Q1) are where this pays off.
- **Behaviour:** crews pick an emoji and an accent from the existing blue and orange palette ramps. Events optionally get a cover emoji. Both appear in the OG card, the link header and the installed icon. The copy stays warm but never guilt-trips ("Can't make it. Thanks for saying.").
- **Where:** `crews` columns, `update_crew` (+ MCP), `opengraph-image.tsx`, `brand.tsx`.
- **Effort:** M.
- **Conflicts:** keep within the mockup rules (status is text plus colour; no red or green).

## 4. Don't copy

- **Phone number as identity, and SMS from ocaptain.** It's Partiful's core and the opposite of §8. It would also bring carrier registration, opt-out handling and per-message cost. Names on an honor-system link plus the group chat already beat it for a crew of 15.
- **Hiding details or the guest list until you RSVP.** It's the top complaint about Partiful, and it pushes people into fake maybes. Keep showing everything the link may show.
- **Guilt copy and echo confirmations** ("sorry you can't make it 😢", a text confirming the tap you just made).
- **Public discovery, guest approval, ticketing and in-app payment collection.** These are for parties and events. A crew is a known pool, and real payments are a §8 non-goal.
- **Comment walls, DMs and text blasts.** The group chat is the comment wall. Every attempt to move the conversation into ocaptain would fight the chat everyone already uses.
- **Hosted photo albums.** They bring storage, moderation and privacy work for little gain. Link an album instead (M9).
- **A "mutuals" graph across crews.** Suggesting people from other crews would leak who plays where (ADR 0012 keeps crews apart). Re-invite within a crew only (M4). _Revisited 2026-12-06 in a consent-only form: [community review](2026-12-06-community-review.md), ADR 0017 (accepted 2026-12-06: suggestions on by default, invite only)._
- **Removing "Maybe".** In volleyball a maybe is real information ("depends on work"). Chase it (Q7, M5) instead of deleting it.
- **Year-in-review stats and streaks.** Stats are a §8 non-goal, and attendance shaming is a bad look for rec sports.

## 5. Suggested order

1. **This week (S):** Q1 previews, Q2 share sheet, Q3 one-step link, Q4 and Q5 calendar with alarms, Q6 needs and spots. Together they make "post one link, people tap In" feel like Partiful.
2. **Next:** M3 paste-from-chat (the organizer-mode crews, which is most of them) and M5 reminder drafts (makes the agent story concrete).
3. **Then, with the owner:** M1 crew link and M2 remembered picks (one ADR), M6 auto-promote (closes DESIGN §9 Q1), M4 run it back.
4. **Park** B2 (push) until M5 has been used for a season.

Every item keeps parity: each new read or write is a command with an MCP tool and a UI. Q1, Q2, Q4 and Q9 are presentation over existing reads, so they need no new tool.

## Resolutions (same day)

The owner picked Q1–Q9, M1, M2, M4, M5, M7, M9 and B2. M3, M6, M8, B1 and B3 weren't picked; B4 runs in a separate session. Each feature has its command, UI and MCP tool (DESIGN §11), unit tests in `src/domain` and `src/core`, and the crew link has an e2e flow.

- **Q1** `/r/<token>` sets its title and description from the link, and `opengraph-image.tsx` draws a card: crew, game, when, counts (`src/lib/link-preview.ts`). Never names. A dead link gets a neutral card. `/p` gets a generic "Your games with <crew>". Not yet tried in real chat apps (TECH_DEBT).
- **Q2** Already offered the share sheet; now the RSVP link goes as the share `url` (and out of the text), Home's event cards have a one-tap Share (copy on desktop), and Who owes shares the Venmo link.
- **Q3** Already done before this pass ("Let players answer, and make the link").
- **Q4** "Add to calendar" on every player and shared-link card: one game's `.ics` (`/p`, `/r`, `/me` routes) or Google Calendar's add form. Per game only on `/r`.
- **Q5** `VALARM` one hour before (owner's change from two) in every `.ics` and feed; `CalendarSubscribe` says so, with the caveat about subscribed calendars.
- **Q6** `PlayerEvent.needs`, `spotsLeft`, `waitlistPlace`; cards say "Need: 1 S", "2 spots left" or "Full, waitlist open", and "You're #2 on the waitlist". No needs while nobody's in.
- **Q7** `buildUpdateText` names who hasn't answered and says when RSVPs close; `draft_chat_update` takes `nudge` (default on, also in MCP); the event page has a switch.
- **Q8** `paymentLink()` in `src/domain/money.ts`: owed lines get "Pay $12 on Venmo", `draft_who_owes` returns `payUrl`. The plain handle stays.
- **Q9** People who answered in the last 30 days come first, under "Answered lately"; the filter from 16 names stays.
- **M1** The crew link ([ADR 0014](../decisions/0014-crew-rsvp-link.md)), plus the owner's addition: `hideFromCrewLink` on events and series (command, "Keep off the crew link" on the edit forms, MCP input, migration). Hidden games stay answerable on their own links and player links.
- **M2** One signed cookie on `/r` remembers the picked name per crew (ADR 0014).
- **M4** `repeat_event`: copy, invite who was in (or everyone who answered, or nobody), drafts of its charges, optional RSVP link; undo deletes an untouched copy. Event page card; Home offers it the day after.
- **M5** `game_soon`, `maybes_pending`, `waitlist_spot` (plus `payment_claimed` from M7 and `recap_ready` from M9) in `get_attention` and Home, only where there's somewhere to post.
- **M7** `claim_paid` (player-only): "I sent it" is a claim, still owed until marked paid; organizers see it on the charge, in `get_money_summary.claims` and in Needs attention.
- **M9** `draft_recap` and album links on events and series; the event page shows the recap once the game has started and points to finalizing drafts first.
- **B2** Opt-in web push ([ADR 0016](../decisions/0016-web-push.md)), overriding DESIGN §8 for this only. Owner's calls: a GitHub Actions schedule every 15 minutes, "you moved up" sent right after the change, every kind on by default.
