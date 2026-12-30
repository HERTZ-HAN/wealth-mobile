"""Point-in-time relative premium for the next mainland ETF opening."""

from bisect import bisect_left, bisect_right
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, time, timedelta, timezone
from http.client import HTTPException
import json
import re
import ssl
from statistics import median
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

from .guide_sessions import confirmed_close_from_meta, last_source_close
from .v2_etfs import BEIJING, SECIDS, positive_number
from .v2_financing import V32_PREMIUM_MIN_READINGS, V32_PREMIUM_WINDOW

NY = ZoneInfo("America/New_York")
_SSL_CTX = ssl.create_default_context()
_SSL_CTX.options |= getattr(ssl, "OP_IGNORE_UNEXPECTED_EOF", 0x80)

# 历年沪深交易所休市与国务院法定节假日通知（未知年份绝不猜测）
CLOSURES = {
    2025: (("01-01", "01-01"), ("01-28", "02-04"), ("04-04", "04-06"), ("05-01", "05-05"),
           ("05-31", "06-02"), ("10-01", "10-08")),
    2026: (("01-01", "01-03"), ("02-15", "02-23"), ("04-04", "04-06"), ("05-01", "05-05"),
           ("06-19", "06-21"), ("09-25", "09-27"), ("10-01", "10-07")),
    2027: (("01-01", "01-03"), ("02-05", "02-13"), ("04-03", "04-05"), ("05-01", "05-05"),
           ("06-09", "06-09"), ("09-15", "09-15"), ("10-01", "10-07")),
}
SPLITS = {
    "513100": (date(2022, 1, 14), date(2022, 1, 13), 5),
    "159941": (date(2022, 7, 5), date(2022, 7, 4), 4),
}
SINA_REFERER = "https://finance.sina.com.cn/"
MAX_MARKET_GAP_DAYS = 7
MAX_NAV_GAP_DAYS = 10
NAV_LAG_SESSIONS = 2
FEED_ERRORS = (OSError, HTTPException, ValueError, KeyError, TypeError, OverflowError)


def mainland_session(day):
    ranges = CLOSURES.get(day.year)
    if ranges is None:
        return None
    return day.weekday() < 5 and not any(first <= day.isoformat()[5:] <= last for first, last in ranges)


def session_window(now):
    """Find the next 09:30 and the exact preceding exchange sessions."""
    local = now.astimezone(BEIJING)
    opening = local.date() + timedelta(days=local.time() >= time(9, 30))
    while mainland_session(opening) is False:
        opening += timedelta(days=1)
    if mainland_session(opening) is None:
        return None, []
    sessions = []
    day = opening - timedelta(days=1)
    while len(sessions) < V32_PREMIUM_WINDOW + NAV_LAG_SESSIONS:
        session = mainland_session(day)
        if session is None:
            return opening, []
        if session:
            sessions.append(day)
        day -= timedelta(days=1)
    return opening, sessions[::-1]


def fetch_text(url, params=None, *, referer=SINA_REFERER, encoding="utf-8", origin=None, timeout=8):
    if params:
        url += "?" + urlencode(params)
    headers = {"User-Agent": "Mozilla/5.0", "Referer": referer, "Accept": "application/json, text/plain, */*"}
    if origin:
        headers["Origin"] = origin
    with urlopen(Request(url, headers=headers), timeout=timeout, context=_SSL_CTX) as response:
        return response.read(3_000_001).decode(encoding)


def positive_series(items):
    values = {}
    for day, raw in items:
        number = positive_number(raw)
        if number is not None:
            if day in values:
                raise ValueError(f"Duplicate dated observation {day}")
            values[day] = number
    if not values:
        raise ValueError("No valid observations")
    return values


def _fetch_yahoo_daily(symbol, *, tz, require_volume=False, range_str="6mo"):
    last_err = None
    for host in ("query1.finance.yahoo.com", "query2.finance.yahoo.com"):
        try:
            raw = json.loads(fetch_text(
                f"https://{host}/v8/finance/chart/{symbol}",
                {"range": range_str, "interval": "1d"},
                referer="https://finance.yahoo.com/",
                timeout=8,
            ))
            result = raw["chart"]["result"][0]
            meta = result.get("meta") or {}
            if symbol == "CNY=X":
                tz = ZoneInfo(meta.get("exchangeTimezoneName") or "Europe/London")
            timestamps = result.get("timestamp") or []
            quote = ((result.get("indicators") or {}).get("quote") or [{}])[0]
            closes = quote.get("close") or []
            volumes = quote.get("volume") or []
            dedup = {}
            bar_days = set()
            for idx, (ts, close) in enumerate(zip(timestamps, closes)):
                day = datetime.fromtimestamp(ts, tz).date()
                bar_days.add(day)
                if require_volume:
                    vol = volumes[idx] if idx < len(volumes) else None
                    if positive_number(vol) is None:
                        continue
                num = positive_number(close)
                if num is not None:
                    dedup[day] = num
            if symbol == "%5ENDX":
                try:
                    source_close = last_source_close(meta)
                except ValueError:
                    source_close = None
                confirmed = confirmed_close_from_meta(meta, dedup, bar_days=bar_days, max_delay_seconds=7200)
                if confirmed is not None and (source_close is None or confirmed[0] <= source_close):
                    dedup[confirmed[0]] = confirmed[1]
            return positive_series(dedup.items())
        except FEED_ERRORS as err:
            last_err = err
    raise last_err or ValueError(f"Yahoo daily chart unavailable for {symbol}")


def _fetch_fund_closes_sina(symbol):
    bars = json.loads(fetch_text(
        "https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData",
        {"symbol": symbol, "scale": 240, "ma": "no", "datalen": 130},
        timeout=4,
    ))
    return positive_series((date.fromisoformat(r["day"][:10]), r["close"])
                           for r in bars if positive_number(r.get("volume")))


def _fetch_fund_closes_tencent(symbol):
    payload = json.loads(fetch_text(
        "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get",
        {"param": f"{symbol},day,,,150,"},
        referer="https://gu.qq.com/",
        timeout=8,
    ))
    rows = ((payload.get("data") or {}).get(symbol) or {}).get("day") or []
    return positive_series((date.fromisoformat(str(row[0])[:10]), row[2])
                           for row in rows
                           if isinstance(row, list) and len(row) >= 6 and positive_number(row[5]))


def _fetch_fund_closes_yahoo(code):
    suffix = ".SS" if SECIDS[code].startswith("1.") else ".SZ"
    return _fetch_yahoo_daily(f"{code}{suffix}", tz=BEIJING, require_volume=True, range_str="6mo")


def fetch_fund_closes(code):
    """获取场内 ETF 未复权历史日收盘（主源新浪 → 备源腾讯 → 备源 Yahoo）。"""
    symbol = ("sh" if SECIDS[code].startswith("1.") else "sz") + code
    last_err = None
    for loader in (
        lambda: _fetch_fund_closes_sina(symbol),
        lambda: _fetch_fund_closes_tencent(symbol),
        lambda: _fetch_fund_closes_yahoo(code),
    ):
        try:
            return loader()
        except FEED_ERRORS as err:
            last_err = err
    raise last_err or ValueError(f"Fund closes unavailable for {code}")


def fetch_fund_inputs(code):
    closes = fetch_fund_closes(code)
    text = fetch_text(f"https://fund.eastmoney.com/pingzhongdata/{code}.js", referer="https://fund.eastmoney.com/")
    match = re.search(r"Data_netWorthTrend\s*=\s*(\[.*?\]);", text, re.S)
    if match is None:
        raise ValueError(f"Missing unit NAV history for {code}")
    points = json.loads(match[1])
    navs = positive_series((datetime.fromtimestamp(row["x"] / 1000, BEIJING).date(), row.get("y")) for row in points)
    return closes, navs


def fetch_ndx(start, end):
    try:
        raw = json.loads(fetch_text(
            "https://api.nasdaq.com/api/quote/NDX/historical",
            {"assetclass": "index", "fromdate": start.isoformat(), "todate": end.isoformat(), "limit": 150},
            referer="https://www.nasdaq.com/", origin="https://www.nasdaq.com", timeout=4,
        ))
        rows = raw["data"]["tradesTable"]["rows"]
        return positive_series((datetime.strptime(row["date"], "%m/%d/%Y").date(),
                                row["close"].replace("$", "").replace(",", "")) for row in rows)
    except FEED_ERRORS:
        series = _fetch_yahoo_daily("%5ENDX", tz=NY, range_str="6mo")
        filtered = {d: v for d, v in series.items() if start <= d <= end}
        if not filtered:
            raise
        return filtered


def _fetch_usdcny_sina():
    text = fetch_text(
        "https://vip.stock.finance.sina.com.cn/forex/api/jsonp.php/var%20_t=/NewForexService.getDayKLine",
        {"symbol": "fx_susdcny", "num": 150}, encoding="gb18030", timeout=4,
    )
    match = re.search(r'\("([^"]+)"\)', text)
    if match is None:
        raise ValueError("Missing onshore USD/CNY daily closes")
    fields = (row.split(",") for row in match[1].split("|"))
    return positive_series((date.fromisoformat(row[0]), row[4]) for row in fields if len(row) >= 5)


def _fetch_usdcny_yahoo():
    return _fetch_yahoo_daily("CNY=X", tz=ZoneInfo("Europe/London"), range_str="6mo")


def fetch_usdcny():
    """获取 USD/CNY 日频汇率序列（主源新浪在岸汇率，SSL/网络异常时自动切换 Yahoo CNY=X 备源）。"""
    try:
        return _fetch_usdcny_sina()
    except FEED_ERRORS:
        return _fetch_usdcny_yahoo()


def missing(state, reason, day=None, *, count=0, previous=None):
    return {"state": state, "reason": reason, "date": day.isoformat() if day else None,
            "previous": previous, "median": None, "count": count}


def premium_summary(code, sessions, closes, nav, ndx, fx):
    """Estimate each close using a known NAV and prior-date market closes."""
    end = sessions[-1]
    nav_days, ndx_days, fx_days = sorted(nav), sorted(ndx), sorted(fx)
    split = SPLITS.get(code)
    estimates = {}
    for i in range(NAV_LAG_SESSIONS, len(sessions)):
        day = sessions[i]
        if day not in closes:
            continue
        n = bisect_right(nav_days, sessions[i - NAV_LAG_SESSIONS]) - 1
        if n < 0 or (day - nav_days[n]).days > MAX_NAV_GAP_DAYS:
            continue
        nav_day = nav_days[n]
        ni, fi = bisect_left(ndx_days, day) - 1, bisect_left(fx_days, day) - 1
        na, fa = bisect_right(ndx_days, nav_day) - 1, bisect_right(fx_days, nav_day) - 1
        if min(ni, fi, na, fa) < 0 or max((day - ndx_days[ni]).days, (day - fx_days[fi]).days,
                                        (nav_day - ndx_days[na]).days, (nav_day - fx_days[fa]).days) > MAX_MARKET_GAP_DAYS:
            continue
        close, unit = closes[day], nav[nav_day]
        if split:
            first_price, first_nav, factor = split
            close *= factor if day >= first_price else 1
            unit *= factor if nav_day >= first_nav else 1
        estimated = unit * ndx[ndx_days[ni]] / ndx[ndx_days[na]] * fx[fx_days[fi]] / fx[fx_days[fa]]
        estimates[day] = (close / estimated - 1, nav_day, ndx_days[ni], fx_days[fi])

    window = [estimates[day][0] for day in sessions[-V32_PREMIUM_WINDOW:] if day in estimates]
    if end not in closes:
        return missing("waiting", "上一场内交易日收盘待确认", end, count=len(window))
    if end not in estimates:
        return missing("stale", "上一收盘所需净值、指数或汇率待确认", end, count=len(window))
    previous, nav_date, index_date, fx_date = estimates[end]
    if len(window) < V32_PREMIUM_MIN_READINGS:
        return missing("waiting", "过去 60 个交易日需至少 20 个有效溢价读数", end, count=len(window), previous=previous)
    return {"state": "ready", "reason": "按前一场内收盘估算", "date": end.isoformat(),
            "count": len(window), "previous": previous, "median": median(window),
            "nav_date": nav_date.isoformat(), "index_date": index_date.isoformat(), "fx_date": fx_date.isoformat()}


def collect_premiums(previous, now, *, force=False):
    """Keep an exact-reference-date cache in the public snapshot unless force=True."""
    opening, sessions = session_window(now)
    reference = sessions[-1] if sessions else None
    result = {"checked": now.isoformat(), "fx_basis": "exchange_day", "execution_date": opening.isoformat() if opening else None,
              "reference_date": reference.isoformat() if reference else None, "funds": {}}
    funds = result["funds"]
    if reference is None:
        funds.update((code, missing("waiting", "沪深交易日历待确认")) for code in SECIDS)
        return result
    local = now.astimezone(BEIJING)
    if reference == local.date() and local.time() < time(15, 10):
        funds.update((code, missing("waiting", "等待下一开盘前的场内收盘", reference)) for code in SECIDS)
        return result

    older = (previous or {}).get("funds", {})
    if not force and (previous or {}).get("fx_basis") == result["fx_basis"]:
        for code in SECIDS:
            cached = older.get(code) or {}
            if cached.get("state") == "ready" and cached.get("date") == result["reference_date"]:
                funds[code] = cached
    pending = [code for code in SECIDS if code not in funds]
    if not pending:
        return result
    cutoff = sessions[0] - timedelta(days=14)
    with ThreadPoolExecutor(max_workers=len(pending) + 2) as pool:
        index = pool.submit(fetch_ndx, cutoff, reference - timedelta(days=1))
        currency = pool.submit(fetch_usdcny)
        try:
            ndx, fx = index.result(), currency.result()
        except FEED_ERRORS:
            funds.update((code, missing("stale", "指数或汇率接口暂不可用", reference)) for code in pending)
            return result
        jobs = {code: pool.submit(fetch_fund_inputs, code) for code in pending}
        for code, job in jobs.items():
            try:
                closes, nav = job.result()
                funds[code] = premium_summary(code, sessions, closes, nav, ndx, fx)
            except FEED_ERRORS:
                funds[code] = missing("stale", "场内日线或单位净值暂不可用", reference)
    return result
