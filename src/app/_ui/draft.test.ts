import { describe, expect, it } from "vitest";
import { changes, draftOf, reconcile } from "./draft";

describe("form drafts", () => {
  const loaded = { "name#0": "Ben", "nickname#0": "", "showPaymentHandle#0": false, "@positions": ["OH"] };

  it("keeps only the fields that changed, with what they held before", () => {
    const now = { ...loaded, "nickname#0": "Benny", "@positions": ["OH", "S"] };
    expect(changes(loaded, now)).toEqual({ "nickname#0": "Benny", "@positions": ["OH", "S"] });
    expect(draftOf(loaded, now)).toEqual({
      values: { "nickname#0": "Benny", "@positions": ["OH", "S"] },
      base: { "nickname#0": "", "@positions": ["OH"] },
    });
    expect(draftOf(loaded, loaded).values).toEqual({});
  });

  it("brings back fields nobody else changed, and keeps someone else's newer save", () => {
    const d = draftOf(loaded, { ...loaded, "nickname#0": "Big D", "name#0": "Benjamin" });
    // Meanwhile another captain saved a nickname.
    const reloaded = { ...loaded, "nickname#0": "D-Train" };
    expect(reconcile(d, reloaded)).toEqual({ apply: { "name#0": "Benjamin" }, clashed: ["nickname#0"] });
  });

  it("brings back fields that show only once another field changes", () => {
    const event = { "title#0": "Sunday", "format#0": "" };
    const d = draftOf(event, { ...event, "format#0": "6s_5-1", "allowTypewriter#0": true });
    expect(reconcile(d, event)).toEqual({ apply: { "format#0": "6s_5-1", "allowTypewriter#0": true }, clashed: [] });
    expect(reconcile(d, { ...event, "format#0": "4s" }).clashed).toEqual(["format#0"]);
  });
});
