import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import * as schema from "./schema";

export type Db = ReturnType<typeof createDb>;

export function createDb(
  url = process.env.DATABASE_URL ?? "file:./data/dev.db",
  authToken = process.env.DATABASE_AUTH_TOKEN,
) {
  // A local file DB needs its folder (fresh clones and CI builds have no data/ yet).
  if (url.startsWith("file:")) mkdirSync(dirname(url.slice("file:".length)), { recursive: true });
  const client = createClient({ url, authToken });
  return drizzle(client, { schema });
}

let _db: Db | undefined;

/** Process-wide DB for the app (lazy, so tests can use their own). */
export function db(): Db {
  _db ??= createDb();
  return _db;
}
