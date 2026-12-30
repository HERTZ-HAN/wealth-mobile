"""QQQM & 人民币场内纳指 ETF 双通道存量建仓系统 V3.4（方案 A2：后端采集、单一真相源状态机与动态实证引擎）。

V3.4（方案 A2 · 39 年 NDX + 27 年 QQQ 全收益实证优选版）核心规则（Fail-Closed 故障即停）：
1. 唯一真相源双态纯时间纪律 + 极端恐慌双倍吃笔门禁：
   - ⏸ 数据暂停（data_paused）：宏观双灯过期/缺失或核心行情/信用数据缺失时强制暂停建议（严禁静默当绿灯）。
   - 🟣 防守慢接（defense_36w）：宏观双灯亮红 OR 绝对信用冻结 OR 极端估值泡沫 OR 跌破 MA200 下方 2%
     → 10 笔 · 精确 36 周（约 9 个月）按月慢买（首笔 10% + 后续 9 笔各 10%，每 20 交易日 1 笔）。
   - 🟢 绿灯顺风（normal_3w）：数据正常、双灯绿灯、无泡沫且站在 MA200 上方（偏离 > -2%）
     → 4 笔 · 精确 3 周每周买完（每 5 交易日买 25%，大幅压缩牛市等待成本）。
   - 🔥 极端恐慌双倍吃笔（panic_accel，仅防守态且 VIX 新鲜有效时激活）：
     → 防守态下同时满足 VIX ≥ 35 且 QQQM 距 2 年高点回撤 ≥ 15%，距上笔成交满 10 个交易日可提前双倍吃笔（2 / 剩余笔数，不超余款）。
2. 前后端 100% 统一中途变档公式 `calc_remaining_tranches`；历史周表按周五收盘日计算 `macro_lights`。
3. 人民币场内 ETF 严格同刻对齐（只用严格早于报价日的美股收盘与汇率算同刻溢价，绝不混入未发生的夜盘美股），
   原子绑定报价与时间戳，自动剔除交易所停牌标的，历史 T-2 中位数按真实沪深交易日历回溯。
"""

from __future__ import annotations

import bisect
from concurrent.futures import ThreadPoolExecutor
import csv
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from http.client import HTTPException
from itertools import groupby
import json
import math
from pathlib import Path
import re
import ssl
import statistics as _stats
import time as _time
from urllib.parse import quote
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

from .guide_sessions import (GRACE, US_MARKET_HOLIDAYS, _is_us_trading_day, closing_tick, confirmed_close_from_meta,
                            expected_close, last_source_close, next_confirmation, us_regular_close_time, us_week_lock_day)
from .v2_lei_radar import _CHART_CLOSURES
from .v2_margin import ohlcv_fields
from . import v32_macro
try:
    from . import v32_premium
except ImportError:
    v32_premium = None

NY = ZoneInfo("America/New_York")
BJ = ZoneInfo("Asia/Shanghai")
_SSL_CTX = ssl.create_default_context()
_SSL_CTX.options |= getattr(ssl, "OP_IGNORE_UNEXPECTED_EOF", 0x80)
NFCI_PUBLIC_LAUNCH = "2011-05-25"  # 芝加哥联储 NFCI 首次公开发布日期（此前历史回测严格禁用 NFCI）
RISK_KEYS = ("vol20", "dev200", "baa_chg20", "vol_ratio")

# 人民币场内主流纳指 100 ETF 横向比价池（覆盖低费率精选 5 只 + 广发 159941 对照）
CN_NASDAQ_ETFS = (
    {"code": "513390", "sym": "sh513390", "name": "博时纳指100", "fee_pct": 0.65, "low_fee": True},
    {"code": "159696", "sym": "sz159696", "name": "易方达纳指", "fee_pct": 0.60, "low_fee": True},
    {"code": "513870", "sym": "sh513870", "name": "富国纳指ETF", "fee_pct": 0.60, "low_fee": True},
    {"code": "159659", "sym": "sz159659", "name": "招商纳指100", "fee_pct": 0.65, "low_fee": True},
    {"code": "513100", "sym": "sh513100", "name": "国泰纳指ETF", "fee_pct": 0.80, "low_fee": True},
    {"code": "159941", "sym": "sz159941", "name": "广发纳指ETF", "fee_pct": 1.00, "low_fee": False},
)
CN_ETF_SPLITS = {
    "513100": ("2022-01-14", "2022-01-13", 5.0),
    "159941": ("2022-07-05", "2022-07-04", 4.0),
}

# 沪深 A 股法定节假日休市日历（2025–2030，与前端及上交所/深交所公告严格一致）
CN_HOLIDAY_RANGES: dict[int, tuple[tuple[str, str], ...]] = {
    2025: (("01-01", "01-01"), ("01-28", "02-04"), ("04-04", "04-06"), ("05-01", "05-05"), ("05-31", "06-02"), ("10-01", "10-08")),
    2026: (("01-01", "01-03"), ("02-15", "02-23"), ("04-04", "04-06"), ("05-01", "05-05"), ("06-19", "06-21"), ("09-25", "09-27"), ("10-01", "10-07")),
    2027: (("01-01", "01-03"), ("02-05", "02-13"), ("04-03", "04-05"), ("05-01", "05-05"), ("06-09", "06-09"), ("09-15", "09-15"), ("10-01", "10-07")),
    2028: (("01-01", "01-03"), ("01-25", "02-01"), ("04-04", "04-04"), ("05-01", "05-05"), ("05-28", "05-28"), ("10-01", "10-08")),
    2029: (("01-01", "01-01"), ("02-12", "02-18"), ("04-04", "04-04"), ("05-01", "05-05"), ("06-16", "06-16"), ("09-22", "09-22"), ("10-01", "10-07")),
    2030: (("01-01", "01-01"), ("02-02", "02-08"), ("04-05", "04-05"), ("05-01", "05-05"), ("06-05", "06-05"), ("09-12", "09-12"), ("10-01", "10-07")),
}


def next_us_week_lock_day(after_day: date) -> date:
    """返回严格晚于 after_day 的下一个美股周收盘锁定日。"""
    cand = us_week_lock_day(after_day)
    if cand > after_day:
        return cand
    return us_week_lock_day(after_day + timedelta(days=7 - after_day.weekday()))


def count_us_trading_days_between(d1: date, d2: date) -> int:
    """计算严格在 (d1, d2] 区间内的美股有效交易日数。"""
    if d2 <= d1:
        return 0
    cnt = 0
    cur = d1 + timedelta(days=1)
    while cur <= d2:
        if _is_us_trading_day(cur):
            cnt += 1
        cur += timedelta(days=1)
    return cnt


def resolve_weekly_lock_state(dates: list[str], last_i: int, ny_today: date) -> dict:
    """判定 QQQM V3.4 每周五美股收盘锁定生效日与下次判定窗口（与账户 A 及内置 27 年回测完全同频）。"""
    latest_dt = date.fromisoformat(dates[last_i])
    this_week_lock = us_week_lock_day(ny_today)
    if latest_dt > ny_today:
        raise ValueError("Future price in weekly lock")
    expected = this_week_lock
    if ny_today < expected or (ny_today == expected and latest_dt < expected):
        expected = us_week_lock_day(ny_today - timedelta(days=7))
    lock_i = bisect.bisect_left(dates, expected.isoformat(), 0, last_i + 1)
    if lock_i > last_i or dates[lock_i] != expected.isoformat():
        raise ValueError(f"Missing confirmed weekly close for {expected}")
    is_locked_now = expected == this_week_lock
    next_review_dt = next_us_week_lock_day(expected)

    rem_sessions = count_us_trading_days_between(latest_dt, next_review_dt)
    return {
        "lock_i": lock_i,
        "lock_date": dates[lock_i],
        "is_week_locked_now": is_locked_now,
        "next_review_date": next_review_dt.isoformat(),
        "remaining_us_sessions": rem_sessions,
    }


def _confirmed_week(dates: list[str], last_i: int, now: datetime) -> dict:
    local = now.astimezone(NY)
    today = local.date()
    lock = us_week_lock_day(today)
    cutoff = datetime.combine(lock, us_regular_close_time(lock), NY) + GRACE
    latest = date.fromisoformat(dates[last_i])
    if local >= cutoff and latest < lock:
        raise ValueError(f"Missing confirmed weekly close for {lock}")
    if local < cutoff and latest >= lock:
        raise ValueError(f"Unconfirmed weekly close for {lock}")
    return resolve_weekly_lock_state(dates, last_i, today)


def _historical_fred_series(values: dict[str, float]) -> v32_macro.FredSeries:
    items = sorted((date.fromisoformat(k), Decimal(str(v))) for k, v in values.items())
    return v32_macro.FredSeries(tuple(k for k, _ in items), tuple(v for _, v in items))


def _historical_macro_state(day: date, feeds: dict) -> str:
    lights = v32_macro.macro_lights(day, feeds, as_of=day)
    if day.isoformat() < NFCI_PUBLIC_LAUNCH:
        return lights["series"]["BAA10Y"]["state"]
    return lights["state"]


def _is_valid_iso_date(s: str | None) -> bool:
    if not s or not isinstance(s, str) or len(s) != 10:
        return False
    try:
        date.fromisoformat(s)
        return True
    except ValueError:
        return False


def _is_cn_trading_session(d_iso: str) -> bool:
    """严格判定某日是否为沪深 A 股有效交易日（剔除周末与法定休市日）。"""
    if not _is_valid_iso_date(d_iso):
        return False
    d_obj = date.fromisoformat(d_iso)
    if d_obj.weekday() >= 5:
        return False
    ranges = CN_HOLIDAY_RANGES.get(d_obj.year)
    md = d_iso[5:10]
    if ranges and any(lo <= md <= hi for lo, hi in ranges):
        return False
    if v32_premium is not None:
        is_open = v32_premium.mainland_session(d_obj)
        if is_open is False:
            return False
    return True


def mark_qqqm_system_stale(
    previous: dict | None,
    now: datetime,
    reason: str = "行情或核心序列断流",
    *,
    macro_state: str | None = None,
    macro_stale: bool | None = None,
) -> dict:
    """统一断流降级函数：顶层标 stale 的同时强制将 data_health.ok 与自动建议切为暂停态（Fail-Closed）。"""
    base = dict(previous) if isinstance(previous, dict) else {}
    prev_dh = dict(base.get("data_health") or {})
    prev_dh.update({
        "ok": False,
        "stale": True,
        "price_stale": True,
        "reason": reason,
    })
    if macro_state is not None:
        prev_dh["macro_state"] = macro_state
    if macro_stale is not None:
        prev_dh["macro_stale"] = bool(macro_stale)
    prev_towers = dict(base.get("towers") or {})
    prev_towers["regime"] = classify_regime("stale", data_missing=True)
    prev_cn = dict(base.get("cn_etfs") or {}) if isinstance(base.get("cn_etfs"), dict) else None
    if prev_cn is not None:
        if "own_healthy" not in prev_cn:
            prev_cn["own_healthy"] = bool(prev_cn.get("healthy"))
        prev_cn["parent_stale"] = True
        prev_cn["healthy"] = False
    return {
        **base,
        "checked": now.isoformat(),
        "stale": True,
        "data_health": prev_dh,
        "towers": prev_towers,
        **({"cn_etfs": prev_cn} if prev_cn is not None else {}),
    }


def _resolve_research_market_dir(data_dir: Path) -> Path:
    return data_dir / "data/market"


COLLECTOR = Path(__file__).resolve().parents[1]


def _resolve_vol_cache_csv(data_dir: Path, filename: str) -> Path | None:
    path = data_dir / "vol_stress_cache" / filename
    return path if path.is_file() else None


def _resolve_vix3m_csv(data_dir: Path) -> Path | None:
    return _resolve_vol_cache_csv(data_dir, "VIX3M_History.csv")


def _fetch_yahoo_json(url: str, timeout: int = 12) -> dict:
    for attempt in range(2):
        if attempt > 0:
            _time.sleep(0.6 * attempt)
        for host in ("query1.finance.yahoo.com", "query2.finance.yahoo.com"):
            u = url.replace("{host}", host)
            req = Request(u, headers={"User-Agent": "Mozilla/5.0"})
            try:
                with urlopen(req, timeout=timeout, context=_SSL_CTX) as resp:
                    return json.load(resp)["chart"]["result"][0]
            except (OSError, ValueError, KeyError, IndexError, TypeError, HTTPException):
                continue
    raise ValueError(f"Yahoo fetch failed: {url}")


# Extend the LEI chart calendar through 2022 for the five-year window only.
_QQQM_CHART_CLOSURES = _CHART_CLOSURES | {
    "2022-01-17", "2022-02-21", "2022-04-15", "2022-05-30", "2022-06-20",
    "2022-07-04", "2022-09-05", "2022-11-24", "2022-12-26",
}


def _qqqm_chart_session(day):
    return day.weekday() < 5 and day.isoformat() not in _QQQM_CHART_CLOSURES


def _qqqm_ohlcv_bar(close, opening, high, low, volume):
    """Validate the native quote independently of any close-only fallback."""
    if type(close) not in (int, float) or not math.isfinite(close) or close <= 0:
        return None
    fields = ohlcv_fields(close, opening, high, low, volume)
    if None in (fields["open"], fields["high"], fields["low"]):
        return None
    return {**fields, "close": round(close, 2)}


def fetch_qqqm_and_vxn() -> dict:
    """并发拉取 QQQM 日线/盘前盘后、^VXN、近3月 ^VIX/^VIX3M/CNY=X，以及人民币场内6只纳指ETF现价与官方净值。"""
    out: dict = {
        "qqqm_daily": {}, "qqqm_ohlcv": {}, "qqqm_meta": {}, "qqqm_ext": None, "vxn": None,
        "vix_recent": {}, "vix3m_recent": {}, "fx_recent": {}, "cn_quotes": {}, "cn_navs": {}, "cn_recent_bars": {}, "cn_nav_hist": {},
    }

    def _get_daily():
        res = _fetch_yahoo_json("https://{host}/v8/finance/chart/QQQM?range=5y&interval=1d&includePrePost=false")
        meta = res.get("meta") or {}
        ts = res.get("timestamp") or []
        q0 = ((res.get("indicators") or {}).get("quote") or [{}])[0]
        cl = q0.get("close") or []
        op = q0.get("open") or []
        hi, lo, vol = q0.get("high"), q0.get("low"), q0.get("volume")
        source_close = last_source_close(meta)
        bars_dt = {}
        opens_dt = {}
        ohlcv_dt = {}

        def aligned(column):
            return isinstance(column, (list, tuple)) and len(column) == len(ts)

        # Never guess which session is missing from a shortened quote column.
        native_daily = (meta.get("symbol", "QQQM") == "QQQM" and meta.get("dataGranularity", "1d") == "1d"
                        and all(aligned(column) for column in (op, hi, lo, cl)))
        if not aligned(vol):
            vol = None
        for i, (t, c) in enumerate(zip(ts, cl)):
            day = datetime.fromtimestamp(t, NY).date()
            if i < len(op) and isinstance(op[i], (int, float)) and math.isfinite(op[i]) and op[i] > 0:
                opens_dt[day] = float(op[i])
            if isinstance(c, (int, float)) and math.isfinite(c) and c > 0 and day <= source_close:
                bars_dt[day] = float(c)
                if native_daily and _qqqm_chart_session(day):
                    bar = _qqqm_ohlcv_bar(c, op[i], hi[i], lo[i], vol[i] if vol is not None else None)
                    if bar is not None:
                        ohlcv_dt[day.isoformat()] = bar
                    else:
                        ohlcv_dt.pop(day.isoformat(), None)
        # Yahoo 日线 bar 收盘价滞后为 None 时，安全使用常规收盘时间戳的 regularMarketPrice 补齐
        confirmed = confirmed_close_from_meta(meta, bars_dt, opens=opens_dt, max_delay_seconds=5)
        if confirmed is not None and confirmed[0] <= source_close:
            bars_dt[confirmed[0]] = confirmed[1]
        bars = {d.isoformat(): v for d, v in bars_dt.items()}
        return bars, meta, ohlcv_dt

    def _get_intraday():
        res = _fetch_yahoo_json("https://{host}/v8/finance/chart/QQQM?range=1d&interval=5m&includePrePost=true")
        meta = res.get("meta") or {}
        ts = res.get("timestamp") or []
        cl = ((res.get("indicators") or {}).get("quote") or [{}])[0].get("close") or []
        valid = [
            (datetime.fromtimestamp(t, timezone.utc).isoformat(), float(c))
            for t, c in zip(ts, cl)
            if isinstance(c, (int, float)) and math.isfinite(c) and c > 0
        ]
        if not valid:
            return None
        last_iso, last_px = valid[-1]
        reg_px = meta.get("regularMarketPrice")
        reg_time = meta.get("regularMarketTime")
        reg_iso = datetime.fromtimestamp(reg_time, timezone.utc).isoformat() if isinstance(reg_time, (int, float)) else None
        prev_close = meta.get("chartPreviousClose") or meta.get("previousClose")
        ref_close = float(prev_close) if isinstance(prev_close, (int, float)) and prev_close > 0 else (
            float(reg_px) if isinstance(reg_px, (int, float)) else None
        )
        return {
            "price": round(last_px, 2),
            "at": last_iso,
            "regular_price": round(float(reg_px), 2) if isinstance(reg_px, (int, float)) else None,
            "prev_close": round(ref_close, 2) if ref_close else None,
            "regular_at": reg_iso,
            "change_vs_close_pct": round((last_px / ref_close - 1.0) * 100.0, 2) if ref_close and ref_close > 0 else None,
        }

    def _get_vxn():
        res = _fetch_yahoo_json(f"https://{{host}}/v8/finance/chart/{quote('^VXN', safe='')}?range=1mo&interval=1d")
        meta = res.get("meta") or {}
        ts = res.get("timestamp") or []
        cl = ((res.get("indicators") or {}).get("quote") or [{}])[0].get("close") or []
        try:
            source_close = last_source_close(meta)
        except ValueError:
            source_close = None
        bars_dt = {}
        bar_days = set()
        for t, c in zip(ts, cl):
            day = datetime.fromtimestamp(t, NY).date()
            bar_days.add(day)
            if isinstance(c, (int, float)) and math.isfinite(c) and c > 0:
                if source_close is None or day <= source_close:
                    bars_dt[day] = float(c)
        confirmed = confirmed_close_from_meta(meta, bars_dt, bar_days=bar_days, max_delay_seconds=7200)
        if confirmed is not None and (source_close is None or confirmed[0] <= source_close):
            bars_dt[confirmed[0]] = confirmed[1]
        if not bars_dt:
            return None
        last_d = max(bars_dt)
        return {"date": last_d.isoformat(), "value": round(bars_dt[last_d], 2)}

    def _get_symbol_recent(sym: str, bar_tz=NY) -> dict[str, float]:
        res = _fetch_yahoo_json(f"https://{{host}}/v8/finance/chart/{quote(sym, safe='')}?range=3mo&interval=1d")
        meta = res.get("meta") or {}
        if sym == "CNY=X":
            bar_tz = ZoneInfo(meta.get("exchangeTimezoneName") or "Europe/London")
        ts = res.get("timestamp") or []
        cl = ((res.get("indicators") or {}).get("quote") or [{}])[0].get("close") or []
        is_us_index = sym.startswith("^")
        source_close = None
        if is_us_index:
            try:
                source_close = last_source_close(meta)
            except ValueError:
                source_close = None
        bars_dt = {}
        bar_days = set()
        for t, c in zip(ts, cl):
            day = datetime.fromtimestamp(t, bar_tz).date()
            bar_days.add(day)
            if isinstance(c, (int, float)) and math.isfinite(c) and c > 0:
                if source_close is None or day <= source_close:
                    bars_dt[day] = float(c)
        if is_us_index:
            confirmed = confirmed_close_from_meta(meta, bars_dt, bar_days=bar_days, max_delay_seconds=7200)
            if confirmed is not None and (source_close is None or confirmed[0] <= source_close):
                bars_dt[confirmed[0]] = confirmed[1]
        return {d.isoformat(): v for d, v in bars_dt.items()}

    def _get_cn_tencent():
        syms = [it["sym"] for it in CN_NASDAQ_ETFS] + [f"jj{it['code']}" for it in CN_NASDAQ_ETFS]
        req = Request(
            f"https://qt.gtimg.cn/q={','.join(syms)}",
            headers={"User-Agent": "Mozilla/5.0", "Referer": "https://gu.qq.com/"},
        )
        with urlopen(req, timeout=8, context=_SSL_CTX) as resp:
            lines = resp.read().decode("gb18030", errors="ignore").splitlines()
        quotes: dict[str, dict] = {}
        navs: dict[str, dict] = {}
        for line in lines:
            if '="' not in line:
                continue
            head, body = line.split('="', 1)
            fields = body.rstrip('";').split("~")
            if head.startswith("v_jj") and len(fields) >= 9:
                code = fields[0].strip()
                try:
                    nav_v = float(fields[5])
                    nav_d = fields[8].strip()[:10]
                    if nav_v > 0 and len(nav_d) == 10:
                        navs[code] = {"nav": nav_v, "nav_date": nav_d}
                except ValueError:
                    pass
            elif len(fields) > 40:
                code = fields[2].strip()
                try:
                    px = float(fields[3])
                    chg = float(fields[32]) if fields[32] else None
                    amt_wan = float(fields[37]) if fields[37] else None
                    status_flag = fields[40].strip().upper() if len(fields) > 40 else ""
                    bid1 = float(fields[9]) if fields[9] else 0.0
                    ask1 = float(fields[19]) if fields[19] else 0.0
                    suspended = (status_flag in ("S", "D", "H")) or (bid1 <= 0.0 and ask1 <= 0.0)
                    ts_raw = fields[30].strip()
                    q_iso = None
                    if len(ts_raw) == 14 and ts_raw.isdigit():
                        q_iso = datetime.strptime(ts_raw, "%Y%m%d%H%M%S").replace(tzinfo=BJ).astimezone(timezone.utc).isoformat()
                    if px > 0 and q_iso:
                        quotes[code] = {
                            "price": round(px, 3),
                            "chg_pct": round(chg, 2) if chg is not None else None,
                            "turnover_wan": round(amt_wan, 1) if amt_wan is not None else None,
                            "quote_at": q_iso,
                            "suspended": suspended,
                            "status_flag": status_flag,
                        }
                except ValueError:
                    pass
        return quotes, navs

    def _get_cn_recent_bars() -> dict[str, dict[str, float]]:
        recent: dict[str, dict[str, float]] = {}
        for it in CN_NASDAQ_ETFS:
            sym, code = it["sym"], it["code"]
            try:
                req = Request(
                    f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param={sym},day,,,90,",
                    headers={"User-Agent": "Mozilla/5.0", "Referer": "https://gu.qq.com/"},
                )
                with urlopen(req, timeout=6, context=_SSL_CTX) as resp:
                    payload = json.load(resp)
                rows = ((payload.get("data") or {}).get(sym) or {}).get("day") or []
                mp = {}
                for row in rows:
                    if isinstance(row, list) and len(row) >= 3:
                        d_s = str(row[0])[:10]
                        c_v = float(row[2])
                        vol_v = float(row[5]) if len(row) >= 6 else 1.0
                        if len(d_s) == 10 and c_v > 0 and vol_v > 0:
                            mp[d_s] = c_v
                if mp:
                    recent[code] = mp
            except Exception:
                continue
        return recent

    def _get_cn_nav_hist() -> dict[str, dict[str, float]]:
        cache_dir = COLLECTOR / ".cache" / "etf"
        cache_dir.mkdir(parents=True, exist_ok=True)
        hists: dict[str, dict[str, float]] = {}
        today_iso = datetime.now(BJ).date().isoformat()
        for it in CN_NASDAQ_ETFS:
            code = it["code"]
            raw_text = ""
            try:
                req = Request(
                    f"https://fund.eastmoney.com/pingzhongdata/{code}.js",
                    headers={"User-Agent": "Mozilla/5.0", "Referer": "https://fund.eastmoney.com/"},
                )
                with urlopen(req, timeout=8, context=_SSL_CTX) as resp:
                    raw_text = resp.read().decode("utf-8", errors="ignore")
                if "Data_netWorthTrend" in raw_text:
                    tmp = cache_dir / f"{code}.js.tmp"
                    tmp.write_text(raw_text, encoding="utf-8")
                    tmp.replace(cache_dir / f"{code}.js")
            except Exception:
                cached = cache_dir / f"{code}.js"
                if cached.is_file():
                    try:
                        raw_text = cached.read_text(encoding="utf-8", errors="ignore")
                    except Exception:
                        raw_text = ""
            if not raw_text:
                continue
            try:
                m = re.search(r"Data_netWorthTrend\s*=\s*(\[.*?\]);", raw_text, re.S)
                if not m:
                    continue
                mp: dict[str, float] = {}
                for row in json.loads(m.group(1))[-180:]:
                    y_val = row.get("y")
                    x_val = row.get("x")
                    if y_val and x_val and float(y_val) > 0:
                        ds = datetime.fromtimestamp(float(x_val) / 1000.0, BJ).date().isoformat()
                        if ds <= today_iso:
                            mp[ds] = float(y_val)
                if mp:
                    hists[code] = mp
            except Exception:
                continue
        return hists

    with ThreadPoolExecutor(max_workers=9) as pool:
        f_d = pool.submit(_get_daily)
        f_i = pool.submit(_get_intraday)
        f_v = pool.submit(_get_vxn)
        f_vix = pool.submit(_get_symbol_recent, "^VIX", NY)
        f_vix3m = pool.submit(_get_symbol_recent, "^VIX3M", NY)
        f_fx = pool.submit(_get_symbol_recent, "CNY=X", timezone.utc)
        f_cn = pool.submit(_get_cn_tencent)
        f_cnb = pool.submit(_get_cn_recent_bars)
        f_cnh = pool.submit(_get_cn_nav_hist)
        for key, fut in (("daily", f_d), ("ext", f_i), ("vxn", f_v), ("vix", f_vix), ("vix3m", f_vix3m), ("fx", f_fx), ("cn", f_cn), ("cnb", f_cnb), ("cnh", f_cnh)):
            try:
                val = fut.result()
                if key == "daily":
                    out["qqqm_daily"], out["qqqm_meta"], out["qqqm_ohlcv"] = val
                elif key == "ext":
                    out["qqqm_ext"] = val
                elif key == "vxn":
                    out["vxn"] = val
                elif key == "vix":
                    out["vix_recent"] = val
                elif key == "vix3m":
                    out["vix3m_recent"] = val
                elif key == "fx":
                    out["fx_recent"] = val
                elif key == "cn":
                    out["cn_quotes"], out["cn_navs"] = val
                elif key == "cnb":
                    out["cn_recent_bars"] = val
                elif key == "cnh":
                    out["cn_nav_hist"] = val
            except Exception:
                pass
    return out


def _load_local_archive_series(data_dir: Path) -> tuple[dict[str, float], dict[str, float], dict[str, float], dict[str, float]]:
    """加载本地长历史 NDX、VIX、BAA10Y、DFF（只读）。"""
    ndx_map: dict[str, float] = {}
    vix_map: dict[str, float] = {}
    baa_map: dict[str, float] = {}
    dff_map: dict[str, float] = {}
    research_market_dir = _resolve_research_market_dir(data_dir)

    seed_dir = COLLECTOR / "seed"
    for candidate in (COLLECTOR / "ndx_full.json", data_dir / "ndx_full.json", research_market_dir / "ndx_full.json"):
        if candidate.is_file():
            try:
                res = json.loads(candidate.read_text(encoding="utf-8"))["chart"]["result"][0]
                for t, c in zip(res["timestamp"], res["indicators"]["quote"][0]["close"]):
                    if isinstance(c, (int, float)) and math.isfinite(c) and c > 0:
                        ndx_map[datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%d")] = float(c)
                break
            except Exception:
                pass

    for vix_json in (research_market_dir / "VIX.json", seed_dir / "VIX.json"):
        if vix_json.is_file():
            try:
                res = json.loads(vix_json.read_text(encoding="utf-8"))["chart"]["result"][0]
                for t, c in zip(res["timestamp"], res["indicators"]["quote"][0]["close"]):
                    if isinstance(c, (int, float)) and math.isfinite(c) and c > 0:
                        vix_map[datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%d")] = float(c)
                break
            except Exception:
                pass

    for fname, col, target in (("baa10y.csv", "BAA10Y", baa_map), ("dff.csv", "DFF", dff_map)):
        for p in (research_market_dir / fname, seed_dir / "fred" / f"{col}.csv", seed_dir / fname):
            if p.is_file():
                try:
                    with p.open(encoding="utf-8-sig") as f:
                        for row in csv.DictReader(f):
                            v = (row.get(col) or "").strip()
                            ds = (row.get("observation_date") or row.get("DATE") or "").strip()
                            if ds and v and v != ".":
                                target[ds] = float(v)
                    break
                except Exception:
                    pass

    fred_baa = data_dir / "fred/BAA10Y.csv"
    if fred_baa.is_file():
        try:
            with fred_baa.open(encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    ds = (row.get("DATE") or row.get("observation_date") or "").strip()
                    v = (row.get("BAA10Y") or "").strip()
                    if ds and v and v != ".":
                        baa_map[ds] = float(v)
        except Exception:
            pass

    return ndx_map, vix_map, baa_map, dff_map


def _load_structural_archive_series(data_dir: Path) -> tuple[dict[str, float], dict[str, float]]:
    """加载标普 500 (^GSPC) 与芝加哥联储 NFCI 长历史序列。"""
    spx_map: dict[str, float] = {}
    nfci_map: dict[str, float] = {}
    research_market_dir = _resolve_research_market_dir(data_dir)

    seed_dir = COLLECTOR / "seed"
    for cand in (research_market_dir / "GSPC.json", seed_dir / "GSPC.json", data_dir / "GSPC.json"):
        if cand.is_file():
            try:
                res = json.loads(cand.read_text(encoding="utf-8"))["chart"]["result"][0]
                for t, c in zip(res["timestamp"], res["indicators"]["quote"][0]["close"]):
                    if isinstance(c, (int, float)) and math.isfinite(c) and c > 0:
                        spx_map[datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%d")] = float(c)
                break
            except Exception:
                pass

    for cand in (data_dir / "fred/NFCI.csv", seed_dir / "fred/NFCI.csv", research_market_dir / "nfci.csv"):
        if cand.is_file():
            try:
                with cand.open(encoding="utf-8") as f:
                    for row in csv.DictReader(f):
                        ds = (row.get("observation_date") or row.get("DATE") or "").strip()
                        v = (row.get("NFCI") or "").strip()
                        if ds and v and v != ".":
                            nfci_map[ds] = float(v)
                break
            except Exception:
                pass
    return spx_map, nfci_map


def classify_structural_dna(
    nfci: float | None,
    baa: float | None,
    fwd_pe: float | None,
    pe_prem: float | None,
    rel_3y: float | None,
    ma200_slope: float | None,
    dff_chg1y: float | None,
) -> dict:
    """零拟合宏观与估值底盘体检（Fail-Closed：若信用核心数据双缺，返回 UNKNOWN 而非假装健康 S0）。"""
    if nfci is None and baa is None:
        return {
            "code": "UNKNOWN",
            "name": "底盘数据缺失（暂停判绿）",
            "tone": "danger",
            "summary": "信用利差 BAA10Y 与金融条件 NFCI 均缺失，系统严禁默认判定为健康底盘，已进入安全暂停态。",
            "data_missing": True,
            "credit_stress": False,
            "severe_credit_freeze": False,
            "extreme_bubble": False,
            "guardrail_active": False,
        }

    credit_stress = (nfci is not None and nfci > 0.0) or (baa is not None and baa >= 2.60)
    severe_credit_freeze = (nfci is not None and nfci >= 0.25) or (baa is not None and baa >= 3.00)
    extreme_bubble = (
        (fwd_pe is not None and fwd_pe >= 32.0)
        or (pe_prem is not None and pe_prem >= 1.65)
        or (rel_3y is not None and rel_3y >= 75.0)
    )
    deep_bear_or_hike = (ma200_slope is not None and ma200_slope <= -4.0) or (dff_chg1y is not None and dff_chg1y >= 1.50)

    if severe_credit_freeze:
        code, name, tone = "S3", "金融/信用冻结型", "danger"
        desc = "信用利差处于高位（BAA10Y ≥3.0%）或金融条件明显收紧（NFCI ≥+0.25），已触发 36 周 10 笔防守慢接保护。"
    elif extreme_bubble:
        code, name, tone = "S2", "极端估值泡沫型", "danger"
        desc = "前瞻估值、相对标普溢价或 3 年超涨处于极端泡沫带（防 2000 科网式双杀），已触发 36 周 10 笔防守慢接保护。"
    elif credit_stress:
        code, name, tone = "S3", "信用偏紧观察型", "warn"
        desc = "金融条件或企业债利差初现收紧（NFCI >0 或 BAA ≥2.6%），保持冷静分批纪律、密切留意双灯变红。"
    elif deep_bear_or_hike:
        code, name, tone = "S1", "加息/中期慢熊型", "warn"
        desc = "年线已明显走弱（13周斜率 ≤-4%）或过去 1 年大幅加息（≥+1.5pp），保持纯时间分批节奏、切忌一把梭哈。"
    else:
        code, name, tone = "S0", "健康底盘型", "ok"
        desc = "金融环境宽松（NFCI <0）、企业债信用利差低位（BAA <2.6%）、无极端科技估值泡沫——与 2000 科网泡沫及 2008 银行冻结截然不同，可按常态纯时间纪律平稳分批。"

    return {
        "code": code,
        "name": name,
        "tone": tone,
        "summary": desc,
        "data_missing": False,
        "credit_stress": credit_stress,
        "severe_credit_freeze": severe_credit_freeze,
        "extreme_bubble": extreme_bubble,
        "guardrail_active": bool(severe_credit_freeze or extreme_bubble),
    }


def calc_remaining_tranches(done_n: int, rem_cash: float, total_budget: float, target_tranches: int) -> int:
    """前后端 100% 统一的中途变档剩余笔数公式（杜绝回测与页面出现两套执行口径）。

    - 未成交（done_n == 0）：严格按目标档位总笔数（顺风 4 笔 / 防守 7 笔）；
    - 已成交 >= 1 笔：剩余笔数 = max(1, target_tranches - done_n, ceil(rem_cash / (total_budget * 0.255)))，
      既保证按当前档位总笔数对齐，又保证从防守切回顺风时单笔永不超过约 25% 上限且每买 1 笔严格递减收敛。
    """
    if rem_cash <= 1e-6 or total_budget <= 0 or target_tranches <= 0:
        return 0
    if done_n <= 0:
        return target_tranches
    by_cap = math.ceil(rem_cash / (total_budget * 0.255))
    return max(1, target_tranches - done_n, by_cap)


def evaluate_panic_accel(
    regime_code: str,
    vix: float | None,
    vix_date: str | None,
    as_of_date: str | None,
    dd2y_pct: float | None,
    data_ok: bool = True,
) -> dict:
    """方案 A2 极端恐慌双倍吃笔门禁（严格 Fail-Closed：仅防守态 + 新鲜 VIX≥35 + 2年回撤≤-15% 激活）。"""
    vix_val = float(vix) if (isinstance(vix, (int, float)) and not isinstance(vix, bool) and math.isfinite(vix) and vix > 0) else None
    dd_val = float(dd2y_pct) if (isinstance(dd2y_pct, (int, float)) and not isinstance(dd2y_pct, bool) and math.isfinite(dd2y_pct)) else None
    vix_fresh = False
    vix_age_days = None
    if vix_val is not None and _is_valid_iso_date(vix_date) and _is_valid_iso_date(as_of_date):
        vix_age_days = (date.fromisoformat(as_of_date) - date.fromisoformat(vix_date)).days
        vix_fresh = (0 <= vix_age_days <= 3)

    vix_hit = bool(vix_fresh and vix_val is not None and vix_val >= 35.0)
    dd_hit = bool(dd_val is not None and dd_val <= -15.0)
    active = bool(data_ok and regime_code == "R" and vix_hit and dd_hit)
    if not data_ok or regime_code == "P":
        reason = "核心数据或状态机暂停，极端恐慌加速同步暂停"
    elif regime_code != "R":
        reason = "当前为绿灯顺风 3 周快买，无需恐慌加速（仅防守慢接期生效）"
    elif not vix_fresh:
        reason = "VIX 读数缺失或与美股收盘日错位，按常规防守按月慢接（Fail-Closed）"
    elif active:
        reason = f"防守期触发极端恐慌双倍吃笔（VIX {vix_val:.2f} ≥ 35 且 2 年回撤 {dd_val:.1f}% ≤ −15%，距上笔满 10 交易日可双倍吃笔）"
    else:
        reason = f"防守期未达极端恐慌双阈值（VIX {vix_val:.2f}/35，2 年回撤 {dd_val:.1f}%/−15%），按 36 周按月慢接"

    return {
        "enabled": True,
        "active": active,
        "vix": round(vix_val, 2) if vix_val is not None else None,
        "vix_date": vix_date if _is_valid_iso_date(vix_date) else None,
        "vix_age_days": vix_age_days,
        "vix_fresh": vix_fresh,
        "vix_threshold": 35.0,
        "dd2y_pct": round(dd_val, 2) if dd_val is not None else None,
        "dd2y_threshold": -15.0,
        "cooldown_td": 10,
        "multiplier": 2,
        "reason": reason,
    }


def classify_regime(
    macro_state: str,
    structural_freeze: bool = False,
    structural_bubble: bool = False,
    below_ma200: bool = False,
    data_missing: bool = False,
    dd2y_pct: float | None = None,
    dev200_pct: float | None = None,
    lock_date: str | None = None,
) -> dict:
    """V3.4 方案 A2 唯一真相源建仓节奏状态机（绿 3 周 4 笔 / 防守 36 周 10 笔 + Fail-Closed 故障暂停）。

    - 交易日跨度与页面文案 100% 精确一致：
      - normal_3w:   4 笔，间隔 5 交易日（每周 1 笔），末笔第 15 交易日 = 精确 3.0 周（25%×4）
      - defense_36w: 10 笔，间隔 20 交易日（每月 1 笔），末笔第 180 交易日 = 精确 36.0 周（10%×10）
      - 极端恐慌双倍吃笔由 `evaluate_panic_accel` 独立门禁控制（仅防守态且 VIX≥35 + dd2y≤-15% + 冷却满 10 交易日生效）。
    """
    if data_missing or macro_state not in ("green", "red"):
        return {
            "id": "data_paused",
            "code": "P",
            "quadrant": "数据缺失 / 过期 · 暂停自动建议",
            "tone": "danger",
            "tranches": 0,
            "weeks": 0,
            "first_pct": 0,
            "rest_pct": 0,
            "step_days": 0,
            "summary": "宏观双灯（BAA10Y / NFCI）或核心行情数据缺失/过期（stale）：系统遵循 Fail-Closed 原则，严禁假装绿灯自动出单，请点击顶部「立即刷新」确认数据恢复后再操作。",
        }

    macro_red = macro_state == "red"
    if macro_red or structural_freeze or structural_bubble or below_ma200:
        reasons = []
        if macro_red:
            reasons.append("信用/金融双灯亮红（BAA 20日 ≥+0.25pp 或 NFCI 8周 ≥+0.12）")
        if structural_freeze:
            reasons.append("绝对信用冻结（NFCI ≥+0.25 或 BAA ≥3.0%）")
        if structural_bubble:
            reasons.append("极端估值泡沫带（防 2000 式双杀）")
        if below_ma200:
            if dev200_pct is not None:
                dev_s = f"（{lock_date} 周收盘 {dev200_pct:+.1f}%）" if lock_date else f"（现 {dev200_pct:+.1f}%）"
            else:
                dev_s = ""
            reasons.append(f"跌破 200 日年线下方 2%{dev_s}（防 2022 式无违约慢熊）")
        reason_txt = "；".join(reasons)
        return {
            "id": "defense_36w",
            "code": "R",
            "quadrant": "防守慢接 · 36 周 10 笔按月买",
            "tone": "danger",
            "tranches": 10,
            "weeks": 36,
            "first_pct": 10,
            "rest_pct": 10,
            "step_days": 20,
            "summary": f"触发防守护栏（{reason_txt}）：方案 A2 强制拉长至精确 36 周（约 9 个月）分 10 笔纯时间按月慢买（首笔 10%，此后每 20 个交易日买 10%）；仅当防守期同时出现 VIX ≥ 35 且回撤 ≥ 15% 时，满 10 交易日冷却可提前双倍吃笔。余钱放短债/货基吃息，每周五美股收盘锁定复核一次，待全绿后下周切回 3 周快买。",
        }

    ma_pos_txt = (
        "处于 200 日年线 −2% 缓冲带上方"
        if (dev200_pct is not None and dev200_pct < 0.0)
        else "站在 200 日年线上方"
    )
    dip_note = (
        f"信用双灯绿灯、底盘健康且{ma_pos_txt}（距 2 年高点 {dd2y_pct:.1f}%）：方案 A2 采用精确 3 周分 4 笔纯时间每周买（每 5 交易日买 25%，压缩等待成本），每周五美股收盘锁定复核一次，余钱放短债/货基吃息。"
        if (dd2y_pct is not None and dd2y_pct <= -5.0)
        else f"信用双灯绿灯、无泡沫且{ma_pos_txt}：方案 A2 采用精确 3 周分 4 笔纯时间每周买完（首笔 25%，每 5 个交易日 / 每周买 25%，压缩等待成本）；每周五美股收盘锁定复核一次（周中不闪切），若周五收盘跌破 MA200−2% 或转红灯，下周起自动拉长至 36 周按月慢接。"
    )
    return {
        "id": "normal_3w",
        "code": "G",
        "quadrant": "绿灯顺风 · 3 周 4 笔每周买",
        "tone": "ok",
        "tranches": 4,
        "weeks": 3,
        "first_pct": 25,
        "rest_pct": 25,
        "step_days": 5,
        "summary": dip_note,
    }


def calc_objective_thermo_point(
    fwd_pe: float | None,
    pe_prem: float | None,
    ret_1y_pct: float | None,
    vol20_pct: float | None,
) -> dict:
    """严格零未来泄漏、固定物理标尺的二维客观位置与波动引擎（M35 × Vol20%）。

    设计说明（探索性实证 + 独立红队复核后的诚实定位）：
    - 用固定物理标尺描述估值与过去一年价格节奏（非严格样本外最优预测器，仅作市场状态与历史情景对照）：
        1) 纳指前瞻 12M P/E（T-1 已确认且限龄有效）：38x -> 0分，12x -> 100分
        2) 纳指/标普前瞻 P/E 相对溢价（同窗匹配且限龄有效）：1.65x -> 0分，0.90x -> 100分
        3) 过去 1 年（252 交易日）指数涨跌幅均值回归：+55% -> 0分，-35% -> 100分
      若任一原料缺失、陈旧断档或非有限数（NaN/Inf），诚实返回 None，绝不编造或截断伪造。
    - Y 轴（短期路径波动）：纯物理 20 日年化实现波动率 Vol20%（10%->0, 30%->50 警戒线, 50%+->100）。
    """
    def _finite(v) -> float | None:
        if isinstance(v, bool) or not isinstance(v, (int, float)):
            return None
        fv = float(v)
        return fv if math.isfinite(fv) else None

    def _clamp(v: float, lo: float = 0.0, hi: float = 100.0) -> float:
        return max(lo, min(hi, v))

    fpe_v = _finite(fwd_pe)
    prem_v = _finite(pe_prem)
    ret_v = _finite(ret_1y_pct)
    vol_v = _finite(vol20_pct)

    sub_pe = round(_clamp((38.0 - fpe_v) / 26.0 * 100.0), 1) if (fpe_v is not None and fpe_v > 0) else None
    sub_prem = round(_clamp((1.65 - prem_v) / 0.75 * 100.0), 1) if (prem_v is not None and prem_v > 0) else None
    sub_ret1y = round(_clamp((55.0 - ret_v) / 90.0 * 100.0), 1) if ret_v is not None else None
    m35 = (
        round((sub_pe + sub_prem + sub_ret1y) / 3.0, 1)
        if (sub_pe is not None and sub_prem is not None and sub_ret1y is not None)
        else None
    )
    vol_sc = round(_clamp((vol_v - 10.0) / 40.0 * 100.0), 1) if (vol_v is not None and vol_v >= 0) else None
    return {
        "m35_score": m35,
        "sub_pe": sub_pe,
        "sub_prem": sub_prem,
        "sub_ret1y": sub_ret1y,
        "vol20_scaled": vol_sc,
    }


def _calc_odds_raw(fi: dict) -> float:
    comp = [0.40 * fi["vix_z"], 0.25 * fi["baa_z"]]
    wt = 0.65
    if fi.get("vterm") is not None:
        comp.append(0.20 * max(-2.0, min(3.5, (fi["vterm"] - 0.90) / 0.10)))
        wt += 0.20
    if fi.get("fpe_r") is not None:
        comp.append(0.15 * (1.0 - 2.0 * fi["fpe_r"]) * 1.8)
        wt += 0.15
    return sum(comp) / wt


def _calc_risk_raw(fi: dict, mus: dict[str, float], sds: dict[str, float]) -> float:
    rv = [max(-3.0, min(3.5, (fi[k] - mus[k]) / sds[k])) for k in RISK_KEYS]
    return 0.40 * rv[0] - 0.25 * rv[1] + 0.20 * rv[2] + 0.15 * rv[3]


def _pct_rank_sorted(val: float, sorted_arr: list[float]) -> float:
    if not sorted_arr:
        return 50.0
    pos = bisect.bisect_right(sorted_arr, val)
    return round(pos / len(sorted_arr) * 100.0, 1)


def _run_strict_expanding_walkforward(
    dates: list[str],
    px: list[float],
    F: list[dict | None],
    burn_in_weeks: int = 120,
) -> tuple[list[tuple[float, float] | None], dict]:
    """严格因果扩张窗口「市场温度计」评分器（只做纯观测辅助，零未来信息泄漏）。

    V3.0 已彻底移除近 15 年准度接近抛硬币（AUC=0.528）且不参与决策的 1D 概率模型，
    仅保留严格因果的赔率温度与风险温度历史分位，供二维市场温度观测图参考。
    """
    N = len(dates)
    daily_scores: list[tuple[float, float] | None] = [None] * N
    wk_hist: list[int] = []
    odds_sorted: list[float] = []
    sum_k = {k: 0.0 for k in RISK_KEYS}
    sumsq_k = {k: 0.0 for k in RISK_KEYS}
    mus_cur = {k: 0.0 for k in RISK_KEYS}
    sds_cur = {k: 1.0 for k in RISK_KEYS}
    risk_sorted: list[float] = []

    for i in range(N):
        fi = F[i]
        if fi is None:
            continue
        is_wk = i >= 260 and (i - 260) % 5 == 0
        if is_wk:
            wk_hist.append(i)
            bisect.insort(odds_sorted, _calc_odds_raw(fi))
            n_w = len(wk_hist)
            for k in RISK_KEYS:
                v = fi[k]
                sum_k[k] += v
                sumsq_k[k] += v * v
            if n_w >= 30:
                mus_cur = {k: sum_k[k] / n_w for k in RISK_KEYS}
                sds_cur = {
                    k: math.sqrt(max(0.0, (sumsq_k[k] - n_w * mus_cur[k] * mus_cur[k]) / max(1, n_w - 1))) or 1.0
                    for k in RISK_KEYS
                }
                if n_w >= burn_in_weeks:
                    risk_sorted = sorted(_calc_risk_raw(F[j], mus_cur, sds_cur) for j in wk_hist)

        if len(wk_hist) >= burn_in_weeks and risk_sorted:
            ro = _calc_odds_raw(fi)
            rr = _calc_risk_raw(fi, mus_cur, sds_cur)
            daily_scores[i] = (_pct_rank_sorted(ro, odds_sorted), _pct_rank_sorted(rr, risk_sorted))

    latest_state = {
        "odds_sorted": odds_sorted,
        "risk_sorted": risk_sorted,
        "mus_cur": mus_cur,
        "sds_cur": sds_cur,
        "total_weeks": len(wk_hist),
    }
    return daily_scores, latest_state


def _compute_dynamic_benchmarks(
    dates: list[str],
    px: list[float],
    dff_s: list[float | None],
    history_weekly_full: list[list],
    vix_s: list[float | None] | None = None,
    dd2y: list[float | None] | None = None,
) -> dict:
    """每次刷新从真实 27 年历史动态计算全部对比与风险分箱（彻底消灭硬编码静态假表）。"""
    N = len(dates)
    idx_of = {d: i for i, d in enumerate(dates)}
    wk_mode = {r[0]: r[10] for r in history_weekly_full}  # 'G' or 'R'

    def _sim_one(start_i: int, strategy: str, horizon: int) -> tuple[float, float, float] | None:
        if start_i + horizon + 1 >= N:
            return None
        d0 = dates[start_i]
        code0 = wk_mode.get(d0, "G")

        def _plan(code: str) -> tuple[int, int, float]:
            if code == "P":
                return (0, 0, 0.0)
            if strategy == "lump":
                return (1, 0, 1.0)
            if strategy == "fix6":
                return (4, 10, 0.25)
            if strategy == "fix14":
                return (6, 13, 1.0 / 6.0)
            if strategy == "fix24":
                return (7, 20, 0.16)
            # V3.4 方案 A2：绿灯顺风 3周4笔(每5日25%)，防守慢接 36周10笔(首10%+9×10%,每20日) + 防守期VIX≥35且回撤≥15%满10日双倍吃笔
            return (10, 20, 0.10) if code == "R" else (4, 5, 0.25)

        cash = 1.0
        shares = 0.0
        cur_code = code0
        tr_n, cur_step, first_w = _plan(code0)
        t_start = start_i + 1
        if first_w > 0 and tr_n > 0:
            spend0 = cash * first_w
            shares += spend0 / px[t_start]
            cash -= spend0
            buys_done = 1
            rem_tranches = max(0, tr_n - 1)
            last_buy_t = t_start
        else:
            buys_done = 0
            rem_tranches = 0
            last_buy_t = start_i
        peak = 1.0
        mdd = 0.0
        eq_sum = 0.0

        for t in range(t_start, t_start + horizon):
            if t > t_start:
                r_ann = (dff_s[t] or 0.0) / 100.0
                cash *= 1.0 + r_ann / 252.0
                prev_d = dates[t - 1]
                # 仅在每周复盘日检查变档，调用与前端 100% 相同的 calc_remaining_tranches（暂停态 P 不买入！）
                if strategy == "v3_2state" and cash > 1e-6 and prev_d in wk_mode:
                    cur_code = wk_mode[prev_d]
                    new_n, new_step, new_first_w = _plan(cur_code)
                    cur_step = new_step
                    tr_n = new_n
                    if cur_code == "P":
                        rem_tranches = 0
                    elif buys_done == 0 and new_first_w > 0:
                        spend_init = cash * new_first_w
                        shares += spend_init / px[t]
                        cash -= spend_init
                        buys_done = 1
                        rem_tranches = max(0, tr_n - 1)
                        last_buy_t = t
                    else:
                        rem_tranches = calc_remaining_tranches(buys_done, cash, 1.0, tr_n)
                if cash > 1e-6 and rem_tranches > 0 and cur_step > 0:
                    panic_hit = (
                        strategy == "v3_2state"
                        and cur_code == "R"
                        and buys_done > 0
                        and vix_s is not None
                        and dd2y is not None
                        and vix_s[t - 1] is not None
                        and dd2y[t - 1] is not None
                        and vix_s[t - 1] >= 35.0
                        and dd2y[t - 1] <= -0.15
                        and (t - last_buy_t) >= 10
                    )
                    if panic_hit:
                        cur_rem = calc_remaining_tranches(buys_done, cash, 1.0, tr_n)
                        spend = cash if cur_rem <= 2 else cash * (2.0 / cur_rem)
                        shares += spend / px[t]
                        cash -= spend
                        buys_done += 1
                        rem_tranches = calc_remaining_tranches(buys_done, cash, 1.0, tr_n)
                        last_buy_t = t
                    elif (t - last_buy_t) >= max(1, cur_step):
                        cur_rem = calc_remaining_tranches(buys_done, cash, 1.0, tr_n) if strategy == "v3_2state" else rem_tranches
                        spend = cash if cur_rem <= 1 else cash / cur_rem
                        shares += spend / px[t]
                        cash -= spend
                        buys_done += 1
                        rem_tranches = calc_remaining_tranches(buys_done, cash, 1.0, tr_n) if strategy == "v3_2state" else (rem_tranches - 1)
                        last_buy_t = t
            nav = cash + shares * px[t]
            eq_sum += (shares * px[t]) / nav
            if nav > peak:
                peak = nav
            dd = nav / peak - 1.0
            if dd < mdd:
                mdd = dd
        return (nav - 1.0) * 100.0, mdd * 100.0, (eq_sum / horizon) * 100.0

    def _summarize_cohort(rows: list[list]) -> list[dict]:
        items = [
            ("v3_2state", "V3.4 方案A2（绿3周/防36周+VIX≥35双倍）"),
            ("fix14", "对照组 · 固定 14 周等权定投"),
            ("fix6", "对照组 · 固定 6 周双周定投"),
            ("fix24", "对照组 · 固定 24 周按月定投"),
            ("lump", "对照组 · 当天一次性全仓"),
        ]
        out_rows = []
        for skey, sname in items:
            r1, m1, e1, r2 = [], [], [], []
            for row in rows:
                idx = idx_of.get(row[0])
                if idx is None:
                    continue
                res1 = _sim_one(idx, skey, 252)
                if res1:
                    r1.append(res1[0])
                    m1.append(res1[1])
                    e1.append(res1[2])
                res2 = _sim_one(idx, skey, 504)
                if res2:
                    r2.append(res2[0])
            if not r1:
                continue
            sr1 = sorted(r1)
            k10 = max(1, int(len(sr1) * 0.10))
            out_rows.append({
                "key": skey,
                "name": sname,
                "n_1y": len(r1),
                "avg_1y_pct": round(sum(r1) / len(r1), 2),
                "avg_2y_pct": round(sum(r2) / len(r2), 2) if r2 else None,
                "avg_mdd1y_pct": round(sum(m1) / len(m1), 2),
                "cvar10_1y_pct": round(sum(sr1[:k10]) / k10, 2),
                "avg_equity_exp_pct": round(sum(e1) / len(e1), 1),
            })
        return out_rows

    # 动态计算真实风险温度 5 档（日频次日收盘入场 127 交易日内跌 >=12% / >=20% 真实频率）
    risk_bands = []
    for lo, hi, lbl in (
        (0, 20, "极低波动 (0–20)"),
        (20, 40, "偏低波动 (20–40)"),
        (40, 60, "中性波动 (40–60)"),
        (60, 80, "偏高波动 (60–80)"),
        (80, 101, "极高剧震 (80–100)"),
    ):
        d12, d20, tot = 0, 0, 0
        mdds = []
        for row in history_weekly_full:
            rk = row[6]
            if not (lo <= rk < hi):
                continue
            j = idx_of.get(row[0])
            if j is None or j + 128 >= N:
                continue
            tot += 1
            worst = min(px[j + 1 : j + 128]) / px[j + 1] - 1.0
            mdds.append(worst * 100.0)
            if worst <= -0.12:
                d12 += 1
            if worst <= -0.20:
                d20 += 1
        mdds.sort()
        med_dd = round(mdds[len(mdds) // 2], 1) if mdds else None
        risk_bands.append({
            "band": lbl,
            "lo": lo,
            "hi": hi,
            "n": tot,
            "prob_dd12_6m": round(d12 / tot * 100.0, 1) if tot else None,
            "prob_dd20_6m": round(d20 / tot * 100.0, 1) if tot else None,
            "med_worst6m": med_dd,
        })

    rows_2011 = [r for r in history_weekly_full if r[0] >= "2011-01-01"]
    rows_dip = [r for r in history_weekly_full if r[0] >= "2011-01-01" and r[9] <= -10.0]
    return {
        "computed_dynamically": True,
        "methodology": "NDX 价格指数（末段重叠锚点拼接 QQQ）日频收盘 + DFF 现金复利，与实盘完全一致的每周五收盘锁定变档（暂停态 P 停买）；2011-05-25 前禁用未公开 NFCI，2011 后 NFCI 取 FRED 现行修订序列；不含分红、人民币溢价/汇兑与整手损耗。",
        "full_27y": _summarize_cohort(history_weekly_full),
        "recent_15y": _summarize_cohort(rows_2011),
        "recent_dip10": _summarize_cohort(rows_dip),
        "risk_quintiles": risk_bands,
    }


def _prev_cn_trading_day(d_iso: str, lag_sessions: int = 2) -> str:
    """按沪深交易日历严格回溯 lag_sessions 个交易日（超出官方日历年份时按工作日回溯）。"""
    cur = date.fromisoformat(d_iso)
    count = 0
    guard = 0
    while count < lag_sessions and guard < 30:
        cur -= timedelta(days=1)
        guard += 1
        is_open = v32_premium.mainland_session(cur) if v32_premium is not None else None
        if is_open is True or (is_open is None and cur.weekday() < 5):
            count += 1
    return cur.isoformat()


def _parse_quote_bj_day(quote_at: str | None) -> str | None:
    if not quote_at or not isinstance(quote_at, str):
        return None
    try:
        dt_obj = datetime.fromisoformat(quote_at)
        if dt_obj.tzinfo is None:
            return None
        return dt_obj.astimezone(BJ).date().isoformat()
    except ValueError:
        return None


def _collect_cn_etf_board(
    data_dir: Path,
    ndx_map: dict[str, float],
    live_bundle: dict,
    snapshot: dict,
    previous: dict | None,
    now: datetime | None = None,
) -> dict:
    """采集并计算人民币场内 6 只主流纳指 100 ETF 横向比价面板（严格同刻对齐 + 停牌剔除 + 原子时间戳）。"""
    now_dt = now or datetime.now(timezone.utc)
    today_bj = now_dt.astimezone(BJ).date()
    today_bj_iso = today_bj.isoformat()
    today_ny_iso = now_dt.astimezone(NY).date().isoformat()
    research_root = data_dir
    etf_data_dir = research_root / "data/etf"
    etf_live_dir = research_root / "live/etf"

    fx_map: dict[str, float] = {}
    cny_json = research_root / "data/market/CNY.json"
    if cny_json.is_file():
        try:
            res = json.loads(cny_json.read_text(encoding="utf-8"))["chart"]["result"][0]
            fx_zone = ZoneInfo((res.get("meta") or {}).get("exchangeTimezoneName") or "Europe/London")
            for t, c in zip(res["timestamp"], res["indicators"]["quote"][0]["close"]):
                if isinstance(c, (int, float)) and math.isfinite(c) and c > 0:
                    ds = datetime.fromtimestamp(t, fx_zone).date().isoformat()
                    if ds <= today_bj_iso:
                        fx_map[ds] = float(c)
        except Exception:
            pass
    for d, v in (live_bundle.get("fx_recent") or {}).items():
        if _is_valid_iso_date(d) and d <= today_bj_iso and isinstance(v, (int, float)) and math.isfinite(v) and v > 0:
            fx_map[d] = float(v)

    ndx_days = sorted(d for d in ndx_map.keys() if _is_valid_iso_date(d) and d <= max(today_ny_iso, today_bj_iso))
    fx_days = sorted(fx_map.keys())
    latest_fx = round(fx_map[fx_days[-1]], 4) if fx_days else None
    latest_fx_date = fx_days[-1] if fx_days else ""
    latest_ndx_date = ndx_days[-1] if ndx_days else ""

    snap_etfs = (snapshot.get("etfs") or {}).get("funds") or {}
    cn_quotes = live_bundle.get("cn_quotes") or {}
    cn_navs = live_bundle.get("cn_navs") or {}
    cn_recent_bars = live_bundle.get("cn_recent_bars") or {}
    cn_nav_hist = live_bundle.get("cn_nav_hist") or {}
    prev_items = {it["code"]: it for it in ((previous or {}).get("cn_etfs") or {}).get("items") or [] if isinstance(it, dict) and it.get("code")}

    def _split_adj(code: str, d_iso: str, kind: str) -> float:
        sp = CN_ETF_SPLITS.get(code)
        if not sp:
            return 1.0
        first_px, first_nav, factor = sp
        return factor if d_iso >= (first_px if kind == "price" else first_nav) else 1.0

    def _roll_same_time_nav(nav_val: float, nav_d: str, quote_day: str) -> tuple[float | None, str | None, str | None]:
        """严格同刻推算：A 股 quote_day 收盘/盘中仅可知严格早于 quote_day 的净值、美股收盘与完整日汇率！"""
        if not (nav_val > 0 and ndx_days and fx_days):
            return None, None, None
        if not (_is_valid_iso_date(nav_d) and _is_valid_iso_date(quote_day)) or nav_d >= quote_day:
            return None, None, None
        ua = bisect.bisect_right(ndx_days, nav_d) - 1
        ub = bisect.bisect_left(ndx_days, quote_day) - 1
        fa = bisect.bisect_right(fx_days, nav_d) - 1
        fb = bisect.bisect_left(fx_days, quote_day) - 1
        if min(ua, ub, fa, fb) < 0 or ub < ua or fb < fa:
            return None, None, None
        qd_obj = date.fromisoformat(quote_day)
        if (qd_obj - date.fromisoformat(ndx_days[ub])).days > 10:
            return None, None, None
        if (qd_obj - date.fromisoformat(fx_days[fb])).days > 10:
            return None, None, None
        est = nav_val * (ndx_map[ndx_days[ub]] / ndx_map[ndx_days[ua]]) * (fx_map[fx_days[fb]] / fx_map[fx_days[fa]])
        return est, ndx_days[ub], fx_days[fb]

    local_bj = now_dt.astimezone(BJ)
    expected_day = today_bj
    if (local_bj.hour, local_bj.minute) < (9, 30):
        expected_day -= timedelta(days=1)
    while not _is_cn_trading_session(expected_day.isoformat()):
        expected_day -= timedelta(days=1)

    items: list[dict] = []
    for meta in CN_NASDAQ_ETFS:
        code, sym = meta["code"], meta["sym"]
        # 读取本地归档 + 腾讯近 90 天连续日 K（消除稀疏缺口）
        bar_map: dict[str, float] = {}
        for ddir in (etf_data_dir, etf_live_dir):
            bp = ddir / f"{sym}.json"
            if bp.is_file():
                try:
                    for r in json.loads(bp.read_text(encoding="utf-8"))[-180:]:
                        if float(r.get("volume") or 0) > 0:
                            bar_map[r["day"][:10]] = float(r["close"])
                except Exception:
                    pass
        for d_r, c_r in (cn_recent_bars.get(code) or {}).items():
            if isinstance(c_r, (int, float)) and c_r > 0:
                bar_map[d_r] = float(c_r)

        nav_hist: dict[str, float] = {}
        etf_cache_dir = data_dir / "etf"
        for ddir in (etf_data_dir, etf_live_dir, etf_cache_dir):
            np_file = ddir / f"{code}.js"
            if np_file.is_file():
                try:
                    m = re.search(r"Data_netWorthTrend\s*=\s*(\[.*?\]);", np_file.read_text(encoding="utf-8", errors="ignore"), re.S)
                    if m:
                        for row in json.loads(m.group(1))[-180:]:
                            if row.get("y") and float(row["y"]) > 0:
                                ds = datetime.fromtimestamp(row["x"] / 1000.0, BJ).date().isoformat()
                                if ds <= today_bj_iso:
                                    nav_hist[ds] = float(row["y"])
                except Exception:
                    pass
        for ds_l, y_l in (cn_nav_hist.get(code) or {}).items():
            if _is_valid_iso_date(ds_l) and ds_l <= today_bj_iso and isinstance(y_l, (int, float)) and y_l > 0:
                nav_hist[ds_l] = float(y_l)

        # 择源前置有效性检验：必须为有效沪深交易日、非未来时间戳、0<=age<=7，按(最新交易日, 源优先级)择优，严禁旧源挡新源！
        q_live = cn_quotes.get(code)
        q_snap = snap_etfs.get(code)
        q_prev = prev_items.get(code)
        valid_q_cands: list[dict] = []
        for src_tag, prio, cand in (("live", 3, q_live), ("snap", 2, q_snap), ("prev", 1, q_prev)):
            if not isinstance(cand, dict):
                continue
            p_v = cand.get("price")
            qa = cand.get("quote_at")
            if not (type(p_v) in (int, float) and math.isfinite(p_v) and p_v > 0 and isinstance(qa, str)):
                continue
            try:
                dt_qa = datetime.fromisoformat(qa)
                if dt_qa.tzinfo is None:
                    continue
            except ValueError:
                continue
            if dt_qa > now_dt:
                continue
            qd = dt_qa.astimezone(BJ).date().isoformat()
            if (not _is_cn_trading_session(qd) or cand.get("quote_error")
                    or any(cand.get(key) and cand[key] != qd for key in ("quote_date", "quote_day"))):
                continue
            age_d = (today_bj - date.fromisoformat(qd)).days
            if age_d < 0 or age_d > 7:
                continue
            has_explicit_susp = "suspended" in cand and isinstance(cand.get("suspended"), bool)
            valid_q_cands.append({
                "src": src_tag,
                "prio": prio,
                "price": round(float(p_v), 3),
                "quote_at": qa,
                "quote_dt": dt_qa,
                "quote_day": qd,
                "chg_pct": cand.get("chg_pct"),
                "turnover_wan": cand.get("turnover_wan"),
                "has_explicit_susp": has_explicit_susp,
                "suspended": bool(cand["suspended"]) if has_explicit_susp else None,
            })

        # Prefer the actual closing print over a higher-priority intraday tick.
        close_due = expected_day < today_bj or local_bj.hour >= 15
        valid_q_cands.sort(key=lambda x: (x["quote_day"], close_due and x["quote_dt"].astimezone(BJ).hour >= 15,
                                         x["prio"], x["quote_dt"]), reverse=True)
        chosen_q = valid_q_cands[0] if valid_q_cands else None

        # 停牌状态防丢失铁律：已确认停牌的证券，绝不允许被缺乏停牌字段的备选源洗白，必须取得更新且明确非停牌的主源证据才能复牌！
        prev_susp = bool(isinstance(q_prev, dict) and (q_prev.get("suspended") is True or q_prev.get("status") == "suspended"))
        prev_q_dt = None
        if isinstance(q_prev, dict) and isinstance(q_prev.get("quote_at"), str):
            try:
                dt_tmp = datetime.fromisoformat(q_prev["quote_at"])
                if dt_tmp.tzinfo is not None:
                    prev_q_dt = dt_tmp
            except ValueError:
                prev_q_dt = None

        price = chosen_q["price"] if chosen_q else None
        quote_at = chosen_q["quote_at"] if chosen_q else None
        quote_day = chosen_q["quote_day"] if chosen_q else None
        chg_pct = chosen_q["chg_pct"] if chosen_q else None
        turnover_wan = chosen_q["turnover_wan"] if chosen_q else None
        if chosen_q is None:
            suspended = prev_susp
        elif chosen_q["has_explicit_susp"]:
            if chosen_q["suspended"]:
                suspended = True
            elif prev_susp and prev_q_dt is not None and chosen_q["quote_dt"] <= prev_q_dt:
                suspended = True
            else:
                suspended = False
        else:
            # 备选源（如 snap_etfs）不含停牌字段：若上一状态已停牌或当日成交额为 0，保守维持停牌不可买
            suspended = True if (prev_susp or (turnover_wan is not None and float(turnover_wan) <= 0.0)) else False

        quote_age_days = (today_bj - date.fromisoformat(quote_day)).days if quote_day else 999
        # Intraday ticks cannot substitute for the expected closing print.
        quote_stale = (chosen_q is None or (not close_due and chosen_q["src"] == "prev") or quote_day != expected_day.isoformat() or not 0 <= quote_age_days <= 7
                       or (close_due and chosen_q["quote_dt"].astimezone(BJ).hour < 15))

        # 收集官方单位净值候选，严格分离「同刻已知净值 (nd < quote_day)」与「盘后已出同日净值 (nd == quote_day)」！
        raw_nav_cands: list[tuple[str, float]] = []
        if cn_navs.get(code) and cn_navs[code].get("nav_date") and cn_navs[code].get("nav"):
            raw_nav_cands.append((str(cn_navs[code]["nav_date"])[:10], float(cn_navs[code]["nav"])))
        if isinstance(q_snap, dict) and q_snap.get("nav_date") and q_snap.get("nav"):
            raw_nav_cands.append((str(q_snap["nav_date"])[:10], float(q_snap["nav"])))
        if isinstance(q_prev, dict) and q_prev.get("nav_date") and q_prev.get("nav"):
            raw_nav_cands.append((str(q_prev["nav_date"])[:10], float(q_prev["nav"])))
        if nav_hist:
            # A new same-day NAV must not displace the last known earlier NAV.
            raw_nav_cands.extend(nav_hist.items())

        clean_nav_cands = [
            (nd, nv) for nd, nv in raw_nav_cands
            if _is_valid_iso_date(nd) and nd <= today_bj_iso and isinstance(nv, (int, float)) and math.isfinite(nv) and nv > 0
        ]
        for nd_c, nv_c in clean_nav_cands:
            nav_hist[nd_c] = nv_c

        same_time_navs = [(nd, nv) for nd, nv in clean_nav_cands if quote_day and nd < quote_day]
        same_time_navs.sort(key=lambda x: x[0])
        nav_date, nav_val = same_time_navs[-1] if same_time_navs else ("", None)

        same_day_navs = [(nd, nv) for nd, nv in clean_nav_cands if quote_day and nd == quote_day]
        same_day_official_nav = same_day_navs[-1][1] if same_day_navs else None

        # 若当日未停牌且有效，补入日线尾点
        if price and quote_day and not suspended and not quote_stale:
            bar_map[quote_day] = float(price)

        # 严格 PIT 估算历史近 60 个交易日溢价序列（截断于 <= quote_day，剔除非交易日，按沪深日历回退 T-2！）
        b_cutoff = quote_day if quote_day else today_bj_iso
        b_days = sorted(d for d in bar_map.keys() if _is_cn_trading_session(d) and d <= b_cutoff)
        n_days = sorted(nav_hist.keys())
        hist_prems: list[tuple[str, float]] = []
        for d_b in b_days[-75:]:
            t_minus_2 = _prev_cn_trading_day(d_b, 2)
            jn = bisect.bisect_right(n_days, t_minus_2) - 1
            if jn < 0:
                continue
            nd = n_days[jn]
            if nd >= d_b or (date.fromisoformat(d_b) - date.fromisoformat(nd)).days > 10:
                continue
            est_n, _, _ = _roll_same_time_nav(nav_hist[nd] * _split_adj(code, nd, "nav"), nd, d_b)
            if est_n and est_n > 0:
                adj_px = bar_map[d_b] * _split_adj(code, d_b, "price")
                hist_prems.append((d_b, (adj_px / est_n - 1.0) * 100.0))

        med_vals = [v for _, v in hist_prems]
        med_as_of = hist_prems[-1][0] if hist_prems else None
        med30_n = min(30, len(med_vals))
        med60_n = min(60, len(med_vals))
        med30 = round(_stats.median(med_vals[-30:]), 2) if len(med_vals) >= 15 else None
        med60 = round(_stats.median(med_vals[-60:]), 2) if len(med_vals) >= 20 else None

        # 严格同刻估算净值与溢价（仅用 nd < quote_day、ndx_date < quote_day、fx_date < quote_day！）
        est_nav = None
        est_prem_pct = None
        same_us_date = None
        same_fx_date = None
        next_open_est_nav = None
        overnight_us_chg_pct = None
        if price and quote_day and not quote_stale and nav_val and nav_date:
            if 0 < (date.fromisoformat(quote_day) - date.fromisoformat(nav_date)).days <= 15:
                est_raw, same_us_date, same_fx_date = _roll_same_time_nav(nav_val, nav_date, quote_day)
                if est_raw and est_raw > 0:
                    est_nav = round(est_raw, 4)
                    est_prem_pct = round((float(price) / est_nav - 1.0) * 100.0, 2)
                    # 下一开盘理论参考净值单独展示（绝不反向混入同刻溢价！）
                    if latest_ndx_date and same_us_date and latest_ndx_date > same_us_date:
                        us_chg = ndx_map[latest_ndx_date] / ndx_map[same_us_date]
                        fx_chg = (fx_map[latest_fx_date] / fx_map[same_fx_date]) if (latest_fx_date and same_fx_date and latest_fx_date > same_fx_date) else 1.0
                        overnight_us_chg_pct = round((us_chg - 1.0) * 100.0, 2)
                        next_open_est_nav = round(same_day_official_nav, 4) if same_day_official_nav else round(est_raw * us_chg * fx_chg, 4)
                    elif same_day_official_nav is not None and abs(same_day_official_nav - est_nav) >= 0.0002:
                        next_open_est_nav = round(same_day_official_nav, 4)

        if quote_stale:
            status = "stale"
        elif suspended:
            status = "suspended"
        elif est_prem_pct is None:
            status = "stale"
        else:
            status = "ready"
        tradable = status == "ready"

        vs_med30 = round(est_prem_pct - med30, 2) if (est_prem_pct is not None and med30 is not None) else None
        vs_med60 = round(est_prem_pct - med60, 2) if (est_prem_pct is not None and med60 is not None) else None
        items.append({
            "code": code,
            "name": meta["name"],
            "fee_pct": meta["fee_pct"],
            "low_fee": meta["low_fee"],
            "status": status,
            "tradable": tradable,
            "suspended": suspended,
            "price": price,
            "chg_pct": chg_pct,
            "turnover_wan": turnover_wan,
            "quote_at": quote_at,
            "quote_day": quote_day,
            "quote_date": quote_day,
            "nav": round(float(nav_val), 4) if nav_val is not None else None,
            "nav_date": nav_date,
            "est_nav": est_nav,
            "est_prem_pct": est_prem_pct,
            "same_us_date": same_us_date,
            "same_fx_date": same_fx_date,
            "next_open_est_nav": next_open_est_nav,
            "overnight_us_date": (latest_ndx_date if (latest_ndx_date and same_us_date and latest_ndx_date > same_us_date) else quote_day) if next_open_est_nav is not None else None,
            "overnight_us_chg_pct": overnight_us_chg_pct,
            "med30_prem_pct": med30,
            "med60_prem_pct": med60,
            "med30_n": med30_n,
            "med60_n": med60_n,
            "med_as_of": med_as_of,
            "vs_med30_pp": vs_med30,
            "vs_med60_pp": vs_med60,
            "is_cheapest": False,
        })

    # 仅在可交易（非停牌、非过期）的低费率优选池里选当日横向最便宜标的
    low_valid = [x for x in items if x["low_fee"] and x["tradable"] and x["est_prem_pct"] is not None]
    cheapest_code = None
    if low_valid:
        low_valid.sort(key=lambda x: x["est_prem_pct"])
        low_valid[0]["is_cheapest"] = True
        cheapest_code = low_valid[0]["code"]
    # 与同池可交易的最高溢价低费率 ETF（优先对照可交易的 513100）算立省空间
    ref_cmp = next((x for x in low_valid if x["code"] == "513100"), low_valid[-1] if len(low_valid) >= 2 else None)
    best_p = low_valid[0]["est_prem_pct"] if low_valid else None
    save_vs_ref = round(ref_cmp["est_prem_pct"] - best_p, 2) if (ref_cmp and best_p is not None) else None
    save_ref_code = ref_cmp["code"] if ref_cmp else None

    # 排序：可交易低费率池升序 -> 可交易高费率对照 -> 停牌/过期置底
    items.sort(key=lambda x: (
        0 if (x["tradable"] and x["low_fee"]) else (1 if x["tradable"] else 2),
        x["est_prem_pct"] if x["est_prem_pct"] is not None else 999.0,
    ))
    any_overnight = next((x for x in items if x.get("next_open_est_nav") is not None), None)
    return {
        "expected_day": expected_day.isoformat(),
        "healthy": len(low_valid) > 0,
        "own_healthy": len(low_valid) > 0,
        "parent_stale": False,
        "usdcny": latest_fx,
        "usdcny_date": latest_fx_date,
        "us_ref_date": latest_ndx_date,
        "quote_day": low_valid[0]["quote_day"] if low_valid else None,
        "quote_date": low_valid[0]["quote_day"] if low_valid else None,
        "overnight_us_date": any_overnight["overnight_us_date"] if any_overnight else None,
        "overnight_us_chg_pct": any_overnight["overnight_us_chg_pct"] if any_overnight else None,
        "default_rf_pct": 1.50,
        "cheapest_code": cheapest_code,
        "save_vs_ref_pp": save_vs_ref,
        "save_ref_code": save_ref_code,
        "items": items,
    }


def _compact_qqqm_ohlcv(qqqm_ohlcv, cutoff_iso):
    """Pack native bars only. Check full weeks before trimming the daily window."""
    if not isinstance(qqqm_ohlcv, dict) or not qqqm_ohlcv:
        return [], []
    cutoff = date.fromisoformat(cutoff_iso)
    by_day = {}
    for ds in sorted(d for d in qqqm_ohlcv if _is_valid_iso_date(d) and d <= cutoff_iso):
        day = date.fromisoformat(ds)
        raw = qqqm_ohlcv[ds]
        if day.isoformat() != ds or not _qqqm_chart_session(day) or not isinstance(raw, dict):
            continue
        bar = _qqqm_ohlcv_bar(raw.get("close"), raw.get("open"), raw.get("high"), raw.get("low"), raw.get("volume"))
        if bar is not None:
            by_day[day] = [ds, bar["open"], bar["high"], bar["low"], bar["close"], bar["volume"]]

    weekly = []
    for _, group in groupby(by_day, key=lambda d: d.isocalendar()[:2]):
        days = list(group)
        monday = days[0] - timedelta(days=days[0].weekday())
        sessions = (monday + timedelta(days=i) for i in range(5))
        if days != [d for d in sessions if d <= cutoff and _qqqm_chart_session(d)]:
            continue
        week = [by_day[d] for d in days]
        volumes = [row[5] for row in week if row[5] is not None]
        weekly.append([week[-1][0], week[0][1], max(row[2] for row in week), min(row[3] for row in week),
                       week[-1][4], sum(volumes) if volumes else None])
    return list(by_day.values())[-504:], weekly


def collect_qqqm_system(
    previous: dict | None,
    snapshot: dict,
    fred_feeds: dict | None,
    now: datetime,
    cache_dir: Path | None = None,
) -> dict:
    """采集并计算 QQQM V3.4 极简稳健建仓系统全部实时指标、历史周表与动态实证对照。"""
    data_dir = cache_dir.parent if cache_dir else COLLECTOR / ".cache"
    ndx_map, vix_map, baa_map, dff_map = _load_local_archive_series(data_dir)
    spx_map, nfci_map = _load_structural_archive_series(data_dir)

    readings = snapshot.get("readings") or {}
    qqq_reading = readings.get("QQQ") or {}
    qqq_hist = qqq_reading.get("history") or []
    now_ny_iso = expected_close(now).isoformat()
    if snapshot.get("error") or not qqq_hist or qqq_hist[-1].get("date") != now_ny_iso:
        raise ValueError(f"Missing confirmed QQQ close for {now_ny_iso}")
    q_map = {
        r["date"]: float(r["price"])
        for r in qqq_hist
        if _is_valid_iso_date(r.get("date")) and r["date"] <= now_ny_iso and isinstance(r.get("price"), (int, float)) and r["price"] > 0
    }

    if ndx_map and q_map:
        common = sorted(set(ndx_map.keys()) & set(q_map.keys()))
        anchor_d = common[-1] if common else None
        if anchor_d:
            ratio_nq = ndx_map[anchor_d] / q_map[anchor_d]
            for d, qp in q_map.items():
                if d > anchor_d:
                    ndx_map[d] = qp * ratio_nq
    elif q_map and not ndx_map:
        for d, qp in q_map.items():
            ndx_map[d] = qp * 41.14

    live_bundle = fetch_qqqm_and_vxn()
    qqqm_daily = live_bundle.get("qqqm_daily") or {}
    qqqm_ext = live_bundle.get("qqqm_ext")
    vxn_live = live_bundle.get("vxn")
    vix_recent = live_bundle.get("vix_recent") or {}
    vix3m_recent = live_bundle.get("vix3m_recent") or {}

    vix_csv = _resolve_vol_cache_csv(data_dir, "VIX_History.csv")
    if vix_csv is not None:
        try:
            with vix_csv.open(encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    ds = (row.get("DATE") or row.get("Date") or "").strip()
                    val = (row.get("CLOSE") or row.get("Close") or "").strip()
                    if ds and val:
                        if "/" in ds:
                            mm, dd_s, yy = ds.split("/")
                            ds = f"{yy}-{int(mm):02d}-{int(dd_s):02d}"
                        vix_map[ds[:10]] = float(val)
        except Exception:
            pass
    vix_gap_filled = 0
    for d, v in vix_recent.items():
        if d not in vix_map:
            vix_gap_filled += 1
        vix_map[d] = v

    vs = snapshot.get("vol_stress") or {}
    vs_series = vs.get("series") or {}
    vix_latest_val = (vs_series.get("vix") or {}).get("value")
    vix_latest_date = (vs_series.get("vix") or {}).get("date")
    vix3m_latest_val = (vs_series.get("vix3m") or {}).get("value")
    vix3m_latest_date = (vs_series.get("vix3m") or {}).get("date")
    vvix_latest_val = (vs_series.get("vvix") or {}).get("value")

    # 严格日期对齐防护：仅当 vix_latest_date 与最近 QQQ 收盘日严格相等时才写入（杜绝跨日时间穿越）
    last_qqq_date = qqq_hist[-1]["date"] if qqq_hist else None
    if isinstance(vix_latest_val, (int, float)) and last_qqq_date and vix_latest_date == last_qqq_date:
        vix_map[last_qqq_date] = float(vix_latest_val)

    # 读取实盘宏观双灯（保持原始状态 green / red / stale，绝不把 stale 静默压成绿灯）
    # The daily preview must be based on the latest close, even on a holiday-shortened week.
    macro_plan = {}
    if last_qqq_date:
        macro_plan = v32_macro.macro_lights(
            date.fromisoformat(last_qqq_date), fred_feeds or {}, as_of=now.astimezone(NY).date()
        )
    macro_state = macro_plan.get("state") or "stale"
    macro_red = macro_state == "red"
    macro_stale = macro_state not in ("green", "red")

    macro_series = macro_plan.get("series") or {}
    baa_obj = macro_series.get("BAA10Y") or {}
    nfci_obj = macro_series.get("NFCI") or {}
    if isinstance(baa_obj.get("value"), (int, float)) and baa_obj.get("date"):
        baa_map[baa_obj["date"]] = float(baa_obj["value"])
    if isinstance(nfci_obj.get("value"), (int, float)) and nfci_obj.get("date"):
        nfci_map[nfci_obj["date"]] = float(nfci_obj["value"])

    # 前瞻估值周表（QQQ + ^GSPC）
    fpe_map: dict[str, float] = {}
    fpe_spx_map: dict[str, float] = {}
    for mkt_item in (snapshot.get("forward_valuation") or {}).get("markets") or []:
        sym = mkt_item.get("symbol")
        tgt = fpe_map if sym == "QQQ" else (fpe_spx_map if sym == "^GSPC" else None)
        if tgt is not None:
            for row in mkt_item.get("history") or []:
                if isinstance(row.get("pe"), (int, float)):
                    tgt[row["date"]] = float(row["pe"])
            if isinstance(mkt_item.get("pe"), (int, float)) and mkt_item.get("date"):
                tgt[mkt_item["date"]] = float(mkt_item["pe"])

    # 修复标普键名错配：优先读取快照里的 ^GSPC，其次兼容 SPY
    spx_snap_hist = (readings.get("^GSPC") or readings.get("SPY") or {}).get("history") or []
    if spx_map and spx_snap_hist:
        spx_live_map = {r["date"]: float(r["price"]) for r in spx_snap_hist if isinstance(r.get("price"), (int, float))}
        common_s = sorted(set(spx_map.keys()) & set(spx_live_map.keys()))
        if common_s:
            rs = spx_map[common_s[-1]] / spx_live_map[common_s[-1]]
            for d, sp_p in spx_live_map.items():
                if d > common_s[-1]:
                    spx_map[d] = sp_p * rs

    dates = sorted(d for d in ndx_map.keys() if "1994-05-04" <= d <= now_ny_iso)
    N = len(dates)
    if N < 400:
        if previous:
            return mark_qqqm_system_stale(previous, now, "美股核心历史序列不足 400 日")
        raise ValueError("历史序列不足，无法计算 QQQM V3.4 系统")

    def ffill(src: dict[str, float], lag: int = 0) -> list[float | None]:
        res: list[float | None] = [None] * N
        last = None
        sds = sorted(src.keys())
        si = 0
        for i, d in enumerate(dates):
            while si < len(sds) and sds[si] <= d:
                last = src[sds[si]]
                si += 1
            res[i] = last
        return ([None] * lag + res[:-lag]) if lag > 0 else res

    # 带严格新鲜度限龄与来源日期追踪的前向填充（根治 2005 年 574 天估值断档与跨期错配）
    def ffill_dated_bounded(
        src: dict[str, float], lag: int = 1, max_age_days: int = 14
    ) -> tuple[list[float | None], list[str | None], list[int | None]]:
        raw_vals: list[float | None] = [None] * N
        raw_obs: list[str | None] = [None] * N
        sds = sorted(k for k in src.keys() if _is_valid_iso_date(k))
        si = 0
        last_v = None
        last_d = None
        for i, d in enumerate(dates):
            while si < len(sds) and sds[si] <= d:
                last_v = src[sds[si]]
                last_d = sds[si]
                si += 1
            raw_vals[i] = last_v
            raw_obs[i] = last_d
        if lag > 0:
            raw_vals = [None] * lag + raw_vals[:-lag]
            raw_obs = [None] * lag + raw_obs[:-lag]
        vals: list[float | None] = [None] * N
        obs: list[str | None] = [None] * N
        ages: list[int | None] = [None] * N
        for i, d in enumerate(dates):
            if raw_vals[i] is None or raw_obs[i] is None:
                continue
            age = (date.fromisoformat(d) - date.fromisoformat(raw_obs[i])).days
            ages[i] = age
            if 0 <= age <= max_age_days:
                vals[i] = raw_vals[i]
                obs[i] = raw_obs[i]
        return vals, obs, ages

    px = [ndx_map[d] for d in dates]
    vix_s = ffill(vix_map)
    vix3m_map: dict[str, float] = {}
    v3_csv = _resolve_vix3m_csv(data_dir)
    if v3_csv is not None:
        try:
            with v3_csv.open(encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    ds = (row.get("DATE") or row.get("Date") or "").strip()
                    val = (row.get("CLOSE") or row.get("Close") or "").strip()
                    if ds and val:
                        if "/" in ds:
                            mm, dd_s, yy = ds.split("/")
                            ds = f"{yy}-{int(mm):02d}-{int(dd_s):02d}"
                        vix3m_map[ds[:10]] = float(val)
        except Exception:
            pass
    for d, v in vix3m_recent.items():
        vix3m_map[d] = v
    if isinstance(vix3m_latest_val, (int, float)) and last_qqq_date and vix3m_latest_date == last_qqq_date:
        vix3m_map[last_qqq_date] = float(vix3m_latest_val)
    vix3m_s = ffill(vix3m_map)
    baa_s = ffill(baa_map, 2)
    dff_s = ffill(dff_map, 1)
    fpe_s, fpe_obs_s, fpe_age_s = ffill_dated_bounded(fpe_map, lag=1, max_age_days=14)
    fpe_spx_s, fpe_spx_obs_s, fpe_spx_age_s = ffill_dated_bounded(fpe_spx_map, lag=1, max_age_days=14)
    nfci_s = ffill(nfci_map, 5)
    spx_s = ffill(spx_map, 0)

    ret1 = [0.0] + [px[i] / px[i - 1] - 1.0 for i in range(1, N)]
    ma20 = [None] * N
    ma60 = [None] * N
    ma200 = [None] * N
    vol20 = [None] * N
    vol60 = [None] * N
    dd2y = [None] * N
    for i in range(N):
        if i >= 19:
            ma20[i] = sum(px[i - 19 : i + 1]) / 20.0
            w = ret1[i - 19 : i + 1]
            mu = sum(w) / 20.0
            vol20[i] = math.sqrt(sum((x - mu) ** 2 for x in w) / 19.0) * math.sqrt(252.0)
        if i >= 59:
            ma60[i] = sum(px[i - 59 : i + 1]) / 60.0
            w = ret1[i - 59 : i + 1]
            mu = sum(w) / 60.0
            vol60[i] = math.sqrt(sum((x - mu) ** 2 for x in w) / 59.0) * math.sqrt(252.0)
        if i >= 199:
            ma200[i] = sum(px[i - 199 : i + 1]) / 200.0
        dd2y[i] = px[i] / max(px[max(0, i - 504) : i + 1]) - 1.0

    # 严格因果观测特征（纯市场温度计用）
    F: list[dict | None] = [None] * N
    for i in range(260, N):
        if None in (ma200[i], vol60[i], vix_s[i], baa_s[i], baa_s[i - 20]):
            continue
        vw = [vix_s[k] for k in range(max(0, i - 504), i + 1) if vix_s[k] is not None]
        vmu = sum(vw) / len(vw)
        vsd = math.sqrt(sum((x - vmu) ** 2 for x in vw) / max(1, len(vw) - 1)) or 1.0
        bw = [baa_s[k] for k in range(max(0, i - 504), i + 1) if baa_s[k] is not None]
        bmu = sum(bw) / len(bw)
        bsd = math.sqrt(sum((x - bmu) ** 2 for x in bw) / max(1, len(bw) - 1)) or 0.1
        fpe_r = None
        if fpe_s[i] is not None:
            pw = [fpe_s[k] for k in range(max(0, i - 1260), i + 1, 5) if fpe_s[k] is not None]
            if len(pw) >= 80:
                fpe_r = sum(1 for x in pw if x <= fpe_s[i]) / len(pw)
        vt = float(vix_s[i]) / float(vix3m_s[i]) if (vix3m_s[i] is not None and vix3m_s[i] > 0) else None
        if (
            i == N - 1
            and isinstance(vix_latest_val, (int, float))
            and isinstance(vix3m_latest_val, (int, float))
            and vix3m_latest_val > 0
            and vix_latest_date == dates[i]
            and vix3m_latest_date == dates[i]
        ):
            vt = float(vix_latest_val) / float(vix3m_latest_val)
        F[i] = {
            "vix_z": max(-3.0, min(3.5, (vix_s[i] - vmu) / vsd)),
            "vmu": vmu,
            "vsd": vsd,
            "baa_z": max(-3.0, min(3.5, (baa_s[i] - bmu) / bsd)),
            "vterm": vt,
            "fpe_r": fpe_r,
            "dd2y": dd2y[i],
            "vol20": vol20[i],
            "dev200": px[i] / ma200[i] - 1.0,
            "baa_chg20": baa_s[i] - baa_s[i - 20],
            "vol_ratio": vol20[i] / max(0.05, vol60[i]),
        }

    daily_wf_scores, _ = _run_strict_expanding_walkforward(dates, px, F)
    last_i = N - 1
    if daily_wf_scores[last_i] is None or F[last_i] is None:
        if previous:
            return mark_qqqm_system_stale(previous, now, "美股最新交易日特征或评分缺失")
        raise ValueError("有效历史样本不足")

    fi_last = F[last_i]
    odds_close, risk_close = daily_wf_scores[last_i]

    # 对齐原生 QQQM 日线与均线（严格核验原生来源、确认收盘日对齐与非未来时间！）
    qqq_close = q_map.get(dates[last_i], round(px[last_i] / 41.14, 2))
    if qqqm_ext and isinstance(qqqm_ext.get("regular_price"), (int, float)) and qqqm_ext.get("regular_at"):
        try:
            dt_reg_raw = datetime.fromisoformat(qqqm_ext["regular_at"])
            if dt_reg_raw.tzinfo is not None and dt_reg_raw <= now + timedelta(minutes=2):
                reg_ny = dt_reg_raw.astimezone(NY)
                reg_day = reg_ny.date().isoformat()
                if reg_day == dates[last_i] and reg_day <= now_ny_iso and reg_day not in qqqm_daily and closing_tick(reg_ny):
                    qqqm_daily[reg_day] = float(qqqm_ext["regular_price"])
        except (ValueError, TypeError):
            pass

    qqqm_real_daily: dict[str, tuple[float, float, float, float, float]] = {}
    qqqm_dates_closed = [
        d for d in sorted(qqqm_daily.keys())
        if _is_valid_iso_date(d) and d <= dates[last_i] and d <= now_ny_iso
        and _is_us_trading_day(date.fromisoformat(d)) and type(qqqm_daily[d]) in (int, float)
        and math.isfinite(qqqm_daily[d]) and qqqm_daily[d] > 0
    ]
    native_qqqm_ok = len(qqqm_dates_closed) >= 200 and qqqm_dates_closed[-1] == dates[last_i]
    price_source = "native_qqqm" if native_qqqm_ok else "proxy"

    if native_qqqm_ok:
        qqqm_date = qqqm_dates_closed[-1]
        qqqm_close = round(qqqm_daily[qqqm_date], 2)
        qqqm_all_vals = [qqqm_daily[d] for d in qqqm_dates_closed]
        qqqm_2y_vals = qqqm_all_vals[-504:]
        qqqm_peak_2y = round(max(qqqm_2y_vals), 2)
        qqqm_ma20 = round(sum(qqqm_2y_vals[-20:]) / 20.0, 2)
        qqqm_ma60 = round(sum(qqqm_2y_vals[-60:]) / 60.0, 2)
        qqqm_ma200 = round(sum(qqqm_2y_vals[-200:]) / 200.0, 2)
        qqqm_ratio = qqqm_close / qqq_close if qqq_close > 0 else 0.41182
        for k_idx, d_k in enumerate(qqqm_dates_closed):
            if k_idx >= 199:
                c_k = qqqm_all_vals[k_idx]
                m20_k = sum(qqqm_all_vals[k_idx - 19 : k_idx + 1]) / 20.0
                m60_k = sum(qqqm_all_vals[k_idx - 59 : k_idx + 1]) / 60.0
                m200_k = sum(qqqm_all_vals[k_idx - 199 : k_idx + 1]) / 200.0
                pk_k = max(qqqm_all_vals[max(0, k_idx - 504) : k_idx + 1])
                dd_k = (c_k / pk_k - 1.0) * 100.0 if pk_k > 0 else 0.0
                qqqm_real_daily[d_k] = (round(c_k, 2), round(m20_k, 2), round(m60_k, 2), round(m200_k, 2), round(dd_k, 1))
    else:
        # 缺失原生 QQQM 日线时仅保留代理数值供历史图表对照，严禁标为健康可执行（native_qqqm_ok=False 触发暂停）！
        qqqm_ratio = 262.78 / 638.10
        qqqm_close = round(qqq_close * qqqm_ratio, 2)
        qqqm_date = dates[last_i]
        qqqm_peak_2y = round(max(px[max(0, last_i - 504) : last_i + 1]) / (px[last_i] / qqqm_close), 2)
        qqqm_ma20 = round((ma20[last_i] or px[last_i]) / (px[last_i] / qqqm_close), 2)
        qqqm_ma60 = round((ma60[last_i] or px[last_i]) / (px[last_i] / qqqm_close), 2)
        qqqm_ma200 = round((ma200[last_i] or px[last_i]) / (px[last_i] / qqqm_close), 2)

    qqqm_dd2y_exact = round((qqqm_close / qqqm_peak_2y - 1.0) * 100.0, 2) if qqqm_peak_2y > 0 else round(fi_last["dd2y"] * 100.0, 2)
    qqqm_dev200_exact = round((qqqm_close / qqqm_ma200 - 1.0) * 100.0, 2) if qqqm_ma200 > 0 else round(fi_last["dev200"] * 100.0, 2)

    # 构造历史同步使用的 v32_macro.FredFeed，确保历史双灯与实盘双灯 100% 同源！
    hist_feeds = {
        "BAA10Y": v32_macro.FredFeed(_historical_fred_series(baa_map), True) if baa_map else v32_macro.FredFeed(None, False),
        "NFCI": v32_macro.FredFeed(_historical_fred_series(nfci_map), True) if nfci_map else v32_macro.FredFeed(None, False),
    }

    def _day_dna_metrics(idx_i: int, enforce_pit_nfci: bool = False) -> dict:
        d_cur = dates[idx_i]
        use_nfci = (not enforce_pit_nfci) or (d_cur >= NFCI_PUBLIC_LAUNCH)
        nfci_v = round(float(nfci_s[idx_i]), 3) if (use_nfci and nfci_s[idx_i] is not None) else None
        baa_v = round(float(baa_s[idx_i]), 2) if baa_s[idx_i] is not None else None
        fq_v = round(float(fpe_s[idx_i]), 2) if fpe_s[idx_i] is not None else None
        fs_v = round(float(fpe_spx_s[idx_i]), 2) if fpe_spx_s[idx_i] is not None else None
        # 严格两市场估值观测日期匹配（差距 <= 7 天且均在 14 天新鲜期内），杜绝断档跨期错配
        prem_v = None
        if fq_v and fs_v and fs_v > 0 and fpe_obs_s[idx_i] and fpe_spx_obs_s[idx_i]:
            obs_gap = abs((date.fromisoformat(fpe_obs_s[idx_i]) - date.fromisoformat(fpe_spx_obs_s[idx_i])).days)
            if obs_gap <= 7:
                prem_v = round(fq_v / fs_v, 3)
        rel3_v = None
        if idx_i >= 756 and spx_s[idx_i] and spx_s[idx_i - 756] and px[idx_i - 756] > 0:
            rel3_v = round(((px[idx_i] / px[idx_i - 756]) / (spx_s[idx_i] / spx_s[idx_i - 756]) - 1.0) * 100.0, 1)
        slope_v = None
        if idx_i >= 65 and ma200[idx_i] and ma200[idx_i - 65] and ma200[idx_i - 65] > 0:
            slope_v = round((ma200[idx_i] / ma200[idx_i - 65] - 1.0) * 100.0, 2)
        dff_chg_v = None
        if idx_i >= 252 and dff_s[idx_i] is not None and dff_s[idx_i - 252] is not None:
            dff_chg_v = round(float(dff_s[idx_i]) - float(dff_s[idx_i - 252]), 2)
        cls = classify_structural_dna(nfci_v, baa_v, fq_v, prem_v, rel3_v, slope_v, dff_chg_v)
        return {
            "nfci": nfci_v,
            "baa": baa_v,
            "fwd_pe": fq_v,
            "spx_fwd_pe": fs_v,
            "pe_prem": prem_v,
            "rel_3y_pct": rel3_v,
            "ma200_slope_pct": slope_v,
            "dff_chg1y_pp": dff_chg_v,
            **cls,
        }

    dna_last = _day_dna_metrics(last_i, enforce_pit_nfci=False)
    vterm_now = fi_last.get("vterm")
    vix_inverted_exact = bool(vterm_now is not None and vterm_now >= 1.0)

    # 严格检验原生来源与行情日期新鲜度（非原生 QQQM、未来日期 <0 或超过 7 个自然日均视为失效，Fail-Closed）
    try:
        price_age_days = (now.astimezone(NY).date() - date.fromisoformat(qqqm_date)).days
    except ValueError:
        price_age_days = -999
    price_stale = (not native_qqqm_ok) or (price_age_days < 0) or (price_age_days > 7)

    below_ma200_now = bool(qqqm_dev200_exact <= -2.0)
    regime_daily_preview = classify_regime(
        macro_state="stale" if price_stale else macro_state,
        structural_freeze=dna_last["severe_credit_freeze"],
        structural_bubble=dna_last["extreme_bubble"],
        below_ma200=below_ma200_now,
        data_missing=dna_last["data_missing"],
        dd2y_pct=qqqm_dd2y_exact,
        dev200_pct=qqqm_dev200_exact,
    )

    # V3.3 每周五美股收盘锁定机制（零新增参数，与账户 A 及内置 27 年回测 100% 同频；Fail-Closed 暂停优先）
    ny_today_date = now.astimezone(NY).date()
    lock_meta = _confirmed_week(dates, last_i, now)
    lock_i = lock_meta["lock_i"]
    lock_date = lock_meta["lock_date"]

    if native_qqqm_ok and lock_date not in qqqm_real_daily:
        raise ValueError(f"Missing confirmed native QQQM weekly close for {lock_date}")
    if lock_date in qqqm_real_daily:
        lock_close_qqqm, _, _, lock_ma200_qqqm, lock_dd2y_exact = qqqm_real_daily[lock_date]
        lock_dev200_exact = round((lock_close_qqqm / lock_ma200_qqqm - 1.0) * 100.0, 2) if lock_ma200_qqqm > 0 else qqqm_dev200_exact
    elif lock_i == last_i:
        lock_close_qqqm, lock_ma200_qqqm = qqqm_close, qqqm_ma200
        lock_dd2y_exact, lock_dev200_exact = qqqm_dd2y_exact, qqqm_dev200_exact
    else:
        scale_nq = (qqqm_close / px[last_i]) if px[last_i] > 0 else 0.01
        lock_close_qqqm = round(px[lock_i] * scale_nq, 2)
        lock_ma200_qqqm = round((ma200[lock_i] or px[lock_i]) * scale_nq, 2)
        lock_dd2y_exact = round((dd2y[lock_i] or 0.0) * 100.0, 2)
        lock_dev200_exact = round((px[lock_i] / ma200[lock_i] - 1.0) * 100.0, 2) if ma200[lock_i] else qqqm_dev200_exact

    if price_stale or macro_stale or dna_last["data_missing"]:
        regime_close = classify_regime("stale", data_missing=True)
    elif lock_i == last_i:
        regime_close = regime_daily_preview
    else:
        lock_dt = date.fromisoformat(lock_date)
        macro_state_lock = v32_macro.macro_lights(
            lock_dt, fred_feeds or {}, as_of=ny_today_date
        )["state"]
        dna_lock = _day_dna_metrics(lock_i, enforce_pit_nfci=False)
        regime_close = classify_regime(
            macro_state=macro_state_lock,
            structural_freeze=dna_lock["severe_credit_freeze"],
            structural_bubble=dna_lock["extreme_bubble"],
            below_ma200=bool(lock_dev200_exact <= -2.0),
            data_missing=dna_lock["data_missing"],
            dd2y_pct=lock_dd2y_exact,
            dev200_pct=lock_dev200_exact,
            lock_date=lock_date,
        )

    weekly_lock_info = {
        "cadence": "weekly_friday_close",
        "lock_date": lock_date,
        "next_review_date": lock_meta["next_review_date"],
        "remaining_us_sessions": lock_meta["remaining_us_sessions"],
        "is_week_locked_now": lock_meta["is_week_locked_now"],
        "locked_regime_code": regime_close["code"],
        "locked_regime_id": regime_close["id"],
        "locked_dev200_pct": lock_dev200_exact,
        "locked_close": lock_close_qqqm,
        "locked_ma200": lock_ma200_qqqm,
        "daily_preview_code": regime_daily_preview["code"],
        "daily_preview_id": regime_daily_preview["id"],
        "daily_preview_date": qqqm_date,
        "midweek_pending_switch": bool(
            (not lock_meta["is_week_locked_now"])
            and regime_close["code"] in ("G", "R")
            and regime_daily_preview["code"] in ("G", "R")
            and regime_daily_preview["code"] != regime_close["code"]
        ),
    }

    # 盘前/盘中/盘后扩展报价（严格校验非未来时间与 2 小时时效，绝不用 max(0,...) 洗白未来时间戳！）
    live_preview = None
    if native_qqqm_ok and qqqm_ext and isinstance(qqqm_ext.get("price"), (int, float)) and qqqm_ext["price"] > 0:
        ext_px = float(qqqm_ext["price"])
        ext_at = qqqm_ext.get("at")
        age_hours = None
        if isinstance(ext_at, str) and ext_at:
            try:
                dt_ext = datetime.fromisoformat(ext_at)
                if dt_ext.tzinfo is not None:
                    raw_age_sec = (now.astimezone(timezone.utc) - dt_ext.astimezone(timezone.utc)).total_seconds()
                    if raw_age_sec >= -120.0:
                        age_hours = round(max(0.0, raw_age_sec / 3600.0), 1)
            except (ValueError, TypeError):
                age_hours = None
        if age_hours is not None:
            is_fresh_live = bool(age_hours <= 2.0 and abs(ext_px - qqqm_close) >= 0.02)
            ext_dd_pct = round((ext_px / qqqm_peak_2y - 1.0) * 100.0, 2) if qqqm_peak_2y > 0 else qqqm_dd2y_exact
            ext_dev_pct = round((ext_px / qqqm_ma200 - 1.0) * 100.0, 2) if qqqm_ma200 > 0 else qqqm_dev200_exact
            chg_vs_closed = round((ext_px / qqqm_close - 1.0) * 100.0, 2) if qqqm_close > 0 else qqqm_ext.get("change_vs_close_pct")
            live_preview = {
                "price": round(ext_px, 2),
                "qqq_equiv": round(ext_px / qqqm_ratio, 2),
                "at": ext_at,
                "age_hours": age_hours,
                "is_extended": is_fresh_live,
                "has_ext_quote": abs(ext_px - qqqm_close) >= 0.02,
                "change_vs_close_pct": chg_vs_closed,
                "dd2y_pct": ext_dd_pct,
                "dev200_pct": ext_dev_pct,
                "odds_score": odds_close,
                "risk_score": risk_close,
                "regime": regime_close,
            }

    # 构建 100% 与实盘同源的 1Y 日频 + 15Y/27Y 周频历史（严格 PIT：2011-05-25 前不用未公开 NFCI）
    ndx_to_qqqm = qqqm_close / px[last_i] if px[last_i] > 0 else 0.01
    start_full = next((idx for idx, ds in enumerate(dates) if ds >= "1999-01-01" and daily_wf_scores[idx] is not None), max(260, N - 7000))
    start_15y = next((idx for idx, ds in enumerate(dates) if ds >= "2011-01-01" and daily_wf_scores[idx] is not None), start_full)
    daily_start = max(start_15y, N - 260)

    history_daily: list[list] = []
    week_buckets_full: dict[tuple[int, int], list] = {}
    week_buckets_15y: dict[tuple[int, int], list] = {}
    # 预先找出每个 ISO 周的最后一个美股交易日（周五收盘日），严格按周末截止计算历史宏观双灯（消灭周首缓存偏位！）
    iso_week_end: dict[tuple[int, int], date] = {}
    for i in range(start_full, N):
        if F[i] is None or daily_wf_scores[i] is None:
            continue
        d_dt_tmp = date.fromisoformat(dates[i])
        iso_week_end[d_dt_tmp.isocalendar()[:2]] = d_dt_tmp

    macro_week_end_cache: dict[tuple[int, int], str] = {}
    for iso_k, w_end_dt in iso_week_end.items():
        macro_week_end_cache[iso_k] = _historical_macro_state(w_end_dt, hist_feeds)

    # 按「每周五美股收盘锁定」统一推进历史生效态（周中沿用上周五锁定态，周末/最后交易日收盘更新锁定态）
    cur_week_iso = ny_today_date.isocalendar()[:2]
    locked_sc_running = "G"
    for i in range(start_full, N):
        if F[i] is None or daily_wf_scores[i] is None:
            continue
        d_iso = dates[i]
        d_dt = date.fromisoformat(d_iso)
        iso_cal = d_dt.isocalendar()[:2]
        odds_i, risk_i = daily_wf_scores[i]
        dna_i = _day_dna_metrics(i, enforce_pit_nfci=True)

        # 仅在每周已确认的最终交易日收盘时更新锁定态（未走完的当周严禁在周中提前落标切换）
        is_completed_week_end = (d_dt == iso_week_end.get(iso_cal)) and (
            iso_cal < cur_week_iso or lock_meta["is_week_locked_now"]
        )
        if is_completed_week_end or i == start_full:
            st_i = macro_week_end_cache[iso_cal]
            if d_iso in qqqm_real_daily and qqqm_real_daily[d_iso][3] > 0:
                dev_i_pct = round((qqqm_real_daily[d_iso][0] / qqqm_real_daily[d_iso][3] - 1.0) * 100.0, 2)
                below_ma200_i = bool(dev_i_pct <= -2.0)
            else:
                dev_i_pct = round(F[i]["dev200"] * 100.0, 2)
                below_ma200_i = bool(F[i]["dev200"] <= -0.02)
            reg_i = classify_regime(
                macro_state=st_i,
                structural_freeze=dna_i["severe_credit_freeze"],
                structural_bubble=dna_i["extreme_bubble"],
                below_ma200=below_ma200_i,
                data_missing=dna_i["data_missing"],
                dd2y_pct=round((dd2y[i] or 0.0) * 100.0, 1),
                dev200_pct=dev_i_pct,
            )
            locked_sc_running = reg_i["code"]  # "G" (顺风3周) 或 "R" (防守36周)
        sc = locked_sc_running

        if i >= daily_start and d_iso in qqqm_real_daily:
            p_qm, m20_qm, m60_qm, m200_qm, dd_i = qqqm_real_daily[d_iso]
        else:
            p_qm = round(px[i] * ndx_to_qqqm, 2)
            m20_qm = round((ma20[i] or px[i]) * ndx_to_qqqm, 2)
            m60_qm = round((ma60[i] or px[i]) * ndx_to_qqqm, 2)
            m200_qm = round((ma200[i] or px[i]) * ndx_to_qqqm, 2)
            dd_i = round((dd2y[i] or 0.0) * 100.0, 1)
        v20_i = round((vol20[i] or 0.0) * 100.0, 1)
        ret_1y_i = round((px[i] / px[i - 252] - 1.0) * 100.0, 1) if (i >= 252 and px[i - 252] > 0) else None
        thermo_i = calc_objective_thermo_point(dna_i["fwd_pe"], dna_i["pe_prem"], ret_1y_i, v20_i)
        research_px_i = round(float(px[i]), 2)

        # 紧凑行结构（保持 0..10 与 0..17 既有列位 100% 兼容；尾部追加纯物理客观坐标原料与未经未来 QQQM 缩放的原生 NDX 研究价格）
        row_compact = [d_iso, p_qm, m20_qm, m60_qm, m200_qm, odds_i, risk_i, 0.0, v20_i, dd_i, sc]
        row_daily_ext = row_compact + [
            dna_i["fwd_pe"],
            dna_i["pe_prem"],
            ret_1y_i,
            thermo_i["m35_score"],
            research_px_i,
        ]
        row_weekly_dna = row_compact + [
            dna_i["nfci"],
            dna_i["baa"],
            dna_i["fwd_pe"],
            dna_i["pe_prem"],
            dna_i["rel_3y_pct"],
            dna_i["ma200_slope_pct"],
            dna_i["code"],
            ret_1y_i,
            thermo_i["m35_score"],
            research_px_i,
        ]
        if i >= daily_start:
            history_daily.append(row_daily_ext)
        week_buckets_full[iso_cal] = row_weekly_dna
        if i >= start_15y:
            week_buckets_15y[iso_cal] = row_weekly_dna

    history_weekly_full = [week_buckets_full[k] for k in sorted(week_buckets_full.keys())]
    history_weekly = [week_buckets_15y[k] for k in sorted(week_buckets_15y.keys())]

    # 从真实周表直接生成准确对齐周收盘的红灯防守切换记录（绝不吸附偏位！）
    regime_events_full: list[dict] = []
    n_wf = len(history_weekly_full)
    for wi, row in enumerate(history_weekly_full):
        prev_sc = history_weekly_full[wi - 1][10] if wi > 0 else "G"
        cur_sc = row[10]
        if cur_sc == "R" and prev_sc != "R":
            f1 = round((history_weekly_full[wi + 52][1] / row[1] - 1.0) * 100.0, 1) if wi + 52 < n_wf else None
            f2 = round((history_weekly_full[wi + 104][1] / row[1] - 1.0) * 100.0, 1) if wi + 104 < n_wf else None
            regime_events_full.append({
                "date": row[0], "type": "C", "quad": "R", "price": row[1],
                "odds": row[5], "risk": row[6], "dd2y": row[9], "dna": row[17],
                "fwd1y": f1, "fwd2y": f2,
                "label": f"切入防守36周慢接 (回撤 {row[9]:.1f}%)",
            })
        elif cur_sc == "G" and prev_sc == "R":
            f1 = round((history_weekly_full[wi + 52][1] / row[1] - 1.0) * 100.0, 1) if wi + 52 < n_wf else None
            f2 = round((history_weekly_full[wi + 104][1] / row[1] - 1.0) * 100.0, 1) if wi + 104 < n_wf else None
            regime_events_full.append({
                "date": row[0], "type": "B1", "quad": "G", "price": row[1],
                "odds": row[5], "risk": row[6], "dd2y": row[9], "dna": row[17],
                "fwd1y": f1, "fwd2y": f2,
                "label": f"防守解除回归绿灯3周 (回撤 {row[9]:.1f}%)",
            })

    regime_events_15y = [e for e in regime_events_full if e["date"] >= "2011-01-01"]

    # 动态计算全部基准与策略对比（零硬编码假数字，100% 实装 V3.4 方案 A2）
    dynamic_benchmarks = _compute_dynamic_benchmarks(dates, px, dff_s, history_weekly_full, vix_s=vix_s, dd2y=dd2y)

    # 真实 2008 峰值对照（直接从历史周表取值，保证日期与数字 100% 一致）
    r08_peak = [r for r in history_weekly_full if "2008-10-01" <= r[0] <= "2008-12-31"]
    gfc_nfci_pk = max((r[11] for r in r08_peak if r[11] is not None), default=3.09)
    gfc_baa_pk = max((r[12] for r in r08_peak if r[12] is not None), default=6.13)

    iv_pct = (
        float(vxn_live["value"])
        if (vxn_live and isinstance(vxn_live.get("value"), (int, float)))
        else round(float(vix_latest_val or vix_s[last_i] or 22.0) * 1.214, 2)
    )
    rf_pct = round(float(dff_s[last_i] or 3.88), 2)
    baa_lag_date = dates[max(0, last_i - 2)]
    cn_etfs_board = _collect_cn_etf_board(data_dir, ndx_map, live_bundle, snapshot, previous, now=now)
    ret_1y_last = round((px[last_i] / px[last_i - 252] - 1.0) * 100.0, 1) if (last_i >= 252 and px[last_i - 252] > 0) else None
    vol20_last_pct = round(fi_last["vol20"] * 100.0, 1)
    thermo_last = calc_objective_thermo_point(dna_last["fwd_pe"], dna_last["pe_prem"], ret_1y_last, vol20_last_pct)
    thermo_valid_from = next((r[0] for r in history_weekly_full if len(r) > 19 and r[19] is not None), None)
    pe_gap_weeks_excluded = sum(
        1 for r in history_weekly_full
        if thermo_valid_from and r[0] >= thermo_valid_from and (len(r) <= 19 or r[19] is None)
    )
    last_completed_week_date = dates[last_i] if lock_meta["is_week_locked_now"] else lock_date
    data_health_ok = regime_close["code"] != "P" and not (macro_stale or price_stale or dna_last["data_missing"])
    vix_live_num = round(float(vix_latest_val or vix_s[last_i] or 0.0), 2)
    vix_live_date = vix_latest_date or (dates[last_i] if vix_s[last_i] is not None else None)
    panic_accel = evaluate_panic_accel(
        regime_code=regime_close["code"],
        vix=vix_live_num if vix_live_num > 0 else None,
        vix_date=vix_live_date,
        as_of_date=qqqm_date,
        dd2y_pct=qqqm_dd2y_exact,
        data_ok=data_health_ok,
    )

    ohlcv_daily, ohlcv_weekly = _compact_qqqm_ohlcv(live_bundle.get("qqqm_ohlcv"), qqqm_date)
    week_ends = {row[0] for row in history_weekly}
    ohlcv_weekly = [row for row in ohlcv_weekly if row[0] in week_ends]

    return {
        "version": "3.4",
        "checked": now.isoformat(),
        "as_of": qqqm_date,
        "valid_until": next_confirmation(date.fromisoformat(qqqm_date)).isoformat(),
        "data_health": {
            "ok": data_health_ok,
            "macro_state": macro_state,
            "macro_stale": macro_stale,
            "price_stale": price_stale,
            "price_age_days": price_age_days,
            "native_qqqm_ok": native_qqqm_ok,
            "price_source": price_source,
            "dna_missing": dna_last["data_missing"],
        },
        "audit_meta": {
            "engine_mode": "v34_a2_weekly_friday_lock_3w_36w_vix35_accel",
            "history_mode": "strict_pit_friday_lock_same_rules_as_live",
            "nfci_pit_start": NFCI_PUBLIC_LAUNCH,
            "full_span": f"{history_weekly_full[0][0]} -> {history_weekly_full[-1][0]}" if history_weekly_full else "",
            "recent_span": f"{history_weekly[0][0]} -> {history_weekly[-1][0]}" if history_weekly else "",
            "full_weeks": len(history_weekly_full),
            "recent_weeks": len(history_weekly),
            "vix_gap_filled_days": vix_gap_filled,
            "removed_noise_components": ["1d_6m_crash_prob", "small_sample_q1_fastbuy", "mid_dip_5pct_triggers", "flash_dip_10pct", "sell_put_linkage"],
        },
        "panic_accel": panic_accel,
        "structural_dna": {
            **dna_last,
            "benchmarks_ref": {
                "dotcom_2001": {"date": "2001-09（科网崩盘）", "nfci": None, "baa": 2.90, "fwd_pe": 62.0, "pe_prem": 3.11, "rel_3y_pct": 118.0, "ma200_slope_pct": -13.2},
                "gfc_2008": {"date": "2008-10~12（雷曼高峰）", "nfci": round(gfc_nfci_pk, 2), "baa": round(gfc_baa_pk, 2), "fwd_pe": 14.8, "pe_prem": 1.26, "rel_3y_pct": 19.0, "ma200_slope_pct": -13.3},
                "hike_2022": {"date": "2022-06（加息慢熊）", "nfci": -0.23, "baa": 2.07, "fwd_pe": 20.5, "pe_prem": 1.21, "rel_3y_pct": 17.0, "ma200_slope_pct": -6.5},
            },
        },
        "qqqm": {
            "close": qqqm_close,
            "price_source": price_source,
            "is_proxy": not native_qqqm_ok,
            "qqq_close": round(qqq_close, 2),
            "ratio": round(qqqm_ratio, 5),
            "peak_2y": qqqm_peak_2y,
            "ma20": qqqm_ma20,
            "ma60": qqqm_ma60,
            "ma200": qqqm_ma200,
            "dd2y_pct": qqqm_dd2y_exact,
            "dev200_pct": qqqm_dev200_exact,
            "vol20_pct": round(fi_last["vol20"] * 100.0, 2),
            "vol_ratio": round(fi_last["vol_ratio"], 2),
        },
        "factors": {
            "vix": round(float(vix_latest_val or vix_s[last_i] or 0.0), 2),
            "vix_date": vix_latest_date or dates[last_i],
            "vix_z2y": round(fi_last["vix_z"], 2),
            "vix3m": round(float(vix3m_latest_val), 2) if isinstance(vix3m_latest_val, (int, float)) else None,
            "vix_ratio": round(vterm_now, 4) if isinstance(vterm_now, (int, float)) else None,
            "vix_inverted": vix_inverted_exact,
            "vvix": round(float(vvix_latest_val), 2) if isinstance(vvix_latest_val, (int, float)) else None,
            "vxn_iv_pct": iv_pct,
            "fwd_pe": round(float(fpe_s[last_i]), 2) if fpe_s[last_i] is not None else None,
            "spx_fwd_pe": dna_last["spx_fwd_pe"],
            "pe_prem_vs_spx": dna_last["pe_prem"],
            "fwd_pe_rank5y_pct": round(fi_last["fpe_r"] * 100.0, 2) if fi_last.get("fpe_r") is not None else None,
            "baa10y_pct": round(float(baa_s[last_i]), 2),
            "baa_chg20_pp": round(float(baa_obj["change"]), 2) if isinstance(baa_obj.get("change"), (int, float)) else round(fi_last["baa_chg20"], 2),
            "baa_date": baa_obj.get("date") or baa_lag_date,
            "baa_state": baa_obj.get("state") or ("stale" if macro_stale else "green"),
            "nfci": round(float(nfci_obj["value"]), 3) if isinstance(nfci_obj.get("value"), (int, float)) else dna_last["nfci"],
            "nfci_chg": round(float(nfci_obj["change"]), 3) if isinstance(nfci_obj.get("change"), (int, float)) else None,
            "nfci_date": nfci_obj.get("date"),
            "nfci_state": nfci_obj.get("state") or ("stale" if macro_stale else "green"),
            "rf_rate_pct": rf_pct,
            "macro_state": macro_state,
            "macro_red": macro_red,
            "macro_stale": macro_stale,
            "below_ma200": below_ma200_now,
        },
        "towers": {
            "odds_score": odds_close,
            "risk_score": risk_close,
            "regime": regime_close,
            "objective_thermo": {
                "model": "m35_orthogonal_physical_v1",
                "m35_score": thermo_last["m35_score"],
                "vol20_pct": vol20_last_pct,
                "vol20_scaled": thermo_last["vol20_scaled"],
                "sub_pe": thermo_last["sub_pe"],
                "sub_prem": thermo_last["sub_prem"],
                "sub_ret1y": thermo_last["sub_ret1y"],
                "fwd_pe": dna_last["fwd_pe"],
                "spx_fwd_pe": dna_last["spx_fwd_pe"],
                "pe_prem": dna_last["pe_prem"],
                "ret_1y_pct": ret_1y_last,
                "dev200_pct": qqqm_dev200_exact,
                "dd2y_pct": qqqm_dd2y_exact,
                "pe_pit_lag_days": 1,
                "pe_max_age_days": 14,
                "pe_obs_date": fpe_obs_s[last_i],
                "spx_pe_obs_date": fpe_spx_obs_s[last_i],
                "pe_age_days": fpe_age_s[last_i],
                "pe_gap_weeks_excluded": pe_gap_weeks_excluded,
                "last_completed_week_date": last_completed_week_date,
                "valid_from": thermo_valid_from,
                "legacy_fear_odds": odds_close,
                "legacy_risk_score": risk_close,
            },
        },
        "weekly_lock": weekly_lock_info,
        "live_preview": live_preview,
        "history_daily": history_daily,
        "history_weekly": history_weekly,
        "history_weekly_full": history_weekly_full,
        "ohlcv_daily": ohlcv_daily,
        "ohlcv_weekly": ohlcv_weekly,
        "signal_markers": regime_events_15y,
        "signal_markers_full": regime_events_full,
        "benchmarks": dynamic_benchmarks,
        "cn_etfs": cn_etfs_board,
    }
