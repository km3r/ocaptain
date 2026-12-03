/** Uptime check: the app is up and the database answers. No data, no auth. */
import { sql } from "drizzle-orm";
import { db } from "@/db/client";

export async function GET() {
  try {
    await db().run(sql`select 1`);
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ ok: false }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
