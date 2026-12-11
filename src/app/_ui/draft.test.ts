import { afterEach, describe, expect, it, vi } from "vitest";
import { changes, draftOf, loadDraft, reconcile, saveDraft } from "./draft";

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

describe("draft storage (sessionStorage)", () => {
  const memory = () => {
    const m = new Map<string, string>();
    return {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
      raw: m,
    };
  };
  afterEach(() => vi.unstubAllGlobals());

  it("round-trips a draft under its own key, and forgets it once nothing has changed", () => {
    const store = memory();
    vi.stubGlobal("sessionStorage", store);
    const d = { values: { "nickname#0": "Benny", "@positions": ["OH", "S"] }, base: { "nickname#0": "" } };
    saveDraft("person:ben", d);
    expect([...store.raw.keys()]).toEqual(["ocaptain:draft:person:ben"]);
    expect(loadDraft("person:ben")).toEqual(d);
    expect(loadDraft("person:sam")).toBeNull();
    saveDraft("person:ben", { values: {}, base: {} });
    expect(loadDraft("person:ben")).toBeNull();
    saveDraft("person:ben", d);
    saveDraft("person:ben", null);
    expect(store.raw.size).toBe(0);
  });

  it("drops what isn't a form value, and garbage, rather than putting it in a form", () => {
    const store = memory();
    vi.stubGlobal("sessionStorage", store);
    store.setItem(
      "ocaptain:draft:x",
      JSON.stringify({ values: { a: "ok", b: 3, c: [1], d: ["fine"], e: null, f: true }, base: "nope" }),
    );
    expect(loadDraft("x")).toEqual({ values: { a: "ok", d: ["fine"], f: true }, base: {} });
    store.setItem("ocaptain:draft:y", "{not json");
    expect(loadDraft("y")).toBeNull();
    store.setItem("ocaptain:draft:z", "42");
    expect(loadDraft("z")).toBeNull();
  });

  it("works without storage (private mode, blocked site data): no drafts, no errors", () => {
    vi.stubGlobal("sessionStorage", {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {
        throw new Error("SecurityError");
      },
    });
    expect(() => saveDraft("k", { values: { a: "b" }, base: {} })).not.toThrow();
    expect(loadDraft("k")).toBeNull();
  });
});
