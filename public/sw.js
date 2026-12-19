"use strict";

const CACHE_NAME = "wealth-mobile-v401-shell-20261219";
const DATA_CACHE = "wealth-mobile-v401-data-20261219";
const ROOT = new URL("./", self.location.href);
const VERSION = "20261219-v4.0.1";
const SHELL_ASSETS = [
  "index.html", "manifest.webmanifest",
  "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png",
  ...["css/mobile-v2.css", "js/vault-core.js", "js/cloud-sync.js", "js/mobile-charts.js",
    "js/mobile-app-v2.js", "css/reader.css", "js/reader.js"].map(file => `${file}?v=${VERSION}`),
];
const DATA_ASSETS = ["data/snapshot-public.js", "data/analogs-public.js", "data/vault.enc.json"];

async function precache(name, paths) {
  const cache = await caches.open(name);
  await cache.addAll(paths.map(file => new Request(new URL(file, ROOT), { cache: "no-cache" })));
}

self.addEventListener("install", event => {
  // Activate only after all files needed for a cold offline launch are present.
  event.waitUntil(Promise.all([precache(CACHE_NAME, SHELL_ASSETS), precache(DATA_CACHE, DATA_ASSETS)])
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => /^wealth-mobile-v\d+-(shell|data)-/.test(name)
      && name !== CACHE_NAME && name !== DATA_CACHE).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

async function serve(request, key, isData, immutable, explicitRefresh) {
  const cache = await caches.open(isData ? DATA_CACHE : CACHE_NAME);
  if (immutable) {
    const hit = await cache.match(key);
    if (hit) return hit;
  }
  let response;
  try {
    response = await fetch(request, { cache: isData ? "no-store" : "no-cache" });
    if (response.ok && response.type === "basic" && !response.redirected) {
      // A storage quota error must never discard a usable network response.
      try { await cache.put(key, response.clone()); } catch {}
      return response;
    }
  } catch {}
  if (explicitRefresh) {
    // Do not run a stale script as a successful manual refresh.
    return new Response("", { headers: { "Content-Type": "application/javascript" } });
  }
  return await cache.match(key) || response || Response.error();
}

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || request.headers.has("Authorization")) return;
  const url = new URL(request.url);
  if (url.origin !== ROOT.origin || !url.pathname.startsWith(ROOT.pathname)) return;
  const path = url.pathname.slice(ROOT.pathname.length) || "index.html";
  const data = DATA_ASSETS.includes(path);
  const immutable = SHELL_ASSETS.includes(path + url.search) && url.search === `?v=${VERSION}`;
  const page = path === "index.html" || /^pages\/[\w/-]+\.html$/.test(path);
  if (!data && !page && !immutable && !SHELL_ASSETS.includes(path)
    && !/^(js|css)\/vendor\/[\w-]+\.(js|css)$/.test(path)) return;
  const key = new URL(path + (data || page ? "" : url.search), ROOT).href;
  const explicitRefresh = data && path.endsWith(".js") && url.searchParams.has("t");
  event.respondWith(serve(request, key, data, immutable, explicitRefresh));
});
