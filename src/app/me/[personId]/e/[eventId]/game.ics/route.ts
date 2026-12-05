/** One game from My games (an account acting as its person, ADR 0011) as an .ics file. */
import { execute, getPlayerView } from "@/core/commands";
import { singleGameCalendar } from "@/lib/calendar";
import { requirePlayer } from "@/lib/session";

export async function GET(_req: Request, { params }: RouteContext<"/me/[personId]/e/[eventId]/game.ics">) {
  const { personId, eventId } = await params;
  const { ctx } = await requirePlayer(personId);
  const r = await execute(ctx, getPlayerView, { days: 60 });
  if (!r.ok || r.status !== "done") return new Response("Couldn't load your games.", { status: 500 });
  return singleGameCalendar(
    r.result.crewName,
    r.result.events.find((e) => e.id === eventId),
  );
}
