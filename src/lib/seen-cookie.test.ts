import { describe, expect, it } from "vitest";
import { addMine, countNew, markSeen, MAX_CREWS, MAX_MINE, parseSeen } from "./seen-cookie";

describe("seen cookie", () => {
  it("parses what it writes, raw or URI-encoded, and drops junk", () => {
    const seen = markSeen({}, "crew-a", "12");
    const json = JSON.stringify(seen);
    expect(parseSeen(json)).toEqual({ "crew-a": { c: "12", m: [] } });
    expect(parseSeen(encodeURIComponent(json))).toEqual(seen);
    expect(parseSeen(undefined)).toEqual({});
    expect(parseSeen("not json")).toEqual({});
    expect(parseSeen("[1,2]")).toEqual({});
    expect(
      parseSeen(JSON.stringify({ "crew-a": { c: "x1" }, "bad id!": { c: "1" }, ok: { c: "3", m: [1, "a"] } })),
    ).toEqual({ ok: { c: "3", m: ["a"] } });
  });

  it("only records this device's writes once the crew has been looked at", () => {
    expect(addMine({}, "crew-a", "act-1")).toEqual({});
    const seen = addMine(addMine(markSeen({}, "crew-a", "5"), "crew-a", "act-1"), "crew-a", "act-1");
    expect(seen["crew-a"]).toEqual({ c: "5", m: ["act-1"] });
  });

  it("marking seen moves the cursor and forgets this device's writes", () => {
    const seen = markSeen(addMine(markSeen({}, "crew-a", "5"), "crew-a", "act-1"), "crew-a", "9");
    expect(seen["crew-a"]).toEqual({ c: "9", m: [] });
    expect(markSeen(seen, "crew-a", "not a cursor")).toBe(seen);
  });

  it("counts only changes this device didn't make", () => {
    const entry = { c: "5", m: ["mine"] };
    expect(countNew(entry, [{ id: "mine" }, { id: "theirs" }, { id: "agent" }])).toBe(2);
    expect(countNew(entry, [{ id: "mine" }])).toBe(0);
  });

  it("stays small: a few crews, a few own writes each", () => {
    let seen = {};
    for (let i = 0; i < MAX_CREWS + 3; i++) seen = markSeen(seen, `crew-${i}`, String(i));
    expect(Object.keys(seen)).toHaveLength(MAX_CREWS);
    expect(Object.keys(seen)[0]).toBe("crew-3");
    for (let i = 0; i < MAX_MINE + 5; i++) seen = addMine(seen, "crew-8", `act-${i}`);
    expect(parseSeen(JSON.stringify(seen))["crew-8"]?.m).toHaveLength(MAX_MINE);
  });
});
