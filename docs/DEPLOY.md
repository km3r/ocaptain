# Deploying ocaptain

The default setup is Vercel for the app and Turso for the database ([ADR 0009](decisions/0009-hosting-and-hardening.md)). Any Node 24 host that runs `next start` works with the same environment.

## 1. Database (Turso)

```powershell
turso db create ocaptain
turso db show ocaptain --url          # → DATABASE_URL (libsql://…)
turso db tokens create ocaptain       # → DATABASE_AUTH_TOKEN
```

Apply migrations from your machine once, to check access:

```powershell
$env:DATABASE_URL="libsql://…"; $env:DATABASE_AUTH_TOKEN="…"; npm run db:migrate
```

Don't run `npm run db:seed` against production. It refuses non-`file:` URLs anyway.

## 2. Environment

Set these in the host's settings (Vercel: Project → Settings → Environment Variables, Production). Generate each secret separately: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`.

| Variable                              | What                                                                                                                        |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`, `DATABASE_AUTH_TOKEN` | From step 1                                                                                                                 |
| `BETTER_AUTH_URL`                     | The public origin, e.g. `https://ocaptain.example.com`. No path. OAuth for agents, player links and reset links all use it. |
| `BETTER_AUTH_SECRET`                  | Sessions and OAuth signing                                                                                                  |
| `CONFIRM_SECRET`                      | Preview → confirm tokens                                                                                                    |
| `PLAYER_LINK_SECRET`                  | Player links. Changing it turns off every link.                                                                             |
| `CRON_SECRET`                         | Daily housekeeping (`/api/maintenance`). Vercel Cron sends it automatically.                                                |
| `RESEND_API_KEY`, `EMAIL_FROM`        | Password reset emails (optional, but without them nobody can reset a password)                                              |

The server checks these at start and refuses to run with a list of what's wrong (`src/lib/env.ts`).

## 3. Vercel

1. Import the GitHub repository. Framework: Next.js. Node 24.
2. Leave the build command as is: Vercel runs `npm run vercel-build`, which applies migrations on production deploys only (previews never touch the production schema), then builds.
3. Deploy, then open `/api/health`. It should answer `{"ok":true}`.
4. Sign up as the first organizer and create the crew.
5. Connect an agent: Settings → Agents, or `claude mcp add --transport http ocaptain https://<origin>/mcp`.

`vercel.json` schedules `/api/maintenance` daily.

## Elsewhere (`next start`)

```powershell
npm ci
npm run db:migrate
npm run build
npm start
```

Put it behind a proxy that terminates TLS and **sets** `X-Forwarded-For`, overwriting any value the client sent: rate limits key on it. Schedule `curl -H "Authorization: Bearer $CRON_SECRET" https://<origin>/api/maintenance` daily, or run `npm run db:prune`. A `file:` database works here if the disk persists. Back it up.

## Backups

Turso keeps point-in-time restore on its plans (`turso db create --from-db … --timestamp …`). For a manual snapshot: `turso db shell ocaptain .dump > backup.sql`.
