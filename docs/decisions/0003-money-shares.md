# 0003: Charges have draft estimates and finalised, locked shares

- Status: accepted (2026-12-02), from the design review

## Context

Costs are split among attendees or a roster that changes until the event. Recomputing what people owe every time the list changes causes "why did my amount change?" disputes, and can rewrite amounts people already paid.

## Decision

- `charges.status = draft | final`.
- **Draft**: no `charge_shares` rows. Estimates are computed live (`splitCharge` over current attendees) and labelled "Est." anywhere players see them.
- **Finalise**: materialise shares with `splitCharge`. The collector's own share is settled at once (they paid the venue). Remainder cents go to the collector, so totals always reconcile.
- After finalising, shares change only through an explicit **re-split**, which keeps existing payments and is confirmed by the organizer.
- "Mark paid" records `marked_by`/`marked_at`, and the UI offers undo.

## Consequences

- The UI must distinguish estimate vs owed everywhere.
- Re-split rules were decided in M3 (below).

## Addendum (2026-12-03, M3): re-splitting, and who confirms payments

- **Paid shares are never changed by a re-split**, even for someone who has dropped out (any refund happens outside ocaptain). The rest of the total (even split), or the per-head amount, is divided among the participants who haven't paid. A re-split that would leave paid shares above the total, or nobody to split the rest with, is refused with a plain message. This means no top-ups or refunds to track, and nobody who has paid is ever told they owe more. The trade-off is that someone who paid early can end up paying less than a late payer after a re-split. We accept that: re-splits are rare and explicit.
- Finalize, re-split, mark paid and unmark paid are **consequential** commands (preview, then confirm with a token bound to the charge's `version`). In the UI, finalize and re-split show the preview with every share. **Mark paid and unmark are one tap**: the organizer's tap is the confirmation, so the server action previews and confirms in one go. Undo stays in Activity. Agents always see the preview.
- The collector's payment handle appears in money views and "who owes" drafts only when they opted in (`showPaymentHandle`), the same opt-in used for player links, or with `admin`.
