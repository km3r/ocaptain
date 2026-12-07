import { describe, expect, it } from "vitest";
import { PLAYED_WITH_WINDOW_MS, playedWith, type SharedGame } from "./playedWith";

const now = new Date("2026-12-06T12:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);
const g = (eventId: string, otherUserId: string, more: Partial<SharedGame> = {}): SharedGame => ({
  eventId,
  crewId: "tue",
  startsAt: daysAgo(10),
  cancelled: false,
  crewCounts: true,
  otherUserId,
  ...more,
});
const rules = { me: "u", now, hidden: new Set<string>(), notFindable: new Set<string>() };

describe("playedWith", () => {
  it("counts distinct games per account, most first, with the latest game and crews", () => {
    const r = playedWith(
      [
        g("e1", "sam"),
        g("e2", "sam", { startsAt: daysAgo(3), crewId: "beach" }),
        g("e3", "sam"),
        g("e1", "sam"), // the same game twice (two rows) counts once
        g("e1", "maya"),
      ],
      rules,
    );
    expect(r.map((x) => [x.userId, x.count])).toEqual([
      ["sam", 3],
      ["maya", 1],
    ]);
    expect(r[0]?.last).toEqual(daysAgo(3));
    expect(r[0]?.crewIds).toEqual(["tue", "beach"]);
  });

  it("keeps to the last two years of past games", () => {
    const old = new Date(now.getTime() - PLAYED_WITH_WINDOW_MS - 1);
    const future = new Date(now.getTime() + 86_400_000);
    expect(playedWith([g("old", "sam", { startsAt: old }), g("next", "sam", { startsAt: future })], rules)).toEqual([]);
    expect(playedWith([g("e", "sam", { startsAt: daysAgo(700) })], rules)).toHaveLength(1);
  });

  it("skips cancelled games and crews that turned suggestions off", () => {
    expect(playedWith([g("e1", "sam", { cancelled: true }), g("e2", "sam", { crewCounts: false })], rules)).toEqual([]);
  });

  it("never suggests yourself, hidden accounts or accounts that aren't findable", () => {
    const r = playedWith([g("e", "u"), g("e", "hid"), g("e", "off"), g("e", "sam")], {
      ...rules,
      hidden: new Set(["hid"]),
      notFindable: new Set(["off"]),
    });
    expect(r.map((x) => x.userId)).toEqual(["sam"]);
  });
});
