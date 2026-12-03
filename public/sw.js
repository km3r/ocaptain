/*
 * ocaptain service worker (M5). Deliberately small: when a page can't load
 * because the device is offline, show /offline instead of the browser's
 * error. It caches nothing else, so no organizer data or player link is
 * ever stored on the device by us. Static assets use normal HTTP caching.
 */
const CACHE = "ocaptain-offline-v1";
const OFFLINE = "/offline";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.add(new Request(OFFLINE, { cache: "reload" })))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || req.mode !== "navigate") return;
  event.respondWith(fetch(req).catch(async () => (await caches.match(OFFLINE)) ?? Response.error()));
});
