import { describe, expect, it } from "vitest";
import { formatWhen, localDate, localTime, zonedToUtc } from "./time";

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

  it("shifts spring-forward gaps forward east of UTC too", () => {
    // 2026-03-29 02:30 doesn't exist in Berlin; 03:30 CEST = 01:30Z.
    expect(zonedToUtc("2026-03-29", "02:30", "Europe/Berlin").toISOString()).toBe("2026-03-29T01:30:00.000Z");
  });

  it("resolves fall-back times that happen twice to the first one, on either side of UTC", () => {
    // 01:30 on 2026-11-01 happens in CDT (06:30Z) and again in CST (07:30Z).
    expect(zonedToUtc("2026-11-01", "01:30", CHI).toISOString()).toBe("2026-11-01T06:30:00.000Z");
    // 02:30 on 2026-10-25 happens in CEST (00:30Z) and again in CET (01:30Z).
    expect(zonedToUtc("2026-10-25", "02:30", "Europe/Berlin").toISOString()).toBe("2026-10-25T00:30:00.000Z");
  });

  it("round-trips through localDate", () => {
    expect(localDate(zonedToUtc("2026-12-03", "23:30", CHI), CHI)).toBe("2026-12-03");
  });

  it("rejects malformed input", () => {
    expect(() => zonedToUtc("12/3/2026", "19:00", CHI)).toThrow();
    expect(() => zonedToUtc("2026-12-03", "7pm", CHI)).toThrow();
  });

  it("rejects dates and times that don't exist instead of rolling them over", () => {
    expect(() => zonedToUtc("2026-02-29", "19:00", CHI)).toThrow();
    expect(() => zonedToUtc("2026-02-30", "19:00", CHI)).toThrow();
    expect(() => zonedToUtc("2026-13-01", "19:00", CHI)).toThrow();
    expect(() => zonedToUtc("2026-12-03", "24:00", CHI)).toThrow();
    expect(() => zonedToUtc("2026-12-03", "19:60", CHI)).toThrow();
    expect(zonedToUtc("2028-02-29", "19:00", CHI).toISOString()).toBe("2028-03-01T01:00:00.000Z");
  });
});

describe("display helpers", () => {
  const thu7pm = new Date("2026-12-04T01:00:00.000Z");
  it("formats event times in the crew's zone", () => {
    expect(formatWhen(thu7pm, CHI)).toBe("Thu 12/3 · 7:00 pm");
    expect(formatWhen(new Date("2026-12-05T15:05:00Z"), CHI)).toBe("Sat 12/5 · 9:05 am");
  });
  it("gives 24h local times for inputs, round-tripping zonedToUtc", () => {
    expect(localTime(thu7pm, CHI)).toBe("19:00");
    expect(zonedToUtc(localDate(thu7pm, CHI), localTime(thu7pm, CHI), CHI)).toEqual(thu7pm);
  });
});
