import { describe, expect, it } from "vitest";
import { optionsSummary } from "./options-summary";

describe("optionsSummary", () => {
  it("is empty when nothing is set, and ignores the default length", () => {
    expect(optionsSummary({})).toBe("");
    expect(optionsSummary({ durationMinutes: "120", rsvpDeadlineTime: "18:00", hideFromCrewLink: false })).toBe("");
  });

  it("names what’s set, in the form’s order", () => {
    expect(
      optionsSummary({
        durationMinutes: "90",
        court: "Court 2",
        opponent: "Sharks",
        capacity: "12",
        rsvpDeadlineDate: "2026-12-04",
        chatUrl: "https://groupme.com/x",
        chatLabel: "GroupMe",
        notes: "Bring a white shirt",
      }),
    ).toBe("90 min · Court 2 · vs Sharks · cap 12 · RSVPs close Dec 4 · GroupMe · notes");
  });

  it("falls back to plain words for links without a name, and shows the cover and the crew-link switch", () => {
    expect(
      optionsSummary({ chatUrl: "https://x", albumUrl: "https://y", coverEmoji: "🦈", hideFromCrewLink: true }),
    ).toBe("chat link · album · 🦈 · off the crew link");
  });

  it("skips a name without its link, blanks, and a malformed date", () => {
    expect(optionsSummary({ chatLabel: "GroupMe", court: "  ", rsvpDeadlineDate: "soon" })).toBe("");
  });
});
