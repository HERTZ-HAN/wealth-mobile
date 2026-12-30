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

  function money(v) {
    return Number.isFinite(v) ? "$" + fmt0.format(Math.round(v)) : "—";
  }

  /**
   * 确定性高性能伪随机数生成器（Mulberry32）
   * 保证相同种子下 10,000 / 25,000 条路径结果 100% 可复现、可审计，支持手动换种重抽。
   */
  function mulberry32(seed) {
    let a = (Number(seed) || 20261124) >>> 0;
    return function next() {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function quantileSorted(sortedArr, q) {
    const len = sortedArr ? sortedArr.length : 0;
    if (!len) return null;
    if (len === 1) return sortedArr[0];
    const pos = Math.max(0, Math.min(len - 1, q * (len - 1)));
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    if (lo === hi) return sortedArr[lo];
    return sortedArr[lo] + (sortedArr[hi] - sortedArr[lo]) * (pos - lo);
  }

  /**
   * 机构核心尾部风险指标：CVaR (1 - alpha) / Expected Shortfall
   * 计算排序数组中最差 alpha 比例（默认最惨 5%）样本的算术均值。
   */
  function cvarBelowSorted(sortedArr, alpha = 0.05) {
    const len = sortedArr ? sortedArr.length : 0;
    if (!len) return null;
    const cut = Math.max(1, Math.floor(len * alpha));
    let sum = 0;
    for (let i = 0; i < cut; i++) sum += sortedArr[i];
    return sum / cut;
  }

  /**
   * 95% 蒙特卡洛概率估计抽样误差半宽（Monte Carlo Standard Error * 1.96，单位：百分点）
   */
  function mcProbMargin95(probPct, paths) {
    if (!Number.isFinite(probPct) || !paths || paths <= 0) return 0;
    const p = Math.max(0.0001, Math.min(0.9999, probPct / 100));
    return 1.96 * Math.sqrt((p * (1 - p)) / paths) * 100;
  }

  function tipBtn(title, text) {
    const esc = s => String(s || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return `<button type="button" class="help-tip" data-tip-title="${esc(title)}" data-tip="${esc(text)}" aria-label="${esc(title)}说明">?</button>`;
  }

  const DIM_Z_THRESHOLD = Math.sqrt(20 / 252);

  function parseStageCap(stage) {
    if (stage === "first60") return 0.60;
    if (stage === "trim50") return 0.50;
    const match = typeof stage === "string" && /^hold(\d+(?:\.\d+)?(?:e[+-]?\d+)?)$/i.exec(stage);
    const pct = match ? Number(match[1]) : 0;
    return Number.isFinite(pct) && pct > 0 && pct <= 200 ? pct / 100 : 0;
  }

  function legacyLamp(cap) {
    if (cap > 1) cap /= 100;
    if ([0.35, 0.40, 0.45, 0.50, 0.55].includes(cap)) return 1;
    if ([0.60, 0.65, 0.70, 0.75].includes(cap)) return 0;
    return null;
  }

  // One set of accumulators per simulation. Seed each EMA with its first complete SMA.
  function compressionWindow(prices, returns, first = 0) {
    const widths = new Float64Array(20);
    let s20, s60, s120, e20, e60, e120, sum, squares, count;
    function push(i) {
      if (i === first) {
        s20 = s60 = s120 = sum = squares = count = 0;
        widths.fill(Infinity);
      }
      const n = i - first + 1;
      const px = prices[i];
      s20 += px - (n > 20 ? prices[i - 20] : 0);
      s60 += px - (n > 60 ? prices[i - 60] : 0);
      s120 += px - (n > 120 ? prices[i - 120] : 0);
      if (n >= 20) e20 = n === 20 ? s20 / 20 : e20 + (2 / 21) * (px - e20);
      if (n >= 60) e60 = n === 60 ? s60 / 60 : e60 + (2 / 61) * (px - e60);
      const lr = returns[i], old = n > 60 ? returns[i - 60] : 0;
      sum += lr - old;
      squares += lr * lr - old * old;
      if (n < 120) return;
      e120 = n === 120 ? s120 / 120 : e120 + (2 / 121) * (px - e120);
      const lo = Math.min(s20 / 20, s60 / 60, s120 / 120, e20, e60, e120);
      const hi = Math.max(s20 / 20, s60 / 60, s120 / 120, e20, e60, e120);
      widths[count++ % 20] = (hi - lo) / lo * 100;
    }

    function trendCap() {
      if (!count) return 0.65;
      let bwMin20 = Infinity;
      for (let i = 0; i < widths.length; i++) bwMin20 = Math.min(bwMin20, widths[i]);
      const vol60 = Math.sqrt(Math.max(0, squares - sum * sum / 60) / 59 * 252) * 100;
      return vol60 > 0 && bwMin20 / vol60 < DIM_Z_THRESHOLD ? 0.70 : 0.60;
    }
    return {push, trendCap};
  }

  /**
   * 账户 A（机构级 v2.0）：纳指 V3.2 全路径依赖状态机 + Politis-Romano 平稳分块自举蒙特卡洛
   *
   * 修复与升级要点：
   * 1. 默认 10,000 条独立路径（支持 25,000 条精算），消除尾部极值（P5 / CVaR95 / 强平率）的小样本噪声。
   * 2. 采用 Politis & Romano (1994) Stationary Bootstrap（几何分布随机块长 + 环形边界），消除固定切块周期伪影。
   * 3. 废除直接拼接历史策略净值块的粗糙做法：在每条合成底层价格路径上，逐日/逐周真实运行与后端 v2_margin.py 同构的
   *    V3.2 状态机（MA200 ±2% 缓冲、MA20 + ATH -10% 修复条款、20 日年化波动率 <30% 门槛、同步信用双灯降档），
   *    并严格执行 360 天单利计提、双向 0.05% 交易费、180 天 150% 展期线、130%→140% 追保强平线与 115% 极值强平线。
   * 4. 支持「当前实盘状态出发（继承最新波动率与均线位置）」、「估值回归压力（年化漂移 -4%）」与「任意起点稳态」三档切换。
   */
  function simulateV32MonteCarlo(replayOrSeries, opts = {}) {
    const replayObj = Array.isArray(replayOrSeries) ? {series: replayOrSeries, decisions: []} : (replayOrSeries || {});
    const series = replayObj.series;
    const decisions = replayObj.decisions || [];

    const horizonYears = Math.max(1, Math.min(10, Number(opts.horizonYears) || 3));
    const paths = Math.max(200, Math.min(50000, Number(opts.paths) || 10000));
    const avgBlockDays = Math.max(5, Math.min(63, Number(opts.avgBlockDays || opts.blockSize) || 25));
    const annualRate = Number.isFinite(opts.annualRate) ? opts.annualRate : 0.028;
    const tradeCost = Number.isFinite(opts.tradeCost) ? opts.tradeCost : 0.0005;
    const regime = opts.regime === "stress_drift" || opts.regime === "unconditional" ? opts.regime : "current";
    const driftHaircutAnnual = regime === "stress_drift"
      ? (Number.isFinite(opts.driftHaircutAnnual) ? opts.driftHaircutAnnual : -0.04)
      : 0;
    const seed = Number(opts.seed) || 20261124;

    if (!Array.isArray(series) || series.length < 60) return null;

    // 提取干净的底层无杠杆序列与同步宏观双灯状态
    const basePrices = [];
    const stageTags = [];
    const dates = [];
    for (let i = 0; i < series.length; i++) {
      const b = Number(series[i]?.[2]);
      if (Number.isFinite(b) && b > 0) {
        dates.push(String(series[i][0] || ""));
        basePrices.push(b);
        stageTags.push(series[i]?.[3]);
      }
    }
    const nRets = basePrices.length - 1;
    if (nRets < 50) return null;

    const rBase = new Float64Array(nRets);
    const logRBase = new Float64Array(nRets);
    const redLamp = new Uint8Array(nRets);

    const dailyHaircutFactor = driftHaircutAnnual !== 0 ? Math.exp(Math.log(1 + driftHaircutAnnual) / 252) : 1;
    let curRed = 0, redLampDays = 0;
    let hasDecisionLamp = false;
    let dIdx = 0;
    for (let i = 1; i <= nRets; i++) {
      const rawR = (basePrices[i] / basePrices[i - 1]) * dailyHaircutFactor;
      rBase[i - 1] = rawR;
      logRBase[i - 1] = Math.log(rawR);

      const dt = dates[i];
      while (dIdx < decisions.length && String(decisions[dIdx].execution_date || "") <= dt) {
        const dec = decisions[dIdx];
        const state = dec.v2_light_state;
        const reason = String(dec.v2_entry_reason || "");
        const lamp = state === "red" ? 1 : state === "green" ? 0 :
          reason.includes("红灯") ? 1 : reason.includes("绿灯") ? 0 : legacyLamp(dec.v2_entry_cap);
        if (lamp !== null) {
          curRed = lamp;
          hasDecisionLamp = true;
        }
        dIdx += 1;
      }
      // The held amount reflects the opening week and must never override a later light.
      if (!hasDecisionLamp) curRed = legacyLamp(parseStageCap(stageTags[i])) ?? curRed;
      redLamp[i - 1] = curRed;
      redLampDays += curRed;
    }

    // 自适应窗口（生产 10,167 日全量使用标准 200/20 日窗口；单元测试短序列自动平滑适配）
    const maLongWin = Math.min(200, Math.max(20, Math.floor(basePrices.length * 0.55)));
    const maShortWin = Math.min(20, Math.max(5, Math.floor(maLongWin / 10)));
    // Reserve a year for warm-up. Short histories only use observed prices.
    const warmLen = basePrices.length >= 120 ? 252 : basePrices.length;
    const warmFrom = Math.max(0, warmLen - basePrices.length);

    const totalDays = Math.round(horizonYears * 252);
    const stepDays = 21;
    const stepsCount = Math.max(1, Math.round(totalDays / stepDays));
    const stepSnapshotsStrat = Array.from({length: stepsCount + 1}, () => new Float64Array(paths));
    const stepSnapshotsBase = Array.from({length: stepsCount + 1}, () => new Float64Array(paths));

    const stratCagrs = new Float64Array(paths);
    const baseCagrs = new Float64Array(paths);
    const stratMdds = new Float64Array(paths);
    const baseMdds = new Float64Array(paths);

    let winPositive = 0;
    let beatBase = 0;
    let v32Liquidated = 0;
    let v32Below240 = 0;
    let always55Liquidated = 0;

    // 券商两融风控常数（与后端 v2_margin.py 完全一致）
    const OPEN_LOW_LIMIT = 1.15;
    const CALL_LINE = 1.30;
    const CALL_CURE = 1.40;
    const RENEWAL_LINE = 1.50;
    const TERM_SESSIONS = 126; // 180 自然日 ≈ 126 交易日
    const AVG_CALENDAR_DAYS = 365.25 / 252;
    const dailySimpleRate = (annualRate * AVG_CALENDAR_DAYS) / 360;
    const pSwitch = 1 / avgBlockDays;

    const pxBuf = new Float64Array(warmLen + totalDays);
    const lrBuf = new Float64Array(warmLen + totalDays);
    const compression = compressionWindow(pxBuf, lrBuf, warmFrom);
    const capCounts = new Uint32Array(101);
    let initCapSum = 0;

    // 预计算当前实盘终点热身缓冲（用于 current / stress_drift 模式）
    const tailWarmPx = new Float64Array(warmLen);
    const tailWarmLr = new Float64Array(warmLen);
    const tailOffset = basePrices.length - warmLen;
    let tailHistoricalHigh = 0;
    for (let i = 0; i < basePrices.length; i++) {
      if (basePrices[i] > tailHistoricalHigh) tailHistoricalHigh = basePrices[i];
    }
    for (let i = warmFrom; i < warmLen; i++) {
      tailWarmPx[i] = basePrices[tailOffset + i];
      tailWarmLr[i] = i === warmFrom ? 0 : Math.log(tailWarmPx[i] / tailWarmPx[i - 1]);
    }
    const tailInitCap = parseStageCap(stageTags.at(-1));

    const rng = mulberry32(seed);
    const maxWarmStart = Math.max(0, basePrices.length - warmLen);
    const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();

    for (let p = 0; p < paths; p++) {
      let pathHistHigh = tailHistoricalHigh;
      let initCap = 0;

      if (regime === "unconditional" && maxWarmStart > 0) {
        const wStart = Math.floor(rng() * (maxWarmStart + 1));
        pathHistHigh = 0;
        for (let i = warmFrom; i < warmLen; i++) {
          const v = basePrices[wStart + i];
          pxBuf[i] = v;
          lrBuf[i] = i === 0 ? 0 : Math.log(v / pxBuf[i - 1]);
          if (v > pathHistHigh) pathHistHigh = v;
        }
        initCap = parseStageCap(stageTags[wStart + warmLen - 1]);
      } else {
        pxBuf.set(tailWarmPx, 0);
        lrBuf.set(tailWarmLr, 0);
        initCap = tailInitCap;
      }

      initCapSum += initCap;
      for (let i = warmFrom; i < warmLen; i++) compression.push(i);

      // Initialize the signal windows.
      let sumLong = 0;
      for (let i = warmLen - maLongWin; i < warmLen; i++) sumLong += pxBuf[i];
      let sumShort = 0;
      let sumLr = 0;
      let sumLrSq = 0;
      for (let i = warmLen - maShortWin; i < warmLen; i++) {
        sumShort += pxBuf[i];
        const lr = lrBuf[i];
        sumLr += lr;
        sumLrSq += lr * lr;
      }

      const base0 = pxBuf[warmLen - 1];

      // V3.2 模拟账户状态（期初净值 100）
      let vShares = initCap > 0 ? (100 * (1 + initCap)) / base0 : 100 / base0;
      let vPrincipal = initCap > 0 ? 100 * initCap : 0;
      let vInterestDue = 0;
      let vMarginCall = false;
      let vTermAge = 0;
      let vStopped = false;
      let vHitBelow240 = false;
      let pendingAction = 0; // 0: 无, 1: 开仓, -1: 结清
      let pendingCap = 0;

      // 配对无开关「一直融资 65%」对照账户（期初净值 100，负债 65，总资产 165）
      let aShares = 165 / base0;
      let aPrincipal = 65;
      let aInterestDue = 0;
      let aMarginCall = false;
      let aTermAge = 0;
      let aStopped = false;

      let sPeak = 100;
      let bPeak = 100;
      let sMdd = 0;
      let bMdd = 0;

      stepSnapshotsStrat[0][p] = 100;
      stepSnapshotsBase[0][p] = 100;

      let blockIdx = Math.floor(rng() * nRets);
      let nextStepIdx = 1;

      for (let d = 0; d < totalDays; d++) {
        const pos = warmLen + d;
        if (d > 0 && rng() < pSwitch) {
          blockIdx = Math.floor(rng() * nRets);
        } else {
          blockIdx = (blockIdx + 1) % nRets;
        }

        const prevPx = pxBuf[pos - 1];

        // 1. 周一开盘执行上一周检信号（以开盘价近似前收执行，扣除真实手续费）
        if (!vStopped && pendingAction !== 0) {
          const debtNow = vPrincipal + vInterestDue;
          const eqNow = vShares * prevPx - debtNow;
          if (pendingAction === 1 && vPrincipal <= 1e-9 && eqNow > 0) {
            capCounts[Math.round(pendingCap * 100)]++;
            const borrow = pendingCap * eqNow;
            const buyShares = (borrow * (1 - tradeCost)) / prevPx;
            vPrincipal = borrow;
            vInterestDue = 0;
            vShares += buyShares;
            vTermAge = 0;
            vMarginCall = false;
          } else if (pendingAction === -1 && vPrincipal > 1e-9) {
            const netPx = prevPx * (1 - tradeCost);
            const sellQty = Math.min(vShares, debtNow / netPx);
            const proceeds = sellQty * netPx;
            vShares -= sellQty;
            if (proceeds + 1e-7 < debtNow) {
              vStopped = true;
            } else {
              vPrincipal = 0;
              vInterestDue = 0;
              vTermAge = 0;
              vMarginCall = false;
            }
          }
          pendingAction = 0;
        }

        // 2. 推进当日市场价格与盘中最低冲击估算
        const r = rBase[blockIdx];
        const lr = logRBase[blockIdx];
        const px = prevPx * r;
        pxBuf[pos] = px;
        lrBuf[pos] = lr;
        compression.push(pos);
        if (px > pathHistHigh) pathHistHigh = px;

        // 盘中极端下影校准：仅在单日大跌 >4% 时计入合理下影线压力，避免常态阴线重复扣减
        const intradayFactor = r < 0.96 ? Math.max(0.90, 1 - 0.15 * (1 - r)) : 1.0;
        const lowPx = px * intradayFactor;

        // 3. 更新 O(1) 均线与波动率窗口
        sumLong += px - pxBuf[pos - maLongWin];
        const prevMaShort = sumShort / maShortWin;
        sumShort += px - pxBuf[pos - maShortWin];
        const oldLr = lrBuf[pos - maShortWin];
        sumLr += lr - oldLr;
        sumLrSq += lr * lr - oldLr * oldLr;

        // 4. V3.2 账户日终计息、盘中/收盘维持担保与 180 天展期检查
        let sNavNow = 0;
        if (!vStopped) {
          if (vPrincipal > 1e-9) {
            vInterestDue += vPrincipal * dailySimpleRate;
            vTermAge += 1;
            const vDebt = vPrincipal + vInterestDue;
            const lowRatio = (vShares * lowPx) / vDebt;
            const closeRatio = (vShares * px) / vDebt;
            if (lowRatio < 2.40 || closeRatio < 2.40) vHitBelow240 = true;

            if (lowRatio < OPEN_LOW_LIMIT) {
              vStopped = true;
            } else if (vMarginCall && closeRatio < CALL_CURE) {
              vStopped = true;
            } else {
              vMarginCall = closeRatio < CALL_LINE;
              if (vTermAge >= TERM_SESSIONS) {
                if (closeRatio < RENEWAL_LINE) {
                  vStopped = true;
                } else {
                  // 结清当期应付利息并续期 180 天
                  const netPx = px * (1 - tradeCost);
                  const sellForInt = Math.min(vShares, vInterestDue / netPx);
                  vShares -= sellForInt;
                  vInterestDue = Math.max(0, vInterestDue - sellForInt * netPx);
                  vTermAge = 0;
                }
              }
            }
          }
          sNavNow = vStopped ? Math.max(0, vShares * px - (vPrincipal + vInterestDue)) : Math.max(0, vShares * px - (vPrincipal + vInterestDue));
        } else {
          sNavNow = Math.max(0, vShares * px - (vPrincipal + vInterestDue));
        }

        const bNavNow = (px / base0) * 100;
        if (sNavNow > sPeak) sPeak = sNavNow;
        if (bNavNow > bPeak) bPeak = bNavNow;
        const sDd = sPeak > 0 ? sNavNow / sPeak - 1 : 0;
        const bDd = bNavNow / bPeak - 1;
        if (sDd < sMdd) sMdd = sDd;
        if (bDd < bMdd) bMdd = bDd;

        // 5. 配对无开关「一直融资 65%」账户同步检查（含年度再平衡补杠杆）
        if (!aStopped) {
          aInterestDue += aPrincipal * dailySimpleRate;
          aTermAge += 1;
          const aDebt = aPrincipal + aInterestDue;
          const aLowRatio = (aShares * lowPx) / aDebt;
          const aCloseRatio = (aShares * px) / aDebt;
          if (aLowRatio < OPEN_LOW_LIMIT) {
            aStopped = true;
          } else if (aMarginCall && aCloseRatio < CALL_CURE) {
            aStopped = true;
          } else {
            aMarginCall = aCloseRatio < CALL_LINE;
            if (aTermAge >= TERM_SESSIONS) {
              if (aCloseRatio < RENEWAL_LINE) {
                aStopped = true;
              } else {
                const netPx = px * (1 - tradeCost);
                const sellForInt = Math.min(aShares, aInterestDue / netPx);
                aShares -= sellForInt;
                aInterestDue = Math.max(0, aInterestDue - sellForInt * netPx);
                aTermAge = 0;
              }
            }
            // 年度复核维持 65% 目标杠杆（与 v2_margin.py trade_always 对齐）
            if (!aStopped && d > 0 && d % 252 === 0) {
              const curDebt = aPrincipal + aInterestDue;
              const curEq = aShares * px - curDebt;
              const addAmt = 0.65 * curEq - curDebt;
              if (curEq > 0 && addAmt > 0.02 * curEq) {
                aPrincipal += addAmt;
                aShares += (addAmt * (1 - tradeCost)) / px;
              }
            }
          }
        }

        // 6. 每 5 个交易日（周五收盘）执行 V3.2 机械周检判定
        if (!vStopped && (d % 5 === 4)) {
          const ma200 = sumLong / maLongWin;
          const ma20 = sumShort / maShortWin;
          const meanLr = sumLr / maShortWin;
          const varLr = Math.max(0, (sumLrSq - maShortWin * meanLr * meanLr) / Math.max(1, maShortWin - 1));
          const vol20Pct = Math.sqrt(varLr * 252) * 100;

          const volOk = vol20Pct < 30;
          const ddFromHigh = px / pathHistHigh - 1;
          const repair = (ddFromHigh <= -0.10) && (px >= ma20) && (ma20 > prevMaShort);
          const trendKeep = px >= ma200 * 0.98 || repair;
          const trendStart = px >= ma200 * 1.02 || repair;

          if (vPrincipal > 1e-9) {
            if (!(volOk && trendKeep)) {
              pendingAction = -1;
            }
          } else if (volOk && trendStart) {
            const baseCap = repair ? 0.75 : compression.trendCap();
            const cap = redLamp[blockIdx] ? Math.max(0, Math.round((baseCap - 0.20) * 100) / 100) : baseCap;
            if (cap > 0) {
              pendingAction = 1;
              pendingCap = cap;
            }
          }
        }

        const dayNum = d + 1;
        if (nextStepIdx <= stepsCount && (dayNum === nextStepIdx * stepDays || dayNum === totalDays)) {
          stepSnapshotsStrat[nextStepIdx][p] = sNavNow;
          stepSnapshotsBase[nextStepIdx][p] = bNavNow;
          nextStepIdx += 1;
        }
      }

      const endStrat = stepSnapshotsStrat[stepsCount][p];
      const endBase = stepSnapshotsBase[stepsCount][p];
      stratCagrs[p] = endStrat > 0 ? ((endStrat / 100) ** (1 / horizonYears) - 1) * 100 : -100;
      baseCagrs[p] = endBase > 0 ? ((endBase / 100) ** (1 / horizonYears) - 1) * 100 : -100;
      stratMdds[p] = sMdd * 100;
      baseMdds[p] = bMdd * 100;

      if (endStrat > 100) winPositive += 1;
      if (endStrat >= endBase) beatBase += 1;
      if (vStopped) v32Liquidated += 1;
      if (vHitBelow240) v32Below240 += 1;
      if (aStopped) always55Liquidated += 1;
    }

    stratCagrs.sort();
    baseCagrs.sort();
    stratMdds.sort();
    baseMdds.sort();

    const cone = [];
    for (let s = 0; s <= stepsCount; s++) {
      const arrS = stepSnapshotsStrat[s];
      const arrB = stepSnapshotsBase[s];
      arrS.sort();
      arrB.sort();
      const month = Math.round((s / stepsCount) * horizonYears * 12);
      cone.push({
        step: s,
        label: month === 0 ? "当前" : `第 ${month} 月`,
        month,
        p5: quantileSorted(arrS, 0.05),
        p10: quantileSorted(arrS, 0.10),
        p25: quantileSorted(arrS, 0.25),
        p50: quantileSorted(arrS, 0.50),
        p75: quantileSorted(arrS, 0.75),
        p90: quantileSorted(arrS, 0.90),
        ref50: quantileSorted(arrB, 0.50),
      });
    }

    const elapsedMs = Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0);
    const winPositivePct = (winPositive / paths) * 100;

    return {
      horizonYears,
      paths,
      regime,
      driftHaircutAnnual,
      avgBlockDays,
      sampleDays: nRets,
      redLampDays,
      meanInitialCap: regime === "unconditional" ? initCapSum / paths : tailInitCap,
      entryCapCounts: Object.fromEntries([40, 45, 50, 55, 60, 65, 70, 75].map(pct => [pct, capCounts[pct]])),
      elapsedMs,
      probMargin95: mcProbMargin95(winPositivePct, paths),
      cagr: {
        p5: quantileSorted(stratCagrs, 0.05),
        p10: quantileSorted(stratCagrs, 0.10),
        p25: quantileSorted(stratCagrs, 0.25),
        p50: quantileSorted(stratCagrs, 0.50),
        p75: quantileSorted(stratCagrs, 0.75),
        p90: quantileSorted(stratCagrs, 0.90),
        baseP50: quantileSorted(baseCagrs, 0.50),
      },
      mdd: {
        p5: quantileSorted(stratMdds, 0.05),
        p25: quantileSorted(stratMdds, 0.25),
        p50: quantileSorted(stratMdds, 0.50),
        cvar95: cvarBelowSorted(stratMdds, 0.05),
        baseP50: quantileSorted(baseMdds, 0.50),
        baseCvar95: cvarBelowSorted(baseMdds, 0.05),
      },
      winPositivePct,
      beatBasePct: (beatBase / paths) * 100,
      v32StopPct: (v32Liquidated / paths) * 100,
      v32Below240Pct: (v32Below240 / paths) * 100,
      always55StopPct: (always55Liquidated / paths) * 100,
      cone,
    };
  }

  /**
   * 账户 B（机构级 v2.0）：SMH 平稳分块自举蒙特卡洛（挂单曾触达 vs 期末仍站稳双概率 + 保守折价压力档）
   *
   * 修复与升级要点：
   * 1. 默认 10,000 条路径（支持 25,000 条精算），附带 95% 抽样置信误差半宽（±pp）。
   * 2. 采用 Politis & Romano (1994) Stationary Bootstrap（几何分布均值 5 周随机块长 + 环形边界）。
   * 3. 新增「保守折价压力（扣除历史超额顺风 · 年化 -4%）」制度档，避免将移动互联网 + AI 黄金周期的漂移无脑外推。
   * 4. 严格区分「区间曾触达概率（First-Passage，适合提前设挂单/提醒落袋）」与「期末仍站稳概率（Terminal Survival，适合不卖死拿）」，
   *    并给出未来 1 年二次回踩的 CVaR 95%（最惨 5% 尾部平均跌幅）。
   */
  function simulateSmhRecoveryMonteCarlo(weeklyPrices, opts = {}) {
    const prices = Array.isArray(weeklyPrices)
      ? weeklyPrices.map(row => (Array.isArray(row) ? Number(row[2] ?? row[6] ?? row[1]) : Number(row))).filter(v => Number.isFinite(v) && v > 0)
      : [];
    const avgBlockWeeks = Math.max(2, Math.min(16, Number(opts.avgBlockWeeks || opts.blockWeeks) || 5));
    if (prices.length < 60) return null;

    const currentPrice = Number(opts.currentPrice) > 0 ? Number(opts.currentPrice) : prices.at(-1);
    const horizonWeeks = Math.max(26, Math.min(260, Number(opts.horizonWeeks) || 156));
    const paths = Math.max(200, Math.min(50000, Number(opts.paths) || 10000));
    const mode = opts.mode === "deep_dd" || opts.mode === "conservative" ? opts.mode : "all";
    const driftHaircutAnnual = mode === "conservative"
      ? (Number.isFinite(opts.driftHaircutAnnual) ? opts.driftHaircutAnnual : -0.04)
      : 0;
    const seed = Number(opts.seed) || 20261124;

    const rawTargets = Array.isArray(opts.targets) && opts.targets.length
      ? opts.targets
      : [{id: "cost", label: (window.wealthVault?.isUnlocked?.() ? "持仓成本回本线" : "演示参考线 (+15%)"), price: Math.round((Number(semiData?.metrics?.close) || 400) * 1.15)}];
    const targets = rawTargets
      .filter(t => Number.isFinite(Number(t.price)) && Number(t.price) > 0)
      .map(t => ({
        id: t.id || "target",
        label: t.label || "目标价",
        price: Number(t.price),
        needPct: ((Number(t.price) / currentPrice) - 1) * 100,
        hit26: 0,
        hit52: 0,
        hit104: 0,
        hit156: 0,
        stay52: 0,
        stay104: 0,
        stay156: 0,
        hitWeeks: [],
      }));

    const nRets = prices.length - 1;
    const weeklyRets = new Float64Array(nRets);
    const weeklyFactor = driftHaircutAnnual !== 0 ? Math.exp(Math.log(1 + driftHaircutAnnual) / 52) : 1;
    let logSum = 0;
    for (let i = 1; i < prices.length; i++) {
      const r = (prices[i] / prices[i - 1]) * weeklyFactor;
      weeklyRets[i - 1] = r;
      logSum += Math.log(prices[i] / prices[i - 1]);
    }
    const histCagrPct = (Math.exp((logSum / nRets) * 52) - 1) * 100;

    // 识别历史深跌同态起点（距过去 52 周高点回撤 >= 25%）
    const deepStartIndices = [];
    const leadWeeks = 26;
    for (let i = 52; i < prices.length - leadWeeks - 1; i++) {
      let pk = prices[i];
      for (let j = i - 52; j < i; j++) if (prices[j] > pk) pk = prices[j];
      if (prices[i] / pk - 1 <= -0.25) {
        deepStartIndices.push(i);
      }
    }

    const stepWeeks = 4;
    const stepsCount = Math.max(1, Math.round(horizonWeeks / stepWeeks));
    const stepPrices = Array.from({length: stepsCount + 1}, () => new Float64Array(paths));
    const mdds1Y = new Float64Array(paths);
    const rng = mulberry32(seed);
    const pSwitch = 1 / avgBlockWeeks;
    const nTargets = targets.length;
    const firstHit = new Int16Array(nTargets);
    const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();

    for (let p = 0; p < paths; p++) {
      let px = currentPrice;
      let pk1Y = currentPrice;
      let mdd1Y = 0;
      let pxAt52 = currentPrice;
      let pxAt104 = currentPrice;
      let pxAt156 = currentPrice;

      for (let ti = 0; ti < nTargets; ti++) {
        firstHit[ti] = currentPrice >= targets[ti].price ? 0 : -1;
      }

      stepPrices[0][p] = currentPrice;
      let w = 0;
      let nextStep = 1;

      if (mode === "deep_dd" && deepStartIndices.length >= 8) {
        const anchor = deepStartIndices[Math.floor(rng() * deepStartIndices.length)];
        const take = Math.min(leadWeeks, horizonWeeks, nRets - anchor);
        for (let k = 0; k < take; k++) {
          const r = weeklyRets[anchor + k];
          const prevPx = px;
          px = prevPx * r;
          // 周内高低点微幅校准（反映周中限价挂单触及与周中下影回撤）
          const intraHigh = px * (r > 1 ? 1 + 0.22 * (r - 1) : 1.008);
          const intraLow = px * (r < 1 ? 1 - 0.25 * (1 - r) : 0.992);
          w += 1;
          if (w <= 52) {
            if (px > pk1Y) pk1Y = px;
            const dd = Math.min(px, intraLow) / pk1Y - 1;
            if (dd < mdd1Y) mdd1Y = dd;
          }
          for (let ti = 0; ti < nTargets; ti++) {
            if (firstHit[ti] < 0 && intraHigh >= targets[ti].price) firstHit[ti] = w;
          }
          if (w === 52) pxAt52 = px;
          if (w === 104) pxAt104 = px;
          if (w === 156) pxAt156 = px;
          if (nextStep <= stepsCount && (w === nextStep * stepWeeks || w === horizonWeeks)) {
            stepPrices[nextStep][p] = px;
            nextStep += 1;
          }
        }
      }

      let blockIdx = Math.floor(rng() * nRets);
      while (w < horizonWeeks) {
        if (w > 0 && rng() < pSwitch) blockIdx = Math.floor(rng() * nRets);
        else blockIdx = (blockIdx + 1) % nRets;

        const r = weeklyRets[blockIdx];
        const prevPx = px;
        px = prevPx * r;
        const intraHigh = px * (r > 1 ? 1 + 0.22 * (r - 1) : 1.008);
        const intraLow = px * (r < 1 ? 1 - 0.25 * (1 - r) : 0.992);
        w += 1;

        if (w <= 52) {
          if (px > pk1Y) pk1Y = px;
          const dd = Math.min(px, intraLow) / pk1Y - 1;
          if (dd < mdd1Y) mdd1Y = dd;
        }
        for (let ti = 0; ti < nTargets; ti++) {
          if (firstHit[ti] < 0 && intraHigh >= targets[ti].price) firstHit[ti] = w;
        }
        if (w === 52) pxAt52 = px;
        if (w === 104) pxAt104 = px;
        if (w === 156) pxAt156 = px;
        if (nextStep <= stepsCount && (w === nextStep * stepWeeks || w === horizonWeeks)) {
          stepPrices[nextStep][p] = px;
          nextStep += 1;
        }
      }
      if (horizonWeeks < 156) pxAt156 = px;

      mdds1Y[p] = mdd1Y * 100;
      for (let ti = 0; ti < nTargets; ti++) {
        const hw = firstHit[ti];
        const tp = targets[ti].price;
        if (hw >= 0) {
          targets[ti].hitWeeks.push(hw);
          if (hw <= 26) targets[ti].hit26 += 1;
          if (hw <= 52) targets[ti].hit52 += 1;
          if (hw <= 104) targets[ti].hit104 += 1;
          if (hw <= 156) targets[ti].hit156 += 1;
        }
        if (pxAt52 >= tp) targets[ti].stay52 += 1;
        if (pxAt104 >= tp) targets[ti].stay104 += 1;
        if (pxAt156 >= tp) targets[ti].stay156 += 1;
      }
    }

    mdds1Y.sort();

    const targetStats = targets.map(t => {
      t.hitWeeks.sort((a, b) => a - b);
      const prob2y = (t.hit104 / paths) * 100;
      return {
        id: t.id,
        label: t.label,
        price: t.price,
        needPct: t.needPct,
        prob6m: (t.hit26 / paths) * 100,
        prob1y: (t.hit52 / paths) * 100,
        prob2y,
        prob3y: (t.hit156 / paths) * 100,
        stay1y: (t.stay52 / paths) * 100,
        stay2y: (t.stay104 / paths) * 100,
        stay3y: (t.stay156 / paths) * 100,
        prob2yMargin95: mcProbMargin95(prob2y, paths),
        monthsP25: t.hitWeeks.length ? quantileSorted(t.hitWeeks, 0.25) / 4.333 : null,
        monthsMedian: t.hitWeeks.length ? quantileSorted(t.hitWeeks, 0.50) / 4.333 : null,
        monthsP75: t.hitWeeks.length ? quantileSorted(t.hitWeeks, 0.75) / 4.333 : null,
      };
    });

    const cone = [];
    for (let s = 0; s <= stepsCount; s++) {
      const arr = stepPrices[s];
      arr.sort();
      const month = Math.round((s * stepWeeks) / 4.333);
      cone.push({
        step: s,
        month,
        label: month === 0 ? "当前" : `第 ${month} 月`,
        p5: quantileSorted(arr, 0.05),
        p10: quantileSorted(arr, 0.10),
        p25: quantileSorted(arr, 0.25),
        p50: quantileSorted(arr, 0.50),
        p75: quantileSorted(arr, 0.75),
        p90: quantileSorted(arr, 0.90),
      });
    }

    const elapsedMs = Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0);

    return {
      currentPrice,
      horizonWeeks,
      paths,
      mode,
      driftHaircutAnnual,
      histCagrPct,
      sampleWeeks: nRets,
      deepSampleCount: deepStartIndices.length,
      elapsedMs,
      secondaryDip1Y: {
        median: quantileSorted(mdds1Y, 0.50),
        p10Worst: quantileSorted(mdds1Y, 0.10),
        cvar95: cvarBelowSorted(mdds1Y, 0.05),
      },
      targets: targetStats,
      cone,
    };
  }

  /**
   * Apple 风格交互式 SVG 扇形概率锥（Fan Chart）
   */
  function renderFanChartSvg(container, cone, opts = {}) {
    if (!container || !Array.isArray(cone) || cone.length < 2) return;
    const isPrice = Boolean(opts.isPrice);
    const fmtVal = v => (isPrice ? money(v) : fmt1.format(v));
    const W = 860;
    const H = Number(opts.height) || 248;
    const padL = 56, padR = 86, padT = 18, padB = 28;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const n = cone.length;
    const xAt = i => padL + (i / Math.max(1, n - 1)) * plotW;

    const refLines = Array.isArray(opts.horizontalLines) ? opts.horizontalLines.filter(l => Number.isFinite(l.value) && l.value > 0) : [];
    const allVals = cone.flatMap(c => [c.p5, c.p10, c.p90, c.ref50].filter(Number.isFinite));
    for (const rl of refLines) allVals.push(rl.value);

    const rawMin = Math.min(...allVals);
    const rawMax = Math.max(...allVals);
    const useLog = rawMax / Math.max(1, rawMin) > 3.2;
    const yLo = Math.max(1, rawMin * 0.92);
    const yHi = rawMax * 1.06;

    const yAt = v => {
      const vc = Math.max(yLo, Math.min(yHi, v));
      const frac = useLog
        ? (Math.log(vc) - Math.log(yLo)) / Math.max(1e-6, Math.log(yHi) - Math.log(yLo))
        : (vc - yLo) / Math.max(1e-6, yHi - yLo);
      return padT + (1 - frac) * plotH;
    };

    const bandArea = (loKey, hiKey) => {
      const topPts = cone.map((c, i) => `${xAt(i).toFixed(1)},${yAt(c[hiKey]).toFixed(1)}`);
      const botPts = [...cone].reverse().map((c, idx) => {
        const i = n - 1 - idx;
        return `${xAt(i).toFixed(1)},${yAt(c[loKey]).toFixed(1)}`;
      });
      return `M${topPts.join(" L")} L${botPts.join(" L")} Z`;
    };

    const linePath = key => cone
      .map((c, i) => (Number.isFinite(c[key]) ? `${i === 0 ? "M" : "L"}${xAt(i).toFixed(1)},${yAt(c[key]).toFixed(1)}` : ""))
      .filter(Boolean)
      .join(" ");

    const ticks = useLog
      ? [yLo, Math.pow(yLo * yHi * yLo, 1 / 3), Math.pow(yLo * yHi * yHi, 1 / 3), yHi]
      : [yLo, yLo + (yHi - yLo) * 0.33, yLo + (yHi - yLo) * 0.67, yHi];

    const gridSvg = ticks.map(t => `
      <line x1="${padL}" x2="${W - padR}" y1="${yAt(t).toFixed(1)}" y2="${yAt(t).toFixed(1)}" class="mc-grid"/>
      <text x="${padL - 8}" y="${yAt(t).toFixed(1)}" text-anchor="end" dominant-baseline="central" class="mc-axis">${fmtVal(t)}</text>
    `).join("");

    const xTicks = [0, Math.floor((n - 1) * 0.25), Math.floor((n - 1) * 0.5), Math.floor((n - 1) * 0.75), n - 1];
    const xAxisSvg = [...new Set(xTicks)].map(i => `
      <text x="${xAt(i).toFixed(1)}" y="${H - 6}" text-anchor="${i === 0 ? "start" : i === n - 1 ? "end" : "middle"}" class="mc-axis">${cone[i].label}</text>
    `).join("");

    const hLinesSvg = refLines.map(rl => {
      const yy = yAt(rl.value).toFixed(1);
      return `
        <line x1="${padL}" x2="${W - padR}" y1="${yy}" y2="${yy}" stroke="${rl.color || "#eab308"}" stroke-width="1.5" stroke-dasharray="6 4"/>
        <rect x="${W - padR + 4}" y="${(Number(yy) - 9).toFixed(1)}" width="${rl.badgeWidth || 76}" height="18" rx="4" fill="${rl.color || "#eab308"}"/>
        <text x="${W - padR + 4 + (rl.badgeWidth || 76) / 2}" y="${yy}" text-anchor="middle" dominant-baseline="central" font-size="10" font-weight="750" fill="${rl.textColor || "#0f172a"}">${rl.label}</text>
      `;
    }).join("");

    const last = cone[n - 1];
    const endTags = [
      {val: last.p75, text: `P75 ${fmtVal(last.p75)}`, cls: "is-hi"},
      {val: last.p50, text: `中位 ${fmtVal(last.p50)}`, cls: "is-mid"},
      {val: last.p10, text: `P10 ${fmtVal(last.p10)}`, cls: "is-lo"},
    ];

    const formatReadout = c => {
      const refTxt = Number.isFinite(c.ref50) ? ` ｜ 纯底仓中位 <b>${fmtVal(c.ref50)}</b>` : "";
      return `<strong>${c.label}</strong> ｜ 乐观 P75 <b>${fmtVal(c.p75)}</b> · 常态中位 (P50) <b class="mc-accent">${fmtVal(c.p50)}</b> · 谨慎 P25 <b>${fmtVal(c.p25)}</b> · 悲观 P10 <b class="mc-neg">${fmtVal(c.p10)}</b> · 极值 P5 <b class="mc-neg">${fmtVal(c.p5)}</b>${refTxt}`;
    };

    container.innerHTML = `
      <div class="mc-readout" data-mc-readout>${formatReadout(last)}</div>
      <div class="mc-svg-wrap">
        <svg viewBox="0 0 ${W} ${H}" class="mc-svg" role="img" aria-label="${opts.ariaLabel || "蒙特卡洛概率扇形图"}">
          ${gridSvg}
          <path d="${bandArea("p10", "p90")}" class="mc-band-outer wg-band-reveal"/>
          <path d="${bandArea("p25", "p75")}" class="mc-band-inner wg-band-reveal"/>
          ${Number.isFinite(cone[0].ref50) ? `<path d="${linePath("ref50")}" class="mc-line-ref"/>` : ""}
          <path d="${linePath("p5")}" class="mc-line-p5"/>
          <path d="${linePath("p50")}" class="mc-line-p50 wg-curve-reveal"/>
          ${hLinesSvg}
          <g class="wg-live-anchor" data-mc-live-anchor data-pulse-tone="accent">
            <circle cx="${xAt(n - 1).toFixed(1)}" cy="${yAt(last.p50).toFixed(1)}" r="4.8" class="wg-live-halo"/>
            <circle cx="${xAt(n - 1).toFixed(1)}" cy="${yAt(last.p50).toFixed(1)}" r="3.6" class="wg-live-core"/>
          </g>
          ${refLines.length === 0 ? endTags.map(t => `<text x="${W - padR + 6}" y="${yAt(t.val).toFixed(1)}" dominant-baseline="central" class="mc-end-tag ${t.cls}">${t.text}</text>`).join("") : ""}
          <line data-mc-cx x1="0" x2="0" y1="${padT}" y2="${padT + plotH}" class="mc-cursor" visibility="hidden"/>
          <circle data-mc-dot r="4.5" class="mc-dot wg-magnetic-dot" visibility="hidden"/>
          ${xAxisSvg}
          <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="transparent"/>
        </svg>
      </div>
      <div class="mc-legend">
        <span><i class="mc-sw is-mid"></i>中位数路径 (P50)</span>
        <span><i class="mc-sw is-inner"></i>核心概率带 (P25–P75 · 50% 落入)</span>
        <span><i class="mc-sw is-outer"></i>宽幅概率带 (P10–P90 · 80% 落入)</span>
        <span><i class="mc-sw is-p5"></i>最惨 5% 边界 (P5)</span>
        ${Number.isFinite(cone[0].ref50) ? `<span><i class="mc-sw is-ref"></i>纯底仓 0% 中位数</span>` : ""}
      </div>
    `;

    const svgEl = container.querySelector(".mc-svg");
    const readoutEl = container.querySelector("[data-mc-readout]");
    const cxEl = container.querySelector("[data-mc-cx]");
    const dotEl = container.querySelector("[data-mc-dot]");
    const liveAnchorEl = container.querySelector("[data-mc-live-anchor]");

    svgEl.addEventListener("mousemove", evt => {
      const rect = svgEl.getBoundingClientRect();
      const relX = ((evt.clientX - rect.left) / Math.max(1, rect.width)) * W;
      const frac = Math.max(0, Math.min(1, (relX - padL) / plotW));
      const idx = Math.round(frac * (n - 1));
      const c = cone[idx];
      const xx = xAt(idx).toFixed(1);
      cxEl.setAttribute("x1", xx);
      cxEl.setAttribute("x2", xx);
      cxEl.setAttribute("visibility", "visible");
      dotEl.setAttribute("cx", xx);
      dotEl.setAttribute("cy", yAt(c.p50).toFixed(1));
      dotEl.setAttribute("visibility", "visible");
      if (liveAnchorEl) {
        if (idx < n - 1) liveAnchorEl.setAttribute("data-hover-dim", "true");
        else liveAnchorEl.removeAttribute("data-hover-dim");
      }
      if (readoutEl) readoutEl.innerHTML = formatReadout(c);
    });

    svgEl.addEventListener("mouseleave", () => {
      cxEl.setAttribute("visibility", "hidden");
      dotEl.setAttribute("visibility", "hidden");
      if (liveAnchorEl) liveAnchorEl.removeAttribute("data-hover-dim");
      if (readoutEl) readoutEl.innerHTML = formatReadout(last);
    });
  }

  /**
   * 挂载账户 A 交互式蒙特卡洛面板（V3.2 回测第 03 区）
   */
  function mountV32MonteCarloPanel(parent, replay, annualRate = 0.028) {
    if (!parent || !replay?.series?.length) return;
    let horizonYears = 3;
    let paths = 10000;
    let regime = "current"; // current | stress_drift | unconditional
    let seed = 20261124;

    const wrap = document.createElement("section");
    wrap.className = "mc-panel";

    function draw() {
      const res = simulateV32MonteCarlo(replay, {
        horizonYears,
        paths,
        avgBlockDays: 25,
        annualRate,
        regime,
        seed,
      });
      if (!res) {
        wrap.innerHTML = `<p class="v3-note">历史样本不足，暂无法生成蒙特卡洛路径。</p>`;
        return;
      }

      const regimeNote = regime === "stress_drift"
        ? "估值回归压力（扣除年化 4% 历史顺风，保留全部崩盘波动）"
        : regime === "unconditional"
        ? "40 年任意起点无条件稳态"
        : `当前回放终点出发（继承最新波动率与融资比例 ${Number((res.meanInitialCap * 100).toFixed(2))}%）`;

      const v32StopTone = res.v32StopPct === 0 ? "mc-ok" : "mc-neg";
      const v32StopText = res.v32StopPct === 0 ? "0.00% 强平" : `${fmt2.format(res.v32StopPct)}% 强平`;

      wrap.innerHTML = `
        <div class="mc-head">
          <div>
            <h3 class="mc-title">纳指 V3.2 蒙特卡洛推演（${fmt0.format(res.paths)} 条全状态机路径）${tipBtn("机构级平稳分块自举 + 全状态机清算", "不同于简单拼接历史策略净值，本引擎采用 Politis-Romano (1994) 平稳自举法（随机几何块长均值 25 日）合成底层市场路径，并沿合成路径重算均线、波动率和开仓额度，按历史周检灯色降档。模拟 150% 展期、130% 追保和 115% 极值强平。")}</h3>
            <p class="mc-sub">${regimeNote} · 样本 ${fmt0.format(res.sampleDays)} 交易日 · 95% 抽样误差 ±${fmt2.format(res.probMargin95)}pp · 耗时 ${res.elapsedMs}ms</p>
          </div>
          <div class="mc-controls">
            <div class="mc-seg" role="group" aria-label="情景假设">
              <button type="button" data-mc-reg="current" aria-pressed="${regime === "current"}" title="从最新收盘的真实波动率、均线偏离与仓位状态出发">当前实盘出发</button>
              <button type="button" data-mc-reg="stress_drift" aria-pressed="${regime === "stress_drift"}" title="机构去顺风压力测试：将美股历史年化回报强行下调 4 个百分点，波动与股灾照旧">估值回归 −4%/年</button>
              <button type="button" data-mc-reg="unconditional" aria-pressed="${regime === "unconditional"}" title="随机从 40 年任意历史阶段出发">全周期稳态</button>
            </div>
            <div class="mc-seg" role="group" aria-label="模拟时长">
              ${[1, 3, 5].map(yr => `<button type="button" data-mc-yr="${yr}" aria-pressed="${yr === horizonYears}">${yr} 年</button>`).join("")}
            </div>
            <div class="mc-seg" role="group" aria-label="样本规模">
              ${[[10000, "1万次"], [25000, "2.5万次"]].map(([cnt, lbl]) => `<button type="button" data-mc-paths="${cnt}" aria-pressed="${cnt === paths}">${lbl}</button>`).join("")}
            </div>
            <button type="button" class="mc-reshuffle-btn" data-mc-reshuffle title="更换随机种子，重新生成独立平行路径">换种重抽 ↻</button>
          </div>
        </div>

        <div class="mc-verdict-banner">
          <strong>实算底线（零硬编码）：</strong>在 <b>${fmt0.format(res.paths)}</b> 条未来 ${horizonYears} 年路径（${regime === "stress_drift" ? "年化回报强扣 4% 压力情景" : "按日模拟清算"}）下，V3.2 常态中位年化 <b>${pct(res.cagr.p50, true)}</b>（纯底仓中位 <b>${pct(res.cagr.baseP50, true)}</b>），跑赢或持平纯底仓概率 <b>${fmt1.format(res.beatBasePct)}%</b>；同批路径中「一直融资 65%」触发强平/拒展率为 <b class="mc-neg">${fmt2.format(res.always55StopPct)}%</b>，V3.2 实算强平率为 <b>${fmt2.format(res.v32StopPct)}%</b>（盘中曾触及 &lt;240% 内部警戒线概率 ${fmt1.format(res.v32Below240Pct)}%）。
        </div>

        <div class="mc-kpi-grid">
          <div class="mc-kpi">
            <small>中位年化收益 (P50)</small>
            <strong class="mc-accent">${pct(res.cagr.p50, true)}</strong>
            <span>P25 ${pct(res.cagr.p25, true)} · P75 ${pct(res.cagr.p75, true)} · 纯底仓 ${pct(res.cagr.baseP50, true)}</span>
          </div>
          <div class="mc-kpi">
            <small>未来 ${horizonYears} 年正收益 / 跑赢基准</small>
            <strong>${fmt1.format(res.winPositivePct)}% / ${fmt1.format(res.beatBasePct)}%</strong>
            <span>95% 置信精度 ±${fmt2.format(res.probMargin95)}%（N=${fmt0.format(res.paths)}）</span>
          </div>
          <div class="mc-kpi">
            <small>中位回撤 vs CVaR 95% 尾部均值${tipBtn("CVaR 95%（Expected Shortfall）", "巴塞尔协议 III 与买方机构标准尾部风险指标：统计 10,000 个平行宇宙中最惨的 5%（500 条极端路径）的平均最大回撤，比单一分位点更诚实地反映连环股灾冲击。")}</small>
            <strong class="mc-neg">${pct(res.mdd.p50)} / ${pct(res.mdd.cvar95)}</strong>
            <span>纯底仓 CVaR95 ${pct(res.mdd.baseCvar95)} · P5 边界 ${pct(res.mdd.p5)}</span>
          </div>
          <div class="mc-kpi">
            <small>券商三线清算实算（150%/130%/115%）${tipBtn("三道真实券商清算线", "逐日实算维持担保比例（总资产 ÷ 本息负债）：盘中跌破 115% 当场强平；收盘跌破 130% 且次日未回 140% 追保强平；满 180 天低于 150% 拒绝展期终止。绝不硬编码 0%。")}</small>
            <strong class="${v32StopTone}">V3.2 ${v32StopText}</strong>
            <span>一直融资65% 强平 <b class="mc-neg">${fmt2.format(res.always55StopPct)}%</b> · &lt;240%警戒 ${fmt1.format(res.v32Below240Pct)}%</span>
          </div>
        </div>

        <div id="v3-mc-cone" data-mc-cone-host></div>

        <p class="mc-governance-note">
          <strong>无量纲压缩两档（趋势压紧 70% / 拉开 60% · 修复 75% · 双灯红灯降 20pp）</strong>。红灯对应 50% / 40% / 55%。合成路径每 5 个交易日周检，次日开盘成交用前收近似，盘中低点用收盘价估算，单日跌超 4% 时追加下影压力。仅模拟美元底仓，未模拟场内相对溢价。
        </p>
      `;

      renderFanChartSvg(wrap.querySelector("#v3-mc-cone"), res.cone, {
        isPrice: false,
        ariaLabel: `V3.2 未来 ${horizonYears} 年净值概率锥（${res.paths} 条路径，期初净值 100）`,
      });

      wrap.querySelectorAll("[data-mc-reg]").forEach(btn => {
        btn.addEventListener("click", () => {
          regime = btn.dataset.mcReg || "current";
          draw();
        });
      });
      wrap.querySelectorAll("[data-mc-yr]").forEach(btn => {
        btn.addEventListener("click", () => {
          horizonYears = Number(btn.dataset.mcYr) || 3;
          draw();
        });
      });
      wrap.querySelectorAll("[data-mc-paths]").forEach(btn => {
        btn.addEventListener("click", () => {
          paths = Number(btn.dataset.mcPaths) || 10000;
          draw();
        });
      });
      wrap.querySelector("[data-mc-reshuffle]")?.addEventListener("click", () => {
        seed += 1;
        draw();
      });
    }

    draw();
    parent.replaceChildren(wrap);
  }

  /**
   * 挂载账户 B 交互式蒙特卡洛卡片（半导体信号灯模块）
   */
  function renderSmhMonteCarloCard(container, semiData, plan, stateObj) {
    if (!container) return;
    const rawHist = semiData?.ecosystem_radar?.history || semiData?.history_weekly || [];
    const prices = rawHist.map(r => (Array.isArray(r) ? Number(r[2] ?? r[6] ?? r[1]) : NaN)).filter(v => Number.isFinite(v) && v > 0);
    if (prices.length < 60 || !plan?.priceMap) {
      container.innerHTML = "";
      return;
    }

    const st = stateObj || {mode: "all", paths: 10000, seed: 20261124};
    if (!st.paths) st.paths = 10000;
    const pm = plan.priceMap;
    if (pm.close > 0 && Math.abs(prices.at(-1) - pm.close) / pm.close > 0.001) {
      prices.push(pm.close);
    }

    const res = simulateSmhRecoveryMonteCarlo(prices, {
      currentPrice: pm.close,
      horizonWeeks: 156,
      paths: st.paths,
      avgBlockWeeks: 5,
      mode: st.mode,
      seed: st.seed,
      targets: [
        {id: "sell1", label: "卖点 1（右侧转强 MA200+5%）", price: pm.sell1},
        {id: "cost", label: "个人持仓成本回本线", price: pm.cost},
        {id: "sell3", label: "卖点 3（+40% 过热削峰线）", price: pm.sell3},
      ],
    });
    if (!res) return;

    const costTarget = res.targets.find(t => t.id === "cost") || res.targets[0];
    const alreadyAboveCost = pm.close >= pm.cost;
    const medianMonthsTxt = costTarget.monthsMedian != null ? `约 ${fmt1.format(costTarget.monthsMedian)} 个月` : "—";
    const fastMonthsTxt = costTarget.monthsP25 != null ? `${fmt1.format(costTarget.monthsP25)} 个月` : "—";
    const slowMonthsTxt = costTarget.monthsP75 != null ? `${fmt1.format(costTarget.monthsP75)} 个月` : "—";

    const modeDesc = st.mode === "conservative"
      ? `保守折价压力（在 26 年几何年化 ${fmt1.format(res.histCagrPct)}% 基础上再扣 −4%/年）`
      : st.mode === "deep_dd"
      ? `深跌 ≥25% 同态出发（历史共 ${res.deepSampleCount} 周同态样本）`
      : `26 年全周期无偏基准（2000–2026 共 ${fmt0.format(res.sampleWeeks)} 周，已含科网泡沫 −82% 崩盘，几何年化 ${fmt1.format(res.histCagrPct)}%）`;

    container.innerHTML = `
      <section class="semi-card mc-semi-card" aria-labelledby="semi-mc-title">
        <div class="semi-card-head">
          <div>
            <h3 id="semi-mc-title">蒙特卡洛平行推演 · 挂单触达 vs 期末站稳概率（${fmt0.format(res.paths)} 条路径）${tipBtn("为什么要同时看「曾触达」与「期末站稳」？", "半导体波动极大（年化波动逾 32%）：「区间曾触达」衡量盘中/周度至少摸到一次目标价的概率（设好条件单或提醒即可落袋）；「期末仍站稳」衡量如果摸到成本不减仓、一直拿到期末仍不跌回水下的概率。两者之差揭示了右侧分批收口的纪律价值。")}</h3>
            <p>${modeDesc} · 误差 ±${fmt2.format(costTarget.prob2yMargin95)}pp · 随上方持仓成本（$${Math.round(pm.cost)}）实时重算</p>
          </div>
          <div class="mc-controls">
            <div class="mc-seg" role="group" aria-label="抽样制度口径">
              <button type="button" data-smh-mc-mode="all" aria-pressed="${st.mode === "all"}" title="2000–2026 完整 26 年平稳分块抽样（天然包含 2000 科网泡沫破裂）">26年全周期</button>
              <button type="button" data-smh-mc-mode="conservative" aria-pressed="${st.mode === "conservative"}" title="机构防乐观压力档：扣除历史超额顺风（年化漂移再降 4 个百分点），检验低回报震荡期回本底线">保守折价 −4%/年</button>
              <button type="button" data-smh-mc-mode="deep_dd" aria-pressed="${st.mode === "deep_dd"}" title="前半年从历史上回撤 ≥25% 后的真实恢复与二探区间同态出发">深跌≥25%同态</button>
            </div>
            <div class="mc-seg" role="group" aria-label="样本规模">
              ${[[10000, "1万次"], [25000, "2.5万次"]].map(([cnt, lbl]) => `<button type="button" data-smh-mc-paths="${cnt}" aria-pressed="${cnt === st.paths}">${lbl}</button>`).join("")}
            </div>
            <button type="button" class="mc-reshuffle-btn" data-smh-mc-reshuffle title="更换随机种子，重新生成平行路径">换种重抽 ↻</button>
          </div>
        </div>

        <div class="mc-verdict-banner">
          ${alreadyAboveCost
            ? `<strong>当前已高于持仓成本（$${Math.round(pm.cost)}）：</strong>未来 1 年触达卖点 1（$${Math.round(pm.sell1)}）概率 <b>${fmt1.format(res.targets[0].prob1y)}%</b>，触达 +40% 过热线（$${Math.round(pm.sell3)}）概率 <b>${fmt1.format(res.targets[2].prob1y)}%</b>。`
            : `<strong>回本双口径与尾部预警：</strong>从 <b>$${fmt2.format(pm.close)}</b> 涨回成本 <b>$${Math.round(pm.cost)}</b>（需 <b>+${fmt1.format(costTarget.needPct)}%</b>），未来 <b>1 年 / 2 年 / 3 年内「曾触达」概率为 ${fmt1.format(costTarget.prob1y)}% / ${fmt1.format(costTarget.prob2y)}% / ${fmt1.format(costTarget.prob3y)}%</b>（触达路径中位用时 <b>${medianMonthsTxt}</b>，P25 <b>${fastMonthsTxt}</b> – P75 <b>${slowMonthsTxt}</b>）；若触达后不收口死拿，<b>第 3 年末仍站稳成本上方概率为 ${fmt1.format(costTarget.stay3y)}%</b>。未来 1 年二次回踩中位数 <b>${pct(res.secondaryDip1Y.median)}</b>，最惨 5% 尾部均值（CVaR95）达 <b class="mc-neg">${pct(res.secondaryDip1Y.cvar95)}</b>。`
          }
        </div>

        <div class="mc-semi-split">
          <div class="mc-target-list">
            <div class="mc-target-head">
              <span>关键价位（上：曾触达 / 下：期末站稳）</span>
              <span>6 个月</span>
              <span>1 年</span>
              <span>2 年</span>
              <span>3 年</span>
            </div>
            ${res.targets.map(t => `
              <div class="mc-target-row ${t.id === "cost" ? "is-cost-row" : ""}">
                <div class="mc-target-title">
                  <strong>${t.label}</strong>
                  <small>目标 <b>$${fmt2.format(t.price)}</b>（${t.needPct >= 0 ? "+" : ""}${fmt1.format(t.needPct)}%）</small>
                </div>
                <div class="mc-prob-cell"><b>${fmt1.format(t.prob6m)}%</b><small class="mc-stay-sub">触达</small><i style="width:${Math.min(100, t.prob6m)}%"></i></div>
                <div class="mc-prob-cell"><b>${fmt1.format(t.prob1y)}%</b><small class="mc-stay-sub">站稳 ${fmt0.format(t.stay1y)}%</small><i style="width:${Math.min(100, t.prob1y)}%"></i></div>
                <div class="mc-prob-cell"><b>${fmt1.format(t.prob2y)}%</b><small class="mc-stay-sub">站稳 ${fmt0.format(t.stay2y)}%</small><i style="width:${Math.min(100, t.prob2y)}%"></i></div>
                <div class="mc-prob-cell"><b>${fmt1.format(t.prob3y)}%</b><small class="mc-stay-sub">站稳 ${fmt0.format(t.stay3y)}%</small><i style="width:${Math.min(100, t.prob3y)}%"></i></div>
              </div>
            `).join("")}
            <p class="mc-footnote">机构解读：<strong>「曾触达」显著高于「期末站稳」</strong>，是因为半导体高弹性常冲高回落——这印证了涨回卖点 1（$${Math.round(pm.sell1)}）或成本（$${Math.round(pm.cost)}）附近时按预案把超配仓位收回走廊的重要性，而非每次坐完整轮过山车。</p>
          </div>

          <div id="semi-mc-cone" class="mc-semi-cone" data-smh-mc-cone></div>
        </div>
      </section>
    `;

    renderFanChartSvg(container.querySelector("#semi-mc-cone"), res.cone, {
      isPrice: true,
      height: 244,
      ariaLabel: `SMH 未来 3 年价格蒙特卡洛概率锥（${res.paths} 条路径）与个人成本线`,
      horizontalLines: [
        {value: pm.cost, label: `成本 $${Math.round(pm.cost)}`, color: "#eab308", textColor: "#0f172a", badgeWidth: 74},
        ...(Math.abs(pm.sell1 - pm.cost) / pm.cost > 0.07
          ? [{value: pm.sell1, label: `卖点1 $${Math.round(pm.sell1)}`, color: "#0ea5e9", textColor: "#ffffff", badgeWidth: 74}]
          : []),
      ],
    });

    container.querySelectorAll("[data-smh-mc-mode]").forEach(btn => {
      btn.addEventListener("click", () => {
        const nextMode = btn.dataset.smhMcMode;
        st.mode = nextMode === "deep_dd" || nextMode === "conservative" ? nextMode : "all";
        renderSmhMonteCarloCard(container, semiData, plan, st);
      });
    });
    container.querySelectorAll("[data-smh-mc-paths]").forEach(btn => {
      btn.addEventListener("click", () => {
        st.paths = Number(btn.dataset.smhMcPaths) || 10000;
        renderSmhMonteCarloCard(container, semiData, plan, st);
      });
    });
    container.querySelector("[data-smh-mc-reshuffle]")?.addEventListener("click", () => {
      st.seed += 1;
      renderSmhMonteCarloCard(container, semiData, plan, st);
    });
  }

  const exported = {
    parseStageCap,
    compressionWindow,
    mulberry32,
    quantileSorted,
    cvarBelowSorted,
    mcProbMargin95,
    simulateV32MonteCarlo,
    simulateSmhRecoveryMonteCarlo,
    renderFanChartSvg,
    mountV32MonteCarloPanel,
    renderSmhMonteCarloCard,
  };

  if (typeof module === "object" && module.exports) {
    module.exports = exported;
  }
  if (typeof window !== "undefined") {
    window.wealthMonteCarlo = exported;
  }
})();
