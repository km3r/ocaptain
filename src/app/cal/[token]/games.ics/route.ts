/**
 * Read-only calendar feed: one person's next 60 days, or (ADR 0017) an
 * account's, across its crews, for calendar apps to subscribe to. The token
 * can only read (it's signed for this purpose, not as a player link);
 * resetting it, or archiving the person, turns it off.
 */
import { PLAYER_SCOPES } from "@/core/commands";
import { playerLinkSecret, resolveAccountCalendarFeed, resolveCalendarFeed } from "@/core/player-links";
import { db } from "@/db/client";
import { accountCalendar, playerCalendar } from "@/lib/calendar";
import { ipFrom, limitResponse } from "@/lib/rate-limit";

export async function GET(req: Request, { params }: RouteContext<"/cal/[token]/games.ics">) {
  const limited = await limitResponse("playerIp", ipFrom(req.headers));
  if (limited) return limited;
  const { token } = await params;
  const person = await resolveCalendarFeed(db(), playerLinkSecret(), token);
  if (!person) {
    const userId = await resolveAccountCalendarFeed(db(), playerLinkSecret(), token);
    if (userId) return accountCalendar(db(), userId);
    return new Response("This calendar link doesn't work anymore.", { status: 404 });
  }
  return playerCalendar({
    db: db(),
    crewId: person.crewId,
    actor: { kind: "player", personId: person.id },
    // Reading only: the feed shows the player view and nothing else.
    scopes: new Set([...PLAYER_SCOPES].filter((x) => x === "read")),
  });
}
