# 0021: Dismissable reminders in Needs attention, for the whole crew

- Status: accepted (2026-12-09)
- Decided by: the owner (reminders should be dismissable before other crews use the app; TECH_DEBT review 2026-12-09) and Claude (per-crew scope, which kinds, storage)

## Context

`get_attention` (DESIGN §11.5) powers Home's "Needs attention" card and agents' briefs. Two of its kinds are plain reminders to post something: `game_soon` ("send a reminder?", the day before) and `recap_ready` ("post a recap?", up to two days after). Once someone has posted the message they're noise, but they couldn't be dismissed: they stayed until the game started or two days after it. The TECH_DEBT row assumed dismissing needed per-organizer state.

## Decision

**Dismissing is per crew, not per organizer.** A reminder is about a message to the crew's chat: when one captain (or their agent) has sent it, it's done for every captain. Per-organizer state would keep telling a co-captain to send a reminder that was already sent, which is the noise we're removing. It's also simpler: an agent acts for a user, but a crew-wide row doesn't need to know which.

- **Only `game_soon` and `recap_ready`.** They're the low-severity reminders. Everything else describes a problem (`short_positions`, `unpaid`, `no_lineup`, `charge_not_finalized`) or a chase that can turn urgent (`maybes_pending`, `rsvp_deadline`, `waitlist_spot`), and goes away when it's resolved. `payment_claimed` goes away with `mark_paid`. Items carry `dismissable` so the UI and agents don't hard-code the list (`DISMISSABLE_KINDS` in `src/domain/attention.ts`).
- **Keyed by kind and event**, so the next game's reminder still shows, and a game's `recap_ready` is separate from its `game_soon`.
- **Bound to the event's start.** The row stores `event_starts_at`; the dismissal holds only while the event still starts then. Moving the game brings the reminder back, since the crew needs to hear about the new time. Dismissing again updates the row.
- **Command `dismiss_attention_item`** (`schedule` scope, in the default agent scopes; idempotent; undoable, the undo deletes the row). It records activity like every write. There is no row `version` to bump: the row is never edited, only made or removed, and nothing previews or confirms against it. No separate "undismiss" tool: `undo` covers it, and dismissing again after a move is the same call.
- **Storage:** `attention_dismissals` (`crew_id`, `event_id`, `kind`, `event_starts_at`, `dismissed_at`; primary key event + kind), cascading with the crew and the event. New table only, so the migration is backward compatible (ADR 0010). `/api/maintenance` deletes rows a month after their game's start.
- **UI:** a **Dismiss** text button (44px) beside each reminder in Home's card, outside the row's link. No confirm: it's undoable from Activity and only hides a nudge.
- **Pushes:** captains' urgent pushes never included reminders (`URGENT_ATTENTION`), so nothing changes there.

## Alternatives considered

- _Per organizer_ (`user_id` in the key): each captain clears their own list. Keeps a reminder in front of a co-captain after it was sent, and an agent's dismissal would only clear its user's list. Worth revisiting only if crews with several captains say they want their own lists.
- _Per device_ (localStorage, like Home's "I don't play" card): no server state, but agents couldn't dismiss and the list would differ between a captain's phone and laptop.
- _Dismiss any low or medium item_: hides real problems (an unpaid share, a spot opening) that should be fixed, not hidden.
- _Key by kind and event only_: a moved game would keep its old dismissal and nobody would be reminded of the new time.

## Consequences

- One captain dismissing hides the reminder for all captains, without asking. Activity shows who did it, with Undo.
- An agent that sends a reminder can dismiss it, so the next poll and the captains' Home agree.
- One more crew-scoped table, pruned monthly.
