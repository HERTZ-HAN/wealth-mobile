"""Refresh public market readings and the local V3.2 financing snapshot."""

from bisect import bisect_right
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import csv
from datetime import date, datetime, time, timedelta, timezone
import fcntl
from http.client import HTTPException
import json
import math
import os
from pathlib import Path
import ssl
import statistics
import subprocess
import sys
import tempfile
import time as time_module
from urllib.parse import quote
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

from guide_sessions import (
    GRACE, closing_tick, confirmed_close_from_meta, expected_close, next_confirmation, us_regular_close_time,
    require_recent_sessions, us_week_lock_day,
)
from v2_etfs import SECIDS, collect_etfs
from v2_financing import DOWNSIDE_SHARE_LIMIT, downside_reading, v32_entry, weekly_plan
import v2_lei_radar as lei
from v2_margin import calendar_start, continuous_replay, margin_reading, ohlcv_fields, rolling_excess, simulate_horizon, v32_replay, volatility20
from v2_semi import collect_semiconductor
from v2_qqqm import collect_qqqm_system
from v2_valuation import fetch_forward_valuation, fetch_valuation, rolling_valuation_ranks
from v32_macro import collect_fred, macro_lights
from v32_premium import collect_premiums

NY = ZoneInfo("America/New_York")
BEIJING = ZoneInfo("Asia/Shanghai")
_SSL_CTX = ssl.create_default_context()
_SSL_CTX.options |= getattr(ssl, "OP_IGNORE_UNEXPECTED_EOF", 0x80)
CBOE_VOL_CSV = {
    "^VIX": "https://cdn.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv",
    "^VIX3M": "https://cdn.cboe.com/api/global/us_indices/daily_prices/VIX3M_History.csv",
    "^VVIX": "https://cdn.cboe.com/api/global/us_indices/daily_prices/VVIX_History.csv",
}
DATA = Path(__file__).resolve().parent / ".cache"
SNAPSHOT = DATA / "snapshot-public.js"
HISTORY_START = date(2012, 1, 1)
QQQ_WARMUP_START = date(2009, 1, 1)
QQQ_FULL_START = date(2010, 9, 9)
QQQ_INCEPTION = date(1999, 3, 10)
ARCHIVED_INDEX = Path(__file__).with_name("ndx_full.json")
HISTORY_SESSIONS = 780
WARMUP_SESSIONS = 201
HORIZON_MONTHS = {"3m": 3, "1y": 12, "3y": 36, "5y": 60, "10y": 120}
# The S&P feed starts after the verified 2007-10-09 peak. QQQ uses the
# complete chart's raw closes so its anchor always shares the provider's split basis.
MARKETS = (("QQQ", 0.30, None), ("^GSPC", 0.25, 1565.1500244140625))
VOL_STRESS_SYMBOLS = (("vix", "^VIX"), ("vix3m", "^VIX3M"), ("vvix", "^VVIX"))
ANNUAL_RATE_SCENARIOS = (.028, .05, .065, .0835)
BASE_TRADE_COST = .0005
PREFIX = "window.wealthGuideV2 = "


def _log_err(message: str):
    stamp = datetime.now(BEIJING).strftime("%Y-%m-%d %H:%M:%S")
    print(f"[{stamp} BJT] {message}", file=sys.stderr)


def fetch_chart(symbol):
    first_day_required = QQQ_INCEPTION if symbol == "QQQ" else date(2010, 1, 1)
    start = int(datetime.combine(first_day_required, time.min, timezone.utc).timestamp())
    end = int(datetime.now(timezone.utc).timestamp())
    windows = (f"period1={start}&period2={end}", "range=max") if symbol == "QQQ" else (
        f"period1={start}&period2={end}", "range=20y", "range=15y",
    )
    for attempt in range(2):
        if attempt > 0:
            time_module.sleep(0.8 * attempt)
        for window in windows:
            for host in ("query1.finance.yahoo.com", "query2.finance.yahoo.com"):
                request = Request(
                    f"https://{host}/v8/finance/chart/{quote(symbol, safe='')}?{window}&interval=1d",
                    headers={"User-Agent": "Mozilla/5.0"},
                )
                try:
                    with urlopen(request, timeout=15, context=_SSL_CTX) as response:
                        result = json.load(response)["chart"]["result"][0]
                    meta = result["meta"]
                    first_day = datetime.fromtimestamp(result["timestamp"][0], NY).date()
                    if meta["symbol"] == symbol and meta["dataGranularity"] == "1d" and first_day <= HISTORY_START:
                        if symbol != "QQQ" or first_day == QQQ_INCEPTION:
                            return result
                except (OSError, ValueError, KeyError, IndexError, TypeError, HTTPException):
                    continue
    raise ValueError(f"No daily chart for {symbol}")


def v2(prices, threshold, historical_high):
    price = prices[-1]
    ma200 = statistics.mean(prices[-200:])
    ma20 = statistics.mean(prices[-20:])
    volatility = volatility20(prices)
    peak = max(historical_high, max(prices))
    drawdown = price / peak - 1
    ma20_up = ma20 > statistics.mean(prices[-21:-1])
    above_ma20 = price >= ma20
    drawdown_ok = lei.repair_drawdown_ok(price, peak)
    repair = drawdown_ok and above_ma20 and ma20_up
    lower, upper = ma200 * 0.98, ma200 * 1.02
    vol_ok = volatility < threshold
    trend_keep, trend_start = price >= lower or repair, price >= upper or repair
    keep, start = vol_ok and trend_keep, vol_ok and trend_start
    # Keep the raw measurement if rounding would reverse the displayed gate.
    shown_vol = round(volatility * 100, 2)
    if vol_ok and shown_vol >= threshold * 100:
        shown_vol = volatility * 100
    return {
        "state": "可开" if start else "持有不新开" if keep else "关",
        "keep": keep, "start": start, "price": round(price, 2), "ma200": round(ma200, 2),
        "volatility": shown_vol, "threshold": round(threshold * 100),
        "ma20": round(ma20, 2), "ma20_up": ma20_up, "above_ma20": above_ma20, "drawdown": round(drawdown * 100, 2),
        "repair": repair, "drawdown_ok": drawdown_ok, "vol_ok": vol_ok, "trend_keep": trend_keep, "trend_start": trend_start,
        "lower": round(lower, 2), "upper": round(upper, 2),
        "deviation": round((price / ma200 - 1) * 100, 2),
    }


def weekly_samples(history, today, previous_day):
    """Sample the last completed daily V2 reading of each complete NY week."""
    partial_week = previous_day.isocalendar()[:2]
    current_week = today.isocalendar()[:2]
    week_ends = {}
    for row in history:
        day = date.fromisoformat(row["date"])
        week = day.isocalendar()[:2]
        if week == partial_week:
            continue
        # Do not promote a missing Friday to a Thursday close.
        if 2025 <= day.year <= 2030:
            if day != us_week_lock_day(day):
                continue
        elif week == current_week and today.weekday() < 5 and day.weekday() < 4:
            continue
        week_ends[week] = row
    return list(week_ends.values())


def midweek_close_alert(history, weekly_signal):
    """Find a new daily close signal ahead of the confirmed weekly review."""
    if not history or weekly_signal is None:
        return None
    first_closed = history[-1]
    latest = date.fromisoformat(first_closed["date"])
    if latest.weekday() >= 4 or first_closed["state"] != "关" or first_closed["date"] <= weekly_signal["date"]:
        return None
    for row in reversed(history[:-1]):
        if row["state"] != "关":
            break
        first_closed = row
    else:
        return None
    if date.fromisoformat(first_closed["date"]).isocalendar()[:2] != latest.isocalendar()[:2]:
        return None

    reasons = []
    if not first_closed["vol_ok"]:
        reasons.append("20 日年化波动达到或超过门槛")
    if not first_closed["trend_keep"]:
        reasons.append("跌破持有线且修复条件未通过")
    return {"active": True, "date": first_closed["date"], "reason": "，".join(reasons)}


def dividend_factors(chart, days, bars):
    """Return one same-session adjustment factor per completed bar, or fall back as a whole."""
    entries = chart["indicators"].get("adjclose")
    adjusted = entries[0].get("adjclose") if entries else None
    if not adjusted or len(adjusted) != len(chart["timestamp"]):
        return None
    completed = set(days)
    factors = {}
    for timestamp, value in zip(chart["timestamp"], adjusted, strict=True):
        day = datetime.fromtimestamp(timestamp, NY).date()
        if day in completed and type(value) in (int, float) and math.isfinite(value) and value > 0:
            factors[day] = value / bars[day]
    return factors if len(factors) == len(completed) else None


def market_history(days, prices, peak):
    history = []
    compression = lei.compression_series(prices)
    for index, price in enumerate(prices):
        peak = max(peak, price)
        if index >= WARMUP_SESSIONS - 1:
            history.append(dict(v2(prices[index - 199:index + 1], 0.30, peak),
                                date=days[index].isoformat(), compression=compression[index]))
    return history


def _index_proxy_chart():
    archive = ARCHIVED_INDEX
    try:
        result = json.loads(archive.read_text())["chart"]["result"][0]
        if result["meta"]["symbol"] == "^NDX" and result["meta"]["dataGranularity"] == "1d":
            return result
    except (OSError, ValueError, KeyError, TypeError, IndexError):
        pass
    return {}


def index_proxy_archive():
    result = _index_proxy_chart()
    try:
        quotes = result["indicators"]["quote"][0]
        return {
            datetime.fromtimestamp(t, NY).date(): (c, o, low)
            for t, c, o, low in zip(result["timestamp"], quotes["close"], quotes["open"], quotes["low"], strict=True)
            if type(c) in (int, float) and math.isfinite(c) and c > 0
        }
    except (OSError, ValueError, KeyError, TypeError, IndexError):
        return {}


def index_proxy_ohlcv_extras():
    return daily_ohlcv_extras(_index_proxy_chart())


def v32_weekly_plan(signal, feeds, premiums, now):
    if signal is None:
        return None
    macro = macro_lights(date.fromisoformat(signal["date"]), feeds, as_of=now.astimezone(NY).date())
    premiums = premiums or {}
    execution_date = premiums.get("execution_date")
    reference_date = premiums.get("reference_date")

    def opening(premium=None):
        plan = v32_entry(signal, macro["state"], premium)
        if plan["kind"] and macro["state"] == "red":
            plan["reason"] += " · " + "、".join(macro["red_sources"])
        return plan

    etfs = {}
    for code in SECIDS:
        premium = dict(premiums.get("funds", {}).get(code) or {}, execution_date=execution_date)
        if premium.get("state") == "ready" and (
            not execution_date or not reference_date or premium.get("date") != reference_date
        ):
            premium = dict(premium, state="stale", reason="上一场内交易日的溢价读数待确认",
                           previous=None, median=None, count=0)
        usable = premium if premium.get("state") == "ready" else {}
        etfs[code] = {**opening(usable), "premium": premium}
    plan = {"version": "V3.2", "date": signal["date"], "keep": signal["keep"], "start": signal["start"],
            "macro": macro, "usd": opening(), "etfs": etfs}
    if lei.valid_compression(signal.get("compression")):
        plan.update(trend_sizing_mode="dim_two_tier", compression=signal["compression"],
                    shadow_c_safe70=plan["usd"].get("shadow_c_safe70"))
    return plan


def historical_opening_plans(signals, feeds):
    return {day: v32_entry(signal, macro_lights(day, feeds)["state"]) for day, signal in signals.items()}


def long_qqq_replays(chart, qqq_days, bars, opens, lows, today, *, include_cost_scenarios=False, feeds=None,
                     signal_capture=None, highs=None, volumes=None):
    if not qqq_days or qqq_days[0] != QQQ_INCEPTION or len(qqq_days) < WARMUP_SESSIONS:
        return {}
    qqq_factors = dividend_factors(chart, qqq_days, bars)
    if highs is None or volumes is None:
        chart_highs, chart_volumes = daily_ohlcv_extras(chart)
        highs = chart_highs if highs is None else highs
        volumes = chart_volumes if volumes is None else volumes
    first = WARMUP_SESSIONS - 1
    index = index_proxy_archive()
    early_days = sorted(day for day in index if day < QQQ_INCEPTION)
    has_extended = len(early_days) >= WARMUP_SESSIONS and QQQ_INCEPTION in index

    def replay(days, prices, open_prices, low_prices, factors, high_prices, volume_by_day, *, capture_as=None):
        history = market_history(days, prices, 0.0)
        rows = weekly_samples(history, today, days[first - 1])
        if signal_capture is not None and capture_as is not None:
            signal_capture[capture_as] = {
                row["date"]: dict(vol20=row["volatility"], dev200=row["deviation"], dd=row["drawdown"],
                                  repair=bool(row["repair"]), comp=(row.get("compression") or {}).get("state"))
                for row in rows
            }
        signals = {date.fromisoformat(row["date"]): row for row in rows}
        inputs = (days, prices, open_prices, low_prices, signals, first)
        terms = dict(trade_cost=BASE_TRADE_COST, loan_fraction=.50, adjustment_factors=factors,
                     highs=high_prices, volumes=volume_by_day)
        baseline_rate, *alternative_rates = ANNUAL_RATE_SCENARIOS
        if feeds is None:
            result = continuous_replay(*inputs, annual_rate=baseline_rate, **terms)
        else:
            terms["opening_plans"] = historical_opening_plans(signals, feeds)
            result = v32_replay(*inputs, annual_rate=baseline_rate, **terms)
        if include_cost_scenarios:
            summaries = [(baseline_rate, result["summary"])]
            for rate in alternative_rates:
                summary, _, _ = simulate_horizon(*inputs, annual_rate=rate, **terms)
                summaries.append((rate, summary))
            result["interest_scenarios"] = [
                {"annual_rate": rate, "trade_cost": BASE_TRADE_COST, "v2": summary["v2"], "base": summary["base"]}
                for rate, summary in summaries
            ]
        return result

    closes = [bars[day] for day in qqq_days]
    basis = "dividend_adjusted" if qqq_factors else "price_only"
    result = {"full_replay": {
        **replay(qqq_days, closes, opens, lows, qqq_factors, highs, volumes, capture_as=None if has_extended else "full"),
        "price_basis": basis, "source_start": qqq_days[0].isoformat(),
    }}
    if not has_extended:
        return result
    scale = closes[0] / index[QQQ_INCEPTION][0]
    proxy_factors = ({**dict.fromkeys(early_days, qqq_factors[QQQ_INCEPTION]), **qqq_factors}
                     if qqq_factors else None)
    proxy_opens, proxy_lows = {}, {}
    index_highs, index_volumes = index_proxy_ohlcv_extras()
    proxy_highs = {day: index_highs[day] * scale for day in early_days if day in index_highs}
    proxy_volumes = {day: index_volumes[day] for day in early_days if day in index_volumes}
    for day in early_days:
        _, opening, low = index[day]
        if type(opening) in (int, float) and math.isfinite(opening) and opening > 0:
            proxy_opens[day] = opening * scale
        if type(low) in (int, float) and math.isfinite(low) and low > 0:
            proxy_lows[day] = low * scale
    result["extended_replay"] = {
        **replay(early_days + qqq_days, [index[day][0] * scale for day in early_days] + closes,
                 {**proxy_opens, **opens}, {**proxy_lows, **lows}, proxy_factors,
                 {**proxy_highs, **highs}, {**proxy_volumes, **volumes}, capture_as="extended"),
        "price_basis": basis, "qqq_from": QQQ_INCEPTION.isoformat(),
    }
    return result


def daily_bars(chart):
    """Decode Yahoo daily bars while preserving missing opening and low quotes."""
    timestamps = chart["timestamp"]
    quotes = chart["indicators"]["quote"][0]
    closes = quotes["close"]
    raw_opens = quotes.get("open") or []
    if len(raw_opens) != len(closes):
        raw_opens = [None] * len(closes)
    raw_lows = quotes.get("low") or []
    if len(raw_lows) != len(closes):
        raw_lows = [None] * len(closes)
    bars, opens, lows = {}, {}, {}
    for timestamp, price, opening, low in zip(timestamps, closes, raw_opens, raw_lows, strict=True):
        day = datetime.fromtimestamp(timestamp, NY).date()
        if price is not None:
            if not math.isfinite(price) or price <= 0 or day in bars:
                raise ValueError("Invalid daily close")
            bars[day] = price
        if type(opening) in (int, float) and math.isfinite(opening) and opening > 0:
            opens[day] = opening
        if type(low) in (int, float) and math.isfinite(low) and low > 0:
            lows[day] = low
    return bars, opens, lows


def daily_ohlcv_extras(chart):
    """Use only aligned Yahoo columns, with the same NY dates as daily_bars."""
    stamps = chart.get("timestamp") or []
    quotes = (chart.get("indicators", {}).get("quote") or [{}])[0]
    highs, volumes = {}, {}
    for key, values in (("high", highs), ("volume", volumes)):
        column = quotes.get(key)
        if not isinstance(column, (list, tuple)) or len(column) != len(stamps):
            continue
        for t, value in zip(stamps, column, strict=True):
            if type(value) in (int, float) and math.isfinite(value) and (value > 0 or key == "volume" and value == 0):
                values[datetime.fromtimestamp(t, NY).date()] = value
    return highs, volumes


def _weekly_ohlcv(week_end, daily):
    """Restrict each confirmed sample to its own trading week, including short weeks."""
    rows = [daily[d] for offset in range(week_end.weekday(), -1, -1)
            if (d := week_end - timedelta(days=offset)) in daily]
    opening = next((r["open"] for r in rows if r["open"] is not None), None)
    volumes = [r["volume"] for r in rows if r["volume"] is not None]
    highs = [v for r in rows for v in (r["high"], r["price"]) if v is not None]
    lows = [v for r in rows for v in (r["low"], r["price"]) if v is not None]
    return {"open": opening, "high": max(opening, *highs) if opening is not None else None,
            "low": min(opening, *lows) if opening is not None else None,
            "volume": sum(volumes) if volumes else None}


def update_margin_diagnostics(margin):
    """Use the longest available ledger for both rolling and fallback counts."""
    for source in ("extended_replay", "full_replay"):
        replay = margin.get(source)
        if not replay or not replay.get("series"):
            continue
        if "legacy_fallback_opens" in replay:
            margin["legacy_fallback_opens"] = replay["legacy_fallback_opens"]
        series = replay["series"]
        try:
            margin.setdefault("diagnostics", {})["rolling_excess"] = {
                "source": source, "sample_start": series[0][0], "rows": rolling_excess(series),
            }
        except (ValueError, ZeroDivisionError, TypeError) as error:
            print(f"V3.2 rolling_excess computation failed: {error}", file=sys.stderr)
        break


def _extract_completed_ohlcv(chart, completed_days, closes_by_day):
    """Copy only sessions already confirmed by read_market, including any missing quote fields."""
    try:
        stamps = chart["timestamp"]
        quote = chart["indicators"]["quote"][0]
        meta = chart.get("meta", {})
        if not completed_days or meta.get("dataGranularity", "1d") != "1d" or len(quote["close"]) != len(stamps):
            return []
        fields = ("open", "high", "low", "volume")
        columns = {key: quote[key] for key in fields if len(quote.get(key) or ()) == len(stamps)}
        rows = {day: dict(date=day.isoformat(), close=closes_by_day[day], open=None, high=None, low=None, volume=None)
                for day in completed_days[-956:]}
        pending = set(rows)
        for i in reversed(range(len(stamps))):
            day = datetime.fromtimestamp(stamps[i], NY).date()
            if day not in pending:
                continue
            bar = rows[day]
            bar.update((key, values[i]) for key, values in columns.items())
            # Only a confirmed closing tick can supply a missing bar's regular-session totals.
            if (quote["close"][i] is None and not lei.valid_ohlcv(bar)
                    and meta.get("regularMarketPrice") == bar["close"]):
                quote_at = datetime.fromtimestamp(meta["regularMarketTime"], NY)
                if quote_at.date() == day and closing_tick(quote_at):
                    bar.update(open=meta.get("regularMarketOpen"), high=meta.get("regularMarketDayHigh"),
                               low=meta.get("regularMarketDayLow"), volume=meta.get("regularMarketVolume"))
            if not lei.valid_ohlcv(bar):
                bar.update(open=None, high=None, low=None, volume=None)
            pending.remove(day)
            if not pending:
                break
        return list(rows.values())
    except Exception:
        return []


def read_market(chart, threshold, historical_high, now, *, feeds=None, premiums=None, radar_input=None):
    meta = chart["meta"]
    local_now = now.astimezone(NY)
    today = local_now.date()
    quote_at = datetime.fromtimestamp(meta["regularMarketTime"], NY)
    quote_day = quote_at.date()
    bars, opens, lows = daily_bars(chart)
    highs, volumes = daily_ohlcv_extras(chart)
    days = sorted(bars)
    if not days or days[0] > HISTORY_START or days[-1] > quote_day or quote_day.weekday() >= 5:
        raise ValueError("Missing or inconsistent daily history")
    if quote_at > local_now + timedelta(minutes=1) or (today - quote_day).days > 4:
        raise ValueError("Quote time is unavailable or stale")
    period = meta["currentTradingPeriod"]["regular"]
    start = datetime.fromtimestamp(period["start"], NY)
    end = datetime.fromtimestamp(period["end"], NY)
    market_today = start.date() == today and start <= local_now
    if market_today and quote_day != today:
        raise ValueError("Today's market quote is unavailable")
    end_at = end if end.date() == quote_day else datetime.combine(quote_day, us_regular_close_time(quote_day), NY)
    if end_at.time() != us_regular_close_time(quote_day):
        raise ValueError("Unexpected regular trading period")
    close_cutoff = end_at + GRACE
    complete = local_now >= close_cutoff
    used_closing_quote = False
    if complete:
        if quote_day not in bars:
            # Yahoo 日线 bar 的 close 常滞后（甚至持续至次日美股开盘前），使用基于 quote_day 的收盘时间戳安全确认常规收盘价
            sym_name = str(meta.get("symbol") or "")
            max_delay = 7200 if sym_name.startswith("^") else (1 if sym_name == "QQQ" else 5)
            confirmed = confirmed_close_from_meta(meta, bars, opens=opens, max_delay_seconds=max_delay)
            if confirmed is None or confirmed[0] != quote_day:
                raise ValueError("Daily close is not available yet")
            bars[quote_day] = confirmed[1]
            days.append(quote_day)
            used_closing_quote = True
        if quote_at < end_at:
            raise ValueError("Last quote predates the regular close")
    symbol = meta["symbol"]
    warmup_start = QQQ_WARMUP_START if symbol == "QQQ" else HISTORY_START
    completed_days = [day for day in days if day >= warmup_start and (day < quote_day or complete)]
    if len(completed_days) < WARMUP_SESSIONS:
        raise ValueError("Not enough completed US sessions")
    require_recent_sessions(completed_days, 200)
    prices = [bars[day] for day in completed_days]
    first = WARMUP_SESSIONS - 1
    all_history = []
    if symbol == "QQQ" and days[0] == QQQ_INCEPTION:
        peak = max((bars[day] for day in days if day < warmup_start), default=0.0)
    elif historical_high is not None:
        peak = historical_high
    else:
        raise ValueError("QQQ inception history is unavailable")
    for index, price in enumerate(prices):
        peak = max(peak, price)
        if index >= first:
            reading = v2(prices[index - 199:index + 1], threshold, peak)
            all_history.append(dict(reading, date=completed_days[index].isoformat()))
    if used_closing_quote:
        all_history[-1]["close_source"] = "regular_close_quote"
    history = all_history[-HISTORY_SESSIONS:]
    live = None
    if not complete:
        price = meta["regularMarketPrice"]
        if not (start.date() == quote_day and start <= quote_at <= end + timedelta(minutes=30)
                and local_now - quote_at <= timedelta(minutes=30) and math.isfinite(price) and price > 0):
            raise ValueError("No recent regular-session quote")
        live = dict(v2(prices[-199:] + [price], threshold, peak), at=quote_at.isoformat())
    if symbol == "QQQ":
        # 从原生日线开头递推，避免每个 200 日窗口重置指数均线。盘中价只能影响末尾预览。
        qqq_days = [day for day in days if QQQ_INCEPTION <= day and (day < quote_day or complete)]
        closes = [bars[day] for day in qqq_days]
        rows = all_history + ([live] if live else [])
        compression = lei.compression_series(closes + ([price] if live else []))
        for row, comp in zip(rows, compression[-len(rows):], strict=True):
            row["compression"] = comp
        if radar_input is not None:
            radar_input.update(dates=qqq_days, closes=closes, peak=peak)
            radar_input["bars"] = _extract_completed_ohlcv(chart, qqq_days, bars)
    signals = weekly_samples(all_history, today, completed_days[first - 1])
    weekly_start = calendar_start(completed_days[-1], 120).isoformat()
    weekly = [row for row in signals if row["date"] >= weekly_start]
    reading = {"close": history[-1], "live": live, "history": history, "weekly": weekly}
    if symbol == "QQQ":
        weekly_signal = weekly[-1] if weekly else None
        if feeds is None:
            # The historical V3.1 comparison still uses the previous signal contract.
            last_weekly = date.fromisoformat(weekly_signal["date"]) if weekly_signal else None
            weekly_index = bisect_right(completed_days, last_weekly) - 1 if last_weekly else -1
            weekly_downside = downside_reading(prices, completed_days, weekly_index)
            reading["downside"] = {
                "limit": round(DOWNSIDE_SHARE_LIMIT * 100, 2),
                "close": downside_reading(prices, completed_days, len(prices) - 1),
                "weekly": weekly_downside,
            }
            plan = weekly_plan(weekly_signal, weekly_downside)
            v32_options = {}
        else:
            plan = v32_weekly_plan(weekly_signal, feeds, premiums, now)
            by_day = {date.fromisoformat(row["date"]): row for row in signals}
            v32_options = {"opening_plans": historical_opening_plans(by_day, feeds)}
        alert = midweek_close_alert(history, weekly_signal)
        if alert and plan:
            plan["daily_close_alert"] = alert
        reading["financing_plan"] = plan
        replay_options = dict(include_cost_scenarios=True, feeds=feeds, highs=highs, volumes=volumes)
        if radar_input is not None:
            replay_options["signal_capture"] = radar_input.setdefault("replay_signals", {})
        long_replays = long_qqq_replays(chart, qqq_days, bars, opens, lows, today, **replay_options)
        full_start = QQQ_FULL_START if not long_replays and completed_days[first] < QQQ_FULL_START else None
        reading["margin"] = margin_reading(
            completed_days, prices, opens, lows, signals, horizons=HORIZON_MONTHS,
            highs=highs, volumes=volumes,
            adjustment_factors=dividend_factors(chart, completed_days, bars), full_start=full_start, **v32_options,
        )
        reading["margin"].update(long_replays)
        update_margin_diagnostics(reading["margin"])
    # Weekly samples share their original rows with daily signals. Only decorate output copies.
    daily = {
        day: {**row, **ohlcv_fields(bars[day], opens.get(day), highs.get(day), lows.get(day), volumes.get(day))}
        for day, row in zip(completed_days[first:], all_history, strict=True)
    }
    reading["history"] = [daily[day] for day in completed_days[-len(history):]]
    reading["close"] = reading["history"][-1]
    reading["weekly"] = [{**row, **_weekly_ohlcv(date.fromisoformat(row["date"]), daily)} for row in weekly]
    return reading


def collect(feeds, premiums, *, radar_input=None):
    with ThreadPoolExecutor(max_workers=2) as pool:
        charts = list(pool.map(fetch_chart, (market[0] for market in MARKETS)))
    now = datetime.now(timezone.utc)
    readings = {
        symbol: read_market(chart, threshold, high, now, feeds=feeds, premiums=premiums, radar_input=radar_input)
        for (symbol, threshold, high), chart in zip(MARKETS, charts, strict=True)
    }
    dates = {entry["close"]["date"] for entry in readings.values()}
    phases = {entry["live"] is not None for entry in readings.values()}
    if len(dates) != 1 or len(phases) != 1:
        raise ValueError("Market readings refer to different sessions")
    close_day = expected_close(now)
    lock_day = us_week_lock_day(close_day)
    if lock_day > close_day:
        lock_day = us_week_lock_day(close_day - timedelta(days=7))
    if any(not row["weekly"] or row["weekly"][-1]["date"] != lock_day.isoformat()
           for row in readings.values()):
        raise ValueError("Missing expected weekly close")
    if dates != {close_day.isoformat()}:
        raise ValueError("Missing expected regular-market close")
    return readings


def refresh(*, force=False):
    DATA.mkdir(parents=True, exist_ok=True, mode=0o700)
    with (DATA / "refresh.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            if force:
                raise RuntimeError("Refresh already running")
            return
        return refresh_locked(force=force)


def refresh_valuation(snapshot, now, *, force=False):
    checked = snapshot.get("valuation_checked")
    previous = snapshot.get("valuation") or {}
    previous_markets = {row["symbol"]: row for row in previous.get("markets", [])}
    legacy = any("history" not in row for row in previous_markets.values())
    for row in previous_markets.values():
        if row.get("history") and "rank5y" not in row["history"][-1]:
            row["history"], _ = rolling_valuation_ranks(row["history"])
    history_lag = any(
        not row.get("history") or (row["history"][-1]["date"], row["history"][-1]["pe"]) !=
        (previous["as_of"], row["trailing_pe"])
        for row in previous_markets.values()
    )
    interval = timedelta(hours=1 if snapshot.get("valuation_error") or history_lag else 6)
    if not force and checked and not legacy and now - datetime.fromisoformat(checked) < interval:
        return
    snapshot["valuation_checked"] = now.isoformat()
    try:
        valuation = fetch_valuation()
        if previous and valuation["as_of"] < previous["as_of"]:
            raise ValueError("Valuation date moved backwards")
        for row in valuation["markets"]:
            old = previous_markets.get(row["symbol"], {})
            if not row["history"] and old.get("history"):
                row["history"] = [point for point in old["history"]
                                  if point["date"] != valuation["as_of"] or point["pe"] == row["trailing_pe"]]
                row["observations"] = len(row["history"]) or None
        snapshot["valuation"] = valuation
        snapshot.pop("valuation_error", None)
    except (HTTPException, OSError, OverflowError, ValueError) as error:
        print(f"V2 valuation refresh failed: {error}", file=sys.stderr)
        snapshot["valuation_error"] = True


def refresh_forward(snapshot, now, *, force=False):
    checked = snapshot.get("forward_valuation_checked")
    interval = timedelta(hours=1 if snapshot.get("forward_valuation_error") else 6)
    if not force and checked and now - datetime.fromisoformat(checked) < interval:
        return
    snapshot["forward_valuation_checked"] = now.isoformat()
    try:
        forward = fetch_forward_valuation()
        previous = snapshot.get("forward_valuation")
        if previous and forward["as_of"] < previous["as_of"]:
            raise ValueError("Forward valuation date moved backwards")
        snapshot["forward_valuation"] = forward
        snapshot.pop("forward_valuation_error", None)
    except (HTTPException, OSError, KeyError, TypeError, OverflowError, ValueError) as error:
        print(f"V2 forward valuation refresh failed: {error}", file=sys.stderr)
        snapshot["forward_valuation_error"] = True


def _fetch_cboe_vol_close(symbol, max_day=None):
    """回退读取 CBOE 官方日频 CSV 收盘价（解决 Yahoo ^VIX/^VIX3M/^VVIX 漏根或滞后）。"""
    url = CBOE_VOL_CSV.get(symbol)
    if not url:
        return None
    request = Request(url, headers={"User-Agent": "Mozilla/5.0"})
    try:
        with urlopen(request, timeout=12, context=_SSL_CTX) as response:
            lines = response.read(5_000_000).decode("utf-8-sig", errors="ignore").splitlines()
    except (OSError, HTTPException, ValueError):
        return None
    if len(lines) < 2:
        return None
    header = [h.strip().upper() for h in next(csv.reader([lines[0]]))]
    close_idx = header.index("CLOSE") if "CLOSE" in header else (len(header) - 1)
    best_day = None
    best_val = None
    for row in csv.reader(lines[1:]):
        if len(row) <= close_idx:
            continue
        raw_d = row[0].strip()
        try:
            if "/" in raw_d:
                mm, dd_s, yy = raw_d.split("/")
                day = date(int(yy), int(mm), int(dd_s))
            else:
                day = date.fromisoformat(raw_d[:10])
            val = float(row[close_idx].strip())
        except (ValueError, TypeError):
            continue
        if not math.isfinite(val) or val <= 0:
            continue
        if max_day is not None and day > max_day:
            continue
        if best_day is None or day > best_day:
            best_day = day
            best_val = val
    if best_day is None:
        return None
    return {"value": round(best_val, 2), "date": best_day.isoformat()}


def fetch_latest_close(symbol, *, max_day=None):
    yahoo_best = None
    for attempt in range(2):
        if attempt > 0:
            time_module.sleep(0.5)
        for host in ("query1.finance.yahoo.com", "query2.finance.yahoo.com"):
            request = Request(
                f"https://{host}/v8/finance/chart/{quote(symbol, safe='')}?range=1mo&interval=1d",
                headers={"User-Agent": "Mozilla/5.0"},
            )
            try:
                with urlopen(request, timeout=12, context=_SSL_CTX) as response:
                    result = json.load(response)["chart"]["result"][0]
                meta = result.get("meta") or {}
                timestamps = result.get("timestamp") or []
                closes = (result.get("indicators", {}).get("quote") or [{}])[0].get("close") or []
                bars = {}
                bar_days = set()
                for ts, val in zip(timestamps, closes):
                    day = datetime.fromtimestamp(ts, NY).date()
                    bar_days.add(day)
                    if max_day is not None and day > max_day:
                        continue
                    if type(val) in (int, float) and math.isfinite(val) and val > 0:
                        bars[day] = float(val)
                confirmed = confirmed_close_from_meta(
                    meta, bars, bar_days=bar_days, max_delay_seconds=7200 if symbol.startswith("^") else 5,
                )
                if confirmed is not None and (max_day is None or confirmed[0] <= max_day):
                    bars[confirmed[0]] = confirmed[1]
                if bars:
                    latest_day = max(bars)
                    yahoo_best = {"value": round(bars[latest_day], 2), "date": latest_day.isoformat()}
                    if max_day is None or latest_day == max_day:
                        return yahoo_best
                    break
            except (OSError, ValueError, KeyError, IndexError, TypeError, HTTPException):
                continue
        if yahoo_best is not None:
            break
    # 当 Yahoo 漏掉最近已完成交易日（如 ^VIX 整日为 None）时，回退 CBOE 官方 CSV 校验补齐
    cboe = _fetch_cboe_vol_close(symbol, max_day=max_day)
    if cboe is not None and (yahoo_best is None or cboe["date"] > yahoo_best["date"]):
        return cboe
    if yahoo_best is not None:
        return yahoo_best
    raise ValueError(f"No recent close for {symbol}")


def collect_vol_stress(previous, now, *, force=False):
    """Fetch public CBOE volatility stress observation indicators (purely observational)."""
    checked = (previous or {}).get("checked")
    close_day = expected_close(now)
    close_stamp = close_day.isoformat()
    series = dict((previous or {}).get("series") or {})

    def aligned():
        for key, _ in VOL_STRESS_SYMBOLS:
            row = series.get(key)
            if not isinstance(row, dict) or row.get("date") != close_stamp:
                return False
            value = row.get("value")
            if type(value) not in (int, float) or not 0 < value <= sys.float_info.max:
                return False
        return True

    if (not force and checked and not previous.get("error")
            and aligned()
            and now - datetime.fromisoformat(checked) < timedelta(hours=1)):
        return previous
    errors = []
    with ThreadPoolExecutor(max_workers=3) as pool:
        futures = {key: pool.submit(fetch_latest_close, sym, max_day=close_day) for key, sym in VOL_STRESS_SYMBOLS}
        for key, fut in futures.items():
            try:
                series[key] = fut.result()
            except (HTTPException, OSError, ValueError) as err:
                errors.append(f"{key}: {err}")
    if errors or not aligned():
        return dict(checked=now.isoformat(), series=series, error=True, ratio=None, state="stale")
    vix, vix3m, vvix = (series[key]["value"] for key, _ in VOL_STRESS_SYMBOLS)
    ratio = round(vix / vix3m, 3)
    if ratio > 1.0 or vvix >= 115 or vix >= 28:
        state = "stress"
    elif ratio >= 0.95 or vvix >= 100 or vix >= 20:
        state = "watch"
    else:
        state = "calm"
    return {"checked": now.isoformat(), "state": state, "ratio": ratio, "series": series}


def find_analogs_script():
    local = Path(__file__).resolve().with_name("build_analogs.py")
    if local.is_file():
        return local
    return None


def refresh_analogs_if_due(snapshot, now, *, force=False):
    """Run dual-track historical analogs refresh (weekly routine + extreme-event trigger)."""
    if not force:
        checked = snapshot.get("analogs_checked")
        if checked:
            try:
                if now - datetime.fromisoformat(checked) < timedelta(hours=6):
                    return
            except ValueError:
                pass
    script = find_analogs_script()
    if script is None:
        return
    cmd = [sys.executable, str(script), "--check-trigger"]
    if force:
        cmd.append("--force")
    vol_stress = snapshot.get("vol_stress")
    if isinstance(vol_stress, dict):
        cmd.extend(["--vol-stress-json", json.dumps(vol_stress, ensure_ascii=False)])
    try:
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=60, check=False)
        if res.returncode == 0:
            snapshot["analogs_checked"] = now.isoformat()
        else:
            err_msg = (res.stderr or res.stdout or f"exit code {res.returncode}").strip().splitlines()[-1]
            print(f"V2 analogs refresh failed: {err_msg}", file=sys.stderr)
    except (OSError, subprocess.SubprocessError) as error:
        print(f"V2 analogs refresh failed: {error}", file=sys.stderr)


@contextmanager
def observe_qqqm_chart():
    """仅在持有刷新锁时旁读原生日线响应，原采集器收到的对象和异常保持不变。"""
    import v2_qqqm

    captured = {}
    fetch = v2_qqqm._fetch_yahoo_json
    fetch_bundle = v2_qqqm.fetch_qqqm_and_vxn

    def observe(url, *args, **kwargs):
        result = fetch(url, *args, **kwargs)
        if "/chart/QQQM?" in url and "interval=1d" in url:
            captured["daily"] = result
        return result

    def observe_bundle():
        # The public factor can contain a proxy. Preserve the original quote's provenance.
        bundle = fetch_bundle()
        captured["vxn_quote"] = bundle.get("vxn")
        return bundle

    v2_qqqm._fetch_yahoo_json = observe
    v2_qqqm.fetch_qqqm_and_vxn = observe_bundle
    try:
        yield captured
    finally:
        v2_qqqm.fetch_qqqm_and_vxn = fetch_bundle
        v2_qqqm._fetch_yahoo_json = fetch


def refresh_locked(*, force=False):
    snapshot = {}
    if SNAPSHOT.exists():
        try:
            snapshot = json.loads(SNAPSHOT.read_text().removeprefix(PREFIX).strip().removesuffix(";"))
        except ValueError:
            pass
    prev_gate = snapshot.get("readings", {}).get("QQQ", {}).pop("execution_gate", None)
    prev_premiums = snapshot.get("premiums")
    now = datetime.now(timezone.utc)
    with ThreadPoolExecutor(max_workers=3) as pool:
        fred_cache_dir = DATA / "fred"
        etfs = pool.submit(collect_etfs, snapshot.get("etfs"), now)
        premiums = pool.submit(collect_premiums, snapshot.get("premiums"), now, force=force)
        feeds = pool.submit(collect_fred, fred_cache_dir, now.astimezone(NY).date())
        try:
            snapshot["etfs"] = etfs.result()
        except (OSError, HTTPException, ValueError, KeyError, TypeError):
            old = (snapshot.get("etfs") or {}).get("funds", {})
            snapshot["etfs"] = {"funds": {k: dict(v, quote_error=True, nav_error=True) for k, v in old.items()}}
        try:
            premium_readings = premiums.result()
        except (HTTPException, OSError, ValueError) as error:
            print(f"V3.2 premium refresh failed: {error}", file=sys.stderr)
            premium_readings = {}
        try:
            fred_feeds = feeds.result()
        except (HTTPException, OSError, ValueError) as error:
            print(f"V3.2 FRED cache refresh failed: {error}", file=sys.stderr)
            fred_feeds = {}
    snapshot["premiums"] = premium_readings
    deadline = None
    radar_input = {}
    try:
        readings = collect(fred_feeds, premium_readings, radar_input=radar_input)
        deadline = next_confirmation(date.fromisoformat(readings["QQQ"]["close"]["date"]))
        snapshot.update(readings=readings, updated=datetime.now(timezone.utc).isoformat(),
                        valid_until=deadline.isoformat())
        snapshot.pop("error", None)
    except (HTTPException, OSError, ValueError, KeyError, TypeError, IndexError, OverflowError) as error:
        print(f"V3.2 quote refresh failed: {error}", file=sys.stderr)
        snapshot["error"] = True
        qqq = snapshot.get("readings", {}).get("QQQ", {})
        if qqq.get("margin", {}).get("strategy_version") == "V3.2" and qqq.get("weekly"):
            qqq["financing_plan"] = v32_weekly_plan(qqq["weekly"][-1], fred_feeds, premium_readings, now)
    now = datetime.now(timezone.utc)
    snapshot["checked"] = now.isoformat()
    refresh_valuation(snapshot, now, force=force)
    refresh_forward(snapshot, now, force=force)
    try:
        snapshot["vol_stress"] = collect_vol_stress(snapshot.get("vol_stress"), now, force=force)
    except (HTTPException, OSError, ValueError) as error:
        snapshot["vol_stress"] = dict(snapshot.get("vol_stress") or {}, error=True, state="stale", ratio=None)
        print(f"V2 vol_stress refresh failed: {error}", file=sys.stderr)
    try:
        semi = collect_semiconductor(snapshot.get("semiconductor"), snapshot, fred_feeds, now, cache_dir=DATA / "fred", force=force)
        if not snapshot.get("error") and deadline is not None and datetime.now(timezone.utc) >= deadline:
            snapshot["error"] = True
        if snapshot.get("error") or semi is None or semi.get("error"):
            snapshot["semiconductor"] = dict(semi or snapshot.get("semiconductor") or {}, error=True)
        else:
            semi.pop("alerts", None)  # 公开版严禁包含个人成本提醒
            snapshot["semiconductor"] = semi
    except (HTTPException, OSError, ValueError) as error:
        snapshot["semiconductor"] = dict(snapshot.get("semiconductor") or {}, error=True)
        print(f"V2 semiconductor refresh failed: {error}", file=sys.stderr)
    captured = {}
    try:
        if snapshot.get("error"):
            raise ValueError("Core readings unavailable")
        with observe_qqqm_chart() as _captured:
            captured = _captured
            snapshot["qqqm_system"] = collect_qqqm_system(
                snapshot.get("qqqm_system"), snapshot, fred_feeds, now, cache_dir=DATA / "fred"
            )
    except (HTTPException, OSError, ValueError, KeyError, TypeError, IndexError, OverflowError) as error:
        print(f"V2 qqqm_system refresh failed: {error}", file=sys.stderr)
        if isinstance(snapshot.get("qqqm_system"), dict):
            import v2_qqqm as _v2q
            cur_macro = ((snapshot.get("readings") or {}).get("QQQ") or {}).get("financing_plan", {}).get("macro") or {}
            snapshot["qqqm_system"] = _v2q.mark_qqqm_system_stale(
                snapshot["qqqm_system"], now, type(error).__name__,
                macro_state=cur_macro.get("state"),
                macro_stale=cur_macro.get("state") not in ("green", "red"),
            )
    if not snapshot.get("error"):
        try:
            if (snapshot.get("qqqm_system") or {}).get("stale"):
                radar_input["vxn_quote"] = None
            elif "vxn_quote" in captured:
                radar_input["vxn_quote"] = captured["vxn_quote"]
            node = lei.build_lei_snapshot(readings["QQQ"], radar_input, captured.get("daily", {}),
                                          DATA / "lei_macro", now, force=force,
                                          vol_stress=snapshot.get("vol_stress"),
                                          qqqm_factors=(snapshot.get("qqqm_system") or {}).get("factors"))
            json.dumps(node, allow_nan=False)
            snapshot["lei_radar"] = node
            try:
                audit = lei.audit_lei_snapshot(snapshot)
                json.dumps(audit, allow_nan=False)
                if not audit["ok"]:
                    _log_err(f"LEI audit failed, failed_checks={audit['failed_checks']}")
            except Exception as error:
                _log_err(f"LEI audit unavailable, failed_checks=['audit_error'] ({error})")
                audit = dict(ok=False, as_of=node.get("as_of"), passed=0, total=9,
                             warnings=[], failed_checks=["audit_error"])
            node["audit"] = audit
        except Exception as error:
            _log_err(f"观察面板更新失败：{error}")
            snapshot.pop("lei_radar", None)
        refresh_analogs_if_due(snapshot, now, force=force)
    if not snapshot.get("error") and deadline is not None and datetime.now(timezone.utc) >= deadline:
        snapshot["error"] = True
    qqq = snapshot.get("readings", {}).get("QQQ")
    if qqq and (qqq.get("financing_plan") or {}).get("version") == "V3.2":
        now = datetime.now(timezone.utc)
        phase = None
        try:
            from desktop import v2_execution_gate
            phase = v2_execution_gate._us_market_phase(now)
            gate = v2_execution_gate.build_execution_gate(snapshot, prev_gate, now, force=force,
                                                          previous_premiums=prev_premiums)
            json.dumps(gate, allow_nan=False)
        except Exception as error:
            # The optional module itself may be missing during a deployment.
            _log_err(f"Execution observer unavailable ({type(error).__name__})")
            signal = (qqq.get("weekly") or [{}])[-1].get("date") or (qqq.get("close") or {}).get("date")
            gate = dict(version=1, role="observe_only", signal_date=signal, checked_at=now.isoformat(),
                        valid_until=None, session="unknown", us_phase=phase, status="unavailable", reason="unavailable",
                        qqq_close=None, nq=None, qqq=None, spread_pp=None, implied_state=None, gap_warning=None,
                        funds={}, corridor=[], deduction_t10=None, macro_thermometer={})
        qqq["execution_gate"] = gate
    publish_snapshot(snapshot)
    semi = snapshot.get("semiconductor") or {}
    system = snapshot.get("qqqm_system") or {}
    return (not snapshot.get("error") and not semi.get("error")
            and (semi.get("credit_ladder") or {}).get("macro_state") in ("green", "red")
            and (system.get("data_health") or {}).get("ok") is True)


def publish_snapshot(snapshot):
    """Replace only fully serialized data. The caller owns refresh.lock."""
    payload = PREFIX + json.dumps(snapshot, allow_nan=False) + ";\n"
    tmp = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=SNAPSHOT.parent, delete=False) as stream:
            tmp = Path(stream.name)
            stream.write(payload)
            stream.flush()
            os.fsync(stream.fileno())
        tmp.replace(SNAPSHOT)
    finally:
        if tmp is not None:
            tmp.unlink(missing_ok=True)
