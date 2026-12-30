import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "../cloud/src/worker.js";
import { encryptVaultPayload, pushEnvelopeToCloud } from "./vault-cli.mjs";

const site = "https://otterwealth.win";
const pages = "https://hertz-han.github.io/wealth-mobile";
const config = readFileSync(new URL("../cloud/wrangler.toml", import.meta.url), "utf8");
const schema = JSON.parse(readFileSync(new URL("../cloud/live-quotes.schema.json", import.meta.url)));
const env = {
  ALLOWED_ORIGINS: config.match(/^ALLOWED_ORIGINS = "([^"]+)"$/m)[1],
  UPSTREAM_PAGES_BASE: config.match(/^UPSTREAM_PAGES_BASE = "([^"]+)"$/m)[1],
};

function request(path, options = {}, bindings = env) {
  const { method = "GET", body, origin = site, headers } = options;
  return worker.fetch(new Request(site + path, {
    method, headers: { Origin: origin, ...headers },
    body: body == null ? undefined : JSON.stringify(body),
  }), bindings);
}

function mockCache(t) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "caches");
  const entries = new Map();
  const cache = {
    async match(key) { return entries.get(key.url)?.clone(); },
    async put(key, value) { entries.set(key.url, value.clone()); },
  };
  Object.defineProperty(globalThis, "caches", { value: { default: cache }, configurable: true });
  t.after(() => {
    if (saved) Object.defineProperty(globalThis, "caches", saved);
    else delete globalThis.caches;
  });
  return entries;
}

function mockD1(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(readFileSync(new URL("../cloud/schema.sql", import.meta.url), "utf8"));
  return {
    prepare(sql) {
      const stmt = db.prepare(sql);
      return {
        bind: (...args) => ({ first: () => stmt.get(...args), run: () => stmt.run(...args) }),
        all: () => ({ results: stmt.all() }),
      };
    },
  };
}

test("production binding, domains and observability stay enabled", () => {
  assert.match(config, /^compatibility_date = "2026-12-30"$/m);
  assert.match(config, /\[observability\]\s*enabled = true/);
  assert.match(config, /\[observability\.traces\]\s*enabled = true/);
  assert.match(config, /binding = "DB"\s+database_name = "wealth-mobile-ledgers"\s+database_id = "ce4ba2a2-f91d-4c96-8405-5651a8e436d7"/);
  for (const host of ["otterwealth.win", "www.otterwealth.win"]) {
    assert.ok(config.includes(`{ pattern = "${host}", custom_domain = true }`));
  }
  assert.equal(env.ALLOWED_ORIGINS, `${site},https://www.otterwealth.win,https://hertz-han.github.io`);
  assert.equal(env.UPSTREAM_PAGES_BASE, pages);
});

test("health and private API CORS never use a wildcard", async () => {
  for (const origin of env.ALLOWED_ORIGINS.split(",")) {
    const res = await request("/api/health", { origin });
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), origin);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await res.json(), {
      ok: true, service: "wealth-mobile-sync", hasDb: false,
      domain: "otterwealth.win", features: ["sync", "proxy", "live-quotes"],
    });
    const preflight = await request("/api/ledger/me", { method: "OPTIONS", origin });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), origin);
    assert.match(preflight.headers.get("Access-Control-Allow-Headers"), /X-Device-Secret/);
  }
  for (const path of ["/api/health", "/api/admin/ledgers", "/api/ledger/me"]) {
    const origin = "https://otterwealth.win.example.org";
    const res = await request(path, { origin });
    const allowed = res.headers.get("Access-Control-Allow-Origin");
    assert.notEqual(allowed, "*");
    assert.notEqual(allowed, origin);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
  }
  assert.equal((await request("/api/ledger/me")).status, 500);
});

test("D1 ledger create, update, recovery, admin list, edit and delete", async (t) => {
  const bindings = { ...env, DB: mockD1(t), ADMIN_PASSWORD: randomUUID() };
  const call = async (path, options = {}, status = 200) => {
    const res = await request("/api/" + path, options, bindings);
    const body = await res.json();
    assert.equal(res.status, status, body.error);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), site);
    return body;
  };
  const post = (path, body, status, headers) => call(path, { method: "POST", body, headers }, status);
  const auth = { deviceId: randomUUID(), deviceSecret: randomUUID() };
  const read = (secret, status) => call("ledger/me", {
    headers: { "X-Device-Id": auth.deviceId, "X-Device-Secret": secret },
  }, status);
  const store = { books: { one: { fills: [{ id: 1 }, { id: 2 }] } } };
  assert.equal((await call("health")).hasDb, true);
  assert.equal((await read(auth.deviceSecret)).exists, false);
  await post("ledger/sync", { store }, 400);
  assert.equal((await post("ledger/sync", { ...auth, store })).created, true);
  assert.equal((await post("ledger/sync", { ...auth, store, nickname: "Member" })).created, false);
  await post("ledger/sync", { ...auth, deviceSecret: randomUUID(), store }, 403);
  await read(randomUUID(), 403);
  assert.deepEqual((await read(auth.deviceSecret)).store, store);

  const recovery = { syncCode: "sample", password: randomUUID() };
  assert.ok((await post("ledger/bind-login", { ...auth, ...recovery })).ok);
  await post("ledger/recover", { ...recovery, password: randomUUID() }, 401);
  const recovered = await post("ledger/recover", recovery);
  assert.deepEqual(recovered.store, store);
  await read(auth.deviceSecret, 403);
  assert.equal((await read(recovered.deviceSecret)).nickname, "Member");

  await call("admin/ledgers", {}, 401);
  await post("admin/auth", { password: randomUUID() }, 401);
  const { token } = await post("admin/auth", { password: bindings.ADMIN_PASSWORD });
  const headers = { Authorization: `Bearer ${token}` };
  const { items, total } = await call("admin/ledgers", { headers });
  assert.equal(total, 1);
  assert.equal(items[0].bookCount, 1);
  assert.equal(items[0].fillCount, 2);
  assert.equal(items[0].deviceSecret, undefined);
  const edit = { deviceId: auth.deviceId, nickname: "Editor", store: { books: {} } };
  await post("admin/ledger/update", edit, 401);
  await post("admin/ledger/update", edit, 200, headers);
  const edited = await read(recovered.deviceSecret);
  assert.equal(edited.nickname, "Editor");
  assert.deepEqual(edited.store, edit.store);
  await call("admin/ledger/" + auth.deviceId, { method: "DELETE" }, 401);
  await call("admin/ledger/" + auth.deviceId, { method: "DELETE", headers });
  assert.equal((await read(recovered.deviceSecret)).exists, false);

  // Private vault blind-ciphertext sync slot
  assert.deepEqual(await call("vault/blob"), { ok: true, exists: false, revision: 0, vaultUpdatedAt: null });
  const validEnv = {
    format: "wealth-vault-enc-v1",
    configured: true,
    kdf: "PBKDF2-SHA256",
    iterations: 310000,
    cipher: "AES-256-GCM",
    salt: "Y+JD+E+GJQFszBJbeIB50g==",
    iv: "l2dGyvuxnGWlUiEQ",
    ciphertext: "abcdefghijklmnopqrstuvwxyz0123456789ABCDEF==",
    updatedAt: "2026-12-30T10:00:00.000Z",
  };
  await post("vault/blob", { envelope: validEnv }, 401);
  await post("vault/blob", { envelope: validEnv }, 401, { Authorization: "Bearer invalid" });
  await post("vault/blob", { envelope: validEnv, note: "plain" }, 400, headers);
  for (const extra of [{ extra: "plain" }, { salt: "not-a-valid-salt" }, { iv: "too_short" },
    { ciphertext: "!".repeat(64) }, { iterations: "310000" }, { updatedAt: "not a date" }]) {
    await post("vault/blob", { envelope: { ...validEnv, ...extra } }, 400, headers);
  }
  const { salt, iv, ciphertext, ...common } = validEnv;
  const v2 = { ...common, format: "wealth-vault-enc-v2", namespace: randomUUID(),
    envelopes: { ["a".repeat(64)]: { salt, iv, ciphertext, updatedAt: validEnv.updatedAt, note: "plain" } } };
  await post("vault/blob", { envelope: v2 }, 400, headers);
  await post("vault/blob", { envelope: { ...validEnv, financingV32: {} } }, 400, headers);
  const firstBlob = await post("vault/blob", { envelope: validEnv }, 200, headers);
  assert.equal(firstBlob.revision, 1);
  const readBlob = await call("vault/blob");
  assert.equal(readBlob.exists, true);
  assert.equal(readBlob.revision, 1);
  assert.equal(readBlob.vaultUpdatedAt, validEnv.updatedAt);
  assert.deepEqual(readBlob.envelope, validEnv);
  // Optimistic locking prevents silent clobbering
  await post("vault/blob", { envelope: validEnv, expectedRevision: 0 }, 409, headers);
  const secondBlob = await post("vault/blob", {
    envelope: { ...validEnv, updatedAt: "2026-12-30T10:05:00.000Z" },
    expectedRevision: 1,
  }, 200, headers);
  assert.equal(secondBlob.revision, 2);
  assert.equal((await call("vault/blob")).vaultUpdatedAt, secondBlob.vaultUpdatedAt);
  delete v2.envelopes["a".repeat(64)].note;
  const concurrent = await Promise.all([v2, validEnv].map(envelope => request("/api/vault/blob",
    { method: "POST", headers, body: { envelope, expectedRevision: 2 } }, bindings)));
  assert.deepEqual(concurrent.map(r => r.status).sort(), [200, 409]);
  assert.equal((await call("vault/blob")).revision, 3);
});

test("Mac CLI can push and verify an expanded desktop vault through the Worker without caching", async t => {
  const bindings = { ...env, DB: mockD1(t), ADMIN_PASSWORD: randomUUID() };
  const envelope = encryptVaultPayload({
    updatedAt: "2026-12-24T00:00:00.000+00:00",
    decisionJournal: [{ note: "x".repeat(240 * 1024) }],
  }, randomUUID());
  assert.ok(envelope.ciphertext.length > 256 * 1024);
  const calls = [];
  const transport = async (url, options) => {
    calls.push(options.method);
    const response = await worker.fetch(new Request(url, options), bindings);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    return response;
  };
  const result = await pushEnvelopeToCloud(envelope, bindings.ADMIN_PASSWORD, site, transport);
  assert.equal(result.revision, 1);
  assert.equal(result.vaultUpdatedAt, envelope.updatedAt);
  assert.deepEqual(calls, ["POST", "POST", "GET"]);
});

// Deliberately historical times verify that the Worker never invents today's trade date.
const stamp = Date.parse("2025-01-03T15:00:00Z") / 1000;
const yahooResponse = (symbol, extra = {}, fields = {}) => Response.json({
  chart: { result: [{
    meta: {
      symbol, regularMarketTime: stamp, regularMarketPrice: 102,
      exchangeTimezoneName: "America/New_York", chartPreviousClose: 100,
      ...extra,
    },
    ...fields,
  }] },
});
const symbolFrom = (url) => decodeURIComponent(new URL(url).pathname.split("/").pop());
function tencentRow(symbol, timestamp = "20250103102518") {
  const fields = Array(42).fill("");
  Object.assign(fields, { 0: "1", 1: "ETF", 2: symbol.slice(2), 3: "1.535", 4: "1.5", 30: timestamp });
  return `v_${symbol}="${fields.join("~")}";`;
}

test("live quote validation blocks invalid requests without fetching upstream", async (t) => {
  const upstream = t.mock.method(globalThis, "fetch", () => { throw new Error("unexpected fetch"); });
  for (const query of ["symbols=", "symbols=SPY", "symbols=NOPE", "symbols=../QQQ",
    "symbols=QQQ%26url%3Dtest", "symbols=QQQ%0A", "symbols=QQQ&symbols=QQQM", "symbols=QQQ&cn=2", "host=example.org"]) {
    const res = await request("/api/live-quotes?" + query);
    assert.equal(res.status, 400, query);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), "*");
    assert.deepEqual(Object.keys(await res.json()).sort(), [...schema.oneOf[1].required].sort());
  }
  const preflight = await request("/api/live-quotes", { method: "OPTIONS", origin: "null" });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), "*");
  assert.doesNotMatch(preflight.headers.get("Access-Control-Allow-Methods"), /POST/);
  assert.equal((await request("/api/live-quotes", { method: "POST" })).status, 405);
  assert.equal(upstream.mock.callCount(), 0);
});

test("Yahoo fallback and Tencent rows use allowlists, normalized keys and a 45 second edge cache", async (t) => {
  const cache = mockCache(t);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const u = new URL(url);
    calls.push({ u, options });
    if (u.host === "qt.gtimg.cn") {
      return new Response([tencentRow("sh513100"), tencentRow("sh000001"),
        tencentRow("sz159941", "20250231100000")].join("\n"));
    }
    if (u.host === "query1.finance.yahoo.com") return new Response(null, { status: 503 });
    return yahooResponse(symbolFrom(url));
  });
  const res = await request("/api/live-quotes?symbols=QQQ,SPY,QQQ,%5EVIX&cn=1", { origin: "null" });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Cache-Control"), "public, max-age=15, s-maxage=45");
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), "*");
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.deepEqual(Object.keys(data).sort(), [...schema.oneOf[0].required].sort());
  assert.equal(data.ttl_sec, schema.oneOf[0].properties.ttl_sec.const);
  const { quote, yahooQuote, cnSymbol } = schema.$defs;
  assert.deepEqual(Object.keys(data.quotes.QQQ).sort(), [...quote.required, ...yahooQuote.required].sort());
  assert.deepEqual(Object.keys(data.cn_etfs.sh513100).sort(), [...quote.required].sort());
  assert.ok(Number.isFinite(Date.parse(data.fetched_at)));
  assert.equal(data.ttl_sec, 45);
  assert.deepEqual(Object.keys(data.quotes).sort(), ["QQQ", "^VIX"]);
  assert.deepEqual(data.quotes.QQQ, {
    symbol: "QQQ", price: 102, previousClose: 100, changePct: 2, marketState: "REGULAR",
    marketTime: stamp, tradeDate: "2025-01-03",
    regularMarketPrice: 102, preMarketPrice: null, postMarketPrice: null,
  });
  assert.deepEqual(Object.keys(data.cn_etfs), ["sh513100"]);
  const cn = data.cn_etfs.sh513100;
  assert.equal(cn.price, 1.535);
  assert.equal(cn.previousClose, 1.5);
  assert.equal(cn.marketTime, Date.parse("2025-01-03T02:25:18Z") / 1000);
  assert.equal(cn.tradeDate, "2025-01-03");
  assert.equal(cn.marketState, "REGULAR");
  assert.equal(calls.length, 5);
  for (const { u, options } of calls) {
    assert.ok(options.signal instanceof AbortSignal);
    assert.match(new Headers(options.headers).get("User-Agent"), /Mozilla/);
    if (u.host === "qt.gtimg.cn") {
      assert.equal(u.pathname, "/q=sh513100,sz159941,sh513300,sh513110,sz159501,sz159632,sz159659,sh513870,sh513390");
      assert.equal(u.pathname, "/q=" + cnSymbol.enum.join(","));
    } else {
      assert.ok(["query1.finance.yahoo.com", "query2.finance.yahoo.com"].includes(u.host));
      assert.equal(u.searchParams.get("includePrePost"), "true");
      assert.ok(["QQQ", "^VIX"].includes(symbolFrom(u)));
    }
  }
  assert.equal(cache.size, 1);
  assert.match([...cache.values()][0].headers.get("Cache-Control"), /(?:^|\s)max-age=45/);
  const repeat = await request("/api/live-quotes?cn=1&symbols=%5EVIX,qqq");
  assert.equal(repeat.headers.get("Cache-Control"), "public, max-age=15, s-maxage=45");
  assert.deepEqual(await repeat.json(), data);
  assert.equal(calls.length, 5);
  const withoutCn = await request("/api/live-quotes?symbols=QQQ,%5EVIX");
  assert.deepEqual((await withoutCn.json()).cn_etfs, {});
  assert.equal(calls.length, 9);
});

test("core symbols run concurrently, read extended sessions and preserve exchange dates", async (t) => {
  const active = new Set();
  let peak = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    const symbol = symbolFrom(url);
    active.add(symbol);
    peak = Math.max(peak, active.size);
    await Promise.resolve();
    active.delete(symbol);
    if (symbol === "QQQ") return yahooResponse(symbol, { postMarketTime: stamp + 9 * 3600, postMarketPrice: 103 });
    if (symbol === "QQQM") return yahooResponse(symbol, { preMarketTime: stamp + 23 * 3600, preMarketPrice: 99 });
    if (symbol === "SMH") {
      const time = stamp + 7 * 3600;
      return yahooResponse(symbol, {
        currentTradingPeriod: {
          pre: { start: stamp - 7200, end: stamp - 1800 },
          post: { start: time - 100, end: time + 100 },
        },
      }, { timestamp: [stamp - 3600, time, time + 60], indicators: { quote: [{ close: [98, 104, null] }] } });
    }
    return yahooResponse(symbol, { chartPreviousClose: null });
  });
  const { quotes } = await (await request("/api/live-quotes")).json();
  assert.ok(peak > 1);
  assert.deepEqual(Object.keys(quotes).sort(), ["QQQ", "QQQM", "SMH", "^GSPC", "^VIX", "^VIX3M", "^VVIX", "^VXN"]);
  assert.equal(quotes.QQQ.marketState, "POST");
  assert.equal(quotes.QQQ.price, 103);
  assert.equal(quotes.QQQ.tradeDate, "2025-01-03");
  assert.equal(quotes.QQQM.marketState, "PRE");
  assert.equal(quotes.QQQM.price, 99);
  assert.equal(quotes.SMH.marketState, "POST");
  assert.equal(quotes.SMH.price, 104);
  assert.equal(quotes.SMH.preMarketPrice, 98);
  assert.equal(quotes.SMH.regularMarketPrice, 102);
  assert.equal(quotes.SMH.postMarketPrice, 104);
  assert.equal(quotes["^GSPC"].changePct, null);
});

test("all allowed symbols work and Yahoo rejects malformed feeds before retrying", async (t) => {
  const symbols = ["QQQ", "QQQM", "^GSPC", "SMH", "NVDA", "TSLA", "AAPL", "MSFT", "META",
    "GOOGL", "AMD", "GLD", "IBIT", "^VIX", "^VIX3M", "^VVIX", "^VXN", "CNY=X"];
  const upstream = t.mock.method(globalThis, "fetch", async (url) => {
    const symbol = symbolFrom(url);
    if (new URL(url).host === "query1.finance.yahoo.com") {
      if (symbol === "QQQ") return new Response("invalid");
      if (symbol === "QQQM") return yahooResponse("QQQ");
      if (symbol === "SMH") return yahooResponse("SMH", { regularMarketTime: Date.now() });
    }
    return yahooResponse(symbol);
  });
  const { quotes } = await (await request("/api/live-quotes?symbols=" + encodeURIComponent(symbols.join(",")))).json();
  assert.deepEqual(Object.keys(quotes).sort(), symbols.sort());
  assert.deepEqual(symbols, [...schema.$defs.yahooSymbol.enum].sort());
  assert.equal(upstream.mock.callCount(), symbols.length + 3);
  assert.equal(quotes["CNY=X"].symbol, "CNY=X");
});

test("invalid, empty or partial upstream results never enter the edge cache", async (t) => {
  const cache = mockCache(t);
  t.mock.method(globalThis, "fetch", async (url) => {
    if (symbolFrom(url) === "QQQM") return yahooResponse("QQQM");
    if (new URL(url).host === "query2.finance.yahoo.com") throw new Error("upstream timeout");
    return yahooResponse("QQQ", { regularMarketTime: null });
  });
  const failed = await request("/api/live-quotes?symbols=QQQ");
  assert.equal(failed.status, 502);
  assert.equal(failed.headers.get("Cache-Control"), "no-store");
  assert.equal((await failed.json()).ok, false);
  const partial = await request("/api/live-quotes?symbols=QQQ,QQQM");
  assert.equal(partial.status, 200);
  assert.equal(partial.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(Object.keys((await partial.json()).quotes), ["QQQM"]);
  assert.equal(cache.size, 0);
});

test("quote fallback rejects provider errors, mismatched ETF codes and suspended quotes", async (t) => {
  const cache = mockCache(t);
  t.mock.method(globalThis, "fetch", async (url) => {
    if (new URL(url).host === "qt.gtimg.cn") {
      return new Response([
        tencentRow("sh513100").replace("~513100~", "~513300~"),
        tencentRow("sz159941").replace(/~~";$/, '~s~";'),
        tencentRow("sh513300", "20250103121500"),
      ].join("\n"));
    }
    const feed = await yahooResponse("QQQ").json();
    feed.chart.error = { code: "unavailable" };
    return Response.json(feed);
  });
  const res = await request("/api/live-quotes?symbols=QQQ&cn=1");
  const data = await res.json();
  assert.deepEqual(data.quotes, {});
  assert.deepEqual(Object.keys(data.cn_etfs), ["sh513300"]);
  assert.equal(data.cn_etfs.sh513300.marketState, "CLOSED");
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  assert.equal(cache.size, 0);
});

test("static proxy keeps credentials local and sets the Pages cache policy per route", async (t) => {
  let last;
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    last = { url: String(url), opts };
    return new Response("sample", { headers: {
      "Content-Type": "text/plain", "Set-Cookie": "test=value", "Access-Control-Allow-Origin": "*",
    } });
  });
  for (const [path, ttl, browser] of [
    ["/data/manifest.json?v=1", 15, "no-store"],
    ["/data/vault.enc.json?t=1", 0, "no-store"],
    ["/data/snapshot-core.js", 30, "no-cache"],
    ["/data/desktop-snapshot.js?v=abc", 3600, "public, max-age=300"],
    ["/data/lei-snapshot.json?v=xyz", 3600, "public, max-age=300"],
    ["/sw.js?v=test", 30, "no-cache"],
    ["/", 30, "no-cache"],
    ["/index.html", 30, "no-cache"],
    ["/js/mobile-app-v2.js?v=test", 86400, "public, max-age=86400"],
    ["/images/icon.png?v=test", 86400, "public, max-age=86400"],
    ["/css/style.css", 30, "no-cache"],
  ]) {
    const res = await request(path, { headers: {
      "X-Device-Secret": randomUUID(), Authorization: randomUUID(), Cookie: randomUUID(),
    } });
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "sample");
    assert.equal(last.url, pages + path);
    assert.equal(last.opts.redirect, "manual");
    assert.equal(last.opts.method, "GET");
    assert.equal(last.opts.cf.cacheEverything, true);
    assert.equal(last.opts.cf.cacheTtl, ttl);
    assert.equal(last.opts.cf.cacheTtlByStatus["400-599"], -1);
    for (const name of ["Cookie", "X-Device-Secret", "Authorization"]) {
      assert.equal(new Headers(last.opts.headers).get(name), null);
    }
    assert.equal(res.headers.get("Set-Cookie"), null);
    assert.equal(res.headers.get("Cache-Control"), browser);
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), path.startsWith("/data/") ? "*" : null);
  }
  const head = await request("/data/manifest.json", { method: "HEAD" });
  assert.equal(last.opts.method, "HEAD");
  assert.equal(head.body, null);
});

test("a Pages error during rollout is never served as a cacheable data file", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("not ready", {
    status: 404, headers: { "Cache-Control": "public, max-age=86400" },
  }));
  const res = await request("/data/snapshot-core.js?v=pending");
  assert.equal(res.status, 404);
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), "*");
});

test("canonical domain, safe redirects, traversal and non-read requests", async (t) => {
  const upstream = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("unexpected fetch");
  });
  const www = await worker.fetch(new Request("https://www.otterwealth.win/a?x=1"), env);
  assert.equal(www.status, 301);
  assert.equal(www.headers.get("Location"), site + "/a?x=1");
  for (const path of ["/data/%2e%2e%2fhidden", "/a/%252e%252e/b", "/%5c..%5cother", "/%ZZ", "//example.org"]) {
    assert.equal((await request(path)).status, 400, path);
  }
  // Request constructors normalize literal dot segments before dispatch.
  const raw = { url: site + "/data/../hidden", method: "GET", headers: new Headers() };
  assert.equal((await worker.fetch(raw, env)).status, 400);
  assert.equal((await request("/status", { method: "POST" })).status, 405);
  assert.equal((await request("/api/unknown", {}, { ...env, DB: {} })).status, 404);
  assert.equal(upstream.mock.callCount(), 0);
  for (const status of [301, 302, 307, 308]) {
    upstream.mock.mockImplementation(() => new Response(null, {
      status, headers: { Location: pages + "/pages/?a=b#top" },
    }));
    const res = await request("/pages?a=b");
    assert.equal(res.status, status);
    assert.equal(res.headers.get("Location"), site + "/pages/?a=b#top");
  }
  upstream.mock.mockImplementation(() => new Response(null, {
    status: 301, headers: { Location: "/wealth-mobile/pages/" },
  }));
  assert.equal((await request("/pages")).headers.get("Location"), site + "/pages/");
  upstream.mock.mockImplementation(() => { throw new Error("upstream unavailable"); });
  const down = await request("/data/manifest.json");
  assert.equal(down.status, 502);
  assert.equal(down.headers.get("Cache-Control"), "no-store");
});
