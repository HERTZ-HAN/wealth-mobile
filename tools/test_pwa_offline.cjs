"use strict";
// Run with an installed Playwright Chromium. All requests are fulfilled in memory.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const path = require("node:path");

const site = "https://wealth.test";
const root = path.join(__dirname, "../public");
const read = name => readFileSync(path.join(root, name), "utf8");
const hash = body => createHash("sha256").update(body).digest("hex");
const core = read("data/snapshot-core.js");
const analogs = read("data/analogs-public.js");
const manifest = JSON.parse(read("data/manifest.json"));

async function run() {
  const shell = process.env.PLAYWRIGHT_SINGLE_PROCESS_CHROMIUM;
  const browser = await chromium.launch(shell ? {
    executablePath: shell, args: ["--single-process", "--no-zygote", "--disable-gpu"],
  } : {});
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
    await context.addInitScript(() => { window.__WM_SYNC_API_BASE__ = location.origin; });
    let next = false, offline = false;
    const requests = [];
    const updated = core.replace(" = {", ' = {"testGeneration":2,');
    const matching = analogs.replace(" = {", ' = {"testGeneration":2,');
    const mobile = { ...manifest.mobile, sha256: hash(updated), analogs_sha256: hash(matching), version: "second" };
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (offline || url.origin !== site) return route.abort();
      requests.push(url.pathname + url.search);
      if (url.pathname.startsWith("/api/")) return route.fulfill({ json: { ok: true, exists: false } });
      if (url.pathname === "/data/vault.enc.json") return route.fulfill({ json: { configured: false } });
      if (url.pathname === "/data/manifest.json") {
        return route.fulfill({ json: next ? { ...manifest, mobile } : manifest });
      }
      if (next && url.pathname === "/data/snapshot-core.js") return route.fulfill({ body: updated });
      if (next && url.pathname === "/data/analogs-public.js") {
        // Simulate a split rollout. Only the independent retry serves the correct digest.
        return route.fulfill({ body: url.searchParams.has("v") ? analogs : matching });
      }
      const file = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
      if (!/^[\w/-]+\.[\w]+$/.test(file)) return route.abort();
      await route.fulfill({ path: path.join(root, file) });
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", err => errors.push(err.message));
    page.setDefaultTimeout(10000);
    await page.goto(site + "/");
    await page.waitForFunction(() => navigator.serviceWorker.controller && window.wealthGuideV2Core?.public_mode);
    await page.waitForFunction(() => window.wealthGuideAnalogs?.assets);
    assert.equal(await page.evaluate(() => window.wealthGuideV2Core.testGeneration), undefined);
    next = true;
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    const pairInstalled = () => window.wealthGuideV2Core?.testGeneration === 2 && window.wealthGuideAnalogs?.testGeneration === 2;
    await page.waitForFunction(pairInstalled);
    await page.waitForFunction(async () => {
      const pair = await Promise.all(["snapshot-core.js", "analogs-public.js"].map(async file =>
        (await (await caches.match("/data/" + file))?.text())?.includes('"testGeneration":2')));
      return pair.every(Boolean);
    });
    assert.ok(requests.includes("/data/snapshot-core.js?v=second"));
    assert.ok(requests.includes("/data/analogs-public.js?v=second"));
    assert.ok(requests.some(path => path.startsWith("/data/analogs-public.js?t=")));
    assert.equal(requests.some(path => path.startsWith("/data/snapshot-replay.js")), false);
    const historyReady = () => window.wealthGuideV2Core?.readings.QQQ.margin.extended_replay?.series?.length > 10000;
    await page.goto(site + "/?source=pwa#market-analogs");
    await page.waitForFunction(historyReady);
    const cached = await page.evaluate(async () => {
      const all = await Promise.all((await caches.keys()).map(async name => (await caches.open(name)).keys()));
      return all.flat().map(r => new URL(r.url).pathname + new URL(r.url).search);
    });
    assert.equal(cached.some(url => /^\/api\/|^\/data\/manifest\.json|^\/data\/.*\?/.test(url)), false);
    offline = true;
    await context.setOffline(true);
    await page.goto(site + "/?source=pwa");
    await page.waitForFunction(pairInstalled);
    await page.goto(site + "/?source=history#market-analogs");
    await page.waitForFunction(pairInstalled);
    await page.waitForFunction(historyReady);
    // Verify actual fetch failures. Headless shells may still report navigator.onLine.
    assert.deepEqual(await page.evaluate(() => Promise.all(["/api/health", "/data/manifest.json"].map(
      url => fetch(url, { cache: "no-store" }).then(() => true, () => false),
    ))), [false, false]);
    assert.deepEqual(errors, []);
    console.log("PASS Chromium install, split rollout retry, offline PWA relaunch and deferred history");
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
