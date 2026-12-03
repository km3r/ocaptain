import { describe, expect, it } from "vitest";
import { localDate, zonedToUtc } from "./time";

const CHI = "America/Chicago";

describe("zonedToUtc", () => {
  it("converts winter (CST, UTC-6) evening across the UTC date line", () => {
    expect(zonedToUtc("2026-12-03", "19:00", CHI).toISOString()).toBe("2026-12-04T01:00:00.000Z");
  });

  it("converts summer (CDT, UTC-5)", () => {
    expect(zonedToUtc("2026-07-01", "19:00", CHI).toISOString()).toBe("2026-07-02T00:00:00.000Z");
  });

  it("handles positive offsets", () => {
    expect(zonedToUtc("2026-12-03", "09:30", "Asia/Kolkata").toISOString()).toBe("2026-12-03T04:00:00.000Z");
  });

  it("shifts nonexistent spring-forward times forward", () => {
    // 2026-03-08 02:30 doesn't exist in Chicago; 03:30 CDT = 08:30Z.
    expect(zonedToUtc("2026-03-08", "02:30", CHI).toISOString()).toBe("2026-03-08T08:30:00.000Z");
  });

  it("round-trips through localDate", () => {
    expect(localDate(zonedToUtc("2026-12-03", "23:30", CHI), CHI)).toBe("2026-12-03");
  });

  it("rejects malformed input", () => {
    expect(() => zonedToUtc("12/3/2026", "19:00", CHI)).toThrow();
    expect(() => zonedToUtc("2026-12-03", "7pm", CHI)).toThrow();
  });
});
