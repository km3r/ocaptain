import { describe, expect, it } from "vitest";
import { answered, answeredAll, captainPitch, pushPitch } from "./voice";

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

describe("notification offer", () => {
  it("names only what the crew sends, in a set order", () => {
    expect(pushPitch(["rsvp_closing", "game_reminder"])).toBe(
      "Get a reminder the day before a game you’re in and a note 2 hours before RSVPs close.",
    );
    expect(pushPitch(["moved_up"])).toBe("Get a heads-up if you move up from the waitlist.");
    expect(pushPitch(["game_reminder", "moved_up", "rsvp_closing"])).toMatch(
      /^Get a reminder .*, a heads-up .* and a note /,
    );
  });

  it("offers nothing when the crew sends nothing", () => {
    expect(pushPitch([])).toBe("");
  });
});

describe("captain notification offer", () => {
  it("names the captain's kinds, then their own games' when they play", () => {
    expect(captainPitch(["waitlist_spot"])).toBe("Get a heads-up when a spot opens on a full game.");
    expect(captainPitch(["new_name"], ["game_reminder"])).toBe(
      "Get a note when someone new adds their name on a link. As a player, get a reminder the day before a game you’re in.",
    );
    expect(captainPitch([], ["moved_up"])).toBe("Get a heads-up if you move up from the waitlist.");
    expect(captainPitch([])).toBe("");
  });
});
