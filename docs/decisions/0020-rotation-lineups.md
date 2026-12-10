# 0020: Lineups as a starting rotation plus serve order; single middle swaps with a rotating libero

- Status: accepted (2026-12-09). Supersedes the slots, rotation and coverage parts of [ADR 0004](0004-typewriter-system.md); the per-lineup system and the house rule stand.
- Decided by: the owner (behaviour: pick a starting rotation 1-6, place in order from right back going counter-clockwise, everyone rotates clockwise, single middle means a libero in the second middle's spot, no FLEX, rotation 2 = one turn after rotation 1) and Claude (model, migration)

## Context

The owner found the lineup builder broken against how a team actually lines up. Captains think "we start in rotation 3, and the order is setter, outside, middle, opposite, outside, middle", not in zones. The single-middle model from ADR 0004 (a middle walking 4 → 3 → 2, a positionless FLEX, a 15-rotation cycle) wasn't what their league plays: with one middle, the libero takes the second middle's spot in the order and the middle stays at the net. Who's coming also still said "short a middle" with the house rule on, for two reasons: a lineup's system overrode the rule, and the libero couldn't fill FLEX.

## Decision

- **Serve order is rotation 1.** Every format's rotation slots are listed in serve order, which is where they stand in rotation 1: zone 1 (right back), then counter-clockwise 2-6. 5-1 is `S, OH1, MB1, OPP, OH2, MB2`; 6-2 is `S1, OH1, MB1, S2, OH2, MB2`. Both keep the `L` libero box for standard lineups. (Before, the middles were `MB2` then `MB1`; the migration swaps them so nobody moves zone.)
- **A starting rotation per lineup.** `lineups.start_rotation` (1..n, default 1). Rotation k is k-1 clockwise turns after rotation 1, so rotation 2 has the setter middle back. The builder picks it with a 1-6 control and shows the court there; ← / → preview the rest. `upsert_lineup` takes `startRotation`; templates carry it.
- **Single middle = one middle and a rotating libero.** The system's slots are `S, OH1, MB1, OPP, OH2, L`: the second middle's spot becomes `L`, which rotates like anyone, and the libero box goes away. Middle and libero stand opposite, so one is always front row; when the rotation would put the middle in the back row, the two trade places (`zonesForRotation`). Everyone else moves one zone clockwise every rotation. Six rotations, not 15. No FLEX.
- **Switching system keeps slot keys.** `L` means the libero in both systems; going to single middle benches whoever is in `MB2`.
- **Coverage ignores lineups.** Who's coming is about who's coming: with the house rule on, coverage tries both systems and takes the one with fewer gaps, whatever the lineups' systems. A libero spot is never "short" in coverage (anyone can play it; it counts toward the headcount), so one middle plus five others is covered.

## Alternatives considered

- _Keep zones as the placement model_: what was there; captains didn't recognise it.
- _Store the order and derive keys_ (slot 1..6): cleaner, but every stored lineup, template, tool description and agent prompt names keys like `OH1`; renaming two keys was enough.
- _Rotation numbered by the setter's zone_ (rotation 6 = setter in 6): the owner chose consecutive numbering.
- _Show the libero in the front row when the order puts it there_: illegal in play; the trade is what teams do.

## Consequences

- Migration `0018_rotation_lineups.sql` adds the column, swaps `MB1`/`MB2` in standard lineups and templates, and turns `FLEX` into `L` (when the lineup has no libero) or drops it. Old code running against migrated rows during a deploy shows the middles swapped and an empty FLEX: cosmetic.
- Undo entries written before the migration still hold the old keys; undoing one restores them (TECH_DEBT).
- `FLEX_KEY`, `TYPEWRITER_PATH`, `rotationCycle` and `frontRowLock` are gone; `rotationCount`, `firstSlotZone`, `ZONE_NAMES` and `LIBERO_KEY` replace them.
