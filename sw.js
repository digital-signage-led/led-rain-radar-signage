const CACHE_VERSION = "rain-radar-signage-v1";

const SHELL = [
  "./",
  "./index.html",
  "./css/signage.css",
  "./js/app.js",
  "./js/signage-view.js",
  "./js/viewport.js",
  "./js/store.js",
  "./js/map/map-engine.js",
  "./js/contents/rain-combined.js",
  "./js/contents/shared-ui.js",
  "./js/services/cache.js",
  "./js/services/future-rain.js",
  "./js/services/jma-common.js",
  "./js/services/jma-icons.js",
  "./js/services/jma-tiles.js",
  "./js/services/rain.js",
  "./js/data/contents.js",
  "./js/data/prefectures.js",
  "./js/data/observation-points.js",
  "./vendor/leaflet/leaflet.js",
  "./vendor/leaflet/leaflet.css",
  "./data/japan-prefectures.geojson",
  "./data/published-settings.json"
];

function sameOrigin(url) {
  return url.origin === self.location.origin;
}

function isImmutableJma(url) {
  return url.hostname === "www.jma.go.jp" && (
    url.pathname.includes("/forecast/img/")
    || (url.pathname.includes("/jmatile/") && url.pathname.endsWith(".png"))
  );
}

function isJmaJson(url) {
  return url.hostname === "www.jma.go.jp" && url.pathname.includes("/bosai/") && url.pathname.endsWith(".json");
}

function isFont(url) {
  return url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com";
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const res = await fetch(request);
  if (res.ok) {
    const cache = await caches.open(CACHE_VERSION);
    cache.put(request, res.clone());
  }
  return res;
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE_VERSION);
  const cached = await cache.match(request);
  const network = fetch(request).then((res) => {
    if (res.ok) cache.put(request, res.clone());
    return res;
  }).catch(() => cached);
  return cached || network;
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE_VERSION);
  try {
    const res = await fetch(request);
    if (res.ok) cache.put(request, res.clone());
    return res;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw new Error("offline");
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_VERSION);
    const base = new URL("./", self.location.href);
    await Promise.all(SHELL.map(async (item) => {
      try {
        await cache.add(new URL(item, base).href);
      } catch {
        /* 欠けても起動は続ける */
      }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key !== CACHE_VERSION).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (sameOrigin(url)) {
    event.respondWith(staleWhileRevalidate(request));
    return;
  }
  if (isImmutableJma(url) || isFont(url)) {
    event.respondWith(cacheFirst(request));
    return;
  }
  if (isJmaJson(url)) {
    event.respondWith(networkFirst(request));
  }
});
