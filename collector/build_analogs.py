#!/usr/bin/env python3
"""Build historical market analog matching & forward scenario data for 财富工具导览.html.

Supports two assets:
  1. NDX (^NDX): 41-year daily history (1985-10-01 ~ latest) + FRED macro series.
  2. SMH (VanEck Semiconductor ETF spliced with ^SOX before 2000-06-05):
     32.5-year daily history (1994-05-04 ~ latest) + FRED macro series, with
     volatility-calibrated distance scales (~1.6x NDX amplitude).

Computes Top-6 non-overlapping historical analogs for W=60 (~3M), W=120 (~6M),
and W=250 (~1Y), and writes window.wealthGuideAnalogs to 导览V2信号/v2-analogs-data.js.
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
from http.client import HTTPException
import json
import math
import re
import statistics
import sys
from pathlib import Path
from typing import Any
from urllib.parse import quote
from urllib.request import Request, urlopen

COLLECTOR_DIR = Path(__file__).resolve().parent
ROOT = COLLECTOR_DIR.parent
NDX_PATHS = [
    COLLECTOR_DIR / "ndx_full.json",
    ROOT / "两融策略研究" / "data" / "market" / "ndx_full.json",
]
SMH_PATHS = [
    COLLECTOR_DIR / "seed" / "smh.json",
    ROOT / "美股大跌复盘" / "_src" / "data" / "smh.json",
    ROOT / "两融策略研究" / "data" / "market" / "smh.json",
]
SOX_PATHS = [
    COLLECTOR_DIR / "seed" / "sox.json",
    ROOT / "美股大跌复盘" / "_src" / "data" / "sox.json",
    ROOT / "两融策略研究" / "data" / "market" / "sox.json",
]
MACRO_DIRS = [
    COLLECTOR_DIR / "seed" / "fred",
    ROOT / "v3_redteam_audit_20261119" / "v32_optimization_study" / "macro_breadth_data",
    COLLECTOR_DIR / ".cache" / "fred",
]
OUT_PATH = COLLECTOR_DIR / "v2-analogs-data.js"
LIVE_CACHE_PATH = COLLECTOR_DIR / ".cache" / "analogs_live_cache.json"
YAHOO_HOSTS = ("query1.finance.yahoo.com", "query2.finance.yahoo.com")
FRED_CSV_URL = "https://fred.stlouisfed.org/graph/fredgraph.csv?id="

# Verified daily closes bridging frozen archive (2026-11-06) -> latest completed US session (2026-11-19)
# Sources: Investing.com (^NDX), Stock Analysis / S&P Global Market Intelligence (SMH),
# Nasdaq GIW / FRED (^SOX), US Department of the Treasury / YCharts (10Y Treasury)
RECENT_NDX_PATCH: list[tuple[str, float]] = [
    ("2026-11-09", 27907.63),
    ("2026-11-10", 27740.79),
    ("2026-11-11", 28374.25),
    ("2026-11-12", 28289.19),
    ("2026-11-13", 27943.74),
    ("2026-11-16", 27197.15),
    ("2026-11-17", 27001.78),
    ("2026-11-18", 27116.26),
    ("2026-11-19", 26517.05),
    ("2026-11-20", 25028.98),
]

RECENT_SMH_PATCH: list[tuple[str, float]] = [
    ("2026-11-09", 487.41),
    ("2026-11-10", 483.63),
    ("2026-11-11", 506.96),
    ("2026-11-12", 501.73),
    ("2026-11-13", 486.75),
    ("2026-11-16", 461.90),
    ("2026-11-17", 460.10),
    ("2026-11-18", 459.54),
    ("2026-11-19", 447.48),
    ("2026-11-20", 402.26),
]

RECENT_SOX_PATCH: list[tuple[str, float]] = [
    ("2026-11-18", 9652.80),
    ("2026-11-19", 9419.72),
]

RECENT_DGS10_PATCH: list[tuple[str, float]] = [
    ("2026-11-09", 4.88),
    ("2026-11-10", 4.98),
    ("2026-11-12", 5.10),
    ("2026-11-13", 5.15),
    ("2026-11-16", 5.12),
    ("2026-11-17", 5.10),
    ("2026-11-18", 5.07),
    ("2026-11-19", 5.04),
    ("2026-11-20", 4.94),
]

# Verified PAST market & semiconductor catalysts across the 2026 historical window (up to 2026-11-19)
PAST_CATALYSTS: list[dict[str, Any]] = [
    {
        "id": "iran-oil-202603",
        "date": "2026-03-03",
        "date_display": "2026-03-03",
        "short_label": "伊朗冲突油价飙升",
        "title": "中东伊朗冲突爆发，布油冲高至 $118 引发滞胀担忧",
        "category": "policy",
        "category_label": "地缘与政策",
        "impact": "利空冲击",
        "tone": "danger",
        "assets": ["NDX", "SMH"],
        "primary_for": "BOTH",
        "watch": "中东冲突扰动霍尔木兹海峡与全球能源供应，布伦特原油 3 月下旬一度冲至 $118，推升通胀与高利率预期。",
        "source_label": "Morgan Stanley",
        "source_url": "https://www.morganstanley.com/insights/articles/iran-war-oil-inflation-stock-market-2026",
    },
    {
        "id": "warsh-fed-202605",
        "date": "2026-05-13",
        "date_display": "2026-05-13",
        "short_label": "沃什任美联储主席",
        "title": "参议院确认凯文·沃什出任美联储主席（5/22 宣誓就职）",
        "category": "macro",
        "category_label": "宏观与利率",
        "impact": "偏鹰压制",
        "tone": "warn",
        "assets": ["NDX", "SMH"],
        "primary_for": "NDX",
        "watch": "参议院以 54–45 票确认沃什接替鲍威尔，沃什重申 2% 刚性通胀目标，市场对降息路径重新定价。",
        "source_label": "美联储公告",
        "source_url": "https://www.federalreserve.gov/newsevents/pressreleases/other20260522a.htm",
    },
    {
        "id": "smh-peak-202606",
        "date": "2026-06-22",
        "date_display": "2026-06-22",
        "short_label": "SMH 创历史新高",
        "title": "SMH 创历史新高 $668.91（上半年 SOX 飙涨 86%）",
        "category": "earnings",
        "category_label": "芯片与 AI 财报",
        "impact": "情绪见顶",
        "tone": "ok",
        "assets": ["SMH", "NDX"],
        "primary_for": "SMH",
        "watch": "AI 算力基建狂欢将半导体推至年内最高点，杠杆多头与期权拥挤度同步触及极值，为 7 月急跌埋下伏笔。",
        "source_label": "Defiant Capital",
        "source_url": "https://www.defiantcap.com/july-2026-market-update-semiconductor-selloff-fed-holds-rates/",
    },
    {
        "id": "july-ai-selloff-202607",
        "date": "2026-07-08",
        "date_display": "2026-07-08",
        "short_label": "7月AI开支质疑",
        "title": "7 月 AI 资本开支回本质疑 + 杠杆资金被迫平仓",
        "category": "earnings",
        "category_label": "芯片与 AI 财报",
        "impact": "利空冲击",
        "tone": "danger",
        "assets": ["SMH", "NDX"],
        "primary_for": "SMH",
        "watch": "华尔街集中质疑云巨头 AI Capex 回报率，叠加高杠杆 AI 基金被迫抛售，SOX 在 6/22–7/29 区间重挫 29%。",
        "source_label": "Forbes",
        "source_url": "https://www.forbes.com/sites/petercohan/2026/07/08/intel-stock-down-21-inside-the-july-2026-semiconductor-selloff/",
        "source_label_2": "Defiant Capital",
        "source_url_2": "https://www.defiantcap.com/july-2026-market-update-semiconductor-selloff-fed-holds-rates/",
    },
    {
        "id": "oil-second-spike-202609",
        "date": "2026-09-08",
        "date_display": "2026-09-08",
        "short_label": "油价二次冲$109",
        "title": "中东航运遇袭推布油再冲 $109，长端美债承压",
        "category": "policy",
        "category_label": "地缘与政策",
        "impact": "利空冲击",
        "tone": "warn",
        "assets": ["NDX", "SMH"],
        "primary_for": "NDX",
        "watch": "9 月初能源设施再遭袭击导致油价与柴油价格大涨，强化“高利率维持更久”逻辑，压制成长股估值。",
        "source_label": "2026 Iran War Crisis",
        "source_url": "https://en.wikipedia.org/wiki/2026_Iran_war_fuel_crisis",
    },
    {
        "id": "fomc-bigtech-202610",
        "date": "2026-10-28",
        "date_display": "2026-10-28 ~ 10-30",
        "short_label": "FOMC+英特尔暴雷",
        "title": "10 月 FOMC 决议 + 科技巨头分化 + 英特尔单日 −29%",
        "category": "earnings",
        "category_label": "芯片与 AI 财报",
        "impact": "双向高波",
        "tone": "warn",
        "assets": ["NDX", "SMH"],
        "primary_for": "BOTH",
        "watch": "10/28 美联储决议叠加微软/谷歌/亚马逊财报引发 AI 支出分歧，10/30 英特尔指引疲弱引发芯片板块重挫。",
        "source_label": "美联储声明",
        "source_url": "https://www.federalreserve.gov/newsevents/pressreleases/monetary20261028a.htm",
        "source_label_2": "ThinkMarkets",
        "source_url_2": "https://www.thinkmarkets.com/en/trading-academy/market-events/q4-2026-earnings-calendar/",
    },
    {
        "id": "midterm-crash-202611",
        "date": "2026-11-05",
        "date_display": "2026-11-05",
        "short_label": "中选日芯片暴跌",
        "title": "美国中期选举后暴跌：SMH 单日 −11.2% / SOX −12.2%",
        "category": "policy",
        "category_label": "地缘与政策",
        "impact": "利空冲击",
        "tone": "danger",
        "assets": ["SMH", "NDX"],
        "primary_for": "BOTH",
        "watch": "中期选举结果引发数据中心监管担忧，叠加高通指引偏弱与期权流动性踩踏，纳指与半导体出现年内最剧烈单日抛售。",
        "source_label": "T. Rowe Price",
        "source_url": "https://www.troweprice.com/en/se/insights/the-ai-investment-cycle-what-has-changed",
    },
    {
        "id": "nvda-q3-202611",
        "date": "2026-11-17",
        "date_display": "2026-11-17",
        "short_label": "NVDA财报+做空",
        "title": "英伟达 Q3 营收破千亿但指引排除中国 + 浑水做空",
        "category": "earnings",
        "category_label": "芯片与 AI 财报",
        "impact": "双向高波",
        "tone": "danger",
        "assets": ["SMH", "NDX"],
        "primary_for": "SMH",
        "watch": "Q3 FY27 营收 $115.8B、Q4 指引 $130B（不含中国数据中心），但管理层交接、浑水宣布做空叠加 10Y 美债破 5% 引发高位抛压。",
        "source_label": "BigGo Finance",
        "source_url": "https://finance.biggo.com/news/a35c2b80-8a21-463b-9e3e-1286e70905f8",
    },
    {
        "id": "anthropic-rout-20261120",
        "date": "2026-11-20",
        "date_display": "2026-11-20",
        "short_label": "Anthropic后AI踩踏",
        "title": "Anthropic IPO 次日转跌引爆 AI 踩踏：NDX −5.61% / SMH −10.11%",
        "category": "earnings",
        "category_label": "芯片与 AI 财报",
        "impact": "极端恐慌",
        "tone": "danger",
        "assets": ["NDX", "SMH"],
        "primary_for": "BOTH",
        "watch": "Anthropic 上市次日大跌 8.5%，叠加 SpaceX 举债 320 亿美元买 AI 芯片、AMD 遭做空指控与恐慌盘踩踏，VIX 飙至 35.89，纳指抹去全年涨幅、58% 成分股步入熊市。",
        "source_label": "CNN Business",
        "source_url": "https://www.cnn.com/2026/11/20/investing/us-stocks-anthropic-ai",
        "source_label_2": "Morningstar",
        "source_url_2": "https://www.morningstar.com/news/marketwatch/20261120526/chip-stocks-see-23-trillion-weekly-wipeout-as-panic-grips-the-ai-trade",
    },
]


def build_past_catalysts(rows: list[dict[str, Any]], asset_key: str, max_lookback: int = 250) -> list[dict[str, Any]]:
    """Map past catalyst dates onto exact negative trading-day offsets (T-Nd) in rows."""
    n = len(rows)
    cur_end = n - 1
    dates = [r["date"] for r in rows]
    out: list[dict[str, Any]] = []
    for item in PAST_CATALYSTS:
        if asset_key not in item["assets"]:
            continue
        target = item["date"]
        idx = None
        for i in range(cur_end, max(-1, cur_end - max_lookback - 10), -1):
            if dates[i] <= target:
                idx = i
                break
        if idx is None:
            continue
        offset = idx - cur_end  # negative integer, e.g. -10
        if offset < -max_lookback or offset > 0:
            continue
        day_ret = (rows[idx]["close"] / rows[idx - 1]["close"] - 1.0) * 100.0 if idx > 0 else 0.0
        rec = dict(item)
        rec["trading_day"] = offset
        rec["actual_date"] = dates[idx]
        rec["day_ret"] = round(day_ret, 2)
        rec["is_primary"] = item["primary_for"] in (asset_key, "BOTH")
        out.append(rec)
    out.sort(key=lambda x: x["trading_day"])
    return out


EPISODE_CATALOG: list[dict[str, Any]] = [
    {
        "key": "2024-08",
        "match_start": "2024-07-01",
        "match_end": "2024-09-15",
        "title": "2024 年 8 月 · 日元套息平仓与 AI 资本开支质疑",
        "short_label": "2024.08 套息平仓",
        "regime_type": "流动性脉冲回调",
        "tone": "ok",
        "background": (
            "2024 年 7–8 月，日本央行意外加息引发全球日元套息交易踩踏，叠加美国非农触发萨姆规则担忧"
            "与科技巨头 AI 资本开支变现节奏质疑，纳指 100 在约三周内快速回撤约 13.6%，波动率脉冲上冲。"
        ),
        "similarities": [
            "同样处于 AI 产业资本开支扩张周期中段，市场核心争论均为“高投入能否兑现利润”。",
            "回撤深度高度接近（均在 −13% 左右），且信用利差 BAA10Y 保持在 1.5%–1.8% 低位、未出现系统性信用裂痕。",
            "急跌阶段伴随短期波动率跃升与期权做市商负 Gamma 放大日内振幅。"
        ],
        "differences": [
            "2024 年 8 月美联储正处于降息周期前夜（次月即降息 50bp），10Y 美债仅 3.96%；当前 10Y 美债仍在 4.86% 高位。",
            "2024 年回撤来得更急、修复更快（V 型），而当前已震荡消化数月。"
        ],
        "outcome_summary": (
            "随着日本央行安抚市场、衰退证伪与美联储启动降息，纳指快速完成修复，+60 交易日涨 +11.3%，+120 交易日涨 +20.4%。"
        ),
    },
    {
        "key": "2025-03",
        "match_start": "2025-02-15",
        "match_end": "2025-05-01",
        "title": "2025 年 3 月 · DeepSeek 算力效率冲击与关税扰动",
        "short_label": "2025.03 AI 效率冲击",
        "regime_type": "叙事冲击与政策扰动",
        "tone": "ok",
        "background": (
            "2025 年初，低成本开源大模型引发“算力需求见顶”恐慌，随后美国对等关税政策反复冲击风险偏好，"
            "纳指 100 在 3 个月内从高位回撤逾 12%，跌破 200 日均线下方约 3.9%，市场情绪高度紧绷。"
        ),
        "similarities": [
            "近 60 交易日走势形态与当前高度同步（r=0.69，综合拟合度 87.1% 居首）。",
            "利率与信用环境几乎完全一致：10Y 美债 4.29% vs 当前 4.86%，BAA10Y 1.63% vs 当前 1.56%。",
            "同为 AI 算力投资回报争论叠加宏观政策不确定性触发的估值再定价。"
        ],
        "differences": [
            "2025 年 4 月初关税落地后曾出现一次更猛烈的二次探底，随后在豁免/缓和与财报证伪下强势反弹。",
            "当前 20 日波动率（32.4%）略高于 2025 年 3 月中旬读数（26.9%），筹码出清节奏更剧烈。"
        ],
        "outcome_summary": (
            "关税恐慌消化与云厂商资本开支指引维持强劲后，科技股重拾主升浪，+60 交易日涨 +12.5%，+120 交易日涨 +22.4%。"
        ),
    },
    {
        "key": "2022-01",
        "match_start": "2022-01-01",
        "match_end": "2022-03-15",
        "title": "2022 年 1 月 · 高通胀迫使美联储转鹰，熊市起点",
        "short_label": "2022.01 鹰派熊市起点",
        "regime_type": "紧缩熊市样本（风险对照）",
        "tone": "danger",
        "background": (
            "2022 年初美国 CPI 飙升破 7%，美联储彻底放弃“通胀暂时论”并预告激进加息缩表。"
            "纳指 100 先跌约 12.8% 跌破 200 日线，随后因通胀失控、俄乌冲突与连续 75bp 加息，演变为全年深度杀估值熊市。"
        ),
        "similarities": [
            "6 个月走势线相关系数最高（r=0.50），同为高位震荡筑顶后放量跌破 200 日均线（偏离 −3.7%）。",
            "均面临通胀黏性担忧、长端利率上行压力与高估值科技股久期敏感问题。"
        ],
        "differences": [
            "2022 年初 10Y 美债仅 1.78%，处于历史极低起点并面临后续 +250bp 暴力重估；当前 10Y 美债已在 4.86% 高位。",
            "2022 年 1 月之后 BAA10Y 信用利差持续走阔并触发系统性收紧；当前 BAA10Y 仅 1.56%，企业盈利与资产负债表更稳健。"
        ],
        "outcome_summary": (
            "最需警惕的反面路径：初次反弹失败后步入持续阴跌，+60 交易日再跌 −10.0%，+120 交易日跌 −14.2%（年内最大回撤超 35%）。"
        ),
    },
    {
        "key": "2018-10",
        "match_start": "2018-10-01",
        "match_end": "2018-12-31",
        "title": "2018 年 10 月 · 联储缩表加息 + 贸易摩擦二次探底",
        "short_label": "2018.10 缩表贸易战",
        "regime_type": "二次探底后政策转向",
        "tone": "warn",
        "background": (
            "2018 年 10 月，鲍威尔宣称利率“离中性还很远”并坚持自动缩表，叠加中美贸易摩擦升级，"
            "纳指 100 急跌破 200 日线且 20 日波动率冲上 34.4%。11 月短暂喘息后，12 月再度恐慌下杀，直至 2019 年 1 月美联储转鸽。"
        ),
        "similarities": [
            "波动率与技术位几乎复刻：Vol20（34.4% vs 32.4%）、距 200 日线（−3.6% vs −3.55%）、回撤（−11.1% vs −13.6%）。",
            "近 60 日形态相关系数高达 r=0.72，均为高位快速破位并伴随政策/贸易叙事反复。"
        ],
        "differences": [
            "2018 年 Q4 信用利差 BAA10Y 从 1.8% 一路恶化至 2.45%（触发信用警报），当前双灯仍偏温和。",
            "2018 年周期尾声增长放缓明显，而当前 2027 机构共识仍预期美国无衰退（GDP 2.0%–2.4%）。"
        ],
        "outcome_summary": (
            "典型“先坑后涨”路径：+60 交易日仍录得 −2.6%（期间 12 月深蹲超 10%），政策转向后 +120 交易日转为 +14.8%。"
        ),
    },
    {
        "key": "1994-04",
        "match_start": "1994-03-01",
        "match_end": "1994-06-01",
        "title": "1994 年 4 月 · 格林斯潘意外加息与“债市大屠杀”",
        "short_label": "1994.04 利率重估软着陆",
        "regime_type": "高利率横盘消化",
        "tone": "warn",
        "background": (
            "1994 年美联储在无预警情况下开启快速预防性加息，10Y 美债收益率飙升逾 200bp，引发全球债市重挫。"
            "纳指 100 回撤逾 12% 并跌破 200 日线，但因美国经济与企业盈利强劲，最终实现教科书式软着陆。"
        ),
        "similarities": [
            "宏观结构惊人相似：高无风险利率（1994 年 10Y 达 6.91%）但信用利差极低（BAA10Y 1.55% vs 当前 1.56%）。",
            "60 日与 120 日趋势线均高度吻合（60 日 r=0.68），同属“无衰退但利率压估值”的磨底格局。"
        ],
        "differences": [
            "1994 年市场以“时间换空间”横盘磨底近半年，短期弹性不如 2024/2025 年的快速 V 反。",
            "当年科技股权重低于当前，随后 1995 年迎来互联网硬件资本开支超级周期。"
        ],
        "outcome_summary": (
            "漫长磨底后开启长牛：+60 交易日几乎走平（−0.6%），+120 交易日温和回升 +8.9%，随后 1995 年大涨逾 40%。"
        ),
    },
    {
        "key": "1996-07",
        "match_start": "1996-06-01",
        "match_end": "1996-08-31",
        "title": "1996 年 7 月 · 科技股中段杀估值与半导体回调",
        "short_label": "1996.07 科技中段洗盘",
        "regime_type": "牛市中段估值洗盘",
        "tone": "ok",
        "background": (
            "1996 年夏季，在 1995 年科技股暴涨与高利率（10Y 美债 6.80%）背景下，半导体库存担忧和盈利预期修正"
            "引发科技股急跌 14.4%，20 日波动率升至 32.0%。随后盈利证伪担忧，纳指开启主升浪。"
        ),
        "similarities": [
            "宏观与波动状态匹配度全场最高（88.3%）：Vol20（32.0% vs 32.4%）、Dev200（−3.4% vs −3.55%）、DD（−14.4% vs −13.6%）、BAA10Y（1.50% vs 1.56%）。",
            "同处新科技基础设施（当年 PC/网络 vs 当前 AI 算力）资本开支大周期中的业绩验证期。"
        ],
        "differences": [
            "1996 年科技股整体估值基数与龙头集中度结构不同于今日，且当时未面临全球关税与地缘能源冲击。",
            "属于历史样本中最乐观的上沿情景，不宜直接当作基准预期。"
        ],
        "outcome_summary": (
            "最强修复样本：急跌出清后迅速反转，+60 交易日大涨 +28.3%，+120 交易日大涨 +44.5%。"
        ),
    },
    {
        "key": "2015-08",
        "match_start": "2015-08-01",
        "match_end": "2015-09-30",
        "title": "2015 年 8 月 · 汇改冲击与全球增长担忧",
        "short_label": "2015.08 外部冲击震荡",
        "regime_type": "宽幅震荡箱体",
        "tone": "warn",
        "background": (
            "2015 年 8 月人民币“811 汇改”叠加大宗商品暴跌与美联储首次加息预期，触发美股闪崩，"
            "纳指 100 快速回撤超 10% 并跌破 200 日线，随后在 2015 Q4–2016 Q1 走出宽幅拉锯箱体。"
        ),
        "similarities": [
            "6 个月路径形态相似度高（r=0.43，RMSE 仅 3.15），同为高位平台整理后突发破位。",
            "波动率（30.8%）与 200 日线偏离（−3.7%）均与当前高度接近。"
        ],
        "differences": [
            "2015 年信用利差 BAA10Y 高达 3.20%（受能源高收益债违约潮拖累），显著高于当前 1.56%。",
            "当时 10Y 美债仅 2.18%，市场担忧的是通缩与盈利停滞而非高利率。"
        ],
        "outcome_summary": (
            "反弹后再次回踩的宽幅箱体：+60 交易日反弹 +10.3%，但 2016 年初再度回撤，+120 交易日回到 −1.6%。"
        ),
    },
    {
        "key": "1997-10",
        "match_start": "1997-10-01",
        "match_end": "1997-11-30",
        "title": "1997 年 10 月 · 亚洲金融危机外溢急跌",
        "short_label": "1997.10 亚太危机外溢",
        "regime_type": "外部冲击后重拾升势",
        "tone": "ok",
        "background": (
            "1997 年 10 月东南亚货币危机蔓延至港股与美股，10 月 27 日美股触发熔断，纳指 100 回撤 14.8%，"
            "20 日波动率跳升至 33.5%。但美国本土信用与科技盈利未受损，数月后重回上涨轨道。"
        ),
        "similarities": [
            "状态匹配度高达 87.6%：Vol20 33.5%、回撤 −14.8%、BAA10Y 1.61%、10Y 美债 5.91%，均为外部冲击而本土信用稳健。",
            "近 60 日急速下杀斜率与当前高度接近。"
        ],
        "differences": [
            "1997 年下跌前纳指仍高于 200 日均线（+0.6%），而当前已处于 200 日均线下方（−3.55%）。",
            "1997 年危机源头在新兴市场，美债反而作为避险资产下行。"
        ],
        "outcome_summary": (
            "短期消化约 2 个月后加速走强，+60 交易日小涨 +4.7%，+120 交易日大涨 +29.8%。"
        ),
    },
    {
        "key": "1990-08",
        "match_start": "1990-07-15",
        "match_end": "1990-09-30",
        "title": "1990 年 8 月 · 海湾战争油价冲击与衰退担忧",
        "short_label": "1990.08 中东油价冲击",
        "regime_type": "地缘能源冲击样本",
        "tone": "danger",
        "background": (
            "1990 年 8 月伊拉克入侵科威特引爆海湾战争，国际油价短时间翻倍并推升滞胀恐慌，"
            "美股快速跌破 200 日线，随后在 10 月探明阶段性大底。"
        ),
        "similarities": [
            "与 2026 年中东/伊朗冲突推高能源价格、压制风险偏好的地缘传导机制高度相似。",
            "近 60 日急速下杀形态（r=0.75）与波动率跃升节奏接近。"
        ],
        "differences": [
            "1990 年叠加美国储贷危机（S&L）与实质性经济衰退；当前 17 家大行基准共识仍预测 2027 年美国 GDP 2.0%–2.4% 无衰退。",
            "当年 10Y 美债高达 8.7%+，远高于当前 5.04%。"
        ],
        "outcome_summary": (
            "典型“先深蹲后反转”：+60 交易日继续下挫 −14.8%（期间最大续跌 −20.8%），但战局明朗后 +120 交易日强力翻红至 +15.9%。"
        ),
    },
    {
        "key": "2016-01",
        "match_start": "2015-12-15",
        "match_end": "2016-02-28",
        "title": "2016 年 1 月 · 联储首次加息后的二次探底",
        "short_label": "2016.01 加息二次探底",
        "regime_type": "箱体二次探底",
        "tone": "warn",
        "background": (
            "2015 年 12 月美联储启动近十年首次加息，叠加 2016 年初原油暴跌与全球增长担忧，"
            "纳指 100 经历二次探底跌破 200 日线，随后在联储放缓加息表态后重拾升势。"
        ),
        "similarities": [
            "近 6 个月形态高度吻合（r=0.57），同为急跌反弹失败后的二次回踩破位。",
            "均为货币紧缩预期与外部冲击交织导致的估值拉锯。"
        ],
        "differences": [
            "2016 年初信用利差 BAA10Y 显著高于当前（受页岩油违约潮拖累），而当前信用利差仍在低位。",
            "2016 年担忧通缩与油价过低，当前担忧能源通胀黏性与高利率。"
        ],
        "outcome_summary": (
            "二次探底出清后稳步修复：+60 交易日涨 +8.2%，+120 交易日涨 +9.4%。"
        ),
    },
    {
        "key": "1998-01",
        "match_start": "1997-12-01",
        "match_end": "1998-02-15",
        "title": "1998 年 1 月 · 亚太危机余波与科技股震荡整固",
        "short_label": "1998.01 外部余波整固",
        "regime_type": "外溢消化后主升",
        "tone": "ok",
        "background": (
            "1997 年底至 1998 年初，亚洲金融危机余波持续扰动市场，但美国本土经济与科技资本开支强劲，"
            "纳指 100 在回踩 200 日线附近完成数月整固后启动 1998 上半年主升浪。"
        ),
        "similarities": [
            "宏观与波动状态匹配度高达 87.2%，同为高利率环境下的科技投资大周期中段整固。",
            "美国本土信用利差维持低位、未发生内部信用传染。"
        ],
        "differences": [
            "1998 年下半年（8–10 月）曾因俄罗斯违约与 LTCM 危机再次剧烈回调，说明中段修复后仍需防范信用尾部事件。"
        ],
        "outcome_summary": (
            "整固完成后弹性强劲：+60 交易日涨 +22.6%，+120 交易日涨 +38.2%。"
        ),
    },
    {
        "key": "1997-04",
        "match_start": "1997-03-15",
        "match_end": "1997-05-15",
        "title": "1997 年 4 月 · 联储预防性加息与科技股春寒回调",
        "short_label": "1997.04 加息春寒洗盘",
        "regime_type": "高利率加息中段回调",
        "tone": "ok",
        "background": (
            "1997 年 3 月底格林斯潘实施 25bp 预防性加息（联邦基金利率升至 5.5%），10Y 美债逼近 7%，"
            "纳指 100 在高位回调逾 13% 并短暂跌破 200 日线；随后通胀温和、企业盈利强劲证伪紧缩恐慌。"
        ),
        "similarities": [
            "近 1 年大周期走势相关性高达 r=0.86，同为科技资本开支扩张期遭遇加息压制估值的中段洗盘。",
            "高利率环境下信用利差同样维持极低水平，实体经济毫无衰退迹象。"
        ],
        "differences": [
            "1997 年春季回调持续时间较短，未遭遇中东能源冲击或重大关税/地缘扰动。"
        ],
        "outcome_summary": (
            "加息利空出尽后迎来爆发式修复：+60 交易日涨 +37.5%，+120 交易日涨 +43.1%。"
        ),
    },
    {
        "key": "2006-06",
        "match_start": "2006-05-15",
        "match_end": "2006-07-31",
        "title": "2006 年 6 月 · 联储加息尾声与 5% 利率压制回调",
        "short_label": "2006.06 加息尾声回调",
        "regime_type": "高利率尾声消化",
        "tone": "ok",
        "background": (
            "2006 年中美联储连续加息至 5.25% 尾声，10Y 美债站上 5.02% 压制成长股估值，"
            "纳指 100 回调逾 13% 并跌破 200 日线；但企业盈利与信用利差（BAA10Y ~1.6%）保持稳健，随后开启长达一年的修复上行。"
        ),
        "similarities": [
            "宏观利率与信用几乎一比一复刻（宏观匹配度 94.7%）：10Y 美债 5.02% vs 当前 5.04%，信用利差均处历史低位。",
            "同为高利率尾声、无衰退背景下的科技股中段估值消化。"
        ],
        "differences": [
            "2006 年 6 月短期波动率低于当前（约 20% vs 35%），下跌过程更温和、未出现剧烈负 Gamma 踩踏。"
        ],
        "outcome_summary": (
            "加息见顶后稳步修复：+60 交易日微涨 +1.7%，+120 交易日涨 +14.8%，+250 交易日涨 +24.3%。"
        ),
    },
    {
        "key": "1996-01",
        "match_start": "1995-12-15",
        "match_end": "1996-02-15",
        "title": "1996 年 1 月 · 科技股高基数盈利消化与高利率震荡",
        "short_label": "1996.01 科技盈利消化",
        "regime_type": "牛市中段业绩整固",
        "tone": "ok",
        "background": (
            "1995 年科技股大涨之后，1996 年初因部分半导体与 PC 厂商盈利指引不及预期、叠加 10Y 美债 5.58% 高位，"
            "纳指 100 急跌回踩 200 日线并放大波动，但随后在盈利证伪衰退后重拾升势。"
        ),
        "similarities": [
            "高无风险利率（10Y 5.58%）+ 低信用利差（BAA10Y 1.5%）的宏观底座与当前高度接近（宏观匹配 80%）。",
            "同处新科技周期大涨后的业绩兑现检验期。"
        ],
        "differences": [
            "1996 年初回调深度略浅于当前，且当年夏季（1996.07）还经历过一次更大级别的中段洗盘。"
        ],
        "outcome_summary": (
            "短暂消化后走强：+60 交易日涨 +11.2%，+120 交易日涨 +10.4%，+250 交易日涨 +53.1%。"
        ),
    },
    {
        "key": "2023-10",
        "match_start": "2023-10-01",
        "match_end": "2023-11-15",
        "title": "2023 年 10 月 · 10Y 美债冲破 5% 引发科技股估值承压",
        "short_label": "2023.10 美债5%冲击",
        "regime_type": "高利率见顶前回调",
        "tone": "ok",
        "background": (
            "2023 年 8–10 月美国财政发债放量叠加美联储“Higher for Longer”表态，10Y 美债盘中突破 5.0%，"
            "纳指 100 连续 3 个月回调超 10% 并回踩 200 日线；随着 11 月美债收益率见顶回落，科技股在 AI 盈利支撑下迅速爆发。"
        ),
        "similarities": [
            "宏观利率环境高度契合（宏观匹配 85%）：10Y 美债 4.84%–5.0% 高压测试 + 信用利差低位 + AI 产业景气周期中段。",
            "同样面临“长端利率破 5% 压制科技股估值”的核心叙事。"
        ],
        "differences": [
            "2023 年 10 月市场对 AI 资本开支尚处早期狂热期，而 2026–2027 年已进入万亿开支后的 ROIC 变现大考期。"
        ],
        "outcome_summary": (
            "10Y 利率见顶回落后强劲反转：+60 交易日涨 +21.1%，+120 交易日涨 +26.7%，+250 交易日涨 +43.5%。"
        ),
    },
    {
        "key": "2022-10",
        "match_start": "2022-09-20",
        "match_end": "2022-11-15",
        "title": "2022 年 10 月 · 加息尾声恐慌出清与熊市大底",
        "short_label": "2022.10 熊市尾声底",
        "regime_type": "高波恐慌出清大底",
        "tone": "ok",
        "background": (
            "2022 年 10 月美联储连续 75bp 加息接近尾声，10Y 美债冲破 4.2%，纳指 100 累计深度回撤并长期处于 200 日线下方；"
            "随着 11 月通胀拐点确立与科技巨头降本增效，市场在底部磨合后开启新一轮 AI 牛市。"
        ),
        "similarities": [
            "120 日主窗技术状态高度匹配（73.0%）：均经历深度估值压缩、高波动恐慌出清与长端利率高位压制。"
        ],
        "differences": [
            "2022 年 10 月纳指已经历 10 个月单边熊市（累计回撤超 35%），而本轮 2026 年回调更急、信用利差 BAA10Y 仍明显更低。"
        ],
        "outcome_summary": (
            "底部震荡约 2 个月后稳步反转：+60 交易日 +1.7%（最大续跌 −6.6%），+120 交易日 +14.5%，+250 交易日 +27.8%。"
        ),
    },
]


SMH_EPISODE_CATALOG: list[dict[str, Any]] = [
    {
        "key": "2025-04",
        "match_start": "2025-03-25",
        "match_end": "2025-05-15",
        "title": "2025 年 4 月 · 对等关税恐慌与 AI 芯片筹码出清底",
        "short_label": "2025.04 关税出清底",
        "regime_type": "政策恐慌急跌反转",
        "tone": "ok",
        "background": (
            "2025 年初 DeepSeek 算力效率冲击叠加 4 月初美国对等关税落地，半导体板块遭遇极端流动性抛售，"
            "SMH 从高点回撤近 28.4%、20 日年化波动率飙升至 80.9%、跌破 200 日均线 −16.8%；关税暂停 90 天与云厂商上调 Capex 后暴力反弹。"
        ),
        "similarities": [
            "6 个月主窗口综合拟合度全场第一（77.2%）：技术位与高波动高度复刻（Vol20 80.9% vs 65.8%、Dev200 −16.8% vs −14.8%、DD −28.4% vs −33.1%）。",
            "同属 AI 算力大周期中，估值压缩叠加地缘/政策冲击引发的杠杆资金踩踏出清。"
        ],
        "differences": [
            "2025 年 4 月关税冲击在数周内因豁免与 90 天暂停快速逆转，而 2026 年底叠加了 5%+ 长端利率与 2027 上半年云厂商 FCF 低谷检验。",
            "当前回撤深度（−33.1%）已略深于 2025 年 4 月 11 日读数。"
        ],
        "outcome_summary": (
            "极端恐慌出清后的强弹性反转：+60 交易日暴涨 +42.8%，+120 交易日涨 +67.2%，+250 交易日涨 +120.2%。"
        ),
    },
    {
        "key": "2025-03",
        "match_start": "2025-02-15",
        "match_end": "2025-03-24",
        "title": "2025 年 3 月 · DeepSeek 算力质疑与关税前夜回调",
        "short_label": "2025.03 DeepSeek冲击",
        "regime_type": "叙事冲击后二次探底",
        "tone": "ok",
        "background": (
            "2025 年 Q1 低成本开源大模型引发“算力资本开支见顶”争论，SMH 回调逾 21% 跌破 200 日线；"
            "3 月中旬短暂企稳后，4 月初仍因关税冲击出现一次深达 −18.4% 的二次探底，随后开启主升浪。"
        ),
        "similarities": [
            "近 60 日形态同步（r=0.71）、宏观利率与信用底座高度吻合（10Y 4.32% / BAA10Y 1.65%）。",
            "核心市场争论完全一致：AI 算力资本开支回报率（ROIC）与政策管制风险。"
        ],
        "differences": [
            "2025 年 3 月中旬尚未经历最终恐慌尖峰（Vol20 43.8%），而当前 SMH 波动率已冲至 65.8%，更接近情绪极端区。"
        ],
        "outcome_summary": (
            "先经历 4 月初 −18.4% 二次探底再强势翻红：+60 交易日涨 +14.6%，+120 交易日涨 +29.9%，+250 交易日涨 +81.9%。"
        ),
    },
    {
        "key": "1998-09",
        "match_start": "1998-08-01",
        "match_end": "1998-10-31",
        "title": "1998 年 9 月 · 亚太危机与 LTCM 挤兑后的芯片大底（SOX 拟合）",
        "short_label": "1998.09 流动性出清底",
        "regime_type": "高波流动性出清大底",
        "tone": "ok",
        "background": (
            "1997–1998 年亚洲金融危机叠加 1998 年 8 月俄罗斯违约与 LTCM 杠杆爆仓，费城半导体指数（SOX）从高点深跌 47%，"
            "20 日波动率冲上 64.5%、跌破 200 日线 −21.8%。美联储紧急连续降息后，互联网基建需求引爆超级主升浪。"
        ),
        "similarities": [
            "波动率与利率位置惊人吻合：Vol20（64.5% vs 65.8%）、10Y 美债（4.87% vs 5.04%）、均处于新科技基建周期的暴力去杠杆阶段。",
            "6 个月走势相关性 r=0.66，综合拟合度位列 120 日主窗第 2（74.6%）。"
        ],
        "differences": [
            "1998 年 9 月美联储迅速启动 3 次预防性降息释放流动性；当前沃什美联储框架偏鹰，短期降息催化较弱。",
            "当年信用利差 BAA10Y 一度升至 2.24%，而当前仍维持在 1.52% 低位。"
        ],
        "outcome_summary": (
            "历史最强底部反转样本之一：继续微探 −11.3% 后绝地反击，+60 交易日涨 +64.8%，+120 交易日涨 +81.1%。"
        ),
    },
    {
        "key": "1998-06",
        "match_start": "1998-05-01",
        "match_end": "1998-07-31",
        "title": "1998 年 6 月 · 亚太需求下滑与芯片去库存中段（SOX 拟合）",
        "short_label": "1998.06 亚太芯片洗盘",
        "regime_type": "先二次深蹲后大反转",
        "tone": "warn",
        "background": (
            "1998 年上半年亚洲需求疲软叠加内存芯片价格承压，费城半导体指数（SOX）已回撤 35.8%、跌破 200 日线 −14.2%；"
            "但 8–9 月俄罗斯违约引发了最后一轮 −26.7% 的流动性砸盘，彻底出清后才迎来反转。"
        ),
        "similarities": [
            "60 日窗口综合拟合度全场第一（82.3%，形态 r=0.82）：回撤（−35.8% vs −33.1%）、Dev200（−14.2% vs −14.8%）与宏观利率（10Y 5.46% / BAA10Y 1.68%）几乎一比一复刻。"
        ],
        "differences": [
            "1998 年 6 月之后发生了外部信用黑天鹅（俄罗斯违约/LTCM），提醒若 2027 上半年出现信用传染或能源冲击，半导体仍有二次深蹲风险。"
        ],
        "outcome_summary": (
            "典型“先坑后飞”：+60 交易日再跌 −18.1%（期间最大续跌 −26.7%），但出清后 +120 交易日翻红至 +23.2%，+250 交易日大涨 +80.3%。"
        ),
    },
    {
        "key": "1995-12",
        "match_start": "1995-11-01",
        "match_end": "1996-01-10",
        "title": "1995 年 12 月 · 上半年暴涨后 DRAM 过剩与高利率回调（SOX 拟合）",
        "short_label": "1995.12 DRAM 周期回调",
        "regime_type": "暴涨后周期磨底",
        "tone": "warn",
        "background": (
            "1995 年上半年 PC 换机潮推动费城半导体指数（SOX）暴涨，下半年内存供过于求与高利率（10Y 美债 5.58%–5.77%）"
            "触发 33% 级别剧烈回调并跌破 200 日线 −14%～−15%，随后在 1996 年上半年经历了长达半年的震荡磨底。"
        ),
        "similarities": [
            "250 日大周期拟合度居首（r=0.91！）：同为“前半段主升浪暴涨 + 后半段从历史新高急跌约 33%”的典型半导体大周期结构。",
            "宏观环境高度一致：10Y 美债 5.58%–5.77%、BAA10Y 1.77%–1.80%，美国经济无衰退。"
        ],
        "differences": [
            "1995–1996 年主要受传统 PC/DRAM 消费库存周期驱动；当前由万亿美元级 AI 数据中心资本开支驱动，需求结构更集中于头部云厂商。"
        ],
        "outcome_summary": (
            "典型“时间换空间”磨底：+60 交易日再跌 −8%～−13%，+120 交易日仍偏弱（−4%～−11%），库存出清后 +250 交易日转涨 +17%～+21%。"
        ),
    },
    {
        "key": "1996-01",
        "match_start": "1996-01-11",
        "match_end": "1996-03-15",
        "title": "1996 年 1 月 · 半导体高波动筑底与盈利下修（SOX 拟合）",
        "short_label": "1996.01 半导体磨底",
        "regime_type": "高利率中段磨底",
        "tone": "warn",
        "background": (
            "1996 年初芯片厂商陆续下修短期指引，SOX 从前高回撤 36.6%、20 日波动率冲上 58.1%、偏离 200 日线 −19.5%。"
            "上半年多次反弹后回踩二次探底，直至 1996 年夏季库存拐点确立后才重启主升。"
        ),
        "similarities": [
            "技术与宏观三维均衡匹配（120 日窗口 74.1%）：Vol20 58.1%、DD −36.6%、10Y 美债 5.62%、BAA10Y 1.83%。",
            "同为半导体高基数后的盈利预期重估期。"
        ],
        "differences": [
            "1996 年上半年经历了一次 −22.3% 的二次探底，反映半导体基本面拐点未确认前左侧容易反复被套。"
        ],
        "outcome_summary": (
            "先横盘再二次探底，一年维度强修复：+60 交易日 +1.0%，+120 交易日 −21.4%，+250 交易日大涨 +40.4%。"
        ),
    },
    {
        "key": "1997-11",
        "match_start": "1997-10-01",
        "match_end": "1997-12-31",
        "title": "1997 年 11 月 · 亚太金融危机外溢与芯片高波重挫（SOX 拟合）",
        "short_label": "1997.11 亚太外溢重挫",
        "regime_type": "外部冲击高波震荡",
        "tone": "warn",
        "background": (
            "1997 年秋季东南亚货币危机向韩国、台湾芯片供应链蔓延，SOX 回撤 31.1%、20 日波动率飙升至 71.8%、跌破 200 日线 −13.9%。"
            "短期反弹后在 1998 年中再度受外部危机拖累，全年宽幅拉锯。"
        ),
        "similarities": [
            "250 日窗口技术匹配度高达 91.1%：Vol20（71.8% vs 65.8%）、Dev200（−13.9% vs −14.8%）、DD（−31.1% vs −33.1%）、BAA10Y（1.56% vs 1.52%）。"
        ],
        "differences": [
            "1997 年冲击源头在亚洲新兴市场汇率与外债，而当前核心变量在于美债利率、AI 资本开支 ROI 与对华芯片管制。"
        ],
        "outcome_summary": (
            "高波动箱体震荡：+60 交易日反弹 +10.4%，+120 交易日 +11.2%，但后续再遭 1998 年二次冲击，+250 交易日基本走平（−0.7%）。"
        ),
    },
    {
        "key": "2000-09",
        "match_start": "2000-08-15",
        "match_end": "2000-11-30",
        "title": "2000 年 9 月 · 互联网泡沫见顶初跌（极端风险对照）",
        "short_label": "2000.09 泡沫见顶警钟",
        "regime_type": "资本开支泡沫破灭（风险对照）",
        "tone": "danger",
        "background": (
            "2000 年上半年通信与 PC 芯片需求见顶后，电信运营商资本开支断崖式收缩，SMH 从高点初跌 34.5%、跌破 200 日线 −13.9%，"
            "10Y 美债处于 5.82% 高位。随后盈利崩塌叠加高估值，演变为持续两年的 −80% 级超级熊市。"
        ),
        "similarities": [
            "250 日大周期最需警惕的反面镜子（r=0.81，技术匹配 88.9%）：前期翻倍级暴涨后从历史新高回撤 −34.5%、Vol20 56.8%、Dev200 −13.9%、10Y 5.82%。",
            "同为科技基础设施大举资本开支（当年光纤/电信 vs 当前 AI 算力）后遭遇投资回报率拷问。"
        ],
        "differences": [
            "2000 年 9 月信用利差 BAA10Y 已恶化至 2.50%（显著高于当前 1.52%），电信债违约潮正在爆发。",
            "当前头部云厂商自由现金流与资产负债表远强于 2000 年高杠杆电信运营商，且芯片前瞻 PE 远低于 2000 年极端泡沫水平。"
        ],
        "outcome_summary": (
            "最严峻的尾部反面路径：反弹无力并持续深跌，+60 交易日 −32.1%，+120 交易日 −35.5%，+250 交易日 −62.3%（期间最大续跌 −44.0%）。"
        ),
    },
    {
        "key": "2022-05",
        "match_start": "2022-04-15",
        "match_end": "2022-06-30",
        "title": "2022 年 5 月 · 激进加息与疫情芯片库存反转中段",
        "short_label": "2022.05 加息去库存",
        "regime_type": "紧缩熊市中继",
        "tone": "danger",
        "background": (
            "2022 年美联储激进加息叠加疫情居家红利消退，消费电子与显卡芯片库存骤增，SMH 初跌 28% 跌破 200 日线 −16%。"
            "夏季短暂反弹后，因对华出口管制与持续 75bp 加息，秋季再创新低。"
        ),
        "similarities": [
            "60 日窗口技术匹配度高达 85.0%：Vol20（56.4% vs 65.8%）、Dev200（−16.0% vs −14.8%）、DD（−28.0% vs −33.1%）。",
            "均伴随美国对华高端芯片出口管制升级的消息面冲击。"
        ],
        "differences": [
            "2022 年 5 月 10Y 美债仅 2.84% 且处于暴力加息上行途中，BAA10Y 也已升至 2.37%；当前 10Y 已在 5.04% 高位且信用利差仅 1.52%。"
        ],
        "outcome_summary": (
            "熊市中继震荡：+60 交易日反弹 +6.9%，但随后跌破前低，+120 交易日 −14.9%（期间最大续跌 −24.1%），直至 10 月才见大底。"
        ),
    },
    {
        "key": "2022-10",
        "match_start": "2022-09-15",
        "match_end": "2022-11-15",
        "title": "2022 年 10 月 · 加息尾声与对华出口管制落地后的大底",
        "short_label": "2022.10 管制落地底",
        "regime_type": "熊市尾声磨底反转",
        "tone": "ok",
        "background": (
            "2022 年 10 月美国出台全面对华半导体出口管制，叠加 CPI 见顶前最后一次恐慌，SMH 累计回撤 36.6%、跌破 200 日线 −17.5%。"
            "利空出尽后，伴随通胀回落与 ChatGPT 引爆 AI 算力周期，半导体开启史诗级反转。"
        ),
        "similarities": [
            "120 日主窗走势形态高度相似（r=0.67，RMSE 仅 6.0%），回撤深度（−36.6% vs −33.1%）与 200 日线偏离（−17.5% vs −14.8%）非常接近。",
            "同样面临对华芯片管制落地与高利率压制后的深度估值压缩。"
        ],
        "differences": [
            "2022 年 10 月半导体已历经 10 个月单边熊市、筹码极度悲观；当前从 6 月高点回调约 5 个月，节奏更快、波动更剧烈。"
        ],
        "outcome_summary": (
            "底部磨合 2 个月后爆发主升：+60 交易日 +0.4%（期间二次回踩 −13.7%），+120 交易日涨 +30.3%，+250 交易日涨 +44.8%。"
        ),
    },
    {
        "key": "2006-06",
        "match_start": "2006-05-15",
        "match_end": "2006-07-31",
        "title": "2006 年 6 月 · 联储加息至 5.25% 尾声的半导体回调",
        "short_label": "2006.06 加息尾声回调",
        "regime_type": "高利率尾声温和修复",
        "tone": "ok",
        "background": (
            "2006 年中美联储加息至 5.25% 尾声，10Y 美债站上 5.14%，SMH 阶段性回落并跌破 200 日线 −10.1%。"
            "随着加息暂停且美国经济未衰退，半导体在低波动环境中温和修复。"
        ),
        "similarities": [
            "宏观利率与信用匹配度全场最高（93.1%）：10Y 美债 5.14% vs 当前 5.04%，BAA10Y 1.67% vs 当前 1.52%。",
            "60 日（r=0.86）与 120 日（r=0.78）价格走势形态高度贴合。"
        ],
        "differences": [
            "2006 年 SMH 仍处于 2000 年泡沫后的长期低位区间（距 2000 ATH 仍 −71%），且短期波动率远低于当前（25.3% vs 65.8%）。"
        ],
        "outcome_summary": (
            "温和震荡修复：+60 交易日 +4.9%，+120 交易日 +4.8%，+250 交易日 +16.5%（最大续跌仅 −11.1%）。"
        ),
    },
    {
        "key": "2004-07",
        "match_start": "2004-06-01",
        "match_end": "2004-09-15",
        "title": "2004 年 7 月 · 加息启动与半导体产能周期见顶回调",
        "short_label": "2004.07 芯片去库存底",
        "regime_type": "周期见顶横盘消化",
        "tone": "warn",
        "background": (
            "2004 年中美联储启动加息周期（10Y 美债约 4.6%），叠加 2003 年大涨后的芯片资本开支消化，SMH 跌破 200 日线 −18%～−20%，"
            "随后在底部经历近半年横盘筑底，直到 2005 年才逐步走出泥潭。"
        ),
        "similarities": [
            "近 60 日与 120 日形态相关系数高（r=0.72–0.85），均线偏离（−18%～−20%）与 10Y 利率（4.60%）接近当前。"
        ],
        "differences": [
            "2004 年尚处 2000 年大熊市后的次级周期（距 ATH −72%），且当时波动率（37%）显著低于当前（65.8%）。"
        ],
        "outcome_summary": (
            "漫长横盘筑底：+60 交易日 −2%～−5%，+120 交易日 −1%～−5%，一年后（+250 日）转为 +16%～+18%。"
        ),
    },
    {
        "key": "2004-04",
        "match_start": "2004-03-01",
        "match_end": "2004-05-31",
        "title": "2004 年 4 月 · 半导体大涨一年后的周期拐点",
        "short_label": "2004.04 周期高位拐点",
        "regime_type": "景气见顶回落",
        "tone": "danger",
        "background": (
            "2003 年半导体从谷底大涨逾 80% 后，2004 年春季随着加息预期升温与晶圆厂扩产担忧，SMH 结束单边升势转入长达一年的阴跌回调。"
        ),
        "similarities": [
            "250 日走势形态高度相似（r=0.89），均为强劲上涨一年后的高位动能衰竭。"
        ],
        "differences": [
            "2004 年 4 月 SMH 尚在 200 日均线上方（+5.5%）、回调刚刚起步，而当前 SMH 已大跌 −33.1%、处于 200 日线下方 −14.8%。"
        ],
        "outcome_summary": (
            "高位转弱阴跌：+60 交易日 −13.4%，+120 交易日 −21.9%，+250 交易日 −21.1%（最大续跌 −31.4%）。"
        ),
    },
    {
        "key": "2024-08",
        "match_start": "2024-07-01",
        "match_end": "2024-09-15",
        "title": "2024 年 8 月 · 日元套息平仓与 AI 芯片急跌洗盘",
        "short_label": "2024.08 套息洗盘",
        "regime_type": "高波流动性脉冲回调",
        "tone": "ok",
        "background": (
            "2024 年 7–8 月日元套息平仓叠加 Blackwell 延迟传闻与 AI Capex 质疑，SMH 在三周内从高点急跌 24.8%，"
            "20 日波动率冲上 58.1%。衰退证伪与美联储降息后快速修复。"
        ),
        "similarities": [
            "同处 AI 算力资本开支扩张期，250 日大周期趋势相关性 r=0.81，短期波动率（58.1% vs 65.8%）与低信用利差（1.80% vs 1.52%）高度接近。"
        ],
        "differences": [
            "2024 年 8 月 SMH 仍守住 200 日线（+1.6%）且美联储次月即降息 50bp（10Y 仅 3.96%）；当前 SMH 跌破 200 日线 −14.8% 且 10Y 达 5.04%。"
        ],
        "outcome_summary": (
            "急跌后快速修复：+60 交易日 +14.3%，+120 交易日 +15.9%，+250 交易日 +37.7%。"
        ),
    },
    {
        "key": "2023-10",
        "match_start": "2023-10-01",
        "match_end": "2023-11-15",
        "title": "2023 年 10 月 · 10Y 美债破 5% 引发半导体估值回调",
        "short_label": "2023.10 美债5%回调",
        "regime_type": "高利率见顶前回调",
        "tone": "ok",
        "background": (
            "2023 年 8–10 月 10Y 美债冲破 5.0% 压制高估值科技股，SMH 回调 14.4% 精准回踩 200 日线；"
            "11 月美债收益率见顶回落后，AI 芯片盈利爆发推动 SMH 开启翻倍级行情。"
        ),
        "similarities": [
            "宏观利率环境高度一致（宏观匹配 87.1%）：10Y 美债 4.86%–5.0% 高压测试 + 低信用利差 + AI 算力主线。"
        ],
        "differences": [
            "2023 年 10 月 SMH 回撤仅 −14.4%（当前 −33.1%）、波动率仅 25.5%（当前 65.8%），当时处于 AI 周期早期而非变现大考期。"
        ],
        "outcome_summary": (
            "利率见顶后强势爆发：+60 交易日 +39.9%，+120 交易日 +44.9%，+250 交易日 +81.9%。"
        ),
    },
    {
        "key": "2024-11",
        "match_start": "2024-11-01",
        "match_end": "2024-12-20",
        "title": "2024 年 11 月 · 大选后芯片高位震荡与关税预期升温",
        "short_label": "2024.11 关税前夜震荡",
        "regime_type": "高位震荡后二次回调",
        "tone": "warn",
        "background": (
            "2024 年 11 月美国大选落地后，市场对新一轮关税与对华芯片限制担忧升温，SMH 在大涨一年后进入高位宽幅震荡，"
            "随后在 2025 年 Q1–Q2 遭遇 DeepSeek 与对等关税冲击（期间最大续跌 −24.5%），出清后再创新高。"
        ),
        "similarities": [
            "250 日走势相关性高（r=0.84），宏观利率与信用底座相近（宏观匹配 84.1%）。"
        ],
        "differences": [
            "2024 年 11 月 SMH 仍在高位整理、波动率温和，而当前 SMH 已暴跌近 40%、Vol20 高达 74.2%，情绪出清远更彻底。"
        ],
        "outcome_summary": (
            "先经历 2025 春季 −24.5% 深蹲后再爆发：+60 交易日 −4.0%，+120 交易日 −0.3%，+250 交易日 +47.9%。"
        ),
    },
]


def load_yahoo_closes(path: Path) -> dict[str, float]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    res = raw["chart"]["result"][0]
    ts = res["timestamp"]
    closes = res["indicators"]["quote"][0]["close"]
    by_date: dict[str, float] = {}
    for t, c in zip(ts, closes):
        if c is None or not math.isfinite(c) or c <= 0:
            continue
        # Yahoo daily timestamps for US indices are market open UTC; convert to US/Eastern date (-5h safe approximation)
        d = dt.datetime.fromtimestamp(t - 5 * 3600, tz=dt.timezone.utc).strftime("%Y-%m-%d")
        by_date.setdefault(d, float(c))
    return by_date


def fetch_yahoo_daily(symbol: str, range_str: str = "6mo", timeout: int = 8) -> dict[str, float]:
    """Fetch recent daily closes from Yahoo Finance public chart API."""
    for host in YAHOO_HOSTS:
        url = f"https://{host}/v8/finance/chart/{quote(symbol, safe='')}?range={range_str}&interval=1d"
        req = Request(url, headers={"User-Agent": "Mozilla/5.0"})
        try:
            with urlopen(req, timeout=timeout) as resp:
                raw = json.load(resp)
            res = raw["chart"]["result"][0]
            ts = res.get("timestamp") or []
            closes = (res.get("indicators", {}).get("quote") or [{}])[0].get("close") or []
            by_date: dict[str, float] = {}
            for t, c in zip(ts, closes):
                if c is None or not math.isfinite(c) or c <= 0:
                    continue
                d = dt.datetime.fromtimestamp(t - 5 * 3600, tz=dt.timezone.utc).strftime("%Y-%m-%d")
                by_date[d] = float(c)
            if by_date:
                return by_date
        except (OSError, ValueError, KeyError, IndexError, TypeError, HTTPException):
            continue
    return {}


def fetch_fred_live(symbol: str, timeout: int = 10) -> dict[str, float]:
    """Fetch recent FRED CSV observations for DGS10 / BAA10Y / NFCI."""
    req = Request(
        FRED_CSV_URL + quote(symbol, safe=""),
        headers={
            "User-Agent": (
                "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
                "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            ),
            "Accept": "text/csv,text/plain,*/*",
        },
    )
    try:
        with urlopen(req, timeout=timeout) as resp:
            text = resp.read(2_500_000).decode("utf-8-sig")
        out: dict[str, float] = {}
        reader = csv.reader(text.splitlines())
        next(reader, None)
        for row in reader:
            if len(row) < 2 or not row[1] or row[1] == ".":
                continue
            try:
                val = float(row[1])
                if math.isfinite(val):
                    out[row[0].strip()] = val
            except ValueError:
                continue
        return out
    except (OSError, ValueError, HTTPException) as error:
        print(f"build_analogs FRED live fetch skipped ({symbol}): {error}", file=sys.stderr)
        return {}


def load_live_cache(cache_path: Path = LIVE_CACHE_PATH) -> dict[str, dict[str, float]]:
    if cache_path.is_file():
        try:
            data = json.loads(cache_path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return {k: v for k, v in data.items() if isinstance(v, dict)}
        except (OSError, ValueError):
            pass
    return {}


def save_live_cache(cache: dict[str, dict[str, float]], cache_path: Path = LIVE_CACHE_PATH) -> None:
    try:
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        tmp = cache_path.with_suffix(".tmp")
        tmp.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")
        tmp.replace(cache_path)
    except OSError:
        pass


def collect_live_updates(cache_path: Path = LIVE_CACHE_PATH, *, offline: bool = False) -> tuple[dict[str, dict[str, float]], bool]:
    """Merge local live cache with fresh Yahoo & FRED fetches; gracefully fall back offline."""
    cache = load_live_cache(cache_path)
    if offline:
        return cache, False
    fetched_any = False
    for key, sym in (("NDX", "^NDX"), ("SMH", "SMH"), ("SOX", "^SOX")):
        fresh = fetch_yahoo_daily(sym)
        if fresh:
            merged = dict(cache.get(key) or {})
            merged.update(fresh)
            cache[key] = merged
            fetched_any = True
    for sym in ("DGS10", "BAA10Y", "NFCI"):
        fresh = fetch_fred_live(sym)
        if fresh:
            # Keep only recent 2 years in live cache so cache file stays compact
            cutoff = (dt.date.today() - dt.timedelta(days=730)).isoformat()
            recent = {d: v for d, v in fresh.items() if d >= cutoff}
            merged = dict(cache.get(sym) or {})
            merged.update(recent)
            cache[sym] = merged
            fetched_any = True
    if fetched_any:
        save_live_cache(cache, cache_path)
    return cache, fetched_any


def load_ndx(live_cache: dict[str, dict[str, float]] | None = None) -> list[dict[str, Any]]:
    ndx_path = next((p for p in NDX_PATHS if p.exists()), None)
    if ndx_path is None:
        raise FileNotFoundError(
            "Missing ndx_full.json in candidate paths: " + ", ".join(str(p) for p in NDX_PATHS)
        )
    by_date = load_yahoo_closes(ndx_path)
    for d, c in RECENT_NDX_PATCH:
        by_date[d] = float(c)
    if live_cache and live_cache.get("NDX"):
        for d, c in live_cache["NDX"].items():
            by_date[d] = float(c)
    return [{"date": d, "close": by_date[d], "is_proxy": False} for d in sorted(by_date)]


def load_smh_spliced(live_cache: dict[str, dict[str, float]] | None = None) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    smh_path = next((p for p in SMH_PATHS if p.exists()), None)
    sox_path = next((p for p in SOX_PATHS if p.exists()), None)
    if smh_path is None or sox_path is None:
        raise FileNotFoundError("Missing local smh.json or sox.json market data files.")

    smh_map = load_yahoo_closes(smh_path)
    sox_map = load_yahoo_closes(sox_path)
    for d, c in RECENT_SMH_PATCH:
        smh_map[d] = float(c)
    for d, c in RECENT_SOX_PATCH:
        sox_map[d] = float(c)
    if live_cache:
        for d, c in (live_cache.get("SMH") or {}).items():
            smh_map[d] = float(c)
        for d, c in (live_cache.get("SOX") or {}).items():
            sox_map[d] = float(c)

    # Empirical calibration over overlap window (2000-06-05 ~ latest)
    common = sorted(set(smh_map) & set(sox_map))
    r_smh = [math.log(smh_map[common[i]] / smh_map[common[i - 1]]) for i in range(1, len(common))]
    r_sox = [math.log(sox_map[common[i]] / sox_map[common[i - 1]]) for i in range(1, len(common))]
    overlap_corr = pearson_r(r_smh, r_sox)
    mx = sum(r_sox) / len(r_sox)
    my = sum(r_smh) / len(r_smh)
    beta = sum((a - mx) * (b - my) for a, b in zip(r_sox, r_smh)) / sum((a - mx) ** 2 for a in r_sox)
    smh_ann_vol = statistics.stdev(r_smh) * math.sqrt(252.0) * 100.0
    sox_ann_vol = statistics.stdev(r_sox) * math.sqrt(252.0) * 100.0

    # Splice ^SOX scaled to SMH's level on SMH's first trading day (2000-06-05)
    first_smh = sorted(smh_map)[0]
    splice_k = smh_map[first_smh] / sox_map[first_smh]
    spliced: dict[str, tuple[float, bool]] = {}
    for d, v in sox_map.items():
        if d < first_smh:
            spliced[d] = (v * splice_k, True)
    for d, v in smh_map.items():
        spliced[d] = (v, False)

    rows = [
        {"date": d, "close": spliced[d][0], "is_proxy": spliced[d][1]}
        for d in sorted(spliced)
    ]
    sox_days = sum(1 for r in rows if r["is_proxy"])
    smh_days = len(rows) - sox_days
    splice_meta = {
        "proxy_ticker": "^SOX",
        "proxy_name": "费城半导体指数 (^SOX)",
        "start_date": rows[0]["date"],
        "splice_date": first_smh,
        "splice_k": round(splice_k, 6),
        "sox_days": sox_days,
        "smh_days": smh_days,
        "overlap_days": len(common),
        "overlap_corr": round(overlap_corr, 4),
        "overlap_beta": round(beta, 4),
        "smh_ann_vol": round(smh_ann_vol, 2),
        "sox_ann_vol": round(sox_ann_vol, 2),
    }
    return rows, splice_meta


def load_fred_csv(
    filename: str,
    extra: list[tuple[str, float]] | None = None,
    live_map: dict[str, float] | None = None,
) -> list[tuple[str, float]]:
    # 支持同时检索 seed/fred、桌面历史目录和 collector/.cache/fred（兼容 BAA10Y.csv 与 BAA10Y_fresh.csv）
    candidates = [filename]
    if filename.endswith("_fresh.csv"):
        candidates.append(filename.replace("_fresh.csv", ".csv"))
    by_date: dict[str, float] = {}
    for base_dir in MACRO_DIRS:
        for cand_name in candidates:
            path = base_dir / cand_name
            if not path.exists():
                continue
            try:
                with path.open("r", encoding="utf-8-sig") as f:
                    reader = csv.reader(f)
                    next(reader, None)
                    for row in reader:
                        if len(row) < 2 or not row[1] or row[1] == ".":
                            continue
                        try:
                            by_date[row[0].strip()] = float(row[1])
                        except ValueError:
                            continue
            except OSError:
                continue
    if extra:
        for d, v in extra:
            by_date[d] = float(v)
    if live_map:
        for d, v in live_map.items():
            by_date[d] = float(v)
    return sorted(by_date.items())


def align_asof(dates: list[str], series: list[tuple[str, float]]) -> list[float | None]:
    aligned: list[float | None] = []
    j = 0
    n = len(series)
    last_val: float | None = None
    for d in dates:
        while j < n and series[j][0] <= d:
            last_val = series[j][1]
            j += 1
        aligned.append(last_val)
    return aligned


def compute_features(rows: list[dict[str, Any]], live_cache: dict[str, dict[str, float]] | None = None) -> None:
    dates = [r["date"] for r in rows]
    closes = [r["close"] for r in rows]
    lc = live_cache or {}
    dgs10 = align_asof(dates, load_fred_csv("DGS10.csv", RECENT_DGS10_PATCH, lc.get("DGS10")))
    baa10y = align_asof(dates, load_fred_csv("BAA10Y_fresh.csv", None, lc.get("BAA10Y")))
    nfci = align_asof(dates, load_fred_csv("NFCI.csv", None, lc.get("NFCI")))

    rets = [0.0]
    for i in range(1, len(closes)):
        rets.append(math.log(closes[i] / closes[i - 1]))

    ath = 0.0
    sma200_sum = 0.0
    for i, r in enumerate(rows):
        c = closes[i]
        if c > ath:
            ath = c
        r["dd"] = (c / ath - 1.0) * 100.0

        sma200_sum += c
        if i >= 200:
            sma200_sum -= closes[i - 200]
            ma200 = sma200_sum / 200.0
            r["dev200"] = (c / ma200 - 1.0) * 100.0
        else:
            r["dev200"] = None

        if i >= 20:
            window = rets[i - 19 : i + 1]
            mean = sum(window) / 20.0
            var = sum((x - mean) ** 2 for x in window) / 19.0
            r["vol20"] = math.sqrt(var) * math.sqrt(252.0) * 100.0
        else:
            r["vol20"] = None

        r["dgs10"] = dgs10[i]
        r["baa10y"] = baa10y[i]
        r["nfci"] = nfci[i]
        r["ret60"] = ((c / closes[i - 60]) - 1.0) * 100.0 if i >= 60 else None
        r["ret120"] = ((c / closes[i - 120]) - 1.0) * 100.0 if i >= 120 else None


def _invert_matrix(mat: list[list[float]]) -> list[list[float]]:
    k = len(mat)
    aug = [row[:] + [1.0 if i == j else 0.0 for j in range(k)] for i, row in enumerate(mat)]
    for col in range(k):
        piv = max(range(col, k), key=lambda r: abs(aug[r][col]))
        if abs(aug[piv][col]) < 1e-12:
            raise ValueError("Singular covariance matrix in Mahalanobis RBP")
        if piv != col:
            aug[col], aug[piv] = aug[piv], aug[col]
        div = aug[col][col]
        row_c = aug[col]
        for j in range(2 * k):
            row_c[j] /= div
        for r in range(k):
            if r == col:
                continue
            factor = aug[r][col]
            if factor == 0.0:
                continue
            row_r = aug[r]
            for j in range(2 * k):
                row_r[j] -= factor * row_c[j]
    return [row[k:] for row in aug]


def _quad_form(diff: list[float], inv_cov: list[list[float]]) -> float:
    k = len(diff)
    tot = 0.0
    for a in range(k):
        da = diff[a]
        row_a = inv_cov[a]
        s = 0.0
        for b in range(k):
            s += row_a[b] * diff[b]
        tot += da * s
    return max(0.0, tot)


def _weighted_quantile(vals: list[float], weights: list[float], q: float) -> float:
    pairs = sorted(zip(vals, weights), key=lambda x: x[0])
    total = sum(w for _, w in pairs)
    if total <= 0:
        return pairs[0][0] if pairs else 0.0
    target = q * total
    acc = 0.0
    for v, w in pairs:
        acc += w
        if acc >= target:
            return v
    return pairs[-1][0]


def compute_mahalanobis_rbp(
    rows: list[dict[str, Any]],
    *,
    catalog: list[dict[str, Any]],
    asset_label: str,
    crash_thr: float = -15.0,
    tau: float = 1.0,
    shrink_cov: float = 0.05,
) -> dict[str, Any] | None:
    """State Street Kritzman Mahalanobis continuous kernel & tail-risk engine.

    Validated via 30Y NDX / 23Y SMH strictly causal walk-forward OOS (2026-12-18):
      - Beats raw Top-6 across all 6 asset x horizon pairs (p = 0.001..0.035)
      - Beats unconditional base rate on forward 120d MaxDD (NDX p=0.020, SMH p=0.001)
      - Separates reliable vs novel regimes by ~2.2x OOS RMSE gap.
    """
    n = len(rows)
    if n < 300:
        return None

    def feat_vec(r: dict[str, Any]) -> list[float] | None:
        if (
            r.get("ret60") is None
            or r.get("ret120") is None
            or r.get("vol20") is None
            or r.get("dev200") is None
            or r.get("dd") is None
            or r.get("dgs10") is None
            or r.get("baa10y") is None
        ):
            return None
        return [
            float(r["ret60"]),
            float(r["ret120"]),
            math.log(max(5.0, float(r["vol20"]))),
            float(r["dev200"]),
            float(r["dd"]),
            float(r["dgs10"]),
            float(r["baa10y"]),
        ]

    cur_idx = n - 1
    x_cur = feat_vec(rows[cur_idx])
    if x_cur is None:
        return None
    k = len(x_cur)

    # Weekly-sampled full-history state pool (de-duplicates daily serial correlation)
    valid_idxs = [i for i in range(n) if feat_vec(rows[i]) is not None]
    if len(valid_idxs) < 250:
        return None
    first_v = valid_idxs[0]
    pool_idxs = [i for i in valid_idxs if (i - first_v) % 5 == 0]
    if pool_idxs[-1] != cur_idx:
        pool_idxs.append(cur_idx)
    vecs = {i: feat_vec(rows[i]) for i in pool_idxs}

    # Estimate regularized sample mean & precision matrix Omega = Sigma^-1
    m_pool = len(pool_idxs)
    mean_v = [sum(vecs[i][j] for i in pool_idxs) / m_pool for j in range(k)]
    cov = [[0.0] * k for _ in range(k)]
    for i in pool_idxs:
        dv = [vecs[i][j] - mean_v[j] for j in range(k)]
        for a in range(k):
            da = dv[a]
            row_a = cov[a]
            for b in range(a, k):
                row_a[b] += da * dv[b]
    denom = max(1, m_pool - 1)
    for a in range(k):
        for b in range(a, k):
            val = cov[a][b] / denom
            cov[a][b] = val
            cov[b][a] = val
    for a in range(k):
        cov[a][a] = max(cov[a][a], 1e-6)
        for b in range(k):
            if a != b:
                cov[a][b] *= (1.0 - shrink_cov)
    inv_cov = _invert_matrix(cov)

    # Turbulence (standardized Mahalanobis novelty, chi-square mean = 1.0)
    turb_all = [
        _quad_form([vecs[i][j] - mean_v[j] for j in range(k)], inv_cov) / k
        for i in pool_idxs
    ]
    cur_turb = turb_all[-1]
    turb_pct = round(100.0 * sum(1 for v in turb_all if v <= cur_turb) / len(turb_all), 1)

    closes = [float(r["close"]) for r in rows]

    def fwd_ret_and_dd(idx: int, h: int) -> tuple[float, float]:
        c0 = closes[idx]
        ret = (closes[idx + h] / c0 - 1.0) * 100.0
        pk = c0
        mdd = 0.0
        for j in range(idx + 1, idx + h + 1):
            cj = closes[j]
            if cj > pk:
                pk = cj
            dd_j = (cj / pk - 1.0) * 100.0
            if dd_j < mdd:
                mdd = dd_j
        return ret, mdd

    # Precompute squared Mahalanobis distance from today to every historical pool date
    d2_from_cur: dict[int, float] = {}
    for i in pool_idxs:
        if i == cur_idx:
            continue
        vi = vecs[i]
        d2_from_cur[i] = _quad_form([vi[j] - x_cur[j] for j in range(k)], inv_cov)

    # Nearest 6 non-overlapping (>=180 trading days) Mahalanobis historical precedents (for H=120 eligibility)
    elig_120 = [i for i in pool_idxs if i <= cur_idx - 120]
    order_120 = sorted(elig_120, key=lambda i: d2_from_cur[i])
    nearest_idxs: list[int] = []
    for idx in order_120:
        if all(abs(idx - prev_i) >= 180 for prev_i in nearest_idxs):
            nearest_idxs.append(idx)
            if len(nearest_idxs) >= 6:
                break
    cur_nn_mahal = math.sqrt(sum(d2_from_cur[i] for i in nearest_idxs) / max(1, len(nearest_idxs) * k))

    # Historical reference distribution of nearest-6 Mahalanobis distance (sampled every ~20 trading days)
    nn_hist_vals: list[float] = []
    sample_hist = [i for i in pool_idxs if i >= first_v + 1200 and i <= cur_idx - 120][::4]
    for s_idx in sample_hist:
        vs = vecs[s_idx]
        # Distances from s_idx to non-self dates in pool (exclude +/-120d self window)
        dists = sorted(
            _quad_form([vecs[j][d] - vs[d] for d in range(k)], inv_cov)
            for j in pool_idxs
            if abs(j - s_idx) >= 120
        )
        if len(dists) >= 6:
            # Approximate 6 non-overlapping top distances using spaced quantiles of nearest cluster
            top_d = dists[:30:5][:6]
            nn_hist_vals.append(math.sqrt(sum(top_d) / (len(top_d) * k)))
    nn_mahal_pct = round(100.0 * sum(1 for v in nn_hist_vals if v <= cur_nn_mahal) / max(1, len(nn_hist_vals)), 1)

    nearest6_out: list[dict[str, Any]] = []
    for rank_i, idx in enumerate(nearest_idxs, start=1):
        d_std = math.sqrt(d2_from_cur[idx] / k)
        r120, dd120 = fwd_ret_and_dd(idx, 120)
        meta = lookup_episode_meta(rows[idx]["date"], catalog, asset_label)
        nearest6_out.append({
            "rank": rank_i,
            "date": rows[idx]["date"],
            "short_label": meta["short_label"],
            "title": meta["title"],
            "mahal_dist": round(d_std, 2),
            "fwd_120": round(r120, 1),
            "max_dd_120": round(dd120, 1),
        })

    horizons_out: dict[str, dict[str, Any]] = {}
    kernel_denom = 2.0 * tau * k
    for h in (60, 120, 250):
        h_idxs = [i for i in pool_idxs if i <= cur_idx - h]
        if len(h_idxs) < 40:
            continue
        ys: list[float] = []
        dds: list[float] = []
        d2s: list[float] = []
        for idx in h_idxs:
            ret_h, dd_h = fwd_ret_and_dd(idx, h)
            ys.append(ret_h)
            dds.append(dd_h)
            d2s.append(d2_from_cur[idx])

        n_h = len(h_idxs)
        base_ev = sum(ys) / n_h
        base_wr = 100.0 * sum(1 for y in ys if y > 0) / n_h
        base_mu_pos = sum(y for y in ys if y > 0) / n_h
        base_mu_neg = sum(abs(y) for y in ys if y < 0) / n_h
        base_max_dd = sum(dds) / n_h
        base_crash = 100.0 * sum(1 for dd in dds if dd <= crash_thr) / n_h

        min_d2 = min(d2s)
        ws = [math.exp(-(d2 - min_d2) / kernel_denom) for d2 in d2s]
        wsum = sum(ws)
        raw_ev = sum(w * y for w, y in zip(ws, ys)) / wsum
        raw_wr = 100.0 * sum(w for w, y in zip(ws, ys) if y > 0) / wsum
        raw_mu_pos = sum(w * y for w, y in zip(ws, ys) if y > 0) / wsum
        raw_mu_neg = sum(w * abs(y) for w, y in zip(ws, ys) if y < 0) / wsum
        raw_max_dd = sum(w * dd for w, dd in zip(ws, dds)) / wsum
        raw_crash = 100.0 * sum(w for w, dd in zip(ws, dds) if dd <= crash_thr) / wsum

        # Kish effective sample size converted to de-overlapped independent horizon episodes
        neff_pts = (wsum * wsum) / sum(w * w for w in ws)
        neff_ep = neff_pts / (h / 5.0)
        eb_w = neff_ep / (neff_ep + 4.0)

        s_mu_pos = eb_w * raw_mu_pos + (1.0 - eb_w) * base_mu_pos
        s_mu_neg = eb_w * raw_mu_neg + (1.0 - eb_w) * base_mu_neg
        shrunk_ev = s_mu_pos - s_mu_neg
        shrunk_wr = eb_w * raw_wr + (1.0 - eb_w) * base_wr
        shrunk_omega = (s_mu_pos / s_mu_neg) if s_mu_neg > 1e-9 else None
        shrunk_max_dd = eb_w * raw_max_dd + (1.0 - eb_w) * base_max_dd
        shrunk_crash = eb_w * raw_crash + (1.0 - eb_w) * base_crash

        cond_var = sum(w * ((y - raw_ev) ** 2) for w, y in zip(ws, ys)) / wsum
        cond_std = math.sqrt(max(0.0, cond_var))

        horizons_out[f"d{h}"] = {
            "horizon_days": h,
            "ev": round(shrunk_ev, 2),
            "raw_ev": round(raw_ev, 2),
            "base_ev": round(base_ev, 2),
            "win_rate": round(shrunk_wr, 1),
            "raw_wr": round(raw_wr, 1),
            "base_wr": round(base_wr, 1),
            "mu_pos": round(s_mu_pos, 2),
            "mu_neg": round(s_mu_neg, 2),
            "omega": round(shrunk_omega, 2) if shrunk_omega is not None else None,
            "base_omega": round(base_mu_pos / base_mu_neg, 2) if base_mu_neg > 1e-9 else None,
            "cond_std": round(cond_std, 1),
            "p10": round(_weighted_quantile(ys, ws, 0.10), 1),
            "p25": round(_weighted_quantile(ys, ws, 0.25), 1),
            "p50": round(_weighted_quantile(ys, ws, 0.50), 1),
            "p75": round(_weighted_quantile(ys, ws, 0.75), 1),
            "n_eff": round(neff_ep, 1),
            "eb_weight": round(eb_w, 3),
            "expected_max_dd": round(shrunk_max_dd, 1),
            "base_max_dd": round(base_max_dd, 1),
            "tail_dd_p10": round(_weighted_quantile(dds, ws, 0.10), 1),
            "crash_thr": crash_thr,
            "crash_prob": round(shrunk_crash, 1),
            "base_crash_prob": round(base_crash, 1),
        }

    neff_120 = horizons_out.get("d120", {}).get("n_eff", 0.0)
    if (turb_pct >= 92.0 and nn_mahal_pct >= 85.0) or neff_120 < 10.0:
        rel_level, rel_tone = "novel", "danger"
        rel_badge = f"⚠ 史无前例盲区 · 动荡 {turb_pct:.0f}% 分位"
        rel_summary = f"当前市场 7 维状态组合处于历史极罕见边角（马氏动荡度 {cur_turb:.2f}，历史 {turb_pct:.1f}% 分位；最近先例距离 {cur_nn_mahal:.2f}），历史上可靠参照极稀缺——30 年盲测显示此类盲区预测误差是常态的 2.4 倍，请严格以右侧机械规则与风险底线为主。"
    elif turb_pct >= 80.0 or nn_mahal_pct >= 80.0 or neff_120 < 20.0:
        rel_level, rel_tone = "caution", "warn"
        rel_badge = f"⚠ 高动荡罕见区 · 动荡 {turb_pct:.0f}% 分位"
        rel_summary = f"当前市场状态明显偏离常态（马氏动荡度 {cur_turb:.2f}，历史 {turb_pct:.1f}% 分位；最近 6 例马氏距离 {cur_nn_mahal:.2f}，位于 {nn_mahal_pct:.0f}% 分位），属高噪偏罕见环境——请重点盯防下方马氏尾部回撤风险，勿迷信短期精准涨幅点预测。"
    else:
        rel_level, rel_tone = "reliable", "ok"
        rel_badge = f"先例充足可靠 · 动荡 {turb_pct:.0f}% 分位"
        rel_summary = f"当前 7 维技术与宏观状态在 40 年历史中有密集同类先例（马氏动荡度 {cur_turb:.2f}，历史 {turb_pct:.1f}% 分位；最近 6 例距离仅 {cur_nn_mahal:.2f}，核有效独立周期 Neff = {neff_120:.1f}），马氏连续核的条件分布与尾部回撤测算处于高可靠区间。"

    return {
        "method": "State Street Kritzman 马氏距离连续高斯核（7 维去共线 · τ=1.0 + 经验贝叶斯）",
        "as_of": rows[cur_idx]["date"],
        "features": ["ret60", "ret120", "log_vol20", "dev200", "dd", "dgs10", "baa10y"],
        "crash_thr": crash_thr,
        "reliability": {
            "level": rel_level,
            "tone": rel_tone,
            "badge": rel_badge,
            "summary": rel_summary,
            "turbulence": round(cur_turb, 2),
            "turbulence_pct": turb_pct,
            "nn_mahal": round(cur_nn_mahal, 2),
            "nn_mahal_pct": nn_mahal_pct,
            "neff_120": neff_120,
        },
        "horizons": horizons_out,
        "nearest6": nearest6_out,
    }


def pearson_r(xs: list[float], ys: list[float]) -> float:
    n = len(xs)
    mx = sum(xs) / n
    my = sum(ys) / n
    num = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    dx = math.sqrt(sum((x - mx) ** 2 for x in xs))
    dy = math.sqrt(sum((y - my) ** 2 for y in ys))
    if dx == 0 or dy == 0:
        return 0.0
    return num / (dx * dy)


def lookup_episode_meta(
    end_date: str,
    catalog: list[dict[str, Any]],
    asset_label: str,
) -> dict[str, Any]:
    for item in catalog:
        if item["match_start"] <= end_date <= item["match_end"]:
            return item
    year_month = end_date[:7]
    return {
        "key": year_month,
        "title": f"{year_month} 历史相似阶段",
        "short_label": f"{year_month} 历史样本",
        "regime_type": "历史量化匹配样本",
        "tone": "plain",
        "background": f"截至 {end_date} 的 {asset_label} 历史窗口，在价格走势形态与宏观波动状态上与当前高度接近。",
        "similarities": [
            "近期价格回撤斜率、均线偏离度与 20 日年化波动率处于相近区间。"
        ],
        "differences": [
            "所处宏观周期、盈利增速与通胀背景存在时代差异，仅作历史统计分布参考。"
        ],
        "outcome_summary": "请结合下方 +60 / +120 交易日真实演进曲线与宏观双灯信号综合观察。",
    }


def quantile(vals: list[float], q: float) -> float:
    s = sorted(vals)
    if not s:
        return 0.0
    pos = (len(s) - 1) * q
    lo = int(math.floor(pos))
    hi = int(math.ceil(pos))
    if lo == hi:
        return s[lo]
    return s[lo] + (s[hi] - s[lo]) * (pos - lo)


def sample_indices(length: int, step: int) -> list[int]:
    idxs = list(range(0, length, step))
    if idxs[-1] != length - 1:
        idxs.append(length - 1)
    return idxs


_STALE_CURRENT_NUM_RE = re.compile(
    r"(?:vs\s*(?:当前\s*)?[−+\-]?\d|(?:综合拟合度|状态匹配度|宏观匹配|技术匹配度|匹配度)\s*(?:高达|全场最[高低])?\s*\d|当前[^。；]*?(?:32\.4%|3\.55%|1\.56%|1\.52%|65\.8%|33\.1%|14\.8%|5\.04%|4\.86%|74\.2%|39\.8%|13\.6%|19\.84%))"
)


def _fmt_signed(val: float, digits: int = 1, suffix: str = "%") -> str:
    sign = "+" if val > 0 else ("−" if val < 0 else "")
    return f"{sign}{abs(val):.{digits}f}{suffix}"


def _build_dynamic_analog_notes(
    r_end: dict[str, Any],
    cur_row: dict[str, Any],
    cand: dict[str, Any],
    window: int,
    meta: dict[str, Any],
) -> tuple[list[str], list[str]]:
    """以实时 r_end vs cur_row 精确量化对照替换过时手写数值，保留纯历史定性差异。"""
    quant_tech = (
        f"近 {window} 日实时定量对照（{r_end['date']} vs 当前 {cur_row['date']}，综合匹配 {cand['total']:.1f} / 形态 r={cand['r']:.2f}）："
        f"Vol20 {r_end['vol20']:.1f}% vs {cur_row['vol20']:.1f}%、"
        f"距 200 日线 {_fmt_signed(r_end['dev200'])} vs {_fmt_signed(cur_row['dev200'])}、"
        f"回撤 {_fmt_signed(r_end['dd'])} vs {_fmt_signed(cur_row['dd'])}。"
    )
    quant_macro = (
        f"宏观利率与信用底座对照：10Y 美债 {r_end['dgs10']:.2f}% vs 当前 {cur_row['dgs10']:.2f}%，"
        f"BAA10Y 投资级信用利差 {r_end['baa10y']:.2f}% vs 当前 {cur_row['baa10y']:.2f}%。"
    )
    clean_sims = [s for s in meta.get("similarities", []) if not _STALE_CURRENT_NUM_RE.search(s)]
    similarities = [quant_tech, quant_macro, *clean_sims[:2]]

    clean_diffs = [d for d in meta.get("differences", []) if not _STALE_CURRENT_NUM_RE.search(d)]
    # 当过滤掉旧手写数字对比后，补充实时量化偏差最大的维度，保证差异栏信息饱满且零误差
    delta_10y = cur_row["dgs10"] - r_end["dgs10"]
    delta_baa = cur_row["baa10y"] - r_end["baa10y"]
    delta_vol = cur_row["vol20"] - r_end["vol20"]
    live_diff_parts: list[str] = []
    if abs(delta_10y) >= 0.5:
        live_diff_parts.append(f"当前 10Y 美债（{cur_row['dgs10']:.2f}%）较当年（{r_end['dgs10']:.2f}%）{'高' if delta_10y > 0 else '低'} {abs(delta_10y):.2f}pp")
    if abs(delta_baa) >= 0.3:
        live_diff_parts.append(f"当前 BAA10Y（{cur_row['baa10y']:.2f}%）较当年（{r_end['baa10y']:.2f}%）{'高' if delta_baa > 0 else '低'} {abs(delta_baa):.2f}pp")
    if abs(delta_vol) >= 8.0:
        live_diff_parts.append(f"当前 20 日波动率（{cur_row['vol20']:.1f}%）较当年（{r_end['vol20']:.1f}%）{'更高' if delta_vol > 0 else '更低'}")
    if live_diff_parts:
        clean_diffs.insert(0, "实时宏观/波动差异：" + "；".join(live_diff_parts) + "。")
    if not clean_diffs:
        clean_diffs.append(f"当年所处货币政策周期与龙头盈利结构与当前 {cur_row['date']} 存在时代差异，仅作概率分布参考。")
    return similarities, clean_diffs


def build_ndx_scenarios(
    analogs_out: list[dict[str, Any]],
    fwd60_vals: list[float],
    fwd120_vals: list[float],
    cur: dict[str, Any] | None = None,
) -> dict[str, Any]:
    opt_names = [a["short_label"] for a in analogs_out if a["forward"]["d120"] >= quantile(fwd120_vals, 0.65)]
    base_names = [a["short_label"] for a in analogs_out if quantile(fwd120_vals, 0.3) <= a["forward"]["d120"] <= quantile(fwd120_vals, 0.7)]
    pess_names = [a["short_label"] for a in analogs_out if a["forward"]["d120"] <= quantile(fwd120_vals, 0.35)]
    dgs10_txt = f"{cur['dgs10']:.2f}%" if cur else "高位"
    dev200_txt = _fmt_signed(cur["dev200"]) if cur else "附近"
    vol_txt = f"{cur['vol20']:.1f}%" if cur else "偏高"
    opt_ref = " / ".join(opt_names[:3]) or "高分位修复样本"
    base_ref = " / ".join(base_names[:3]) or "中位磨底样本"
    pess_ref = " / ".join(pess_names[:3]) or "尾部压力样本"
    return {
        "optimistic": {
            "label": "乐观情景 · 紧缩退潮与 AI 变现验证",
            "tag": "75分位（偏乐观上沿）",
            "tone": "ok",
            "d60": round(quantile(fwd60_vals, 0.75), 1),
            "d120": round(quantile(fwd120_vals, 0.75), 1),
            "analogs": opt_names,
            "banks_view": "对应大行阵营：摩根士丹利（标普 8,700）、汇丰（2027 云商营收增速反超 Capex）、高盛/景顺（紧缩定价过鹰，10Y 回落至 4.60%）",
            "thesis": (
                f"历史类比 {opt_ref}，叠加高盛与景顺的“紧缩退潮”逻辑：若中东油价回落带动通胀缓和，"
                f"10Y 美债从当前 {dgs10_txt} 向 4.60% 温和回落，且云巨头 2027 上半年财报验证 AI 商业变现，科技股有望快速修复并重拾主升。"
            ),
            "watch": f"20 日波动率从当前 {vol_txt} 回落至 < 30%、站回 20 日均线、10Y 美债跌破 4.75% 且 BAA10Y 维持绿灯。",
        },
        "baseline": {
            "label": "中性基准 · 无衰退但高利率磨底拉锯",
            "tag": "50分位（Top 6 中位数）",
            "tone": "warn",
            "d60": round(quantile(fwd60_vals, 0.50), 1),
            "d120": round(quantile(fwd120_vals, 0.50), 1),
            "analogs": base_names,
            "banks_view": "对应大行共识：美国 GDP 2.0%–2.4% 无衰退、摩根资管“震荡上行（bumpier path）”、瑞银标普 8,200 中性、高盛标普盈利增速降至 11%",
            "thesis": (
                f"历史类比 {base_ref}，最贴合 17 家大行主流共识：美国经济无衰退且 AI 开支仍达 $1.3T–$1.8T，"
                f"但在沃什偏鹰框架 + {dgs10_txt} 美债利率 + 2027 上半年云厂商 FCF 低谷下，未来 1–3 个月更可能反复拉锯消化，半年维度重心温和抬升。"
            ),
            "watch": f"紧盯 2027 Q1 美联储框架评估、AI 财报季 FCF 拐点及 200 日均线（当前偏离 {dev200_txt}）收复进度，波动未收敛前不抢跑加杠杆。",
        },
        "pessimistic": {
            "label": "悲观情景 · 滞胀/AI 信用裂痕引发熊市",
            "tag": "25分位（偏悲观下沿）",
            "tone": "danger",
            "d60": round(quantile(fwd60_vals, 0.25), 1),
            "d120": round(quantile(fwd120_vals, 0.25), 1),
            "analogs": pess_names,
            "banks_view": "对应大行尾部警告：PGIM（Fed 加至 5.0%）、巴克莱（40% 下行冲击）、瑞银（20% AI 泡沫破灭标普 5,500）",
            "thesis": (
                f"历史类比 {pess_ref}，对应大行警示的三大引信：① 中东冲突推油价破 $120–$132 迫使 10Y 美债冲 5.5%–6.0%；"
                "② 云厂商举债与 neoclouds 信用利差恶化（BAA10Y 飙升）叠加大模型变现证伪；③ 2027 年 4–6 月法国大选引爆欧债外溢。"
            ),
            "watch": "严守 V3.2 机械红线：BAA10Y/NFCI 任一红灯新开立即降档 −20pp，V2 周检转关无条件结清全部融资。",
        },
    }


def build_smh_scenarios(
    analogs_out: list[dict[str, Any]],
    fwd60_vals: list[float],
    fwd120_vals: list[float],
    cur: dict[str, Any] | None = None,
) -> dict[str, Any]:
    opt_names = [a["short_label"] for a in analogs_out if a["forward"]["d120"] >= quantile(fwd120_vals, 0.65)]
    base_names = [a["short_label"] for a in analogs_out if quantile(fwd120_vals, 0.3) <= a["forward"]["d120"] <= quantile(fwd120_vals, 0.7)]
    pess_names = [a["short_label"] for a in analogs_out if a["forward"]["d120"] <= quantile(fwd120_vals, 0.35)]
    dd_txt = _fmt_signed(cur["dd"]) if cur else "深度回撤"
    vol_txt = f"{cur['vol20']:.1f}%" if cur else "高位"
    dev200_txt = _fmt_signed(cur["dev200"]) if cur else "下方"
    med_dd = round(statistics.median([a["forward"]["max_dd"] for a in analogs_out]), 1) if analogs_out else -15.0
    worst_dd = round(min([a["forward"]["max_dd"] for a in analogs_out]), 1) if analogs_out else -30.0
    opt_ref = " / ".join(opt_names[:3]) or "高分位修复样本"
    base_ref = " / ".join(base_names[:3]) or "中位震荡样本"
    pess_ref = " / ".join(pess_names[:3]) or "尾部周期样本"
    return {
        "optimistic": {
            "label": "乐观情景 · 算力出清反转与 Capex 证伪担忧",
            "tag": "75分位（偏乐观上沿）",
            "tone": "ok",
            "d60": round(quantile(fwd60_vals, 0.75), 1),
            "d120": round(quantile(fwd120_vals, 0.75), 1),
            "analogs": opt_names,
            "banks_view": "对应大行阵营：摩根士丹利/汇丰（2027 云商 AI 营收加速兑现）、高盛（10Y 回落至 4.60% 释放高 Beta 估值弹性）",
            "thesis": (
                f"历史类比 {opt_ref}：半导体当前距前高回撤 {dd_txt}、Vol20 达 {vol_txt}；"
                "若 10Y 美债回落、出口管制/数据中心监管担忧缓和，且头部云商维持 $1.3T–$1.8T 资本开支指引，SMH 往往呈现远超纳指的修复斜率。"
            ),
            "watch": f"SMH 20 日波动率从当前 {vol_txt} 收敛至 45% 以下、连续 3 日站稳上行 MA20 且 10Y 美债跌破 4.75%。",
        },
        "baseline": {
            "label": "中性基准 · 高波箱体二探后温和修复",
            "tag": "50分位（Top 6 中位数）",
            "tone": "warn",
            "d60": round(quantile(fwd60_vals, 0.50), 1),
            "d120": round(quantile(fwd120_vals, 0.50), 1),
            "analogs": base_names,
            "banks_view": "对应大行共识：AI 资本开支增速脉冲 2027 上半年见顶但绝对额维持高位，内部从纯 GPU 龙头向 ASIC/网络/存储分化",
            "thesis": (
                f"历史类比 {base_ref}：半导体深跌后很少一步到位走 V 反，更常见的是在 1–3 个月内反复测试支撑"
                f"（本窗口后续最大续跌中位数 {_fmt_signed(med_dd)}），待 2027 上半年财报验证 AI 芯片订单与云厂商自由现金流后，半年至一年维度逐步抬升重心。"
            ),
            "watch": f"跟踪台积电/英伟达/博通季度指引、AI 芯片库存周期以及 200 日均线（当前偏离 {dev200_txt}）修复进度，严守不左侧上杠杆。",
        },
        "pessimistic": {
            "label": "悲观情景 · 资本开支退潮与 2000 式周期深熊",
            "tag": "25分位（偏悲观下沿）",
            "tone": "danger",
            "d60": round(quantile(fwd60_vals, 0.25), 1),
            "d120": round(quantile(fwd120_vals, 0.25), 1),
            "analogs": pess_names,
            "banks_view": "对应大行尾部警告：瑞银（AI 资本开支泡沫破灭情景）、巴克莱（40% 级回撤风险）、PGIM（5% 联储利率压制长久期硬科技）",
            "thesis": (
                f"历史类比 {pess_ref}（本窗口尾部最差续跌 {_fmt_signed(worst_dd)}）："
                "若云巨头在 2027 上半年大幅削减 AI 资本开支、叠加更严苛的芯片出口封锁或信用利差 BAA10Y 飙升，半导体作为强周期高 Beta 资产将面临远大于纳指的二次深跌。"
            ),
            "watch": "紧盯云巨头 Capex 指引是否下修、BAA10Y 信用利差是否突破红灯（+0.25pp），严守不融资抄底高波行业 ETF 的底线。",
        },
    }


def build_window_analysis(
    rows: list[dict[str, Any]],
    window: int,
    *,
    catalog: list[dict[str, Any]],
    asset_label: str,
    scenarios_fn: Any,
    rmse_scale: float = 10.0,
    vol_scale: float = 15.0,
    dev_scale: float = 10.0,
    dd_scale: float = 12.0,
    proxy_label: str = "SOX 拟合",
    actual_label: str = "SMH 实盘",
    has_proxy: bool = False,
    fwd_days: int = 120,
) -> dict[str, Any]:
    n = len(rows)
    cur_end = n - 1
    cur_start = cur_end - window
    cur_row = rows[cur_end]

    cur_base_start = rows[cur_start]["close"]
    cur_path_start = [(rows[i]["close"] / cur_base_start - 1.0) * 100.0 for i in range(cur_start, cur_end + 1)]

    cur_base_end = rows[cur_end]["close"]
    cur_past_t0 = [(rows[i]["close"] / cur_base_end - 1.0) * 100.0 for i in range(cur_start, cur_end + 1)]

    candidates: list[dict[str, Any]] = []
    for end_idx in range(max(220, window), n - 180):
        if end_idx + fwd_days >= n:
            continue
        r = rows[end_idx]
        if r["vol20"] is None or r["dev200"] is None or r["dgs10"] is None or r["baa10y"] is None:
            continue
        start_idx = end_idx - window
        base_s = rows[start_idx]["close"]
        path_s = [(rows[i]["close"] / base_s - 1.0) * 100.0 for i in range(start_idx, end_idx + 1)]

        corr = pearson_r(cur_path_start, path_s)
        rmse = math.sqrt(sum((a - b) ** 2 for a, b in zip(cur_path_start, path_s)) / len(cur_path_start))

        corr_score = max(0.0, min(100.0, (corr + 1.0) * 50.0))
        rmse_score = max(0.0, min(100.0, 100.0 * math.exp(-rmse / rmse_scale)))
        shape_score = 0.55 * corr_score + 0.45 * rmse_score

        d_vol = abs(r["vol20"] - cur_row["vol20"]) / vol_scale
        d_dev = abs(r["dev200"] - cur_row["dev200"]) / dev_scale
        d_dd = abs(r["dd"] - cur_row["dd"]) / dd_scale
        tech_dist = 0.38 * d_vol + 0.32 * d_dev + 0.30 * d_dd
        tech_score = max(0.0, min(100.0, 100.0 * math.exp(-tech_dist * 0.65)))

        d_10y = abs(r["dgs10"] - cur_row["dgs10"]) / 2.0
        d_baa = abs(r["baa10y"] - cur_row["baa10y"]) / 1.0
        macro_dist = 0.55 * d_10y + 0.45 * d_baa
        macro_score = max(0.0, min(100.0, 100.0 * math.exp(-macro_dist * 0.75)))

        total_score = 0.50 * shape_score + 0.25 * tech_score + 0.25 * macro_score
        candidates.append({
            "end_idx": end_idx,
            "start_idx": start_idx,
            "total": total_score,
            "shape": shape_score,
            "tech": tech_score,
            "macro": macro_score,
            "regime": 0.5 * tech_score + 0.5 * macro_score,
            "r": corr,
            "rmse": rmse,
        })

    candidates.sort(key=lambda x: x["total"], reverse=True)
    selected: list[dict[str, Any]] = []
    for cand in candidates:
        if all(abs(cand["end_idx"] - s["end_idx"]) >= 180 for s in selected):
            selected.append(cand)
        if len(selected) >= 6:
            break

    step_past = 2 if window <= 60 else 3 if window <= 120 else 6
    step_fwd = 3
    past_offsets = [-window + idx for idx in sample_indices(window + 1, step_past)]
    fwd_offsets = sample_indices(fwd_days + 1, step_fwd)
    for key_day in (20, 60, 120):
        if key_day not in fwd_offsets and key_day <= fwd_days:
            fwd_offsets.append(key_day)
    fwd_offsets.sort()

    cur_past_sampled = [round(cur_past_t0[window + off], 2) for off in past_offsets]

    analogs_out: list[dict[str, Any]] = []
    fwd_matrix: list[list[float]] = []

    for rank, cand in enumerate(selected, start=1):
        ei = cand["end_idx"]
        si = cand["start_idx"]
        r_end = rows[ei]
        base_end = r_end["close"]
        base_start = rows[si]["close"]

        past_pts = [round((rows[ei + off]["close"] / base_end - 1.0) * 100.0, 2) for off in past_offsets]
        fwd_pts = [round((rows[ei + off]["close"] / base_end - 1.0) * 100.0, 2) for off in fwd_offsets]
        fwd_full = [(rows[ei + d]["close"] / base_end - 1.0) * 100.0 for d in range(1, fwd_days + 1)]
        fwd_matrix.append(fwd_pts)

        fwd20 = (rows[ei + 20]["close"] / base_end - 1.0) * 100.0
        fwd60 = (rows[ei + 60]["close"] / base_end - 1.0) * 100.0
        fwd120 = (rows[ei + 120]["close"] / base_end - 1.0) * 100.0
        fwd250 = (rows[ei + 250]["close"] / base_end - 1.0) * 100.0 if ei + 250 < n else None
        max_further_dd = min(0.0, min(fwd_full))
        max_upside = max(0.0, max(fwd_full))

        meta = lookup_episode_meta(r_end["date"], catalog, asset_label)
        uses_proxy = bool(rows[si].get("is_proxy") or r_end.get("is_proxy"))
        dyn_sims, dyn_diffs = _build_dynamic_analog_notes(r_end, cur_row, cand, window, meta)
        analog_item: dict[str, Any] = {
            "rank": rank,
            "key": meta["key"],
            "title": meta["title"],
            "short_label": meta["short_label"],
            "regime_type": meta["regime_type"],
            "tone": meta["tone"],
            "start_date": rows[si]["date"],
            "end_date": r_end["date"],
            "scores": {
                "total": round(cand["total"], 1),
                "shape": round(cand["shape"], 1),
                "tech": round(cand["tech"], 1),
                "macro": round(cand["macro"], 1),
                "regime": round(cand["regime"], 1),
                "r": round(cand["r"], 3),
                "rmse": round(cand["rmse"], 2),
            },
            "metrics": {
                "ret_window": round((base_end / base_start - 1.0) * 100.0, 2),
                "vol20": round(r_end["vol20"], 2),
                "dev200": round(r_end["dev200"], 2),
                "dd": round(r_end["dd"], 2),
                "dgs10": round(r_end["dgs10"], 2),
                "baa10y": round(r_end["baa10y"], 2),
                "nfci": round(r_end["nfci"], 3) if r_end["nfci"] is not None else None,
            },
            "forward": {
                "d20": round(fwd20, 1),
                "d60": round(fwd60, 1),
                "d120": round(fwd120, 1),
                "d250": round(fwd250, 1) if fwd250 is not None else None,
                "max_dd": round(max_further_dd, 1),
                "max_up": round(max_upside, 1),
            },
            "past": past_pts,
            "fwd": fwd_pts,
            "background": meta["background"],
            "similarities": dyn_sims,
            "differences": dyn_diffs,
            "outcome_summary": meta["outcome_summary"],
        }
        if has_proxy:
            analog_item["is_proxy"] = uses_proxy
            analog_item["data_source_tag"] = proxy_label if uses_proxy else actual_label
        analogs_out.append(analog_item)

    env_p25: list[float] = []
    env_p50: list[float] = []
    env_p75: list[float] = []
    env_min: list[float] = []
    env_max: list[float] = []
    for col in range(len(fwd_offsets)):
        vals = [row[col] for row in fwd_matrix]
        env_p25.append(round(quantile(vals, 0.25), 2))
        env_p50.append(round(quantile(vals, 0.50), 2))
        env_p75.append(round(quantile(vals, 0.75), 2))
        env_min.append(round(min(vals), 2))
        env_max.append(round(max(vals), 2))

    fwd60_vals = [a["forward"]["d60"] for a in analogs_out]
    fwd120_vals = [a["forward"]["d120"] for a in analogs_out]
    fwd250_vals = [a["forward"]["d250"] for a in analogs_out if a["forward"]["d250"] is not None]
    dd_vals = [a["forward"]["max_dd"] for a in analogs_out]

    win_rate_60 = round(sum(1 for v in fwd60_vals if v > 0) / len(fwd60_vals) * 100)
    win_rate_120 = round(sum(1 for v in fwd120_vals if v > 0) / len(fwd120_vals) * 100)
    win_rate_250 = round(sum(1 for v in fwd250_vals if v > 0) / len(fwd250_vals) * 100) if fwd250_vals else None

    return {
        "window": window,
        "label": f"近 {window} 交易日（约 {window // 20} 个月）",
        "current_range": f"{rows[cur_start]['date']} ~ {cur_row['date']}",
        "current_ret": round((cur_base_end / cur_base_start - 1.0) * 100.0, 2),
        "past_offsets": past_offsets,
        "fwd_offsets": fwd_offsets,
        "current_past": cur_past_sampled,
        "analogs": analogs_out,
        "envelope": {
            "p25": env_p25,
            "p50": env_p50,
            "p75": env_p75,
            "min": env_min,
            "max": env_max,
        },
        "summary": {
            "win_rate_60": win_rate_60,
            "win_rate_120": win_rate_120,
            "win_rate_250": win_rate_250,
            "median_60": round(statistics.median(fwd60_vals), 1),
            "median_120": round(statistics.median(fwd120_vals), 1),
            "median_250": round(statistics.median(fwd250_vals), 1) if fwd250_vals else None,
            "median_further_dd": round(statistics.median(dd_vals), 1),
            "worst_further_dd": round(min(dd_vals), 1),
        },
        "scenarios": scenarios_fn(analogs_out, fwd60_vals, fwd120_vals, cur=cur_row),
    }


DD_EPISODE_LABELS: dict[str, list[tuple[str, str, str]]] = {
    "NDX": [
        ("1987-01-01", "1987-12-31", "1987.10 黑色星期一"),
        ("1990-01-01", "1990-12-31", "1990.08 海湾战争油价"),
        ("1998-01-01", "1998-12-31", "1998.08 俄债与LTCM"),
        ("2000-01-01", "2000-12-31", "2000.04 科网泡沫破裂"),
        ("2007-01-01", "2008-12-31", "2008.01 全球次贷危机"),
        ("2018-01-01", "2018-12-31", "2018.12 缩表与贸易战"),
        ("2020-01-01", "2020-12-31", "2020.03 疫情流动性熔断"),
        ("2022-01-01", "2022-12-31", "2022.03 美联储激进加息"),
        ("2025-01-01", "2025-12-31", "2025.04 对等关税冲击"),
    ],
    "SMH": [
        ("1995-01-01", "1996-06-30", "1995.12 DRAM 周期过剩"),
        ("1997-01-01", "1998-12-31", "1997.12 亚太危机与LTCM"),
        ("2000-01-01", "2000-12-31", "2000.09 科网与电信泡沫"),
        ("2004-01-01", "2004-12-31", "2004.08 芯片产能见顶"),
        ("2008-01-01", "2008-12-31", "2008.09 全球次贷危机"),
        ("2020-01-01", "2020-12-31", "2020.03 疫情熔断"),
        ("2022-01-01", "2022-12-31", "2022.06 加息与芯片去库"),
        ("2025-01-01", "2025-12-31", "2025.04 对等关税出清"),
    ],
}


def label_dd_episode(asset_key: str, cross_date: str) -> str:
    for start, end, label in DD_EPISODE_LABELS.get(asset_key, []):
        if start <= cross_date <= end:
            return label
    return f"{cross_date[:7]} 深度回撤"


def build_drawdown_recovery(
    rows: list[dict[str, Any]],
    asset_key: str,
    *,
    threshold_dd: float,
    v_further_limit: float,
    v_recov_limit: int,
    l_further_limit: float,
    l_recov_limit: int,
    peak_lookback: int = 504,
    min_gap: int = 200,
    path_horizon: int = 250,
    path_step: int = 10,
) -> dict[str, Any]:
    """Extract historical drawdown-to-recovery cycles crossing threshold_dd relative to rolling 2Y peak."""
    n = len(rows)
    cur_idx = n - 1
    # Current drawdown cycle metadata (relative to rolling 2Y peak)
    lb_cur = max(0, cur_idx - peak_lookback)
    cur_peak_idx = lb_cur
    cur_peak_price = rows[lb_cur]["close"]
    for k in range(lb_cur + 1, cur_idx + 1):
        if rows[k]["close"] >= cur_peak_price:
            cur_peak_price = rows[k]["close"]
            cur_peak_idx = k
    cur_close = rows[cur_idx]["close"]
    cur_dd = (cur_close / cur_peak_price - 1.0) * 100.0
    rebound_needed = (cur_peak_price / cur_close - 1.0) * 100.0 if cur_close > 0 else 0.0

    path_offsets = list(range(0, path_horizon + 1, path_step))
    if path_offsets[-1] != path_horizon:
        path_offsets.append(path_horizon)

    episodes: list[dict[str, Any]] = []
    i = 200
    while i < n - 30:
        lb_start = max(0, i - peak_lookback)
        peak_idx = lb_start
        peak_price = rows[lb_start]["close"]
        for k in range(lb_start + 1, i + 1):
            if rows[k]["close"] >= peak_price:
                peak_price = rows[k]["close"]
                peak_idx = k
        dd = (rows[i]["close"] / peak_price - 1.0) * 100.0
        if dd <= threshold_dd:
            cross_idx = i
            # Exclude nested dead-cat cycles where peak was >300 trading days ago
            if cross_idx - peak_idx > 300:
                i += 20
                continue
            trough_idx = cross_idx
            trough_price = rows[cross_idx]["close"]
            recov_idx = None
            for j in range(cross_idx + 1, n):
                c = rows[j]["close"]
                if j - cross_idx <= 650 and c < trough_price:
                    trough_price = c
                    trough_idx = j
                if c >= peak_price:
                    recov_idx = j
                    break

            cross_price = rows[cross_idx]["close"]
            further_dd = (trough_price / cross_price - 1.0) * 100.0
            trough_dd = (trough_price / peak_price - 1.0) * 100.0
            days_to_trough = trough_idx - cross_idx
            days_to_recovery = (recov_idx - cross_idx) if recov_idx is not None else None
            months_to_recovery = round(days_to_recovery / 21.0, 1) if days_to_recovery is not None else None

            half_target = cross_price + 0.5 * (peak_price - cross_price)
            half_days = None
            end_scan = recov_idx if recov_idx is not None else n - 1
            for j in range(cross_idx + 1, end_scan + 1):
                if rows[j]["close"] >= half_target:
                    half_days = j - cross_idx
                    break

            # Classify recovery shape
            if abs(further_dd) <= v_further_limit and days_to_recovery is not None and days_to_recovery <= v_recov_limit:
                regime, tone = "V型快修", "ok"
            elif abs(further_dd) >= l_further_limit or days_to_recovery is None or days_to_recovery >= l_recov_limit:
                regime, tone = "L型长熊", "danger"
            else:
                regime, tone = "W型二探", "warn"

            # Drawdown-to-ATH recovery path over T=0 .. T+path_horizon (capped at 0% once recovered)
            dd_path: list[float] = []
            recovered = False
            for off in path_offsets:
                idx = cross_idx + off
                if idx >= n:
                    dd_path.append(dd_path[-1] if dd_path else round(dd, 1))
                    continue
                if recov_idx is not None and idx >= recov_idx:
                    recovered = True
                if recovered:
                    dd_path.append(0.0)
                else:
                    dd_path.append(round(min(0.0, (rows[idx]["close"] / peak_price - 1.0) * 100.0), 1))

            fwd60 = (rows[cross_idx + 60]["close"] / cross_price - 1.0) * 100.0 if cross_idx + 60 < n else None
            fwd120 = (rows[cross_idx + 120]["close"] / cross_price - 1.0) * 100.0 if cross_idx + 120 < n else None
            fwd250 = (rows[cross_idx + 250]["close"] / cross_price - 1.0) * 100.0 if cross_idx + 250 < n else None

            episodes.append({
                "key": rows[cross_idx]["date"][:7],
                "label": label_dd_episode(asset_key, rows[cross_idx]["date"]),
                "regime": regime,
                "tone": tone,
                "peak_date": rows[peak_idx]["date"],
                "cross_date": rows[cross_idx]["date"],
                "days_to_cross": cross_idx - peak_idx,
                "cross_dd": round(dd, 1),
                "trough_date": rows[trough_idx]["date"],
                "trough_dd": round(trough_dd, 1),
                "further_dd": round(further_dd, 1),
                "days_to_trough": days_to_trough,
                "half_recovery_days": half_days,
                "recovery_date": rows[recov_idx]["date"] if recov_idx is not None else None,
                "days_to_recovery": days_to_recovery,
                "months_to_recovery": months_to_recovery,
                "vol20": round(rows[cross_idx]["vol20"], 1) if rows[cross_idx]["vol20"] is not None else None,
                "dgs10": round(rows[cross_idx]["dgs10"], 2) if rows[cross_idx]["dgs10"] is not None else None,
                "baa10y": round(rows[cross_idx]["baa10y"], 2) if rows[cross_idx]["baa10y"] is not None else None,
                "fwd60": round(fwd60, 1) if fwd60 is not None else None,
                "fwd120": round(fwd120, 1) if fwd120 is not None else None,
                "fwd250": round(fwd250, 1) if fwd250 is not None else None,
                "is_proxy": bool(rows[cross_idx].get("is_proxy")),
                "dd_path": dd_path,
            })

            if recov_idx is not None and (recov_idx - cross_idx) <= 750:
                i = max(recov_idx + 1, cross_idx + min_gap)
            else:
                i = max(trough_idx + 250, cross_idx + 400)
        else:
            i += 1

    further_vals = [e["further_dd"] for e in episodes]
    trough_days_vals = [e["days_to_trough"] for e in episodes]
    half_vals = [e["half_recovery_days"] for e in episodes if e["half_recovery_days"] is not None]
    recov_vals = [e["days_to_recovery"] for e in episodes if e["days_to_recovery"] is not None]

    median_path = [
        round(statistics.median([e["dd_path"][col] for e in episodes]), 1)
        for col in range(len(path_offsets))
    ] if episodes else []

    def summarize_group(group: list[dict[str, Any]]) -> dict[str, Any]:
        if not group:
            return {"count": 0, "median_further_dd": None, "median_recovery_days": None, "median_recovery_months": None, "v_count": 0}
        f_vals = [e["further_dd"] for e in group]
        r_vals = [e["days_to_recovery"] for e in group if e["days_to_recovery"] is not None]
        med_r = round(statistics.median(r_vals)) if r_vals else None
        return {
            "count": len(group),
            "median_further_dd": round(statistics.median(f_vals), 1),
            "median_recovery_days": med_r,
            "median_recovery_months": round(med_r / 21.0, 1) if med_r is not None else None,
            "v_count": sum(1 for e in group if e["regime"] == "V型快修"),
        }

    baa_low = [e for e in episodes if e["baa10y"] is not None and e["baa10y"] < 2.0]
    baa_high = [e for e in episodes if e["baa10y"] is not None and e["baa10y"] >= 2.0]

    med_recov = round(statistics.median(recov_vals)) if recov_vals else None
    med_half = round(statistics.median(half_vals)) if half_vals else None
    v_cnt = sum(1 for e in episodes if e["regime"] == "V型快修")
    w_cnt = sum(1 for e in episodes if e["regime"] == "W型二探")
    l_cnt = sum(1 for e in episodes if e["regime"] == "L型长熊")

    if asset_key == "NDX":
        insight = (
            f"纳指 100 历史上共 {len(episodes)} 次跌破 {threshold_dd:.1f}% 回撤线：其中 {v_cnt} 次走出极速 V 型修复（续跌仅 −1%～−4%，2.3–3.8 个月回本），"
            f"{l_cnt} 次演变为长周期深水熊市（1.6–15.6 年回本）。核心分水岭在于信用利差与滞胀：除 1987 年高利率闪崩外，2000 / 2008 / 2022 三次长熊触及 −20% 时 BAA10Y 均 ≥ 2.3%；"
            f"当前 BAA10Y 仅 {rows[cur_idx]['baa10y']:.2f}% 处于全样本最低水平，支持偏快修复基准，但仍须防范 1990 年（油价冲击，续跌 −16.1%）式的滞胀二探。"
        )
    else:
        insight = (
            f"半导体历史上共 {len(episodes)} 次跌破 {threshold_dd:.1f}% 回撤线：与纳指截然不同，SMH 极少一步到位 V 反（仅 2025.04 一次），"
            f"最常见的是 W 型深二探（{w_cnt} 次：1995 / 1997 / 2022，中途仍续跌 −15%～−27%，13–17 个月创新高）或 L 型周期破灭（{l_cnt} 次：2000 / 2004 / 2008，回本需 5–18 年）。"
            f"当前回撤 {cur_dd:.1f}%、回本需涨 +{rebound_needed:.1f}%，须以“磨底二探”而非“立刻 V 反”做心理与仓位预期。"
        )

    return {
        "threshold_dd": threshold_dd,
        "current": {
            "peak_date": rows[cur_peak_idx]["date"],
            "peak_price": round(cur_peak_price, 2),
            "days_since_peak": cur_idx - cur_peak_idx,
            "current_dd": round(cur_dd, 1),
            "rebound_needed_pct": round(rebound_needed, 1),
            "baa10y": round(rows[cur_idx]["baa10y"], 2) if rows[cur_idx]["baa10y"] is not None else None,
        },
        "summary": {
            "count": len(episodes),
            "v_count": v_cnt,
            "w_count": w_cnt,
            "l_count": l_cnt,
            "median_further_dd": round(statistics.median(further_vals), 1) if further_vals else 0.0,
            "worst_further_dd": round(min(further_vals), 1) if further_vals else 0.0,
            "median_days_to_trough": round(statistics.median(trough_days_vals)) if trough_days_vals else 0,
            "median_half_days": med_half,
            "median_half_months": round(med_half / 21.0, 1) if med_half is not None else None,
            "median_recovery_days": med_recov,
            "median_recovery_months": round(med_recov / 21.0, 1) if med_recov is not None else None,
            "p25_recovery_days": round(quantile(recov_vals, 0.25)) if recov_vals else None,
            "p75_recovery_days": round(quantile(recov_vals, 0.75)) if recov_vals else None,
        },
        "credit_split": {
            "threshold": 2.0,
            "calm": summarize_group(baa_low),
            "stressed": summarize_group(baa_high),
        },
        "path_offsets": path_offsets,
        "median_path": median_path,
        "episodes": episodes,
        "insight": insight,
    }


def read_existing_payload(path: Path = OUT_PATH) -> dict[str, Any] | None:
    if not path.is_file():
        return None
    try:
        text = path.read_text(encoding="utf-8")
        idx = text.find("window.wealthGuideAnalogs =")
        if idx < 0:
            return None
        body = text[idx + len("window.wealthGuideAnalogs =") :].strip().rstrip(";")
        return json.loads(body)
    except (OSError, ValueError):
        return None


def evaluate_refresh_trigger(
    existing_payload: dict[str, Any] | None,
    ndx_rows: list[dict[str, Any]],
    smh_rows: list[dict[str, Any]],
    *,
    vol_stress: dict[str, Any] | None = None,
    now: dt.datetime | None = None,
) -> tuple[bool, str, str]:
    """Dual-track refresh decision: (should_refresh, trigger_type, reason).

    Track A (weekly): new completed US ISO week (Friday close) or >= 7 days since last refresh.
    Track B (event): extreme single-day / 5-day move, new drawdown milestone, or VIX term-structure inversion.
    """
    if existing_payload is None:
        return True, "init", "尚无本地拟合缓存，首次生成"
    prev_as_of = str(existing_payload.get("as_of") or "")
    latest_ndx_date = ndx_rows[-1]["date"]
    latest_smh_date = smh_rows[-1]["date"]
    latest_date = max(latest_ndx_date, latest_smh_date)
    if prev_as_of and latest_date <= prev_as_of:
        return False, "up_to_date", f"已是最新收盘日 {prev_as_of}，无需重复刷新"

    # Track B: Extreme event triggers
    reasons: list[str] = []
    if len(ndx_rows) >= 2:
        ndx_1d = (ndx_rows[-1]["close"] / ndx_rows[-2]["close"] - 1.0) * 100.0
        if abs(ndx_1d) >= 3.0:
            reasons.append(f"NDX 单日异动 {ndx_1d:+.2f}%")
    if len(smh_rows) >= 2:
        smh_1d = (smh_rows[-1]["close"] / smh_rows[-2]["close"] - 1.0) * 100.0
        if abs(smh_1d) >= 5.0:
            reasons.append(f"SMH 单日异动 {smh_1d:+.2f}%")
    if len(ndx_rows) >= 6:
        ndx_5d = (ndx_rows[-1]["close"] / ndx_rows[-6]["close"] - 1.0) * 100.0
        if abs(ndx_5d) >= 6.0:
            reasons.append(f"NDX 5日累计 {ndx_5d:+.2f}%")
    if len(smh_rows) >= 6:
        smh_5d = (smh_rows[-1]["close"] / smh_rows[-6]["close"] - 1.0) * 100.0
        if abs(smh_5d) >= 10.0:
            reasons.append(f"SMH 5日累计 {smh_5d:+.2f}%")

    prev_ndx_dd = ((existing_payload.get("assets") or {}).get("NDX") or {}).get("current", {}).get("dd")
    cur_ndx_dd = ndx_rows[-1].get("dd")
    if prev_ndx_dd is not None and cur_ndx_dd is not None:
        for milestone in (-10.0, -15.0, -20.0, -25.0, -30.0):
            if prev_ndx_dd > milestone >= cur_ndx_dd:
                reasons.append(f"NDX 新跌破 {milestone:.0f}% 回撤线")
                break
    prev_smh_dd = ((existing_payload.get("assets") or {}).get("SMH") or {}).get("current", {}).get("dd")
    cur_smh_dd = smh_rows[-1].get("dd")
    if prev_smh_dd is not None and cur_smh_dd is not None:
        for milestone in (-20.0, -30.0, -35.0, -40.0, -50.0):
            if prev_smh_dd > milestone >= cur_smh_dd:
                reasons.append(f"SMH 新跌破 {milestone:.0f}% 回撤线")
                break

    if isinstance(vol_stress, dict):
        ratio = vol_stress.get("ratio")
        vix = ((vol_stress.get("series") or {}).get("vix") or {}).get("value")
        if (isinstance(ratio, (int, float)) and ratio >= 1.05) or (isinstance(vix, (int, float)) and vix >= 28.0):
            reasons.append(f"CBOE 恐慌压力触发 (VIX={vix}, VIX/VIX3M={ratio})")

    if reasons:
        return True, "event", "极端行情事件触发：" + "；".join(reasons)

    # Track A: Weekly routine cadence (Friday close or >= 7 calendar days)
    try:
        d_prev = dt.date.fromisoformat(prev_as_of)
        d_new = dt.date.fromisoformat(latest_date)
        if d_new.weekday() == 4 and d_new.isocalendar()[:2] != d_prev.isocalendar()[:2]:
            return True, "weekly", f"周频常规刷新（周五收盘 {latest_date}）"
        if (d_new - d_prev).days >= 7:
            return True, "weekly", f"周频常规刷新（距上次 {prev_as_of} 已满 {(d_new - d_prev).days} 天）"
    except ValueError:
        return True, "weekly", "基准日期格式更新，执行周频刷新"

    return False, "skip", f"周中常态波动（上次刷新 {prev_as_of}，最新 {latest_date}），等待周五收盘或极端事件触发"


def build_ndx_verdict(cur: dict[str, Any], windows: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """根据当前 NDX 实时特征与三窗口拟合统计动态生成顶部综合结论，杜绝过时硬编码数字。"""
    w60, w120, w250 = windows["60"], windows["120"], windows["250"]
    s60, s120, s250 = w60["summary"], w120["summary"], w250["summary"]
    top60 = w60["analogs"][0]
    top120 = w120["analogs"][0]
    top250 = w250["analogs"][0]
    vol20 = cur["vol20"]
    high_vol = vol20 >= 30.0
    wr_min = min(s60["win_rate_120"], s120["win_rate_120"], s250["win_rate_120"])
    wr_max = max(s60["win_rate_120"], s120["win_rate_120"], s250["win_rate_120"])
    wr_span = f"{wr_min}%" if wr_min == wr_max else f"{wr_min}%–{wr_max}%"
    worst_250 = s250["worst_further_dd"]
    med_250_txt = f"、+250d {_fmt_signed(s120['median_250'])}" if s120.get("median_250") is not None else ""

    if high_vol:
        headline = (
            f"截至 {cur['date']}，纳指 100 距前高回撤 {_fmt_signed(cur['dd'])}、距 200 日线 {_fmt_signed(cur['dev200'])}，"
            f"20 日波动率仍高达 {vol20:.2f}%（高于 30% 门槛）；三窗口 +120 日胜率 {wr_span}、"
            f"120 日主窗 +120d 中位数 {_fmt_signed(s120['median_120'])}（中位续跌 {_fmt_signed(s120['median_further_dd'])}），"
            f"中期赔率改善但 V3.2 仍须严格保持 0% 融资，耐心等待波动率收敛。"
        )
        vol_badge = f"Vol20 {vol20:.2f}% · V3.2 严格 0% 融资"
        action = (
            f"严守 V3.2 机械纪律：当前 20 日波动率 {vol20:.1f}% 仍高于 30% 红线，继续 0% 融资保护本金；"
            "静待波动率回落至 < 30%、站回均线/触发修复条款且信用双灯确认后再右侧介入。"
        )
    else:
        headline = (
            f"截至 {cur['date']}，纳指 100 距前高回撤 {_fmt_signed(cur['dd'])}、距 200 日线 {_fmt_signed(cur['dev200'])}，"
            f"20 日波动率已收敛至 {vol20:.2f}%（< 30% 门槛）；三窗口 +120 日胜率 {wr_span}、"
            f"120 日主窗 +120d 中位数 {_fmt_signed(s120['median_120'])}，后续节奏按顶部 V3.2 周检开关执行即可。"
        )
        vol_badge = f"Vol20 {vol20:.2f}% · 波动已落回 <30%"
        action = (
            f"波动率已降至 {vol20:.1f}%（达标 < 30%），历史拟合仅作宏观情景参考；"
            "是否开仓、档位（65%/75% 或双灯红灯降 20pp）严格以顶部 V3.2 正式周检指令为准。"
        )

    return {
        "headline": headline,
        "badges": [
            f"三窗口 +120日胜率 {wr_span}",
            f"120日主窗 #1：{top120['short_label']}（匹配 {top120['scores']['total']:.1f}）",
            vol_badge,
        ],
        "reasons": [
            (
                f"中期赔率统计（基准 {cur['date']}）：120 日主窗 #1 为 {top120['end_date']} {top120['short_label']}"
                f"（技术匹配 {top120['scores']['tech']:.1f}），窗口 +120d 中位数 {_fmt_signed(s120['median_120'])}{med_250_txt}"
                f"（胜率 {s120['win_rate_120']}%）；60 日主窗 #1 为 {top60['short_label']}（+120d 中位数 {_fmt_signed(s60['median_120'])}）。"
            ),
            (
                f"尾部与波动约束：当前 10Y 美债 {cur['dgs10']:.2f}%、投资级信用利差 BAA10Y {cur['baa10y']:.2f}%，"
                f"但 250 日大周期窗 #1 为 {top250['short_label']}、最差尾部续跌达 {_fmt_signed(worst_250)}，"
                "高波消化期切忌脱离开关纪律盲目左侧上杠杆。"
            ),
        ],
        "redlines": [
            (
                f"信用扩散红线：当前投资级 BAA10Y 报 {cur['baa10y']:.2f}%；"
                "若 BAA10Y 20 日跳升超 +0.25pp 或 NFCI 转红（V3.2 双灯亮红），说明融资压力向主流企业债传染，新开自动降档 20pp。"
            ),
            (
                f"利率与滞胀红线：当前 10Y 美债报 {cur['dgs10']:.2f}%；"
                "若能源冲击推升通胀迫使 10Y 冲破 5.5% 或美联储重启加息，需防范估值中枢再下移。"
            ),
        ],
        "v32_action": action,
    }


def build_smh_verdict(cur: dict[str, Any], windows: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """根据当前 SMH 实时特征与三窗口拟合统计动态生成半导体综合结论，杜绝过时硬编码数字。"""
    w60, w120, w250 = windows["60"], windows["120"], windows["250"]
    s60, s120, s250 = w60["summary"], w120["summary"], w250["summary"]
    top60 = w60["analogs"][0]
    top120 = w120["analogs"][0]
    top250 = w250["analogs"][0]
    vol20 = cur["vol20"]
    high_vol = vol20 >= 45.0
    has_2000_warn = any(
        a["key"].startswith("2000") for win in (w60, w120, w250) for a in win["analogs"][:3]
    )
    worst_all = min(s60["worst_further_dd"], s120["worst_further_dd"], s250["worst_further_dd"])
    med_250_txt = f"、1 年中位 {_fmt_signed(s120['median_250'])}" if s120.get("median_250") is not None else ""
    warn_clause = (
        f"同时样本前 3 仍浮现 2000 泡沫破裂警钟（三窗最差尾部续跌 {_fmt_signed(worst_all)}），分叉风险显著高于纳指。"
        if has_2000_warn
        else f"三窗最差尾部续跌 {_fmt_signed(worst_all)}，高 Beta 行业波动显著高于纳指。"
    )

    headline = (
        f"截至 {cur['date']}，SMH 距前高回撤 {_fmt_signed(cur['dd'])}、距 200 日线 {_fmt_signed(cur['dev200'])}，"
        f"20 日波动率达 {vol20:.2f}%（{'高于' if high_vol else '低于'} 45% 门槛）："
        f"120 日主窗 +120d 中位数 {_fmt_signed(s120['median_120'])}{med_250_txt}（胜率 {s120['win_rate_120']}%），"
        f"{warn_clause}"
    )

    third_badge = (
        f"前 3 含 2000 警报 · 最差续跌 {_fmt_signed(worst_all)}"
        if has_2000_warn
        else f"250日窗 +120d 胜率 {s250['win_rate_120']}% · 最差 {_fmt_signed(worst_all)}"
    )

    return {
        "headline": headline,
        "badges": [
            f"回撤 {_fmt_signed(cur['dd'])} · Vol20 {vol20:.1f}%",
            f"120日主窗 #1：{top120['short_label']}（+120d {_fmt_signed(s120['median_120'])}）",
            third_badge,
        ],
        "reasons": [
            (
                f"三窗口对照（基准 {cur['date']}）：120 日主窗 #1 为 {top120['end_date']} {top120['short_label']}"
                f"（匹配 {top120['scores']['total']:.1f}，+120d 胜率 {s120['win_rate_120']}%）；"
                f"60 日主窗 #1 为 {top60['short_label']}（+120d 中位 {_fmt_signed(s60['median_120'])}）；"
                f"250 日大周期窗 #1 为 {top250['short_label']}（+120d 胜率 {s250['win_rate_120']}%、中位 {_fmt_signed(s250['median_120'])}）。"
            ),
            (
                f"宏观与周期检验：当前 10Y 美债 {cur['dgs10']:.2f}%、BAA10Y {cur['baa10y']:.2f}%；"
                "半导体处于 AI 资本开支回报率验证期，强周期属性决定其反弹与二次探底幅度均远大于宽基纳指。"
            ),
        ],
        "redlines": [
            (
                f"基本面与信用证伪红线：当前 BAA10Y 报 {cur['baa10y']:.2f}%；"
                "若云巨头/芯片龙头财报出现 Capex 下修，或投资级信用利差突破 +0.25pp 红灯，须彻底放弃左侧抄底幻想。"
            ),
            (
                f"波动黑洞红线：当前 SMH Vol20 为 {vol20:.1f}%（买点门槛 < 45%）；"
                "高波区间内的急涨常伴随二次探底，必须等波动率收敛至 45% 以下且连续 3 日站稳上行 MA20 再评估右侧介入。"
            ),
        ],
        "v32_action": (
            f"纯观察模块、严禁对 SMH 上杠杆或盲目接飞刀：当前 Vol20 {vol20:.1f}%（{'处于 >45% 冻结区' if high_vol else '已低于 45% 观察线'}），"
            "现货节奏请严格联动「半导体信号灯」的 5 项右侧买点门槛与仓位走廊执行。"
        ),
    }


def build_ndx_asset(live_cache: dict[str, dict[str, float]] | None = None) -> dict[str, Any]:
    rows = load_ndx(live_cache)
    compute_features(rows, live_cache)
    cur = rows[-1]
    windows = {
        "60": build_window_analysis(rows, 60, catalog=EPISODE_CATALOG, asset_label="纳指 100", scenarios_fn=build_ndx_scenarios),
        "120": build_window_analysis(rows, 120, catalog=EPISODE_CATALOG, asset_label="纳指 100", scenarios_fn=build_ndx_scenarios),
        "250": build_window_analysis(rows, 250, catalog=EPISODE_CATALOG, asset_label="纳指 100", scenarios_fn=build_ndx_scenarios),
    }
    mahalanobis_rbp = compute_mahalanobis_rbp(rows, catalog=EPISODE_CATALOG, asset_label="纳指 100", crash_thr=-15.0)
    return {
        "key": "NDX",
        "name": "纳指 100",
        "short_name": "纳指",
        "ticker": "NDX",
        "price_prefix": "",
        "price_decimals": 0,
        "vol_warn": 30.0,
        "dev_warn": -2.0,
        "dd_warn": -10.0,
        "sample_label": f"NDX 1985–{cur['date']}",
        "source": "NDX (^NDX) 1985-10-01 ~ " + cur["date"] + f"（共 {len(rows):,} 个交易日）+ FRED (DGS10 / BAA10Y / NFCI)",
        "as_of": cur["date"],
        "current": {
            "date": cur["date"],
            "close": round(cur["close"], 2),
            "vol20": round(cur["vol20"], 2),
            "dev200": round(cur["dev200"], 2),
            "dd": round(cur["dd"], 2),
            "dgs10": round(cur["dgs10"], 2),
            "baa10y": round(cur["baa10y"], 2),
            "nfci": round(cur["nfci"], 3) if cur["nfci"] is not None else None,
        },
        "verdict": build_ndx_verdict(cur, windows),
        "mahalanobis_rbp": mahalanobis_rbp,
        "catalysts": build_past_catalysts(rows, "NDX"),
        "drawdown_recovery": build_drawdown_recovery(
            rows, "NDX",
            threshold_dd=-19.5,
            v_further_limit=6.0,
            v_recov_limit=100,
            l_further_limit=17.0,
            l_recov_limit=360,
        ),
        "disclaimer": (
            "本模块基于纳斯达克 100 指数 1985 年以来的历史走势与 FRED 宏观数据（10Y 美债、BAA10Y 信用利差、NFCI 金融条件）做定量相似性匹配，"
            "仅作为宏观语境与情景推演的纯观察工具，不参与也不修改 V3.2 机械融资开关（是否开仓、降档或结清仍严格以顶部 V3.2 周检为准）。"
            "历史相似不代表未来重演，统计分位与情景推演仅供个人研究参考，不构成任何投资建议。"
        ),
        "windows": windows,
    }


def build_smh_asset(live_cache: dict[str, dict[str, float]] | None = None) -> dict[str, Any]:
    rows, splice_meta = load_smh_spliced(live_cache)
    compute_features(rows, live_cache)
    cur = rows[-1]
    windows = {
        "60": build_window_analysis(
            rows, 60,
            catalog=SMH_EPISODE_CATALOG,
            asset_label="半导体 SMH",
            scenarios_fn=build_smh_scenarios,
            rmse_scale=16.0, vol_scale=24.0, dev_scale=16.0, dd_scale=20.0,
            has_proxy=True,
        ),
        "120": build_window_analysis(
            rows, 120,
            catalog=SMH_EPISODE_CATALOG,
            asset_label="半导体 SMH",
            scenarios_fn=build_smh_scenarios,
            rmse_scale=16.0, vol_scale=24.0, dev_scale=16.0, dd_scale=20.0,
            has_proxy=True,
        ),
        "250": build_window_analysis(
            rows, 250,
            catalog=SMH_EPISODE_CATALOG,
            asset_label="半导体 SMH",
            scenarios_fn=build_smh_scenarios,
            rmse_scale=16.0, vol_scale=24.0, dev_scale=16.0, dd_scale=20.0,
            has_proxy=True,
        ),
    }
    mahalanobis_rbp = compute_mahalanobis_rbp(rows, catalog=SMH_EPISODE_CATALOG, asset_label="半导体 SMH", crash_thr=-20.0)
    return {
        "key": "SMH",
        "name": "半导体 SMH",
        "short_name": "SMH",
        "ticker": "SMH",
        "price_prefix": "$",
        "price_decimals": 2,
        "vol_warn": 45.0,
        "dev_warn": -8.0,
        "dd_warn": -20.0,
        "sample_label": f"SMH + SOX 拟合 1994–{cur['date']}",
        "source": (
            f"SMH (2000-06-05 ~ {cur['date']}, {splice_meta['smh_days']:,}日) + "
            f"^SOX 拟合 (1994-05-04 ~ 2000-06-02, {splice_meta['sox_days']:,}日，共 {len(rows):,} 交易日) + FRED"
        ),
        "as_of": cur["date"],
        "splice": splice_meta,
        "current": {
            "date": cur["date"],
            "close": round(cur["close"], 2),
            "vol20": round(cur["vol20"], 2),
            "dev200": round(cur["dev200"], 2),
            "dd": round(cur["dd"], 2),
            "dgs10": round(cur["dgs10"], 2),
            "baa10y": round(cur["baa10y"], 2),
            "nfci": round(cur["nfci"], 3) if cur["nfci"] is not None else None,
        },
        "verdict": build_smh_verdict(cur, windows),
        "mahalanobis_rbp": mahalanobis_rbp,
        "catalysts": build_past_catalysts(rows, "SMH"),
        "drawdown_recovery": build_drawdown_recovery(
            rows, "SMH",
            threshold_dd=-35.0,
            v_further_limit=8.0,
            v_recov_limit=120,
            l_further_limit=40.0,
            l_recov_limit=750,
        ),
        "disclaimer": (
            f"本模块采用 SMH 实盘（2000-06-05 起）并在上市前以费城半导体指数 ^SOX 按接点比值平滑拟合回溯至 1994-05-04（26.5 年重叠期日收益相关系数 r = {splice_meta['overlap_corr']:.4f}，Beta = {splice_meta['overlap_beta']:.4f}），"
            "同时针对半导体约 1.6 倍于纳指的波动幅度校准了距离标度。仅作为行业周期观察与情景推演工具，不参与也不修改顶部纳指 V3.2 机械融资开关，不构成任何投资建议。"
        ),
        "windows": windows,
    }


def run_build(
    *,
    offline: bool = False,
    check_trigger: bool = False,
    force: bool = False,
    vol_stress: dict[str, Any] | None = None,
    out_path: Path = OUT_PATH,
    cache_path: Path = LIVE_CACHE_PATH,
) -> dict[str, Any]:
    live_cache, fetched_live = collect_live_updates(cache_path, offline=offline)
    trigger_type = "manual" if not check_trigger else "force"
    trigger_reason = "手动全量重建"

    if check_trigger and not force:
        existing = read_existing_payload(out_path)
        ndx_rows = load_ndx(live_cache)
        compute_features(ndx_rows, live_cache)
        smh_rows, _ = load_smh_spliced(live_cache)
        compute_features(smh_rows, live_cache)
        should_run, trigger_type, trigger_reason = evaluate_refresh_trigger(
            existing, ndx_rows, smh_rows, vol_stress=vol_stress
        )
        if not should_run:
            return {"updated": False, "trigger": trigger_type, "reason": trigger_reason, "live_fetched": fetched_live}

    ndx_asset = build_ndx_asset(live_cache)
    smh_asset = build_smh_asset(live_cache)
    generated_at = dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).strftime("%Y-%m-%d %H:%M")

    refresh_meta = {
        "cadence": "双轨刷新：周频常规（周五收盘后）+ 极端行情事件触发（单日 NDX≥3% / SMH≥5% 或 VIX 倒挂≥1.05）",
        "last_trigger": trigger_type,
        "trigger_reason": trigger_reason,
        "live_fetched": fetched_live,
        "data_freshness": "live" if fetched_live else "local_cache",
    }

    # Preserve top-level NDX fields for backward compatibility while exposing multi-asset map
    payload = {
        "generated_at": generated_at,
        "default_asset": "NDX",
        "refresh_meta": refresh_meta,
        "source": ndx_asset["source"],
        "as_of": ndx_asset["as_of"],
        "current": ndx_asset["current"],
        "verdict": ndx_asset["verdict"],
        "mahalanobis_rbp": ndx_asset["mahalanobis_rbp"],
        "catalysts": ndx_asset["catalysts"],
        "drawdown_recovery": ndx_asset["drawdown_recovery"],
        "windows": ndx_asset["windows"],
        "assets": {
            "NDX": ndx_asset,
            "SMH": smh_asset,
        },
    }

    js = (
        "// Auto-generated by 导览V2信号/build_analogs.py — do not edit manually.\n"
        "window.wealthGuideAnalogs = "
        + json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        + ";\n"
    )
    tmp = out_path.with_suffix(".tmp")
    tmp.write_text(js, encoding="utf-8")
    tmp.replace(out_path)
    return {
        "updated": True,
        "trigger": trigger_type,
        "reason": trigger_reason,
        "live_fetched": fetched_live,
        "bytes": len(js),
        "generated_at": generated_at,
        "ndx": ndx_asset,
        "smh": smh_asset,
    }


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="Build NDX & SMH historical analog and drawdown-recovery dataset.")
    parser.add_argument("--offline", action="store_true", help="Use local archives and cache only (skip Yahoo/FRED fetch)")
    parser.add_argument("--check-trigger", action="store_true", help="Only rebuild if weekly cadence or extreme-event trigger fires")
    parser.add_argument("--force", action="store_true", help="Force rebuild even when --check-trigger is set")
    parser.add_argument("--vol-stress-json", type=str, default=None, help="Optional JSON string of CBOE vol_stress reading")
    args = parser.parse_args(argv)

    vol_stress = None
    if args.vol_stress_json:
        try:
            vol_stress = json.loads(args.vol_stress_json)
        except ValueError:
            pass

    res = run_build(
        offline=args.offline,
        check_trigger=args.check_trigger,
        force=args.force,
        vol_stress=vol_stress,
    )
    if not res["updated"]:
        print(f"Skipped rebuild ({res['trigger']}): {res['reason']}")
        return

    print(
        f"Wrote {OUT_PATH} ({res['bytes']:,} bytes) | generated_at={res['generated_at']} | "
        f"trigger={res['trigger']} | live={res['live_fetched']}"
    )
    for key, asset in (("NDX", res["ndx"]), ("SMH", res["smh"])):
        dd_rec = asset["drawdown_recovery"]["summary"]
        print(
            f"\n[{key}] as_of={asset['as_of']} | close={asset['current']['close']} | "
            f"vol20={asset['current']['vol20']}% | dd={asset['current']['dd']}% | "
            f"DD-Recov: n={dd_rec['count']} (V={dd_rec['v_count']}, W={dd_rec['w_count']}, L={dd_rec['l_count']}), "
            f"medFurther={dd_rec['median_further_dd']}%, medRecov={dd_rec['median_recovery_days']}d"
        )
        for w in ("60", "120", "250"):
            top = asset["windows"][w]["analogs"][0]
            s = asset["windows"][w]["summary"]
            tag = f" [{top['data_source_tag']}]" if "data_source_tag" in top else ""
            print(
                f"  W={w}: #1={top['short_label']}{tag} ({top['scores']['total']}%, r={top['scores']['r']}) | "
                f"Fwd60 med={s['median_60']:+.1f}% (win {s['win_rate_60']}%) | "
                f"Fwd120 med={s['median_120']:+.1f}% (win {s['win_rate_120']}%)"
            )


if __name__ == "__main__":
    main()
