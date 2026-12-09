import { describe, expect, it } from "vitest";
import { describeSelfRsvpBlock, selfRsvpBlock, selfRsvpStatus } from "./selfRsvp";

const now = new Date("2026-12-02T18:00:00Z");
const later = new Date("2026-12-05T16:00:00Z");
const open = { status: "scheduled" as const, startsAt: later, rsvpDeadline: null };

describe("selfRsvpBlock", () => {
  it("allows any upcoming event (ADR 0018: no RSVP mode)", () => {
    expect(selfRsvpBlock(open, now)).toBeNull();
  });

  it("blocks cancelled and started events", () => {
    expect(selfRsvpBlock({ ...open, status: "cancelled" }, now)).toBe("cancelled");
    expect(selfRsvpBlock({ ...open, startsAt: now }, now)).toBe("started");
  });

  it("closes at the RSVP deadline", () => {
    expect(selfRsvpBlock({ ...open, rsvpDeadline: new Date("2026-12-04T00:00:00Z") }, now)).toBeNull();
    expect(selfRsvpBlock({ ...open, rsvpDeadline: now }, now)).toBe("closed");
  });

  it("explains every block in words", () => {
    for (const b of ["cancelled", "started", "closed"] as const)
      expect(describeSelfRsvpBlock(b).length).toBeGreaterThan(10);
  });
});

describe("selfRsvpStatus", () => {
  it("passes maybe and out through", () => {
    expect(selfRsvpStatus("maybe", { capacity: 1, inCount: 5, current: null })).toBe("maybe");
    expect(selfRsvpStatus("out", { capacity: null, inCount: 0, current: "in" })).toBe("out");
  });

  it("puts 'in' on the waitlist when the event is full", () => {
    expect(selfRsvpStatus("in", { capacity: 8, inCount: 7, current: null })).toBe("in");
    expect(selfRsvpStatus("in", { capacity: 8, inCount: 8, current: "maybe" })).toBe("waitlist");
    expect(selfRsvpStatus("in", { capacity: null, inCount: 40, current: null })).toBe("in");
  });

  it("never bumps someone who is already in", () => {
    expect(selfRsvpStatus("in", { capacity: 8, inCount: 8, current: "in" })).toBe("in");
  });

  it("keeps a waitlisted player waitlisted until a spot opens", () => {
    expect(selfRsvpStatus("in", { capacity: 8, inCount: 8, current: "waitlist" })).toBe("waitlist");
    expect(selfRsvpStatus("in", { capacity: 8, inCount: 7, current: "waitlist" })).toBe("in");
  });
});
