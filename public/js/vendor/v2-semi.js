(() => {
  "use strict";

  const STORAGE_KEY = "wealthGuideSemiPortfolioV1";
  const PROFILE_SCHEMA = 2;
  const DEFAULT_PROFILE = {
    schemaVersion: PROFILE_SCHEMA,
    familyTotalWealth: 100000, // 透明演示模板：标准 $100,000 模拟总资产（不含任何真实持仓）
    totalEquity: 100000,       // 透明演示模板：标准 $100,000 模拟现货账户
    smhValue: 15000,           // 透明演示模板：15% 标准目标权重示例
    smhAvgCost: 0,             // 0 表示自动按当前市场参考价演示，绝不内置个人成本
    targetWeight: 15,
    corridorHigh: 25,
    taxRegime: "non_us",
    ytdRealizedGain: 0,
    lastLossSellDate: "",
    useCustom: false,
  };

  const TAX_RATES = {
    hk_cn_20: {
      label: "港股账户（盈利 20% · 年度互抵 / 跨年不结转 / 无洗售）",
      shortLabel: "港股 20% 年度互抵",
      ltcg: 0.20, stcg: 0.20, tlhRate: 0.20,
      hasTax: true, isUs: false, isAnnualNoCarry: true, washDays: 0,
    },
    hk_cn_20_carry: {
      label: "港股账户（盈利 20% · 可跨年结转 / 无洗售）",
      shortLabel: "港股 20% 可结转",
      ltcg: 0.20, stcg: 0.20, tlhRate: 0.20,
      hasTax: true, isUs: false, isAnnualNoCarry: false, washDays: 0,
    },
    us_std: {
      label: "美国标准税（长期 15% / 短期 32% · 30天 Wash Sale）",
      shortLabel: "美税 15%/32%",
      ltcg: 0.15, stcg: 0.32, tlhRate: 0.20,
      hasTax: true, isUs: true, isAnnualNoCarry: false, washDays: 30,
    },
    us_high: {
      label: "美国高收入含 NIIT（长期 23.8% / 短期 37% · 30天 Wash Sale）",
      shortLabel: "美税 23.8%/37%",
      ltcg: 0.238, stcg: 0.37, tlhRate: 0.238,
      hasTax: true, isUs: true, isAnnualNoCarry: false, washDays: 30,
    },
    non_us: {
      label: "免税账户（0% 资本利得税）",
      shortLabel: "免税 0%",
      ltcg: 0.0, stcg: 0.0, tlhRate: 0.0,
      hasTax: false, isUs: false, isAnnualNoCarry: false, washDays: 0,
    },
  };

  const STATE_CN = {technical: "技术修复（未核信用）", stale: "信用待核", red: "红灯过热", orange: "橙灯高波", blue: "蓝灯修复", green: "绿灯巡航"};
  const fmt2 = new Intl.NumberFormat("zh-CN", {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const fmt1 = new Intl.NumberFormat("zh-CN", {minimumFractionDigits: 1, maximumFractionDigits: 1});
  const fmt0 = new Intl.NumberFormat("zh-CN", {maximumFractionDigits: 0});
  const money = v => Number.isFinite(v) ? "$" + fmt0.format(Math.round(v)) : "—";
  const pct = (v, signed = false) => Number.isFinite(v)
    ? (signed && v > 0 ? "+" : "") + fmt2.format(v) + "%"
    : "—";
  const pp = (v, signed = true) => Number.isFinite(v)
    ? (signed && v > 0 ? "+" : "") + fmt2.format(v) + "pp"
    : "—";

  function computeYearEndDaysLeft(asOfDate) {
    const refStr = asOfDate && /^\d{4}-\d{2}-\d{2}$/.test(asOfDate) ? asOfDate : new Date().toISOString().slice(0, 10);
    const yr = Number(refStr.slice(0, 4));
    const refMs = Date.parse(refStr + "T00:00:00Z");
    const endMs = Date.parse(`${yr}-12-31T00:00:00Z`);
    if (!Number.isFinite(refMs) || !Number.isFinite(endMs)) return {year: yr || 2026, daysLeft: 0};
    return {year: yr, daysLeft: Math.max(0, Math.round((endMs - refMs) / 86_400_000))};
  }

  function computeWashSaleLock(lastLossSellDate, asOfDate) {
    if (!lastLossSellDate || !/^\d{4}-\d{2}-\d{2}$/.test(lastLossSellDate)) {
      return {locked: false, daysLeft: 0, unlockDate: null};
    }
    const sold = Date.parse(lastLossSellDate + "T00:00:00Z");
    const ref = Date.parse((asOfDate || new Date().toISOString().slice(0, 10)) + "T00:00:00Z");
    if (!Number.isFinite(sold) || !Number.isFinite(ref)) return {locked: false, daysLeft: 0, unlockDate: null};
    const elapsed = Math.floor((ref - sold) / 86_400_000);
    if (elapsed < 0 || elapsed > 30) return {locked: false, daysLeft: 0, unlockDate: null};
    const unlockMs = sold + 31 * 86_400_000;
    return {
      locked: true,
      daysLeft: 31 - elapsed,
      unlockDate: new Date(unlockMs).toISOString().slice(0, 10),
    };
  }

  // 港美股独立现货账户测算（并同步追踪全家庭总资产中的 SMH 占比）
  function evaluatePersonalSemiPlan(profileInput, semiData) {
    const p = {...DEFAULT_PROFILE, ...(profileInput || {})};
    const totalEquity = Math.max(100, Number(p.totalEquity) || DEFAULT_PROFILE.totalEquity);
    const familyTotalWealth = Math.max(totalEquity, Number(p.familyTotalWealth) || totalEquity);
    const smhValue = Math.max(0, Math.min(totalEquity, Number(p.smhValue) || 0));
    const m = semiData?.metrics || {};
    const trig = semiData?.triggers || {};
    const smhClose = Number(m.close) || 400.06;
    const avgCost = Math.max(1, Number(p.smhAvgCost) || smhClose);
    const targetW = Math.max(5, Math.min(35, Number(p.targetWeight) || 15));
    const highW = Math.max(targetW + 2, Math.min(45, Number(p.corridorHigh) || 20));
    const taxInfo = TAX_RATES[p.taxRegime] || TAX_RATES.hk_cn_20;
    const ytdGain = Math.max(0, Number(p.ytdRealizedGain) || 0);
    const yearEnd = computeYearEndDaysLeft(semiData?.as_of);

    const ma20 = Number(m.ma20) || 494.49;
    const ma60 = Number(m.ma60) || 549.62;
    const ma200 = Number(m.ma200) || 525.17;
    const vol20 = Number(m.vol20) || 75.11;
    const dd252 = Number(m.dd_252 ?? m.dd_ath ?? NaN);
    const recentLow = Number(m.recent_low_60d || trig.recent_low_60d) || smhClose;
    const overheatDevPct = Number(trig.overheat_red_dev_pct) || 40;
    const sigState = semiData?.signal?.state || "orange";

    const currentWeightPct = (smhValue / totalEquity) * 100;
    const familyWeightPct = (smhValue / familyTotalWealth) * 100;
    const shares = smhClose > 0 ? smhValue / smhClose : 0;
    const costBasis = shares * avgCost;
    const unrealizedPnl = smhValue - costBasis;
    const unrealizedPct = costBasis > 0 ? (unrealizedPnl / costBasis) * 100 : 0;
    const gainToBreakevenPct = unrealizedPct < 0 && smhValue > 0 ? ((costBasis / smhValue) - 1) * 100 : 0;

    const gapCents = Math.round(totalEquity * targetW) - Math.round(smhValue * 100);
    const excessDollar = Math.max(0, -gapCents) / 100;
    const excessSharePct = smhValue > 0 ? (excessDollar / smhValue) * 100 : 0;
    const shortfallDollar = Math.max(0, gapCents) / 100;
    const excessLoss = unrealizedPnl < 0 && smhValue > 0 ? Math.abs(unrealizedPnl) * (excessDollar / smhValue) : 0;

    const wash = taxInfo.washDays > 0
      ? computeWashSaleLock(p.lastLossSellDate, semiData?.as_of)
      : {locked: false, daysLeft: 0, unlockDate: null};

    // 税务收割 / 年末互抵 / 成本重置陷阱判定
    const isOverweightLoss = unrealizedPct <= -10 && currentWeightPct > targetW + 3 && excessDollar > 100;
    let tlhEligible = false;
    let basisResetTrap = false;
    let tlhSellDollar = 0;
    let tlhHarvestedLoss = 0;
    let tlhTaxCredit = 0;
    let basisResetTrapTax = 0;

    if (taxInfo.hasTax && isOverweightLoss) {
      if (taxInfo.isAnnualNoCarry) {
        if (ytdGain > 50) {
          tlhEligible = true;
          tlhHarvestedLoss = Math.min(excessLoss, ytdGain);
          const lossPerDollarSold = smhValue > 0 ? Math.abs(unrealizedPnl) / smhValue : 0;
          tlhSellDollar = lossPerDollarSold > 1e-6 ? Math.min(excessDollar, ytdGain / lossPerDollarSold) : excessDollar;
          tlhTaxCredit = tlhHarvestedLoss * taxInfo.tlhRate;
        } else {
          basisResetTrap = true;
          basisResetTrapTax = excessLoss * taxInfo.tlhRate;
        }
      } else {
        tlhEligible = true;
        tlhSellDollar = excessDollar;
        tlhHarvestedLoss = excessLoss;
        tlhTaxCredit = tlhHarvestedLoss * taxInfo.tlhRate;
      }
    }
    const tlhSubsidyPct = tlhSellDollar > 0 ? (tlhTaxCredit / tlhSellDollar) * 100 : 0;

    // Use only the five checks published with the current signal.
    const distPct = targetPx => smhClose > 0 ? ((targetPx / smhClose) - 1) * 100 : 0;
    const macroGreen = semiData?.credit_ladder?.macro_state === "green" && !semiData?.error && !semiData?.stale;
    const buyChecklist = Array.isArray(trig.buy_checklist) && trig.buy_checklist.length
      ? trig.buy_checklist
      : [
          {id: "baa_green", name: "投资级信用防火墙（BAA10Y 与 NFCI 双绿 · 防 2000 假底）", current: macroGreen ? "双绿" : "未确认双绿", target: "两项均绿", passed: macroGreen},
          {id: "deep_dd", name: "处于深跌高赔率区（52周回撤 ≤ −20%）", current: `${fmt2.format(dd252)}%`, target: "≤ −20.0%", passed: dd252 <= -20},
          {id: "vol_calm", name: "波动率退出黑洞（20日波 < 45%）", current: `${fmt2.format(vol20)}%`, target: "< 45.0%", passed: vol20 < 45},
          {id: "above_ma20_3d", name: "连续 3 日收盘站稳 20 日均线", current: `$${fmt2.format(smhClose)}`, target: `> $${fmt2.format(ma20)} 满 3 天`, passed: m.above_ma20_3d === true},
          {id: "ma20_up", name: "20 日均线拐头向上", current: m.ma20_up ? "上行" : "下行", target: "拐头向上", passed: Boolean(m.ma20_up)},
        ];
    const buyPassedCount = buyChecklist.filter(c => c?.passed === true && (c.id !== "baa_green" || macroGreen)).length;
    const buyReadyNow = macroGreen && sigState === "blue" && trig.buy_checklist?.length === 5 &&
      [p.totalEquity, p.smhValue, m.close].every(v => Number.isFinite(Number(v))) &&
      p.totalEquity > 0 && p.smhValue >= 0 && p.smhValue <= totalEquity && m.close > 0 &&
      buyPassedCount === 5 && !wash.locked && shortfallDollar > 0;

    // 明确买点 3 档价格与仓位动作
    const pExtremePit = ma200 * 0.70;
    const addPlanDollar = shortfallDollar;
    const buySteps = [
      {
        step: "买点 1 · 右侧首仓试探（占补仓计划 1/3）",
        price: Number(ma20.toFixed(2)),
        needPct: Number(distPct(ma20).toFixed(1)),
        condition: `BAA10Y 与 NFCI 双绿 + 20 日波动 < 45% + 连续 3 日收盘站稳上行 MA20（当前动态 $${fmt2.format(ma20)}）`,
        action: shortfallDollar <= 0
          ? `SMH 占美元账户 ${fmt2.format(currentWeightPct)}% 已达目标，触发蓝灯只需稳拿底仓无需硬加`
          : !buyReadyNow ? "暂停补仓，等待条件全部通过" : `按账户内缺口估算首笔 ${money(addPlanDollar / 3)}`,
      },
      {
        step: "买点 2 · W 型二探 / 三支柱共振确认（补剩余 2/3）",
        price: Number(ma60.toFixed(2)),
        needPct: Number(distPct(ma60).toFixed(1)),
        condition: `回踩不破本轮前低 $${fmt2.format(recentLow)} 且 NVDA/TSM/AVGO 至少 2/3 翻上 MA20，或站稳 MA60（$${fmt2.format(ma60)}）`,
        action: shortfallDollar <= 0
          ? "美元账户仓位已到位，跳过加仓，准备按右侧卖点阶梯从容收口"
          : !buyReadyNow ? "暂停补仓，等待条件全部通过" : `补足剩余 2/3 即 ${money((addPlanDollar * 2) / 3)}，成交前复核美元账户权益和可用现金`,
      },
      {
        step: "底部极端观察带（−30% 恐慌参考 · 绝不盲目接刀）",
        price: Number(pExtremePit.toFixed(2)),
        needPct: Number(distPct(pExtremePit).toFixed(1)),
        condition: `低于 MA200 达 −30%（$${fmt2.format(pExtremePit)}），属历史极端恐慌赔率带`,
        action: "严禁高波区（Vol≥45%）直接接飞刀；仅作底部心理锚，等上方 5 项门槛全亮绿灯再扣扳机",
      },
    ];

    // 明确卖点 3 档精确价格与卖出美元额（V2.0：红灯过热线升级至 MA200+40%）
    const pStrength = ma200 * 1.05;
    const pBreakeven = avgCost;
    const pOverheat = ma200 * (1 + overheatDevPct / 100);
    const partialTrim = excessDollar > 100
      ? `当前超额的 1/3 约为 ${money(excessDollar / 3)}，触发时按剩余超额重新核算`
      : excessDollar > 0 ? "当前超额不超过 100 美元，暂不分批" : "当前无超额，不减仓";
    const sellSteps = [
      {
        step: "卖点 1 · 右侧转强减超配 1/3",
        price: Number(pStrength.toFixed(2)),
        needPct: Number(distPct(pStrength).toFixed(1)),
        sellEst: partialTrim,
        taxHint: pStrength <= avgCost ? "仍低于成本 → 0 资本利得税" : `高于成本 → 盈利部分计 ${Math.round(taxInfo.ltcg * 100)}% 税`,
        desc: "站稳 MA200+5% 且剪刀差收敛至 < +8pp，先兑现 1/3 超额仓位降风险",
      },
      {
        step: "卖点 2 · 成本回本零税区减超配 1/3",
        price: Number(pBreakeven.toFixed(2)),
        needPct: Number(distPct(pBreakeven).toFixed(1)),
        sellEst: partialTrim,
        taxHint: "贴近持仓均价 → 几乎 0 盈利 = 0 资本利得税",
        desc: "吃满高成本「免税解套垫」，把港美股仓位平滑收口",
      },
      {
        step: `卖点 3 · 红灯极热熔断（+${overheatDevPct}% 强制削峰）`,
        price: Number(pOverheat.toFixed(2)),
        needPct: Number(distPct(pOverheat).toFixed(1)),
        sellEst: excessDollar > 0 ? `现有超额 ${money(excessDollar)}，触发时按美元账户权益重新核算` : "当前无超额，触发时重新核算",
        taxHint: taxInfo.isUs ? "仅卖满 365 天 LTCG 低税批次" : `港股 ${Math.round(taxInfo.ltcg * 100)}% 不分持有期，果断落袋避泡沫回撤`,
        desc: `高于 MA200 达 +${overheatDevPct}%，需复核实际超配`,
      },
    ];

    // 决策总横幅（结论先行，避免冗长恐慌表述）
    let headline = "";
    let tone = "info";
    if (semiData?.error || (sigState === "blue" && !macroGreen && !wash.locked)) {
      headline = "数据待核，暂停交易建议";
      tone = "warn";
    } else if (tlhEligible && taxInfo.isAnnualNoCarry) {
      headline = `高波暂停补仓 · 年末抵税换仓测算（未扣后续税费） · 距年底剩 ${yearEnd.daysLeft} 天，卖出超配 ${money(tlhSellDollar)} SMH 抵扣今年已实现盈利可省税 ${money(tlhTaxCredit)}，换仓另有跟踪风险`;
      tone = "ok";
    } else if (basisResetTrap) {
      headline = `高波暂停补仓 · 禁盲割换仓：年内无已实现盈利，保留 $${Math.round(avgCost)} 成本免税回本垫，静待卖点 1（$${fmt2.format(pStrength)}）或回本区（$${fmt2.format(pBreakeven)}）`;
      tone = "warn";
    } else if (tlhEligible) {
      headline = `高波暂停补仓 · 可做超配抵税换仓：卖出超配 ${money(tlhSellDollar)} SMH 锁定 ${money(tlhHarvestedLoss)} 可结转抵税亏损（折约 ${money(tlhTaxCredit)}），无缝换入 XLK / QQQ`;
      tone = "warn";
    } else if (sigState === "red" && !excessDollar) {
      headline = "红灯过热观察，美元账户当前无超额，不减仓";
      tone = "warn";
    } else if (sigState === "red" && excessDollar > 0) {
      headline = `触发红灯卖点 3：进入 +${overheatDevPct}% 过热区，将超配 ${money(excessDollar)} SMH 分批削回 ${targetW}% 目标权重`;
      tone = "danger";
    } else if (sigState === "stale") {
      headline = "信用数据待核，暂停买入";
      tone = "warn";
    } else if (sigState === "orange") {
      headline = currentWeightPct > highW
        ? `橙灯高波冻结 · 持仓静待企稳：波动率 ${fmt2.format(vol20)}% 高于 45% 阈值，暂停补仓，等待反弹至卖点 1（$${fmt2.format(pStrength)}）再行收口`
        : `橙灯高波冻结 · 持仓观望：波动率 ${fmt2.format(vol20)}% 高于 45% 阈值，等待回落 <45% 且站稳 MA20（$${fmt2.format(ma20)}）`;
      tone = "warn";
    } else if (sigState === "blue" && shortfallDollar > 0 && !buyReadyNow && !wash.locked) {
      headline = "右侧门槛未全部确认，暂停买入";
      tone = "warn";
    } else if (sigState === "blue" && shortfallDollar > 0) {
      headline = wash.locked
        ? `蓝灯买点已达 · Wash Sale 锁定剩余 ${wash.daysLeft} 天（${wash.unlockDate} 解锁），暂用 XLK / VGT 过渡`
        : `触发蓝灯右侧买点 1：波动率退潮且站上上行 MA20，可先补计划 1/3（${money(shortfallDollar / 3)}），回踩确认再补剩余 2/3`;
      tone = wash.locked ? "warn" : "ok";
    } else if (currentWeightPct > highW) {
      headline = m.dev200 >= 22
        ? `高位偏热右肩收口（高于年线 ${pct(m.dev200, true)}）：超配仓位（${fmt2.format(currentWeightPct)}%）建议提前分批收口至 ${targetW}%，严禁追涨`
        : `权重高于走廊上限 ${highW}%：待站稳卖点 1（$${fmt2.format(pStrength)}）时分批收口至 ${targetW}%`;
      tone = m.dev200 >= 22 ? "warn" : "info";
    } else if (m.dev200 >= 22) {
      headline = `高位偏热防追高（高于年线 ${pct(m.dev200, true)}）：老底仓持有不动，但严禁新增资金追涨买入（防范 $634 式右肩回撤）`;
      tone = "warn";
    } else {
      headline = shortfallDollar > 0
        ? `美元账户占比 ${fmt2.format(currentWeightPct)}%，低于目标 ${targetW}%，等待买点确认`
        : `美元账户占比 ${fmt2.format(currentWeightPct)}%，位于 ${targetW}%–${highW}% 区间内，不新增`;
      tone = "ok";
    }

    return {
      familyTotalWealth,
      familyWeightPct: Number(familyWeightPct.toFixed(2)),
      totalEquity,
      smhValue,
      currentWeightPct: Number(currentWeightPct.toFixed(2)),
      targetWeightPct: targetW,
      corridorHighPct: highW,
      overheatDevPct,
      shares: Number(shares.toFixed(2)),
      costBasis: Number(costBasis.toFixed(2)),
      unrealizedPnl: Number(unrealizedPnl.toFixed(2)),
      unrealizedPct: Number(unrealizedPct.toFixed(2)),
      gainToBreakevenPct: Number(gainToBreakevenPct.toFixed(2)),
      excessDollar: Number(excessDollar.toFixed(2)),
      excessSharePct: Number(excessSharePct.toFixed(2)),
      excessLoss: Number(excessLoss.toFixed(2)),
      shortfallDollar: Number(shortfallDollar.toFixed(2)),
      ytdGain,
      yearEnd,
      taxInfo,
      wash,
      tlh: {
        eligible: tlhEligible,
        basisResetTrap,
        basisResetTrapTax: Number(basisResetTrapTax.toFixed(2)),
        sellDollar: Number(tlhSellDollar.toFixed(2)),
        sellSharePct: smhValue > 0 ? Number(((tlhSellDollar / smhValue) * 100).toFixed(2)) : 0,
        harvestedLoss: Number(tlhHarvestedLoss.toFixed(2)),
        taxCredit: Number(tlhTaxCredit.toFixed(2)),
        subsidyPct: Number(tlhSubsidyPct.toFixed(2)),
      },
      buyChecklist,
      buyPassedCount,
      buyReadyNow,
      buySteps,
      sellSteps,
      nearestBuy: {price: Number(ma20.toFixed(2)), needPct: Number(distPct(ma20).toFixed(1))},
      nearestSell: {price: Number(pStrength.toFixed(2)), needPct: Number(distPct(pStrength).toFixed(1))},
      priceMap: {
        close: smhClose,
        recentLow,
        extremePit: Number(pExtremePit.toFixed(2)),
        ma20: Number(ma20.toFixed(2)),
        ma60: Number(ma60.toFixed(2)),
        ma200: Number(ma200.toFixed(2)),
        sell1: Number(pStrength.toFixed(2)),
        cost: avgCost,
        sell3: Number(pOverheat.toFixed(2)),
      },
      headline,
      tone,
    };
  }

  function formatSemiMemoLine(semiData) {
    if (!semiData?.signal || !semiData?.metrics) return null;
    const m = semiData.metrics;
    const s = semiData.signal;
    const eco = semiData.ecosystem_radar;
    const ccc = semiData.credit_ladder?.ccc;
    return `${s.badge}（SMH $${fmt2.format(m.close)} · 回撤 ${pct(m.dd_ath)} · 20日波动 ${fmt2.format(m.vol20)}% · 剪刀差 ${pp(m.scissors_pp)}${eco ? ` · 思科风险分 ${eco.score}/100` : ""}${ccc ? ` · CCC ${fmt2.format(ccc.value)}%` : ""}）`;
  }

  // 每周 60 秒半导体决策周报生成器（纯函数，支持 HTML 预览与一键 Markdown 复制）
  function buildSemiWeeklyBrief(profileInput, semiData) {
    const plan = evaluatePersonalSemiPlan(profileInput, semiData);
    const m = semiData?.metrics || {};
    const s = semiData?.signal || {};
    const eco = semiData?.ecosystem_radar || {};
    const hypers = eco.hyperscalers || [];
    const pillars = eco.pillars || [];
    const hUp = hypers.filter(x => x.above_ma200).length;
    const pUp = pillars.filter(x => x.above_ma20).length;
    const asOf = semiData?.as_of || "—";
    const chg5 = Number.isFinite(m.chg_5d_pct) ? pct(m.chg_5d_pct, true) : "—";
    const qChg5 = Number.isFinite(m.qqq_chg_5d_pct) ? pct(m.qqq_chg_5d_pct, true) : "—";

    const ifThen = [
      `若下周 SMH 仍处 Vol20 ≥ 45%（当前 ${fmt2.format(m.vol20)}%）：严格保持 0 操作，不左侧抄底、不地板恐慌割肉。`,
      `若买点 5 项门槛全亮绿灯（当前 ${plan.buyPassedCount}/${plan.buyChecklist.length}：需 BAA10Y 与 NFCI 双绿 + Vol<45% + 连站 3 日上行 MA20 $${fmt2.format(m.ma20)}）：${plan.shortfallDollar <= 0 ? `因美元账户占比 ${fmt2.format(plan.currentWeightPct)}% 已达目标，坐稳底仓即可无需硬加` : plan.buyReadyNow ? "复核美元账户缺口和可用现金" : "暂停补仓"}。`,
      `若投资级信用 BAA10Y 转红灯（当前 ${semiData?.credit_ladder?.baa10y?.value ?? "—"}%）或思科风险分达到 ${eco.red_threshold || 60}/100（当前 ${eco.score ?? "—"}/100）：拉响 2000 思科式信用收缩警报，暂停一切增配并重新评估超配仓位。`,
      `若右侧强劲反弹至卖点 1（$${fmt2.format(plan.sellSteps[0].price)}）或你的成本回本区（$${fmt2.format(plan.sellSteps[1].price)}）：${plan.excessDollar > 0 ? "复核当时美元账户超额" : "当前无超额，不减仓"}。`,
    ];

    const mdLines = [
      `# 半导体信号灯 · 60 秒决策周报（截至 ${asOf}）`,
      ``,
      `## 1. 本周总灯态与唯一动作`,
      `- **灯态**：${s.badge || "—"}`,
      `- **SMH 收盘**：$${fmt2.format(m.close)}（本周 5 日 ${chg5} vs QQQ ${qChg5}｜距历史高点 ${pct(m.dd_ath)}｜20日波动 ${fmt2.format(m.vol20)}%）`,
      `- **执行结论**：${plan.headline}`,
      ``,
      `## 2. 明确买卖点进度`,
      `- **买点门槛**：当前满足 **${plan.buyPassedCount} / ${plan.buyChecklist.length}** 项（${plan.buyReadyNow ? "全部达标，允许右侧买入" : "未达标，严禁买入"}）`,
      ...plan.buyChecklist.map(c => `  - ${c.passed ? "✅" : "❌"} ${c.name}：当前 ${c.current}（需 ${c.target}）`),
      `- **卖点三档**：`,
      ...plan.sellSteps.map(st => `  - ${st.step}：目标价 **$${fmt2.format(st.price)}**（距现价 ${st.needPct >= 0 ? "+" : ""}${fmt2.format(st.needPct)}%）— ${st.sellEst}`),
      ``,
      `## 3. AI 产业链与「2000 思科风险」体检`,
      `- **综合思科风险分**：**${eco.score ?? "—"} / 100**（${eco.label || "—"}）`,
      ...(eco.components || []).map(c => `  - ${c.name}：${c.points}/${c.max} 分 · ${c.reading}（${c.note}）`),
      hypers.length ? `- **四大 AI 云金主（${hUp}/${hypers.length} 站稳 MA200）**：${hypers.map(h => `${h.symbol} $${fmt2.format(h.close)} (${pct(h.dd_252)}, ${h.above_ma200 ? "年线上" : "年线下"})`).join(" ｜ ")}` : "",
      pillars.length ? `- **SMH 三支柱（${pUp}/${pillars.length} 站上 MA20）**：${pillars.map(p => `${p.symbol} $${fmt2.format(p.close)} (${pct(p.dd_252)}, ${p.above_ma20 ? "MA20上" : "MA20下"})`).join(" ｜ ")}` : "",
      ``,
      `## 4. 双重仓位与港股 20% 税务核对`,
      `- **全家庭总资产 SMH 占比**：**${fmt2.format(plan.familyWeightPct)}%**（家庭仅作风险参考，交易目标按美元账户计算）`,
      `- **港美股单账户 SMH 占比**：${fmt2.format(plan.currentWeightPct)}%（浮盈亏 ${pct(plan.unrealizedPct, true)}，成本 $${fmt2.format(plan.priceMap.cost)}）`,
      `- **当前税务口径**：${plan.taxInfo.label}`,
      ``,
      `## 5. 下周 If-Then 机械预案（看完关软件）`,
      ...ifThen.map((t, i) => `${i + 1}. ${t}`),
    ].filter(Boolean);

    return {asOf, plan, eco, chg5, qChg5, ifThen, markdown: mdLines.join("\n")};
  }

  if (typeof module === "object" && module.exports) {
    module.exports = {DEFAULT_PROFILE, TAX_RATES, computeYearEndDaysLeft, computeWashSaleLock, evaluatePersonalSemiPlan, formatSemiMemoLine, buildSemiWeeklyBrief};
  }
  if (typeof document === "undefined") return;

  function loadProfile() {
    try {
      const raw = window.wealthVault ? window.wealthVault.getItem(STORAGE_KEY) : window.localStorage?.getItem(STORAGE_KEY);
      if (!raw) return {...DEFAULT_PROFILE};
      const parsed = JSON.parse(raw);
      if (!parsed.useCustom && parsed.schemaVersion !== PROFILE_SCHEMA) {
        return {...DEFAULT_PROFILE};
      }
      if (!parsed.useCustom && parsed.taxRegime === "us_std") {
        parsed.taxRegime = DEFAULT_PROFILE.taxRegime;
      }
      return {...DEFAULT_PROFILE, ...parsed};
    } catch {
      return {...DEFAULT_PROFILE};
    }
  }

  function renderHomeSemiPulse(semiData, plan) {
    const pulseEl = document.getElementById("home-semi-pulse");
    if (!pulseEl || !semiData?.signal || !semiData?.metrics) return;
    const sig = semiData.signal;
    const m = semiData.metrics;
    const badgeEl = document.getElementById("home-semi-badge");
    const headEl = document.getElementById("home-semi-headline");
    const metricsEl = document.getElementById("home-semi-metrics");

    const toneMap = {orange: "warn", red: "danger", blue: "ok", green: "ok"};
    const shortActionMap = {
      orange: "暂停左侧补仓 · 持仓静待波动收敛",
      red: plan?.excessDollar > 0 ? "进入 +40% 过热区 · 复核超配" : "过热观察 · 当前无超额",
      blue: plan?.buyReadyNow ? "右侧修复成立 · 复核账户缺口" : "不新增 · 核对门槛与仓位",
      green: "走廊平稳巡航 · 持仓不动",
    };
    if (badgeEl) {
      badgeEl.className = "chip " + (toneMap[sig.state] || "plain");
      badgeEl.textContent = sig.badge || "信号就绪";
    }
    if (headEl) {
      headEl.textContent = shortActionMap[sig.state] || sig.headline || "—";
    }
    if (metricsEl && plan) {
      const totalChecks = plan.buyChecklist.length;
      let etaChip = `<span>20日波 <b>${fmt2.format(m.vol20)}%</b> <small>需&lt;45%</small></span>`;
      if (m.vol20 >= 45 && window.wealthTechnicals?.projectVolatilityDropoff && Array.isArray(semiData.history_daily) && semiData.history_daily.length >= 21) {
        const dp = window.wealthTechnicals.projectVolatilityDropoff(
          semiData.history_daily.map(r => r[0]),
          semiData.history_daily.map(r => r[1]),
          45
        );
        if (dp?.normalDateApprox) {
          etaChip = `<span>降波预计 <b>${dp.normalDateApprox.slice(5)}前后</b> <small>剩${dp.normalSessions}交易日</small></span>`;
        }
      }
      metricsEl.innerHTML = [
        `<span>SMH <b>$${fmt2.format(m.close)}</b> (${pct(m.dd_ath)})</span>`,
        etaChip,
        `<span>买点 <b>${plan.buyPassedCount}/${totalChecks}</b></span>`,
        window.wealthVault?.isUnlocked?.()
          ? `<span>卖点1 <b>${Math.round(plan.priceMap.sell1)}</b> · 成本 <b>${Math.round(plan.priceMap.cost)}</b></span>`
          : `<span>卖点1 <b>${Math.round(plan.priceMap.sell1)}</b> · MA200 <b>${Math.round(plan.priceMap.ma200)}</b></span>`,
      ].join("");
    }
  }

  function saveProfile(p) {
    try {
      if (window.wealthVault) window.wealthVault.setItem(STORAGE_KEY, JSON.stringify(p));
      else window.localStorage?.setItem(STORAGE_KEY, JSON.stringify(p));
    } catch {}
  }

  const esc = s => String(s || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  function tipHtml(title, text) {
    return `<button type="button" class="help-tip" data-tip-title="${esc(title)}" data-tip="${esc(text)}" aria-label="${esc(title)}说明">?</button>`;
  }

  // 水平价格作战标尺（直观标出当前价在 买点 / 均线 / 成本 / 卖点 中的精确位置）
  function renderPriceLadder(pm) {
    const pins = [
      {label: "极端锚", price: pm.extremePit, cls: "is-buy"},
      {label: "MA20买点", price: pm.ma20, cls: "is-buy"},
      {label: "MA200", price: pm.ma200, cls: ""},
      {label: "卖点1", price: pm.sell1, cls: "is-sell"},
      {label: window.wealthVault?.isUnlocked?.() ? "你的成本" : "演示参考", price: pm.cost, cls: "is-cost"},
      {label: "过热卖3", price: pm.sell3, cls: "is-sell"},
    ].filter(x => Number.isFinite(x.price) && x.price > 0).sort((a, b) => a.price - b.price);

    const allPx = [pm.close, ...pins.map(x => x.price)];
    const lo = Math.min(...allPx) * 0.94;
    const hi = Math.max(...allPx) * 1.04;
    const pos = v => Math.max(2, Math.min(98, ((v - lo) / Math.max(1e-6, hi - lo)) * 100));

    // 自动错开相邻太近的标签（上下交错避免文字重叠，左右两端微调锚点不顶边）
    const pinHtml = pins.map((p, idx) => {
      const side = idx % 2 === 0 ? "is-bot" : "is-top";
      const pctPos = pos(p.price);
      const tx = pctPos > 88 ? " style=\"transform:translateX(-82%)\"" : pctPos < 12 ? " style=\"transform:translateX(-18%)\"" : "";
      return `<div class="semi-ladder-pin ${p.cls} ${side}" style="left:${pctPos.toFixed(1)}%"><span${tx}>${p.label}<br>$${Math.round(p.price)}</span></div>`;
    }).join("");

    const nowPos = pos(pm.close).toFixed(1);
    return `
      <div class="semi-ladder">
        <div class="semi-ladder-head">
          <strong>SMH 实时价位作战标尺（现价 $${fmt2.format(pm.close)}）</strong>
          <span>蓝色区：深跌等右侧买点 ｜ 绿色中段：健康巡航 ｜ 红色右端：卖点收口与过热熔断</span>
        </div>
        <div class="semi-ladder-track">
          ${pinHtml}
          <div class="semi-ladder-now" style="left:${nowPos}%">
            <div class="semi-ladder-now-tag">现价 $${fmt2.format(pm.close)}</div>
            <div class="semi-ladder-now-dot"></div>
          </div>
        </div>
      </div>
    `;
  }

  // 主图渲染：支持「真实 SMH 价格+均线+历史买卖点」、「技术背离三联图」和「SMH vs QQQ/XLK 相对走势」三模式
  function renderSemiChart(container, semiData, opts) {
    const {chartMode, rangeKey, subMode, userCost} = opts;
    const daily = semiData.history_daily || [];
    const weekly = semiData.history_weekly || [];
    const markers = semiData.signal_markers || [];

    if (chartMode === "tech" && window.wealthTechnicals?.computeTechnicalSeries) {
      const useWeekly = (rangeKey === "3y" || rangeKey === "5y") && weekly.length >= 35;
      const rawTechInput = useWeekly
        ? weekly.map(r => ({
            // 周线模式不混入日线 MA20 (r[8])，让 computeTechnicalSeries 基于 20 周收盘价计算真正的 20 周布林带
            date: r[0], close: r[6], ma20: null, ma200: r[7], vol20: r[5],
            dev200: r[7] > 0 ? ((r[6] / r[7]) - 1) * 100 : null,
          }))
        : daily.map(r => ({
            date: r[0], close: r[1], ma20: r[2], ma200: r[4], vol20: r[5],
            dev200: r[4] > 0 ? ((r[1] / r[4]) - 1) * 100 : null,
          }));
      if (rawTechInput.length >= 30) {
        const fullTech = window.wealthTechnicals.computeTechnicalSeries(rawTechInput, {
          cadence: useWeekly ? "weekly" : "daily",
        });
        const take = useWeekly
          ? (rangeKey === "3y" ? Math.min(157, fullTech.length) : fullTech.length)
          : (rangeKey === "6m" ? Math.min(126, fullTech.length) : fullTech.length);
        window.wealthTechnicals.renderMultiPaneTechChart(
          container,
          fullTech.slice(-take),
          useWeekly ? "半导体 SMH（周线）" : "半导体 SMH（日线）"
        );
        return;
      }
    }

    let series = [];
    if (chartMode === "price") {
      if ((rangeKey === "6m" || rangeKey === "1y") && daily.length >= 20) {
        const take = rangeKey === "6m" ? 126 : daily.length;
        series = daily.slice(-take).map(r => ({
          date: r[0], close: r[1], ma20: r[2], ma60: r[3], ma200: r[4],
          vol20: r[5], scissors: r[6], state: r[7],
          dev200: r[4] > 0 ? ((r[1] / r[4]) - 1) * 100 : 0,
        }));
      } else {
        const take = rangeKey === "3y" ? 157 : weekly.length;
        series = weekly.slice(-take).map(r => ({
          date: r[0], close: r[6], ma200: r[7], ma20: r[8] ?? null, ma60: r[9] ?? null,
          vol20: r[5], scissors: r[4], state: r[10] || "green",
          dev200: r[7] > 0 ? ((r[6] / r[7]) - 1) * 100 : 0,
        }));
      }
    } else {
      const take = rangeKey === "6m" ? 27 : rangeKey === "1y" ? 53 : rangeKey === "3y" ? 157 : weekly.length;
      const rows = weekly.slice(-take);
      if (rows.length >= 5) {
        const s0 = rows[0][1], q0 = rows[0][2], x0 = rows[0][3] || 100;
        series = rows.map(r => ({
          date: r[0],
          smh: (r[1] / s0) * 100,
          qqq: (r[2] / q0) * 100,
          xlk: r[3] ? (r[3] / x0) * 100 : null,
          close: r[6], ma200: r[7], vol20: r[5], scissors: r[4], state: r[10] || "green",
          dev200: r[7] > 0 ? ((r[6] / r[7]) - 1) * 100 : 0,
        }));
      }
    }

    if (series.length < 5) {
      container.innerHTML = `<p class="semi-empty">历史走势数据不足。</p>`;
      return;
    }

    const W = 960, H1 = 270, H2 = 132;
    const padL = 58, padR = 64, padT = 20, padB = 22;
    const xOf = i => padL + (i / Math.max(1, series.length - 1)) * (W - padL - padR);

    // 匹配落在当前窗口内的历史买/卖点标点
    const dMin = series[0].date, dMax = series[series.length - 1].date;
    const visMarkers = [];
    if (chartMode === "price") {
      for (const mk of markers) {
        if (mk.date < dMin || mk.date > dMax) continue;
        // 找到最近日期索引
        let bestI = 0, bestDiff = Infinity;
        const tMk = Date.parse(mk.date);
        for (let i = 0; i < series.length; i++) {
          const diff = Math.abs(Date.parse(series[i].date) - tMk);
          if (diff < bestDiff) { bestDiff = diff; bestI = i; }
        }
        visMarkers.push({...mk, idx: bestI});
      }
    }

    const overheatMult = 1 + (Number(semiData?.triggers?.overheat_red_dev_pct) || 40) / 100;
    const overheatLbl = `+${Number(semiData?.triggers?.overheat_red_dev_pct) || 40}%`;

    // 计算主图 Y 轴范围
    let minY1, maxY1, topLayers = "", legendHtml = "";
    if (chartMode === "price") {
      const ys = [];
      for (const r of series) {
        ys.push(r.close);
        if (Number.isFinite(r.ma200)) ys.push(r.ma200, r.ma200 * overheatMult, r.ma200 * 0.80);
        if (Number.isFinite(r.ma20)) ys.push(r.ma20);
        if (Number.isFinite(r.ma60)) ys.push(r.ma60);
      }
      if (Number.isFinite(userCost) && userCost > 0 && userCost <= Math.max(...ys) * 1.45 && userCost >= Math.min(...ys) * 0.65) {
        ys.push(userCost);
      }
      minY1 = Math.min(...ys) * 0.96;
      maxY1 = Math.max(...ys) * 1.04;
    } else {
      const ys = series.flatMap(r => [r.smh, r.qqq, r.xlk].filter(Number.isFinite));
      minY1 = Math.min(...ys) * 0.96;
      maxY1 = Math.max(...ys) * 1.04;
    }
    const y1Of = v => padT + (1 - (v - minY1) / Math.max(1e-6, maxY1 - minY1)) * (H1 - padT - padB);
    const pathOf = getter => {
      const cmds = [];
      let started = false;
      for (let i = 0; i < series.length; i++) {
        const v = getter(series[i]);
        if (!Number.isFinite(v)) { started = false; continue; }
        cmds.push(`${started ? "L" : "M"}${xOf(i).toFixed(1)},${y1Of(v).toFixed(1)}`);
        started = true;
      }
      return cmds.join(" ");
    };

    const ticks1 = [minY1, minY1 + (maxY1 - minY1) * 0.33, minY1 + (maxY1 - minY1) * 0.67, maxY1];
    const grid1 = ticks1.map(t =>
      `<line x1="${padL}" x2="${W - padR}" y1="${y1Of(t).toFixed(1)}" y2="${y1Of(t).toFixed(1)}" class="semi-grid"/>` +
      `<text x="${padL - 8}" y="${y1Of(t).toFixed(1)}" text-anchor="end" dominant-baseline="central" class="semi-axis">${chartMode === "price" ? "$" + Math.round(t) : Math.round(t)}</text>`
    ).join("");

    if (chartMode === "price") {
      // 红色过热卖区带 (MA200*1.40 之上到顶) 与蓝色深跌带 (MA200*0.80 以下到底)
      const topBandPts = series.map((r, i) => `${xOf(i).toFixed(1)},${y1Of(r.ma200 * overheatMult).toFixed(1)}`);
      const topArea = `M${xOf(0).toFixed(1)},${padT} L${topBandPts.join(" L")} L${xOf(series.length - 1).toFixed(1)},${padT} Z`;
      const botBandPts = series.map((r, i) => `${xOf(i).toFixed(1)},${y1Of(r.ma200 * 0.80).toFixed(1)}`);
      const botArea = `M${xOf(0).toFixed(1)},${H1 - padB} L${botBandPts.join(" L")} L${xOf(series.length - 1).toFixed(1)},${H1 - padB} Z`;

      // 用户持仓成本金色水平线
      let costLine = "";
      if (Number.isFinite(userCost) && userCost >= minY1 && userCost <= maxY1) {
        const yc = y1Of(userCost).toFixed(1);
        costLine = `
          <line x1="${padL}" x2="${W - padR}" y1="${yc}" y2="${yc}" stroke="#eab308" stroke-width="1.5" stroke-dasharray="6 4"/>
          <rect x="${W - padR + 4}" y="${(Number(yc) - 9).toFixed(1)}" width="58" height="18" rx="4" fill="#eab308"/>
          <text x="${W - padR + 33}" y="${yc}" text-anchor="middle" dominant-baseline="central" font-size="10" font-weight="750" fill="#0f172a">成本$${Math.round(userCost)}</text>
        `;
      }

      // 现价右侧价签 + 曲线末端低频生命呼吸锚点
      const lastR = series[series.length - 1];
      const xLast = xOf(series.length - 1).toFixed(1);
      const yLast = y1Of(lastR.close).toFixed(1);
      const pulseTone = semiData?.signal?.state || lastR.state || "orange";
      const nowTag = `
        <g class="wg-live-anchor" id="semi-live-anchor" data-pulse-tone="${pulseTone}">
          <circle class="wg-live-halo" cx="${xLast}" cy="${yLast}" r="5.2"/>
          <circle class="wg-live-core" cx="${xLast}" cy="${yLast}" r="3.8"/>
        </g>
        <rect x="${W - padR + 4}" y="${(Number(yLast) - 9).toFixed(1)}" width="58" height="18" rx="4" fill="#ea580c"/>
        <text x="${W - padR + 33}" y="${yLast}" text-anchor="middle" dominant-baseline="central" font-size="10" font-weight="750" fill="#fff">$${Math.round(lastR.close)}</text>
      `;

      // 历史买/卖点标点
      const mkSvg = visMarkers.map(mk => {
        const mx = xOf(mk.idx).toFixed(1);
        const my = y1Of(series[mk.idx].close).toFixed(1);
        const col = mk.type === "BUY" ? "#16a34a" : mk.type === "SELL" ? "#dc2626" : "#d97706";
        const ch = mk.type === "BUY" ? "B" : mk.type === "SELL" ? "S" : "T";
        const dy = mk.type === "BUY" ? 16 : -16;
        return `
          <g>
            <line x1="${mx}" x2="${mx}" y1="${my}" y2="${(Number(my) + dy).toFixed(1)}" stroke="${col}" stroke-width="1.4"/>
            <circle cx="${mx}" cy="${(Number(my) + dy).toFixed(1)}" r="8.5" fill="${col}" stroke="#fff" stroke-width="1.5"/>
            <text x="${mx}" y="${(Number(my) + dy + 0.5).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="9.5" font-weight="800" fill="#fff">${ch}</text>
          </g>
        `;
      }).join("");

      topLayers = `
        <path d="${topArea}" fill="#dc2626" opacity="0.07"/>
        <path d="${botArea}" fill="#2563eb" opacity="0.08"/>
        <path d="${pathOf(r => r.ma200 * overheatMult)}" fill="none" stroke="#dc2626" stroke-width="1.1" stroke-dasharray="4 3" opacity="0.7"/>
        <path d="${pathOf(r => r.ma200 * 0.80)}" fill="none" stroke="#2563eb" stroke-width="1.1" stroke-dasharray="4 3" opacity="0.7"/>
        <path d="${pathOf(r => r.ma200)}" fill="none" stroke="#a855f7" stroke-width="1.8" opacity="0.9"/>
        <path d="${pathOf(r => r.ma60)}" fill="none" stroke="#f59e0b" stroke-width="1.3" stroke-dasharray="3 3" opacity="0.8"/>
        <path d="${pathOf(r => r.ma20)}" fill="none" stroke="#38bdf8" stroke-width="1.6" opacity="0.95"/>
        ${costLine}
        <path d="${pathOf(r => r.close)}" fill="none" stroke="#ea580c" stroke-width="2.4" class="wg-curve-reveal"/>
        ${mkSvg}
        ${nowTag}
      `;
      legendHtml = `
        <span><i style="background:#ea580c"></i>SMH 收盘价</span>
        <span><i style="background:#38bdf8"></i>MA20（买点线）</span>
        <span><i style="background:#f59e0b"></i>MA60</span>
        <span><i style="background:#a855f7"></i>MA200（牛熊线）</span>
        <span><i style="background:#eab308"></i>${window.wealthVault?.isUnlocked?.() ? "你的持仓成本" : "演示参考线"}</span>
        <span><b class="semi-legend-dot" style="background:#16a34a">B</b>蓝灯买点(连站3日)</span>
        <span><b class="semi-legend-dot" style="background:#dc2626">S</b>红灯卖点(${overheatLbl})</span>
        <span><b class="semi-legend-dot" style="background:#d97706">T</b>偏热收口(+25%)</span>
      `;
    } else {
      topLayers = `
        <line x1="${padL}" x2="${W - padR}" y1="${y1Of(100).toFixed(1)}" y2="${y1Of(100).toFixed(1)}" class="semi-zero"/>
        <path d="${pathOf(r => r.qqq)}" fill="none" stroke="#2563eb" stroke-width="2" opacity="0.9"/>
        <path d="${pathOf(r => r.xlk)}" fill="none" stroke="#16a34a" stroke-width="1.8" stroke-dasharray="4 3" opacity="0.85"/>
        <path d="${pathOf(r => r.smh)}" fill="none" stroke="#ea580c" stroke-width="2.4" class="wg-curve-reveal"/>
        <g class="wg-live-anchor" id="semi-live-anchor" data-pulse-tone="${semiData?.signal?.state || "orange"}">
          <circle class="wg-live-halo" cx="${xOf(series.length - 1).toFixed(1)}" cy="${y1Of(series[series.length - 1].smh).toFixed(1)}" r="5.0"/>
          <circle class="wg-live-core" cx="${xOf(series.length - 1).toFixed(1)}" cy="${y1Of(series[series.length - 1].smh).toFixed(1)}" r="3.6"/>
        </g>
      `;
      legendHtml = `
        <span><i style="background:#ea580c"></i>SMH 纯半导体（起点=100）</span>
        <span><i style="background:#2563eb"></i>QQQ 纳指 100</span>
        <span><i style="background:#16a34a"></i>XLK 宽科技（非纯半导体）</span>
      `;
    }

    // 副图（波动率 45% / 剪刀差 +15pp / MA200 偏离 +40% & -20%）
    const overheatNum = Number(semiData?.triggers?.overheat_red_dev_pct) || 40;
    const subVals = series.map(r => subMode === "vol" ? r.vol20 : subMode === "dev200" ? r.dev200 : r.scissors);
    const threshHi = subMode === "vol" ? 45 : subMode === "dev200" ? overheatNum : 15;
    const threshLo = subMode === "dev200" ? -20 : null;
    const minY2 = Math.min(subMode === "vol" ? 0 : -24, ...subVals) - 2;
    const maxY2 = Math.max(threshHi + 8, ...subVals) + 3;
    const y2Of = v => 14 + (1 - (v - minY2) / Math.max(1e-6, maxY2 - minY2)) * (H2 - 34);
    const subPath = series.map((r, i) => `${i === 0 ? "M" : "L"}${xOf(i).toFixed(1)},${y2Of(subVals[i]).toFixed(1)}`).join(" ");
    const yThreshHi = y2Of(threshHi);
    const yZero2 = y2Of(0);
    const subColor = subMode === "vol" ? "#dc2626" : subMode === "dev200" ? "#a855f7" : "#38bdf8";
    const subLabel = subMode === "vol" ? "45% 波动黑洞红线（买点须低于此线）"
      : subMode === "dev200" ? `+${overheatNum}% 红灯卖压线 / −20% 蓝灯深跌带`
      : "+15pp 剪刀差警戒线";

    const dateIdx = [0, Math.floor(series.length * 0.25), Math.floor(series.length * 0.5), Math.floor(series.length * 0.75), series.length - 1];
    const xLabels = dateIdx.map(i => `<text x="${xOf(i).toFixed(1)}" y="${H2 - 4}" text-anchor="${i === series.length - 1 ? "end" : i === 0 ? "start" : "middle"}" class="semi-axis">${series[i].date.slice(0, 10)}</text>`).join("");

    container.innerHTML = `
      <div class="semi-chart-readout" id="semi-chart-readout">悬停下方走势图，查看任意交易日精确价格、MA20/MA60/MA200 均线、波动率与买卖点状态</div>
      <div class="semi-svg-stack">
        <svg viewBox="0 0 ${W} ${H1}" class="semi-svg" id="semi-svg-top" role="img" aria-label="SMH 价格趋势与历史买卖点图">
          ${grid1}
          ${topLayers}
          <line id="semi-cross-x1" x1="0" x2="0" y1="${padT}" y2="${H1 - padB}" class="semi-cross" visibility="hidden"/>
          <line id="semi-cross-y1" x1="${padL}" x2="${W - padR}" y1="0" y2="0" class="semi-cross" visibility="hidden"/>
          <circle id="semi-dot-main" class="wg-magnetic-dot" r="4.5" fill="#ea580c" stroke="#fff" stroke-width="1.5" visibility="hidden"/>
          <rect x="${padL}" y="${padT}" width="${W - padL - padR}" height="${H1 - padT - padB}" fill="transparent"/>
        </svg>
        <svg viewBox="0 0 ${W} ${H2}" class="semi-svg" id="semi-svg-bot" role="img" aria-label="波动率与偏离副图">
          <rect x="${padL}" y="14" width="${W - padL - padR}" height="${Math.max(0, yThreshHi - 14).toFixed(1)}" fill="#dc2626" opacity="0.06"/>
          ${threshLo !== null ? `<rect x="${padL}" y="${y2Of(threshLo).toFixed(1)}" width="${W - padL - padR}" height="${Math.max(0, (H2 - 20) - y2Of(threshLo)).toFixed(1)}" fill="#2563eb" opacity="0.07"/>` : ""}
          ${subMode !== "vol" ? `<line x1="${padL}" x2="${W - padR}" y1="${yZero2.toFixed(1)}" y2="${yZero2.toFixed(1)}" class="semi-zero"/>` : ""}
          <line x1="${padL}" x2="${W - padR}" y1="${yThreshHi.toFixed(1)}" y2="${yThreshHi.toFixed(1)}" stroke="#dc2626" stroke-width="1.3" stroke-dasharray="4 3"/>
          ${threshLo !== null ? `<line x1="${padL}" x2="${W - padR}" y1="${y2Of(threshLo).toFixed(1)}" y2="${y2Of(threshLo).toFixed(1)}" stroke="#2563eb" stroke-width="1.2" stroke-dasharray="4 3"/>` : ""}
          <text x="${padL - 8}" y="${yThreshHi.toFixed(1)}" text-anchor="end" dominant-baseline="central" class="semi-axis-warn">${subMode === "vol" ? "45%" : subMode === "dev200" ? `+${overheatNum}%` : "+15pp"}</text>
          ${threshLo !== null ? `<text x="${padL - 8}" y="${y2Of(threshLo).toFixed(1)}" text-anchor="end" dominant-baseline="central" class="semi-axis" fill="#3b82f6">−20%</text>` : ""}
          <text x="${W - padR}" y="${(yThreshHi - 5).toFixed(1)}" text-anchor="end" class="semi-axis-warn">${subLabel}</text>
          <path d="${subPath}" fill="none" stroke="${subColor}" stroke-width="2" class="wg-curve-reveal"/>
          <line id="semi-cross-x2" x1="0" x2="0" y1="14" y2="${H2 - 20}" class="semi-cross" visibility="hidden"/>
          <circle id="semi-dot-sub" class="wg-magnetic-dot" r="4" fill="${subColor}" stroke="#fff" stroke-width="1.5" visibility="hidden"/>
          ${xLabels}
          <rect x="${padL}" y="14" width="${W - padL - padR}" height="${H2 - 34}" fill="transparent"/>
        </svg>
      </div>
      <div class="semi-legend">${legendHtml}</div>
    `;

    const readout = container.querySelector("#semi-chart-readout");
    const cx1 = container.querySelector("#semi-cross-x1");
    const cy1 = container.querySelector("#semi-cross-y1");
    const cx2 = container.querySelector("#semi-cross-x2");
    const dotM = container.querySelector("#semi-dot-main");
    const dotSub = container.querySelector("#semi-dot-sub");

    const liveAnc = container.querySelector("#semi-live-anchor");

    function updateHover(evt, svgEl) {
      const rect = svgEl.getBoundingClientRect();
      const relX = ((evt.clientX - rect.left) / rect.width) * W;
      const frac = Math.max(0, Math.min(1, (relX - padL) / (W - padL - padR)));
      const idx = Math.round(frac * (series.length - 1));
      if (liveAnc) {
        if (idx < series.length - 1) liveAnc.setAttribute("data-hover-dim", "true");
        else liveAnc.removeAttribute("data-hover-dim");
      }
      const r = series[idx];
      const xx = xOf(idx).toFixed(1);
      const mainVal = chartMode === "price" ? r.close : r.smh;
      const yM = y1Of(mainVal).toFixed(1);
      const ySub = y2Of(subVals[idx]).toFixed(1);
      for (const el of [cx1, cy1, cx2, dotM, dotSub]) el.setAttribute("visibility", "visible");
      cx1.setAttribute("x1", xx); cx1.setAttribute("x2", xx);
      cy1.setAttribute("y1", yM); cy1.setAttribute("y2", yM);
      cx2.setAttribute("x1", xx); cx2.setAttribute("x2", xx);
      dotM.setAttribute("cx", xx); dotM.setAttribute("cy", yM);
      dotSub.setAttribute("cx", xx); dotSub.setAttribute("cy", ySub);

      const nearMk = visMarkers.find(mk => Math.abs(mk.idx - idx) <= 1);
      const mkTxt = nearMk ? ` ｜ <strong style="color:${nearMk.type === "BUY" ? "#16a34a" : "#dc2626"}">★ ${nearMk.label}</strong>` : "";
      if (chartMode === "price") {
        const ma20Txt = Number.isFinite(r.ma20) ? ` ｜ MA20 <b>$${fmt2.format(r.ma20)}</b>` : "";
        const ma200Txt = Number.isFinite(r.ma200) ? ` ｜ MA200 <b>$${fmt2.format(r.ma200)}</b> (${pct(r.dev200, true)})` : "";
        readout.innerHTML = `<strong>${r.date}</strong> [${STATE_CN[r.state] || r.state}] ｜ SMH <b>$${fmt2.format(r.close)}</b>${ma20Txt}${ma200Txt} ｜ 20日波 <b>${fmt2.format(r.vol20)}%</b> ｜ 剪刀差 <b>${pp(r.scissors)}</b>${mkTxt}`;
      } else {
        const xlkTxt = Number.isFinite(r.xlk) ? ` ｜ XLK <b>${pct(r.xlk - 100, true)}</b>` : "";
        readout.innerHTML = `<strong>${r.date}</strong> ｜ SMH <b>$${fmt2.format(r.close)}</b> (${pct(r.smh - 100, true)}) ｜ QQQ <b>${pct(r.qqq - 100, true)}</b>${xlkTxt} ｜ 20日波 <b>${fmt2.format(r.vol20)}%</b> ｜ 剪刀差 <b>${pp(r.scissors)}</b>`;
      }
    }

    function clearHover() {
      for (const el of [cx1, cy1, cx2, dotM, dotSub]) el.setAttribute("visibility", "hidden");
      if (liveAnc) liveAnc.removeAttribute("data-hover-dim");
    }

    for (const svgEl of container.querySelectorAll(".semi-svg")) {
      svgEl.addEventListener("mousemove", e => updateHover(e, svgEl));
      svgEl.addEventListener("mouseleave", clearHover);
    }
  }

  function renderCiscoTrendSvg(container, eco, rangeKey) {
    if (!container) return;
    const raw = Array.isArray(eco?.history) ? eco.history : [];
    if (raw.length < 4) {
      container.innerHTML = `<p class="semi-empty" style="margin:8px 0;">正在等待 26 年周期风险历史周线快照（刷新一次本机行情后自动呈现）。</p>`;
      return;
    }

    const is26y = eco?.model_version === "26Y-Empirical-4Pillar" || raw[0].length >= 12;
    const redCut = Number(eco?.red_threshold) || (is26y ? 60 : 65);
    const weeksMap = {"1y": 53, "5y": 261, "10y": 522, "all": raw.length};
    const count = weeksMap[rangeKey] || raw.length;
    const rows = raw.slice(-Math.min(raw.length, count)).map(r => ({
      date: r[0],
      score: Number(r[1]),
      smh: Number(r[2]),
      p1: Number(r[3]),
      p2: Number(r[4]),
      p3: Number(r[5]),
      p4: Number(r[6]),
      m1: Number(r[7]),
      m2: Number(r[8]),
      baa: r[9] == null ? null : Number(r[9]),
      caputil: r.length > 10 && r[10] != null ? Number(r[10]) : null,
      invYoy: r.length > 11 && r[11] != null ? Number(r[11]) : null,
    }));

    const W = 920, pL = 50, pR = 132;
    const plotW = W - pL - pR;
    const n = rows.length;
    const xAt = i => pL + (i / Math.max(1, n - 1)) * plotW;

    // Top chart: SMH Price (auto log scale when span > 6 years so 2000-2018 is crystal clear!)
    const H1 = 138, t1 = 16, b1 = 16;
    const h1 = H1 - t1 - b1;
    const smhVals = rows.map(r => r.smh).filter(v => Number.isFinite(v) && v > 0);
    const sMinRaw = Math.min(...smhVals), sMaxRaw = Math.max(...smhVals);
    const useLog = n > 320 && (sMaxRaw / Math.max(0.01, sMinRaw)) > 4.0;
    const sMin = useLog ? Math.max(4, sMinRaw * 0.85) : Math.max(0, Math.floor(sMinRaw * 0.85));
    const sMax = useLog ? (sMaxRaw * 1.15) : Math.ceil(sMaxRaw * 1.08);
    const y1 = v => {
      const vc = Math.max(sMin, v);
      const frac = useLog
        ? (Math.log(vc) - Math.log(sMin)) / Math.max(1e-6, Math.log(sMax) - Math.log(sMin))
        : (vc - sMin) / Math.max(1e-6, sMax - sMin);
      return t1 + (1 - frac) * h1;
    };

    // Bottom chart: 26Y 4-Pillar Risk Score (0-100)
    const H2 = 178, t2 = 16, b2 = 28;
    const h2 = H2 - t2 - b2;
    const y2 = v => t2 + (1 - Math.max(0, Math.min(100, v)) / 100) * h2;

    // Shading bands on top chart whenever risk score >= 35 (amber) or >= redCut (red)
    const stepW = plotW / Math.max(1, n - 1);
    const riskShades = [];
    for (let i = 0; i < n; i++) {
      const sc = rows[i].score;
      if (sc >= 35) {
        const x0 = Math.max(pL, xAt(i) - stepW * 0.5);
        const w = Math.min(pL + plotW - x0, Math.max(1.2, stepW + 0.5));
        const fill = sc >= redCut ? "rgba(220,38,38,0.18)" : "rgba(217,119,6,0.10)";
        riskShades.push(`<rect x="${x0.toFixed(1)}" y="${t1}" width="${w.toFixed(1)}" height="${h1}" fill="${fill}"/>`);
      }
    }

    const smhPath = rows.map((r, i) => `${i === 0 ? "M" : "L"}${xAt(i).toFixed(1)},${y1(r.smh).toFixed(1)}`).join(" ");
    const smhArea = `${smhPath} L${xAt(n - 1).toFixed(1)},${(t1 + h1).toFixed(1)} L${xAt(0).toFixed(1)},${(t1 + h1).toFixed(1)} Z`;

    const scorePath = rows.map((r, i) => `${i === 0 ? "M" : "L"}${xAt(i).toFixed(1)},${y2(r.score).toFixed(1)}`).join(" ");
    const scoreArea = `${scorePath} L${xAt(n - 1).toFixed(1)},${y2(0).toFixed(1)} L${xAt(0).toFixed(1)},${y2(0).toFixed(1)} Z`;

    const lastRow = rows[n - 1];
    const scoreColor = sc => (sc >= redCut ? "#dc2626" : sc >= 35 ? "#d97706" : "#16a34a");
    const zoneTag = sc => (sc >= redCut ? "高危红区" : sc >= 35 ? "洗盘黄区" : "健康绿区");

    // Historic crisis callout dots (pick local peak in each major crisis window if visible)
    const crisisWindows = [
      {label: "01思科", from: "2000-09-01", to: "2002-12-31"},
      {label: "08危机", from: "2008-08-01", to: "2009-04-30"},
      {label: "20熔断", from: "2020-02-01", to: "2020-05-31"},
      {label: "22深熊", from: "2022-04-01", to: "2022-12-31"},
    ];
    const callouts = [];
    for (const cw of crisisWindows) {
      let bestI = -1;
      for (let i = 0; i < n - 3; i++) {
        if (rows[i].date >= cw.from && rows[i].date <= cw.to) {
          if (bestI < 0 || rows[i].score > rows[bestI].score) bestI = i;
        }
      }
      if (bestI >= 0 && rows[bestI].score >= redCut) {
        const pr = rows[bestI];
        const px = Math.min(W - pR - 36, Math.max(pL + 36, xAt(bestI)));
        callouts.push(`
          <circle cx="${xAt(bestI).toFixed(1)}" cy="${y2(pr.score).toFixed(1)}" r="3.6" fill="#dc2626" stroke="#fff" stroke-width="1.2"/>
          <text x="${px.toFixed(1)}" y="${Math.max(t2 + 9, y2(pr.score) - 6).toFixed(1)}" text-anchor="middle" class="semi-ax" style="fill:#dc2626;font-weight:700;">${cw.label} ${Math.round(pr.score)}</text>
        `);
      }
    }
    // If no crisis callout matched (e.g. 1Y view), mark window peak
    if (!callouts.length) {
      let peakIdx = 0;
      for (let i = 1; i < n; i++) if (rows[i].score >= rows[peakIdx].score) peakIdx = i;
      if (peakIdx !== n - 1 && rows[peakIdx].score >= 35) {
        const pr = rows[peakIdx];
        const pc = scoreColor(pr.score);
        callouts.push(`
          <circle cx="${xAt(peakIdx).toFixed(1)}" cy="${y2(pr.score).toFixed(1)}" r="3.8" fill="${pc}" stroke="#fff" stroke-width="1.3"/>
          <text x="${Math.min(W - pR - 48, Math.max(pL + 48, xAt(peakIdx))).toFixed(1)}" y="${Math.max(t2 + 10, y2(pr.score) - 7).toFixed(1)}" text-anchor="middle" class="semi-ax" style="fill:${pc};font-weight:700;">区间峰值 ${pr.score}分 (${pr.date.slice(2, 7)})</text>
        `);
      }
    }

    const sTicks = useLog
      ? [sMin, Math.sqrt(sMin * sMax), sMax]
      : [sMin, (sMin + sMax) / 2, sMax];
    const topGrid = sTicks.map(v => `
      <line x1="${pL}" y1="${y1(v).toFixed(1)}" x2="${W - pR}" y2="${y1(v).toFixed(1)}" stroke="var(--line)" stroke-dasharray="2 3"/>
      <text x="${pL - 6}" y="${(y1(v) + 3.5).toFixed(1)}" text-anchor="end" class="semi-ax">$${v >= 20 ? Math.round(v) : v.toFixed(0)}</text>
    `).join("");

    const xTickFracs = n > 500 ? [0, 0.2, 0.4, 0.6, 0.8, 1] : [0, 0.25, 0.5, 0.75, 1];
    const xTicks = xTickFracs.map(f => {
      const idx = Math.min(n - 1, Math.round(f * (n - 1)));
      const lbl = n > 500 ? rows[idx].date.slice(0, 4) : rows[idx].date.slice(0, 7);
      return `<text x="${xAt(idx).toFixed(1)}" y="${H2 - 8}" text-anchor="${f === 0 ? "start" : f === 1 ? "end" : "middle"}" class="semi-ax">${lbl}</text>`;
    }).join("");

    const formatReadout = r => {
      const baaTxt = r.baa != null ? ` · BAA ${r.baa.toFixed(2)}%` : "";
      if (is26y) {
        const cuTxt = r.caputil != null ? ` · 产能 ${r.caputil.toFixed(1)}%` : "";
        return `<strong>${r.date}</strong> ｜ SMH <b>$${fmt2.format(r.smh)}</b> ｜ 26年实证风险分 <b style="color:${scoreColor(r.score)}">${r.score}/100（${zoneTag(r.score)}）</b> ｜ 拆分：信用 <b>${r.p1}</b> + 波动期权 <b>${r.p2}</b> + 全链宽度 <b>${r.p3}</b> + 实体周期 <b>${r.p4}</b> ｜ 全链站年线 <b>${r.m1}%</b>${baaTxt}${cuTxt}`;
      }
      return `<strong>${r.date}</strong> ｜ SMH <b>$${fmt2.format(r.smh)}</b> ｜ 风险分 <b style="color:${scoreColor(r.score)}">${r.score}/100（${zoneTag(r.score)}）</b> ｜ 拆分：${r.p1} + ${r.p2} + ${r.p3} + ${r.p4}${baaTxt}`;
    };

    const lastCol = scoreColor(lastRow.score);

    container.innerHTML = `
      <div class="semi-cisco-legend">
        <span><i class="semi-cisco-sw" style="background:#2563eb"></i>上图：SMH 价格${useLog ? "（对数坐标 · 26年走势清晰可见）" : ""}（底色淡黄=黄区 · 淡红=≥${redCut}红区）</span>
        <span><i class="semi-cisco-sw" style="background:var(--ink)"></i>下图：26年实证 4 支柱风险分（0–34绿 / 35–${redCut - 1}黄 / ≥${redCut}红）</span>
        <span><i class="semi-cisco-sw is-dash" style="border-color:#dc2626"></i>${redCut}分红区警戒线</span>
      </div>
      <div class="semi-cisco-readout" id="semi-cisco-readout">${formatReadout(lastRow)}</div>
      <div class="semi-svg-wrap">
        <svg viewBox="0 0 ${W} ${H1}" class="semi-svg semi-cisco-svg" data-cisco-part="top" role="img" aria-label="SMH 26年价格与高危期阴影联动图">
          <defs>
            <linearGradient id="ciscoSmhGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#2563eb" stop-opacity="0.18"/>
              <stop offset="100%" stop-color="#2563eb" stop-opacity="0.01"/>
            </linearGradient>
          </defs>
          ${riskShades.join("")}
          ${topGrid}
          <path d="${smhArea}" fill="url(#ciscoSmhGrad)"/>
          <path d="${smhPath}" fill="none" stroke="#2563eb" stroke-width="1.8"/>
          <circle cx="${xAt(n - 1).toFixed(1)}" cy="${y1(lastRow.smh).toFixed(1)}" r="4" fill="#2563eb" stroke="#fff" stroke-width="1.5"/>
          <text x="${(W - pR + 8).toFixed(1)}" y="${(t1 + 10).toFixed(1)}" text-anchor="start" class="semi-ax">高点 $${Math.round(sMaxRaw)}${useLog ? " (对数)" : ""}</text>
          <text x="${(W - pR + 8).toFixed(1)}" y="${Math.max(t1 + 26, y1(lastRow.smh) + 4).toFixed(1)}" text-anchor="start" class="semi-ax" style="fill:#2563eb;font-weight:700;">SMH $${fmt2.format(lastRow.smh)}</text>
          <line id="cisco-cx1" x1="0" y1="${t1}" x2="0" y2="${t1 + h1}" stroke="#dc2626" stroke-width="1" stroke-dasharray="3 3" visibility="hidden"/>
          <circle id="cisco-dot1" cx="0" cy="0" r="4.2" fill="#2563eb" stroke="#fff" stroke-width="1.6" visibility="hidden"/>
        </svg>
      </div>
      <div class="semi-svg-wrap" style="margin-top:4px;">
        <svg viewBox="0 0 ${W} ${H2}" class="semi-svg semi-cisco-svg" data-cisco-part="bot" role="img" aria-label="26年实证4支柱风险分历史走势图">
          <rect x="${pL}" y="${y2(100).toFixed(1)}" width="${plotW}" height="${(y2(redCut) - y2(100)).toFixed(1)}" fill="rgba(220,38,38,0.10)"/>
          <rect x="${pL}" y="${y2(redCut).toFixed(1)}" width="${plotW}" height="${(y2(35) - y2(redCut)).toFixed(1)}" fill="rgba(217,119,6,0.09)"/>
          <rect x="${pL}" y="${y2(35).toFixed(1)}" width="${plotW}" height="${(y2(0) - y2(35)).toFixed(1)}" fill="rgba(22,163,74,0.08)"/>
          <line x1="${pL}" y1="${y2(redCut).toFixed(1)}" x2="${W - pR}" y2="${y2(redCut).toFixed(1)}" stroke="#dc2626" stroke-width="1.2" stroke-dasharray="5 3"/>
          <line x1="${pL}" y1="${y2(35).toFixed(1)}" x2="${W - pR}" y2="${y2(35).toFixed(1)}" stroke="#d97706" stroke-width="1" stroke-dasharray="4 3"/>
          <line x1="${pL}" y1="${y2(0).toFixed(1)}" x2="${W - pR}" y2="${y2(0).toFixed(1)}" stroke="var(--line-strong)"/>
          <text x="${pL - 6}" y="${(y2(100) + 4).toFixed(1)}" text-anchor="end" class="semi-ax">100</text>
          <text x="${pL - 6}" y="${(y2(redCut) + 4).toFixed(1)}" text-anchor="end" class="semi-ax" style="fill:#dc2626;font-weight:700;">${redCut}</text>
          <text x="${pL - 6}" y="${(y2(35) + 4).toFixed(1)}" text-anchor="end" class="semi-ax" style="fill:#d97706;font-weight:700;">35</text>
          <text x="${pL - 6}" y="${(y2(0) + 3).toFixed(1)}" text-anchor="end" class="semi-ax">0</text>
          <text x="${(W - pR + 8).toFixed(1)}" y="${(y2((100 + redCut) / 2) + 3).toFixed(1)}" text-anchor="start" class="semi-ax" style="fill:#dc2626;font-weight:700;">红区 ≥${redCut} 禁买点</text>
          <text x="${(W - pR + 8).toFixed(1)}" y="${(y2((redCut + 35) / 2) + 3).toFixed(1)}" text-anchor="start" class="semi-ax" style="fill:#b45309;font-weight:700;">黄区 35–${redCut - 1} 盯拐头</text>
          <text x="${(W - pR + 8).toFixed(1)}" y="${(y2(17) + 3).toFixed(1)}" text-anchor="start" class="semi-ax" style="fill:#15803d;font-weight:700;">绿区 0–34 放心拿</text>
          <path d="${scoreArea}" fill="rgba(100,116,139,0.14)"/>
          <path d="${scorePath}" fill="none" stroke="var(--ink)" stroke-width="${n > 500 ? "1.35" : "2.0"}"/>
          ${callouts.join("")}
          <circle cx="${xAt(n - 1).toFixed(1)}" cy="${y2(lastRow.score).toFixed(1)}" r="4.6" fill="${lastCol}" stroke="#fff" stroke-width="1.6"/>
          ${xTicks}
          <line id="cisco-cx2" x1="0" y1="${t2}" x2="0" y2="${t2 + h2}" stroke="#dc2626" stroke-width="1" stroke-dasharray="3 3" visibility="hidden"/>
          <circle id="cisco-dot2" cx="0" cy="0" r="4.5" fill="#dc2626" stroke="#fff" stroke-width="1.6" visibility="hidden"/>
        </svg>
      </div>
    `;

    const readoutEl = container.querySelector("#semi-cisco-readout");
    const cx1 = container.querySelector("#cisco-cx1");
    const cx2 = container.querySelector("#cisco-cx2");
    const dot1 = container.querySelector("#cisco-dot1");
    const dot2 = container.querySelector("#cisco-dot2");

    const onMove = (evt, svgEl) => {
      const rect = svgEl.getBoundingClientRect();
      const svgX = ((evt.clientX - rect.left) / Math.max(1, rect.width)) * W;
      const frac = Math.max(0, Math.min(1, (svgX - pL) / plotW));
      const idx = Math.min(n - 1, Math.max(0, Math.round(frac * (n - 1))));
      const r = rows[idx];
      const xp = xAt(idx).toFixed(1);
      cx1.setAttribute("x1", xp); cx1.setAttribute("x2", xp); cx1.setAttribute("visibility", "visible");
      cx2.setAttribute("x1", xp); cx2.setAttribute("x2", xp); cx2.setAttribute("visibility", "visible");
      dot1.setAttribute("cx", xp); dot1.setAttribute("cy", y1(r.smh).toFixed(1)); dot1.setAttribute("visibility", "visible");
      dot2.setAttribute("cx", xp); dot2.setAttribute("cy", y2(r.score).toFixed(1));
      dot2.setAttribute("fill", scoreColor(r.score));
      dot2.setAttribute("visibility", "visible");
      if (readoutEl) readoutEl.innerHTML = formatReadout(r);
    };
    const onLeave = () => {
      for (const el of [cx1, cx2, dot1, dot2]) el.setAttribute("visibility", "hidden");
      if (readoutEl) readoutEl.innerHTML = formatReadout(lastRow);
    };

    for (const svgEl of container.querySelectorAll(".semi-cisco-svg")) {
      svgEl.addEventListener("mousemove", e => onMove(e, svgEl));
      svgEl.addEventListener("mouseleave", onLeave);
    }
  }

  function renderSemiconductorModule(container, semiData) {
    if (!container) return;
    if (semiData?.error || semiData?.stale || !semiData?.signal || !semiData?.metrics) {
      container.dataset.semiRenderedKey = "";
      window.openSemiWeeklyBrief = undefined;
      document.getElementById("semi-brief-backdrop")?.remove();
      container.textContent = "SMH 行情刷新失败，暂停交易建议。上次数据日 " + (semiData?.as_of || "未知");
      for (const id of ["home-semi-badge", "home-semi-headline", "home-semi-metrics"]) {
        const node = document.getElementById(id);
        if (node) node.textContent = id === "home-semi-badge" ? "行情待核" : "";
      }
      return;
    }

    // 去重：相同快照不重复覆写 DOM，防止 boot() 与 dashboard 双重渲染重置用户交互状态
    const renderKey = [
      semiData.checked || "",
      semiData.as_of || "",
      semiData.metrics?.close ?? "",
      semiData.signal?.state || "",
      semiData.credit_ladder?.macro_state || "",
      semiData.live_preview?.at || "",
    ].join("|");
    if (container.dataset.semiRenderedKey === renderKey && container.querySelector("#semi-chart-host")) {
      return;
    }
    container.dataset.semiRenderedKey = renderKey;

    // 保留重绘前的已展开抽屉 ID
    const openDetailIds = new Set(
      [...container.querySelectorAll("details[id][open]")].map(el => el.id)
    );

    if (semiData.signal.state === "blue" && (semiData.credit_ladder?.macro_state !== "green" ||
        semiData.triggers?.buy_checklist?.length !== 5 || !semiData.triggers.buy_checklist.every(c => c?.passed === true))) {
      semiData = {...semiData, signal: {...semiData.signal, state: "stale", badge: "信用待核",
        headline: "暂停买点", action_summary: "等待信用双灯确认"}};
    }
    const sig = semiData.signal;
    const m = semiData.metrics;
    const eco = semiData.ecosystem_radar || null;
    const bench = semiData.research_benchmarks || {};
    const markers = semiData.marker_basis === "next_open_complete" ? [...(semiData.signal_markers || [])].reverse() : [];
    let profile = loadProfile();
    let chartMode = container.dataset.semiChartMode || "price"; // price | tech | relative
    let rangeKey = container.dataset.semiRangeKey || "1y";      // 6m | 1y | 3y | 5y
    let subMode = container.dataset.semiSubMode || "vol";       // vol | scissors | dev200
    let ciscoRange = container.dataset.semiCiscoRange || "all"; // 1y | 3y | all
    const mcState = {mode: "all", paths: 10000, seed: 20261124};

    const ecoTrendCls = eco?.trend_dir === "up" ? "is-up" : eco?.trend_dir === "down" ? "is-down" : "is-flat";
    const ecoRedCut = Number(eco?.red_threshold) || 60;
    const ecoStruct = eco?.smh_structure || null;
    const ecoSec = eco?.sec_fundamentals || null;
    const ecoReal = eco?.real_economy || null;
    const layerColors = ["#2563eb", "#0891b2", "#d97706", "#7c3aed"];

    const structAndFundHtml = (ecoStruct || ecoSec) ? `
      <div class="semi-struct-grid">
        ${ecoStruct ? `
          <div class="semi-struct-card">
            <h4>SMH 四层产业链结构拆解</h4>
            <p class="semi-struct-sub">Top 3 权重约 38%、Top 10 约 75%；本轮设备与存储层回撤较深，反映市场对远期资本开支增速回归的折现</p>
            <div class="semi-layer-list">
              ${(ecoStruct.layers || []).map((lay, idx) => {
                const wt = (ecoStruct.weights || [])[idx] || {};
                const wPct = wt.weight_pct || 20;
                const col = layerColors[idx % layerColors.length];
                return `
                  <div class="semi-layer-item">
                    <div class="semi-layer-top">
                      <strong>${lay.layer}</strong>
                      <span>权重 <b>~${wPct}%</b> · 本轮 <b class="${lay.dd_now_52w <= -40 ? "is-neg" : ""}">${pct(lay.dd_now_52w)}</b></span>
                    </div>
                    <div class="semi-layer-bar-bg"><div class="semi-layer-bar-fill" style="width:${Math.min(100, wPct * 2)}%;background:${col}"></div></div>
                    <div class="semi-layer-meta">
                      <span>${wt.leaders || (lay.syms || []).join(" / ")}</span>
                      <span>26年年化 <b>${lay.cagr_26y}%</b> · 10年 <b>${lay.cagr_10y}%</b></span>
                    </div>
                  </div>
                `;
              }).join("")}
            </div>
            ${ecoStruct.etf_concentration_20y ? `
              <div class="semi-conc-strip">
                <strong>20 年集中度对比（2006–2026）：</strong>
                ${ecoStruct.etf_concentration_20y.slice(0, 3).map(e => `<b>${e.symbol}</b> 年化 ${e.cagr_20y}% (夏普 ${e.sharpe_20y})`).join(" ＞ ")}
                ——市值加权龙头集中度占优，无需切换至等权 XSD 或 SOXX。
              </div>
            ` : ""}
          </div>
        ` : ""}

        ${ecoSec ? `
          <div class="semi-struct-card">
            <h4>SEC 季报与 FRED 实体周期对照</h4>
            <p class="semi-struct-sub">基于已披露 SEC 10-Q 财报与美联储制造业产出/库存数据，区分估值杀跌与基本面恶化（注：季报存在天然披露时滞）</p>
            <div class="semi-fund-dual">
              <div class="semi-fund-alert is-warn">
                <strong>估值承压主因：云厂商资本开支强度与真实利率高位</strong><br>
                四大云近四季现金资本开支合计约 <b>$${ecoSec.cloud_capex_b}B</b>，占合并经营现金流 <b>${ecoSec.cloud_capex_ocf}%</b>（AMZN 达 <b>${ecoSec.cloud_details?.AMZN?.capex_pct_ocf ?? "—"}%</b>），叠加 10 年期 TIPS 真实利率 <b>${ecoReal?.dfii10_pct ?? "—"}%</b> 压制高估值弹性。
              </div>
              <div class="semi-fund-alert is-ok">
                <strong>基本面支撑：算力与设备景气仍在，未现渠道库存积压</strong><br>
                核心龙头合并毛利率整体维持高位（中位同比 <b>+${ecoSec.semi_med_gm_yoy}pp</b>；注：AVGO 含软件并购口径差异），中位存货−营收增速差为 <b>${ecoSec.semi_med_overhang}pp</b>（2022 库存周期高点为 +33.9pp），美联储半导体产能利用率 <b>${ecoReal?.caputil_pct ?? "—"}%</b> 未达过热阈值。
              </div>
            </div>
            <div class="semi-fund-pills">
              <div class="semi-fund-pill"><small>四大云 CapEx / OCF</small><strong class="is-neg">${ecoSec.cloud_capex_ocf}%</strong><span>近四季现金购置口径</span></div>
              <div class="semi-fund-pill"><small>10年真实利率 TIPS</small><strong class="is-neg">${ecoReal?.dfii10_pct ?? "—"}%</strong><span>折现率高位区间</span></div>
              <div class="semi-fund-pill"><small>半导体产能利用率</small><strong class="is-pos">${ecoReal?.caputil_pct ?? "—"}%</strong><span>低于历史 89% 过热顶</span></div>
              <div class="semi-fund-pill"><small>中位存货−营收差</small><strong class="is-pos">${ecoSec.semi_med_overhang}pp</strong><span>未现全行业库存积压</span></div>
            </div>
            ${ecoSec.semi_details ? `
              <div class="semi-tbl-wrap">
                <table class="semi-tbl">
                  <thead><tr><th>龙头财报</th><th>单季营收同比</th><th>合并毛利率 (同比)</th><th>期末 DIO 参考</th><th>存货−营收差</th></tr></thead>
                  <tbody>
                    ${["NVDA", "AVGO", "AMD", "AMAT", "LRCX", "TXN"].filter(s => ecoSec.semi_details[s]).map(s => {
                      const d = ecoSec.semi_details[s];
                      return `<tr>
                        <td><strong>${s}</strong><small class="semi-sub-name">${d.end}</small></td>
                        <td class="is-pos">+${d.rev_yoy}%</td>
                        <td>${d.gm_pct}% <small class="${d.gm_yoy_pp >= 0 ? "is-pos" : "is-neg"}">(${d.gm_yoy_pp >= 0 ? "+" : ""}${d.gm_yoy_pp}pp)</small></td>
                        <td>${d.dio}天</td>
                        <td class="${d.overhang_pp > 15 ? "is-neg" : "is-pos"}">${d.overhang_pp >= 0 ? "+" : ""}${d.overhang_pp}pp</td>
                      </tr>`;
                    }).join("")}
                  </tbody>
                </table>
              </div>
            ` : ""}
          </div>
        ` : ""}
      </div>
    ` : "";

    const ecoShortBadge = eco ? `${eco.score} / 100 · ${(eco.label || "").split("·")[0].trim()}` : "";
    const ecoSectionHtml = eco ? `
      <!-- 深度面板 1：多维周期环境评分与基本面体检（按需展开） -->
      <details class="console-disclosure semi-disclosure" id="semi-eco-disclosure">
        <summary>
          <span>多维周期环境评分与产业链基本面（2000–2026 四支柱 · 四层结构 · SEC 财报）${tipHtml("四支柱周期环境评分说明", "综合 ① 投资级信用与金融条件 (BAA+NFCI)、② 波动率与期权恐慌 (Vol+VXN)、③ 产业链 13 股均线宽度、④ 美联储制造业半导体产出与库存周期（各 25 分）。该评分用于观察宏观与产业所处环境，仅作右侧买点的风险参照，不用于高频调仓。")}</span>
          <span class="semi-bs-badge ${eco.state === "red" ? "is-red" : eco.state === "green" ? "is-go" : "is-wait"}">${ecoShortBadge}</span>
        </summary>
        <div class="semi-disclosure-body">
          <div class="semi-cisco-meter">
            <div class="semi-cisco-top">
              <div class="semi-cisco-score-row">
                <div class="semi-cisco-score">${eco.score} <small>/ 100 环境风险分</small></div>
                ${eco.trend_label ? `<span class="semi-cisco-trend-pill ${ecoTrendCls}">${eco.trend_label}</span>` : ""}
              </div>
              <span style="font-size:12px;color:var(--muted);">历史同口径峰值参照：2001 互联网泡沫 81.5 ｜ 2008 金融危机 80.5 ｜ 2020 疫情 75.0 ｜ 2022 加息熊市 61.3</span>
            </div>
            <div class="semi-cisco-bar">
              <div class="semi-cisco-needle" style="left:${Math.max(2, Math.min(98, eco.score))}%"></div>
            </div>
            <div class="semi-cisco-scale">
              <span>0–34 绿区 · 常态扩张</span>
              <span>35–${ecoRedCut - 1} 黄区 · 波动出清（观望等拐头）</span>
              <span>≥${ecoRedCut} 红区 · 信用/衰退共振（禁左侧买点）</span>
              <span>100</span>
            </div>
            <p class="semi-cisco-summary">${eco.summary}</p>
          </div>

          <div class="semi-cisco-chart-box">
            <div class="semi-cisco-chart-head">
              <div>
                <h4>26 年历史联动：四支柱风险分 vs SMH 价格走势（共 ${(eco.history || []).length} 周）</h4>
                <span>辅助观察指标（严禁用于高频波段以防 20% 税损）：风险分上冲阶段暂停抄底，高位回落并配合波动率收敛后再看右侧信号</span>
              </div>
              <div class="semi-seg" role="group" aria-label="26年趋势周期">
                <button type="button" data-cisco-range="1y" aria-pressed="false">近 1 年</button>
                <button type="button" data-cisco-range="5y" aria-pressed="false">近 5 年</button>
                <button type="button" data-cisco-range="10y" aria-pressed="false">近 10 年</button>
                <button type="button" data-cisco-range="all" aria-pressed="true">全部 26 年</button>
              </div>
            </div>
            <div id="semi-cisco-trend-host"></div>
          </div>

          <div class="semi-cisco-dims">
            ${(eco.components || []).map(c => `
              <div class="semi-cisco-dim">
                <div class="semi-cisco-dim-head">
                  <span>${c.name}</span>
                  <span class="semi-lamp-tag" data-lamp="${c.state}">${c.points}/${c.max}分</span>
                </div>
                <strong>${c.reading}</strong>
                <span>${c.note}</span>
              </div>
            `).join("")}
          </div>

          ${structAndFundHtml}

          <div class="semi-eco-tables">
            <div class="semi-eco-box">
              <h4>四大云厂商：趋势与资本开支强度</h4>
              <div class="semi-tbl-wrap">
                <table class="semi-tbl">
                  <thead><tr><th>标的</th><th>最新价</th><th>52周回撤</th><th>近四季 CapEx/OCF</th><th>年线位置</th></tr></thead>
                  <tbody>
                    ${(eco.hyperscalers || []).map(h => `
                      <tr>
                        <td><strong>${h.symbol}</strong><small class="semi-sub-name">${h.name}</small></td>
                        <td>$${fmt2.format(h.close)}</td>
                        <td class="${h.dd_252 <= -25 ? "is-neg" : ""}">${pct(h.dd_252)}</td>
                        <td class="${(h.capex_pct_ocf || 0) >= 85 ? "is-neg" : ""}">${h.capex_pct_ocf != null ? `<b>${h.capex_pct_ocf}%</b><small class="semi-sub-name">$${h.capex_b}B (${h.capex_yoy >= 0 ? "+" : ""}${h.capex_yoy}%)</small>` : pct(h.dev200, true)}</td>
                        <td><span class="semi-lamp-tag" data-lamp="${h.above_ma200 ? "green" : "red"}">${h.above_ma200 ? "年线上方" : "跌破年线"}</span></td>
                      </tr>
                    `).join("")}
                  </tbody>
                </table>
              </div>
            </div>

            <div class="semi-eco-box">
              <h4>SMH 三大权重支柱（≥2/3 站上 MA20 辅助确认企稳）</h4>
              <div class="semi-tbl-wrap">
                <table class="semi-tbl">
                  <thead><tr><th>核心权重</th><th>最新价</th><th>52周回撤</th><th>距MA200</th><th>MA20 状态</th></tr></thead>
                  <tbody>
                    ${(eco.pillars || []).map(p => `
                      <tr>
                        <td><strong>${p.symbol}</strong><small class="semi-sub-name">${p.name}</small></td>
                        <td>$${fmt2.format(p.close)}</td>
                        <td class="${p.dd_252 <= -35 ? "is-neg" : ""}">${pct(p.dd_252)}</td>
                        <td>${pct(p.dev200, true)}</td>
                        <td><span class="semi-lamp-tag" data-lamp="${p.above_ma20 ? "green" : "warn"}">${p.above_ma20 ? "站上 MA20" : "MA20 下方"}</span></td>
                      </tr>
                    `).join("")}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </details>
    ` : "";

    const alertsMeta = semiData.alerts || {};
    const alertCfg = {
      enabled: true,
      avg_cost: profile.smhAvgCost || Math.round(m.close || 400),
      approach_pct: 5,
      weekly_digest: true,
      pillar_rebound: true,
      sound: true,
      ...(alertsMeta.config || {}),
    };
    const armedRules = Array.isArray(alertsMeta.armed_rules) ? alertsMeta.armed_rules : [];
    const alertHistory = Array.isArray(alertsMeta.recent_history) ? alertsMeta.recent_history : [];

    const alertSectionHtml = ""; const _desktopOnlyAlertSection = `
      <!-- 深度面板 3：macOS 自动提醒与条件单哨兵（按需展开） -->
      <details class="console-disclosure semi-disclosure" id="semi-alerts-section">
        <summary>
          <span>macOS 自动提醒与条件单哨兵${tipHtml("本机静默提醒机制", "后台每小时刷新一次行情：平时静默不打扰；仅当右侧买点 5 项全达标、接近卖点/成本线 ≤5%、触达 +40% 过热线、环境风险分越过红线或周六 09:00 周报生成时推送原生系统通知，同周期自动去重。")}</span>
          <span class="semi-bs-badge ${alertCfg.enabled ? "is-go" : "is-wait"}" id="semi-alert-status-pill">${alertCfg.enabled ? "已开启 · 6 条哨兵在线" : "提醒已暂停"}</span>
        </summary>
        <div class="semi-disclosure-body">
          <div class="semi-alert-controls">
            <label class="semi-alert-chk"><input type="checkbox" id="semi-al-enabled" ${alertCfg.enabled ? "checked" : ""}>开启 macOS 自动提醒</label>
            <label class="semi-alert-num">距卖点剩 ≤ <input type="number" id="semi-al-appr" min="1" max="20" step="1" value="${Math.round(alertCfg.approach_pct)}"> % 提前提醒挂单</label>
            <label class="semi-alert-chk"><input type="checkbox" id="semi-al-weekly" ${alertCfg.weekly_digest ? "checked" : ""}>每周六 09:00 推送周报</label>
            <label class="semi-alert-chk"><input type="checkbox" id="semi-al-sound" ${alertCfg.sound ? "checked" : ""}>声音提示</label>
            <button type="button" class="semi-mini-btn" id="semi-al-save">保存并同步后台</button>
            <button type="button" class="semi-brief-btn" id="semi-al-test">发送测试通知</button>
            <span class="semi-alert-msg" id="semi-al-msg" aria-live="polite"></span>
          </div>

          ${armedRules.length ? `
            <div class="semi-alert-grid">
              ${armedRules.map(r => `
                <div class="semi-alert-rule ${r.triggered ? "is-hot" : ""}">
                  <div class="semi-alert-rule-top">
                    <strong>${r.name}</strong>
                    <span class="semi-lamp-tag" data-lamp="${r.triggered ? "red" : "green"}">${r.status}</span>
                  </div>
                  <p>${r.detail}</p>
                </div>
              `).join("")}
            </div>
          ` : ""}
          ${alertHistory.length ? `
            <p style="margin:10px 0 0;font-size:12px;color:var(--muted);">
              最近推送：${alertHistory.slice(0, 3).map(h => `[${h.sent_at}] ${h.title}（${h.subtitle}）`).join(" ｜ ")}
            </p>
          ` : `<p style="margin:10px 0 0;font-size:12px;color:var(--muted);">当前处于静默守卫状态，未触发越线提醒。</p>`}
        </div>
      </details>
    `;

    const lampOrder = [
      ["trend_foam", "趋势与泡沫 · MA200", "高于 200 日线 ≥+40% 触发红灯过热削峰；低于 −20% 进入深跌观察带。"],
      ["vol_physics", "波动率边界 · 45% 阈值", "SMH 20 日波动率 ≥45% 时方差拖累显著，规则要求回落至 <45% 方可右侧买入。"],
      ["scissors_repair", "右侧修复 · 连站 3 日 MA20", "深跌后需满足 BAA10Y 与 NFCI 双绿且连续 3 日收盘站稳上行 MA20，过滤早期假反弹。"],
      ["credit_radar", "信用传导 · CCC → BAA", "跟踪高收益债 CCC 压力是否向投资级企业债 BAA10Y 传染；BAA10Y 与 NFCI 双绿代表核心信用稳固。"],
    ];

    const heroHeadlineMap = {
      orange: "暂停左侧补仓 · 持仓静待波动率收敛",
      red: "进入 MA200 +40% 过热区 · 分批削减超配仓位",
      blue: "波动收敛且站稳上行 MA20 · 低配可分步右侧回补",
      green: "波动与趋势处常态区间 · 走廊内持仓不动",
    };
    const conciseSummaryMap = {
      orange: `当前 20 日波动率 ${fmt2.format(m.vol20)}% 远高于 45% 安全线，保持零操作，等待波动率回落并连续 3 日站稳上行 MA20（$${fmt2.format(m.ma20)}）。`,
      red: `当前高于 MA200 达 ${pct(m.dev200, true)}，按纪律将超出目标走廊的部分分批切回 QQQ 或现金。`,
      blue: `右侧买点条件满足，若仓位低于目标走廊可按 1/3 → 2/3 分批用新增资金回补；若仓位已足则继续持有。`,
      green: `低换手是港股 20% 盈利税制下的核心优势，权重位于走廊内无需调仓。`,
    };

    container.innerHTML = `
      <!-- 1. 四态总灯 Hero（结论先行） -->
      <div class="semi-hero" data-state="${sig.state}">
        <div class="semi-hero-top">
          <div>
            <span class="semi-state-pill" data-state="${sig.state}">${sig.badge}</span>
            <h3 class="semi-hero-headline">${heroHeadlineMap[sig.state] || sig.headline}</h3>
            <p class="semi-hero-action">${conciseSummaryMap[sig.state] || sig.action_summary}</p>
            <div class="semi-hero-actions">
              <button type="button" class="semi-brief-btn" id="semi-open-brief-btn">生成 60 秒决策周报</button>
              <button type="button" class="semi-mini-btn" id="semi-switch-tech-btn">查看技术背离图 (D/C)</button>
              <button type="button" class="semi-mini-btn" id="semi-jump-alerts-btn">自动提醒 · ${alertCfg.enabled ? "已开启" : "已暂停"}</button>
            </div>
          </div>
          <div class="semi-hero-meta">
            <div>基准收盘 <strong>${semiData.as_of}</strong>${Number.isFinite(m.chg_5d_pct) ? ` · 5日 <strong class="${m.chg_5d_pct < 0 ? "is-neg" : "is-pos"}">${pct(m.chg_5d_pct, true)}</strong>` : ""}</div>
            <div>SMH <strong>$${fmt2.format(m.close)}</strong> · 距前高 <strong class="${m.dd_ath < -15 ? "is-neg" : ""}">${pct(m.dd_ath)}</strong></div>
            <div>MA20 <strong>$${fmt2.format(m.ma20)}</strong> · MA200 <strong>$${fmt2.format(m.ma200)}</strong>${eco ? ` · 环境分 <strong>${eco.score}/100</strong>` : ""}</div>
          </div>
        </div>
        <div class="semi-lamps-grid">
          ${lampOrder.map(([key, title, desc]) => {
            const lp = sig.lamps[key] || {state: "green", label: "—", value: "—", detail: ""};
            return `
              <div class="semi-lamp" data-lamp="${lp.state}">
                <div class="semi-lamp-head">
                  <span>${title}${tipHtml(title, desc)}</span>
                  <i class="semi-dot" data-lamp="${lp.state}" aria-hidden="true"></i>
                </div>
                <strong class="semi-lamp-val">${lp.value}</strong>
                <span class="semi-lamp-tag" data-lamp="${lp.state}">${lp.label}</span>
                <p class="semi-lamp-detail">${lp.detail}</p>
              </div>
            `;
          }).join("")}
        </div>
      </div>

      <!-- 1.5 前瞻与主规则融合：当前所处节奏三步卡（直接回答现在做什么、下次哪天看） -->
      <div id="semi-pacing-host"></div>

      <!-- 2. 核心可视化：SMH 价格通道、成本线与历史买卖点 -->
      <section class="semi-card" aria-labelledby="semi-chart-title">
        <div class="semi-card-head">
          <div>
            <h3 id="semi-chart-title">SMH 价格通道、技术背离与历史买卖点${tipHtml("图表图层说明", "「价格与买卖点」展示收盘价、MA20/MA200 与个人成本线；切至「技术背离图 (D/C)」可直观看见布林通道、RSI(14) 与 MACD 如何提前在 $634 右肩标出橙色 D（禁追高/收口），在 $400 底部标出蓝色 C（禁割肉）。")}</h3>
            <p>直观定位当前价格与 MA20 右侧买点、个人成本线及右肩顶背离 / +40% 过热带的相对距离</p>
          </div>
          <div class="semi-chart-controls">
            <div class="semi-seg" role="group" aria-label="主图模式">
              <button type="button" data-semi-mode="price" aria-pressed="${chartMode === "price"}">价格与买卖点</button>
              <button type="button" data-semi-mode="tech" aria-pressed="${chartMode === "tech"}">技术背离图 (D/C)</button>
              <button type="button" data-semi-mode="relative" aria-pressed="${chartMode === "relative"}">对比 QQQ / XLK</button>
            </div>
            <div class="semi-seg" role="group" aria-label="切换周期">
              <button type="button" data-semi-range="6m" aria-pressed="${rangeKey === "6m"}">6 月</button>
              <button type="button" data-semi-range="1y" aria-pressed="${rangeKey === "1y"}">1 年</button>
              <button type="button" data-semi-range="3y" aria-pressed="${rangeKey === "3y"}">3 年</button>
              <button type="button" data-semi-range="5y" aria-pressed="${rangeKey === "5y"}">5 年</button>
            </div>
            <div class="semi-seg" id="semi-sub-seg" role="group" aria-label="切换副图" data-inactive="${chartMode === "tech"}" title="${chartMode === "tech" ? "当前「技术背离图」自带 RSI + MACD 副图；点击下方任意项将自动切回「价格与买卖点」视图" : "切换下方副图指标"}">
              <button type="button" data-semi-sub="vol" aria-pressed="${chartMode !== "tech" && subMode === "vol"}">20 日波动</button>
              <button type="button" data-semi-sub="scissors" aria-pressed="${chartMode !== "tech" && subMode === "scissors"}">剪刀差</button>
              <button type="button" data-semi-sub="dev200" aria-pressed="${chartMode !== "tech" && subMode === "dev200"}">MA200 偏离</button>
            </div>
          </div>
        </div>
        <div id="semi-chart-host"></div>
        <div id="semi-ladder-host"></div>
      </section>

      <!-- 3. 明确买点 & 明确卖点作战双卡 -->
      <div class="semi-bs-grid" id="semi-buysell-host"></div>

      <!-- 4. 个人持仓占比与港股 20% 税务摘要（结论先行，参数表单按需展开） -->
      <section class="semi-card" aria-labelledby="semi-personal-title">
        <div class="semi-card-head">
          <div>
            <h3 id="semi-personal-title">个人仓位占比与港股 20% 税务测算${tipHtml("双口径仓位占比说明", "分别核算 SMH 占「人民币+美元全家庭总资产」比例（15%–20% 为稳健区间）与占「港美股美元账户」比例（美元账户单一口径占比显著更高），所有参数仅保存在本机浏览器。")}</h3>
            <p>结果先行展示；如需修改账户市值、持仓均价或当年已实现盈利，展开下方参数抽屉即可实时重算</p>
          </div>
        </div>

        <div class="semi-tax-discipline-banner" style="margin:0 0 12px;padding:10px 13px;border-radius:10px;border:1px solid color-mix(in srgb, var(--warn, #d97706) 35%, var(--line));border-left:3px solid var(--warn, #d97706);background:color-mix(in srgb, var(--warn, #d97706) 8%, var(--card-2));font-size:12.2px;line-height:1.55;color:var(--ink-2);">
          <strong style="color:var(--ink);">20% 扁平税实操铁律（PREREG 26 年实证）${tipHtml("为什么要“宁动新钱、不动老仓”？", "2000–2026 年 20% 扁平税逐笔回测证实：存量“高卖 SMH + 蓝灯卖 QQQ 补 SMH”双向换仓 26 年累计多交超 8 万美元资本利得税，近十年反跑输纯持有；且 +5%～+30% 是 SMH 主升黄金段，过早减仓白交税。蓝灯请只用账户外新钱，极热 +40% 才为风控削峰。")}：</strong>
          蓝灯补仓<strong>仅限账户外新增现金流</strong>（严禁卖浮盈 QQQ 换 SMH 防 20% 双向税耗）；+5%～+30% 主升段优先拿住不乱减仓，仅在极端泡沫（≥ +40%）且超家庭风控红线时再削峰。
        </div>

        <div class="semi-plan-out" id="semi-plan-out"></div>

        <details class="semi-form-drawer" id="semi-form-drawer">
          <summary>
            <span>调整持仓成本、账户规模与税务参数</span>
            <span class="semi-drawer-hint" id="semi-drawer-summary">仅存本机浏览器</span>
          </summary>
          <div class="semi-drawer-inner">
            <form class="semi-form is-grid-3" id="semi-profile-form">
              <label>全家庭总资产（人民币+美元折$）
                <input type="number" id="semi-in-family" min="1000" step="5000" value="${profile.familyTotalWealth || DEFAULT_PROFILE.familyTotalWealth}">
              </label>
              <label>港美股美元账户总权益 ($)
                <input type="number" id="semi-in-total" min="1000" step="1000" value="${profile.totalEquity}">
              </label>
              <label>当前 SMH 持仓市值 ($)
                <input type="number" id="semi-in-smh" min="0" step="500" value="${profile.smhValue}">
              </label>
              <label>SMH 持仓平均成本价 ($)
                <input type="number" id="semi-in-cost" min="1" step="1" value="${profile.smhAvgCost}">
              </label>
              <label>美元账户目标权重 / 走廊上限 (%)
                <div class="semi-inline-pair">
                  <input type="number" id="semi-in-tgt" min="5" max="35" step="1" value="${profile.targetWeight}" aria-label="目标权重">
                  <span>至</span>
                  <input type="number" id="semi-in-high" min="10" max="45" step="1" value="${profile.corridorHigh}" aria-label="走廊上限">
                </div>
              </label>
              <label>资本利得税口径
                <select id="semi-in-tax">
                  ${Object.entries(TAX_RATES).map(([k, v]) => `<option value="${k}" ${profile.taxRegime === k ? "selected" : ""}>${v.label}</option>`).join("")}
                </select>
              </label>
              <label id="semi-ytd-wrap">今年同账户已实现盈利 ($)${tipHtml("今年同账户已实现盈利", "仅用于港股 20% 年度互抵模式：填今年已落袋的净盈利。填 0 代表今年无已实现盈利，无需年底换仓操作。")}
                <input type="number" id="semi-in-ytd" min="0" step="500" value="${profile.ytdRealizedGain || 0}">
              </label>
              <label id="semi-wash-wrap">最近亏损卖出日期（美税 30 天 Wash Sale）
                <input type="date" id="semi-in-wash" value="${profile.lastLossSellDate || ""}">
              </label>
              <div class="semi-form-actions">
                <button type="button" class="semi-mini-btn" id="semi-reset-btn">恢复默认参数</button>
              </div>
            </form>
          </div>
        </details>
      </section>

      <!-- 5. 蒙特卡洛平行推演：成本回本与卖点触达概率（与上方持仓成本实时联动） -->
      <div id="semi-mc-host"></div>

      ${ecoSectionHtml}

      <!-- 深度面板 2：历史买卖点记录、ETF 选型与税制回测依据（按需展开） -->
      <details class="console-disclosure semi-disclosure" id="semi-audit-disclosure">
        <summary>
          <span>历史信号回溯（近 5 年 ${markers.length} 次）、ETF 选型对照与 20% 税制实证</span>
          <span class="disclosure-context">SMH vs SOXX / XLK / QQQ · 按需查阅</span>
        </summary>
        <div class="semi-disclosure-body">
          <div style="margin-bottom:18px;">
            <h4 style="margin:0 0 8px;font-size:14px;color:var(--ink);">A. 近 5 年技术信号回溯（共 ${markers.length} 次）</h4>
            <p>仅供观察，不含完整周检与信用双灯。以次日开盘为起点，满 126 或 252 个交易日才列示区间表现。未满期或缺少开盘价时不计算。</p>
            <div class="semi-tbl-wrap">
              <table class="semi-tbl">
                <thead>
                  <tr>
                    <th>触发日期</th><th>信号类型</th><th>触发日收盘</th><th>当时 MA200 偏离</th><th>20 日波动</th>
                    <th>触发依据</th><th>后续 6 个月表现</th><th>1 年收益 / 6M 最大不利变动</th>
                  </tr>
                </thead>
                <tbody>
                  ${markers.map(mk => {
                    const f6 = mk.fwd_6m_pct;
                    const colRight = mk.type === "BUY"
                      ? (mk.fwd_1y_pct != null ? `<span class="${mk.fwd_1y_pct >= 0 ? "is-pos" : "is-neg"}">1Y ${pct(mk.fwd_1y_pct, true)}</span>` : "进行中")
                      : (mk.fwd_6m_mae_pct != null ? `<span class="${mk.fwd_6m_mae_pct <= -10 ? "is-neg" : ""}">6M回撤 ${pct(mk.fwd_6m_mae_pct)}</span>` : "—");
                    return `
                      <tr class="${mk.type === "BUY" ? "is-focus" : ""}">
                        <td><strong>${mk.date}</strong></td>
                        <td><span class="semi-mk-pill ${mk.type}">${mk.type === "BUY" ? "B · " : mk.type === "SELL" ? "S · " : "T · "}${mk.label}</span></td>
                        <td><strong>$${fmt2.format(mk.price)}</strong></td>
                        <td>${pct(mk.dev200, true)}</td>
                        <td>${fmt2.format(mk.vol20)}%</td>
                        <td>${mk.reason}</td>
                        <td class="${f6 != null ? (mk.type === "BUY" ? (f6 >= 0 ? "is-pos" : "is-neg") : (f6 <= 0 ? "is-pos" : "")) : ""}">${f6 != null ? pct(f6, true) : "—"}</td>
                        <td>${colRight}</td>
                      </tr>
                    `;
                  }).join("")}
                </tbody>
              </table>
            </div>
          </div>

          <div style="margin-bottom:18px;">
            <h4 style="margin:0 0 8px;font-size:14px;color:var(--ink);">B. 标的选型横向对照：SMH vs SOXX vs XLK / VGT vs QQQ${tipHtml("为什么维持 SMH 而不换 SOXX？", "22 年与近 10 年同口径对比显示：SOXX 年化收益低于 SMH，但回撤与波动率更高；如需降低单一行业波动，应直接切换至宽科技 XLK / VGT 或 QQQ。")}</h4>
            <div class="semi-tbl-wrap">
              <table class="semi-tbl">
                <thead>
                  <tr>
                    <th>标的</th><th>最新价</th><th>距前高回撤</th><th>20日波动</th><th>距MA200</th>
                    <th>22年年化 / 夏普</th><th>近10年年化 / 夏普</th><th>5年 Beta</th><th>定位结论</th>
                  </tr>
                </thead>
                <tbody>
                  ${(semiData.instruments || []).map(r => `
                    <tr class="${r.symbol === "SMH" ? "is-focus" : ""}">
                      <td><strong>${r.symbol}</strong><small class="semi-sub-name">${r.name}</small></td>
                      <td>$${fmt2.format(r.close)}</td>
                      <td class="${r.dd_from_high <= -25 ? "is-neg" : ""}">${pct(r.dd_from_high)}</td>
                      <td class="${r.vol20 >= 45 ? "is-neg" : ""}">${fmt2.format(r.vol20)}%</td>
                      <td>${pct(r.dev200, true)}</td>
                      <td>${r.cagr_22y != null ? `${fmt2.format(r.cagr_22y)}% / ${r.sharpe_22y}` : "—"}</td>
                      <td>${r.cagr_10y != null ? `${fmt2.format(r.cagr_10y)}% / ${r.sharpe_10y}` : "—"}</td>
                      <td>${r.beta_5y != null ? `${fmt2.format(r.beta_5y)}x` : "—"}</td>
                      <td><span class="semi-verdict-tag">${r.verdict}</span></td>
                    </tr>
                  `).join("")}
                </tbody>
              </table>
            </div>
          </div>

          <div>
            <h4>C. B 账户现货对照 · 无融资</h4>
            <p>固定样本 2000-09-01 至 2026-11-20，起始 SMH 25% 与 QQQ 75%。模型按单边 5 bp、股息扣减 30%、年度已实现净收益扣减 20% 计算，亏损不跨年结转。走廊按归档 A2 规则于次日开盘执行，与本页个人分批方案分开计算。</p>
            <div class="semi-tbl-wrap"><table class="semi-tbl">
              <thead><tr><th>方式</th><th>税后年化</th><th>最大回撤</th><th>期末清算后年化</th><th>换仓次数</th></tr></thead>
              <tbody>${(bench.spot_audit?.rows || []).map(row => `<tr><td>${esc(row.name)}</td>
                <td>${Number(row.cagr).toFixed(3)}%</td><td>${Number(row.mdd).toFixed(3)}%</td>
                <td>${Number(row.liquidated).toFixed(3)}%</td><td>${Number(row.swaps)}</td></tr>`).join("") ||
                '<tr><td colspan="5">等待新版现货研究快照</td></tr>'}</tbody>
            </table></div>
            <p>旧研报混合了融资账户与现货账户的表现，历史技术信号命中率也不能代表当前周检双灯策略。</p>
          </div>
          <div class="semi-report-foot">
            <a class="strategy-link-btn" href="SMH半导体信号灯深度回测研报.html">查看历史归档（含融资账户）↗</a>
          </div>
        </div>
      </details>

      ${alertSectionHtml}
    `;

    const chartHost = container.querySelector("#semi-chart-host");
    const ladderHost = container.querySelector("#semi-ladder-host");
    const buySellHost = container.querySelector("#semi-buysell-host");

    function syncConditionalInputs() {
      const info = TAX_RATES[profile.taxRegime] || TAX_RATES.hk_cn_20;
      const ytdWrap = container.querySelector("#semi-ytd-wrap");
      const washWrap = container.querySelector("#semi-wash-wrap");
      if (ytdWrap) ytdWrap.style.display = info.isAnnualNoCarry ? "" : "none";
      if (washWrap) washWrap.style.display = info.washDays > 0 ? "" : "none";
      const drawerSummary = container.querySelector("#semi-drawer-summary");
      if (drawerSummary) {
        drawerSummary.textContent = `美元账户 ${money(profile.totalEquity)} · SMH ${money(profile.smhValue)}（成本 $${Math.round(profile.smhAvgCost)}）· ${info.shortLabel}`;
      }
    }

    function drawChartAndLadder(plan) {
      renderSemiChart(chartHost, semiData, {
        chartMode, rangeKey, subMode, userCost: Number(profile.smhAvgCost),
      });
      if (ladderHost) ladderHost.innerHTML = renderPriceLadder(plan.priceMap);
    }

    function renderBuySellCards(plan) {
      if (!buySellHost) return;
      const buyBadgeCls = plan.buyReadyNow ? "is-go" : "is-wait";
      const totalChecks = plan.buyChecklist.length;
      const buyBadgeTxt = plan.buyReadyNow ? `${totalChecks}/${totalChecks} 达标 · 允许右侧买入` : `满足 ${plan.buyPassedCount}/${totalChecks} 项 · 暂不买入`;
      const sellBadgeCls = sig.state === "red" ? "is-red" : "is-wait";
      const sellBadgeTxt = sig.state === "red" ? "触发过热卖点 · 复核超配"
        : plan.currentWeightPct > plan.corridorHighPct ? `美元账户占比 ${fmt2.format(plan.currentWeightPct)}% · 待右侧收口`
        : `未达卖点 · 观察 $${Math.round(plan.priceMap.sell1)} / $${Math.round(plan.priceMap.cost)}`;

      const sell0Html = plan.tlh.eligible && plan.taxInfo.isAnnualNoCarry
        ? `<div class="semi-step-item" style="border-color:rgba(22,163,74,0.45);background:rgba(22,163,74,0.06);">
             <div class="semi-step-top">
               <strong>可选节税动作 · 年末盈亏互抵换仓</strong>
               <span class="semi-step-price" style="color:#16a34a;">现价 $${fmt2.format(plan.priceMap.close)} · 省税 ${money(plan.tlh.taxCredit)}</span>
             </div>
             <p class="semi-step-desc">卖出超配 ${money(plan.tlh.sellDollar)} SMH 抵扣今年已实现盈利 ${money(plan.tlh.harvestedLoss)}，仅计当年抵税上限，另核未来税费和替代资产风险。</p>
           </div>`
        : "";

      // 前瞻技术指标联动状态（零“单独参考”，直接转化为买点防追高锁与卖点右肩收口触发器）
      const sDaily = semiData.history_daily || [];
      const fullTech = (window.wealthTechnicals?.computeTechnicalSeries && sDaily.length >= 35)
        ? window.wealthTechnicals.computeTechnicalSeries(
            sDaily.map(r => ({date: r[0], close: r[1], ma20: r[2], ma200: r[4], vol20: r[5], dev200: r[4] > 0 ? ((r[1] / r[4]) - 1) * 100 : null}))
          )
        : [];
      const recentTopDiv = [...fullTech.slice(-15)].reverse().find(r => r.marker?.type === "TOP_DIV") || null;
      const recentBotCap = [...fullTech.slice(-20)].reverse().find(r => r.marker?.type === "BOT_CAP") || null;
      const chaseLocked = m.dev200 >= 20 || Boolean(recentTopDiv);
      const dropoff = (window.wealthTechnicals?.projectVolatilityDropoff && sDaily.length >= 21)
        ? window.wealthTechnicals.projectVolatilityDropoff(sDaily.map(r => r[0]), sDaily.map(r => r[1]), 45)
        : null;

      // 渲染 1.5 层：三步过关节奏条（一眼看懂现在走到哪一步、要不要动、下次哪天看）
      const pacingHost = container.querySelector("#semi-pacing-host");
      if (pacingHost) {
        if (m.vol20 >= 45 || m.dev200 < 0) {
          const step1Done = Boolean(recentBotCap);
          const step2Done = m.vol20 < 45;
          const step3Done = plan.buyReadyNow;
          pacingHost.innerHTML = `
            <section class="semi-pacing-card" aria-label="半导体当前所处阶段与行动口令">
              <div class="semi-pacing-head">
                <strong>当前执行口令：持仓 100% 不动（既不割肉，也不提前补仓）</strong>
                <span>前瞻与主规则已合二为一，按下方 3 步顺序过关即可：</span>
              </div>
              <div class="semi-pacing-steps">
                <div class="semi-pacing-step ${step1Done ? "is-done" : "is-active"}">
                  <div class="semi-pacing-tag">${step1Done ? "✓ 第 1 步已触发" : "第 1 步 · 观察中"}</div>
                  <strong>左侧止跌预备哨（技术极值 C）</strong>
                  <p>${step1Done ? `${recentBotCap.date}（$${fmt2.format(recentBotCap.close)}）已触发 RSI≤30 恐慌衰竭极值→ <b>动作：严禁地板割肉</b>` : "尚未触及 RSI≤30 极端出清，继续观望"}</p>
                </div>
                <div class="semi-pacing-step ${step2Done ? "is-done" : "is-active"}">
                  <div class="semi-pacing-tag">${step2Done ? "✓ 第 2 步已达标" : "● 第 2 步进行中"}</div>
                  <strong>巨震滑出降波（需波动 &lt;45%）</strong>
                  <p>${step2Done ? `当前波动 ${fmt1.format(m.vol20)}% 已回落至安全区` : (dropoff?.normalDateApprox ? `最快约 <b>${dropoff.normalDateApprox}</b>（剩 <b>${dropoff.normalSessions} 个交易日</b>）巨震滑出窗口后解锁 → <b>动作：12月下旬前免盯盘</b>` : `当前波动 ${fmt1.format(m.vol20)}%，静待回落 &lt;45%`)}</p>
                </div>
                <div class="semi-pacing-step ${step3Done ? "is-done" : ""}">
                  <div class="semi-pacing-tag">${step3Done ? "✓ 第 3 步已解锁" : "○ 第 3 步待解锁"}</div>
                  <strong>右侧行动（低配补仓 / 高配等收口）</strong>
                  <p>${plan.shortfallDollar <= 0 ? `美元账户占比 ${fmt1.format(plan.currentWeightPct)}% 仓位已足，<b>即便解锁也无需加仓</b>，安心等涨回 $${Math.round(plan.priceMap.sell1)} / $${Math.round(plan.priceMap.cost)} 收口` : `五项条件全部通过后复核美元账户资金`}</p>
                </div>
              </div>
            </section>
          `;
        } else {
          pacingHost.innerHTML = `
            <section class="semi-pacing-card" aria-label="半导体趋势期防追高与卖点节奏">
              <div class="semi-pacing-head">
                <strong>当前执行口令：${chaseLocked ? "高位追涨禁区 · 老仓拿着，严禁新钱追高" : "常态趋势巡航 · 底仓拿稳吃复利"}</strong>
                <span>技术背离已自动接入下方新钱锁与右肩卖点：</span>
              </div>
              <div class="semi-pacing-steps">
                <div class="semi-pacing-step ${!chaseLocked ? "is-done" : ""}">
                  <div class="semi-pacing-tag">常态走廊</div>
                  <strong>0% ~ +20% 舒适持有区</strong>
                  <p>底仓不动，避免频繁换手白交 20% 港股资本利得税。</p>
                </div>
                <div class="semi-pacing-step ${chaseLocked ? "is-warn" : ""}">
                  <div class="semi-pacing-tag">${chaseLocked ? "已上锁 · 禁追高" : "未触发"}</div>
                  <strong>+20% / 右肩顶背离护栏 (D)</strong>
                  <p>${chaseLocked ? "当前处于偏热或右肩背离区：禁止投入新资金，超配仓位可提前收口！" : "当高于年线 ≥+20% 或出现 MACD 右肩顶背离时，自动锁死新钱买入并提示超配收口。"}</p>
                </div>
                <div class="semi-pacing-step ${sig.state === "red" ? "is-warn" : ""}">
                  <div class="semi-pacing-tag">${sig.state === "red" ? "已触发红灯" : "终极熔断线"}</div>
                  <strong>+40% 泡沫红灯削峰 ($${Math.round(plan.priceMap.sell3)})</strong>
                  <p>触及 MA200+40% 时无条件将全部超配削回目标走廊。</p>
                </div>
              </div>
            </section>
          `;
        }
      }

      const antiChaseHtml = chaseLocked
        ? `<div class="semi-guard-lock is-locked"><strong>新钱防追高锁（已上锁）：</strong>当前高于年线 ${pct(m.dev200, true)}${recentTopDiv ? ` 且 ${recentTopDiv.date} 触发「${recentTopDiv.marker.label}」` : ""} —— 严禁投入新资金追涨（杜绝情绪过热山顶站岗）！</div>`
        : `<div class="semi-guard-lock is-safe"><strong>新钱防追高锁（安全未锁）：</strong>当前高于年线 ${pct(m.dev200, true)}，无高位泡沫与顶背离；是否加仓直接看下方 5 项右侧条件。</div>`;

      const shoulderSellHtml = `<div class="semi-step-item ${recentTopDiv ? "is-hot-shoulder" : ""}">
        <div class="semi-step-top">
          <strong>机动保护档 · 右肩顶背离收口（防 $634 式不到 +40% 即大跌）</strong>
          <span class="semi-step-price">${recentTopDiv ? `已触发 (${recentTopDiv.date})` : "监测中 · 当前未触发"}</span>
        </div>
        <p class="semi-step-desc">
          <strong>触发条件：</strong>涨至 MA200 +20%~+39% 区间且图上亮起橙色 <b>D · 右肩顶背离</b>（动量较前峰腰斩）<br>
          <strong>明确动作：</strong>${plan.currentWeightPct > plan.targetWeightPct ? "若已回本或仓位超配，不必死等 +40% 红灯，直接在右肩分批把超额仓位落袋收口！" : "底仓不动，严禁追高加仓。"}
        </p>
      </div>`;

      buySellHost.innerHTML = `
        <section class="semi-bs-card is-buy">
          <div class="semi-bs-head">
            <h3><i class="semi-dot" data-lamp="green" aria-hidden="true" style="display:inline-block;margin-right:7px;vertical-align:middle;"></i>明确买点条件（含新钱防追高锁）</h3>
            <span class="semi-bs-badge ${buyBadgeCls}">${buyBadgeTxt}</span>
          </div>
          ${antiChaseHtml}
          <div class="semi-check-list">
            ${plan.buyChecklist.map(c => `
              <div class="semi-check-row ${c.passed ? "is-pass" : ""}">
                <span class="semi-check-name"><b class="semi-chk-mark ${c.passed ? "is-ok" : ""}">${c.passed ? "✓" : "—"}</b> ${c.name}</span>
                <span class="semi-check-stat">当前 <b>${c.current}</b> · 需 ${c.target}</span>
              </div>
            `).join("")}
          </div>
          <div class="semi-step-list">
            ${plan.buySteps.map(s => `
              <div class="semi-step-item">
                <div class="semi-step-top">
                  <strong>${s.step}</strong>
                  <span class="semi-step-price">锚点 $${fmt2.format(s.price)} (${s.needPct >= 0 ? "+" : ""}${fmt2.format(s.needPct)}%)</span>
                </div>
                <p class="semi-step-desc"><strong>条件：</strong>${s.condition}<br><strong>动作：</strong>${s.action}</p>
              </div>
            `).join("")}
          </div>
        </section>

        <section class="semi-bs-card is-sell">
          <div class="semi-bs-head">
            <h3><i class="semi-dot" data-lamp="red" aria-hidden="true" style="display:inline-block;margin-right:7px;vertical-align:middle;"></i>明确卖点阶梯（含右肩背离保护）</h3>
            <span class="semi-bs-badge ${sellBadgeCls}">${sellBadgeTxt}</span>
          </div>
          <div class="semi-step-list">
            ${sell0Html}
            ${plan.sellSteps.slice(0, 2).map(s => `
              <div class="semi-step-item">
                <div class="semi-step-top">
                  <strong>${s.step}</strong>
                  <span class="semi-step-price">目标 $${fmt2.format(s.price)} (${s.needPct >= 0 ? "+" : ""}${fmt2.format(s.needPct)}%)</span>
                </div>
                <p class="semi-step-desc">
                  <strong>动作：</strong>${s.sellEst}<br>
                  <strong>说明：</strong>${s.taxHint} · ${s.desc}
                </p>
              </div>
            `).join("")}
            ${shoulderSellHtml}
            ${plan.sellSteps.slice(2).map(s => `
              <div class="semi-step-item">
                <div class="semi-step-top">
                  <strong>${s.step}</strong>
                  <span class="semi-step-price">目标 $${fmt2.format(s.price)} (${s.needPct >= 0 ? "+" : ""}${fmt2.format(s.needPct)}%)</span>
                </div>
                <p class="semi-step-desc">
                  <strong>动作：</strong>${s.sellEst}<br>
                  <strong>说明：</strong>${s.taxHint} · ${s.desc}
                </p>
              </div>
            `).join("")}
          </div>
        </section>
      `;
    }

    function renderPlan(redrawChart = true) {
      syncConditionalInputs();
      const plan = evaluatePersonalSemiPlan(profile, semiData);
      renderHomeSemiPulse(semiData, plan);
      if (redrawChart) drawChartAndLadder(plan);
      renderBuySellCards(plan);

      const outEl = container.querySelector("#semi-plan-out");
      if (!outEl) return;

      let taxCardTitle = "港股 20% 税务策略";
      let taxCardVal = "无需操作";
      let taxCardCls = "";
      let taxCardSub = "当前无年底抵税换仓需求";

      if (plan.tlh.eligible && plan.taxInfo.isAnnualNoCarry) {
        taxCardTitle = `年末互抵窗口（剩 ${plan.yearEnd.daysLeft} 天）`;
        taxCardVal = `当年抵税上限 ${money(plan.tlh.taxCredit)}`;
        taxCardCls = "is-pos";
        taxCardSub = `卖超配 ${money(plan.tlh.sellDollar)} 抵扣年内盈利 ${money(plan.tlh.harvestedLoss)}`;
      } else if (plan.tlh.basisResetTrap) {
        taxCardTitle = "港股 20% 税务保护";
        taxCardVal = `保留 $${Math.round(plan.priceMap.cost)} 成本垫`;
        taxCardCls = "";
        taxCardSub = `年内无已实现盈利：不盲目换仓，保留回本免税空间`;
      } else if (plan.tlh.eligible) {
        taxCardTitle = "可结转抵税测算";
        taxCardVal = `潜在抵税上限 ${money(plan.tlh.taxCredit)}`;
        taxCardCls = "is-pos";
        taxCardSub = `卖超配 ${money(plan.tlh.sellDollar)} 锁定可结转亏损`;
      } else if (plan.wash.locked) {
        taxCardSub = `美税 Wash Sale 锁定剩余 ${plan.wash.daysLeft} 天`;
      } else if (!plan.taxInfo.hasTax) {
        taxCardSub = "0% 免税账户口径";
      }

      outEl.innerHTML = `
        <div class="semi-plan-banner" data-tone="${plan.tone}">
          <strong>${window.wealthVault?.isUnlocked?.() ? "个人持仓结论（完整版）：" : "模型参考结论（示例仓位）："}</strong>${plan.headline}
        </div>
        <div class="semi-plan-kpis">
          <div>
            <small>全家庭总资产占比（人民币+美元）</small>
            <strong>${fmt2.format(plan.familyWeightPct)}%</strong>
            <span>全家庭折 $${fmt0.format(plan.familyTotalWealth)} · 仅作风险参考</span>
          </div>
          <div>
            <small>港美股美元账户内占比（目标 ${fmt2.format(plan.targetWeightPct)}%）</small>
            <strong>${fmt2.format(plan.currentWeightPct)}%</strong>
            <span>SMH ${money(plan.smhValue)} / 美元权益 ${money(plan.totalEquity)}</span>
          </div>
          <div>
            <small>账面浮盈亏与回本距离</small>
            <strong class="${plan.unrealizedPnl < 0 ? "is-neg" : "is-pos"}">${pct(plan.unrealizedPct, true)}</strong>
            <span>成本 $${Math.round(plan.priceMap.cost)}${plan.gainToBreakevenPct > 0 ? ` · 距回本 +${fmt2.format(plan.gainToBreakevenPct)}%` : ""}</span>
          </div>
          <div>
            <small>${taxCardTitle}${tipHtml("港股 20% 税务判定说明", "自然年度盈亏互抵、跨年不结转：若今年无已实现盈利，卖出浮亏仓位无法抵税且会把成本价重置到低位，导致未来涨回原成本时多交 20% 税。因此无盈利时不折腾换仓。")}</small>
            <strong class="${taxCardCls}">${taxCardVal}</strong>
            <span>${taxCardSub}</span>
          </div>
        </div>
      `;

      const mcHost = container.querySelector("#semi-mc-host");
      if (mcHost && window.wealthMonteCarlo?.renderSmhMonteCarloCard) {
        window.wealthMonteCarlo.renderSmhMonteCarloCard(mcHost, semiData, plan, mcState);
      }
    }

    function openWeeklyBriefModal() {
      const brief = buildSemiWeeklyBrief(profile, semiData);
      const {plan, eco: bEco} = brief;
      const old = document.getElementById("semi-brief-backdrop");
      if (old) old.remove();

      const backdrop = document.createElement("div");
      backdrop.className = "semi-modal-backdrop";
      backdrop.id = "semi-brief-backdrop";
      backdrop.innerHTML = `
        <div class="semi-modal" role="dialog" aria-modal="true" aria-labelledby="semi-brief-title">
          <div class="semi-modal-head">
            <div>
              <h3 id="semi-brief-title">半导体信号灯 · 60 秒决策周报（截至 ${brief.asOf}）</h3>
              <span style="font-size:12px;color:var(--muted);">每周五美股收盘后复核一次即可，减少日内盯盘噪音</span>
            </div>
            <div class="semi-modal-tools">
              <button type="button" class="semi-mini-btn" id="semi-brief-copy">复制 Markdown</button>
              <button type="button" class="semi-mini-btn" id="semi-brief-print">打印 / 存 PDF</button>
              <button type="button" class="semi-mini-btn" id="semi-brief-close">关闭 ✕</button>
            </div>
          </div>
          <div class="semi-brief-body">
            <div class="semi-brief-sec">
              <h4>01 · 本周总灯态与执行结论</h4>
              <ul>
                <li><strong>当前灯态</strong>：${sig.badge}（SMH <b>$${fmt2.format(m.close)}</b>，5日 <b>${brief.chg5}</b> vs QQQ ${brief.qChg5}，距高点 ${pct(m.dd_ath)}，20日波动 <b>${fmt2.format(m.vol20)}%</b>）</li>
                <li><strong>核心结论</strong>：${plan.headline}</li>
              </ul>
            </div>
            <div class="semi-brief-sec">
              <h4>02 · 买卖点条件进度（买点 ${plan.buyPassedCount}/${plan.buyChecklist.length} 项达标）</h4>
              <ul>
                ${plan.buyChecklist.map(c => `<li>[${c.passed ? "达标" : "未达"}] <strong>${c.name}</strong>：当前 ${c.current}（需 ${c.target}）</li>`).join("")}
                <li><strong>卖点三档</strong>：卖点 1 <b>$${fmt2.format(plan.sellSteps[0].price)}</b> ｜ 成本回本 <b>$${fmt2.format(plan.sellSteps[1].price)}</b> ｜ 红灯 +${plan.overheatDevPct}% <b>$${fmt2.format(plan.sellSteps[2].price)}</b></li>
              </ul>
            </div>
            <div class="semi-brief-sec">
              <h4>03 · 多维周期环境评分：${bEco.score ?? "—"} / 100（${bEco.label || "—"}）</h4>
              <ul>
                ${(bEco.components || []).map(c => `<li><strong>${c.name}</strong>：${c.points}/${c.max} 分 · ${c.reading}（${c.note}）</li>`).join("")}
              </ul>
            </div>
            <div class="semi-brief-sec">
              <h4>04 · 双口径仓位占比与税务状态</h4>
              <ul>
                <li><strong>全家庭总资产占比（人民币+美元）</strong>：<b>${fmt2.format(plan.familyWeightPct)}%</b> ｜ <strong>港美股美元账户占比</strong>：<b>${fmt2.format(plan.currentWeightPct)}%</b></li>
                <li><strong>持仓均价与浮盈亏</strong>：成本 $${fmt2.format(plan.priceMap.cost)} · 当前 ${pct(plan.unrealizedPct, true)} · 口径：${plan.taxInfo.shortLabel}</li>
              </ul>
            </div>
            <div class="semi-brief-sec">
              <h4>05 · 下周条件预案（If-Then）</h4>
              <ul>
                ${brief.ifThen.map(t => `<li>${t}</li>`).join("")}
              </ul>
            </div>
          </div>
        </div>
      `;
      document.body.appendChild(backdrop);

      const close = () => {
        backdrop.remove();
        document.removeEventListener("keydown", onEsc);
      };
      const onEsc = e => { if (e.key === "Escape") close(); };
      document.addEventListener("keydown", onEsc);
      backdrop.addEventListener("click", e => { if (e.target === backdrop) close(); });
      backdrop.querySelector("#semi-brief-close")?.addEventListener("click", close);
      backdrop.querySelector("#semi-brief-print")?.addEventListener("click", () => window.print());
      backdrop.querySelector("#semi-brief-copy")?.addEventListener("click", async btnEvt => {
        const btn = btnEvt.currentTarget;
        try {
          await navigator.clipboard.writeText(brief.markdown);
          btn.textContent = "已复制 Markdown ✓";
          setTimeout(() => { btn.textContent = "复制 Markdown"; }, 1800);
        } catch {
          btn.textContent = "复制失败";
        }
      });
    }

    // 恢复重绘前已展开的折叠抽屉
    for (const detId of openDetailIds) {
      const detEl = container.querySelector(`#${detId}`);
      if (detEl && detEl.tagName === "DETAILS") detEl.open = true;
    }

    renderPlan(true);
    const ciscoHost = container.querySelector("#semi-cisco-trend-host");
    const ecoDisclosure = container.querySelector("#semi-eco-disclosure");
    if (eco && ciscoHost) {
      container.querySelectorAll("[data-cisco-range]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.ciscoRange === ciscoRange)));
      renderCiscoTrendSvg(ciscoHost, eco, ciscoRange);
      ecoDisclosure?.addEventListener("toggle", () => {
        if (ecoDisclosure.open) renderCiscoTrendSvg(ciscoHost, eco, ciscoRange);
      });
      container.querySelectorAll("[data-cisco-range]").forEach(btn => {
        btn.addEventListener("click", () => {
          ciscoRange = btn.dataset.ciscoRange;
          container.dataset.semiCiscoRange = ciscoRange;
          container.querySelectorAll("[data-cisco-range]").forEach(b => b.setAttribute("aria-pressed", String(b === btn)));
          renderCiscoTrendSvg(ciscoHost, eco, ciscoRange);
        });
      });
    }

    container.querySelector("#semi-open-brief-btn")?.addEventListener("click", openWeeklyBriefModal);
    window.openSemiWeeklyBrief = openWeeklyBriefModal;

    container.querySelector("#semi-switch-tech-btn")?.addEventListener("click", () => {
      const techBtn = container.querySelector('[data-semi-mode="tech"]');
      if (techBtn) {
        techBtn.click();
        container.querySelector("#semi-chart-title")?.scrollIntoView({behavior: "smooth", block: "start"});
      }
    });

    container.querySelector("#semi-jump-alerts-btn")?.addEventListener("click", () => {
      const alertPanel = container.querySelector("#semi-alerts-section");
      if (alertPanel) {
        alertPanel.open = true;
        alertPanel.scrollIntoView({behavior: "smooth", block: "start"});
      }
    });

    const ALERT_API_BASE = ""; // 手机端已禁用本机 18766 通知接口
    const alMsg = container.querySelector("#semi-al-msg");
    const setAlMsg = (text, isErr = false) => {
      if (!alMsg) return;
      alMsg.textContent = text;
      alMsg.className = isErr ? "semi-alert-msg is-err" : "semi-alert-msg";
    };

    container.querySelector("#semi-al-save")?.addEventListener("click", async () => {
      const payload = {
        enabled: Boolean(container.querySelector("#semi-al-enabled")?.checked),
        approach_pct: Number(container.querySelector("#semi-al-appr")?.value) || 5,
        weekly_digest: Boolean(container.querySelector("#semi-al-weekly")?.checked),
        sound: Boolean(container.querySelector("#semi-al-sound")?.checked),
        avg_cost: Number(profile.smhAvgCost) || Math.round(m.close || 400),
      };
      setAlMsg("正在同步至后台守护…");
      try {
        const resp = await fetch(`${ALERT_API_BASE}/semi-alerts/config`, {
          method: "POST",
          headers: {"Content-Type": "application/json"},
          body: JSON.stringify(payload),
        });
        const data = await resp.json();
        if (resp.status === 409) {
          setAlMsg("导览正在更新，本次设置未保存，请刷新完成后重试。", true);
          return;
        }
        if (!resp.ok || !data.ok) throw new Error(data.error || "保存失败");
        const pill = container.querySelector("#semi-alert-status-pill");
        if (pill) {
          pill.textContent = payload.enabled ? "已布防 · 6 条哨兵在线" : "提醒已暂停";
          pill.className = `semi-bs-badge ${payload.enabled ? "is-go" : "is-wait"}`;
        }
        setAlMsg(`✓ 已同步后台（盯盘成本 $${Math.round(payload.avg_cost)} · 卖点前 ${payload.approach_pct}% 预警）`);
      } catch {
        setAlMsg("后台守护未响应（请确认本机刷新服务在线）", true);
      }
    });

    container.querySelector("#semi-al-test")?.addEventListener("click", async () => {
      setAlMsg("正在向 Mac 发送测试桌面通知…");
      try {
        const resp = await fetch(`${ALERT_API_BASE}/semi-alerts/test`, {method: "POST"});
        const data = await resp.json();
        if (!resp.ok || !data.ok) throw new Error("发送失败");
        setAlMsg("✓ 已发送！请看 Mac 屏幕右上角系统通知");
      } catch {
        setAlMsg("桌面推送服务仅在 Mac 本机可用", true);
      }
    });

    const form = container.querySelector("#semi-profile-form");
    const syncFromForm = () => {
      profile = {
        schemaVersion: PROFILE_SCHEMA,
        familyTotalWealth: Number(container.querySelector("#semi-in-family").value) || DEFAULT_PROFILE.familyTotalWealth,
        totalEquity: Number(container.querySelector("#semi-in-total").value) || DEFAULT_PROFILE.totalEquity,
        smhValue: Number(container.querySelector("#semi-in-smh").value) || 0,
        smhAvgCost: Number(container.querySelector("#semi-in-cost").value) || m.close,
        targetWeight: Number(container.querySelector("#semi-in-tgt").value) || 15,
        corridorHigh: Number(container.querySelector("#semi-in-high").value) || 25,
        taxRegime: container.querySelector("#semi-in-tax").value || "hk_cn_20",
        ytdRealizedGain: Math.max(0, Number(container.querySelector("#semi-in-ytd").value) || 0),
        lastLossSellDate: container.querySelector("#semi-in-wash").value || "",
        useCustom: true,
      };
      saveProfile(profile);
      renderPlan(true);
    };
    form?.addEventListener("input", syncFromForm);
    form?.addEventListener("change", syncFromForm);
    form?.addEventListener("submit", e => e.preventDefault());

    container.querySelector("#semi-reset-btn")?.addEventListener("click", () => {
      profile = {...DEFAULT_PROFILE};
      saveProfile(profile);
      container.querySelector("#semi-in-family").value = profile.familyTotalWealth;
      container.querySelector("#semi-in-total").value = profile.totalEquity;
      container.querySelector("#semi-in-smh").value = profile.smhValue;
      container.querySelector("#semi-in-cost").value = profile.smhAvgCost;
      container.querySelector("#semi-in-tgt").value = profile.targetWeight;
      container.querySelector("#semi-in-high").value = profile.corridorHigh;
      container.querySelector("#semi-in-tax").value = profile.taxRegime;
      container.querySelector("#semi-in-ytd").value = profile.ytdRealizedGain;
      container.querySelector("#semi-in-wash").value = "";
      renderPlan(true);
    });

    const syncSubSegState = () => {
      const subSeg = container.querySelector("#semi-sub-seg");
      const isTech = chartMode === "tech";
      if (subSeg) {
        subSeg.dataset.inactive = String(isTech);
        subSeg.title = isTech
          ? "当前「技术背离图」自带 RSI + MACD 副图；点击下方任意项将自动切回「价格与买卖点」视图"
          : "切换下方副图指标";
      }
      container.querySelectorAll("[data-semi-sub]").forEach(b => {
        b.setAttribute("aria-pressed", String(!isTech && b.dataset.semiSub === subMode));
      });
    };

    container.querySelectorAll("[data-semi-mode]").forEach(btn => {
      btn.addEventListener("click", () => {
        chartMode = btn.dataset.semiMode;
        container.dataset.semiChartMode = chartMode;
        container.querySelectorAll("[data-semi-mode]").forEach(b => b.setAttribute("aria-pressed", String(b === btn)));
        syncSubSegState();
        renderPlan(true);
      });
    });
    container.querySelectorAll("[data-semi-range]").forEach(btn => {
      btn.addEventListener("click", () => {
        rangeKey = btn.dataset.semiRange;
        container.dataset.semiRangeKey = rangeKey;
        container.querySelectorAll("[data-semi-range]").forEach(b => b.setAttribute("aria-pressed", String(b === btn)));
        renderPlan(true);
      });
    });
    container.querySelectorAll("[data-semi-sub]").forEach(btn => {
      btn.addEventListener("click", () => {
        subMode = btn.dataset.semiSub;
        container.dataset.semiSubMode = subMode;
        if (chartMode === "tech") {
          chartMode = "price";
          container.dataset.semiChartMode = chartMode;
          container.querySelectorAll("[data-semi-mode]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.semiMode === "price")));
        }
        syncSubSegState();
        renderPlan(true);
      });
    });
  }

  let _lastSemiArgs = null;
  window.renderSemiconductorLighthouse = (container, semiData) => {
    _lastSemiArgs = [container, semiData];
    return renderSemiconductorModule(container, semiData);
  };
  window.addEventListener?.("wealth-vault-changed", () => {
    if (_lastSemiArgs) {
      if (_lastSemiArgs[0]?.dataset) _lastSemiArgs[0].dataset.semiRenderedKey = "";
      renderSemiconductorModule(_lastSemiArgs[0], _lastSemiArgs[1]);
    }
  });
  window.formatSemiMemoLine = formatSemiMemoLine;

  function boot() {
    // The dashboard owns polling and invalidation on the workbench.
    if (document.getElementById("wealth-workbench")) return;
    const root = document.getElementById("v2-semi-root");
    if (!root) return;
    const render = () => renderSemiconductorModule(root, window.wealthGuideV2?.semiconductor);
    render();
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      if (window.wealthGuideV2?.semiconductor) {
        render();
        clearInterval(timer);
      } else if (tries >= 40) {
        clearInterval(timer);
      }
    }, 250);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
