/** Usage: npm run db:prune — the same housekeeping as /api/maintenance, against DATABASE_URL. */
import { existsSync } from "node:fs";
import { pruneStale } from "../src/core/maintenance";
import { createDb } from "../src/db/client";

if (!process.env.DATABASE_URL && existsSync(".env.local")) process.loadEnvFile(".env.local");
console.log(JSON.stringify(await pruneStale(createDb())));
