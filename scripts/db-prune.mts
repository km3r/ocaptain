/** Usage: npm run db:prune — the same housekeeping as /api/maintenance (and its integrity check), against DATABASE_URL. */
import { existsSync } from "node:fs";
import { housekeeping } from "../src/core/maintenance";
import { createDb } from "../src/db/client";

if (!process.env.DATABASE_URL && existsSync(".env.local")) process.loadEnvFile(".env.local");
const report = await housekeeping(createDb());
console.log(JSON.stringify(report));
if (report.crossCrew.length) process.exitCode = 1;
