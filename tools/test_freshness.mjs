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
  vm.runInNewContext(source("js/vendor/v2-ev-core.js"), {window});
  h.core = window.wealthEvCore;
  const app = source("js/mobile-app-v2.js").replace(/\}\)\(\);\s*$/, [
    "renderApp = () => { onRender(); };",
    "return { state, loadPublicData, checkManifest, startFreshness, checkLiveQuotes, openExchange, ensureReplayLoaded,",
    "         snapshotIssue, weeklyIssue, entryIssue, semiIssue, cnBoard, computeEntryContext, computeV32Decision,",
    "         computeSemiSummary, rebuildFinancingPositionsFromHistory, manualRefreshAll,",
    "         busy: () => checkingManifest || loadingPack, version: () => currentPack.version };",
    "})();",
  ].join("\n"));
  h.app = vm.runInNewContext(app, {
    window, document: h.document, navigator: h.navigator, location: new URL(root), fetch,
    Date: class extends Date { constructor(...args) { super(...(args.length ? args : [h.now])); } static now() { return h.now; } },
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

test("Offline checks repaint once when the hard expiry changes the decision", async () => {
  const h = await marketFixture();
  h.navigator.onLine = false;
  h.app.startFreshness();
  assert.equal(h.nodes["appbar-dot"]["is-warn"], false);
  h.now = Date.parse(h.app.state.snapshot.valid_until);
  await h.timers[300000]();
  await h.timers[300000]();
  assert.match(h.nodes["appbar-sub-text"].textContent, /已过期/);
  assert.equal(h.nodes["appbar-dot"]["is-warn"], true);
  assert.equal(h.calls.length, 2);
  assert.equal(h.renders, 2);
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

async function marketFixture() {
  const h = harness();
  h.now = Date.parse("2026-12-30T12:57:00Z");
  const day = "2026-12-29", checked = "2026-12-30T09:47:00Z";
  const close = {date: day, price: 100};
  const valid_until = "2026-12-30T16:30:00-05:00";
  const feed = {as_of: day, checked, valid_until};
  const series = {BAA10Y: {date: "2026-12-23", state: "green"}, NFCI: {date: "2026-12-11", state: "green"}};
  const w = {date: "2026-12-24", keep: true, start: true, volatility: 25, vol_ok: true};
  const cn = {code: "513390", price: 2.3, quote_at: "2026-12-30T07:00:00Z", quote_day: "2026-12-30",
    nav_date: day, same_fx_date: day, same_us_date: day, est_prem_pct: 1.1, tradable: true, status: "ready"};
  const premium = {state: "ready", date: cn.quote_day, execution_date: "2026-12-31",
    index_date: day, fx_date: day, nav_date: day};
  const entry = {status: "ready", cap: .7, kind: "trend"};
  const q = {close, weekly: [w], financing_plan: {...w, version: "V3.2", macro: {state: "green", series},
    usd: entry, etfs: {"513390": {...entry, premium}}}};
  const sys = {...feed, qqqm: {close: 260}, weekly_lock: {locked_regime_code: "G", lock_date: w.date},
    towers: {regime: {code: "G"}}, factors: {macro_state: "green"}, data_health: {ok: true, native_qqqm_ok: true},
    cn_etfs: {healthy: true, items: [cn], quote_day: cn.quote_day}};
  const checks = ["baa_green", "deep_dd", "vol_calm", "above_ma20_3d", "ma20_up"];
  const semi = {...feed, metrics: {date: day, close: 250, dd_252: -20, vol20: 44.999, dev200: -10,
    above_ma20_3d: true, ma20_up: true}, signal: {state: "blue"}, credit_ladder: {macro_state: "green"},
    triggers: {buy_checklist: checks.map(id => ({id, passed: true}))}};
  const snap = {public_mode: true, ...feed, updated: checked, readings: {QQQ: q, "^GSPC": {close}},
    etfs: {funds: {"513390": cn}}, qqqm_system: sys, semiconductor: semi};
  h.pack.core = "window.wealthGuideV2Core = " + JSON.stringify(snap) + ";";
  Object.assign(h.pack.mobile, {checked, updated: checked, valid_until, sha256: digest(h.pack.core)});
  assert.equal(await h.app.loadPublicData(), true);
  return h;
}

test("20:57 BJT verified close stays usable in the gap, rechecks at open, and expires exactly at the deadline", async () => {
  const h = await marketFixture(), a = h.app, s = a.state.snapshot;
  const original = JSON.stringify(s);
  for (const check of [a.snapshotIssue, a.weeklyIssue, a.entryIssue, a.semiIssue]) assert.equal(check(s), "");
  assert.equal(a.computeV32Decision("513390").issue, "");
  assert.equal(a.cnBoard(s).items[0].quote_date, "2026-12-30");
  assert.equal(await a.checkManifest(true), true);
  h.now = Date.parse("2026-12-30T14:30:00Z");
  assert.match(a.snapshotIssue(s), /待核验/);
  assert.equal(await a.checkManifest(true), true);
  assert.equal(a.entryIssue(s), "");
  h.now += 75 * 60000;
  h.manifest = () => Response.json({schema_version: 1, mobile: {...h.pack.mobile, sha256: ""}});
  assert.equal(await a.checkManifest(true), false);
  assert.match(a.semiIssue(s), /待核验/);
  h.now = Date.parse(s.valid_until);
  await a.checkManifest(true);
  assert.match(a.snapshotIssue(s), /过期/);
  assert.equal(JSON.stringify(s), original);
  s.valid_until = "2026-12-31T21:30:00Z";
  assert.match(a.snapshotIssue(s), /收盘/);
});

test("A verified generation never grants missing closes, future prices, stale lights or inconsistent SMH gates", async () => {
  const h = await marketFixture(), a = h.app, s = a.state.snapshot;
  await a.checkManifest(true);
  const reject = (change, check) => {
    const copy = structuredClone(s);
    change(copy);
    assert.ok(check(copy));
  };
  reject(x => delete x.readings["^GSPC"].close.price, a.snapshotIssue);
  reject(x => x.qqqm_system.stale = true, a.entryIssue);
  reject(x => x.qqqm_system.qqqm.is_proxy = true, a.entryIssue);
  reject(x => x.qqqm_system.data_health.macro_stale = true, a.entryIssue);
  reject(x => x.readings.QQQ.financing_plan.macro.series.NFCI.state = "stale", a.weeklyIssue);
  reject(x => x.readings.QQQ.financing_plan.macro.series.BAA10Y.date = "2026-12-29", a.entryIssue);
  reject(x => x.semiconductor.metrics.vol20 = 45, a.semiIssue);
  reject(x => x.semiconductor.triggers.buy_checklist.pop(), a.semiIssue);
  reject(x => x.semiconductor.credit_ladder.macro_state = "stale", a.semiIssue);
  assert.equal(h.core.formatVol(29.999), "29.999%");
  assert.equal(h.core.formatVol(44.999, 45), "44.999%");
  assert.equal(h.core.formatTerm(1), "持平（1.000）");
  assert.equal(h.core.termRatio({ratio: null}), null);
  for (const fields of [{quote_date: "2026-12-29"}, {quote_at: "2026-12-30T06:59:59Z"},
    {quote_at: "2026-12-31T07:00:00Z"}, {nav_date: "2026-12-30"}, {quote_at: null}]) {
    const copy = structuredClone(s);
    Object.assign(copy.qqqm_system.cn_etfs.items[0], fields);
    assert.equal(a.cnBoard(copy).items[0].tradable, false);
  }
  delete s.etfs.funds["513390"];
  assert.ok(a.computeV32Decision("513390").issue);
});

test("Two fills use shares times execution price, first date, weighted mean and per-symbol financing history", async () => {
  const {app: a} = await marketFixture();
  const book = {market: "qqqm_usd", amount: 2000, startDate: "2026-12-01", fills: [
    {shares: 1.5, fillPrice: 260, date: "2026-12-18", amount: 888},
    {shares: 2.5, fillPrice: 240, date: "2026-12-11", amount: 999},
  ]};
  const ctx = a.computeEntryContext(null, {book, store: {}});
  assert.equal(ctx.fills.length, 2);
  assert.equal(ctx.spent, 990);
  assert.equal(ctx.avgFill, 247.5);
  assert.equal(ctx.remCash, 1010);
  assert.equal(ctx.firstFillDate, "2026-12-11");
  assert.equal(ctx.effectiveStart, ctx.firstFillDate);
  assert.equal(ctx.isPaused, false);
  const cur = {positions: {}, history: [{symbol: "513390", date: "2026-12-10", action: "flat"},
    {symbol: "QQQ", date: "2026-12-21", action: "flat"},
    {symbol: "513390", date: "2026-12-18", action: "held", cap: .6}]};
  a.rebuildFinancingPositionsFromHistory(cur, "513390");
  assert.equal(cur.positions["513390"].cap, .6);
  cur.history.pop();
  a.rebuildFinancingPositionsFromHistory(cur, "513390");
  assert.equal(cur.positions["513390"].status, "flat");
});

test("Manual refresh reports only verified snapshots and current-session references", async () => {
  const h = await marketFixture();
  const makeQuote = () => ({price: 100, marketState: "PRE", marketTime: h.now / 1000, tradeDate: "2026-12-30"});
  h.quotes = {ok: true, quotes: {QQQ: makeQuote()}};
  const s = JSON.stringify(h.app.state.snapshot);
  const ok = await h.app.manualRefreshAll();
  assert.equal(ok.snapshotOk, true);
  assert.equal(ok.quotesOk, true);
  h.manifest = () => new Response("", {status: 200});
  h.quotes.quotes.QQQ.marketTime++;
  const bad = await h.app.manualRefreshAll();
  assert.equal(bad.snapshotOk, false);
  assert.equal(bad.quotesOk, false);
  assert.equal(JSON.stringify(h.app.state.snapshot), s);
});

test("Vault envelopes bypass every cache and invalid HTTP successes cannot replace a data pack", async () => {
  const events = {}, seen = [];
  const sw = {location: {href: root + "sw.js"}, addEventListener(name, fn) {events[name] = fn;}};
  let produce;
  vm.runInNewContext(source("sw.js"), {
    self: sw, URL, Response, caches: {open: async () => ({match: async () => new Response("old")})},
    fetch: async (req, opts) => { seen.push(opts); return produce(); },
  });
  function read(path) {
    let response;
    events.fetch({request: new Request(root + path), respondWith(r) {response = r;}});
    return response;
  }
  assert.equal(read("api/vault/blob"), undefined);
  for (const suffix of ["", "?v=old", "?t=1"]) {
    for (const response of [() => new Response(""), () => Response.json({}), () => {throw new Error("offline");}]) {
      produce = response;
      assert.equal((await read("data/vault.enc.json" + suffix)).type, "error");
      assert.equal(seen.at(-1).cache, "no-store");
      assert.equal(seen.at(-1).credentials, "omit");
    }
  }
  produce = () => Response.json({configured: false});
  assert.equal((await (await read("data/vault.enc.json")).json()).configured, false);
  produce = () => new Response("");
  assert.equal((await read("data/snapshot-core.js?v=update")).type, "error");
  produce = () => { throw new Error("offline"); };
  assert.equal((await read("data/snapshot-core.js?v=update")).type, "error");
});

test("PWA install rejects empty packs and a valid install can reopen offline without a stored vault", async () => {
  const events = {}, stores = new Map();
  let offline = false, empty = true, activated = false;
  const sw = {location: {href: root + "sw.js"}, addEventListener(name, fn) {events[name] = fn;},
    skipWaiting() {activated = true;}};
  const open = async name => {
    if (!stores.has(name)) stores.set(name, new Map());
    const files = stores.get(name);
    return {
      async addAll(requests) { for (const req of requests) files.set(req.url, new Response("shell")); },
      async put(req, res) { files.set(req.url || req, res); },
      async match(key) { return files.get(key.url || key)?.clone(); },
    };
  };
  vm.runInNewContext(source("sw.js"), {self: sw, URL, Response, Request, caches: {open},
    fetch: async req => {
      if (offline) throw new Error("offline");
      assert.equal(req.cache, "no-store");
      return new Response(empty && req.url.includes("analogs") ? "" : "confirmed");
    }});
  const install = () => new Promise((resolve, reject) => events.install({
    waitUntil(work) {work.then(resolve, reject);},
  }));
  await assert.rejects(install(), /Invalid data pack/);
  assert.equal(activated, false);
  empty = false;
  await install();
  assert.ok(activated);
  offline = true;
  const request = path => new Promise(resolve => events.fetch({request: new Request(root + path), respondWith: resolve}));
  assert.equal(await (await request("?source=pwa")).text(), "shell");
  assert.equal(await (await request("data/snapshot-core.js")).text(), "confirmed");
  assert.equal(await (await request("data/analogs-public.js")).text(), "confirmed");
  assert.equal((await request("data/vault.enc.json")).type, "error");
  for (const files of stores.values()) assert.ok(![...files.keys()].some(key => /vault\.enc|\/api\/|manifest\.json/.test(key)));
});
