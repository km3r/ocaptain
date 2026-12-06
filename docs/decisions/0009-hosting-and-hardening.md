# 0009: Hosting on Vercel + Turso, with our own rate limits, start-up checks and a minimal PWA

- Status: accepted (2026-12-03); live at ocaptain-volleyball.vercel.app since 2026-12-03
- Decided by: Claude (M5)

## Context

M5 is "Hosting (Turso), auth hardening, PWA". ADR 0002 already put the data on libSQL so that Turso could host it. What was still open:

- where the app runs;
- how migrations reach production;
- what stops password guessing and abuse of the no-login paths (player links, `/mcp`);
- how a forgotten password gets reset;
- what "PWA" should mean for an app whose pages are all private and live.

One finding shaped the hardening. Better Auth's rate limiter runs in its HTTP router (`onRequest`) only. Our sign-in, sign-up and reset forms call `auth.api.*` directly from server actions, which skips it. So before M5, sign-in had no limit at all.

## Decision

**Runtime: Vercel, data on Turso.** Next.js 16 runs there without adapters, the free tiers cover a rec crew, and the libSQL client talks to Turso over HTTP from serverless functions. Nothing is Vercel-specific apart from `vercel.json`'s daily cron. `next start` on any Node 24 host works with the same env (see docs/DEPLOY.md). A file DB is still fine on a single server with a disk.

**Migrations run as a separate step**, never at request time: `npm run db:migrate` (the same drizzle migrator the tests use), from the CI deploy job (ADR 0010). Generated SQL stays reviewed and committed (CI fails on drift).

**Start-up checks** (`src/lib/env.ts`, run from `src/instrumentation.ts`). In production, missing or short secrets, reused secrets, a non-https or path-bearing `BETTER_AUTH_URL`, or half an email setup stop the server with a list of what to fix. Softer problems are warnings: a remote DB without a token, a file DB, no email sender, no `CRON_SECRET`. Builds skip the check, so CI can build without secrets.

**Rate limits in two layers**, both stored in the database so they hold across serverless instances:

- Better Auth's own limiter (`storage: "database"`, `rate_limit` table) for `/api/auth/*`, with the OAuth plugin's per-endpoint rules (registration 5/min, token 20/min…). On in production.
- Better Auth's account endpoints (sign-in, sign-up, password reset and change, user updates) are switched off over HTTP with `disabledPaths` (`CLOSED_AUTH_PATHS` in `auth.ts`), so a script can't post to them and skip our per-email limits. The server actions still reach them through `auth.api`. Added after the 2026-12-05 security review.
- Ours (`src/core/rate-limit.ts`, `app_rate_limits` table) for what Better Auth can't see. Each is a fixed window and one atomic upsert per hit. Keys are SHA-256 hashes, so no email or IP is stored.

| Path                   | Limit                             |
| ---------------------- | --------------------------------- |
| Sign-in                | 20 per 15 min per IP, 8 per email |
| Sign-up                | 5 an hour per IP                  |
| Password reset request | 5 an hour per IP, 3 per email     |
| Change password        | 5 per 15 min per user             |
| Player links           | 120/min per IP, 30 answers/min    |
| `/mcp`                 | 600/min per IP                    |

The client IP comes from `X-Forwarded-For`, which the host must set (Vercel does).

**Passwords.**

- Forgot / reset password through Better Auth. The link lasts an hour, and resetting signs out every session.
- Change password in Settings, which signs out other devices.
- The forgot form answers the same whether or not the account exists.
- Mail goes through Resend's HTTP API (no SDK) when `RESEND_API_KEY` and `EMAIL_FROM` are set. In dev it's printed to the server log. ocaptain still never emails players (DESIGN §8).

**Headers.** On every response: `nosniff`, a strict referrer policy, `frame-ancestors 'none'` (with `X-Frame-Options: DENY`, for the consent and confirm screens), `object-src 'none'`, `base-uri 'self'`, a Permissions-Policy, and HSTS in production. Player links keep their stricter `/p/*` set (ADR 0008). There's no script CSP yet: Next needs per-request nonces for one, and those would turn every partially prerendered page fully dynamic.

**Housekeeping.** Once a day, `/api/maintenance` (Vercel Cron with `CRON_SECRET`, or `npm run db:prune`) deletes:

- self-registered OAuth clients nobody approved within 7 days;
- expired sessions;
- used or expired reset tokens.

**PWA, deliberately small.**

- A manifest and generated icons (`app/icon.tsx`; the volleyball mark in `_ui/brand.tsx`).
- A service worker that only swaps in `/offline` when a page can't load. It caches nothing else, so no crew data or player link is stored on a device by us.
- Each player link serves its own manifest (`/p/<token>/manifest.webmanifest`), so "Add to home screen" from a link opens that person's games rather than the organizer sign-in.

## Consequences

- One more step on deploy (migrate), and new env vars: `RESEND_API_KEY`, `EMAIL_FROM`, `CRON_SECRET`.
- Each limited action costs one extra write. That's fine at our scale.
- Offline means "you're offline", not cached schedules. Caching personal pages on shared phones is the bigger risk for this app. Revisit if people ask for an offline schedule.
- Vercel preview deployments have their own origin, so OAuth there needs `BETTER_AUTH_URL` set per preview. Agents should be connected to production only.
- Email verification isn't required: there are no invites yet, and a squatted address can be reclaimed through reset (TECH_DEBT).
