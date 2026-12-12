# 0026: Coverage counts later choices, and a full lineup settles it

- Status: **accepted** (2026-12-11)
- Decided by: the owner ("it shouldn't show short if a full lineup is made. also, prelineup, if secondary positions cause no shortages it should just be a warning not a full error"); written up by Claude
- Replaces: the "deliberately simple heuristic, not optimal matching" line of DESIGN §5

## Context

Coverage counted only first choices. Seven in for six spots, with three outsides and one middle, read "short a middle" in orange, even though Diego (outside first, middle second) was spare and could play it. The detail even said "Diego can cover". Captains saw an error they had to explain away, on the event page, on Home and in Needs attention.

Worse, it stayed "short" after the captain built a lineup that put someone who's in on every spot. The lineup said "Checks OK" and Who's coming still said "Short".

## Decision

**Later choices fill gaps before anything is short.** `computeCoverage` places first choices on their own spots, then finds an exact assignment (augmenting paths, a handful of spots) for the required spots still open, from players who list that position later or list none (play anywhere). A filled spot is never given up to fill another, so a later choice is only used when it doesn't open a gap elsewhere.

- A position filled that way is **flex-covered** (`flexOnly`): a soft warning. Pale orange chip "MB 1/2 · flex", and "Later choices: Diego can cover middle." under the chips. It isn't short: no Needs attention item, no "NEED" in the chat draft, no "Ask a sub", and the list folds as full.
- **Short** means nobody who's in can fill the spot. Needs attention says who could cover but is needed elsewhere.
- With the single-middle rule on, the system with fewer open spots still wins. On a tie, the one leaning less on later choices wins, so one middle in still reads "Middle typewriting", not "MB 1/2 · flex".

**A full lineup settles it.** Any lineup with someone who's in on every required spot (no empty required spot, nobody who isn't in, nobody twice, a system the game allows) makes coverage not short, in that lineup's system (`byLineup`). Off-position and coed checks stay on the lineup itself. When someone in it drops, the lineup stops counting and coverage goes back to who's coming.

## Trade-offs

- Coverage is no longer "first choices only", so a captain can't read the chip count as the whole story. The chip still shows first choices (`1/2`); "flex" and the line under it say the rest.
- Someone with no positions now covers any position (they "play anywhere", as `suggest_lineup` already assumed). Six people with no positions in a 5-1 read as covered with warnings, not short everywhere.
- The attention feed and agents see the same: `CoverageView` gains `filled`, `flexOnly` and `byLineup`.
