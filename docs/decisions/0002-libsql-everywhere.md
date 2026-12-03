# 0002: libSQL / SQLite in every environment (not SQLite locally + Postgres hosted)

- Status: accepted (2026-12-02)
- Supersedes: the "SQLite locally, Postgres for hosted" line in DESIGN v1

## Context

The owner chose "Next.js + SQLite/Postgres". In Drizzle, SQLite and Postgres schemas are **different modules** (`sqlite-core` vs `pg-core`). Running SQLite in dev and Postgres in prod means two schemas, two migration sets, and bugs that only show up in prod.

## Options

1. SQLite dev + Postgres prod: two schemas. Rejected (drift risk, double work).
2. Postgres everywhere (PGlite locally): one dialect, a heavier local setup, needs a hosted Postgres.
3. **libSQL everywhere**: local file in dev and tests (`:memory:`), Turso (or self-hosted `sqld`) in prod. One dialect.

## Decision

Option 3. `DATABASE_URL` is `file:./data/dev.db` locally and a `libsql://` URL hosted. Tests run against in-memory libSQL with the real migrations.

## Consequences

- Data volume is tiny (hundreds of events per crew per year), so SQLite is plenty.
- Foreign keys are enforced (libSQL default), and there's a test guarding it.
- JSON columns are `text` (e.g. `people.positions`). Query inside JSON sparingly.
- If we ever need Postgres (multi-region writes, heavy reporting), porting is a schema rewrite plus a data copy. That's acceptable at this scale, and the domain layer is DB-agnostic.
