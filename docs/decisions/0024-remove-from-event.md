# 0024: Removing people from an event

- Status: accepted (2026-12-10)
- Decided by: the owner (a way to clear invites once a game has the people it needs) and Claude (delete the row, roster regulars stay, one command for one person or all unanswered)

## Context

Captains ask more people than they need: "Add people… as Invited", Run it back, subs for a league game. Once the game has enough, the people who never answered keep showing as "no answer": in the RSVP list, the count, the chat update's nudge and the `maybes_pending` / `rsvp_deadline` reminders. The only way out was setting each of them to Out, which is wrong (they didn't say no), shows them under "can't", and takes one popover per person.

## Decision

**Removing someone deletes their RSVP row for that event**, so they're back where they were before anyone asked: not on the list, not counted, not nudged. Nothing about them is kept per event.

- **Command `remove_rsvps`** (`rsvp` scope, like `set_rsvps`; idempotent; not consequential; undoable). Either `people` (names or ids) or `unanswered: true` (everyone still invited with no answer). Organizers and their agents only: not `forPlayers` or `forLinks`. Records activity and bumps the event `version`. Cancelled events are refused, like `set_rsvps`.
- **Any status can be removed by name**, not only invites: it also fixes "added the wrong Sam". Removing someone who was in on a full event moves the first on the waitlist up (ADR 0022), in the same write, and undo puts them back in line.
- **Series regulars who haven't answered can't be removed one game at a time.** They're on the list through the roster, not a row, so deleting has nothing to delete. Naming one is `rejected` with what to do instead (set them out, or change the roster); `unanswered` skips them and returns their names in `keptRegulars`. `get_event` RSVPs carry `fromRoster` so the UI and agents can tell.
- **Undo** reinserts the rows as they were (status, note, who set it, when, waitlist place) and puts anyone promoted back on the waitlist. It refuses (`conflict`) if a removed person has answered again since, or a promoted person moved.
- **Links stay open.** A removed person can still answer on a player link or the shared link while RSVPs are open, like anyone in the crew (ADR 0018). Removing tidies the captain's list; it doesn't ban anyone.
- **UI:** on the event page, "Remove the N with no answer" under the list when there are unanswered invites (regulars excluded), and "Remove {name} from this game" at the bottom of a person's status popover. No confirm: both are undoable from Activity, and the result says so.

## Alternatives considered

- _A new `removed` status_: keeps a record and could hide a roster regular from one game, but every reader of RSVP statuses (counts, coverage, player view, attention, chat drafts, recap, lineups, merge) would need to learn it, and the schema's status type changes. Not worth it for tidying a list.
- _Set them Out_: already possible, but wrong ("can't" is something people say), and it shows them in the "can't" fold.
- _Per-game roster skips_ (a table of "regular, not this week"): would let a captain drop a regular from one game. Waiting for someone to ask; for now Out or the roster covers it.
- _Only invites can be removed_: simpler rule, but then a wrong add still needs Out.

## Consequences

- One more write command and MCP tool; parity holds (command, UI, tool).
- Removed people leave no trace on the event besides the activity entry.
- Regulars on a league game still show as "no answer" until they answer or are set Out.
