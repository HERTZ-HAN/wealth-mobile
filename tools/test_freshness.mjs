import assert from "node:assert/strict";
import { createHash, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = file => readFileSync(new URL("../public/" + file, import.meta.url), "utf8");
const digest = text => createHash("sha256").update(text).digest("hex");
const origin = "https://otterwealth.win";
const root = origin + "/";
const tick = () => new Promise(resolve => setImmediate(resolve));

function pack(version, stamp) {
  const body = {
    public_mode: true, updated: stamp, checked: stamp,
    readings: { QQQ: { close: { date: "2026-12-29", price: 101 }, execution_gate: { allowed: false } } },
    qqqm_system: { weekly_lock: { locked_regime_code: "R" } },
    semiconductor: { signal: { state: "hold" } },
  };
  const core = "window.wealthGuideV2Core = " + JSON.stringify(body) + ";\n";
  const analogs = "// Generated\nwindow.wealthGuideAnalogs = " + JSON.stringify({ assets: {}, version }) + ";\n";
  return { core, analogs, mobile: { version, updated: stamp, checked: stamp, qqq_date: "2026-12-29",
    sha256: digest(core), analogs_sha256: digest(analogs) } };
}

function harness() {
  const events = {}, timers = {}, nodes = { "market-live": {}, "live-prices": {} };
  nodes["appbar-sub-text"] = {};
  nodes["appbar-dot"] = { classList: { toggle(name, value) { nodes["appbar-dot"][name] = value; } } };
  const h = {
    now: Date.parse("2026-12-30T15:30:00Z"),
    pack: pack("old", "2026-12-30T13:00:00Z"), calls: [], commits: [], renders: 0,
    document: { readyState: "loading", hidden: false, getElementById: id => nodes[id],
      addEventListener(name, fn) { events[name] = fn; } },
    navigator: { onLine: true, serviceWorker: {
      ready: Promise.resolve({ active: { postMessage(message) { h.commits.push(message); } } }),
    } },
    events, timers, nodes,
  };
  const window = { crypto: webcrypto, addEventListener(name, fn) { events[name] = fn; },
    wealthCloudSync: { apiBase: () => origin } };
  const fetch = async (url, opts) => {
    h.calls.push({ url, opts });
    const custom = h.reply?.(url);
    if (custom) return custom;
    if (url === "./data/manifest.json") {
      return h.manifest ? h.manifest() : Response.json({ schema_version: 1, mobile: h.pack.mobile });
    }
    if (url.includes("/api/live-quotes")) return Response.json(h.quotes || {});
    if (url.includes("snapshot-core.js")) return new Response(h.pack.core);
    if (url.includes("analogs-public.js")) return new Response(h.pack.analogs);
    throw new Error("Unexpected fetch " + url);
  };
  const app = source("js/mobile-app-v2.js").replace(/\}\)\(\);\s*$/, [
    "renderApp = () => { onRender(); };",
    "return { state, loadPublicData, checkManifest, startFreshness, checkLiveQuotes, openExchange, ensureReplayLoaded,",
    "         busy: () => checkingManifest || loadingPack, version: () => currentPack.version };",
    "})();",
  ].join("\n"));
  h.app = vm.runInNewContext(app, {
    window, document: h.document, navigator: h.navigator, location: new URL(root), fetch,
    Date: class extends Date { static now() { return h.now; } },
    TextDecoder, AbortSignal, onRender: () => { h.renders += 1; },
    setInterval(fn, delay) { timers[delay] = fn; },
  });
  h.drain = async () => {
    for (let i = 0; i < 500 && h.app.busy(); i++) await tick();
    await tick();
    assert.equal(h.app.busy(), false);
  };
  return h;
}

test("Sync defaults to the custom domain and preserves same-origin and explicit overrides", () => {
  for (const site of [origin, "https://www.otterwealth.win", "https://hertz-han.github.io", "https://otterwealth.win.example.org"]) {
    const window = { location: { origin: site }, addEventListener() {} };
    vm.runInNewContext(source("js/cloud-sync.js"), { window });
    assert.equal(window.wealthCloudSync.apiBase(), site.includes("://www.") ? site : origin);
    window.__WM_SYNC_API_BASE__ = "https://demo.example.org/";
    assert.equal(window.wealthCloudSync.apiBase(), "https://demo.example.org");
  }
});

test("Published core and analogs are parseable and match the generated manifest", async () => {
  const h = harness();
  h.pack = {
    mobile: JSON.parse(source("data/manifest.json")).mobile,
    core: source("data/snapshot-core.js"),
    analogs: source("data/analogs-public.js"),
  };
  assert.equal(await h.app.loadPublicData(false, h.pack.mobile), true);
  assert.equal(h.app.state.snapshot.readings.QQQ.close.date, h.pack.mobile.qqq_date);
  assert.ok(h.app.state.analogs.assets.NDX);
  await h.app.checkManifest();
  assert.equal(h.calls.length, 3);
});

test("Cold boot uses cached packs once, then checks on foreground, focus, reconnect and timer", async () => {
  const h = harness();
  // 2026-12-31T01:15:00Z = 20:15 ET (US post-market closed) / 09:15 BJT (CN pre-open)
  h.now = Date.parse("2026-12-31T01:15:00Z");
  assert.equal(await h.app.loadPublicData(), true);
  h.app.startFreshness();
  await h.drain();
  assert.equal(h.renders, 1);
  assert.equal(h.calls.length, 3);
  assert.equal(h.calls[2].url, "./data/manifest.json");
  assert.equal(h.calls[2].opts.cache, "no-store");
  assert.equal(h.app.version(), "old");
  h.events.focus();
  h.document.hidden = true;
  h.now += 15000;
  h.events.visibilitychange();
  await h.timers[300000]();
  assert.equal(h.calls.length, 3);
  h.document.hidden = false;
  h.pack = pack("new", "2026-12-30T15:00:00Z");
  h.events.visibilitychange();
  h.events.focus();
  await h.drain();
  assert.equal(h.renders, 2);
  assert.equal(h.app.state.analogs.version, "new");
  assert.equal(h.app.state.snapshot.updated, h.pack.mobile.updated);
  assert.deepEqual(h.calls.slice(4).map(c => c.url), ["./data/snapshot-core.js?v=new", "./data/analogs-public.js?v=new"]);
  assert.equal(h.commits.length, 1);
  h.events.online();
  await h.drain();
  h.now += 300000;
  await h.timers[300000]();
  h.now += 15000;
  h.events.focus();
  await h.drain();
  assert.equal(h.calls.filter(c => c.url.endsWith("manifest.json")).length, 5);
  assert.equal(h.renders, 2);
});

test("Offline foreground and periodic checks refresh expiry without repainting the view", async () => {
  const h = harness();
  await h.app.loadPublicData();
  h.navigator.onLine = false;
  h.app.state.snapshot.valid_until = new Date(h.now - 6 * 3600000).toISOString();
  h.app.startFreshness();
  assert.equal(h.nodes["appbar-dot"]["is-warn"], false);
  h.now += 300000;
  await h.timers[300000]();
  assert.match(h.nodes["appbar-sub-text"].textContent, /已过期/);
  assert.equal(h.nodes["appbar-dot"]["is-warn"], true);
  assert.equal(h.calls.length, 2);
  assert.equal(h.renders, 1);
});

test("Version-only update, malformed or mismatched files, open editor and stale manifest", async () => {
  const h = harness();
  await h.app.loadPublicData();
  await h.app.checkManifest(true);
  h.pack = pack("same-time", h.pack.mobile.updated);
  h.app.state.tab = "exec";
  h.app.state.entryParamsOpen = true;
  await h.app.checkManifest(true);
  assert.equal(h.app.version(), "same-time");
  assert.equal(h.renders, 1, "Do not replace an open editor");
  h.app.state.entryParamsOpen = false;
  const prior = h.app.state.snapshot;
  h.pack = pack("bad", "2026-12-30T14:00:00Z");
  h.pack.analogs += "window.inject = true;";
  await h.app.checkManifest(true);
  h.pack.mobile.analogs_sha256 = digest(h.pack.analogs);
  await h.app.checkManifest(true);
  assert.equal(h.app.state.snapshot, prior);
  assert.equal(h.commits.length, 1);
  h.pack = pack("prior", "2026-12-30T12:59:59Z");
  const requests = h.calls.length;
  await h.app.checkManifest(true);
  assert.equal(h.calls.length, requests + 1);
  assert.equal(h.app.state.analogs.version, "same-time");
  h.manifest = () => Response.json({ schema_version: 1, mobile: { available: false } });
  await h.app.checkManifest(true);
  assert.equal(h.app.state.snapshot, prior);
});

test("A delayed manifest cannot undo a concurrent manual refresh", async () => {
  const h = harness();
  await h.app.loadPublicData();
  let release;
  h.manifest = () => new Promise(resolve => { release = resolve; });
  const pending = h.app.checkManifest();
  h.pack = pack("manual", "2026-12-30T15:00:00Z");
  assert.equal(await h.app.loadPublicData(true), true);
  release(Response.json({ schema_version: 1, mobile: pack("stale", "2026-12-30T13:30:00Z").mobile }));
  await pending;
  assert.equal(h.app.state.analogs.version, "manual");
  assert.equal(h.calls.length, 5);
});

test("A stale edge response is retried once and the verified pair is committed together", async () => {
  const h = harness();
  await h.app.loadPublicData();
  const previous = h.pack;
  h.pack = pack("next", "2026-12-30T14:30:00Z");
  h.reply = url => url.endsWith("analogs-public.js?v=next") && new Response(previous.analogs);
  await h.app.checkManifest();
  assert.equal(h.calls.filter(c => c.url.includes("analogs-public.js?t=")).length, 1);
  assert.equal(h.app.state.analogs.version, "next");
  assert.equal(h.commits.length, 1);
  assert.equal(h.renders, 2);
  const installed = h.app.state.snapshot;
  h.pack = pack("broken", "2026-12-30T15:00:00Z");
  h.reply = url => url.includes("snapshot-core.js") && new Response(previous.core);
  await h.app.checkManifest(true);
  assert.equal(h.app.state.snapshot, installed);
  assert.equal(h.app.state.analogs.version, "next");
  assert.equal(h.commits.length, 1);
  assert.equal(h.renders, 2);
});

test("Deferred history verifies its digest and generation before merging, including full-file fallback", async () => {
  const h = harness();
  const { updated, checked } = h.pack.mobile;
  const data = { public_mode: true, updated, checked };
  const extra = { extended_replay: { series: [["a", 1], ["b", 2]] } };
  const replay = "window.wealthGuideV2Replay = " + JSON.stringify({ ...data, ...extra }) + ";";
  const full = "window.wealthGuideV2 = " + JSON.stringify({ ...data, readings: { QQQ: { margin: extra } } }) + ";";
  h.pack.mobile.replay_sha256 = digest(replay);
  h.pack.mobile.full_sha256 = digest(full);
  await h.app.loadPublicData();
  await h.app.checkManifest();
  const margin = h.app.state.snapshot.readings.QQQ.margin = {};
  h.reply = url => new Response(url.includes("snapshot-replay") ? replay.replace('"b",2', '"b",7') : full + "bad");
  await h.app.ensureReplayLoaded();
  assert.equal(h.app.state.replayError, true);
  assert.equal(margin.extended_replay, undefined);
  h.reply = url => new Response(url.includes("snapshot-replay") ? replay + "bad" : full);
  await h.app.ensureReplayLoaded();
  assert.equal(h.app.state.replayError, false);
  assert.equal(margin.extended_replay.series[1][1], 2);
  assert.ok(h.calls.some(c => c.url.endsWith("snapshot-public.js?v=old")));
});

test("US and CN references are session-limited, throttled and never touch close data or gates", async () => {
  const h = harness();
  await h.app.loadPublicData();
  const unchanged = JSON.stringify(h.app.state.snapshot);
  const q = { price: 123.45, changePct: -1.5, marketState: "REGULAR", marketTime: h.now / 1000, tradeDate: "2026-12-30" };
  h.quotes = { ok: true, quotes: { QQQ: q, QQQM: { ...q, marketState: "POST" },
    SMH: { ...q, marketTime: q.marketTime - 181 }, "^VIX": { ...q, tradeDate: "2026-12-29" } } };
  await h.app.checkLiveQuotes();
  assert.equal(h.calls.at(-1).url, origin + "/api/live-quotes?symbols=QQQ,QQQM,^GSPC,SMH,^VIX,^VIX3M,^VVIX,^VXN&cn=1");
  assert.equal(h.calls.at(-1).opts.credentials, "omit");
  const output = h.nodes["live-prices"];
  assert.match(output.innerHTML, /QQQ .*123\.45/);
  assert.doesNotMatch(output.innerHTML, /QQQM|SMH|VIX/);
  h.now += 59999;
  await h.app.checkLiveQuotes();
  assert.equal(h.calls.length, 3);
  h.now += 1;
  await h.app.checkLiveQuotes();
  assert.equal(h.calls.length, 4);
  h.now = Date.parse("2026-12-31T02:00:00Z");
  h.quotes = { ok: true, cn_etfs: { sh513100: { ...q, price: 1.234, marketTime: h.now / 1000, tradeDate: "2026-12-31" } } };
  await h.app.checkLiveQuotes();
  assert.match(output.innerHTML, /513100 .*1\.234/);
  h.now += 7200000;
  await h.app.checkLiveQuotes();
  assert.equal(h.nodes["market-live"].hidden, true);
  assert.equal(h.calls.length, 5);
  assert.equal(JSON.stringify(h.app.state.snapshot), unchanged);
  assert.equal(h.app.openExchange(Date.parse("2026-06-12T13:30:00Z")).cn, false, "US daylight time");
  assert.equal(h.app.openExchange(Date.parse("2026-12-24T18:00:00Z")), null, "US early close");
  assert.equal(h.app.openExchange(Date.parse("2026-12-25T15:00:00Z")), null, "US holiday");
  h.app.state.snapshot.updated = "2026-12-30T15:00:00Z";
  h.now = Date.parse(h.app.state.snapshot.updated) + 180000;
  await h.app.checkLiveQuotes();
  assert.equal(h.calls.length, 5, "No quote needed for a fresh snapshot");
});

test("Extended-hours US PRE and POST references render with 15-minute freshness and stay isolated", async () => {
  const h = harness();
  h.nodes["today-live"] = {};
  h.nodes["today-live-title"] = {};
  h.nodes["today-live-prices"] = {};
  await h.app.loadPublicData();
  // 2026-12-30T10:15:00Z = 05:15 ET (US pre-market)
  h.now = Date.parse("2026-12-30T10:15:00Z");
  h.app.state.snapshot.updated = "2026-12-30T09:46:00Z";
  const preQ = { price: 676.49, changePct: -0.32, marketState: "PRE", marketTime: h.now / 1000 - 300, tradeDate: "2026-12-30" };
  h.quotes = { ok: true, quotes: { QQQ: preQ, SMH: { ...preQ, price: 446.79, marketTime: h.now / 1000 - 901 } } };
  await h.app.checkLiveQuotes();
  assert.equal(h.nodes["market-live"].hidden, false);
  assert.equal(h.nodes["today-live"].hidden, false);
  assert.equal(h.nodes["today-live-title"].textContent, "美股盘前参考");
  assert.match(h.nodes["today-live-prices"].innerHTML, /QQQ .*676\.49/);
  assert.doesNotMatch(h.nodes["today-live-prices"].innerHTML, /SMH/, "PRE quote older than 15m must be hidden");
  // 2026-12-30T22:00:00Z = 17:00 ET (US post-market)
  h.now = Date.parse("2026-12-30T22:00:00Z");
  h.quotes = { ok: true, quotes: { QQQ: { ...preQ, price: 680.12, marketState: "POST", marketTime: h.now / 1000 - 120 } } };
  await h.app.checkLiveQuotes(true);
  assert.equal(h.nodes["today-live-title"].textContent, "美股盘后参考");
  assert.match(h.nodes["today-live-prices"].innerHTML, /QQQ .*680\.12/);
});

test("Service worker bypasses APIs and manifest, stores versioned data under bare paths and commits verified pairs", async () => {
  const events = {}, cache = new Map();
  const sw = { location: { href: root + "sw.js" }, addEventListener(name, fn) { events[name] = fn; } };
  const store = {
    match: async key => cache.get(key)?.clone(),
    put: async (key, res) => { cache.set(key, res); },
  };
  let networkCount = 0;
  vm.runInNewContext(source("sw.js"), {
    self: sw, Request, Response, ArrayBuffer, URL,
    caches: { open: async () => store },
    async fetch() {
      networkCount++;
      const res = new Response("revision-" + networkCount);
      return Object.defineProperty(res, "type", { value: "basic" });
    },
  });
  function request(path, headers) {
    let output;
    events.fetch({ request: new Request(root + path, { headers }), respondWith(r) { output = r; } });
    return output;
  }
  for (const path of ["api/live-quotes", "api/admin/ledgers", "api/ledger/me", "data/manifest.json?v=x"]) {
    assert.equal(request(path), undefined);
  }
  const file = "data/snapshot-core.js";
  assert.equal(await (await request(file + "?v=current")).text(), "revision-1");
  assert.equal(cache.has(root + file), true);
  assert.equal(cache.has(root + file + "?v=current"), false);
  assert.equal(await (await request(file)).text(), "revision-1");
  assert.equal(request(file + "?v=bad", { "X-WM-Pending-Pair": "1" }), undefined);
  assert.equal(networkCount, 1);
  const h = harness();
  await h.app.loadPublicData();
  async function commit(version, date) {
    h.pack = pack(version, date);
    await h.app.checkManifest(true);
    let work;
    events.message({ source: { url: root }, data: h.commits.at(-1), waitUntil(p) { work = p; } });
    await work;
  }
  await commit("latest", "2026-12-30T15:00:00Z");
  const core = await (await request(file)).text();
  assert.equal(core, h.pack.core);
  assert.equal(await (await request("data/analogs-public.js")).text(), h.pack.analogs);
  const old = { ...h.commits.at(-1), checked: "2026-12-30T14:00:00Z", core: new ArrayBuffer(2) };
  let work;
  events.message({ source: { url: root }, data: old, waitUntil(p) { work = p; } });
  await work;
  assert.equal(await (await request(file)).text(), core);
  const before = h.pack.analogs;
  store.put = async (key, res) => {
    if (key.endsWith("snapshot-core.js")) throw new Error("Storage full");
    cache.set(key, res);
  };
  await commit("quota", "2026-12-30T15:15:00Z");
  assert.equal(await (await request(file)).text(), core);
  assert.equal(await (await request("data/analogs-public.js")).text(), before);
});
