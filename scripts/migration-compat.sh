#!/usr/bin/env bash
# Migrations must be backward compatible (ADR 0010): CI migrates production before the new code is
# live, so the code that's live now runs on the new schema for a while. This checks exactly that:
#
#   1. The live code (BASE, e.g. origin/main) builds a database with its own migrations and fills it
#      with its demo seed.
#   2. This branch's migrations apply on top of that populated database.
#   3. The live code's unit tests pass on this branch's migrations.
#
# Usage: scripts/migration-compat.sh [BASE]   (default origin/main). Nothing to check without new migrations.
set -euo pipefail

BASE="${1:-origin/main}"
HERE="$(git rev-parse --show-toplevel)"
if git diff --quiet "$BASE" -- drizzle; then
  echo "No migration changes since $BASE: nothing to check."
  exit 0
fi

WORK="$(mktemp -d)"
LIVE="$WORK/live"
DB="file:$WORK/compat.db"
cleanup() { git -C "$HERE" worktree remove --force "$LIVE" >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT

echo "── The live code ($BASE): its migrations and demo data"
git -C "$HERE" worktree add --detach "$LIVE" "$BASE" >/dev/null
cd "$LIVE"
npm ci --no-audit --no-fund >/dev/null
DATABASE_URL="$DB" npx tsx scripts/db-seed.mts

echo "── This branch's migrations, on top of that data"
cd "$HERE"
DATABASE_URL="$DB" npx tsx scripts/db-migrate.mts

echo "── The live code's unit tests, on this branch's migrations"
rm -rf "$LIVE/drizzle"
cp -R "$HERE/drizzle" "$LIVE/drizzle"
cd "$LIVE"
npx vitest run
