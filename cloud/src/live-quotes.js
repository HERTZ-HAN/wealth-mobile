// Read-only quotes. No ledger access, signal calculation, or synthetic close dates.
const CORE = ["QQQ", "QQQM", "^GSPC", "SMH", "^VIX", "^VIX3M", "^VVIX", "^VXN"];
const ALLOWED = new Set([...CORE, "NVDA", "TSLA", "AAPL", "MSFT", "META", "GOOGL", "AMD", "GLD", "IBIT", "CNY=X"]);
const CN_ETFS = ["sh513100", "sz159941", "sh513300", "sh513110", "sz159501", "sz159632", "sz159659", "sh513870", "sh513390"];
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const TTL = 45;
const CACHE_POLICY = `public, max-age=15, s-maxage=${TTL}`;
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS" };

function parseQuery(params) {
  if ([...params.keys()].some((k) => !["symbols", "cn"].includes(k) || params.getAll(k).length !== 1)) return null;
  if (params.has("cn") && params.get("cn") !== "1") return null;
  const raw = params.get("symbols") ?? CORE.join(",");
  if (raw.length > 256 || !/^[a-zA-Z0-9^=, ]+$/.test(raw)) return null;
  const input = raw.toUpperCase().split(",").map((s) => s.trim());
  if (input.some((s) => !/^[A-Z0-9^=]+$/.test(s))) return null;
  const symbols = [...new Set(input.filter((s) => ALLOWED.has(s)))].sort();
  return symbols.length ? { symbols, cn: params.has("cn") } : null;
}

async function fetchFeed(url, json = true) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  const headers = { "User-Agent": USER_AGENT };
  if (!json) headers.Referer = "https://gu.qq.com/";
  try {
    const response = await fetch(url, { headers, signal: controller.signal, redirect: "manual" });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    return await (json ? response.json() : response.text());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const positive = (n) => Number.isFinite(n) && n > 0 ? n : null;
const validTime = (t) => Number.isSafeInteger(t) && t > 0 && t <= Date.now() / 1000 + 60;

function quote(symbol, price, previousClose, marketState, marketTime, tradeDate) {
  const change = previousClose ? (price / previousClose - 1) * 100 : null;
  const changePct = Number.isFinite(change) ? Number(change.toFixed(4)) : null;
  return { symbol, price, previousClose, changePct, marketState, marketTime, tradeDate };
}

function sessionAt(meta, timestamp) {
  for (const name of ["pre", "regular", "post"]) {
    const period = meta.currentTradingPeriod?.[name];
    if (period && period.start <= timestamp && timestamp < period.end) return name.toUpperCase();
  }
  return ["PRE", "REGULAR", "POST", "CLOSED"].includes(meta.marketState) ? meta.marketState : "UNKNOWN";
}

function parseYahoo(symbol, result) {
  const meta = result?.meta;
  if (!meta || (meta.symbol && meta.symbol !== symbol)) return null;
  const sessions = {};
  let latest;
  function observe(state, time, price) {
    if (!positive(price) || !validTime(time) || sessions[state]?.time >= time) return;
    sessions[state] = { state, time, price };
    if (!latest || time > latest.time) latest = sessions[state];
  }
  for (const name of ["regular", "pre", "post"]) {
    observe(name.toUpperCase(), meta[name + "MarketTime"], meta[name + "MarketPrice"]);
  }

  // Yahoo chart often exposes extended trading only in its minute bars.
  const times = result.timestamp;
  const closes = result.indicators?.quote?.[0]?.close;
  if (Array.isArray(times) && Array.isArray(closes)) {
    for (let i = Math.min(times.length, closes.length) - 1; i >= 0; i--) {
      observe(sessionAt(meta, times[i]), times[i], closes[i]);
    }
  }
  if (!latest) return null;
  const state = meta.marketState === "CLOSED" ? "CLOSED" : latest.state;
  const timeZone = meta.exchangeTimezoneName || (symbol === "CNY=X" ? "Europe/London" : "America/New_York");
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(latest.time * 1000);
  const { year, month, day } = Object.fromEntries(parts.map(p => [p.type, p.value]));
  const date = [year, month, day].join("-");
  const previous = positive(meta.previousClose) ?? positive(meta.regularMarketPreviousClose) ?? positive(meta.chartPreviousClose);
  return {
    ...quote(symbol, latest.price, previous, state, latest.time, date),
    regularMarketPrice: sessions.REGULAR?.price ?? null,
    preMarketPrice: sessions.PRE?.price ?? null,
    postMarketPrice: sessions.POST?.price ?? null,
  };
}

async function fetchYahoo(symbol) {
  for (const host of ["query1.finance.yahoo.com", "query2.finance.yahoo.com"]) {
    const url = `https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=1m&includePrePost=true`;
    const feed = await fetchFeed(url);
    try {
      const row = !feed?.chart?.error && parseYahoo(symbol, feed?.chart?.result?.[0]);
      if (row) return row;
    } catch {
      // A malformed feed should not block fallback or the rest of the batch.
    }
  }
  return null;
}

async function fetchTencent() {
  const text = await fetchFeed("https://qt.gtimg.cn/q=" + CN_ETFS.join(","), false);
  const rows = {};
  // Skip the GB-encoded name; only the numeric fields after the code are needed.
  for (const [, symbol, body] of (text || "").matchAll(/v_((?:sh|sz)\d{6})="([^"]+)"/g)) {
    if (!CN_ETFS.includes(symbol)) continue;
    const fields = body.split("~");
    if (fields[2] !== symbol.slice(2) || ["S", "D", "H"].includes(fields[40]?.trim().toUpperCase())) continue;
    const price = positive(Number(fields[3])), previous = positive(Number(fields[4]));
    const stamp = fields[30]?.trim();
    if (!price || !/^\d{14}$/.test(stamp)) continue;
    const date = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}`;
    const iso = `${date}T${stamp.slice(8, 10)}:${stamp.slice(10, 12)}:${stamp.slice(12, 14)}`;
    const time = Date.parse(iso + "+08:00") / 1000;
    if (!validTime(time) || new Date((time + 8 * 3600) * 1000).toISOString().slice(0, 19) !== iso) continue;
    const hms = Number(stamp.slice(8));
    const weekday = new Date(date).getUTCDay();
    const regular = weekday > 0 && weekday < 6
      && ((hms >= 93000 && hms <= 113000) || (hms >= 130000 && hms <= 150000));
    rows[symbol] = quote(symbol, price, previous, regular ? "REGULAR" : "CLOSED", time, date);
  }
  return rows;
}

function json(data, status, policy = "no-store") {
  return Response.json(data, { status, headers: { ...CORS, "Cache-Control": policy } });
}

export async function liveQuotes(request, url) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (request.method !== "GET") return json({ ok: false, error: "GET required" }, 405);
  const query = parseQuery(url.searchParams);
  if (!query) return json({ ok: false, error: "Invalid symbol list or parameters" }, 400);

  const { symbols, cn } = query;
  const key = new Request(`${url.origin}/api/live-quotes?symbols=${encodeURIComponent(symbols.join(","))}${cn ? "&cn=1" : ""}`);
  const cache = globalThis.caches?.default;
  if (cache) {
    const hit = await cache.match(key).catch(() => null);
    if (hit) {
      const headers = new Headers(hit.headers);
      headers.set("Cache-Control", CACHE_POLICY);
      return new Response(hit.body, { headers });
    }
  }

  const [rows, cn_etfs] = await Promise.all([Promise.all(symbols.map(fetchYahoo)), cn ? fetchTencent() : {}]);
  const quotes = Object.fromEntries(rows.filter(Boolean).map((row) => [row.symbol, row]));
  const hasCn = Object.keys(cn_etfs).length > 0;
  if (!Object.keys(quotes).length && !hasCn) return json({ ok: false, error: "Quotes unavailable" }, 502);
  const data = { ok: true, fetched_at: new Date().toISOString(), ttl_sec: TTL, quotes, cn_etfs };
  if (rows.includes(null) || (cn && !hasCn)) return json(data, 200);
  if (cache) await cache.put(key, json(data, 200, `public, max-age=${TTL}`)).catch(() => {});
  return json(data, 200, CACHE_POLICY);
}
