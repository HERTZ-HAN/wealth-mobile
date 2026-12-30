"use strict";

const CACHE_NAME = "wealth-mobile-v460-shell-20261230";
const DATA_CACHE = "wealth-mobile-v460-data-20261230";
const ROOT = new URL("./", self.location.href);
const VERSION = "20261230-v4.6.0";
const SHELL_ASSETS = [
  "index.html", "manifest.webmanifest", "favicon.ico",
  ...["icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png",
    "css/mobile-v2.css", "js/vault-core.js", "js/cloud-sync.js", "js/mobile-charts.js",
    "js/vendor/v2-ev-core.js", "js/mobile-lei-radar.js", "js/mobile-app-v2.js", "css/reader.css", "js/reader.js"].map(file => `${file}?v=${VERSION}`),
];
// 仅预缓存轻量核心首屏包与拟合；超重历史回测包改为按需懒加载并缓存
const DATA_ASSETS = ["data/snapshot-core.js", "data/analogs-public.js"];
const LAZY_DATA_ASSETS = ["data/snapshot-replay.js", "data/snapshot-public.js"];

async function precache(name, paths) {
  const cache = await caches.open(name);
  const data = name === DATA_CACHE;
  const requests = paths.map(file => new Request(new URL(file, ROOT), {cache: data ? "no-store" : "no-cache"}));
  if (!data) return cache.addAll(requests);
  // Reject an empty or redirected install before caching either half of the pair.
  const responses = await Promise.all(requests.map(async request => {
    const response = await fetch(request, {redirect: "error"});
    if (response.status !== 200 || !(await response.clone().arrayBuffer()).byteLength) throw new Error("Invalid data pack");
    return response;
  }));
  await Promise.all(requests.map((request, i) => cache.put(request, responses[i])));
}

self.addEventListener("install", event => {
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

// Keep the previous offline files until both candidate responses have passed app validation.
let pairWrites = Promise.resolve();
self.addEventListener("message", event => {
  const { type, core, analogs, checked } = event.data || {};
  if (type !== "snapshot-pair" || !event.source?.url?.startsWith(ROOT.href)
    || !(core instanceof ArrayBuffer) || !(analogs instanceof ArrayBuffer)
    || !core.byteLength || !analogs.byteLength || !Number.isFinite(Date.parse(checked))) return;
  pairWrites = pairWrites.then(async () => {
    const cache = await caches.open(DATA_CACHE);
    const coreKey = new URL("data/snapshot-core.js", ROOT).href;
    const analogsKey = new URL("data/analogs-public.js", ROOT).href;
    const prior = await cache.match(coreKey);
    if (Date.parse(prior?.headers.get("X-WM-Checked")) > Date.parse(checked)) return;
    const headers = { "Content-Type": "application/javascript; charset=utf-8", "X-WM-Checked": checked || "" };
    const previousAnalogs = await cache.match(analogsKey);
    await cache.put(analogsKey, new Response(analogs, { headers }));
    try {
      await cache.put(coreKey, new Response(core, { headers }));
    } catch {
      if (previousAnalogs) await cache.put(analogsKey, previousAnalogs);
      else await cache.delete(analogsKey);
    }
  }).catch(() => {});
  event.waitUntil(pairWrites);
});

async function serve(request, key, isData, cacheFirst, explicitRefresh) {
  const cache = await caches.open(isData ? DATA_CACHE : CACHE_NAME);
  if (cacheFirst) {
    if (isData) await pairWrites;
    const hit = await cache.match(key);
    if (hit && (!isData || (await hit.clone().arrayBuffer()).byteLength)) return hit;
  }
  let response;
  try {
    response = await fetch(request, { cache: isData ? "no-store" : "no-cache" });
    if (isData && response.ok && (response.status !== 200 || response.redirected ||
        !(await response.clone().arrayBuffer()).byteLength)) return Response.error();
    if (response.ok && response.type === "basic" && !response.redirected) {
      try { await cache.put(key, response.clone()); } catch {}
      return response;
    }
  } catch {}
  if (explicitRefresh || (cacheFirst && isData)) {
    return response || Response.error();
  }
  return await cache.match(key) || response || Response.error();
}

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || request.headers.has("Authorization")) return;
  const url = new URL(request.url);
  if (url.origin !== ROOT.origin || !url.pathname.startsWith(ROOT.pathname)) return;
  const path = url.pathname.slice(ROOT.pathname.length) || "index.html";
  // Never serve a cached envelope, including legacy unversioned requests.
  if (path === "data/vault.enc.json") {
    event.respondWith(fetch(request, { cache: "no-store", redirect: "error", credentials: "omit" })
      .then(async response => {
        if (response.status !== 200) return Response.error();
        const payload = await response.clone().json();
        return payload && typeof payload === "object" && !Array.isArray(payload) && Object.keys(payload).length
          ? response : Response.error();
      }).catch(() => Response.error()));
    return;
  }
  if (path.startsWith("api/") || path === "data/manifest.json") return;
  if (request.headers.has("X-WM-Pending-Pair")) return;
  const data = DATA_ASSETS.includes(path) || LAZY_DATA_ASSETS.includes(path);
  // Start from the last known core. Versioned refreshes always go to the network.
  const cacheFirst = (!url.search && DATA_ASSETS.includes(path) && path.endsWith(".js"))
    || (SHELL_ASSETS.includes(path + url.search) && url.search === `?v=${VERSION}`);
  const page = path === "index.html" || /^pages\/[\w/-]+\.html$/.test(path);
  if (!data && !page && !cacheFirst && !SHELL_ASSETS.includes(path)
    && !/^(js|css)\/vendor\/[\w-]+\.(js|css)$/.test(path)) return;
  const key = new URL(path + (data || page ? "" : url.search), ROOT).href;
  const explicitRefresh = data && Boolean(url.search);
  event.respondWith(serve(request, key, data, cacheFirst, explicitRefresh));
});
