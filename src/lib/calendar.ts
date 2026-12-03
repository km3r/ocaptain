/**
 * A player's games as iCalendar, for the player link's calendar.ics and the
 * read-only calendar feed (/cal/<token>/games.ics). Same view as the page.
 */
import "server-only";
import { execute, getPlayerView, type CommandContext } from "@/core/commands";
import { buildIcs } from "@/domain/ics";

export async function playerCalendar(ctx: CommandContext): Promise<Response> {
  const r = await execute(ctx, getPlayerView, { days: 60 });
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
      "Cache-Control": "private, no-store",
    },
  });
}
