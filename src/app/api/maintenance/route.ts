/**
 * Daily housekeeping (src/core/maintenance.ts). Vercel Cron calls it with
 * `Authorization: Bearer $CRON_SECRET` (vercel.json); any other scheduler can
 * do the same. Without CRON_SECRET set it's off.
 */
import { housekeeping } from "@/core/maintenance";
import { db } from "@/db/client";
import { cronAuthorized } from "@/lib/cron-auth";

export async function GET(req: Request) {
  if (!cronAuthorized(req)) return new Response("Not found", { status: 404 });
  const report = await housekeeping(db());
  console.info("[maintenance]", JSON.stringify(report));
  // A bug somewhere wrote a row joining two crews (src/core/integrity.ts): loud, so it shows in the logs.
  if (report.crossCrew.length) console.error("[maintenance] cross-crew rows", JSON.stringify(report.crossCrew));
  return Response.json(report, { headers: { "Cache-Control": "no-store" } });
}
