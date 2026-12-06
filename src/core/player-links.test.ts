import { describe, expect, it } from "vitest";
import { decodePicks, encodePicks, MAX_PICKS, withPick } from "./player-links";

const SECRET = "test-player-link-secret-test-player-link";

describe("remembered picks (ADR 0014)", () => {
  it("round-trips one person per crew", () => {
    const v = encodePicks(SECRET, withPick(withPick({}, "crew-a", "sam"), "crew-b", "jo"));
    expect(decodePicks(SECRET, v)).toEqual({ "crew-a": "sam", "crew-b": "jo" });
    expect(decodePicks(SECRET, encodePicks(SECRET, withPick(decodePicks(SECRET, v), "crew-a", "ren")))).toEqual({
      "crew-b": "jo",
      "crew-a": "ren",
    });
  });

  it("can't be edited, forged with another secret, or garbled", () => {
    const v = encodePicks(SECRET, { "crew-a": "sam" });
    const [body, sig] = v.split(".") as [string, string];
    const edited = Buffer.from(JSON.stringify({ "crew-a": "maya" })).toString("base64url");
    expect(decodePicks(SECRET, `${edited}.${sig}`)).toEqual({});
    expect(decodePicks("another-secret-another-secret-another", v)).toEqual({});
    expect(decodePicks(SECRET, `${body}.x`)).toEqual({});
    expect(decodePicks(SECRET, undefined)).toEqual({});
    expect(decodePicks(SECRET, encodePicks(SECRET, { ok: 1 } as never))).toEqual({});
  });

  it("keeps the most recent crews only", () => {
    let picks = {};
    for (let i = 0; i < MAX_PICKS + 3; i++) picks = withPick(picks, `crew-${i}`, `p${i}`);
    expect(Object.keys(picks)).toHaveLength(MAX_PICKS);
    expect(picks).not.toHaveProperty("crew-0");
    expect(picks).toHaveProperty(`crew-${MAX_PICKS + 2}`, `p${MAX_PICKS + 2}`);
  });
});
