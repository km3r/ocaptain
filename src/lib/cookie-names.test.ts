import { describe, expect, it } from "vitest";
import { cookieNames } from "./cookie-names";

describe("cookieNames", () => {
  it("keeps production's names, so nobody is signed out by a deploy", () => {
    expect(cookieNames(true, "/srv/app")).toEqual({
      authPrefix: undefined,
      crew: "ocaptain_crew",
      rsvpPicks: "ocaptain_rsvp_picks",
      seen: "ocaptain_seen",
    });
    expect(cookieNames(true, "/srv/other")).toEqual(cookieNames(true, "/srv/app"));
  });

  it("gives each development checkout its own, stable names", () => {
    const a = cookieNames(false, "C:/code/ocaptain/.claude/worktrees/a");
    const b = cookieNames(false, "C:/code/ocaptain/.claude/worktrees/b");
    expect(a.authPrefix).toMatch(/^ocaptain-dev-[0-9a-f]{8}$/);
    expect(a.crew).toMatch(/^ocaptain_crew_dev_[0-9a-f]{8}$/);
    expect(b.authPrefix).not.toBe(a.authPrefix);
    expect(b.crew).not.toBe(a.crew);
    expect(a.rsvpPicks).toMatch(/^ocaptain_rsvp_picks_dev_[0-9a-f]{8}$/);
    expect(b.rsvpPicks).not.toBe(a.rsvpPicks);
    expect(a.seen).toMatch(/^ocaptain_seen_dev_[0-9a-f]{8}$/);
    expect(cookieNames(false, "C:/code/ocaptain/.claude/worktrees/a")).toEqual(a);
  });
});
