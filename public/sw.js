"use strict";

/**
 * 财富手机APP · Service Worker
 * - App Shell（HTML/CSS/JS/图标）：缓存优先并后台静默更新，二次打开秒开；
 * - 动态公开数据（data/snapshot-public.js, analogs-public.js, vault.enc.json）：
 *   严格网络优先（Network-First），离线时优雅回退本地缓存；
 * - 绝不触碰或缓存任何解密后的明文数据。
 */
const CACHE_NAME = "wealth-mobile-shell-v1.0.3";
const DATA_CACHE = "wealth-mobile-data-v1.0.3";

const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./icons/icon-180.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./css/mobile-app.css",
  "./css/vendor/wealth-guide.css",
  "./css/vendor/financing-workflow.css",
  "./css/vendor/v2-dashboard.css",
  "./css/vendor/v2-charts.css",
  "./css/vendor/v3-backtest.css",
  "./css/vendor/v2-research.css",
  "./css/vendor/v2-ledger.css",
  "./css/vendor/v2-margin.css",
  "./css/vendor/v2-analogs.css",
  "./css/vendor/v2-semi.css",
  "./css/vendor/v2-qqqm.css",
  "./css/vendor/v2-montecarlo.css",
  "./css/vendor/v2-technicals.css",
  "./css/vendor/v2-ic-memo.css",
  "./css/vendor/v2-command-palette.css",
  "./css/vendor/v2-ambient.css",
  "./js/vault-core.js",
  "./js/mobile-shell.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME && k !== DATA_CACHE)
          .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const isDynamicData = url.pathname.includes("/data/");
  if (isDynamicData) {
    // 公开行情快照与密文包：网络优先，确保实时；断网回退缓存
    const cacheKey = new Request(url.origin + url.pathname);
    event.respondWith(
      fetch(req, { cache: "no-store" })
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(DATA_CACHE).then((c) => c.put(cacheKey, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(cacheKey))
    );
    return;
  }

  // App Shell & 静态页面：Stale-While-Revalidate
  event.respondWith(
    caches.match(req).then((cached) => {
      const networkFetch = fetch(req)
        .then((res) => {
          if (res && res.ok && res.type === "basic") {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});
