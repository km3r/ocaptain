/**
 * Where the installed app opens (ADR 0016 addendum 2026-12-08): a captain's crew Home, a player's My games,
 * or, with no account, the player link or shared RSVP link it was installed from (`home`, checked: only
 * those paths, and only while the link works). Otherwise sign in.
 */
import { NextResponse } from "next/server";
import { listMemberships } from "@/core/account";
import { db } from "@/db/client";
import { appHome } from "@/lib/app-home";
import { playerSession } from "@/lib/player";
import { clientIp, overLimit } from "@/lib/rate-limit";
import { linkSession } from "@/lib/rsvp-link";
import { getSessionUser, myPlayers } from "@/lib/session";

async function linkWorks(home: string): Promise<boolean> {
  const [, kind, token = ""] = home.split("/");
  if (await overLimit([kind === "p" ? "playerIp" : "linkIp", await clientIp()])) return true; // let the page say so
  return kind === "p" ? !!(await playerSession(token)) : !!(await linkSession(token));
}

export async function GET(req: Request) {
  const go = (path: string) =>
    NextResponse.redirect(new URL(path, req.url), {
      headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    });
  const user = await getSessionUser();
  if (user) {
    const [crews, plays] = await Promise.all([listMemberships(db(), user.id), myPlayers(user.id)]);
    if (crews.length) return go("/");
    if (plays.length) return go("/me");
  }
  const home = appHome(new URL(req.url).searchParams.get("home"));
  if (home && (await linkWorks(home))) return go(home);
  return go(user ? "/welcome" : "/sign-in");
}
