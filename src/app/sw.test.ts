/**
 * public/sw.js runs in a fake worker scope: it should cache only the offline
 * page, fall back to it for navigations when the network fails, and leave
 * everything else (API calls, assets, player links online) alone.
 */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (e: Record<string, unknown>) => void;

function loadWorker() {
  const listeners = new Map<string, Handler>();
  const store = new Map<string, Response>();
  const cache = {
    add: vi.fn(async (req: Request) => void store.set(new URL(req.url).pathname, new Response("offline"))),
  };
  const caches = {
    open: vi.fn(async () => cache),
    keys: vi.fn(async () => ["ocaptain-offline-v1", "old-cache"]),
    delete: vi.fn(async () => true),
    match: vi.fn(async (path: string) => store.get(path)),
  };
  const focus = vi.fn(async () => {});
  const self = {
    addEventListener: (type: string, fn: Handler) => listeners.set(type, fn),
    skipWaiting: vi.fn(async () => {}),
    clients: {
      claim: vi.fn(async () => {}),
      matchAll: vi.fn(async () => [{ url: "https://ocaptain.test/me", focus }]),
      openWindow: vi.fn(async () => null),
    },
    registration: { showNotification: vi.fn(async () => {}) },
    location: { origin: "https://ocaptain.test" },
  };
  const fetch = vi.fn<(req: Request) => Promise<Response>>();
  const source = readFileSync("public/sw.js", "utf8");
  // Requests in the worker are relative to its origin.
  const RequestAt = class extends Request {
    constructor(input: string, init?: RequestInit) {
      super(new URL(input, "https://ocaptain.test"), init);
    }
  };
  new Function("self", "caches", "fetch", "Request", "Response", source)(self, caches, fetch, RequestAt, Response);
  const fire = async (type: string, extra: Record<string, unknown> = {}) => {
    let waited: Promise<unknown> | undefined;
    let responded: Promise<Response> | undefined;
    listeners.get(type)?.({
      ...extra,
      waitUntil: (p: Promise<unknown>) => (waited = p),
      respondWith: (p: Promise<Response>) => (responded = p),
    });
    await waited;
    return responded;
  };
  return { fire, fetch, caches, store, self };
}

let w: ReturnType<typeof loadWorker>;
beforeEach(() => {
  w = loadWorker();
});

describe("service worker", () => {
  it("caches only the offline page on install, and drops old caches on activate", async () => {
    await w.fire("install");
    expect([...w.store.keys()]).toEqual(["/offline"]);
    expect(w.self.skipWaiting).toHaveBeenCalled();
    await w.fire("activate");
    expect(w.caches.delete).toHaveBeenCalledWith("old-cache");
    expect(w.caches.delete).not.toHaveBeenCalledWith("ocaptain-offline-v1");
  });

  it("serves navigations from the network, and the offline page when that fails", async () => {
    await w.fire("install");
    const nav = { method: "GET", mode: "navigate", url: "https://ocaptain.test/p/abc.def" };
    w.fetch.mockResolvedValueOnce(new Response("live page"));
    expect(await (await w.fire("fetch", { request: nav }))?.text()).toBe("live page");
    w.fetch.mockRejectedValueOnce(new TypeError("offline"));
    expect(await (await w.fire("fetch", { request: nav }))?.text()).toBe("offline");
    expect([...w.store.keys()]).toEqual(["/offline"]);
  });

  it("leaves non-navigation and non-GET requests to the browser", async () => {
    expect(await w.fire("fetch", { request: { method: "GET", mode: "cors" } })).toBeUndefined();
    expect(await w.fire("fetch", { request: { method: "POST", mode: "navigate" } })).toBeUndefined();
    expect(w.fetch).not.toHaveBeenCalled();
  });

  it("shows a push it was sent, and opens its page (on this origin only) when tapped", async () => {
    const payload = {
      title: "Saturday 4s",
      body: "Sat 12/5 · 10:00 am. You’re in.",
      url: "/p/abc.def",
      tag: "game_reminder:e1",
    };
    await w.fire("push", { data: { json: () => payload } });
    expect(w.self.registration.showNotification).toHaveBeenCalledWith(
      "Saturday 4s",
      expect.objectContaining({ body: payload.body, tag: payload.tag, data: { url: "/p/abc.def" } }),
    );
    const close = vi.fn();
    await w.fire("notificationclick", { notification: { close, data: { url: "/p/abc.def" } } });
    expect(close).toHaveBeenCalled();
    expect(w.self.clients.openWindow).toHaveBeenCalledWith("https://ocaptain.test/p/abc.def");
    // An open tab on that page is focused instead.
    await w.fire("notificationclick", { notification: { close, data: { url: "/me" } } });
    expect(w.self.clients.openWindow).toHaveBeenCalledTimes(1);
    await w.fire("notificationclick", { notification: { close, data: { url: "https://evil.test/x" } } });
    expect(w.self.clients.openWindow).toHaveBeenCalledTimes(1);
  });

  it("survives a push with no or broken data", async () => {
    await w.fire("push", { data: { json: () => JSON.parse("{") } });
    expect(w.self.registration.showNotification).toHaveBeenCalledWith(
      "ocaptain",
      expect.objectContaining({ body: "" }),
    );
  });
});
