import { describe, expect, it } from "vitest";
import { CREW_FIELD, crewStamp, int, safeNext } from "./forms";

describe("safeNext", () => {
  it("keeps same-site paths and drops everything else", () => {
    expect(safeNext("/events/1?x=2")).toBe("/events/1?x=2");
    for (const bad of [undefined, null, "", "https://evil.test", "//evil.test", "/\\evil.test", "events"])
      expect(safeNext(bad)).toBe("/");
  });
});

describe("crewStamp", () => {
  it("reads the crew a form was submitted from, if any", () => {
    const fd = new FormData();
    expect(crewStamp(fd)).toBeUndefined();
    fd.set(CREW_FIELD, "");
    expect(crewStamp(fd)).toBeUndefined();
    fd.set(CREW_FIELD, "crew-1");
    expect(crewStamp(fd)).toBe("crew-1");
  });
});

describe("int", () => {
  const fd = (v: string) => {
    const f = new FormData();
    f.set("n", v);
    return f;
  };
  it("reads whole numbers, treats blank as not given, and makes anything else NaN", () => {
    expect(int(fd("12"), "n")).toBe(12);
    expect(int(fd("  "), "n")).toBeUndefined();
    expect(int(fd("2.5"), "n")).toBeNaN();
    expect(int(fd("abc"), "n")).toBeNaN();
  });
});
