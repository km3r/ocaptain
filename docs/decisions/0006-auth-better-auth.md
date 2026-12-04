# 0006: Organizer auth with Better Auth; agents' OAuth from its MCP/OAuth packages

- Status: accepted (2026-12-03)
- Decided by: Claude (owner chose "organizer + optional player RSVP" and Next.js + SQLite; DESIGN §7 named Better Auth)

## Context

M1 needs organizer sign-in. M1.5 needs an OAuth 2.1 authorization server for MCP clients (DESIGN §11.2), with per-crew scopes and revocable grants. Players never sign in: their links are signed tokens (M4). We run on libSQL with Drizzle and want auth tables in our own schema and migrations, not a hosted user store.

## Options

1. **Better Auth**: a TypeScript library with a Drizzle adapter (SQLite dialect works on libSQL), email/password built in, a Next.js cookie plugin, and separate `@better-auth/oauth-provider` and `@better-auth/mcp` packages for the agent side.
2. **Auth.js (NextAuth)**: mature, but the credentials provider is deliberately second-class, and it has no OAuth _provider_ story. We'd still need a separate authorization server for MCP.
3. **Hosted (Clerk, WorkOS, Auth0)**: least code. But it adds a vendor and per-user cost, user rows live outside our DB, and the MCP OAuth fit varies.
4. **Hand-rolled sessions**: small, but password hashing, session rotation and later an OAuth server are exactly what not to write ourselves.

## Decision

Option 1, **Better Auth 1.7**, set up in `src/lib/auth.ts`:

- Email and password, with a minimum length of 10. No email verification until there's an email sender (M5).
- 30-day sessions stored in libSQL (`user`, `session`, `account` and `verification` tables, migration `0004_auth`). `crew_members.user_id` now references `user.id`.
- Cookie names: Better Auth's defaults in production. In development `advanced.cookiePrefix` is `ocaptain-dev-<hash of the checkout folder>` (2026-12-03), because browsers share localhost cookies across ports and two worktrees' dev servers kept overwriting each other's session cookie (each rejects the other's signature: signed out at random).
- `nextCookies()` is last in the plugin list, so `auth.api.*` calls inside server actions can set cookies.
- `src/lib/session.ts` turns the session into a `CommandContext`. It picks the crew from a cookie, falls back to the first membership, and sends users with no crew to `/welcome`. (ADR 0012: server actions act in the crew of the page they came from, and record pages show the record's crew; only the switcher changes the cookie.) **Crew membership is checked here for the UI, and in `src/lib/mcp-auth.ts` for agents.** Commands trust `ctx.crewId`.
- M1.5 adds `@better-auth/oauth-provider` and `@better-auth/mcp` against the same user table. Scopes map to the command scopes (`read rsvp lineup schedule money admin`), and the token resolves to the same `CommandContext` shape with `actor.kind = "agent"`.

## Consequences

- Auth tables are ours: migrations, backups and tests cover them. The demo seed adds a local organizer (`npm run db:seed` prints the email; the password is in `src/db/seed.ts`).
- Better Auth releases move quickly. Pin minor versions and re-read its changelog on upgrades.
- `BETTER_AUTH_URL` must match the origin the browser uses. In dev, the server sometimes lands on port 3001 when 3000 is busy (see TECH_DEBT).
- The OAuth provider choice that ADR 0005 left open is settled here. The M1.5 spike (2026-12-03) confirmed dynamic client registration, resource indicators (RFC 8707), protected resource metadata (RFC 9728) and a post-login hook that binds a grant to one crew. How they're wired up is in [ADR 0007](0007-mcp-server.md).
