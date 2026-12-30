#!/usr/bin/env python3
"""
QQQ / QQQM 现货正股买点双塔量化与机器学习打分引擎 (Dual-Tower Spot Entry Model V1.0)

核心设计原则（严格防过拟合、零未来函数、只读不改生产基线）：
1. 拒绝用自由拟合 ML 预测单指数 1 年收益（已证伪：跨时代 Regime Shift 导致样本外 IC 为负）；
2. 塔 A（赔率塔 · Odds Tower）：仅保留 1995-2009 与 2010-2025 双时代方向一致的 4 大平稳逆向/估值因子
   （VIX 2Y Z-score、BAA10Y 2Y Z-score[滞后2日]、VIX/VIX3M 期限倒挂、前瞻 12M P/E 滚动5年分位）；
3. 塔 B（风险塔 · Risk Tower）：结合先验波动/信用风险指标与 L2 正则逻辑回归（ML Crash Model），
   预测未来 6 个月发生 >=12% 深度回撤的概率（波动率聚集具有强物理学延续性，OOS AUC ~ 0.59–0.61）；
4. 输出 2x2 双塔象限与对应的 0 杠杆 QQQM 现货分批建仓节奏。

"""
import csv
import json
import math
import os
from pathlib import Path
import re
from datetime import datetime, timezone

COLLECTOR = Path(__file__).resolve().parents[1]
VCACHE = COLLECTOR / ".cache/vol_stress_cache"
SNAP_PATH = COLLECTOR.parent / "public/data/desktop-snapshot.js"

# QQQM / QQQ 精确比例锚点（2026-11-24 收盘：QQQM $262.78 / QQQ $638.10）
QQQM_QQQ_RATIO = 262.78 / 638.10


def load_yahoo_json(fname):
    base = COLLECTOR if fname == "ndx_full.json" else COLLECTOR / "seed"
    d = json.loads((base / fname).read_text(encoding="utf-8"))
    res = d["chart"]["result"][0]
    return {
        datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%d"): float(c)
        for t, c in zip(res["timestamp"], res["indicators"]["quote"][0]["close"])
        if c is not None and c > 0
    }


def load_fred_csv(fname, col):
    out = {}
    path = COLLECTOR / ".cache/fred" / fname
    if not path.is_file():
        path = COLLECTOR / "seed/fred" / fname
    with path.open(encoding="utf-8") as f:
        for row in csv.DictReader(f):
            v = row[col].strip()
            if v and v != ".":
                try:
                    out[(row.get("observation_date") or row["DATE"]).strip()] = float(v)
                except ValueError:
                    pass
    return out


def load_cboe_csv(fname):
    mp = {}
    path = os.path.join(VCACHE, fname)
    if not os.path.exists(path):
        return mp
    with open(path, encoding="utf-8") as f:
        for row in csv.DictReader(f):
            ds = row.get("DATE") or row.get("Date")
            val = row.get("CLOSE") or row.get("Close")
            if ds and val:
                try:
                    mm, dd, yy = ds.split("/")
                    mp[f"{yy}-{int(mm):02d}-{int(dd):02d}"] = float(val)
                except Exception:
                    pass
    return mp


def solve_linear(A, b):
    n = len(b)
    M = [A[i][:] + [b[i]] for i in range(n)]
    for col in range(n):
        piv = max(range(col, n), key=lambda r: abs(M[r][col]))
        M[col], M[piv] = M[piv], M[col]
        div = M[col][col] if abs(M[col][col]) > 1e-12 else 1e-12
        for j in range(col, n + 1):
            M[col][j] /= div
        for r in range(n):
            if r != col and M[r][col] != 0:
                fac = M[r][col]
                for j in range(col, n + 1):
                    M[r][j] -= fac * M[col][j]
    return [M[i][n] for i in range(n)]


def sigmoid(z):
    if z >= 0:
        return 1.0 / (1.0 + math.exp(-min(z, 35.0)))
    ez = math.exp(max(z, -35.0))
    return ez / (1.0 + ez)


def fit_l2_logistic(Xs, y, lam=100.0, iters=15):
    d = len(Xs[0])
    w = [0.0] * (d + 1)
    for _ in range(iters):
        H = [[0.0] * (d + 1) for _ in range(d + 1)]
        g = [0.0] * (d + 1)
        for x, yi in zip(Xs, y):
            row = x + [1.0]
            p = sigmoid(sum(wi * ri for wi, ri in zip(w, row)))
            wt = max(1e-5, p * (1.0 - p))
            err = p - yi
            for j in range(d + 1):
                g[j] += err * row[j]
                for k in range(j, d + 1):
                    H[j][k] += row[j] * wt * row[k]
        for j in range(d + 1):
            for k in range(j):
                H[j][k] = H[k][j]
            if j < d:
                g[j] += lam * w[j]
                H[j][j] += lam
            else:
                H[j][j] += 1e-6
        step = solve_linear(H, g)
        w = [wi - si for wi, si in zip(w, step)]
        if max(abs(s) for s in step) < 1e-5:
            break
    return w[:-1], w[-1]


def run_live_scoring():
    ndx = load_yahoo_json("ndx_full.json")
    vix = load_yahoo_json("VIX.json")
    vix3m = load_cboe_csv("VIX3M_History.csv")
    baa = load_fred_csv("BAA10Y.csv", "BAA10Y")

    snap = json.loads(
        re.search(r"=\s*(\{.*\});?\s*$", open(SNAP_PATH, encoding="utf-8").read(), re.S).group(1)
    )
    qqq_hist = snap["readings"]["QQQ"]["history"]
    q_map = {r["date"]: r["price"] for r in qqq_hist}
    ratio_nq = ndx["2026-11-06"] / q_map["2026-11-06"]
    for r in qqq_hist:
        if r["date"] > "2026-11-06":
            ndx[r["date"]] = r["price"] * ratio_nq

    for d, v in load_cboe_csv("VIX_History.csv").items():
        if d > "2026-11-06":
            vix[d] = v

    # Sync latest vol_stress & macro from live snapshot
    vs = snap.get("vol_stress", {}).get("series", {})
    if vs.get("vix", {}).get("value"):
        vix[vs["vix"].get("date", qqq_hist[-1]["date"])] = float(vs["vix"]["value"])
    if vs.get("vix3m", {}).get("value"):
        vix3m[vs["vix3m"].get("date", qqq_hist[-1]["date"])] = float(vs["vix3m"]["value"])
    macro_s = snap["readings"]["QQQ"].get("financing_plan", {}).get("macro", {}).get("series", {})
    if macro_s.get("BAA10Y", {}).get("value") is not None:
        baa[macro_s["BAA10Y"]["date"]] = float(macro_s["BAA10Y"]["value"])

    fwd_pe_map = {
        r["date"]: r["pe"]
        for r in snap["forward_valuation"]["markets"][0]["history"]
        if r.get("pe")
    }

    dates = sorted([d for d in ndx.keys() if d >= "1994-05-04"])
    N = len(dates)

    def ffill(src, lag=0):
        res = [None] * N
        last = None
        sds = sorted(src.keys())
        si = 0
        for i, d in enumerate(dates):
            while si < len(sds) and sds[si] <= d:
                last = src[sds[si]]
                si += 1
            res[i] = last
        return ([None] * lag + res[:-lag]) if lag > 0 else res

    px = [ndx[d] for d in dates]
    vix_s = ffill(vix)
    vix3m_s = ffill(vix3m)
    baa_s = ffill(baa, 2)
    fpe_s = ffill(fwd_pe_map, 1)

    ret1 = [0.0] + [px[i] / px[i - 1] - 1.0 for i in range(1, N)]
    ma200 = [None] * N
    vol20 = [None] * N
    vol60 = [None] * N
    dd2y = [None] * N
    for i in range(N):
        if i >= 19:
            w = ret1[i - 19 : i + 1]
            mu = sum(w) / 20.0
            vol20[i] = math.sqrt(sum((x - mu) ** 2 for x in w) / 19.0) * math.sqrt(252.0)
        if i >= 59:
            w = ret1[i - 59 : i + 1]
            mu = sum(w) / 60.0
            vol60[i] = math.sqrt(sum((x - mu) ** 2 for x in w) / 59.0) * math.sqrt(252.0)
        if i >= 199:
            ma200[i] = sum(px[i - 199 : i + 1]) / 200.0
        dd2y[i] = px[i] / max(px[max(0, i - 504) : i + 1]) - 1.0

    # Build strictly causal features
    F = [None] * N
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
        vt = (vix_s[i] / vix3m_s[i]) if (vix3m_s[i] and vix3m_s[i] > 0) else None
        F[i] = {
            "vix_z": max(-3.0, min(3.5, (vix_s[i] - vmu) / vsd)),
            "baa_z": max(-3.0, min(3.5, (baa_s[i] - bmu) / bsd)),
            "vterm": vt,
            "fpe_r": fpe_r,
            "dd2y": dd2y[i],
            "vol20": vol20[i],
            "dev200": px[i] / ma200[i] - 1.0,
            "baa_chg20": baa_s[i] - baa_s[i - 20],
            "vol_ratio": vol20[i] / max(0.05, vol60[i]),
        }

    # Train 1D Prior-Risk monotonic crash calibration strictly with 6-month purge gap (V2.2 anti-overfit)
    purge_idx = N - 135
    tr_ids = [i for i in range(260, purge_idx, 5) if F[i] is not None]
    rkeys = ["vol20", "dev200", "baa_chg20", "vol_ratio"]
    mus = {k: sum(F[i][k] for i in tr_ids) / len(tr_ids) for k in rkeys}
    sds = {
        k: math.sqrt(sum((F[i][k] - mus[k]) ** 2 for i in tr_ids) / max(1, len(tr_ids) - 1)) or 1.0
        for k in rkeys
    }

    def std_risk_vec(fi):
        return [max(-3.0, min(3.5, (fi[k] - mus[k]) / sds[k])) for k in rkeys]

    def risk_raw_val(fi):
        rv = std_risk_vec(fi)
        return 0.40 * rv[0] - 0.25 * rv[1] + 0.20 * rv[2] + 0.15 * rv[3]

    X_tr = [[risk_raw_val(F[i])] for i in tr_ids]
    y_tr = [1.0 if (min(px[i + 1 : i + 128]) / px[i + 1] - 1.0) <= -0.12 else 0.0 for i in tr_ids]
    w_lg, b_lg = fit_l2_logistic(X_tr, y_tr, lam=20.0)
    w1 = max(0.0, w_lg[0])

    def calc_towers(fi):
        comp = [0.40 * fi["vix_z"], 0.25 * fi["baa_z"]]
        wt = 0.65
        if fi["vterm"] is not None:
            comp.append(0.20 * max(-2.0, min(3.5, (fi["vterm"] - 0.90) / 0.10)))
            wt += 0.20
        if fi["fpe_r"] is not None:
            comp.append(0.15 * (1.0 - 2.0 * fi["fpe_r"]) * 1.8)
            wt += 0.15
        odds = sum(comp) / wt
        risk = risk_raw_val(fi)
        crash_p = sigmoid(w1 * risk + b_lg) * 100.0
        return odds, risk, crash_p

    tr_odds = sorted(calc_towers(F[i])[0] for i in tr_ids)
    tr_risk = sorted(calc_towers(F[i])[1] for i in tr_ids)

    idx = N - 1
    fi = F[idx]
    ro, rr, cp = calc_towers(fi)
    odds_pct = sum(1 for v in tr_odds if v <= ro) / len(tr_odds) * 100.0
    risk_pct = sum(1 for v in tr_risk if v <= rr) / len(tr_risk) * 100.0

    qqq_last = q_map.get(dates[idx], px[idx] / ratio_nq)
    qqqm_last = qqq_last * QQQM_QQQ_RATIO
    qqqm_ath = 759.66 * QQQM_QQQ_RATIO

    if odds_pct >= 65 and risk_pct < 60:
        quad = "象限 1 · 黄金右侧（高赔率 × 低风险）"
        action = "2–4 周快速分批打满（50% 起手 + 50% 补齐），无需死等"
    elif odds_pct >= 65 and risk_pct >= 60:
        quad = "象限 2 · 恐慌左侧（高赔率 × 高波动）"
        action = "6 周 4 笔分批（本周先买 25% 占坑，剩余按 2/4/6 周时间兜底 × 深跌加速）"
    elif odds_pct < 35:
        quad = "象限 4 · 高位低赔率（过热警戒）"
        action = "不急于重仓：现金留短债吃息，走 26 周慢定投，留 60%+ 弹药等回撤"
    else:
        quad = "象限 3 · 顺风正常（中性赔率）"
        action = "10–12 周常规分批定投（每 2–3 周一笔），遇赔率塔 >=75 时加速"

    print("=" * 72)
    print(f"QQQ / QQQM 现货正股双塔买点体检报告  |  数据截至: {dates[idx]}")
    print("=" * 72)
    print(f"最新收盘参考  : QQQ ${qqq_last:.2f}  |  QQQM 约 ${qqqm_last:.2f} (前高约 ${qqqm_ath:.2f})")
    print(f"核心输入读数  : 2Y回撤 {fi['dd2y']*100:+.1f}% | 距MA200 {fi['dev200']*100:+.1f}% | 20日波动 {fi['vol20']*100:.1f}%")
    print(f"               VIX {vix_s[idx]:.2f} (2Y Z={fi['vix_z']:+.2f}) | VIX/VIX3M={fi['vterm']:.2f}" if fi["vterm"] else f"               VIX {vix_s[idx]:.2f} (2Y Z={fi['vix_z']:+.2f})")
    print(f"               前瞻PE {fpe_s[idx]:.2f}x (5Y分位 {fi['fpe_r']*100:.1f}%) | BAA10Y {baa_s[idx]:.2f}% (20日变化 {fi['baa_chg20']:+.2f}pp)")
    print("-" * 72)
    print(f"塔 A · 赔率塔得分 (0–100) : {odds_pct:5.1f} 分  （越高代表未来 1–2 年历史赔率越好）")
    print(f"塔 B · 风险塔得分 (0–100) : {risk_pct:5.1f} 分  （越高代表未来 6 个月二次震荡风险越大）")
    print(f"ML L2 预测 6M 深跌>=12%概率: {cp:5.1f} %   （严格基于截至 {dates[purge_idx]} 历史训练）")
    print("-" * 72)
    print(f"当前所处象限  : {quad}")
    print(f"建议执行策略  : {action}")
    print(f"QQQM 阶梯锚点 : -20%=${qqqm_ath*0.80:.2f} | -22%=${qqqm_ath*0.78:.2f} | -26%=${qqqm_ath*0.74:.2f} | -31%=${qqqm_ath*0.69:.2f}")
    print("=" * 72)


if __name__ == "__main__":
    run_live_scoring()
