/**
 * Rate limits for pages, actions and route handlers (src/core/rate-limit.ts
 * holds the rules). The client IP comes from X-Forwarded-For, which the host
 * must set and overwrite (Vercel does; behind your own proxy, configure it to).
 */
import "server-only";
import { headers } from "next/headers";
import { hit, tooMany, type RateRuleName } from "@/core/rate-limit";
import { db } from "@/db/client";

export function ipFrom(h: Headers): string {
  const forwarded = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || h.get("x-real-ip")?.trim() || "unknown";
}

export async function clientIp(): Promise<string> {
  return ipFrom(await headers());
}

/** Counts a hit for each (rule, subject); returns a message for people if any is over its limit. */
export async function overLimit(...checks: [RateRuleName, string][]): Promise<string | null> {
  let worst = 0;
  for (const [rule, subject] of checks) {
    const r = await hit(db(), rule, subject);
    if (!r.ok) worst = Math.max(worst, r.retryAfter);
  }
  return worst ? tooMany(worst) : null;
}

/** For route handlers: a 429 with Retry-After, or null. */
export async function limitResponse(rule: RateRuleName, subject: string): Promise<Response | null> {
  const r = await hit(db(), rule, subject);
  if (r.ok) return null;
  return new Response(tooMany(r.retryAfter), {
    status: 429,
    headers: { "Retry-After": String(r.retryAfter), "Content-Type": "text/plain; charset=utf-8" },
  });
}
