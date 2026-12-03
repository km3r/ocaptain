# Design review — mockups v1

Date: 2026-12-02 · Reviewing: [ocaptain mockups canvas](https://claude.ai/artifact/VugtXAKYr87uHTCv1jfTSL) against `docs/DESIGN.md` v1.

Severity: **P1** must fix before building that screen · **P2** fix in the build · **P3** later or nice-to-have.

## What works

- **Coverage chips** answer "do we have a setter?" at a glance, from Home without opening the event. Keep them.
- **Copy update → chat** turns "link out" into a real workflow instead of a dead end. It's the feature most likely to get used weekly.
- **Locked shares + explicit re-split** avoids the classic "why did my amount change?" fight.
- **Tap-to-place lineup** works one-handed courtside. Plan A/B tabs map directly to how captains actually think ("if Ren comes…").
- Player link degrades cleanly: an organizer-tracked event shows status read-only, with no dead buttons.

## Findings

| #   | Sev | Screen  | Finding                                                                                                                                                                  | Resolution                                                                                                                                                  |
| --- | --- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | P1  | Event   | Tap-to-cycle RSVP (in→maybe→out→none) takes up to 3 taps and is easy to overshoot. It's fine for a demo, but frustrating at the real speed of copying from a group chat. | Tap opens an **inline 4-way segmented choice** on that row. One tap to open, one to set. _Applied to mockup._                                               |
| 2   | P1  | Player  | "You owe $12" for an event that hasn't happened yet. The pickup split isn't final until RSVPs close, so the amount can change.                                           | Show **"Est. $12 · final when RSVPs close"** until the charge is finalised. Only finalised shares count as owed. _Applied._ Added to DESIGN §3 money rules. |
| 3   | P1  | Model   | Showing the collector's payment handle to players is a privacy decision we never made.                                                                                   | Person setting **"Show my payment handle on player links"** (default off). The collector must opt in. Added to DESIGN §2.                                   |
| 4   | P2  | Home    | The filter chips omit Open gym, and four kinds plus "All" won't fit at 390px.                                                                                            | A horizontally scrolling chip row with all kinds. _Applied._                                                                                                |
| 5   | P2  | Money   | "Mark paid" has no undo, and a mis-tap silently records a payment.                                                                                                       | Toast with **Undo** for 6s, and the paid row shows who marked it and when.                                                                                  |
| 6   | P2  | Money   | The collector's own share is ambiguous: is it "paid"?                                                                                                                    | The collector's share is auto-settled at finalise ("Collector · paid the venue"). Encode in the split logic and test it.                                    |
| 7   | P2  | Lineup  | The coed check is static in the mockup. In the build it must be computed from on-court players and the series rule, and must never show a player's category.             | The domain function `checkLineup()` returns typed warnings. The UI only shows "Coed rule: N of min M".                                                      |
| 8   | P2  | Lineup  | Libero replaces a back-row MB, but the mockup doesn't show who it's replacing in the current rotation.                                                                   | Highlight the replaced player's tile with "L in" in the build.                                                                                              |
| 9   | P2  | Event   | Copy update should include the player link URL when self-RSVP is on ("RSVP here: …").                                                                                    | Add an "RSVP link" include-toggle to the sheet.                                                                                                             |
| 10  | P2  | All     | Orange "short/owes" and blue "in/covered" also differ in lightness (checked). Status is always text plus colour.                                                         | No change. Keep the rule for new components.                                                                                                                |
| 11  | P3  | Missing | Series setup (recurring generator), People list, Settings (RSVP mode) aren't mocked.                                                                                     | Low design risk: built from the same components. Mock only if the build surfaces questions.                                                                 |
| 12  | P3  | Home    | "Needs attention" can duplicate card warnings.                                                                                                                           | Keep both for now. Attention items are actionable sentences, cards are status. Revisit after real use.                                                      |
| 13  | P3  | Event   | Waitlist isn't shown anywhere.                                                                                                                                           | Pickup only: show a "Waitlist" group under the roster when capacity is hit. Manual promote (DESIGN open question 1).                                        |

## Model changes from this review

- `Person.showPaymentHandle: boolean` (default false).
- `Charge.status: draft | final`. Player-facing amounts in `draft` are labelled estimates.
- `ChargeShare.markedBy`, `markedAt` for paid audit and undo.
- Collector share auto-settles on finalise.

## Verdict

The direction is approved. P1s are resolved in the mockups and doc. Proceed to **M0** (scaffold, schema, domain logic + tests), which doesn't depend on open visual questions. Hold UI build (M1+) for owner feedback on the canvas.
