/**
 * Daily housekeeping (src/core/maintenance.ts). Vercel Cron calls it with
 * `Authorization: Bearer $CRON_SECRET` (vercel.json); any other scheduler can
 * do the same. Without CRON_SECRET set it's off.
 */
import { timingSafeEqual } from "node:crypto";
import { pruneStale } from "@/core/maintenance";
import { db } from "@/db/client";

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return given.length === want.length && timingSafeEqual(given, want);
}

export async function GET(req: Request) {
  if (!authorized(req)) return new Response("Not found", { status: 404 });
  const report = await pruneStale(db());
  console.info("[maintenance]", JSON.stringify(report));
  return Response.json(report, { headers: { "Cache-Control": "no-store" } });
}
