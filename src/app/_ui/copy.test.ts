import { describe, expect, it } from "vitest";
import { sharePayload } from "./copy";

describe("sharePayload", () => {
  const url = "https://ocaptain.test/r/abc.def";

  it("passes the RSVP link as the link, not inside the text, so the chat shows its preview once", () => {
    const text = ["Sat 10:00 am · Saturday 4s", "IN (6): Jordan, Priya", `RSVP: ${url}`].join("\n");
    expect(sharePayload(text, url)).toEqual({ text: "Sat 10:00 am · Saturday 4s\nIN (6): Jordan, Priya", url });
  });

  it("shares a bare link as just the link, and text without a link as is", () => {
    expect(sharePayload(url, url)).toEqual({ url });
    expect(sharePayload("All paid. Thanks!", null)).toEqual({ text: "All paid. Thanks!" });
    expect(sharePayload("Hi", null, "Saturday 4s")).toEqual({ text: "Hi", title: "Saturday 4s" });
  });
});
