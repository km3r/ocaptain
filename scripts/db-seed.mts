/**
 * Usage: npm run db:seed [-- --reset]
 * Applies migrations, then loads demo data. Refuses to seed a DB that
 * already has crews unless --reset is given (which deletes the local file DB).
 */
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { eq } from "drizzle-orm";
import { playerLinkSecret, playerLinkUrl, rsvpLinkUrl } from "../src/core/player-links";
import { createDb } from "../src/db/client";
import { migrateDb } from "../src/db/migrate";
import { crews, events, people } from "../src/db/schema";
import { DEMO_LOGIN, DEMO_SUB_LOGIN, seedDemo, seedDemoCommunity, seedDemoOrganizer } from "../src/db/seed";

// Same env as `next dev`, so the printed player link works there.
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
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
const mayaId = await seedDemoOrganizer(db, out.crewId);
// Another crew Maya plays in, with a sub she has played with (ADR 0017).
await seedDemoCommunity(db, mayaId, { id: out.thursdayId });
console.log(`Seeded crew ${out.crewId} into ${path}`);
console.log(`Sign in as ${DEMO_LOGIN.email} (password in src/db/seed.ts, DEMO_LOGIN).`);
console.log(`A sub Maya has played with: ${DEMO_SUB_LOGIN.email} (password in src/db/seed.ts, DEMO_SUB_LOGIN).`);
const jordan = await db.query.people.findFirst({ where: eq(people.id, out.people.jordan) });
if (jordan?.playerToken && process.env.PLAYER_LINK_SECRET)
  console.log(`Jordan's player link: ${playerLinkUrl(playerLinkSecret(), jordan.playerToken)}`);
const pickup = await db.query.events.findFirst({ where: eq(events.id, out.pickupId) });
if (pickup?.rsvpLinkToken && process.env.PLAYER_LINK_SECRET)
  console.log(`Saturday 4s RSVP link (anyone): ${rsvpLinkUrl(playerLinkSecret(), "event", pickup.rsvpLinkToken)}`);
