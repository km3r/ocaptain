/**
 * Daily housekeeping (src/core/maintenance.ts). Vercel Cron calls it with
 * `Authorization: Bearer $CRON_SECRET` (vercel.json); any other scheduler can
 * do the same. Without CRON_SECRET set it's off.
 */
import { pruneStale } from "@/core/maintenance";
import { db } from "@/db/client";
import { cronAuthorized } from "@/lib/cron-auth";

export async function GET(req: Request) {
  if (!cronAuthorized(req)) return new Response("Not found", { status: 404 });
  const report = await pruneStale(db());
  console.info("[maintenance]", JSON.stringify(report));
  return Response.json(report, { headers: { "Cache-Control": "no-store" } });
}
