(() => {
  "use strict";

  const moves = {open: "开融资", topup: "加至 65%", trim: "止盈降档", close: "结清融资"};
  const stages = {flat: "仅底仓", hold35: "35%", hold45: "45%", hold55: "55%", hold65: "65%", hold75: "75%",
    first60: "60%", hold60: "60%", trim50: "50% 目标档", stopped: "模拟终止"};
  const strategies = [["v2", "V3.2 (65%/75%)"], ["base", "纯底仓 0%"], ["always55", "一直融资 65%"], ["v31", "旧 V3.1"]];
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

  function computeRoundPayoffProfile(rounds, daily) {
    const all = Array.isArray(rounds) ? rounds : [];
    const closed = all.filter(r => r && r.status !== "open" && Number.isFinite(r.excess_vs_base));
    const openCount = all.filter(r => r && r.status === "open").length;
    if (!closed.length) {
      return {totalRounds: 0, openCount, bucketsDuration: [], bucketsEntryDev: []};
    }

    // Build causal 200-day MA deviation lookup from daily baseNav if available
    const devByDate = new Map();
    if (Array.isArray(daily) && daily.length >= 200) {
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

    const quantile = (sorted, p) => {
      if (!sorted.length) return null;
      const idx = (sorted.length - 1) * p;
      const lo = Math.floor(idx);
      const hi = Math.ceil(idx);
      return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
    };

    const statsOf = (list, prior = null, kappa = 10) => {
      const n = list.length;
      if (!n) {
        return {
          n: 0, neff: 0, winCount: 0, lossCount: 0, winRate: null, avgWin: null, avgLoss: null,
          payoffRatio: null, profitFactor: null, omega: null, muPos: null, muNeg: null,
          ev: null, median: null, p20: null, p80: null, tailRatio: null, p20Positive: false,
          cvar10: null, kellyPct: null,
          shrinkWeight: 0, shrunkEv: null, shrunkWr: null, shrunkOmega: null,
        };
      }
      const vals = list.map(r => r.excess_vs_base);
      const wins = vals.filter(v => v > 0);
      const losses = vals.filter(v => v <= 0);
      const winRate = (wins.length / n) * 100;
      const avgWin = wins.length ? wins.reduce((a, b) => a + b, 0) / wins.length : null;
      const avgLoss = losses.length ? losses.reduce((a, b) => a + b, 0) / losses.length : null;
      const sumWin = wins.reduce((a, b) => a + b, 0);
      const sumLoss = losses.reduce((a, b) => a + b, 0);
      const muPos = sumWin / n;
      const muNeg = Math.abs(sumLoss) / n;
      const payoffRatio = avgWin !== null && avgLoss !== null && avgLoss < 0 ? avgWin / Math.abs(avgLoss) : (wins.length === n ? null : 0);
      const profitFactor = sumLoss < 0 ? sumWin / Math.abs(sumLoss) : (sumWin > 0 ? null : 0);
      const omega = muNeg > 1e-9 ? muPos / muNeg : (muPos > 0 ? null : 0);
      const ev = muPos - muNeg;
      const sorted = [...vals].sort((a, b) => a - b);
      const median = quantile(sorted, 0.5);
      const p20 = quantile(sorted, 0.2);
      const p80 = quantile(sorted, 0.8);
      const p20Positive = p20 !== null && p20 >= 0;
      const tailRatio = p20 !== null && p80 !== null
        ? (p20 < -0.25 ? Math.max(0, p80) / Math.abs(p20) : (p80 > 0 ? null : 0))
        : null;
      const tailN = Math.max(1, Math.floor(sorted.length * 0.1));
      const cvar10 = sorted.slice(0, tailN).reduce((a, b) => a + b, 0) / tailN;
      const p = wins.length / n;
      const kellyPct = payoffRatio && payoffRatio > 0 ? (p - (1 - p) / payoffRatio) * 100 : null;

      // Empirical Bayes shrinkage toward full-sample base rate prior on (mu+, mu-, WR)
      const w = prior && kappa > 0 ? n / (n + kappa) : 1;
      const sMuPos = prior ? w * muPos + (1 - w) * prior.muPos : muPos;
      const sMuNeg = prior ? w * muNeg + (1 - w) * prior.muNeg : muNeg;
      const shrunkEv = sMuPos - sMuNeg;
      const shrunkWr = prior ? w * winRate + (1 - w) * prior.winRate : winRate;
      const shrunkOmega = sMuNeg > 1e-9 ? sMuPos / sMuNeg : (sMuPos > 0 ? null : 0);

      return {
        n, neff: n, winCount: wins.length, lossCount: losses.length,
        winRate: Number(winRate.toFixed(1)),
        avgWin: avgWin !== null ? Number(avgWin.toFixed(2)) : null,
        avgLoss: avgLoss !== null ? Number(avgLoss.toFixed(2)) : null,
        payoffRatio: payoffRatio !== null ? Number(payoffRatio.toFixed(2)) : null,
        profitFactor: profitFactor !== null ? Number(profitFactor.toFixed(2)) : null,
        omega: omega !== null ? Number(omega.toFixed(2)) : null,
        muPos: Number(muPos.toFixed(2)),
        muNeg: Number(muNeg.toFixed(2)),
        ev: Number(ev.toFixed(2)),
        median: Number(median.toFixed(2)),
        p20: p20 !== null ? Number(p20.toFixed(2)) : null,
        p80: p80 !== null ? Number(p80.toFixed(2)) : null,
        tailRatio: tailRatio !== null ? Number(tailRatio.toFixed(2)) : null,
        p20Positive,
        cvar10: Number(cvar10.toFixed(2)),
        kellyPct: kellyPct !== null ? Number(kellyPct.toFixed(1)) : null,
        shrinkWeight: Number(w.toFixed(3)),
        shrunkEv: Number(shrunkEv.toFixed(2)),
        shrunkWr: Number(shrunkWr.toFixed(1)),
        shrunkOmega: shrunkOmega !== null ? Number(shrunkOmega.toFixed(2)) : null,
      };
    };

    const enriched = closed.map(r => {
      const startMs = Date.parse(r.start_date);
      const endMs = Date.parse(r.end_date);
      const days = Number.isFinite(startMs) && Number.isFinite(endMs)
        ? Math.max(0, Math.round((endMs - startMs) / dayMs)) : null;
      const sigDate = r.open_signal_date || r.start_date;
      const dev200 = devByDate.has(sigDate) ? devByDate.get(sigDate) : null;
      return {...r, days, dev200};
    });

    const overall = statsOf(enriched, null, 0);
    const priorBase = {muPos: overall.muPos, muNeg: overall.muNeg, winRate: overall.winRate, ev: overall.ev, omega: overall.omega};
    const sumNet = enriched.reduce((a, r) => a + r.excess_vs_base, 0);
    const sumPos = enriched.filter(r => r.excess_vs_base > 0).reduce((a, r) => a + r.excess_vs_base, 0);
    const topN = enriched.length >= 40 ? 10 : Math.max(1, Math.ceil(enriched.length * 0.2));
    const descByExcess = [...enriched].sort((a, b) => b.excess_vs_base - a.excess_vs_base);
    const topSum = descByExcess.slice(0, topN).reduce((a, r) => a + r.excess_vs_base, 0);
    const topCutoff = descByExcess[topN - 1]?.excess_vs_base ?? Infinity;
    const topShareNetPct = sumNet > 1e-6 ? Number(((topSum / sumNet) * 100).toFixed(1)) : null;
    const topShareGrossPct = sumPos > 1e-6 ? Number(((topSum / sumPos) * 100).toFixed(1)) : null;

    const sortedRounds = [...enriched]
      .sort((a, b) => a.excess_vs_base - b.excess_vs_base)
      .map((r, idx, arr) => ({
        start_date: r.start_date,
        end_date: r.end_date,
        excess: Number(r.excess_vs_base.toFixed(2)),
        days: r.days,
        dev200: r.dev200 !== null ? Number(r.dev200.toFixed(1)) : null,
        isTopTail: idx >= arr.length - topN && r.excess_vs_base >= topCutoff && r.excess_vs_base > 0,
      }));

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
    const bucketsEntryDev = devSpecs.map(s => ({label: s.label, tone: s.tone, ...statsOf(enriched.filter(s.match), priorBase, shrinkKappa)})).filter(b => b.n > 0);

    return {
      totalRounds: enriched.length,
      openCount,
      shrinkKappa,
      ...overall,
      topN,
      topSum: Number(topSum.toFixed(1)),
      topShareNetPct,
      topShareGrossPct,
      sortedRounds,
      bucketsDuration,
      bucketsEntryDev,
    };
  }

  if (typeof module === "object" && module.exports) module.exports = {analyzeReplay, intervalReplay, intervalComparison, institutionalMetrics, costScenarios, computeRoundPayoffProfile};
  if (typeof window !== "undefined") window.computeV3RoundPayoffProfile = computeRoundPayoffProfile;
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

  function createVerdictBlock(annualized, state, v32, onSelectFocus) {
    const wrap = node("div", undefined, "v3-stage-body");
    const kpis = node("dl", undefined, "v3-kpis");
    const simpleDigest = node("div", undefined, "v3-simple-digest v3-simple-only");
    const tableHost = node("div");
    const instPanel = node("section", undefined, "v3-inst-panel v3-pro-only");
    const note = node("p", "", "v3-note");
    let lastBrief = "";

    function renderKpis(source, shortWindow, metrics, focusMeta) {
      const fk = focusMeta?.key || "v2";
      const fname = focusMeta?.label || "V3.2 (65%/75%)";
      const cur = source[fk] || source.v2;
      const cmpKey = fk === "base" ? "v2" : "base";
      const cmpName = fk === "base" ? "V3.2 (65%/75%)" : "纯底仓 0%";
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
      line1.innerHTML = "<strong>① 收益表现：</strong>V3.2 (65%/75%) " + retLabel + " <strong>" + pct(v2Ret, shortWindow) +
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
      const fname = focusMeta?.label || "V3.2 (65%/75%)";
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
      for (const [key, name] of strategies) {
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

  function renderPayoffAuditPanel(rounds, daily, label) {
    const p = computeRoundPayoffProfile(rounds, daily);
    if (!p.totalRounds) return null;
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
    hGroup.append(node("span", `经验贝叶斯收缩 κ=${p.shrinkKappa} · Ω(0) 欧米伽口径`, "v3-payoff-eyebrow"));
    const hTitle = node("h3", undefined, "v3-payoff-title");
    hTitle.append(
      document.createTextNode(`${label} 胜率 × 赔率与 Babe Ruth 右尾分布全景（共 ${p.totalRounds} 轮已结清${p.openCount ? ` · 另 ${p.openCount} 轮持仓中` : ""}）`),
    );
    appendMentor(hTitle, "babe_ruth");
    hGroup.append(hTitle);
    const neffWrap = node("span", `独立有效样本 Neff = ${p.totalRounds} 轮 · 相对纯底仓超额`, "v3-payoff-neff-pill");
    appendMentor(neffWrap, "neff_conf");
    head.append(hGroup, neffWrap);

    // 2. Four refined institutional KPI cards (each with its own 4-part mentor ?)
    const kpiGrid = node("div", undefined, "v3-payoff-kpis");
    const tailStr = p.p20Positive ? "P20 > 0" : (p.tailRatio !== null ? `${p.tailRatio.toFixed(2)}x` : "—");
    const kpiDefs = [
      {
        tone: "ok",
        k: "Omega 欧米伽比率 Ω(0)",
        mentorKey: "omega_ratio",
        v: p.omega !== null ? p.omega.toFixed(2) : "∞",
        badge: p.omega >= 3 ? "强不对称右尾" : (p.omega >= 1.5 ? "正期望占优" : "需警惕"),
        sub: `盈利面积 +${p.muPos.toFixed(2)} ÷ 亏损面积 ${p.muNeg.toFixed(2)} · 简单赔率 ${p.payoffRatio !== null ? p.payoffRatio.toFixed(2) + "x" : "全胜"}`,
      },
      {
        tone: "accent",
        k: "单轮期望 EV · 逐轮胜率",
        mentorKey: "bayes_ev",
        v: `${pct(p.ev, true, " pp")} · ${p.winRate.toFixed(1)}%`,
        badge: `${p.winCount}胜 / ${p.lossCount}负`,
        sub: `中位数 ${pct(p.median, true, " pp")} · 均盈 ${pct(p.avgWin, true, " pp")} / 均亏 ${pct(p.avgLoss, true, " pp")}`,
      },
      {
        tone: "neutral",
        k: "尾部分位比 Tail (P80/|P20|)",
        mentorKey: "tail_ratio",
        v: tailStr,
        badge: `CVaR10 ${pct(p.cvar10, true, " pp")}`,
        sub: `悲观 P20 ${pct(p.p20, true, " pp")} · 乐观 P80 ${pct(p.p80, true, " pp")}`,
      },
      {
        tone: "gold",
        k: `Babe Ruth 右尾集中度（前 ${p.topN} 轮）`,
        mentorKey: "babe_ruth",
        v: p.topShareNetPct !== null ? `${p.topShareNetPct}% 净超额` : `${pct(p.topSum, true, " pp")}`,
        badge: `占总盈利 ${p.topShareGrossPct !== null ? p.topShareGrossPct + "%" : "—"}`,
        sub: `前 ${p.topN} 轮大趋势累计 ${pct(p.topSum, true, " pp")} · 短轮小亏是换取肥尾的期权保费`,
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
    const wfTitle = node("strong", `71 轮超额收益分布全景（从最差止损到最大牛市右尾 · 悬停或点击任意柱子看当年明细）`);
    appendMentor(wfTitle, "babe_ruth");
    chartHead.append(
      wfTitle,
      node("span", "红柱 = 短轮试错保费 ｜ 绿柱 = 常规盈利 ｜ 金绿高亮 = 决定长期命运的前 10 轮大牛右尾", "v3-waterfall-legend"),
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
        gridSvg += `<text x="${pad.left - 6}" y="${(Number(ty) + 3.5).toFixed(1)}" text-anchor="end" fill="var(--muted)" font-size="10" font-family="var(--numbers)">${tv > 0 ? "+" : ""}${tv}%</text>`;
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
          <text x="${(tx + tw / 2).toFixed(1)}" y="${pad.top - 9}" text-anchor="middle" fill="var(--warn, #f59e0b)" font-size="10.5" font-weight="700">前 ${p.topN} 轮右尾 = ${p.topShareNetPct}% 净超额</text>
        `;
      }

      let lossAnnot = "";
      if (negCount > 0) {
        const lx = pad.left + (negCount * step) / 2;
        lossAnnot = `<text x="${lx.toFixed(1)}" y="${H - 6}" text-anchor="middle" fill="var(--danger, #ef4444)" font-size="10" font-weight="650">亏损试错区 · ${negCount} 轮（均亏 ${pct(p.avgLoss, true, " pp")}）</text>`;
      }
      const winMidX = pad.left + (negCount + (roundsArr.length - negCount) / 2) * step;
      const winAnnot = `<text x="${winMidX.toFixed(1)}" y="${H - 6}" text-anchor="middle" fill="var(--ok, #22c55e)" font-size="10" font-weight="650">盈利扩张区 · ${roundsArr.length - negCount} 轮（均盈 ${pct(p.avgWin, true, " pp")} · 最高 ${pct(roundsArr.at(-1).excess, true, " pp")}）</text>`;

      let barsSvg = "";
      roundsArr.forEach((r, idx) => {
        const slotX = pad.left + idx * step;
        const bx = slotX + (step - barW) / 2;
        const yVal = yOf(r.excess);
        const by = Math.min(yVal, yZero);
        const bh = Math.max(2.2, Math.abs(yZero - yVal));
        const cls = r.excess <= 0 ? "is-loss" : (r.isTopTail ? "is-top" : "is-win");
        const roleBadge = r.isTopTail ? "前 10 轮超级大牛右尾" : (r.excess > 0 ? "盈利扩张轮" : "亏损试错保费");
        const roleTone = r.isTopTail ? "warn" : (r.excess > 0 ? "ok" : "danger");
        const rankNum = roundsArr.length - idx;
        const bodyTxt = r.isTopTail
          ? `历史上排第 ${rankNum} 强的黄金大牛波段！正是靠这 10 轮拿住主升浪，贡献了全期 84% 的净超额收益。`
          : (r.excess > 0
            ? `常规顺风盈利轮，跑赢纯底仓 +${r.excess.toFixed(2)} 个百分点。`
            : `典型的“期权保费”止损轮：控制住小额亏损（${r.excess.toFixed(2)} pp），避免在大跌中深套，保留了下一轮捕捉牛市的筹码。`);
        const noteTxt = `持仓 ${r.days !== null ? r.days + " 天" : "—"} · 开仓日距年线 ${r.dev200 !== null ? (r.dev200 >= 0 ? "+" : "") + r.dev200.toFixed(1) + "%" : "—"}（排名 ${rankNum}/${roundsArr.length}）`;
        barsSvg += `<g class="wg-inspectable v3-wf-slot" tabindex="0" data-inspect-title="第 ${rankNum} 强轮次 · ${escAttr(r.start_date)} → ${escAttr(r.end_date || "—")}" data-inspect-badge="${escAttr(roleBadge)}" data-inspect-value="相对纯底仓超额 ${r.excess >= 0 ? "+" : ""}${r.excess.toFixed(2)} pp" data-inspect-tone="${roleTone}" data-inspect-body="${escAttr(bodyTxt)}" data-inspect-note="${escAttr(noteTxt)}"><rect x="${slotX.toFixed(1)}" y="${pad.top}" width="${step.toFixed(1)}" height="${plotH.toFixed(1)}" fill="transparent" /><rect class="v3-wf-bar ${cls}" x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="1.6" /></g>`;
      });

      const evLine = `
        <line x1="${pad.left}" y1="${yEv.toFixed(1)}" x2="${W - pad.right}" y2="${yEv.toFixed(1)}" stroke="var(--accent, #38bdf8)" stroke-width="1.2" stroke-dasharray="5 3" opacity="0.85" pointer-events="none" />
        <g class="wg-inspectable" tabindex="0" data-inspect-title="全期单轮平均超额期望 (EV)" data-inspect-badge="40 年策略基准线" data-inspect-value="${pct(p.ev, true, " pp")} / 轮" data-inspect-tone="accent" data-inspect-body="把全部 71 轮（包括 29 次亏损和 42 次盈利）平均下来，每完整走完一轮比死拿底仓多赚 ${pct(p.ev, true, " pp")}。这就是你坚持机械纪律的数学红利。">
          <rect x="${pad.left + 6}" y="${(yEv - 14).toFixed(1)}" width="118" height="15" rx="4" fill="var(--card-solid)" fill-opacity="0.92" stroke="var(--accent, #38bdf8)" stroke-opacity="0.45" />
          <text x="${pad.left + 12}" y="${(yEv - 3.5).toFixed(1)}" fill="var(--accent, #38bdf8)" font-size="10" font-weight="700" font-family="var(--numbers)">全期单轮 EV ${pct(p.ev, true, " pp")}</text>
        </g>
      `;

      const svgWrap = node("div", undefined, "v3-waterfall-svg-wrap");
      svgWrap.innerHTML = `<svg class="v3-waterfall-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="71 轮超额收益 Babe Ruth 右尾分布图">${bgZones}${gridSvg}${topBackdrop}${barsSvg}${evLine}${lossAnnot}${winAnnot}</svg>`;
      chartBox.append(chartHead, svgWrap);
    }

    // 4. Dual condition tables (left: post-hoc attribution, right: ex-ante Bayesian-shrunk prediction)
    const makeOmegaCell = b => {
      const wrap = node("div", undefined, "v3-omega-cell wg-inspectable");
      const val = b.shrunkOmega;
      const chip = node("strong", val !== null ? val.toFixed(2) : "—", "v3-omega-pill");
      if (val !== null) chip.dataset.tone = val >= 3 ? "up" : (val < 1.3 ? "down" : "mid");
      const rawTxt = b.omega !== null ? `原 ${b.omega.toFixed(1)}` : "原 全胜";
      wrap.dataset.inspectTitle = `${b.label} · 收缩 Omega Ω(0)`;
      wrap.dataset.inspectBadge = `贝叶斯权重 ${Math.round(b.shrinkWeight * 100)}%`;
      wrap.dataset.inspectValue = `收缩 Ω = ${val !== null ? val.toFixed(2) : "—"}（原始 ${b.omega !== null ? b.omega.toFixed(2) : "∞"}）`;
      wrap.dataset.inspectTone = val >= 3 ? "ok" : (val < 1.3 ? "danger" : "warn");
      wrap.dataset.inspectBody = `该象限原始 n=${b.n} 轮，按经验贝叶斯向全期 71 轮基准（Ω ${p.omega?.toFixed(2) ?? "—"}）收缩后得到稳健 Ω = ${val !== null ? val.toFixed(2) : "—"}，防止小样本极小亏损把赔率吹爆。`;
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
      const val = node("strong", pct(b.shrunkEv, true, " pp"));
      if (Number.isFinite(b.shrunkEv)) val.dataset.tone = b.shrunkEv >= 0 ? "up" : "down";
      nums.append(val, node("small", `原 ${pct(b.ev, true, "")}`, "v3-shrink-raw"));
      cell.dataset.inspectTitle = `${b.label} · 贝叶斯收缩 EV`;
      cell.dataset.inspectBadge = `事前条件预测 · n=${b.n}`;
      cell.dataset.inspectValue = `收缩 ${pct(b.shrunkEv, true, " pp")}（原 ${pct(b.ev, true, " pp")}）`;
      cell.dataset.inspectTone = b.shrunkEv >= 0 ? "ok" : "danger";
      cell.dataset.inspectBody = `彩色进度条长度代表去噪后的稳健期望，灰点标出原始未收缩位置；样本越少，系统越把它向全期基准（${pct(p.ev, true, " pp")}）拉近。`;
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
      const val = node("strong", pct(b.ev, true, " pp"));
      if (Number.isFinite(b.ev)) val.dataset.tone = b.ev >= 0 ? "up" : "down";
      nums.append(val, node("small", `中位 ${pct(b.median, true, "")}`, "v3-shrink-raw"));
      cell.append(track, nums);
      return cell;
    };

    const tablesWrap = node("div", undefined, "v3-payoff-tables");
    if (p.bucketsDuration.length) {
      const maxDurEv = Math.max(1, ...p.bucketsDuration.map(b => Math.abs(b.ev || 0)));
      const {wrap: durTbl, body: durBody} = table("按持仓时长事后归因（验证短轮保费 vs 长牛右尾）", ["持仓时长（事后归因）", "n", "实测胜率", "实测 Ω", "实测均超额 EV"]);
      for (const b of p.bucketsDuration) {
        addRow(durBody, b.label, String(b.n), `${b.winRate.toFixed(1)}%`, makeRawOmegaCell(b), makeRawEvCell(b, maxDurEv));
      }
      const box = node("div", undefined, "v3-payoff-tbox");
      const cap1 = node("h4", "① 按持仓时长（事后结构）：短轮是保费，长轮吃大肉", "v3-payoff-tcap");
      appendMentor(cap1, "post_vs_pre");
      box.append(cap1, durTbl);
      tablesWrap.append(box);
    }
    if (p.bucketsEntryDev.length) {
      const maxDevEv = Math.max(1, ...p.bucketsEntryDev.map(b => Math.max(Math.abs(b.shrunkEv || 0), Math.abs(b.ev || 0))));
      const {wrap: devTbl, body: devBody} = table("按开仓时距 200 日线偏离（事前预测 · 贝叶斯收缩去噪）", ["开仓时价格水位（事前）", "n", "收缩胜率", "收缩 Ω", "收缩 EV（灰点=原值）"]);
      for (const b of p.bucketsEntryDev) {
        addRow(devBody, b.label, String(b.n), makeWrCell(b), makeOmegaCell(b), makeEvCell(b, maxDevEv));
      }
      const box = node("div", undefined, "v3-payoff-tbox");
      const cap2 = node("h4", "② 按开仓位置（事前预测 · 贝叶斯去噪）：低位仍占优，≥+12% 骤降", "v3-payoff-tcap");
      appendMentor(cap2, "bayes_ev");
      box.append(cap2, devTbl);
      tablesWrap.append(box);
    }

    const cioTake = node("p", undefined, "v3-payoff-cio");
    const cioStrong = node("strong", "参谋心法解读：");
    cioTake.append(
      cioStrong,
      document.createTextNode(
        `看懂这张 71 轮全景图，你就彻底看懂了 V3.2 怎么帮你赚钱——它不是神准的“百发百中”策略（胜率不到 60%），而是用 29 次平均仅 −3 pp 的小额试错保费，换取右边 10 次长达一年以上的超级大牛肥尾（吃掉 84% 净超额）。我的建议只有两条铁律：① 未来连亏两三轮短线时绝不要心灰意冷弃用系统；② 遇到开仓位已在年线 +12% 以上的高位追涨区（右表 Ω 骤降至 2.41），空仓新开按选项 A 主动收手只开 35% 半档试探，把主动权牢牢握在手里。`,
      ),
    );

    panel.append(head, kpiGrid, chartBox, tablesWrap, cioTake);
    return panel;
  }

  function renderFunding(parent, replay, trades, state, jump, label, v32, daily) {
    const payoffPanel = renderPayoffAuditPanel(replay.rounds, daily, label);
    if (payoffPanel) parent.append(payoffPanel);
    parent.append(node("h3", "每轮开仓到结清", "v3-subhead"));
    const rounds = replay.rounds;
    if (rounds?.length) {
      const {wrap, body} = table(label + " 融资轮次", ["开仓日", "结清 / 截止", label + " 账户", "一直持有", "收益差", "单轮融资净收益"]);
      for (const round of [...rounds].reverse()) {
        const opened = dateWithLink(round.start_date, "周检 " + round.open_signal_date, jump);
        const detail = round.status === "closed" ? "周检 " + round.close_signal_date
          : round.status === "stopped" ? (sessions[round.end_session] || "") + "模拟终止" : "持仓中 · 收盘";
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
        const stageChange = (stages[trade.v2_stage_before] || "—") + " → " + (stages[trade.v2_stage_after] || "—");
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

  function renderTimeline(daily, trades, replay, basis, scope, state, showFunding, label, v32) {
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
    key.append(node("b", "底部色带 · 收盘融资档位"));
    const tiers = v32 ? [["tier45", "45%"], ["tier55", "55%"], ["tier65", "65%"], ["tier75", "75%"]]
      : [["tier60", "60%"], ["tier65", "65%"], ["tier50", "50% 目标档"]];
    for (const [tone, label] of [["active", "蓝色底纹 · 有融资"], ["flat", "仅底仓"], ...tiers]) {
      const item = node("span", label);
      item.dataset.tone = tone;
      key.append(item);
    }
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
        selected.textContent = day.date + (day.isBaseline ? " 期初基准 · " : " 收盘 · ") + (stages[day.financingStage] || "—") +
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
    const v32 = margin.strategy_version === "V3.2";
    const label = v32 ? "V3.2" : "V3.1 旧版";
    const qqq = margin.full_replay || margin.replay;
    const replay = state.sample === "long" ? margin.extended_replay || qqq : qqq;
    const {daily, years, trades} = analyzeReplay(replay);
    const first = daily[0], last = daily.at(-1);
    const yearsElapsed = (Date.parse(last.date) - Date.parse(first.date)) / (365.25 * dayMs);
    const annualized = value => yearsElapsed > 0 && Number.isFinite(value)
      ? 100 * ((value / margin.starting_nav) ** (1 / yearsElapsed) - 1) : null;
    const summary = replay.summary || margin.horizons[replay.horizon];
    const basis = (replay.price_basis || margin.price_basis) === "dividend_adjusted" ? "分红复权" : "价格口径";
    const alwaysTerms = v32 ? {annualRate: margin.annual_rate, tradeCost: margin.trade_cost} : null;

    /* 0. Header: Title + Mode Switch + Freshness */
    const heading = node("header", undefined, "v3-backtest-heading");
    const identity = node("div");
    const period = node("p", "", "v3-note v3-summary-period");
    identity.append(node("h2", v32 ? "V3.2 回测总览 · 趋势 65% / 修复 75%" : label + " 回测总览"), period);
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
      {key: "v2", curve: "strategy", navField: "strategyNav", label: v32 ? "V3.2 (65%/75%)" : label},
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
    const verdict = createVerdictBlock(annualized, state, v32, focusKey => {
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
        for (const [k] of strategies) source[k] = summary?.[k] || replay.comparisons?.[k]?.summary;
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
        const tl = renderTimeline(daily, trades, replay, basis, null, state, () => showDeepTab("funding"), label, v32);
        deepBody.append(tl.section);
        tl.start();
      } else if (key === "montecarlo") {
        if (window.wealthMonteCarlo?.mountV32MonteCarloPanel) {
          window.wealthMonteCarlo.mountV32MonteCarloPanel(deepBody, replay, margin.annual_rate);
        } else {
          deepBody.append(node("p", "蒙特卡洛推演模块正在加载。", "v3-note"));
        }
      } else if (key === "funding") {
        renderFunding(deepBody, replay, trades, state, jump, label, v32, daily);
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
    const key = [snapshot.updated, margin.strategy_version, margin.as_of, state.sample].join("/");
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
  if (local && location.protocol === "file:") {
    const source = new URL("../../../Library/Application%20Support/WealthGuideV2/snapshot.js", document.currentScript.src);
    let snapshot;
    let loading = false;
    function load() {
      if (loading) return;
      const script = node("script");
      script.src = source.href + "?t=" + Date.now();
      loading = true;
      const finish = success => {
        script.remove();
        loading = false;
        if (success) snapshot = window.wealthGuideV2;
        const stale = !success || snapshot?.error || Date.now() - Date.parse(snapshot?.updated) > 75 * 60_000;
        window.renderV3Backtest(local, snapshot, stale);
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
    window.setInterval(load, 60_000);
  }
})();
