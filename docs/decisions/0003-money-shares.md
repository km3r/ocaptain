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
- Re-split rules (what happens to someone who already paid more than their new share) need a decision when M3 lands. Tracked in TECH_DEBT.
