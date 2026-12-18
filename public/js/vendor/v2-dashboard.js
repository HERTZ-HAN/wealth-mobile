"use strict";

(() => {
  const root = document.getElementById("wealth-workbench");
  if (!root) return;
  const byId = (id) => document.getElementById("v2-" + id);
  const marketButtons = [...byId("market").querySelectorAll("button")];
  const rangeButtons = [...byId("range").querySelectorAll("button")];
  const cadenceButtons = [...byId("cadence").querySelectorAll("button")];
  const historyLayers = { switches: true, valuation: true, events: true };
  for (const input of byId("history-layers")?.querySelectorAll("input[data-layer]") || []) {
    historyLayers[input.dataset.layer] = input.checked;
  }

  const fedStatement = (day) => "https://www.federalreserve.gov/newsevents/pressreleases/monetary" + day.replaceAll("-", "") + "a.htm";
  const marketEvents = [
    {date: "2018-02-05", label: "VIX 急升与波动率冲击", url: "https://www.bis.org/publications/equity-market-turbulence-5-february-role-exchange-traded-volatility-products"},
    {date: "2018-12-19", label: "美联储年内第四次加息", url: fedStatement("2018-12-19")},
    {date: "2020-03-15", label: "疫情冲击·美联储紧急降息至零", url: fedStatement("2020-03-15")},
    {date: "2022-03-16", label: "美联储启动加息周期", url: fedStatement("2022-03-16")},
    {date: "2024-09-18", label: "美联储降息 50 个基点", url: fedStatement("2024-09-18")},
    {date: "2025-04-02", label: "美国公布对等关税政策", url: "https://www.whitehouse.gov/presidential-actions/2025/04/regulating-imports-with-a-reciprocal-tariff-to-rectify-trade-practices-that-contribute-to-large-and-persistent-annual-united-states-goods-trade-deficits/"},
    {date: "2026-09-16", label: "美联储加息 25 个基点", url: fedStatement("2026-09-16")},
    {date: "2026-10-28", label: "美联储维持利率不变", url: fedStatement("2026-10-28")},
  ];
  const tones = { "可开": "on", "持有不新开": "hold", "关": "off" };
  const stateLabels = { "可开": "可新开", "持有不新开": "仅持有", "关": "关闭" };
  const stateLabel = (state) => stateLabels[state] || state;
  const forwardValuations = {
    QQQ: {
      pe: 18.84, date: "2026-11-10", rank5y: 1, median5y: 24.41, fullRank: 45, fullFrom: 2006,
      source: { name: "Dollar Liquidity", url: "https://dollarliquidity.com/en/valuation/nasdaq-100-forward-pe" },
      comparison: {
        pe: 19.1, date: "2026-11-03",
        source: { name: "Citadel Securities", url: "https://www.citadelsecurities.com/news-and-insights/global-market-intelligence/november-the-setup-improves/" },
      },
    },
    "^GSPC": {
      pe: 17.86, date: "2026-11-10", rank5y: 17, median5y: 20.06, fullRank: 63, fullFrom: 1998,
      source: { name: "Dollar Liquidity", url: "https://dollarliquidity.com/en/valuation" },
      comparison: {
        pe: 17.7, date: "2026-11-05",
        source: { name: "FactSet", url: "https://insight.factset.com/lowest-forward-12-month-p/e-ratio-for-the-sp-500-in-more-than-3-years" },
      },
    },
  };
  const timeFormat = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "short",
  });
  const numberFormat = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const format = (n) => Number.isFinite(n) ? numberFormat.format(n) : "—";
  const percent = (n, signed = false) => Number.isFinite(n) ? (signed && n > 0 ? "+" : "") + format(n) + "%" : "—";
  const timestamp = (iso) => {
    const instant = Date.parse(iso);
    return Number.isFinite(instant) ? timeFormat.format(instant) : "";
  };
  const set = (id, value) => {
    const el = byId(id);
    if (el) el.textContent = value;
  };
  const badge = (target, text, tone) => {
    if (!target) return;
    target.textContent = text;
    target.dataset.tone = tone || "";
  };
  const node = (tag, text) => {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    return el;
  };
  let snapshot;
  let snapshotUnavailable = false;
  let usingFallback = false;
  let activeMarket = "QQQ";
  let range = "1y";
  let cadence = "weekly";
  let loading = false;
  let historyKey;
  let selectDate;
  let selectedHistoryDate;
  const weeklyOnly = () => range === "5y" || range === "10y";
  let researchKey;
  let marginKey;
  let semiKey;
  let qqqmKey;
  let techKey;

  function renderCurrent(market, stale) {
    const reading = market.live || market.close;
    const volPass = reading.vol_ok ?? reading.volatility < reading.threshold;
    const hasTrend = Number.isFinite(reading.deviation);
    const unit = activeMarket === "QQQ" ? "美元" : "点";
    set("decision-label", stale ? "上次行情读数" : market.live ? "盘中实时估算（周中参考）" : "最近日收盘读数（周中参考）");
    byId("decision").closest("section").dataset.tone = stale ? "" : tones[reading.state];
    set("decision", stateLabel(reading.state));
    set("cases", "已有融资：" + (reading.keep ? "可持有" : "未达持有条件") +
      " · 尚未融资：" + (reading.start ? "可新开" : "未达新开条件"));
    set("time", market.live
      ? timestamp(reading.at) + " 北京时间 · 上次收盘 " + market.close.date + " " + stateLabel(market.close.state)
      : reading.date + " 美股收盘" + (reading.close_source === "regular_close_quote" ? " · 采用收盘报价" : ""));
    set("vol", percent(reading.volatility));
    badge(byId("vol-pass"), volPass ? "通过" : "未通过", volPass ? "on" : "off");
    const gap = reading.volatility - reading.threshold;
    const roundedGap = Math.round(Math.abs(gap) * 100) / 100;
    const gapText = roundedGap === 0 ? " · 贴近门槛" : (gap > 0 ? " · 高出 " : " · 低于 ") + format(roundedGap) + " 个百分点";
    set("vol-detail", "门槛 < " + reading.threshold + "%" + gapText);
    set("deviation", percent(reading.deviation, true));
    set("trend-detail", hasTrend
      ? "收盘 " + format(reading.price) + " " + unit + " · 200日线 " + format(reading.ma200)
      : "200 日均线 " + format(reading.ma200));
    set("levels", hasTrend
      ? "持有线 (−2%) " + format(reading.lower) + " · 新开线 (+2%) " + format(reading.upper)
      : "趋势明细等待新版采集");
    if (!hasTrend) {
      set("reason", "");
      return;
    }

    const trend = reading.trend_start ? "趋势通过新开和持有条件"
      : reading.trend_keep ? "趋势仅通过持有条件" : "趋势未通过持有和新开条件";
    const repair = "修复条款" + (reading.repair ? "成立" : "未成立");
    const aboveMa20 = reading.above_ma20 ?? reading.price >= reading.ma20;
    const drawdownGate = reading.drawdown_ok === undefined ? "需回撤至少 10%"
      : reading.drawdown_ok ? "回撤门槛通过" : "回撤未达 10%";
    const repairInputs = "20 日线 " + format(reading.ma20) + (reading.ma20_up ? " 向上" : " 未向上") +
      " · 价格" + (aboveMa20 ? "达到" : "低于") + " 20 日线 · 距历史高点 " + percent(reading.drawdown) + "（" + drawdownGate + "）";
    set("reason", (volPass ? "波动门槛通过" : "波动门槛未通过") + "；" + trend + "。 " + repair + "（" + repairInputs + "）。");
  }

  function renderInterpretation(market, stale) {
    const reading = market.live || market.close;
    let watch;
    if (stale) {
      watch = "等行情更新后，再用波动率和趋势门槛复核当前状态。";
    } else if (reading.trend_start === undefined) {
      watch = "等趋势数据到齐，再一起核对波动率和新开线。";
    } else {
      const conditions = [];
      if (!reading.vol_ok) conditions.push("20 日年化波动率回到 " + reading.threshold + "% 以下");
      if (!reading.trend_start) {
        const gap = reading.upper - reading.price;
        const distance = gap > 0 ? "（按当前均线，还差 " + format(gap) + (activeMarket === "QQQ" ? " 美元" : " 点") + "）" : "";
        conditions.push("价格达到新开线 " + format(reading.upper) + distance + "，或 20 日线修复条款成立");
      }
      watch = conditions.length
        ? "重点观察：" + conditions.join("，同时看") + "。周中读数仅供跟踪，按策略在已完成美股周检复核。"
        : "波动率与趋势两项新开条件均已通过。正式周检时再确认读数，并结合融资成本和担保比例评估档位。";
    }
    set("watch", watch);

    const history = market.history || [];
    const last = history.at(-1);
    if (!last) {
      set("streak", "等历史收盘数据更新。");
      return;
    }
    const lastOther = history.findLastIndex((row) => row.state !== last.state);
    const count = history.length - lastOther - 1;
    const since = history[lastOther + 1].date;
    const lastOpen = last.state !== "可开" && history.findLast((row) => row.state === "可开");
    const comparison = lastOpen ? "。上一次收盘「可新开」是 " + lastOpen.date : "";
    set("streak", "截至 " + last.date + "，「" + stateLabel(last.state) + "」已连续 " +
      (lastOther < 0 ? "至少 " : "") + count + " 个交易日（" + (lastOther < 0 ? "记录自 " : "始于 ") + since + "）" + comparison + "。");
  }

  function historyCutoff(history) {
    if (!history.length) return "";
    if (!range.endsWith("y")) return history.at(-Number(range))?.date || history[0].date;
    const [year, month, day] = history.at(-1).date.split("-").map(Number);
    const targetYear = year - Number(range.slice(0, -1));
    const lastOfMonth = new Date(Date.UTC(targetYear, month, 0)).getUTCDate();
    return new Date(Date.UTC(targetYear, month - 1, Math.min(day, lastOfMonth))).toISOString().slice(0, 10);
  }

  function renderTimeline(rows) {
    const changes = rows.slice(1).map((row, index) => ({before: rows[index].state, row}))
      .filter(({before, row}) => before !== row.state);
    byId("timeline").querySelector("summary").textContent = "近期基础信号变化 · 当前区间内共 " + changes.length + " 次切换（点击日期定位图表）";
    const recent = changes.slice(-8).reverse().map(({ before, row }) => {
      const item = node("div");
      item.className = "v2-change";
      const date = node("button", row.date);
      date.type = "button";
      date.className = "v2-change-date";
      date.setAttribute("aria-label", "在图表中查看 " + row.date);
      date.addEventListener("click", () => {
        if (selectDate?.(row.date)) byId("charts").querySelector('input[type="range"]')?.focus();
      });
      const label = node("span", stateLabel(before) + " → ");
      const state = node("b", stateLabel(row.state));
      state.dataset.tone = tones[row.state];
      label.append(state);
      item.append(date, label, node("small", "波动 " + percent(row.volatility) + " · 距 200 日线 " + percent(row.deviation, true)));
      return item;
    });
    byId("changes").replaceChildren(...(recent.length ? recent : [node("p", "所选区间内状态未发生切换。")]));
  }

  function renderHistory(market, weekly, margin) {
    const history = market.history || [];
    const source = weekly ? market.weekly || [] : history;
    const cutoff = historyCutoff(history);
    const rows = source.filter((row) => row.date >= cutoff);
    const firstAvailable = source[0]?.date;
    const coveredFrom = cutoff && new Date(cutoff);
    if (coveredFrom) coveredFrom.setUTCDate(coveredFrom.getUTCDate() + (weekly ? 7 : 3));
    const limited = range.endsWith("y") && coveredFrom && firstAvailable > coveredFrom.toISOString().slice(0, 10);
    const pendingWeekly = cadence === "weekly" && !weekly;
    const valuationSnapshot = historyLayers.valuation ? snapshot?.valuation : null;
    const valuation = valuationSnapshot?.markets?.find(item => item.symbol === activeMarket);
    const forward = historyLayers.valuation ? snapshot?.forward_valuation?.markets?.find(item => item.symbol === activeMarket) : null;
    const replay = margin?.replay;
    const pendingSignal = margin?.pending_signal;
    const key = JSON.stringify([activeMarket, range, weekly, pendingWeekly, limited, rows, historyLayers, valuationSnapshot?.as_of, valuation, forward,
      replay, pendingSignal]);
    if (key === historyKey) return;
    historyKey = key;
    const charts = byId("charts");
    charts.dataset.priceUnit = activeMarket === "QQQ" ? "美元 ($)" : "指数点";
    selectDate = window.drawV2Charts?.(charts, rows, {
      weekly, layers: historyLayers, replay, pendingSignal, valuation, forward, valuationSource: valuationSnapshot?.source,
      strategyLabel: margin?.strategy_version === "V3.2" ? "V3.2" : "V3.1 旧版",
      valuationDate: valuationSnapshot?.as_of,
      events: historyLayers.events ? marketEvents : [],
      previousState: source.findLast(row => row.date < cutoff)?.state,
      rangeStart: cutoff,
      date: selectedHistoryDate,
      onSelect: (date) => { selectedHistoryDate = date; },
    });
    byId("timeline").hidden = !rows.length;
    const grain = weekly ? " 个已完成美股交易周 · 每周取最后一个可用收盘日" : " 个美股交易日 · 按日收盘价回算";
    let note = rows.length ? rows.length + grain : "此区间暂无收盘读数";
    if (limited) note += " · 从 " + firstAvailable + " 起有数据";
    if (weeklyOnly() && weekly) note += " · 5年/10年长区间固定按周显示";
    if (pendingWeekly) note += " · 周收盘待更新";
    set("history-note", (activeMarket === "QQQ" ? "纳斯达克 100 · QQQ · " : "标普 500 · ^GSPC · ") + note);
    if (rows.length) renderTimeline(rows);
  }

  function valuationNote(valuation) {
    const [nasdaq, sp500] = valuation.markets;
    const difference = nasdaq.trailing_pe - sp500.trailing_pe;
    const level = difference === 0 ? "两指数的 TTM 市盈率持平。"
      : (difference > 0 ? "纳指" : "标普") + "的 TTM 市盈率比" +
        (difference > 0 ? "标普" : "纳指") + "高 " + format(Math.abs(difference)) + " 倍。";
    const allBelow = valuation.markets.every((item) => Number.isFinite(item.median) && item.trailing_pe < item.median);
    return level + (allBelow ? " 两个指数当前均低于各自近 10 年历史中位数。" : "") +
      " 前瞻市盈率取决于未来 12 个月一致盈利预期：若价格不变而盈利预期下修 10%，前瞻市盈率会被动抬升约 11%。周检基础信号依据波动率与趋势，估值用于研究观察。";
  }

  function renderResearch() {
    const valuation = snapshot?.valuation;
    const forward = snapshot?.forward_valuation?.markets;
    const key = JSON.stringify([activeMarket, valuation, snapshot?.valuation_error, forward, snapshot?.forward_valuation_error]);
    if (key === researchKey) return;
    researchKey = key;
    const valuationData = valuation && {
      ...valuation,
      note: (valuation.note || "") + " " + valuationNote(valuation) + (snapshot?.valuation_error ? " 最近一次估值查询失败，显示上次读数。" : ""),
      markets: valuation.markets.map((item) => {
        const fallback = forwardValuations[item.symbol];
        const live = forward?.find(row => row.symbol === item.symbol);
        return { ...item, forward: live ? { ...live, comparison: fallback?.comparison,
          delayed: Boolean(snapshot.forward_valuation_error) } : fallback };
      }),
    };
    window.renderV2Research?.(byId("valuation"), { valuation: valuationData, symbol: activeMarket });
  }

  function renderWeekly(market, stale) {
    const reading = market.weekly?.at(-1);
    badge(byId("weekly-state"), stateLabel(reading?.state) || "待更新", stale ? "" : tones[reading?.state]);
    set("weekly-date", reading?.date ? reading.date + " 美股确认周收盘（正式周检基准）" : "等待已完成交易周");
    if (reading?.date) byId("weekly-date").dateTime = reading.date;
    else byId("weekly-date").removeAttribute("datetime");
  }

  function renderEtfs(data) {
    const checked = timestamp(data?.checked);
    set("etf-checked", checked ? `最近检查 ${checked} 北京时间` : "等待本机采集");
    const rows = byId("etf-funds")?.rows || [];
    for (const row of rows) {
      const fund = data?.funds?.[row.dataset.fund];
      for (const [valueKey, dateKey, time, error, precision] of [
        ["price", "quote-at", fund?.quote_at, fund?.quote_error, 3],
        ["nav", "nav-date", fund?.nav_date, fund?.nav_error, 4],
      ]) {
        const value = fund?.[valueKey];
        row.querySelector(`[data-etf-${valueKey}]`).textContent = Number.isFinite(value) ? value.toFixed(precision) : "—";
        const element = row.querySelector(`[data-etf-${dateKey}]`);
        const label = valueKey === "price" ? timestamp(time) : time;
        element.textContent = label ? label + (error ? " · 上次" : "") : "待更新";
        if (time) element.dateTime = time;
        else element.removeAttribute("datetime");
      }
    }
  }

  function renderVolStress(data) {
    const badgeEl = byId("vol-stress-state");
    if (!badgeEl) return;
    const stateMap = {
      calm: ["ok", "微观平稳 · 正常结构"],
      watch: ["warn", "波动抬升 · 保持观察"],
      stress: ["danger", "倒挂 / 挤兑警报"],
      stale: ["plain", "纯观察 · 待刷新采集"],
    };
    const [tone, label] = stateMap[data?.state] || stateMap.stale;
    badgeEl.className = "chip " + tone;
    badgeEl.textContent = label;
    const s = data?.series || {};
    const vix = s.vix?.value, vix3m = s.vix3m?.value, vvix = s.vvix?.value, ratio = data?.ratio;
    set("vs-vix", Number.isFinite(vix) ? vix.toFixed(2) : "—");
    set("vs-vix-date", s.vix?.date || "待刷新");
    set("vs-ratio", Number.isFinite(ratio) ? ratio.toFixed(3) + "x" : "—");
    set("vs-vix3m-sub", Number.isFinite(vix3m) ? "VIX3M " + vix3m.toFixed(2) : "VIX3M —");
    set("vs-vvix", Number.isFinite(vvix) ? vvix.toFixed(2) : "—");
    set("vs-vvix-date", s.vvix?.date || "待刷新");
    const paintChip = (id, val, hi, mid, hiText, midText, okText) => {
      const el = byId(id);
      if (!el) return;
      if (!Number.isFinite(val)) { el.className = "chip plain"; el.textContent = "待刷新"; return; }
      if (val >= hi) { el.className = "chip danger"; el.textContent = hiText; }
      else if (val >= mid) { el.className = "chip warn"; el.textContent = midText; }
      else { el.className = "chip ok"; el.textContent = okText; }
    };
    paintChip("vs-vix-chip", vix, 28, 20, "高位踩踏区", "偏高观察", "平稳");
    paintChip("vs-ratio-chip", ratio, 1.001, 0.95, "倒挂", "逼近倒挂", "正常 Contango");
    paintChip("vs-vvix-chip", vvix, 115, 100, "流动性挤兑", "升温", "平稳");
  }

  function render() {
    const readings = snapshot?.readings;
    const helpers = window.qqqmV3Helpers;
    const cloudValidUntil = Date.parse(snapshot?.valid_until || "");
    const cloudStale = !snapshot || Boolean(snapshot.error) || (Number.isFinite(cloudValidUntil) ? Date.now() > cloudValidUntil + 3 * 3600_000 : !helpers?.isSnapshotFresh(snapshot));
    const stale = snapshotUnavailable || cloudStale;
    window.renderFinancingWorkflow?.(readings?.QQQ, Boolean(stale || usingFallback), {
      updated: snapshot?.updated, checked: snapshot?.checked, fallback: usingFallback,
    });
    renderEtfs(usingFallback ? null : snapshot?.etfs);
    renderVolStress(usingFallback ? null : snapshot?.vol_stress);
    const market = readings?.[activeMarket];
    const statusText = !market
      ? "行情暂不可用"
      : usingFallback
        ? "模拟快照预览 · 完整历史与估值已载入"
        : stale
          ? "更新延迟 · 上次读数"
          : market.live
            ? "盘中实时估算"
            : "本机实盘收盘缓存";
    set("status", statusText);
    byId("status").className = "chip " + (stale || market?.live ? "warn" : "ok");
    set("updated", usingFallback ? "内置研究示例"
      : "Yahoo Finance · 每小时采集" +
        (snapshot?.updated ? " · 最后成功采集 " + timestamp(snapshot.updated) + "（北京时间）" : ""));
    byId("body").hidden = !market;
    byId("history-body").hidden = !market;
    renderResearch();
    const qqq = readings?.QQQ;
    const margin = ["V3.2", "V3"].includes(qqq?.margin?.strategy_version) ? qqq.margin : null;
    const safeRun = (label, fn) => {
      try { fn(); } catch (err) { console.error("[WealthGuide] module render error in " + label + ":", err); }
    };
    const nextMarginKey = JSON.stringify([margin, Boolean(stale)]);
    if (marginKey !== nextMarginKey) {
      marginKey = nextMarginKey;
      safeRun("v3-margin", () => window.renderV3Margin?.(byId("margin"), margin, Boolean(stale)));
      safeRun("v3-performance", () => window.renderV3Performance?.(byId("performance"), margin, qqq?.weekly));
      safeRun("v3-backtest", () => window.renderV3Backtest?.(document.getElementById("v3-backtest"), snapshot, Boolean(stale)));
    }
    const locked = Boolean(stale || usingFallback);
    const semi = snapshot?.semiconductor;
    const semiLocked = Boolean(usingFallback || !semi?.as_of || semi.error || !semi.signal || !semi.metrics);
    const nextSemiKey = JSON.stringify([semiLocked, semi?.checked, semi?.as_of, semi?.live_preview?.at,
      semi?.signal?.state, semi?.credit_ladder?.macro_state]);
    if (semiKey !== nextSemiKey) {
      semiKey = nextSemiKey;
      safeRun("semi-lighthouse", () => window.renderSemiconductorLighthouse?.(document.getElementById("v2-semi-root"),
        semiLocked ? {as_of:semi?.as_of, error:true} : semi));
    }
    const nextQqqmKey = JSON.stringify([locked, snapshot?.qqqm_system?.stale,
      helpers?.matchesCore(snapshot?.qqqm_system, snapshot), helpers?.expectedCnDay(), helpers?.evaluateExecutionHealth(snapshot?.qqqm_system).usPaused,
      snapshot?.qqqm_system?.data_health?.ok,
      snapshot?.qqqm_system?.checked,
      snapshot?.qqqm_system?.as_of,
      snapshot?.qqqm_system?.live_preview?.at,
      snapshot?.qqqm_system?.live_preview?.price,
      snapshot?.updated,
      qqq?.close?.date,
    ]);
    if (qqqmKey !== nextQqqmKey && snapshot) {
      qqqmKey = nextQqqmKey;
      safeRun("qqqm-builder", () => window.renderQqqmSystem?.(document.getElementById("v2-qqqm-root"), snapshot.qqqm_system, locked ? {...snapshot,offline:true} : snapshot));
    }
    const nextTechKey = JSON.stringify([snapshot?.updated, snapshot?.checked, qqq?.close?.date, snapshot?.semiconductor?.as_of]);
    if (techKey !== nextTechKey && snapshot) {
      techKey = nextTechKey;
      safeRun("leading-technicals", () => window.renderLeadingTechnicals?.(document.getElementById("v2-technicals-root"), snapshot));
      safeRun("home-ev-radar", () => window.renderHomeEvRadar?.(document.getElementById("home-ev-radar"), snapshot));
    }
    if (!market) return;
    for (const button of marketButtons) {
      const item = readings[button.dataset.market];
      const reading = item?.live || item?.close;
      button.setAttribute("aria-pressed", String(button.dataset.market === activeMarket));
      badge(button.querySelector("[data-state]"), stateLabel(reading?.state) || "—", stale ? "" : tones[reading?.state]);
    }
    for (const button of rangeButtons) {
      button.setAttribute("aria-pressed", String(button.dataset.range === range));
    }
    const weeklyAvailable = Array.isArray(market.weekly);
    const weekly = (cadence === "weekly" || weeklyOnly()) && weeklyAvailable;
    for (const button of cadenceButtons) {
      const weeklyButton = button.dataset.cadence === "weekly";
      button.disabled = weeklyButton ? !weeklyAvailable : weeklyOnly() && weeklyAvailable;
      button.setAttribute("aria-pressed", String(weeklyButton === weekly));
    }
    renderWeekly(market, stale);
    renderCurrent(market, stale);
    renderInterpretation(market, stale);
    renderHistory(market, weekly, activeMarket === "QQQ" ? margin : null);
  }

  function load(forceRender = false) {
    if (loading) return;
    loading = true;
    const script = node("script");
    script.src = "./data/snapshot-public.js?t=" + Date.now();
    const finish = (loaded) => {
      if (loaded && window.wealthGuideV2) {
        snapshot = window.wealthGuideV2;
        window.__wealthCurrentSnapshot = snapshot;
        snapshotUnavailable = false;
        usingFallback = false;
      } else if ((!snapshot || usingFallback) && window.wealthGuideV2Fallback) {
        snapshot = window.wealthGuideV2Fallback;
        snapshotUnavailable = true;
        usingFallback = true;
      } else {
        snapshotUnavailable = true;
        usingFallback = false;
      }
      script.remove();
      loading = false;
      if (forceRender) {
        historyKey = undefined;
        researchKey = undefined;
        marginKey = undefined;
        semiKey = undefined;
        qqqmKey = undefined;
        techKey = undefined;
        window.reloadWealthAnalogs?.();
      }
      render();
    };
    script.onload = () => finish(true);
    script.onerror = () => finish(false);
    delete window.wealthGuideV2;
    document.head.append(script);
  }

  function openDisclosures(hash) {
    if (!hash?.startsWith("#")) return;
    const target = document.getElementById(hash.slice(1));
    if (!root.contains(target)) return;
    for (let panel = target.closest("details"); panel; panel = panel.parentElement?.closest("details")) {
      panel.open = true;
    }
  }

  root.addEventListener("click", (event) => {
    const href = event.target.closest("a[href^='#']")?.getAttribute("href");
    openDisclosures(href);
    const button = event.target.closest("button");
    if (button?.dataset.market) {
      activeMarket = button.dataset.market;
    } else if (button?.dataset.range) {
      range = button.dataset.range;
    } else if (button?.dataset.cadence) {
      cadence = button.dataset.cadence;
    } else {
      return;
    }
    render();
  });
  byId("history-layers").addEventListener("change", ({target}) => {
    if (!Object.hasOwn(historyLayers, target.dataset.layer)) return;
    historyLayers[target.dataset.layer] = target.checked;
    render();
  });
  openDisclosures(location.hash);
  window.addEventListener("hashchange", () => openDisclosures(location.hash));
  window.reloadWealthSnapshot = load;
  window.rerenderWealthWorkbench = () => {
    historyKey = undefined;
    researchKey = undefined;
    marginKey = undefined;
    semiKey = undefined;
    qqqmKey = undefined;
    techKey = undefined;
    render();
  };
  load();
  setInterval(load, 60_000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
})();
