# Code review: the ideation features branch (2026-12-05)

Scope: `git diff origin/main...HEAD` on `claude/ideation-features-af533d` after merging main (B4, PR #11): crew RSVP link, remembered picks, run it back, recap, payment claims, reminder attention kinds, web push, link previews, calendar. Six passes: logic, ordering, practices, security, magic values, patterns. The riskiest paths got the closest read: push delivery, the merge seams, and anything that writes from a link.

## High

**Push could send the same notification twice.** `src/core/push.ts` `deliverPending`. Pass: logic (race).
Two runs could both select a pending row and both send it before either wrote `sent_at`: the `after()` send behind `set_rsvps` and the 15-minute scheduled run, or two quick `set_rsvps` taps in one crew. Players would get "You're in" twice.
_Fixed:_ each run claims a row before sending it (`push_deliveries.claimed_at`, a 5-minute lease, set with a conditional `UPDATE … RETURNING`). A run that loses the claim skips the row. A failed send releases the claim for the next run. Test: two overlapping runs, one send.

## Medium

**Notifications for cancelled games still went out.** `deliverPending`. Pass: ordering.
A reminder queued before a game was cancelled was still sent on a retry. So was an "RSVPs close soon" retried after the deadline.
_Fixed:_ the run drops a notification when its game is cancelled or started, or when it is `rsvp_closing` and the deadline has passed. It is counted in `dropped`. Test: cancel, then deliver.

**A missing `PLAYER_LINK_SECRET` deleted every link device.** `deliverPending`. Pass: practices.
The code read `process.env` directly and treated a missing secret like a revoked link, so it deleted the subscription. A misconfigured deploy would have silently unsubscribed every player-link device.
_Fixed:_ the secret now goes through `playerLinkSecret()`. With no secret the device waits; only a link that was turned off (`playerToken` null) removes it. Test: secret off, then back.

**The scheduled run loaded whole tables.** `planScheduled`. Pass: patterns/efficiency.
Every run loaded every crew, every person, every series and every roster row.
_Fixed:_ the run loads only the games in the window, then those games' crews, series, answers and regulars, then subscriptions and people among those candidates.

**Run it back dropped the cover emoji.** `src/core/commands/repeat.ts`. Pass: logic. This was a seam with B4, which landed after `repeat_event`.
_Fixed:_ the copy keeps `coverEmoji`. Test added.

## Low

- **Unscoped stale delete on every `/mcp` POST** (`deliverPending`). The flush after each MCP request deleted stale rows across all crews. _Fixed:_ the delete is scoped to the crew when a crew is given. Each MCP POST still costs one indexed select when the queue is empty, which is acceptable.
- **`/api/push` is a GET with side effects.** It is bearer-protected and called only by the workflow, matching `/api/maintenance`. Left as is, for consistency with the existing housekeeping route.
- **`/r/[token]` `generateMetadata` has no rate limit of its own.** It runs in the same request as the page, which is limited; the OG image route has its own limit. Left as is.

## Looked at, no change

- `claim_paid`: player-only, finalised charges only, refuses paid shares. Undo restores the previous claim, and `unmark_paid` clears the claim too.
- `webpush.ts`: the RFC 8291 vector reproduces byte for byte, VAPID verifies, and only allowlisted push hosts are called (no SSRF).
- `PushToggle`: unsubscribes the browser when the server refuses.
- Merge seams: the schema, `schemas.ts`, `update_series`/`update_event`/`update_crew` patches and the link preview all carry both sides (B4 look and the ideation columns).

## Summary

The branch is in good shape: commands, UI and MCP stay in step, and every new write records activity. The real issues were all in push delivery, the one place ocaptain sends anything itself:

1. Double sends under overlap.
2. Sends for cancelled games.
3. A config mistake that would have wiped devices.

All three are fixed and tested. The migration is still a single additive `0014`, regenerated with `claimed_at`.
