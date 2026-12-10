# Deploying ocaptain

Production is Vercel for the app and Turso for the database ([ADR 0009](decisions/0009-hosting-and-hardening.md)). GitHub Actions deploys it from [km3r/ocaptain](https://github.com/km3r/ocaptain) ([ADR 0010](decisions/0010-deploy-from-ci.md)). Every push to `main` that passes the checks is built, the database is migrated, and the build is deployed and health-checked. Vercel's own Git deploys are off (`vercel.json`), so CI is the only way to production. Any Node 24 host that runs `next start` also works with the same environment.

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

## 2. Vercel project and runtime settings

1. In this folder: `vercel login`, then `vercel link` (create a project called `ocaptain`; Framework Next.js). That writes `.vercel/project.json` (git-ignored) with the org and project ids.
2. Node 24 comes from `engines` in package.json. Functions run in `pdx1` (Portland, `vercel.json`), next to the Turso database in `aws-us-west-2`: move both together, or every query crosses the country. Don't connect the Git repository (CI deploys; `vercel.json` turns Git deploys off anyway).
3. Project → Settings → Environment Variables, **Production** only. These are runtime settings and live only in Vercel. Generate each secret separately with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`:

| Variable                                | What                                                                                                                                                                                                |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`, `DATABASE_AUTH_TOKEN`   | From step 1                                                                                                                                                                                         |
| `BETTER_AUTH_URL`                       | The public origin, e.g. `https://ocaptain-volleyball.vercel.app`. No path. OAuth for agents, player links and reset links all use it.                                                               |
| `BETTER_AUTH_SECRET`                    | Sessions and OAuth signing                                                                                                                                                                          |
| `CONFIRM_SECRET`                        | Preview → confirm tokens                                                                                                                                                                            |
| `PLAYER_LINK_SECRET`                    | Player links. Changing it turns off every link.                                                                                                                                                     |
| `CRON_SECRET`                           | Daily housekeeping (`/api/maintenance`). Vercel Cron sends it automatically.                                                                                                                        |
| `RESEND_API_KEY`, `EMAIL_FROM`          | Password reset emails (optional, but without them nobody can reset a password)                                                                                                                      |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Opt-in push notifications to players and captains ([ADR 0016](decisions/0016-web-push.md)). Optional. Make them with `npm run push:keys`. Changing them makes everyone turn notifications on again. |
| `VAPID_SUBJECT`                         | Optional contact for push services (`mailto:` or an https URL); defaults to `BETTER_AUTH_URL`.                                                                                                      |

The server checks these at start and refuses to run with a list of what's wrong (`src/lib/env.ts`).

## 3. GitHub: the `production` environment

Repository → Settings → Environments → New environment `production`. Optionally add yourself as a required reviewer, so each deploy waits for a click. Then add:

| Kind     | Name                                  | Value                                                                                                                                                                                                                                                             |
| -------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Secret   | `VERCEL_TOKEN`                        | vercel.com → Account Settings → Tokens. The CLI must be able to read the **team** as well as the project: if the deploy's "Vercel token can reach the project" step reports `GET team: HTTP 403 team_unauthorized`, create the token with the Full Account scope. |
| Secret   | `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`  | `orgId` and `projectId` from `.vercel/project.json`                                                                                                                                                                                                               |
| Secret   | `DATABASE_URL`, `DATABASE_AUTH_TOKEN` | Same as in Vercel. CI uses them only to run migrations.                                                                                                                                                                                                           |
| Secret   | `CRON_SECRET`                         | Same as in Vercel. The push workflow (`.github/workflows/push.yml`) sends it to `/api/push` every 15 minutes. Without it the workflow skips.                                                                                                                      |
| Variable | `PRODUCTION_URL`                      | A **repository** variable (Settings → Secrets and variables → Actions → Variables), not on the environment. Same as `BETTER_AUTH_URL`. Deploys are skipped until it is set; then each deploy health-checks `<PRODUCTION_URL>/api/health`.                         |

With the GitHub CLI, from this folder: `gh secret set VERCEL_TOKEN --env production` (it prompts for the value), and `gh variable set PRODUCTION_URL --body https://…` (repository level; set it last, since it switches deploys on).

## 4. Deploy

Push to `main`, or redeploy by hand: Actions → CI → Run workflow (on `main`). The `deploy` job in `.github/workflows/ci.yml` waits for `check` and the Playwright `e2e` job, then:

1. checks the settings above are present;
2. builds with the Vercel CLI (pinned), using the project's production settings;
3. runs `npm run db:migrate` against Turso, only after the build succeeded;
4. deploys the prebuilt output to production, uploaded as one `tgz` archive (`--archive=tgz`; file by file, a few deploys a day hit the free plan's 5,000-uploads-a-day limit);
5. checks `/api/health` until it answers `{"ok":true}`.

A deploy never cancels another one halfway.

**Push notifications** ([ADR 0016](decisions/0016-web-push.md)): `.github/workflows/push.yml` calls `<PRODUCTION_URL>/api/push` every 15 minutes with `CRON_SECRET` (from the `production` environment). It queues game reminders and "RSVPs close soon" and sends anything queued. "You moved up" goes out right after the change; the run retries it if that failed. To turn push off, remove the VAPID keys from Vercel (or disable the workflow). Afterwards: sign up as the first organizer, create the crew, and connect an agent (Settings → Advanced → Agents, or `claude mcp add --transport http ocaptain https://<origin>/mcp`). `vercel.json` schedules `/api/maintenance` daily.

**Migrations must be backward compatible.** The previous deployment keeps serving for a minute after the migration runs. Add columns and tables freely. Rename or drop in two releases: first stop using the old one, then remove it.

**Rollback:** `vercel rollback` (or Instant Rollback in the dashboard) switches back to the previous deployment. Because migrations are additive, the old code still works on the new schema.

## Elsewhere (`next start`)

```powershell
npm ci
npm run db:migrate
npm run build
npm start
```

Put it behind a proxy that terminates TLS and **sets** `X-Forwarded-For`, overwriting any value the client sent: rate limits key on it. Schedule `curl -H "Authorization: Bearer $CRON_SECRET" https://<origin>/api/maintenance` daily, or run `npm run db:prune`. For push notifications, also schedule `curl -H "Authorization: Bearer $CRON_SECRET" https://<origin>/api/push` every 15 minutes. A `file:` database works here if the disk persists. Back it up.

## Backups

Turso keeps point-in-time restore on its plans (`turso db create --from-db … --timestamp …`). For a manual snapshot: `turso db shell ocaptain .dump > backup.sql`.
