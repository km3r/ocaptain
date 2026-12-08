import { describe, expect, it } from "vitest";
import type { PlayerEvent, RsvpLinkView } from "@/core/commands";
import { linkPreview } from "./link-preview";

const game = (over: Partial<PlayerEvent> = {}): PlayerEvent => ({
  id: "e1",
  title: "Saturday 4s",
  cover: "☀️",
  kind: "pickup",
  series: null,
  when: "Sat 12/5 · 10:00 am",
  startsAt: "2026-12-05T16:00:00.000Z",
  endsAt: null,
  where: "Westside Sand Dome",
  address: null,
  mapUrl: null,
  opponent: null,
  chat: null,
  cancelled: false,
  rsvpMode: "players",
  canRsvp: true,
  blocked: null,
  myStatus: null,
  myNote: null,
  counts: { in: 6, maybe: 1, waitlist: 0 },
  capacity: 8,
  spotsLeft: 2,
  needs: ["1 S"],
  waitlistPlace: null,
  whoIsIn: ["Jordan", "Priya"],
  rsvpCloses: null,
  cost: null,
  version: 1,
  ...over,
});

const view = (over: Partial<RsvpLinkView> = {}): RsvpLinkView => ({
  crewName: "Thursday Crew",
  look: { emoji: "🦈", color: "sky" },
  link: { kind: "event", id: "e1", title: "Saturday 4s" },
  events: [game()],
  people: [],
  me: null,
  open: true,
  pushKinds: [],
  ...over,
});

describe("linkPreview (Q1)", () => {
  it("an event link reads like an invite: when, counts, what's needed, spots", () => {
    const p = linkPreview(view());
    expect(p.title).toBe("Saturday 4s · Sat 12/5 · 10:00 am");
    expect(p.description).toBe("6 in so far · Need 1 S · 2 spots left · tap to answer");
    expect(p.card).toMatchObject({
      eyebrow: "Thursday Crew",
      title: "Saturday 4s",
      cta: "Tap to answer",
      emoji: "☀️",
      color: "sky",
    });
  });

  it("never names anyone", () => {
    expect(JSON.stringify(linkPreview(view()))).not.toMatch(/Jordan|Priya/);
  });

  it("a series link shows its next game and how many are coming up", () => {
    const p = linkPreview(
      view({
        link: { kind: "series", id: "s1", title: "Coed 6s Winter" },
        events: [
          game({ cancelled: true, title: "Week 3" }),
          game({ title: "Week 4", spotsLeft: null, needs: [] }),
          game({ title: "Week 5" }),
        ],
        open: false,
      }),
    );
    expect(p.title).toBe("Coed 6s Winter");
    expect(p.description).toBe("Next: Week 4, Sat 12/5 · 10:00 am · 6 in so far · 2 games coming up");
    expect(p.card.cta).toBe("See who’s in");
  });

  it("says when there's nothing on it, and when a game is full", () => {
    expect(linkPreview(view({ events: [] })).description).toBe("No games on this link right now.");
    expect(linkPreview(view({ events: [game({ spotsLeft: 0 })] })).description).toContain("Full, waitlist open");
  });
});
