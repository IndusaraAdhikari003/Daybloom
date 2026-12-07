const CACHE = "daybloom-v5";
const ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./themes.css",
  "./layout.css",
  "./timetable.js",
  "./clock.css",
  "./clock.js",
  "./app.js",
  "./cloud-bridge.js",
  "./auth-ui.js",
  "./account.js",
  "./sw-register.js",
  "./vendor/supabase.js",
  "./config.js",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => Promise.all(ASSETS.map((a) => cache.add(a).catch(() => {}))))   // one missing file must not stop the rest
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  // Never touch cross-origin requests (Supabase API, CDN). Caching them could
  // serve stale or another account's data from Cache Storage on a shared device.
  if (new URL(req.url).origin !== self.location.origin) return;
  // Network-first for our own files so a new deploy shows up immediately;
  // fall back to the cache only when offline.
  event.respondWith(
    fetch(req)
      .then((response) => {
        if (response && response.ok) {
          const clone = response.clone();
          caches.open(CACHE).then((cache) => cache.put(req, clone));
        }
        return response;
      })
      .catch(() => caches.match(req))
  );
});
