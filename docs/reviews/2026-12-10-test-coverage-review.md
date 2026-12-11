# Test coverage review (2026-12-10)

Owner's question: where does the automation suite leave functionality, edge cases and flows untested?

How this was measured: a one-off `vitest run --coverage` with `@vitest/coverage-v8` 5.1.2 (installed with
`--no-save`, so `package.json` is unchanged), every `it`/`test` title read, the 20 Playwright flows read in full,
and the 87 server actions and every route handler checked against them. Line numbers are as of `d4acdca`.

## The numbers

| Layer                                     | Line coverage (unit)        | Notes                                                |
| ----------------------------------------- | --------------------------- | ---------------------------------------------------- |
| `src/domain/`                             | 98.7%                       | Almost every file 100%; branches 83–100%             |
| `src/core/commands/`                      | 95.6%                       | Branches mostly 74–89%: the misses are edge cases    |
| `src/core/` (account, push, community, …) | 93.4%                       | `push.ts` 89% lines, 74% branches                    |
| `src/core/mcp/`                           | 100%                        | In-process only: the HTTP auth in front of it is 0%  |
| `src/lib/`                                | 38.1%                       | **0%** for session, run, mcp-auth, player, rsvp-link |
| `src/app/`                                | 2.6%                        | Server actions and routes: e2e only                  |
| **Total**                                 | 58.7% lines, 47.9% branches | 64 files, 872 tests, about 14 s                      |

E2E: 20 flows, one Chromium phone project, one shared database, one worker.

## What holds up

- **Rules are tested where they live.** Money splitting and resplitting, coverage, lineups and the single-middle
  system, recurrence across DST, time zones (gaps, overlaps, both sides of UTC), waitlist promotion, ICS folding and
  escaping, and merge planning all have pure unit tests, including the invariant "a total never changes".
- **Registry-wide guarantees** (`guarantees.test.ts`): every command is refused without its scope, works with the
  default scopes, returns plain JSON, and never leaks `lineupCategory` or contact details. A new command can't skip
  them, because it fails until it has a sample input.
- **Agent plumbing**: idempotency replay, preview → confirm tokens (actor binding, expiry, stale state), rollback
  on failure, and activity attribution.
- **The e2e flows pick the risky glue**: multi-crew labelling and stale-tab writes, co-captain join, claiming a
  player link, shared and crew links with remembered picks, link replacement, edit conflicts with drafts, merge,
  played-with invites, and the closed Better Auth endpoints.

## Gaps, most important first

### P1: security boundaries and money, untested or only by hand

1. **`/mcp` over HTTP (`src/lib/mcp-auth.ts`, 0%).** Nothing automated sends a bearer token to the real route.
   Untested: a personal token resolving to its grant, a revoked token getting a 401 with `WWW-Authenticate`, and the
   whole OAuth branch: missing `crew_id`, consent withdrawn, or the user no longer a member of the crew. Also the
   CORS headers, and the `mcpIp` limit returning 429. `npm run mcp:smoke` covers this by hand and isn't in CI
   (TECH_DEBT says so).
   _Test:_ an e2e that makes a token in Settings → Advanced → Agents, POSTs `tools/list` and one read to `/mcp`,
   revokes the token, and expects a 401. Then a unit test of `withGrant`'s OAuth callback with stubbed claims for
   the three refusals.

2. **Who acts in which crew (`src/lib/session.ts`, `run.ts`, `player.ts`, `rsvp-link.ts`, all 0%).** CLAUDE.md
   calls these the only places that decide identity. E2E covers the happy paths: the switcher, and a stale tab of
   the user's own crew. Untested: a form stamped with a crew the user isn't in (forged, or the user was removed)
   must get `NOT_YOUR_CREW` and write nothing; `requireCrewAt` for a record in a crew the user left;
   `requirePlayer` for someone else's `personId` (`/me/[personId]/e/[eventId]/game.ics`); and a tampered picks
   cookie on `/r` falling back to the name list.
   _Test:_ move the decision in `actingCrew` / `requireCrew` into a pure function (memberships, cookie, stamp →
   crew or refusal) and unit-test it. Add one e2e: the owner removes a co-captain whose tab is still open, and that
   tab's next save is refused.

3. **No e2e for any money write.** `money.tsx` (381 lines) and six actions: add, update, delete, finalize
   (preview → confirm), resplit, and set paid. Nor for the player side of "I sent it" (`playerClaimAction`,
   `myClaimAction`, `linkClaimAction`). The rules are unit-tested; reading amounts from forms isn't (per-person
   custom amounts, per-head versus even split, `$1,200.50`).
   _Test:_ one flow. Add a court fee, Lock amounts, check the preview, confirm, then the player taps "I sent it" on
   their link, the item shows on Home, and the captain marks it paid.

4. **No e2e for lineups.** `LineupBuilder.tsx` (567 lines, the biggest client component), the new `CourtView`
   (changed in #41), and seven actions: new, save, undo save, make primary, delete, and save/apply/delete template.
   _Test:_ new lineup → Suggest → move a player → save → Undo → make primary → save as template → apply it to
   another week.

5. **Cron routes.** `/api/push` and `/api/maintenance` check `CRON_SECRET` with a timing-safe compare and answer
   404 without it. That is untested, and `runPush` (`push.ts:906-912`, which plans, delivers and sums the report)
   has never run as a whole. The e2e server already sets `CRON_SECRET`.
   _Test:_ request each route without the header, with a wrong one, and with the right one (expect 404, 404, then
   JSON). Add a unit test of `runPush` with a stubbed sender.

6. **The two promises behind consequential writes, in the UI.** Cancelling an event (`CancelEvent` /
   `ConfirmForm`: preview, then confirm) and Undo from Activity (`undoAction`) have no e2e. They are how a captain
   recovers from a mistake.

### P2: edge cases in core (uncovered branches)

**Undo after someone else changed things.** These refusals exist so an undo never overwrites newer work, and most
have no test:

- `update_series` undo is never run at all (`series.ts:475-485`).
- The undo of `add_charge` (`money.ts:593-598`), and the undo of `claim_paid` with its "marked paid since" refusal
  (`money.ts:1256-1266`).
- The `set_series_roster` undo conflict (`series.ts:350`), the `set_primary_lineup` undo conflict
  (`lineups.ts:421`), and the `update_person` undo conflict (`people.ts:266`).
- `delete_lineup_template` undo when the name was taken again (`lineups.ts:467`), and the conflict when crew
  settings changed again (`crew.ts:257`).
- Payments changed between a preview and mark or unmark paid (`money.ts:1152`, `1204`).

**`expectedVersion` on RSVPs and charges.** It is tested for people, series, venues, lineups and events, but never
for `set_rsvps` or `remove_rsvps` (`rsvps.ts:148`, `279`), and never for a charge write (`money.ts:307`).

**`update_event` fields.** A changed title, a venue changed by name, and a moved or cleared RSVP deadline
(`events.ts:282`, `297`, `312`). A new deadline changes who can still answer and whether the waitlist moves by
itself, and no test changes one on an existing event.

**Input checks that are never hit:**

- `list_events` with `to` before `from` (`events.ts:53`).
- An ambiguous venue name (`resolve.ts:107-114`).
- A rotation out of range (`lineups.ts:329`), clearing a spot through a patch (`319`), a lineup on a cancelled event
  (`284`), and single middle on a format without it through `upsert_lineup` (`220`, `299`).
- A charge with neither or both of `eventId` / `seriesId`, or one that isn't found (`money.ts:341`, `554-566`), and
  an even split of $0 (`523`).

**What a player sees:**

- A per-head cost line (`players.ts:471`).
- An estimate for a series charge (`369-372`).
- A cancelled game they had said In to (`332`).

**Community:**

- Accepting an invite brings back an archived linked person, "Came back from an invite" (`community.ts:594-596`).
- Name collisions get "Name (2)" (`547-551`).
- Declining an invite without hiding the captain (`423-427`).
- The "From your other crews" list (`441-451`).

**Push:**

- A crew that turned `game_reminder` or `rsvp_closing` off (`push.ts:465`, `491`).
- Series regulars who never answered getting "RSVPs close soon" (`499`).
- Account devices answering `gone` or `failed` (`742`, `891-894`).
- The cap on account devices (`228`).

**Execute:** two identical requests with the same idempotency key at once. The second hits the UNIQUE constraint
and should replay the first (`execute.ts:177-178`, `288-291`). Concurrent retries from agents are exactly this
case.

**Domain:**

- The "N more players" line for a positional format that is short on headcount only (`chatUpdate.ts:32`,
  `attention.ts:155`).
- The warning text for an unknown spot or a player in two spots (`lineup.ts:157-169`).
- The `parseCents` guard for amounts too large to store safely (`money.ts:145`).

### P3: suite health and structure

1. **E2E tests share one database and change the seed.** They archive a series, merge Sam, replace links and remove
   RSVPs, so later tests run on what earlier ones left. Today that works because each test picks its own events and
   is written to survive a retry. As the suite grows, one test can break another, and nothing checks the order.
   Consider a crew per spec file (the server already seeds by function), or at least a comment in each test naming
   the records it owns.
2. **CI doesn't measure coverage.** Add `npm run test:coverage` (with `@vitest/coverage-v8` as a dev dependency)
   and thresholds on `src/domain` and `src/core` (lines 95%, branches 85%), so a feature that lands without its
   tests shows up in the PR.
3. **One browser.** Chromium at phone size only: no WebKit, though iPhone Safari is a main player device, and no
   desktop size for captains (TECH_DEBT already lists this). A `webkit` project for the link and player flows alone
   would catch most Safari breakage.
4. **No accessibility checks**, despite DESIGN §6.1 (touch targets ≥ 44px, status shown as text plus colour).
   _Test:_ an e2e helper that checks every visible button and link on Home, the event page, `/p` and `/r` is at
   least 44×44 px, plus `@axe-core/playwright` on the same pages.
5. **Pages that no test opens:**
   - `/series/new` (with `SkipDates`), `/events/[id]/money`, `/series/[id]/money`, and the lineup pages.
   - `/settings/crew` (time zone and look), `/settings/advanced`, `/settings/agents`, and `/connect`.
   - `/forgot-password` and `/reset-password`; nothing changes a password or signs out.
   - `/offline`, not-found, the error boundaries, and the Open Graph images.

   _Test:_ one smoke test that opens each route as anonymous, captain, player link and shared link, and expects no
   500 and no console error. It's cheap, and it catches a page that breaks after a refactor.

6. **No check that every public input has a rate limit.** CLAUDE.md says new public paths that take input need a
   limit, and nothing enforces it. A static test could list every `route.ts` and the action files under `src/app`,
   and fail unless each calls `overLimit` or `limitResponse` or is on a short allow list (health, manifest, auth).
7. **Migration backward compatibility.** CI checks that the schema and migrations match, and `db.test.ts` migrates
   an empty database. ADR 0010 needs more: the code now live must keep working on the new schema, and nothing
   tests that. A CI step could build `main`'s database, seed it, apply this branch's new migrations, and run
   `main`'s unit tests against it.
8. **Client form drafts** (`src/app/_ui/draft.ts`): 24% of lines and 9% of branches. Two e2e flows cover the main
   paths; the merge rules for a field "someone else saved since" deserve unit cases.

## Suggested order

| #   | Work                                                                                    | Size | Closes           |
| --- | --------------------------------------------------------------------------------------- | ---- | ---------------- |
| 1   | E2E: `/mcp` with a personal token, then revoked; cron routes with and without secret    | S    | P1.1, P1.5       |
| 2   | Pure crew-choice function plus unit tests; e2e for a removed co-captain's open tab      | M    | P1.2             |
| 3   | E2E: money (add → lock → "I sent it" → mark paid) and lineups (build → undo → template) | M    | P1.3, P1.4       |
| 4   | E2E: cancel with preview, then Undo from Activity                                       | S    | P1.6             |
| 5   | Unit: the undo-conflict and `expectedVersion` cases above                               | M    | P2               |
| 6   | Coverage thresholds in CI; route smoke test; rate-limit guard test                      | S    | P3.2, P3.5, P3.6 |
| 7   | WebKit project for link pages; 44px and axe checks                                      | M    | P3.3, P3.4       |

## Status (same day)

Every item above has a test or a check now. Writing them turned up six real problems, each fixed in its own
commit:

| Found by                    | Problem                                                                                                                                                                                            |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P2 unit tests               | Undoing `delete_lineup_template` after another template took its name left two templates of one name on the series.                                                                                |
| P3.6 rate-limit guard       | `resetPasswordAction` took a reset token and a password with no rate limit.                                                                                                                        |
| P1.4 lineup e2e             | "Saved · Undo" never showed after saving a lineup: the save remounted the builder (keyed on the version) and dropped the toast.                                                                    |
| The baseline e2e run itself | The demo seed made a game that had already started the "next" one on Thursday evenings, so the sub flow failed every week (fixed on `main` at the same time, 744226f; this branch takes that fix). |
| P3.4 axe                    | The event card's share button showed "Copy update" but was named "Share …" (WCAG 2.5.3); the series link was 20px tall.                                                                            |
| P3.3 WebKit smoke           | The time zone picker broke hydration on iPhones (React #418): Node's and Safari's zone lists differ.                                                                                               |

Where each item landed:

- **P1.1** `e2e/agents.spec.ts` (token and OAuth over real HTTP, Revoke and Disconnect); `src/core/mcp/grant.ts` with
  unit tests for every refusal.
- **P1.2** `src/lib/crew-choice.ts` with unit tests; the removed co-captain's open page in `e2e/recovery.spec.ts`.
- **P1.3** `e2e/money.spec.ts`. **P1.4** `e2e/lineups.spec.ts`. **P1.6** `e2e/recovery.spec.ts`.
- **P1.5** `src/lib/cron-auth.ts` (unit), `runPush` end to end (`src/core/push-run.test.ts`), both routes in
  `e2e/agents.spec.ts`.
- **P2** `src/core/commands/edges.test.ts`, plus additions to the community, execute and domain tests. Core branch
  coverage went from 82.4% to 85.2%.
- **P3.1** shared helpers in `e2e/helpers.ts`; each new spec says which records it owns. Kept as an accepted risk in
  TECH_DEBT.
- **P3.2** `npm run test:coverage` in CI with floors. **P3.3** the `iphone` project (`E2E_WEBKIT`) and its CI job.
- **P3.4** `e2e/a11y.spec.ts`. **P3.5** `e2e/smoke.spec.ts`. **P3.6** `src/app/rate-limits.test.ts`.
- **P3.7** `scripts/migration-compat.sh`, run on PRs. **P3.8** draft storage cases in `src/app/_ui/draft.test.ts`.
