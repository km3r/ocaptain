# 0021: The waitlist moves up by itself while RSVPs are open

- Status: accepted (2026-12-09)
- Amends: [ADR 0016](0016-web-push.md) (`moved_up` now also follows an automatic move), DESIGN §9 Q1 (answered)
- Decided by: the owner (build auto-promote before sharing ocaptain with crews beyond their own; tech-debt review 2026-12-09) and Claude (the rules below)

## Context

Until now a full event's waitlist only moved when an organizer moved someone by hand. Needs attention said when a spot opened (`waitlist_spot`) and the player got "you moved up" if they had notifications on. That works for one captain watching their own crew; it doesn't for a captain who shares a link and isn't watching at 11pm when someone drops. A waitlisted player's place was also ordered by when their RSVP row last changed, so editing a note sent them to the back of the line (TECH_DEBT).

## Decision

**When a write opens a spot on an event with a capacity, the first in line moves up to in, in the same write.** A spot opens when someone who was in leaves `in` (maybe, out, or anything else) or when the capacity goes up or is cleared. Then every open spot fills, first in line first (so spots an organizer left open by hand before this fill too once one more opens). Swapping one person out and another in opens nothing. The rule is pure, in `src/domain/waitlist.ts` (`promotions`), with unit tests.

- **Always on, no setting.** Players already read "you're #2 on the waitlist" as a promise; first come, first served is what a waitlist means, and it's what organizers did by hand. A setting would be one more thing to learn for a behaviour almost nobody would turn off (complexity review: no new option unless it's needed). An organizer who wants someone else in can still set anyone, and Undo is one tap.
- **Only while RSVPs are open**: before the game starts, before the RSVP deadline, and not on a cancelled event (the same window in which players can answer on a link, `selfRsvpBlock`). After that, someone moved up couldn't change their answer on their link, and the captain may be settling lineups; Needs attention's `waitlist_spot` still says a spot opened and who's next, and the captain moves people by hand.
- **An explicit answer wins over the line.** People named in the same `set_rsvps` call are never promoted by it: an organizer who sets someone to waitlist in the same breath as dropping another means it.
- **Where it runs**: `set_rsvps` (and so `set_my_rsvp` and `answer_by_link`, which go through it) and `update_event` when the capacity changes, via `promoteFromWaitlist` in `src/core/commands/waitlist.ts`. Other writes don't change who's in on an existing event (`repeat_event` copies people as invited; joining from an invite only adds).
- **One write, one activity row, one undo.** The promotion happens in the same transaction as the drop. `set_rsvps` lists promoted people in `changes` with `promoted: true`, and its summary adds "Lena moved up from the waitlist"; `update_event`'s summary does the same. Undo puts both back: the person who dropped returns to in, and whoever moved up returns to the waitlist in the place they had. Undo itself never promotes; it restores.
- **"You moved up"** (`moved_up` push, ADR 0016) is queued in the same transaction for each person moved up, whoever's write caused it (an organizer, an agent, a player, a shared link), if the crew has the kind on and they turned notifications on. Commands still never send: `src/lib/run.ts` flushes after `set_rsvps` and now `update_event`; player and shared-link actions and `/mcp` already flushed after every write.

**The line's order is when someone joined it.** A new column, `rsvps.waitlisted_at`: set when someone becomes waitlisted, kept while they stay waitlisted (a new note, tapping In again), cleared when they leave the waitlist. Ties (several people waitlisted in one write) go by name, then id. Rows without it fall back to `updated_at`: the migration backfills current waitlists from `updated_at` (their place doesn't change), and rows written by the old code during a deploy (migrations run before the new code is live, ADR 0010) still sort. `get_event`'s RSVPs now carry `waitlistPlace` and list the waitlist in line order; the event page shows "#1 in line".

## Consequences

- A captain who shares a link doesn't need to watch it: a drop on a full game fills itself, and the player who moved up hears about it if they opted in. The captain sees it in Activity (and can undo it).
- The person who moved up might not be able to come anymore. They can say so on their link while RSVPs are open, which moves the next person up. We don't ask them to confirm first: that would need a hold-and-expire flow and more messages, which DESIGN §8 avoids.
- `waitlist_spot` items mostly disappear: while RSVPs are open the spot is filled at once. They still show after RSVPs close, and when an organizer waitlisted someone on purpose with spots open.
- Promotions can surprise an organizer who used the waitlist as a bench. Undo fixes the one case; the help page and the player copy say how it works.
- A waitlisted player who taps In again when a spot happens to be open (only possible when an organizer left one open on purpose) still gets in directly, as before.
