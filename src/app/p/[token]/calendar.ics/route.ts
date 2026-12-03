/** "Add all to my calendar": the player's next 60 days as iCalendar. Subscribable; same token rules as the page. */
import { execute, getPlayerView } from "@/core/commands";
import { buildIcs } from "@/domain/ics";
import { playerSession } from "@/lib/player";
import { ipFrom, limitResponse } from "@/lib/rate-limit";

export async function GET(req: Request, { params }: RouteContext<"/p/[token]/calendar.ics">) {
  const limited = await limitResponse("playerIp", ipFrom(req.headers));
  if (limited) return limited;
  const { token } = await params;
  const session = await playerSession(token);
  if (!session) return new Response("This link doesn't work anymore.", { status: 404 });
  const r = await execute(session.ctx, getPlayerView, { days: 60 });
  if (!r.ok || r.status !== "done") return new Response("Couldn't load your games.", { status: 500 });
  const v = r.result;
  const ics = buildIcs(
    `${v.crewName} · ${v.person.greeting}`,
    v.events.map((e) => ({
      uid: `${e.id}@ocaptain`,
      start: new Date(e.startsAt),
      end: e.endsAt ? new Date(e.endsAt) : null,
      title: e.opponent && !e.title.includes(e.opponent) ? `${e.title} vs ${e.opponent}` : e.title,
      location: [e.where, e.address].filter(Boolean).join(", ") || null,
      description: e.chat ? `${e.chat.label}: ${e.chat.url}` : null,
      url: e.chat?.url ?? null,
      cancelled: e.cancelled,
    })),
    new Date(),
  );
  return new Response(ics, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="games.ics"',
    },
  });
}
