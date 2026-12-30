"""桌面端收盘读数。只有压缩状态参与趋势新开定档，其他指标均只读。"""

from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from decimal import Decimal
import json
import math
from pathlib import Path
from random import Random
import ssl
from statistics import fmean, median, stdev
from urllib.parse import quote
from urllib.request import Request, urlopen

_SSL_CTX = ssl.create_default_context()
_SSL_CTX.options |= getattr(ssl, "OP_IGNORE_UNEXPECTED_EOF", 0x80)

from .guide_sessions import (
    NY, US_MARKET_HOLIDAYS, _is_us_trading_day, confirmed_close_from_meta, expected_close, last_source_close,
    us_week_lock_day,
)

V32_TREND_TIGHT_CAP = .70
V32_TREND_WIDE_CAP = .60
DIM_Z_THRESHOLD = math.sqrt(20.0 / 252.0)
PERIODS = (20, 60, 120)
RADAR_PERIODS = (*PERIODS, 200)


def _positive(x):
    return type(x) in (int, float) and math.isfinite(x) and x > 0


def _ema(prices, n):
    """用前一个完整窗口的均值起步，此后只递推当天的值。"""
    result = [None] * len(prices)
    if len(prices) >= n:
        result[n - 1] = fmean(prices[:n])
        alpha = 2 / (n + 1)
        for i in range(n, len(prices)):
            prev = result[i - 1]
            result[i] = prev + alpha * (prices[i] - prev)
    return result


def shadow_cap(width):
    return .70 if width < 4.5 else .60 if width < 7 else .45


def compression_series(closes):
    """逐日按完整前缀计算，档位用原始精度判断。预热不足或无波动时不定档。"""
    result = [None] * len(closes)
    exp = {n: _ema(closes, n) for n in PERIODS}
    changes = [math.log(b / a) for a, b in zip(closes, closes[1:])]
    widths = []
    for i in range(119, len(closes)):
        lines = [fmean(closes[i - n + 1:i + 1]) for n in PERIODS]
        lines.extend(exp[n][i] for n in PERIODS)
        width = (max(lines) - min(lines)) / min(lines) * 100
        widths.append(width)
        narrowest = min(widths[-20:])
        vol = stdev(changes[i - 60:i]) * math.sqrt(252) * 100
        if not vol:
            continue
        z = narrowest / vol
        tight = z < DIM_Z_THRESHOLD
        result[i] = {
            "bw_now": round(width, 2), "bw_min20": round(narrowest, 2),
            "vol60": round(vol, 2), "month_vol": round(vol * DIM_Z_THRESHOLD, 2),
            "z": round(z, 6), "z_pct": round(z * 100, 2),
            "threshold": round(DIM_Z_THRESHOLD, 6), "threshold_pct": round(DIM_Z_THRESHOLD * 100, 2),
            "state": "tight" if tight else "wide", "label": "蓄势压紧" if tight else "已经拉开",
            "trend_cap": V32_TREND_TIGHT_CAP if tight else V32_TREND_WIDE_CAP,
            "shadow_c_safe70_cap": shadow_cap(narrowest),
        }
    return result


def valid_compression(comp):
    return (isinstance(comp, dict) and comp.get("state") in ("tight", "wide")
            and type(comp.get("z")) in (int, float) and math.isfinite(comp["z"]))


def root(prices, k, n, multiplier):
    """按直线路径走到第 k 天，反解终价恰好碰到新均线指定倍数的位置。"""
    alpha = (k + 1) / 2
    constant = math.fsum(prices[-n + k:]) + (k - alpha) * prices[-1]
    return multiplier * constant / (n - multiplier * alpha)


def _path(prices, k, target):
    p = prices[-1]
    return [p + (target - p) * j / k for j in range(1, k)] + [target]


def _variance(trail):
    changes = [math.log(b / a) for a, b in zip(trail, trail[1:])]
    mean = math.fsum(changes) / 20
    return math.fsum((x - mean) ** 2 for x in changes) / 19


def volatility(prices, k, target):
    """多日直线会抹去波动，常态情景补回缺失的日间方差。"""
    trail = prices[-21:]
    raw = _variance(trail[k:] + _path(prices, k, target))
    normal = raw + (k - 1) * _variance(trail) / 19
    return math.sqrt(252 * normal) * 100, math.sqrt(252 * raw) * 100


def repair_drawdown_ok(price, peak):
    """Compare decimal quotes directly at the inclusive ten-percent boundary."""
    return Decimal(str(price)) * 10 <= Decimal(str(peak)) * 9


def _switch(price, ma, peak, up, vol, threshold):
    lower, upper = .98 * ma["200"], 1.02 * ma["200"]
    repair = price >= ma["20"] and up and repair_drawdown_ok(price, max(peak, price))
    start = vol < threshold and (price >= upper or repair)
    keep = vol < threshold and (price >= lower or repair)
    deviation = round((round(price, 2) / round(ma["200"], 2) - 1) * 100, 2)
    return dict(price=price, ma=ma, lower=lower, upper=upper, up=up, repair=repair, vol=vol,
                keep=keep, start=start, below=price < lower, dev_rounded=deviation,
                defense=deviation <= -2, state="可开" if start else "仅持有" if keep else "关闭")


def scenario(prices, peak, k, target, vol_threshold=30.0):
    path = _path(prices, k, target)
    ma = {str(n): fmean(prices[-n + k:] + path) for n in RADAR_PERIODS}
    vol, quiet = volatility(prices, k, target)
    return dict(_switch(target, ma, peak, target > prices[-20 + k - 1], vol, vol_threshold),
                k=k, quiet_vol=quiet)


def _boundaries(prices, peak, k, threshold):
    lower, upper = (root(prices, k, 200, m) for m in (.98, 1.02))
    ma20 = root(prices, k, 20, 1)
    deduct = prices[-20 + k - 1]

    def at(price):
        return scenario(prices, peak, k, price, threshold)

    # 防守先把报价、均线分别取到分，再用两位偏离率判断。高价时适当扩大查找范围。
    center = round(lower * 100)
    radius = max(20, math.ceil(lower * .01) + 2)
    fence = next((c / 100 for c in range(center + radius, max(0, center - radius - 1), -1)
                  if at(c / 100)["defense"]), None)

    def calm(price):
        return volatility(prices, k, price)[0] < threshold

    # 波动门槛可能在涨跌两侧都触发。先扫网格，再二分细化每个交点。
    grid = [prices[-1] * (.92 + i * .001) for i in range(161)]
    crossings = []
    for a, b in zip(grid, grid[1:]):
        left = calm(a)
        if calm(b) == left:
            continue
        for _ in range(48):
            mid = (a + b) / 2
            if calm(mid) == left:
                a = mid
            else:
                b = mid
        crossings.append((a + b) / 2)
    edges = (lower, upper, ma20, deduct, peak * .9, *crossings)
    breaks = sorted({grid[0], grid[-1], *(x for x in edges if grid[0] < x < grid[-1])})
    intervals = []
    for a, b in zip(breaks, breaks[1:]):
        state = at((a + b) / 2)["state"]
        if intervals and intervals[-1]["state"] == state:
            intervals[-1]["hi"] = b
        else:
            intervals.append(dict(lo=a, hi=b, state=state))
    for segment in intervals:
        for side in ("lo", "hi"):
            point = round(segment[side] * 100)
            cents = [c / 100 for c in range(point - 2, point + 3)
                     if grid[0] <= c / 100 <= grid[-1] and segment["lo"] - 1e-8 <= c / 100 <= segment["hi"] + 1e-8
                     and at(c / 100)["state"] == segment["state"]]
            segment[side + "_cent"] = (min(cents) if side == "lo" else max(cents)) if cents else None
    return dict(lower=lower, upper=upper, ma20=ma20, up_above=deduct, repair_ceiling=peak * .9,
                defense_last_cent=fence, vol_roots=crossings, intervals=intervals)


def build_deduction_radar(symbol, dates, closes, *, peak=None, vol_threshold=30.0):
    """只接受已完成的日线，预演从下一美股交易日开始。"""
    days = [str(d) for d in dates]
    if (len(closes) < 230 or len(closes) != len(days) or not all(map(_positive, closes))
            or any(a >= b for a, b in zip(days, days[1:]))):
        return dict(symbol=symbol, status="unavailable")
    prices = list(closes[-230:])
    peak = max(max(closes), peak or 0)
    price = prices[-1]
    ma = {str(n): fmean(prices[-n:]) for n in RADAR_PERIODS}
    vol = stdev(math.log(b / a) for a, b in zip(prices[-21:], prices[-20:])) * math.sqrt(252) * 100
    today = _switch(price, ma, peak, price > prices[-21], vol, vol_threshold)
    today.update(date=days[-1], peak=peak, gap=price - today["lower"], dd=(price / peak - 1) * 100,
                 fall_pct=(today["lower"] / price - 1) * 100, **{"ma" + n: v for n, v in ma.items()})
    future = []
    day = date.fromisoformat(days[-1])
    for k in range(1, 11):
        day += timedelta(days=1)
        while day.weekday() >= 5 or day.isoformat() in US_MARKET_HOLIDAYS:
            day += timedelta(days=1)
        removed = {str(n): dict(day=days[-n + k - 1], price=prices[-n + k - 1]) for n in RADAR_PERIODS}
        future.append(dict(k=k, day=day.isoformat(), removed=removed,
                           **_boundaries(prices, peak, k, vol_threshold)))
    return dict(status="ready", symbol=symbol, today=today, history=prices, dates=days[-30:],
                vol_threshold=vol_threshold, future=future)


def native_qqqm_bars(chart, cutoff):
    """只读同一份原生日线。日期同时受本地确认时间、数据源收盘时间限制。"""
    try:
        meta = chart["meta"]
        if meta.get("symbol") != "QQQM" or meta.get("dataGranularity", "1d") != "1d":
            return []
        last = min(cutoff, last_source_close(meta))
        quote_data = chart["indicators"]["quote"][0]
        rows = {}
        for i, stamp in enumerate(chart["timestamp"]):
            day = datetime.fromtimestamp(stamp, NY).date()
            if day > last or day.weekday() >= 5 or day.isoformat() in US_MARKET_HOLIDAYS:
                continue
            bar = {"date": day.isoformat()}
            for key in ("open", "high", "low", "close", "volume"):
                values = quote_data.get(key) or []
                bar[key] = values[i] if i < len(values) else None
            rows[day] = bar
        closes = {d: b["close"] for d, b in rows.items() if _positive(b["close"])}
        opens = {d: b["open"] for d, b in rows.items() if _positive(b["open"])}
        confirmed = confirmed_close_from_meta(meta, closes, opens=opens, max_delay_seconds=5)
        if confirmed:
            rows[confirmed[0]]["close"] = confirmed[1]
        return [rows[d] for d in sorted(rows) if _positive(rows[d]["close"])]
    except (KeyError, IndexError, TypeError, ValueError, AttributeError, OverflowError, OSError):
        return []


def water_zone(price, ma20, ma60, ma120):
    if price >= ma20:
        return dict(label="水面之上", note="站上 20 日均线，现价高于或等于近一个月的平均成本。")
    if price >= ma60:
        return dict(label="浅水回踩区", note="跌回 20 日线下，仍在 60 日线上，短线有所回落。")
    if price >= ma120:
        return dict(label="中浅水区", note="跌回 60 日线下，仍守住 120 日线，回落幅度更大。")
    return dict(label="深水区", note="跌破 120 日均线，现价低于近半年的平均成本。")


def _clock(prices, length):
    center = (length - 1) / 2
    cov = math.fsum((i - center) * math.log(c) for i, c in enumerate(prices[-length:]))
    slope = 252 * cov * 12 / (length * (length * length - 1))
    theta = math.degrees(math.atan((abs(slope) / math.log(1.5)) ** 1.24))
    angle = math.copysign(theta, slope)
    bucket = 4 if angle > 60 else 3 if angle >= 15 else 0 if angle < -60 else 1 if angle <= -15 else 2
    labels = ("5:00–6:00 加速暴跌", "3:30–5:00 稳定下跌", "2:30–3:30 横向整理",
              "1:00–2:30 稳定上涨", "12:00–1:00 加速上涨")
    return dict(angle=angle, slope=slope, bucket=bucket, label=labels[bucket])


def _profile(bars):
    """每天的量按价格重叠长度分摊，从主峰向相邻量较大的一侧扩到七成。"""
    data = bars[-252:]
    low = min(b["low"] for b in data)
    high = max(b["high"] for b in data)
    width = (high - low) / 48
    bins = 48 if width else 1
    mass = [0.] * bins

    def index(price):
        return min(bins - 1, max(0, int((price - low) / width))) if width else 0

    def center(j):
        return low + (j + .5) * width

    for bar in data:
        a, b, volume = bar["low"], bar["high"], bar["volume"]
        first, last = index(a), index(b)
        if first == last:
            mass[first] += volume
        else:
            for j in range(first, last + 1):
                overlap = min(b, low + (j + 1) * width) - max(a, low + j * width)
                mass[j] += volume * max(0, overlap) / (b - a)
    total = math.fsum(mass)
    peak = max(range(bins), key=mass.__getitem__)
    left = right = peak
    acc = mass[peak]
    while acc < .7 * total and (left > 0 or right < bins - 1):
        if right == bins - 1 or (left and mass[left - 1] >= mass[right + 1]):
            left -= 1
            acc += mass[left]
        else:
            right += 1
            acc += mass[right]
    peaks = [center(j) for j, v in enumerate(mass) if v >= .3 * mass[peak]
             and (not j or v > mass[j - 1]) and (j == bins - 1 or v >= mass[j + 1])]
    price = data[-1]["close"]
    i = index(price)
    fraction = min(1, max(0, (price - low - i * width) / width)) if width else .5
    below = min(100, 100 * (math.fsum(mass[:i]) + mass[i] * fraction) / total)
    return dict(low=low, high=high, width=width, volumes=mass, poc=center(peak), peaks=peaks,
                val=low + width * left, vah=low + width * (right + 1), value_pct=acc / total * 100,
                below_pct=below, above_pct=100 - below, mode="下山" if below >= 50 else "爬山",
                support=sorted((p for p in peaks if p <= price), reverse=True),
                resistance=sorted(p for p in peaks if p > price), count=len(data))


def valid_ohlcv(bar):
    return (all(_positive(bar.get(key)) for key in ("open", "high", "low", "close", "volume"))
            and bar["low"] <= min(bar["open"], bar["close"]) <= max(bar["open"], bar["close"]) <= bar["high"])


# Extend the shared calendar to cover both the chart and its warmup.
_CHART_CLOSURES = US_MARKET_HOLIDAYS | {
    "2023-01-02", "2023-01-16", "2023-02-20", "2023-04-07", "2023-05-29",
    "2023-06-19", "2023-07-04", "2023-09-04", "2023-11-23", "2023-12-25",
    "2024-01-01", "2024-01-15", "2024-02-19", "2024-03-29", "2024-05-27",
    "2024-06-19", "2024-07-04", "2024-09-02", "2024-11-28", "2024-12-25",
}


def build_chart_series(bars, *, max_bars=756, warmup=200, include_profile=False):
    """Pack completed sessions without rounding the inputs to the profile or clocks."""
    def iso_day(bar):
        try:
            day = bar["date"]
            return (day if type(day) is date else date.fromisoformat(day)).isoformat()
        except (KeyError, TypeError, ValueError):
            return None

    def adjacent(day, before):
        if not day or day >= before:
            return False
        cursor = min(date.fromisoformat(before), date(2031, 1, 1)) - timedelta(days=1)
        while cursor.year >= 2023 and cursor.isoformat() > day:
            if cursor.weekday() < 5 and cursor.isoformat() not in _CHART_CLOSURES:
                return False
            cursor -= timedelta(days=1)
        return True

    try:
        max_bars, warmup = min(max_bars, 756), min(warmup, 200)
        if not bars or min(len(bars), max_bars) < 60 or warmup < 0:
            return None
        window = bars[-max_bars:]
        compact = []
        for bar in window:
            day = iso_day(bar)
            if not day or (compact and not adjacent(compact[-1][0], day)) or not valid_ohlcv(bar):
                return None
            prices = [round(bar[key], 2) for key in ("open", "high", "low", "close")]
            compact.append([day, *prices, int(round(bar["volume"]))])

        # A gap ends the usable prefix. Never skip it and shift earlier closes forward.
        prefix = []
        before = compact[0][0]
        lookback = max(warmup, 252 - len(window)) if include_profile else warmup
        for bar in reversed(bars[-max_bars - lookback:-max_bars]):
            day = iso_day(bar)
            if not adjacent(day, before) or not _positive(bar.get("close")):
                break
            prefix.append(bar["close"])
            before = day

        result = dict(bars=compact, warmup_closes=[round(float(c), 2) for c in reversed(prefix[:warmup])])
        if include_profile:
            closes = prefix[::-1] + [b["close"] for b in window]
            result["profile"] = _profile(window)
            json.dumps(result["profile"], allow_nan=False)
            result["clock"] = {str(n): _clock(closes, n) for n in (252, 60) if len(closes) >= n}
        return result
    except (KeyError, IndexError, TypeError, ValueError, AttributeError, ArithmeticError):
        return None


def _events(bars):
    """三根构造剔除包含线，越界后的五日窗口用自然日线，事件只记在确认日。"""
    effective = []
    active, pending = {}, {}
    events = []
    for i, bar in enumerate(bars):
        prev = effective[-1] if effective else None
        inside = prev and bar["high"] <= prev["high"] and bar["low"] >= prev["low"]
        for name, extreme, other, sign in (("破底翻", "low", "high", -1), ("假突破", "high", "low", 1)):
            if name in pending:
                pivot, broken = pending[name]
                if i - broken > 5:
                    del pending[name]
                elif sign * (bar["close"] - pivot[extreme]) < 0:
                    if i >= len(bars) - 756:
                        events.append(dict(day=str(bar["date"]), name=name, price=pivot[extreme],
                                           pivot=str(pivot["date"]), broken=str(bars[broken]["date"])))
                    del pending[name]
            if name in active and sign * (bar[extreme] - active[name][extreme]) > 0:
                pending[name] = active.pop(name), i
            if not inside and len(effective) == 2:
                first = effective[0]
                if (sign * (prev[extreme] - first[extreme]) < 0
                        and sign * (bar[other] - prev[other]) < 0 and sign * (bar[other] - first[other]) < 0
                        and sign * (bar[extreme] - first[extreme]) <= 0):
                    active[name] = first
        if not inside:
            effective = effective[-1:] + [bar]
    return events


def build_qqqm_terrain(bars):
    note = "仅作单笔微择时参考，不改动方案 A2 主节奏"
    missing = dict(status="unavailable", note=note, reason="原生 QQQM 日线或成交量不足，暂不绘制地形。")
    if not bars or len(bars) < 260:
        return missing
    try:
        for i, bar in enumerate(bars):
            if (not all(_positive(bar[key]) for key in ("open", "high", "low", "close", "volume"))
                    or not bar["low"] <= min(bar["open"], bar["close"]) <= max(bar["open"], bar["close"]) <= bar["high"]
                    or (i and bar["date"] <= bars[i - 1]["date"])):
                return missing
        prices = [b["close"] for b in bars]
        price = prices[-1]
        dual = {}
        for n in PERIODS:
            prev, ema = _ema(prices, n)[-2:]
            up = price > prices[-n - 1] and price > prev and price >= ema
            down = price < prices[-n - 1] and price < prev and price <= ema
            first, last = prices[-n], prices[-n + 9]
            dual[str(n)] = dict(ma=fmean(prices[-n:]), ema=ema, color="绿" if up else "黑" if down else "灰",
                                slope="爬坡" if last > first else "下坠" if last < first else "走平")
        return dict(status="ready", date=str(bars[-1]["date"]), price=price, dual=dual,
                    water_zone=water_zone(price, *(dual[str(n)]["ma"] for n in PERIODS)),
                    clock={str(n): _clock(prices, n) for n in (252, 60)}, profile=_profile(bars),
                    events=_events(bars), note=note)
    except (KeyError, TypeError, IndexError, ValueError, ArithmeticError):
        return missing


MACRO_SYMBOLS = {"DXY": "DX-Y.NYB", "US10Y": "^TNX", "US3M": "^IRX",
                 "OIL": "CL=F", "GOLD": "GC=F", "COPPER": "HG=F"}
MACRO_NOTE = "纯宏观流动性背景板，绝不替代现行 BAA10Y/NFCI 信用双灯主门禁"
DIRECTIONS = {"DXY": ("美元走强", "美元走弱"), "US10Y": ("长端利率上行", "长端利率下行"),
              "spread": ("期限差扩大", "期限差收窄"), "oil": ("油相对黄金走强", "油相对黄金走弱"),
              "copper": ("铜相对黄金走强", "铜相对黄金走弱")}


def _fetch_macro(symbol, cutoff):
    chart = None
    last_err = None
    for host in ("query1.finance.yahoo.com", "query2.finance.yahoo.com"):
        url = f"https://{host}/v8/finance/chart/{quote(symbol, safe='')}?range=10y&interval=1d"
        try:
            with urlopen(Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=8, context=_SSL_CTX) as response:
                chart = json.load(response)["chart"]["result"][0]
            break
        except Exception as err:
            last_err = err
    if chart is None:
        raise last_err or ValueError("宏观行情抓取失败")
    meta = chart["meta"]
    if meta["symbol"] != symbol or meta.get("dataGranularity", "1d") != "1d":
        raise ValueError("宏观标的或周期不符")
    # 各市场收盘时刻不同。当天交易尚未结束时，排除最后一根盘中报价。
    stamp = meta["regularMarketTime"]
    source_day = datetime.fromtimestamp(stamp, NY).date()
    period = meta.get("currentTradingPeriod", {}).get("regular", {})
    if period.get("start", stamp + 1) <= stamp < period.get("end", stamp):
        source_day -= timedelta(days=1)
    last = min(source_day, cutoff)
    closes = chart["indicators"]["quote"][0]["close"]
    values = {}
    for ts, value in zip(chart["timestamp"], closes, strict=True):
        day = datetime.fromtimestamp(ts, NY).date()
        if day <= last and _positive(value):
            values[day.isoformat()] = value
    return values


def _cached_macro(key, folder, now, cutoff, force):
    cache = folder / (key + ".json")
    previous = {}
    try:
        saved = json.loads(cache.read_text(encoding="utf-8"))
        checked = datetime.fromisoformat(saved["checked"])
        if checked <= now:
            previous = {d: v for d, v in saved["values"].items() if date.fromisoformat(d) <= cutoff and _positive(v)}
            if previous and not force and now - checked < timedelta(hours=6):
                return previous, "cached"
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        pass
    try:
        values = _fetch_macro(MACRO_SYMBOLS[key], cutoff)
        if not values or (previous and (max(values) < max(previous) or len(values) < min(61, len(previous)))):
            raise ValueError("宏观读数暂缺或早于缓存")
    except Exception:
        return previous, "stale" if previous else "unavailable"
    try:
        folder.mkdir(parents=True, exist_ok=True)
        temp = cache.with_suffix(".tmp")
        temp.write_text(json.dumps(dict(checked=now.isoformat(), values=values), allow_nan=False), encoding="utf-8")
        temp.replace(cache)
    except (OSError, ValueError):
        pass
    return values, "fresh"


def _indicator(key, values):
    days = sorted(values)
    last = values[days[-1]]
    absolute = key in ("US10Y", "spread")

    def change(n):
        if len(days) <= n:
            return None
        prev = values[days[-n - 1]]
        return last - prev if absolute else (last / prev - 1) * 100

    delta = change(60 if key in ("oil", "copper") else 20)
    label = "历史不足" if delta is None else DIRECTIONS[key][int(delta < 0)] if delta else "持平"
    if key == "spread":
        label += "，倒挂" if last < 0 else "，未倒挂"
    return dict(date=days[-1], first=days[0], n=len(days), value=last, change20=change(20), change60=change(60),
                percentile=100 * sum(v <= last for v in values.values()) / len(days),
                change_unit="个百分点" if absolute else "%", label=label)


def _macro_panel(raw, qqq_dates, qqq_closes):
    series = {k: raw[k] for k in ("DXY", "US10Y")}
    for key, a, b in (("spread", "US10Y", "US3M"), ("oil", "OIL", "GOLD"), ("copper", "COPPER", "GOLD")):
        series[key] = {d: raw[a][d] - raw[b][d] if key == "spread" else raw[a][d] / raw[b][d]
                       for d in raw[a].keys() & raw[b].keys()}
    cards = {k: _indicator(k, v) for k, v in series.items() if v}
    changes = {}
    for key in ("DXY", "US10Y", "spread"):
        values = series[key]
        days = sorted(values)
        changes[key] = {d: values[d] - values[days[i - 20]] for i, d in enumerate(days) if i >= 20}

    def squeeze(day):
        return (changes["DXY"][day] > 0 and changes["US10Y"][day] > 0
                and (changes["spread"][day] < 0 or series["spread"][day] < 0))

    # 各列用各自前 20 个有效读数，背离则要求三项变化和 QQQ 同日可见。
    common = set.intersection(*(set(v) for v in changes.values()))
    latest = max(common, default=None)
    idx = {str(d): i for i, d in enumerate(qqq_dates) if i >= 20}
    synced = max(common & idx.keys(), default=None)
    ret = None
    if synced:
        i = idx[synced]
        ret = (qqq_closes[i] / qqq_closes[i - 20] - 1) * 100
    return dict(cards=cards, latest=latest, squeeze=squeeze(latest) if latest else None, synced=synced,
                sync_squeeze=squeeze(synced) if synced else None, qqq20=ret,
                divergence=ret is not None and ret > 0 and squeeze(synced))


def collect_lei_macro_panel(qqq_dates, qqq_closes, cache_dir, now, *, force=False):
    """六个独立缓存并行更新，任一数据源失败均不影响交易快照。"""
    panel = dict(role="observe_only", note=MACRO_NOTE, status="unavailable", cards={}, divergence=False)
    try:
        cutoff = expected_close(now)
        with ThreadPoolExecutor(max_workers=6) as pool:
            futures = {k: pool.submit(_cached_macro, k, Path(cache_dir), now, cutoff, force) for k in MACRO_SYMBOLS}
            raw, sources = {}, {}
            for k, future in futures.items():
                try:
                    raw[k], sources[k] = future.result()
                except Exception:
                    raw[k], sources[k] = {}, "unavailable"
        result = _macro_panel(raw, qqq_dates, qqq_closes)
        json.dumps(result, allow_nan=False)
        status = "ready" if len(result["cards"]) == 5 else "partial" if result["cards"] else "unavailable"
        panel.update(result, sources=sources, status=status)
    except Exception:
        panel["reason"] = "宏观数据暂不可用，信用双灯独立运行。"
    return panel


def _odds_number(value):
    return round(value, 2) if type(value) in (int, float) and math.isfinite(value) else None


def _prefix_signal(series, index):
    """Approximate a missing weekly reading using base NAV through the signal close only."""
    if index is None or index < 199:
        return {}
    prices = [row[2] for row in series[:index + 1]]
    if not all(map(_positive, prices)):
        return {}
    returns = [math.log(b / a) for a, b in zip(prices[-21:], prices[-20:])]
    return dict(vol20=stdev(returns) * math.sqrt(252) * 100,
                dev200=(prices[-1] / fmean(prices[-200:]) - 1) * 100,
                dd=(prices[-1] / max(prices) - 1) * 100)


def _entry_rounds(replay, signals, as_of):
    series = [point for point in replay["series"] if point[0] <= as_of]
    positions = {}
    for i, point in enumerate(series):
        if date.fromisoformat(point[0]).isoformat() != point[0] or (i and point[0] <= series[i - 1][0]):
            raise ValueError("Unordered replay sessions")
        positions[point[0]] = i
    openings = {d["signal_date"]: d for d in replay["decisions"]
                if d.get("v2_action") == "open" and d["signal_date"] <= as_of}
    rounds = []
    for row in replay["rounds"]:
        sig, start, end = row["open_signal_date"], row["start_date"], row["end_date"]
        if sig > as_of or end > as_of or start > as_of:
            continue
        if not sig < start <= end or date.fromisoformat(sig).isoformat() != sig:
            raise ValueError("Invalid entry chronology")
        entry = openings.get(sig, {})
        signal = signals.get(sig) or _prefix_signal(series, positions.get(sig))
        kind = entry.get("v2_entry_kind")
        if kind is None and type(signal.get("repair")) is bool:
            kind = "repair" if signal["repair"] else "trend"
        rounds.append(dict(
            sig=sig, start=start, end=end, status="open" if row["status"] == "active" else row["status"],
            kind=kind, cap=entry.get("v2_entry_cap"), vol20=_odds_number(signal.get("vol20")),
            dev200=_odds_number(signal.get("dev200")), dd=_odds_number(signal.get("dd")),
            strat_ret=_odds_number(row.get("strategy_return")), base_ret=_odds_number(row.get("base_return")),
            excess=_odds_number(row.get("excess_vs_base")), hold_days=positions[end] - positions[start],
        ))
    return rounds, series[-61][0] if len(series) >= 61 else None


def _summarize_odds(subset, *, prior=None, kappa=8.0):
    """Summarize closed rounds. Keep full precision until each statistic is reported."""
    n = len(subset)
    excess = [r["excess"] for r in subset]
    absolute = [r["strat_ret"] for r in subset]
    whipsaws = [r for r in subset if r["hold_days"] <= 20 and r["excess"] <= 0]

    def sides(values):
        return [x for x in values if x > 0], [-x for x in values if x < 0]

    def average(values):
        if not n:
            return None
        return fmean(values) if values else 0.

    gains, losses = sides(excess)
    abs_gains, abs_losses = sides(absolute)
    wins = len(gains)
    avg_win, avg_loss = average(gains), average(losses)
    rate = wins * 100 / n if n else None
    ev = fmean(excess) if n else None
    result = dict(
        n=n, wins=wins, losses=n - wins, win_rate=round(rate, 1) if n else None,
        abs_win_rate=round(len(abs_gains) * 100 / n, 1) if n else None,
        avg_win=_odds_number(avg_win), avg_loss=_odds_number(avg_loss),
        abs_avg_win=_odds_number(average(abs_gains)), abs_avg_loss=_odds_number(average(abs_losses)),
        pl_ratio=round(avg_win / avg_loss, 2) if avg_loss else None,
        omega=round(math.fsum(gains) / math.fsum(losses), 2) if losses else None,
        ev=_odds_number(ev), abs_ev=round(fmean(absolute), 2) if n else None,
        median=round(median(excess), 2) if n else None,
        worst_excess=min(excess, default=None), best_excess=max(excess, default=None),
        worst_abs=min(absolute, default=None), best_abs=max(absolute, default=None),
        whipsaw20_pct=round(len(whipsaws) * 100 / n, 1) if n else None,
        conf="全期基准" if n >= 50 else "较充分样本" if n >= 25 else "中小样本" if n >= 10 else "极小样本",
        examples=[],
    )
    if not n:
        return result
    if prior is not None:
        w = n / (n + kappa)
        result.update(shrunk_win_rate=round(w * rate + (1 - w) * prior["win_rate"], 1),
                      shrunk_ev=round(w * ev + (1 - w) * prior["ev"], 2))

    cases = [max(subset, key=lambda r: r["sig"])]
    if wins:
        cases.append(max(subset, key=lambda r: r["excess"]))
    if losses or whipsaws:
        short_losses = [r for r in whipsaws if r["excess"] < 0]
        cases.append(min(short_losses or subset, key=lambda r: r["excess"]))
    by_date = {r["sig"]: r for r in cases}
    result["examples"] = [{key: by_date[sig][key] for key in ("sig", "strat_ret", "excess", "hold_days")}
                          for sig in sorted(by_date, reverse=True)]
    return result


def _current_entry(qqq):
    close = qqq["close"]
    weekly = next((r for r in reversed(qqq.get("weekly") or []) if r.get("date", "") <= close["date"]), {})
    plan = qqq.get("financing_plan") or {}
    usd = (plan.get("usd") or {}) if plan.get("date", "") <= close["date"] else {}
    state = close.get("state")
    if state == "可开" or (not state and close.get("start")):
        state = "可开"
    elif state in ("持有不新开", "仅持有") or (not state and close.get("keep")):
        state = "仅持有"
    else:
        state = "关闭"
    kind = None
    if state == "可开":
        if "repair" in close:
            kind = "repair" if close["repair"] else "trend"
        else:
            kind = usd.get("kind") or ("repair" if weekly.get("repair") else "trend")
    vol = _odds_number(close.get("volatility"))
    dev = _odds_number(close.get("deviation"))
    threshold = close.get("threshold", 30.)
    high = vol is not None and vol >= 25
    near = dev is not None and dev <= 3
    if state == "可开":
        tag = "borderline_open" if high or kind == "repair" or near else "steady_open"
    else:
        tag = "hold_band" if state == "仅持有" else "risk_off"
    return dict(date=close.get("date"), state=state, kind=kind, cap=usd.get("cap"),
                vol20=vol, vol_margin=round(threshold - vol, 2) if vol is not None else None,
                dev200=dev, drawdown=_odds_number(close.get("drawdown")), light_state=usd.get("light_state"),
                is_vol_edge=high, is_extreme_vol_edge=vol is not None and vol >= 27,
                is_pos_edge=near, regime_tag=tag)


def _entry_buckets(closed, current):
    base = _summarize_odds(closed)
    # Shrink toward the unrounded baseline, not its display values.
    prior = None
    if closed:
        prior = dict(win_rate=100 * base["wins"] / len(closed), ev=fmean(r["excess"] for r in closed))

    def bucket(label, rows):
        return dict(label=label, **_summarize_odds(rows, prior=prior))

    kind = current["kind"] or "trend"
    path = "深跌修复" if kind == "repair" else "趋势开仓"
    same = [r for r in closed if r["kind"] == kind]
    vol = current["vol20"]
    known = [r for r in closed if r["vol20"] is not None]
    if vol is None:
        vol_label, band = "波动读数不足", []
    elif vol >= 27:
        vol_label, band = "波动 ≥ 27% 极限擦边", [r for r in known if r["vol20"] >= 27]
    elif vol >= 25:
        vol_label, band = "波动 ≥ 25% 高波边缘", [r for r in known if r["vol20"] >= 25]
    elif vol >= 20:
        vol_label, band = "波动 20–25% 中等区", [r for r in known if 20 <= r["vol20"] < 25]
    else:
        vol_label, band = "波动 < 20% 平静区", [r for r in known if r["vol20"] < 20]

    near = current["is_pos_edge"]
    pos_label = "年线下方或刚站上（≤+3%）" if near else "站稳年线上方（>+3%）"
    position = [r for r in closed if r["dev200"] is not None and (r["dev200"] <= 3) == near]
    if current["dev200"] is None:
        pos_label, position = "年线偏离读数不足", []
    label, candidates = (path, same) if current["state"] == "可开" else (pos_label, position)
    high = current["is_vol_edge"]
    strict = [r for r in candidates if r["vol20"] is not None and (r["vol20"] >= 25) == high]
    label += "且波动 ≥ 25%" if high else "且波动 < 25%"
    if vol is None:
        label, strict = vol_label, []
    return dict(all=dict(label="全部历史开仓", **base), same_kind=bucket(path, same),
                vol_band=bucket(vol_label, band), pos_band=bucket(pos_label, position),
                strict_match=bucket(label, strict))


def build_entry_odds(qqq, replay_signals=None, *, as_of=None):
    """Join weekly features to the longest ledger before the mobile snapshot drops daily marks."""
    try:
        day = qqq["close"]["date"]
        if as_of is None:
            as_of = day
        close_day = date.fromisoformat(as_of)
        if as_of != day or close_day.isoformat() != as_of or not _is_us_trading_day(close_day):
            return None
        margin = qqq.get("margin") or {}
        source = "extended" if margin.get("extended_replay") else "full"
        replay = margin.get(source + "_replay") or {}
        if not replay.get("rounds"):
            return None
        rounds, mature_through = _entry_rounds(replay, (replay_signals or {}).get(source) or {}, as_of)
        closed = [r for r in rounds if r["status"] == "closed"]
        current = _current_entry(qqq)
        result = dict(rounds=rounds, current=current, buckets=_entry_buckets(closed, current),
                      mature_through_60d=mature_through)
        json.dumps(result, allow_nan=False)
        return result
    except (KeyError, IndexError, TypeError, ValueError, AttributeError, ArithmeticError):
        return None


_FORECAST_WINDOWS = {5: "下周周检 (1周)", 20: "1 个月 (4周)", 60: "1 季度 (12周)"}
_NEUTRAL_PATHS = 3000


def _forecast_iv(day, changes, stress, factors):
    """Use only option observations available for this close."""
    stress = stress if isinstance(stress, dict) else {}
    factors = factors if isinstance(factors, dict) else {}
    series = stress.get("series")
    stale = stress.get("state") == "stale" or stress.get("error") or stress.get("stale")

    def current(value, stamp):
        if _positive(value) and (stamp == day or (not stamp and not stale)):
            return value

    def quote(key):
        row = series.get(key) if isinstance(series, dict) else None
        if isinstance(row, dict):
            return current(row.get("value"), row.get("date"))

    vix, vix3m = quote("vix"), quote("vix3m")
    vxn = current(factors.get("vxn_iv_pct"), factors.get("vxn_date") or factors.get("vix_date"))
    if not vxn or not 5 < vxn < 120 or factors.get("stale"):
        vxn = None
    if vxn:
        source, label = "vxn", f"纳指期权 VXN {vxn:.2f}%"
        iv30 = vxn
        iv90 = vxn * min(1.5, max(.75, vix3m / vix)) if vix and vix3m else vxn
    elif vix:
        source, label = "vix_proxy", f"标普期权 VIX {vix:.2f} 折算"
        iv30 = iv90 = vix * 1.25
    else:
        source, label = "hist60", "期权暂缺 · 改用近60日历史波动标尺"
        iv30 = iv90 = min(45., max(15., stdev(changes[-60:]) * math.sqrt(252) * 100))
    meta = dict(iv_source=source, iv_label=label, vxn=vxn, vix=vix, vix3m=vix3m)
    return meta, min(.50, max(.12, iv30 / 100)), min(.50, max(.12, iv90 / 100))


def _forecast_regime(qqq):
    close = qqq["close"]
    weekly = next((row for row in reversed(qqq.get("weekly") or []) if row.get("date", "") <= close["date"]), {})
    plan = qqq.get("financing_plan") or {}
    if plan.get("date", "") > close["date"]:
        plan = {}
    usd = plan.get("usd") or {}
    signal = close if "state" in close or "start" in close or "keep" in close else weekly
    comp = (close.get("compression") or weekly.get("compression") or plan.get("compression")
            or usd.get("compression") or {})
    trend_cap = {"tight": V32_TREND_TIGHT_CAP, "wide": V32_TREND_WIDE_CAP}.get(comp.get("state"), .65)
    light = (usd.get("light_state") or (plan.get("macro") or {}).get("state")
             or close.get("light_state") or weekly.get("light_state"))
    if light not in ("green", "red"):
        raise ValueError("Unconfirmed credit lights")
    discount = .20 if light == "red" else 0.
    kind = usd.get("kind")
    if kind not in ("repair", "trend"):
        if signal.get("state") == "可开" or signal.get("start"):
            kind = "repair" if signal.get("repair", weekly.get("repair")) else "trend"
        elif signal.get("state") in ("持有不新开", "仅持有") or signal.get("keep"):
            return "hold_band", 1.65, 1 + trend_cap, discount
        elif signal.get("state") in ("关", "关闭") or signal.get("keep") is False:
            return "risk_off", 1., 1 + trend_cap, discount
        else:
            raise ValueError("Missing financing state")
    cap = usd.get("cap")
    if not _positive(cap) and not (usd.get("kind") == kind and cap == 0):
        cap = (.75 if kind == "repair" else trend_cap) - discount
    return kind + "+" + light, 1 + cap, 1 + trend_cap, discount


def _forecast_samples(replay, day, regime):
    """Index complete forward windows by execution close or weekly signal close."""
    positions, prices = {}, []
    previous = None
    for row in replay["series"]:
        if row[0] > day:
            break
        if (previous and row[0] <= previous) or not _positive(row[2]):
            raise ValueError("Invalid base NAV history")
        previous = row[0]
        positions[previous] = len(prices)
        prices.append(row[2])
    returns = [math.log(b / a) for a, b in zip(prices, prices[1:])]
    decisions = replay["decisions"]
    if regime in ("hold_band", "risk_off"):
        states = ("仅持有", "持有不新开") if regime == "hold_band" else ("关", "关闭")
        ordered = sorted(decisions, key=lambda d: d["signal_date"])

        def spaced(only_matching):
            starts = []
            for row in ordered:
                i = positions.get(row["signal_date"])
                if i is None or i + 60 > len(returns) or (starts and i - starts[-1] < 20):
                    continue
                if not only_matching or row.get("signal_state") in states:
                    starts.append(i)
            return starts

        return returns, spaced(False), spaced(True)

    openings = {d["signal_date"]: (d.get("v2_entry_kind"), d.get("v2_light_state"))
                for d in decisions if d.get("v2_action") == "open"}
    key = tuple(regime.split("+"))
    base, same = [], []
    for row in replay.get("rounds") or []:
        if row.get("status") != "closed" or row["end_date"] > day:
            continue
        signal, start = row["open_signal_date"], row["start_date"]
        i = positions.get(start)
        if i is None or i + 60 > len(returns) or not signal < start <= row["end_date"]:
            continue
        base.append(i)
        if openings.get(signal) == key:
            same.append(i)
    return returns, base, same


def _forecast_draws(returns, base, same, weight, rng, sig30, sig90, n_sim):
    """Center each phase on its pool mean, preserving variation between weeks."""
    # Realized shocks already survive in the rolling price window, not in new draws.
    targets = [sig30] * 60
    if sig90 != sig30:
        for day in range(21, 61):
            w = (day - 20) / 40
            targets[day - 1] = sig30 * (1 - w) + sig90 * w

    def pool(starts, lo, hi, prior=None):
        values = [r for i in starts for r in returns[i + lo:i + hi]]
        mu = fmean(values)
        vol = max(.08, stdev(values) * math.sqrt(252))
        adj_mu = mu if prior is None else prior + .80 * (mu - prior)
        blocks = [tuple(r - mu for r in values[j:j + 5]) for j in range(0, len(values), 5)]
        scales = [min(1.75, max(.55, target / vol)) for target in targets]
        return blocks, adj_mu, scales

    phases = []
    for lo, hi in ((0, 20), (20, 60)):
        baseline = pool(base, lo, hi)
        conditional = pool(same, lo, hi, baseline[1]) if same else baseline
        phases.extend([(baseline, conditional)] * ((hi - lo) // 5))

    for i in range(max(n_sim, _NEUTRAL_PATHS)):
        path, neutral = [], []
        for week, (baseline, conditional) in enumerate(phases):
            blocks, drift, scales = conditional if rng.random() < weight else baseline
            block = rng.choice(blocks)
            if i < n_sim:
                path.extend(drift + shock * scales[j] for j, shock in enumerate(block, week * 5))
            if i < _NEUTRAL_PATHS:
                neutral.extend(shock * scales[j] for j, shock in enumerate(block, week * 5))
        yield path, neutral


def _first_review_info(day):
    close = date.fromisoformat(day)
    lock = us_week_lock_day(close)
    if lock <= close:
        lock = us_week_lock_day(close + timedelta(weeks=1))
    offset = sum(_is_us_trading_day(close + timedelta(days=i)) for i in range(1, (lock - close).days + 1))
    if not 1 <= offset <= 5:
        raise ValueError("Invalid weekly review offset")
    return offset, lock


def _first_check_offset(day):
    return _first_review_info(day)[0]


def _forecast_path(path, prices, peak, lev, trend_lev, buckets, qqqm=None, *, neutral=False,
                   first_check_offset=5, credit_discount=0., review_bucket=None):
    """Mark each close with the previous leverage, then apply the weekly switch."""
    closes = prices[-200:]
    m_closes = qqqm[-200:] if qqqm else []
    base = strat = 1.
    unlocked = False
    exited_once = False
    first_exit_reason = None
    defense_hit_once = False
    for day, change in enumerate(path, 1):
        gross = math.exp(change)
        base *= gross
        strat *= gross + (lev - 1) * (gross - 1 - .028 / 252)
        price = prices[-1] * base
        peak = max(peak, price)
        closes.append(price)
        if qqqm:
            m_closes.append(qqqm[-1] * base)
        review = day >= first_check_offset and (day - first_check_offset) % 5 == 0
        if neutral:
            if day not in buckets and (not review_bucket or day != first_check_offset):
                continue
        elif day not in buckets and not review:
            continue

        ma = {"20": fmean(closes[-20:]), "200": fmean(closes[-200:])}
        vol = math.sqrt(252 * _variance(closes[-21:])) * 100
        check = _switch(price, ma, peak, price > closes[-21], vol, 30.)
        first = review_bucket if day == first_check_offset else None
        horizon = buckets.get(day)
        if neutral:
            if first is not None:
                first["neutral"] += check["keep"]
            if horizon is not None:
                horizon["neutral"] += check["keep"]
            continue
        reason = None
        if not check["keep"]:
            trend = check["below"] and not check["repair"]
            reason = "both" if trend and vol >= 30 else "trend" if trend else "vol"
        if qqqm:
            # Share the cent-rounded deviation when a review is also a horizon.
            deviation = round((round(m_closes[-1], 2) / round(fmean(m_closes[-200:]), 2) - 1) * 100, 2)
            if review and deviation <= -2.:
                defense_hit_once = True
        if review:
            if lev > 1 and not check["keep"]:
                lev = 1.
                if not exited_once:
                    exited_once = True
                    first_exit_reason = reason
            elif lev == 1 and check["start"]:
                lev = (1.75 if check["repair"] else trend_lev) - credit_discount
                unlocked = True
        if horizon is None and first is None:
            continue
        if horizon is not None:
            horizon["strat"].append(strat)
            horizon["base"].append(base)
            if exited_once and "ever_exits" in horizon:
                horizon["ever_exits"][first_exit_reason] += 1
            if defense_hit_once and "ever_defense" in horizon:
                horizon["ever_defense"] += 1
        for bucket in (first, horizon):
            if bucket is None:
                continue
            bucket["reopen"] += unlocked
            if reason:
                bucket["exits"][reason] += 1
            if qqqm:
                bucket["defense"] += deviation <= -2.


def _forecast_quantiles(navs):
    ordered = sorted(navs)
    result = {}
    for p in (20, 50, 80):
        lo, remainder = divmod((len(ordered) - 1) * p, 100)
        value = ordered[lo]
        if remainder:
            value += (ordered[lo + 1] - value) * remainder / 100
        result["p" + str(p)] = value
    return result


def _forecast_summary(buckets, spot, m_spot, n_sim, review_bucket):
    def returns(sample, quantiles):
        return {k: round((v - 1) * 100, 1) for k, v in dict(quantiles, mean=fmean(sample)).items()}

    def pct(count):
        return round(1000 * count / n_sim) / 10

    def neutral_stay(bucket):
        return round(100 * bucket["neutral"] / _NEUTRAL_PATHS, 1)

    def defense_split(bucket):
        prob = pct(bucket["defense"])
        return prob, round(100 - prob, 1)

    def exit_split(exits):
        # Allocate rounded tenths by largest remainder so the breakdown always adds up.
        exit_ticks = round(sum(exits.values()) * 1000 / n_sim)
        ticks = {k: count * 1000 // n_sim for k, count in exits.items()}
        order = sorted(exits, key=lambda k: exits[k] * 1000 % n_sim, reverse=True)
        for k in order[:exit_ticks - sum(ticks.values())]:
            ticks[k] += 1
        return exit_ticks / 10, {k: v / 10 for k, v in ticks.items()}

    def signals(bucket):
        prob, reasons = exit_split(bucket["exits"])
        return dict(stay_prob=round(100 - prob, 1), reopen_prob=pct(bucket["reopen"]),
                    exit_prob=prob, exit_reasons=reasons)

    review = dict(days=review_bucket["days"], date=review_bucket["date"], **signals(review_bucket),
                  neutral_stay_prob=neutral_stay(review_bucket))
    if m_spot:
        review["qqqm_defense_prob"], review["qqqm_smooth_prob"] = defense_split(review_bucket)
    horizons, neutral, defense = [], {}, []
    for day, bucket in buckets.items():
        base, strat = bucket["base"], bucket["strat"]
        quantiles = _forecast_quantiles(base)

        def prices(close):
            return {k: round(close * v, 2) for k, v in quantiles.items()}

        ever_exit, first_reasons = exit_split(bucket["ever_exits"])
        horizons.append(dict(
            days=day, weeks=day // 5, label=_FORECAST_WINDOWS[day],
            win_prob=pct(sum(s > 1 for s in strat)), beat_base_prob=pct(sum(s > b for s, b in zip(strat, base))),
            ever_exit_prob=ever_exit, ever_exit_reasons=first_reasons,
            **signals(bucket), strat=returns(strat, _forecast_quantiles(strat)),
            base=returns(base, quantiles), price=prices(spot)))
        neutral[f"w{day // 5}_stay_prob"] = neutral_stay(bucket)
        if m_spot:
            prob, smooth = defense_split(bucket)
            defense.append(dict(days=day, weeks=day // 5, defense_prob=prob, smooth_prob=smooth,
                                ever_defense_prob=pct(bucket["ever_defense"]), price=prices(m_spot)))
    return dict(horizons=horizons, neutral_stress=neutral, qqqm_defense=defense or None, next_review=review)


def build_conditional_forecast(qqq, radar, qqqm_radar=None, *, vol_stress=None, qqqm_factors=None, n_sim=10000):
    """Build an observation-only forecast from completed sessions, without global RNG state."""
    try:
        day = qqq["close"]["date"]
        seed = int(day.replace("-", ""))

        def history(node, minimum):
            node = node or {}
            prices = node.get("history") or []
            stamp = (node.get("today") or {}).get("date") or (node.get("dates") or [day])[-1]
            if (node.get("status", "ready") == "ready" and stamp == day
                    and len(prices) >= minimum and all(map(_positive, prices[-minimum:]))):
                return list(prices[-minimum:])

        prices = history(radar, 200)
        if not prices or type(n_sim) is not int or n_sim < 1:
            return None
        qqqm = history(qqqm_radar, 230)
        peak = max(max(prices), (radar.get("today") or {}).get("peak") or 0.)
        regime, init_lev, trend_lev, discount = _forecast_regime(qqq)
        first_check_offset, review_date = _first_review_info(day)
        margin = qqq.get("margin") or {}
        for source in ("extended_replay", "full_replay"):
            replay = margin.get(source)
            if not replay or not replay.get("series") or replay.get("decisions") is None:
                continue
            try:
                changes, base, same = _forecast_samples(replay, day, regime)
            except (KeyError, IndexError, TypeError, ValueError, AttributeError, ArithmeticError):
                continue
            if base:
                break
        else:
            return None
        weight = len(same) / (len(same) + 12.)
        recent = [math.log(b / a) for a, b in zip(prices[-61:], prices[-60:])]
        iv, sig30, sig90 = _forecast_iv(day, recent, vol_stress, qqqm_factors)

        def counts():
            return dict(reopen=0, neutral=0, defense=0, exits=dict(vol=0, trend=0, both=0))

        buckets = {d: dict(strat=[], base=[], ever_exits=dict(vol=0, trend=0, both=0), ever_defense=0, **counts())
                   for d in _FORECAST_WINDOWS}
        review_bucket = dict(days=first_check_offset, date=review_date.isoformat(), **counts())
        draws = _forecast_draws(changes, base, same, weight, Random(seed), sig30, sig90, n_sim)
        for path, neutral in draws:
            if path:
                _forecast_path(path, prices, peak, init_lev, trend_lev, buckets, qqqm,
                               first_check_offset=first_check_offset, credit_discount=discount, review_bucket=review_bucket)
            if neutral:
                _forecast_path(neutral, prices, peak, 1., 1., buckets, neutral=True,
                               first_check_offset=first_check_offset, review_bucket=review_bucket)
        summary = _forecast_summary(buckets, prices[-1], qqqm[-1] if qqqm else None, n_sim, review_bucket)
        result = dict(as_of=day, regime=regime, regime_n=len(same), base_n=len(base),
                      regime_weight_pct=round(100 * weight, 1), n_sim=n_sim, **iv,
                      vol_anchor_pct=round(sig30 * 100, 2), vol_anchor_90_pct=round(sig90 * 100, 2), **summary)
        return result if len(json.dumps(result, allow_nan=False)) < 3000 else None
    except (KeyError, IndexError, TypeError, ValueError, AttributeError, ArithmeticError):
        return None


def build_lei_snapshot(qqq, radar_input, qqqm_chart, cache_dir, now, *, force=False,
                       vol_stress=None, qqqm_factors=None):
    """保留周检与日收盘各自的日期，原生日线缺失时不使用代理价格。"""
    close = qqq["close"]
    weekly = (qqq.get("weekly") or [{}])[-1]
    usd = (qqq.get("financing_plan") or {}).get("usd") or {}
    compression = dict(weekly_date=weekly.get("date"), weekly=weekly.get("compression"),
                       close_date=close["date"], close=close.get("compression"),
                       shadow_c_safe70=usd.get("shadow_c_safe70"))
    dates, closes = radar_input["dates"], radar_input["closes"]
    radar = {"QQQ": build_deduction_radar("QQQ", dates, closes, peak=radar_input.get("peak"))}
    bars = native_qqqm_bars(qqqm_chart, date.fromisoformat(close["date"]))
    if bars and bars[-1]["date"] != close["date"]:
        bars = []
    if len(bars) >= 230:
        radar["QQQM"] = build_deduction_radar("QQQM", [b["date"] for b in bars], [b["close"] for b in bars])
    chart = {}
    for symbol, source in (("QQQ", radar_input.get("bars")), ("QQQM", bars)):
        series = build_chart_series(source, include_profile=symbol == "QQQ")
        if series is not None and series["bars"][-1][0] == close["date"]:
            chart[symbol] = series
    if "vxn_quote" in radar_input:
        quote = radar_input.get("vxn_quote") or {}
        if (isinstance(quote, dict) and isinstance(qqqm_factors, dict)
                and quote.get("date") == close["date"] and quote.get("value") == qqqm_factors.get("vxn_iv_pct")):
            qqqm_factors = dict(qqqm_factors, vxn_date=quote["date"])
        else:
            qqqm_factors = None
    return dict(as_of=close["date"], compression=compression, radar=radar, qqqm_terrain=build_qqqm_terrain(bars),
                macro_panel=collect_lei_macro_panel(dates, closes, cache_dir, now, force=force), chart=chart,
                entry_odds=build_entry_odds(qqq, radar_input.get("replay_signals"), as_of=close["date"]),
                forecast=build_conditional_forecast(qqq, radar["QQQ"], radar.get("QQQM"),
                                                    vol_stress=vol_stress, qqqm_factors=qqqm_factors))


def _audit_anchors(forecast):
    """Reconstruct both targets from the stored option quotes, independent of realized vol."""
    source = forecast.get("iv_source")
    vxn, vix, vix3m = (forecast.get(k) for k in ("vxn", "vix", "vix3m"))
    actual = forecast.get("vol_anchor_pct"), forecast.get("vol_anchor_90_pct")
    detail = f"{source}  30d/90d (%)={actual[0]}/{actual[1]}"
    if source == "vxn" and _positive(vxn) and 5 < vxn < 120:
        ratio = min(1.5, max(.75, vix3m / vix)) if _positive(vix) and _positive(vix3m) else 1.
        targets = vxn, vxn * ratio
    elif source == "vix_proxy" and vxn is None and _positive(vix):
        targets = (1.25 * vix,) * 2
    elif source == "hist60" and vxn is None and vix is None:
        return _positive(actual[0]) and 15 <= actual[0] <= 45 and actual[0] == actual[1], detail
    else:
        return False, detail + "  invalid IV source or quote"
    expected = tuple(round(min(.50, max(.12, value / 100)) * 100, 2) for value in targets)
    return actual == expected, f"{detail}  expected={expected[0]}/{expected[1]}"


def _finite_number(value):
    return type(value) in (int, float) and math.isfinite(value)


def _probability(value):
    return _finite_number(value) and 0 <= value <= 100


def _ordered_quantiles(row, *, price=False):
    if not isinstance(row, dict):
        return False
    lo, mid, hi = (row.get(k) for k in ("p20", "p50", "p80"))
    return (all(map(_finite_number, (lo, mid, hi))) and lo <= mid <= hi
            and (lo > 0 if price else _finite_number(row.get("mean"))))


def _valid_windows(rows):
    return (isinstance(rows, list) and len(rows) == len(_FORECAST_WINDOWS)
            and all(isinstance(row, dict) and row.get("days") == days and row.get("weeks") == days // 5
                    for row, days in zip(rows, _FORECAST_WINDOWS)))


def _valid_exit_split(prob, reasons):
    return (_probability(prob) and isinstance(reasons, dict) and set(reasons) == {"vol", "trend", "both"}
            and all(map(_probability, reasons.values())) and math.isclose(sum(reasons.values()), prob))


def _signal_error(row):
    if not all(_probability(row.get(k)) for k in ("stay_prob", "exit_prob", "reopen_prob")):
        return "probability outside [0, 100]"
    if not math.isclose(row["stay_prob"] + row["exit_prob"], 100.):
        return "stay + exit != 100%"
    if not _valid_exit_split(row["exit_prob"], row.get("exit_reasons")):
        return "invalid exit breakdown"


def _audit_probabilities(forecast, horizons):
    if not _valid_windows(horizons):
        return False, "Expected 5d, 20d and 60d forecasts"
    risk_off = forecast.get("regime") == "risk_off"
    previous = previous_exit = 0.
    for h in horizons:
        label = f"{h['days']}d"
        if not all(_probability(h.get(k)) for k in ("win_prob", "beat_base_prob")):
            return False, f"{label} probability outside [0, 100]"
        if error := _signal_error(h):
            return False, f"{label} {error}"
        if h["reopen_prob"] < previous:
            return False, f"{label} cumulative reopening probability decreased"
        previous = h["reopen_prob"]
        if "ever_exit_prob" in h or "ever_exit_reasons" in h:
            ever = h.get("ever_exit_prob")
            if not _valid_exit_split(ever, h.get("ever_exit_reasons")):
                return False, f"{label} invalid first exit breakdown"
            if ever < previous_exit:
                return False, f"{label} cumulative exit probability decreased"
            if risk_off and ever > h["reopen_prob"]:
                return False, f"{label} exits exceed risk-off reopenings"
            previous_exit = ever
        for key in ("strat", "base", "price"):
            if not _ordered_quantiles(h.get(key), price=key == "price"):
                return False, f"{label} invalid {key} distribution"
    if "next_review" in forecast:
        review = forecast["next_review"]
        if not isinstance(review, dict):
            return False, "Invalid next_review"
        days = review.get("days")
        if type(days) is not int or not 1 <= days <= 5:
            return False, "Invalid next_review offset"
        try:
            lock = date.fromisoformat(review.get("date"))
            close = date.fromisoformat(forecast.get("as_of"))
        except (TypeError, ValueError):
            return False, "Invalid next_review or forecast date"
        if lock.isoformat() != review["date"] or lock <= close:
            return False, "Expected a future ISO next_review date"
        if error := _signal_error(review):
            return False, f"next_review {error}"
        week = horizons[0]
        if review["reopen_prob"] > week["reopen_prob"]:
            return False, "next_review reopen exceeds 5d cumulative probability"
        if (not risk_off and "ever_exit_prob" in week
                and (week["ever_exit_prob"] != review["exit_prob"] or week["ever_exit_reasons"] != review["exit_reasons"])):
            return False, "5d first exits differ from next_review"
        if days == 5 and any(review[k] != week[k] for k in ("stay_prob", "exit_prob", "reopen_prob", "exit_reasons")):
            return False, "next_review signals differ from 5d"
    return True, "5d/20d/60d probabilities, exit breakdowns and quantiles OK"


def _audit_neutral(forecast, horizons):
    neutral = forecast.get("neutral_stress")
    weight = forecast.get("regime_weight_pct")
    if not _valid_windows(horizons) or not isinstance(neutral, dict) or not _probability(weight):
        return False, "Missing neutral comparison or invalid regime weight"
    comparisons = []
    for h in horizons:
        key = f"w{h['weeks']}_stay_prob"
        control, stay = neutral.get(key), h.get("stay_prob")
        if not _probability(control) or not _probability(stay):
            return False, f"Invalid {key}"
        comparisons.append(f"{h['weeks']}w={control}/{stay}")
        strat, base = h.get("strat"), h.get("base")
        if (forecast.get("regime") != "risk_off" and weight > 0
                and isinstance(strat, dict) and isinstance(base, dict)
                and _finite_number(strat.get("mean")) and _finite_number(base.get("mean"))
                and strat["mean"] > base["mean"] and control > stay + 3):
            return False, f"{h['weeks']}w neutral {control}% exceeds stay {stay}% by >3 pp"
    review = forecast.get("next_review")
    if isinstance(review, dict):
        control = review.get("neutral_stay_prob")
        if not _probability(control) or (review.get("days") == 5 and control != neutral["w1_stay_prob"]):
            return False, "Invalid next_review neutral stay probability"
    return True, "neutral/stay (%)  " + "  ".join(comparisons)


def _audit_qqqm(day, today, radar, chart_day, terrain, horizons, defense, review):
    split = (review.get("qqqm_defense_prob"), review.get("qqqm_smooth_prob")) if isinstance(review, dict) else None
    if not radar or radar.get("status") == "unavailable":
        if split is not None and split != (None, None):
            return False, "Unexpected next_review defense split without QQQM"
        return defense is None, "QQQM unavailable, defense forecast must be absent"
    current = radar.get("today")
    if (radar.get("status") != "ready" or not isinstance(current, dict) or current.get("date") != day
            or chart_day != day or terrain.get("status") != "ready" or terrain.get("date", day) != day):
        return False, f"Check QQQM radar, chart and terrain for {day}"
    if not _valid_windows(horizons) or not _valid_windows(defense):
        return False, "Missing or mismatched QQQM forecast windows"
    if split is not None:
        if not all(map(_probability, split)) or not math.isclose(sum(split), 100.):
            return False, "Invalid next_review QQQM defense split"
        if "ever_defense_prob" in defense[0] and defense[0]["ever_defense_prob"] != split[0]:
            return False, "5d cumulative QQQM defense differs from next_review"
        if review.get("days") == 5 and split != (defense[0].get("defense_prob"), defense[0].get("smooth_prob")):
            return False, "next_review QQQM defense split differs from 5d"
    if not _positive(today.get("price")) or not _positive(current.get("price")):
        return False, "Invalid QQQ or QQQM spot"
    ratio = current["price"] / today["price"]
    previous_defense = 0.
    for h, m in zip(horizons, defense):
        if "ever_defense_prob" in m:
            ever = m["ever_defense_prob"]
            if not _probability(ever) or ever < previous_defense:
                return False, f"{m['days']}d invalid cumulative QQQM defense probability"
            previous_defense = ever
        if (not _probability(m.get("defense_prob")) or not _probability(m.get("smooth_prob"))
                or not math.isclose(m["defense_prob"] + m["smooth_prob"], 100.)):
            return False, f"{m['days']}d invalid QQQM defense split"
        if (not _ordered_quantiles(m.get("price"), price=True)
                or not _ordered_quantiles(h.get("price"), price=True)
                or any(abs(m["price"][k] - h["price"][k] * ratio) > .01 for k in ("p20", "p50", "p80"))):
            return False, f"{m['days']}d QQQM price quantiles out of sync"
    return True, f"{day}  QQQM/QQQ={ratio:.6f}  3 defense windows OK"


def _eligible_entry_count(odds, margin, chart, day, total):
    """Count execution dates with 60 forward sessions using only the published prefix."""
    if type(total) is not int or not day:
        return None
    if "rounds" not in odds:
        return total
    try:
        closed = [r for r in odds["rounds"] if r["status"] == "closed"]
        if len(closed) != total or any(not r["sig"] < r["start"] <= r["end"] <= day for r in closed):
            return None
        # Older snapshots have no stored cutoff. Prefer the original replay when present.
        replay = margin.get("extended_replay") or margin.get("full_replay") or {}
        series = replay.get("series") or chart.get("bars") or []
        dates = [r[0] for r in series if r[0] <= day]
        cutoff = dates[-61] if len(dates) >= 61 else odds.get("mature_through_60d")
        if not cutoff or cutoff >= day:
            return None
        return sum(r["start"] <= cutoff for r in closed)
    except (TypeError, AttributeError, KeyError, IndexError):
        return None


def audit_lei_snapshot(snapshot, detailed=False):
    """Audit a completed snapshot without mutating it or consulting external sources."""
    checks, warnings = [], []

    def check(name, ok, detail):
        checks.append(dict(id=name, ok=bool(ok), detail=detail))

    def section(obj, *keys):
        for key in keys:
            obj = obj.get(key)
            if not isinstance(obj, dict):
                return {}
        return obj

    def chart_day(symbol):
        bars = section(node, "chart", symbol).get("bars")
        if isinstance(bars, list) and bars and isinstance(bars[-1], list) and bars[-1]:
            return bars[-1][0]

    snapshot = snapshot if isinstance(snapshot, dict) else {}
    day = section(snapshot, "readings", "QQQ", "close").get("date")
    try:
        day = date.fromisoformat(day).isoformat()
    except (TypeError, ValueError):
        day = None
    node = section(snapshot, "lei_radar")
    today = section(node, "radar", "QQQ", "today")
    odds = section(node, "entry_odds")
    forecast = section(node, "forecast")
    horizons = forecast.get("horizons")
    dates = {"lei_radar.as_of": node.get("as_of"), "QQQ.today.date": today.get("date"),
             "chart.QQQ": chart_day("QQQ"), "forecast.as_of": forecast.get("as_of"),
             "entry_odds.current.date": section(odds, "current").get("date")}
    mismatch = [f"{k}={v}" for k, v in dates.items() if v != day]
    date_detail = f"QQQ close={day}  " + (", ".join(mismatch) or "all aligned") if day else "Invalid QQQ close date"
    check("date_sync", day and not mismatch, date_detail)
    check("no_double_vol", *_audit_anchors(forecast))
    check("probability_conservation", *_audit_probabilities(forecast, horizons))
    check("neutral_control_sanity", *_audit_neutral(forecast, horizons))

    # Hold and risk-off forecasts sample spaced signals instead of closed entry rounds.
    regime, base_n = forecast.get("regime"), forecast.get("base_n")
    rounds = section(odds, "buckets", "all").get("n")
    strict = section(odds, "buckets", "strict_match")
    n, whipsaw = strict.get("n"), strict.get("whipsaw20_pct")
    comparable = regime not in ("hold_band", "risk_off")
    eligible = _eligible_entry_count(odds, section(snapshot, "readings", "QQQ", "margin"),
                                     section(node, "chart", "QQQ"), day, rounds) if comparable else None
    coherent = type(base_n) is int and base_n > 0 and (not comparable or base_n == eligible)
    detail = f"{regime}  base_n={base_n}  closed={rounds}  eligible_60d={eligible}"
    exit20 = horizons[1].get("exit_prob") if _valid_windows(horizons) else None
    if comparable and _probability(whipsaw) and _probability(exit20):
        gap = round(abs(whipsaw - exit20), 1)
        comparison = f"whipsaw20 vs 4w exit gap={gap:.1f} pp (n={n})"
        detail += "  " + comparison
        if type(n) is int and n >= 8 and gap > 30:
            warnings.append(comparison)
    check("cross_module_coherence", coherent, detail)

    stress = section(snapshot, "vol_stress")
    stamps = {key: section(stress, "series", key).get("date") for key in ("vix", "vix3m", "vvix")}
    stale = stress.get("state") == "stale"
    check("vol_stress_freshness", stale or (day and all(d == day for d in stamps.values())),
          "Marked stale" if stale else "  ".join(f"{key}={stamp}" for key, stamp in stamps.items()))
    check("qqqm_dual_sync", *_audit_qqqm(day, today, section(node, "radar", "QQQM"), chart_day("QQQM"),
                                         section(node, "qqqm_terrain"), horizons, forecast.get("qqqm_defense"),
                                         forecast.get("next_review")))

    vol = today.get("vol")
    try:
        json.dumps(node, allow_nan=False)
        valid_vol = _finite_number(vol) and vol >= 0
        check("boundary_display_safety", valid_vol,
              f"QQQ today.vol={vol:.2f}%  finite JSON" if valid_vol else "Invalid QQQ today.vol")
    except (TypeError, ValueError):
        check("boundary_display_safety", False, "Non-finite or non-JSON value in lei_radar")
    try:
        forecast_size = len(json.dumps(forecast))
        audit_size = len(json.dumps(node["audit"])) if "audit" in node else 0
        check("payload_budget", forecast_size < 3000 and audit_size < 900,
              f"forecast={forecast_size}/3000 B  audit={audit_size}/900 B")
    except (TypeError, ValueError):
        check("payload_budget", False, "Cannot measure forecast or audit size")

    failed = [c["id"] for c in checks if not c["ok"]]
    report = dict(ok=not failed, as_of=day, passed=len(checks) - len(failed), total=len(checks),
                  warnings=warnings, failed_checks=failed)
    if detailed:
        report["checks"] = checks
    return report


def _audit_cli():
    import argparse
    import sys

    parser = argparse.ArgumentParser(description="Audit a WealthGuideV2 snapshot without refreshing it.")
    default_path = Path(__file__).resolve().parents[2] / "public/data/desktop-snapshot.js"
    parser.add_argument("--audit", required=True, nargs="?", const=default_path, type=Path, metavar="snapshot_path")
    args = parser.parse_args()
    try:
        raw = args.audit.expanduser().read_text(encoding="utf-8").strip()
        snapshot = json.loads(raw.removeprefix("window.wealthGuideV2 = ").strip().removesuffix(";"))
    except (OSError, ValueError) as error:
        print(f"Cannot read {args.audit} ({error})", file=sys.stderr)
        return 1
    report = audit_lei_snapshot(snapshot, detailed=True)
    print(f"LEI  {report['as_of']}  {report['passed']}/{report['total']}")
    for row in report["checks"]:
        print(f"{'PASS' if row['ok'] else 'FAIL'}  {row['id']:<26}  {row['detail']}")
    for warning in report["warnings"]:
        print(f"WARN  {warning}")
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(_audit_cli())
