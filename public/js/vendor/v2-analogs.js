"use strict";

(() => {
  // 40-year unconditional NDX/QQQ base rates (computed from 10,124 local trading days)
  const ANALOG_BASE_RATES = {
    d60:  {ev: 3.97,  wr: 69.7, muPos: 6.72,  muNeg: 2.74, omega: 2.45, p20: -3.9, p80: 11.9, neffBase: 168.7},
    d120: {ev: 8.17,  wr: 74.9, muPos: 11.45, muNeg: 3.29, omega: 3.48, p20: -3.5, p80: 19.0, neffBase: 83.9},
    d250: {ev: 17.73, wr: 82.5, muPos: 21.78, muNeg: 4.04, omega: 5.39, p20: 1.9,  p80: 36.0, neffBase: 39.7},
  };

  function computeAnalogExpectancy(analogs, opts = {}) {
    const list = Array.isArray(analogs) ? analogs : [];
    const kappa = Number.isFinite(opts.kappa) && opts.kappa >= 0 ? opts.kappa : 10;
    const rbp = opts.mahalanobisRbp && opts.mahalanobisRbp.horizons ? opts.mahalanobisRbp : null;
    const horizons = [
      {key: "d60", label: "未来 60 交易日（~3个月）", short: "+60日"},
      {key: "d120", label: "未来 120 交易日（~6个月 · 主窗）", short: "+120日"},
      {key: "d250", label: "未来 250 交易日（~1年 · 参考）", short: "+250日"},
    ];
    const calcBucket = field => {
      const items = [];
      for (const a of list) {
        const v = a?.forward?.[field];
        if (!Number.isFinite(v)) continue;
        const rawW = Number(a?.scores?.total);
        const w = Number.isFinite(rawW) && rawW > 0 ? rawW : 1;
        const label = a?.short_label || a?.title || a?.label || a?.end_date || a?.start_date || (a?.rank ? `#${a.rank}` : "样本");
        const title = a?.title || label;
        const endDate = a?.end_date || "";
        const scoreTotal = Number.isFinite(rawW) ? Number(rawW.toFixed(1)) : null;
        const summary = a?.outcome_summary || "";
        items.push({v, w, label, title, endDate, scoreTotal, summary, maxDd: Number.isFinite(a?.forward?.max_dd) ? a.forward.max_dd : null});
      }
      if (!items.length) return null;
      const n = items.length;
      const sumW = items.reduce((s, x) => s + x.w, 0);
      const weightedEv = items.reduce((s, x) => s + x.v * x.w, 0) / sumW;
      const simpleMean = items.reduce((s, x) => s + x.v, 0) / n;
      const wins = items.filter(x => x.v > 0).map(x => x.v);
      const losses = items.filter(x => x.v <= 0).map(x => x.v);
      const winRate = (wins.length / n) * 100;
      const weightedWr = (items.filter(x => x.v > 0).reduce((s, x) => s + x.w, 0) / sumW) * 100;
      const avgWin = wins.length ? wins.reduce((s, x) => s + x, 0) / wins.length : null;
      const avgLoss = losses.length ? losses.reduce((s, x) => s + x, 0) / losses.length : null;
      const payoffRatio = avgWin !== null && avgLoss !== null && avgLoss < 0
        ? avgWin / Math.abs(avgLoss)
        : (avgWin !== null && losses.length === 0 ? null : 0);

      // Similarity-weighted Omega(0) components: E[max(R,0)] and E[max(-R,0)]
      const muPos = items.reduce((s, x) => s + (x.v > 0 ? x.v * x.w : 0), 0) / sumW;
      const muNeg = items.reduce((s, x) => s + (x.v < 0 ? Math.abs(x.v) * x.w : 0), 0) / sumW;
      const rawOmega = muNeg > 1e-9 ? muPos / muNeg : (muPos > 0 ? null : 0);

      // Prefer 30Y OOS-validated State Street Mahalanobis continuous kernel when available; fallback to Top-6 EB
      const rbpH = rbp?.horizons?.[field] || null;
      const prior = ANALOG_BASE_RATES[field] || ANALOG_BASE_RATES.d120;
      const fallbackShrinkW = kappa > 0 ? n / (n + kappa) : 1;
      const fallbackSMuPos = fallbackShrinkW * muPos + (1 - fallbackShrinkW) * prior.muPos;
      const fallbackSMuNeg = fallbackShrinkW * muNeg + (1 - fallbackShrinkW) * prior.muNeg;
      const fallbackShrunkEv = fallbackSMuPos - fallbackSMuNeg;
      const fallbackShrunkWr = fallbackShrinkW * weightedWr + (1 - fallbackShrinkW) * prior.wr;
      const fallbackShrunkOmega = fallbackSMuNeg > 1e-9 ? fallbackSMuPos / fallbackSMuNeg : (fallbackSMuPos > 0 ? null : 0);

      const useRbp = Boolean(rbpH && Number.isFinite(rbpH.ev));
      const engineMode = useRbp ? "mahalanobis" : "top6_eb";
      const shrunkEv = useRbp ? rbpH.ev : fallbackShrunkEv;
      const shrunkWr = useRbp ? rbpH.win_rate : fallbackShrunkWr;
      const shrunkOmega = useRbp ? rbpH.omega : fallbackShrunkOmega;
      const priorEv = useRbp ? rbpH.base_ev : prior.ev;
      const priorWr = useRbp ? rbpH.base_wr : prior.wr;
      const priorOmega = useRbp ? rbpH.base_omega : prior.omega;
      const neff = useRbp ? rbpH.n_eff : n;
      const shrinkWeight = useRbp ? rbpH.eb_weight : fallbackShrinkW;

      const sorted = items.map(x => x.v).sort((a, b) => a - b);
      const tailK = Math.min(2, sorted.length);
      const worst2Avg = sorted.slice(0, tailK).reduce((s, x) => s + x, 0) / tailK;
      const worst = sorted[0];
      const best = sorted[sorted.length - 1];
      const ddItems = items.filter(x => x.maxDd !== null);
      const ddW = ddItems.reduce((s, x) => s + x.w, 0);
      const weightedMaxDd = ddItems.length ? ddItems.reduce((s, x) => s + x.maxDd * x.w, 0) / ddW : null;
      return {
        field, n, neff: Number(neff.toFixed(1)), kappa, engineMode,
        winCount: wins.length, lossCount: losses.length,
        winRate: Number(winRate.toFixed(1)),
        weightedEv: Number(weightedEv.toFixed(2)),
        simpleMean: Number(simpleMean.toFixed(2)),
        avgWin: avgWin !== null ? Number(avgWin.toFixed(2)) : null,
        avgLoss: avgLoss !== null ? Number(avgLoss.toFixed(2)) : null,
        payoffRatio: payoffRatio !== null ? Number(payoffRatio.toFixed(2)) : null,
        muPos: Number((useRbp ? rbpH.mu_pos : muPos).toFixed(2)),
        muNeg: Number((useRbp ? rbpH.mu_neg : muNeg).toFixed(2)),
        rawOmega: rawOmega !== null ? Number(rawOmega.toFixed(2)) : null,
        priorEv: Number(priorEv.toFixed(2)),
        priorWr: Number(priorWr.toFixed(1)),
        priorOmega: priorOmega !== null ? Number(priorOmega.toFixed(2)) : null,
        shrinkWeight: Number(shrinkWeight.toFixed(3)),
        shrunkEv: Number(shrunkEv.toFixed(2)),
        shrunkWr: Number(shrunkWr.toFixed(1)),
        shrunkOmega: shrunkOmega !== null ? Number(shrunkOmega.toFixed(2)) : null,
        condStd: useRbp ? rbpH.cond_std : null,
        p10: useRbp ? rbpH.p10 : null,
        p25: useRbp ? rbpH.p25 : null,
        p50: useRbp ? rbpH.p50 : null,
        p75: useRbp ? rbpH.p75 : null,
        expectedMaxDd: useRbp ? rbpH.expected_max_dd : weightedMaxDd,
        baseMaxDd: useRbp ? rbpH.base_max_dd : null,
        tailDdP10: useRbp ? rbpH.tail_dd_p10 : null,
        crashThr: useRbp ? rbpH.crash_thr : null,
        crashProb: useRbp ? rbpH.crash_prob : null,
        baseCrashProb: useRbp ? rbpH.base_crash_prob : null,
        allPositive: wins.length === n,
        worst2Avg: Number(worst2Avg.toFixed(2)),
        worst: Number(worst.toFixed(2)),
        best: Number(best.toFixed(2)),
        weightedMaxDd: weightedMaxDd !== null ? Number(weightedMaxDd.toFixed(2)) : null,
        samples: items.map(x => ({
          label: x.label,
          title: x.title,
          endDate: x.endDate,
          scoreTotal: x.scoreTotal,
          summary: x.summary,
          maxDd: x.maxDd,
          v: Number(x.v.toFixed(2)),
          normW: Number((x.w / sumW).toFixed(3)),
        })),
      };
    };
    const buckets = {};
    for (const h of horizons) {
      const b = calcBucket(h.key);
      if (b) buckets[h.key] = {...h, ...b};
    }
    const primary = buckets.d120 || buckets.d60 || null;
    const reliability = rbp?.reliability || null;
    const nearest6 = rbp?.nearest6 || null;
    let verdict = "";
    let tone = "neutral";
    if (primary) {
      const omText = primary.shrunkOmega !== null ? `核 Ω ${primary.shrunkOmega.toFixed(2)}` : "Ω —";
      const rrText = primary.allPositive
        ? "全部样本均收正（无亏损样本）"
        : Number.isFinite(primary.payoffRatio) ? `赔率比 ${primary.payoffRatio.toFixed(2)}x` : "无盈利样本";
      if (primary.engineMode === "mahalanobis" && reliability) {
        const crashDelta = (primary.crashProb !== null && primary.baseCrashProb !== null)
          ? Number((primary.crashProb - primary.baseCrashProb).toFixed(1)) : 0;
        const ddTxt = `马氏尾部测算（30 年盲测显著强项）显示未来 120 日预期最大回撤 ${primary.expectedMaxDd?.toFixed(1)}%、发生 ≤${primary.crashThr}% 大跌的概率为 ${primary.crashProb?.toFixed(1)}%（历史基准 ${primary.baseCrashProb?.toFixed(1)}%${crashDelta >= 2 ? "，明显偏高" : ""}）`;
        if (reliability.tone === "danger") {
          tone = "danger";
          verdict = `⚠ 先例盲区警示：当前 7 维马氏动荡度高达 ${reliability.turbulence.toFixed(2)}（历史 ${reliability.turbulence_pct}% 分位，最近 6 例距离 ${reliability.nn_mahal.toFixed(2)} 位于 ${reliability.nn_mahal_pct}% 分位），属历史上极罕见的极端高噪状态！马氏连续核给出主窗 EV ${primary.shrunkEv >= 0 ? "+" : ""}${primary.shrunkEv.toFixed(1)}%（${omText} · 胜率 ${primary.shrunkWr}% · 离散 ±${primary.condStd}%）。${ddTxt}。我的参谋意见：盲区环境下历史点预测误差常放大 2 倍以上，严禁凭历史均值抄底或上杠杆，死守右侧机械买点。`;
        } else if (reliability.tone === "warn" || primary.shrunkEv < 0) {
          tone = "warn";
          verdict = `当前马氏动荡度 ${reliability.turbulence.toFixed(2)}（历史 ${reliability.turbulence_pct}% 分位），处偏罕见过渡带；马氏连续核主窗 EV ${primary.shrunkEv >= 0 ? "+" : ""}${primary.shrunkEv.toFixed(1)}%（${omText} · 胜率 ${primary.shrunkWr}%），冷静纠偏了 Top ${primary.n} 原始均值 ${primary.weightedEv >= 0 ? "+" : ""}${primary.weightedEv.toFixed(1)}%。${ddTxt}。建议重点防二次探底，不提前抢跑。`;
        } else {
          tone = "ok";
          const gapRaw = primary.weightedEv - primary.shrunkEv;
          const deHype = Math.abs(gapRaw) >= 3
            ? `（直接挤掉了 Top ${primary.n} 原始 ${primary.weightedEv >= 0 ? "+" : ""}${primary.weightedEv.toFixed(1)}% / ${primary.winRate}% 胜率的小样本虚高水分！）`
            : `（与 Top ${primary.n} 原始 ${primary.weightedEv >= 0 ? "+" : ""}${primary.weightedEv.toFixed(1)}% 方向一致）`;
          verdict = `先例可靠（动荡度 ${reliability.turbulence.toFixed(2)} · 核有效周期 Neff = ${primary.neff}）：40 年马氏连续核主窗 EV ${primary.shrunkEv >= 0 ? "+" : ""}${primary.shrunkEv.toFixed(1)}%（${omText} · 胜率 ${primary.shrunkWr}% · 离散 ±${primary.condStd}%）${deHype}。${ddTxt}。我的参谋意见：中长期底仓赔率稳健，但大涨前仍有常态级别二次回踩风险，现货拿稳、两融执行仍死守顶部主开关。`;
        }
      } else if (primary.weightedEv < 0) {
        tone = "danger";
        verdict = primary.winRate >= 50
          ? `警惕“高胜率负期望”陷阱：主窗原始胜率虽有 ${primary.winRate}%，但最差 2 例均值高达 ${primary.worst2Avg.toFixed(1)}%，拉低 6 例原始 EV 至 ${primary.weightedEv.toFixed(1)}%（经贝叶斯收缩至 ${primary.shrunkEv >= 0 ? "+" : ""}${primary.shrunkEv.toFixed(1)}% · ${omText}），严禁重仓左侧博反弹。`
          : `主窗 6 例原始加权期望为负（${primary.weightedEv.toFixed(1)}%，${rrText}），收缩后仅 ${primary.shrunkEv >= 0 ? "+" : ""}${primary.shrunkEv.toFixed(1)}%（${omText}），历史相似环境下行风险占主导，保持防守耐心。`;
      } else if (primary.payoffRatio !== null && primary.payoffRatio < 1.0 && primary.worst2Avg <= -10) {
        tone = "warn";
        verdict = `主窗收缩稳健 EV ${primary.shrunkEv >= 0 ? "+" : ""}${primary.shrunkEv.toFixed(1)}%（原始 +${primary.weightedEv.toFixed(1)}% · ${omText}），但原始赔率比偏低（${primary.payoffRatio.toFixed(2)}x）且最差 2 例均值 ${primary.worst2Avg.toFixed(1)}%，属“小赢大亏”左尾结构，严控仓位。`;
      } else {
        tone = "ok";
        verdict = `主窗经贝叶斯收缩稳健 EV ${primary.shrunkEv >= 0 ? "+" : ""}${primary.shrunkEv.toFixed(1)}%（${omText} · 收缩胜率 ${primary.shrunkWr}%；Top ${primary.n} 原始 +${primary.weightedEv.toFixed(1)}% 占 ${Math.round(primary.shrinkWeight * 100)}% 权重，40 年基准 +${primary.priorEv.toFixed(1)}% 占 ${Math.round((1 - primary.shrinkWeight) * 100)}%）。我的参谋意见：虽然当前最像的 ${primary.n} 个历史阶段整体偏乐观，但绝不可因此放松风控或提前盲目加杠杆——一方面 ${primary.n} 个案例样本量太小，另一方面这批样本在大涨前平均仍会先二次探底 ${primary.weightedMaxDd !== null ? primary.weightedMaxDd.toFixed(1) + "%" : "—"}；适合拿来增强现货定力，执行节奏仍须死守主开关。`;
      }
    }
    return {buckets, primary, verdict, tone, kappa, engineMode: primary?.engineMode || "top6_eb", reliability, nearest6};
  }

  if (typeof module === "object" && module.exports) {
    module.exports = {computeAnalogExpectancy};
  }
  if (typeof window !== "undefined") {
    window.computeAnalogExpectancy = computeAnalogExpectancy;
  }
  if (typeof document === "undefined") return;

  const root = document.getElementById("v2-analogs-root");
  if (!root) return;

  const fmtPct = (v, digits = 1) => {
    if (!Number.isFinite(v)) return "—";
    const sign = v > 0 ? "+" : v < 0 ? "−" : "";
    return `${sign}${Math.abs(v).toFixed(digits)}%`;
  };

  const fmtNum = (v, digits = 2, suffix = "") => {
    if (!Number.isFinite(v)) return "—";
    const sign = v < 0 ? "−" : "";
    return `${sign}${Math.abs(v).toFixed(digits)}${suffix}`;
  };

  const fmtPrice = (v, asset) => {
    if (!Number.isFinite(v)) return "—";
    const prefix = asset?.price_prefix || "";
    const dec = Number.isFinite(asset?.price_decimals) ? asset.price_decimals : 0;
    const formatted = dec > 0
      ? v.toLocaleString("en-US", {minimumFractionDigits: dec, maximumFractionDigits: dec})
      : Math.round(v).toLocaleString("en-US");
    return `${prefix}${formatted}`;
  };

  const escapeHtml = s => String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

  const toneClass = v => (!Number.isFinite(v) ? "" : v > 0 ? "pos" : v < 0 ? "neg" : "");

  const catalystColor = tone => (
    tone === "danger" ? "var(--danger)" : tone === "ok" ? "var(--ok)" : "var(--warn)"
  );

  const state = {
    assetKey: "NDX",
    windowKey: "120",
    selectedRank: 1,
    showAllPeers: false,
    showCatalysts: true,
    catalystCategory: "all",
    activeCatalystId: null,
    selectedRecoveryKey: null,
  };

  function getRootData() {
    return window.wealthGuideAnalogs || null;
  }

  function getAssetData() {
    const data = getRootData();
    if (!data) return null;
    if (data.assets && data.assets[state.assetKey]) {
      return data.assets[state.assetKey];
    }
    if (data.assets && data.assets.NDX) {
      return data.assets.NDX;
    }
    return data;
  }

  function renderChartSVG(winData, selectedAnalog, showAllPeers, showCatalysts, chartEvents, activeCatId, asset) {
    const W = 920;
    const H = 352;
    const pad = {top: 24, right: 72, bottom: 36, left: 58};
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const pastX = winData.past_offsets;
    const fwdX = winData.fwd_offsets;
    const minX = pastX[0];
    const maxX = fwdX[fwdX.length - 1];

    const yVals = [0];
    const pushArr = arr => {
      for (const v of arr) if (Number.isFinite(v)) yVals.push(v);
    };
    pushArr(winData.current_past);
    pushArr(selectedAnalog.past);
    pushArr(selectedAnalog.fwd);
    pushArr(winData.envelope.p25);
    pushArr(winData.envelope.p75);
    if (showAllPeers) {
      for (const a of winData.analogs) {
        pushArr(a.past);
        pushArr(a.fwd);
      }
    }

    let rawMin = Math.min(...yVals);
    let rawMax = Math.max(...yVals);
    const span = Math.max(12, rawMax - rawMin);
    const minY = Math.floor((rawMin - span * 0.14) / 5) * 5;
    const maxY = Math.ceil((rawMax + span * 0.12) / 5) * 5;

    const xToPx = x => pad.left + ((x - minX) / (maxX - minX)) * plotW;
    const yToPx = y => pad.top + ((maxY - y) / (maxY - minY)) * plotH;

    const buildPath = (xs, ys) => {
      let d = "";
      for (let i = 0; i < xs.length; i++) {
        if (!Number.isFinite(ys[i])) continue;
        const cmd = d ? "L" : "M";
        d += `${cmd}${xToPx(xs[i]).toFixed(1)},${yToPx(ys[i]).toFixed(1)}`;
      }
      return d;
    };

    const buildBandPolygon = (xs, upper, lower) => {
      const topPts = [];
      const botPts = [];
      for (let i = 0; i < xs.length; i++) {
        if (!Number.isFinite(upper[i]) || !Number.isFinite(lower[i])) continue;
        const px = xToPx(xs[i]).toFixed(1);
        topPts.push(`${px},${yToPx(upper[i]).toFixed(1)}`);
        botPts.unshift(`${px},${yToPx(lower[i]).toFixed(1)}`);
      }
      return [...topPts, ...botPts].join(" ");
    };

    const stepCandidates = [5, 10, 15, 20, 25, 30];
    const yStep = stepCandidates.find(s => (maxY - minY) / s <= 6) || 30;
    const yTicks = [];
    for (let y = Math.ceil(minY / yStep) * yStep; y <= maxY; y += yStep) yTicks.push(y);

    const xTicks = winData.window === 60
      ? [-60, -40, -20, 0, 20, 60, 100, 120]
      : winData.window === 120
        ? [-120, -80, -40, 0, 20, 60, 100, 120]
        : [-250, -180, -120, -60, 0, 20, 60, 100, 120];

    const xZero = xToPx(0);
    const yZero = yToPx(0);

    let peersSvg = "";
    if (showAllPeers) {
      for (const peer of winData.analogs) {
        if (peer.rank === selectedAnalog.rank) continue;
        peersSvg += `<path d="${buildPath(pastX, peer.past)}" fill="none" stroke="var(--muted)" stroke-opacity="0.28" stroke-width="1.25" />`;
        peersSvg += `<path d="${buildPath(fwdX, peer.fwd)}" fill="none" stroke="var(--muted)" stroke-opacity="0.24" stroke-width="1.25" stroke-dasharray="3 3" />`;
      }
    }

    // Clean numbered PAST catalyst badges on LEFT historical zone (-W .. 0), multi-row collision-free
    let catalystsSvg = "";
    if (showCatalysts && chartEvents.length) {
      const baseY = H - pad.bottom;
      const rowLastPx = [-999, -999, -999, -999];
      chartEvents.forEach((ev, idx) => {
        const px = xToPx(ev.trading_day);
        const col = catalystColor(ev.tone);
        const isActive = ev.id === activeCatId;
        let row = rowLastPx.findIndex(last => px - last >= 20);
        if (row < 0) row = rowLastPx.length - 1;
        rowLastPx[row] = px;
        const cy = baseY - 11 - row * 18;
        catalystsSvg += `
          <g class="analog-catalyst-pin${isActive ? " is-active" : ""}" data-cat-id="${escapeHtml(ev.id)}">
            <line class="pin-guide" x1="${px.toFixed(1)}" y1="${pad.top + 18}" x2="${px.toFixed(1)}" y2="${(cy - 8).toFixed(1)}"
              stroke="${col}" stroke-opacity="${isActive ? "0.85" : "0.26"}" stroke-width="${isActive ? "1.6" : "1"}" stroke-dasharray="${isActive ? "" : "2 3"}" />
            <g class="pin-badge">
              <circle cx="${px.toFixed(1)}" cy="${cy.toFixed(1)}" r="8" fill="${col}" stroke="var(--card-solid)" stroke-width="${isActive ? "2" : "1.5"}" />
              <text x="${px.toFixed(1)}" y="${(cy + 3.4).toFixed(1)}" text-anchor="middle"
                fill="#0b1215" font-size="9.5" font-weight="800" font-family="var(--numbers)">${idx + 1}</text>
            </g>
            <title>${idx + 1}. ${escapeHtml(ev.date_display)} · ${escapeHtml(ev.title)}</title>
          </g>
        `;
      });
    }

    const bandPts = buildBandPolygon(fwdX, winData.envelope.p75, winData.envelope.p25);
    const p75Path = buildPath(fwdX, winData.envelope.p75);
    const p50Path = buildPath(fwdX, winData.envelope.p50);
    const p25Path = buildPath(fwdX, winData.envelope.p25);
    const curPath = buildPath(pastX, winData.current_past);
    const anaPastPath = buildPath(pastX, selectedAnalog.past);
    const anaFwdPath = buildPath(fwdX, selectedAnalog.fwd);

    const endX = xToPx(fwdX[fwdX.length - 1]);
    const endAnaY = yToPx(selectedAnalog.fwd[selectedAnalog.fwd.length - 1]);
    const endMedY = yToPx(winData.envelope.p50[winData.envelope.p50.length - 1]);
    const clampEndY = y => Math.max(pad.top + 10, Math.min(H - pad.bottom - 8, y));
    let lblAnaY = clampEndY(endAnaY);
    let lblMedY = clampEndY(endMedY);
    if (Math.abs(lblAnaY - lblMedY) < 18) {
      const mid = (lblAnaY + lblMedY) / 2;
      if (endAnaY <= endMedY) {
        lblAnaY = clampEndY(mid - 9);
        lblMedY = clampEndY(lblAnaY + 18);
      } else {
        lblMedY = clampEndY(mid - 9);
        lblAnaY = clampEndY(lblMedY + 18);
      }
    }
    const assetName = escapeHtml(asset?.name || "纳指 100");

    return {
      meta: {W, H, pad, minX, maxX, minY, maxY, xToPx, yToPx},
      svg: `
      <svg class="analogs-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="当前${assetName}趋势线与历史最相似阶段叠加及未来情景推演图">
        <rect x="${xZero.toFixed(1)}" y="${pad.top}" width="${(W - pad.right - xZero).toFixed(1)}" height="${plotH}" fill="var(--accent)" fill-opacity="0.035" />

        ${yTicks.map(y => {
          const py = yToPx(y).toFixed(1);
          const isZero = y === 0;
          return `
            <line x1="${pad.left}" y1="${py}" x2="${W - pad.right}" y2="${py}"
              stroke="${isZero ? "var(--ink-2)" : "var(--line)"}"
              stroke-opacity="${isZero ? "0.35" : "1"}"
              stroke-dasharray="${isZero ? "4 4" : ""}" />
            <text x="${pad.left - 8}" y="${(Number(py) + 4).toFixed(1)}" text-anchor="end"
              fill="var(--muted)" font-size="11" font-family="var(--numbers)">${y > 0 ? "+" + y : y}%</text>
          `;
        }).join("")}

        <line x1="${xZero.toFixed(1)}" y1="${pad.top}" x2="${xZero.toFixed(1)}" y2="${H - pad.bottom}"
          stroke="var(--ink-2)" stroke-opacity="0.48" stroke-width="1.2" stroke-dasharray="4 3" />
        <text x="${(xZero - 6).toFixed(1)}" y="${pad.top + 12}" text-anchor="end"
          fill="var(--muted)" font-size="11" font-weight="600">← 历史拟合区 (${winData.window}日)</text>
        <text x="${(xZero + 6).toFixed(1)}" y="${pad.top + 12}" text-anchor="start"
          fill="var(--accent)" font-size="11" font-weight="600">后续情景推演区 (+120日) →</text>

        ${xTicks.map(x => {
          const px = xToPx(x).toFixed(1);
          const lbl = x === 0 ? "T=0 (今)" : x > 0 ? `+${x}d` : `${x}d`;
          return `
            <line x1="${px}" y1="${H - pad.bottom}" x2="${px}" y2="${H - pad.bottom + 4}" stroke="var(--line)" />
            <text x="${px}" y="${H - 12}" text-anchor="middle"
              fill="${x === 0 ? "var(--ink)" : "var(--muted)"}"
              font-weight="${x === 0 ? "700" : "400"}"
              font-size="11" font-family="var(--numbers)">${lbl}</text>
          `;
        }).join("")}

        <polygon points="${bandPts}" fill="var(--accent)" fill-opacity="0.14" />
        <path d="${p75Path}" fill="none" stroke="var(--ok)" stroke-opacity="0.45" stroke-width="1.1" stroke-dasharray="2 3" />
        <path d="${p25Path}" fill="none" stroke="var(--danger)" stroke-opacity="0.45" stroke-width="1.1" stroke-dasharray="2 3" />

        ${peersSvg}

        <path d="${p50Path}" fill="none" stroke="var(--warn)" stroke-width="2" stroke-dasharray="6 4" />

        <path d="${anaPastPath}" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-opacity="0.92" />
        <path d="${anaFwdPath}" fill="none" stroke="var(--accent)" stroke-width="2.4" stroke-dasharray="5 3" />

        <path d="${curPath}" fill="none" stroke="var(--ink)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />

        <circle cx="${xZero.toFixed(1)}" cy="${yZero.toFixed(1)}" r="4.5" fill="var(--card-solid)" stroke="var(--ink)" stroke-width="2.5" />

        <circle cx="${endX.toFixed(1)}" cy="${endAnaY.toFixed(1)}" r="3.5" fill="var(--accent)" />
        <text x="${(endX + 7).toFixed(1)}" y="${(lblAnaY + 4).toFixed(1)}"
          fill="var(--accent)" font-size="11" font-weight="700" font-family="var(--numbers)">${fmtPct(selectedAnalog.fwd[selectedAnalog.fwd.length - 1])}</text>

        <circle cx="${endX.toFixed(1)}" cy="${endMedY.toFixed(1)}" r="3" fill="var(--warn)" />
        <text x="${(endX + 7).toFixed(1)}" y="${(lblMedY + 4).toFixed(1)}"
          fill="var(--warn)" font-size="11" font-weight="700" font-family="var(--numbers)">${fmtPct(winData.envelope.p50[winData.envelope.p50.length - 1])}</text>

        <line class="analog-hover-line" x1="0" y1="${pad.top}" x2="0" y2="${H - pad.bottom}"
          stroke="var(--ink-2)" stroke-opacity="0.45" stroke-width="1" stroke-dasharray="2 2" visibility="hidden" />
        <circle class="analog-hover-dot-a" cx="0" cy="0" r="4" fill="var(--accent)" stroke="var(--card-solid)" stroke-width="1.5" visibility="hidden" />
        <circle class="analog-hover-dot-b" cx="0" cy="0" r="4" fill="var(--ink)" stroke="var(--card-solid)" stroke-width="1.5" visibility="hidden" />
        <rect class="analog-hover-overlay" x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}" fill="transparent" style="cursor:crosshair;" />

        ${catalystsSvg}
      </svg>`
    };
  }

  function interpolateAt(xs, ys, targetX) {
    if (targetX < xs[0] || targetX > xs[xs.length - 1]) return null;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < xs.length; i++) {
      const dist = Math.abs(xs[i] - targetX);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    return {x: xs[bestIdx], y: ys[bestIdx]};
  }

  function renderCatalystDetailHtml(ev, idxNum, ticker) {
    if (!ev) return "";
    const retChip = Number.isFinite(ev.day_ret)
      ? `<span class="analog-fwd-chip ${toneClass(ev.day_ret)}">${escapeHtml(ticker)} 当日 ${fmtPct(ev.day_ret)}</span>`
      : "";
    const src2 = ev.source_url_2
      ? `<a class="analogs-cat-src" href="${escapeHtml(ev.source_url_2)}" target="_blank" rel="noopener noreferrer">${escapeHtml(ev.source_label_2 || "来源2")} ↗</a>`
      : "";
    return `
      <div class="analogs-cat-detail-main">
        <div class="analogs-cat-detail-title">
          <span class="analogs-cat-pill-num tone-${escapeHtml(ev.tone)}">${idxNum}</span>
          <span>${escapeHtml(ev.date_display)}（T${ev.trading_day} 交易日）· ${escapeHtml(ev.title)}</span>
          <span class="chip ${escapeHtml(ev.tone)}">${escapeHtml(ev.impact)}</span>
          ${retChip}
        </div>
        <div>${escapeHtml(ev.watch)}</div>
      </div>
      <div class="analogs-cat-detail-links">
        <a class="analogs-cat-src" href="${escapeHtml(ev.source_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(ev.source_label)} ↗</a>
        ${src2}
      </div>
    `;
  }

  function renderDrawdownRecoverySection(ddRec, asset, selectedKey) {
    if (!ddRec || !Array.isArray(ddRec.episodes) || !ddRec.episodes.length) return "";
    const eps = ddRec.episodes;
    const cur = ddRec.current || {};
    const sum = ddRec.summary || {};
    const cs = ddRec.credit_split || {};
    const calm = cs.calm || {};
    const stressed = cs.stressed || {};
    const activeEp = eps.find(e => e.key === selectedKey) || eps[eps.length - 1];
    const activeKey = activeEp.key;
    const offsets = ddRec.path_offsets || [];
    const medPath = ddRec.median_path || [];

    // Build Drawdown-to-ATH Recovery Path SVG (Y: 0% down to min DD, X: 0..250d)
    const W = 920;
    const H = 278;
    const pad = {top: 26, right: 96, bottom: 34, left: 66};
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;
    const minX = 0;
    const maxX = offsets[offsets.length - 1] || 250;
    let minY = -45;
    for (const e of eps) {
      for (const v of (e.dd_path || [])) {
        if (Number.isFinite(v) && v < minY) minY = v;
      }
    }
    minY = Math.max(-90, Math.floor((minY - 5) / 10) * 10);
    const maxY = 5;
    const xToPx = x => pad.left + ((x - minX) / (maxX - minX)) * plotW;
    const yToPx = y => pad.top + ((maxY - y) / (maxY - minY)) * plotH;
    const buildPath = ys => {
      let d = "";
      for (let i = 0; i < offsets.length; i++) {
        const v = ys[i];
        if (!Number.isFinite(v)) continue;
        d += `${d ? "L" : "M"}${xToPx(offsets[i]).toFixed(1)},${yToPx(v).toFixed(1)}`;
      }
      return d;
    };

    const yStep = minY <= -70 ? 20 : 15;
    const yTicks = [0];
    for (let y = -yStep; y >= minY; y -= yStep) yTicks.push(y);
    const xTicks = [0, 30, 60, 120, 180, 250];
    const curDotX = xToPx(0);
    const curDotY = yToPx(Math.max(minY, cur.current_dd ?? ddRec.threshold_dd));

    const epColor = tone => (tone === "ok" ? "var(--ok)" : tone === "danger" ? "var(--danger)" : "var(--warn)");
    // Render inactive paths first, then active path on top so it's never occluded
    const orderedEps = [...eps.filter(e => e.key !== activeKey), activeEp];
    const pathsSvg = orderedEps.map(e => {
      const isAct = e.key === activeKey;
      const col = epColor(e.tone);
      return `
        <g class="dd-ep-group${isAct ? " is-active" : ""}" data-dd-key="${escapeHtml(e.key)}">
          <path class="dd-ep-path" d="${buildPath(e.dd_path || [])}" fill="none" stroke="${col}"
            stroke-width="${isAct ? "3" : "1.45"}" stroke-opacity="${isAct ? "0.98" : "0.34"}" />
          <title>${escapeHtml(e.label)}（${escapeHtml(e.regime)}）：续跌 ${fmtPct(e.further_dd)}，回本 ${e.days_to_recovery ? e.days_to_recovery + "日" : "未修复"}</title>
        </g>
      `;
    }).join("");

    // Collision-free right-edge endpoint labels (active episode + median)
    const actEndVal = activeEp.dd_path?.[activeEp.dd_path.length - 1];
    const medEndVal = medPath[medPath.length - 1];
    const rightLabels = [];
    if (Number.isFinite(actEndVal)) {
      rightLabels.push({
        id: "act",
        rawY: yToPx(actEndVal),
        y: yToPx(actEndVal),
        color: epColor(activeEp.tone),
        text: `${activeEp.key.slice(0, 4)} ${actEndVal === 0 ? "已回本" : fmtPct(actEndVal)}`,
      });
    }
    if (Number.isFinite(medEndVal)) {
      rightLabels.push({
        id: "med",
        rawY: yToPx(medEndVal),
        y: yToPx(medEndVal),
        color: "var(--ink)",
        text: `中位 ${medEndVal === 0 ? "已回本" : fmtPct(medEndVal)}`,
      });
    }
    rightLabels.sort((a, b) => a.rawY - b.rawY);
    const minLabelY = pad.top + 8;
    const maxLabelY = H - pad.bottom - 6;
    if (rightLabels.length === 2) {
      const minGap = 18;
      if (rightLabels[1].y - rightLabels[0].y < minGap) {
        const mid = (rightLabels[0].rawY + rightLabels[1].rawY) / 2;
        rightLabels[0].y = Math.max(minLabelY, Math.min(maxLabelY - minGap, mid - minGap / 2));
        rightLabels[1].y = rightLabels[0].y + minGap;
      } else {
        rightLabels[0].y = Math.max(minLabelY, Math.min(maxLabelY, rightLabels[0].y));
        rightLabels[1].y = Math.max(minLabelY, Math.min(maxLabelY, rightLabels[1].y));
      }
    } else if (rightLabels.length === 1) {
      rightLabels[0].y = Math.max(minLabelY, Math.min(maxLabelY, rightLabels[0].y));
    }
    const endX = xToPx(maxX);
    const rightLabelsSvg = rightLabels.map(lbl => `
      <circle cx="${endX.toFixed(1)}" cy="${lbl.rawY.toFixed(1)}" r="3.2" fill="${lbl.color}" />
      <line x1="${(endX + 3).toFixed(1)}" y1="${lbl.rawY.toFixed(1)}" x2="${(endX + 9).toFixed(1)}" y2="${lbl.y.toFixed(1)}" stroke="${lbl.color}" stroke-opacity="0.55" stroke-width="1" />
      <text x="${(endX + 12).toFixed(1)}" y="${(lbl.y + 3.8).toFixed(1)}" fill="${lbl.color}" font-size="11" font-weight="700" font-family="var(--numbers)">${lbl.text}</text>
    `).join("");

    // Opaque pill badge for today's DD marker so it never collides with curves
    const curTagText = `今日 ${fmtPct(cur.current_dd)}`;
    const curPillW = 86;
    const curPillH = 20;
    const curPillX = curDotX + 10;
    const curPillY = Math.max(pad.top + 4, Math.min(H - pad.bottom - curPillH - 4, curDotY - curPillH - 7));

    const fmtDaysMonths = (d, m) => (Number.isFinite(d) ? `${d} 日` + (Number.isFinite(m) ? ` (~${m >= 24 ? (m / 12).toFixed(1) + "年" : m.toFixed(1) + "月"})` : "") : "—");
    const ddReadout = `当前高亮轨迹：<strong>${escapeHtml(activeEp.label)}</strong>（${escapeHtml(activeEp.regime)}）· 触及后最大续跌 <strong style="color:var(--danger)">${fmtPct(activeEp.further_dd)}</strong> · 完整回本 <strong>${fmtDaysMonths(activeEp.days_to_recovery, activeEp.months_to_recovery)}</strong> · <em>点击下表任意行切换高亮</em>`;

    return `
      <section class="analogs-dd-card" id="analogs-dd-section" aria-label="历史同深度回撤与修复拟合分析">
        <div class="analogs-dd-head">
          <div>
            <h3>④ ${escapeHtml(asset?.name || "纳指 100")} 回撤修复拟合与路径对照（历史触及 ${fmtPct(ddRec.threshold_dd)} 深度样本）</h3>
            <p>提取近 2 年高点回撤首次跌破 ${fmtPct(ddRec.threshold_dd)} 的全部历史独立周期（共 ${sum.count} 次），对齐 T=0 追踪后续 1 年距前高修复轨迹（0% 虚线 = 完整回本）</p>
          </div>
          <div class="analogs-legend">
            <span class="analogs-legend-item"><i class="dd-swatch ok"></i>V型快修 (${sum.v_count})</span>
            <span class="analogs-legend-item"><i class="dd-swatch warn"></i>W型二探 (${sum.w_count})</span>
            <span class="analogs-legend-item"><i class="dd-swatch danger"></i>L型长熊 (${sum.l_count})</span>
            <span class="analogs-legend-item"><i class="dd-swatch med"></i>历史中位数路径</span>
          </div>
        </div>

        <div class="analogs-dd-kpis">
          <div class="analogs-summary-kpi">
            <span>当前回撤 · 回本所需涨幅</span>
            <strong class="neg">${fmtPct(cur.current_dd)} <small style="color:var(--accent);font-weight:700;">→ 需涨 +${fmtNum(cur.rebound_needed_pct, 1, "%")}</small></strong>
            <small>自 ${escapeHtml(cur.peak_date || "—")} 高点 ${fmtPrice(cur.peak_price, asset)} 已跌 ${cur.days_since_peak ?? "—"} 交易日</small>
          </div>
          <div class="analogs-summary-kpi">
            <span>历史同深度修复形态分布</span>
            <strong>${sum.v_count}V · ${sum.w_count}W · ${sum.l_count}L</strong>
            <small>共 ${sum.count} 次历史样本（点击下表行高亮对应轨迹）</small>
          </div>
          <div class="analogs-summary-kpi">
            <span>触及后继续下探中位数</span>
            <strong class="neg">${fmtPct(sum.median_further_dd)}</strong>
            <small>见底耗时中位数 +${sum.median_days_to_trough ?? "—"} 日 · 最差 ${fmtPct(sum.worst_further_dd)}</small>
          </div>
          <div class="analogs-summary-kpi">
            <span>回血一半 / 完整回本中位数</span>
            <strong class="pos">${Number.isFinite(sum.median_recovery_days) ? `${sum.median_recovery_days} 日` : "—"}</strong>
            <small>回血一半 ${fmtDaysMonths(sum.median_half_days, sum.median_half_months)} · 回本约 ${Number.isFinite(sum.median_recovery_months) ? sum.median_recovery_months.toFixed(1) + " 个月" : "—"}</small>
          </div>
        </div>

        <div class="analogs-readout">${ddReadout}</div>

        <div class="analogs-svg-wrap">
          <svg class="analogs-svg dd-recovery-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="历史同深度回撤修复路径拟合图">
            ${yTicks.map(y => {
              const py = yToPx(y).toFixed(1);
              const isZero = y === 0;
              return `
                <line x1="${pad.left}" y1="${py}" x2="${W - pad.right}" y2="${py}"
                  stroke="${isZero ? "var(--ok)" : "var(--line)"}"
                  stroke-opacity="${isZero ? "0.7" : "1"}"
                  stroke-width="${isZero ? "1.5" : "1"}"
                  stroke-dasharray="${isZero ? "5 4" : ""}" />
                <text x="${pad.left - 10}" y="${(Number(py) + 4).toFixed(1)}" text-anchor="end"
                  fill="${isZero ? "var(--ok)" : "var(--muted)"}" font-weight="${isZero ? "700" : "400"}"
                  font-size="11" font-family="var(--numbers)">${y === 0 ? "0% 回本" : y + "%"}</text>
              `;
            }).join("")}
            ${xTicks.map(x => {
              const px = xToPx(x).toFixed(1);
              const lbl = x === 0 ? "T=0 (触及)" : `+${x}d`;
              return `
                <line x1="${px}" y1="${H - pad.bottom}" x2="${px}" y2="${H - pad.bottom + 4}" stroke="var(--line)" />
                <text x="${px}" y="${H - 11}" text-anchor="middle" fill="var(--muted)" font-size="11" font-family="var(--numbers)">${lbl}</text>
              `;
            }).join("")}
            ${pathsSvg}
            ${medPath.length ? `<path d="${buildPath(medPath)}" fill="none" stroke="var(--ink)" stroke-width="2.2" stroke-dasharray="6 4" stroke-opacity="0.9" />` : ""}
            ${rightLabelsSvg}
            <circle cx="${curDotX.toFixed(1)}" cy="${curDotY.toFixed(1)}" r="5" fill="var(--card-solid)" stroke="var(--accent)" stroke-width="2.5" />
            <g class="dd-today-pill">
              <rect x="${curPillX.toFixed(1)}" y="${curPillY.toFixed(1)}" width="${curPillW}" height="${curPillH}" rx="6" fill="var(--card-solid)" stroke="var(--accent)" stroke-width="1.2" />
              <text x="${(curPillX + curPillW / 2).toFixed(1)}" y="${(curPillY + 13.5).toFixed(1)}" text-anchor="middle" fill="var(--accent)" font-size="10.8" font-weight="700" font-family="var(--numbers)">${curTagText}</text>
            </g>
          </svg>
        </div>

        <div class="analogs-dd-credit-strip">
          <div class="dd-credit-box calm">
            <span class="chip ok">信用温和组 · BAA10Y &lt; 2.0%（当前 ${fmtNum(cur.baa10y, 2, "%")} 落在此组）</span>
            <strong>${calm.count ?? 0} 次样本 · 续跌中位 ${fmtPct(calm.median_further_dd)} · 回本中位 ${fmtDaysMonths(calm.median_recovery_days, calm.median_recovery_months)}</strong>
          </div>
          <div class="dd-credit-box stressed">
            <span class="chip danger">信用承压组 · BAA10Y ≥ 2.0%（风险对照）</span>
            <strong>${stressed.count ?? 0} 次样本 · 续跌中位 ${fmtPct(stressed.median_further_dd)} · 回本中位 ${fmtDaysMonths(stressed.median_recovery_days, stressed.median_recovery_months)}</strong>
          </div>
        </div>

        <div class="analogs-dd-insight"><strong>回撤修复核心结论：</strong>${escapeHtml(ddRec.insight || "")}</div>

        <div class="analogs-cat-table-wrap">
          <table class="analogs-cat-table analogs-dd-table">
            <thead>
              <tr>
                <th>历史周期（触及日）</th>
                <th>跌至此耗时</th>
                <th>触及后最大续跌 (见底)</th>
                <th>最终总回撤</th>
                <th>回血一半</th>
                <th>完整回本耗时</th>
                <th>触及日 10Y / BAA</th>
                <th>修复形态</th>
              </tr>
            </thead>
            <tbody>
              ${eps.map(e => {
                const isAct = e.key === activeKey;
                const srcTag = e.is_proxy ? `<span class="analog-src-tag" style="margin-left:5px;">SOX拟合</span>` : "";
                return `
                  <tr class="dd-ep-row${isAct ? " is-highlighted" : ""}" data-dd-key="${escapeHtml(e.key)}" style="cursor:pointer;">
                    <td class="analogs-cat-title" style="white-space:nowrap;">${escapeHtml(e.label)}${srcTag}<br><small style="font-weight:400;color:var(--muted);font-family:var(--numbers);">${escapeHtml(e.peak_date)} → ${escapeHtml(e.cross_date)}</small></td>
                    <td style="font-family:var(--numbers);white-space:nowrap;">${e.days_to_cross} 日</td>
                    <td style="font-family:var(--numbers);white-space:nowrap;"><span class="analog-fwd-chip neg">${fmtPct(e.further_dd)}</span> <small style="color:var(--muted);">(+${e.days_to_trough}日)</small></td>
                    <td style="font-family:var(--numbers);white-space:nowrap;">${fmtPct(e.trough_dd)}</td>
                    <td style="font-family:var(--numbers);white-space:nowrap;">${e.half_recovery_days ? e.half_recovery_days + " 日" : "—"}</td>
                    <td style="font-family:var(--numbers);white-space:nowrap;font-weight:700;">${fmtDaysMonths(e.days_to_recovery, e.months_to_recovery)}</td>
                    <td style="font-family:var(--numbers);white-space:nowrap;color:var(--ink-2);">${fmtNum(e.dgs10, 2, "%")} / ${fmtNum(e.baa10y, 2, "%")}</td>
                    <td style="white-space:nowrap;"><span class="chip ${escapeHtml(e.tone)}">${escapeHtml(e.regime)}</span></td>
                  </tr>
                `;
              }).join("")}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  function render() {
    const rootData = getRootData();
    const data = getAssetData();
    if (!data || !data.windows) {
      root.innerHTML = `<div class="analogs-disclaimer">等待历史韵律拟合数据（请先运行 <code>导览V2信号/build_analogs.py</code>）。</div>`;
      return;
    }

    const hasSmh = Boolean(rootData?.assets?.SMH);
    const isSmh = state.assetKey === "SMH" && hasSmh;
    const ticker = data.ticker || "NDX";
    const shortName = data.short_name || "纳指";
    const volWarn = Number.isFinite(data.vol_warn) ? data.vol_warn : 30;
    const devWarn = Number.isFinite(data.dev_warn) ? data.dev_warn : -2;
    const ddWarn = Number.isFinite(data.dd_warn) ? data.dd_warn : -10;

    const cur = data.current;
    const verdict = data.verdict || null;
    const winData = data.windows[state.windowKey] || data.windows["120"] || data.windows["60"];
    const analogs = winData.analogs || [];
    const selected = analogs.find(a => a.rank === state.selectedRank) || analogs[0];
    if (!selected) return;

    // Past catalysts falling inside the active window [-W .. 0]
    const catalysts = Array.isArray(data.catalysts) ? data.catalysts : [];
    const chartEvents = catalysts.filter(c => c.trading_day >= -winData.window && c.trading_day <= 0);
    if (!state.activeCatalystId || !chartEvents.some(c => c.id === state.activeCatalystId)) {
      state.activeCatalystId = chartEvents[chartEvents.length - 1]?.id || null;
    }
    const activeIdx = chartEvents.findIndex(c => c.id === state.activeCatalystId);
    const activeEv = activeIdx >= 0 ? chartEvents[activeIdx] : chartEvents[chartEvents.length - 1] || null;

    const filteredCatalysts = state.catalystCategory === "all"
      ? catalysts
      : catalysts.filter(c => c.category === state.catalystCategory);

    const chart = renderChartSVG(
      winData, selected, state.showAllPeers, state.showCatalysts, chartEvents, state.activeCatalystId, data
    );
    const defaultReadout = `移动鼠标到图上查看逐日拟合与情景分位 · 当前选中：<strong>#${selected.rank} ${escapeHtml(selected.short_label)}</strong>（综合拟合 <strong>${selected.scores.total.toFixed(1)}%</strong> · 形态 r = <strong>${selected.scores.r.toFixed(2)}</strong>）`;

    const scenariosOrder = ["optimistic", "baseline", "pessimistic"];

    const assetSwitchHtml = hasSmh ? `
      <div class="analogs-asset-switch" role="group" aria-label="选择历史拟合标的">
        <button type="button" class="analogs-asset-btn" data-asset="NDX" aria-pressed="${!isSmh}">
          <span>纳指 100</span><small>NDX · 41年</small>
        </button>
        <button type="button" class="analogs-asset-btn" data-asset="SMH" aria-pressed="${isSmh}">
          <span>半导体 SMH</span><small>SOX拟合 · 32.5年</small>
        </button>
      </div>
    ` : "";

    const spliceBannerHtml = isSmh && data.splice ? `
      <div class="analogs-splice-banner" role="note">
        <span><strong>费城半导体 (^SOX) 拟合回溯：</strong>2000-06-05 上市前以 ^SOX 按接点比值平滑回溯至 ${escapeHtml(data.splice.start_date)}（${data.splice.sox_days.toLocaleString("en-US")} 日 SOX 拟合 + ${data.splice.smh_days.toLocaleString("en-US")} 日 SMH 实盘）</span>
        <span>26.5 年重叠期检验：日收益 r = <strong>${data.splice.overlap_corr.toFixed(4)}</strong> · Beta = <strong>${data.splice.overlap_beta.toFixed(3)}</strong> · 波动标度按 ~1.6× 校准</span>
      </div>
    ` : "";

    const verdictHtml = verdict ? `
        <section class="analogs-verdict" aria-label="当前市场核心判断">
          <div class="analogs-verdict-head">
            <span class="analogs-verdict-kicker">结论先行 · ${escapeHtml(data.name || "纳指 100")} 三窗口历史拟合 × 17 家大行 2027 展望综合判断</span>
            <div class="analogs-verdict-badges">
              ${(verdict.badges || []).map(b => `<span class="chip plain">${escapeHtml(b)}</span>`).join("")}
            </div>
          </div>
          <p class="analogs-verdict-headline">${escapeHtml(verdict.headline)}</p>
          <div class="analogs-verdict-grid">
            <div class="analogs-verdict-col">
              <h4>为什么这样判断</h4>
              <ul>${(verdict.reasons || []).map(r => `<li>${escapeHtml(r)}</li>`).join("")}</ul>
            </div>
            <div class="analogs-verdict-col redline">
              <h4>证伪红线（触发任一条即转入防熊模式）</h4>
              <ul>${(verdict.redlines || []).map(r => `<li>${escapeHtml(r)}</li>`).join("")}</ul>
            </div>
          </div>
          <div class="analogs-verdict-action"><strong>${isSmh ? "配置与杠杆红线：" : "与 V3.2 纪律衔接："}</strong>${escapeHtml(verdict.v32_action)}</div>
        </section>
    ` : "";

    const volTip = isSmh
      ? "半导体历史年化波动率约 35%（约为纳指 1.6 倍）。45% 以下属常态震荡，超过 60% 属极端恐慌踩踏区，绝不适合加杠杆。"
      : "衡量近 20 个交易日市场颠簸程度。低于 30% 属正常区间，≥ 30% 说明情绪剧烈波动，V3.2 强制关杠杆。";

    const selectedSrcBadge = selected.data_source_tag
      ? `<span>·</span><span class="analog-src-tag ${selected.is_proxy ? "" : "is-actual"}">${escapeHtml(selected.data_source_tag)}</span>`
      : "";

    const catalystDockHtml = state.showCatalysts && chartEvents.length ? `
      <div class="analogs-cat-dock" aria-label="窗口内已发生的关键催化事件">
        <div class="analogs-cat-dock-head">
          <span><strong>近 ${winData.window} 日已发生的关键催化事件（1–${chartEvents.length} 对应左侧图上编号）</strong> · 悬停或点击即可联动高亮对应交易日</span>
          <a href="#analogs-catalysts-section" style="color:var(--accent);text-decoration:none;font-weight:600;">查看 2026 全部 ${catalysts.length} 项复盘表 ↓</a>
        </div>
        <div class="analogs-cat-pills" role="group" aria-label="切换查看过去催化事件">
          ${chartEvents.map((ev, idx) => {
            const shortDt = ev.date.slice(5).replace("-", "/");
            const isActive = ev.id === state.activeCatalystId;
            return `
              <button type="button" class="analogs-cat-pill" data-cat-id="${escapeHtml(ev.id)}" aria-pressed="${isActive}">
                <span class="analogs-cat-pill-num tone-${escapeHtml(ev.tone)}">${idx + 1}</span>
                <span>${escapeHtml(ev.short_label)}</span>
                <span class="analogs-cat-pill-date">${shortDt}</span>
              </button>
            `;
          }).join("")}
        </div>
        ${activeEv ? `<div class="analogs-cat-detail-bar tone-${escapeHtml(activeEv.tone)}" id="analogs-cat-detail-bar">${renderCatalystDetailHtml(activeEv, activeIdx + 1, ticker)}</div>` : ""}
      </div>
    ` : "";

    const drawdownRecoveryHtml = renderDrawdownRecoverySection(
      data.drawdown_recovery, data, state.selectedRecoveryKey
    );

    const catalystsTableHtml = catalysts.length ? `
        <!-- Pillar 5: 2026 Past Catalysts Review Table -->
        <section class="analogs-catalysts-card" id="analogs-catalysts-section" aria-label="2026 关键历史催化事件复盘清单">
          <div class="analogs-catalysts-head">
            <div>
              <h3>⑤ 2026 关键历史催化事件复盘清单（${escapeHtml(data.name || "纳指 100")} 当日涨跌对照）</h3>
              <p>回溯驱动本轮行情与回调的真实催化节点，左侧折线图仅按当前窗口（${winData.window}日）动态显示对应区间内的编号</p>
            </div>
            <div class="analogs-cat-filters" role="group" aria-label="筛选历史催化类别">
              <button type="button" class="analogs-cat-btn" data-cat="all" aria-pressed="${state.catalystCategory === "all"}">全部 (${catalysts.length})</button>
              <button type="button" class="analogs-cat-btn" data-cat="macro" aria-pressed="${state.catalystCategory === "macro"}">宏观与利率</button>
              <button type="button" class="analogs-cat-btn" data-cat="earnings" aria-pressed="${state.catalystCategory === "earnings"}">芯片与 AI 财报</button>
              <button type="button" class="analogs-cat-btn" data-cat="policy" aria-pressed="${state.catalystCategory === "policy"}">地缘与政策</button>
            </div>
          </div>
          <div class="analogs-cat-table-wrap">
            <table class="analogs-cat-table">
              <thead>
                <tr>
                  <th>日期 / 坐标</th>
                  <th>已发生的催化事件</th>
                  <th>类别</th>
                  <th>${escapeHtml(ticker)} 当日</th>
                  <th>市场冲击与权威来源</th>
                </tr>
              </thead>
              <tbody>
                ${filteredCatalysts.map(ev => {
                  const chartIdx = chartEvents.findIndex(c => c.id === ev.id);
                  const numBadge = chartIdx >= 0
                    ? `<span class="analogs-cat-pill-num tone-${escapeHtml(ev.tone)}" style="margin-right:6px;vertical-align:middle;">${chartIdx + 1}</span>`
                    : "";
                  const isHi = state.activeCatalystId === ev.id;
                  const src2 = ev.source_url_2
                    ? `<a class="analogs-cat-src" href="${escapeHtml(ev.source_url_2)}" target="_blank" rel="noopener noreferrer">${escapeHtml(ev.source_label_2 || "来源2")} ↗</a>`
                    : "";
                  return `
                    <tr id="cat-row-${escapeHtml(ev.id)}" class="${isHi ? "is-highlighted" : ""}">
                      <td class="analogs-cat-date">
                        <strong>${escapeHtml(ev.date_display)}</strong>
                        <small>T${ev.trading_day} 交易日</small>
                      </td>
                      <td class="analogs-cat-title">${numBadge}${escapeHtml(ev.title)}</td>
                      <td style="white-space:nowrap;"><span class="chip plain">${escapeHtml(ev.category_label)}</span></td>
                      <td style="white-space:nowrap;"><span class="analog-fwd-chip ${toneClass(ev.day_ret)}">${fmtPct(ev.day_ret)}</span></td>
                      <td class="analogs-cat-watch">
                        ${escapeHtml(ev.watch)}
                        <a class="analogs-cat-src" href="${escapeHtml(ev.source_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(ev.source_label)} ↗</a>${src2}
                      </td>
                    </tr>
                  `;
                }).join("")}
              </tbody>
            </table>
          </div>
        </section>
    ` : "";

    root.innerHTML = `
      <div class="analogs-shell">
        <!-- Toolbar -->
        <div class="analogs-toolbar">
          <div class="analogs-toolbar-left">
            ${assetSwitchHtml}
            <div class="analogs-window-switch" role="group" aria-label="选择趋势线拟合窗口">
              <button type="button" class="analogs-window-btn" data-win="60" aria-pressed="${state.windowKey === "60"}">60 日 · 3月情绪</button>
              <button type="button" class="analogs-window-btn" data-win="120" aria-pressed="${state.windowKey === "120"}">120 日 · 6月主窗</button>
              <button type="button" class="analogs-window-btn" data-win="250" aria-pressed="${state.windowKey === "250"}">250 日 · 1年周期</button>
            </div>
          </div>
          <div class="analogs-toolbar-right">
            <label class="analogs-toggle-label">
              <input type="checkbox" id="analogs-show-catalysts" ${state.showCatalysts ? "checked" : ""}>
              显示过去催化节点
            </label>
            <label class="analogs-toggle-label">
              <input type="checkbox" id="analogs-show-peers" ${state.showAllPeers ? "checked" : ""}>
              叠加其余 5 个相似期曲线
            </label>
            <span class="analogs-asof">样本：${escapeHtml(data.sample_label || `NDX 1985–${data.as_of}`)}（${escapeHtml(winData.current_range)}）</span>
            ${rootData?.refresh_meta ? `<span class="analog-src-tag is-actual" title="${escapeHtml(rootData.refresh_meta.cadence || "")}">双轨刷新 · 周频/异动</span>` : ""}
          </div>
        </div>

        ${spliceBannerHtml}
        ${verdictHtml}

        <!-- Current Market Fingerprint -->
        <div class="analogs-fingerprint" aria-label="当前市场状态指纹">
          <div class="analogs-fp-item">
            <span>当前基准日</span>
            <strong>${escapeHtml(cur.date)}</strong>
          </div>
          <div class="analogs-fp-item">
            <span>${escapeHtml(ticker)} 收盘</span>
            <strong>${fmtPrice(cur.close, data)}</strong>
          </div>
          <div class="analogs-fp-item">
            <span>${winData.window}日涨跌幅</span>
            <strong class="${winData.current_ret < 0 ? "is-neg" : "is-pos"}">${fmtPct(winData.current_ret)}</strong>
          </div>
          <div class="analogs-fp-item">
            <span>20日波动率<button type="button" class="help-tip" data-tip-title="20 日年化波动率" data-tip="${escapeHtml(volTip)}" aria-label="波动率说明">?</button></span>
            <strong class="${cur.vol20 >= volWarn ? "is-neg" : "is-pos"}">${fmtNum(cur.vol20, 1, "%")}</strong>
          </div>
          <div class="analogs-fp-item">
            <span>距200日线<button type="button" class="help-tip" data-tip-title="距 200 日均线" data-tip="当前价格相比过去约 10 个月均价的偏离幅度，用来看牛熊大趋势。正值偏多，深度跌破说明趋势走弱。" aria-label="200日线说明">?</button></span>
            <strong class="${cur.dev200 < devWarn ? "is-neg" : cur.dev200 > 2 ? "is-pos" : "is-warn"}">${fmtPct(cur.dev200)}</strong>
          </div>
          <div class="analogs-fp-item">
            <span>距高点回撤</span>
            <strong class="${cur.dd <= ddWarn ? "is-neg" : ""}">${fmtPct(cur.dd)}</strong>
          </div>
          <div class="analogs-fp-item">
            <span>10Y 美债<button type="button" class="help-tip" data-tip-title="10 年期美债收益率（无风险利率锚）" data-tip="全球科技股估值的定价之锚。利率越高，未来盈利折现越不值钱、对高估值科技与芯片压制越重（5% 以上属高压区）。" aria-label="10Y美债说明">?</button></span>
            <strong class="${cur.dgs10 >= 4.5 ? "is-warn" : ""}">${fmtNum(cur.dgs10, 2, "%")}</strong>
          </div>
          <div class="analogs-fp-item">
            <span>BAA10Y 利差<button type="button" class="help-tip" data-tip-title="信用利差 BAA10Y（违约保险费）" data-tip="普通企业债与 10 年期美债的利差。越低越稳（1.5% 左右很健康）；突然飙升说明债市担心企业违约、危机正在传染。" aria-label="BAA10Y说明">?</button></span>
            <strong>${fmtNum(cur.baa10y, 2, "%")}</strong>
          </div>
        </div>

        <!-- Pillar 1: Trendline Fit & Forward Fan Chart -->
        <div class="analogs-chart-card">
          <div class="analogs-chart-head">
            <div class="analogs-chart-title">
              <h3>① ${escapeHtml(data.name || "纳指 100")} 趋势线拟合与后续 120 交易日情景扇形图</h3>
              <p>所有路径以 T=0（最新收盘日）归一化为 0.0%；左侧对比近 ${winData.window} 交易日走势并标注关键历史催化，右侧展示 Top 6 历史样本后续 6 个月的 25–75 分位区间</p>
            </div>
            <div class="analogs-legend" aria-label="图例">
              <span class="analogs-legend-item"><i class="analogs-swatch current"></i>当前${escapeHtml(shortName)}</span>
              <span class="analogs-legend-item"><i class="analogs-swatch analog"></i>#${selected.rank} ${escapeHtml(selected.short_label)}</span>
              <span class="analogs-legend-item"><i class="analogs-swatch median"></i>50分位（中位数）</span>
              <span class="analogs-legend-item"><i class="analogs-swatch band"></i>25–75分位区间<button type="button" class="help-tip" data-tip-title="什么是 25 / 50 / 75 分位？（不是概率）" data-tip="把最像的 6 个历史阶段后续涨跌幅从低到高排队：50 分位是正中间水平（中性基准）；75 分位排在偏上 1/4（偏乐观上沿）；25 分位排在偏下 1/4（偏悲观下沿）。浅色带代表去掉极端头尾后中间一半最常见的落点范围。" aria-label="分位数说明">?</button></span>
            </div>
          </div>
          <div class="analogs-readout" id="analogs-chart-readout">${defaultReadout}</div>
          <div class="analogs-svg-wrap" id="analogs-svg-wrap">${chart.svg}</div>
          ${catalystDockHtml}
        </div>

        <!-- Top 6 Historical Analogs Cards -->
        <div class="analogs-section-label">
          <h3>最相似的历史 6 个阶段（点击切换曲线与背景对照）</h3>
          <span>综合拟合度<button type="button" class="help-tip" data-tip-title="三维拆解：50% 形态 + 25% 技术 + 25% 宏观" data-tip="拆开看最不容易被误导：50% 走势形态（相关系数 r + 误差 RMSE）；25% 技术波动状态（波动率/200日线/回撤）；25% 宏观利率与信用（10Y 美债 + BAA10Y）。${isSmh ? "半导体版本已按约 1.6 倍历史波动弹性校准距离标度。" : ""}" aria-label="拟合度说明">?</button> = 50% 趋势形态 + 25% 技术波动 + 25% 宏观利率信用</span>
        </div>
        <div class="analogs-cards-grid" role="group" aria-label="历史最相似阶段列表">
          ${analogs.map(a => `
            <button type="button" class="analog-card" data-rank="${a.rank}" aria-pressed="${a.rank === selected.rank}">
              <div class="analog-card-top">
                <div class="analog-rank-title">
                  <span class="analog-rank">#${a.rank}</span>
                  <span class="analog-card-title">${escapeHtml(a.short_label)}</span>
                </div>
                <span class="analog-score-pill">${a.scores.total.toFixed(1)}%</span>
              </div>
              <div class="analog-card-dates">
                <span>${escapeHtml(a.start_date)} → ${escapeHtml(a.end_date)}</span>
                <span style="display:inline-flex;align-items:center;gap:5px;flex-wrap:wrap;justify-content:flex-end;">
                  ${a.data_source_tag ? `<span class="analog-src-tag ${a.is_proxy ? "" : "is-actual"}">${escapeHtml(a.data_source_tag)}</span>` : ""}
                  <span class="chip ${escapeHtml(a.tone)}">${escapeHtml(a.regime_type)}</span>
                </span>
              </div>
              <div class="analog-bar-track" aria-hidden="true">
                <div class="analog-bar-fill" style="width:${Math.min(100, Math.max(0, a.scores.total)).toFixed(1)}%"></div>
              </div>
              <div class="analog-card-sub">
                <span>技术 ${(a.scores.tech ?? a.scores.regime).toFixed(0)}% · 宏观 ${(a.scores.macro ?? a.scores.regime).toFixed(0)}%</span>
                <span class="analog-fwd-chips">
                  <span class="analog-fwd-chip ${toneClass(a.forward.d60)}">60d ${fmtPct(a.forward.d60)}</span>
                  <span class="analog-fwd-chip ${toneClass(a.forward.d120)}">120d ${fmtPct(a.forward.d120)}</span>
                </span>
              </div>
            </button>
          `).join("")}
        </div>

        <!-- Pillar 2: Historical Background & Similarity Comparison -->
        <article class="analog-detail-card" aria-label="选中历史阶段背景与相似性对照">
          <div class="analog-detail-head">
            <div>
              <h3>② 历史背景与相似性对照 · #${selected.rank} ${escapeHtml(selected.title)}</h3>
              <div class="analog-detail-meta">
                <span>匹配窗口：${escapeHtml(selected.start_date)} 至 ${escapeHtml(selected.end_date)}</span>
                <span>·</span>
                <span class="chip ${escapeHtml(selected.tone)}">${escapeHtml(selected.regime_type)}</span>
                ${selectedSrcBadge}
              </div>
            </div>
            <div class="analog-score-badges">
              <div class="analog-score-box primary">
                <span>综合拟合度</span>
                <strong>${selected.scores.total.toFixed(1)}%</strong>
              </div>
              <div class="analog-score-box">
                <span>形态 r / RMSE</span>
                <strong>${selected.scores.r.toFixed(2)} / ${selected.scores.rmse.toFixed(1)}%</strong>
              </div>
              <div class="analog-score-box">
                <span>技术波动匹配</span>
                <strong>${(selected.scores.tech ?? selected.scores.regime).toFixed(1)}%</strong>
              </div>
              <div class="analog-score-box">
                <span>宏观利率匹配</span>
                <strong>${(selected.scores.macro ?? selected.scores.regime).toFixed(1)}%</strong>
              </div>
            </div>
          </div>

          <div class="analog-compare-wrap">
            <table class="analog-compare-table" aria-label="当前与历史期末核心指标对照">
              <thead>
                <tr>
                  <th>核心状态指标</th>
                  <th>${winData.window}日涨跌</th>
                  <th>20日波动率</th>
                  <th>距200日线</th>
                  <th>距高点回撤</th>
                  <th>10Y 美债</th>
                  <th>BAA10Y 利差</th>
                  <th>NFCI 金融条件<button type="button" class="help-tip" data-tip-title="金融条件 NFCI（资金松紧体温计）" data-tip="芝加哥联储综合放贷、发债与市场波动算出的松紧度：负数（<0）=钱松好借钱，正数（>0）=钱紧。" aria-label="NFCI说明">?</button></th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>当前（${escapeHtml(cur.date)}）</td>
                  <td>${fmtPct(winData.current_ret)}</td>
                  <td>${fmtNum(cur.vol20, 1, "%")}</td>
                  <td>${fmtPct(cur.dev200)}</td>
                  <td>${fmtPct(cur.dd)}</td>
                  <td>${fmtNum(cur.dgs10, 2, "%")}</td>
                  <td>${fmtNum(cur.baa10y, 2, "%")}</td>
                  <td>${fmtNum(cur.nfci, 3)}</td>
                </tr>
                <tr>
                  <td>历史（${escapeHtml(selected.end_date)}）</td>
                  <td>${fmtPct(selected.metrics.ret_window)}</td>
                  <td>${fmtNum(selected.metrics.vol20, 1, "%")}</td>
                  <td>${fmtPct(selected.metrics.dev200)}</td>
                  <td>${fmtPct(selected.metrics.dd)}</td>
                  <td>${fmtNum(selected.metrics.dgs10, 2, "%")}</td>
                  <td>${fmtNum(selected.metrics.baa10y, 2, "%")}</td>
                  <td>${fmtNum(selected.metrics.nfci, 3)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div class="analog-narrative-bg">
            <strong>当时发生了什么：</strong>${escapeHtml(selected.background)}
          </div>

          <div class="analog-sim-diff-grid">
            <div class="analog-list-box sim">
              <h4>与当前的核心相似点</h4>
              <ul>
                ${selected.similarities.map(item => `<li>${escapeHtml(item)}</li>`).join("")}
              </ul>
            </div>
            <div class="analog-list-box diff">
              <h4>需要警惕的关键差异点</h4>
              <ul>
                ${selected.differences.map(item => `<li>${escapeHtml(item)}</li>`).join("")}
              </ul>
            </div>
          </div>

          <div class="analog-outcome-bar">
            <div class="analog-outcome-text">
              <strong>后续演进结果：</strong>${escapeHtml(selected.outcome_summary)}
            </div>
            <div class="analog-outcome-stats">
              <div class="analog-stat-pill">
                <span>+20 交易日</span>
                <strong class="${toneClass(selected.forward.d20)}">${fmtPct(selected.forward.d20)}</strong>
              </div>
              <div class="analog-stat-pill">
                <span>+60 交易日</span>
                <strong class="${toneClass(selected.forward.d60)}">${fmtPct(selected.forward.d60)}</strong>
              </div>
              <div class="analog-stat-pill">
                <span>+120 交易日</span>
                <strong class="${toneClass(selected.forward.d120)}">${fmtPct(selected.forward.d120)}</strong>
              </div>
              ${Number.isFinite(selected.forward.d250) ? `<div class="analog-stat-pill">
                <span>+250 日 (~1年)</span>
                <strong class="${toneClass(selected.forward.d250)}">${fmtPct(selected.forward.d250)}</strong>
              </div>` : ""}
              <div class="analog-stat-pill">
                <span>期间最大续跌</span>
                <strong class="neg">${fmtPct(selected.forward.max_dd)}</strong>
              </div>
              <div class="analog-stat-pill">
                <span>期间最大反弹</span>
                <strong class="pos">${fmtPct(selected.forward.max_up)}</strong>
              </div>
            </div>
          </div>
        </article>

        <!-- Pillar 3: Forward Scenarios & Statistical Distribution -->
        <div class="analogs-section-label">
          <h3>③ ${escapeHtml(data.name || "纳指 100")} 未来 3–6 个月情景推演与走势分析（历史分位分布 × 17 家大行 2027 展望）</h3>
          <span>以当前 ${escapeHtml(ticker)} ${fmtPrice(cur.close, data)} 锚定 · 25/50/75分位指历史样本排序位置，非发生概率</span>
        </div>

        <div class="analogs-summary-strip" aria-label="Top 6 历史后续统计汇总">
          <div class="analogs-summary-kpi">
            <span>未来 60 交易日（~3个月）</span>
            <strong class="${toneClass(winData.summary.median_60)}">${fmtPct(winData.summary.median_60)}</strong>
            <small>Top 6 中位数 · 上涨胜率 ${winData.summary.win_rate_60}%</small>
          </div>
          <div class="analogs-summary-kpi">
            <span>未来 120 交易日（~6个月）</span>
            <strong class="${toneClass(winData.summary.median_120)}">${fmtPct(winData.summary.median_120)}</strong>
            <small>Top 6 中位数 · 上涨胜率 ${winData.summary.win_rate_120}%</small>
          </div>
          ${Number.isFinite(winData.summary.median_250) ? `<div class="analogs-summary-kpi">
            <span>参考 · 未来 250 交易日（~1年）<button type="button" class="help-tip" data-tip-title="为什么 1 年只放参考数字、不画主图？" data-tip="超过半年后不同历史样本的结果会剧烈发散，画进主图会把短期拟合压扁；这里保留中位数与胜率，方便你看跨过震荡后的长周期赔率。" aria-label="1年参考说明">?</button></span>
            <strong class="${toneClass(winData.summary.median_250)}">${fmtPct(winData.summary.median_250)}</strong>
            <small>Top 6 中位数 · 上涨胜率 ${winData.summary.win_rate_250}%</small>
          </div>` : ""}
          <div class="analogs-summary-kpi">
            <span>后续二次探底中位数<button type="button" class="help-tip" data-tip-title="后续二次探底中位数" data-tip="指在今天这个位置之后，历史上这 6 个相似阶段在未来半年里“平均还会再往下跌多少”才真正见底，用来提醒短期不要急着左侧重仓抄底。" aria-label="二次探底说明">?</button></span>
            <strong class="neg">${fmtPct(winData.summary.median_further_dd)}</strong>
            <small>T=0 之后 120 日内最低点中位数</small>
          </div>
          <div class="analogs-summary-kpi">
            <span>尾部最差续跌风险</span>
            <strong class="neg">${fmtPct(winData.summary.worst_further_dd)}</strong>
            <small>Top 6 样本中最差一次继续回撤</small>
          </div>
        </div>

        ${(() => {
          const evData = computeAnalogExpectancy(winData.analogs, {mahalanobisRbp: data.mahalanobis_rbp});
          const evCards = ["d60", "d120", "d250"].map(k => evData.buckets[k]).filter(Boolean);
          if (!evCards.length) return "";
          const isMahal = evData.engineMode === "mahalanobis";
          const rel = evData.reliability;
          const nearest6 = evData.nearest6 || [];
          const mentorBtn = (key, title) => (typeof window !== "undefined" && typeof window.makeMentorTipHtml === "function")
            ? window.makeMentorTipHtml(key, title)
            : "";
          const renderAnalogDotSvg = b => {
            const W = 316, H = 76;
            const padL = 12, padR = 12, plotW = W - padL - padR;
            const extraVals = [b.p25, b.p75].filter(Number.isFinite);
            const allVals = [0, b.priorEv, b.weightedEv, b.shrunkEv, ...extraVals, ...(b.samples || []).map(s => s.v)];
            const minV = Math.min(-18, Math.floor((Math.min(...allVals) - 4) / 5) * 5);
            const maxV = Math.max(22, Math.ceil((Math.max(...allVals) + 4) / 5) * 5);
            const xOf = v => padL + ((v - minV) / (maxV - minV)) * plotW;
            const xZero = xOf(0);
            const xPrior = xOf(b.priorEv);
            const xRaw = xOf(b.weightedEv);
            const xShrunk = xOf(b.shrunkEv);
            const yDots = 23;
            const yShrink = 50;
            const wPct = Math.round(b.shrinkWeight * 100);

            // Optional Mahalanobis interquartile (P25..P75) conditional band around kernel EV
            const iqrBand = (b.engineMode === "mahalanobis" && Number.isFinite(b.p25) && Number.isFinite(b.p75))
              ? `<rect x="${xOf(b.p25).toFixed(1)}" y="${yShrink - 5}" width="${Math.max(2, xOf(b.p75) - xOf(b.p25)).toFixed(1)}" height="10" rx="5" fill="var(--accent, #38bdf8)" opacity="0.22" pointer-events="none" />`
              : "";

            // Interactive Sample Dots with wide hit targets
            const dots = (b.samples || []).map(s => {
              const cx = xOf(s.v).toFixed(1);
              const r = (3.6 + Math.min(3.0, (s.normW || 0.16) * 14)).toFixed(1);
              const fill = s.v >= 0 ? "var(--ok, #22c55e)" : "var(--danger, #ef4444)";
              const tone = s.v >= 0 ? "ok" : "danger";
              const titleStr = s.title || s.label;
              const bodyStr = `${s.summary ? s.summary + " " : ""}在历史类似今天的 ${b.label} 窗口里，该案例走出 ${fmtPct(s.v)}（在 Top ${b.n} 故事卡片中占 ${Math.round(s.normW * 100)}% 权重）。`;
              const noteStr = `${s.endDate ? `锚点日期 ${s.endDate} · ` : ""}${s.scoreTotal !== null ? `综合相似度 ${s.scoreTotal} 分 · ` : ""}期间最大续跌 ${s.maxDd !== null ? fmtPct(s.maxDd) : "—"}`;
              return `<g class="wg-inspectable" tabindex="0" data-inspect-title="${escapeHtml(titleStr)}" data-inspect-badge="Top ${b.n} 真实历史样本" data-inspect-value="${escapeHtml(b.short)} 涨跌 ${fmtPct(s.v)}" data-inspect-tone="${tone}" data-inspect-body="${escapeHtml(bodyStr)}" data-inspect-note="${escapeHtml(noteStr)}"><circle cx="${cx}" cy="${yDots}" r="10.5" fill="transparent" /><circle cx="${cx}" cy="${yDots}" r="${r}" fill="${fill}" fill-opacity="0.9" stroke="var(--card-solid)" stroke-width="1.4" /></g>`;
            }).join("");

            const shrunkTone = b.shrunkEv >= 0 ? "var(--ok, #22c55e)" : "var(--danger, #ef4444)";
            const dir = xShrunk >= xRaw ? 1 : -1;
            const arrowDist = Math.abs(xShrunk - xRaw);
            const arrowLine = arrowDist > 6
              ? `<line x1="${(xRaw + dir * 4.5).toFixed(1)}" y1="${yShrink}" x2="${(xShrunk - dir * 6).toFixed(1)}" y2="${yShrink}" stroke="var(--accent, #38bdf8)" stroke-width="1.6" stroke-dasharray="2.5 2" pointer-events="none" />`
              : "";

            const mainDotTitle = b.engineMode === "mahalanobis"
              ? "实心圆 ● · 马氏连续核 RBP 期望（30 年盲测主读数）"
              : "实心圆 ● · 贝叶斯收缩稳健期望 (推荐看它)";
            const mainDotBody = b.engineMode === "mahalanobis"
              ? `把全历史状态按 7 维去共线马氏距离连续加权得出（有效独立周期 Neff = ${b.neff}，条件离散 ±${b.condStd}%，25%–75% 常见区间 ${fmtPct(b.p25)} ~ ${fmtPct(b.p75)}），有效消除 Top ${b.n} 小样本跳变与虚高水分（原始 ${fmtPct(b.weightedEv)}）。`
              : `用 ${wPct}% 的 Top ${b.n} 原始均值（${fmtPct(b.weightedEv)}）融合 ${100 - wPct}% 的 40 年基准（${fmtPct(b.priorEv)}）得出，帮你挤掉小样本水分，保持清醒预期。`;
            const mainDotNote = b.engineMode === "mahalanobis"
              ? `核 Ω = ${b.shrunkOmega?.toFixed(2) ?? "—"} · 核胜率 ${b.shrunkWr}% · 预期最大回撤 ${fmtPct(b.expectedMaxDd)}`
              : `对应收缩 Ω = ${b.shrunkOmega?.toFixed(2) ?? "—"} · 收缩胜率 ${b.shrunkWr}%`;

            return `
              <svg class="analogs-ev-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Top 6 样本点阵与马氏连续核纠偏路径">
                <rect x="${padL}" y="11" width="${Math.max(0, xZero - padL).toFixed(1)}" height="48" rx="4" fill="var(--danger, #ef4444)" opacity="0.06" pointer-events="none" />
                <rect x="${xZero.toFixed(1)}" y="11" width="${Math.max(0, W - padR - xZero).toFixed(1)}" height="48" rx="4" fill="var(--ok, #22c55e)" opacity="0.055" pointer-events="none" />
                <line x1="${xZero.toFixed(1)}" y1="9" x2="${xZero.toFixed(1)}" y2="61" stroke="var(--muted)" stroke-width="1" opacity="0.65" pointer-events="none" />
                <g class="wg-inspectable" tabindex="0" data-inspect-title="全历史无条件基准率 (Base Rate)" data-inspect-badge="长期地心引力锚" data-inspect-value="全史平均 ${fmtPct(b.priorEv)}" data-inspect-tone="accent" data-inspect-body="这是过去数十年不管在什么行情下，未来 ${b.short} 的长期无条件平均涨幅。用于对照今天状态相对长期常态的偏离度。" data-inspect-note="基准胜率 ${b.priorWr}% · 基准 Ω ${b.priorOmega ?? "—"}">
                  <line x1="${xPrior.toFixed(1)}" y1="10" x2="${xPrior.toFixed(1)}" y2="61" stroke="transparent" stroke-width="12" />
                  <line x1="${xPrior.toFixed(1)}" y1="10" x2="${xPrior.toFixed(1)}" y2="61" stroke="var(--accent, #38bdf8)" stroke-width="1.15" stroke-dasharray="2.5 2.5" opacity="0.6" />
                </g>
                <line x1="${padL}" y1="${yDots}" x2="${W - padR}" y2="${yDots}" stroke="var(--line)" stroke-width="1" pointer-events="none" />
                <line x1="${padL}" y1="${yShrink}" x2="${W - padR}" y2="${yShrink}" stroke="var(--line)" stroke-width="1" opacity="0.7" pointer-events="none" />
                ${iqrBand}
                ${dots}
                ${arrowLine}
                <g class="wg-inspectable" tabindex="0" data-inspect-title="空心圈 ○ · Top ${b.n} 原始相似度加权均值" data-inspect-badge="小样本参考（未去噪）" data-inspect-value="${fmtPct(b.weightedEv)}" data-inspect-tone="neutral" data-inspect-body="直接把上面 ${b.n} 颗故事卡片圆点按相似度加权算出的原始平均涨幅。因为只有 ${b.n} 例，30 年盲测显示容易噪点放大或虚高，仅作对照。" data-inspect-note="原始胜率 ${b.winRate}%（${b.winCount}胜/${b.lossCount}负）">
                  <circle cx="${xRaw.toFixed(1)}" cy="${yShrink}" r="10.5" fill="transparent" />
                  <circle cx="${xRaw.toFixed(1)}" cy="${yShrink}" r="4.3" fill="var(--card-solid)" stroke="var(--ink-2)" stroke-width="1.6" />
                </g>
                <g class="wg-inspectable" tabindex="0" data-inspect-title="${escapeHtml(mainDotTitle)}" data-inspect-badge="${b.engineMode === "mahalanobis" ? "马氏 7 维去共线核" : "机构去噪主读数"}" data-inspect-value="${fmtPct(b.shrunkEv)}" data-inspect-tone="${b.shrunkEv >= 0 ? "ok" : "danger"}" data-inspect-body="${escapeHtml(mainDotBody)}" data-inspect-note="${escapeHtml(mainDotNote)}">
                  <circle cx="${xShrunk.toFixed(1)}" cy="${yShrink}" r="10.5" fill="transparent" />
                  <circle cx="${xShrunk.toFixed(1)}" cy="${yShrink}" r="5.6" fill="${shrunkTone}" stroke="var(--card-solid)" stroke-width="1.8" />
                </g>
                <text x="${xZero.toFixed(1)}" y="73" text-anchor="middle" fill="var(--muted)" font-size="9" font-family="var(--numbers)">0%</text>
                <text x="${Math.min(W - 40, Math.max(40, xPrior)).toFixed(1)}" y="8.5" text-anchor="middle" fill="var(--accent, #38bdf8)" font-size="8.5" font-family="var(--numbers)">全史基准 ${fmtPct(b.priorEv)}</text>
                <text x="${padL}" y="73" text-anchor="start" fill="var(--muted)" font-size="8.5" font-family="var(--numbers)">${minV}%</text>
                <text x="${W - padR}" y="73" text-anchor="end" fill="var(--muted)" font-size="8.5" font-family="var(--numbers)">+${maxV}%</text>
              </svg>`;
          };
          const primaryB = evData.primary || evCards[0];
          const primaryN = primaryB?.n || 6;
          const primaryW = Math.round((primaryB?.shrinkWeight || 0.375) * 100);
          const nearestSummary = nearest6.length
            ? nearest6.map(x => `${x.date}（${x.short_label} · d=${x.mahal_dist} · +120d ${fmtPct(x.fwd_120)} · 回撤 ${fmtPct(x.max_dd_120)}）`).join("；")
            : "";

          const rbpStripHtml = (isMahal && rel && primaryB) ? (() => {
            const crashDiff = (primaryB.crashProb !== null && primaryB.baseCrashProb !== null)
              ? Number((primaryB.crashProb - primaryB.baseCrashProb).toFixed(1)) : 0;
            const crashTone = crashDiff >= 3 ? "danger" : (crashDiff <= -3 ? "ok" : "warn");
            const turbTone = rel.turbulence_pct >= 90 ? "danger" : (rel.turbulence_pct >= 75 ? "warn" : "ok");
            const nnTone = rel.nn_mahal_pct >= 85 ? "danger" : (rel.nn_mahal_pct >= 70 ? "warn" : "ok");
            return `
              <div class="analogs-rbp-strip tone-${escapeHtml(rel.tone)}">
                <div class="analogs-rbp-col">
                  <div class="analogs-rbp-col-head">
                    <span>① 马氏先例可靠度体检${mentorBtn("mahal_reliability")}</span>
                    <em class="analogs-rbp-tag tone-${escapeHtml(rel.tone)}">${escapeHtml(rel.badge)}</em>
                  </div>
                  <div class="analogs-rbp-kpis">
                    <div class="analogs-rbp-kpi wg-inspectable" tabindex="0" data-inspect-title="马氏动荡度（Financial Turbulence）" data-inspect-badge="历史 ${rel.turbulence_pct}% 分位" data-inspect-value="${rel.turbulence.toFixed(2)}（常态均值 = 1.0）" data-inspect-tone="${turbTone}" data-inspect-body="${escapeHtml(rel.summary)}" data-inspect-note="30年盲测：高动荡盲区误差可达正常带的 2.1–2.4 倍">
                      <small>马氏动荡度</small>
                      <strong class="${turbTone === "danger" ? "neg" : turbTone === "warn" ? "mid" : "pos"}">${rel.turbulence.toFixed(2)}</strong>
                      <em>历史 ${rel.turbulence_pct}% 分位</em>
                    </div>
                    <div class="analogs-rbp-kpi wg-inspectable" tabindex="0" data-inspect-title="马氏最近 6 个去共线历史先例" data-inspect-badge="距离位于历史 ${rel.nn_mahal_pct}% 分位" data-inspect-value="均距 d = ${rel.nn_mahal.toFixed(2)}" data-inspect-tone="${nnTone}" data-inspect-body="按 7 维马氏距离（消除均线偏离与回撤共线重复计分）搜出的 6 个最像非重叠历史日：${escapeHtml(nearestSummary)}" data-inspect-note="距离越小代表历史上越有高度相似的参照先例">
                      <small>最近 6 例马氏距</small>
                      <strong class="${nnTone === "danger" ? "neg" : nnTone === "warn" ? "mid" : "pos"}">${rel.nn_mahal.toFixed(2)}</strong>
                      <em>点击看 6 个近邻</em>
                    </div>
                    <div class="analogs-rbp-kpi wg-inspectable" tabindex="0" data-inspect-title="马氏核有效独立样本量 (Neff)" data-inspect-badge="全史连续加权" data-inspect-value="Neff = ${rel.neff_120}" data-inspect-tone="accent" data-inspect-body="马氏连续核不再只看 6 个点，而是将全历史按相似度连续赋权后折算成等价独立 120 日周期数（当前 ${rel.neff_120} 个独立周期），彻底消除 Top-6 边界跳变。" data-inspect-note="越高说明当前状态落入历史高频区、分布越稳健">
                      <small>核有效周期 Neff</small>
                      <strong>${rel.neff_120}</strong>
                      <em>全史连续加权</em>
                    </div>
                  </div>
                </div>
                <div class="analogs-rbp-col">
                  <div class="analogs-rbp-col-head">
                    <span>② 实证强项 · 未来 120 日尾部回撤与暴跌概率</span>
                    <em class="analogs-rbp-tag tone-accent">30 年 OOS 显著胜基准 (p≤0.02)</em>
                  </div>
                  <div class="analogs-rbp-kpis">
                    <div class="analogs-rbp-kpi wg-inspectable" tabindex="0" data-inspect-title="马氏核 · 未来 120 日预期最大回撤" data-inspect-badge="OOS R² 显著胜基准" data-inspect-value="${fmtPct(primaryB.expectedMaxDd)}" data-inspect-tone="${primaryB.expectedMaxDd <= (primaryB.baseMaxDd || -15) - 1 ? "danger" : "warn"}" data-inspect-body="30 年零泄露盲测证明，马氏核最锋利的本领是测未来 120 日最大回撤（NDX OOS R²=+4.0%, p=0.020；SMH OOS R²=+11.3%, p=0.001）。当前条件预期最大回撤 ${fmtPct(primaryB.expectedMaxDd)}，全史基准为 ${fmtPct(primaryB.baseMaxDd)}。" data-inspect-note="用来定心理回撤底线，防止二次探底时心态崩溃">
                      <small>预期最大回撤</small>
                      <strong class="neg">${fmtPct(primaryB.expectedMaxDd)}</strong>
                      <em>基准 ${fmtPct(primaryB.baseMaxDd)}</em>
                    </div>
                    <div class="analogs-rbp-kpi wg-inspectable" tabindex="0" data-inspect-title="未来 120 日极端尾部回撤（P10 最差 10%）" data-inspect-badge="尾部风控底线" data-inspect-value="${fmtPct(primaryB.tailDdP10)}" data-inspect-tone="danger" data-inspect-body="在马氏连续核加权分布中，最差 10% 情境下未来半年可能出现的最大续跌幅度高达 ${fmtPct(primaryB.tailDdP10)}——这是决定绝不能高波扛杠杆的硬底线。" data-inspect-note="用于压力测试与现货分批留足子弹">
                      <small>最差 10% 尾部</small>
                      <strong class="neg">${fmtPct(primaryB.tailDdP10)}</strong>
                      <em>10% 极端左尾</em>
                    </div>
                    <div class="analogs-rbp-kpi wg-inspectable" tabindex="0" data-inspect-title="未来 120 日发生 ≤${primaryB.crashThr}% 暴跌概率" data-inspect-badge="条件暴跌概率" data-inspect-value="${primaryB.crashProb?.toFixed(1)}%（基准 ${primaryB.baseCrashProb?.toFixed(1)}%）" data-inspect-tone="${crashTone}" data-inspect-body="在当前 7 维状态下，未来 120 个交易日内触及 ≤${primaryB.crashThr}% 最大回撤的条件概率为 ${primaryB.crashProb?.toFixed(1)}%，较历史无条件基准（${primaryB.baseCrashProb?.toFixed(1)}%）${crashDiff >= 0 ? `偏高 +${crashDiff.toFixed(1)}` : `偏低 ${crashDiff.toFixed(1)}`} 个百分点。" data-inspect-note="SMH 暴跌概率校准 BSS = +4.7% (p=0.003)，高度可信">
                      <small>≤${primaryB.crashThr}% 暴跌概率</small>
                      <strong class="${crashTone === "danger" ? "neg" : crashTone === "ok" ? "pos" : "mid"}">${primaryB.crashProb?.toFixed(1)}%</strong>
                      <em>基准 ${primaryB.baseCrashProb?.toFixed(1)}%</em>
                    </div>
                  </div>
                </div>
              </div>
            `;
          })() : "";

          return `
            <div class="analogs-ev-panel tone-${escapeHtml(evData.tone)}" aria-label="马氏连续核动态期望与尾部回撤体检">
              <div class="analogs-ev-head">
                <div class="analogs-ev-title-group">
                  <span class="analogs-ev-eyebrow">${isMahal ? "State Street 马氏连续核 RBP · 30 年滚动样本外胜出" : `经验贝叶斯收缩 κ=${evData.kappa} · 锚定 40 年基准率`}</span>
                  <h4>
                    ${isMahal ? `马氏距离连续核动态期望 × Top ${primaryN} 纠偏分布体检` : `相似度加权动态期望（EV）与 Top ${primaryN} 样本分布体检`}
                    ${mentorBtn(isMahal ? "mahalanobis_rbp" : "analogs_dots")}
                  </h4>
                </div>
                <span class="analogs-ev-neff ${isMahal && rel ? `tone-${escapeHtml(rel.tone)}` : ""}">
                  ${isMahal && rel
                    ? `${escapeHtml(rel.badge)} · Neff ${rel.neff_120}${mentorBtn("mahal_reliability")}`
                    : `有效样本 Neff = ${primaryN}（权重 ${primaryW}% · 基准 ${100 - primaryW}%）${mentorBtn("neff_conf")}`}
                </span>
              </div>
              ${rbpStripHtml}
              <div class="analogs-ev-grid">
                ${evCards.map(b => {
                  const omStr = Number.isFinite(b.shrunkOmega) ? `Ω ${b.shrunkOmega.toFixed(2)}` : "Ω —";
                  const omTone = b.shrunkOmega !== null && b.shrunkOmega >= 2.5
                    ? "pos" : (b.shrunkOmega !== null && b.shrunkOmega < 1.3 ? "neg" : "mid");
                  const rawRrStr = b.allPositive ? "原全正" : (Number.isFinite(b.payoffRatio) ? `原赔率 ${b.payoffRatio.toFixed(2)}x` : "—");
                  const rightMetricLabel = b.engineMode === "mahalanobis" ? "核预期回撤 · 核胜率" : "最差 2 例左尾 · 收缩胜率";
                  const rightMetricMain = b.engineMode === "mahalanobis"
                    ? `<strong class="neg">${fmtPct(b.expectedMaxDd)} <span class="analogs-ev-wr-inline">${b.shrunkWr}%</span></strong>`
                    : `<strong class="${toneClass(b.worst2Avg)}">${fmtPct(b.worst2Avg)} <span class="analogs-ev-wr-inline">${b.shrunkWr}%</span></strong>`;
                  const rightMetricSub = b.engineMode === "mahalanobis"
                    ? `25–75% 带 ${fmtPct(b.p25)} ~ ${fmtPct(b.p75)} · 离散 ±${b.condStd}%`
                    : `原胜率 ${b.winRate}%（${b.winCount}胜/${b.lossCount}负）`;
                  const footMeta = b.engineMode === "mahalanobis"
                    ? `暴跌(≤${b.crashThr}%)概率 ${b.crashProb?.toFixed(1)}%（基准 ${b.baseCrashProb?.toFixed(1)}%）· Neff ${b.neff}`
                    : `均盈 ${b.avgWin !== null ? fmtPct(b.avgWin) : "—"} / 均亏 ${b.avgLoss !== null ? fmtPct(b.avgLoss) : "—"} · ${rawRrStr}`;
                  return `
                    <div class="analogs-ev-card">
                      <div class="analogs-ev-card-top">
                        <span>${escapeHtml(b.label)}</span>
                        <span class="analogs-ev-rr-group">
                          <span class="analogs-ev-rr ${omTone} wg-inspectable" tabindex="0" data-inspect-title="${escapeHtml(b.label)} · ${b.engineMode === "mahalanobis" ? "马氏连续核" : "收缩"} Omega Ω(0)" data-inspect-badge="抗噪赔率尺" data-inspect-value="Ω = ${b.shrunkOmega?.toFixed(2) ?? "—"}" data-inspect-tone="${omTone === "pos" ? "ok" : omTone === "neg" ? "danger" : "warn"}" data-inspect-body="把盈利期望面积除以亏损期望面积。即使 Top 6 样本碰巧全部收正，马氏连续核基于全历史平滑权重依然给出稳健理性的 Ω = ${b.shrunkOmega?.toFixed(2) ?? "—"}（全史基准 Ω = ${b.priorOmega?.toFixed(2) ?? "—"}）。" data-inspect-note="Top6 原始 Ω = ${b.rawOmega ?? "∞（全正）"} · ${rawRrStr}">${omStr}</span>
                          ${mentorBtn("omega_ratio")}
                        </span>
                      </div>
                      <div class="analogs-ev-main">
                        <div>
                          <small>${b.engineMode === "mahalanobis" ? "马氏连续核 EV" : "贝叶斯收缩 EV"}${mentorBtn(b.engineMode === "mahalanobis" ? "mahalanobis_rbp" : "bayes_ev")}</small>
                          <strong class="${toneClass(b.shrunkEv)}">${fmtPct(b.shrunkEv)}</strong>
                          <em class="analogs-ev-raw">Top6原 ${fmtPct(b.weightedEv)} → 基准 ${fmtPct(b.priorEv)}</em>
                        </div>
                        <div>
                          <small>${rightMetricLabel}</small>
                          ${rightMetricMain}
                          <em class="analogs-ev-raw">${rightMetricSub}</em>
                        </div>
                      </div>
                      <div class="analogs-ev-chart-wrap">
                        ${renderAnalogDotSvg(b)}
                        <div class="analogs-ev-chart-key">
                          <span>悬停/点击圆点看历史案例</span>
                          <span>○ Top6原 → ● ${b.engineMode === "mahalanobis" ? "马氏核" : "收缩"} EV</span>
                        </div>
                      </div>
                      <div class="analogs-ev-meta">${footMeta}</div>
                    </div>
                  `;
                }).join("")}
              </div>
              ${evData.verdict ? `<p class="analogs-ev-verdict"><strong>参谋解读与意见：</strong>${escapeHtml(evData.verdict)}</p>` : ""}
            </div>
          `;
        })()}

        <div class="analogs-scenarios-grid">
          ${scenariosOrder.map(key => {
            const sc = winData.scenarios[key];
            if (!sc) return "";
            const px60 = cur.close * (1 + sc.d60 / 100);
            const px120 = cur.close * (1 + sc.d120 / 100);
            return `
              <section class="scenario-card tone-${escapeHtml(sc.tone)}">
                <div class="scenario-card-head">
                  <h4>${escapeHtml(sc.label)}</h4>
                  <span class="chip ${escapeHtml(sc.tone)}">${escapeHtml(sc.tag)}</span>
                </div>
                <div class="scenario-targets">
                  <div class="scenario-target-box">
                    <span>+60 交易日 (~3月)</span>
                    <strong class="${toneClass(sc.d60)}">${fmtPct(sc.d60)}</strong>
                    <small>${escapeHtml(ticker)} ≈ ${fmtPrice(px60, data)}</small>
                  </div>
                  <div class="scenario-target-box">
                    <span>+120 交易日 (~6月)</span>
                    <strong class="${toneClass(sc.d120)}">${fmtPct(sc.d120)}</strong>
                    <small>${escapeHtml(ticker)} ≈ ${fmtPrice(px120, data)}</small>
                  </div>
                </div>
                <div class="scenario-analogs-refs">历史样本：${sc.analogs.map(escapeHtml).join(" · ")}</div>
                ${sc.banks_view ? `<div class="scenario-analogs-refs" style="color:var(--accent);font-weight:500;">${escapeHtml(sc.banks_view)}</div>` : ""}
                <p class="scenario-thesis">${escapeHtml(sc.thesis)}</p>
                <div class="scenario-watch"><strong>关键观测触发点：</strong>${escapeHtml(sc.watch)}</div>
              </section>
            `;
          }).join("")}
        </div>

        ${drawdownRecoveryHtml}

        ${catalystsTableHtml}

        <div class="analogs-disclaimer">
          <strong>纪律边界与免责声明：</strong>${escapeHtml(data.disclaimer || "本模块仅作为宏观语境与情景推演的纯观察工具，不参与也不修改 V3.2 机械融资开关。历史相似不代表未来重演，统计分位与情景推演仅供个人研究参考，不构成任何投资建议。")}
        </div>
      </div>
    `;

    // Fast in-place catalyst activation (zero DOM rebuild, zero flicker)
    const activateCatalyst = id => {
      if (!id || id === state.activeCatalystId) return;
      const idx = chartEvents.findIndex(c => c.id === id);
      if (idx < 0) return;
      state.activeCatalystId = id;
      const ev = chartEvents[idx];

      root.querySelectorAll(".analog-catalyst-pin").forEach(pin => {
        const active = pin.dataset.catId === id;
        pin.classList.toggle("is-active", active);
        const guide = pin.querySelector(".pin-guide");
        if (guide) {
          guide.setAttribute("stroke-opacity", active ? "0.85" : "0.26");
          guide.setAttribute("stroke-width", active ? "1.6" : "1");
          guide.setAttribute("stroke-dasharray", active ? "" : "2 3");
        }
      });

      root.querySelectorAll(".analogs-cat-pill").forEach(pill => {
        pill.setAttribute("aria-pressed", String(pill.dataset.catId === id));
      });

      root.querySelectorAll(".analogs-cat-table tbody tr").forEach(tr => {
        tr.classList.toggle("is-highlighted", tr.id === `cat-row-${id}`);
      });

      const detailBar = root.querySelector("#analogs-cat-detail-bar");
      if (detailBar) {
        detailBar.className = `analogs-cat-detail-bar tone-${ev.tone}`;
        detailBar.innerHTML = renderCatalystDetailHtml(ev, idx + 1, ticker);
      }
    };

    // Bind asset switcher
    root.querySelectorAll(".analogs-asset-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const nextAsset = btn.dataset.asset;
        if (nextAsset && nextAsset !== state.assetKey) {
          state.assetKey = nextAsset;
          state.selectedRank = 1;
          state.selectedRecoveryKey = null;
          render();
        }
      });
    });

    // Bind drawdown-recovery episode row & SVG highlight
    root.querySelectorAll(".dd-ep-row, .dd-ep-group").forEach(el => {
      const key = el.dataset.ddKey;
      if (!key) return;
      el.addEventListener("click", () => {
        if (state.selectedRecoveryKey !== key) {
          state.selectedRecoveryKey = key;
          render();
        }
      });
    });

    // Bind window buttons
    root.querySelectorAll(".analogs-window-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const nextWin = btn.dataset.win;
        if (nextWin && nextWin !== state.windowKey) {
          state.windowKey = nextWin;
          state.selectedRank = 1;
          render();
        }
      });
    });

    // Bind catalyst category filter buttons
    root.querySelectorAll(".analogs-cat-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const nextCat = btn.dataset.cat;
        if (nextCat && nextCat !== state.catalystCategory) {
          state.catalystCategory = nextCat;
          render();
        }
      });
    });

    // Bind numbered catalyst pins on SVG chart (hover + click)
    root.querySelectorAll(".analog-catalyst-pin").forEach(pin => {
      const id = pin.dataset.catId;
      if (!id) return;
      pin.addEventListener("pointerenter", () => activateCatalyst(id));
      pin.addEventListener("click", () => activateCatalyst(id));
    });

    // Bind catalyst pills below chart (hover + click)
    root.querySelectorAll(".analogs-cat-pill").forEach(pill => {
      const id = pill.dataset.catId;
      if (!id) return;
      pill.addEventListener("pointerenter", () => activateCatalyst(id));
      pill.addEventListener("click", () => activateCatalyst(id));
    });

    // Bind catalysts checkbox
    const catToggle = root.querySelector("#analogs-show-catalysts");
    if (catToggle) {
      catToggle.addEventListener("change", () => {
        state.showCatalysts = catToggle.checked;
        render();
      });
    }

    // Bind peers checkbox
    const peersToggle = root.querySelector("#analogs-show-peers");
    if (peersToggle) {
      peersToggle.addEventListener("change", () => {
        state.showAllPeers = peersToggle.checked;
        render();
      });
    }

    // Bind analog cards
    root.querySelectorAll(".analog-card").forEach(card => {
      card.addEventListener("click", () => {
        const nextRank = Number(card.dataset.rank);
        if (Number.isFinite(nextRank) && nextRank !== state.selectedRank) {
          state.selectedRank = nextRank;
          render();
        }
      });
    });

    // Bind interactive SVG hover
    const svg = root.querySelector(".analogs-svg");
    const overlay = root.querySelector(".analog-hover-overlay");
    const hLine = root.querySelector(".analog-hover-line");
    const dotA = root.querySelector(".analog-hover-dot-a");
    const dotB = root.querySelector(".analog-hover-dot-b");
    const readout = root.querySelector("#analogs-chart-readout");

    if (svg && overlay && hLine && dotA && dotB && readout) {
      const {W, pad, minX, maxX, xToPx, yToPx} = chart.meta;
      const plotW = W - pad.left - pad.right;

      const onMove = evt => {
        const rect = svg.getBoundingClientRect();
        if (!rect.width) return;
        const svgX = ((evt.clientX - rect.left) / rect.width) * W;
        const clampedPx = Math.max(pad.left, Math.min(W - pad.right, svgX));
        const dayX = minX + ((clampedPx - pad.left) / plotW) * (maxX - minX);

        if (dayX <= 0) {
          const pCur = interpolateAt(winData.past_offsets, winData.current_past, dayX);
          const pAna = interpolateAt(winData.past_offsets, selected.past, dayX);
          if (!pCur || !pAna) return;
          const px = xToPx(pCur.x).toFixed(1);
          hLine.setAttribute("x1", px);
          hLine.setAttribute("x2", px);
          hLine.setAttribute("visibility", "visible");
          dotB.setAttribute("cx", px);
          dotB.setAttribute("cy", yToPx(pCur.y).toFixed(1));
          dotB.setAttribute("visibility", "visible");
          dotA.setAttribute("cx", px);
          dotA.setAttribute("cy", yToPx(pAna.y).toFixed(1));
          dotA.setAttribute("visibility", "visible");
          const nearby = state.showCatalysts
            ? chartEvents.find(c => Math.abs(c.trading_day - pCur.x) <= 3)
            : null;
          if (nearby) activateCatalyst(nearby.id);
          const catChip = nearby
            ? `<span style="color:var(--accent);font-weight:600;">催化 #${chartEvents.indexOf(nearby) + 1}：${escapeHtml(nearby.short_label)}</span>`
            : "";
          const dayLbl = pCur.x === 0 ? "T=0（今日基准）" : `T${pCur.x} 交易日`;
          readout.innerHTML = `<span><strong>${dayLbl}</strong></span><span>当前${escapeHtml(shortName)}：<strong>${fmtPct(pCur.y)}</strong></span><span>#${selected.rank} ${escapeHtml(selected.short_label)}：<strong>${fmtPct(pAna.y)}</strong></span><span>差值：<strong>${fmtPct(pCur.y - pAna.y)}</strong></span>${catChip}`;
        } else {
          const pAna = interpolateAt(winData.fwd_offsets, selected.fwd, dayX);
          const pMed = interpolateAt(winData.fwd_offsets, winData.envelope.p50, dayX);
          const p25 = interpolateAt(winData.fwd_offsets, winData.envelope.p25, dayX);
          const p75 = interpolateAt(winData.fwd_offsets, winData.envelope.p75, dayX);
          if (!pAna || !pMed || !p25 || !p75) return;
          const px = xToPx(pAna.x).toFixed(1);
          hLine.setAttribute("x1", px);
          hLine.setAttribute("x2", px);
          hLine.setAttribute("visibility", "visible");
          dotA.setAttribute("cx", px);
          dotA.setAttribute("cy", yToPx(pAna.y).toFixed(1));
          dotA.setAttribute("visibility", "visible");
          dotB.setAttribute("visibility", "hidden");
          readout.innerHTML = `<span><strong>T+${pAna.x} 交易日</strong></span><span>#${selected.rank} 实际后续：<strong>${fmtPct(pAna.y)}</strong></span><span>50分位中位数：<strong>${fmtPct(pMed.y)}</strong></span><span>25–75分位区间：<strong>${fmtPct(p25.y)} ~ ${fmtPct(p75.y)}</strong></span>`;
        }
      };

      const onLeave = () => {
        hLine.setAttribute("visibility", "hidden");
        dotA.setAttribute("visibility", "hidden");
        dotB.setAttribute("visibility", "hidden");
        readout.innerHTML = defaultReadout;
      };

      overlay.addEventListener("pointermove", onMove);
      overlay.addEventListener("pointerleave", onLeave);
    }
  }

  render();

  let reloadingAnalogs = false;
  window.reloadWealthAnalogs = () => {
    if (reloadingAnalogs) return;
    reloadingAnalogs = true;
    const s = document.createElement("script");
    s.src = "./data/analogs-public.js?t=" + Date.now();
    const done = () => {
      s.remove();
      reloadingAnalogs = false;
      render();
    };
    s.onload = done;
    s.onerror = done;
    document.head.appendChild(s);
  };
})();
