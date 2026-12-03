/**
 * The player link's .ics (M4). Kept for calendars already subscribed to it;
 * new subscriptions use the read-only feed (/cal/<token>/games.ics).
 */
import { playerCalendar } from "@/lib/calendar";
import { playerSession } from "@/lib/player";
import { ipFrom, limitResponse } from "@/lib/rate-limit";

export async function GET(req: Request, { params }: RouteContext<"/p/[token]/calendar.ics">) {
  const limited = await limitResponse("playerIp", ipFrom(req.headers));
  if (limited) return limited;
  const { token } = await params;
  const session = await playerSession(token);
  if (!session) return new Response("This link doesn't work anymore.", { status: 404 });
  return playerCalendar(session.ctx);
}
