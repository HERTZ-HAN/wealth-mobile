"""Semiconductor Lighthouse (SMH) real-time signal, credit ladder, and ETF comparison collector."""

from __future__ import annotations

from bisect import bisect_right
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from http.client import HTTPException
from itertools import groupby
import json
import math
from pathlib import Path
import ssl
from statistics import mean, stdev
import time as _time
from urllib.parse import quote
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

from .guide_sessions import (
    confirmed_close_from_meta, expected_close as _last_complete_close, last_source_close, require_recent_sessions,
)
from .v2_lei_radar import valid_ohlcv
from .v2_margin import ohlcv_fields
from . import v32_macro

NY = ZoneInfo("America/New_York")
_SSL_CTX = ssl.create_default_context()
_SSL_CTX.options |= getattr(ssl, "OP_IGNORE_UNEXPECTED_EOF", 0x80)
SEMI_SYMBOLS = ("SMH", "SOXX", "XLK", "VGT", "QQQ")
HYPERSCALER_SYMBOLS = ("MSFT", "AMZN", "META", "GOOGL")
PILLAR_SYMBOLS = ("NVDA", "TSM", "AVGO")
CHAIN_EXTRA_SYMBOLS = ("AMD", "QCOM", "INTC", "TXN", "ADI", "ASML", "AMAT", "LRCX", "KLAC", "MU", "^VXN")
CHAIN_ALL_SYMBOLS = ("NVDA", "AVGO", "AMD", "QCOM", "TSM", "INTC", "TXN", "ADI", "ASML", "AMAT", "LRCX", "KLAC", "MU")
CREDIT_ETF_SYMBOLS = ("HYG", "LQD")
ALL_FETCH_SYMBOLS = SEMI_SYMBOLS + HYPERSCALER_SYMBOLS + PILLAR_SYMBOLS + CREDIT_ETF_SYMBOLS + CHAIN_EXTRA_SYMBOLS
FRED_EXTRA = ("BAMLH0A3HYC", "BAMLH0A2HYB")
VOL_RED_THRESHOLD = 45.0
VOL_WATCH_THRESHOLD = 35.0
OVERHEAT_RED_DEV = 40.0
OVERHEAT_WATCH_DEV = 25.0
DEEP_DROP_DEV = -20.0
SCISSORS_WARN_PP = 15.0
MA20_CONFIRM_DAYS = 3

HYPERSCALER_META = {
    "MSFT": "微软（Azure AI 云金主）",
    "AMZN": "亚马逊（AWS 算力金主）",
    "META": "Meta（开源大模型金主）",
    "GOOGL": "谷歌（GCP / Gemini 金主）",
}
PILLAR_META = {
    "NVDA": "英伟达（GPU 核心 ~17%）",
    "TSM": "台积电（先进代工 ~10%）",
    "AVGO": "博通（ASIC / 网络 ~7%）",
}

# Pre-audited 2002-2026 & 2004-2026 multi-era & HK/CN 20% + US tax-aware benchmarks from Task-202611-04
RESEARCH_BENCHMARKS = {
    "audit_id": "Task-202611-04",
    "span": "2002-07-19 -> 2026-11-20",
    "instruments_2004_2026": [
        {"symbol": "SMH", "name": "VanEck 半导体（高集中龙头）", "cagr_22y": 14.62, "sharpe_22y": 0.603, "mdd_22y": -65.77, "cagr_10y": 28.65, "sharpe_10y": 0.909, "mdd_10y": -45.30, "beta_5y": 1.45, "verdict": "纯半导体最优载体（赢家通吃）"},
        {"symbol": "SOXX", "name": "iShares 半导体（分散芯片）", "cagr_22y": 14.24, "sharpe_22y": 0.582, "mdd_22y": -66.85, "cagr_10y": 26.22, "sharpe_10y": 0.833, "mdd_10y": -45.75, "beta_5y": 1.51, "verdict": "全面劣于 SMH，不建议切换"},
        {"symbol": "XLK", "name": "SPDR 信息科技（非纯半导体）", "cagr_22y": 13.70, "sharpe_22y": 0.682, "mdd_22y": -53.04, "cagr_10y": 21.32, "sharpe_10y": 0.888, "mdd_10y": -33.56, "beta_5y": 1.10, "verdict": "最优降波/年末互抵承接标的之一"},
        {"symbol": "VGT", "name": "Vanguard 信息科技（宽科技）", "cagr_22y": 13.80, "sharpe_22y": 0.681, "mdd_22y": -54.63, "cagr_10y": 21.51, "sharpe_10y": 0.897, "mdd_10y": -35.07, "beta_5y": 1.10, "verdict": "与 XLK 等价，软硬均衡降波动"},
        {"symbol": "QQQ", "name": "纳指 100（V3.2 主战舰）", "cagr_22y": 13.91, "sharpe_22y": 0.713, "mdd_22y": -53.40, "cagr_10y": 18.58, "sharpe_10y": 0.862, "mdd_10y": -35.12, "beta_5y": 1.00, "verdict": "核心底仓归宿（搭配 V3.2 两融）"},
    ],
    "vol_physics_26y": [
        {"bucket": "<25%", "share_pct": 45.9, "geo_pct": 9.7, "sharpe": 0.54, "lev15_excess": 3.2},
        {"bucket": "25-35%", "share_pct": 25.7, "geo_pct": 36.6, "sharpe": 1.18, "lev15_excess": 17.6},
        {"bucket": "35-45%", "share_pct": 12.4, "geo_pct": 4.7, "sharpe": 0.31, "lev15_excess": -3.4},
        {"bucket": "45-55%", "share_pct": 6.9, "geo_pct": -16.8, "sharpe": -0.09, "lev15_excess": -14.7},
        {"bucket": ">=55%", "share_pct": 9.2, "geo_pct": -24.5, "sharpe": -0.09, "lev15_excess": -20.0},
    ],
    # Frozen independent cash-account replay. Do not combine with leveraged histories.
    "spot_audit": {
        "source": "full_review_20261212/results/semi.json",
        "begin": "2000-09-01", "end": "2026-11-20",
        "rows": [
            {"name": "持有", "cagr": 7.881, "mdd": -80.826, "liquidated": 7.129, "swaps": 0},
            {"name": "周末走廊", "cagr": 7.759, "mdd": -80.313, "liquidated": 7.050, "swaps": 4},
            {"name": "每日走廊", "cagr": 7.742, "mdd": -80.364, "liquidated": 7.041, "swaps": 4},
        ],
    },
}


def _round2(val):
    return None if val is None or not math.isfinite(val) else round(float(val), 2)


def fetch_yahoo_5y(symbol: str, *, opens=None, ohlcv_out=None, include_partial=False) -> dict[date, float]:
    """Fetch 5-year daily close bars via Yahoo Finance (short UA per skill spec)."""
    is_index = symbol.startswith("^")
    for attempt in range(2):
        if attempt > 0:
            _time.sleep(0.6 * attempt)
        for host in ("query1.finance.yahoo.com", "query2.finance.yahoo.com"):
            url = f"https://{host}/v8/finance/chart/{quote(symbol, safe='')}?range=5y&interval=1d&includePrePost=false"
            req = Request(url, headers={"User-Agent": "Mozilla/5.0"})
            try:
                with urlopen(req, timeout=15, context=_SSL_CTX) as resp:
                    result = json.load(resp)["chart"]["result"][0]
                meta = result.get("meta") or {}
                if meta.get("symbol", symbol) != symbol or meta.get("dataGranularity", "1d") != "1d":
                    raise ValueError("Unexpected Yahoo symbol or interval")
                source_close = last_source_close(meta)
                ts = result.get("timestamp") or []
                q0 = (result.get("indicators", {}).get("quote") or [{}])[0]
                closes = q0.get("close") or []
                raw_opens = q0.get("open") or []
                # Keep legacy daily values intact, but flag ambiguous columns for weekly aggregation.
                unaligned = tuple(k for k in ("open", "high", "low", "close", "volume")
                                  if isinstance(q0.get(k), list) and len(q0[k]) != len(ts))
                bars = {}
                local_opens = {}
                local_ohlcv = {}
                bar_days = set()
                for idx, (t, c) in enumerate(zip(ts, closes)):
                    day = datetime.fromtimestamp(t, NY).date()
                    bar_days.add(day)
                    if idx < len(raw_opens):
                        ov = raw_opens[idx]
                        if type(ov) in (int, float) and math.isfinite(ov) and ov > 0:
                            local_opens[day] = float(ov)
                    if type(c) in (int, float) and math.isfinite(c) and c > 0 and day <= source_close:
                        bars[day] = float(c)
                    elif not include_partial or day > source_close:
                        continue
                    if ohlcv_out is not None:
                        bar = dict(date=day.isoformat(), close=bars.get(day))
                        for field in ("open", "high", "low", "volume"):
                            values = q0.get(field)
                            if isinstance(values, list) and idx < len(values):
                                bar[field] = values[idx]
                        if include_partial and unaligned:
                            bar["_unaligned"] = unaligned
                        if include_partial or valid_ohlcv(bar):
                            local_ohlcv[day] = bar
                # Yahoo 日线 bar 收盘价滞后为 None 时，使用严格校验过的常规收盘价补齐
                confirmed = confirmed_close_from_meta(
                    meta,
                    bars,
                    opens=None if is_index else local_opens,
                    bar_days=bar_days if is_index else None,
                    max_delay_seconds=7200 if is_index else 5,
                )
                if confirmed is not None and confirmed[0] <= source_close:
                    bars[confirmed[0]] = confirmed[1]
                if len(bars) >= 210:
                    require_recent_sessions(sorted(bars), 252)
                    if opens is not None:
                        opens.update(local_opens)
                    if ohlcv_out is not None:
                        ohlcv_out.update((d, bar) for d, bar in local_ohlcv.items() if d in bars)
                    return bars
            except (OSError, ValueError, KeyError, IndexError, TypeError, HTTPException):
                continue
    raise ValueError(f"Unable to fetch 5y daily bars for {symbol}")


def fetch_credit_tier(symbol: str, cache_dir: Path | None = None) -> dict | None:
    """Fetch FRED high-yield credit tier (CCC / B) with optional local CSV cache fallback."""
    cached = None
    path = (cache_dir / f"{symbol}.csv") if cache_dir else None
    if path and path.is_file():
        try:
            cached = v32_macro.parse_fred(path.read_bytes(), symbol)
        except (OSError, ValueError):
            cached = None
    series = cached
    try:
        raw = v32_macro.fetch_fred(symbol)
        parsed = v32_macro.parse_fred(raw, symbol)
        if len(parsed.days) >= 60:
            series = parsed
            if path:
                path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
                tmp = path.with_suffix(".tmp")
                tmp.write_bytes(raw)
                tmp.replace(path)
    except (OSError, ValueError, HTTPException):
        pass
    if series is None or len(series.values) < 25:
        return None
    vals = [float(v) for v in series.values]
    cur = vals[-1]
    pct_rank = 100.0 * sum(v <= cur for v in vals) / len(vals)
    d20 = vals[-1] - vals[-21] if len(vals) > 20 else None
    d60 = vals[-1] - vals[-61] if len(vals) > 60 else None
    return {
        "symbol": symbol,
        "date": series.days[-1].isoformat(),
        "value": _round2(cur),
        "pct_rank_3y": round(pct_rank, 1),
        "chg_20d_pp": _round2(d20),
        "chg_60d_pp": _round2(d60),
    }


def _deviation_pct(price, reference):
    """Preserve exact decimal quote boundaries before converting to percent."""
    ref = Decimal(str(reference))
    return float((Decimal(str(price)) - ref) * 100 / ref)


def evaluate_semiconductor_signal(
    metrics: dict,
    *,
    macro_state: str = "stale",
    ccc_info: dict | None = None,
    b_info: dict | None = None,
    vix_ratio: float | None = None,
) -> dict:
    """Evaluate the lighthouse and its checklist from unrounded measures."""
    dev200 = metrics["dev200"]
    vol20 = metrics["vol20"]
    dd252 = metrics["dd_252"]
    gates = dict(baa_green=macro_state == "green", deep_dd=dd252 <= DEEP_DROP_DEV,
                 vol_calm=vol20 < VOL_RED_THRESHOLD, above_ma20_3d=metrics.get("above_ma20_3d") is True,
                 ma20_up=metrics["ma20_up"] is True)
    scissors = metrics["scissors_pp"]

    # Sub-lamp 1: Trend & Bubble Foam (MA200 deviation)
    if dev200 >= OVERHEAT_RED_DEV:
        l_trend = {"state": "red", "label": "极热红灯卖区", "value": f"{dev200:+.1f}%", "detail": "高于 200 日线 ≥+40%，先核对超配与税费"}
    elif dev200 >= OVERHEAT_WATCH_DEV:
        l_trend = {"state": "warn", "label": "偏热可收口", "value": f"{dev200:+.1f}%", "detail": "高于 200 日线 +25%~+40%，超配仓位可分批逢高收口归队"}
    elif dev200 >= 0:
        l_trend = {"state": "green", "label": "舒适上升趋势", "value": f"{dev200:+.1f}%", "detail": "站稳 200 日线上方且未泡沫化，健康持有"}
    elif dev200 >= DEEP_DROP_DEV:
        l_trend = {"state": "warn", "label": "均线下弱势", "value": f"{dev200:+.1f}%", "detail": "跌破 200 日线但未至极端深跌，保持观望"}
    else:
        l_trend = {"state": "blue", "label": "深度超跌区", "value": f"{dev200:+.1f}%", "detail": "低于 200 日线超 20%（历史 1Y 均涨 +34.9%，但须等波动退潮与连站 MA20）"}

    # Sub-lamp 2: Volatility Physics (45% compound cliff)
    if not gates["vol_calm"]:
        l_vol = {"state": "red", "label": "高波复利黑洞", "value": f"{vol20:.1f}%", "detail": "20日波动 ≥45%（历史几何年化 −17%~−25%），严禁左侧加仓与上杠杆"}
    elif vol20 >= VOL_WATCH_THRESHOLD:
        l_vol = {"state": "warn", "label": "波动过渡警戒", "value": f"{vol20:.1f}%", "detail": "20日波动 35%–45%，进入震荡观察期"}
    else:
        l_vol = {"state": "green", "label": "黄金低波区", "value": f"{vol20:.1f}%", "detail": "20日波动 <35%（25–35% 为历史 +36.6% 黄金主升区）"}

    # Sub-lamp 3: Relative Scissors & MA20 Right-Side Repair (V2.0: 3-day MA20 confirmation + BAA10Y green)
    repair_ready = all(gates.values())
    if repair_ready:
        l_scis = {"state": "blue", "label": "右侧买点已点火", "value": f"剪刀差 {scissors:+.1f}pp", "detail": "连续 3 日站稳上行 20 日线 + 波动 <45% + 投资级信用绿灯"}
    elif scissors >= SCISSORS_WARN_PP:
        l_scis = {"state": "warn", "label": "高剪刀差 · 防W二探", "value": f"剪刀差 {scissors:+.1f}pp", "detail": "半导体比纳指多跌 ≥15pp：不建议地板盲割，但反弹后 6M W型二探概率 57%"}
    elif scissors <= -10.0:
        l_scis = {"state": "warn", "label": "半导体大幅领涨", "value": f"剪刀差 {scissors:+.1f}pp", "detail": "半导体相对纳指显著过热，适合逢高再平衡回 QQQ"}
    else:
        l_scis = {"state": "green", "label": "相对强弱均衡", "value": f"剪刀差 {scissors:+.1f}pp", "detail": "与纳指节奏同步，无极端剪刀差背离"}

    # Sub-lamp 4: Credit Transmission Radar (CCC -> B -> BAA10Y)
    ccc_pct = (ccc_info or {}).get("pct_rank_3y")
    b_pct = (b_info or {}).get("pct_rank_3y")
    ccc_val = (ccc_info or {}).get("value")
    if macro_state == "red":
        l_cred = {"state": "red", "label": "投资级信用红灯", "value": f"CCC {ccc_val:.2f}%" if ccc_val else "双灯红灯", "detail": "BAA10Y/NFCI 已亮红灯，信用紧缩进入传导期，一票否决买点防 2000/2008 假底"}
    elif macro_state != "green":
        l_cred = {"state": "warn", "label": "信用待核", "value": "暂停", "detail": "双灯数据未确认，暂停买点"}
    elif (ccc_pct is not None and ccc_pct >= 90.0) or (b_pct is not None and b_pct >= 90.0):
        l_cred = {"state": "warn", "label": "垃圾债黄警·IG绿灯", "value": f"CCC {ccc_val:.2f}% ({ccc_pct:.0f}%)" if ccc_val else "CCC高位", "detail": "底层垃圾债杠杆出清，但投资级 BAA10Y 仍稳（绿灯防火墙未破）"}
    elif not _covered(ccc_pct, b_pct):
        l_cred = {"state": "warn", "label": "高收益信用待核", "value": "双灯绿灯",
                  "detail": "投资级双灯已确认，CCC 或 B 级利差数据覆盖不足。"}
    else:
        l_cred = {"state": "green", "label": "信用传导通畅", "value": f"CCC {ccc_val:.2f}%" if ccc_val else "双灯绿灯", "detail": "高收益与投资级利差均处正常区间"}

    # Overheat and the volatility freeze take priority over credit restrictions.
    if dev200 >= OVERHEAT_RED_DEV:
        overall = {
            "state": "red",
            "badge": "红灯 · +40% 极热削峰",
            "headline": "半导体进入 MA200+40% 泡沫熔断区，逢高将超额仓位削回目标权重",
            "action_summary": "MA200+40% 触发后，复核美元账户内实际超配、目标和税费。",
            "tax_note": "收益与税费取决于交易价格和实际成本。",
        }
    elif not gates["vol_calm"]:
        overall = {
            "state": "orange",
            "badge": "橙灯 · 高波踩踏冻结",
            "headline": "暂停左侧补仓 · 持仓静待波动率收敛",
            "action_summary": "当前 20 日波动率高于 45% 安全线，保持零操作，静待波动回落并连续 3 日站稳上行 MA20。注：港股 20% 税账户若年内无已实现盈利，切勿盲目割肉换仓以免落入「成本重置陷阱」（仅当同账户有年内盈利时方可年底互抵）。",
            "tax_note": "示例税制假设为 20% 年内互抵、不结转，实际税务另核。",
        }
    elif macro_state == "red":
        overall = {"state": "warn", "badge": "警戒 · 信用红灯受限", "headline": "投资级信用亮红，暂停回补",
                   "action_summary": "等待 BAA10Y 与 NFCI 恢复双绿后再核对买点。", "tax_note": "仅供观察"}
    elif not gates["baa_green"]:
        overall = {"state": "stale", "badge": "信用待核", "headline": "暂停买点",
                   "action_summary": "等待 BAA10Y 和 NFCI 数据确认", "tax_note": "仅供观察"}
    elif repair_ready:
        overall = {
            "state": "blue",
            "badge": "蓝灯 · 深跌右侧修复",
            "headline": "波动率回落 <45% 且站上上行 20 日线，允许低配账户右侧分步回补",
            "action_summary": "确认双灯和五项条件后，仅按美元账户目标缺口复核。达到目标时不再新增。",
            "tax_note": "港股 20% 税下，补 SMH 尽量用新增现金而非卖出大幅盈利的 QQQ，避免提前兑现 20% 资本利得税。",
        }
    else:
        overall = {
            "state": "green",
            "badge": "绿灯 · 走廊舒适巡航",
            "headline": "波动率与趋势处健康区，在 10%–20% 仓位走廊内免操作吃复利",
            "action_summary": "权重在 10%–20% 之间零操作减少税损；仅当权重 >20% 且站稳 200 日线上方 +5% 时，温和将超额削回 15% 归队 QQQ（旧组合使用融资净值，不能外推现货收益）。",
            "tax_note": "低换手是 20% 资本利得税下的复利第一护城河（港股 20% 年度互抵下，高频轮动年均税损高达 2.7–4.0pp）。",
        }

    return {
        **overall,
        "buy_gates": gates,
        "vix_ratio": _round2(vix_ratio),
        "lamps": {
            "trend_foam": l_trend,
            "vol_physics": l_vol,
            "scissors_repair": l_scis,
            "credit_radar": l_cred,
        },
    }


def _score_ig(b_val: float | None, b_chg: float | None, macro_state: str = "green") -> tuple[float | None, str]:
    if macro_state == "red" or (b_val is not None and b_val >= 2.75) or (b_chg is not None and b_chg >= 0.50):
        return 35.0, "red"
    if not _covered(b_val, b_chg):
        return None, "unknown"
    if (b_val is not None and b_val >= 2.25) or (b_chg is not None and b_chg >= 0.30):
        return 20.0, "warn"
    if (b_val is not None and b_val >= 1.90) or (b_chg is not None and b_chg >= 0.15):
        return 10.0, "warn"
    return 0.0, "green"


def _score_hy(hl_dd_6m: float | None, ccc_pct: float | None) -> tuple[float | None, str]:
    if not _covered(hl_dd_6m, ccc_pct):
        return None, "unknown"
    if hl_dd_6m is not None and hl_dd_6m <= -5.0:
        return 18.0, "red"
    if ccc_pct is not None and ccc_pct >= 90.0:
        return 14.0, "warn"
    if (ccc_pct is not None and ccc_pct >= 75.0) or (hl_dd_6m is not None and hl_dd_6m <= -2.5):
        return 8.0, "warn"
    return 0.0, "green"


def _score_sponsors(h_total: int, h_below200: int, h_avg_dd: float | None) -> tuple[float, str]:
    if h_total > 0 and h_below200 == h_total and (h_avg_dd is not None and h_avg_dd <= -25.0):
        return 25.0, "red"
    if h_total > 0 and (h_below200 >= 3 or (h_avg_dd is not None and h_avg_dd <= -20.0)):
        return 16.0, "warn"
    if h_total > 0 and (h_below200 >= 2 or (h_avg_dd is not None and h_avg_dd <= -12.0)):
        return 8.0, "warn"
    return 0.0, "green"


def _score_pillars(p_total: int, p_above20: int, p_above200: int) -> tuple[float, str]:
    if p_total > 0:
        pts = round(((p_total - p_above200) / p_total) * 14.0 + ((p_total - p_above20) / p_total) * 6.0, 1)
    else:
        pts = 0.0
    state = "red" if p_total > 0 and p_above20 == 0 and p_above200 == 0 else ("warn" if p_above20 < p_total else "green")
    return pts, state


def _load_fred_cache(symbol: str, cache_dir: Path | None):
    if not cache_dir:
        return None
    path = cache_dir / f"{symbol}.csv"
    if not path.is_file():
        return None
    try:
        return v32_macro.parse_fred(path.read_bytes(), symbol)
    except (OSError, ValueError):
        return None


def _build_ecosystem_history(
    bars_by_sym: dict[str, dict[date, float]],
    *,
    baa_series=None,
    ccc_series=None,
    latest_tuple: tuple[float, float, float, float, float, int, int, float | None] | None = None,
) -> list[list]:
    """Build weekly zero-lookahead Cisco-risk history aligned to SMH weekly closes."""
    smh = bars_by_sym.get("SMH") or {}
    smh_days = sorted(smh)
    if len(smh_days) < 205:
        return []

    # Pre-sort symbol timelines for fast O(log N) slicing per week
    sym_data: dict[str, tuple[list[date], list[float]]] = {}
    for sym in HYPERSCALER_SYMBOLS + PILLAR_SYMBOLS:
        bmap = bars_by_sym.get(sym)
        if bmap and len(bmap) >= 200:
            ds = sorted(bmap)
            sym_data[sym] = (ds, [bmap[d] for d in ds])

    hyg = bars_by_sym.get("HYG") or {}
    lqd = bars_by_sym.get("LQD") or {}
    hl_days = sorted(set(hyg) & set(lqd))
    hl_ratios = [hyg[d] / lqd[d] for d in hl_days]

    baa_days = list(baa_series.days) if (baa_series and len(baa_series.days) >= 25) else []
    baa_vals = [float(v) for v in baa_series.values] if baa_days else []
    ccc_days = list(ccc_series.days) if (ccc_series and len(ccc_series.days) >= 25) else []
    ccc_vals = [float(v) for v in ccc_series.values] if ccc_days else []

    # Sample weekly (last trading day of each ISO week) starting from day index 199 (so MA200 exists)
    sample_days: list[date] = []
    for i in range(199, len(smh_days)):
        d = smh_days[i]
        is_last = i == len(smh_days) - 1
        if is_last or d.isocalendar()[:2] != smh_days[i + 1].isocalendar()[:2]:
            sample_days.append(d)

    rows: list[list] = []
    last_day = smh_days[-1]
    for d in sample_days:
        s_px = _round2(smh[d])
        if d == last_day and latest_tuple is not None:
            tot, ig_p, hy_p, sp_p, pi_p, h_up, p_up, b_v = latest_tuple
            rows.append([d.isoformat(), tot, s_px, ig_p, hy_p, sp_p, pi_p, h_up, p_up, _round2(b_v)])
            continue

        # 1. BAA10Y (zero-lookahead as of d)
        b_v = None
        b_chg = None
        if baa_days:
            bi = bisect_right(baa_days, d) - 1
            if bi >= 0:
                b_v = baa_vals[bi]
                b_chg = (b_v - baa_vals[bi - 20]) if bi >= 20 else None
        ig_p, _ = _score_ig(b_v, b_chg, "green")

        # 2. HYG/LQD + CCC (zero-lookahead)
        hl_dd = None
        if hl_days:
            hi = bisect_right(hl_days, d)
            if hi >= 30:
                win6 = hl_ratios[max(0, hi - 126):hi]
                hl_dd = (hl_ratios[hi - 1] / max(win6) - 1.0) * 100.0
        ccc_pct = None
        if ccc_days:
            ci = bisect_right(ccc_days, d)
            if ci >= 60:
                c_win = ccc_vals[max(0, ci - 756):ci]
                c_cur = c_win[-1]
                ccc_pct = 100.0 * sum(v <= c_cur for v in c_win) / len(c_win)
        hy_p, _ = _score_hy(hl_dd, ccc_pct)

        # 3. Hyperscalers-4
        h_total = 0
        h_up = 0
        h_dds = []
        for sym in HYPERSCALER_SYMBOLS:
            pair = sym_data.get(sym)
            if not pair:
                continue
            ds, px = pair
            idx = bisect_right(ds, d)
            if idx < 200:
                continue
            h_total += 1
            c_now = px[idx - 1]
            ma200_s = mean(px[idx - 200:idx])
            pk252 = max(px[max(0, idx - 252):idx])
            if c_now >= ma200_s:
                h_up += 1
            h_dds.append((c_now / pk252 - 1.0) * 100.0)
        h_avg_dd = mean(h_dds) if h_dds else None
        sp_p, _ = _score_sponsors(h_total, h_total - h_up, h_avg_dd)

        # 4. SMH Pillars-3
        p_total = 0
        p_up20 = 0
        p_up200 = 0
        for sym in PILLAR_SYMBOLS:
            pair = sym_data.get(sym)
            if not pair:
                continue
            ds, px = pair
            idx = bisect_right(ds, d)
            if idx < 200:
                continue
            p_total += 1
            c_now = px[idx - 1]
            if c_now >= mean(px[idx - 20:idx]):
                p_up20 += 1
            if c_now >= mean(px[idx - 200:idx]):
                p_up200 += 1
        pi_p, _ = _score_pillars(p_total, p_up20, p_up200)

        tot = round(min(100.0, ig_p + hy_p + sp_p + pi_p), 1) if _covered(ig_p, hy_p) else None
        rows.append([d.isoformat(), tot, s_px, ig_p, hy_p, sp_p, pi_p, h_up, p_up20, _round2(b_v)])
    return rows


def _load_26y_base() -> dict | None:
    p = Path(__file__).resolve().parents[1] / "semi_26y_base.json"
    if not p.is_file():
        return None
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def _covered(*values):
    return all(type(v) in (int, float) and math.isfinite(v) for v in values)


def _score_4p_credit(b_val: float | None, b_chg: float | None, nfci: float | None, macro_state: str = "green") -> tuple[float | None, str]:
    if macro_state not in ("green", "red") or not _covered(b_val, b_chg, nfci):
        return None, "unknown"
    p1 = 0.0
    if b_val is not None:
        if b_val >= 3.00: p1 += 15.0
        elif b_val >= 2.35: p1 += 10.0
        elif b_val >= 1.95: p1 += 5.0
    if b_chg is not None and b_chg >= 0.30:
        p1 += 5.0
    if nfci is not None:
        if nfci >= 0.25: p1 += 5.0
        elif nfci >= -0.15: p1 += 2.5
    p1 = round(min(25.0, p1), 1)
    if macro_state == "red" or p1 >= 15.0 or (b_val is not None and b_val >= 2.75):
        return max(p1, 20.0 if macro_state == "red" else p1), "red"
    if p1 >= 5.0:
        return p1, "warn"
    return p1, "green"


def _score_4p_vol(vol20: float | None, vxn: float | None) -> tuple[float, str]:
    p2 = 0.0
    if vol20 is not None:
        if vol20 >= 55.0: p2 += 17.0
        elif vol20 >= 45.0: p2 += 13.0
        elif vol20 >= 35.0: p2 += 7.0
        elif vol20 >= 28.0: p2 += 3.0
    if vxn is not None:
        if vxn >= 40.0: p2 += 8.0
        elif vxn >= 30.0: p2 += 5.0
        elif vxn >= 24.0: p2 += 2.0
    p2 = round(min(25.0, p2), 1)
    return p2, ("red" if p2 >= 17.0 else ("warn" if p2 >= 7.0 else "green"))


def _score_4p_breadth(br200_pct: float | None, br20_pct: float | None) -> tuple[float, str]:
    p3 = 0.0
    if br200_pct is not None:
        p3 += ((100.0 - br200_pct) / 100.0) * 16.0
    if br20_pct is not None:
        p3 += ((100.0 - br20_pct) / 100.0) * 9.0
    p3 = round(min(25.0, p3), 1)
    return p3, ("red" if p3 >= 20.0 else ("warn" if p3 >= 9.0 else "green"))


def _score_4p_cycle(inv_ship_yoy: float | None, caputil: float | None, ip_yoy: float | None, ppi_yoy: float | None) -> tuple[float | None, str]:
    if not _covered(inv_ship_yoy, caputil, ip_yoy, ppi_yoy):
        return None, "unknown"
    p4 = 0.0
    if inv_ship_yoy is not None:
        if inv_ship_yoy >= 12.0: p4 += 9.0
        elif inv_ship_yoy >= 5.0: p4 += 5.0
        elif inv_ship_yoy >= 0.0: p4 += 2.0
    if caputil is not None:
        if caputil >= 86.0: p4 += 6.0
        elif caputil >= 80.0: p4 += 3.0
    if ip_yoy is not None:
        if ip_yoy >= 20.0: p4 += 5.0
        elif ip_yoy >= 12.0: p4 += 2.5
    if ppi_yoy is not None:
        if ppi_yoy <= -5.0: p4 += 5.0
        elif ppi_yoy <= -2.0: p4 += 2.5
    p4 = round(min(25.0, p4), 1)
    return p4, ("red" if p4 >= 14.0 else ("warn" if p4 >= 7.0 else "green"))


def build_ecosystem_radar(
    bars_by_sym: dict[str, dict[date, float]],
    *,
    baa_info: dict | None = None,
    ccc_info: dict | None = None,
    macro_state: str = "stale",
    baa_series=None,
    ccc_series=None,
    nfci_val: float | None = None,
    smh_vol20: float | None = None,
) -> dict:
    """26-Year Empirical 4-Pillar Risk & Cycle Radar (2000-2026, Zero Survivorship Bias)
    + SMH 4-Layer Structure + FRED Real-Economy + SEC EDGAR Quarterly Fundamentals.
    """
    base26 = _load_26y_base()
    latest = max(bars_by_sym.get("SMH") or {}, default=None)
    if base26 and latest and base26.get("generated_as_of", "") > latest.isoformat():
        base26 = None
    real_eco = dict((base26 or {}).get("real_economy") or {})

    # 1. Credit & Financial Conditions (0-25, BAA10Y + NFCI)
    b_val = (baa_info or {}).get("value")
    b_chg = (baa_info or {}).get("chg_20d_pp")
    nfci_use = nfci_val
    p1_pts, p1_state = _score_4p_credit(b_val, b_chg, nfci_use, macro_state)

    # High-yield reference (kept for telemetry compatibility)
    hyg = bars_by_sym.get("HYG") or {}
    lqd = bars_by_sym.get("LQD") or {}
    hl_days = sorted(set(hyg) & set(lqd))
    hl_dd_6m = None
    hl_chg_20d = None
    if len(hl_days) >= 30:
        hl_ratios = [hyg[d] / lqd[d] for d in hl_days]
        win6 = hl_ratios[-126:] if len(hl_ratios) >= 126 else hl_ratios
        hl_dd_6m = (hl_ratios[-1] / max(win6) - 1.0) * 100.0
        hl_chg_20d = (hl_ratios[-1] / hl_ratios[-21] - 1.0) * 100.0 if len(hl_ratios) > 20 else None

    # 2. Volatility Physics & Options Panic (0-25, SMH Vol20 + ^VXN)
    smh_map = bars_by_sym.get("SMH") or {}
    smh_days = sorted(smh_map)
    if smh_vol20 is None and len(smh_days) >= 21:
        spx = [smh_map[d] for d in smh_days[-21:]]
        rets = [math.log(spx[k] / spx[k - 1]) for k in range(1, len(spx))]
        smh_vol20 = stdev(rets) * math.sqrt(252.0) * 100.0
    vxn_map = bars_by_sym.get("^VXN") or {}
    vxn_val = vxn_map[max(vxn_map)] if vxn_map else real_eco.get("vxn")
    p2_pts, p2_state = _score_4p_vol(smh_vol20, vxn_val)

    # 3. Full-Chain 13-Leader Breadth (0-25, Zero Survivorship Bias)
    chain_n, chain_up200, chain_up20 = 0, 0, 0
    chain_dds = {}
    for sym in CHAIN_ALL_SYMBOLS:
        bmap = bars_by_sym.get(sym)
        if not bmap or len(bmap) < 200:
            continue
        ds = sorted(bmap)
        px = [bmap[d] for d in ds]
        c_now = px[-1]
        chain_n += 1
        if c_now >= mean(px[-200:]): chain_up200 += 1
        if c_now >= mean(px[-20:]): chain_up20 += 1
        chain_dds[sym] = (c_now / max(px[-252:]) - 1.0) * 100.0
    br200_pct = round(chain_up200 / chain_n * 100.0, 1) if chain_n else 0.0
    br20_pct = round(chain_up20 / chain_n * 100.0, 1) if chain_n else 0.0
    p3_pts, p3_state = _score_4p_breadth(br200_pct, br20_pct)

    # 4. Real-Economy Semi Cycle Pressure (0-25, FRED non-price fundamentals)
    cu_val = real_eco.get("caputil_pct")
    ip_yoy = real_eco.get("ip_yoy_pct")
    is_yoy = real_eco.get("inv_ship_yoy_pct")
    ppi_yoy = real_eco.get("ppi_yoy_pct")
    p4_pts, p4_state = _score_4p_cycle(is_yoy, cu_val, ip_yoy, ppi_yoy)

    # Cloud-4 & Top-3 tables (retained + enriched with SEC CapEx/OCF!)
    sec_fund = (base26 or {}).get("sec_fundamentals") or {}
    cloud_sec = sec_fund.get("cloud_details") or {}
    hypers = []
    h_above200 = 0
    for sym in HYPERSCALER_SYMBOLS:
        bmap = bars_by_sym.get(sym)
        if not bmap or len(bmap) < 200:
            continue
        ds = sorted(bmap)
        px = [bmap[d] for d in ds]
        c_now = px[-1]
        ma20_s = mean(px[-20:])
        ma200_s = mean(px[-200:])
        pk252 = max(px[-252:])
        dd252 = (c_now / pk252 - 1.0) * 100.0
        dev200 = (c_now / ma200_s - 1.0) * 100.0
        above200 = c_now >= ma200_s
        if above200:
            h_above200 += 1
        sc = cloud_sec.get(sym) or {}
        hypers.append({
            "symbol": sym,
            "name": HYPERSCALER_META.get(sym, sym),
            "close": _round2(c_now),
            "dd_252": _round2(dd252),
            "dev200": _round2(dev200),
            "above_ma20": c_now >= ma20_s,
            "above_ma200": above200,
            "capex_b": sc.get("capex_b"),
            "capex_yoy": sc.get("capex_yoy"),
            "capex_pct_ocf": sc.get("capex_pct_ocf"),
        })

    pillars = []
    p_above20 = 0
    p_above200 = 0
    for sym in PILLAR_SYMBOLS:
        bmap = bars_by_sym.get(sym)
        if not bmap or len(bmap) < 200:
            continue
        ds = sorted(bmap)
        px = [bmap[d] for d in ds]
        c_now = px[-1]
        ma20_s = mean(px[-20:])
        ma200_s = mean(px[-200:])
        pk252 = max(px[-252:])
        dd252 = (c_now / pk252 - 1.0) * 100.0
        dev200 = (c_now / ma200_s - 1.0) * 100.0
        ab20 = c_now >= ma20_s
        ab200 = c_now >= ma200_s
        if ab20: p_above20 += 1
        if ab200: p_above200 += 1
        pillars.append({
            "symbol": sym,
            "name": PILLAR_META.get(sym, sym),
            "close": _round2(c_now),
            "dd_252": _round2(dd252),
            "dev200": _round2(dev200),
            "above_ma20": ab20,
            "above_ma200": ab200,
        })

    # Preserve the numeric subtotal for legacy charts, never classify partial coverage as healthy.
    known = [value for value in (p1_pts, p2_pts, p3_pts, p4_pts) if value is not None]
    score = round(min(100.0, sum(known)), 1)
    complete = len(known) == 4
    if not complete:
        regime_state = "red" if macro_state == "red" or p1_state == "red" else "unknown"
        regime_label = ("信用红灯 · " if regime_state == "red" else "") + "风险分覆盖不足"
        regime_summary = f"信用或实体周期数据待核验。仅列已确认的 {len(known)} 项合计，补齐前暂停综合评级。"
    elif score >= 60.0 or p1_state == "red":
        regime_state = "red"
        regime_label = "高危红区 · 系统信用/深度衰退警报"
        regime_summary = "投资级信用、波动恐慌或实体周期已共振进入 26 年高危红区（如 2000/2008/2022），系统自动一票否决左侧与激进买点。"
    elif score >= 35.0:
        regime_state = "warn"
        regime_label = "中度黄区 · 估值/现金流洗盘（非信用崩盘）"
        b_txt = f"{b_val:.2f}%" if b_val is not None else "正常"
        cu_txt = f"{cu_val:.1f}%" if cu_val is not None else "中性"
        regime_summary = f"投资级信用 ({b_txt}) 与实体半导体周期（产能利用率 {cu_txt}、芯片出厂价景气）均处安全区，总分偏高主要来自短期暴跌波动与全链破位；结合 SEC 财报看，本轮核心矛盾是四大云 CapEx 占现金流飙至 90.9% + 高真实利率杀估值，静待风险折线拐头且波动回落。"
    else:
        regime_state = "green"
        regime_label = "健康绿区 · 26 年低踩雷扩张区"
        regime_summary = "信用、波动、全链宽度与实体周期全部健康（26 年回测深跌落回绿区后踩雷率仅 2.2%，后 12M 均涨 +24.4%），可安心走廊内吃复利。"

    # Build 26-year history (splice live latest week onto audited 26y base if live date >= 2026-10)
    last_smh_day = smh_days[-1] if smh_days else None
    last_smh_px = _round2(smh_map[last_smh_day]) if last_smh_day else None
    use_base26 = bool(base26 and base26.get("history_26y") and last_smh_day and last_smh_day >= date(2026, 10, 1))
    if use_base26:
        history = [list(r) for r in base26["history_26y"]]
        live_row = [
            last_smh_day.isoformat(), score, last_smh_px,
            p1_pts, p2_pts, p3_pts, p4_pts,
            br200_pct, br20_pct, _round2(b_val), cu_val, is_yoy,
        ]
        if history[-1][0] == live_row[0]:
            history[-1] = live_row
        elif live_row[0] > history[-1][0]:
            history.append(live_row)
        history_cols = base26.get("history_26y_cols") or [
            "date", "score", "smh", "p1_credit", "p2_vol", "p3_breadth", "p4_cycle", "br200", "br20", "baa", "caputil", "inv_ship_yoy",
        ]
    else:
        # Fallback for synthetic unit tests (no 2026 live date): compute local weekly history
        history = _build_ecosystem_history(
            bars_by_sym,
            baa_series=baa_series,
            ccc_series=ccc_series,
            latest_tuple=(score, p1_pts, p2_pts, p3_pts, p4_pts, int(br200_pct), int(br20_pct), b_val),
        )
        history_cols = ["date", "score", "smh", "p1_credit", "p2_vol", "p3_breadth", "p4_cycle", "br200", "br20", "baa"]

    by_week = {date.fromisoformat(r[0]).isocalendar()[:2]: r[1] for r in history}
    trailing = [by_week.get((last_smh_day - timedelta(weeks=i)).isocalendar()[:2])
                for i in range(13)] if last_smh_day else [None] * 13
    score_chg_4w = round(score - trailing[4], 1) if trailing[4] is not None else None
    score_chg_12w = round(score - trailing[12], 1) if trailing[12] is not None else None
    score_peak_12w = round(max(trailing[:12]), 1) if None not in trailing[:12] else None
    if not complete:
        trend_dir, trend_label = "unknown", "覆盖不足，暂停趋势判断"
    elif score_chg_4w is None:
        trend_dir, trend_label = "flat", "缺少四周前读数"
    elif score_chg_4w >= 6.0:
        trend_dir = "up"
        trend_label = f"较 4 周前 +{score_chg_4w:.0f} 分 · 风险升温中 ↑（禁抄底）"
    elif score_chg_4w <= -6.0:
        trend_dir = "down"
        trend_label = f"较 4 周前 {score_chg_4w:.0f} 分 · 风险退潮中 ↓（准备迎右侧）"
    elif score >= 35.0 and score_peak_12w is not None and score_peak_12w - score >= 8.0:
        trend_dir = "down"
        trend_label = f"较 12 周高点({score_peak_12w:.0f}分)回落 · 拐头降温 ↓"
    elif score >= 35.0:
        trend_dir = "flat"
        trend_label = f"近 4 周 {score_chg_4w:+.0f} 分 · 黄区高位拉锯 →（继续等拐头）"
    else:
        trend_dir = "flat"
        trend_label = f"近 4 周 {score_chg_4w:+.0f} 分 · 绿区平稳巡航"

    # Update live 52w drawdown inside smh_structure layers if live prices available
    smh_struct = None
    if base26 and base26.get("smh_structure"):
        smh_struct = json.loads(json.dumps(base26["smh_structure"]))
        for lay in smh_struct.get("layers") or []:
            dds = [chain_dds[s] for s in (lay.get("syms") or []) if s in chain_dds]
            if dds:
                lay["dd_now_52w"] = round(mean(dds), 1)

    return {
        "model_version": "26Y-Empirical-4Pillar",
        "audit_id": "Task-202611-06",
        "red_threshold": 60.0,
        "trap_auc_26y": (base26 or {}).get("composite_trap_auc", 0.686),
        "span_years": round(len(history) / 52.18, 1) if history else 0.0,
        "score": score,
        "score_status": "ready" if complete else "unknown",
        "covered_points_max": 25 * len(known),
        "state": regime_state,
        "label": regime_label,
        "summary": regime_summary,
        "score_chg_4w": score_chg_4w,
        "score_chg_12w": score_chg_12w,
        "score_peak_12w": score_peak_12w,
        "trend_dir": trend_dir,
        "trend_label": trend_label,
        "components": [
            {"id": "credit_fin", "name": "① 投资级信用与金融 (BAA+NFCI)", "points": p1_pts, "max": 25, "state": p1_state, "reading": f"BAA {b_val:.2f}%" if b_val is not None else "—", "note": f"NFCI {nfci_use:+.2f} · 26年核心防火墙" if nfci_use is not None else "红灯则一票否决买点"},
            {"id": "vol_options", "name": "② 波动物理与期权恐慌 (Vol+VXN)", "points": p2_pts, "max": 25, "state": p2_state, "reading": f"波 {smh_vol20:.1f}% / VXN {vxn_val:.1f}" if (smh_vol20 is not None and vxn_val is not None) else (f"波 {smh_vol20:.1f}%" if smh_vol20 is not None else "—"), "note": "26年深跌避雷第2强因子 (AUC 0.69)"},
            {"id": "chain_breadth", "name": "③ 全链 13 龙头结构宽度", "points": p3_pts, "max": 25, "state": p3_state, "reading": f"{chain_up200}/{chain_n} 站年线 · {chain_up20}/{chain_n} 站MA20" if chain_n else "—", "note": "无幸存者偏差：含设计/代工/设备/存储"},
            {"id": "real_cycle", "name": "④ 实体半导体周期 (FRED 非股价)", "points": p4_pts, "max": 25, "state": p4_state, "reading": f"产能 {cu_val:.1f}% · PPI {ppi_yoy:+.1f}%" if (cu_val is not None and ppi_yoy is not None) else "—", "note": f"电子库存比 YoY {is_yoy:+.1f}% · 26年逆周期强锚" if is_yoy is not None else "美联储产能与库存周期"},
        ],
        "hyg_lqd": {"dd_6m_pct": _round2(hl_dd_6m), "chg_20d_pct": _round2(hl_chg_20d)},
        "hyperscalers": hypers,
        "pillars": pillars,
        "smh_structure": smh_struct,
        "real_economy": real_eco if real_eco else None,
        "sec_fundamentals": sec_fund if sec_fund else None,
        "cloud_semi_trajectory": (base26 or {}).get("cloud_semi_trajectory"),
        "historic_episodes": (base26 or {}).get("historic_episodes"),
        "history_cols": history_cols,
        "history": history,
    }


def _event_outcome(days, closes, opens, i, sessions):
    """Measure from the next open to a fully observed horizon only."""
    end = i + sessions
    if end >= len(days) or not opens:
        return None, None
    fill = opens.get(days[i + 1])
    if not fill or not math.isfinite(fill) or fill <= 0:
        return None, None
    gain = (closes[end] / fill - 1) * 100
    adverse = min(0, (min(closes[i + 1:end + 1]) / fill - 1) * 100)
    return gain, adverse


def _smh_ohlcv_by_day(days, closes, smh_ohlcv, *, weekly=None):
    """Validate the supplied confirmed sessions before applying any display window."""
    if not smh_ohlcv:
        return {}
    by_date = {str(bar.get("date")): bar for bar in smh_ohlcv if isinstance(bar, dict)}
    rows = {}
    for day in days:
        bar = by_date.get(day.isoformat())
        if not bar:
            continue
        if weekly and bar.get("_unaligned"):
            if any(field != "volume" for field in bar["_unaligned"]):
                continue
            bar = dict(bar, volume=None)
        # Use a confirmed closing tick only for display, leaving the native bar intact for LEI.
        close = closes[day] if bar.get("close") is None else bar["close"]
        if type(close) not in (int, float) or not math.isfinite(close) or close <= 0:
            continue
        fields = ohlcv_fields(close, bar.get("open"), bar.get("high"), bar.get("low"), bar.get("volume"))
        rows[day] = [day.isoformat(), fields["open"], fields["high"], fields["low"], _round2(close), fields["volume"]]
    return rows


def _compact_ohlcv(days, closes, smh_ohlcv):
    """Only pack confirmed SMH sessions. Missing quotes stay null."""
    return list(_smh_ohlcv_by_day(days[-504:], closes, smh_ohlcv).values())


def _compact_ohlcv_weekly(days, closes, smh_ohlcv):
    """Keep a week only if every confirmed SMH session has genuine OHLC."""
    by_day = _smh_ohlcv_by_day(days, closes, smh_ohlcv, weekly=True)
    if not by_day:
        return []
    weekly = []
    for _, group in groupby(sorted(days), key=lambda d: d.isocalendar()[:2]):
        week = [by_day.get(day) for day in group]
        if any(row is None or None in row[1:5] for row in week):
            continue
        volumes = [row[5] for row in week if row[5] is not None]
        weekly.append([week[-1][0], week[0][1], max(row[2] for row in week), min(row[3] for row in week),
                       week[-1][4], sum(volumes) if volumes else None])
    return weekly


def build_semiconductor_payload(
    bars_by_sym: dict[str, dict[date, float]],
    *,
    macro_state: str = "stale",
    ccc_info: dict | None = None,
    b_info: dict | None = None,
    baa_info: dict | None = None,
    vix_ratio: float | None = None,
    baa_series=None,
    ccc_series=None,
    nfci_val: float | None = None,
    smh_opens: dict | None = None,
    smh_ohlcv: list | None = None,
    now: datetime | None = None,
) -> dict:
    """Build complete snapshot['semiconductor'] payload from 5y daily bars."""
    now = now or datetime.now(timezone.utc)
    smh = bars_by_sym["SMH"]
    qqq = bars_by_sym["QQQ"]
    days = sorted(smh)
    common = sorted(set(smh) & set(qqq))
    if len(days) < 210 or len(common) < 2:
        raise ValueError("Insufficient overlapping SMH/QQQ history")

    s_px = [smh[d] for d in days]
    paired_s = [smh[d] for d in common]
    q_px = [qqq[d] for d in common]
    last_day = days[-1]
    s_close = s_px[-1]
    s_ath = max(s_px)  # 5y high (which equals ATH for SMH)
    s_pk252 = max(s_px[-252:])
    q_pk252 = max(q_px[-252:])
    s_dd_ath = (s_close / s_ath - 1.0) * 100.0
    s_dd_252 = _deviation_pct(s_close, s_pk252)
    q_dd_252 = _deviation_pct(q_px[-1], q_pk252)
    scissors = q_dd_252 - _deviation_pct(paired_s[-1], max(paired_s[-252:]))

    ma20 = mean(s_px[-20:])
    ma20_prev = mean(s_px[-21:-1])
    ma60 = mean(s_px[-60:])
    ma200 = mean(s_px[-200:])
    dev200 = _deviation_pct(s_close, ma200)
    rets20 = [math.log(s_px[k] / s_px[k - 1]) for k in range(len(s_px) - 20, len(s_px))]
    vol20 = stdev(rets20) * math.sqrt(252) * 100.0
    recent_low_60d = min(s_px[-60:])
    recent_high_60d = max(s_px[-60:])
    ma20_dist_pct = (ma20 / s_close - 1.0) * 100.0
    ma60_dist_pct = (ma60 / s_close - 1.0) * 100.0
    chg_5d_pct = (s_close / s_px[-6] - 1.0) * 100.0 if len(s_px) >= 6 else 0.0
    qqq_chg_5d_pct = (q_px[-1] / q_px[-6] - 1.0) * 100.0 if len(q_px) >= 6 else 0.0

    # Count consecutive closes strictly above rolling MA20 (V2.0 3-day confirmation)
    ma20_above_streak = 0
    for k in range(len(s_px) - 1, 19, -1):
        if s_px[k] > mean(s_px[k - 19:k + 1]):
            ma20_above_streak += 1
        else:
            break
    above_ma20_3d = ma20_above_streak >= MA20_CONFIRM_DAYS

    # 5y Beta vs QQQ
    s_r = [paired_s[k] / paired_s[k - 1] - 1.0 for k in range(1, len(paired_s))]
    q_r = [q_px[k] / q_px[k - 1] - 1.0 for k in range(1, len(q_px))]
    mq, ms = mean(q_r), mean(s_r)
    cov = sum((a - ms) * (b - mq) for a, b in zip(s_r, q_r))
    var = sum((b - mq) ** 2 for b in q_r)
    beta_5y = cov / var if var > 1e-12 else 1.45

    ratios = [smh[d] / qqq[d] for d in common]
    ratio_now = ratios[-1]
    ratio_pk252 = max(ratios[-252:])
    ratio_dd252 = (ratio_now / ratio_pk252 - 1.0) * 100.0

    metrics = {
        "date": last_day.isoformat(),
        "close": _round2(s_close),
        "chg_5d_pct": _round2(chg_5d_pct),
        "qqq_chg_5d_pct": _round2(qqq_chg_5d_pct),
        "ath_5y": _round2(s_ath),
        "dd_ath": _round2(s_dd_ath),
        "dd_252": s_dd_252,
        "qqq_dd_252": _round2(q_dd_252),
        "comparison_date": common[-1].isoformat(),
        "scissors_pp": scissors,
        "vol20": vol20,
        "ma20": _round2(ma20),
        "ma20_up": ma20 > ma20_prev,
        "above_ma20": s_close > ma20,
        "above_ma20_3d": above_ma20_3d,
        "ma20_above_streak": ma20_above_streak,
        "ma20_dist_pct": _round2(ma20_dist_pct),
        "ma60": _round2(ma60),
        "ma60_dist_pct": _round2(ma60_dist_pct),
        "ma200": _round2(ma200),
        "dev200": dev200,
        "recent_low_60d": _round2(recent_low_60d),
        "recent_high_60d": _round2(recent_high_60d),
        "ratio_smh_qqq": round(ratio_now, 4),
        "ratio_dd_252": _round2(ratio_dd252),
        "beta_5y": _round2(beta_5y),
    }

    signal = evaluate_semiconductor_signal(
        metrics, macro_state=macro_state, ccc_info=ccc_info, b_info=b_info, vix_ratio=vix_ratio,
    )
    gates = signal.pop("buy_gates")

    # Live snapshot across all 5 comparison instruments
    bench_map = {r["symbol"]: r for r in RESEARCH_BENCHMARKS["instruments_2004_2026"]}
    instruments = []
    for sym in SEMI_SYMBOLS:
        bmap = bars_by_sym.get(sym)
        if not bmap or len(bmap) < 21:
            continue
        days_s = sorted(bmap)
        px_s = [bmap[d] for d in days_s]
        c_now = px_s[-1]
        pk_s = max(px_s)
        ma200_s = mean(px_s[-200:]) if len(px_s) >= 200 else mean(px_s)
        v20_s = stdev([math.log(px_s[k] / px_s[k - 1]) for k in range(len(px_s) - 20, len(px_s))]) * math.sqrt(252) * 100.0
        ret_1y = (c_now / px_s[-252] - 1.0) * 100.0 if len(px_s) >= 252 else None
        meta = bench_map.get(sym, {})
        instruments.append({
            "symbol": sym,
            "name": meta.get("name", sym),
            "close": _round2(c_now),
            "dd_from_high": _round2((c_now / pk_s - 1.0) * 100.0),
            "vol20": _round2(v20_s),
            "dev200": _round2((c_now / ma200_s - 1.0) * 100.0),
            "ret_1y": _round2(ret_1y),
            "cagr_22y": meta.get("cagr_22y"),
            "sharpe_22y": meta.get("sharpe_22y"),
            "mdd_22y": meta.get("mdd_22y"),
            "cagr_10y": meta.get("cagr_10y"),
            "sharpe_10y": meta.get("sharpe_10y"),
            "beta_5y": meta.get("beta_5y"),
            "verdict": meta.get("verdict", ""),
        })

    # Daily & weekly histories + zero-lookahead 5y Buy/Sell historical signal markers
    # history_weekly: [date, smh_rebased, qqq_rebased, xlk_rebased, scissors_pp, smh_vol20, smh_close, smh_ma200, smh_ma20, smh_ma60, state]
    # history_daily (last ~260 trading days): [date, close, ma20, ma60, ma200, vol20, scissors_pp, state]
    xlk = bars_by_sym.get("XLK", {})
    history_weekly = []
    history_daily = []
    signal_markers = []
    base_idx = 200
    daily_start = max(base_idx, len(days) - 260)
    s0 = s_px[base_idx]
    q0 = qqq.get(days[base_idx])
    x0 = xlk.get(days[base_idx])
    paired_index = {day: i for i, day in enumerate(common)}
    last_buy_i = -999
    last_sell_i = -999
    last_warm_i = -999

    for i in range(base_idx, len(days)):
        d = days[i]
        lo252 = max(0, i - 251)
        sd = _deviation_pct(s_px[i], max(s_px[lo252:i + 1]))
        j = paired_index.get(d)
        scis_i = None
        if j is not None:
            both = slice(max(0, j - 251), j + 1)
            scis_i = _deviation_pct(q_px[j], max(q_px[both])) - _deviation_pct(paired_s[j], max(paired_s[both]))
        v20_i = stdev([math.log(s_px[k] / s_px[k - 1]) for k in range(i - 19, i + 1)]) * math.sqrt(252) * 100.0
        ma20_i = mean(s_px[i - 19:i + 1])
        ma20_prev_i = mean(s_px[i - 20:i])
        ma60_i = mean(s_px[i - 59:i + 1])
        ma200_i = mean(s_px[i - 199:i + 1])
        dev200_i = _deviation_pct(s_px[i], ma200_i)
        above_ma20_3d_i = all(s_px[i - k] > mean(s_px[i - k - 19:i - k + 1]) for k in range(MA20_CONFIRM_DAYS))
        ma20_up_i = ma20_i > ma20_prev_i
        repair_i = sd <= DEEP_DROP_DEV and v20_i < VOL_RED_THRESHOLD and above_ma20_3d_i and ma20_up_i

        if dev200_i >= OVERHEAT_RED_DEV:
            st_i = "red"
        elif v20_i >= VOL_RED_THRESHOLD:
            st_i = "orange"
        elif repair_i:
            st_i = "technical"
        else:
            st_i = "green"

        if i == len(days) - 1:
            st_i = signal["state"]

        # Record non-overlapping V2.0 Buy/Sell markers (strictly using data up to day i)
        if repair_i and (i - last_buy_i) >= 45:
            last_buy_i = i
            f6, _ = _event_outcome(days, s_px, smh_opens, i, 126)
            f12, _ = _event_outcome(days, s_px, smh_opens, i, 252)
            signal_markers.append({
                "type": "BUY",
                "label": "技术修复（未核历史信用）",
                "date": d.isoformat(),
                "price": round(s_px[i], 2),
                "vol20": round(v20_i, 1),
                "dev200": round(dev200_i, 1),
                "dd252": round(sd, 1),
                "fwd_6m_pct": _round2(f6),
                "fwd_1y_pct": _round2(f12),
                "reason": f"深跌 {sd:.1f}% 后波动降至 {v20_i:.1f}% 且连续 3 日站稳上行 MA20",
            })
        elif dev200_i >= OVERHEAT_RED_DEV and (i - last_sell_i) >= 45:
            last_sell_i = i
            last_warm_i = i
            f6, mae6 = _event_outcome(days, s_px, smh_opens, i, 126)
            signal_markers.append({
                "type": "SELL",
                "label": "红灯极热卖点(+40%)",
                "date": d.isoformat(),
                "price": round(s_px[i], 2),
                "vol20": round(v20_i, 1),
                "dev200": round(dev200_i, 1),
                "dd252": round(sd, 1),
                "fwd_6m_pct": _round2(f6),
                "fwd_6m_mae_pct": _round2(mae6),
                "reason": f"高于 MA200 {dev200_i:+.1f}% 触发 +40% 熔断红线，逢高削回目标仓位",
            })
        elif dev200_i >= OVERHEAT_WATCH_DEV and (i - last_warm_i) >= 60 and (i - last_sell_i) >= 45:
            last_warm_i = i
            f6, mae6 = _event_outcome(days, s_px, smh_opens, i, 126)
            signal_markers.append({
                "type": "TRIM",
                "label": "偏热逢高收口(+25%)",
                "date": d.isoformat(),
                "price": round(s_px[i], 2),
                "vol20": round(v20_i, 1),
                "dev200": round(dev200_i, 1),
                "dd252": round(sd, 1),
                "fwd_6m_pct": _round2(f6),
                "fwd_6m_mae_pct": _round2(mae6),
                "reason": f"高于 MA200 {dev200_i:+.1f}% 进入偏热收口区，超配仓位可分批减仓",
            })

        if i >= daily_start:
            history_daily.append([
                d.isoformat(),
                round(s_px[i], 2),
                round(ma20_i, 2),
                round(ma60_i, 2),
                round(ma200_i, 2),
                round(v20_i, 2),
                _round2(scis_i),
                st_i,
            ])

        is_week_end = (i == len(days) - 1) or (d.isocalendar()[:2] != days[i + 1].isocalendar()[:2])
        if is_week_end:
            x_val = round(100.0 * xlk[d] / x0, 2) if (x0 and d in xlk) else None
            history_weekly.append([
                d.isoformat(),
                round(100.0 * s_px[i] / s0, 2),
                round(100.0 * qqq[d] / q0, 2) if q0 and d in qqq else None,
                x_val,
                _round2(scis_i),
                round(v20_i, 2),
                round(s_px[i], 2),
                round(ma200_i, 2),
                round(ma20_i, 2),
                round(ma60_i, 2),
                st_i,
            ])

    buy_checklist = [
        {
            "id": "baa_green",
            "name": "信用双灯（BAA10Y 与 NFCI）",
            "current": {"green": "双绿", "red": "有红灯"}.get(macro_state, "待核"),
            "target": "两项均绿",
            "passed": gates["baa_green"],
        },
        {
            "id": "deep_dd",
            "name": "处于深跌高赔率区（52周回撤 ≤ −20%）",
            "current": f"{s_dd_252:.1f}%",
            "target": "≤ −20.0%",
            "passed": gates["deep_dd"],
        },
        {
            "id": "vol_calm",
            "name": "波动率退出黑洞（20日波 < 45%）",
            "current": f"{vol20:.1f}%",
            "target": "< 45.0%",
            "passed": gates["vol_calm"],
        },
        {
            "id": "above_ma20_3d",
            "name": "连续 3 日收盘站稳 20 日均线",
            "current": f"${s_close:.2f}（连站 {ma20_above_streak}/3 天）",
            "target": f"> ${ma20:.2f} 满 3 天",
            "passed": gates["above_ma20_3d"],
        },
        {
            "id": "ma20_up",
            "name": "20 日均线拐头向上",
            "current": "上行" if (ma20 > ma20_prev) else "下行",
            "target": "拐头向上",
            "passed": gates["ma20_up"],
        },
    ]

    ecosystem_radar = build_ecosystem_radar(
        bars_by_sym,
        baa_info=baa_info,
        ccc_info=ccc_info,
        macro_state=macro_state,
        baa_series=baa_series,
        ccc_series=ccc_series,
        nfci_val=nfci_val,
        smh_vol20=vol20,
    )

    payload = {
        "version": "V2.0",
        "checked": now.isoformat(),
        "as_of": last_day.isoformat(),
        "signal": signal,
        "metrics": metrics,
        "triggers": {
            "ma20_price": _round2(ma20),
            "ma60_price": _round2(ma60),
            "ma200_price": _round2(ma200),
            "recent_low_60d": _round2(recent_low_60d),
            "deep_zone_price": _round2(ma200 * 0.80),
            "extreme_pit_price": _round2(ma200 * 0.70),
            "strength_trim_price": _round2(ma200 * 1.05),
            "warm_trim_price": _round2(ma200 * 1.25),
            "overheat_red_price": _round2(ma200 * (1.0 + OVERHEAT_RED_DEV / 100.0)),
            "overheat_red_dev_pct": OVERHEAT_RED_DEV,
            "vol_red_threshold": VOL_RED_THRESHOLD,
            "scissors_warn_pp": SCISSORS_WARN_PP,
            "target_weight_pct": 15.0,
            "corridor_low_pct": 10.0,
            "corridor_high_pct": 20.0,
            "buy_checklist": buy_checklist,
        },
        "credit_ladder": {
            "ccc": ccc_info,
            "b": b_info,
            "baa10y": baa_info,
            "macro_state": macro_state,
        },
        "ecosystem_radar": ecosystem_radar,
        "instruments": instruments,
        "history_daily": history_daily,
        "history_weekly": history_weekly,
        "ohlcv_daily": _compact_ohlcv(days, smh, smh_ohlcv),
        "ohlcv_weekly": _compact_ohlcv_weekly(days, smh, smh_ohlcv),
        "marker_basis": "next_open_complete",
        "signal_markers": signal_markers,
        "research_benchmarks": RESEARCH_BENCHMARKS,
    }
    try:
        from .v2_smh_view import build_smh_lei_view
        payload["lei_view"] = build_smh_lei_view(days, s_px, smh_ohlcv, payload["triggers"], metrics)
    except (ImportError, ArithmeticError, KeyError, TypeError, ValueError):
        payload["lei_view"] = {"available": False, "reason": "SMH 量价指标暂不可用"}
    for key in ("dd_252", "dev200", "scissors_pp", "vol20"):
        metrics[key] = _round2(metrics[key])
    return payload


def collect_semiconductor(previous, snapshot, fred_feeds, now, *, cache_dir: Path | None = None, force: bool = False):
    """Refresh semiconductor lighthouse V2.0 snapshot with graceful fallback to previous cache."""
    try:
        cutoff = _last_complete_close(now)
        qqq = (snapshot.get("readings") or {}).get("QQQ") or {}
        qqq_plan = qqq.get("financing_plan") or {}
        macro = qqq_plan.get("macro") or {}
        series = macro.get("series") or {}
        states = [(series.get(name) or {}).get("state") for name in v32_macro.SPECS]
        expected = "red" if "red" in states else "green"
        confirmed = (not snapshot.get("error") and macro.get("state") == expected
                     and (qqq.get("close") or {}).get("date") == cutoff.isoformat()
                     and qqq_plan.get("date") == ((qqq.get("weekly") or [{}])[-1].get("date"))
                     and bool(qqq_plan.get("date"))
                     and all(value in ("red", "green") for value in states)
                     and all(getattr((fred_feeds or {}).get(name), "fetched", False) for name in v32_macro.SPECS))
        macro_state = expected if confirmed else "stale"
        checked = (previous or {}).get("checked")
        if (not force and checked and not previous.get("error") and previous.get("marker_basis") == "next_open_complete"
                and isinstance(previous.get("lei_view"), dict) and previous["lei_view"].get("available") is True
                and isinstance(previous.get("ohlcv_daily"), list) and len(previous["ohlcv_daily"]) > 0
                and isinstance(previous.get("ohlcv_weekly"), list) and len(previous["ohlcv_weekly"]) > 0
                and previous.get("as_of") == cutoff.isoformat() and macro_state in ("green", "red")
                and previous.get("credit_ladder", {}).get("macro_state") == macro_state
                and timedelta(0) <= now - datetime.fromisoformat(checked) < timedelta(hours=1)):
            return previous
        with ThreadPoolExecutor(max_workers=5) as pool:
            smh_opens = {}
            smh_ohlcv = {}
            etf_futs = {sym: (pool.submit(fetch_yahoo_5y, sym, opens=smh_opens, ohlcv_out=smh_ohlcv, include_partial=True)
                              if sym == "SMH" else pool.submit(fetch_yahoo_5y, sym))
                        for sym in ALL_FETCH_SYMBOLS}
            fred_futs = {sym: pool.submit(fetch_credit_tier, sym, cache_dir) for sym in FRED_EXTRA}
            bars_by_sym = {}
            for sym, fut in etf_futs.items():
                try:
                    bars = {d: v for d, v in fut.result().items() if d <= cutoff}
                    if cutoff not in bars:
                        raise ValueError("Missing completed semiconductor session")
                    bars_by_sym[sym] = bars
                except (HTTPException, OSError, ValueError):
                    if sym in ("SMH", "QQQ"):
                        raise
            ccc_info = fred_futs["BAMLH0A3HYC"].result()
            b_info = fred_futs["BAMLH0A2HYB"].result()

        baa_raw = (macro.get("series") or {}).get("BAA10Y") or {}
        nfci_raw = (macro.get("series") or {}).get("NFCI") or {}
        nfci_val = nfci_raw.get("value")
        baa_info = {
            "symbol": "BAA10Y",
            "date": baa_raw.get("date"),
            "value": baa_raw.get("value"),
            "chg_20d_pp": baa_raw.get("change"),
            "state": baa_raw.get("state"),
        } if baa_raw else None
        vix_ratio = (snapshot.get("vol_stress") or {}).get("ratio")
        baa_feed = (fred_feeds or {}).get("BAA10Y")
        baa_series = getattr(baa_feed, "series", None) or _load_fred_cache("BAA10Y", cache_dir)
        ccc_series = _load_fred_cache("BAMLH0A3HYC", cache_dir)
        return build_semiconductor_payload(
            bars_by_sym,
            macro_state=macro_state,
            ccc_info=ccc_info,
            b_info=b_info,
            baa_info=baa_info,
            vix_ratio=vix_ratio,
            baa_series=baa_series,
            ccc_series=ccc_series,
            nfci_val=nfci_val,
            smh_opens=smh_opens,
            smh_ohlcv=[smh_ohlcv[d] for d in sorted(smh_ohlcv) if d <= cutoff],
            now=now,
        )
    except (HTTPException, OSError, ValueError, KeyError, TypeError):
        if previous:
            return {**previous, "error": True}
        return None
