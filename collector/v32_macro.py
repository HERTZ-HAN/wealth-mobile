"""Fetch dated FRED observations and evaluate the V3.2 opening lights."""

from bisect import bisect_right
from concurrent.futures import ThreadPoolExecutor
import csv
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
from http.client import HTTPException
from math import isfinite
from pathlib import Path
from urllib.request import urlopen


FRED_CSV = "https://fred.stlouisfed.org/graph/fredgraph.csv?id="
STALE_DAYS = 14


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


def fetch_fred(symbol):
    limit = 2_000_000
    last_error = None
    for _ in range(3):
        try:
            with urlopen(FRED_CSV + symbol, timeout=30) as response:
                data = response.read(limit + 1)
            if len(data) > limit:
                raise ValueError(f"{symbol} CSV exceeded the expected size")
            return data
        except (OSError, HTTPException) as error:
            last_error = error
    raise OSError(f"Unable to refresh {symbol}") from last_error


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
                raise ValueError(f"Incomplete or future-dated {symbol} series")
            if cached and (series.days[-1] < cached.days[-1] or series.days[0] > cached.days[0]):
                raise ValueError(f"{symbol} response truncated known history")
            temporary = path.with_suffix(".tmp")
            temporary.write_bytes(data)
            temporary.replace(path)
            return FredFeed(series, True)
        except (OSError, ValueError, csv.Error):
            return FredFeed(cached, False)

    with ThreadPoolExecutor(max_workers=len(SPECS)) as pool:
        return dict(zip(SPECS, pool.map(fetch, SPECS), strict=True))


def series_light(week, spec, feed, as_of):
    cutoff = week - timedelta(days=spec.lag)
    result = {"cutoff": cutoff.isoformat(), "date": None, "value": None,
              "reference_date": None, "reference_value": None, "change": None,
              "threshold": float(spec.threshold), "state": "stale", "reason": "missing"}
    series = feed.series
    if series is not None:
        index = bisect_right(series.days, cutoff) - 1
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
    return result


def macro_lights(week, feeds, *, as_of=None):
    """Evaluate the signal-date lags, and the acquisition health for a live decision."""
    readings = {symbol: series_light(week, spec, feeds.get(symbol, FredFeed(None, False)), as_of)
                for symbol, spec in SPECS.items()}
    reds = [symbol for symbol, reading in readings.items() if reading["state"] == "red"]
    state = "stale" if any(r["state"] == "stale" for r in readings.values()) else "red" if reds else "green"
    return {"state": state, "series": readings, "red_sources": reds}
