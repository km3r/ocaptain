import { describe, expect, it } from "vitest";
import { gameEnded, nextUp, type WeekItem } from "./next-up";

const at = (day: number, h: number) => new Date(Date.UTC(2026, 11, day, h));
const game = (id: string, start: Date, more: Partial<WeekItem> = {}) => ({
  id,
  start,
  end: null,
  leads: true,
  ...more,
});
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

describe("nextUp", () => {
  const sunday = at(13, 12);

  it("leads with the earliest game in either role, then lists the rest in time order", () => {
    const crewTuesday = game("crew-tue", at(15, 19));
    const playTonight = game("play-sun", at(13, 18));
    const crewThursday = game("crew-thu", at(17, 19));
    const { next, then } = nextUp([crewTuesday, crewThursday, playTonight], sunday);
    expect(next?.id).toBe("play-sun");
    expect(ids(then)).toEqual(["crew-tue", "crew-thu"]);
  });

  it("skips games that are over, using two hours when there's no end time", () => {
    const morning = game("morning", at(13, 9));
    const running = game("running", at(13, 11));
    const long = game("long", at(13, 8), { end: at(13, 13) });
    const { next, then } = nextUp([morning, running, long], sunday);
    expect(next?.id).toBe("long");
    expect(ids(then)).toEqual(["running"]);
  });

  it("never leads with a cancelled game or one they can't make, but still lists it", () => {
    const cancelled = game("cancelled", at(13, 18), { leads: false });
    const later = game("later", at(14, 18));
    const { next, then } = nextUp([later, cancelled], sunday);
    expect(next?.id).toBe("later");
    expect(ids(then)).toEqual(["cancelled"]);
  });

  it("has no Next up when nothing can lead", () => {
    const { next, then } = nextUp([game("off", at(14, 18), { leads: false })], sunday);
    expect(next).toBeNull();
    expect(ids(then)).toEqual(["off"]);
  });

  it("keeps the given order for games at the same time", () => {
    const { next, then } = nextUp([game("a", at(14, 18)), game("b", at(14, 18))], sunday);
    expect(next?.id).toBe("a");
    expect(ids(then)).toEqual(["b"]);
  });
});

describe("gameEnded", () => {
  it("ignores an end time before the start", () => {
    expect(gameEnded({ start: at(13, 10), end: at(13, 9) }, at(13, 11))).toBe(false);
    expect(gameEnded({ start: at(13, 10), end: at(13, 9) }, at(13, 13))).toBe(true);
  });
});
