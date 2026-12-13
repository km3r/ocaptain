# ocaptain: notes for Claude (and humans)

Volleyball crew manager: events (league, tournament, pickup, open gym), RSVPs, position coverage, lineups, cost splits. Read `docs/DESIGN.md` first. It's the source of truth for behaviour.

@AGENTS.md

## Commands

- `npm run dev`: app at http://localhost:3000
- `npm run check`: typecheck, lint, tests. **Run before every commit.**
- `npm run test` / `npm run test:watch`: Vitest. `npm run test:coverage` adds coverage, with floors on `src/domain` and `src/core` (`vitest.config.mts`); CI runs it.
- `npm run e2e`: Playwright end-to-end tests (`e2e/`). Builds into `.next-e2e` and serves a fresh demo crew on a port of the checkout's own (`e2e/port.ts`, 3100–3999; `E2E_PORT` overrides), so it runs next to `next dev` and next to e2e runs in other worktrees. `scripts/e2e-server.mts` refuses a port in use rather than let Playwright test someone else's server. `E2E_SKIP_BUILD=1` reuses the last build. CI runs it before deploying. Specs share `e2e/helpers.ts` (sign in once: sign-ins are rate limited) and pick records no other spec changes. `E2E_WEBKIT=1` adds an `iphone` (WebKit) project for the read-only specs (`npx playwright install webkit` first); CI runs it in its own job. Next keeps the previous page in the DOM, hidden, after a client-side navigation: open pages with `page.goto` when labels repeat.
- `npm run db:generate`: new migration after editing `src/db/schema.ts` (commit the SQL)
- `npm run db:migrate`: apply migrations to `DATABASE_URL` (a deploy step; never at request time)
- `bash scripts/migration-compat.sh [base]`: the base's code, on its own seeded database, after this branch's migrations (ADR 0010). CI runs it on PRs.
- `npm run db:prune`: housekeeping (stale OAuth clients, expired sessions), same as `/api/maintenance`
- `npm run db:seed [-- --reset]`: local demo data (refuses non-`file:` URLs)
- `npm run mcp:smoke`: drive a running `/mcp` as a real MCP client (`OCAPTAIN_TOKEN=ocp_…`, or `-- --oauth`)
- `npm run screenshots [-- <url>]`: retake the README's phone screenshots (`docs/screenshots/`) from a running app with a fresh demo seed. Retake them when a pictured screen changes.
- `npm run format`: Prettier

## Layout

- `src/domain/`: **pure** volleyball and money rules (formats, coverage, lineup checks, splits, recurrence, time zones). No DB, no React. Every rule change gets a unit test here.
- `src/core/`: application layer shared by UI and agents. `confirm.ts` signs preview → confirm tokens. `commands/` holds every read and write as a typed, crew-scoped command; server actions and MCP tools are thin adapters over it. `execute()` also checks an organizer's or agent's membership, records `undo_version`, and reports `pushQueued` to the context's `onWrite` (ADR 0027). `account-commands.ts` is the same contract for an account's own writes (`executeAccount`): pages and actions call those, never the write functions in `account.ts`, `community.ts`, `push.ts` or `sample.ts` (ESLint refuses the imports). `integrity.ts` finds rows joining two crews. `mcp/server.ts` turns the registry into MCP tools (ADR 0007). `agent-tokens.ts` holds personal access tokens.
- `src/db/`: Drizzle schema (libSQL), client, migrations runner, demo seed. `row()` in `util.ts` for "exactly this row".
- `src/lib/`: server glue. `auth.ts` (Better Auth, ADR 0006), `session.ts` (session → `CommandContext` for the UI; `requirePlayer()` for an account acting as its person at `/me`), `mcp-auth.ts` (bearer token → `CommandContext` for agents), `run.ts` (`read()` / `write(fd, …)` for pages and actions; `write` acts in the crew of the page the form came from), `after-write.ts` (`afterWrite`, every context's `onWrite`: sends what a write queued), `forms.ts` (FormData helpers). `player.ts` (player-link token → player `CommandContext`, ADR 0008). `rsvp-link.ts` (shared event/series RSVP link → link `CommandContext`, ADR 0013). `session.ts`, `mcp-auth.ts`, `player.ts` and `rsvp-link.ts` are the only places that decide who is acting in which crew; their decisions live in tested functions (`crew-choice.ts`, `core/mcp/grant.ts`).
- `src/app/`: Next.js App Router. Server components by default; session reads go inside `<Suspense>` (`cacheComponents`). `actions.ts` holds the server actions (thin adapters over commands); `agent-actions.ts` holds agent connect/consent/token actions. `mcp/route.ts` is the MCP endpoint, and `.well-known/` holds its OAuth discovery. `_ui/` holds shared components. Pages live in the `(app)` and `(auth)` route groups.
- Several crews per account (ADR 0012): crew pages wrap their content in `CrewScope` (stamps forms with the page's crew; names the crew when names repeat); pages about one record use `requireCrewAt(ref)` (the record's crew, without switching). Only the Home switcher, starting a crew and joining one change the current crew (`rememberCrew`). Show crews by `Membership.label`, never bare `name`. Test multi-crew flows with client-side navigation (the bottom bar, Back), not only `page.goto`.
- Player links: `src/app/p/[token]` (no session). Players run only commands marked `forPlayers`. Needs `PLAYER_LINK_SECRET`.
- Shared RSVP links: `src/app/r/` (no session), one per event or series, plus one for the crew (ADR 0014; events and series can be hidden from it); people pick or add their name, remembered per crew. Always on (ADR 0018): a row gets its nonce the first time its link is asked for (`ensureRsvpLinkNonce`). URLs are `/r/<slug>/<token>`; the slug is cosmetic and old `/r/<token>` links still work. A link runs only commands marked `forLinks` (not `forPlayers` ones). Signed with `PLAYER_LINK_SECRET` too.
- Push (ADR 0016): opt-in web push to players' and captains' own devices, the one thing ocaptain sends. `src/core/webpush.ts` (RFC 8291/8292 on node:crypto), `src/core/push.ts` (subscriptions, queues, delivery), `src/core/captain-push.ts` (captains' urgent "Needs attention", read through `get_attention`). Commands never send: they queue (`set_rsvps`, `join_by_link`, …), `execute()` reports `pushQueued`, `src/lib/after-write.ts` delivers after the response, `/api/push` (GitHub Actions, every 15 min) plans and retries. Needs `VAPID_*` keys. One installable app for everyone: `/manifest.webmanifest` starts at `/start`, which routes captain / player / link (`src/lib/app-home.ts`).
- Community across crews (ADR 0017): profiles, "people you've played with", invites, hides and the account-wide calendar feed live in `src/core/community.ts` (account side, run through `account-commands.ts`); `suggest_people`, `invite_player` and `revoke_player_invite` in `src/core/commands/community.ts` need the `community` scope. No directory or search: an account only learns of another from a game it was at, in a crew it's in, and only if that account is findable. Never show a "no" to a captain.
- Accounts (ADR 0011): `people.user_id` links a person to an account (a captain who plays, or a player who claimed their link; `/me`). Co-captains join through `/join/[token]` (`crew_invites`, hashed). Joining and claiming live in `src/core/account.ts`, run through account commands (`account-commands.ts`), not crew commands.
- Local login: `npm run db:seed` prints the demo organizer's email and a demo player link. The password is `DEMO_LOGIN` in `src/db/seed.ts`.
- In development, cookie names carry a hash of the checkout folder (`src/lib/cookie-names.ts`), so dev servers from several worktrees on localhost don't sign each other out (cookies ignore ports, and the desktop app's built-in browser is shared across sessions). Production keeps `better-auth.*` and `ocaptain_crew`.
- OAuth needs `BETTER_AUTH_URL` to equal the origin in use. The preview config (`.claude/launch.json`) runs on :3001 and sets it.
- `drizzle/`: generated SQL migrations. Never hand-edit an applied one. Migrations must be backward compatible (add now; rename or drop in a later release). CI migrates production before the new code is live (ADR 0010).
- Hosting and hardening (ADR 0009, docs/DEPLOY.md): `src/lib/env.ts` checks env at start, `src/core/rate-limit.ts` limits server actions, `/p` and `/mcp` (Better Auth only limits its own HTTP routes). New public paths that take input need a limit; `src/app/rate-limits.test.ts` fails without one.
- `docs/decisions/`: ADRs. Add one for any choice with real trade-offs.
- `docs/reviews/`: design and code reviews.
- `docs/TECH_DEBT.md`: known shortcuts and accepted risks. Keep it honest.
- `docs/DEVICE_CHECKS.md`: what still needs trying on a real phone, app or client; update it with TECH_DEBT.

## Rules

- **Money is integer cents.** Split only via `splitCharge()`. Finalised shares are never silently recomputed. Drafts store no shares.
- **Times are UTC in the DB.** Convert with `zonedToUtc()` / `localDate()` and the crew's `timezone`.
- **Crew scoping**: every query filters by `crew_id` through the data layer (M1), never ad hoc in a page.
- **Sharing links is optional** (ADR 0018). Anyone can answer on a link until the game starts or RSVPs close, and there's no "who answers" setting; every screen must work for a captain who never shares a link and records every answer themselves.
- **Privacy**: `lineupCategory` is never shown per person (counts only). Payment handles show on player links only when `showPaymentHandle`.
- No in-app chat or payment processing (see DESIGN §8) without the owner agreeing. ocaptain drafts messages; agents send them with their own connectors.
- **Agent parity (DESIGN §11, ADR 0005)**: a feature isn't done until its command, UI and MCP tool all exist. Writes record `activity` and bump `version`. Consequential writes require a confirm token. Tool outputs follow the same privacy rules as the UI.
- TypeScript is strict with `noUncheckedIndexedAccess`. Don't silence it with `!`. Handle the undefined.
- UI follows the mockups canvas (link in DESIGN.md) and DESIGN §6.1: touch targets ≥ 44px, status = text + colour, blue/orange not red/green. The crew colour (`crew-band`, `crew-tile`) is decorative only: never on buttons, chips or status. Player-facing copy is warm and never guilt-trips (`src/app/_ui/voice.ts`).
- **Keep screens simple** ([complexity review](docs/reviews/2026-12-09-complexity-review.md)): a new option starts in a collapsed "More options", never as another always-visible field. A card explains itself in one line; anything longer goes in a "How this works" fold (`HowThisWorks` in `src/app/_ui/`).
