(() => {
  "use strict";

  const moves = {open: "开融资", topup: "加至 65%", trim: "止盈降档", close: "结清融资"};

  const stageNumber = new Intl.NumberFormat("en-US", {maximumFractionDigits: 2});
  function parseFinancingStage(stage) {
    if (typeof window !== "undefined" && typeof window.parseFinancingStage === "function") {
      return window.parseFinancingStage(stage);
    }
    const result = (kind, pct, label, tone, shortLabel = label) => ({
      kind, active: pct > 0, cap: pct === null ? null : pct / 100, pct,
      label, shortLabel, tone, valid: kind !== "empty" && kind !== "unknown",
    });
    if (stage == null || stage === "") return result("empty", null, "—", null);
    if (stage === "flat") return result("flat", 0, "仅底仓", "flat");
    if (stage === "stopped") return result("stopped", null, "模拟终止", "stopped");
    if (stage === "first60") return result("legacy_v31", 60, "60% 待首检", "tier60");
    if (stage === "trim50") return result("legacy_v31", 50, "50% 目标档", "tier50");
    const match = typeof stage === "string" && /^hold(\d+(?:\.\d+)?(?:e[+-]?\d+)?)$/i.exec(stage);
    const pct = match ? Number(match[1]) : NaN;
    if (!Number.isFinite(pct) || pct <= 0 || pct > 200) return result("unknown", null, "档位待核", "unknown");
    const tone = [35, 40, 45, 50, 55, 60, 65, 70, 75].includes(pct) ? "tier" + pct : "tierCustom";
    const shortLabel = stageNumber.format(pct) + "%";
    return result("hold", pct, shortLabel + " 档", tone, shortLabel);
  }

  function backtestLabels(margin, daily) {
    const v32 = margin.strategy_version === "V3.2";
    const label = v32 ? "V3.2" : "V3.1 旧版";
    const twoTier = v32 && (margin.trend_sizing_mode === "dim_two_tier" || daily.some(row => {
      const stage = parseFinancingStage(row.financingStage);
      return stage.kind === "hold" && ([40, 50, 60, 70].includes(stage.pct) || stage.tone === "tierCustom");
    }));
    const heading = !v32 ? label + " 回测总览" : twoTier
      ? "V3.2 回测总览 · 趋势 70%/60% / 修复 75%" : "V3.2 回测总览 · 趋势 65% / 修复 75%";
    const strategyLabel = !v32 ? label : twoTier ? "V3.2（70%/60% · 修复 75%）" : "V3.2 (65%/75%)";
    return {v32, label, twoTier, heading, strategyLabel};
  }

  const curveNames = ["strategy", "base", "always55", "v31"];
  const sessions = {open: "开盘", intraday: "盘中", close: "收盘"};
  const views = [["curves", "净值与回撤"], ["years", "分年结果"], ["funding", "融资开关"]];
  const states = new WeakMap();
  const dayMs = 86_400_000;
  const numbers = new Intl.NumberFormat("zh-CN", {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const beijingTime = new Intl.DateTimeFormat("sv-SE", {timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "short"});

  const pct = (n, signed = false, unit = "%") => Number.isFinite(n)
    ? (signed && n > 0 ? "+" : "") + numbers.format(n) + unit : "—";
  const change = (start, end) => start > 0 && Number.isFinite(end) ? 100 * (end / start - 1) : null;

  function drawdowns(values) {
    let peak = 0;
    return values.map(value => {
      if (!Number.isFinite(value)) return null;
      peak = Math.max(peak, value);
      return change(peak, value);
    });
  }

  function periodStats(rows) {
    const start = rows[0], end = rows.at(-1);
    const strategy = change(start.strategyNav, end.strategyNav);
    const base = change(start.baseNav, end.baseNav);
    const maxDrawdown = field => start[field] > 0 && Number.isFinite(end[field])
      ? Math.min(...drawdowns(rows.map(row => row[field])).filter(Number.isFinite)) : null;
    return {
      strategy, base, excess: strategy === null || base === null ? null : strategy - base,
      strategyDrawdown: maxDrawdown("strategyNav"), baseDrawdown: maxDrawdown("baseNav"),
    };
  }

  function simulateAlways55Interval(rows, annualRate, tradeCost) {
    if (!rows.length || !Number.isFinite(rows[0].baseNav) || rows[0].baseNav <= 0) {
      return {values: rows.map(() => null), stopped: null, minCollateral: null, below240Days: 0, below230Days: 0};
    }
    const rate = Number.isFinite(annualRate) ? annualRate : 0.028;
    const fee = Number.isFinite(tradeCost) ? tradeCost : 0.0005;
    const eps = 1e-9;
    const p0 = rows[0].baseNav;
    let core = 100 / p0;
    let principal = 65;
    let sleeve = principal * (1 - fee) / p0;
    let interestDue = 0;
    let prevMs = Date.parse(rows[0].date);
    let dueMs = prevMs + 180 * dayMs;
    let marginCall = false;
    let checkedYear = rows[0].date.slice(0, 4);
    let stopped = null;
    let minCollateral = null;
    let below240Days = 0;
    let below230Days = 0;
    const values = [100];
    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      if (stopped || !Number.isFinite(row.baseNav) || row.baseNav <= 0) {
        values.push(null);
        continue;
      }
      const curMs = Date.parse(row.date);
      const elapsed = Math.max(0, Math.round((curMs - prevMs) / dayMs));
      interestDue += principal * rate * elapsed / 360;
      const price = row.baseNav;
      let debt = principal + interestDue;
      const equity = (core + sleeve) * price - debt;
      const year = row.date.slice(0, 4);
      if (year > checkedYear) {
        checkedYear = year;
        const amount = 0.65 * equity - debt;
        if (amount > Math.max(0.02 * equity, eps)) {
          principal += amount;
          sleeve += amount * (1 - fee) / price;
          debt = principal + interestDue;
        }
      }
      const assets = (core + sleeve) * price;
      const ratio = debt > eps ? assets / debt : null;
      if (ratio !== null) {
        minCollateral = minCollateral === null ? ratio * 100 : Math.min(minCollateral, ratio * 100);
        if (ratio < 2.40) below240Days += 1;
        if (ratio < 2.30) below230Days += 1;
      }
      if (ratio !== null && ratio < 1.15) {
        stopped = row.date;
      } else if (marginCall && ratio !== null && ratio < 1.40) {
        stopped = row.date;
      } else {
        marginCall = ratio !== null && ratio < 1.30;
        if (curMs >= dueMs) {
          if (ratio !== null && ratio < 1.50) {
            stopped = row.date;
          } else {
            const netPrice = price * (1 - fee);
            const sellSleeve = Math.min(sleeve, interestDue / netPrice);
            sleeve -= sellSleeve;
            let raised = sellSleeve * netPrice;
            const remaining = Math.max(interestDue - raised, 0);
            if (remaining > 0) {
              const sellCore = Math.min(core, remaining / netPrice);
              core -= sellCore;
              raised += sellCore * netPrice;
            }
            interestDue = Math.max(interestDue - raised, 0);
            if (interestDue > eps) {
              stopped = row.date;
            } else {
              interestDue = 0;
              dueMs += 180 * dayMs;
            }
          }
        }
      }
      values.push(stopped ? null : (core + sleeve) * price - (principal + interestDue));
      prevMs = curMs;
    }
    return {values, stopped, minCollateral, below240Days, below230Days};
  }

  function intervalReplay(daily, from, to, terms) {
    if (from > to) return null;
    const first = daily.findIndex(day => day.date >= from);
    const last = daily.findLastIndex(day => day.date <= to);
    if (first < 0 || last < first) return null;
    const source = daily.slice(Math.max(0, first - 1), last + 1);
    const baseline = source[0];
    const rebase = (value, origin) => origin > 0 && Number.isFinite(value) ? 100 * (value / origin) : null;
    const alwaysSim = terms ? simulateAlways55Interval(source, terms.annualRate, terms.tradeCost) : null;
    const curves = curveNames.map(name => {
      const field = name + "Nav";
      const values = name === "always55" && alwaysSim
        ? alwaysSim.values
        : source.map(row => rebase(row[field], baseline[field]));
      return {field, values, drawdown: name + "Drawdown", depths: drawdowns(values)};
    });
    return {
      firstDate: daily[first].date, endDate: daily[last].date, baseline: baseline.date,
      always55Stopped: alwaysSim?.stopped || null,
      always55Risk: alwaysSim ? {
        min_collateral: alwaysSim.minCollateral,
        below240_days: alwaysSim.below240Days,
        below230_days: alwaysSim.below230Days,
      } : null,
      stats: periodStats(source),
      rows: source.map((row, i) => {
        const rebased = {...row, isBaseline: i === 0 && first > 0};
        for (const {field, values, drawdown, depths} of curves) {
          rebased[field] = values[i];
          rebased[drawdown] = depths[i];
        }
        return rebased;
      }),
    };
  }

  function sharpeRatio(values) {
    const returns = [];
    for (let i = 1; i < values.length; i++) {
      if (!Number.isFinite(values[i - 1]) || values[i - 1] <= 0 || !Number.isFinite(values[i])) return null;
      returns.push(values[i] / values[i - 1] - 1);
    }
    if (returns.length < 2) return null;
    const avg = returns.reduce((sum, x) => sum + x, 0) / returns.length;
    const variance = returns.reduce((sum, x) => sum + (x - avg) ** 2, 0) / (returns.length - 1);
    const sd = Math.sqrt(variance);
    return sd > 1e-12 ? Math.sqrt(252) * avg / sd : null;
  }

  function institutionalMetrics(rows, navField = "strategyNav") {
    if (!Array.isArray(rows) || rows.length < 3) return null;
    const stratReturns = [];
    const baseReturns = [];
    let peakStrat = -Infinity;
    let peakBase = -Infinity;
    let peakStratDate = rows[0].date;
    let maxUnderwaterDays = 0;
    let underwaterCount = 0;
    let validDays = 0;
    let firstValid = null;
    let lastValid = null;
    const stratDds = [];
    const baseDds = [];
    for (let i = 0; i < rows.length; i++) {
      const s = rows[i][navField];
      const b = rows[i].baseNav;
      if (Number.isFinite(s) && s > 0) {
        if (!firstValid) firstValid = {date: rows[i].date, val: s};
        lastValid = {date: rows[i].date, val: s};
        validDays += 1;
        if (s >= peakStrat) {
          peakStrat = s;
          peakStratDate = rows[i].date;
          stratDds.push(0);
        } else {
          underwaterCount += 1;
          const dd = (s / peakStrat - 1) * 100;
          stratDds.push(dd);
          const span = Math.round((Date.parse(rows[i].date) - Date.parse(peakStratDate)) / dayMs);
          if (span > maxUnderwaterDays) maxUnderwaterDays = span;
        }
      }
      if (Number.isFinite(b) && b > 0) {
        if (b >= peakBase) {
          peakBase = b;
          baseDds.push(0);
        } else {
          baseDds.push((b / peakBase - 1) * 100);
        }
      }
      if (i > 0) {
        const ps = rows[i - 1][navField], pb = rows[i - 1].baseNav;
        if (Number.isFinite(ps) && ps > 0 && Number.isFinite(s) && s > 0 && Number.isFinite(pb) && pb > 0 && Number.isFinite(b) && b > 0) {
          stratReturns.push(s / ps - 1);
          baseReturns.push(b / pb - 1);
        }
      }
    }
    if (stratReturns.length < 2 || !firstValid || !lastValid) return null;
    const elapsedDays = Math.max(1, Math.round((Date.parse(lastValid.date) - Date.parse(firstValid.date)) / dayMs));
    const cagr = firstValid.val > 0 && lastValid.val > 0 ? 100 * ((lastValid.val / firstValid.val) ** (365.25 / elapsedDays) - 1) : null;
    const calcSortino = rets => {
      const avg = rets.reduce((a, x) => a + x, 0) / rets.length;
      const downSq = rets.reduce((a, x) => a + (x < 0 ? x * x : 0), 0) / rets.length;
      const downDev = Math.sqrt(downSq);
      return downDev > 1e-12 ? Math.sqrt(252) * avg / downDev : null;
    };
    const calcVol = rets => {
      const avg = rets.reduce((a, x) => a + x, 0) / rets.length;
      const v = rets.reduce((a, x) => a + (x - avg) ** 2, 0) / (rets.length - 1);
      return Math.sqrt(v * 252) * 100;
    };
    const calcUlcer = dds => dds.length ? Math.sqrt(dds.reduce((a, d) => a + d * d, 0) / dds.length) : null;
    const mdd = stratDds.length ? Math.min(...stratDds) : null;
    const calmar = cagr !== null && mdd !== null && mdd < -1e-6 ? cagr / Math.abs(mdd) : null;
    const ulcerIndex = calcUlcer(stratDds);
    const baseUlcerIndex = calcUlcer(baseDds);
    const martinRatio = cagr !== null && ulcerIndex > 1e-6 ? cagr / ulcerIndex : null;
    const sorted = [...stratReturns].sort((a, b) => a - b);
    const tailCount = Math.max(1, Math.floor(sorted.length * 0.05));
    const var95 = sorted[tailCount - 1] * 100;
    const cvar95 = (sorted.slice(0, tailCount).reduce((a, x) => a + x, 0) / tailCount) * 100;
    let upS = 0, upB = 0, downS = 0, downB = 0;
    for (let i = 0; i < baseReturns.length; i++) {
      if (baseReturns[i] > 0) { upS += stratReturns[i]; upB += baseReturns[i]; }
      else if (baseReturns[i] < 0) { downS += stratReturns[i]; downB += baseReturns[i]; }
    }
    return {
      sortino: calcSortino(stratReturns),
      baseSortino: calcSortino(baseReturns),
      calmar,
      ulcerIndex,
      baseUlcerIndex,
      martinRatio,
      var95,
      cvar95,
      annVol: calcVol(stratReturns),
      baseAnnVol: calcVol(baseReturns),
      upCapture: upB > 1e-12 ? (upS / upB) * 100 : null,
      downCapture: downB < -1e-12 ? (downS / downB) * 100 : null,
      underwaterPct: validDays ? (underwaterCount / validDays) * 100 : null,
      maxUnderwaterDays,
    };
  }

  function intervalComparison(daily, from, to, terms) {
    const interval = intervalReplay(daily, from, to, terms);
    if (!interval) return null;
    const elapsedDays = Math.round((Date.parse(interval.endDate) - Date.parse(interval.baseline)) / dayMs);
    const shortWindow = elapsedDays < 365;
    const mapping = [["v2", "strategy"], ["base", "base"], ["always55", "always55"], ["v31", "v31"]];
    const rows = {};
    for (const [key, curve] of mapping) {
      const values = interval.rows.map(row => row[curve + "Nav"]);
      const depths = interval.rows.map(row => row[curve + "Drawdown"]).filter(Number.isFinite);
      const start = values[0], end = values.at(-1);
      const stopped = key === "always55" && interval.always55Stopped ? {date: interval.always55Stopped} : null;
      const risk = key === "always55" && interval.always55Risk ? interval.always55Risk : {};
      if (stopped || !(start > 0 && Number.isFinite(end))) {
        rows[key] = {cagr: null, total_return: null, sharpe: null, max_drawdown: null, stopped, ...risk};
      } else {
        rows[key] = {
          total_return: 100 * (end / start - 1),
          cagr: elapsedDays > 0 ? 100 * ((end / start) ** (365.25 / elapsedDays) - 1) : null,
          sharpe: sharpeRatio(values),
          max_drawdown: depths.length ? Math.min(...depths) : null,
          stopped: null,
          ...risk,
        };
      }
    }
    return {
      startDate: interval.baseline, firstDate: interval.firstDate, endDate: interval.endDate,
      elapsedDays, shortWindow, rows, metrics: institutionalMetrics(interval.rows),
    };
  }

  function marketLabel(qqqFrom, from, to) {
    if (!qqqFrom || from >= qqqFrom) return "QQQ";
    return to < qqqFrom ? "纳指 100 指数代理" : "指数代理 → QQQ";
  }

  function analyzeReplay(replay) {
    const trades = (replay.decisions || []).filter(row => Object.hasOwn(moves, row.v2_action));
    const strategyDrawdown = drawdowns(replay.series.map(row => row[1]));
    const baseDrawdown = drawdowns(replay.series.map(row => row[2]));
    const always55 = replay.comparisons?.always55?.navs || [];
    const v31 = replay.comparisons?.v31?.navs || [];
    const always55Drawdown = drawdowns(always55);
    const v31Drawdown = drawdowns(v31);
    const daily = replay.series.map(([date, strategyNav, baseNav, financingStage], i) => ({
      date, strategyNav, baseNav, financingStage, strategyDrawdown: strategyDrawdown[i], baseDrawdown: baseDrawdown[i],
      always55Nav: always55[i] ?? null, v31Nav: v31[i] ?? null,
      always55Drawdown: always55Drawdown[i] ?? null, v31Drawdown: v31Drawdown[i] ?? null,
    }));
    const years = [];
    const firstByYear = new Map();
    for (const [i, row] of daily.entries()) {
      const year = row.date.slice(0, 4);
      if (!firstByYear.has(year)) firstByYear.set(year, i);
    }
    const startIndexes = [...firstByYear.entries()];
    for (const [i, [year, first]] of startIndexes.entries()) {
      const rows = daily.slice(Math.max(0, first - 1), startIndexes[i + 1]?.[1]);
      const tally = trades.filter(row => row.execution_date.startsWith(year));
      years.push({
        year, firstDate: daily[first].date, endDate: rows.at(-1).date, ...periodStats(rows),
        opened: tally.filter(row => row.v2_action === "open").length,
        closed: tally.filter(row => row.v2_action === "close").length,
      });
    }
    return {daily, trades, years};
  }

  function costScenarios(replay, margin, yearsElapsed) {
    const baseline = replay.summary?.v2 || margin.horizons?.[replay.horizon]?.v2;
    const rows = replay.interest_scenarios || [
      {annual_rate: margin.annual_rate, trade_cost: margin.trade_cost, v2: baseline},
    ];
    const start = margin.starting_nav ?? replay.series[0][1];
    return rows.filter(row => row.v2 && Number.isFinite(row.annual_rate) && Number.isFinite(row.trade_cost)).map(row => {
      const {final_value: end, max_drawdown: drawdown, min_collateral: collateral, stopped} = row.v2;
      const annualized = yearsElapsed > 0 && start > 0 && Number.isFinite(end) && end >= 0
        ? 100 * ((end / start) ** (1 / yearsElapsed) - 1) : null;
      return {annual_rate: row.annual_rate, trade_cost: row.trade_cost, annualized, drawdown, collateral, stopped: Boolean(stopped)};
    });
  }

  // Shared with the always-loaded radar so both views use identical daily intervals;
  // includes a lightweight standalone fallback when mounted without v2-ev-core.js.
  const standaloneEvCore = (() => {
    const roundTo = (v, d = 2) => Number.isFinite(v) ? Number(v.toFixed(d)) : null;
    const closedRoundReturns = all => {
      const included = [];
      let excluded = 0;
      for (const r of Array.isArray(all) ? all : []) {
        if (!r || r.status === "open") continue;
        const s = Number(r.strategy_return), b = Number(r.base_return), ex = Number(r.excess_vs_base);
        const days = r.start_date && r.end_date ? Math.max(1, Math.round((Date.parse(r.end_date) - Date.parse(r.start_date)) / dayMs)) : null;
        if (Number.isFinite(s) && Number.isFinite(b) && s > -100 && b > -100) {
          const excess = Math.log((1 + s / 100) / (1 + b / 100)) * 100;
          included.push({...r, excess, relExcess: ((1 + s / 100) / (1 + b / 100) - 1) * 100, rawPp: Number.isFinite(ex) ? ex : s - b, days, returnBasis: "log_rel"});
        } else if (Number.isFinite(ex)) {
          included.push({...r, excess: ex, relExcess: null, rawPp: ex, days, returnBasis: "fallback_pp"});
        } else excluded += 1;
      }
      return {included, excluded};
    };
    const payoffStats = list => {
      const nRaw = list.length;
      if (!nRaw) return null;
      const sorted = list.map(r => r.excess).sort((a, b) => a - b);
      const q = p => { const k = (nRaw - 1) * p; return sorted[Math.floor(k)] + (sorted[Math.ceil(k)] - sorted[Math.floor(k)]) * (k % 1); };
      let wins = 0, losses = 0, sumWin = 0, sumLoss = 0;
      for (const x of sorted) { if (x > 0) { wins += 1; sumWin += x; } else if (x < 0) { losses += 1; sumLoss -= x; } }
      const tail = sorted.slice(0, Math.max(1, Math.floor(nRaw / 10)));
      const muPos = sumWin / nRaw, muNeg = sumLoss / nRaw;
      return {
        nRaw, wins, losses, ties: nRaw - wins - losses, wr: wins * 100 / nRaw, muPos, muNeg,
        ev: muPos - muNeg, omega: sumLoss ? sumWin / sumLoss : sumWin ? null : 0,
        avgWin: wins ? sumWin / wins : null, avgLoss: losses ? -sumLoss / losses : null,
        p20: q(0.2), p50: q(0.5), p80: q(0.8), cvar10: tail.reduce((a, x) => a + x, 0) / tail.length,
        timeWeightedOmega: null,
      };
    };
    const applyBayesianShrinkage = (bucket, prior, kappa = 10) => {
      const n = bucket.nRaw || 0;
      const w = prior && kappa > 0 && !bucket.isFullBase ? n / (n + kappa) : 1;
      const sPos = prior ? w * bucket.muPos + (1 - w) * prior.muPos : bucket.muPos;
      const sNeg = prior ? w * bucket.muNeg + (1 - w) * prior.muNeg : bucket.muNeg;
      const sWr = prior ? w * bucket.wr + (1 - w) * prior.wr : bucket.wr;
      const tailRatio = bucket.p20 < -0.25 ? roundTo(Math.max(0, bucket.p80) / Math.abs(bucket.p20)) : bucket.p80 > 0 ? null : 0;
      return {
        rawWr: roundTo(bucket.wr, 1), rawEv: roundTo(bucket.ev), rawOmega: bucket.omega == null ? null : roundTo(bucket.omega),
        shrinkWeight: roundTo(w, 2), evVal: roundTo(sPos - sNeg), wr: roundTo(sWr, 1),
        omega: sNeg > 1e-9 ? roundTo(sPos / sNeg) : sPos > 0 ? null : 0, tailRatio,
      };
    };
    const entryLabels = {repair_green: "双绿修复 75%", repair_red: "红灯修复 55%", trend_green: "双绿趋势 70%/60%", trend_red: "红灯趋势 50%/40%"};
    const legacyEntryLabels = {...entryLabels, trend_green: "双绿趋势 65%", trend_red: "红灯趋势 45%"};
    const classifyRoundEntries = closed => closed.map(r => ({...r, entryKey: "unknown", dev200: null, optionA: false}));
    const groupRoundEntries = entries => ({full: entries, unknown: entries});
    return {
      closedRoundReturns, payoffStats, applyBayesianShrinkage, classifyRoundEntries, groupRoundEntries,
      entryLabels, legacyEntryLabels,
      alwaysStopRecord: () => null,
      computeSwitchEfficiency: () => null,
      describeStop: () => "",
    };
  })();
  function getEvCore() {
    if (typeof window !== "undefined" && window.wealthEvCore) return window.wealthEvCore;
    if (typeof require === "function") {
      try { return require("./v2-ev-core.js"); } catch {}
    }
    return standaloneEvCore;
  }
  function computeSwitchEfficiency(daily, annualRate = 0.028, opts = {}) {
    return getEvCore()?.computeSwitchEfficiency?.(daily, annualRate, opts) ?? null;
  }

  function computeRoundPayoffProfile(rounds, daily, opts = {}) {
    const evCore = getEvCore();
    const all = Array.isArray(rounds) ? rounds : [];
    const {included: closed, excluded: excludedCount} = evCore.closedRoundReturns(all);
    const switchEfficiency = computeSwitchEfficiency(daily, opts.annualRate, {
      alwaysStopped: opts.alwaysStopped ?? evCore.alwaysStopRecord(opts.comparisons),
    });
    const byEntry = evCore !== standaloneEvCore && Array.isArray(opts.decisions) && opts.decisions.length > 0;
    const openCount = all.filter(r => r && r.status === "open").length;
    if (!closed.length) {
      return {totalRounds: 0, openCount, excludedCount, sortedRounds: [], bucketsDuration: [], bucketsEntryDev: [], switchEfficiency};
    }

    // 只有旧回放缺少决策记录时，才用均线偏离替代开仓条件。
    const devByDate = new Map();
    if (!byEntry && Array.isArray(daily) && daily.length >= 200) {
      let rollingSum = 0;
      for (let i = 0; i < daily.length; i++) {
        const px = Number(daily[i]?.baseNav);
        if (!Number.isFinite(px) || px <= 0) continue;
        rollingSum += px;
        if (i >= 200) {
          const oldPx = Number(daily[i - 200]?.baseNav);
          if (Number.isFinite(oldPx)) rollingSum -= oldPx;
        }
        if (i >= 199) {
          const ma200 = rollingSum / 200;
          if (ma200 > 0) devByDate.set(daily[i].date, ((px / ma200) - 1) * 100);
        }
      }
    }

    const enriched = byEntry ? evCore.classifyRoundEntries(closed, daily, opts.decisions) :
      closed.map(r => ({...r, dev200: devByDate.get(r.open_signal_date || r.start_date) ?? null}));
    const priorBase = evCore.payoffStats(enriched);
    const statsOf = (list, prior = null, kappa = 10) => {
      if (!list.length) return {n: 0};
      const raw = prior ? evCore.payoffStats(list) : priorBase;
      const adjusted = evCore.applyBayesianShrinkage({...raw, isFullBase: !prior}, prior || raw, kappa);
      const {avgWin, avgLoss, wins, losses, nRaw: n} = raw;
      const ratio = avgLoss < 0 ? avgWin / -avgLoss : null;
      const rounded = (v, digits = 2) => Number.isFinite(v) ? Number(v.toFixed(digits)) : null;
      return {
        ...raw, n, neff: n, winCount: wins, lossCount: losses, winRate: adjusted.rawWr,
        avgWin: rounded(avgWin), avgLoss: rounded(avgLoss), payoffRatio: rounded(ratio),
        profitFactor: adjusted.rawOmega, omega: adjusted.rawOmega, returnBasis: list[0].returnBasis,
        timeWeightedOmega: raw.timeWeightedOmega == null ? null : adjusted.rawOmega,
        ev: adjusted.rawEv, median: rounded(raw.p50), p20: rounded(raw.p20), p80: rounded(raw.p80),
        tailRatio: adjusted.tailRatio, p20Positive: raw.p20 >= 0, cvar10: rounded(raw.cvar10),
        kellyPct: ratio ? rounded((wins - losses / ratio) * 100 / n, 1) : null,
        shrinkWeight: adjusted.shrinkWeight, shrunkEv: adjusted.evVal, shrunkWr: adjusted.wr, shrunkOmega: adjusted.omega,
      };
    };
    const overall = statsOf(enriched, null, 0);
    const sumNet = enriched.reduce((a, r) => a + r.excess, 0);
    const sumPos = enriched.reduce((a, r) => a + Math.max(0, r.excess), 0);
    const topN = enriched.length >= 40 ? 10 : Math.max(1, Math.ceil(enriched.length * 0.2));
    const sortedRounds = [...enriched].sort((a, b) => a.excess - b.excess)
      .map((r, idx, arr) => ({
        start_date: r.start_date, end_date: r.end_date, days: r.days,
        excess: r.excess, relExcess: r.relExcess, rawPp: r.rawPp, returnBasis: r.returnBasis,
        entryKey: r.entryKey, optionA: r.optionA, dd2y: r.dd2y,
        dev200: r.dev200 !== null ? Number(r.dev200.toFixed(1)) : null,
        isTopTail: idx >= arr.length - topN && r.excess > 0,
      }));
    const topSum = sortedRounds.slice(-topN).reduce((a, r) => a + r.excess, 0);
    const topShareNetPct = sumNet > 1e-6 ? Number(((topSum / sumNet) * 100).toFixed(1)) : null;
    const topShareGrossPct = sumPos > 1e-6 ? Number(((topSum / sumPos) * 100).toFixed(1)) : null;

    const shrinkKappa = 10;
    const durSpecs = [
      {label: "< 30 天（短轮试错）", match: r => r.days !== null && r.days < 30},
      {label: "30 – 90 天（震荡过滤）", match: r => r.days !== null && r.days >= 30 && r.days < 90},
      {label: "90 – 365 天（波段主升）", match: r => r.days !== null && r.days >= 90 && r.days < 365},
      {label: "> 365 天（大牛肥尾）", match: r => r.days !== null && r.days >= 365},
    ];
    const bucketsDuration = durSpecs.map(s => ({label: s.label, ...statsOf(enriched.filter(s.match), priorBase, shrinkKappa)})).filter(b => b.n > 0);

    const devSpecs = [
      {label: "均线下修复（dev200 < 0%）", tone: "ok", match: r => r.dev200 !== null && r.dev200 < 0},
      {label: "常规起涨区（0% ~ +12%）", tone: "neutral", match: r => r.dev200 !== null && r.dev200 >= 0 && r.dev200 < 12},
      {label: "高位追涨区（≥ +12% · 选项A）", tone: "warn", match: r => r.dev200 !== null && r.dev200 >= 12},
    ];
    const groups = byEntry && evCore.groupRoundEntries(enriched);
    const entryLabels = opts.twoTier
      ? {...evCore.entryLabels, trend_green: "双绿趋势 70%/60%", trend_red: "红灯趋势 50%/40%"}
      : (evCore.legacyEntryLabels || evCore.entryLabels);
    const keys = ["repair_green", "repair_red", "trend_green", "trend_red", "unknown", "option_a"];
    const bucketsEntryDev = byEntry ? keys.filter(key => groups[key]?.length).map(key => ({
      key, isSubset: key === "option_a", tone: key === "option_a" ? "warn" : "neutral",
      label: key === "option_a" ? "选项 A 高位过热子集（不重复计数）" : entryLabels[key] || "开仓条件待核验",
      ...statsOf(groups[key], priorBase, shrinkKappa),
    })) : devSpecs.map(s => ({label: s.label, tone: s.tone, ...statsOf(enriched.filter(s.match), priorBase, shrinkKappa)})).filter(b => b.n > 0);

    return {
      totalRounds: enriched.length, excludedCount, switchEfficiency, byEntry,
      fullCalendarRelCagrPct: switchEfficiency?.fullCalendarRelCagrPct ?? null,
      openCount,
      shrinkKappa,
      ...overall,
      topN,
      topSum: Number(topSum.toFixed(2)),
      topShareNetPct,
      topShareGrossPct,
      sortedRounds,
      bucketsDuration,
      bucketsEntryDev,
    };
  }

  if (typeof module === "object" && module.exports) module.exports = {
    parseFinancingStage, backtestLabels, analyzeReplay, intervalReplay, intervalComparison,
    institutionalMetrics, costScenarios, computeRoundPayoffProfile, computeSwitchEfficiency,
  };
  if (typeof window !== "undefined") {
    window.computeV3RoundPayoffProfile = computeRoundPayoffProfile;
    window.computeV3SwitchEfficiency = computeSwitchEfficiency;
  }
  if (typeof document === "undefined") return;

  function node(tag, text, className) {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    if (className) el.className = className;
    return el;
  }

  function termLabel(text, helpKey) {
    const tip = window.v2HelpTip?.(helpKey || text);
    if (!tip) return document.createTextNode(text);
    const wrap = node("span", undefined, "v2-term-wrap");
    wrap.append(document.createTextNode(text), tip);
    return wrap;
  }

  function makeStage(num, title, rightNode, extraClass = "") {
    const section = node("section", undefined, "v3-stage-section" + (extraClass ? " " + extraClass : ""));
    const header = node("div", undefined, "v3-stage-header");
    const eyebrow = node("h3", undefined, "v3-stage-eyebrow");
    eyebrow.append(node("span", num, "v3-stage-num"), document.createTextNode(title));
    header.append(eyebrow);
    if (rightNode) header.append(rightNode);
    section.append(header);
    return section;
  }

  function button(text, click) {
    const el = node("button", text, "v3-button");
    el.type = "button";
    el.addEventListener("click", click);
    return el;
  }

  function picker(label, choices, value, callback) {
    const el = node("label", label, "v3-picker");
    const select = node("select");
    select.setAttribute("aria-label", label);
    for (const [key, title] of choices) select.add(new Option(title, key));
    select.value = value;
    select.addEventListener("change", () => callback(select.value));
    el.append(select);
    return el;
  }

  function renderCosts(replay, margin, yearsElapsed, state) {
    const section = node("section", undefined, "v3-cost-scenarios");
    const scenarios = costScenarios(replay, margin, yearsElapsed);
    if (scenarios.length) {
      const head = node("div", undefined, "v3-stage-header");
      const title = node("h3", undefined, "v3-inst-title v2-term-wrap");
      title.append(termLabel("全样本利率压力测试", "利率情景"));
      head.append(title, node("span", "基准账本使用 " + pct(margin.annual_rate * 100) + " 年化利率", "v3-note"));
      section.append(head);
      const {wrap, body} = table("不同利率情景对比", ["融资年利率", "费后年化", "最大回撤", "最低模拟担保", "单边费用", "状态"]);
      for (const row of scenarios) {
        const isBase = Math.abs(row.annual_rate - margin.annual_rate) < 1e-6;
        addRow(body,
          pct(row.annual_rate * 100) + (isBase ? "（基准）" : ""),
          pct(row.annualized),
          pct(row.drawdown),
          pct(row.collateral),
          pct(row.trade_cost * 100),
          row.stopped ? "模拟终止" : "顺利穿越",
        );
      }
      section.append(wrap);
      section.append(node("p", scenarios.length === 1 ? "当前快照仅含基准利率。" :
        "四档利率分别重跑同一账户。上方对照表、净值图表及逐笔记录统一采用 " + pct(margin.annual_rate * 100) + " 基准账本。", "v3-note"));
    }
    if (margin.strategy_version === "V3.2") section.append(node("p",
      "口径说明：美元样本用双灯定档，国内 ETF 的相对溢价扣减在工作台逐只计算；模拟担保使用开盘与盘中低点。", "v3-note"));
    else section.append(node("p", "场内高溢价风险会随净值下跌与溢价回落叠加。", "v3-note v3-premium-risk"));
    return section;
  }

  function table(label, headers) {
    const wrap = node("div", undefined, "v3-table-wrap");
    wrap.setAttribute("role", "region");
    wrap.setAttribute("aria-label", label);
    wrap.tabIndex = 0;
    const grid = node("table");
    grid.setAttribute("aria-label", label);
    const head = grid.createTHead().insertRow();
    for (const item of headers) {
      const [title, helpKey] = Array.isArray(item) ? item : [item, item];
      const th = node("th");
      th.scope = "col";
      th.append(termLabel(title, helpKey));
      head.append(th);
    }
    wrap.append(grid);
    return {wrap, body: grid.createTBody()};
  }

  function addRow(body, first, ...values) {
    const row = body.insertRow();
    const heading = node("th");
    heading.scope = "row";
    heading.append(first);
    row.append(heading);
    for (const value of values) row.insertCell().append(value);
  }

  function formatDaysBrief(days) {
    if (!Number.isFinite(days)) return "—";
    if (days >= 365) return days + " 天（约 " + (days / 365.25).toFixed(1) + " 年）";
    if (days >= 60) return days + " 天（约 " + (days / 30.44).toFixed(1) + " 月）";
    return days + " 天";
  }

  function createVerdictBlock(annualized, state, v32, focusDefs, onSelectFocus) {
    const strategyLabel = focusDefs[0].label;
    const wrap = node("div", undefined, "v3-stage-body");
    const kpis = node("dl", undefined, "v3-kpis");
    const simpleDigest = node("div", undefined, "v3-simple-digest v3-simple-only");
    const tableHost = node("div");
    const instPanel = node("section", undefined, "v3-inst-panel v3-pro-only");
    const note = node("p", "", "v3-note");
    let lastBrief = "";

    function renderKpis(source, shortWindow, metrics, focusMeta) {
      const fk = focusMeta?.key || "v2";
      const fname = focusMeta?.label || strategyLabel;
      const cur = source[fk] || source.v2;
      const cmpKey = fk === "base" ? "v2" : "base";
      const cmpName = fk === "base" ? strategyLabel : "纯底仓 0%";
      const cmp = source[cmpKey];
      const retKey = shortWindow ? "区间累计收益" : "费后年化";
      const curRet = cur?.stopped ? null : (shortWindow ? cur?.total_return : (cur?.cagr ?? annualized(cur?.final_value)));
      const cmpRet = cmp?.stopped ? null : (shortWindow ? cmp?.total_return : (cmp?.cagr ?? annualized(cmp?.final_value)));
      const diff = Number.isFinite(curRet) && Number.isFinite(cmpRet) ? curRet - cmpRet : null;
      const items = [];

      const retCard = node("div");
      const retDt = node("dt");
      retDt.append(termLabel(retKey + " · " + fname, retKey));
      const retDd = node("dd", cur?.stopped ? ("强平终止 (" + (cur.stopped.date || "") + ")") : pct(curRet, shortWindow));
      if (diff !== null) {
        const badge = node("span", "差 " + pct(diff, true, " pp"), "v3-kpi-badge " + (diff >= 0 ? "is-good" : "is-bad"));
        retDd.append(badge);
      }
      retCard.append(retDt, retDd, node("small", cmpName + "：" + pct(cmpRet, shortWindow)));
      items.push(retCard);

      const ddCard = node("div");
      const ddDt = node("dt");
      ddDt.append(termLabel("最大回撤 · " + fname, "最大回撤"));
      const ddDd = node("dd", cur?.stopped ? "已触发强平" : pct(cur?.max_drawdown));
      ddCard.append(ddDt, ddDd, node("small", cmpName + "：" + pct(cmp?.max_drawdown)));
      items.push(ddCard);

      const colCard = node("div");
      const colDt = node("dt");
      colDt.append(termLabel("最低模拟担保", "最低模拟担保"));
      const minCol = cur?.min_collateral;
      if (fk === "base") {
        const colDd = node("dd", "无融资杠杆");
        colDd.append(node("span", "零强平风险", "v3-kpi-badge is-good"));
        colCard.append(colDt, colDd, node("small", "100% 自有资金纯持仓 QQQ"));
      } else {
        const colDd = node("dd", Number.isFinite(minCol) ? pct(minCol) : "无融资风险");
        if (cur?.stopped) {
          colDd.append(node("span", "已强平出局", "v3-kpi-badge is-bad"));
        } else if (Number.isFinite(minCol)) {
          const safe = minCol >= 240;
          colDd.append(node("span", safe ? "安全垫充足" : "曾触警戒线", "v3-kpi-badge " + (safe ? "is-good" : "is-warn")));
        }
        colCard.append(colDt, colDd, node("small", Number.isFinite(minCol) ? "140% 预警 · 130% 强平线" : "本区间以截窗回放展示"));
      }
      items.push(colCard);

      if (metrics) {
        const effCard = node("div", undefined, "v3-pro-only");
        const effDt = node("dt");
        effDt.append(termLabel("综合效率 · " + fname, "综合效率"));
        const sTxt = Number.isFinite(metrics.sortino) ? metrics.sortino.toFixed(2) : "—";
        const cTxt = Number.isFinite(metrics.calmar) ? metrics.calmar.toFixed(2) : "—";
        effCard.append(effDt, node("dd", sTxt + " / " + cTxt), node("small", "Sortino / Calmar · 越高越稳"));
        items.push(effCard);
      }
      kpis.replaceChildren(...items);
    }

    function renderSimpleDigest(source, shortWindow, metrics) {
      const v2 = source.v2, base = source.base, always = source.always55;
      const retLabel = shortWindow ? "区间累计收益" : "费后年化";
      const v2Ret = shortWindow ? v2?.total_return : (v2?.cagr ?? annualized(v2?.final_value));
      const baseRet = shortWindow ? base?.total_return : (base?.cagr ?? annualized(base?.final_value));
      const diff = Number.isFinite(v2Ret) && Number.isFinite(baseRet) ? v2Ret - baseRet : null;
      const line1 = node("div");
      line1.innerHTML = "<strong>① 收益表现：</strong>" + strategyLabel + " " + retLabel + " <strong>" + pct(v2Ret, shortWindow) +
        "</strong>，同期纯底仓 0% 为 <strong>" + pct(baseRet, shortWindow) + "</strong>" +
        (diff !== null ? "（超额 <strong>" + pct(diff, true, " pp") + "</strong>）。" : "。");
      const line2 = node("div");
      line2.innerHTML = "<strong>② 抗跌与熬水下：</strong>V3.2 账户回撤 <strong>" + pct(v2?.max_drawdown) + "</strong>（纯底仓 QQQ 裸跌 <strong>" + pct(base?.max_drawdown) + "</strong>）" +
        (metrics?.maxUnderwaterDays ? "，当前视角最长水下 <strong>" + formatDaysBrief(metrics.maxUnderwaterDays) + "</strong>" : "") +
        (Number.isFinite(v2?.min_collateral) ? "，V3.2 最低模拟担保 <strong>" + pct(v2.min_collateral) + "</strong>。" : "。");
      const line3 = node("div");
      line3.innerHTML = always?.stopped
        ? "<strong>③ 开关保护价值：</strong>无开关「一直融资 65%」在本区间于 <strong>" + always.stopped.date + "</strong> 触发严格强平出局，而 V3.2 通过周检关闭融资顺利穿越危机。"
        : "<strong>③ 开关对比：</strong>同期「一直融资 65%」" + retLabel + " <strong>" +
          pct(shortWindow ? always?.total_return : always?.cagr, shortWindow) + "</strong>、最大回撤 <strong>" +
          pct(always?.max_drawdown) + "</strong>；可在上方切换「主看策略」或下方点「回撤修复」查看详情。";
      simpleDigest.replaceChildren(line1, line2, line3);
    }

    function renderInstMetrics(metrics, rangeLabel, focusMeta) {
      if (!metrics) {
        instPanel.hidden = true;
        return;
      }
      instPanel.hidden = false;
      const fname = focusMeta?.label || strategyLabel;
      const head = node("div", undefined, "v3-inst-head");
      head.append(
        node("h3", "机构风险与效率体检 · " + fname + "（悬停 ? 可看直白解释）", "v3-inst-title"),
        node("span", rangeLabel, "v3-note"),
      );
      const grid = node("div", undefined, "v3-inst-grid");
      const cards = [
        ["Sortino 索提诺比率", "索提诺比率", Number.isFinite(metrics.sortino) ? metrics.sortino.toFixed(2) : "—",
          "纯底仓 " + (Number.isFinite(metrics.baseSortino) ? metrics.baseSortino.toFixed(2) : "—") + " · 只惩罚下行波动"],
        ["Calmar 卡玛比率", "卡玛比率", Number.isFinite(metrics.calmar) ? metrics.calmar.toFixed(2) : "—",
          "年化收益 ÷ |最大回撤| · 越高越稳"],
        ["Ulcer 溃疡指数", "溃疡指数", pct(metrics.ulcerIndex),
          "纯底仓 " + pct(metrics.baseUlcerIndex) + " · Martin " + (Number.isFinite(metrics.martinRatio) ? metrics.martinRatio.toFixed(2) : "—")],
        ["95% 日 VaR / CVaR", "95% 日 VaR / CVaR", pct(metrics.var95) + " / " + pct(metrics.cvar95),
          "最差 5% 交易日单日预期亏损"],
        ["上 / 下行捕获", "上 / 下行捕获", pct(metrics.upCapture) + " / " + pct(metrics.downCapture),
          "相对纯底仓 0%：涨时跟涨 · 跌时跟跌"],
        ["水下时间占比", "水下时间占比", pct(metrics.underwaterPct),
          "最长单次水下 " + formatDaysBrief(metrics.maxUnderwaterDays)],
      ];
      for (const [title, helpKey, val, sub] of cards) {
        const card = node("div", undefined, "v3-inst-card");
        const lbl = node("span", undefined, "v3-inst-label");
        lbl.append(termLabel(title, helpKey));
        card.append(lbl, node("strong", val, "v3-inst-val"), node("span", sub, "v3-inst-sub"));
        grid.append(card);
      }
      instPanel.replaceChildren(head, grid);
    }

    function update(source, shortWindow, metrics, rangeLabel, noteText, focusMeta) {
      note.textContent = noteText || "";
      note.hidden = !noteText;
      renderKpis(source, shortWindow, metrics, focusMeta);
      if (!v32) {
        simpleDigest.hidden = true;
        tableHost.hidden = true;
        instPanel.hidden = true;
        return;
      }
      simpleDigest.hidden = false;
      tableHost.hidden = false;
      renderSimpleDigest(source, shortWindow, metrics);
      renderInstMetrics(metrics, rangeLabel, focusMeta);
      const isSimple = state.mode === "simple";
      const retCol = shortWindow ? ["区间收益", "区间累计收益"] : ["费后年化", "费后年化"];
      const headers = isSimple
        ? ["策略", retCol, "最大回撤", "风控状态"]
        : ["策略", retCol, "夏普", "最大回撤", "最低模拟担保", "<240% 天数", "<230% 天数"];
      const {wrap: tbl, body} = table("同样本策略对照", headers);
      const activeKey = focusMeta?.key || "v2";
      for (const {key, label} of focusDefs) {
        const name = key === "base" ? "纯底仓 0%" : label;
        const row = source[key];
        if (!row) continue;
        const count = field => Number.isInteger(row[field]) && key !== "base" ? String(row[field]) : "—";
        const primary = row.stopped
          ? "强平终止" + (row.stopped.date ? " (" + row.stopped.date + ")" : "")
          : shortWindow
            ? pct(row.total_return, true)
            : pct(row.cagr ?? annualized(row.final_value));
        const rowName = key === "always55" ? termLabel(name, "一直融资 65%") : name;
        if (isSimple) {
          const status = key === "base" ? "无杠杆底仓"
            : row.stopped ? "已触发强平"
            : Number.isFinite(row.min_collateral) ? "最低担保 " + pct(row.min_collateral) : "正常运行";
          addRow(body, rowName, primary, pct(row.max_drawdown), status);
        } else {
          addRow(body, rowName, primary,
            Number.isFinite(row.sharpe) ? row.sharpe.toFixed(3) : "—",
            pct(row.max_drawdown), pct(row.min_collateral), count("below240_days"), count("below230_days"));
        }
        const tr = body.lastElementChild;
        if (tr) {
          tr.classList.add("is-clickable-row");
          tr.title = "点击将「" + name + "」设为主看策略视角";
          if (key === activeKey) {
            tr.classList.add("is-focus-row");
            const firstTh = tr.querySelector("th");
            if (firstTh) firstTh.append(node("span", "焦点", "v3-focus-pill"));
          }
          if (onSelectFocus) {
            tr.addEventListener("click", event => {
              if (event.target.closest(".v2-help-btn")) return;
              onSelectFocus(key);
            });
          }
        }
      }
      tableHost.replaceChildren(tbl);
      const cur = source[activeKey] || source.v2;
      const base = source.base;
      const retLabel = shortWindow ? "区间累计收益" : "费后年化";
      const curRet = cur?.stopped ? ("强平终止 (" + (cur.stopped.date || "") + ")")
        : pct(shortWindow ? cur?.total_return : (cur?.cagr ?? annualized(cur?.final_value)), shortWindow);
      const baseRet = pct(shortWindow ? base?.total_return : (base?.cagr ?? annualized(base?.final_value)), shortWindow);
      lastBrief = [
        "【纳指 V3.2 投研决策摘要 · " + (focusMeta?.label || "V3.2 双灯") + "】",
        "区间：" + rangeLabel,
        retLabel + "：" + curRet + "（同期纯底仓 QQQ：" + baseRet + "）",
        "最大回撤：" + pct(cur?.max_drawdown) + "（纯底仓：" + pct(base?.max_drawdown) + "）" +
          (Number.isFinite(cur?.min_collateral) ? " · 最低模拟担保：" + pct(cur.min_collateral) : ""),
        metrics ? ("机构体检：Sortino " + (Number.isFinite(metrics.sortino) ? metrics.sortino.toFixed(2) : "—") +
          " · Calmar " + (Number.isFinite(metrics.calmar) ? metrics.calmar.toFixed(2) : "—") +
          " · Ulcer " + pct(metrics.ulcerIndex) + " · 95% 日 VaR/CVaR " + pct(metrics.var95) + " / " + pct(metrics.cvar95)) : "",
      ].filter(Boolean).join("\n");
    }

    wrap.append(kpis, simpleDigest, tableHost, instPanel, note);
    return {wrap, update, getBriefText: () => lastBrief};
  }

  function renderYears(parent, years, jump, label) {
    parent.append(node("p", "每年从上年末收盘计算收益和年内回撤，首年从样本起点算。点年份可查看同一口径的净值和回撤。", "v3-note"));
    const {wrap, body} = table(label + " 分年结果", [
      "年份", label + " 收益", "一直持有", "收益差", label + " 回撤", "持有回撤", "开仓 / 结清",
    ]);
    const maxExcess = Math.max(1, ...years.map(row => Math.abs(row.excess || 0)));
    for (const [i, row] of [...years].reverse().entries()) {
      const year = button(row.year, () => jump(row.year, row.endDate));
      year.classList.add("v3-text-button");
      const period = node("div");
      period.append(year);
      if (i === 0) period.append(node("small", "截至 " + row.endDate.slice(5)));
      if (i === years.length - 1 && i !== 0) period.append(node("small", row.firstDate.slice(5) + " 起"));
      const excess = node("div", undefined, "v3-excess");
      const bar = node("span", undefined, "v3-year-bar");
      bar.setAttribute("aria-hidden", "true");
      const fill = node("i");
      if (row.excess) {
        fill.dataset.tone = row.excess > 0 ? "up" : "down";
        fill.style.width = 50 * Math.abs(row.excess) / maxExcess + "%";
      }
      bar.append(fill);
      excess.append(bar, node("strong", pct(row.excess, true, " pp")));
      addRow(body, period, pct(row.strategy, true), pct(row.base, true), excess,
        pct(row.strategyDrawdown), pct(row.baseDrawdown), row.opened + " / " + row.closed);
    }
    parent.append(wrap);
  }

  function dateWithLink(date, detail, jump) {
    const block = node("div");
    const link = button(date, () => jump(date.slice(0, 4), date));
    link.classList.add("v3-text-button");
    block.append(link);
    if (detail) block.append(node("small", detail));
    return block;
  }

  function renderPayoffAuditPanel(replay, daily, label, annualRate, twoTier) {
    const {rounds, decisions, comparisons} = replay;
    const p = computeRoundPayoffProfile(rounds, daily, {annualRate, decisions, comparisons, twoTier});
    if (!p.totalRounds) return null;
    const isLog = p.returnBasis === "log_rel";
    const unit = isLog ? "%" : " pp";
    const basis = isLog ? "对数复利超额" : "原算术差（旧数据）";
    const hasTime = Number.isFinite(p.annNetCagrAlpha);
    const annual = v => pct(v, true, "%/年");
    const days = v => Number.isFinite(v) ? v.toFixed(1) + "d" : "—";
    const panel = node("section", undefined, "v3-payoff-panel");
    const escAttr = s => String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
    const appendMentor = (parent, key, customTitle) => {
      if (typeof window !== "undefined" && typeof window.createMentorTipEl === "function") {
        const b = window.createMentorTipEl(key, customTitle);
        if (b) parent.append(b);
      }
    };

    // 1. Header with institutional badge + effective N
    const head = node("div", undefined, "v3-payoff-head");
    const hGroup = node("div", undefined, "v3-payoff-title-group");
    const prices = replay.price_basis === "dividend_adjusted" ? "分红复权" : replay.price_basis === "price_only" ? "纯价格" : "价格基础待核";
    const headline = `快照实算 · ${prices} (${daily.at(-1)?.date || replay.summary?.end_date || "日期待核"})`;
    hGroup.append(node("span", `${headline} · 收缩 κ=${p.shrinkKappa}`, "v3-payoff-eyebrow"));
    const hTitle = node("h3", undefined, "v3-payoff-title");
    hTitle.append(
      document.createTextNode(`${label} ${basis}与右尾分布（计入 ${p.totalRounds} 轮已结清${p.excludedCount ? ` · 另 ${p.excludedCount} 轮收益数据不完整，未计入` : ""}${p.openCount ? ` · 另 ${p.openCount} 轮持仓中` : ""}）`),
    );
    appendMentor(hTitle, "time_weighted_odds");
    hGroup.append(hTitle);
    const neffWrap = node("span", `已结清 ${p.totalRounds} 轮 · 相对纯底仓超额`, "v3-payoff-neff-pill");
    appendMentor(neffWrap, "neff_conf");
    head.append(hGroup, neffWrap);

    // 2. Four refined institutional KPI cards (each with its own 4-part mentor ?)
    const kpiGrid = node("div", undefined, "v3-payoff-kpis");
    const kpiDefs = [
      {
        tone: "ok",
        k: "实测赔率 Ω",
        mentorKey: "omega_ratio",
        v: p.omega !== null ? p.omega.toFixed(2) : "∞",
        badge: p.omega === null ? "无负超额" : p.omega >= 3 ? "右尾占优" : (p.omega > 1 ? "正期望" : "需警惕"),
        sub: "跑赢底仓的超额总和 ÷ 跑输幅度总和",
      },
      {
        tone: "accent",
        k: "单轮平均超额",
        mentorKey: "time_weighted_odds",
        v: pct(p.ev, true, unit),
        badge: `${p.winCount}胜 / ${p.lossCount}负 (${p.winRate.toFixed(1)}%)`,
        sub: `均盈 ${pct(p.avgWin, true, unit)} / 均亏 ${pct(p.avgLoss, true, unit)}`,
      },
      {
        tone: "neutral",
        k: "最差 10% 均值 CVaR10",
        mentorKey: "tail_ratio",
        v: pct(p.cvar10, true, unit),
        badge: `P80 ${pct(p.p80, true, unit)}`,
        sub: `偏低分位 P20（仍有 20% 更差）${pct(p.p20, true, unit)}`,
      },
      {
        tone: "gold",
        k: `Babe Ruth 右尾集中度（前 ${p.topN} 轮）`,
        mentorKey: "babe_ruth",
        v: p.topShareNetPct !== null ? `${p.topShareNetPct}% 净超额` : `${pct(p.topSum, true, unit)}`,
        badge: `占总盈利 ${p.topShareGrossPct !== null ? p.topShareGrossPct + "%" : "—"}`,
        sub: `前 ${p.topN} 轮累计${basis} ${pct(p.topSum, true, unit)}`,
      },
    ];
    for (const item of kpiDefs) {
      const card = node("div", undefined, `v3-payoff-kpi tone-${item.tone}`);
      const topRow = node("div", undefined, "v3-payoff-kpi-top");
      const lbl = node("span", item.k, "v3-payoff-kpi-lbl");
      appendMentor(lbl, item.mentorKey);
      topRow.append(lbl, node("em", item.badge, "v3-payoff-kpi-badge"));
      card.append(topRow, node("strong", item.v, "v3-payoff-kpi-val"), node("small", item.sub, "v3-payoff-kpi-sub"));
      kpiGrid.append(card);
    }

    // 3. Vector SVG: 71-Round Sorted Babe Ruth Waterfall Chart with 0-delay interactive bars
    const chartBox = node("div", undefined, "v3-waterfall-card");
    const chartHead = node("div", undefined, "v3-waterfall-head");
    const wfTitle = node("strong", `${p.totalRounds} 轮${basis} · 从低到高排列`);
    appendMentor(wfTitle, "babe_ruth");
    chartHead.append(
      wfTitle,
      node("span", `红柱 未跑赢 ｜ 绿柱 跑赢 ｜ 金柱 前 ${p.topN} 轮盈利 · 悬停或点击查看明细`, "v3-waterfall-legend"),
    );
    const roundsArr = p.sortedRounds || [];
    if (roundsArr.length) {
      const W = 940;
      const H = 162;
      const pad = {top: 24, right: 18, bottom: 24, left: 46};
      const plotW = W - pad.left - pad.right;
      const plotH = H - pad.top - pad.bottom;
      const maxPos = Math.max(15, ...roundsArr.map(r => r.excess));
      const minNeg = Math.min(-6, ...roundsArr.map(r => r.excess));
      const span = maxPos - minNeg;
      const yOf = v => pad.top + ((maxPos - v) / span) * plotH;
      const yZero = yOf(0);
      const yEv = yOf(p.ev);
      const step = plotW / roundsArr.length;
      const barW = Math.max(3, step * 0.72);
      const negCount = roundsArr.filter(r => r.excess <= 0).length;
      const topStartIdx = roundsArr.findIndex(r => r.isTopTail);

      const ticks = [maxPos > 35 ? 40 : 20, maxPos > 35 ? 20 : 10, 0];
      if (minNeg <= -7) ticks.push(-10);
      let gridSvg = "";
      for (const tv of ticks) {
        if (tv > maxPos || tv < minNeg) continue;
        const ty = yOf(tv).toFixed(1);
        gridSvg += `<line x1="${pad.left}" y1="${ty}" x2="${W - pad.right}" y2="${ty}" stroke="var(--line)" stroke-width="${tv === 0 ? 1.2 : 0.7}" stroke-dasharray="${tv === 0 ? "" : "3 3"}" opacity="${tv === 0 ? 0.9 : 0.55}" />`;
        gridSvg += `<text x="${pad.left - 6}" y="${(Number(ty) + 3.5).toFixed(1)}" text-anchor="end" fill="var(--muted)" font-size="10" font-family="var(--numbers)">${tv > 0 ? "+" : ""}${tv}${unit}</text>`;
      }

      const bgZones = `
        <rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${Math.max(0, yZero - pad.top).toFixed(1)}" fill="var(--ok, #16a34a)" opacity="0.035" />
        <rect x="${pad.left}" y="${yZero.toFixed(1)}" width="${plotW}" height="${Math.max(0, H - pad.bottom - yZero).toFixed(1)}" fill="var(--danger, #dc2626)" opacity="0.04" />
      `;

      let topBackdrop = "";
      if (topStartIdx >= 0) {
        const tx = pad.left + topStartIdx * step - 2;
        const tw = W - pad.right - tx + 2;
        topBackdrop = `
          <rect x="${tx.toFixed(1)}" y="${pad.top - 4}" width="${tw.toFixed(1)}" height="${(H - pad.bottom - pad.top + 8).toFixed(1)}" rx="6" fill="var(--warn, #d97706)" opacity="0.08" stroke="var(--warn, #d97706)" stroke-opacity="0.28" stroke-dasharray="3 2" />
          <text x="${(tx + tw / 2).toFixed(1)}" y="${pad.top - 9}" text-anchor="middle" fill="var(--warn, #f59e0b)" font-size="10.5" font-weight="700">前 ${p.topN} 轮右尾${p.topShareNetPct !== null ? " · " + p.topShareNetPct + "% 净超额" : ""}</text>
        `;
      }

      let lossAnnot = "";
      if (negCount > 0) {
        const lx = pad.left + (negCount * step) / 2;
        lossAnnot = `<text x="${lx.toFixed(1)}" y="${H - 6}" text-anchor="middle" fill="var(--danger, #ef4444)" font-size="10" font-weight="650">亏损试错区 · ${negCount} 轮（均亏 ${pct(p.avgLoss, true, unit)}）</text>`;
      }
      const winMidX = pad.left + (negCount + (roundsArr.length - negCount) / 2) * step;
      const winAnnot = `<text x="${winMidX.toFixed(1)}" y="${H - 6}" text-anchor="middle" fill="var(--ok, #22c55e)" font-size="10" font-weight="650">盈利扩张区 · ${roundsArr.length - negCount} 轮（均盈 ${pct(p.avgWin, true, unit)} · 最高 ${pct(roundsArr.at(-1).excess, true, unit)}）</text>`;

      let barsSvg = "";
      roundsArr.forEach((r, idx) => {
        const slotX = pad.left + idx * step;
        const bx = slotX + (step - barW) / 2;
        const yVal = yOf(r.excess);
        const by = Math.min(yVal, yZero);
        const bh = Math.max(2.2, Math.abs(yZero - yVal));
        const cls = r.excess <= 0 ? "is-loss" : (r.isTopTail ? "is-top" : "is-win");
        const roleBadge = r.isTopTail ? `前 ${p.topN} 轮右尾` : (r.excess > 0 ? "盈利扩张轮" : "亏损试错保费");
        const roleTone = r.isTopTail ? "warn" : (r.excess > 0 ? "ok" : "danger");
        const rankNum = roundsArr.length - idx;
        const bodyTxt = `相对净值倍增 S/B−1 ${pct(r.relExcess, true)} · 原算术差 ${pct(r.rawPp, true, " pp")}`;
        const noteTxt = `持仓 ${r.days !== null ? r.days + " 天" : "—"} · 信号日距年线 ${r.dev200 !== null ? (r.dev200 >= 0 ? "+" : "") + r.dev200.toFixed(1) + "%" : "—"}（排名 ${rankNum}/${roundsArr.length}）`;
        barsSvg += `<g class="wg-inspectable v3-wf-slot" tabindex="0" data-inspect-title="第 ${rankNum} 强轮次 · ${escAttr(r.start_date)} → ${escAttr(r.end_date || "—")}" data-inspect-badge="${escAttr(roleBadge)}" data-inspect-value="${basis} ${pct(r.excess, true, unit)}" data-inspect-tone="${roleTone}" data-inspect-body="${escAttr(bodyTxt)}" data-inspect-note="${escAttr(noteTxt)}"><rect x="${slotX.toFixed(1)}" y="${pad.top}" width="${step.toFixed(1)}" height="${plotH.toFixed(1)}" fill="transparent" /><rect class="v3-wf-bar ${cls}" x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="1.6" /></g>`;
      });

      const evLine = `
        <line x1="${pad.left}" y1="${yEv.toFixed(1)}" x2="${W - pad.right}" y2="${yEv.toFixed(1)}" stroke="var(--accent, #38bdf8)" stroke-width="1.2" stroke-dasharray="5 3" opacity="0.85" pointer-events="none" />
        <g class="wg-inspectable" tabindex="0" data-inspect-title="全期单轮平均超额期望 (EV)" data-inspect-badge="40 年策略基准线" data-inspect-value="${pct(p.ev, true, unit)} / 轮" data-inspect-tone="accent" data-inspect-body="全部 ${p.totalRounds} 轮（${p.winCount} 胜、${p.lossCount} 负）的平均${basis}。每轮权重相同。">
          <rect x="${pad.left + 6}" y="${(yEv - 14).toFixed(1)}" width="118" height="15" rx="4" fill="var(--card-solid)" fill-opacity="0.92" stroke="var(--accent, #38bdf8)" stroke-opacity="0.45" />
          <text x="${pad.left + 12}" y="${(yEv - 3.5).toFixed(1)}" fill="var(--accent, #38bdf8)" font-size="10" font-weight="700" font-family="var(--numbers)">全期单轮 EV ${pct(p.ev, true, unit)}</text>
        </g>
      `;

      const svgWrap = node("div", undefined, "v3-waterfall-svg-wrap");
      svgWrap.innerHTML = `<svg class="v3-waterfall-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${p.totalRounds} 轮${basis} Babe Ruth 右尾分布图">${bgZones}${gridSvg}${topBackdrop}${barsSvg}${evLine}${lossAnnot}${winAnnot}</svg>`;
      chartBox.append(chartHead, svgWrap);
    }

    // 4. Dual condition tables (left: post-hoc attribution, right: ex-ante Bayesian-shrunk prediction)
    const makeOmegaCell = b => {
      const wrap = node("div", undefined, "v3-omega-cell wg-inspectable");
      const val = b.shrunkOmega;
      const chip = node("strong", val !== null ? val.toFixed(2) : "—", "v3-omega-pill");
      if (val !== null) chip.dataset.tone = val >= 3 ? "up" : (val < 1.3 ? "down" : "mid");
      const rawTxt = b.omega !== null ? `原 ${b.omega.toFixed(2)}` : "原 全胜";
      wrap.dataset.inspectTitle = `${b.label} · 收缩 Omega Ω(0)`;
      wrap.dataset.inspectBadge = `贝叶斯权重 ${Math.round(b.shrinkWeight * 100)}%`;
      wrap.dataset.inspectValue = `收缩 Ω = ${val !== null ? val.toFixed(2) : "—"}（原始 ${b.omega !== null ? b.omega.toFixed(2) : "∞"}）`;
      wrap.dataset.inspectTone = val >= 3 ? "ok" : (val < 1.3 ? "danger" : "warn");
      wrap.dataset.inspectBody = `该象限原始 n=${b.n} 轮，按经验贝叶斯向全期 ${p.totalRounds} 轮基准（Ω ${p.omega?.toFixed(2) ?? "—"}）收缩后得到稳健 Ω = ${val !== null ? val.toFixed(2) : "—"}，防止小样本极小亏损把赔率吹爆。`;
      wrap.dataset.inspectNote = `原始简单赔率比 ${b.payoffRatio !== null ? b.payoffRatio.toFixed(2) + "x" : "全胜"}`;
      wrap.append(chip, node("small", rawTxt, "v3-shrink-raw"));
      return wrap;
    };

    const makeWrCell = b => {
      const wrap = node("div", undefined, "v3-wr-cell");
      wrap.append(node("span", `${b.shrunkWr.toFixed(1)}%`), node("small", `原 ${b.winRate.toFixed(0)}%`, "v3-shrink-raw"));
      return wrap;
    };

    const makeEvCell = (b, maxAbs) => {
      const cell = node("div", undefined, "v3-ev-cell wg-inspectable");
      const track = node("span", undefined, "v3-ev-bar");
      const fill = node("i");
      if (Number.isFinite(b.shrunkEv) && maxAbs > 0) {
        fill.dataset.tone = b.shrunkEv >= 0 ? "up" : "down";
        fill.style.width = Math.min(100, (Math.abs(b.shrunkEv) / maxAbs) * 100).toFixed(1) + "%";
      }
      if (Number.isFinite(b.ev) && maxAbs > 0) {
        const rawDot = node("b", undefined, "v3-ev-raw-dot");
        rawDot.style.left = Math.min(98, Math.max(2, (Math.abs(b.ev) / maxAbs) * 100)).toFixed(1) + "%";
        track.append(fill, rawDot);
      } else {
        track.append(fill);
      }
      const nums = node("div", undefined, "v3-ev-nums");
      const val = node("strong", pct(b.shrunkEv, true, unit));
      if (Number.isFinite(b.shrunkEv)) val.dataset.tone = b.shrunkEv >= 0 ? "up" : "down";
      nums.append(val, node("small", `原 ${pct(b.ev, true, unit)}`, "v3-shrink-raw"));
      cell.dataset.inspectTitle = `${b.label} · 贝叶斯收缩 EV`;
      cell.dataset.inspectBadge = `事前条件预测 · n=${b.n}`;
      cell.dataset.inspectValue = `收缩 ${pct(b.shrunkEv, true, unit)}（原 ${pct(b.ev, true, unit)}）`;
      cell.dataset.inspectTone = b.shrunkEv >= 0 ? "ok" : "danger";
      cell.dataset.inspectBody = `彩色进度条长度代表去噪后的稳健期望，灰点标出原始未收缩位置；样本越少，系统越把它向全期基准（${pct(p.ev, true, unit)}）拉近。`;
      cell.append(track, nums);
      return cell;
    };

    const makeRawOmegaCell = b => {
      const wrap = node("div", undefined, "v3-omega-cell");
      const val = b.omega;
      const chip = node("strong", val !== null ? val.toFixed(2) : "全胜", "v3-omega-pill");
      chip.dataset.tone = val === null || val >= 3 ? "up" : (val < 1.0 ? "down" : "mid");
      wrap.append(chip, node("small", b.payoffRatio !== null ? `赔率 ${b.payoffRatio.toFixed(2)}x` : "0 亏损", "v3-shrink-raw"));
      return wrap;
    };

    const makeRawEvCell = (b, maxAbs) => {
      const cell = node("div", undefined, "v3-ev-cell");
      const track = node("span", undefined, "v3-ev-bar");
      const fill = node("i");
      if (Number.isFinite(b.ev) && maxAbs > 0) {
        fill.dataset.tone = b.ev >= 0 ? "up" : "down";
        fill.style.width = Math.min(100, (Math.abs(b.ev) / maxAbs) * 100).toFixed(1) + "%";
      }
      track.append(fill);
      const nums = node("div", undefined, "v3-ev-nums");
      const val = node("strong", pct(b.ev, true, unit));
      if (Number.isFinite(b.ev)) val.dataset.tone = b.ev >= 0 ? "up" : "down";
      nums.append(val, node("small", `中位 ${pct(b.median, true, unit)}`, "v3-shrink-raw"));
      cell.append(track, nums);
      return cell;
    };

    const makeTimeCell = b => {
      const cell = node("div", undefined, "v3-time-cell");
      const alpha = node("strong", annual(b.annNetCagrAlpha));
      if (Number.isFinite(b.annNetCagrAlpha)) alpha.dataset.tone = b.annNetCagrAlpha >= 0 ? "up" : "down";
      cell.append(node("small", days(b.avgDays)), alpha);
      cell.title = `仅持仓期对数年化 ${annual(b.annNetLogAlpha)} · 复利年化 ${annual(b.annNetCagrAlpha)}`;
      return cell;
    };

    const tablesWrap = node("div", undefined, "v3-payoff-tables");
    if (p.bucketsDuration.length) {
      const maxDurEv = Math.max(1, ...p.bucketsDuration.map(b => Math.abs(b.ev || 0)));
      const {wrap: durTbl, body: durBody} = table("按持仓时长事后归因（验证短轮保费 vs 长牛右尾）", ["持仓时长", "n", "胜率", "实测 Ω", "实测 EV", "均持仓 / 年化"]);
      for (const b of p.bucketsDuration) {
        addRow(durBody, b.label, String(b.n), `${b.winRate.toFixed(1)}%`, makeRawOmegaCell(b), makeRawEvCell(b, maxDurEv), makeTimeCell(b));
      }
      const box = node("div", undefined, "v3-payoff-tbox");
      const cap1 = node("h4", "① 按持仓时长 · 仅持仓期折算年化", "v3-payoff-tcap");
      appendMentor(cap1, "post_vs_pre");
      box.append(cap1, durTbl);
      tablesWrap.append(box);
    }
    if (p.bucketsEntryDev.length) {
      const maxDevEv = Math.max(1, ...p.bucketsEntryDev.map(b => Math.max(Math.abs(b.shrunkEv || 0), Math.abs(b.ev || 0))));
      const {wrap: devTbl, body: devBody} = table("开仓条件分组与收缩估计", ["开仓位置", "n", "收缩胜率", "收缩 Ω", "收缩 EV", "均持仓 / 年化"]);
      for (const b of p.bucketsEntryDev) {
        addRow(devBody, b.label, String(b.n), makeWrCell(b), makeOmegaCell(b), makeEvCell(b, maxDevEv), makeTimeCell(b));
      }
      const box = node("div", undefined, "v3-payoff-tbox");
      const cap2 = node("h4", "② 按开仓条件 · 收缩估计与持仓期年化", "v3-payoff-tcap");
      appendMentor(cap2, "bayes_ev");
      box.append(cap2, devTbl);
      if (p.byEntry) box.append(node("small", "按主开关真实开仓记录分组。选项 A 只是趋势开仓里“高出年线 ≥ +12% 且离近两年高点跌幅不到 3%”的高位子集，不重复计数；关于高位改开半档的历史检验目前尚无定论，仅作防追高参考。"));
      tablesWrap.append(box);
    }

    panel.append(head);
    const sw = p.switchEfficiency;
    if (hasTime && Number.isFinite(sw?.fullCalendarRelCagrPct)) {
      const years = node("div", undefined, "v3-payoff-annual");
      const column = (title, rate, detail) => {
        const item = node("div");
        item.append(node("b", title), node("strong", annual(rate)), node("small", detail));
        years.append(item);
      };
      column("全期日历相对年化", sw.fullCalendarRelCagrPct,
        `含 ${(100 - sw.leveredCalendarTimePct).toFixed(1)}% 未融资时间。${sw.calendarYears} 个完整自然年中有 ${sw.yearsBehind} 年跑输底仓。`);
      column("仅开融资持仓期折算年化", p.annNetCagrAlpha,
        `只按已结清轮次的持仓天数折算。全期有 ${sw.leveredCalendarTimePct}% 的自然日借钱持仓。`);
      panel.append(years);
    }
    panel.append(kpiGrid, chartBox);
    if (sw) {
      const block = node("section", undefined, "v3-payoff-tbox v3-switch-efficiency");
      block.append(node("p", getEvCore().describeStop(sw.alwaysStopped), "v3-credit-stop"));
      const heading = node("h4", "开融资（ON）与关融资（OFF）· 年化效率对照", "v3-payoff-tcap");
      appendMentor(heading, "time_weighted_odds");
      const {wrap, body} = table("双态年化效率", ["状态", "交易日占比", "均段时长", "QQQ 年化 / 波动", "对照年化 / 波动", "年化差值"]);
      const figure = (cagr, vol) => `${pct(cagr, true)} / ${pct(vol)}`;
      addRow(body, "ON · 开融资", pct(sw.onTimePct), days(sw.onAvgSegDays), figure(sw.onBaseCagr, sw.onBaseVol),
        "V3.2 " + figure(sw.onStratCagr, sw.onStratVol), "净增厚 " + pct(sw.onAddCagrPp, true, " pp/年"));
      addRow(body, "OFF · 关融资", pct(sw.offTimePct), days(sw.offAvgSegDays), figure(sw.offBaseCagr, sw.offBaseVol),
        "每日重置 1.65 倍 " + figure(sw.offStay65Cagr, sw.offStay65Vol), "简化恒定杠杆理论差（不含追保强平） " + pct(sw.offTheoryDiffPp, true, " pp/年"));
      const note = `开仓和结清当天都算在 ON 里。关融资（OFF）栏是按“每天强行维持 65% 借款、不考虑强平”做的理论估算（换不同假设算出来差距约 2.4 至 9.0 个百分点），不是每年稳稳能省下的钱；真实世界里一直融资早在 2001 年就已强平出局。年息按 ${pct((Number.isFinite(annualRate) ? annualRate : 0.028) * 100)} 计算。`;
      block.append(heading, wrap, node("small", note));
      panel.append(block);
    }

    const high = p.bucketsEntryDev.find(b => b.tone === "warn");
    const cioTake = node("p", undefined, "v3-payoff-cio");
    const summary = [`已结清 ${p.totalRounds} 轮，${p.winCount} 轮跑赢纯底仓。`];
    if (hasTime) summary.push(`盈利轮占持仓时间的 ${p.winTimePct}%，持仓期对数年化超额 ${annual(p.annNetLogAlpha)}，折复利 ${annual(p.annNetCagrAlpha)}。`);
    if (p.topShareNetPct !== null) summary.push(`前 ${p.topN} 轮贡献净超额的 ${p.topShareNetPct}%。`);
    if (high && isLog) {
      summary.push(`${p.byEntry ? "选项 A 子集" : "偏离年线 ≥+12%"}共 ${high.n} 轮，原始对数 EV ${pct(high.ev, true)}，Ω ${high.omega?.toFixed(2) ?? "∞"}，对数年化 ${annual(high.annNetLogAlpha)}，折复利 ${annual(high.annNetCagrAlpha)}。`);
      if (high.ev < 0 && high.shrunkEv > 0) summary.push("收缩后 EV 为正，实际新开样本的平均对数超额仍为负。");
    }
    cioTake.append(node("strong", "参谋心法解读　"), document.createTextNode(summary.join("")));
    panel.append(tablesWrap, cioTake);
    return panel;
  }

  function renderFunding(parent, replay, trades, state, jump, sizing, daily, annualRate) {
    const {label, v32, twoTier} = sizing;
    const payoffPanel = renderPayoffAuditPanel(replay, daily, label, annualRate, twoTier);
    if (payoffPanel) parent.append(payoffPanel);
    parent.append(node("h3", "每轮开仓到结清", "v3-subhead"));
    const rounds = replay.rounds;
    if (rounds?.length) {
      const {wrap, body} = table(label + " 融资轮次", ["开仓日", "结清 / 截止", label + " 账户", "一直持有", "收益差", "单轮融资净收益"]);
      for (const round of [...rounds].reverse()) {
        const opened = dateWithLink(round.start_date, "周检 " + round.open_signal_date, jump);
        let detail;
        if (round.status === "closed") detail = "周检 " + round.close_signal_date;
        else if (round.status === "stopped") detail = (sessions[round.end_session] || "") + "模拟终止";
        else {
          const stage = round.stage ?? daily.findLast(day => day.date === round.end_date)?.financingStage;
          detail = "持仓中 · 收盘 " + parseFinancingStage(stage).label;
        }
        const ended = dateWithLink(round.end_date, detail, jump);
        addRow(body, opened, ended, pct(round.strategy_return, true), pct(round.base_return, true),
          pct(round.excess_vs_base, true, " pp"), pct(round.net_return_pct, true));
      }
      parent.append(node("p", "同轮以开仓前净值起算，结清轮以偿还本息和费用后的开盘净值为终点。单轮融资净收益以累计实借本金为分母，结清后列示。", "v3-note"), wrap);
    } else {
      parent.append(node("p", rounds ? "这个样本暂无融资轮次。" : "当前快照暂无逐轮明细。", "v3-note"));
    }

    const title = node("h3", v32 ? "逐笔开仓与结清" : "逐笔开关与调档", "v3-subhead");
    const results = node("div");
    const picks = [["all", "全部交易"], ...Object.entries(moves).filter(([action]) =>
      !v32 || action === "open" || action === "close")];
    if (!picks.some(([action]) => action === state.event)) state.event = "all";
    const filter = picker("操作", picks, state.event, value => {
      state.event = value;
      state.eventLimit = 12;
      draw();
    });
    parent.append(title, filter, node("p", "区间收益从本次操作前的开盘计至下一次周检执行前的开盘，最近一笔可截至最新收盘。", "v3-note"), results);
    function draw() {
      const rows = trades.filter(row => state.event === "all" || row.v2_action === state.event).reverse();
      const {wrap, body} = table(label + " 交易", ["执行开盘", "操作", "前后档位", "评估截至", label + " 账户", "一直持有", "收益差"]);
      for (const trade of rows.slice(0, state.eventLimit)) {
        const action = trade.v2_action === "trim" && trade.v2_trim_target_reached === false
          ? "止盈降档（目标未达）" : moves[trade.v2_action];
        const operation = node("div");
        const tag = node("span", action, "v3-action-tag");
        tag.dataset.action = trade.v2_action;
        operation.append(tag);
        if (trade.v2_entry_reason) operation.append(node("small", trade.v2_entry_reason));
        const date = dateWithLink(trade.execution_date, "周检 " + trade.signal_date, jump);
        const stageChange = parseFinancingStage(trade.v2_stage_before).shortLabel + " → " +
          parseFinancingStage(trade.v2_stage_after).shortLabel;
        const end = node("span", trade.end_date);
        end.append(node("small", trade.complete ? "开盘" : "收盘 · 进行中"));
        addRow(body, date, operation, stageChange, end, pct(trade.v2_return, true),
          pct(trade.base_return, true), pct(trade.excess_vs_base, true, " pp"));
      }
      results.replaceChildren(rows.length ? wrap : node("p", "这个样本暂无所选操作。", "v3-note"));
      if (rows.length > state.eventLimit) results.append(button("显示更多（共 " + rows.length + " 笔）", () => {
        state.eventLimit += 12;
        draw();
      }));
    }
    draw();
  }

  function savedMode() {
    try {
      return window.localStorage?.getItem("wealthGuideV3ViewMode") === "simple" ? "simple" : "pro";
    } catch {
      return "pro";
    }
  }

  function stateFor(host) {
    if (!states.has(host)) states.set(host, {deepTab: "timeline", globalRange: "all", focus: "v2", event: "all", eventLimit: 12, timeline: "all", sample: "long", mode: savedMode()});
    return states.get(host);
  }

  function renderTimeline(daily, trades, replay, basis, scope, state, showFunding, label) {
    const section = node("section", undefined, "v3-financing-timeline");
    section.id = "v3-financing-timeline";
    const dates = node("p", "", "v3-note");
    const choices = [
      ["all", "全部", daily[0].date, daily.at(-1).date],
      ["1987", "1987", "1987-01-01", "1987-12-31"],
      ["2000", "2000–03", "2000-01-01", "2003-12-31"],
      ["2007", "2007–09", "2007-01-01", "2009-12-31"],
      ["early", "2010–12", "2010-01-01", "2012-12-31"],
      ["2018", "2018", "2018-01-01", "2018-12-31"],
      ["2020", "2020", "2020-01-01", "2020-12-31"],
      ["2022", "2022–23", "2022-01-01", "2023-12-31"],
      ["recent", "2025 年至今", "2025-01-01", daily.at(-1).date],
    ].filter(([, , start, end]) => daily.some(day => day.date >= start && day.date <= end));
    const filters = node("div", undefined, "v3-timeline-ranges");
    filters.setAttribute("role", "group");
    filters.setAttribute("aria-label", "融资时间轴区间");
    const chart = node("div", undefined, "v3-timeline-plot");
    const key = node("div", undefined, "v3-timeline-key");
    const reading = node("div", undefined, "v3-timeline-reading");
    const selected = node("strong");
    const detail = node("span");
    const previous = button("上一笔", () => chartView.selectDate(before.execution_date));
    const next = button("下一笔", () => chartView.selectDate(after.execution_date));
    const roundsLink = button("查看逐轮结果", showFunding);
    const activeTrades = new Map(trades.map(row => [row.execution_date, row]));
    let chartView, before, after;
    reading.append(selected, previous, next, roundsLink, detail);
    section.append(
      node("h2", label + " 融资开关时间轴"),
    );
    if (scope) section.append(scope);
    if (replay.qqq_from) section.append(node("p", "竖虚线标出 " + replay.qqq_from +
      " QQQ 上市。此前按纳指 100 价格指数模拟，使用指数开盘与低点，早期段不计股息。", "v3-note"));
    if (replay.source_start) section.append(node("p", "QQQ 日线从 " + replay.source_start +
      " 开始。回测从积累足够收盘数据计算周检指标后起算。", "v3-note"));
    section.append(filters, dates, chart, key, reading);
    const buttons = new Map(choices.map(range => [range[0], button(range[1], () => {
      state.timelineDate = null;
      draw(range);
    })]));
    filters.append(...buttons.values());

    function draw([range, , from, to]) {
      state.timeline = range;
      chartView?.disconnect();
      const interval = range === "all" ? null : intervalReplay(daily, from, to);
      const rows = interval?.rows || daily;
      key.replaceChildren(node("b", "底部色带 · 收盘融资档位"));
      for (const [tone, title] of [["active", "蓝色底纹 · 有融资"], ...window.financingKeys(label, rows)]) {
        const item = node("span", title);
        item.dataset.tone = tone;
        key.append(item);
      }
      const start = interval?.firstDate || rows[0].date, end = rows.at(-1).date;
      const visibleTrades = trades.filter(row => start <= row.execution_date && row.execution_date <= end);
      const market = marketLabel(replay.qqq_from, rows[0].date, end);
      dates.textContent = start + " 至 " + end + " 美股收盘 · " + market +
        (market === "纳指 100 指数代理" ? " · 价格指数" : " " + basis) +
        (interval ? " · " + interval.baseline + " 收盘净值为 100" : "");
      for (const [id, control] of buttons) control.setAttribute("aria-pressed", String(id === range));
      chartView = window.drawV3FinancingTimeline(chart, rows, state.timelineDate, replay.qqq_from, day => {
        state.timelineDate = day.date;
        const trade = day.isBaseline ? null : activeTrades.get(day.date);
        before = visibleTrades.findLast(row => row.execution_date < day.date);
        after = visibleTrades.find(row => row.execution_date > day.date);
        previous.disabled = !before;
        next.disabled = !after;
        selected.textContent = day.date + (day.isBaseline ? " 期初基准 · " : " 收盘 · ") + parseFinancingStage(day.financingStage).label +
          (replay.qqq_from && day.date < replay.qqq_from ? " · 指数代理" : "");
        const round = replay.rounds?.findLast(row => row.start_date <= day.date && row.end_date >= day.date);
        const execution = trade ? "当日开盘" + moves[trade.v2_action] + " · 周检 " + trade.signal_date +
          (trade.v2_entry_reason ? " · " + trade.v2_entry_reason : "") : "";
        const result = round?.status === "closed"
          ? "对应已结清轮次 " + round.start_date + " 至 " + round.end_date + " · " + label + " " + pct(round.strategy_return, true) +
            " · 持有 " + pct(round.base_return, true) + " · 差 " + pct(round.excess_vs_base, true, " pp")
          : "";
        detail.textContent = [execution, result].filter(Boolean).join("。");
      }, label);
    }
    state.disposeTimeline = () => chartView?.disconnect();
    // Mount before measuring the SVG.
    return {section, start: () => draw(choices.find(([range]) => range === state.timeline) || choices[0])};
  }

  function mount(host, margin, state, switchSample) {
    const qqq = margin.full_replay || margin.replay;
    const replay = state.sample === "long" ? margin.extended_replay || qqq : qqq;
    const {daily, years, trades} = analyzeReplay(replay);
    const sizing = backtestLabels(margin, daily);
    const {v32, label, strategyLabel} = sizing;
    const first = daily[0], last = daily.at(-1);
    const yearsElapsed = (Date.parse(last.date) - Date.parse(first.date)) / (365.25 * dayMs);
    const annualized = value => yearsElapsed > 0 && Number.isFinite(value)
      ? 100 * ((value / margin.starting_nav) ** (1 / yearsElapsed) - 1) : null;
    const summary = replay.summary || margin.horizons[replay.horizon];
    const basis = (replay.price_basis || margin.price_basis) === "dividend_adjusted" ? "分红复权" : "纯价格";
    const alwaysTerms = v32 ? {annualRate: margin.annual_rate, tradeCost: margin.trade_cost} : null;

    /* 0. Header: Title + Mode Switch + Freshness */
    const heading = node("header", undefined, "v3-backtest-heading");
    const identity = node("div");
    const period = node("p", "", "v3-note v3-summary-period");
    identity.append(node("h2", sizing.heading), period);
    state.freshness = node("p", "", "v3-freshness");
    const headingRight = node("div", undefined, "v3-heading-right");
    const modeSwitch = node("div", undefined, "v3-mode-switch");
    modeSwitch.setAttribute("role", "group");
    modeSwitch.setAttribute("aria-label", "展示模式切换");
    const simpleBtn = node("button", "简单版", "v3-mode-btn");
    simpleBtn.type = "button";
    const proBtn = node("button", "专业版", "v3-mode-btn");
    proBtn.type = "button";
    modeSwitch.append(simpleBtn, proBtn);
    headingRight.append(modeSwitch, state.freshness);
    heading.append(identity, headingRight);

    /* Unified Global Scope Bar: Single Source of Truth for Stage 1 & Stage 2 */
    const globalBar = node("div", undefined, "v3-global-bar");
    const pillGroup = node("div", undefined, "v3-range-pills");
    pillGroup.setAttribute("role", "group");
    pillGroup.setAttribute("aria-label", "全局回测时间区间");
    const presets = [["all", "全样本"]];
    for (const [key, title] of [["3m", "近 3 月"], ["1y", "近 1 年"], ["3y", "近 3 年"], ["5y", "近 5 年"], ["10y", "近 10 年"]]) {
      if (margin.horizons?.[key]?.v2) presets.push([key, title]);
    }
    const crisisPresets = [
      ["2022-23", "2022–23 加息", "2022-01-01", "2023-12-31"],
      ["2020", "2020 疫情", "2020-01-01", "2020-12-31"],
      ["2007-09", "2007–09 次贷", "2007-01-01", "2009-12-31"],
      ["2000-03", "2000–03 泡沫", "2000-01-01", "2003-12-31"],
    ].filter(([, , s, e]) => daily.some(d => d.date >= s && d.date <= e));
    for (const [key, title, s, e] of crisisPresets) presets.push([key, title, s, e]);
    presets.push(["custom", "自选日期"]);
    if (!presets.some(([k]) => k === state.globalRange)) state.globalRange = "all";

    const pillButtons = new Map();
    for (const [key, title] of presets) {
      const btn = node("button", title, "v3-range-pill");
      btn.type = "button";
      btn.addEventListener("click", () => {
        state.globalRange = key;
        state.date = null;
        applyGlobalRange();
      });
      pillButtons.set(key, btn);
      pillGroup.append(btn);
    }
    const focusDefs = [
      {key: "v2", curve: "strategy", navField: "strategyNav", label: strategyLabel},
      {key: "base", curve: "base", navField: "baseNav", label: "纯底仓 0% (QQQ)"},
      ...(v32 ? [
        {key: "always55", curve: "always55", navField: "always55Nav", label: "一直融资 65%"},
        {key: "v31", curve: "v31", navField: "v31Nav", label: "旧 V3.1"},
      ] : []),
    ];
    if (!focusDefs.some(item => item.key === state.focus)) state.focus = "v2";
    const focusPicker = picker("主看策略", focusDefs.map(item => [item.key, item.label]), state.focus, value => {
      state.focus = value;
      applyGlobalRange();
    });
    focusPicker.classList.add("v3-focus-picker");
    const scope = margin.extended_replay ? picker("样本", [
      ["long", "最长历史 · 指数代理接 QQQ"], ["qqq", "仅 QQQ"],
    ], state.sample, switchSample) : null;
    scope?.classList.add("v3-sample-picker", "v3-pro-only");
    const globalRight = node("div", undefined, "v3-global-right");
    globalRight.append(focusPicker);
    if (scope) globalRight.append(scope);
    const customDrawer = node("div", undefined, "v3-custom-drawer");
    customDrawer.hidden = true;
    globalBar.append(pillGroup, globalRight, customDrawer);

    /* Stage 01: Core Verdict & Strategy Comparison */
    const stage1Badge = node("span", "", "v3-note");
    const copyBriefBtn = node("button", "复制决策摘要", "v3-copy-brief-btn");
    copyBriefBtn.type = "button";
    const stage1Right = node("div", undefined, "v3-stage-right");
    stage1Right.append(stage1Badge, copyBriefBtn);
    const stage1 = makeStage("01", "核心结论与策略对照", stage1Right, "is-first");
    const verdict = createVerdictBlock(annualized, state, v32, focusDefs, focusKey => {
      state.focus = focusKey;
      const sel = focusPicker.querySelector("select");
      if (sel) sel.value = focusKey;
      applyGlobalRange();
    });
    copyBriefBtn.addEventListener("click", () => {
      const text = verdict.getBriefText?.();
      if (!text) return;
      navigator.clipboard?.writeText(text).then(() => {
        copyBriefBtn.textContent = "已复制 ✓";
        setTimeout(() => { copyBriefBtn.textContent = "复制决策摘要"; }, 1600);
      }).catch(() => {});
    });
    stage1.append(verdict.wrap);

    /* Stage 02: Main Interactive Equity + Drawdown & Attribution */
    const stage2Tip = node("span", "点右上角「融资开关区间」或「回撤修复」可叠加直观色带", "v3-note");
    const stage2 = makeStage("02", "净值走势、开关区间与回撤修复", stage2Tip);
    const curveNote = node("p", "", "v3-note v3-range-note");
    const curvesHost = node("div");
    stage2.append(curveNote, curvesHost);

    /* Stage 03: Financing Switch Timeline, Monte Carlo & Deep-Dive Tabs (Always Visible in Both Simple & Pro Modes) */
    const stage3 = makeStage("03", "融资开关时间轴、蒙特卡洛与深度拆解", node("span", "蓝色底纹＝开启融资区间 · 支持 10,000 条全状态机路径推演", "v3-note"));
    stage3.id = "v3-stage3";
    const deepTabs = node("div", undefined, "v3-overview-tabs");
    deepTabs.setAttribute("role", "group");
    deepTabs.setAttribute("aria-label", label + " 深度拆解视图");
    const deepDefs = [
      ["timeline", "融资开关时间轴"],
      ["montecarlo", "蒙特卡洛推演"],
      ["funding", "胜率赔率与逐轮明细"],
      ["years", "分年结果"],
      ["rates", "利率压力测试"],
    ];
    const deepBody = node("div", undefined, "v3-backtest-body");
    const deepButtons = new Map(deepDefs.map(([key, title]) => [key, button(title, () => showDeepTab(key))]));
    deepTabs.append(...deepButtons.values());
    stage3.append(deepTabs, deepBody);

    function yearRange(year) {
      const from = year + "-01-01", to = year + "-12-31";
      return {from: from < first.date ? first.date : from, to: to > last.date ? last.date : to};
    }

    function resolveRange() {
      const key = state.globalRange;
      const focusMeta = focusDefs.find(item => item.key === state.focus) || focusDefs[0];
      if (key === "all") {
        const source = {};
        for (const {key: k} of focusDefs) source[k] = summary?.[k] || replay.comparisons?.[k]?.summary;
        return {
          interval: null, source, shortWindow: false, focusMeta,
          metrics: institutionalMetrics(daily, focusMeta.navField),
          rangeLabel: "全样本 " + first.date + " 至 " + last.date,
          noteText: "全样本 " + first.date + " 至 " + last.date + " · " + pct(margin.annual_rate * 100) + " 基准账本（含盘中担保）。",
          curveNoteText: "",
        };
      }
      const horizon = margin.horizons?.[key];
      if (horizon) {
        const elapsed = Math.round((Date.parse(horizon.end_date) - Date.parse(horizon.start_date)) / dayMs);
        const sub = intervalReplay(daily, horizon.start_date, horizon.end_date, alwaysTerms);
        return {
          interval: sub, source: horizon, shortWindow: elapsed < 365, focusMeta,
          metrics: sub ? institutionalMetrics(sub.rows, focusMeta.navField) : null,
          rangeLabel: horizon.start_date + " 至 " + horizon.end_date,
          noteText: horizon.start_date + " 至 " + horizon.end_date + " · 各策略从 100 无融资底仓独立起算（含盘中担保）。",
          curveNoteText: sub ? "区间截窗以 " + sub.baseline + " 收盘为期初净值 100；「一直融资 65%」按本区间期初 65% 独立起算" +
            (sub.always55Stopped ? "（于 " + sub.always55Stopped + " 强平终止）。" : "。") : "",
        };
      }
      const crisis = crisisPresets.find(([k]) => k === key);
      let from, to;
      if (crisis) {
        from = crisis[2];
        to = crisis[3];
      } else {
        if (!state.custom) state.custom = yearRange(last.date.slice(0, 4));
        from = state.custom.from < first.date ? first.date : state.custom.from;
        to = state.custom.to > last.date ? last.date : state.custom.to;
        state.custom = {from, to};
      }
      let compared = intervalComparison(daily, from, to, alwaysTerms);
      let interval = intervalReplay(daily, from, to, alwaysTerms);
      if (!compared || !interval) {
        const fb = yearRange(last.date.slice(0, 4));
        state.custom = fb;
        compared = intervalComparison(daily, fb.from, fb.to, alwaysTerms);
        interval = intervalReplay(daily, fb.from, fb.to, alwaysTerms);
      }
      return {
        interval, source: compared.rows, shortWindow: compared.shortWindow, focusMeta,
        metrics: institutionalMetrics(interval.rows, focusMeta.navField),
        rangeLabel: compared.startDate + " 至 " + compared.endDate,
        noteText: compared.startDate + " 收盘至 " + compared.endDate +
          " · V3.2 与旧 V3.1 沿用连续截窗，「一直融资 65%」按本区间期初 65% 独立起算（收盘模拟担保）。",
        curveNoteText: "连续截窗以 " + interval.baseline + " 收盘为期初净值 100，从区间前高计算回撤；" + label +
          " 继承此前仓位和负债" + (v32 ? "，「一直融资 65%」按本区间期初 65% 独立起算（严格强平" +
            (interval.always55Stopped ? "，于 " + interval.always55Stopped + " 终止" : "") + "）。" : "。"),
      };
    }

    function renderCustomForm() {
      if (state.globalRange !== "custom") {
        customDrawer.hidden = true;
        customDrawer.replaceChildren();
        return;
      }
      customDrawer.hidden = false;
      if (!state.custom) state.custom = yearRange(last.date.slice(0, 4));
      const form = node("form", undefined, "v3-date-form");
      const makeDate = (title, value) => {
        const wrapLabel = node("label", title, "v3-picker");
        const field = node("input");
        field.type = "date";
        field.required = true;
        field.min = first.date;
        field.max = last.date;
        field.value = value;
        wrapLabel.append(field);
        form.append(wrapLabel);
        return field;
      };
      const fromInput = makeDate("起始日期", state.custom.from);
      const toInput = makeDate("结束日期", state.custom.to);
      const apply = node("button", "应用区间", "v3-button");
      apply.type = "submit";
      const error = node("p", "", "v3-range-error");
      error.setAttribute("role", "status");
      form.append(apply, error);
      form.addEventListener("submit", event => {
        event.preventDefault();
        const testInt = intervalReplay(daily, fromInput.value, toInput.value, alwaysTerms);
        if (!testInt) {
          error.textContent = fromInput.value > toInput.value ? "起始日期应早于或等于结束日期。" : "所选日期内没有美股收盘数据。";
          return;
        }
        error.textContent = "";
        state.custom = {from: fromInput.value, to: toInput.value};
        state.date = null;
        applyGlobalRange();
      });
      customDrawer.replaceChildren(form);
    }

    function applyGlobalRange() {
      for (const [k, btn] of pillButtons) btn.setAttribute("aria-pressed", String(k === state.globalRange));
      renderCustomForm();
      const resolved = resolveRange();
      const end = resolved.interval?.endDate || last.date;
      const startShown = resolved.interval?.firstDate || first.date;
      const market = marketLabel(replay.qqq_from, resolved.interval?.baseline || first.date, end);
      period.textContent = (resolved.interval ? "所选区间 " : "全样本 ") + startShown + " 至 " +
        end + " 美股收盘 · " + market + " · 美元 · 含息费";
      stage1Badge.textContent = "当前焦点：" + resolved.focusMeta.label + " · " + resolved.rangeLabel;
      verdict.update(resolved.source, resolved.shortWindow, resolved.metrics, resolved.rangeLabel, resolved.noteText, resolved.focusMeta);

      curveNote.textContent = resolved.curveNoteText;
      curveNote.hidden = !resolved.curveNoteText;
      const rows = resolved.interval?.rows || daily;
      const marks = resolved.interval ? trades.filter(row => row.execution_date >= resolved.interval.firstDate &&
        row.execution_date <= resolved.interval.endDate) : trades;
      state.dispose?.();
      state.dispose = window.drawV3AccountCurves(curvesHost, rows, marks, state.date,
        date => { state.date = date; }, Boolean(resolved.interval), label,
        {key: resolved.focusMeta.curve, label: resolved.focusMeta.label});
    }

    function jump(year, date) {
      state.globalRange = "custom";
      state.custom = yearRange(year);
      state.date = date;
      applyGlobalRange();
      stage2.scrollIntoView({behavior: "smooth", block: "start"});
      curvesHost.querySelector('input[type="range"]')?.focus({preventScroll: true});
    }

    function showDeepTab(key) {
      state.deepTab = key;
      state.disposeTimeline?.();
      state.disposeTimeline = null;
      for (const [k, btn] of deepButtons) btn.setAttribute("aria-pressed", String(k === key));
      deepBody.replaceChildren();
      if (key === "years") {
        renderYears(deepBody, years, jump, label);
      } else if (key === "timeline") {
        const tl = renderTimeline(daily, trades, replay, basis, null, state, () => showDeepTab("funding"), label);
        deepBody.append(tl.section);
        tl.start();
      } else if (key === "montecarlo") {
        if (window.wealthMonteCarlo?.mountV32MonteCarloPanel) {
          window.wealthMonteCarlo.mountV32MonteCarloPanel(deepBody, replay, margin.annual_rate);
        } else {
          deepBody.append(node("p", "蒙特卡洛推演模块正在加载。", "v3-note"));
        }
      } else if (key === "funding") {
        renderFunding(deepBody, replay, trades, state, jump, sizing, daily, margin.annual_rate);
      } else if (key === "rates") {
        deepBody.append(renderCosts(replay, margin, yearsElapsed, state));
      }
    }

    function applyMode(nextMode) {
      state.mode = nextMode;
      host.dataset.mode = nextMode;
      simpleBtn.setAttribute("aria-pressed", String(nextMode === "simple"));
      proBtn.setAttribute("aria-pressed", String(nextMode === "pro"));
      try { window.localStorage?.setItem("wealthGuideV3ViewMode", nextMode); } catch {}
      applyGlobalRange();
    }
    simpleBtn.addEventListener("click", () => applyMode("simple"));
    proBtn.addEventListener("click", () => applyMode("pro"));

    host.dataset.mode = state.mode;
    simpleBtn.setAttribute("aria-pressed", String(state.mode === "simple"));
    proBtn.setAttribute("aria-pressed", String(state.mode === "pro"));
    host.replaceChildren(heading, globalBar, stage1, stage2, stage3);
    state.show = key => {
      if (key === "funding" || key === "years" || key === "timeline" || key === "montecarlo" || key === "rates") {
        if (state.mode === "simple" && key !== "timeline" && key !== "montecarlo") applyMode("pro");
        showDeepTab(key);
      }
    };
    window.v3BacktestApi = {
      setMode: m => { if (m === "simple" || m === "pro") applyMode(m); },
      setFocus: k => {
        if (!focusDefs.some(item => item.key === k)) return;
        state.focus = k;
        const sel = focusPicker.querySelector("select");
        if (sel) sel.value = k;
        applyGlobalRange();
      },
      setRange: k => {
        if (!presets.some(([key]) => key === k)) return;
        state.globalRange = k;
        state.date = null;
        applyGlobalRange();
      },
      setCustomRange: (from, to) => {
        if (!from || !to) return;
        const clampedFrom = from < first.date ? first.date : from;
        const clampedTo = to > last.date ? last.date : to;
        if (clampedFrom > clampedTo) return;
        state.globalRange = "custom";
        state.custom = {from: clampedFrom, to: clampedTo};
        state.date = null;
        applyGlobalRange();
        setTimeout(() => stage2.scrollIntoView({behavior: "smooth", block: "start"}), 40);
      },
      setDeepTab: tab => {
        if (state.mode === "simple") applyMode("pro");
        showDeepTab(tab);
        setTimeout(() => stage3.scrollIntoView({behavior: "smooth", block: "start"}), 40);
      },
      openSwitches: () => {
        setTimeout(() => {
          const btn = curvesHost.querySelector('.v3-curve-actions [data-action="switches-toggle"]');
          if (btn && btn.getAttribute("aria-pressed") !== "true") btn.click();
          stage2.scrollIntoView({behavior: "smooth", block: "start"});
        }, 40);
      },
      openRecovery: () => {
        setTimeout(() => {
          const btn = curvesHost.querySelector('.v3-curve-actions [data-action="recovery-toggle"]');
          if (btn && btn.getAttribute("aria-pressed") !== "true") btn.click();
          stage2.scrollIntoView({behavior: "smooth", block: "start"});
        }, 40);
      },
      openExcess: () => {
        setTimeout(() => {
          const btn = curvesHost.querySelector('.v3-curve-actions [data-action="excess-toggle"]');
          if (btn && btn.getAttribute("aria-pressed") !== "true") btn.click();
          stage2.scrollIntoView({behavior: "smooth", block: "start"});
        }, 40);
      },
    };
    applyGlobalRange();
    showDeepTab(state.deepTab || "timeline");
  }

  window.renderV3Backtest = (host, snapshot, stale) => {
    if (!host) return;
    const margin = snapshot?.readings?.QQQ?.margin;
    if (!["V3.2", "V3"].includes(margin?.strategy_version) || !margin.replay?.series?.length) return;
    const state = stateFor(host);
    const key = [snapshot.updated, margin.strategy_version, margin.trend_sizing_mode, margin.as_of, state.sample].join("/");
    if (state.key !== key) {
      state.key = key;
      state.dispose?.();
      state.disposeTimeline?.();
      mount(host, margin, state, sample => {
        state.sample = sample;
        state.timeline = state.globalRange = "all";
        state.date = state.timelineDate = state.custom = null;
        window.renderV3Backtest(host, snapshot, stale);
        host.querySelector(".v3-sample-picker select")?.focus({preventScroll: true});
      });
    }
    const timestamp = Date.parse(snapshot.updated);
    state.freshness.textContent = Number.isFinite(timestamp)
      ? (stale ? "最后可用快照 " : "最后成功采集 ") + beijingTime.format(timestamp) + " 北京时间" : "";
  };

  const local = document.querySelector("[data-v3-local]");
  const publicSnapshotAttr = local?.getAttribute("data-v3-public-snapshot");
  if (local && (publicSnapshotAttr || location.protocol === "file:")) {
    const source = publicSnapshotAttr
      ? new URL(publicSnapshotAttr, location.href)
      : new URL("../../../Library/Application%20Support/WealthGuideV2/snapshot.js", document.currentScript.src);
    let snapshot;
    let loading = false;
    function load() {
      if (loading) return;
      const script = node("script");
      script.src = source.href + (source.search ? "&" : "?") + "t=" + Date.now();
      loading = true;
      const finish = success => {
        script.remove();
        loading = false;
        if (success) snapshot = window.wealthGuideV2;
        const maxAgeMs = publicSnapshotAttr ? 36 * 60 * 60_000 : 75 * 60_000;
        const stale = !success || snapshot?.error || Date.now() - Date.parse(snapshot?.updated) > maxAgeMs;
        window.renderV3Backtest(local, snapshot, stale);
        try {
          window.dispatchEvent(new CustomEvent("wealth:snapshot-loaded", {detail: {snapshot, stale, success}}));
        } catch {}
      };
      script.onload = () => finish(true);
      script.onerror = () => finish(false);
      document.head.append(script);
    }
    function route() {
      if (location.hash === "#backtest-actions") {
        const state = stateFor(local);
        state.view = "funding";
        state.show?.("funding");
      }
      load();
    }
    window.addEventListener("hashchange", route);
    route();
    window.setInterval(load, publicSnapshotAttr ? 300_000 : 60_000);
  }
})();
