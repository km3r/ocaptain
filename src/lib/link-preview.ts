/**
 * What a shared RSVP link shows when it's pasted into a chat (ideation review Q1): the page title, the
 * description and the Open Graph card. Counts only, never names: chat apps cache previews and they travel
 * further than the link's page does. Pure, so it's unit-tested.
 */
import type { PlayerEvent, RsvpLinkView } from "@/core/commands";
import { DEFAULT_CREW_COLOR, DEFAULT_CREW_EMOJI, type CrewColor } from "@/domain/look";

export interface LinkPreview {
  title: string;
  description: string;
  card: {
    /** Small line at the top: the crew. */
    eyebrow: string;
    /** The event, series or crew. */
    title: string;
    /** "Sat 12/5 · 10:00 am · Westside Sand Dome" */
    when: string | null;
    /** "6 in so far", "Need 1 MB", "2 spots left" */
    facts: string[];
    /** "Tap to answer", or why not. */
    cta: string;
    /** The game's cover emoji (or the crew's) on the crew's decorative colour (ADR 0015). */
    emoji: string;
    color: CrewColor;
  };
}

/** The game a preview is about: the next one still on, else the first. */
function nextGame(events: readonly PlayerEvent[]): PlayerEvent | undefined {
  return events.find((e) => !e.cancelled) ?? events[0];
}

/** "6 in so far", needs, spots: what moves a maybe. */
export function gameFacts(e: PlayerEvent): string[] {
  if (e.cancelled) return ["Cancelled"];
  const spots =
    e.spotsLeft === null
      ? null
      : e.spotsLeft === 0
        ? "Full, waitlist open"
        : `${e.spotsLeft} spot${e.spotsLeft === 1 ? "" : "s"} left`;
  return [
    e.counts.in ? `${e.counts.in} in so far` : "Nobody in yet",
    e.needs.length ? `Need ${e.needs.join(", ")}` : null,
    spots,
  ].filter((x): x is string => x !== null);
}

export function linkPreview(v: RsvpLinkView): LinkPreview {
  const next = nextGame(v.events);
  const cta = v.open ? "Tap to answer" : "See who’s in";
  const when = next ? [next.when, next.where].filter(Boolean).join(" · ") : null;
  const facts = next ? gameFacts(next) : [];
  const look = { emoji: v.link.kind === "event" && next ? next.cover : v.look.emoji, color: v.look.color };

  if (v.link.kind === "event" && next) {
    return {
      title: `${next.title} · ${next.when}`,
      description: [...facts, v.open ? "tap to answer" : null].filter(Boolean).join(" · "),
      card: { eyebrow: v.crewName, title: next.title, when, facts, cta, ...look },
    };
  }
  const upcoming = v.events.filter((e) => !e.cancelled).length;
  const games = `${upcoming} game${upcoming === 1 ? "" : "s"} coming up`;
  const title = v.link.kind === "crew" ? `${v.link.title}: our games` : v.link.title;
  if (!next)
    return {
      title,
      description: "No games on this link right now.",
      card: { eyebrow: v.crewName, title, when: null, facts: [], cta: "Check back later", ...look },
    };
  return {
    title,
    description: [`Next: ${next.title === title ? "" : `${next.title}, `}${next.when}`, ...facts, games]
      .filter(Boolean)
      .join(" · "),
    card: {
      eyebrow: v.crewName,
      title,
      when: `Next: ${when ?? next.when}`,
      facts: [...facts, games],
      cta,
      ...look,
    },
  };
}

export const DEAD_LINK_PREVIEW: LinkPreview = {
  title: "Link not working",
  description: "Ask your organizer for the new one.",
  card: {
    eyebrow: "ocaptain",
    title: "Link not working",
    when: null,
    facts: [],
    cta: "Ask for the new link",
    emoji: DEFAULT_CREW_EMOJI,
    color: DEFAULT_CREW_COLOR,
  },
};

/** The app's public origin for absolute preview URLs (chat apps need them), when it's set. */
export function publicOrigin(): URL | undefined {
  const base = process.env.BETTER_AUTH_URL;
  if (!base) return undefined;
  try {
    return new URL(base);
  } catch {
    return undefined;
  }
}
