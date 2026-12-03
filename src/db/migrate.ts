import { migrate } from "drizzle-orm/libsql/migrator";
import type { Db } from "./client";

export async function migrateDb(db: Db) {
  await migrate(db, { migrationsFolder: "./drizzle" });
}
