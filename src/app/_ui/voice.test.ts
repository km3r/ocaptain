import { describe, expect, it } from "vitest";
import { answered, answeredAll } from "./voice";

describe("answer messages", () => {
  it("thanks a can't, never guilt", () => {
    expect(answered("out", false)).toBe("Thanks for saying.");
    expect(answered("out", false)).not.toMatch(/sorry|miss|shame|😢/i);
  });

  it("says when the game is full", () => {
    expect(answered("in", true)).toMatch(/waitlist/);
    expect(answered("in", false)).toBe("See you there.");
  });

  it("sums up a whole series", () => {
    expect(answeredAll("in", 4, 0)).toBe("In for 4 games. See you there.");
    expect(answeredAll("out", 1, 0)).toBe("Out for 1 game. Thanks for saying.");
    expect(answeredAll("in", 3, 1)).toMatch(/1 is full/);
  });
});
