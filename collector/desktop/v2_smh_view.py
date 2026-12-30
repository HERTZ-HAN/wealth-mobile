"""Public SMH price/volume measurements. No account, alerts or workstation dependencies."""
from datetime import date
import json
import math
from statistics import fmean
from sys import float_info

from .guide_sessions import us_week_lock_day
from . import v2_lei_radar as lei


PHASES = ("等待方向", "① 站上短线", "② 双线向上", "③ 金叉区", "④ 多头排列", "⑤ 极端正乖离或加速",
          "⑤ 极端负乖离或急跌", "④ 空头排列", "③ 死叉区", "② 双线向下", "① 跌破短线")


def _obj(value):
    return value if isinstance(value, dict) else {}


def _number(value):
    if type(value) in (float, int) and abs(value) <= float_info.max:
        return value


def _price(value):
    if _number(value) is not None and value > 0:
        return value


def _money(price):
    return f"${price:.2f}" if _price(price) else "待核验"


def _weekly_clock(prices):
    """Annualize weekly log regression at 52 observations per year."""
    if len(prices) < 260:
        return None
    cov = math.fsum((i - 129.5) * math.log(p) for i, p in enumerate(prices[-260:]))
    slope = 52 * cov * 12 / (260 * (260 ** 2 - 1))
    angle = math.copysign(math.degrees(math.atan((abs(slope) / math.log(1.5)) ** 1.24)), slope)
    bucket = 4 if angle > 60 else 3 if angle >= 15 else 0 if angle < -60 else 1 if angle <= -15 else 2
    labels = ("5:00–6:00 加速暴跌", "3:30–5:00 稳定下跌", "2:30–3:30 横向整理",
              "1:00–2:30 稳定上涨", "12:00–1:00 加速上涨")
    return dict(angle=angle, slope=slope, bucket=bucket, label=labels[bucket])


def _phase(price, lines, local):
    """Require both lines of a group to clear both lines of the slower group."""
    if lines["ema20"] is None:
        return 0
    sign = (price > lines["ema20"]) - (price < lines["ema20"])

    def cleared(a, b):
        return (lines[f"ma{b}"] is not None
                and min(sign * lines[f"{k}{a}"] for k in ("ma", "ema"))
                > max(sign * lines[f"{k}{b}"] for k in ("ma", "ema")))

    if not sign or sign != lines["dir20"]:
        return sign
    if not cleared(20, 60):
        return 2 * sign
    if not cleared(60, 120) or lines["dir60"] != sign or lines["dir120"] != sign:
        return 3 * sign
    extreme = sign * lines["bias120_pct"] > (30 if sign > 0 else 25) or (local and sign * local["angle"] > 60)
    return (5 if extreme else 4) * sign


def _dual_ma(prices, local):
    lines, six = {}, []
    t = len(prices) - 1
    for n in lei.PERIODS:
        ema = lei._ema(prices, n)

        def direction(i):
            if i >= n:
                p = prices[i]
                if p > prices[i-n] and p > ema[i-1] and p >= ema[i]:
                    return 1
                if p < prices[i-n] and p < ema[i-1] and p <= ema[i]:
                    return -1
            return 0

        ma = fmean(prices[-n:]) if len(prices) >= n else None
        lines[f"ma{n}"], lines[f"ema{n}"], lines[f"dir{n}"] = ma, ema[t], direction(t)
        six.extend((ma, ema[t]))
        if n == 20:
            prev = direction(t - 1)
            lines["color"] = {1: "绿", 0: "灰", -1: "黑"}[lines["dir20"]]
            lines["first_shift"] = prev != 0 and prev != lines["dir20"]
    e120 = lines["ema120"]
    lines.update(ma200=fmean(prices[-200:]) if len(prices) >= 200 else None,
                 bw_pct=(max(six) - min(six)) / min(six) * 100 if e120 else None,
                 bias120_pct=(prices[t] - e120) / e120 * 100 if e120 else None)
    step = _phase(prices[t], lines, local)
    return dict(lines, step=step, phase=PHASES[step])


def _weekly(days, prices):
    # Keep the actual final session of each past week outside the calendar's holiday coverage.
    weeks = {}
    for day, p in zip(days, prices):
        if day.weekday() >= 5:
            continue
        week = day.isocalendar()[:2]
        if day == us_week_lock_day(day) or (day.year < 2025 and week < days[-1].isocalendar()[:2]):
            weeks[week] = (day, p)
    values = [p for _, p in weeks.values()]
    clock = _weekly_clock(values)
    dual = _dual_ma(values, clock) if values else {}
    return dict(as_of=str(next(reversed(weeks.values()))[0]) if weeks else None,
                color=dual.get("color"), step=dual.get("step"), phase=dual.get("phase"),
                bw_pct=dual.get("bw_pct"), clock_5y=clock)


def _corridor(prices, n):
    future = prices[-n:10-n] if len(prices) >= n else []
    lo, hi = min(future, default=None), max(future, default=None)
    slope = position = None
    if future:
        slope = "爬坡" if future[-1] > future[0] else "下坠" if future[-1] < future[0] else "走平"
        position = "高于箱顶" if prices[-1] > hi else "低于箱底" if prices[-1] < lo else "箱内拉锯"
    return dict(today=prices[-n-1] if len(prices) > n else None, box_low=lo, box_high=hi,
                slope=slope, next1=future[0] if future else None, next10=future[-1] if future else None,
                vs_box=position)


def _structures(rows):
    """Use confirmation dates. A missing bar breaks the sequence, including pending reversals."""
    labels = {"top": "顶部构造", "bottom": "底部构造", "top_2b": "顶 2B 假突破", "bottom_2b": "底 2B 破底翻"}
    latest = {"top_2b": None, "bottom_2b": None}
    events, effective, active, pending = [], [], {}, {}

    def record(kind, pivot, field):
        event = dict(date=bar["date"], kind=kind, label=labels[kind], price=pivot[field], pivot_date=pivot["date"])
        events.append(event)
        if kind in latest and i >= len(rows) - 30:
            latest[kind] = event

    for i, bar in enumerate(rows):
        if bar is None:
            effective.clear()
            active.clear()
            pending.clear()
            continue
        prev = effective[-1] if effective else None
        inside = prev and bar["high"] <= prev["high"] and bar["low"] >= prev["low"]
        for side, field, other, sign in (("top", "high", "low", 1), ("bottom", "low", "high", -1)):
            if side in pending:
                pivot, broken = pending[side]
                if i - broken > 5:
                    del pending[side]
                elif sign * (bar["close"] - pivot[field]) < 0:
                    record(side + "_2b", pivot, field)
                    del pending[side]
            if side in active and sign * (bar[field] - active[side][field]) > 0:
                pending[side] = active.pop(side), i
            if not inside and len(effective) == 2:
                first = effective[0]
                if (sign * (prev[field] - first[field]) < 0 and sign * (bar[field] - first[field]) <= 0
                        and sign * (bar[other] - prev[other]) < 0 and sign * (bar[other] - first[other]) < 0):
                    active[side] = first
                    record(side, first, field)
        if not inside:
            effective = effective[-1:] + [bar]
    return dict(recent_events=events[-6:], latest_bottom_2b=latest["bottom_2b"], latest_top_2b=latest["top_2b"])


def _zone(label, points):
    anchors = [dict(label=name, price=p) for name, p in points if _price(p)]
    anchors.sort(key=lambda row: row["price"])
    return dict(label=label, anchors=anchors, low=anchors[0]["price"] if anchors else None,
                high=anchors[-1]["price"] if anchors else None)


def _heavy_map(view, prices, triggers, metrics):
    close, dual, profile = view["close"], view["dual_ma"], view["vrvp"]
    bottom = view["structures"]["latest_bottom_2b"]
    low = _price(metrics.get("recent_low_60d")) or _price(triggers.get("recent_low_60d")) or min(prices[-60:])
    poc = profile["poc"]
    floor_points = [
        ("主筹码峰 POC", poc if _price(poc) and poc <= close else None),
        ("下方显著峰", profile.get("nearest_support_peak") if not (_price(poc) and poc <= close) else None),
        ("底 2B", bottom["price"] if bottom and _price(bottom.get("price")) and bottom["price"] <= close else None),
        ("60 日低点", low),
    ]
    floor = _zone("脚下防守带", floor_points)
    ma = dual["ma200"] or _price(triggers.get("ma200_price")) or _price(metrics.get("ma200"))
    sell = _price(triggers.get("strength_trim_price")) or (ma and ma * 1.05)
    points = [("MA200", ma), ("卖点 1", sell)]
    if ma and sell:
        points.extend(("上方筹码峰", p) for p in profile["peaks"] if p > close and ma <= p <= sell)
    trim = _zone("反弹减负带", points)
    overheat = _price(triggers.get("overheat_red_price"))
    gate = f"20 日波动 < 45%，连续 3 日收在上行 MA20（{_money(dual['ma20'])}）之上"
    vol = _number(metrics.get("vol20"))
    if view["ohlcv_as_of"] != view["as_of"]:
        tone, text = "muted", f"完整量价只到 {view['ohlcv_as_of']}，等成交数据补齐再核对防守带。"
    elif overheat and close >= overheat:
        tone, text = "danger", "收盘已到极热红线，先核对信号灯和重仓减负计划。"
    elif trim["low"] and close >= trim["low"]:
        tone, text = "warn", "反弹已到减负压力带，核对卖点 1 和实际超配仓位。"
        if vol is not None and vol >= 45:
            text = "波动仍高，" + text
    elif vol is None or vol < 0:
        tone, text = "muted", "波动数据待核验，先观察脚下防守带。"
    elif vol >= 45:
        support = "磨底承接已现" if bottom or close >= profile["poc"] else "收盘跌破主筹码峰"
        pressure = "上方筹码重压，仍在爬山，" if profile["mode"] == "爬山" else ""
        tone = "warn" if close >= profile["poc"] else "danger"
        text = f"{support}，{pressure}波动未收敛。维持零操作，等波动回落与反弹减负窗口。"
    elif close < profile["poc"]:
        tone, text = "danger", "收盘跌破主筹码峰，先看能否收复脚下防守带。"
    elif metrics.get("above_ma20_3d") and metrics.get("ma20_up"):
        tone, text = "ok", "波动已回落，连续站稳上行短线，按信号灯核对其余条件。"
    else:
        tone, text = "warn", "主筹码峰仍有支撑，等连续站稳上行短线再确认转强。"
    return dict(verdict_tone=tone, verdict_headline=text, floor_zone=floor, confirm_gate=gate,
                trim_zone=trim, overheat_price=overheat)


def build_smh_lei_view(smh_dates, smh_closes, smh_ohlcv=None, triggers=None, metrics=None):
    """Use only the requested close prefix. Personal cost never enters this market view."""
    missing = dict(available=False, reason="SMH 收盘序列无效或不足 20 日")
    try:
        days = [date.fromisoformat(str(d)) for d in smh_dates]
        prices = list(smh_closes)
        if (len(days) != len(prices) or len(days) < 20 or not all(map(_price, prices))
                or any(a >= b for a, b in zip(days, days[1:]))):
            return missing
        complete = {}
        source = smh_ohlcv.values() if isinstance(smh_ohlcv, dict) else smh_ohlcv
        for bar in source or ():
            if isinstance(bar, dict) and lei.valid_ohlcv(bar):
                key = str(bar.get("date"))
                complete[key] = dict(bar, date=key)
        rows = [b if (b := complete.get(str(d))) and b["close"] == p else None for d, p in zip(days, prices)]
        bars = [b for b in rows if b]
        weekly = _weekly(days, prices)
        clocks = dict(y1=lei._clock(prices, 252) if len(prices) >= 252 else None,
                      d60=lei._clock(prices, 60) if len(prices) >= 60 else None, y5=weekly["clock_5y"])
        dual = dict(_dual_ma(prices, clocks["d60"]), weekly=weekly)
        view = dict(available=True, as_of=str(days[-1]), close=prices[-1], dual_ma=dual, clocks=clocks,
                    deductions={str(n): _corridor(prices, n) for n in lei.PERIODS},
                    ohlcv_as_of=bars[-1]["date"] if bars else None, vrvp=None, structures=None,
                    heavy_position_map=None)
        if len(bars) >= 120:
            profile = lei._profile(bars)
            vrvp = {k: profile[k] for k in ("poc", "val", "vah", "below_pct", "above_pct", "mode", "peaks", "count")}
            vrvp["nearest_support_peak"] = max((p for p in profile["peaks"] if p < prices[-1]), default=None)
            vrvp["overhead_peaks"] = [p for p in profile["peaks"] if p > prices[-1]][:4]
            view.update(vrvp=vrvp, structures=_structures(rows))
            view["heavy_position_map"] = _heavy_map(view, prices, _obj(triggers), _obj(metrics))
        else:
            view["reason"] = "完整量价不足 120 根，仅展示收盘指标"
        json.dumps(view, allow_nan=False)
        return view
    except (ArithmeticError, TypeError, ValueError):
        return missing
