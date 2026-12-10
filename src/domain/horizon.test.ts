import { describe, expect, it } from "vitest";
import { furtherThan, horizonFrom, horizonWords } from "./horizon";

describe("player horizon", () => {
  it("starts at 30 days and takes only the steps it offers", () => {
    expect(horizonFrom(undefined)).toBe(30);
    expect(horizonFrom("90")).toBe(90);
    expect(horizonFrom("180")).toBe(180);
    for (const bad of ["14", "365", "abc", "", ["90"]]) expect(horizonFrom(bad)).toBe(30);
  });

  it("steps further out, then stops", () => {
    expect(furtherThan(30)).toBe(90);
    expect(furtherThan(90)).toBe(180);
    expect(furtherThan(180)).toBeNull();
    expect([30, 90, 180].map(horizonWords)).toEqual(["the next 30 days", "the next 3 months", "the next 6 months"]);
  });
});
