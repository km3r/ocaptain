import { describe, expect, it } from "vitest";
import type { RsvpStatus } from "./types";
import {
  nextWaitlistedAt,
  promotions,
  waitlistMovesItself,
  waitlistOrder,
  waitlistPlace,
  type WaitlistRow,
} from "./waitlist";

const now = new Date("2026-12-09T18:00:00Z");
const at = (min: number) => new Date(now.getTime() - (60 - min) * 60_000);
const row = (personId: string, status: RsvpStatus, waitlistedMin?: number, updatedMin = 50): WaitlistRow => ({
  personId,
  name: personId,
  status,
  waitlistedAt: waitlistedMin === undefined ? null : at(waitlistedMin),
  updatedAt: at(updatedMin),
});
const event = {
  status: "scheduled" as const,
  startsAt: new Date("2026-12-11T01:00:00Z"),
  rsvpDeadline: null,
  capacity: 2,
};

describe("waitlistOrder", () => {
  it("goes by when people joined the line, not when their row last changed", () => {
    const rows = [row("sam", "waitlist", 10, 55), row("ana", "waitlist", 20, 21), row("dee", "in")];
    expect(waitlistOrder(rows).map((r) => r.personId)).toEqual(["sam", "ana"]);
    expect(waitlistPlace(rows, "ana")).toBe(2);
    expect(waitlistPlace(rows, "dee")).toBeNull();
  });

  it("falls back to the last change for rows from before waitlistedAt", () => {
    const rows = [row("sam", "waitlist", undefined, 30), row("ana", "waitlist", 20)];
    expect(waitlistOrder(rows).map((r) => r.personId)).toEqual(["ana", "sam"]);
  });

  it("breaks ties by name, so one write's waitlist doesn't flicker", () => {
    const rows = [row("zed", "waitlist", 5), row("ana", "waitlist", 5)];
    expect(waitlistOrder(rows).map((r) => r.personId)).toEqual(["ana", "zed"]);
  });
});

describe("nextWaitlistedAt", () => {
  it("stamps joining, keeps staying, clears leaving", () => {
    expect(nextWaitlistedAt(undefined, "waitlist", now)).toEqual(now);
    expect(nextWaitlistedAt(row("a", "maybe"), "waitlist", now)).toEqual(now);
    expect(nextWaitlistedAt(row("a", "waitlist", 10), "waitlist", now)).toEqual(at(10));
    expect(nextWaitlistedAt(row("a", "waitlist", undefined, 30), "waitlist", now)).toEqual(at(30));
    expect(nextWaitlistedAt(row("a", "waitlist", 10), "in", now)).toBeNull();
  });
});

describe("waitlistMovesItself", () => {
  it("only while players can still answer", () => {
    expect(waitlistMovesItself(event, now)).toBe(true);
    expect(waitlistMovesItself({ ...event, startsAt: now }, now)).toBe(false);
    expect(waitlistMovesItself({ ...event, rsvpDeadline: now }, now)).toBe(false);
    expect(waitlistMovesItself({ ...event, status: "cancelled" }, now)).toBe(false);
  });
});

describe("promotions", () => {
  const full = [row("a", "in"), row("b", "in"), row("w1", "waitlist", 10), row("w2", "waitlist", 20)];
  const before = { capacity: 2, inCount: 2 };

  it("moves the first in line up when someone in drops", () => {
    const rows = full.map((r) => (r.personId === "a" ? { ...r, status: "out" as const } : r));
    expect(promotions({ event, before, rows, now })).toEqual(["w1"]);
  });

  it("fills every spot a raised or cleared capacity opens", () => {
    expect(promotions({ event: { ...event, capacity: 3 }, before, rows: full, now })).toEqual(["w1"]);
    expect(promotions({ event: { ...event, capacity: 5 }, before, rows: full, now })).toEqual(["w1", "w2"]);
    expect(promotions({ event: { ...event, capacity: null }, before, rows: full, now })).toEqual(["w1", "w2"]);
  });

  it("does nothing when no spot opened", () => {
    expect(promotions({ event, before, rows: full, now })).toEqual([]);
    // One out, another in: a swap.
    const swap = [row("a", "out"), row("b", "in"), row("c", "in"), row("w1", "waitlist", 10)];
    expect(promotions({ event, before, rows: swap, now })).toEqual([]);
    // Capacity lowered.
    expect(promotions({ event: { ...event, capacity: 1 }, before, rows: full, now })).toEqual([]);
  });

  it("fills spots left open before once another one opens", () => {
    const rows = [row("a", "out"), row("w1", "waitlist", 10), row("w2", "waitlist", 20)];
    expect(promotions({ event, before: { capacity: 2, inCount: 1 }, rows, now })).toEqual(["w1", "w2"]);
  });

  it("leaves people this write set alone", () => {
    const rows = [row("a", "out"), row("b", "in"), row("w1", "waitlist", 10), row("w2", "waitlist", 20)];
    expect(promotions({ event, before, rows, touched: new Set(["w1"]), now })).toEqual(["w2"]);
  });

  it("stops once RSVPs close or the game starts", () => {
    const rows = full.map((r) => (r.personId === "a" ? { ...r, status: "out" as const } : r));
    expect(promotions({ event: { ...event, rsvpDeadline: now }, before, rows, now })).toEqual([]);
    expect(promotions({ event: { ...event, startsAt: now }, before, rows, now })).toEqual([]);
  });
});
