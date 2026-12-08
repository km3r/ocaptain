"use client";
import { useEffect } from "react";
import { markSeen, parseSeen, SEEN_MAX_AGE } from "@/lib/seen-cookie";

/**
 * Marks a crew's activity seen on this device once the page shows it (Home,
 * Activity), so Home's "new changes" banner shows each change once. Written
 * in the browser: a server action setting a cookie would re-render the page
 * and hide the banner while it's being read.
 */
export function MarkSeen({ cookie, crewId, cursor }: { cookie: string; crewId: string; cursor: string | null }) {
  useEffect(() => {
    if (!cursor) return;
    const prefix = `${cookie}=`;
    const raw = document.cookie
      .split("; ")
      .find((c) => c.startsWith(prefix))
      ?.slice(prefix.length);
    const value = encodeURIComponent(JSON.stringify(markSeen(parseSeen(raw), crewId, cursor)));
    const secure = location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${prefix}${value}; Path=/; Max-Age=${SEEN_MAX_AGE}; SameSite=Lax${secure}`;
  }, [cookie, crewId, cursor]);
  return null;
}
