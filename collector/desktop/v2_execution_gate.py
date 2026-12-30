"""Observation-only PC execution checks. Never append quotes to a strategy series."""

from concurrent.futures import Future, ThreadPoolExecutor
from contextlib import nullcontext
from contextvars import ContextVar
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal, ROUND_FLOOR
import json
import math
import re
from urllib.parse import quote
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

from . import guide_sessions as sessions
from . import v2_lei_radar as lei
from .v2_etfs import SECIDS
from .v32_premium import mainland_session, session_window

NY = ZoneInfo("America/New_York")
CN = ZoneInfo("Asia/Shanghai")
MINUTE = timedelta(minutes=1)
MAX_AGE = timedelta(seconds=120)
MAX_OVERNIGHT_AGE = timedelta(seconds=300)
MAX_NQ_DELAYED_AGE = timedelta(seconds=900)
MAX_CN_LIVE_AGE = timedelta(seconds=300)
EXTENDED_PHASES = ("overnight", "premarket", "afterhours")
MONTHS = {"MAR": "H", "JUN": "M", "SEP": "U", "DEC": "Z"}
CORE_ETF = "159696"
# Only the current refresh can see these chart references, never a quote or snapshot.
_curve_charts = ContextVar("curve_charts", default=None)


class FeedError(ValueError):
    def __init__(self, status):
        super().__init__(status)
        self.status = status


def _finite(x):
    try:
        return type(x) in (float, int) and math.isfinite(x)
    except OverflowError:
        return False


def _positive(x):
    return _finite(x) and x > 0


def _parse_finite(field):
    try:
        value = float(field)
    except (ValueError, OverflowError):
        return None
    return value if math.isfinite(value) else None


def _parse_positive(field):
    value = _parse_finite(field)
    return value if _positive(value) else None


def _day(value):
    return value if type(value) is date else date.fromisoformat(value)


def _stamp(value):
    stamp = value if isinstance(value, datetime) else datetime.fromisoformat(value)
    if stamp.tzinfo is None:
        raise ValueError("Missing time zone")
    return stamp


def _us_market_phase(now):
    eastern = now.astimezone(NY)
    day, clock = eastern.date(), eastern.time()
    if clock >= time(20):
        return "overnight" if sessions._is_us_trading_day(day + timedelta(days=1)) else "closed"
    if not sessions._is_us_trading_day(day):
        return "closed"
    if clock < time(4):
        return "overnight"
    if clock < time(9, 30):
        return "premarket"
    close = sessions.us_regular_close_time(day)
    if clock < close:
        return "regular"
    end = time(17) if close == time(13) else time(20)
    return "afterhours" if clock < end else "closed"


def _instruments_open(now):
    eastern = now.astimezone(NY)
    trade_day = eastern.date() + timedelta(days=eastern.hour >= 18)
    symbols = []
    if eastern.hour != 17 and sessions._is_us_trading_day(trade_day):
        symbols.append("NQ=F")
    if _us_market_phase(now) != "closed":
        symbols.append("QQQ")
    return tuple(symbols)


def resolve_gate_session(now, us_close_day, cn_day):
    try:
        local = _stamp(now).astimezone(CN)
        day = _day(cn_day)
        cn_open = mainland_session(day)
        if day != local.date() or cn_open is None:
            return "unknown"
        symbols = _instruments_open(now)
        if not symbols:
            return "market_closed"
        if _day(us_close_day) != sessions.expected_close(now):
            return "unknown"
        if "QQQ" not in symbols:
            return "nq_only"
        if not cn_open:
            return "us_" + _us_market_phase(now)
        eastern = now.astimezone(NY)
        if day != eastern.date() + timedelta(days=eastern.hour >= 18):
            return "cn_closed"
        if local.time() < time(9, 30):
            return "dual_open"
        if local.time() < time(11, 30):
            return "cn_morning"
        if local.time() < time(13):
            return "cn_break"
        return "cn_afternoon" if local.time() < time(15) else "cn_closed"
    except (TypeError, ValueError):
        return "unknown"


def _chart(symbol, timeout):
    url = ("https://query1.finance.yahoo.com/v8/finance/chart/" + quote(symbol, safe="") +
           "?range=5d&interval=1m&includePrePost=true")
    with urlopen(Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=timeout) as response:
        data = json.loads(response.read(3_000_001))["chart"]
    if data.get("error") or len(data.get("result") or []) != 1:
        raise FeedError("roll_unresolved" if symbol.endswith(".CME") else "unavailable")
    return data["result"][0]


def _contract(meta, stamp):
    """Require an explicit quarterly expiry, never infer the front month from today."""
    candidates = set()
    for key in ("symbol", "contractSymbol", "underlyingSymbol"):
        code = str(meta.get(key, "")).upper()
        match = re.fullmatch(r"NQ([HMUZ])(\d{1,2}|20\d{2})(?:\.CME)?", code)
        if match:
            month, year = match.groups()
            if len(year) == 1:
                year = str(stamp.year // 10 * 10 + int(year))
            candidates.add((month, int(year[-2:]) + 2000))
        elif code and code not in ("NQ=F", "NQ", "^NDX"):
            raise FeedError("roll_unresolved")
    for key in ("shortName", "longName"):
        match = re.search(r"\b(MAR|JUN|SEP|DEC)[A-Z]*[ -]+(20\d\d|\d\d)\b", str(meta.get(key, "")).upper())
        if match:
            candidates.add((MONTHS[match[1]], 2000 + int(match[2][-2:])))
    for key in ("expireDate", "expirationDate"):
        if _positive(meta.get(key)):
            expiry = datetime.fromtimestamp(meta[key], timezone.utc)
            if expiry.month not in (3, 6, 9, 12) or expiry.date() < stamp.date():
                raise FeedError("roll_unresolved")
            candidates.add(("HMUZ"[expiry.month // 3 - 1], expiry.year))
    if len(candidates) != 1:
        raise FeedError("roll_unresolved")
    code, year = candidates.pop()
    month = 3 * ("HMUZ".index(code) + 1)
    first = date(year, month, 1)
    expiry_day = first + timedelta(days=14 + (4 - first.weekday()) % 7)
    while not sessions._is_us_trading_day(expiry_day):
        expiry_day -= timedelta(days=1)
    if stamp >= datetime.combine(expiry_day, time(9, 30), NY):
        raise FeedError("roll_unresolved")
    return f"NQ{code}{year % 100:02d}.CME"


def _bars(data, failure="unavailable"):
    # Empty series may omit the entire quote array. A partial array is still invalid.
    if (data.get("timestamp") in (None, []) and data.get("indicators") in (None, {}, {"quote": []}, {"quote": [{}]})
            and data["meta"].get("dataGranularity", "1m") == "1m"):
        return
    try:
        rows = data["indicators"]["quote"][0]
        stamps, prices, volumes = data["timestamp"], rows["close"], rows["volume"]
    except (KeyError, TypeError, IndexError) as error:
        raise FeedError(failure) from error
    if (data["meta"].get("dataGranularity") != "1m" or not isinstance(stamps, list)
            or not all(isinstance(values, list) and len(values) == len(stamps) for values in (prices, volumes))):
        raise FeedError(failure)
    for i in reversed(range(len(stamps))):
        if not _positive(stamps[i]) or (i and (not _positive(stamps[i - 1]) or stamps[i] <= stamps[i - 1])):
            raise FeedError(failure)
        try:
            stamp = datetime.fromtimestamp(stamps[i], timezone.utc)
        except (ValueError, OSError, OverflowError) as error:
            raise FeedError(failure) from error
        yield stamp, prices[i], volumes[i]


def _empty_bar(price, volume, *, future, error):
    """Reject corruption even when the other field looks like a Yahoo placeholder."""
    if ((price is not None and not _positive(price))
            or (volume is not None and (not _finite(volume) or volume < 0))):
        raise FeedError(error)
    return price is None or (future and volume in (None, 0))


def _session_at(stamp):
    return resolve_gate_session(stamp, sessions.expected_close(stamp), stamp.astimezone(CN).date())


def _overnight_quote(meta, now, session, failure):
    regular = meta.get("regularMarketTime")
    close, price = meta.get("regularMarketPrice"), meta.get("fulldayPrice")
    if not (_positive(regular) and _positive(close) and _positive(price) and price != close):
        raise FeedError(failure)
    try:
        close_day = datetime.fromtimestamp(regular, NY).date()
    except (ValueError, OSError, OverflowError) as error:
        raise FeedError(failure) from error
    if regular > now.timestamp() or close_day != sessions.expected_close(now):
        raise FeedError(failure)
    # Yahoo supplies no trade timestamp here. This minute bounds observation age only.
    stamp = now.astimezone(timezone.utc).replace(second=0, microsecond=0) - MINUTE
    row = dict(symbol="QQQ", price=price, volume=0, interval="1m", contract=None,
               quote_at=stamp.isoformat(), quote_source="overnight_meta")
    return validate_quote(row, now, session)


def fetch_intraday_quote(symbol, now, *, timeout=5):
    if symbol not in ("NQ=F", "QQQ"):
        raise FeedError("unavailable")
    data = _chart(symbol, timeout)
    meta = data.get("meta") if isinstance(data, dict) else None
    kind = "ETF" if symbol == "QQQ" else "FUTURE"
    if (not isinstance(meta, dict) or meta.get("symbol") != symbol or meta.get("instrumentType") != kind
            or meta.get("currency", "USD") != "USD"):
        raise FeedError("unavailable")
    contract = _contract(meta, now.astimezone(NY)) if symbol == "NQ=F" else None
    if (charts := _curve_charts.get()) is not None:
        charts[symbol] = data
    session = _session_at(now)
    phase = _us_market_phase(now)
    allow_meta = symbol == "QQQ" and phase in EXTENDED_PHASES
    failure = "unavailable"
    for stamp, price, volume in _bars(data):
        if stamp > now:
            raise FeedError("unavailable")
        empty = _empty_bar(price, volume, future=symbol == "NQ=F", error="unavailable")
        if stamp.second or stamp.microsecond or stamp + MINUTE > now or empty:
            continue
        if volume is None:
            raise FeedError("unavailable")
        if allow_meta and (now - stamp >= MAX_AGE or _session_at(stamp) != session
                           or _us_market_phase(stamp) != phase):
            # Earlier minutes cannot be fresher or belong to the newly opened session.
            if now - stamp >= MAX_AGE:
                failure = "stale"
            break
        row = dict(symbol=symbol, price=price, volume=volume, interval="1m",
                   contract=contract, quote_at=stamp.isoformat())
        return validate_quote(row, now, session)
    if allow_meta:
        return _overnight_quote(meta, now, session, failure)
    raise FeedError(failure)


def _check_instrument(symbol, contract, stamp, now, session, source):
    if source == "overnight_meta":
        if symbol != "QQQ" or _us_market_phase(now) not in EXTENDED_PHASES:
            raise FeedError("unavailable")
        # At 20:00 ET the bookkeeping minute is 19:59, but the observation is in-session.
        stamp = now
    elif source != "1m_bar":
        raise FeedError("unavailable")
    if (session in ("unknown", "market_closed") or symbol not in _instruments_open(now)
            or symbol not in _instruments_open(stamp)
            or (symbol == "QQQ" and (_session_at(stamp) != session
                                     or _us_market_phase(stamp) != _us_market_phase(now)))):
        raise FeedError("unavailable")
    if symbol == "NQ=F":
        if _contract({"symbol": contract}, now.astimezone(NY)) != contract:
            raise FeedError("roll_unresolved")
    elif contract is not None:
        raise FeedError("unavailable")


def _qqq_max_age(source):
    return MAX_OVERNIGHT_AGE if source.get("quote_source") == "overnight_meta" else MAX_AGE


def validate_quote(quote, now, expected_session):
    """Use the start timestamp for age as well as the completed-bar check."""
    try:
        stamp = _stamp(quote.get("quote_at"))
    except (TypeError, ValueError) as error:
        raise FeedError("unavailable") from error
    symbol = quote.get("symbol")
    volume = quote.get("volume")
    age = now - stamp
    if (stamp.second or stamp.microsecond or age < MINUTE
            or quote.get("interval") != "1m" or not _positive(quote.get("price"))
            or not _finite(volume) or volume < 0 or (symbol != "QQQ" and volume == 0)):
        raise FeedError("unavailable")
    if age >= (_qqq_max_age(quote) if symbol == "QQQ" else MAX_NQ_DELAYED_AGE):
        raise FeedError("stale")
    if expected_session != _session_at(now):
        raise FeedError("unavailable")
    _check_instrument(symbol, quote.get("contract"), stamp, now, expected_session, quote.get("quote_source", "1m_bar"))
    quote["delayed"] = symbol == "NQ=F" and age >= MAX_AGE
    return quote


def resolve_nq_anchor(contract, close_day, close_at):
    """Prefer the closing minute, then the nearest completed bar in the last five minutes."""
    try:
        day = _day(close_day)
        close = datetime.combine(day, sessions.us_regular_close_time(day), NY)
        anchor = _stamp(close_at)
    except (ValueError, TypeError, OverflowError) as error:
        raise FeedError("invalid_anchor") from error
    if not sessions._is_us_trading_day(day) or anchor != close:
        raise FeedError("invalid_anchor")
    if _contract({"symbol": contract}, close) != contract:
        raise FeedError("roll_unresolved")
    try:
        data = _chart(contract, 5)
    except HTTPError as error:
        if error.code == 404:
            raise FeedError("roll_unresolved") from error
        raise
    meta = data.get("meta") if isinstance(data, dict) else None
    if (not isinstance(meta, dict) or meta.get("symbol") != contract or meta.get("instrumentType") != "FUTURE"
            or meta.get("currency", "USD") != "USD" or _contract(meta, close) != contract):
        raise FeedError("roll_unresolved")
    if (charts := _curve_charts.get()) is not None:
        charts[contract] = data
    return _anchor_minute(data, close)


def _anchor_minute(data, close):
    for stamp, price, volume in _bars(data, "invalid_anchor"):
        if stamp < close - 5 * MINUTE:
            break
        if stamp.second or stamp.microsecond or stamp > close - MINUTE:
            continue
        if not _empty_bar(price, volume, future=True, error="invalid_anchor"):
            return price
    raise FeedError("invalid_anchor")


def map_nq_to_qqq(qqq_close, nq_price, nq_anchor):
    if not all(map(_positive, (qqq_close, nq_price, nq_anchor))):
        raise FeedError("invalid_anchor")
    price = qqq_close * (nq_price / nq_anchor)
    if not _positive(price):
        raise FeedError("invalid_anchor")
    return price


def _curve_minutes(data, start, end, future):
    """Skip individual bad historical rows without changing the strict live quote checks."""
    if not data or data["meta"].get("dataGranularity") != "1m":
        return
    rows = data["indicators"]["quote"][0]
    series = data["timestamp"], rows["close"], rows["volume"]
    if not all(isinstance(values, list) and len(values) == len(series[0]) for values in series):
        return
    for stamp, price, volume in zip(*series):
        if (_positive(stamp) and start <= stamp <= end and stamp % 60 == 0 and _positive(price)
                and _finite(volume) and volume >= 0 and (not future or volume > 0)):
            yield int(stamp), price


def _sample_curve(minutes):
    """Use five-minute buckets, retaining both sides of phase changes and the last tick."""
    points = []
    last = None
    for stamp in sorted(minutes):
        point = minutes[stamp]
        if last and point[2] != last[2] and last != points[-1]:
            points.append(last)
        if not last or stamp // 300 != last[0] // 300 or point[2] != last[2]:
            points.append(point)
        last = point
    if last and last != points[-1]:
        points.append(last)
    # Four-field tuples cost up to ~43 bytes in snapshot.js. Keep local extrema
    # and all session edges when a long day would exceed the 3 KB budget.
    if len(points) <= 64:
        return points
    keep = {0, len(points) - 1}
    for i in range(1, len(points)):
        if points[i][2] != points[i - 1][2]:
            keep.update((i - 1, i))
    for i in range(28):
        bucket = range(i * len(points) // 28, (i + 1) * len(points) // 28)
        keep.add(min(bucket, key=lambda j: points[j][1]))
        keep.add(max(bucket, key=lambda j: points[j][1]))
    return [points[i] for i in sorted(keep)]


def _intraday_curve(charts, result, now, close_day, prices):
    if not charts or result["us_phase"] == "closed":
        return None
    eastern = now.astimezone(NY)
    day = eastern.date() + timedelta(days=eastern.hour >= 20)
    start = int(datetime.combine(day - timedelta(days=1), time(20), NY).timestamp())
    pre = int(datetime.combine(day, time(4), NY).timestamp())
    regular = int(datetime.combine(day, time(9, 30), NY).timestamp())
    after = int(datetime.combine(day, sessions.us_regular_close_time(day), NY).timestamp())
    end = now.timestamp() - 60
    # After the confirmation grace period the gate has already rolled to today's close.
    rolled = close_day == day
    anchor = prices[-2] if rolled else result["qqq_close"]
    if not _positive(anchor) or round(anchor, 2) <= 0:
        return None
    minutes = {}
    nq, qqq = result["nq"], result["qqq"]
    if nq:
        try:
            nq_anchor = nq["anchor_price"]
            if rolled:
                prior = sessions.expected_close(datetime.combine(day, time(), NY))
                prior_close = datetime.combine(prior, sessions.us_regular_close_time(prior), NY)
                nq_anchor = _anchor_minute(charts[nq["contract"]], prior_close)
            for stamp, value in _curve_minutes(charts.get("NQ=F"), start, min(pre - 60, end), True):
                price = round(map_nq_to_qqq(anchor, value, nq_anchor), 2)
                if price > 0:
                    minutes[stamp] = [stamp, price, "overnight", "nq"]
        except (FeedError, KeyError, IndexError, TypeError):
            pass
    try:
        for stamp, value in _curve_minutes(charts.get("QQQ"), pre, end, False):
            phase = "premarket" if stamp < regular else "regular" if stamp < after else "afterhours"
            if (price := round(value, 2)) > 0:
                minutes[stamp] = [stamp, price, phase, "qqq"]
    except (KeyError, IndexError, TypeError):
        pass
    if qqq and "QQQ" in charts:
        phase = result["us_phase"]
        stamp = int(_stamp(qqq["quote_at"]).timestamp())
        # A metadata observation can have a bookkeeping minute in the previous phase.
        if qqq["quote_source"] == "overnight_meta":
            stamp = max(stamp, dict(overnight=start, premarket=pre, afterhours=after)[phase])
        if (price := round(qqq["price"], 2)) > 0:
            minutes[stamp] = [stamp, price, phase, "qqq"]
    if not minutes:
        return None
    points = _sample_curve(minutes)
    return dict(anchor=round(anchor, 2), session_day=day.isoformat(),
                phases=list(dict.fromkeys(p[2] for p in points)), points=points)


def _state(row):
    if row["start"]:
        return "repair" if row["repair"] else "trend"
    return "hold_only" if row["keep"] else "off"


def evaluate_implied_state(prices, peak, target):
    if (len(prices) < 200 or not all(map(_positive, prices)) or not _positive(target)
            or not _positive(peak) or peak < max(prices)):
        raise ValueError("Invalid prefix or price")
    row = lei.scenario(prices, peak, k=1, target=target, vol_threshold=30.0)
    return dict(vol20=row["vol"], keep=row["keep"], start=row["start"],
                repair=row["repair"], state=_state(row))


def _corridor(prices, peak):
    """Partition integer cents at every switch. Ask LEI to classify both sides."""
    def at(cent):
        return evaluate_implied_state(prices, peak, cent / 100)

    # The variance minimum occurs at the mean of the 19 retained log returns.
    center = max(1, math.floor(100 * prices[-1] * (prices[-1] / prices[-20]) ** (1 / 19)))
    calm = next((c for c in (center, center + 1) if at(c)["vol20"] < 30), None)
    if calm is None:
        return [dict(state="off", lo=None, hi=None)]

    def last_calm(outside):
        inside = calm
        while abs(outside - inside) > 1:
            mid = (outside + inside) // 2
            if at(mid)["vol20"] < 30:
                inside = mid
            else:
                outside = mid
        return inside

    bounds = {1, last_calm(0), last_calm(calm * 2 + 1) + 1}
    for edge in (lei.root(prices, 1, 200, .98), lei.root(prices, 1, 200, 1.02),
                 lei.root(prices, 1, 20, 1), prices[-20], peak * .9):
        cent = math.floor(edge * 100)
        bounds.update(c for c in (cent, cent + 1, cent + 2) if c > 0)
    result = []
    for cent in sorted(bounds):
        state = at(cent)["state"]
        if result and result[-1]["state"] == state:
            continue
        if result:
            result[-1]["hi"] = (cent - 1) / 100
        result.append(dict(state=state, lo=cent / 100 if result else None, hi=None))
    return result


def _observe(symbol, now, session, prices, peak, close_at, weekly_vol):
    row = validate_quote(fetch_intraday_quote(symbol, now), now, session)
    if row["symbol"] != symbol:
        raise FeedError("unavailable")
    price = row["price"]
    anchor = spot = prices[-1]
    if symbol == "NQ=F":
        anchor = resolve_nq_anchor(row["contract"], close_at.date(), close_at)
        spot = map_nq_to_qqq(prices[-1], price, anchor)
    else:
        spot = price
    implied = evaluate_implied_state(prices, peak, spot)
    implied.pop("state")
    return {**implied, "symbol": symbol, "contract": row["contract"], "quote_at": row["quote_at"],
            "delayed": bool(row.get("delayed", False)), "quote_source": row.get("quote_source", "1m_bar"),
            "price": price, "anchor_at": close_at.isoformat(), "anchor_price": anchor,
            "return": price / anchor - 1, "implied_spot": spot, "weekly_vol": weekly_vol}


def reconcile_sources(nq, qqq, now):
    """Only compare synchronized live minutes. Delayed NQ is observation-only."""
    result = dict(status="unavailable", spread_pp=None, valid_until=None, implied_state=None, gap_warning=None)
    sources = [s for s in (nq, qqq) if s is not None]
    if not sources:
        return result
    if any(not isinstance(s, dict) or s.get("symbol") != symbol
           for s, symbol in ((nq, "NQ=F"), (qqq, "QQQ")) if s is not None):
        return result
    try:
        nq_stamp = _stamp(nq.get("quote_at")) if nq else None
        qqq_stamp = _stamp(qqq.get("quote_at")) if qqq else None
    except (TypeError, ValueError):
        return result
    stamps = [stamp for stamp in (nq_stamp, qqq_stamp) if stamp is not None]
    if (now - max(stamps) < MINUTE
            or (qqq and (now - qqq_stamp >= _qqq_max_age(qqq) or qqq.get("delayed") is True))
            or (nq and now - nq_stamp >= MAX_NQ_DELAYED_AGE)):
        return dict(result, status="stale")
    nq_delayed = bool(nq and now - nq_stamp >= MAX_AGE)
    if nq and qqq and not nq_delayed and abs(nq_stamp - qqq_stamp) > MINUTE:
        return dict(result, status="stale")
    if any(stamp.second or stamp.microsecond for stamp in stamps):
        return result
    session = _session_at(now)
    try:
        for source, stamp in zip(sources, stamps):
            _check_instrument(source["symbol"], source.get("contract"), stamp, now, session,
                              source.get("quote_source", "1m_bar"))
    except FeedError as error:
        return dict(result, status=error.status)
    day = sessions.expected_close(now)
    close = datetime.combine(day, sessions.us_regular_close_time(day), NY)
    try:
        anchors_ok = all(_stamp(s.get("anchor_at")) == close and _positive(s.get("anchor_price")) for s in sources)
    except (TypeError, ValueError):
        anchors_ok = False
    if not anchors_ok:
        return dict(result, status="invalid_anchor")
    if any(not _finite(s.get("return")) or not _positive(s.get("implied_spot")) or not _positive(s.get("price"))
           or not _finite(s.get("vol20")) or s["vol20"] < 0
           or not all(type(s.get(k)) is bool for k in ("start", "keep", "repair")) for s in sources):
        return result
    if any((s["start"] and not s["keep"]) or (s["keep"] and s["vol20"] >= 30) for s in sources):
        return dict(result, status="state_conflict")
    weekly = next((s["weekly_vol"] for s in sources if _finite(s.get("weekly_vol"))), None)
    if _finite(weekly):
        result["gap_warning"] = weekly >= 27 and any(s["return"] <= -.01 + 1e-15 for s in sources)
    deadlines = []
    if nq:
        deadlines.append(nq_stamp + (MAX_NQ_DELAYED_AGE if nq_delayed else MAX_AGE))
    if qqq:
        deadlines.append(qqq_stamp + _qqq_max_age(qqq))
    result["valid_until"] = min(deadlines).isoformat()
    if nq_delayed:
        return dict(result, status="delayed_nq")
    if len(sources) < 2:
        return dict(result, status="single_source")
    spread = abs(nq["return"] - qqq["return"]) * 100
    result["spread_pp"] = spread
    if spread > .30 + 1e-12:
        return dict(result, status="price_conflict")
    if nq["keep"] != qqq["keep"] or nq["start"] != qqq["start"] or _state(nq) != _state(qqq):
        return dict(result, status="state_conflict")
    if qqq.get("quote_source") == "overnight_meta":
        return dict(result, status="reference_only")
    return dict(result, status="ready", implied_state=_state(qqq))


def dual_anchor_shadow(base_cap, previous, median, count, *, weight=1.0, threshold=.12):
    if (not all(map(_finite, (base_cap, previous, median, weight, threshold)))
            or not 0 <= base_cap <= .75 or type(count) is not int or not 20 <= count <= 60
            or weight != 1 or threshold != .12 or min(previous, median) <= -1):
        raise ValueError("Invalid shadow inputs")
    relative = round(3 * max(0., previous - (median + .03)), 12)
    absolute = weight * max(0., previous - threshold)
    if not _finite(relative):
        raise ValueError("Invalid discount")
    official = max(0., round(base_cap - relative, 12))
    return dict(base_cap=base_cap, relative_discount=relative, absolute_discount=absolute,
                shadow_cap=min(official, max(0., base_cap - max(relative, absolute))),
                weight=weight, threshold=threshold)


def _terms(annual_rate, days, fee):
    if (not all(map(_finite, (annual_rate, days, fee))) or annual_rate < 0
            or days < 0 or not 0 <= fee < 1):
        raise ValueError("Invalid financing terms")
    return 1 + Decimal(str(annual_rate)) * Decimal(str(days)) / 360


def _multipliers(core_premium, financed_premium, index_return, premium_change, fx_return):
    if (not all(map(_finite, (core_premium, financed_premium, index_return, premium_change, fx_return)))
            or min(index_return, fx_return, core_premium, financed_premium) <= -1
            or min(core_premium, financed_premium) + premium_change <= -1):
        raise ValueError("Invalid scenario")
    change = (1 + index_return) * (1 + fx_return)
    return tuple(change * (1 + p + premium_change) / (1 + p) for p in (core_premium, financed_premium))


def collateral_stress(loan_ratio, core_premium, financed_premium, index_return, premium_change,
                      fx_return, annual_rate, days, fee):
    if not _positive(loan_ratio):
        raise ValueError("Positive financing ratio required")
    i = float(_terms(annual_rate, days, fee))
    core, financed = _multipliers(core_premium, financed_premium, index_return, premium_change, fx_return)
    ratio = (core / loan_ratio + (1 - fee) * financed) / i
    if not _positive(ratio):
        raise ValueError("Invalid collateral ratio")
    return ratio


def collateral_cap(required_ratio, core_multiplier, financed_multiplier, annual_rate, days, fee):
    if not all(map(_positive, (required_ratio, core_multiplier, financed_multiplier))):
        raise ValueError("Invalid coverage inputs")
    i = _terms(annual_rate, days, fee)
    denominator = Decimal(str(required_ratio)) * i - (1 - Decimal(str(fee))) * Decimal(str(financed_multiplier))
    if denominator <= 0:
        return None  # No finite upper bound under this scenario.
    cap = Decimal(str(core_multiplier)) / denominator
    return float(cap.quantize(Decimal(".0001"), rounding=ROUND_FLOOR))


def _stress(core, premium, cap):
    terms = (.028, 60, .0005)
    stress = dict(core_symbol=CORE_ETF, annual_rate=terms[0], days=terms[1], fee=terms[2])
    for name, change, shrink in (("flat", 0, 0), ("down", -.15, 0), ("severe", -.15, -.10)):
        inputs = (core, premium, change, shrink, 0)
        multipliers = _multipliers(*inputs)
        stress[name] = dict(maintenance=collateral_stress(cap, *inputs, *terms) if cap else None,
                            max_cap_200=collateral_cap(2, *multipliers, *terms),
                            max_cap_240=collateral_cap(2.4, *multipliers, *terms))
    return stress


def _intraday_reference(code, base, local, reference, previous, premiums):
    """Use only validated prior-close inputs. Never synthesize an opening allowance."""
    if not _positive(base) or base > .75:
        return None
    candidates = []
    if previous:
        try:
            prior = previous["funds"][code]
            checked = _stamp(previous["checked_at"]).astimezone(CN)
            if (checked.date() == local.date() and checked <= local
                    and prior.get("status") in ("ready", "reference_only", "suspended")
                    and (prior["status"] != "ready" or checked.time() < time(9, 30))
                    and prior.get("execution_date") == local.date().isoformat()
                    and prior.get("reference_date") == reference
                    and _positive(prior.get("base_cap")) and prior["base_cap"] <= .75):
                candidates.append((prior["previous"], prior["median60"], prior["count"]))
        except (KeyError, ValueError, TypeError, AttributeError, OverflowError):
            pass
    for readings in premiums:
        if not isinstance(readings, dict) or not isinstance(readings.get("funds"), dict):
            continue
        row = readings["funds"].get(code)
        if isinstance(row, dict) and row.get("state") == "ready" and row.get("date") == reference:
            candidates.append((row.get("previous"), row.get("median"), row.get("count")))
    for p, med, count in candidates:
        try:
            return p, med, count, dual_anchor_shadow(base, p, med, count)
        except (ValueError, OverflowError):
            continue
    return None


def cn_live_window(now):
    local = now.astimezone(CN)
    return mainland_session(local.date()) is True and time(9, 30) <= local.time() < time(15)


def _cn_quote_time(row, local):
    try:
        stamp = _stamp(row.get("quote_at")).astimezone(CN)
    except (TypeError, ValueError, OverflowError):
        return None
    if (stamp.date() == local.date() and time(9, 30) <= stamp.time() <= time(15, 5)
            and -MAX_AGE <= local - stamp < MAX_CN_LIVE_AGE):
        return stamp
    return None


def valid_cn_quote(row, local):
    if not isinstance(row, dict) or type(row.get("suspended")) is not bool:
        return False
    price, volume = row.get("price"), row.get("volume")
    return (_cn_quote_time(row, local) is not None
            and _finite(price) and price >= 0 and _finite(volume) and volume >= 0
            and (row["suspended"] or (price > 0 and volume > 0)))


def fetch_cn_etf_live_status(codes, now, *, timeout=3):
    """Read the four mainland quotes in one request. Ignore bad rows independently."""
    if not cn_live_window(now):
        return {}
    local = now.astimezone(CN)
    symbols = {code: ("sh" if SECIDS[code].startswith("1.") else "sz") + code
               for code in reversed(SECIDS) if code in codes}
    if not symbols:
        return {}
    request = Request("https://qt.gtimg.cn/q=" + ",".join(symbols.values()),
                      headers={"User-Agent": "Mozilla/5.0", "Referer": "https://gu.qq.com/"})
    try:
        with urlopen(request, timeout=timeout) as response:
            text = response.read(65536).decode("gbk")
    except Exception:
        return {}
    quotes = {}
    for line in text.replace(";", "\n").splitlines():
        fields = line.strip().rstrip('"').split("~")
        if len(fields) <= 30 or fields[2] not in symbols or not re.fullmatch(r"[0-9]{14}", fields[30]):
            continue
        code = fields[2]
        if not fields[0].startswith('v_' + symbols[code] + '="'):
            continue
        try:
            price, opening, volume = (float(fields[i]) for i in (3, 5, 6))
            stamp = datetime.strptime(fields[30], "%Y%m%d%H%M%S").replace(tzinfo=CN)
        except (ValueError, OverflowError):
            continue
        row = dict(suspended=opening == 0 or volume == 0, price=price, volume=volume, quote_at=stamp.isoformat())
        if _finite(opening) and opening >= 0 and valid_cn_quote(row, local):
            if len(fields) > 81 and price > 0:
                iopv = _parse_positive(fields[78])
                raw_prem_pct = _parse_finite(fields[77])
                if iopv is not None:
                    premium = price / iopv - 1.
                    if _finite(premium) and (raw_prem_pct is None or abs(premium * 100 - raw_prem_pct) <= .5):
                        row.update(iopv=iopv, exchange_premium=premium)
            quotes[code] = row
    return quotes


def _recent_close(closes, day):
    for offset in range(11):
        key = (day - timedelta(days=offset)).isoformat()
        if _positive(closes.get(key)):
            return key, closes[key]
    return None, None


def fetch_live_usdcny(base_days, now, *, timeout=3):
    """Resolve all NAV dates from one FX chart. Missing pairs imply a flat FX assumption."""
    url = "https://query1.finance.yahoo.com/v8/finance/chart/CNY%3DX?range=1mo&interval=1d"
    try:
        with urlopen(Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=timeout) as response:
            chart = json.loads(response.read(512_000))["chart"]
        if chart.get("error"):
            return None
        data = chart["result"][0]
        meta = data["meta"]
        live, stamp = meta["regularMarketPrice"], meta["regularMarketTime"]
        if (not _positive(live) or not _positive(stamp)
                or not timedelta() <= now - datetime.fromtimestamp(stamp, timezone.utc) <= timedelta(days=4)):
            return None
        tz = ZoneInfo(meta.get("exchangeTimezoneName") or "Europe/London")
        closes = {}
        for ts, price in zip(data["timestamp"], data["indicators"]["quote"][0]["close"]):
            if _positive(ts) and _positive(price):
                closes[datetime.fromtimestamp(ts, tz).date().isoformat()] = price
        factors = {}
        for value in base_days:
            day = _day(value)
            key, base = _recent_close(closes, day)
            if base and .85 <= (factor := live / base) <= 1.15:
                factors[day.isoformat()] = dict(fx_factor=factor, live_fx=live, base_fx=base, base_date=key)
        return factors or None
    except Exception:
        return None


def _nav_day(market, close_day, local):
    try:
        day = _day(market.get("nav_date"))
        if _positive(market.get("nav")) and day <= _day(close_day) and 0 <= (local.date() - day).days <= 14:
            return day
    except (TypeError, ValueError):
        pass
    return None


def has_exchange_iopv(tick):
    return (isinstance(tick, dict) and _positive(tick.get("iopv")) and _positive(tick.get("price"))
            and _finite(tick.get("exchange_premium"))
            and math.isclose(tick["price"] / tick["iopv"] - 1., tick["exchange_premium"], abs_tol=1e-12))


def _estimate_nav(market, close, history, local, live_qqq_spot, live_fx):
    day = _nav_day(market, close.get("date"), local)
    if not day:
        return None
    _, base = _recent_close(history, day)
    spot = live_qqq_spot if live_qqq_spot is not None else close.get("price")
    if not base or not _positive(spot) or not .5 <= (us_factor := spot / base) <= 2:
        return None
    pair = live_fx.get(day.isoformat()) if isinstance(live_fx, dict) else None
    factor = pair.get("fx_factor") if isinstance(pair, dict) else None
    included = _finite(factor) and .85 <= factor <= 1.15
    fx_factor = factor if included else 1.
    est_nav = market["nav"] * us_factor * fx_factor
    if not _positive(est_nav):
        return None
    return dict(est_nav=est_nav, nav=market["nav"], nav_date=day.isoformat(), us_factor=us_factor,
                fx_factor=fx_factor, fx_included=included, us_live=live_qqq_spot is not None)


def _live_premium(row, market, tick, stamp, close, history, local, live_qqq_spot, live_fx):
    if has_exchange_iopv(tick):
        source = "exchange_iopv"
        prem = tick["exchange_premium"]
        inputs = dict(est_nav=tick["iopv"], nav=None, nav_date=None, us_factor=None,
                      fx_factor=None, fx_included=False, us_live=False)
    else:
        source = "estimated"
        inputs = _estimate_nav(market, close, history, local, live_qqq_spot, live_fx)
        if not inputs:
            return None
        prem = tick["price"] / inputs["est_nav"] - 1.
    delta = (prem - row["previous"]) * 100
    if not _finite(prem) or prem <= -.9 or not _finite(delta):
        return None
    shadow = dual_anchor_shadow(row["base_cap"], prem, row["median60"], row["count"])
    cap = max(0., round(row["base_cap"] - shadow["relative_discount"], 12))
    return dict(**inputs, value=prem, source=source, iopv=inputs["est_nav"], delta_pp=delta,
                price=tick["price"], official_cap=cap, intraday_break=time(11, 30) <= local.time() < time(13),
                quote_at=stamp.isoformat(), shadow_cap=shadow["shadow_cap"], stress=None,
                relative_discount=shadow["relative_discount"], absolute_discount=shadow["absolute_discount"])


def _funds(snapshot, plan, previous_gate, local, previous_premiums=None, live_cn=None,
           live_qqq_spot=None, live_fx=None, *, confirmed=True, require_live_cn=False):
    day = local.date()
    trading = mainland_session(day)
    before = local.time() < time(9, 30)
    closed = trading is not True or local.time() >= time(15)
    q = (snapshot.get("readings") or {}).get("QQQ") or {}
    history = {}
    if confirmed and not before and not closed and isinstance(q.get("history"), list):
        history = {item["date"]: item["price"] for item in q["history"] if isinstance(item, dict)
                   and isinstance(item.get("date"), str) and _positive(item.get("price"))}
    _, sessions_before = session_window(datetime.combine(day, time(), CN))
    reference = sessions_before[-1].isoformat() if sessions_before else None
    previous = previous_gate if isinstance(previous_gate, dict) else {}
    inherit = (previous.get("version") == 1 and previous.get("role") == "observe_only"
               and previous.get("signal_date") == plan.get("date"))
    # The basic ETF feed only has price and time. Read explicit halts from the existing board.
    system = snapshot.get("qqqm_system")
    board = system.get("cn_etfs") if isinstance(system, dict) and not system.get("stale") else None
    items = board.get("items") if isinstance(board, dict) else None
    halt_day = reference if before else day.isoformat()
    halted = {item["code"] for item in items if isinstance(item, dict) and isinstance(item.get("code"), str)
              and item.get("quote_day") == halt_day
              and (item.get("suspended") is True or item.get("status") == "suspended")} if isinstance(items, list) else set()
    funds = {}
    for code in SECIDS:
        row = funds[code] = dict(status="market_closed" if closed else "waiting",
                                 execution_date=None, reference_date=None, quote_at=None,
                                 previous=None, median60=None, count=0, base_cap=None,
                                 relative_discount=None, absolute_discount=None, shadow_cap=None,
                                 weight=1., threshold=.12, stress=None, live_premium=None)
        if closed or not reference:
            continue
        entry = (plan.get("etfs") or {}).get(code) or {}
        base = entry.get("base_cap")
        market = (snapshot.get("etfs") or {}).get("funds", {}).get(code) or {}
        suspended = (code in halted or market.get("suspended") is True or market.get("status") in ("suspended", "halted")
                     or (not before and _finite(market.get("volume")) and market["volume"] == 0))
        live = live_cn.get(code) if isinstance(live_cn, dict) else None
        tick = {} if require_live_cn else market
        if not before and valid_cn_quote(live, local):
            tick = live
            suspended = live["suspended"]
            row["quote_at"] = live["quote_at"]
        if suspended:
            row["status"] = "suspended"
        try:
            if before:
                premium = entry.get("premium") or {}
                if (entry.get("status") not in ("ready", "blocked_premium") or premium.get("state") != "ready"
                        or premium.get("execution_date") != day.isoformat() or premium.get("date") != reference):
                    continue
                p, med, count = premium["previous"], premium["median"], premium["count"]
                shadow = dual_anchor_shadow(base, p, med, count)
                official = entry.get("cap")
                if (not _finite(official) or not 0 <= official <= base
                        or official != max(0, round(base - shadow["relative_discount"], 12))):
                    continue
            else:
                retained = _intraday_reference(code, base, local, reference, previous if inherit else None,
                                               (snapshot.get("premiums"), previous_premiums))
                if retained is None:
                    continue
                p, med, count, shadow = retained
            row.update(shadow, status="suspended" if suspended else "ready" if before else "reference_only",
                       previous=p, median60=med, count=count, execution_date=day.isoformat(),
                       reference_date=reference)
            if row["status"] == "reference_only" and not tick.get("quote_error") and _positive(tick.get("price")):
                stamp = _cn_quote_time(tick, local)
                if stamp and timedelta() <= local - stamp < MAX_AGE:
                    row["quote_at"] = stamp.isoformat()
                if stamp and confirmed:
                    row["live_premium"] = _live_premium(row, market, tick, stamp, q.get("close") or {}, history, local,
                                                        live_qqq_spot, live_fx)
                    if row["live_premium"]:
                        row["quote_at"] = stamp.isoformat()
        except (ValueError, TypeError, KeyError, OverflowError):
            continue

    core = funds[CORE_ETF]["previous"]
    if core is not None:
        live_core = (funds[CORE_ETF]["live_premium"] or {}).get("value", core)
        for row in funds.values():
            if row["previous"] is not None:
                try:
                    row["stress"] = _stress(core, row["previous"], row["shadow_cap"])
                    live = row["live_premium"]
                    if live:
                        live["stress"] = _stress(live_core, live["value"], live["official_cap"])
                except (ValueError, ArithmeticError):
                    pass
    return funds


def macro_thermometer(snapshot):
    vol = snapshot.get("vol_stress") or {}
    day = snapshot["readings"]["QQQ"]["close"]["date"]
    series = vol.get("series") or {}
    result = {}
    for key in ("vix", "vix3m", "vvix"):
        row = series.get(key) or {}
        result[key] = (row["value"] if not vol.get("error") and vol.get("state") != "stale"
                       and row.get("date") == day and _positive(row.get("value")) else None)
    result["ratio"] = vol["ratio"] if result["vix"] and result["vix3m"] and _positive(vol.get("ratio")) else None
    panel = (snapshot.get("lei_radar") or {}).get("macro_panel") or {}
    ten = (panel.get("cards") or {}).get("US10Y") or {}
    fresh = ten.get("date") == day and _finite(ten.get("value"))
    result["us10y"] = ten["value"] if fresh else None
    result["change20"] = ten["change20"] if fresh and _finite(ten.get("change20")) else None
    return result


def unavailable(signal_date, now):
    return dict(version=1, role="observe_only", signal_date=signal_date, checked_at=now.isoformat(),
                valid_until=None, session="unknown", us_phase=_us_market_phase(now),
                status="unavailable", reason="unavailable",
                qqq_close=None, nq=None, qqq=None, spread_pp=None, implied_state=None, gap_warning=None,
                funds={}, corridor=[], deduction_t10=None, macro_thermometer={})


def _confirmed(snapshot, q, plan, now):
    node = snapshot["lei_radar"]
    radar = node["radar"]["QQQ"]
    today = radar["today"]
    prices = radar["history"]
    peak = today["peak"]
    day = sessions.expected_close(now)
    weekly = q["weekly"][-1]
    if (snapshot.get("error") or _stamp(snapshot["valid_until"]) <= now
            or plan.get("version") != "V3.2" or not plan.get("date") or plan["date"] != weekly["date"]
            or _day(plan["date"]) > day or not _finite(weekly["volatility"])
            or radar.get("status") != "ready" or radar.get("symbol") != "QQQ"
            or radar.get("vol_threshold") != 30 or (node.get("audit") or {}).get("ok") is not True
            or not day.isoformat() == node["as_of"] == today["date"] == q["close"]["date"]
            or len(prices) < 200 or not all(map(_positive, prices)) or not _positive(peak) or peak < max(prices)
            or prices[-1] != today["price"] or round(prices[-1], 2) != q["close"]["price"]):
        raise ValueError("Unconfirmed QQQ close")
    return day, prices, peak, weekly["volatility"]


def build_execution_gate(snapshot, previous_gate, now, *, force=False, previous_premiums=None, live_cn=None,
                         executor=None, require_live_cn=False):
    """No cache for quotes. Only dated pre-open premium inputs can survive a refresh."""
    q = (snapshot.get("readings") or {}).get("QQQ") or {}
    plan = q.get("financing_plan") or {}
    signal = (q.get("weekly") or [{}])[-1].get("date") or plan.get("date") or (q.get("close") or {}).get("date")
    result = unavailable(signal, now)
    local = now.astimezone(CN)
    try:
        day, prices, peak, vol = _confirmed(snapshot, q, plan, now)
    except (KeyError, TypeError, ValueError, IndexError, AttributeError, OverflowError):
        if signal and signal == plan.get("date") and plan.get("version") == "V3.2":
            result["funds"] = _funds(snapshot, plan, previous_gate, local, previous_premiums, confirmed=False)
        return dict(result, status="core_stale", reason="core_stale")
    session = resolve_gate_session(now, day, local.date())
    result.update(session=session, qqq_close=prices[-1],
                  corridor=_corridor(prices, peak), deduction_t10=lei.scenario(prices, peak, 10, prices[-1])["lower"],
                  macro_thermometer=macro_thermometer(snapshot))
    active = session not in ("market_closed", "unknown")
    close = datetime.combine(day, sessions.us_regular_close_time(day), NY)
    sources, errors = {}, []
    markets = (snapshot.get("etfs") or {}).get("funds") or {}
    intraday = cn_live_window(local)
    charts = {}

    def observe(symbol):
        token = _curve_charts.set(charts)
        try:
            return _observe(symbol, now, session, prices, peak, close, vol)
        finally:
            _curve_charts.reset(token)

    with (nullcontext(executor) if executor is not None else ThreadPoolExecutor(max_workers=4)) as pool:
        if intraday and live_cn is None:
            live_cn = pool.submit(fetch_cn_etf_live_status, tuple(SECIDS), now)
        jobs = {symbol: pool.submit(observe, symbol) for symbol in _instruments_open(now)} if active else {}
        if isinstance(live_cn, Future):
            live_cn = live_cn.result()
        days = set()
        if intraday:
            for code in SECIDS:
                tick = (live_cn or {}).get(code)
                if valid_cn_quote(tick, local):
                    if tick["suspended"] or has_exchange_iopv(tick):
                        continue
                elif require_live_cn:
                    continue
                if nav_day := _nav_day(markets.get(code) or {}, day, local):
                    days.add(nav_day)
        fx_job = pool.submit(fetch_live_usdcny, days, now, timeout=2) if days else None
        for symbol, job in jobs.items():
            try:
                sources[symbol] = job.result()
            except FeedError as error:
                errors.append(error.status)
            except Exception:
                errors.append("unavailable")
        live_fx = fx_job.result() if fx_job else None
    if not active:
        result.update(status="market_closed" if session == "market_closed" else "unavailable", reason=session)
    else:
        nq, qqq = sources.get("NQ=F"), sources.get("QQQ")
        result.update(reconcile_sources(nq, qqq, now))
        for source in sources.values():
            source.pop("weekly_vol", None)
        result.update(nq=nq, qqq=qqq)
        for error in ("roll_unresolved", "invalid_anchor", "stale"):
            if error in errors:
                result.update(status=error, implied_state=None)
                break
        result["reason"] = result["status"]
    # Both observations have already passed their instrument-specific freshness checks.
    spot = (result["qqq"] or result["nq"] or {}).get("implied_spot")
    result["funds"] = _funds(snapshot, plan, previous_gate, local, previous_premiums, live_cn, spot, live_fx,
                             require_live_cn=require_live_cn)
    # Display only. All decisions, expiries and fund calculations are already final.
    try:
        curve = _intraday_curve(charts, result, now, day, prices)
        if curve and len(json.dumps({"intraday_curve": curve}, allow_nan=False)) < 3000:
            result["intraday_curve"] = curve
    except Exception:
        pass
    json.dumps(result, allow_nan=False)
    return result
