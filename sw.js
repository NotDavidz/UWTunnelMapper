// Service worker: lets the app open offline once it has been visited.
// Network first (so updates show up straight away), falling back to the cached copy when offline.
const CACHE = "uwtm-v2";
const SHELL = [
  "./", "index.html", "manifest.webmanifest",
  "app/style.css", "app/campus-data.js", "app/network.js", "app/weights.js", "app/weather.js", "app/routing.js",
  "app/schedule.js", "app/sample-schedule.js", "app/locate.js", "app/map.js", "app/app.js",
  "icons/icon-192.png", "icons/apple-touch-icon.png"
];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;   // weather API, CDNs: straight to the network
  e.respondWith(
    fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then(hit => hit || caches.match("index.html")))
  );
});
