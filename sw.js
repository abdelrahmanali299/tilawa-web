// Tilawa service worker: caches the app shell and data so the site works offline
// after the first visit. Bump CACHE when you change any cached file.
const CACHE = "tilawa-v5";
const SHELL = [
  "./",
  "./index.html",
  "./css/style.css",
  "./js/app.js",
  "./js/adhan.min.js",
  "./js/push.js",
  "./config.js",
  "./data/quran.json",
  "./data/azkar.json",
  "./data/quran_en.json",
  "./fonts/KfgqpcHafsUthmanicScriptRegular-nARZ1.ttf",
  "./fonts/AmiriQuran-Regular.ttf",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png",
  "./icons/favicon-32.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Never cache audio or the live reciter API: they are large / change often.
  if (url.hostname !== self.location.hostname) return;

  // Navigations and same-origin files: cache first, then network (and remember the result).
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit;
      return fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match("./index.html"));
    })
  );
});

// Tapping a notification brings the app to the front (or opens it).
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      const win = list.find((c) => c.url.includes(self.registration.scope));
      if (win) return win.focus();
      return self.clients.openWindow("./#/prayer");
    })
  );
});

// A prayer-time push from the server. Every push must show a notification (browser requirement).
self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = { body: event.data ? event.data.text() : "" }; }
  event.waitUntil(
    self.registration.showNotification(data.title || "تلاوة", {
      body: data.body || "",
      tag: data.tag || "tilawa",
      icon: "icons/icon-192.png",
      badge: "icons/favicon-32.png",
      renotify: true,
      data: { url: "./#/prayer" },
    })
  );
});
