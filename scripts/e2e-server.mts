/**
 * The server Playwright tests run against (playwright.config.ts starts it):
 * a fresh demo database, a production build in its own folder (so it never
 * touches a running `next dev`), and `next start` on this checkout's own
 * port (e2e/port.ts). Test secrets only.
 *
 *   npm run e2e            build, start, run the tests
 *   E2E_SKIP_BUILD=1 …     reuse the last e2e build (local runs)
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { createDb } from "../src/db/client";
import { migrateDb } from "../src/db/migrate";
import { seedDemo, seedDemoCommunity, seedDemoOrganizer } from "../src/db/seed";
import { e2ePort } from "../e2e/port";

const PORT = e2ePort(process.cwd());
const DB_FILE = "./data/e2e.db";
const DIST = ".next-e2e";

/**
 * Stop if something already listens on the port: Playwright would take its
 * /api/health for ours and run the tests against someone else's server.
 */
async function ensurePortFree() {
  const free = await new Promise<boolean>((resolve) => {
    const probe = createServer()
      .once("error", () => resolve(false))
      .once("listening", () => probe.close(() => resolve(true)))
      .listen(PORT);
  });
  if (free) return;
  console.error(`[e2e] Port ${PORT} is in use: stop that server (or set E2E_PORT) and run again.`);
  process.exit(1);
}

const env: NodeJS.ProcessEnv = {
  ...process.env,
  NODE_ENV: "production",
  NEXT_DIST_DIR: DIST,
  DATABASE_URL: `file:${DB_FILE}`,
  DATABASE_AUTH_TOKEN: "",
  BETTER_AUTH_URL: `http://localhost:${PORT}`,
  // Test-only values, long enough for the start-up checks and all different.
  BETTER_AUTH_SECRET: "e2e-better-auth-secret-not-for-production-0001",
  CONFIRM_SECRET: "e2e-confirm-secret-not-for-production-00000002",
  PLAYER_LINK_SECRET: "e2e-player-link-secret-not-for-production-03",
  CRON_SECRET: "e2e-cron-secret-0004",
  RESEND_API_KEY: "",
  EMAIL_FROM: "",
};
Object.assign(process.env, env);

await ensurePortFree();

mkdirSync("data", { recursive: true });
if (existsSync(DB_FILE)) rmSync(DB_FILE);
const db = createDb(`file:${DB_FILE}`);
await migrateDb(db);
const seeded = await seedDemo(db);
const mayaId = await seedDemoOrganizer(db, seeded.crewId);
await seedDemoCommunity(db, mayaId, { id: seeded.thursdayId });
console.log(`[e2e] Seeded a fresh demo crew into ${DB_FILE}`);

const next = (args: string[]) => ({ cmd: process.execPath, args: ["node_modules/next/dist/bin/next", ...args] });

if (!(process.env.E2E_SKIP_BUILD && existsSync(DIST))) {
  console.log(`[e2e] Building into ${DIST}…`);
  const b = next(["build"]);
  const built = spawnSync(b.cmd, b.args, { env, stdio: "inherit" });
  if (built.status !== 0) process.exit(built.status ?? 1);
  // The build takes a while: check again right before listening.
  await ensurePortFree();
}

console.log(`[e2e] Serving on :${PORT}`);
const s = next(["start", "--port", String(PORT)]);
const server = spawn(s.cmd, s.args, { env, stdio: "inherit" });
const stop = () => server.kill();
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
server.on("exit", (code) => process.exit(code ?? 0));
