import { describe, expect, it } from "vitest";
import { appHome, manifestFor, startUrl } from "./app-home";

const TOKEN = "y0UcOdcW3MmKKGswj8YloA.-GMAwPUQHsA9OZ4yPi-HWA";

describe("the one installable app (ADR 0016 addendum 2026-12-08)", () => {
  it("only ever starts at a player link or a shared RSVP link", () => {
    expect(appHome(`/p/${TOKEN}`)).toBe(`/p/${TOKEN}`);
    expect(appHome(`/r/${TOKEN}`)).toBe(`/r/${TOKEN}`);
    for (const bad of [
      "https://evil.test/p/x",
      "//evil.test",
      `/p/${TOKEN}/../../x`,
      "/settings",
      `/p/${TOKEN}?x=1`,
      "",
    ])
      expect(appHome(bad)).toBeNull();
    expect(appHome(null)).toBeNull();
  });

  it("puts the link in the manifest and start URL only when there is one", () => {
    expect(manifestFor()).toBe("/manifest.webmanifest");
    expect(manifestFor("/settings")).toBe("/manifest.webmanifest");
    expect(manifestFor(`/p/${TOKEN}`)).toBe(`/manifest.webmanifest?home=${encodeURIComponent(`/p/${TOKEN}`)}`);
    expect(startUrl(null)).toBe("/start");
    expect(startUrl(`/r/${TOKEN}`)).toBe(`/start?home=${encodeURIComponent(`/r/${TOKEN}`)}`);
  });
});
