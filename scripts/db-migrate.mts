/**
 * Usage: npm run db:migrate
 * Applies the SQL in drizzle/ to DATABASE_URL with the same migrator the
 * tests use. Safe to re-run: applied migrations are skipped. For hosted
 * deploys, run it before (or as part of) the production build: see
 * docs/DEPLOY.md.
 */
import { existsSync } from "node:fs";
import { createDb } from "../src/db/client";
import { migrateDb } from "../src/db/migrate";

if (!process.env.DATABASE_URL && existsSync(".env.local")) process.loadEnvFile(".env.local");
const url = process.env.DATABASE_URL ?? "file:./data/dev.db";
const shown = url.replace(/\/\/[^@/]*@/, "//***@").replace(/authToken=[^&]+/, "authToken=***");

const started = Date.now();
await migrateDb(createDb(url));
console.log(`Migrations applied to ${shown} in ${Date.now() - started} ms`);
