# 0004: Single-middle "typewriter" as a per-lineup system, gated by a series house rule

- Status: accepted (2026-12-03); slots, rotation and coverage superseded by [ADR 0020](0020-rotation-lineups.md) (2026-12-09)
- Decided by: project owner (behaviour, scope), Claude (model)

## Context

Teams with only one middle want that player to stay at the net, walking the front row 4 → 3 → 2 and back to 4, while everyone else rotates. That isn't standard rotation, so it's a league house rule. The same team may want a normal 5-1 one week and this the next, or both as options for the same night.

## Decision

- A **lineup-level `system`** (`standard | typewriter`), not a new format. Formats stay "what the league plays". The system is "how we line up tonight", so Plan A and Plan C can differ.
- **Gated by `series.allowTypewriter`** (default off). Not allowed → `system_not_allowed` warning rather than a hard block, so a captain can still sketch it.
- Supported formats declare `typewriter: { middle, flex }` (5-1 and 6-2). `middle` gets `frontRowLock`, and `flex` becomes a positionless **FLEX** slot.
- Rotation: the middle walks `[4, 3, 2]`. The other five keep **serve order** and fill the free zones in zone order. This keeps one-step clockwise movement on every non-return step and guarantees all five serve in turn. The cycle is 15.
- Coverage uses the **primary lineup's** system.

## Alternatives considered

- _Middle locked at zone 3_: simpler, but not what the owner described.
- _Swap-legal version_ (middle subs out in the back row): it's standard rotation plus substitutions, so it's a later feature if wanted, not this one.
- _Keep the others on their standard zones and "skip" the middle_: breaks serve order at the carriage return (someone serves twice in a row).

## Consequences

- `lineup_slots` may contain `FLEX`. `switchLineupSystem()` moves the second middle's player between `MB2` and `FLEX`.
- The rotation stepper must use `rotationCycle()` (6 or 15), not a hard-coded 6.
- The libero has no auto-replacement in typewriter lineups.

## Addendum (2026-12): one-off events

Events with no series had no way to turn the rule on, so every single-middle lineup for a one-off pickup was flagged. `events.allow_typewriter` (nullable) now holds the rule for a one-off event; the rule in force is the event's own value, else the series', else off (`allowsTypewriter()` in `views.ts`). Series events can't set it (`update_event` refers you to `update_series`), so a series stays the one place its rule lives. `update_event` can also change the format, but only while the event has no lineups, since lineup slots are keyed to the format; a format without single middle drops the event's rule.
