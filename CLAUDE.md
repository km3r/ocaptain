# ocaptain: notes for Claude (and humans)

Volleyball crew manager: events (league, tournament, pickup, open gym), RSVPs, position coverage, lineups, cost splits. Read `docs/DESIGN.md` first. It's the source of truth for behaviour.

@AGENTS.md

## Commands

- `npm run dev`: app at http://localhost:3000
- `npm run check`: typecheck, lint, tests. **Run before every commit.**
- `npm run test` / `npm run test:watch`: Vitest
- `npm run db:generate`: new migration after editing `src/db/schema.ts` (commit the SQL)
- `npm run db:seed [-- --reset]`: local demo data (refuses non-`file:` URLs)
- `npm run format`: Prettier

## Layout

- `src/domain/`: **pure** volleyball and money rules (formats, coverage, lineup checks, splits, recurrence, time zones). No DB, no React. Every rule change gets a unit test here.
- `src/core/`: application layer shared by UI and agents. `confirm.ts` signs preview → confirm tokens. `commands/` (from M1) holds every read and write as a typed, crew-scoped command; server actions and MCP tools are thin adapters over it.
- `src/db/`: Drizzle schema (libSQL), client, migrations runner, demo seed. `row()` in `util.ts` for "exactly this row".
- `src/lib/`: server glue. `auth.ts` (Better Auth, ADR 0006), `session.ts` (session → `CommandContext`; the only place crew membership is checked), `run.ts` (`read()` / `write()` for pages and actions), `forms.ts` (FormData helpers).
- `src/app/`: Next.js App Router. Server components by default; session reads go inside `<Suspense>` (`cacheComponents`). `actions.ts` holds every server action, each a thin adapter over a command. `_ui/` holds shared components. Pages live in the `(app)` and `(auth)` route groups.
- Local login: `npm run db:seed` prints the demo organizer's email. The password is `DEMO_LOGIN` in `src/db/seed.ts`.
- `drizzle/`: generated SQL migrations. Never hand-edit an applied one.
- `docs/decisions/`: ADRs. Add one for any choice with real trade-offs.
- `docs/reviews/`: design and code reviews.
- `docs/TECH_DEBT.md`: known shortcuts and accepted risks. Keep it honest.

## Rules

- **Money is integer cents.** Split only via `splitCharge()`. Finalised shares are never silently recomputed. Drafts store no shares.
- **Times are UTC in the DB.** Convert with `zonedToUtc()` / `localDate()` and the crew's `timezone`.
- **Crew scoping**: every query filters by `crew_id` through the data layer (M1), never ad hoc in a page.
- **Player self-RSVP is optional.** Every screen must work with player links off.
- **Privacy**: `lineupCategory` is never shown per person (counts only). Payment handles show on player links only when `showPaymentHandle`.
- No in-app chat or payment processing (see DESIGN §8) without the owner agreeing. ocaptain drafts messages; agents send them with their own connectors.
- **Agent parity (DESIGN §11, ADR 0005)**: a feature isn't done until its command, UI and MCP tool all exist. Writes record `activity` and bump `version`. Consequential writes require a confirm token. Tool outputs follow the same privacy rules as the UI.
- TypeScript is strict with `noUncheckedIndexedAccess`. Don't silence it with `!`. Handle the undefined.
- UI follows the mockups canvas (link in DESIGN.md): touch targets ≥ 44px, status = text + colour, blue/orange not red/green.
