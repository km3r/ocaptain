/**
 * Usage: npm run db:seed [-- --reset]
 * Applies migrations, then loads demo data. Refuses to seed a DB that
 * already has crews unless --reset is given (which deletes the local file DB).
 */
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { createDb } from "../src/db/client";
import { migrateDb } from "../src/db/migrate";
import { crews } from "../src/db/schema";
import { DEMO_LOGIN, seedDemo, seedDemoOrganizer } from "../src/db/seed";

const url = process.env.DATABASE_URL ?? "file:./data/dev.db";
const reset = process.argv.includes("--reset");

if (!url.startsWith("file:")) {
  console.error(`Refusing to seed non-local database ${url.replace(/\/\/.*@/, "//***@")}`);
  process.exit(1);
}
const path = url.slice("file:".length);
mkdirSync("data", { recursive: true });
if (reset && existsSync(path)) rmSync(path);

const db = createDb(url);
await migrateDb(db);
const existing = await db.select({ id: crews.id }).from(crews).limit(1);
if (existing.length) {
  console.error("Database already has data. Use --reset to start over.");
  process.exit(1);
}
const out = await seedDemo(db);
await seedDemoOrganizer(db, out.crewId);
console.log(`Seeded crew ${out.crewId} into ${path}`);
console.log(`Sign in as ${DEMO_LOGIN.email} (password in src/db/seed.ts, DEMO_LOGIN).`);
