import { describe, expect, it } from "vitest";
import { isRealDate, parseIsoDate, weeklyDates } from "./recurrence";

describe("weeklyDates", () => {
  it("generates N weekly dates", () => {
    expect(weeklyDates("2026-11-12", 4)).toEqual(["2026-11-12", "2026-11-19", "2026-11-26", "2026-12-03"]);
  });

  it("extends the season past skipped dates by default", () => {
    expect(weeklyDates("2026-11-12", 4, ["2026-11-26"])).toEqual([
      "2026-11-12",
      "2026-11-19",
      "2026-12-03",
      "2026-12-10",
    ]);
  });

  it("can drop skipped dates instead of extending", () => {
    expect(weeklyDates("2026-11-12", 4, ["2026-11-26"], { extendOnSkip: false })).toEqual([
      "2026-11-12",
      "2026-11-19",
      "2026-12-03",
    ]);
  });

  it("ignores skip dates that aren't on the schedule", () => {
    expect(weeklyDates("2026-11-12", 2, ["2026-11-13"])).toEqual(["2026-11-12", "2026-11-19"]);
  });

  it("crosses DST and year boundaries without drifting", () => {
    expect(weeklyDates("2026-10-29", 2)).toEqual(["2026-10-29", "2026-11-05"]);
    expect(weeklyDates("2026-12-24", 3)).toEqual(["2026-12-24", "2026-12-31", "2027-01-07"]);
  });

  it("rejects invalid input", () => {
    expect(() => weeklyDates("2026-02-30", 1)).toThrow();
    expect(() => weeklyDates("12/3/2026", 1)).toThrow();
    expect(() => weeklyDates("2026-12-03", -1)).toThrow();
    expect(() => parseIsoDate("2026-13-01")).toThrow();
  });
});

describe("isRealDate", () => {
  it("accepts real calendar days only", () => {
    expect(["2026-12-31", "2028-02-29", "2026-01-01"].map(isRealDate)).toEqual([true, true, true]);
    expect(["2026-02-29", "2026-02-31", "2026-13-01", "2026-00-10", "2026-1-01", "12/3/2026"].map(isRealDate)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
  });
});
