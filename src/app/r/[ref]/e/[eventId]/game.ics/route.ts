/**
 * One game from a shared RSVP link as an .ics file ("Add to calendar", ideation
 * review Q4). Per game only: a whole feed for whoever was picked would show
 * that person's games to anyone with the link (ADR 0013).
 */
import { execute, getRsvpLinkView } from "@/core/commands";
import { singleGameCalendar } from "@/lib/calendar";
import { ipFrom, limitResponse } from "@/lib/rate-limit";
import { DEAD_RSVP_LINK, linkSession } from "@/lib/rsvp-link";

export async function GET(req: Request, { params }: RouteContext<"/r/[ref]/e/[eventId]/game.ics">) {
  const limited = await limitResponse("linkIp", ipFrom(req.headers));
  if (limited) return limited;
  const { ref: token, eventId } = await params;
  const session = await linkSession(token);
  if (!session) return new Response(DEAD_RSVP_LINK, { status: 404 });
  const r = await execute(session.ctx, getRsvpLinkView, {});
  if (!r.ok || r.status !== "done") return new Response("Couldn't load the games.", { status: 500 });
  return singleGameCalendar(
    r.result.crewName,
    r.result.events.find((e) => e.id === eventId),
  );
}
