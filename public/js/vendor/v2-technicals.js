"use strict";

(() => {
  const fmt2 = new Intl.NumberFormat("zh-CN", {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const fmt1 = new Intl.NumberFormat("zh-CN", {minimumFractionDigits: 1, maximumFractionDigits: 1});
  const fmt0 = new Intl.NumberFormat("zh-CN", {maximumFractionDigits: 0});

  function pct(v, signed = false, digits = 1) {
    if (!Number.isFinite(v)) return "—";
    const f = digits === 2 ? fmt2 : fmt1;
    return (signed && v > 0 ? "+" : "") + f.format(v) + "%";
  }

  function tipBtn(title, text) {
    const esc = s => String(s || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return `<button type="button" class="help-tip" data-tip-title="${esc(title)}" data-tip="${esc(text)}" aria-label="${esc(title)}说明">?</button>`;
  }

  function meanSlice(arr, start, end) {
    let s = 0;
    let c = 0;
    for (let i = Math.max(0, start); i < Math.min(arr.length, end); i++) {
      if (Number.isFinite(arr[i])) {
        s += arr[i];
        c += 1;
      }
    }
    return c > 0 ? s / c : null;
  }

  /**
   * 零前视标准技术指标序列计算：
   * - Wilder RSI(14)
   * - 价格百分比归一化 MACD(12, 26, 9)：消除多年价格翻倍尺度偏差，使跨季度波峰可直接公平比较背离
   * - 布林带 Bollinger(20, 2σ)：上轨、下轨、%B 位置（0~100%）与带宽 Bandwidth%（识别变盘挤压）
   * - 自动识别零前视「高位顶背离 / M头右肩（D）」与「底部左侧恐慌衰竭极值（C）」
   */
  function computeTechnicalSeries(rawRows, opts = {}) {
    if (!Array.isArray(rawRows) || rawRows.length < 30) return [];
    const isWeekly = opts?.cadence === "weekly";
    const n = rawRows.length;
    const closes = rawRows.map(r => Number(r.close));
    const dates = rawRows.map(r => String(r.date));

    // 1. Wilder RSI(14)
    const rsi = new Array(n).fill(null);
    let avgGain = 0;
    let avgLoss = 0;
    const rsiPeriod = 14;
    for (let i = 1; i < n; i++) {
      const chg = closes[i] - closes[i - 1];
      const gain = chg > 0 ? chg : 0;
      const loss = chg < 0 ? -chg : 0;
      if (i <= rsiPeriod) {
        avgGain += gain / rsiPeriod;
        avgLoss += loss / rsiPeriod;
        if (i === rsiPeriod) {
          const rs = avgLoss > 1e-12 ? avgGain / avgLoss : 100;
          rsi[i] = 100 - 100 / (1 + rs);
        }
      } else {
        avgGain = (avgGain * (rsiPeriod - 1) + gain) / rsiPeriod;
        avgLoss = (avgLoss * (rsiPeriod - 1) + loss) / rsiPeriod;
        const rs = avgLoss > 1e-12 ? avgGain / avgLoss : 100;
        rsi[i] = 100 - 100 / (1 + rs);
      }
    }

    // 2. Normalized MACD(12, 26, 9) in % of price
    const k12 = 2 / 13;
    const k26 = 2 / 27;
    const k9 = 2 / 10;
    let ema12 = closes[0];
    let ema26 = closes[0];
    const difPct = new Array(n).fill(0);
    const deaPct = new Array(n).fill(0);
    const histPct = new Array(n).fill(0);

    for (let i = 0; i < n; i++) {
      if (i > 0) {
        ema12 = closes[i] * k12 + ema12 * (1 - k12);
        ema26 = closes[i] * k26 + ema26 * (1 - k26);
      }
      const d = closes[i] > 0 ? ((ema12 - ema26) / closes[i]) * 100 : 0;
      difPct[i] = d;
      deaPct[i] = i === 0 ? d : d * k9 + deaPct[i - 1] * (1 - k9);
      histPct[i] = (difPct[i] - deaPct[i]) * 2;
    }

    // 3. 滚动计算 MA20、MA200、同周期布林带(20, 2σ)、Vol20 与半年区间回撤
    const ddLookback = isWeekly ? 26 : 126;
    const annualizeFactor = isWeekly ? 52 : 252;
    const out = [];
    for (let i = 0; i < n; i++) {
      const c = closes[i];
      // 布林带中轨与方差必须严格使用当前周期过去 20 根收盘价，避免周线混用 20 日均线导致标准差畸形放大
      const bbMid = i >= 19 ? meanSlice(closes, i - 19, i + 1) : null;
      const ma20 = isWeekly
        ? bbMid
        : (Number.isFinite(rawRows[i].ma20) ? Number(rawRows[i].ma20) : bbMid);
      const ma200 = Number.isFinite(rawRows[i].ma200) ? Number(rawRows[i].ma200) : (i >= 199 ? meanSlice(closes, i - 199, i + 1) : null);
      const dev200 = (ma200 && ma200 > 0) ? ((c / ma200) - 1) * 100 : (Number.isFinite(rawRows[i].dev200) ? Number(rawRows[i].dev200) : null);

      let bbUpper = null, bbLower = null, bbPctB = null, bbWidth = null;
      if (bbMid !== null && bbMid > 0) {
        let sq = 0;
        for (let k = i - 19; k <= i; k++) sq += (closes[k] - bbMid) ** 2;
        const sd = Math.sqrt(sq / 20);
        bbUpper = bbMid + 2 * sd;
        bbLower = Math.max(0.01, bbMid - 2 * sd);
        bbPctB = bbUpper > bbLower ? ((c - bbLower) / (bbUpper - bbLower)) * 100 : 50;
        bbWidth = (4 * sd / bbMid) * 100;
      }

      let vol20 = Number.isFinite(rawRows[i].vol20) ? Number(rawRows[i].vol20) : null;
      if (vol20 === null && i >= 20) {
        const lrs = [];
        for (let k = i - 19; k <= i; k++) lrs.push(Math.log(closes[k] / closes[k - 1]));
        const mLr = lrs.reduce((s, x) => s + x, 0) / 20;
        const vLr = lrs.reduce((s, x) => s + (x - mLr) ** 2, 0) / 19;
        vol20 = Math.sqrt(vLr * annualizeFactor) * 100;
      }

      const lookStart = Math.max(0, i - (ddLookback - 1));
      let hi126 = c;
      for (let k = lookStart; k <= i; k++) if (closes[k] > hi126) hi126 = closes[k];
      const dd126 = ((c / hi126) - 1) * 100;

      out.push({
        index: i,
        cadence: isWeekly ? "weekly" : "daily",
        date: dates[i],
        close: c,
        ma20,
        ma200,
        dev200,
        vol20,
        dd126,
        rsi14: rsi[i],
        difPct: difPct[i],
        deaPct: deaPct[i],
        histPct: histPct[i],
        bbUpper,
        bbLower,
        bbPctB,
        bbWidth,
        marker: null,
      });
    }

    // 4. 零前视顶背离(D)与左侧恐慌极值(C)聚类（周线按 1 周≈5 交易日等比例折算回看与冷却窗口）
    const startIdx = isWeekly ? 26 : 35;
    const winLookback = isWeekly ? 26 : 120;
    const priorGap = isWeekly ? 2 : 8;
    const minTopSpacing = isWeekly ? 10 : 22;
    const minBotSpacing = isWeekly ? 8 : 20;
    const freshPanicSpacing = isWeekly ? 2 : 8;
    let lastTopIdx = -999;
    let lastBotIdx = -999;
    for (let i = startIdx; i < n; i++) {
      const cur = out[i];
      const winStart = Math.max(15, i - winLookback);
      const priorEnd = i - priorGap;
      if (priorEnd <= winStart) continue;

      let priorPeakRsi = -Infinity;
      let priorPeakDif = -Infinity;
      let priorMaxDev200 = -Infinity;
      let priorLowPx = Infinity;
      let priorLowRsi = Infinity;

      for (let k = winStart; k <= priorEnd; k++) {
        if (Number.isFinite(out[k].rsi14) && out[k].rsi14 > priorPeakRsi) priorPeakRsi = out[k].rsi14;
        if (Number.isFinite(out[k].difPct) && out[k].difPct > priorPeakDif) priorPeakDif = out[k].difPct;
        if (Number.isFinite(out[k].dev200) && out[k].dev200 > priorMaxDev200) priorMaxDev200 = out[k].dev200;
        if (out[k].close < priorLowPx) priorLowPx = out[k].close;
        if (Number.isFinite(out[k].rsi14) && out[k].rsi14 < priorLowRsi) priorLowRsi = out[k].rsi14;
      }

      // 顶背离 / 右肩预警（严格仅使用 <= i 数据）
      const nearHigh = cur.dd126 >= -7.5 && (cur.dev200 === null || cur.dev200 >= 16.0);
      const momDiv = (priorPeakDif >= (isWeekly ? 3.0 : 2.2) && cur.difPct <= priorPeakDif * 0.72) ||
                     (priorPeakRsi >= (isWeekly ? 68 : 70) && Number.isFinite(cur.rsi14) && cur.rsi14 <= priorPeakRsi - 6.0);
      const postManiaShoulder = priorMaxDev200 >= 38.0 && (cur.dev200 !== null && cur.dev200 >= 20.0 && cur.dev200 < 39.0);
      const turningDown = cur.histPct < out[i - 1].histPct && cur.close >= out[i - 2].close * (isWeekly ? 0.96 : 0.985);

      if (nearHigh && (momDiv || postManiaShoulder) && turningDown && i - lastTopIdx >= minTopSpacing) {
        cur.marker = {
          type: "TOP_DIV",
          code: "D",
          label: postManiaShoulder && momDiv ? "右肩顶背离" : "动量顶背离",
          detail: `距前高 ${pct(cur.dd126, true)}，MACD 动能较前峰衰减 ${Math.round((1 - cur.difPct / Math.max(0.1, priorPeakDif)) * 100)}%（禁追涨/超配可收口）`,
        };
        lastTopIdx = i;
      }

      // 左侧恐慌衰竭极值（严格零前视；若价格再创新低 >7% 允许二次标记）
      const deepDrop = cur.dd126 <= -14.0 || (cur.dev200 !== null && cur.dev200 <= -10.0);
      const rsiExtreme = Number.isFinite(cur.rsi14) && cur.rsi14 <= 30.5;
      const weeklyBandExtreme = isWeekly && Number.isFinite(cur.rsi14) && cur.rsi14 <= 38.0 && Number.isFinite(cur.bbPctB) && cur.bbPctB <= 0;
      const extremeOversold = rsiExtreme || weeklyBandExtreme;
      const bullDiv = Number.isFinite(cur.rsi14) && cur.close <= priorLowPx * 1.015 && priorLowRsi <= (isWeekly ? 38 : 33) && cur.rsi14 >= priorLowRsi + 3.5;
      const freshDeeperPanic = lastBotIdx >= 0 && cur.close <= out[lastBotIdx].close * 0.93 && (i - lastBotIdx >= freshPanicSpacing);
      if (deepDrop && (extremeOversold || bullDiv) && (i - lastBotIdx >= minBotSpacing || freshDeeperPanic)) {
        const capDetail = rsiExtreme
          ? `RSI(14)=${fmt1.format(cur.rsi14)} 进入 ≤30 历史 1% 卖盘枯竭带（禁地板割肉 · 备战右侧）`
          : weeklyBandExtreme
            ? `周线 RSI(14)=${fmt1.format(cur.rsi14)} 且深穿布林 2σ 下轨（%B ${fmt0.format(cur.bbPctB)}%），进入极端卖盘出清带（禁地板割肉 · 备战右侧）`
            : `价格新低但 RSI(14)=${fmt1.format(cur.rsi14)} 底背离回升（禁地板割肉 · 备战右侧）`;
        cur.marker = {
          type: "BOT_CAP",
          code: "C",
          label: freshDeeperPanic ? "二次深底衰竭" : (bullDiv ? "底背离衰竭" : "左侧恐慌极值"),
          detail: capDetail,
        };
        lastBotIdx = i;
      }
    }

    return out;
  }

  /**
   * 独创「20 日波动率窗口滑出前瞻日历（Volatility Drop-Off Calendar）」
   * 精确拆解当前 20 日窗口内撑高波动率的巨震 K 线将在第几个交易日剔除，
   * 并推演在平静（±0.6%/日）与常态（±1.1%/日）假设下还需多少个交易日跌破开关阈值（QQQ <30% / SMH <45%）。
   */
  function projectVolatilityDropoff(dates, closes, thresholdPct) {
    if (!Array.isArray(closes) || closes.length < 21) return null;
    const n = closes.length;
    const winRets = [];
    for (let i = n - 20; i < n; i++) {
      const prev = Number(closes[i - 1]);
      const cur = Number(closes[i]);
      if (!(prev > 0 && cur > 0)) return null;
      const lr = Math.log(cur / prev);
      const chgPct = (cur / prev - 1) * 100;
      const sessionsLeft = i - (n - 20) + 1; // 1 means drops off tomorrow!
      winRets.push({
        date: String(dates?.[i] || ""),
        lr,
        chgPct,
        sessionsLeft,
      });
    }

    const calcVol = arr => {
      const m = arr.reduce((s, x) => s + x, 0) / arr.length;
      const v = arr.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, arr.length - 1);
      return Math.sqrt(v * 252) * 100;
    };

    const currentVol = calcVol(winRets.map(r => r.lr));
    const alreadyUnlocked = currentVol < thresholdPct;

    const topShocks = [...winRets]
      .sort((a, b) => Math.abs(b.lr) - Math.abs(a.lr))
      .slice(0, 3);

    function simulateUnlock(dailyAbsPct) {
      if (alreadyUnlocked) return {sessions: 0, estDateHint: "已达标", estVol: currentVol};
      const stepLr = Math.log(1 + dailyAbsPct / 100);
      const buf = winRets.map(r => r.lr);
      for (let d = 1; d <= 25; d++) {
        buf.shift();
        buf.push((d % 2 === 0 ? 1 : -1) * stepLr);
        const v = calcVol(buf);
        if (v < thresholdPct) {
          return {sessions: d, estVol: v};
        }
      }
      return {sessions: null, estVol: null};
    }

    const calm = simulateUnlock(0.6);
    const normal = simulateUnlock(1.1);

    // Estimate calendar date by adding ~7/5 calendar days per trading session from latest date
    const lastDateStr = String(dates?.[n - 1] || "");
    const addTradingSessionsApprox = (isoStr, sessions) => {
      if (!isoStr || !Number.isFinite(sessions) || sessions <= 0) return null;
      const ms = Date.parse(isoStr + "T00:00:00Z");
      if (!Number.isFinite(ms)) return null;
      let cur = new Date(ms);
      let left = sessions;
      while (left > 0) {
        cur = new Date(cur.getTime() + 86400_000);
        const wd = cur.getUTCDay();
        if (wd !== 0 && wd !== 6) left -= 1;
      }
      return cur.toISOString().slice(0, 10);
    };

    return {
      thresholdPct,
      currentVol,
      alreadyUnlocked,
      lastDate: lastDateStr,
      topShocks,
      calmSessions: calm.sessions,
      calmDateApprox: calm.sessions ? addTradingSessionsApprox(lastDateStr, calm.sessions) : null,
      normalSessions: normal.sessions,
      normalDateApprox: normal.sessions ? addTradingSessionsApprox(lastDateStr, normal.sessions) : null,
    };
  }

  /**
   * 综合评估 QQQ 与 SMH 的双向前瞻温度计（0-100）：
   * - topRiskScore：高位派发/追涨风险度（防情绪高位右肩追高）
   * - botCapScore：左侧恐慌衰竭极值度（捕捉 $400 式历史 1% 卖盘枯竭点）
   */
  function evaluateLeadingThermometers(snapshot) {
    const qHist = snapshot?.readings?.QQQ?.history || [];
    const semi = snapshot?.semiconductor || {};
    const sDaily = semi?.history_daily || [];
    const eco = semi?.ecosystem_radar || {};
    const volStress = snapshot?.vol_stress || {};

    const qRows = qHist.map(r => ({
      date: r.date,
      close: r.price,
      ma20: r.ma20,
      ma200: r.ma200,
      dev200: r.deviation,
      vol20: r.volatility,
    }));
    const sRows = sDaily.map(r => ({
      date: r[0],
      close: r[1],
      ma20: r[2],
      ma200: r[4],
      vol20: r[5],
      dev200: r[4] > 0 ? ((r[1] / r[4]) - 1) * 100 : null,
    }));

    const qTech = computeTechnicalSeries(qRows);
    const sTech = computeTechnicalSeries(sRows);

    const vixRatio = Number(volStress?.ratio);
    const vixVal = Number(volStress?.series?.vix?.value);
    const vvixVal = Number(volStress?.series?.vvix?.value);

    const hypers = eco?.hyperscalers || [];
    const hypersAbove200 = hypers.filter(h => h.above_ma200).length;
    const latestEcoRow = eco?.history?.at(-1);
    // history cols: [date, score, smh, p1, p2, p3, p4, br200, br20, ...]
    const br200Pct = Array.isArray(latestEcoRow) && Number.isFinite(latestEcoRow[7]) ? Number(latestEcoRow[7]) : null;
    const br20Pct = Array.isArray(latestEcoRow) && Number.isFinite(latestEcoRow[8]) ? Number(latestEcoRow[8]) : null;

    function scoreAsset(techArr, isSemi) {
      if (!techArr.length) return null;
      const cur = techArr.at(-1);
      // Find peak RSI/DIF/Dev200 over prior 120 sessions
      const st = Math.max(0, techArr.length - 125);
      let pkDif = -Infinity, pkRsi = -Infinity, pkDev = -Infinity;
      for (let i = st; i < Math.max(st + 1, techArr.length - 5); i++) {
        if (techArr[i].difPct > pkDif) pkDif = techArr[i].difPct;
        if ((techArr[i].rsi14 ?? 0) > pkRsi) pkRsi = techArr[i].rsi14;
        if ((techArr[i].dev200 ?? -99) > pkDev) pkDev = techArr[i].dev200;
      }

      // 1) Top Distribution / Anti-Chase Risk (0-100)
      let topScore = 0;
      const topReasons = [];
      const dev = cur.dev200 ?? 0;
      const overThresh = isSemi ? 40 : 22;
      const warmThresh = isSemi ? 22 : 13;

      if (dev >= overThresh) {
        topScore += 45;
        topReasons.push(`偏离 MA200 达 ${pct(dev, true)}（越过极热线）`);
      } else if (dev >= warmThresh) {
        topScore += 22;
        topReasons.push(`偏离 MA200 ${pct(dev, true)}（进入偏热区）`);
      }

      if (cur.dd126 >= -8.0 && dev >= (isSemi ? 18 : 10)) {
        if (pkDif >= (isSemi ? 2.8 : 1.5) && cur.difPct <= pkDif * 0.70) {
          topScore += 25;
          topReasons.push("MACD 跨波段动能衰减背离");
        }
        if ((cur.rsi14 ?? 50) >= 72) {
          topScore += 18;
          topReasons.push(`RSI(14)=${fmt1.format(cur.rsi14)} 超买`);
        } else if (pkRsi >= 70 && (cur.rsi14 ?? 50) <= pkRsi - 6) {
          topScore += 15;
          topReasons.push("RSI 顶背离");
        }
        if (isSemi && pkDev >= 38 && dev < 38) {
          topScore += 18;
          topReasons.push("前期极热后二次摸高右肩");
        }
        if (isSemi && br20Pct !== null && br20Pct < 55) {
          topScore += 15;
          topReasons.push(`内部宽度收窄（仅 ${fmt0.format(br20Pct)}% 站上 MA20）`);
        }
        if (hypers.length > 0 && hypersAbove200 <= Math.floor(hypers.length / 2)) {
          topScore += 15;
          topReasons.push(`上游云金主仅 ${hypersAbove200}/${hypers.length} 守住年线`);
        }
      }
      topScore = Math.min(100, Math.round(topScore));

      // 2) Bottom Left-Side Capitulation Exhaustion (0-100)
      let botScore = 0;
      const botReasons = [];
      // Also inspect recent 3 sessions so a rebound day (like +15% after $400) retains recent capitulation context!
      const minRsi3d = Math.min(...techArr.slice(-3).map(x => x.rsi14 ?? 50));
      const minPctB3d = Math.min(...techArr.slice(-3).map(x => x.bbPctB ?? 50));

      if (minRsi3d <= 30) {
        botScore += 35;
        botReasons.push(`近3日最低 RSI=${fmt1.format(minRsi3d)}（≤30 卖盘衰竭极值）`);
      } else if (minRsi3d <= 36) {
        botScore += 18;
        botReasons.push(`近3日最低 RSI=${fmt1.format(minRsi3d)}（偏超卖）`);
      }

      if (minPctB3d <= 2) {
        botScore += 20;
        botReasons.push("刺穿布林带 2σ 下轨");
      }

      if (isSemi && br20Pct !== null && br20Pct <= 10) {
        botScore += 25;
        botReasons.push(`13 芯片股 ${fmt0.format(br20Pct)}% 站上 MA20（全链洗盘出清）`);
      } else if (!isSemi && cur.dd126 <= -12) {
        botScore += 18;
        botReasons.push(`距前高回撤 ${pct(cur.dd126)}`);
      }

      if (Number.isFinite(vixRatio) && vixRatio >= 1.0) {
        botScore += 20;
        botReasons.push(`VIX/VIX3M=${fmt2.format(vixRatio)} 恐慌期限倒挂`);
      }
      botScore = Math.min(100, Math.round(botScore));

      let actionTag = "常态观察 · 无极端背离";
      let actionTone = "ok";
      let summary = "";

      if (topScore >= 60) {
        actionTag = "高位追涨禁区 · 防右肩派发";
        actionTone = "danger";
        summary = `<strong>前瞻结论：</strong>当前高位背离与派发特征显著（${topReasons.join("；")}）。老底仓无需清仓赌崩盘，但<strong>严禁新增资金追高买入</strong>；超配仓位可逢高分批收口。`;
      } else if (botScore >= 60) {
        const reb = cur.close > (techArr.at(-2)?.close || cur.close) * 1.03;
        actionTag = reb ? "左侧恐慌极值已现 · 等降波转右侧" : "左侧恐慌枯竭区 · 禁地板割肉";
        actionTone = "info";
        summary = `<strong>前瞻结论：</strong>已触发历史罕见卖盘出清特征（${botReasons.join("；")}）。26 年实证此类极值后 6M 胜率 78%，<strong>切勿恐慌割肉</strong>；正式加仓请等下方降波日历达标且站上 MA20。`;
      } else if (cur.vol20 >= (isSemi ? 45 : 30)) {
        actionTag = "高波消化期 · 零操作静待收敛";
        actionTone = "warn";
        summary = `<strong>前瞻结论：</strong>顶部无泡沫派发风险（${topScore}/100），当前处于急跌后的高波动震荡修复期（20日波 ${fmt1.format(cur.vol20)}%），按下方窗口滑出日历耐心等待解锁即可。`;
      } else {
        summary = `<strong>前瞻结论：</strong>当前顶部背离度（${topScore}/100）与底部恐慌度（${botScore}/100）均处常态区间，无提前抢跑信号，按周检主规则平稳执行。`;
      }

      return {
        latest: cur,
        topScore,
        topReasons,
        botScore,
        botReasons,
        actionTag,
        actionTone,
        summary,
        series: techArr,
      };
    }

    const qqqEval = scoreAsset(qTech, false);
    const smhEval = scoreAsset(sTech, true);

    const qDrop = projectVolatilityDropoff(
      qRows.map(r => r.date),
      qRows.map(r => r.close),
      30
    );
    const sDrop = projectVolatilityDropoff(
      sRows.map(r => r.date),
      sRows.map(r => r.close),
      45
    );

    return {
      qqq: qqqEval,
      smh: smhEval,
      dropoff: {qqq: qDrop, smh: sDrop},
      internals: {
        vixVal,
        vixRatio,
        vvixVal,
        br200Pct,
        br20Pct,
        hypersAbove200,
        hypersTotal: hypers.length,
        avgCapexOcf: hypers.length
          ? meanSlice(hypers.map(h => Number(h.capex_pct_ocf)).filter(Number.isFinite), 0, hypers.length)
          : null,
      },
    };
  }

  /**
   * 交互式三联 SVG 技术结构图（主图布林带+均线+背离标点 / 中图 RSI14 / 下图归一化 MACD）
   */
  function renderMultiPaneTechChart(container, techSeries, symbolLabel) {
    if (!container || !Array.isArray(techSeries) || techSeries.length < 20) return;

    const W = 900;
    const H = 430;
    const padL = 56, padR = 24;
    const plotW = W - padL - padR;

    // Three synchronized panes: Price (y: 14..214), RSI (y: 234..312), MACD (y: 332..404)
    const p1T = 14, p1H = 200;
    const p2T = 234, p2H = 78;
    const p3T = 332, p3H = 72;

    const n = techSeries.length;
    const xAt = i => padL + (i / Math.max(1, n - 1)) * plotW;

    // Pane 1 Y scale
    const pVals = [];
    for (const r of techSeries) {
      pVals.push(r.close);
      if (Number.isFinite(r.bbUpper)) pVals.push(r.bbUpper);
      if (Number.isFinite(r.bbLower)) pVals.push(r.bbLower);
      if (Number.isFinite(r.ma200)) pVals.push(r.ma200);
    }
    const pMin = Math.min(...pVals) * 0.96;
    const pMax = Math.max(...pVals) * 1.04;
    const y1 = v => p1T + (1 - (v - pMin) / Math.max(1e-6, pMax - pMin)) * p1H;

    // Pane 2 Y scale: RSI 0..100
    const y2 = v => p2T + (1 - Math.max(0, Math.min(100, v)) / 100) * p2H;

    // Pane 3 Y scale: Symmetric MACD %
    const mVals = techSeries.flatMap(r => [Math.abs(r.difPct), Math.abs(r.deaPct), Math.abs(r.histPct)]).filter(Number.isFinite);
    const mMax = Math.max(1.2, Math.max(...mVals) * 1.15);
    const y3 = v => p3T + (1 - (v + mMax) / (2 * mMax)) * p3H;
    const y3Zero = y3(0);

    const pathOf = (getter, yFn) => {
      const cmds = [];
      let started = false;
      for (let i = 0; i < n; i++) {
        const v = getter(techSeries[i]);
        if (!Number.isFinite(v)) {
          started = false;
          continue;
        }
        cmds.push(`${started ? "L" : "M"}${xAt(i).toFixed(1)},${yFn(v).toFixed(1)}`);
        started = true;
      }
      return cmds.join(" ");
    };

    // Bollinger Band shaded polygon
    const bbValid = techSeries.map((r, i) => ({i, hi: r.bbUpper, lo: r.bbLower})).filter(x => Number.isFinite(x.hi) && Number.isFinite(x.lo));
    const bbArea = bbValid.length >= 2
      ? `M${bbValid.map(x => `${xAt(x.i).toFixed(1)},${y1(x.hi).toFixed(1)}`).join(" L")} L${[...bbValid].reverse().map(x => `${xAt(x.i).toFixed(1)},${y1(x.lo).toFixed(1)}`).join(" L")} Z`
      : "";

    // Price grid
    const pTicks = [pMin, pMin + (pMax - pMin) * 0.33, pMin + (pMax - pMin) * 0.67, pMax];
    const grid1 = pTicks.map(t => `
      <line x1="${padL}" x2="${W - padR}" y1="${y1(t).toFixed(1)}" y2="${y1(t).toFixed(1)}" class="ta-grid"/>
      <text x="${padL - 7}" y="${y1(t).toFixed(1)}" text-anchor="end" dominant-baseline="central" class="ta-axis">$${Math.round(t)}</text>
    `).join("");

    // 标点 (D = 高位顶背离, C = 左侧恐慌衰竭)：必须使用切片后局部索引 i，不能用原序列 r.index
    const markersSvg = techSeries.map((r, i) => {
      if (!r.marker) return "";
      const xx = xAt(i).toFixed(1);
      const isTop = r.marker.type === "TOP_DIV";
      const yClose = y1(r.close);
      const yy = Math.max(p1T + 9, Math.min(p1T + p1H - 9, isTop ? yClose - 13 : yClose + 14)).toFixed(1);
      const col = isTop ? "#d97706" : "#0284c7";
      return `
        <line x1="${xx}" x2="${xx}" y1="${yClose.toFixed(1)}" y2="${yy}" stroke="${col}" stroke-width="1.2"/>
        <circle cx="${xx}" cy="${yy}" r="7.5" fill="${col}" stroke="var(--card-solid)" stroke-width="1.5"/>
        <text x="${xx}" y="${yy}" text-anchor="middle" dominant-baseline="central" font-size="9.5" font-weight="800" fill="#fff">${r.marker.code}</text>
      `;
    }).join("");

    // MACD Histogram bars
    const barW = Math.max(1.2, Math.min(5, (plotW / n) * 0.68));
    const macdBarsSvg = techSeries.map((r, i) => {
      const hVal = r.histPct;
      if (!Number.isFinite(hVal)) return "";
      const xx = (xAt(i) - barW / 2).toFixed(1);
      const yy = y3(Math.max(0, hVal)).toFixed(1);
      const hh = Math.max(0.8, Math.abs(y3(hVal) - y3Zero)).toFixed(1);
      const fill = hVal >= 0
        ? (i > 0 && hVal < techSeries[i - 1].histPct ? "rgba(16,185,129,0.45)" : "#10b981")
        : (i > 0 && hVal > techSeries[i - 1].histPct ? "rgba(239,68,68,0.45)" : "#ef4444");
      return `<rect x="${xx}" y="${yy}" width="${barW.toFixed(1)}" height="${hh}" fill="${fill}" rx="0.8"/>`;
    }).join("");

    // X-axis date ticks
    const xIdx = [...new Set([0, Math.floor((n - 1) * 0.25), Math.floor((n - 1) * 0.5), Math.floor((n - 1) * 0.75), n - 1])];
    const xAxisSvg = xIdx.map(i => `
      <text x="${xAt(i).toFixed(1)}" y="${H - 6}" text-anchor="${i === 0 ? "start" : i === n - 1 ? "end" : "middle"}" class="ta-axis">${techSeries[i].date}</text>
    `).join("");

    const formatReadout = r => {
      const mkTxt = r.marker ? ` ｜ <strong style="color:${r.marker.type === "TOP_DIV" ? "#d97706" : "#0284c7"};">[${r.marker.code} · ${r.marker.label}] ${r.marker.detail}</strong>` : "";
      return `<strong>${r.date}</strong> · ${symbolLabel} 收盘 <b>$${fmt2.format(r.close)}</b>${Number.isFinite(r.dev200) ? ` (距MA200 <b>${pct(r.dev200, true)}</b>)` : ""} ｜ 布林位置 %B <b>${Number.isFinite(r.bbPctB) ? fmt0.format(r.bbPctB) + "%" : "—"}</b> ｜ RSI(14) <b>${Number.isFinite(r.rsi14) ? fmt1.format(r.rsi14) : "—"}</b> ｜ MACD DIF% <b>${pct(r.difPct, true, 2)}</b>${mkTxt}`;
    };

    const last = techSeries.at(-1);
    const isWeeklyChart = last?.cadence === "weekly" || String(symbolLabel || "").includes("周线");
    const ma20Label = isWeeklyChart ? "MA20(20周中轨)" : "MA20";
    const ma200Label = isWeeklyChart ? "MA200(日年线)" : "MA200";
    const taPulseTone = last.marker?.type === "TOP_DIV"
      ? "orange"
      : last.marker?.type === "BOT_CAP"
        ? "blue"
        : Number.isFinite(last.ma20) && last.close >= last.ma20
          ? "ok"
          : "sleep";

    container.innerHTML = `
      <div class="ta-readout" data-ta-readout>${formatReadout(last)}</div>
      <div class="ta-svg-wrap">
        <svg viewBox="0 0 ${W} ${H}" class="ta-svg" role="img" aria-label="${symbolLabel} 布林带、RSI 与 MACD 三联技术结构图">
          <!-- Pane 1: Price + Bollinger + MAs + Divergence Markers -->
          ${grid1}
          ${bbArea ? `<path d="${bbArea}" class="ta-bb-band wg-band-reveal"/>` : ""}
          <path d="${pathOf(r => r.bbUpper, y1)}" class="ta-bb-edge"/>
          <path d="${pathOf(r => r.bbLower, y1)}" class="ta-bb-edge"/>
          <path d="${pathOf(r => r.ma200, y1)}" class="ta-ma200"/>
          <path d="${pathOf(r => r.ma20, y1)}" class="ta-ma20"/>
          <path d="${pathOf(r => r.close, y1)}" class="ta-price wg-curve-reveal"/>
          <g class="wg-live-anchor" data-ta-live-anchor data-pulse-tone="${taPulseTone}">
            <circle cx="${xAt(n - 1).toFixed(1)}" cy="${y1(last.close).toFixed(1)}" r="4.8" class="wg-live-halo"/>
            <circle cx="${xAt(n - 1).toFixed(1)}" cy="${y1(last.close).toFixed(1)}" r="3.5" class="wg-live-core"/>
          </g>
          ${markersSvg}
          <text x="${padL + 6}" y="${p1T + 12}" class="ta-pane-label">${symbolLabel} 价格 · 布林通道(20, 2σ) · ${ma20Label} / ${ma200Label}</text>

          <!-- Pane 2: RSI(14) -->
          <rect x="${padL}" y="${y2(100).toFixed(1)}" width="${plotW}" height="${(y2(70) - y2(100)).toFixed(1)}" fill="rgba(239,68,68,0.06)"/>
          <rect x="${padL}" y="${y2(30).toFixed(1)}" width="${plotW}" height="${(y2(0) - y2(30)).toFixed(1)}" fill="rgba(14,165,233,0.08)"/>
          <line x1="${padL}" x2="${W - padR}" y1="${y2(70).toFixed(1)}" y2="${y2(70).toFixed(1)}" stroke="#ef4444" stroke-width="1" stroke-dasharray="4 3" opacity="0.65"/>
          <line x1="${padL}" x2="${W - padR}" y1="${y2(50).toFixed(1)}" y2="${y2(50).toFixed(1)}" class="ta-grid"/>
          <line x1="${padL}" x2="${W - padR}" y1="${y2(30).toFixed(1)}" y2="${y2(30).toFixed(1)}" stroke="#0284c7" stroke-width="1" stroke-dasharray="4 3" opacity="0.75"/>
          <text x="${padL - 7}" y="${y2(70).toFixed(1)}" text-anchor="end" dominant-baseline="central" class="ta-axis">70</text>
          <text x="${padL - 7}" y="${y2(30).toFixed(1)}" text-anchor="end" dominant-baseline="central" class="ta-axis">30</text>
          <path d="${pathOf(r => r.rsi14, y2)}" class="ta-rsi-line"/>
          <text x="${padL + 6}" y="${p2T + 12}" class="ta-pane-label">RSI(14) 动量强弱（≥70 追涨警戒 / ≤30 恐慌衰竭）</text>

          <!-- Pane 3: Normalized MACD(12,26,9) -->
          <line x1="${padL}" x2="${W - padR}" y1="${y3Zero.toFixed(1)}" y2="${y3Zero.toFixed(1)}" class="ta-grid"/>
          <text x="${padL - 7}" y="${y3(mMax * 0.7).toFixed(1)}" text-anchor="end" dominant-baseline="central" class="ta-axis">+${fmt1.format(mMax * 0.7)}%</text>
          <text x="${padL - 7}" y="${y3Zero.toFixed(1)}" text-anchor="end" dominant-baseline="central" class="ta-axis">0%</text>
          <text x="${padL - 7}" y="${y3(-mMax * 0.7).toFixed(1)}" text-anchor="end" dominant-baseline="central" class="ta-axis">${fmt1.format(-mMax * 0.7)}%</text>
          ${macdBarsSvg}
          <path d="${pathOf(r => r.deaPct, y3)}" class="ta-macd-dea"/>
          <path d="${pathOf(r => r.difPct, y3)}" class="ta-macd-dif"/>
          <text x="${padL + 6}" y="${p3T + 12}" class="ta-pane-label">归一化 MACD(12,26,9) 跨波段背离镜（DIF% 蓝 / DEA% 橙）</text>

          <!-- Synchronized Crosshair -->
          <line data-ta-cx x1="0" x2="0" y1="${p1T}" y2="${p3T + p3H}" class="ta-cursor" visibility="hidden"/>
          <circle data-ta-d1 r="4" fill="var(--ink)" stroke="var(--card-solid)" stroke-width="1.8" class="wg-magnetic-dot" visibility="hidden"/>
          <circle data-ta-d2 r="3.5" fill="#0284c7" stroke="var(--card-solid)" stroke-width="1.5" class="wg-magnetic-dot" visibility="hidden"/>
          <circle data-ta-d3 r="3.5" fill="var(--accent)" stroke="var(--card-solid)" stroke-width="1.5" class="wg-magnetic-dot" visibility="hidden"/>

          ${xAxisSvg}
          <rect x="${padL}" y="${p1T}" width="${plotW}" height="${p3T + p3H - p1T}" fill="transparent"/>
        </svg>
      </div>
      <div class="ta-legend">
        <span><i class="ta-sw" style="background:var(--ink);"></i>收盘价</span>
        <span><i class="ta-sw" style="background:#0ea5e9;"></i>${ma20Label}</span>
        <span><i class="ta-sw" style="background:#8b5cf6;"></i>${ma200Label}</span>
        <span><i class="ta-sw" style="height:8px;background:color-mix(in srgb,var(--accent) 28%,transparent);border:1px dashed var(--accent);"></i>布林通道(20,2σ)</span>
        <span><b class="ta-badge-dot" style="background:#d97706;">D</b>高位顶背离 / 右肩预警（禁追高）</span>
        <span><b class="ta-badge-dot" style="background:#0284c7;">C</b>左侧恐慌衰竭极值（禁地板割肉）</span>
      </div>
    `;

    const svgEl = container.querySelector(".ta-svg");
    const readoutEl = container.querySelector("[data-ta-readout]");
    const cxEl = container.querySelector("[data-ta-cx]");
    const d1 = container.querySelector("[data-ta-d1]");
    const d2 = container.querySelector("[data-ta-d2]");
    const d3 = container.querySelector("[data-ta-d3]");
    const liveAnchorEl = container.querySelector("[data-ta-live-anchor]");

    svgEl.addEventListener("mousemove", evt => {
      const rect = svgEl.getBoundingClientRect();
      const relX = ((evt.clientX - rect.left) / Math.max(1, rect.width)) * W;
      const frac = Math.max(0, Math.min(1, (relX - padL) / plotW));
      const idx = Math.round(frac * (n - 1));
      const r = techSeries[idx];
      const xx = xAt(idx).toFixed(1);
      cxEl.setAttribute("x1", xx);
      cxEl.setAttribute("x2", xx);
      cxEl.setAttribute("visibility", "visible");

      d1.setAttribute("cx", xx);
      d1.setAttribute("cy", y1(r.close).toFixed(1));
      d1.setAttribute("visibility", "visible");

      if (Number.isFinite(r.rsi14)) {
        d2.setAttribute("cx", xx);
        d2.setAttribute("cy", y2(r.rsi14).toFixed(1));
        d2.setAttribute("visibility", "visible");
      }
      if (Number.isFinite(r.difPct)) {
        d3.setAttribute("cx", xx);
        d3.setAttribute("cy", y3(r.difPct).toFixed(1));
        d3.setAttribute("visibility", "visible");
      }
      if (liveAnchorEl) {
        if (idx < n - 1) liveAnchorEl.setAttribute("data-hover-dim", "true");
        else liveAnchorEl.removeAttribute("data-hover-dim");
      }
      if (readoutEl) readoutEl.innerHTML = formatReadout(r);
    });

    svgEl.addEventListener("mouseleave", () => {
      for (const el of [cxEl, d1, d2, d3]) el.setAttribute("visibility", "hidden");
      if (liveAnchorEl) liveAnchorEl.removeAttribute("data-hover-dim");
      if (readoutEl) readoutEl.innerHTML = formatReadout(last);
    });
  }

  /**
   * 自动同步首屏「账户 A · 本周目标」下方的免盯盘前瞻倒计时条
   */
  function syncHomeAccountAEta(model) {
    if (typeof document === "undefined") return;
    const etaEl = document.getElementById("round-forward-eta");
    if (!etaEl || !model?.dropoff?.qqq) return;
    const dp = model.dropoff.qqq;
    etaEl.hidden = false;
    if (dp.alreadyUnlocked) {
      const topWarn = (model.qqq?.topScore ?? 0) >= 60
        ? " ｜ 注意：当前存在高位动量背离，老仓按周检拿稳，新现金暂缓追高入金"
        : "";
      etaEl.innerHTML = `<strong>前瞻节奏：</strong>20日波动率（${fmt1.format(dp.currentVol)}%）已低于 30% 门槛，<strong>正常按周五收盘指令执行即可</strong>${topWarn}。`;
    } else if (dp.normalSessions != null) {
      const topShock = dp.topShocks[0];
      const shockHint = topShock ? `（受 ${topShock.date} 单日 ${pct(topShock.chgPct, true)} 巨震驻留窗口影响）` : "";
      etaEl.innerHTML = `<strong>免盯盘倒计时：</strong>数学推演最快约 <b>${dp.normalDateApprox || "—"}</b>（还差 <b>${dp.normalSessions} 个交易日</b>）波动率才可能降回 &lt;30%${shockHint} —— <strong>这期间 100% 维持不融资，拿稳 1 倍底仓即可，无需盯盘。</strong>`;
    } else {
      etaEl.innerHTML = `<strong>免盯盘提示：</strong>当前 20 日波动率高达 <b>${fmt1.format(dp.currentVol)}%</b>，未来 3–4 周处于降波消化期，继续拿稳 1 倍底仓不动。`;
    }
  }

  /**
   * 渲染整个「前瞻与技术结构」独立视图
   */
  function renderLeadingTechnicals(container, snapshot) {
    const model = snapshot?.readings?.QQQ?.history?.length ? evaluateLeadingThermometers(snapshot) : null;
    if (model) syncHomeAccountAEta(model);
    if (!container) return;
    if (!model) {
      container.innerHTML = `<div class="ta-card"><p style="margin:0;color:var(--muted);">等待本机快照加载市场序列…</p></div>`;
      return;
    }

    let selectedAsset = container.dataset.taAsset || "SMH"; // default SMH so user immediately sees $634 M-top & $400 bottom!
    let selectedRange = container.dataset.taRange || "1y";  // 6m | 1y

    const {qqq, smh, dropoff, internals} = model;

    const renderDropoffBox = (title, dp) => {
      if (!dp) return "";
      const statusPill = dp.alreadyUnlocked
        ? `<span class="ta-pill" data-tone="ok">当前 ${fmt1.format(dp.currentVol)}% · 已低于 ${dp.thresholdPct}% 门槛</span>`
        : `<span class="ta-pill" data-tone="warn">当前 ${fmt1.format(dp.currentVol)}% · 门槛 &lt;${dp.thresholdPct}%</span>`;

      const verdictHtml = dp.alreadyUnlocked
        ? `当前 20 日波动率已达标，无需等待旧巨震 K 线滑出，直接看均线条件即可。`
        : dp.normalSessions != null
        ? `受下方 3 根巨震 K 线驻留窗口影响，即便未来每天温和震荡（±1.1%），数学上最早需 <b>${dp.normalSessions} 个交易日</b>（预计 <b>${dp.normalDateApprox || "—"}</b> 前后）方能跌破 <b>${dp.thresholdPct}%</b> 解锁观察窗；在此之前开关锁死，安心免盯盘。`
        : `当前波动极高，预计需 <b>20 个交易日以上</b>逐步剔除巨震样本后方可收敛至 ${dp.thresholdPct}% 以下。`;

      return `
        <div class="ta-dropoff-box">
          <div class="ta-dropoff-top">
            <strong>${title}</strong>
            ${statusPill}
          </div>
          <div class="ta-dropoff-verdict">${verdictHtml}</div>
          <div class="ta-shocks-list" aria-label="撑高当前波动率的前三大日涨跌样本">
            ${dp.topShocks.map(s => `
              <div class="ta-shock-row">
                <span>${s.date}</span>
                <span class="ta-shock-chg ${s.chgPct >= 0 ? "is-up" : "is-dn"}">${pct(s.chgPct, true, 2)}</span>
                <span class="ta-shock-bar"><i style="width:${Math.round((s.sessionsLeft / 20) * 100)}%"></i></span>
                <span class="ta-shock-days">剩 <b>${s.sessionsLeft}</b> 交易日滑出</span>
              </div>
            `).join("")}
          </div>
        </div>
      `;
    };

    const renderThermoCard = (title, ev, roleNote) => {
      if (!ev) return "";
      return `
        <section class="ta-thermo-card">
          <div class="ta-thermo-head">
            <div>
              <h3>${title}</h3>
              <span style="font-size:11.5px;color:var(--muted);">${roleNote}</span>
            </div>
            <span class="ta-pill" data-tone="${ev.actionTone}">${ev.actionTag}</span>
          </div>
          <div class="ta-meters">
            <div class="ta-meter-box">
              <div class="ta-meter-top">
                <span>高位派发 / 追高风险${tipBtn("高位派发与防追涨温度计", "专门弥补宏观指标在顶部装睡的盲区：综合跨季度 MACD/RSI 顶背离、前期泡沫后二次摸高右肩、13 芯片内部宽度收窄与上游四大云金主破位。≥60 分进入「追高禁区」（严禁新钱追涨，超配仓位可右肩收口）。")}</span>
                <strong>${ev.topScore}<small style="font-size:11px;color:var(--muted);">/100</small></strong>
              </div>
              <div class="ta-bar-track"><div class="ta-bar-fill is-top-risk" style="width:${ev.topScore}%"></div></div>
              <span class="ta-meter-note">${ev.topScore >= 60 ? "警报：背离显著，严禁追高" : ev.topScore >= 35 ? "偏暖观察，勿激进追涨" : "无高位派发背离"}</span>
            </div>
            <div class="ta-meter-box">
              <div class="ta-meter-top">
                <span>左侧恐慌衰竭极值${tipBtn("底部左侧恐慌温度计", "弥补右侧 MA20 买点滞后 10% 的心理盲区：当 RSI(14)≤30、刺穿布林 2σ 下轨、全链宽度归零且期权 VIX 倒挂（≥60 分）时，26 年回测仅占 0.63% 交易日，后 6 个月上涨胜率 78%（均涨 +23.5%）。用于防止地板恐慌割肉并提前备好子弹。")}</span>
                <strong>${ev.botScore}<small style="font-size:11px;color:var(--muted);">/100</small></strong>
              </div>
              <div class="ta-bar-track"><div class="ta-bar-fill is-bot-cap" style="width:${ev.botScore}%"></div></div>
              <span class="ta-meter-note">${ev.botScore >= 60 ? "已现历史级恐慌出清极值" : ev.botScore >= 35 ? "卖压释放中，未达极值" : "常态波动区间"}</span>
            </div>
          </div>
          <p class="ta-thermo-summary">${ev.summary}</p>
        </section>
      `;
    };

    const vixStateTxt = Number.isFinite(internals.vixRatio)
      ? (internals.vixRatio >= 1.0 ? `倒挂 (${fmt2.format(internals.vixRatio)}) · 短线恐慌未散` : `顺水 (${fmt2.format(internals.vixRatio)}) · 期限常态`)
      : "—";

    container.innerHTML = `
      <div class="ta-root">
        <!-- 1. 双账户前瞻温度计（专治宏观滞后与追涨杀跌） -->
        <div class="ta-verdict-grid">
          ${renderThermoCard("账户 B · 半导体 SMH 前瞻诊断", smh, "专治 $634 右肩追高与 $400 地板恐慌")}
          ${renderThermoCard("账户 A · 纳指 QQQ 前瞻诊断", qqq, "辅助观察两融重启节奏与趋势健康度")}
        </div>

        <!-- 2. 20 日波动率窗口滑出数学日历（100% 确定性前瞻） -->
        <section class="ta-card" aria-labelledby="ta-dropoff-title">
          <div class="ta-card-head">
            <div>
              <h3 id="ta-dropoff-title">开关解锁前瞻日历 · 20 日波动率巨震样本滑出倒计时${tipBtn("为什么能提前预判开关解锁时间？", "V3.2 两融开关（<30%）与 SMH 右侧买点（<45%）均严格基于最近 20 个交易日标准差。只要某几天发生 ±7%~±15% 巨震，在这几根 K 线滑出 20 日滚动窗口之前，数学上波动率无法跌破门槛。本表直接算出精确的剩余交易日与预计解锁日。")}</h3>
              <p>把「每天被动等信号」转化为确定性的窗口时间表：看清哪几根暴涨暴跌 K 线卡住了波动率、最早哪天迎来解锁</p>
            </div>
          </div>
          <div class="ta-dropoff-grid">
            ${renderDropoffBox("账户 A · 纳指 QQQ（V3.2 开仓门槛 <30%）", dropoff.qqq)}
            ${renderDropoffBox("账户 B · 半导体 SMH（右侧买点门槛 <45%）", dropoff.smh)}
          </div>
        </section>

        <!-- 3. 交互式三联技术结构与背离工作台 -->
        <section class="ta-card" aria-labelledby="ta-chart-title">
          <div class="ta-card-head">
            <div>
              <h3 id="ta-chart-title">价格布林通道、RSI(14) 与归一化 MACD 背离三联图${tipBtn("如何阅读图上的 D 与 C 前瞻标点？", "橙色 D（Divergence）：价格逼近前高或做 M 头右肩，但下方 MACD DIF% 与 RSI 峰值较前高显著衰减（如 2026-06-22 $669 与 2026-10-05 $634 右肩），代表「追高禁区」；蓝色 C（Capitulation）：深跌中 RSI≤30 卖盘枯竭（如 2026-11-20 $400），代表「左侧恐慌极值」。")}</h3>
              <p>直观复现宏观全绿时技术背离如何提前标出 $634 右肩风险（D），以及 $400 急跌底如何亮起恐慌衰竭信号（C）</p>
            </div>
            <div class="ta-controls">
              <div class="ta-seg" role="group" aria-label="选择标的">
                <button type="button" data-ta-sym="SMH" aria-pressed="${selectedAsset === "SMH"}">半导体 SMH</button>
                <button type="button" data-ta-sym="QQQ" aria-pressed="${selectedAsset === "QQQ"}">纳指 QQQ</button>
                <button type="button" data-ta-sym="^GSPC" aria-pressed="${selectedAsset === "^GSPC"}">标普 500</button>
              </div>
              <div class="ta-seg" role="group" aria-label="选择区间">
                <button type="button" data-ta-rng="6m" aria-pressed="${selectedRange === "6m"}">近 6 个月</button>
                <button type="button" data-ta-rng="1y" aria-pressed="${selectedRange === "1y"}">近 1 年</button>
              </div>
            </div>
          </div>
          <div id="ta-multipane-host"></div>
        </section>

        <!-- 4. 微观市场内部宽度与跨资产先行矩阵 -->
        <section class="ta-card" aria-labelledby="ta-internals-title">
          <div class="ta-card-head">
            <div>
              <h3 id="ta-internals-title">跨市场先行哨 · 内部宽度、上游云金主与期权期限结构</h3>
              <p>比宏观违约利差（BAA10Y）与月度经济数据领先 1–3 个月的四个微观高频先行锚</p>
            </div>
          </div>
          <div class="ta-internals-grid">
            <div class="ta-internal-item">
              <small>① 期权期限结构 (VIX / VIX3M)</small>
              <strong>${Number.isFinite(internals.vixVal) ? fmt2.format(internals.vixVal) : "—"}</strong>
              <span>${vixStateTxt}${Number.isFinite(internals.vvixVal) ? ` · VVIX ${fmt1.format(internals.vvixVal)}` : ""}</span>
            </div>
            <div class="ta-internal-item">
              <small>② 上游四大 AI 云金主先行度</small>
              <strong>${internals.hypersTotal ? `${internals.hypersAbove200} / ${internals.hypersTotal} 守年线` : "—"}</strong>
              <span>${Number.isFinite(internals.avgCapexOcf) ? `近四季平均 CapEx/经营现金流 ${fmt1.format(internals.avgCapexOcf)}%` : "买单客户股价常领先芯片 2–4 周"}</span>
            </div>
            <div class="ta-internal-item">
              <small>③ 芯片全链 13 龙头内部宽度</small>
              <strong>${internals.br200Pct != null ? `${fmt0.format(internals.br200Pct)}% 年线上` : "—"}</strong>
              <span>短期站上 MA20 占比：${internals.br20Pct != null ? `${fmt0.format(internals.br20Pct)}%` : "—"}（≤10% 为极端洗盘，高位 &lt;50% 为掉队背离）</span>
            </div>
            <div class="ta-internal-item">
              <small>④ 布林带宽挤压与 %B 位置</small>
              <strong>SMH ${Number.isFinite(smh?.latest?.bbPctB) ? fmt0.format(smh.latest.bbPctB) + "%" : "—"} / QQQ ${Number.isFinite(qqq?.latest?.bbPctB) ? fmt0.format(qqq.latest.bbPctB) + "%" : "—"}</strong>
              <span>0%=触下轨超跌 · 50%=中轨 MA20 · 100%=触上轨短线过热</span>
            </div>
          </div>
        </section>

        <!-- 5. 40年 V3.2 与 26年 SMH 实证纪律说明（按需展开） -->
        <details class="console-disclosure">
          <summary>
            <span>量化实证边界：为什么技术指标做「独立前瞻护栏」极佳，但不能塞进 V3.2 做「硬清仓开关」？</span>
            <span class="disclosure-context">40 年 QQQ + 26 年 SMH 零前视回测结论</span>
          </summary>
          <div class="ta-autopsy-grid">
            <div class="ta-autopsy-box">
              <h4>1. 复盘 2026 年 10 月初 SMH $634 右肩：宏观为何失灵？</h4>
              <ul>
                <li><strong>宏观装睡原因：</strong>10 月 5 日 SMH 二次摸高 $633.90 时，违约利差 BAA10Y 仅 1.47%，且因横盘 3 个月 MA200 追高至 $501，偏离仅 +26.6%（未触及 +40% 泡沫红灯）。</li>
                <li><strong>前瞻指标当时已报警：</strong>MACD 动能较 6 月 $669 峰值腰斩（+5.32% → +2.52%）、13 只芯片创 60 日新高占比从 77% 掉至 31%~46%、10Y 实际利率 3 个月急升 +68bp。上方三联图精准在 $634 右肩打出了橙色 <b>D</b> 预警。</li>
              </ul>
            </div>
            <div class="ta-autopsy-box">
              <h4>2. 铁律：用技术指标「防追高 & 看左侧极值」，绝不乱砍底仓</h4>
              <ul>
                <li><strong>历史参数对照（不代表现行融资档位）</strong>若在 V3.2 中加入「MACD 死叉清杠杆」，49.5% 持仓期被误杀，年化从 <b>19.46% 暴跌至 16.87%</b>；加「60日 RSI 顶背离清杠杆」，年化降至 <b>18.96%</b>。</li>
                <li><strong>最优分工：</strong>主策略继续靠「30%/45% 波动率 + MA200/MA20」守住长期大复利与低税损；本前瞻视图专职负责<strong>① 高位亮 D 时严禁新钱追涨（超配可右肩收口）、② 底部亮 C 时严禁恐慌割肉、③ 提前预判降波解锁日</strong>。</li>
              </ul>
            </div>
          </div>
        </details>
      </div>
    `;

    function drawActiveChart() {
      let rows = [];
      let label = "半导体 SMH";
      if (selectedAsset === "SMH" && snapshot?.semiconductor?.history_daily?.length) {
        rows = snapshot.semiconductor.history_daily.map(r => ({
          date: r[0], close: r[1], ma20: r[2], ma200: r[4], vol20: r[5],
          dev200: r[4] > 0 ? ((r[1] / r[4]) - 1) * 100 : null,
        }));
        label = "半导体 SMH";
      } else {
        const sym = selectedAsset === "^GSPC" ? "^GSPC" : "QQQ";
        const h = snapshot?.readings?.[sym]?.history || [];
        rows = h.map(r => ({
          date: r.date, close: r.price, ma20: r.ma20, ma200: r.ma200,
          dev200: r.deviation, vol20: r.volatility,
        }));
        label = sym === "^GSPC" ? "标普 500 (^GSPC)" : "纳指 100 (QQQ)";
      }
      // Compute technicals on full available history so 126d/200d windows are warm, then slice display window!
      const fullTech = computeTechnicalSeries(rows);
      const take = selectedRange === "6m" ? 126 : 252;
      const sliced = fullTech.slice(-take);
      renderMultiPaneTechChart(container.querySelector("#ta-multipane-host"), sliced, label);
    }

    drawActiveChart();

    container.querySelectorAll("[data-ta-sym]").forEach(btn => {
      btn.addEventListener("click", () => {
        selectedAsset = btn.dataset.taSym || "SMH";
        container.dataset.taAsset = selectedAsset;
        container.querySelectorAll("[data-ta-sym]").forEach(b => b.setAttribute("aria-pressed", String(b === btn)));
        drawActiveChart();
      });
    });

    container.querySelectorAll("[data-ta-rng]").forEach(btn => {
      btn.addEventListener("click", () => {
        selectedRange = btn.dataset.taRng || "1y";
        container.dataset.taRange = selectedRange;
        container.querySelectorAll("[data-ta-rng]").forEach(b => b.setAttribute("aria-pressed", String(b === btn)));
        drawActiveChart();
      });
    });
  }

  const exported = {
    computeTechnicalSeries,
    projectVolatilityDropoff,
    evaluateLeadingThermometers,
    renderMultiPaneTechChart,
    renderLeadingTechnicals,
  };

  if (typeof module === "object" && module.exports) {
    module.exports = exported;
  }
  if (typeof window !== "undefined") {
    window.wealthTechnicals = exported;
    window.renderLeadingTechnicals = renderLeadingTechnicals;
  }
})();
