(() => {
  "use strict";

  const fmt = new Intl.NumberFormat("zh-CN", {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const pct = (v, signed = false) => Number.isFinite(v) ? (signed && v > 0 ? "+" : "") + fmt.format(v) + "%" : "—";

  function pickMarketValuation(snapshot, symbol = "QQQ") {
    const qqq = snapshot?.readings?.[symbol] || {};
    const topTtm = snapshot?.valuation?.markets?.find?.(m => m.symbol === symbol);
    const ttmHist = topTtm?.history?.at(-1) || qqq.valuation?.history?.at(-1) || null;
    const ttm = ttmHist
      ? {pe: ttmHist.pe, rank5y: ttmHist.rank5y}
      : (Number.isFinite(topTtm?.trailing_pe) ? {pe: topTtm.trailing_pe, rank5y: topTtm.percentile} : null);

    const topFwd = snapshot?.forward_valuation?.markets?.find?.(m => m.symbol === symbol) || topTtm?.forward;
    const fwdHist = topFwd?.history?.at(-1) || qqq.forward?.history?.at(-1) || null;
    const fwd = fwdHist
      ? {pe: fwdHist.pe, rank5y: fwdHist.rank5y}
      : (Number.isFinite(topFwd?.pe) ? {pe: topFwd.pe, rank5y: topFwd.rank5y} : null);
    return {ttm, fwd};
  }

  function summarizeDomesticPremiums(snapshot) {
    // Prefer V3.3 live NAV estimates.
    const cnItems = (snapshot?.qqqm_system?.cn_etfs?.items || []).filter(
      it => it?.status === "ready" && Number.isFinite(it.est_prem_pct)
    );
    if (cnItems.length) {
      const rows = cnItems
        .map(it => ({code: it.code, prem: Number(it.est_prem_pct), navDate: it.nav_date || ""}))
        .sort((a, b) => b.prem - a.prem);
      const max = rows[0];
      const min = rows.at(-1);
      return {
        rows,
        maxCode: max.code,
        minCode: min.code,
        maxPrem: Number(max.prem.toFixed(2)),
        minPrem: Number(min.prem.toFixed(2)),
        highAlert: max.prem >= 8,
        basis: "live_est",
        summary: `${min.prem.toFixed(1)}%–${max.prem.toFixed(1)}%（按实时估净值：最低 ${min.code} ${min.prem >= 0 ? "+" : ""}${min.prem.toFixed(1)}% / 最高 ${max.code} ${max.prem >= 0 ? "+" : ""}${max.prem.toFixed(1)}%）`,
      };
    }

    // Fall back to the V3.2 prior close estimate.
    const premFunds = snapshot?.premiums?.funds;
    if (premFunds && typeof premFunds === "object") {
      const rows = [];
      for (const [code, info] of Object.entries(premFunds)) {
        if (info?.state === "ready" && Number.isFinite(info.previous)) {
          rows.push({code, prem: info.previous * 100, navDate: info.date || ""});
        }
      }
      if (rows.length) {
        rows.sort((a, b) => b.prem - a.prem);
        const max = rows[0];
        const min = rows.at(-1);
        return {
          rows,
          maxCode: max.code,
          minCode: min.code,
          maxPrem: Number(max.prem.toFixed(2)),
          minPrem: Number(min.prem.toFixed(2)),
          highAlert: max.prem >= 8,
          basis: "v32_prior_close",
          summary: `${min.prem.toFixed(1)}%–${max.prem.toFixed(1)}%（按 ${max.navDate || "前一收盘"} 估净值：最低 ${min.code} ${min.prem >= 0 ? "+" : ""}${min.prem.toFixed(1)}% / 最高 ${max.code} ${max.prem >= 0 ? "+" : ""}${max.prem.toFixed(1)}%）`,
        };
      }
    }

    // Support older snapshots with only etfs.funds.
    const funds = snapshot?.etfs?.funds;
    if (!funds || typeof funds !== "object") return null;
    const rows = [];
    for (const [code, info] of Object.entries(funds)) {
      if (Number.isFinite(info?.price) && Number.isFinite(info?.nav) && info.nav > 0) {
        rows.push({code, prem: ((info.price / info.nav) - 1) * 100, navDate: info.nav_date || ""});
      }
    }
    if (!rows.length) return null;
    rows.sort((a, b) => b.prem - a.prem);
    const max = rows[0];
    const min = rows.at(-1);
    return {
      rows,
      maxCode: max.code,
      maxPrem: Number(max.prem.toFixed(2)),
      minPrem: Number(min.prem.toFixed(2)),
      highAlert: max.prem >= 8,
      basis: "raw_nav",
      summary: `${min.prem.toFixed(1)}%–${max.prem.toFixed(1)}%（最高 ${max.code} ${max.prem >= 0 ? "+" : ""}${max.prem.toFixed(1)}%，对 ${max.navDate || "最新"} 净值）`,
    };
  }

  function summarizeQqqmSystem(snapshot) {
    const qSys = snapshot?.qqqm_system;
    if (!qSys || (!qSys.live_preview && !qSys.qqqm)) return null;
    const healthy = qSys.data_health?.ok !== false;
    const lp = qSys.live_preview || {};
    const qm = qSys.qqqm || {};
    const reg = lp.regime || qm.regime || {};
    const price = Number.isFinite(lp.price) ? lp.price : qm.price;
    const dd2y = Number.isFinite(lp.dd2y_pct) ? lp.dd2y_pct : qm.dd2y_pct;
    const cn = qSys.cn_etfs || {};
    const cheapItem = (cn.items || []).find(it => it.code === cn.cheapest_code && it.status === "ready");
    const cnHint = cheapItem && Number.isFinite(cheapItem.est_prem_pct)
      ? ` · 人民币优选 ${cheapItem.code} 估溢价 ${cheapItem.est_prem_pct >= 0 ? "+" : ""}${cheapItem.est_prem_pct.toFixed(1)}%` +
        (Number.isFinite(cn.save_vs_ref_pp) && cn.save_ref_code ? `（较 ${cn.save_ref_code} 省 ${cn.save_vs_ref_pp.toFixed(1)}pp）` : "")
      : "";
    if (!healthy) {
      return `数据健康暂停（顺延建仓，不盲目下单）${cnHint}`;
    }
    const modeName = reg.quadrant || (reg.code === "R" ? "防守慢接 · 36 周 10 笔" : "绿灯顺风 · 3 周 4 笔");
    return `${modeName}（QQQM ${Number.isFinite(price) ? "$" + fmt.format(price) : "—"} · 2年回撤 ${pct(dd2y)}${cnHint}）`;
  }

  // 先按完整精度合并正负收益，再计算赔率。
  function applyBayesianShrinkage(bucket, prior, kappa = 10) {
    const isFullBase = Boolean(bucket.isFullBase);
    const neff = Number.isFinite(bucket.neff) && bucket.neff > 0 ? bucket.neff : (bucket.nRaw || 1);
    const w = isFullBase || !(kappa > 0) ? 1 : neff / (neff + kappa);

    const calcMu = obj => {
      if (Number.isFinite(obj.muPos) && Number.isFinite(obj.muNeg)) {
        return {muPos: obj.muPos, muNeg: obj.muNeg};
      }
      const p = Math.max(0, Math.min(1, (obj.wr || 0) / 100));
      const muPos = p * Math.max(0, obj.avgWin || 0);
      const muNeg = (1 - p) * Math.abs(obj.avgLoss || 0);
      return {muPos, muNeg};
    };

    const rawMu = calcMu(bucket);
    const baseMu = calcMu(prior);
    const rawEv = Number.isFinite(bucket.ev) ? bucket.ev : (rawMu.muPos - rawMu.muNeg);
    const priorEv = Number.isFinite(prior.ev) ? prior.ev : (baseMu.muPos - baseMu.muNeg);
    const rawOmega = rawMu.muNeg > 1e-9 ? rawMu.muPos / rawMu.muNeg : (rawMu.muPos > 0 ? null : 0);
    const priorOmega = baseMu.muNeg > 1e-9 ? baseMu.muPos / baseMu.muNeg : (baseMu.muPos > 0 ? null : 0);

    const sMuPos = w * rawMu.muPos + (1 - w) * baseMu.muPos;
    const sMuNeg = w * rawMu.muNeg + (1 - w) * baseMu.muNeg;
    const shrunkEv = isFullBase ? rawEv : (sMuPos - sMuNeg);
    const shrunkWr = isFullBase ? bucket.wr : (w * bucket.wr + (1 - w) * prior.wr);
    const shrunkOmega = sMuNeg > 1e-9 ? sMuPos / sMuNeg : (sMuPos > 0 ? null : 0);

    const shrunkP20 = isFullBase ? bucket.p20 : (w * bucket.p20 + (1 - w) * prior.p20);
    const shrunkP50 = isFullBase ? bucket.p50 : (w * bucket.p50 + (1 - w) * prior.p50);
    const shrunkP80 = isFullBase ? bucket.p80 : (w * bucket.p80 + (1 - w) * prior.p80);
    const p20Positive = shrunkP20 >= 0;
    const tailRatio = shrunkP20 < -0.5 ? Math.max(0, shrunkP80) / Math.abs(shrunkP20) : (shrunkP80 > 0 ? null : 0);

    const size = bucket.nRawUnit === "周" ? neff : bucket.nRaw ?? neff;
    const confBars = isFullBase || size >= 60 ? 4 : size >= 35 ? 3 : size >= 12 ? 2 : 1;
    const confLabel = ["", "极小样本", "中小样本", "中等样本", "全期基线"][confBars];

    return {
      isFullBase,
      nRaw: bucket.nRaw || neff,
      nRawUnit: bucket.nRawUnit || "轮",
      neff: Number(neff.toFixed(1)),
      neffUnit: bucket.neffUnit || "轮",
      kappa,
      shrinkWeight: Number(w.toFixed(3)),
      confBars,
      confLabel,
      // 收缩后的主读数
      evVal: Number(shrunkEv.toFixed(2)),
      wr: Number(shrunkWr.toFixed(1)),
      omega: shrunkOmega !== null ? Number(shrunkOmega.toFixed(2)) : null,
      p20: Number(shrunkP20.toFixed(1)),
      p50: Number(shrunkP50.toFixed(1)),
      p80: Number(shrunkP80.toFixed(1)),
      tailRatio: tailRatio !== null ? Number(tailRatio.toFixed(2)) : null,
      p20Positive,
      muPos: sMuPos,
      muNeg: sMuNeg,
      // 保留原始值和全期基准，便于复核
      rawEv: Number(rawEv.toFixed(2)),
      rawWr: Number(bucket.wr.toFixed(1)),
      rawOmega: (rawOmega !== null ? Number(rawOmega.toFixed(2)) : null),
      rr: Number.isFinite(bucket.rr) ? Number(bucket.rr.toFixed(2)) : null,
      avgWin: bucket.avgWin,
      avgLoss: bucket.avgLoss,
      priorEv: Number(priorEv.toFixed(2)),
      priorWr: Number(prior.wr.toFixed(1)),
      priorOmega: (priorOmega !== null ? Number(priorOmega.toFixed(2)) : null),
    };
  }

  function alwaysStopRecord(comparisons) {
    const summary = comparisons?.always55?.summary;
    const stop = summary?.stopped;
    return stop?.date ? {date: stop.date, reason: stop.reason, ratio: stop.ratio,
      minCollateral: stop.minCollateral ?? summary.min_collateral} : null;
  }

  function describeStop(stop) {
    if (!stop) return "本段回放未记录持续融资 65% 的终止事件。";
    const min = Number.isFinite(stop.minCollateral) ? `（最低担保 ${stop.minCollateral.toFixed(2)}%）` : "";
    const why = stop.reason === "margin_call_liquidation" ? "因追保未恢复至 140% 强平出局" : "终止";
    return `按真实信用账户规则，无开关“一直融资 65%”已于 ${stop.date} ${why}${min}，无法完整走完回测期。`;
  }

  function financingActive(stage) {
    if (typeof stage !== "string") return null;
    if (/^(flat|stopped)$/i.test(stage)) return false;
    if (/^(first60|trim50)$/i.test(stage)) return true;
    const match = /^hold(\d+(?:\.\d+)?(?:e[+-]?\d+)?)$/i.exec(stage);
    const pct = match ? Number(match[1]) : NaN;
    return Number.isFinite(pct) && pct > 0 && pct <= 200 ? true : null;
  }

  // 开仓和结清日的收益归入开融资，一段自然日只计算一次。
  function computeSwitchEfficiency(series, annualRate = 0.028, opts = {}) {
    if (!Array.isArray(series) || series.length < 20) return null;
    const dailyCost = 0.65 * (Number.isFinite(annualRate) ? annualRate : 0.028) / 252;
    const on = {base: [], test: [], days: 0, segments: 0};
    const off = {base: [], test: [], days: 0, segments: 0};
    let prev, startRatio;
    const years = new Map();
    for (const row of series) {
      const [date, strategy, base, stage] = Array.isArray(row)
        ? row : [row?.date, row?.strategyNav, row?.baseNav, row?.financingStage];
      if (![base, strategy].every(v => Number.isFinite(v) && v > 0)) return null;
      const active = financingActive(stage);
      if (active === null) return null;
      const group = active ? on : off;
      const ms = date == null ? null : Date.parse(date);
      if (ms !== null && !Number.isFinite(ms)) return null;
      startRatio ??= strategy / base;
      if (ms !== null) years.set(String(date).slice(0, 4), strategy / base);
      if (prev) {
        if ((ms === null) !== (prev.ms === null)) return null;
        if (ms !== null) {
          if (ms <= prev.ms) return null;
          prev.group.days += (ms - prev.ms) / 86400000;
        }
        const bucket = group === on || prev.group === on ? on : off;
        const r = base / prev.base - 1;
        const test = bucket === on ? strategy / prev.strategy - 1 : 1.65 * r - dailyCost;
        if (test <= -1) return null;
        bucket.base.push(r);
        bucket.test.push(test);
      }
      if (group !== prev?.group) group.segments++;
      prev = {ms, base, strategy, group};
    }
    const round = (v, digits = 2) => Number.isFinite(v) ? Number(v.toFixed(digits)) : null;
    const cagr = xs => 100 * Math.expm1(xs.reduce((a, v) => a + Math.log1p(v), 0) * 252 / xs.length);
    const vol = xs => {
      if (xs.length < 2) return null;
      const mean = xs.reduce((a, v) => a + v, 0) / xs.length;
      return round(100 * Math.sqrt(252 * xs.reduce((a, v) => a + (v - mean) ** 2, 0) / (xs.length - 1)), 1);
    };
    const avgDays = group => prev.ms === null ? null : round(group.days / group.segments, 1);
    const baseOn = cagr(on.base), stratOn = cagr(on.test);
    const baseOff = cagr(off.base), stayOff = cagr(off.test);
    const days = on.days + off.days;
    const annualEnds = [...years.values()];
    const complete = annualEnds.slice(1, -1);
    return {
      alwaysStopped: opts?.alwaysStopped ?? null,
      fullCalendarRelCagrPct: days ? round(100 * Math.expm1(Math.log(prev.strategy / prev.base / startRatio) * 365.25 / days)) : null,
      leveredCalendarTimePct: days ? round(100 * on.days / days, 1) : null,
      calendarYears: complete.length, yearsBehind: complete.filter((v, i) => v < annualEnds[i] - 1e-9).length,
      offTheoryDiffPp: round(stayOff - baseOff),
      onTimePct: round(100 * on.base.length / (series.length - 1), 1),
      offTimePct: round(100 * off.base.length / (series.length - 1), 1),
      onAvgSegDays: avgDays(on), offAvgSegDays: avgDays(off),
      onBaseCagr: round(baseOn), onBaseVol: vol(on.base), onStratCagr: round(stratOn), onStratVol: vol(on.test),
      onAddCagrPp: round(stratOn - baseOn), onRelCagrPct: round(100 * (stratOn - baseOn) / (100 + baseOn)),
      offBaseCagr: round(baseOff), offBaseVol: vol(off.base), offStay65Cagr: round(stayOff), offStay65Vol: vol(off.test),
      offSaveCagrPp: round(baseOff - stayOff),
    };
  }

  function closedRoundReturns(rounds) {
    const logRounds = [], legacy = [];
    for (const r of rounds) {
      if (!r || r.status === "open") continue;
      const {strategy_return: s, base_return: b, excess_vs_base: pp} = r;
      const elapsed = (Date.parse(r.end_date) - Date.parse(r.start_date)) / 86400000;
      const days = Number.isFinite(elapsed) ? Math.max(0, Math.round(elapsed))
        : Number.isFinite(r.days) && r.days >= 0 ? r.days : null;
      if (Number.isFinite(s) && Number.isFinite(b)) {
        if (s <= -100 || b <= -100) continue;
        const ratio = (1 + s / 100) / (1 + b / 100);
        logRounds.push({...r, days, excess: Math.log(ratio) * 100, relExcess: (ratio - 1) * 100,
          rawPp: Number.isFinite(pp) ? pp : s - b, returnBasis: "log_rel"});
      } else if (Number.isFinite(pp)) {
        legacy.push({...r, days, excess: pp, relExcess: null, rawPp: pp, returnBasis: "fallback_pp"});
      }
    }
    // 不把算术差和对数超额混入同一组。
    const included = logRounds.length ? logRounds : legacy;
    const excluded = rounds.filter(r => r && r.status !== "open").length - included.length;
    return {included, excluded};
  }

  function roundTiming(list, sumWin, sumLoss, winCount, omega) {
    const round = (v, digits = 2) => Number.isFinite(v) ? Number(v.toFixed(digits)) : null;
    const timed = list.every(r => r.days > 0);
    const totalDays = timed ? list.reduce((n, r) => n + r.days, 0) : null;
    const winDays = timed ? list.reduce((n, r) => n + (r.excess > 0 ? r.days : 0), 0) : null;
    const lossDays = timed ? totalDays - winDays : null;
    const winAvg = winCount && timed ? winDays / winCount : NaN;
    const lossAvg = winCount < list.length && timed ? lossDays / (list.length - winCount) : NaN;
    const isLog = list[0].returnBasis === "log_rel";
    const rate = (sum, days) => isLog && days ? sum * 365.25 / days : NaN;
    const netLog = rate(sumWin + sumLoss, totalDays);
    return {
      totalDays, avgDays: timed ? round(totalDays / list.length, 1) : null, winDays, lossDays,
      winAvgDays: round(winAvg, 1), lossAvgDays: round(lossAvg, 1), durationRatio: round(winAvg / lossAvg),
      winTimePct: totalDays ? round(winDays * 100 / totalDays, 1) : null,
      lossTimePct: totalDays ? round(lossDays * 100 / totalDays, 1) : null,
      annWinRate: round(rate(sumWin, winDays)), annLossRate: round(rate(sumLoss, lossDays)),
      annNetLogAlpha: round(netLog), annNetCagrAlpha: round(Math.expm1(netLog / 100) * 100),
      // 兼容旧调用，分子分母同除总天数，结果仍为实测赔率。
      timeWeightedOmega: timed && isLog ? omega : null,
    };
  }

  const entryLabels = {
    repair_green: "双绿修复 75%", repair_red: "红灯修复 55%",
    trend_green: "双绿趋势 70%/60%", trend_red: "红灯趋势 50%/40%",
    repair: "修复开仓", trend: "趋势开仓", full: "全期基线", option_a: "选项 A 高位过热子集",
  };
  const yearLabels = {repair: "持仓且年线下", trend: "持仓且偏离 0% 至不足 12%", option_a: "持仓且高位过热", full: "全期基线"};
  const v32Number = v => v == null || String(v).trim() === "" ? NaN : Number(v);
  const replayRows = series => series.map(row => Array.isArray(row) ? row :
    [row.date, row.strategyNav, row.baseNav, row.financingStage ?? row.stage]);

  // 年窗按观察日划分。决策没有保存偏离、回撤时，选项 A 用信号日及以前的底仓序列估算。
  function observationAt(rows, i) {
    if (i < 199) return {};
    let sum = 0, peak = 0;
    for (let j = Math.max(0, i - 504); j <= i; j++) {
      const px = rows[j][2];
      if (j > i - 200) sum += px;
      peak = Math.max(peak, px);
    }
    return {dev200: (rows[i][2] * 200 / sum - 1) * 100, dd2y: (rows[i][2] / peak - 1) * 100};
  }

  function classifyRoundEntries(closed, daily, decisions) {
    const opens = new Map(decisions.filter(d => d?.v2_action === "open").map(d => [d.execution_date, d]));
    const rows = replayRows(daily || []);
    const index = new Map(rows.map(([date], i) => [date, i]));
    return closed.map(round => {
      const d = opens.get(round.start_date);
      if (!d) return {...round, entryKey: "unknown", dev200: null, dd2y: null, optionA: false};
      const base = v32Number(d.v2_base_cap ?? d.v2_entry_cap);
      const cap = Number((base > 1 ? base : base * 100).toFixed(10));
      const reason = d.v2_entry_reason || d.reason || "";
      const repair = ["repair", "trend"].includes(d.v2_entry_kind) ? d.v2_entry_kind === "repair" :
        /修复|repair/i.test(reason) || (!/正常|趋势|压缩|发散|trend/i.test(reason) && [75, 55].includes(cap));
      const color = ["red", "green"].includes(d.v2_light_state) ? d.v2_light_state :
        /红灯|red/i.test(reason) ? "red" : /绿灯|green/i.test(reason) ? "green" :
        [75, 70, 65, 60].includes(cap) ? "green" : [55, 50, 45, 40].includes(cap) ? "red" : null;
      const entryKey = color ? (repair ? "repair_" : "trend_") + color : "unknown";
      const signal = d.signal_date || round.open_signal_date;
      const i = index.get(signal) ?? -1;
      const obs = observationAt(rows, i);
      const dev200 = v32Number(d.dev200 ?? d.deviation ?? round.dev200 ?? obs.dev200);
      const dd2y = v32Number(d.dd2y ?? d.drawdown ?? round.dd2y ?? obs.dd2y);
      return {...round, entryKey, dev200: Number.isFinite(dev200) ? dev200 : null, dd2y: Number.isFinite(dd2y) ? dd2y : null,
        optionA: !repair && Number.isFinite(dev200) && dev200 >= 12 && Number.isFinite(dd2y) && dd2y > -3};
    });
  }

  function groupRoundEntries(entries) {
    const groups = {full: entries};
    for (const key of Object.keys(entryLabels)) {
      if (key === "full") continue;
      groups[key] = entries.filter(r => key === "option_a" ? r.optionA : r.entryKey.startsWith(key));
    }
    if (entries.some(r => r.entryKey === "unknown")) groups.unknown = entries.filter(r => r.entryKey === "unknown");
    return groups;
  }

  function yearSamples(rows) {
    const groups = {full: [], repair: [], trend: [], option_a: []};
    // 留足 200 日历史后，每 5 个交易日观察一次。用累计持仓日数识别全程未融资的窗口。
    const active = [0];
    for (const row of rows) active.push(active.at(-1) + Number(financingActive(row[3])));
    for (let i = 200; i + 252 < rows.length; i += 5) {
      const [date, strategy, base, stage] = rows[i];
      const end = rows[i + 252];
      const ex = (end[1] / strategy / (end[2] / base) - 1) * 100;
      const flat = active[i + 253] === active[i];
      const sample = {i, year: date.slice(0, 4), excess: flat || Math.abs(ex) <= 1e-6 ? 0 : ex};
      groups.full.push(sample);
      if (!financingActive(stage)) continue;
      const {dev200, dd2y} = observationAt(rows, i);
      if (dev200 < 0) groups.repair.push(sample);
      else if (dev200 < 12) groups.trend.push(sample);
      else if (dd2y > -3) groups.option_a.push(sample);
    }
    return groups;
  }

  // 按真实观察间隔计算纽维–韦斯特估计，最多滞后 50 周，不能把不同年份的稀疏样本首尾相接。
  function yearStructure(list, mean) {
    let nonOverlapping = 0, next = 0, variance = 0, covariance = 0;
    for (let j = 0; j < list.length; j++) {
      const {i, excess} = list[j];
      if (i >= next) { nonOverlapping++; next = i + 252; }
      variance += (excess - mean) ** 2;
      for (let k = j - 1; k >= 0 && i - list[k].i <= 250; k--) {
        covariance += (1 - (i - list[k].i) / 255) * (excess - mean) * (list[k].excess - mean);
      }
    }
    const hac = variance > 0 ? Math.min(list.length, list.length * variance / (variance + 2 * covariance)) : nonOverlapping;
    return {years: new Set(list.map(x => x.year)).size, nonOverlapping, hac};
  }

  function payoffStats(list, year = false) {
    const nRaw = list.length;
    if (!nRaw) return null;
    const sorted = list.map(r => r.excess).sort((a, b) => a - b);
    const quantile = p => {
      const k = (nRaw - 1) * p;
      return sorted[Math.floor(k)] + (sorted[Math.ceil(k)] - sorted[Math.floor(k)]) * (k % 1);
    };
    let wins = 0, losses = 0, sumWin = 0, sumLoss = 0;
    for (const x of sorted) {
      if (x > 0) { wins++; sumWin += x; }
      if (x < 0) { losses++; sumLoss -= x; }
    }
    const tail = sorted.slice(0, Math.max(1, Math.floor(nRaw / 10)));
    const ev = (sumWin - sumLoss) / nRaw;
    const omega = sumLoss ? sumWin / sumLoss : sumWin ? null : 0;
    return {
      nRaw, wins, losses, ties: nRaw - wins - losses, wr: wins * 100 / nRaw,
      muPos: sumWin / nRaw, muNeg: sumLoss / nRaw, ev, omega,
      avgWin: wins ? sumWin / wins : null, avgLoss: losses ? -sumLoss / losses : null,
      p20: quantile(.2), p50: quantile(.5), p80: quantile(.8),
      cvar10: tail.reduce((a, x) => a + x, 0) / tail.length,
      ...(year ? yearStructure(list, ev) : roundTiming(list, sumWin, -sumLoss, wins, omega)),
    };
  }

  function summarizeGroups(groups, year = false) {
    return Object.fromEntries(Object.entries(groups).map(([k, rows]) => [k, payoffStats(rows, year)]));
  }

  // Fallback calibration from the 2026-12-24 dividend-adjusted V3.2 two-tier ledger.
  function calibrated(nRaw, wins, ties, muPos, muNeg, p20, p50, p80, cvar10, ...sample) {
    const losses = nRaw - wins - ties;
    const common = {nRaw, wins, ties, losses, muPos, muNeg, p20, p50, p80, cvar10, wr: 100 * wins / nRaw,
      ev: muPos - muNeg, omega: muPos / muNeg, avgWin: muPos * nRaw / wins, avgLoss: -muNeg * nRaw / losses};
    if (sample.length === 3) {
      const [years, nonOverlapping, hac] = sample;
      return {...common, years, nonOverlapping, hac};
    }
    const [totalDays, winDays, avgDays, winAvgDays, lossAvgDays, durationRatio, winTimePct,
      annWinRate, annLossRate, annNetLogAlpha, annNetCagrAlpha] = sample;
    return {...common, totalDays, winDays, lossDays: totalDays - winDays, avgDays, winAvgDays, lossAvgDays,
      durationRatio, winTimePct, lossTimePct: Number((100 - winTimePct).toFixed(1)), annWinRate, annLossRate,
      annNetLogAlpha, annNetCagrAlpha, timeWeightedOmega: common.omega};
  }

  const switchBaseline = {
    alwaysStopped: {date: "2001-03-05", reason: "margin_call_liquidation", ratio: 130.25, minCollateral: 125.07},
    fullCalendarRelCagrPct: 5.55, leveredCalendarTimePct: 73.3, calendarYears: 39, yearsBehind: 11,
    onTimePct: 74.1, offTimePct: 25.9, onAvgSegDays: 152.4, offAvgSegDays: 54.9,
    onBaseCagr: 17.12, onBaseVol: 19.1, onStratCagr: 25.99, onStratVol: 29.6, onAddCagrPp: 8.87, onRelCagrPct: 7.57,
    offBaseCagr: 6.42, offBaseVol: 38.9, offStay65Cagr: 0.33, offStay65Vol: 64.3, offSaveCagrPp: 6.09, offTheoryDiffPp: -6.09,
  };
  const oddsBaseline = {
    dataSource: "baseline", priceBasis: "dividend_adjusted", asOfDate: "2026-12-24",
    priceBasisLabel: "离线标定 · V3.2 无量纲两档 · 分红复权 (2026-12-24)", switchRef: switchBaseline, maxDrawdown: -83.65,
    rounds: {
      full: calibrated(71, 42, 0, 4.419281788985023, 1.3414987200689912, -3.2845414667681623, 0.8191632565053721, 9.89048235663937, -6.229003796818611,
        10820, 9461, 152.4, 225.3, 46.9, 4.81, 87.4, 12.11, -25.6, 7.38, 7.66),
      repair_green: calibrated(28, 20, 0, 6.239209138453063, 0.4858688926101514, -0.8701900885556274, 1.2168694314943083, 14.118589129032001, -3.548317646145731,
        6077, 5763, 217, 288.1, 39.3, 7.34, 94.8, 11.07, -15.82, 9.68, 10.17),
      repair_red: calibrated(9, 2, 0, 0.5867317783855233, 3.067657624502996, -4.959340115441754, -4.095576483682133, -0.3320190368749536, -5.914451181157801,
        316, 98, 35.1, 49, 31.1, 1.57, 31, 19.68, -46.26, -25.81, -22.75),
      trend_green: calibrated(28, 16, 0, 4.332992105999165, 1.7249885987169875, -4.88033319130071, 1.2752494033011517, 10.011529191599587, -6.953014605950557,
        3817, 3018, 136.3, 188.6, 66.6, 2.83, 79.1, 14.68, -22.08, 6.99, 7.24),
      trend_red: calibrated(6, 4, 0, 2.0777976946340804, 0.9555801245352579, -1.8697990814012446, 2.0444789799266085, 3.560896335021735, -3.8636816658103026,
        610, 582, 101.7, 145.5, 14, 10.39, 95.4, 7.82, -74.79, 4.03, 4.11),
      repair: calibrated(37, 22, 0, 4.864282213031229, 1.1138715571246274, -1.7430528985542548, 0.3636546343843857, 10.008581121016867, -5.373982893113191,
        6393, 5861, 172.8, 266.4, 35.5, 7.51, 91.7, 11.22, -28.3, 7.93, 8.25),
      trend: calibrated(34, 20, 0, 3.9350166216406204, 1.5892106326849178, -3.6953610560760777, 1.2752494033011517, 6.433184850405739, -6.718646865041998,
        4427, 3600, 130.2, 180, 59.1, 3.05, 81.3, 13.57, -23.86, 6.58, 6.8),
      option_a: calibrated(12, 4, 0, 2.071167959985693, 1.9738145800239515, -3.5234261463562415, -1.2702117403744846, 2.7809045886736765, -6.249911383224881,
        533, 196, 44.4, 49, 42.1, 1.16, 36.8, 46.32, -25.67, 0.8, 0.8),
    },
    years: {
      full: calibrated(1948, 1453, 72, 6.911208886495024, 0.8865324841873047, -0.566681162849327, 5.425958429492084, 13.211010975836711, -6.7889544970975475,
        39, 39, 71.13827953303269),
      repair: calibrated(108, 93, 0, 8.780509735713277, 0.44598537995666376, 0.6892723833827087, 8.486384090825748, 14.178190653567055, -4.41638546511128,
        21, 19, 19.80290794282198),
      trend: calibrated(857, 636, 0, 6.235925646968398, 1.0738022705063632, -1.4084661247277817, 4.8127095027304945, 12.35815675775597, -7.569843671893876,
        37, 33, 45.20056657776822),
      option_a: calibrated(302, 212, 0, 5.4344274763839095, 1.4517007951042757, -2.1808774871142544, 4.078085616494443, 10.368065936161113, -9.746758172018794,
        25, 22, 29.233439226687157),
    },
  };

  const oddsCache = new WeakMap();

  function computeV32Stats(snapshot) {
    const margin = snapshot?.readings?.QQQ?.margin ?? snapshot?.margin ?? snapshot;
    const replay = margin?.extended_replay;
    if (!Array.isArray(replay?.rounds) || !replay.rounds.length || !Array.isArray(replay.decisions) ||
        !replay.decisions.length || !Array.isArray(replay.series) || !replay.series.length) return oddsBaseline;
    const cached = oddsCache.get(replay);
    if (cached && cached.annualRate === margin.annual_rate) return cached;
    const rows = replayRows(replay.series);
    const sw = computeSwitchEfficiency(rows, margin.annual_rate, {alwaysStopped: alwaysStopRecord(replay.comparisons)});
    const {included} = closedRoundReturns(replay.rounds);
    if (!sw || !included.length || included[0].returnBasis !== "log_rel") return oddsBaseline;
    const entries = classifyRoundEntries(included, rows, replay.decisions);
    const rounds = summarizeGroups(groupRoundEntries(entries));
    const years = summarizeGroups(yearSamples(rows), true);
    const priceBasis = replay.price_basis ?? margin.price_basis;
    const priceBasisLabel = priceBasis === "dividend_adjusted" ? "分红复权" : priceBasis === "price_only" ? "纯价格" : "价格基础未标注";
    const maxDrawdown = replay.summary?.v2?.max_drawdown ?? replay.v2?.max_drawdown;
    const stats = {dataSource: "snapshot", priceBasis, priceBasisLabel, asOfDate: rows.at(-1)[0],
      rounds, years, switchRef: sw, annualRate: margin.annual_rate, maxDrawdown: Number.isFinite(maxDrawdown) ? maxDrawdown : -83.65};
    oddsCache.set(replay, stats);
    return stats;
  }

  const signedText = (v, digits = 2) => (v < 0 ? "−" : v > 0 ? "+" : "") + Math.abs(v).toFixed(digits);
  const basisText = stats => stats.dataSource === "snapshot"
    ? `快照实算 · ${stats.priceBasisLabel} (${stats.asOfDate})` : stats.priceBasisLabel;

  function buildV32Odds(key, horizon, margin) {
    const stats = computeV32Stats(margin);
    const roundKey = stats.rounds[key] ? key : "full";
    const yearKey = key.startsWith("repair") ? "repair" : key.startsWith("trend") ? "trend" : key;
    const yearStats = stats.years.full ? stats.years : null;
    const roundMode = horizon !== "1y" || !yearStats;
    function estimate(groups, selected, year) {
      const group = groups[selected] ? selected : "full";
      const b = groups[group];
      const bucket = {...b, isFullBase: group === "full", nRawUnit: year ? "周" : "轮",
        neff: year ? b.hac : b.nRaw, neffUnit: year ? "有效样本" : "轮"};
      const adjusted = applyBayesianShrinkage(bucket, groups.full, year ? 20 : 10);
      // 分布与最差十分之一均使用同组历史结果，避免把收缩均值当成实际分位。
      const decile = x => Math.sign(x) * Math.round(Number(Math.abs(x).toFixed(2)) * 10) / 10;
      const groupLabel = (year ? yearLabels : entryLabels)[group];
      const sampleLabel = year ? `${b.nRaw.toLocaleString("zh-CN")} 周 · 跨 ${b.years} 年` :
        `${groupLabel.replace(/ \d+%(?:\/\d+%)?$/, "")} · ${b.nRaw} 轮`;
      const sampleNote = year
        ? `${groupLabel}：最多可拆出 ${b.nonOverlapping} 个不重叠的 1 年（扣除重叠后约等效 ${b.hac.toFixed(1)} 个独立样本）；共 ${b.wins} 赢、${b.ties} 平、${b.losses} 输，全程没借钱算平局不计胜。${group === "repair" ? "统计上仍无法确认它一定明显好于长期平均，请留出误差余地。" : ""}`
        : `${adjusted.confLabel}，共 ${b.wins} 赢、${b.losses} 输${b.ties ? `、${b.ties} 平` : ""}。${b.losses < 10 ? "历史上跑输的次数不多，赔率数字容易受下一次亏损影响。" : ""}`;
      return {...adjusted, group, groupLabel, sampleLabel, sampleNote, wins: b.wins, losses: b.losses, ties: b.ties,
        p20: decile(b.p20), p50: decile(b.p50), p80: decile(b.p80), cvar10: decile(b.cvar10),
        years: b.years, nonOverlapping: b.nonOverlapping, hac: b.hac};
    }
    const round = estimate(stats.rounds, roundKey, false);
    const year = yearStats && estimate(yearStats, yearKey, true);
    const time = stats.rounds[roundKey];
    const selected = roundMode ? round : year;
    const sw = stats.switchRef;
    const riskText = `注意：以上是相对纯底仓超额，不是本金盈亏。即使跑赢或打平底仓，本金仍可能大跌。V3.2 历史最大本金回撤 ${signedText(stats.maxDrawdown)}%（例如 2000-09 至 2001-09 相对仅落后 −0.8%，本金实亏 −69.1%）。`;
    return {
      ...selected, key: selected.group, dataSource: stats.dataSource, priceBasis: stats.priceBasis,
      priceBasisLabel: stats.priceBasisLabel, asOfDate: stats.asOfDate, sourceLabel: basisText(stats), riskText,
      maxDrawdown: stats.maxDrawdown, horizonMode: roundMode ? "round" : "1y", horizonLabel: roundMode ? "新开单轮历史" : "持仓运行 1 年",
      horizonNote: roundMode ? "每一笔从借钱开仓算到还钱结清，看比不借钱纯拿现货多赚多少。" :
        "照着规则开开关关干满整整 1 年，看 1 年后比纯拿现货多赚多少（不是单笔收益，也不能和另外两个账户的绝对涨幅直接比）。",
      rangeMin: roundMode ? -10 : -12, rangeMax: roundMode ? 18 : 24,
      timeMeta: {...time, roundEv: round.rawEv, roundOmega: round.rawOmega, roundCount: round.nRaw,
        switchRef: sw, switchSource: stats.dataSource === "snapshot" ? "series" : "baseline",
        fullCalendarRelCagrPct: sw.fullCalendarRelCagrPct, alwaysStopped: sw.alwaysStopped},
      altSummary: roundMode ? year : round,
    };
  }

  function v32Execution(snapshot, latest, blocked) {
    const plan = snapshot?.readings?.QQQ?.financing_plan;
    const usd = plan?.usd;
    if (latest.date === "预演示例") return "模拟高位新开，仅看历史结果。本周周检、溢价门禁和账本不变。";
    if (blocked || usd?.status === "off") return "本周禁开，空仓保持 0% 融资。已有仓位按主开关周检处理。";
    if (latest.state === "持有不新开" || usd?.status === "hold_only") return "本周仅允许持有，空仓不新开。";
    if (latest.state !== "可开" || plan?.start === false || snapshot?.error || !Number.isFinite(v32Number(latest.volatility))) {
      return "周检读数待确认，暂不新开。";
    }
    const cap = value => `${Number((value * 100).toFixed(2))}%`;
    const ready = item => Number.isFinite(item?.cap) && (!item.status || item.status === "ready");
    const dollar = ready(usd) ? `美元账户上限 ${cap(usd.cap)}` : "美元账户额度待周检确认，暂不新开";
    const funds = Object.values(snapshot?.premiums?.funds || {});
    const etfs = Object.entries(plan?.etfs || {});
    const waiting = funds.some(f => f?.state === "waiting") ||
      etfs.some(([, item]) => item?.status === "wait_premium" || item?.premium?.state === "waiting");
    const domestic = waiting ? "当前等待溢价确认" : etfs.length
      ? etfs.map(([code, item]) => `${code} ${ready(item) ? `上限 ${cap(item.cap)}` : item?.status === "blocked_premium" ? "溢价禁开" : "待确认"}`).join("、")
      : "额度待溢价门禁确认";
    return `${dollar}；人民币场内 ETF ${domestic}。`;
  }

  function v32Card(snapshot, horizon) {
    const qqq = snapshot?.readings?.QQQ || {};
    const latest = qqq.weekly?.at(-1) || qqq.history?.at(-1) || {};
    const dev200 = v32Number(latest.deviation), dd2y = v32Number(latest.drawdown);
    const vol20 = v32Number(latest.volatility), v32State = latest.state;
    const blocked = vol20 >= 30 || v32State === "关";
    const macroState = qqq.financing_plan?.macro?.state;
    const repair = typeof latest.repair === "boolean" ? latest.repair : latest.repair === undefined && dev200 < 0;
    const hot = !repair && Number.isFinite(dev200) && dev200 >= 12 && (!Number.isFinite(dd2y) || dd2y > -3);
    const light = ["red", "green"].includes(macroState) ? `_${macroState}` : "";
    const key = blocked || !v32State ? "full" : hot ? "option_a" : (repair ? "repair" : "trend") + light;
    const odds = buildV32Odds(key, horizon, qqq.margin);
    const optionAActive = key === "option_a" && v32State === "可开";
    const gray = v32State === "可开" && vol20 >= 25 && vol20 < 30;
    const risks = [];
    if (gray) {
      risks.push(`今日波动 ${vol20.toFixed(2)}%，距 30% 禁开线仅差 ${(30 - vol20).toFixed(2)} 个百分点。`);
      if (key === "repair_green" && dev200 < 0) {
        risks.push("原研究中，波动 25–30% 且年线下双绿修复的新开仅 4 次（最近一次在 2016-02），样本极少，切勿当成确定性信号。");
      }
    }
    if (key === "option_a") {
      risks.push(`${Number.isFinite(dd2y) ? "" : "缺少两年回撤，需核验是否高于 −3%。"}关于高位改开半档的历史检验目前还没有明确结论，仅作防追高提醒。`);
    }
    if (blocked) risks.push("全期基线只描述历史表现，不能据此新开。");
    const action = v32Execution(snapshot, latest, blocked);
    const regime = blocked ? (vol20 >= 30 ? "高波防守" : "周检关闭") : !v32State ? "等待周检读数" : entryLabels[key];
    const viz = {...odds, optionAActive, blocked, risks, vol20: Number.isFinite(vol20) ? vol20 : null,
      dev200: Number.isFinite(dev200) ? dev200 : null, dd2y: Number.isFinite(dd2y) ? dd2y : null,
      evLabel: odds.isFullBase ? "全期期望" : "期望（收缩后）",
      tone: blocked ? "danger" : gray || hot || odds.evVal < 0 ? "warn" : key === "full" ? "neutral" : "ok"};
    const stats = `${odds.horizonLabel} · ${viz.evLabel} ${signedText(odds.evVal)}% · Ω ${odds.omega?.toFixed(2) ?? "—"} · 胜率 ${odds.wr.toFixed(1)}%（${odds.sampleLabel}）`;
    return {id: "v32", account: "账户 A · 两融 V3.2", name: "两融 V3.2", regime, action, viz, stats,
      level: odds.sampleLabel, cioView: risks.join("") || odds.sampleNote};
  }

  function buildDynamicEvCards(snapshot, opts = {}) {
    // 2. Account B1 · V3.4 (Plan A2) QQQM Entry (27y 1,407-week rolling 1Y prior, Neff = 27.1 independent years)
    // 严格隔离旧 EV 分桶口径：45/65 历史分桶系基于原 odds_score 校准，绝不把 M35 混入旧分桶，且严禁 Number(null)===0！
    const qSys = snapshot?.qqqm_system || {};
    const qTowers = qSys.towers || {};
    const qObj = qTowers.objective_thermo || {};
    const qOdds = (typeof qTowers.odds_score === "number" && Number.isFinite(qTowers.odds_score)) ? qTowers.odds_score : null;
    const qM35 = (typeof qObj.m35_score === "number" && Number.isFinite(qObj.m35_score)) ? qObj.m35_score : null;
    const qReg = qTowers.regime || {};
    const qPanic = qSys.panic_accel?.active === true;
    const qMode = qReg.code || (qReg.id === "defense_36w" || qReg.id === "defense_24w" ? "R" : qReg.id === "normal_3w" || qReg.id === "normal_6w" || qReg.id === "green_6w" ? "G" : "");
    const qqqmPrior = {ev: 13.14, wr: 79.7, avgWin: 21.45, avgLoss: -19.43, p20: -0.3, p50: 14.2, p80: 29.0};
    let qqqmRegime = "待刷新";
    let qqqmLevel = "等待周五赔率塔读数";
    let qqqmCio = "闲钱建仓的核心是克服“买早了套牢、买晚了踏空”的内耗，按方案 A2 周锁节奏机械执行最省心。";
    let qqqmAction = "有新闲钱按周五锁定节奏纯时间买入，不猜底。";
    let qqqmTone = "neutral";
    let qqqmBucket = {
      ...qqqmPrior, rr: 1.10, nRaw: 1407, neff: 27.1, nRawUnit: "周", neffUnit: "独立年", isFullBase: true,
    };

    if (qMode === "G") {
      qqqmRegime = `绿灯顺风区（3 周 4 笔${qM35 !== null ? ` · 估值节奏位 ${qM35.toFixed(0)}` : qOdds !== null ? ` · 恐慌分 ${qOdds.toFixed(0)}` : ""}）`;
      qqqmLevel = `宏观与趋势双顺风水位（15.5 个独立年高置信验证，顺风加速入场区）`;
      qqqmCio = "我的判断：市场健康上行时慢慢拖反而白交等待成本。现在顺风胜率极高（收缩胜率超 85%），存量资金按方案 A2 直接 3 周 4 笔（每周 25%）干脆买进去，早日享受复利。";
      qqqmAction = "快买：首笔 25%，此后每周（每 5 交易日）买 25%。";
      qqqmTone = "ok";
      qqqmBucket = {
        ev: 17.61, wr: 87.1, avgWin: 22.20, avgLoss: -13.33, rr: 1.67,
        p20: 3.8, p50: 18.6, p80: 29.3, nRaw: 805, neff: 15.5, nRawUnit: "周", neffUnit: "独立年", isFullBase: false,
      };
    } else if (qMode === "R" && Number.isFinite(qOdds) && qOdds >= 65) {
      qqqmRegime = `防守深跌高赔率区（36 周 10 笔${qPanic ? " · 🔥恐慌双倍" : ""} · 赔率分 ${qOdds.toFixed(1)}）`;
      qqqmLevel = `中深跌高赔率建仓带（赔率分 ${qOdds.toFixed(1)}/100 已跌出便宜货，但历史仅 4.5 个独立年走过类似深坑）`;
      qqqmCio = qPanic
        ? "我的判断：当前防守期已触发 VIX ≥ 35 且回撤 ≥ 15% 极端恐慌双阈值——200 次安慰剂检验全胜的真抄底窗口！已有成交满 10 交易日冷却可提前双倍吃笔，其余仍守 36 周慢接护城河。"
        : "我的判断：跌到这里很多人会急着一把梭怕踏空，方案 A2 拉长到 36 周 10 笔按月慢买，把最倒霉的 P20 亏损从 −17% 进一步压缩至 −10.2%；只有真跌出 VIX≥35 且回撤≥15% 极端恐慌才提前双倍吃笔。";
      qqqmAction = qPanic
        ? "🔥 防守恐慌双倍吃笔激活：距上笔满 10 交易日可提前买双倍份额，余钱继续放短债吃息。"
        : "按月慢买（首笔 10%，每 20 交易日 10%），仅遇 VIX≥35 且回撤≥15% 满 10 日双倍吃笔。";
      qqqmTone = "warn";
      qqqmBucket = {
        ev: 13.44, wr: 72.3, avgWin: 27.63, avgLoss: -23.68, rr: 1.17,
        p20: -10.2, p50: 18.9, p80: 36.3, nRaw: 235, neff: 4.5, nRawUnit: "周", neffUnit: "独立年", isFullBase: false,
      };
    } else if (qMode === "R" && Number.isFinite(qOdds) && qOdds < 45) {
      qqqmRegime = `防守高位破位区（36 周 10 笔${qPanic ? " · 🔥恐慌双倍" : ""} · 赔率分 ${qOdds.toFixed(1)}）`;
      qqqmLevel = `高位刚破位危险水位（赔率分仅 ${qOdds.toFixed(1)}/100，估值与跌幅均未消化充分）`;
      qqqmCio = "我的判断：这是最容易在半山腰接飞刀的位置！方案 A2 将子弹进一步拉长至 36 周 10 笔（首笔仅 10% 试水），绝不在高位破位初期打光弹药。";
      qqqmAction = "严守 36 周按月慢接（每笔 10%），绝不提前打光子弹。";
      qqqmTone = "danger";
      qqqmBucket = {
        ev: -0.24, wr: 64.1, avgWin: 13.35, avgLoss: -24.45, rr: 0.55,
        p20: -22.1, p50: 4.2, p80: 15.3, nRaw: 281, neff: 5.4, nRawUnit: "周", neffUnit: "独立年", isFullBase: false,
      };
    } else if (qMode === "R") {
      qqqmRegime = `防守中度回调区（36 周 10 笔${qPanic ? " · 🔥恐慌双倍" : ""}${Number.isFinite(qOdds) ? " · 赔率分 " + qOdds.toFixed(1) : ""}）`;
      qqqmLevel = `中度回调过渡水位（赔率逐步改善，但趋势仍未翻多）`;
      qqqmCio = "我的判断：现在不上不下，稳步按 36 周 10 笔按月慢买积累筹码；若出现极端恐慌（VIX≥35 且回撤≥15%）自动触发双倍吃笔，若站稳年线全绿则自动切回 3 周快买。";
      qqqmAction = "按月慢买（每 20 交易日 10%），待站稳 MA200−2% 且双灯绿后自动切回 3 周快买。";
      qqqmTone = "warn";
      qqqmBucket = {
        ev: 14.13, wr: 81.4, avgWin: 19.67, avgLoss: -10.14, rr: 1.94,
        p20: 2.9, p50: 14.0, p80: 29.0, nRaw: 86, neff: 1.7, nRawUnit: "周", neffUnit: "独立年", isFullBase: false,
      };
    }
    const qqqmShrunk = applyBayesianShrinkage(qqqmBucket, qqqmPrior, 6);
    const qqqmStats = `收缩 1Y EV ${qqqmShrunk.evVal >= 0 ? "+" : ""}${qqqmShrunk.evVal.toFixed(1)}% · Ω ${qqqmShrunk.omega.toFixed(2)} · 胜率 ${qqqmShrunk.wr}%（原始 ${qqqmShrunk.rawEv >= 0 ? "+" : ""}${qqqmShrunk.rawEv.toFixed(1)}% · ${qqqmShrunk.nRaw}周 / Neff=${qqqmShrunk.neff}独立年）`;
    const qqqmViz = {
      ...qqqmShrunk,
      tone: qqqmTone,
      evLabel: qqqmShrunk.isFullBase ? "1年基准期望 EV" : "收缩 1年期望 EV",
      rangeMin: -36,
      rangeMax: 48,
      oddsScore: qOdds !== null ? Number(qOdds.toFixed(1)) : null,
      m35Score: qM35 !== null ? Number(qM35.toFixed(1)) : null,
      lockedMode: qMode,
      scaleLabel: "原恐慌赔率水位尺（45 / 65 分界）",
    };

    // 3. Account B2 · SMH (20% flat tax, 25y 1,228-week real empirical prior)
    const semi = snapshot?.semiconductor || {};
    const sm = semi.metrics || {};
    const sSig = semi.signal?.state || "";
    const sDev = Number(sm.dev200);
    const sDd = Number(sm.dd_252 ?? sm.dd_ath);
    const sVol = Number(sm.vol20);
    const smhPrior = {ev: 19.61, wr: 68.7, avgWin: 36.80, avgLoss: -18.12, muPos: 25.28, muNeg: 5.67, p20: -8.9, p50: 18.2, p80: 47.4};
    let smhRegime = "待刷新";
    let smhLevel = "等待最新半导体收盘读数";
    let smhCio = "在 20% 扁平资本利得税下，频繁波段几乎全是给税务局打工，核心纪律是低换手拿住周期红利。";
    let smhAction = "20% 扁平税下优先低换手持有，蓝灯仅动账户外新钱。";
    let smhTone = "neutral";
    let smhBucket = {
      ...smhPrior, rr: 2.03, nRaw: 1228, neff: 25.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: true,
    };

    if (Number.isFinite(sVol) && sVol >= 45 && Number.isFinite(sDd) && sDd <= -25) {
      smhRegime = `深跌高波踩踏区（回撤 ${sDd.toFixed(1)}% · Vol ${sVol.toFixed(1)}%）`;
      smhLevel = `极端踩踏高波水位（回撤 ${sDd.toFixed(1)}% 且波动高达 ${sVol.toFixed(1)}%，市场正在暴力出清筹码）`;
      smhCio = "我的判断：挤完小样本水分后未来 1 年稳健期望仍有 +24.5%（Ω 4.04），所以我态度很明确——手里筹码绝不割肉！但 92% 的剧烈波动说明血还没止住（历史半年内常再摔 15%+），现在抄底极易挨打，安心装死等波动回落到 45% 以下蓝灯再动账户外新钱。";
      smhAction = "彻底装死拿住底仓：不割肉、不抄底，静待 Vol < 45% 蓝灯亮起。";
      smhTone = "warn";
      smhBucket = {
        ev: 29.47, wr: 71.4, avgWin: 55.95, avgLoss: -36.64, muPos: 39.95, muNeg: 10.48, rr: 1.53,
        p20: -35.2, p50: 41.7, p80: 66.2, nRaw: 112, neff: 6.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: false,
      };
    } else if (Number.isFinite(sDev) && sDev >= 40) {
      smhRegime = `极端泡沫区（dev200 +${sDev.toFixed(1)}% ≥ +40%）`;
      smhLevel = `极热泡沫透支水位（超年线 +${sDev.toFixed(1)}%，未来 1 年中位数大幅塌陷至 +6% 附近）`;
      smhCio = "我的判断：半导体已涨到极度拥挤区，此时继续满载仓位的风险远大于收益。虽然卖出要交 20% 税，但若仓位已超家庭风控红线，此刻是为了保命主动削峰的唯一合理窗口。";
      smhAction = "若仓位超家庭安全红线，可为控风险削峰回 12% 安全线。";
      smhTone = "danger";
      smhBucket = {
        ev: 13.49, wr: 62.7, avgWin: 31.08, avgLoss: -16.09, muPos: 19.49, muNeg: 6.00, rr: 1.93,
        p20: -16.0, p50: 6.2, p80: 43.6, nRaw: 51, neff: 6.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: false,
      };
    } else if (sSig === "blue") {
      smhRegime = `深跌企稳蓝灯区（Vol ${Number.isFinite(sVol) ? sVol.toFixed(1) + "%" : "<45%"}）`;
      smhLevel = `深跌止血后的黄金击球水位（恐慌退潮 Vol < 45%，历史 Ω 高达 5.3+）`;
      smhCio = "我的判断：这是半导体最难得的高胜算窗口——跌得够深且不再乱蹦。但请牢记 20% 扁平税铁律：只用账户外新钱分批捡便宜，千万别卖掉浮盈 QQQ 来换仓，白白交税反而跑输纯持有。";
      smhAction = "只用账户外新钱分批补仓，严禁卖浮盈 QQQ 换仓（防 20% 双向税耗）。";
      smhTone = "ok";
      smhBucket = {
        ev: 27.88, wr: 79.7, avgWin: 41.68, avgLoss: -26.26, muPos: 33.22, muNeg: 5.33, rr: 1.59,
        p20: 0.0, p50: 30.3, p80: 57.2, nRaw: 64, neff: 6.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: false,
      };
    } else if (Number.isFinite(sDev) && sDev >= 5) {
      smhRegime = `主升巡航区（dev200 +${sDev.toFixed(1)}%）`;
      smhLevel = `高置信主升肥肉段（20 个独立年验证，Ω 5.58 属全周期最舒服的持仓区间）`;
      smhCio = "我的判断：千万别手痒“涨了 15% 就想落袋为安”！PREREG 26 年实证早已证明，在 +5%~+30% 主升段中途卖出会让你既白交 20% 税、又卖飞后半段主升浪，安心躺赢才是大智慧。";
      smhAction = "躺赢不卖！切勿在 +5%~+30% 主升段中途过早减仓白交 20% 税。";
      smhTone = "ok";
      smhBucket = {
        ev: 21.00, wr: 69.2, avgWin: 36.40, avgLoss: -13.60, muPos: 25.19, muNeg: 4.19, rr: 2.68,
        p20: -6.4, p50: 22.0, p80: 46.2, nRaw: 613, neff: 20.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: false,
      };
    } else if (Number.isFinite(sDev)) {
      smhRegime = `均线下弱势观察区（dev200 ${sDev.toFixed(1)}%）`;
      smhLevel = `均线下磨底震荡水位（20 个独立年验证，涨跌拉锯较耗心态）`;
      smhCio = "我的判断：虽然短期走势磨人，但长周期期望依然是正的（+16.7% · Ω 3.4）。此时折腾换仓毫无意义，稳拿底仓等下一轮半导体周期抬头即可。";
      smhAction = "稳拿底仓不瞎动，等待波动率与均线企稳信号。";
      smhTone = "neutral";
      smhBucket = {
        ev: 15.89, wr: 66.7, avgWin: 35.01, avgLoss: -22.40, muPos: 23.35, muNeg: 7.46, rr: 1.56,
        p20: -13.0, p50: 13.6, p80: 43.5, nRaw: 490, neff: 20.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: false,
      };
    }
    const smhShrunk = applyBayesianShrinkage(smhBucket, smhPrior, 6);
    const smhStats = `收缩 1Y EV ${smhShrunk.evVal >= 0 ? "+" : ""}${smhShrunk.evVal.toFixed(1)}% · Ω ${smhShrunk.omega.toFixed(2)} · 胜率 ${smhShrunk.wr}%（原始 ${smhShrunk.rawEv >= 0 ? "+" : ""}${smhShrunk.rawEv.toFixed(1)}% · ${smhShrunk.nRaw}周 / Neff=${smhShrunk.neff}独立年）`;
    const smhViz = {
      ...smhShrunk,
      tone: smhTone,
      evLabel: smhShrunk.isFullBase ? "1年基准期望 EV" : "收缩 1年期望 EV",
      rangeMin: -46,
      rangeMax: 78,
      dev200: Number.isFinite(sDev) ? Number(sDev.toFixed(1)) : null,
      vol20: Number.isFinite(sVol) ? Number(sVol.toFixed(1)) : null,
      scaleLabel: "SMH 均线水位尺（+5%主升 / +40%极热）",
    };

    return [
      v32Card(snapshot, opts.v32Horizon),
      {id: "qqqm", account: "账户 A · 建仓 V3.3", regime: qqqmRegime, level: qqqmLevel, cioView: qqqmCio, stats: qqqmStats, action: qqqmAction, viz: qqqmViz},
      {id: "smh", account: "账户 B · SMH (20%税)", regime: smhRegime, level: smhLevel, cioView: smhCio, stats: smhStats, action: smhAction, viz: smhViz},
    ];
  }

  function buildForwardMarketLens(snapshot, analogsRoot) {
    // Pillar 1: Grinold-Kroner Supply-Side 5Y Valuation Anchor (QQQ Forward P/E + 10Y Treasury)
    const qFwdObj = snapshot?.forward_valuation?.markets?.find?.(m => m.symbol === "QQQ")
      || snapshot?.readings?.QQQ?.forward
      || null;
    const fwdHist = Array.isArray(qFwdObj?.history) ? qFwdObj.history : [];
    const latestFwd = fwdHist.at(-1) || {};
    const fwdPe = Number(qFwdObj?.pe ?? latestFwd.pe);
    const rank5y = Number(qFwdObj?.rank5y ?? latestFwd.rank5y);
    const fullRank = Number(qFwdObj?.fullRank);
    const median5y = Number(qFwdObj?.median5y);
    let fullMedian = 20.4;
    if (fwdHist.length >= 20) {
      const pes = fwdHist.map(x => Number(x?.pe)).filter(v => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
      if (pes.length) fullMedian = Number(pes[Math.floor((pes.length - 1) * 0.5)].toFixed(2));
    }

    const rootAnalogs = analogsRoot || (typeof window !== "undefined" ? window.wealthGuideAnalogs : null);
    const rawRf = Number(rootAnalogs?.assets?.NDX?.current?.dgs10 ?? snapshot?.macro?.dgs10);
    const rf10y = Number.isFinite(rawRf) && rawRf > 0 ? Number(rawRf.toFixed(2)) : null;

    let valuation = null;
    if (Number.isFinite(fwdPe) && fwdPe > 0) {
      const m5 = Number.isFinite(median5y) && median5y > 0 ? median5y : 24.25;
      const peTarget = Number((0.5 * fullMedian + 0.5 * m5).toFixed(2));
      const cashYield = 1.4; // Conservative NDX dividend (~0.6%) + net buyback (~0.8%)
      const epsGrowth = 8.5; // Conservative nominal EPS growth (~2.5% inflation + 6.0% real)
      const calcReprice = target => Math.max(-12, Math.min(12, ((target / fwdPe) ** (1 / 5) - 1) * 100));
      const reprice5y = Number(calcReprice(peTarget).toFixed(1));
      const expected5y = Number((cashYield + epsGrowth + reprice5y).toFixed(1));
      const expected5yLow = Number((cashYield + epsGrowth + calcReprice(fullMedian)).toFixed(1));
      const expected5yHigh = Number((cashYield + epsGrowth + calcReprice(m5)).toFixed(1));
      const earningsYield = Number((100 / fwdPe).toFixed(2));
      const staticSpread = rf10y !== null ? Number((earningsYield - rf10y).toFixed(2)) : null;
      const erp5y = rf10y !== null ? Number((expected5y - rf10y).toFixed(1)) : null;

      let tone = "neutral";
      let regime = "估值合理中性带";
      let opinion = `当前 QQQ 前瞻 P/E ${fwdPe.toFixed(1)}x 贴近历史中枢（目标锚 ${peTarget.toFixed(1)}x），未来 5 年主要赚取盈利增长与分红回购的稳健钱（约 +${expected5y.toFixed(1)}%/年）。`;
      if ((Number.isFinite(rank5y) && rank5y <= 15) || reprice5y >= 2.5) {
        tone = "ok";
        regime = "低估安全垫 · 估值修复顺风";
        opinion = `我的判断：前瞻 P/E 已跌至 ${fwdPe.toFixed(1)}x（近 5 年 ${Number.isFinite(rank5y) ? rank5y.toFixed(1) + "%" : "极低"} 分位${Number.isFinite(fullRank) ? ` · 全史 ${fullRank.toFixed(0)}% 分位` : ""}），给未来 5 年腾出了约 +${reprice5y.toFixed(1)}%/年的估值修复顺风（总供给侧期望 ~+${expected5y.toFixed(1)}%/年）。${rf10y !== null && rf10y >= 4.5 ? `眼下唯一压着股价没立刻起飞的，是高达 ${rf10y.toFixed(2)}% 的 10 年美债利率——属于长线很香、短线受高利率压制的耐心博弈。` : "中长期估值赔率非常厚实，现货底仓值得坚定拿住。"}`;
      } else if ((Number.isFinite(rank5y) && rank5y >= 80) || reprice5y <= -2.5) {
        tone = "danger";
        regime = "估值透支区 · 均值回归逆风";
        opinion = `我的判断：前瞻 P/E 高达 ${fwdPe.toFixed(1)}x（近 5 年 ${Number.isFinite(rank5y) ? rank5y.toFixed(0) + "%" : "高位"} 分位），估值回归会倒扣约 ${reprice5y.toFixed(1)}%/年，将未来 5 年供给侧合理期望压低至 +${expected5y.toFixed(1)}%/年${rf10y !== null ? `（对照 10Y 美债 ${rf10y.toFixed(2)}% 性价比变薄）` : ""}。此时切忌盲目追高加满杠杆。`;
      }

      valuation = {
        date: qFwdObj?.date || latestFwd.date || "",
        fwdPe: Number(fwdPe.toFixed(2)),
        rank5y: Number.isFinite(rank5y) ? Number(rank5y.toFixed(2)) : null,
        fullRank: Number.isFinite(fullRank) ? Number(fullRank.toFixed(1)) : null,
        fullMedian,
        median5y: Number(m5.toFixed(2)),
        peTarget,
        cashYield,
        epsGrowth,
        reprice5y,
        expected5y,
        expected5yLow: Math.min(expected5yLow, expected5yHigh),
        expected5yHigh: Math.max(expected5yLow, expected5yHigh),
        earningsYield,
        rf10y,
        staticSpread,
        erp5y,
        tone,
        regime,
        opinion,
      };
    }

    // Pillar 2: Forward Option Implied Volatility Curve (VIX / VIX3M / VVIX vs QQQ Realized Vol20)
    const vs = snapshot?.vol_stress || {};
    const vix = v32Number(vs?.series?.vix?.value);
    const vix3m = v32Number(vs?.series?.vix3m?.value);
    const vvix = v32Number(vs?.series?.vvix?.value);
    const ratio = Number.isFinite(v32Number(vs?.ratio))
      ? Number(vs.ratio)
      : (Number.isFinite(vix) && Number.isFinite(vix3m) && vix3m > 0 ? Number((vix / vix3m).toFixed(3)) : null);
    const qqq = snapshot?.readings?.QQQ || {};
    const rvDaily = v32Number(qqq.history?.at(-1)?.volatility);
    const rvWeekly = v32Number(qqq.weekly?.at(-1)?.volatility);
    const rv20 = Number.isFinite(rvDaily) ? Number(rvDaily.toFixed(1)) : (Number.isFinite(rvWeekly) ? Number(rvWeekly.toFixed(1)) : null);

    let options = null;
    if (Number.isFinite(vix) && vix > 0) {
      const qqqBetaVol = 1.25; // Empirical NDX/SPX implied volatility beta
      const ivQqq30 = Number((vix * qqqBetaVol).toFixed(1));
      const ivQqq90 = Number.isFinite(vix3m) ? Number((vix3m * qqqBetaVol).toFixed(1)) : null;
      const volSpread = rv20 !== null ? Number((ivQqq30 - rv20).toFixed(1)) : null;
      const termInverted = ratio !== null && ratio >= 1;
      let tone = "neutral", regime = "期权与实测波动对照";
      if (volSpread !== null && volSpread <= -8 && !termInverted) {
        tone = "warn";
        regime = "期权定价显著低于近期实测波动（负 VRP）";
      } else if ((ratio !== null && ratio >= 1.05) || (Number.isFinite(vvix) && vvix >= 115) || vix >= 32) {
        tone = "danger";
        regime = "期权短期风险警报";
      } else if (vix < 15 && (volSpread === null || volSpread >= 2)) {
        tone = "warn";
        regime = "期权隐含波动偏低";
      }
      const shortTag = regime;
      const opinion = `1.25×VIX 是基于标普 VIX 的经验换算近似值，并非 QQQ 真实期权隐含波动。30 天估值约 ${ivQqq30.toFixed(1)}%${volSpread === null ? "" : `，与近期实测相差 ${signedText(volSpread, 1)} 个百分点`}。价差不能预示波动必然回落。`;

      options = {
        date: vs?.series?.vix?.date || "",
        vix: Number(vix.toFixed(2)),
        vix3m: Number.isFinite(vix3m) ? Number(vix3m.toFixed(2)) : null,
        ratio,
        vvix: Number.isFinite(vvix) ? Number(vvix.toFixed(1)) : null,
        rv20,
        rvWeekly: Number.isFinite(rvWeekly) ? Number(rvWeekly.toFixed(1)) : null,
        ivQqq30,
        ivQqq90,
        volSpread,
        termInverted,
        tone,
        regime,
        shortTag,
        opinion,
      };
    }

    const memoParts = [];
    if (valuation) {
      memoParts.push(`供给侧 5Y 锚 +${valuation.expected5y.toFixed(1)}%/年（QQQ 前瞻 P/E ${valuation.fwdPe.toFixed(1)}x · 5年分位 ${valuation.rank5y !== null ? valuation.rank5y.toFixed(1) + "%" : "—"}${valuation.rf10y !== null ? ` · 10Y美债 ${valuation.rf10y.toFixed(2)}%` : ""}）`);
    }
    if (options) {
      memoParts.push(`期权定态：${options.regime}（RV20 ${options.rv20 !== null ? options.rv20.toFixed(1) + "%" : "—"} → 按 1.25×标普 VIX 估算 30 日波动，非 QQQ 实际隐波  ${options.ivQqq30.toFixed(1)}% · VIX/VIX3M ${options.ratio !== null ? options.ratio.toFixed(3) : "—"}）`);
    }

    return {
      ready: Boolean(valuation || options),
      valuation,
      options,
      memoLine: memoParts.length ? memoParts.join(" ｜ ") : null,
    };
  }

  function buildMarginGeometricKellyModel(snapshot, forwardLens = null, opts = {}) {
    const lens = forwardLens || buildForwardMarketLens(snapshot);
    const qqq = snapshot?.readings?.QQQ || {};
    const liveDailyVol = v32Number(qqq.history?.at(-1)?.volatility);
    const liveWeeklyVol = v32Number(qqq.weekly?.at(-1)?.volatility);
    const hasLiveVol = liveDailyVol > 0 || liveWeeklyVol > 0;
    const liveVolPct = liveDailyVol > 0 ? Number(liveDailyVol.toFixed(1))
      : (liveWeeklyVol > 0 ? Number(liveWeeklyVol.toFixed(1)) : 22.0);
    const optVolPct = Number.isFinite(lens?.options?.ivQqq30) ? Number(lens.options.ivQqq30.toFixed(1)) : 25.5;
    const calmVolPct = 20.0;

    const scenario = opts.scenario || "live";
    let volPct = liveVolPct;
    let scenarioLabel = `今日实测波动 (${liveVolPct.toFixed(1)}%)`;
    if (Number.isFinite(opts.volPct) && opts.volPct > 1) {
      volPct = opts.volPct;
      scenarioLabel = `自定义波动 (${volPct.toFixed(1)}%)`;
    } else if (scenario === "option") {
      volPct = optVolPct;
      scenarioLabel = `期权前瞻定价 (~${optVolPct.toFixed(1)}%)`;
    } else if (scenario === "calm") {
      volPct = calmVolPct;
      scenarioLabel = `顺风低波常景 (${calmVolPct.toFixed(1)}%)`;
    }

    // 历史算术收益与五年估值锚各占一半。
    const histMuBase = 15.5;
    const valAnchor5y = Number(lens?.valuation?.expected5y);
    const muPct = Number.isFinite(opts.muPct) ? opts.muPct : Number(Math.max(6, Math.min(20,
      Number.isFinite(valAnchor5y) ? (0.5 * histMuBase + 0.5 * valAnchor5y) : 15.0
    )).toFixed(1));

    const rawRate = Number(qqq.margin?.annual_rate);
    const ratePct = Number.isFinite(opts.ratePct) ? opts.ratePct : Number.isFinite(rawRate) && rawRate > 0
      ? Number((rawRate < 0.5 ? rawRate * 100 : rawRate).toFixed(2))
      : 2.80;

    const mu = muPct / 100, r = ratePct / 100, sig2 = (volPct / 100) ** 2;
    const fullKellyL = Math.max(0, (mu - r) / sig2);
    const fullKellyMarginPct = Math.max(0, fullKellyL - 1) * 100;
    const halfKellyMarginPct = fullKellyMarginPct / 2;
    const safeCapPct = Math.min(75, Math.round(halfKellyMarginPct));
    const flipVol = m => Math.sqrt(Math.max(0, (mu - r) / (1 + m / 2))) * 100;
    const flipVol75Pct = flipVol(.75), flipVol70Pct = flipVol(.70), flipVol60Pct = flipVol(.60), flipVol0Pct = flipVol(0);
    const flipMu75Pct = (r + (1 + .75 / 2) * sig2) * 100;
    const rawBaseG = (mu - .5 * sig2) * 100;
    const evalAt = (marginPct, name, role) => {
      const m = marginPct / 100, L = 1 + m;
      const gross = L * mu * 100, interest = m * r * 100, drag = .5 * L * L * sig2 * 100;
      const rawG = gross - interest - drag;
      const delta = rawG - rawBaseG;
      const beatsBase = marginPct === 0 || delta > 1e-9;
      const tied = Math.abs(delta) <= 1e-9;
      const deltaText = tied ? "0.00" : Math.abs(delta) < .005 ? `${delta < 0 ? "−" : "+"}<0.005` : signedText(delta);
      return {marginPct, name, role, L, gross, interest, drag, g: Number(rawG.toFixed(2)),
        cagrEq: Number((Math.expm1(rawG / 100) * 100).toFixed(2)),
        deltaVsBase: tied ? 0 : delta, deltaText, beatsBase, tied};
    };
    const tiers = [
      evalAt(0, "0% 纯底仓", "无融资基准"),
      evalAt(40, "40% 红灯拉开", "红灯趋势"),
      evalAt(60, "60% 趋势拉开", "双绿趋势"),
      evalAt(70, "70% 趋势压紧", "双绿趋势"),
      evalAt(75, "75% 修复档", "双绿修复"),
    ];
    const halfKellyTier = !tiers.some(t => t.marginPct === safeCapPct)
      ? evalAt(safeCapPct, `${safeCapPct}% 半凯利参考`, "仅供压力测试") : null;
    const displayTiers = halfKellyTier ? [...tiers, halfKellyTier].sort((a, b) => a.marginPct - b.marginPct) : tiers;
    const curve = Array.from({length: 31}, (_, i) => evalAt(i * 5));
    const positive = tiers.slice(1);
    const allLose = positive.every(t => !t.beatsBase && !t.tied);
    const winners = positive.filter(t => t.beatsBase);
    const best = tiers.reduce((a, b) => b.deltaVsBase > a.deltaVsBase ? b : a);
    const tone = allLose || fullKellyL <= 1 ? "danger" : winners.length === positive.length && best.marginPct === 75 ? "ok" : "warn";
    const statusBadge = tone === "danger"
      ? fullKellyL <= 1 ? "风浪太大 · 模型下 0% 理论最优" : "风浪太大 · 不借钱（0%）最划算"
      : `当前风浪下 ${best.marginPct}% 档增速最高 · ${winners.length} 个融资档跑赢纯现货`;
    const results = positive.map(t => {
      const direction = t.tied ? "打平" : t.beatsBase ? (t.deltaVsBase < .2 ? "微弱跑赢" : "跑赢") :
        (t.deltaVsBase > -.2 ? "略跑输" : "跑输");
      return `${t.marginPct}% 档${direction}（${t.deltaText} pp/年）`;
    }).join("，");
    const cioVerdict = `假设未来一直维持 ${volPct.toFixed(1)}% 风浪（预期收益 ${muPct.toFixed(1)}%、年息 ${ratePct.toFixed(2)}%），对比不借钱纯拿现货：${results}。`;
    const flipNote = `敏感度提醒：只要风浪降到 ${flipVol75Pct.toFixed(2)}% 以下，或预期收益升到 ${flipMu75Pct.toFixed(2)}% 以上，75% 档就会反转为跑赢现货。70% 档的临界风浪为 ${flipVol70Pct.toFixed(2)}%，60% 档为 ${flipVol60Pct.toFixed(2)}%。风浪超过 ${flipVol0Pct.toFixed(2)}% 后借多少钱都不划算。`;
    const disclaimer = "仅供假设风浪不变时的压力参考，不构成第二套仓位规则；全站唯一执行额度以本周主开关周检和场内溢价门禁为准。";
    const memoLine = `模型半凯利参考 ${safeCapPct}%（75% 封顶）。${cioVerdict}${flipNote}${disclaimer}`;
    return {scenario, scenarioLabel, hasLiveVol, liveVolPct, optVolPct, calmVolPct, volPct, muPct, ratePct,
      fullKellyL, fullKellyMarginPct, halfKellyMarginPct, safeCapPct, flipVol75Pct, flipVol70Pct, flipVol60Pct, flipVol0Pct, flipMu75Pct,
      tiers, halfKellyTier, displayTiers, curve, tone, statusBadge, cioVerdict, flipNote, disclaimer, memoLine};
  }

  function buildCioAdvisoryBrief(snapshot, cards, isPreviewOptA = false, forwardLens = null) {
    const lens = forwardLens || buildForwardMarketLens(snapshot);
    const val = lens?.valuation;
    const opt = lens?.options;
    const v32 = cards?.[0]?.viz || {};
    const qqqm = cards?.[1]?.viz || {};
    const smh = cards?.[2]?.viz || {};
    const fwdText = val
      ? `QQQ 前瞻 P/E ${val.fwdPe.toFixed(1)}x（近 5 年 ${val.rank5y !== null ? val.rank5y.toFixed(1) + "%" : "—"} 分位，供给侧 5 年年化锚 +${val.expected5y.toFixed(1)}%/年）`
      : "";
    const optCoolHint = opt?.volSpread <= -8 && !opt.termInverted ? `；${opt.regime}，仅为标普 VIX 经验换算` : "";

    if (isPreviewOptA || v32.optionAActive) {
      return {
        tone: "warn", badge: "高位新开 · 研究提示",
        headline: "高位追涨的历史样本少，选项 A 暂无明确结论",
        levelSummary: `偏离年线 +${v32.dev200 ?? 14}%，两年回撤${Number.isFinite(v32.dd2y) ? signedText(v32.dd2y) + "%" : "待核验"}。`,
        advice: "选项 A 仅作情景对照，不调整融资额度。执行看本周主开关和场内溢价门禁。",
      };
    }

    const volHigh = Number.isFinite(v32.vol20) && v32.vol20 >= 30;
    const cheapVal = val && val.rank5y !== null && val.rank5y <= 20;
    const smhRbp = typeof window !== "undefined" ? window.wealthGuideAnalogs?.assets?.SMH?.mahalanobis_rbp : null;
    const smhNovelHint = smhRbp?.reliability?.turbulence_pct >= 90 && smhRbp?.horizons?.d120?.crash_prob
      ? `，马氏核亦提示 SMH 处历史 ${smhRbp.reliability.turbulence_pct.toFixed(0)}% 高动荡盲区（未来 120 日 ≤${smhRbp.crash_thr}% 概率 ${smhRbp.horizons.d120.crash_prob.toFixed(1)}%）`
      : "";
    if (volHigh && (cheapVal || (qqqm.oddsScore !== null && qqqm.oddsScore >= 65) || (qqqm.m35Score !== null && qqqm.m35Score >= 65))) {
      const qLockedPaceTxt = qqqm.lockedMode === "G"
        ? "闲钱按周锁 3 周 4 笔每周执行"
        : qqqm.lockedMode === "R"
          ? "闲钱按周锁 36 周 10 笔按月慢接"
          : "闲钱按系统周锁核验节奏";
      const rvDay = (typeof opt?.rv20 === "number" && Number.isFinite(opt.rv20)) ? opt.rv20 : null;
      const rvWeek = (typeof v32.vol20 === "number" && Number.isFinite(v32.vol20)) ? v32.vol20 : null;
      const volSplitTxt = rvDay !== null && rvWeek !== null && rvDay < 30 && rvWeek >= 30
        ? `上周周检锁定波动仍高（${rvWeek.toFixed(1)}%），但最新日收盘波动已回落至 ${rvDay.toFixed(1)}%（待下次正式周检收盘确认解锁）`
        : `眼下 QQQ 实测波动仍高达 ${(rvWeek ?? rvDay)?.toFixed(1) ?? "—"}%`;
      const valScoreTxt = qqqm.m35Score !== null ? `估值节奏位 M35=${qqqm.m35Score}` : `原恐慌分 ${qqqm.oddsScore ?? "—"}`;
      return {
        tone: "warn",
        badge: "高波观察期 · 等待周检",
        headline: "市场风浪仍大，两融正式周检尚未解锁",
        levelSummary: `${fwdText ? fwdText + "、" : ""}${valScoreTxt} 均指向偏低估值带${optCoolHint}；不过 ${volSplitTxt}（SMH ${smh.vol20?.toFixed(0) ?? "—"}%${smhNovelHint}），高利率（${val?.rf10y ? val.rf10y.toFixed(2) + "%" : "高美债"}）仍在压制节奏。`,
        advice: `现货与融资分开处理。${qLockedPaceTxt}，两融新开额度仍是 0%，等待正式周检。`,
      };
    }

    if (v32.tone === "ok" && qqqm.tone === "ok") {
      return {
        tone: "ok", badge: "两融与建仓分别核对",
        headline: "周检允许新开时，仍需核对账户额度和溢价",
        levelSummary: `${fwdText}。${cards[0].regime}，周检波动 ${v32.vol20?.toFixed(1) ?? "待确认"}%。`,
        advice: cards[0].action,
      };
    }

    return {
      tone: "accent",
      badge: "震荡分化观察期 · 纪律优先",
      headline: "三账户所处周期水位分化，宜各守纪律、忌情绪串台",
      levelSummary: `${fwdText ? fwdText + "；" : ""}V3.2（${cards?.[0]?.regime || "—"}）、V3.3（${cards?.[1]?.regime || "—"}）与 SMH（${cards?.[2]?.regime || "—"}）分别运行在各自独立轨道上。`,
      advice: "不要用同一个情绪同时管三个账户——两融严守波动与趋势开关，现货建仓靠时间纪律摊薄风险，20% 税账户坚持低换手。鼠标悬停下方任意圆点、色区或问号，可随时细看每一项依据。",
    };
  }


  // Keep presentation coordinates separate from the original research records.
  function describePayoff({id, regime, viz}) {
    const title = {v32: "A · 纳指两融 V3.2", qqqm: "B1 · 纳指建仓 V3.3", smh: "B2 · 半导体 SMH (20%税)"}[id];
    const name = regime.split("（")[0].replace(/区$/, "");
    const quadrant = name === "高波/均线下防守" ? (viz.vol20 >= 30 ? "高波防守" : "均线下防守") : name;
    const {rangeMin, rangeMax, p20, p50, p80} = viz;
    const at = n => Math.min(100, Math.max(0, (n - rangeMin) * 100 / (rangeMax - rangeMin)));
    return {title, quadrant, horizon: id === "v32" ? viz.horizonLabel : "1Y",
      low: at(p20), mid: at(p50), high: at(p80), zero: at(0)};
  }

  // Pure 20-session log-return drop-off simulator (matches v2-technicals.js).
  function projectVolDropoff(dates, closes, thresholdPct) {
    if (!Array.isArray(closes) || closes.length < 21 || !(thresholdPct > 0)) return null;
    const n = closes.length;
    const winRets = [];
    for (let i = n - 20; i < n; i++) {
      const prev = Number(closes[i - 1]);
      const cur = Number(closes[i]);
      if (!(prev > 0 && cur > 0)) return null;
      winRets.push({
        date: String(dates?.[i] || ""),
        lr: Math.log(cur / prev),
        chgPct: (cur / prev - 1) * 100,
        sessionsLeft: i - (n - 20) + 1,
      });
    }
    const calcVol = arr => {
      const m = arr.reduce((s, x) => s + x, 0) / arr.length;
      const v = arr.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, arr.length - 1);
      return Math.sqrt(v * 252) * 100;
    };
    const currentVol = calcVol(winRets.map(r => r.lr));
    const alreadyUnlocked = currentVol < thresholdPct;
    const simulate = dailyAbsPct => {
      if (alreadyUnlocked) return 0;
      const stepLr = Math.log(1 + dailyAbsPct / 100);
      const buf = winRets.map(r => r.lr);
      for (let d = 1; d <= 25; d++) {
        buf.shift();
        buf.push((d % 2 === 0 ? 1 : -1) * stepLr);
        if (calcVol(buf) < thresholdPct) return d;
      }
      return null;
    };
    const topShock = [...winRets].sort((a, b) => Math.abs(b.lr) - Math.abs(a.lr))[0] || null;
    return {
      thresholdPct,
      currentVol: Number(currentVol.toFixed(2)),
      alreadyUnlocked,
      lastDate: String(dates?.[n - 1] || ""),
      calmSessions: simulate(0.6),
      normalSessions: simulate(1.1),
      topShock,
    };
  }

  // Midweek shift & volatility-recovery radar for Today cockpit (observation only, never overrides hard gates).
  function buildShiftAlerts(snapshot, context = {}) {
    const alerts = [];
    const byLine = {A: null, B1: null, B2: null};
    const qqq = snapshot?.readings?.QQQ;
    const week = qqq?.weekly?.at(-1);
    const close = qqq?.close;
    const sys = snapshot?.qqqm_system;
    const lock = sys?.weekly_lock;
    const semi = snapshot?.semiconductor;
    const nextReview = context.nextReviewLabel || lock?.next_review_date || "下次周锁";
    const macroRed = qqq?.financing_plan?.macro?.state === "red";

    // A: V3.2 weekly locked vs latest daily close & volatility drop-off
    if (week && close && Number.isFinite(week.volatility) && Number.isFinite(close.volatility)) {
      const qHist = Array.isArray(qqq?.history) ? qqq.history : [];
      const qDrop = qHist.length >= 21
        ? projectVolDropoff(qHist.map(r => r.date), qHist.map(r => r.price ?? r.close), 30)
        : null;
      const closeDay = String(close.date || "").slice(5);
      if (week.state === "关" && close.volatility < 30 && (close.state === "可开" || close.state === "持有不新开")) {
        const isRepair = close.repair === true;
        const compression = close.compression ?? qqq.financing_plan?.compression ?? week.compression;
        const trend = compression?.state === "tight" ? 70 : compression?.state === "wide" ? 60 : 65;
        const targetCap = (isRepair ? 75 : trend) - (macroRed ? 20 : 0);
        const modeTxt = `${targetCap}% ${isRepair ? "修复" : "趋势"}开仓`;
        const short = `⚡ ${closeDay} 日波回落至 ${close.volatility.toFixed(1)}%（<30%）· 关注 ${nextReview} 解锁`;
        const item = {
          line: "A", tone: "accent", badge: "A 潜在变盘解锁",
          short,
          title: `日波已回落至 ${close.volatility.toFixed(1)}%（<30% 门槛）`,
          detail: `上周周检锁在 ${week.volatility.toFixed(1)}% 关闭，但 ${close.date} 日收盘已转为「${close.state}」${close.repair ? "（20日线修复已触发）" : ""}。若 ${nextReview} 收盘守住，下周将解锁 ${close.state === "可开" ? modeTxt : "持有线"}（周中不抢跑）。`,
        };
        alerts.push(item);
        byLine.A = item;
      } else if (week.state === "关" && close.volatility < 30) {
        const short = `⚡ ${closeDay} 日波已降至 ${close.volatility.toFixed(1)}%（<30%）· 趋势待确认`;
        const item = {
          line: "A", tone: "warn", badge: "A 波动已回落",
          short,
          title: `日波已降至 ${close.volatility.toFixed(1)}%（已达 <30%）`,
          detail: `波动率已回到正常水平，但当前距 200 日线 ${close.deviation >= 0 ? "+" : ""}${close.deviation.toFixed(2)}% 尚未满足新开/修复，继续按 ${nextReview} 正式周检确认。`,
        };
        alerts.push(item);
        byLine.A = item;
      } else if (week.state !== "关" && close.state === "关") {
        const short = `⚡ ${closeDay} 日收盘转关（Vol ${close.volatility.toFixed(1)}%）· 关注 ${nextReview} 防守`;
        const item = {
          line: "A", tone: "danger", badge: "A 变盘转关预警",
          short,
          title: `最新日收盘已转关（Vol ${close.volatility.toFixed(1)}%）`,
          detail: `周中读数触发关闭条件，本周仍按上周锁定态维持；若 ${nextReview} 收盘未修复，下周将触发卖券还款结清。`,
        };
        alerts.push(item);
        byLine.A = item;
      } else if (week.state === "关" && qDrop && !qDrop.alreadyUnlocked) {
        const eta = qDrop.calmSessions
          ? (qDrop.normalSessions && qDrop.normalSessions !== qDrop.calmSessions
            ? `约 ${qDrop.calmSessions}–${qDrop.normalSessions} 交易日`
            : `约 ${qDrop.calmSessions} 交易日`)
          : "仍需消化巨震";
        const short = `⏳ ${closeDay} 日波 ${close.volatility.toFixed(1)}% · 趋稳${eta}回落 <30%`;
        const item = {
          line: "A", tone: "warn", badge: "A 波动回落倒计时",
          short,
          title: `最新日波 ${close.volatility.toFixed(1)}%（距 <30% 差 ${(close.volatility - 30).toFixed(1)} pp）`,
          detail: `高波样本正在逐步滑出 20 日窗口，若后续走势趋稳，预计 ${eta} 回落至 30% 正常水平。`,
        };
        alerts.push(item);
        byLine.A = item;
      }
    }

    // B1: QQQM midweek switch warning or near-guardrail alert
    if (sys?.qqqm && lock) {
      const dev = Number(sys.qqqm.dev200_pct);
      const ma200 = Number(sys.qqqm.ma200);
      const guardPx = Number.isFinite(ma200) ? ma200 * 0.98 : null;
      const cushion = Number.isFinite(dev) ? dev + 2 : null;
      if (lock.midweek_pending_switch === true) {
        const toDefense = lock.daily_preview_code === "R";
        const short = `⚡ 周中触${toDefense ? "防守" : "顺风"}预览 · 待 ${nextReview} 确认切档`;
        const item = {
          line: "B1", tone: toDefense ? "danger" : "accent",
          badge: toDefense ? "B1 切防守预警" : "B1 切顺风预警",
          short,
          title: `盘后触发${toDefense ? " 36 周防守" : " 3 周顺风"}条件`,
          detail: `本周维持原锁定档位，不周中闪切；若 ${nextReview} 收盘未逆转，下周自动切换节奏（逾期订单建议暂缓补买）。`,
        };
        alerts.push(item);
        byLine.B1 = item;
      } else if (Number.isFinite(cushion) && cushion >= 0 && cushion < 1.5 && lock.locked_regime_code === "G") {
        const pxHint = Number.isFinite(guardPx) ? `（防线 $${guardPx.toFixed(2)}）` : "";
        const short = `⚠ 贴近 MA200−2% 防线（仅余 +${cushion.toFixed(2)} pp）· 盯紧 ${nextReview}`;
        const item = {
          line: "B1", tone: "warn", badge: "B1 贴近防守护栏",
          short,
          title: `距防守线仅余 +${cushion.toFixed(2)} pp${pxHint}`,
          detail: `原生 QQQM 现报 $${Number(sys.qqqm.close).toFixed(2)}，距 MA200−2% 防守线空间较薄；若 ${nextReview} 收盘跌破防线，下周将从 3 周顺风拉长为 36 周慢接。`,
        };
        alerts.push(item);
        byLine.B1 = item;
      }
    }

    // B2: SMH volatility drop-off projection
    if (semi?.metrics && semi?.signal) {
      const sm = semi.metrics;
      const checks = semi.triggers?.buy_checklist;
      const valid = checks?.length === 5 && checks.every(c => typeof c?.passed === "boolean");
      const count = valid ? checks.filter(c => c.passed && (c.id !== "baa_green" || semi.credit_ladder?.macro_state === "green")).length : null;
      const sHist = Array.isArray(semi.history_daily) ? semi.history_daily : [];
      const sDrop = sHist.length >= 21
        ? projectVolDropoff(sHist.map(r => r[0]), sHist.map(r => r[1]), 45)
        : null;
      if (semi.signal.state === "orange" && Number.isFinite(sm.vol20) && sm.vol20 >= 45) {
        const eta = sDrop && !sDrop.alreadyUnlocked && sDrop.calmSessions
          ? (sDrop.normalSessions && sDrop.normalSessions !== sDrop.calmSessions
            ? `趋稳约 ${sDrop.calmSessions}–${sDrop.normalSessions} 个交易日`
            : `趋稳约 ${sDrop.calmSessions} 个交易日`)
          : "需等高波巨震样本滑出";
        const shockHint = sDrop?.topShock ? `（最大震荡日 ${sDrop.topShock.date.slice(5)} ${sDrop.topShock.chgPct >= 0 ? "+" : ""}${sDrop.topShock.chgPct.toFixed(1)}% 剩 ${sDrop.topShock.sessionsLeft} 日滑出）` : "";
        const short = `⏳ ${count !== null ? `买点 ${count}/5 · ` : ""}${eta}回落 <45%`;
        const item = {
          line: "B2", tone: "warn", badge: "B2 高波滑出倒计时",
          short,
          title: `${count !== null ? `买点已齐 ${count}/5，` : ""}仅差波动回落至 <45%`,
          detail: `当前 SMH 20 日波动 ${sm.vol20.toFixed(1)}%，若走势趋稳预计 ${eta} 滑回 45% 正常区间${shockHint}，届时核验蓝灯新钱买点。`,
        };
        alerts.push(item);
        byLine.B2 = item;
      } else if (semi.signal.state === "blue") {
        const short = "⚡ 蓝灯右侧买点已触发 · 仅用账户外新钱核验";
        const item = {
          line: "B2", tone: "ok", badge: "B2 蓝灯窗口开启",
          short,
          title: "五项买点已齐，进入右侧蓝灯窗口",
          detail: "20 日波动已落回 <45% 且站稳上行 MA20，核对美元账户目标仓位缺口后仅用账户外新钱执行。",
        };
        alerts.push(item);
        byLine.B2 = item;
      }
    }

    return {alerts, byLine};
  }

  // Shared SVG Causal Decision Graph & 4-Panel Risk Gauges (used by BOTH Today cockpit and Weekly IC Memo).
  const escHtml = text => String(text ?? "—").replaceAll("&", "&amp;").replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const numFmt = (value, digits = 2, unit = "", sign = false) => Number.isFinite(value)
    ? (sign && value > 0 ? "+" : "") + value.toFixed(digits) + unit : "—";
  const rateFmt = (value, signed = false) => numFmt(value, 1, "%", signed);
  const clamp = (v, min, max) => Number.isFinite(v) ? Math.max(0, Math.min(100, ((v - min) / (max - min)) * 100)) : 50;
  const lampToneOf = state => state === "green" ? "ok" : state === "red" ? "danger" : "neutral";

  function renderCausalFlowSvg(snapshot, ctx = {}, lens = null) {
    const q = snapshot?.readings?.QQQ;
    const week = q?.weekly?.at(-1);
    const close = q?.close;
    const macro = q?.financing_plan?.macro;
    const sys = snapshot?.qqqm_system;
    const semi = snapshot?.semiconductor;
    if (!week || !macro?.series || !sys?.qqqm || !semi?.metrics) return "";
    const fl = lens || buildForwardMarketLens(snapshot);
    const {BAA10Y, NFCI} = macro.series;
    const fast = sys.towers?.regime?.code === "G";
    const sm = semi.metrics;
    const checks = semi.triggers?.buy_checklist;
    const count = checks?.length === 5 && checks.every(c => typeof c?.passed === "boolean")
      ? checks.filter(c => c.passed && (c.id !== "baa_green" || semi.credit_ladder?.macro_state === "green")).length : "—";
    const credit = lampToneOf(macro.state);
    const trend = week.state === "关" ? "danger" : week.state === "可开" ? "ok" : "warn";
    const rhythm = fast ? "ok" : "warn";
    const semiTone = {orange: "warn", blue: "ok", red: "danger", green: "ok"}[semi.signal?.state] || "neutral";
    const actionValue = ctx.actionValue || (week.state === "关" ? "0%" : week.state || "待确认");
    const positionValue = ctx.positionValue || "待确认";
    const instrument = ctx.instrument || "QQQ · 美股";
    const windowSummary = ctx.windowSummary || "等待美股周收盘";
    const aTone = week.state === "关" ? "danger" : actionValue === "待确认" ||
      positionValue === "待确认" || actionValue === "0%" || credit === "danger" ? "warn" : trend;
    const box = (x, y, w, title, value, detail, tone) => `
      <g class="ic-node" transform="translate(${x} ${y})" data-tone="${tone}">
        <rect width="${w}" height="62" rx="9"/>
        <text x="14" y="25">${escHtml(title)}</text>
        <text x="${w - 14}" y="25" text-anchor="end" class="ic-value">${escHtml(value)}</text>
        <text x="14" y="47" class="ic-detail">${escHtml(detail)}</text>
      </g>`;
    const path = (x, y, x2, y2, tone, label) => {
      const dx = (x2 - x) * .48;
      const d = `M${x} ${y} C${x + dx} ${y} ${x2 - dx} ${y2} ${x2} ${y2}`;
      return `<g class="ic-wire" data-tone="${tone}"><title>${escHtml(label)}</title><path class="ic-halo" d="${d}"/>
        <path d="${d}"/><circle cx="${x}" cy="${y}" r="2.6"/><circle cx="${x2}" cy="${y2}" r="2.6"/></g>`;
    };
    const gate = (y, target, name, tone) => `
      ${path(520, y, 558, target, tone, name)}
      <g class="ic-gate" data-tone="${tone}"><rect x="398" y="${y - 12}" width="122" height="24" rx="12"/>
        <text x="459" y="${y + 4}" text-anchor="middle">${escHtml(name)}</text></g>`;
    const repair = week.repair === true ? "触发" : week.repair === false ? "未触发" : "待核验";
    const dailyVolHint = Number.isFinite(close?.volatility) && week.volatility >= 30 && close.volatility < 30
      ? ` · 日波 ${close.volatility.toFixed(1)}%` : "";
    const target = actionValue.includes("%") ? "目标 " + actionValue : actionValue;
    const rationale = week.volatility >= 30
      ? (Number.isFinite(close?.volatility) && close.volatility < 30
        ? `周检高波暂关，最新日波已回落至 ${close.volatility.toFixed(1)}%（待周锁确认）`
        : "周检波动 ≥ 30%，融资开关关闭")
      : week.state === "关" ? "周检关闭，核对融资状态"
      : week.state === "持有不新开" ? "仅允许持有，暂停新开" : "新开仍须通过双灯与标的溢价核验";
    const flowId = ctx.titleId || "ic-flow-title";
    return `<div class="ic-scroll"><svg class="v2-memo-flow" viewBox="0 0 900 220" role="img" aria-labelledby="${escHtml(flowId)}">
      <title id="${escHtml(flowId)}">信用与趋势决定 A 和 B1，信用、波动及回撤参与 B2 买点核验。估值及期权只作前瞻参考。</title>
      ${box(1, 1, 290, "宏观信用双灯", {green:"绿灯", red:"红灯"}[macro.state] || "待核验",
        `BAA10Y ${numFmt(BAA10Y.value, 2, "%")}   /   NFCI ${numFmt(NFCI.value, 3)}`, credit)}
      ${box(1, 79, 290, "波动与趋势门槛", "Vol20 " + rateFmt(week.volatility),
        `距 MA200 ${rateFmt(week.deviation, true)} · 修复${repair}${dailyVolHint}`, trend)}
      ${box(1, 157, 290, "估值与期权体温", "前瞻 PE 分位 " + rateFmt(fl.valuation?.rank5y),
        `VIX/VIX3M ${numFmt(fl.options?.ratio, 3)}   ·   VVIX ${numFmt(fl.options?.vvix, 1)}`, "neutral")}
      ${box(558, 1, 341, "A · 纳指两融 V3.2", target,
        `${instrument}   ·   实际${positionValue}   ·   周检${week.state || "待核验"}`, aTone)}
      ${box(558, 79, 341, "B1 · 纳指建仓 V3.4", fast ? "顺风 3 周 4 笔" : "防守 36 周 10 笔",
        `原生 QQQM $${numFmt(sys.qqqm.close)}   ·   距 MA200 ${rateFmt(sys.qqqm.dev200_pct, true)}`, rhythm)}
      ${box(558, 157, 341, "B2 · 半导体 SMH", `${semi.signal?.badge?.split("·")[0].trim() || "待核验"}   ·   买点 ${count}/5`,
        `$${numFmt(sm.close)}   ·   回撤 ${rateFmt(sm.dd_252 ?? sm.dd_ath)}   ·   Vol20 ${rateFmt(sm.vol20)}`, semiTone)}
      ${path(291, 21, 398, 27, credit, "双灯 → A 新开档位")}
      ${path(291, 32, 398, 105, credit, "双灯 → B1 周锁")}
      ${path(291, 43, 398, 163, lampToneOf(semi.credit_ladder?.macro_state), "信用确认 → B2")}
      ${path(291, 99, 398, 37, trend, "QQQ 周检 → A")}
      ${path(291, 110, 398, 115, rhythm, "QQQM 周锁趋势 → B1")}
      ${path(291, 121, 398, 173, semiTone, "SMH 自身波动与回撤 → B2")}
      ${gate(32, 32, "双灯 × 周检", aTone)}
      ${gate(110, 110, "双灯 × 周锁趋势", rhythm)}
      ${gate(168, 188, "信用 × 波动 × 回撤", semiTone)}
      ${path(291, 188, 360, 205, "neutral", "估值与期权 → 全局前瞻坐标")}
      <text x="372" y="209" class="ic-detail">全局前瞻坐标 · 仅供观察</text>
    </svg></div>
    <div class="ic-window"><span>执行窗口 <b>${escHtml(windowSummary)}</b></span>
      <span title="${escHtml(ctx.actionReason || "")}">本周核心依据 <b>${escHtml(rationale)}</b></span></div>`;
  }

  function renderRiskGaugesGrid(snapshot, ctx = {}, lens = null, kelly = null) {
    const q = snapshot?.readings?.QQQ;
    const w = q?.weekly?.at(-1);
    const close = q?.close;
    const macroSeries = q?.financing_plan?.macro?.series;
    if (!w || !macroSeries) return "";
    const fl = lens || buildForwardMarketLens(snapshot);
    const km = kelly || buildMarginGeometricKellyModel(snapshot, fl);
    const {BAA10Y, NFCI} = macroSeries;
    const {ttm, fwd} = pickMarketValuation(snapshot);
    const opt = fl.options;
    const prem = ctx.etfPrem !== undefined ? ctx.etfPrem : summarizeDomesticPremiums(snapshot);
    const repairStatus = ctx.repairStatus || (w.repair ? "已触发" : "未触发");
    const ruler = (label, reading, value, min, max, marks, tone = "neutral", temperature = false) => {
      const at = x => clamp(x, min, max);
      const bar = Number.isFinite(value) ? `<i style="left:${at(Math.min(0, value))}%;width:${Math.abs(at(value) - at(0))}%"></i>
        <b style="left:${at(value)}%"></b>` : "";
      return `<div class="ic-reading" data-tone="${tone}">
        <span>${escHtml(label)}</span>
        <div class="ic-meter${temperature ? " ic-temperature" : ""}" aria-hidden="true">
          ${marks.map(m => `<em style="left:${at(m)}%"></em>`).join("")}${bar}
        </div><strong>${escHtml(reading)}</strong></div>`;
    };
    const temp = (label, v) => ruler(label + " · " + numFmt(v?.pe, 2, "x"), rateFmt(v?.rank5y),
      v?.rank5y, 0, 100, [50], "neutral", true);
    const maxPrem = Math.max(8, ...(prem?.rows || []).map(r => Math.abs(r.prem)));
    const premium = r => ruler("ETF " + r.code, numFmt(r.prem, 2, "%", true), r.prem, -maxPrem, maxPrem, [0, 8],
      r.prem >= 8 ? "danger" : "neutral");
    const credit = (label, item, threshold, digits, unit) => ruler(label + " · +" + threshold + unit,
      numFmt(item.change, digits, unit, true), item.change, -threshold * 1.6, threshold * 1.6, [threshold], lampToneOf(item.state));
    const liveVolTag = Number.isFinite(close?.volatility)
      ? `<span data-tone="${close.volatility < 30 ? "ok" : "danger"}">${String(close.date || "").slice(5)} 日波　${pct(close.volatility)}</span>`
      : "";
    return `<div class="ic-risk-grid">
      <article class="v2-memo-gauge"><h3>波动与均线门槛 <small>QQQ 周检 · ${escHtml(w.date)}</small></h3>
        ${ruler("周检 Vol20 · 30%", pct(w.volatility), w.volatility, 0, 60, [30], w.volatility >= 30 ? "danger" : "ok")}
        ${ruler("距 MA200 · ±2%", pct(w.deviation, true), w.deviation, -8, 8, [-2, 2], w.deviation < -2 ? "danger" : w.deviation < 0 ? "warn" : "ok")}
        <footer>${liveVolTag}<span>20 日线修复　${escHtml(repairStatus)}</span><span>距前高　${pct(w.drawdown)}</span></footer>
      </article>
      <article class="v2-memo-gauge"><h3>信用双灯与期权恐慌 <small>VIX　${numFmt(opt?.vix)}</small></h3>
        ${credit("BAA10Y 20日", BAA10Y, .25, 2, "pp")}
        ${credit("NFCI 8周", NFCI, .12, 3, "")}
        <footer><span data-tone="${opt?.termInverted ? "danger" : "ok"}">VIX / VIX3M　${numFmt(opt?.ratio, 3)}${opt?.termInverted ? " 倒挂" : " 正常"}</span>
          <span>VVIX　${numFmt(opt?.vvix, 1)}</span></footer>
      </article>
      <article class="v2-memo-gauge"><h3>估值分位温度计 <small>QQQ · 近 5 年分位</small></h3>
        ${temp("TTM PE", ttm)}${temp("前瞻 12M PE", fwd)}
        <footer><span>供给侧 5Y 锚　${numFmt(fl.valuation?.expected5y, 1, "%/年", true)}</span>
          <span>目标 PE　${numFmt(fl.valuation?.peTarget, 2, "x")}</span></footer>
      </article>
      <article class="v2-memo-gauge"><h3>几何凯利与场内溢价 <small>实测 Vol　${rateFmt(km.liveVolPct)}</small></h3>
        ${ruler("半凯利压力参考 · 75% 封顶", numFmt(km.safeCapPct, 0, "%"), km.safeCapPct, 0, 75, [], "neutral")}
        ${prem ? premium(prem.rows.at(-1)) + (prem.rows.length > 1 ? premium(prem.rows[0]) : "") : "<footer>场内 ETF 溢价待核验</footer>"}
        ${prem ? `<small class="ic-basis" data-tone="${prem.highAlert ? "danger" : "neutral"}">${prem.basis === "live_est" ? "实时估净值" : prem.basis === "raw_nav" ? "最新净值" : "前一收盘估净值"} · 最低 / 最高溢价${prem.highAlert ? " · 高溢价警示" : ""}</small>` : ""}
      </article>
    </div>`;
  }

  const core = {
    pickMarketValuation, summarizeDomesticPremiums, summarizeQqqmSystem, applyBayesianShrinkage,
    computeSwitchEfficiency, alwaysStopRecord, describeStop, computeV32Stats, classifyRoundEntries, groupRoundEntries,
    v32EntryLabels: entryLabels,
    // v3-backtest uses this historical API for its explicit single-tier mode.
    entryLabels: {...entryLabels, trend_green: "双绿趋势 65%", trend_red: "红灯趋势 45%"},
    closedRoundReturns, roundTiming, payoffStats, buildDynamicEvCards, buildForwardMarketLens, buildMarginGeometricKellyModel, buildCioAdvisoryBrief,
    describePayoff, projectVolDropoff, buildShiftAlerts, renderCausalFlowSvg, renderRiskGaugesGrid,
  };
  if (typeof window !== "undefined") window.wealthEvCore = core;
  if (typeof module === "object" && module.exports) module.exports = core;
})();
