# 0027: The command pipeline owns membership, side effects, undo shape and account writes

- Status: **accepted** (2026-12-13)
- Decided by: the owner ("deal with items 2-6" of the [2026-12-12 architecture review](../reviews/2026-12-12-architecture-review.md)); written up by Claude
- Builds on: ADR 0005 (command layer), ADR 0011 (accounts), ADR 0016 (push), ADR 0017 (community)

## Context

`execute()` is the one way crew writes run, and tests that iterate over the registry keep it honest. The review found five places where a rule lived outside that pipeline, kept true only because each caller remembered it:

1. Account-level writes (joining, claiming, profile, hides, invites, devices, calendar link, samples) were plain functions called straight from pages and actions. Each had its own input checks, error type and rate limit, or none.
2. Sending push after a write was wired per adapter, with a hard-coded list of command names in `run.ts`.
3. Undo data was stored without a shape version, and four undos parsed it as "any object", then spread it into the row.
4. Rows below a crew (RSVPs, shares, lineup spots, …) carry no crew of their own, so only the code keeps them in one crew.
5. `execute()` trusted that an organizer or agent context named one of their own crews.

## Decision

**Membership in `execute()`.** For `user` and `agent` actors, `execute()` checks that a `crew_members` row exists before anything runs (one primary-key lookup). The adapters still decide which crew; a context built anywhere else now fails closed. The MCP grant check stays too, because it answers with a 401 that tells the client to reconnect.

**Side effects are reported, not remembered.** The push queue functions mark the transaction they wrote in (`noteQueued`). `execute()` takes the mark when the write commits, returns `pushQueued`, and calls the context's `onWrite` hook. Every context the app builds passes `afterWrite` (`src/lib/after-write.ts`). It sends what was queued, and after a player's or link holder's answer it plans captains' notices. A test checks every write command: `pushQueued` is true exactly when something was queued.

**Undo data has a shape version.** `activity.undo_version` stores the command's `undoVersion` (default 1; null for older rows means 1). `undo` refuses another version, and refuses data that doesn't parse, as "saved by an older version, can't be undone", instead of half-applying it. Undo schemas name their fields: patches are `z.partialRecord` over the columns the command may change, and a deleted charge is a full object schema. Bump `undoVersion` when a payload changes so an older one would be misread. Adding an optional field doesn't need a bump. A guarantee test runs every undoable command's sample, undoes it, and compares the crew's rows with how they were before. Three commands are listed as knowingly different, each with its reason.

**Cross-crew integrity is checked, not enforced.** `crossCrewRows()` (`src/core/integrity.ts`) finds any row whose parents sit in different crews. The undo guarantee runs it after every command and undo, and daily housekeeping (`/api/maintenance`, `db:prune`) logs anything it finds. Composite foreign keys would make this structural, but each child table would need a `crew_id` column and a migration. We'll add them only if the check ever fires.

**Account commands.** `src/core/account-commands.ts` defines `defineAccount` and `executeAccount(ctx: { db, userId }, cmd, input)`. Each command:

- validates its input with zod; the acting account never comes from input;
- counts a rate limit per account (`limit`, default `accountWrite`) before anything runs;
- returns a `CommandFailure` for expected errors, as `execute()` does;
- checks its own authorization. For example, `claim_from_shared_link` takes the link's token and checks that the link lists the person, rather than trusting a crew id from the caller.

The functions in `account.ts`, `community.ts`, `push.ts` and `sample.ts` stay the implementation. ESLint refuses imports of their writes in `src/app` and `src/lib`. Account commands aren't MCP tools: agents act in one crew, for an organizer.

## Trade-offs

- One more query per command for the membership check. It's a primary-key lookup, and the crew row is already loaded right next to it.
- `noteQueued` uses a module-level `WeakSet` keyed on the transaction object. That's implicit, but it means no command can forget to report what it queued, and the registry test catches a queue function that forgets to mark.
- A player's or link holder's answer now always plans captains' notices after the response, even when nothing became urgent. That's a few queries, after the response, and only when push is configured.
- Undo entries written before this change are read as version 1. Their shape is what today's undo code reads, so they still work. Data that doesn't match today's schemas is refused, where before it might have been half-applied.
- Account activity rows are still written by the implementation functions, without Undo (TECH_DEBT). Moving the audit into `executeAccount` would need a crew for each command; most account writes touch none, or several.
