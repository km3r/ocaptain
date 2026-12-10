# 0010: Production deploys run from GitHub Actions, not Vercel's Git integration

- Status: accepted (2026-12-03)
- Decided by: the owner (deploy with CI on km3r/ocaptain), Claude (how)

## Context

ADR 0009 chose Vercel + Turso. Vercel can deploy straight from GitHub, but then the checks (typecheck, lint, tests, the migration drift check) and the deploy run in parallel. A red build could still ship. Migrations also had to run inside Vercel's build (a `vercel-build` script), with production database credentials in every build environment.

## Decision

- The `deploy` job in `.github/workflows/ci.yml` runs only on pushes to `main`, and only after the `check` job passes (and, since 2026-12-03, the Playwright `e2e` job).
- It builds with a pinned Vercel CLI (`vercel pull`, then `vercel build --prod`), migrates Turso (`npm run db:migrate`), deploys the prebuilt output as one archive (`vercel deploy --prebuilt --prod --archive=tgz`), then polls `/api/health`.
- The order is build, migrate, deploy. A broken build never touches the schema.
- Credentials live in a GitHub environment called `production`: the Vercel token and ids, plus the database URL and token, used only for migrations. The environment can require a reviewer. Runtime secrets stay in Vercel only.
- `vercel.json` sets `git.deploymentEnabled: false`, so linking the repository in Vercel can't create a second path to production. The `vercel-build` script from ADR 0009 is gone.
- Deploys share a concurrency group and are never cancelled. PR runs are still cancelled when superseded.
- Migrations must be backward compatible (expand, then contract), because the old deployment serves during and just after the migration. That's also what makes `vercel rollback` safe.

## Consequences

- No preview deployments for now. PRs get the checks, not a URL. They can be added later as a separate job against a separate Turso database.
- Deploys take a little longer: install, then build in CI. That's fine for this app.
- The Vercel CLI version is pinned in the workflow. Bump it deliberately.
