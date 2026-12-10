# 0023: Merging two people in one crew

- Status: **proposed** (2026-12-09) and built (`merge_people`; People → a person → More options → Merge), for the owner to confirm before ocaptain is shared with other crews
- Proposed by: Claude, from the owner's tech-debt review (2026-12-09: "merging duplicate people is wanted before sharing the app")
- Builds on: ADR 0003 (money shares), ADR 0011 (`people.user_id`), ADR 0017 and its addendum (merge on joining)

## Context

One human can end up as two people on a crew's list: a captain types "Sam", then Sam adds "Sam R" on a shared link (ADR 0013, "Not on the list?"), or a co-captain adds them again. Both rows collect RSVPs, lineup spots, roster places and money. ADR 0017's addendum covers the common case before it happens (an invite links the account to the hand-typed person), and left "two rows that both have history" for later. The workaround was archiving one, which leaves half the history and money on a row nobody looks at.

A merge touches nearly every table that names a person: `rsvps`, `lineup_slots` (event plans and series templates), `series_roster`, `charge_shares`, `charges.collector_person_id`, `people.player_token` / `calendar_token` / `user_id`, `push_subscriptions`, `push_deliveries`, `activity.actor_person_id` and `crew_player_invites.person_id`. Money is the hard part: finalised shares are never silently recomputed (ADR 0003), and `charge_shares` has one row per charge and person.

## Decision

**`merge_people { keep, duplicate }`** is a consequential command (preview → confirm token), with an MCP tool and a "More options" fold on the person page ("On the list twice?"). The page's person is kept; to keep the other one, merge from their page. Pure rules are in `src/domain/merge.ts`.

1. **The kept person's name and details win.** Blank fields (nickname, positions, phone, payment handle with its visibility, notes, lineup category) are filled from the duplicate. The preview names filled fields but never values, and never the lineup category.
2. **RSVPs move.** Where both answered for one event, the **later answer wins** (what the human said last); a tie keeps the kept person's. Notes and `setBy` travel with the answer. A spot freed this way follows the usual waitlist rules; the merge itself promotes nobody.
3. **Rosters**: on a series once, as a regular if either row was.
4. **Lineup spots move.** In a lineup the kept person is already in, the duplicate's spot is **left empty**, so nobody plays two spots; the preview names it.
5. **Money moves as it is.** A share only the duplicate has moves with its amount, payment, claim and who marked it. **Two shares of one charge** (the human was counted twice) become **one line with both amounts**, paid if both were, so the charge still adds up and nobody's balance changes by a cent; the preview suggests a re-split if they should pay once. **If only one of the two is paid, the merge is refused**, since one line can't be half paid; the message says to re-split that charge without the unpaid share first (re-splits keep paid shares, ADR 0003). Charges the duplicate collects pass to the kept person.
6. **Account, link and feed**: if each row has its **own account, the merge is refused** (they may be two people; unlink the wrong one first, `unlink_account`). Otherwise the kept person's account, private link and calendar feed win and the duplicate's fill in where they have none; a duplicate's link or feed that can't move stops working, and the preview says so. Notification devices, queued notices, "who did what" in Activity and invites naming the duplicate move too.
7. **Active if either was**: an archived duplicate (the old workaround) can be merged; an archived kept person comes back.
8. **One `activity` entry; not undoable.** The preview ends with "A merge can't be undone". The duplicate row is deleted. The confirm token is bound to a hash of the whole plan, so a new RSVP or payment between preview and confirm needs a fresh preview.
9. **Scope `admin`** (it moves links, accounts and contact details), plus **`money`** when shares or collected charges move.

## Alternatives

- **Refuse any charge both have a share of.** Simplest, and nothing would be combined. But when both shares are paid there's no way out: re-splits never touch paid shares, so the two rows could never be merged. Combining keeps every amount and total as it was, which is what ADR 0003 protects.
- **Keep both lines of a doubled charge.** Needs a second share row per person, so a new key on `charge_shares` and every money reader learning that one person can owe twice. Too much for a rare case the captain can tidy with one re-split.
- **Undoable merge.** The undo data would be every moved row before and after, and after a merge people keep answering, getting marked paid and moved in lineups, so an undo would refuse almost at once, or put things back half right. A clear preview, one-way, is more honest. If merging the wrong people turns out to happen, revisit with a snapshot-based undo window (TECH_DEBT).
- **Archive the duplicate instead of deleting it.** Keeps an empty row that still matches by id and shows under archived people. Deleting is cleaner, and `charge_shares`' `ON DELETE RESTRICT` stops a merge that missed a share.
- **Merge by name automatically.** Two people called Sam are often two people. Merging is always the captain's call.

## Consequences

- New command `merge_people` (MCP tool by the registry); the parity, scope and privacy tests cover it. No schema change.
- The person page gains a "More options" fold; the merge's explanation lives in its "How this works".
- A device that picked the duplicate on a shared RSVP link is asked to pick a name again. A game reminder the duplicate already got may come once more for the kept person (its dedupe key names the person).
- Activity's older entries keep the duplicate's id in their input, so undoing one of them after a merge fails with "not found" and the captain makes the change directly.
- TECH_DEBT: the "No merge two people" row is gone; "a merge can't be undone" is added.
