/**
 * A player's games as iCalendar, for the player link's calendar.ics and the
 * read-only calendar feed (/cal/<token>/games.ics). Same view as the page.
 * Plus one game at a time ("Add to calendar" on a card, ideation review Q4).
 */
import "server-only";
import { listMyPlayers } from "@/core/account";
import { execute, getPlayerView, PLAYER_SCOPES, type CommandContext, type PlayerEvent } from "@/core/commands";
import type { Db } from "@/db/client";
import { buildIcs, googleCalendarUrl, type IcsEvent } from "@/domain/ics";

/** One game as a calendar entry: title, time, place and the chat link. Never names or notes. */
export function calendarEntry(e: PlayerEvent): IcsEvent {
  return {
    uid: `${e.id}@ocaptain`,
    start: new Date(e.startsAt),
    end: e.endsAt ? new Date(e.endsAt) : null,
    title: e.opponent && !e.title.includes(e.opponent) ? `${e.title} vs ${e.opponent}` : e.title,
    location: [e.where, e.address].filter(Boolean).join(", ") || null,
    description: e.chat ? `${e.chat.label}: ${e.chat.url}` : null,
    url: e.chat?.url ?? null,
    cancelled: e.cancelled,
  };
}

export const googleCalendarFor = (e: PlayerEvent) => googleCalendarUrl(calendarEntry(e));

function icsResponse(ics: string, filename: string): Response {
  return new Response(ics, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `inline; filename="${filename}"`,
      "Cache-Control": "private, no-store",
    },
  });
}

export async function playerCalendar(ctx: CommandContext): Promise<Response> {
  const r = await execute(ctx, getPlayerView, { days: 60 });
  if (!r.ok || r.status !== "done") return new Response("Couldn't load your games.", { status: 500 });
  const v = r.result;
  return icsResponse(
    buildIcs(`${v.crewName} · ${v.person.greeting}`, v.events.map(calendarEntry), new Date()),
    "games.ics",
  );
}

/**
 * The account's feed (ADR 0017, Part B): every crew it plays in, the next 60 days, each crew's games as that
 * crew's player view shows them. Crews joined later show up on their own.
 */
export async function accountCalendar(db: Db, userId: string): Promise<Response> {
  const players = await listMyPlayers(db, userId);
  const views = await Promise.all(
    players.map((p) =>
      execute(
        {
          db,
          crewId: p.crewId,
          actor: { kind: "player", personId: p.personId },
          // Reading only, like a person's feed.
          scopes: new Set([...PLAYER_SCOPES].filter((x) => x === "read")),
        },
        getPlayerView,
        { days: 60 },
      ),
    ),
  );
  const events = views.flatMap((r) => (r.ok && r.status === "done" ? r.result.events : []));
  events.sort((a, z) => a.startsAt.localeCompare(z.startsAt));
  return icsResponse(buildIcs("ocaptain · My games", events.map(calendarEntry), new Date()), "games.ics");
}

/** One game as a downloadable .ics, from whatever view the caller may see (a player link, a shared link, /me). */
export function singleGameCalendar(crewName: string, e: PlayerEvent | undefined): Response {
  if (!e) return new Response("That game isn't on this link.", { status: 404 });
  return icsResponse(buildIcs(crewName, [calendarEntry(e)], new Date()), "game.ics");
}
