import { describe, expect, it } from "vitest";
import { findClashes, type TimelineGame } from "./clash";

const at = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 10, h, m));
const game = (key: string, start: Date, more: Partial<TimelineGame> = {}): TimelineGame => ({
  key,
  start,
  end: null,
  going: true,
  cancelled: false,
  ...more,
});

describe("findClashes", () => {
  it("notes overlapping games on both, using two hours when there's no end time", () => {
    const c = findClashes([game("beach", at(18, 30)), game("coed", at(19)), game("late", at(21))]);
    expect(c.get("beach")).toEqual(["coed"]);
    expect(c.get("coed")).toEqual(["beach"]);
    expect(c.has("late")).toBe(false);
  });

  it("uses the end time when there is one, and back-to-back games don't clash", () => {
    expect(findClashes([game("a", at(18), { end: at(19) }), game("b", at(19))]).size).toBe(0);
    expect(findClashes([game("a", at(18), { end: at(20) }), game("b", at(19, 30))]).get("a")).toEqual(["b"]);
  });

  it("ignores games they aren't going to and cancelled ones", () => {
    expect(findClashes([game("a", at(18)), game("b", at(18), { going: false })]).size).toBe(0);
    expect(findClashes([game("a", at(18)), game("b", at(18), { cancelled: true })]).size).toBe(0);
  });

  it("lists every overlap, earliest first", () => {
    const c = findClashes([game("c", at(19)), game("a", at(18)), game("b", at(18, 30))]);
    expect(c.get("a")).toEqual(["b", "c"]);
    expect(c.get("c")).toEqual(["a", "b"]);
  });
});
