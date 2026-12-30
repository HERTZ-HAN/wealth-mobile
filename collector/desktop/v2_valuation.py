"""Read public trailing and forward valuations for both indexes."""

from bisect import bisect_left
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from http.client import HTTPException
import json
import math
import ssl
from statistics import median
import time as _time
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

_SSL_CTX = ssl.create_default_context()
_SSL_CTX.options |= getattr(ssl, "OP_IGNORE_UNEXPECTED_EOF", 0x80)

API_URL = "https://danjuanfunds.com/djapi/index_eva/dj"
SOURCE_URL = "https://danjuanfunds.com/djmodule/value-center?channel=1100106011"
HISTORY_URL = "https://danjuanfunds.com/djapi/index_eva/pe_history/{code}?day=all"
BEIJING = ZoneInfo("Asia/Shanghai")
MARKETS = (
    ("NDX", "QQQ", "纳斯达克 100"),
    ("SP500", "^GSPC", "标普 500"),
)
MAX_RESPONSE_BYTES = 256_000
FORWARD_MARKETS = (
    ("ndx", "QQQ", "nasdaq-100-forward-pe"),
    ("sp500", "^GSPC", "sp-500-forward-pe"),
)
FORWARD_URL = "https://historyofmarket.com/api/{code}/forward-pe.json"
FORWARD_SOURCE = "https://dollarliquidity.com/en/valuation/{slug}"
NY = ZoneInfo("America/New_York")


def _number(value):
    if type(value) not in (int, float) or not math.isfinite(value):
        raise ValueError("Invalid valuation number")
    return value


def _valuation_date(stamp):
    if type(stamp) is not int or stamp <= 0:
        raise ValueError("Invalid valuation date")
    return datetime.fromtimestamp(stamp / 1000, BEIJING).date()


def _result_data(payload):
    if not isinstance(payload, dict) or type(payload.get("result_code")) is not int or payload["result_code"] != 0:
        raise ValueError("Valuation provider did not return a successful snapshot")
    data = payload.get("data")
    if not isinstance(data, dict):
        raise ValueError("Missing valuation data")
    return data


def _parse_valuation(payload, today):
    items = _result_data(payload).get("items")
    if not isinstance(items, list):
        raise ValueError("Missing valuation list")

    markets = []
    dates = set()
    for code, symbol, name in MARKETS:
        matches = [row for row in items if isinstance(row, dict) and row.get("index_code") == code]
        if len(matches) != 1:
            raise ValueError(f"Missing or duplicate valuation for {code}")

        row = matches[0]
        day = _valuation_date(row.get("ts"))
        if day > today:
            raise ValueError(f"Future valuation date for {code}")
        dates.add(day)

        pe = _number(row.get("pe"))
        percentile = _number(row.get("pe_percentile"))
        if pe <= 0 or not 0 <= percentile <= 1:
            raise ValueError(f"Valuation out of range for {code}")
        markets.append({
            "symbol": symbol,
            "name": name,
            "trailing_pe": pe,
            "percentile": round(percentile * 100, 2),
            "median": None,
            "observations": None,
        })

    if len(dates) != 1:
        raise ValueError("Valuations refer to different dates")
    return {
        "as_of": dates.pop().isoformat(),
        "lookback": "各自近 10 年",
        "source": {"name": "雪球基金指数估值", "url": SOURCE_URL},
        "markets": markets,
        "note": "TTM 市盈率使用指数成分股过去 12 个月的净利润。历史分位按各指数自己的近 10 年数据计算。",
    }


def _get_payload(url):
    request = Request(url, headers={"Accept": "application/json", "User-Agent": "Mozilla/5.0"})
    last_err = None
    for attempt in range(2):
        if attempt > 0:
            _time.sleep(0.6 * attempt)
        try:
            with urlopen(request, timeout=12, context=_SSL_CTX) as response:
                raw = response.read(MAX_RESPONSE_BYTES + 1)
            if len(raw) > MAX_RESPONSE_BYTES:
                raise ValueError("Valuation response exceeds the size limit")
            return json.loads(raw)
        except (HTTPException, OSError) as err:
            last_err = err
    raise last_err


def _fetch_history(code, as_of, trailing_pe):
    try:
        data = _result_data(_get_payload(HISTORY_URL.format(code=code)))
        rows = data.get("index_eva_pe_growths")
        if not isinstance(rows, list) or not rows:
            return [], None
        history = []
        for row in rows:
            if not isinstance(row, dict):
                return [], None
            day = _valuation_date(row.get("ts")).isoformat()
            pe = _number(row.get("pe"))
            if pe <= 0 or (history and day <= history[-1]["date"]):
                return [], None
            history.append({"date": day, "pe": pe})
        if history[-1] != {"date": as_of, "pe": trailing_pe}:
            return [], None
    except (HTTPException, OSError, OverflowError, ValueError):
        return [], None

    lines = data.get("horizontal_lines")
    medians = [line.get("line_value") for line in lines
               if isinstance(line, dict) and line.get("line_type") == 2] if isinstance(lines, list) else []
    median = medians[0] if len(medians) == 1 else None
    if type(median) not in (int, float) or not math.isfinite(median) or median <= 0:
        median = None
    return history, median


def _five_years_before(day):
    day_of_month = 28 if day.month == 2 and day.day == 29 else day.day
    return day.replace(year=day.year - 5, day=day_of_month)


def rolling_valuation_ranks(history):
    """Rank each reading against the last weekday reading of earlier weeks."""
    days = [date.fromisoformat(row["date"]) for row in history]
    weekly = {}
    for day, row in zip(days, history, strict=True):
        if day.weekday() < 5:
            weekly[day - timedelta(days=day.weekday())] = (day, row["pe"])
    week_days = [day for day, _ in weekly.values()]
    values = [pe for _, pe in weekly.values()]

    ranked = []
    latest_stats = {}
    for day, row in zip(days, history, strict=True):
        cutoff = _five_years_before(day)
        start = bisect_left(week_days, cutoff)
        end = bisect_left(week_days, day - timedelta(days=day.weekday()))
        rank = None
        if days[0] <= cutoff and end - start >= 200:
            sample = values[start:end]
            rank = round(100 * sum(pe <= row["pe"] for pe in sample) / len(sample), 2)
            if day == days[-1]:
                latest_stats = {
                    "median5y": median(sample),
                    "fullRank": round(100 * sum(pe <= row["pe"] for pe in values[:end]) / end, 2),
                    "fullFrom": days[0].year,
                }
        ranked.append({**row, "rank5y": rank})
    return ranked, latest_stats


def fetch_valuation():
    """Return same-date TTM P/E, percentiles and matching histories when available."""
    snapshot = _parse_valuation(_get_payload(API_URL), datetime.now(BEIJING).date())
    with ThreadPoolExecutor(max_workers=len(MARKETS)) as executor:
        lookups = [
            executor.submit(_fetch_history, code, snapshot["as_of"], row["trailing_pe"])
            for (code, _, _), row in zip(MARKETS, snapshot["markets"], strict=True)
        ]
        for row, lookup in zip(snapshot["markets"], lookups, strict=True):
            history, row["median"] = lookup.result()
            row["history"], _ = rolling_valuation_ranks(history)
            row["observations"] = len(row["history"]) or None
    return snapshot


def _forward_points(rows, today):
    if not isinstance(rows, list) or not rows:
        raise ValueError("Missing forward valuation series")
    history = []
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get("date"), str):
            raise ValueError("Invalid forward valuation sample")
        day = date.fromisoformat(row["date"]).isoformat()
        pe = _number(row.get("value"))
        if day > today or pe <= 0 or (history and day <= history[-1]["date"]):
            raise ValueError("Forward valuation dates or values are inconsistent")
        history.append({"date": day, "pe": pe})
    return history


def _parse_forward(payload, code, symbol, slug, today):
    if not isinstance(payload, dict) or payload.get("_canonical") != FORWARD_URL.format(code=code):
        raise ValueError(f"Unexpected forward valuation source for {symbol}")
    archived = _forward_points(payload.get("forward"), today)
    recent = _forward_points(payload.get("forwardOwn"), today)
    current = payload.get("current")
    if not isinstance(current, dict) or _number(current.get("forwardOwn")) != recent[-1]["pe"]:
        raise ValueError(f"Latest forward valuation mismatch for {symbol}")

    cutoff = archived[-1]["date"]
    history = archived + [point for point in recent if point["date"] > cutoff]
    if history[-1] != recent[-1]:
        raise ValueError(f"Recent forward valuation does not match the last chart sample for {symbol}")
    history, stats = rolling_valuation_ranks(history)
    latest = history[-1]
    return {
        "symbol": symbol, "date": latest["date"], "pe": latest["pe"], "rank5y": latest["rank5y"], **stats,
        "history": history, "archive_through": cutoff,
        "source": {
            "name": payload["_attribution"], "url": payload["_canonical"],
            "license": payload["_license"], "terms": payload["_terms"],
        },
        "estimate_source": {"name": "Dollar Liquidity (dollarliquidity.com)", "url": FORWARD_SOURCE.format(slug=slug)},
    }


def _fetch_forward(code, symbol, slug, today):
    return _parse_forward(_get_payload(FORWARD_URL.format(code=code)), code, symbol, slug, today)


def fetch_forward_valuation():
    """Return dated history and latest forward estimates from the same data publisher."""
    today = datetime.now(NY).date().isoformat()
    with ThreadPoolExecutor(max_workers=len(FORWARD_MARKETS)) as executor:
        lookups = [executor.submit(_fetch_forward, *market, today) for market in FORWARD_MARKETS]
        markets = [lookup.result() for lookup in lookups]
    dates = sorted({market["date"] for market in markets})
    if len(dates) > 1:
        span_days = (date.fromisoformat(dates[-1]) - date.fromisoformat(dates[0])).days
        if span_days > 5:
            raise ValueError("Forward valuations refer to different dates")
    return {"as_of": dates[-1], "markets": markets}
