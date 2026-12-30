"""Fetch dated FRED observations and evaluate the V3.2 opening lights."""
from __future__ import annotations

from bisect import bisect_right
from concurrent.futures import ThreadPoolExecutor
import csv
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
from http.client import HTTPException
import json
from math import isfinite
import os
from pathlib import Path
import re
import ssl
import sys
import time
from urllib.error import HTTPError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen


FRED_CSV = "https://fred.stlouisfed.org/graph/fredgraph.csv?id="
FRED_API_OBS = "https://api.stlouisfed.org/fred/series/observations"
STALE_DAYS = 14
_SSL_CTX = ssl.create_default_context()
_SSL_CTX.options |= getattr(ssl, "OP_IGNORE_UNEXPECTED_EOF", 0x80)
_USER_AGENT = "WealthGuideV2/1.0"
_API_KEY_PARAM_RE = re.compile(r"(api_key=)[^&\s'\"]+", re.IGNORECASE)


def _redact_secret(text: str, secret: str = "") -> str:
    redacted = _API_KEY_PARAM_RE.sub(r"\1***", str(text))
    if secret:
        redacted = redacted.replace(secret, "***")
        encoded = quote(secret, safe="")
        if encoded != secret:
            redacted = redacted.replace(encoded, "***")
    return redacted


@dataclass(frozen=True)
class FredSpec:
    lag: int
    lookback: int
    threshold: Decimal


SPECS = {
    "BAA10Y": FredSpec(1, 20, Decimal("0.25")),
    "NFCI": FredSpec(7, 8, Decimal("0.12")),
}


@dataclass(frozen=True)
class FredSeries:
    days: tuple[date, ...]
    values: tuple[Decimal, ...]


@dataclass(frozen=True)
class FredFeed:
    series: FredSeries | None
    fetched: bool
    error: str | None = None


def parse_fred(data, symbol):
    """Keep only valid observations; the lookback counts observations, not dates."""
    rows = csv.reader(data.decode("utf-8-sig").splitlines(), strict=True)
    if next(rows, None) not in (["observation_date", symbol], ["DATE", symbol]):
        raise ValueError(f"Unexpected {symbol} CSV header")
    observed = {}
    try:
        for row in rows:
            if not row:
                continue
            raw_day, raw_value = row
            day = date.fromisoformat(raw_day)
            if raw_value.strip() in ("", "."):
                continue
            value = Decimal(raw_value)
            if not value.is_finite() or not isfinite(float(value)) or day in observed:
                raise ValueError(f"Invalid or repeated {symbol} observation")
            observed[day] = value
    except (csv.Error, InvalidOperation) as error:
        raise ValueError(f"Invalid {symbol} CSV") from error
    if not observed:
        raise ValueError(f"No valid {symbol} observations")
    days = tuple(sorted(observed))
    return FredSeries(days, tuple(observed[day] for day in days))


def _fetch_fred_via_api(symbol: str, api_key: str, timeout: int = 20) -> bytes:
    limit = 16_000_000
    params = urlencode({
        "series_id": symbol,
        "api_key": api_key,
        "file_type": "json",
        "sort_order": "asc",
    })
    url = f"{FRED_API_OBS}?{params}"
    req = Request(url, headers={"User-Agent": _USER_AGENT, "Accept": "application/json"})
    raw = None
    last_err = None
    for attempt in range(2):
        if attempt > 0:
            time.sleep(0.8 * attempt)
        try:
            with urlopen(req, timeout=timeout, context=_SSL_CTX) as response:
                raw = response.read(limit + 1)
            break
        except HTTPError as error:
            last_err = error
            if error.code in (400, 401, 403, 404):
                break
        except (OSError, HTTPException) as error:
            last_err = error
    if raw is None:
        raise OSError(_redact_secret(str(last_err), api_key)) from None
    if len(raw) > limit:
        raise ValueError(f"{symbol} API response exceeded the expected size")
    payload = json.loads(raw.decode("utf-8-sig"))
    if not isinstance(payload, dict):
        raise ValueError(f"Unexpected {symbol} API payload")
    if payload.get("error_code") is not None or payload.get("error_message"):
        detail = _redact_secret(str(payload.get("error_message") or payload.get("error_code")), api_key)
        raise ValueError(f"FRED API error for {symbol}: {detail}")
    observations = payload.get("observations")
    if not isinstance(observations, list):
        raise ValueError(f"Missing {symbol} observations list")
    lines = [f"observation_date,{symbol}"]
    for row in observations:
        if not isinstance(row, dict):
            raise ValueError(f"Invalid {symbol} observation entry")
        d_s = str(row.get("date") or "").strip()
        v_s = str(row.get("value") or "").strip()
        if d_s:
            lines.append(f"{d_s},{v_s}")
    return ("\n".join(lines) + "\n").encode("utf-8")


def fetch_fred(symbol):
    api_key = (os.environ.get("FRED_API_KEY") or "").strip()
    api_error = None
    if api_key:
        try:
            body = _fetch_fred_via_api(symbol, api_key)
            parse_fred(body, symbol)
            return body
        except (OSError, HTTPException, ValueError, KeyError, TypeError, csv.Error) as error:
            api_error = _redact_secret(str(error), api_key)
            print(f"[FRED] 官方 API 获取 {symbol} 失败，尝试回退公开 CSV: {api_error}", file=sys.stderr)

    limit = 2_000_000
    last_error = None
    headers = {
        "User-Agent": _USER_AGENT,
        "Accept": "text/csv,text/plain,*/*",
    }
    for attempt in range(3):
        try:
            req = Request(FRED_CSV + symbol, headers=headers)
            with urlopen(req, timeout=15, context=_SSL_CTX) as response:
                data = response.read(limit + 1)
            if len(data) > limit:
                raise ValueError(f"{symbol} CSV exceeded the expected size")
            return data
        except HTTPError as error:
            last_error = error
            # Do not retry permanent HTTP errors.
            if error.code in (401, 403, 404):
                break
            time.sleep(0.8 * (attempt + 1))
        except (OSError, HTTPException) as error:
            last_error = error
            if attempt < 2:
                time.sleep(0.8 * (attempt + 1))
    csv_error = _redact_secret(str(last_error), api_key)
    detail = f"CSV: {csv_error}; API: {api_error[:120]}" if api_error else csv_error
    raise OSError(f"Unable to refresh {symbol}: {detail}") from None


def collect_fred(cache_dir: Path, as_of: date):
    """Refresh independent caches, retaining good rows when a request fails."""
    cache_dir.mkdir(parents=True, exist_ok=True, mode=0o700)

    def fetch(symbol):
        path = cache_dir / f"{symbol}.csv"
        cached = None
        try:
            cached = parse_fred(path.read_bytes(), symbol)
        except (OSError, ValueError, csv.Error):
            pass
        try:
            data = fetch_fred(symbol)
            series = parse_fred(data, symbol)
            if len(series.days) <= SPECS[symbol].lookback or series.days[-1] > as_of:
                raise ValueError(f"Incomplete or future-dated {symbol} series (last={series.days[-1]}, as_of={as_of})")
            if cached and (series.days[-1] < cached.days[-1] or series.days[0] > cached.days[0]):
                raise ValueError(f"{symbol} response truncated known history")
            temporary = path.with_suffix(".tmp")
            temporary.write_bytes(data)
            temporary.replace(path)
            return FredFeed(series, True, None)
        except (OSError, HTTPException, ValueError, csv.Error) as error:
            err_msg = _redact_secret(str(error), (os.environ.get("FRED_API_KEY") or "").strip())
            fallback_note = (
                f"回退上次有效观测 {cached.days[-1].isoformat()}={cached.values[-1]}"
                if cached is not None
                else "无本地有效缓存"
            )
            print(f"[FRED] {symbol} 抓取失败（{err_msg}），{fallback_note}", file=sys.stderr)
            return FredFeed(cached, False, err_msg)

    with ThreadPoolExecutor(max_workers=len(SPECS)) as pool:
        return dict(zip(SPECS, pool.map(fetch, SPECS), strict=True))


def series_light(week, spec, feed, as_of):
    cutoff = week - timedelta(days=spec.lag)
    result = {"cutoff": cutoff.isoformat(), "date": None, "value": None,
              "reference_date": None, "reference_value": None, "change": None,
              "threshold": float(spec.threshold), "state": "stale", "reason": "missing"}
    series = feed.series
    if series is not None:
        index = bisect_right(series.days, min(cutoff, as_of) if as_of else cutoff) - 1
        if index >= 0:
            day, value = series.days[index], series.values[index]
            result.update(date=day.isoformat(), value=float(value))
            delayed = (week - day).days > STALE_DAYS
            if as_of is not None:
                newest = bisect_right(series.days, as_of) - 1
                delayed |= newest < 0 or (as_of - series.days[newest]).days > STALE_DAYS
            if delayed:
                result["reason"] = "outdated"
            elif index < spec.lookback:
                result["reason"] = "insufficient_history"
            if index >= spec.lookback:
                past_index = index - spec.lookback
                past = series.values[past_index]
                change = value - past
                result.update(reference_date=series.days[past_index].isoformat(),
                              reference_value=float(past), change=float(change))
                if not delayed:
                    result["state"] = "red" if change >= spec.threshold else "green"
                    result["reason"] = None
    if as_of is not None and not feed.fetched:
        result.update(state="stale", reason="fetch_failed")
        if getattr(feed, "error", None):
            result["error_detail"] = _redact_secret(str(feed.error))[:180]
        if result["date"] is not None:
            result["fallback_from_cache"] = True
    return result


def macro_lights(week, feeds, *, as_of=None):
    """Evaluate the signal-date lags, and the acquisition health for a live decision."""
    readings = {symbol: series_light(week, spec, feeds.get(symbol, FredFeed(None, False)), as_of)
                for symbol, spec in SPECS.items()}
    reds = [symbol for symbol, reading in readings.items() if reading["state"] == "red"]
    state = "stale" if any(r["state"] == "stale" for r in readings.values()) else "red" if reds else "green"
    return {"state": state, "series": readings, "red_sources": reds}
