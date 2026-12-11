import { timingSafeEqual } from "node:crypto";

/**
 * Is this a call from our scheduler (/api/push, /api/maintenance)? It must carry
 * `Authorization: Bearer $CRON_SECRET`, compared in constant time. With no secret set,
 * nothing is: the routes then answer 404 like any unknown path.
 */
export function cronAuthorized(req: Request, secret = process.env.CRON_SECRET): boolean {
  if (!secret) return false;
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return given.length === want.length && timingSafeEqual(given, want);
}
