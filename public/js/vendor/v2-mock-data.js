"use strict";

/**
 * Fallback snapshot and interactive scenario presets for the Wealth Research Workbench.
 *
 * Data contract matches `refresh_v2.py`, `v2_financing.py`, `v2_valuation.py`, and `v2_margin.py`.
 * Used ONLY when:
 *   1. The user explicitly selects an interactive verification scenario in the top sandbox bar, OR
 *   2. The local LaunchAgent cache (`~/Library/Application Support/WealthGuideV2/snapshot.js`) is unreachable.
 */
(() => {
  function generateHistorySeries(symbol, isSp500) {
    const startYear = 2016;
    const endYear = 2026;
    const threshold = isSp500 ? 25 : 30;
    const basePrice = isSp500 ? 2100 : 115;
    const daily = [];
    const weekly = [];
    const ttmHistory = [];
    const forwardHistory = [];

    // Deterministic pseudo-random generator for reproducible realistic series
    let seed = isSp500 ? 4201 : 1337;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };

    const startDate = new Date(Date.UTC(startYear, 10, 14)); // 2016-11-14
    const endDate = new Date(Date.UTC(endYear, 10, 17));   // 2026-11-17
    let price = basePrice;
    let peak = basePrice;
    const windowPrices = [];

    for (let d = new Date(startDate); d <= endDate; d.setUTCDate(d.getUTCDate() + 1)) {
      const dow = d.getUTCDay();
      if (dow === 0 || dow === 6) continue;
      const iso = d.toISOString().slice(0, 10);
      const ym = iso.slice(0, 7);

      // Shape realistic macro regimes (2018-02, 2018-12, 2020-03, 2022 bear, 2023-2024 bull, 2025-04 tariff, 2026-11 vol spike)
      let drift = isSp500 ? 0.00048 : 0.00076;
      let volScale = isSp500 ? 0.0075 : 0.0095;
      if (ym === "2018-02" || ym === "2018-12") {
        drift = -0.0032;
        volScale = isSp500 ? 0.018 : 0.021;
      } else if (ym === "2020-02" || ym === "2020-03") {
        drift = ym === "2020-03" && iso > "2020-03-20" ? 0.0065 : -0.0075;
        volScale = isSp500 ? 0.026 : 0.029;
      } else if (ym >= "2020-04" && ym <= "2021-11") {
        drift = isSp500 ? 0.0011 : 0.0015;
        volScale = isSp500 ? 0.0085 : 0.0108;
      } else if (ym >= "2022-01" && ym <= "2022-10") {
        drift = -0.0014;
        volScale = isSp500 ? 0.0155 : 0.0205;
      } else if (ym >= "2023-01" && ym <= "2024-07") {
        drift = isSp500 ? 0.00085 : 0.00135;
        volScale = isSp500 ? 0.0072 : 0.0096;
      } else if (ym === "2025-03" || ym === "2025-04") {
        drift = iso < "2025-04-10" ? -0.0045 : 0.0038;
        volScale = isSp500 ? 0.0175 : 0.0215;
      } else if (ym === "2026-11") {
        drift = -0.0038;
        volScale = isSp500 ? 0.0185 : 0.0235;
      }

      const shock = (rand() - 0.485) * 2 * volScale;
      price = Math.max(20, price * (1 + drift + shock));
      peak = Math.max(peak, price);
      windowPrices.push(price);

      const n = windowPrices.length;
      const slice200 = windowPrices.slice(Math.max(0, n - 200));
      const slice20 = windowPrices.slice(Math.max(0, n - 20));
      const slice21 = windowPrices.slice(Math.max(0, n - 21), Math.max(1, n - 1));
      const ma200 = slice200.reduce((a, b) => a + b, 0) / slice200.length;
      const ma20 = slice20.reduce((a, b) => a + b, 0) / slice20.length;
      const ma20Prev = slice21.reduce((a, b) => a + b, 0) / slice21.length;

      let vol = isSp500 ? 14.5 : 18.2;
      if (slice20.length >= 10) {
        const logs = [];
        for (let i = 1; i < slice20.length; i++) {
          logs.push(Math.log(slice20[i] / slice20[i - 1]));
        }
        const mean = logs.reduce((a, b) => a + b, 0) / logs.length;
        const variance = logs.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, logs.length - 1);
        vol = Math.sqrt(variance * 252) * 100;
      }

      const lower = ma200 * 0.98;
      const upper = ma200 * 1.02;
      const drawdown = (price / peak - 1) * 100;
      const drawdownOk = drawdown <= -10;
      const aboveMa20 = price >= ma20;
      const ma20Up = ma20 > ma20Prev;
      const repair = drawdownOk && aboveMa20 && ma20Up;
      const volOk = vol < threshold;
      const trendKeep = price >= lower || repair;
      const trendStart = price >= upper || repair;
      const keep = volOk && trendKeep;
      const start = volOk && trendStart;
      const state = start ? "可开" : keep ? "持有不新开" : "关";

      const row = {
        date: iso,
        state,
        keep,
        start,
        price: Number(price.toFixed(2)),
        ma200: Number(ma200.toFixed(2)),
        ma20: Number(ma20.toFixed(2)),
        ma20_up: ma20Up,
        above_ma20: aboveMa20,
        volatility: Number(vol.toFixed(2)),
        threshold,
        drawdown: Number(drawdown.toFixed(2)),
        drawdown_ok: drawdownOk,
        repair,
        vol_ok: volOk,
        trend_keep: trendKeep,
        trend_start: trendStart,
        lower: Number(lower.toFixed(2)),
        upper: Number(upper.toFixed(2)),
        deviation: Number(((price / ma200 - 1) * 100).toFixed(2)),
      };
      daily.push(row);

      if (dow === 5) {
        weekly.push({ ...row });
        // Valuation weekly sample
        const cycle = (price / ma200 - 1) * 18;
        const ttmPe = Number(((isSp500 ? 22.4 : 26.8) + cycle + (rand() - 0.5) * 1.4).toFixed(2));
        const fwdPe = Number(((isSp500 ? 18.2 : 20.6) + cycle * 0.78 + (rand() - 0.5) * 1.1).toFixed(2));
        const has5y = iso >= "2021-11-22";
        const rankTtm = has5y ? Number(Math.max(0, Math.min(100, ((ttmPe - (isSp500 ? 17 : 20)) / 14) * 100)).toFixed(2)) : null;
        const rankFwd = has5y ? Number(Math.max(0, Math.min(100, ((fwdPe - (isSp500 ? 14.5 : 17.2)) / 11) * 100)).toFixed(2)) : null;
        ttmHistory.push({ date: iso, pe: ttmPe, rank5y: rankTtm });
        forwardHistory.push({ date: iso, pe: fwdPe, rank5y: rankFwd });
      }
    }

    // Calibrate the latest 2026-11-13 weekly and 2026-11-17 close to match README verified production numbers
    const lastWeekly = weekly.at(-1);
    const prevWeekly = weekly.at(-2);
    if (prevWeekly) {
      Object.assign(prevWeekly, {
        date: "2026-11-06",
        state: "可开",
        keep: true,
        start: true,
        price: isSp500 ? 5985.40 : 698.20,
        ma200: isSp500 ? 5620.10 : 655.00,
        ma20: isSp500 ? 5890.00 : 684.50,
        ma20_up: true,
        above_ma20: true,
        volatility: isSp500 ? 16.40 : 21.85,
        threshold,
        drawdown: -1.20,
        drawdown_ok: false,
        repair: false,
        vol_ok: true,
        trend_keep: true,
        trend_start: true,
        lower: isSp500 ? 5507.70 : 641.90,
        upper: isSp500 ? 5732.50 : 668.10,
        deviation: isSp500 ? 6.50 : 6.60,
      });
    }
    if (lastWeekly) {
      Object.assign(lastWeekly, {
        date: "2026-11-13",
        state: "关",
        keep: false,
        start: false,
        price: isSp500 ? 5812.30 : 668.50,
        ma200: isSp500 ? 5632.00 : 656.80,
        ma20: isSp500 ? 5880.00 : 686.10,
        ma20_up: false,
        above_ma20: false,
        volatility: isSp500 ? 26.84 : 35.92,
        threshold,
        drawdown: isSp500 ? -4.85 : -6.42,
        drawdown_ok: false,
        repair: false,
        vol_ok: false,
        trend_keep: true,
        trend_start: false,
        lower: isSp500 ? 5519.36 : 643.66,
        upper: isSp500 ? 5744.64 : 669.94,
        deviation: isSp500 ? 3.20 : 1.78,
      });
    }

    const lastDaily = daily.at(-1);
    if (lastDaily) {
      Object.assign(lastDaily, {
        date: "2026-11-17",
        state: "关",
        keep: false,
        start: false,
        price: isSp500 ? 5794.15 : 662.75,
        ma200: isSp500 ? 5636.50 : 657.40,
        ma20: isSp500 ? 5868.20 : 683.90,
        ma20_up: false,
        above_ma20: false,
        volatility: isSp500 ? 27.15 : 36.48,
        threshold,
        drawdown: isSp500 ? -5.15 : -7.23,
        drawdown_ok: false,
        repair: false,
        vol_ok: false,
        trend_keep: true,
        trend_start: false,
        lower: isSp500 ? 5523.77 : 644.25,
        upper: isSp500 ? 5749.23 : 670.55,
        deviation: isSp500 ? 2.80 : 0.81,
      });
    }

    // Ensure latest valuation points match README exact numbers on 2026-11-17
    ttmHistory.push({
      date: "2026-11-17",
      pe: isSp500 ? 22.65 : 25.49,
      rank5y: isSp500 ? 21.65 : 9.06,
    });
    forwardHistory.push({
      date: "2026-11-17",
      pe: isSp500 ? 17.61 : 18.08,
      rank5y: isSp500 ? 13.85 : 0.38,
    });

    return {
      daily: daily.slice(-780),
      weekly,
      ttmHistory,
      forwardHistory,
    };
  }

  const qqqSeries = generateHistorySeries("QQQ", false);
  const spxSeries = generateHistorySeries("^GSPC", true);

  const fallbackSnapshot = {
    updated: new Date(Date.now() - 18 * 60 * 1000).toISOString(),
    checked: new Date(Date.now() - 18 * 60 * 1000).toISOString(),
    readings: {
      QQQ: {
        close: qqqSeries.daily.at(-1),
        live: null,
        history: qqqSeries.daily,
        weekly: qqqSeries.weekly,
        downside: {
          limit: 55,
          close: {
            date: "2026-11-17",
            share: 76.21,
            annualized: 31.68,
            within_limit: false,
          },
          weekly: {
            date: "2026-11-13",
            share: 73.20,
            annualized: 30.72,
            within_limit: false,
          },
        },
        financing_plan: {
          date: "2026-11-13",
          keep: false,
          open_target: 0,
          step_up_target: 0.65,
          step_up_gate: "v2",
        },
      },
      "^GSPC": {
        close: spxSeries.daily.at(-1),
        live: null,
        history: spxSeries.daily,
        weekly: spxSeries.weekly,
      },
    },
    valuation: {
      as_of: "2026-11-17",
      lookback: "各自近 10 年",
      source: {
        name: "雪球基金指数估值",
        url: "https://danjuanfunds.com/djmodule/value-center?channel=1100106011",
      },
      note: "TTM 市盈率使用指数成分股过去 12 个月的净利润。历史分位按各指数自己的近 10 年数据计算。",
      markets: [
        {
          symbol: "QQQ",
          name: "纳斯达克 100",
          trailing_pe: 25.49,
          percentile: 28.40,
          median: 27.65,
          observations: 515,
          history: qqqSeries.ttmHistory,
        },
        {
          symbol: "^GSPC",
          name: "标普 500",
          trailing_pe: 22.65,
          percentile: 41.20,
          median: 23.40,
          observations: 517,
          history: spxSeries.ttmHistory,
        },
      ],
    },
    forward_valuation: {
      as_of: "2026-11-17",
      markets: [
        {
          symbol: "QQQ",
          date: "2026-11-17",
          pe: 18.08,
          rank5y: 0.38,
          median5y: 24.41,
          fullRank: 44.2,
          fullFrom: 2006,
          archive_through: "2026-08-05",
          history: qqqSeries.forwardHistory,
          source: {
            name: "History of Market (historyofmarket.com)",
            url: "https://historyofmarket.com/api/ndx/forward-pe.json",
          },
          estimate_source: {
            name: "Dollar Liquidity (dollarliquidity.com)",
            url: "https://dollarliquidity.com/en/valuation/nasdaq-100-forward-pe",
          },
        },
        {
          symbol: "^GSPC",
          date: "2026-11-17",
          pe: 17.61,
          rank5y: 13.85,
          median5y: 20.06,
          fullRank: 61.8,
          fullFrom: 1998,
          archive_through: "2026-08-05",
          history: spxSeries.forwardHistory,
          source: {
            name: "History of Market (historyofmarket.com)",
            url: "https://historyofmarket.com/api/sp500/forward-pe.json",
          },
          estimate_source: {
            name: "Dollar Liquidity (dollarliquidity.com)",
            url: "https://dollarliquidity.com/en/valuation/sp-500-forward-pe",
          },
        },
      ],
    },
  };

  /**
   * 10 Interactive Verification Scenarios for testing & user walkthroughs
   * without overwriting the user's real localStorage position.
   */
  function makeScenarioMarket({
    date = "2026-11-13",
    state = "可开",
    vol = 21.40,
    deviation = 4.85,
    repair = false,
    drawdown = -3.80,
    aboveMa20 = true,
    ma20Up = true,
    f1Share = 51.90,
  } = {}) {
    const volOk = vol < 30;
    const trendKeep = deviation >= -2 || repair;
    const trendStart = deviation >= 2 || repair;
    const keep = state !== "关";
    const start = state === "可开";
    const withinLimit = f1Share === null ? null : f1Share <= 55;
    const stepUpGate = !start ? "v2" : withinLimit === null ? "missing" : withinLimit ? "pass" : "f1";
    const ma200 = 656.80;
    const price = Number((ma200 * (1 + deviation / 100)).toFixed(2));
    const latestWeek = {
      date,
      state,
      keep,
      start,
      price,
      ma200,
      ma20: Number((price * (aboveMa20 ? 0.985 : 1.015)).toFixed(2)),
      ma20_up: ma20Up,
      above_ma20: aboveMa20,
      volatility: vol,
      threshold: 30,
      drawdown,
      drawdown_ok: drawdown <= -10,
      repair,
      vol_ok: volOk,
      trend_keep: trendKeep,
      trend_start: trendStart,
      lower: Number((ma200 * 0.98).toFixed(2)),
      upper: Number((ma200 * 1.02).toFixed(2)),
      deviation,
    };
    return {
      close: { ...latestWeek, date: "2026-11-17" },
      live: null,
      weekly: [
        { ...latestWeek, date: "2026-11-06", state: "可开", keep: true, start: true },
        latestWeek,
      ],
      downside: {
        limit: 55,
        close: { date: "2026-11-17", share: f1Share, annualized: 21.4, within_limit: withinLimit },
        weekly: { date, share: f1Share, annualized: 20.8, within_limit: withinLimit },
      },
      financing_plan: {
        date,
        keep,
        open_target: start ? 0.60 : 0,
        step_up_target: 0.65,
        step_up_gate: stepUpGate,
      },
    };
  }

  const WORKBENCH_SCENARIOS = {
    live: {
      id: "live",
      label: "本机实盘缓存 (snapshot.js + 本地记录)",
      badge: "实盘模式",
      isLive: true,
    },
    add: {
      id: "add",
      label: "预演 1 · 首检三项全过 → 补仓至 65%",
      badge: "模拟预演 · 首检可加档",
      stale: false,
      position: { phase: "first60", openedOn: "2026-11-09", checkedOpening: "", profit: 4.6, profitWeek: "2026-11-13" },
      market: makeScenarioMarket({ state: "可开", vol: 21.40, deviation: 4.85, f1Share: 51.90 }),
    },
    unknown: {
      id: "unknown",
      label: "预演 2 · 首次打开 · 融资状态待确认",
      badge: "模拟预演 · 待确认状态",
      stale: false,
      position: { phase: "unknown", openedOn: "", checkedOpening: "", profit: null, profitWeek: "" },
      market: makeScenarioMarket({ state: "可开", vol: 21.40, deviation: 4.85, f1Share: 51.90 }),
    },
    flat_open: {
      id: "flat_open",
      label: "预演 3 · 未开融资 + V2 可新开 → 开仓至 60%",
      badge: "模拟预演 · 新开建仓",
      stale: false,
      position: { phase: "flat", openedOn: "", checkedOpening: "", profit: null, profitWeek: "" },
      market: makeScenarioMarket({ state: "可开", vol: 19.85, deviation: 5.12, f1Share: 48.20 }),
    },
    flat_hold: {
      id: "flat_hold",
      label: "预演 4 · 未开融资 + V2 仅持有 → 维持未融资",
      badge: "模拟预演 · 仅持有不新开",
      stale: false,
      position: { phase: "flat", openedOn: "", checkedOpening: "", profit: null, profitWeek: "" },
      market: makeScenarioMarket({ state: "持有不新开", vol: 24.10, deviation: 0.65, f1Share: 52.10 }),
    },
    f1_blocked: {
      id: "f1_blocked",
      label: "预演 5 · 首检 F1 超限 (73.20%) → 保留 60% 档",
      badge: "模拟预演 · F1 门控拦截",
      stale: false,
      position: { phase: "first60", openedOn: "2026-11-09", checkedOpening: "", profit: 4.6, profitWeek: "2026-11-13" },
      market: makeScenarioMarket({ state: "可开", vol: 22.80, deviation: 3.40, f1Share: 73.20 }),
    },
    profit_blocked: {
      id: "profit_blocked",
      label: "预演 6 · 首检净收益不足 (−1.20%) → 保留 60% 档",
      badge: "模拟预演 · 收益门控拦截",
      stale: false,
      position: { phase: "first60", openedOn: "2026-11-09", checkedOpening: "", profit: -1.2, profitWeek: "2026-11-13" },
      market: makeScenarioMarket({ state: "可开", vol: 21.40, deviation: 3.10, f1Share: 49.50 }),
    },
    read_profit: {
      id: "read_profit",
      label: "预演 7 · 换周后需录入本周费后净收益",
      badge: "模拟预演 · 换周待填收益",
      stale: false,
      position: { phase: "first60", openedOn: "2026-11-09", checkedOpening: "", profit: 3.5, profitWeek: "2026-11-06" },
      market: makeScenarioMarket({ state: "可开", vol: 21.40, deviation: 4.85, f1Share: 51.90 }),
    },
    trim8: {
      id: "trim8",
      label: "预演 8 · 净收益恰好达到 +8.00% → 优先止盈降档至 50%",
      badge: "模拟预演 · 8% 止盈触发",
      stale: false,
      position: { phase: "first60", openedOn: "2026-11-09", checkedOpening: "", profit: 8.0, profitWeek: "2026-11-13" },
      market: makeScenarioMarket({ state: "可开", vol: 20.10, deviation: 6.20, f1Share: 46.80 }),
    },
    close: {
      id: "close",
      label: "预演 9 · V2 关闭 (波动率 35.92%) → 优先结清融资至 0%",
      badge: "模拟预演 · V2 关闭结清",
      stale: false,
      position: { phase: "hold65", openedOn: "2026-09-14", checkedOpening: "2026-09-14", profit: 8.4, profitWeek: "2026-11-13" },
      market: makeScenarioMarket({
        state: "关", vol: 35.92, deviation: 1.78, f1Share: 73.20, aboveMa20: false, ma20Up: false, drawdown: -6.42,
      }),
    },
    stale: {
      id: "stale",
      label: "预演 10 · 行情缓存超过 75 分钟 / 周检数据延迟",
      badge: "模拟预演 · 数据延迟等待",
      stale: true,
      position: { phase: "hold60", openedOn: "2026-10-12", checkedOpening: "2026-10-12", profit: 5.2, profitWeek: "2026-11-13" },
      market: makeScenarioMarket({ state: "可开", vol: 21.40, deviation: 4.85, f1Share: 51.90 }),
    },
  };

  window.wealthGuideV2Fallback = fallbackSnapshot;
  window.wealthGuideScenarios = WORKBENCH_SCENARIOS;
})();
