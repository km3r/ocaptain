/** One game from a player link as an .ics file ("Add to calendar", ideation review Q4). */
import { execute, getPlayerView } from "@/core/commands";
import { singleGameCalendar } from "@/lib/calendar";
import { DEAD_LINK, playerSession } from "@/lib/player";
import { ipFrom, limitResponse } from "@/lib/rate-limit";

export async function GET(req: Request, { params }: RouteContext<"/p/[token]/e/[eventId]/game.ics">) {
  const limited = await limitResponse("playerIp", ipFrom(req.headers));
  if (limited) return limited;
  const { token, eventId } = await params;
  const session = await playerSession(token);
  if (!session) return new Response(DEAD_LINK, { status: 404 });
  const r = await execute(session.ctx, getPlayerView, { days: 60 });
  if (!r.ok || r.status !== "done") return new Response("Couldn't load your games.", { status: 500 });
  return singleGameCalendar(
    r.result.crewName,
    r.result.events.find((e) => e.id === eventId),
  );
}
