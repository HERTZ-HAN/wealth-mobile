"use strict";

(() => {
  const version = "V3.2";
  const storageKey = "wealth-guide-financing-round.v3.2";
  const themeKey = "wealth-guide-theme.v1";
  const markets = {QQQ: "QQQ", 513100: "513100 国泰", 159941: "159941 广发", 159696: "159696 易方达", 513390: "513390 博时"};
  const lightLabels = {green: "绿灯", red: "红灯", stale: "双灯待确认"};
  const marketLabels = {"可开": "可新开", "持有不新开": "仅持有", "关": "关闭"};
  const lightTones = {green: "ok", red: "danger", stale: "warn"};
  const actionNames = {flat: "确认未融资", held: "确认已融资", open: "记录开仓", close: "记录结清"};
  const unknown = {status: "unknown", cap: null};
  const beijing = {timeZone: "Asia/Shanghai"};
  const today = new Intl.DateTimeFormat("sv-SE", {...beijing, dateStyle: "short"});
  const minutes = new Intl.DateTimeFormat("sv-SE", {...beijing, dateStyle: "short", timeStyle: "short"});
  const clockOnly = new Intl.DateTimeFormat("sv-SE", {...beijing, timeStyle: "short"});
  const REFRESH_TRIGGER_URL = null; // 手机正式版使用公网 HTTPS 快照自动更新
  const capacity = new Intl.NumberFormat("zh-CN", {style: "percent", maximumFractionDigits: 2});
  const signed = new Intl.NumberFormat("zh-CN", {signDisplay: "exceptZero", minimumFractionDigits: 3, maximumFractionDigits: 3});

  const dateString = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
  const isCap = value => Number.isFinite(value) && value >= 0 && value <= .75;
  const percent = value => Number.isFinite(value) ? capacity.format(value) : "—";
  const number = (value, digits, unit = "") => Number.isFinite(value) ? value.toFixed(digits) + unit : "—";

  function reviewV32(position, market, stale, symbol, now = null) {
    const latest = market?.weekly?.at(-1);
    const plan = market?.financing_plan;
    const valid = !stale && plan?.version === version && dateString(plan.date) && plan.date === latest?.date &&
      typeof plan.keep === "boolean" && typeof plan.start === "boolean" && (plan.keep || !plan.start);
    const review = valid ? latest : null;
    const entry = symbol === "QQQ" ? plan?.usd : plan?.etfs?.[symbol];
    const executionDate = entry?.premium?.execution_date;
    const datedOpening = dateString(executionDate);
    const expiredOpening = symbol !== "QQQ" && Number.isFinite(now) && datedOpening &&
      now >= Date.parse(executionDate + "T09:30:00+08:00");
    const executionWindow = review ? symbol === "QQQ" ? "下一有效美股开盘"
      : datedOpening && !expiredOpening ? executionDate + " 09:30 · 北京时间" : "下一场内可成交开盘 · 北京时间" : "";
    const context = {latest, review, entry, executionWindow};
    if (!review) return {...context, move: "wait", cap: null, reason: "等待本机 V3.2 周检更新。"};

    if (!plan.keep && position.status === "held") return {
      ...context, move: "close", cap: 0, reason: "V2 周检关闭，卖券还款结清全部本息（剩余盈利份额原地并入底仓）。",
    };
    if (position.status === "held") return {
      ...context, move: "hold", cap: isCap(position.cap) ? position.cap : null,
      reason: "V2 允许继续持有。本轮维持现有融资，双灯与溢价护栏只影响新开。",
    };

    const macroReady = plan.macro?.state === "green" || plan.macro?.state === "red";
    let cap = null;
    let reason = entry?.reason;
    if (!plan.start) {
      cap = 0;
      reason = plan.keep ? "V2 仅允许已有融资继续持有。" : "V2 周检关闭。已开时卖券还款结清，未开时保持 0%（解锁后按趋势 65% / 修复 75% 定档）。";
    } else if (!macroReady) {
      reason = "双灯待确认，暂不开仓。";
    } else if (expiredOpening) {
      reason = "等待下一场内开盘前的溢价复核。";
    } else if (entry?.status === "ready" && isCap(entry.cap)) {
      cap = entry.cap;
    } else if (entry?.status === "blocked_premium" && entry.cap === 0) {
      cap = 0;
    }
    reason ||= "等待本标的开仓条件确认。";
    if (position.status === "unknown") return {...context, move: "confirm", cap, reason};
    return {...context, move: cap === null ? "wait" : cap > 0 ? "open" : "flat", cap, reason};
  }

  function nextRefreshSchedule(updatedIso, nowMs = Date.now()) {
    const updatedMs = Date.parse(updatedIso);
    if (!Number.isFinite(updatedMs)) {
      return {summary: "每小时自动采集", detail: "每小时自动采集（等待首次快照）", clock: ""};
    }
    const nextMs = updatedMs + 3600_000;
    if (nextMs <= nowMs) {
      return {summary: "每小时自动采集 · 待补采", detail: "上次采集已满 1 小时，可点「立即刷新」或等唤醒自动补采", clock: ""};
    }
    const clock = clockOnly.format(new Date(nextMs));
    const mins = Math.max(1, Math.round((nextMs - nowMs) / 60_000));
    return {summary: `下次约 ${clock} 自动采集`, detail: `约 ${clock} 北京时间（${mins} 分钟后）`, clock};
  }

  function evaluateHighDevHint(review, move, cap) {
    const dev = review?.deviation;
    const isOpeningMove = move === "open" || move === "confirm";
    if (!isOpeningMove || !Number.isFinite(cap) || cap <= 0.35 || !Number.isFinite(dev) || dev < 12) {
      return {active: false, deviation: Number.isFinite(dev) ? dev : null, suggestedCap: null};
    }
    return {
      active: true,
      deviation: Number(dev.toFixed(2)),
      suggestedCap: 0.35,
      title: "选项 A · 高位偏离半档提示（不改主开关）",
      detail: `当前距 200 日线 +${dev.toFixed(2)}%（≥ +12%）。40 年 PREREG 实证显示高位空仓新开假突破较多，主开关仍维持 ${percent(cap)}，你可酌情收手以 35% 半档试探（已在车上不减仓）。`,
    };
  }

  if (typeof module === "object" && module.exports && typeof document === "undefined") {
    // The old audit and research preview still replay the archived workflow.
    module.exports = {...require("./financing-workflow-v31.js"), reviewV32, nextRefreshSchedule, evaluateHighDevHint};
  }
  if (typeof window !== "undefined") window.evaluateV32HighDevHint = evaluateHighDevHint;
  if (typeof document === "undefined") return;

  const themeControl = document.getElementById("theme-toggle");
  const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
  const read = key => {
    try {
      const raw = window.wealthVault ? window.wealthVault.getItem(key) : localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  };
  function applyTheme(mode) {
    const dark = mode === "dark" || (mode !== "light" && systemDark.matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    if (themeControl) {
      themeControl.textContent = dark ? "☀" : "☾";
      themeControl.title = dark ? "切换至浅色模式" : "切换至深色模式";
      themeControl.setAttribute("aria-label", themeControl.title);
    }
  }
  const savedTheme = () => {
    try { return localStorage.getItem(themeKey); } catch { return null; }
  };
  applyTheme(savedTheme());
  systemDark.addEventListener("change", () => applyTheme(savedTheme()));
  themeControl?.addEventListener("click", () => {
    const mode = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    try { localStorage.setItem(themeKey, mode); } catch {}
    applyTheme(mode);
  });

  const round = document.getElementById("financing-round");
  if (!round) return;
  const byId = name => document.getElementById("round-" + name);
  const set = (name, value) => { byId(name).textContent = value; };
  function time(element, value, label = value) {
    element.textContent = label || "—";
    if (value) element.dateTime = value;
    else element.removeAttribute("datetime");
  }
  const element = (tag, value) => {
    const node = document.createElement(tag);
    if (value !== undefined) node.textContent = value;
    return node;
  };
  const localTime = value => Number.isFinite(Date.parse(value)) ? minutes.format(new Date(value)) : "";

  function sanitizeStorage(data) {
    const positions = {};
    for (const symbol of Object.keys(markets)) {
      const position = data?.positions?.[symbol];
      if (position?.status === "flat") positions[symbol] = {status: "flat", cap: 0};
      if (position?.status === "held") positions[symbol] = {
        status: "held", cap: isCap(position.cap) && position.cap > 0 ? position.cap : null,
      };
    }
    const history = Array.isArray(data?.history) ? data.history.filter(event =>
      Object.hasOwn(markets, event?.symbol) && Object.hasOwn(actionNames, event.action) && dateString(event.date)
    ).slice(0, 20).map(event => ({symbol: event.symbol, action: event.action, date: event.date,
      cap: isCap(event.cap) ? event.cap : null})) : [];
    return {positions, history, symbol: Object.hasOwn(markets, data?.symbol) ? data.symbol : "QQQ"};
  }

  let saved = sanitizeStorage(read(storageKey));
  const previous = null; // 手机正式版统一使用 V3.2 结构
  byId("legacy-record").hidden = !previous?.phase || previous.phase === "unknown";
  const picker = byId("instrument");
  picker.value = saved.symbol;
  let live = {market: null, stale: true, timing: {}};
  let activeExample = null;
  let result;

  function persist() {
    try {
      if (window.wealthVault) window.wealthVault.setItem(storageKey, JSON.stringify(saved));
      else localStorage.setItem(storageKey, JSON.stringify(saved));
      byId("storage-note").hidden = true;
    } catch {
      byId("storage-note").hidden = false;
    }
  }

  function paintMacro(macro, active) {
    const state = active && Object.hasOwn(lightLabels, macro?.state) ? macro.state : "stale";
    const badge = byId("macro-state");
    badge.textContent = lightLabels[state];
    badge.className = "chip " + lightTones[state];
    const format = {
      BAA10Y: {decimals: 2, unit: "%", changeUnit: " 个百分点", threshold: .25},
      NFCI: {decimals: 3, unit: "", changeUnit: "", threshold: .12},
    };
    for (const [key, fmt] of Object.entries(format)) {
      const reading = macro?.series?.[key];
      const prefix = key.toLowerCase();
      time(byId(prefix + "-date"), reading?.date);
      set(prefix + "-value", number(reading?.value, fmt.decimals, fmt.unit));
      const delta = Number.isFinite(reading?.change) ? signed.format(reading.change) + fmt.changeUnit : "—";
      const threshold = Number.isFinite(reading?.threshold) ? reading.threshold : fmt.threshold;
      set(prefix + "-change", delta);
      set(prefix + "-threshold", "+" + threshold.toFixed(2) + fmt.changeUnit);
      const item = byId(prefix + "-state");
      const individual = active && Object.hasOwn(lightLabels, reading?.state) ? reading.state : "stale";
      item.textContent = individual === "stale" ? "待确认" : lightLabels[individual];
      item.className = "chip " + lightTones[individual];
    }
  }

  function paintEvidence(latest, review) {
    const signal = byId("market");
    signal.textContent = review ? "周检信号 · " + (marketLabels[review.state] || "已确认") : "V3.2 周检待更新";
    signal.className = "chip workbench-status " + (!review ? "warn" : review.state === "关" ? "danger" : "ok");
    set("vol", number(latest?.volatility, 2, "%"));
    const deviation = latest?.deviation;
    set("trend", Number.isFinite(deviation) ? (deviation > 0 ? "+" : "") + number(deviation, 2, "%") : "—");
    set("repair", typeof latest?.repair !== "boolean" ? "待更新" : latest.repair ? "已触发" : "未触发");
    const trendDetail = latest?.trend_start ? "达到新开线" : latest?.trend_keep ? "达到持有线" : "";
    const repairDetail = Number.isFinite(latest?.drawdown) ? "相对历史高点 " + number(latest.drawdown, 2, "%") : "";
    for (const [id, value] of [["trend-detail", trendDetail], ["repair-detail", repairDetail]]) {
      set(id, value);
      byId(id).hidden = !value;
    }
    const bar = byId("vol-bar");
    bar.style.setProperty("--bar-fill", Math.min(100, (latest?.volatility || 0) / 45 * 100) + "%");
    bar.style.setProperty("--bar-limit", (30 / 45 * 100) + "%");
  }

  function paint() {
    const symbol = picker.value;
    const position = activeExample ? activeExample.positions[symbol] || unknown : saved.positions[symbol] || unknown;
    const {market, stale, timing} = activeExample || live;
    result = reviewV32(position, market, stale, symbol, activeExample ? null : Date.now());
    const {move, cap, entry, latest, review, executionWindow, reason} = result;
    time(document.getElementById("ribbon-us-close"), latest?.date);
    set("week-source", "QQQ 美东周收盘" + (latest && !review ? " · 上次读数" : ""));
    const quote = localTime(market?.live?.at);
    time(byId("reference-at"), quote ? market.live.at : market?.close?.date, quote || market?.close?.date);
    set("reference-source", quote ? "盘中报价 · 北京时间" : "美东交易日收盘");
    const schedule = nextRefreshSchedule(timing.updated);
    time(byId("snapshot-at"), timing.updated, activeExample ? "模拟预演" : localTime(timing.updated));
    set("snapshot-source", stale ? "等待本机 V3.2 采集" : schedule.clock ? "北京时间 · 自动采集 · 下次约 " + schedule.clock : "北京时间 · 自动采集");
    if (byId("schedule-summary")) set("schedule-summary", activeExample ? "模拟预演" : schedule.summary);
    if (byId("next-refresh")) set("next-refresh", activeExample ? "模拟预演中" : schedule.detail);
    byId("freshness").dataset.stale = String(stale);
    set("window-summary", executionWindow || "等待美股周收盘");
    const alert = market?.financing_plan?.daily_close_alert;
    const observedClose = alert?.active && review;
    set("intraday-summary", observedClose ? `周中观察 · ${alert.date} 收盘转关 · ${alert.reason}` : "周中行情供观察");
    paintEvidence(latest, review);
    paintMacro(market?.financing_plan?.macro, Boolean(review));

    const title = {open: "开仓目标", close: "结清目标", flat: "开仓目标", hold: "本周持仓动作",
      wait: "本周目标", confirm: "未融资时的开仓目标"}[move];
    const target = move === "hold" ? "维持现有融资" : cap === null ? "待确认" : percent(cap);
    set("action-label", title);
    set("action-value", target);
    set("action-reason", reason);
    const overheatEl = byId("overheat-hint");
    if (overheatEl) {
      const hint = evaluateHighDevHint(review, move, cap);
      overheatEl.hidden = !hint.active;
      if (hint.active) {
        overheatEl.innerHTML = "";
        const hHead = element("strong", hint.title);
        const hTip = element("button", "?");
        hTip.type = "button";
        hTip.className = "help-tip";
        hTip.dataset.tipTitle = "为什么只在空仓高位提示，不强制改主开关？";
        hTip.dataset.tip = "40 年回测中 dev200 ≥ +12% 触发 17 次，首开 35% 半档可把全期最低担保从 210.4% 抬至 217.2% 且不降收益，但 2011 年后仅触发 4 次，按 PREREG 纪律保留为主观风控提示而非硬开关。";
        hTip.setAttribute("aria-label", "高位偏离半档提示说明");
        const headWrap = element("div");
        headWrap.className = "round-overheat-head";
        headWrap.append(hHead, hTip);
        overheatEl.append(headWrap, element("span", hint.detail));
      } else {
        overheatEl.textContent = "";
      }
    }
    round.dataset.tone = move === "close" ? "off" : move === "open" ? "on" : "";
    byId("action").dataset.tone = round.dataset.tone;

    const premium = entry?.premium;
    byId("premium").hidden = symbol === "QQQ";
    set("premium-readings", premium?.previous == null || premium?.median == null
      ? premium?.reason || "等待有效的场内收盘溢价"
      : (premium.date || "上一场内收盘") + " · 溢价 " + percent(premium.previous) +
        " · 60 日中位数 " + percent(premium.median) + " · " + premium.count + " 个有效读数");

    const label = position.status === "held" ? "已融资" : position.status === "flat" ? "未融资" : "待确认";
    set("position-value", label);
    const vaultUnlocked = Boolean(window.wealthVault?.isUnlocked?.());
    set("position-note", !vaultUnlocked
      ? "可点上方按钮模拟不同融资状态下的本周操作"
      : position.status === "held" && position.cap > 0 ? "我的完整账户 · 本轮开仓档位 " + percent(position.cap)
      : position.status === "unknown" ? "已解锁完整版 · 请确认所选标的的实际融资状态。" : "我的完整账户 · 加密同步保存");
    for (const name of ["empty", "funded"]) {
      byId(name).setAttribute("aria-pressed", String(position.status === (name === "empty" ? "flat" : "held")));
    }
    const actionable = move === "open" || move === "close";
    byId("record-controls").hidden = !actionable;
    set("record", move === "close" ? "记录已结清" : "记录已开仓 " + percent(cap));
  }

  function renderJournal() {
    set("journal-count", saved.history.length ? saved.history.length + " 条记录" : "暂无记录");
    const rows = saved.history.map(event => {
      const row = element("div");
      row.className = "round-journal-item";
      row.append(element("b", (markets[event.symbol] || event.symbol) + " · " + actionNames[event.action]),
        element("small", event.date + (Number.isFinite(event.cap) ? " · " + percent(event.cap) : "")));
      return row;
    });
    byId("journal-list").replaceChildren(...(rows.length ? rows : [element("p", "确认融资状态和成交后，记录会显示在这里。")]));
  }

  function record(status, cap, action) {
    const symbol = picker.value;
    const value = {status, cap};
    if (activeExample) {
      activeExample.positions[symbol] = value;
      set("feedback", "预演记录仅保存在当前页面。");
    } else {
      const previous = saved.positions[symbol];
      if (previous?.status === status && previous.cap === cap) return;
      saved.positions[symbol] = value;
      saved.history.unshift({symbol, date: today.format(new Date()), action, cap});
      saved.history = saved.history.slice(0, 20);
      persist();
      renderJournal();
      set("feedback", actionNames[action] + "已保存。");
    }
    paint();
  }
  picker.addEventListener("change", () => {
    if (!activeExample) { saved.symbol = picker.value; persist(); }
    set("feedback", "");
    paint();
  });
  byId("empty").addEventListener("click", () => record("flat", 0, "flat"));
  byId("funded").addEventListener("click", () => {
    const position = (activeExample || saved).positions[picker.value];
    record("held", position?.status === "held" ? position.cap : null, "held");
  });
  byId("record").addEventListener("click", () => {
    paint();
    if (result.move === "open") record("held", result.cap, "open");
    if (result.move === "close") record("flat", 0, "close");
  });

  byId("journal-export").addEventListener("click", () => {
    const payload = {schema: storageKey, ...saved, legacy: {
      position: previous, history: read("wealth-guide-financing-history.v1"),
    }};
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], {type: "application/json"}));
    const link = element("a");
    link.href = url;
    link.download = "wealth-guide-v32-" + today.format(new Date()) + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  const fileInput = byId("journal-import-input");
  byId("journal-import-btn").addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files[0];
    fileInput.value = "";
    if (!file || activeExample) return;
    try {
      const data = JSON.parse(await file.text());
      if (data?.schema !== storageKey || !data.positions || !Array.isArray(data.history)) {
        throw new Error("Invalid V3.2 backup");
      }
      saved = sanitizeStorage(data);
      picker.value = saved.symbol;
      persist();
      renderJournal();
      paint();
      set("feedback", "已恢复 V3.2 的标的状态和历史记录。");
    } catch {
      set("feedback", "无法导入，请选择 V3.2 导出的 JSON 备份。");
    }
  });

  const previews = [
    ["live", "本机周检", "flat", "", null],
    ["green", "绿灯 · 趋势开仓 65%", "flat", "green", .65],
    ["red", "红灯 · 修复开仓 55%", "flat", "red", .55],
    ["hold", "红灯 · 维持现有融资", "held", "red", .45],
    ["close", "V2 关闭 · 结清", "held", "stale", 0],
    ["stale", "双灯待确认", "flat", "stale", null],
  ];
  const previewMenu = byId("sandbox-menu-list");
  const popover = byId("sandbox-popover");
  function switchPreview(id) {
    const [, title, status, light, cap] = previews.find(option => option[0] === id) || previews[0];
    activeExample = null;
    if (id !== "live") {
      const date = "2026-11-13", keep = id !== "close";
      const usd = {cap, status: id === "stale" ? "wait_macro" : "ready", reason: title};
      const etfs = Object.fromEntries(Object.keys(markets).filter(symbol => symbol !== "QQQ").map(symbol => [symbol,
        {...usd, premium: {date, execution_date: "2026-11-16", count: 60, previous: .16, median: .15}}]));
      activeExample = {market: {
        weekly: [{date, state: keep ? "可开" : "关", volatility: keep ? 21.5 : 32.7, deviation: 3.42,
          repair: id === "red"}], financing_plan: {version, date, keep, start: keep, usd, etfs, macro: {state: light, series: {
            BAA10Y: {date: "2026-11-12", value: 1.64, change: light === "red" ? .250 : .09, threshold: .25, state: light},
            NFCI: {date: "2026-11-06", value: -.473, change: .07, threshold: .12, state: light === "stale" ? "stale" : "green"},
          }}},
      }, stale: false, timing: {}, positions: Object.fromEntries(Object.keys(markets).map(symbol => [symbol,
        {status, cap: status === "held" ? .65 : 0}]))};
    }
    picker.value = saved.symbol;
    popover.dataset.mode = activeExample ? "sandbox" : "live";
    popover.open = false;
    byId("sandbox-banner").hidden = !activeExample;
    byId("scenario-reset").hidden = !activeExample;
    byId("scenario-reset").dataset.scenario = id;
    set("sandbox-banner-text", activeExample ? title + " · 模拟预演，实盘记录保持独立。" : "");
    set("sandbox-summary-label", activeExample ? "预演中" : "本机");
    byId("journal-import-btn").disabled = Boolean(activeExample);
    set("feedback", "");
    paint();
  }
  for (const [id, label] of previews) {
    const button = element("button", label);
    button.type = "button";
    button.className = "sandbox-option";
    button.addEventListener("click", () => switchPreview(id));
    previewMenu.append(button);
  }
  byId("scenario-reset").addEventListener("click", event => switchPreview(event.currentTarget.dataset.scenario));
  byId("sandbox-banner-exit").addEventListener("click", () => switchPreview("live"));
  window.addEventListener("storage", event => {
    if (event.key !== storageKey && event.key !== null) return;
    saved = sanitizeStorage(read(storageKey));
    if (!activeExample) picker.value = saved.symbol;
    renderJournal();
    paint();
  });
  renderJournal();
  const preview = new URLSearchParams(location.search).get("scenario");
  switchPreview(previews.some(([id]) => id === preview) ? preview : "live");
  window.renderFinancingWorkflow = (market, stale, timing = {}) => {
    live = {market, stale: Boolean(stale), timing};
    if (!activeExample) paint();
  };
  window.reloadFinancingVaultState = () => {
    saved = sanitizeStorage(read(storageKey));
    if (!activeExample) picker.value = saved.symbol;
    renderJournal();
    paint();
  };
  window.addEventListener("wealth-vault-changed", () => {
    window.reloadFinancingVaultState();
  });

  const refreshBtn = byId("manual-refresh");
  const refreshLabel = byId("manual-refresh-label");
  const triggerBadge = byId("trigger-status");
  const installHint = byId("install-hint");
  const copyInstallBtn = byId("copy-install");
  const schedulePopover = byId("schedule-popover");

  function setTriggerBadge(ready) {
    if (!triggerBadge) return;
    triggerBadge.textContent = ready ? "云端自动同步" : "离线缓存模式";
    triggerBadge.className = "chip " + (ready ? "ok" : "warn");
    if (installHint) installHint.hidden = true;
  }

  async function probeTriggerServer() {
    if (!triggerBadge) return;
    setTriggerBadge(navigator.onLine !== false);
  }

  async function waitForRefreshDone(deadlineMs) {
    while (Date.now() < deadlineMs) {
      await new Promise(resolve => setTimeout(resolve, 1200));
      try {
        const res = await fetch(REFRESH_TRIGGER_URL + "/status", {cache: "no-store"});
        if (!res.ok) return false;
        const st = await res.json().catch(() => ({}));
        if (!st.running) return st.last_ok === true;
      } catch {
        return false;
      }
    }
    return false;
  }

  if (refreshBtn && refreshLabel) {
    let resetTimer = null;
    refreshBtn.addEventListener("click", async () => {
      if (refreshBtn.disabled) return;
      clearTimeout(resetTimer);
      refreshBtn.disabled = true;
      refreshBtn.classList.remove("is-ok");
      refreshBtn.classList.add("is-loading");
      refreshLabel.textContent = "全量采集中…";
      const controller = new AbortController();
      const deadline = Date.now() + 90_000;
      const timer = setTimeout(() => controller.abort(), 90_000);
      let triggered = false;
      try {
        const res = await fetch("./data/snapshot-public.js?t=" + Date.now(), {
          cache: "no-store",
          signal: controller.signal,
        });
        triggered = res.ok;
        setTriggerBadge(triggered);
      } catch {
        setTriggerBadge(false);
      } finally {
        clearTimeout(timer);
      }
      window.reloadWealthSnapshot?.(true);
      refreshBtn.classList.remove("is-loading");
      refreshBtn.disabled = false;
      if (triggered) {
        refreshBtn.classList.add("is-ok");
        refreshLabel.textContent = "已拉取云端最新快照";
      } else {
        refreshLabel.textContent = "网络不可用 · 已用缓存";
      }
      resetTimer = setTimeout(() => {
        refreshBtn.classList.remove("is-ok");
        refreshLabel.textContent = "立即刷新";
      }, 3600);
    });
  }

  if (copyInstallBtn) {
    copyInstallBtn.addEventListener("click", async () => {
      const code = byId("install-code")?.textContent?.trim();
      if (!code) return;
      try {
        await navigator.clipboard.writeText(code);
        copyInstallBtn.textContent = "已复制";
        setTimeout(() => { copyInstallBtn.textContent = "复制"; }, 2000);
      } catch {
        copyInstallBtn.textContent = "请手动复制";
      }
    });
  }

  probeTriggerServer();
  document.addEventListener("click", event => {
    if (schedulePopover?.open && !schedulePopover.contains(event.target)) schedulePopover.open = false;
    if (popover?.open && !popover.contains(event.target)) popover.open = false;
  });

  const tabs = [...document.querySelectorAll(".workspace-tab")];
  const navLinks = [...document.querySelectorAll(".primary-nav a")];
  const expand = document.getElementById("workspace-expand-all");
  const sections = {
    signals: ["market-signals"],
    strategy: ["strategy"],
    qqqm: ["qqqm-builder"],
    semi: ["semiconductor-lighthouse"],
    analogs: ["market-analogs"],
    review: ["decision-journal-hub", "reports-hub", "review", "outlook-2027", "tools"],
  };
  let selected = "strategy", expanded = false;
  function syncPrimaryNav(activeTab, atTop = false) {
    for (const link of navLinks) {
      const isHome = link.getAttribute("href") === "#top";
      const match = atTop ? isHome : (!isHome && link.dataset.targetTab === activeTab);
      link.classList.toggle("is-active", match);
    }
  }
  function view(tab, scrollTarget) {
    selected = tab;
    for (const control of tabs) {
      const current = !expanded && control.dataset.tab === selected;
      control.classList.toggle("is-active", current);
      control.setAttribute("aria-selected", String(current));
    }
    for (const [key, ids] of Object.entries(sections)) {
      for (const id of ids) {
        const el = document.getElementById(id);
        if (el) el.hidden = !expanded && key !== selected;
      }
    }
    expand.setAttribute("aria-pressed", String(expanded));
    expand.textContent = expanded ? "收起为分段视图" : "展开全部模块";
    if (window.scrollY > 280 || scrollTarget) syncPrimaryNav(selected, false);
    window.dispatchEvent(new Event("resize"));
    if (scrollTarget) requestAnimationFrame(() => document.getElementById(scrollTarget)?.scrollIntoView({block: "start"}));
  }
  function targetTab(hash) {
    if (!hash || hash === "#" || hash === "#top") return null;
    const target = document.getElementById(hash.slice(1));
    return target && Object.keys(sections).find(key => sections[key].some(id => document.getElementById(id)?.contains(target)));
  }
  for (const tab of tabs) tab.addEventListener("click", () => {
    expanded = false;
    view(tab.dataset.tab);
    syncPrimaryNav(tab.dataset.tab, false);
  });
  expand.addEventListener("click", () => { expanded = !expanded; view(selected); });
  document.addEventListener("click", event => {
    const link = event.target.closest("a[href^='#']");
    if (!link) return;
    const href = link.getAttribute("href");
    if (!href || href === "#") return;
    if (href === "#top") {
      event.preventDefault();
      syncPrimaryNav(selected, true);
      window.scrollTo({top: 0, behavior: "smooth"});
      return;
    }
    const targetId = href.slice(1);
    const tab = link.dataset.targetTab || targetTab(href);
    if (tab && !expanded) {
      event.preventDefault();
      if (selected !== tab) view(tab, null);
      syncPrimaryNav(tab, false);
    }
    if (link.dataset.v3Deep) {
      event.preventDefault();
      requestAnimationFrame(() => window.v3BacktestApi?.setDeepTab?.(link.dataset.v3Deep));
      return;
    }
    if (href === "#v3-financing-timeline") {
      event.preventDefault();
      requestAnimationFrame(() => {
        if (window.v3BacktestApi?.setDeepTab) window.v3BacktestApi.setDeepTab("timeline");
        else document.getElementById("v3-backtest")?.scrollIntoView({behavior: "smooth", block: "start"});
      });
      return;
    }
    const destEl = document.getElementById(targetId);
    if (destEl) {
      event.preventDefault();
      for (let det = destEl.tagName === "DETAILS" ? destEl : destEl.closest("details"); det; det = det.parentElement?.closest("details")) {
        det.open = true;
      }
      requestAnimationFrame(() => destEl.scrollIntoView({behavior: "smooth", block: "start"}));
    }
  });
  window.addEventListener("scroll", () => {
    if (window.scrollY < 180) syncPrimaryNav(selected, true);
    else syncPrimaryNav(selected, false);
  }, {passive: true});
  window.addEventListener("hashchange", () => {
    const tab = targetTab(location.hash);
    if (tab && !expanded && selected !== tab) view(tab, location.hash.slice(1));
  });
  window.switchWealthWorkspaceTab = view;
  window.addEventListener("wealth-mobile-tab-sync", (ev) => {
    const t = ev?.detail?.tab;
    if (t && Object.hasOwn(sections, t)) {
      expanded = false;
      view(t, null);
    }
  });
  const initial = targetTab(location.hash);
  view(initial || selected, initial ? location.hash.slice(1) : null);
  syncPrimaryNav(initial || selected, !initial && window.scrollY < 180);
})();
