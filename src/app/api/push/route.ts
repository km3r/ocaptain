/**
 * Scheduled push run (ADR 0016): queue game reminders, "RSVPs close soon" and captains' urgent "Needs
 * attention", then send everything queued.
 * Called every 15 minutes by .github/workflows/push.yml with `Authorization: Bearer $CRON_SECRET`; any
 * other scheduler can do the same. Off without CRON_SECRET or the VAPID keys.
 */
import { timingSafeEqual } from "node:crypto";
import { planCaptainNotices } from "@/core/captain-push";
import { pushConfig, runPush } from "@/core/push";
import { db } from "@/db/client";

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return given.length === want.length && timingSafeEqual(given, want);
}

async function run(req: Request) {
  if (!authorized(req)) return new Response("Not found", { status: 404 });
  const keys = pushConfig();
  if (!keys) return Response.json({ off: "VAPID keys are not set" }, { headers: { "Cache-Control": "no-store" } });
  const now = new Date();
  // Captains' "Needs attention" first (it reads through the commands), then players' plans and every send.
  const captains = await planCaptainNotices(db(), now);
  const report = await runPush(db(), keys, now);
  report.queued += captains;
  console.info("[push]", JSON.stringify(report));
  return Response.json(report, { headers: { "Cache-Control": "no-store" } });
}

export const GET = run;
export const POST = run;
