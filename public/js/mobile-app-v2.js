"use strict";

/**
 * 财富研究 · 移动原生 V2 应用主引擎
 * 信息分层原则：
 * - L0 首屏（今日）：3 秒看三账户核心红绿灯结论 + 4 格关键指标 + [完整版: 个人持仓黑卡]
 * - L1 深度看图（行情）：专为手机打造的高清矢量图 + 一键「⛶ 横屏全屏」沉浸看图 + 估值温度计 + 场内 ETF 溢价卡
 * - L2 实操执行（策略）：两融 V3.2 / 半导体 SMH / QQQM 建仓打卡三大精简交互卡
 * - L3 深度学习（研报）：6 份量化研报 + 大跌复盘 + 2027 展望 + 脱敏两融测算器 + 周度决策日志
 */
(() => {
  const STORAGE_FINANCING = "wealth-guide-financing-round.v3.2";
  const STORAGE_SEMI = "wealthGuideSemiPortfolioV1";
  const STORAGE_QQQM = "wealth-guide-qqqm-books.v4";
  const STORAGE_JOURNAL = "wg_v2_decision_journal_v1";
  const THEME_KEY = "wealth-guide-theme.v1";

  const ETF_NAMES = {
    QQQ: "QQQ 美股",
    "513100": "513100 国泰",
    "159941": "159941 广发",
    "159696": "159696 易方达",
    "513390": "513390 博时",
  };

  // 透明版默认演示参数（零个人隐私）
  const DEMO_SEMI_PROFILE = {
    schemaVersion: 2,
    familyTotalWealth: 100000,
    totalEquity: 100000,
    smhValue: 15000,
    smhAvgCost: 0,
    targetWeight: 15,
    corridorHigh: 25,
    taxRegime: "non_us",
    ytdRealizedGain: 0,
    lastLossSellDate: "",
    useCustom: false,
  };

  const state = {
    tab: "today",          // today | market | strategy | reports
    marketSub: "trend",    // trend | backtest | analogs
    trendSymbol: "QQQ",    // QQQ | ^GSPC | SMH
    trendRange: "1y",      // 3m | 1y | 3y | all
    backtestRange: "10y",  // 1y | 3y | 10y | all
    analogAsset: "NDX",    // NDX | SMH
    analogWindow: "120",   // 60 | 120 | 250
    analogIdx: 0,
    strategySub: "v32",    // v32 | semi | qqqm
    v32Symbol: "QQQ",
    qqqmMarket: "qqqm_usd",
    snapshot: null,
    analogs: null,
    deferredInstall: null,
    toastTimer: null,
  };

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const fmt0 = (n) => (Number.isFinite(n) ? Math.round(n).toLocaleString("en-US") : "—");
  const fmt2 = (n) => (Number.isFinite(n) ? n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—");
  const fmtPct = (n, signed = true, digits = 2) =>
    Number.isFinite(n) ? `${signed && n > 0 ? "+" : ""}${n.toFixed(digits)}%` : "—";
  const fmtTime = (iso) => {
    const t = Date.parse(iso || "");
    if (!Number.isFinite(t)) return "—";
    return new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(t));
  };

  function showToast(msg, ms = 2400) {
    const el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("is-show");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.remove("is-show"), ms);
  }

  /* ========================================================================
   * 1. 保险箱代理数据读取（自动区分正常版 vs 解锁完整版）
   * ======================================================================== */
  const isUnlocked = () => Boolean(window.wealthVault?.isUnlocked?.());

  function readVaultJson(key, fallback) {
    try {
      const raw = window.wealthVault ? window.wealthVault.getItem(key) : null;
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function writeVaultJson(key, obj) {
    try {
      window.wealthVault?.setItem(key, JSON.stringify(obj));
    } catch {}
  }

  function getFinancingState() {
    const d = readVaultJson(STORAGE_FINANCING, null);
    return {
      symbol: d?.symbol && Object.hasOwn(ETF_NAMES, d.symbol) ? d.symbol : "QQQ",
      positions: d?.positions && typeof d.positions === "object" ? d.positions : {},
      history: Array.isArray(d?.history) ? d.history : [],
    };
  }

  function getSemiProfile() {
    const saved = readVaultJson(STORAGE_SEMI, null);
    if (!isUnlocked() && !saved) return { ...DEMO_SEMI_PROFILE };
    return { ...DEMO_SEMI_PROFILE, ...(saved || {}) };
  }

  function getQqqmBook() {
    const store = readVaultJson(STORAGE_QQQM, null);
    const activeId = store?.activeBookId || "b_main";
    const bk = store?.books?.[activeId] || Object.values(store?.books || {})[0];
    if (bk) return { store, book: bk };
    const defAmount = isUnlocked() ? 20000 : 10000;
    const defBook = {
      id: "b_main",
      name: isUnlocked() ? "主账本 · 美元 QQQM" : "建仓试算 · 美元 QQQM",
      market: "qqqm_usd",
      etfCode: "QQQM",
      amount: defAmount,
      fills: [],
      updatedAt: Date.now(),
    };
    return {
      store: { version: 4, activeBookId: "b_main", bookOrder: ["b_main"], books: { b_main: defBook } },
      book: defBook,
    };
  }

  function getDecisionJournal() {
    const arr = readVaultJson(STORAGE_JOURNAL, []);
    return Array.isArray(arr) ? arr : [];
  }

  /* ========================================================================
   * 2. 核心计算模型（与桌面工作台口径 100% 一致）
   * ======================================================================== */
  function computeV32Decision(symbol) {
    const qqq = state.snapshot?.readings?.QQQ;
    const plan = qqq?.financing_plan;
    const weekly = qqq?.weekly?.at(-1);
    const close = qqq?.close;
    const fState = getFinancingState();
    const pos = fState.positions?.[symbol] || { status: "flat", cap: 0 };
    const entry = symbol === "QQQ" ? plan?.usd : plan?.etfs?.[symbol];
    const macro = plan?.macro || {};

    let actionTitle = "等待更新";
    let capText = "—";
    let tone = "plain";
    let reason = "等待最新公开周检数据。";

    if (plan && weekly) {
      if (!plan.keep) {
        capText = "0%";
        tone = "danger";
        if (pos.status === "held") {
          actionTitle = "卖券还款结清";
          reason = "V2 周检关闭，按纪律清偿全部融资本息，盈利份额并入底仓。";
        } else {
          actionTitle = "空仓观望";
          const volWhy = weekly.vol_ok === false ? `波动率 ${weekly.volatility.toFixed(1)}% 高于 30% 红线` : "趋势跌破持有线且未触发修复";
          reason = `${volWhy}，暂停融资等待波动收敛。`;
        }
      } else if (pos.status === "held") {
        capText = pos.cap ? `${Math.round(pos.cap * 100)}%` : "持有";
        tone = "ok";
        actionTitle = "维持现有融资";
        reason = "V2 满足持有条件，保持当前仓位不动（双灯仅影响新开）。";
      } else if (!plan.start) {
        capText = "0%";
        tone = "warn";
        actionTitle = "暂不开新仓";
        reason = "处于 200 日线 ±2% 缓冲带，仅允许已有融资继续持有。";
      } else if (macro.state !== "green" && macro.state !== "red") {
        capText = "待核";
        tone = "warn";
        actionTitle = "等待双灯确认";
        reason = "信用与金融双灯数据暂未确认，确认后再执行开仓。";
      } else if (entry?.status === "ready" && Number.isFinite(entry.cap)) {
        capText = `${Math.round(entry.cap * 100)}%`;
        tone = entry.cap > 0 ? "ok" : "warn";
        actionTitle = entry.cap > 0 ? (entry.kind === "repair" ? "修复档可新开" : "趋势档可新开") : "溢价护栏拦截";
        reason = entry.reason || "满足 V3.2 机械开仓条件。";
      } else {
        capText = "0%";
        tone = "warn";
        actionTitle = "暂缓新开";
        reason = entry?.reason || "等待标的开仓条件确认。";
      }
    }

    return { qqq, plan, weekly, close, pos, entry, macro, actionTitle, capText, tone, reason };
  }

  function computeSemiSummary() {
    const semi = state.snapshot?.semiconductor;
    const m = semi?.metrics || {};
    const sig = semi?.signal || {};
    const profile = getSemiProfile();
    const close = Number(m.close) || 0;
    const ma200 = Number(m.ma200) || 0;
    const ma20 = Number(m.ma20) || 0;
    const sell1 = ma200 > 0 ? ma200 * 1.05 : 0;
    const sell3 = ma200 > 0 ? ma200 * 1.40 : 0;
    const avgCost = Number(profile.smhAvgCost) > 0 ? Number(profile.smhAvgCost) : close;
    const totalEquity = Math.max(100, Number(profile.totalEquity) || 100000);
    const familyTotal = Math.max(totalEquity, Number(profile.familyTotalWealth) || totalEquity);
    const smhValue = Math.max(0, Number(profile.smhValue) || 0);
    const weightAcct = (smhValue / totalEquity) * 100;
    const weightFamily = (smhValue / familyTotal) * 100;
    const shares = close > 0 ? smhValue / close : 0;
    const costBasis = shares * avgCost;
    const pnl = smhValue - costBasis;
    const pnlPct = costBasis > 0 ? (pnl / costBasis) * 100 : 0;
    const toBreakevenPct = pnlPct < 0 && close > 0 ? ((avgCost / close) - 1) * 100 : 0;
    const checklist = semi?.triggers?.buy_checklist || [];
    const passedCount = checklist.filter((c) => c.passed).length;
    const eco = semi?.ecosystem_radar || {};
    const toneMap = { orange: "warn", red: "danger", blue: "ok", green: "ok" };

    return {
      semi, m, sig, profile, close, ma200, ma20, sell1, sell3, avgCost,
      totalEquity, familyTotal, smhValue, weightAcct, weightFamily,
      pnl, pnlPct, toBreakevenPct, checklist, passedCount, eco,
      tone: toneMap[sig.state] || "plain",
    };
  }

  function computeQqqmSummary() {
    const qm = state.snapshot?.qqqm_system || {};
    const core = qm.qqqm || {};
    const lock = qm.weekly_lock || {};
    const live = qm.live_preview || {};
    const price = Number(live.price) || Number(core.close) || 0;
    const isDefense = lock.locked_regime_code === "R";
    const tranches = isDefense ? [16, 14, 14, 14, 14, 14, 14] : [25, 25, 25, 25];
    const stepDays = isDefense ? 20 : 10;
    const { store, book } = getQqqmBook();
    const fills = Array.isArray(book.fills) ? book.fills : [];
    const spent = fills.reduce((acc, f) => acc + (Number(f.fillPrice) || 0) * (Number(f.shares) || 0), 0);
    const totalShares = fills.reduce((acc, f) => acc + (Number(f.shares) || 0), 0);
    const avgFill = totalShares > 0 ? spent / totalShares : 0;
    const budget = Math.max(0, Number(book.amount) || 0);
    const progressPct = budget > 0 ? Math.min(100, (spent / budget) * 100) : 0;

    return {
      qm, core, lock, live, price, isDefense, tranches, stepDays,
      regimeLabel: isDefense ? "防守 · 24周 7笔" : "顺风 · 6周 4笔",
      regimeTone: isDefense ? "warn" : "ok",
      regimeBrief: isDefense
        ? "跌破年线防守线，强制拉长至 24 周按月慢接（首笔 16%，此后每 20 交易日 14%）。"
        : "年线与双灯顺风，按 6 周分 4 笔双周等额建仓（每 10 交易日 25%）。",
      store, book, fills, spent, totalShares, avgFill, budget, progressPct,
    };
  }

  /* ========================================================================
   * 3. 渲染 Tab 1：今日决策（3 秒看结论 · 极简清爽）
   * ======================================================================== */
  function renderTodayTab() {
    const v32 = computeV32Decision(state.v32Symbol);
    const sm = computeSemiSummary();
    const qm = computeQqqmSummary();

    const valMarkets = state.snapshot?.forward_valuation?.markets || [];
    const ndxFwd = valMarkets.find((x) => x.symbol === "QQQ");
    const vixVal = state.snapshot?.vol_stress?.series?.vix?.value ?? state.snapshot?.qqqm_system?.factors?.vix;
    const analog120 = state.analogs?.assets?.NDX?.windows?.["120"]?.summary;

    const unlocked = isUnlocked();
    const baa = v32.macro?.series?.BAA10Y;
    const nfci = v32.macro?.series?.NFCI;
    const vol = v32.weekly?.volatility;
    const volPct = Number.isFinite(vol) ? Math.min(100, (vol / 50) * 100) : 0;
    const dev200 = v32.weekly?.deviation;

    // 仅解锁完整版展示的「个人持仓黑卡」
    let ownerCardHtml = "";
    if (unlocked) {
      const remSec = window.wealthVault?.getRemainingLockSeconds?.() || 0;
      const remTxt = `${Math.floor(remSec / 60)}:${String(remSec % 60).padStart(2, "0")}`;
      const progressToCost = sm.avgCost > 0 ? Math.max(4, Math.min(100, (sm.close / sm.avgCost) * 100)) : 100;
      const acctAText = v32.pos.status === "held" ? `已融资 ${v32.pos.cap ? Math.round(v32.pos.cap * 100) + "%" : ""}` : "未融资";
      ownerCardHtml = `
        <section class="owner-vault-card" aria-label="我的完整持仓总览">
          <div class="owner-vault-head">
            <span class="owner-vault-title">🔓 我的完整账户 · 个人持仓总览</span>
            <button type="button" class="owner-lock-mini" id="today-lock-btn">锁定 (${remTxt})</button>
          </div>
          <div class="owner-kpis">
            <div class="owner-kpi">
              <small>全家庭 SMH 占比</small>
              <strong class="num">${sm.weightFamily.toFixed(1)}%</strong>
              <span class="num">总资产 $${fmt0(sm.familyTotal)}</span>
            </div>
            <div class="owner-kpi">
              <small>美元账户 SMH</small>
              <strong class="num">${sm.weightAcct.toFixed(1)}%</strong>
              <span class="num">$${fmt0(sm.smhValue)} / $${fmt0(sm.totalEquity)}</span>
            </div>
            <div class="owner-kpi">
              <small>SMH 账面浮盈亏</small>
              <strong class="num" style="color:${sm.pnlPct < 0 ? "#fca5a5" : "#5eead4"}">${fmtPct(sm.pnlPct, true, 1)}</strong>
              <span class="num">成本 $${Math.round(sm.avgCost)}</span>
            </div>
          </div>
          <div class="owner-progress">
            <div class="owner-progress-row num">
              <span>现价 $${fmt2(sm.close)} → 卖点1 $${Math.round(sm.sell1)}</span>
              <span>${sm.toBreakevenPct > 0 ? `距回本 +${sm.toBreakevenPct.toFixed(1)}%` : "已站上成本线"}</span>
            </div>
            <div class="owner-bar"><i style="width:${progressToCost.toFixed(1)}%"></i></div>
          </div>
          <div class="owner-quick-row">
            <span>账户 A：${acctAText} · QQQM 预算 $${fmt0(qm.budget)}</span>
            <button type="button" class="owner-quick-link" id="today-edit-semi">调整持仓 ›</button>
          </div>
        </section>
      `;
    }

    // SMH 极简水平价位轨定位
    const railPts = [sm.ma20, sm.close, sm.ma200, sm.sell1, unlocked ? sm.avgCost : null].filter((x) => Number.isFinite(x) && x > 0);
    const rLo = railPts.length ? Math.min(...railPts) * 0.94 : 300;
    const rHi = railPts.length ? Math.max(...railPts) * 1.04 : 650;
    const rPos = (v) => `${Math.max(3, Math.min(97, ((v - rLo) / Math.max(1, rHi - rLo)) * 100)).toFixed(1)}%`;

    return `
      <div class="stack">
        ${ownerCardHtml}

        <!-- 核心英雄卡：账户 A · 纳指 V3.2 本周决策 -->
        <section class="card hero-decision" data-tone="${v32.tone}">
          <div class="card-head">
            <span class="eyebrow">账户 A · 纳指 V3.2 融资周检</span>
            <span class="pill ${v32.tone}">${esc(v32.actionTitle)}</span>
          </div>
          <div class="hero-main">
            <span class="hero-value num">${esc(v32.capText)}</span>
            <span class="hero-action-tag num">基准 ${esc(v32.weekly?.date || "—")} · QQQ $${fmt2(v32.close?.price)}</span>
          </div>
          <p class="hero-reason">${esc(v32.reason)}</p>

          <div class="metric-grid-2">
            <div class="metric-tile">
              <div class="metric-tile-top">
                <span>20日波动率</span>
                <span style="color:${v32.weekly?.vol_ok ? "var(--ok)" : "var(--danger)"};font-weight:700">${v32.weekly?.vol_ok ? "通过" : "超红线"}</span>
              </div>
              <strong class="num">${Number.isFinite(vol) ? vol.toFixed(1) + "%" : "—"}</strong>
              <div class="mini-progress"><i class="${v32.weekly?.vol_ok ? "" : "is-bad"}" style="width:${volPct.toFixed(0)}%"></i></div>
              <small>须低于 30.0%</small>
            </div>
            <div class="metric-tile">
              <div class="metric-tile-top">
                <span>距 200 日线</span>
                <span style="color:${v32.weekly?.trend_start ? "var(--ok)" : v32.weekly?.trend_keep ? "var(--warn)" : "var(--danger)"};font-weight:700">${v32.weekly?.trend_start ? "趋势强" : v32.weekly?.trend_keep ? "缓冲区" : "偏弱"}</span>
              </div>
              <strong class="num">${fmtPct(dev200, true, 2)}</strong>
              <small>MA200 $${fmt2(v32.weekly?.ma200)} · 新开+2%</small>
            </div>
            <div class="metric-tile">
              <div class="metric-tile-top">
                <span>信用利差 BAA</span>
                <span style="color:${baa?.state === "green" ? "var(--ok)" : "var(--danger)"};font-weight:700">${baa?.state === "green" ? "● 绿灯" : baa?.state === "red" ? "● 红灯" : "待核"}</span>
              </div>
              <strong class="num">${Number.isFinite(baa?.value) ? baa.value.toFixed(2) + "%" : "—"}</strong>
              <small>20日变化 ${Number.isFinite(baa?.change) ? (baa.change > 0 ? "+" : "") + baa.change.toFixed(2) + "pp" : "—"}</small>
            </div>
            <div class="metric-tile">
              <div class="metric-tile-top">
                <span>金融条件 NFCI</span>
                <span style="color:${nfci?.state === "green" ? "var(--ok)" : "var(--danger)"};font-weight:700">${nfci?.state === "green" ? "● 绿灯" : nfci?.state === "red" ? "● 红灯" : "待核"}</span>
              </div>
              <strong class="num">${Number.isFinite(nfci?.value) ? nfci.value.toFixed(2) : "—"}</strong>
              <small>8周变化 ${Number.isFinite(nfci?.change) ? (nfci.change > 0 ? "+" : "") + nfci.change.toFixed(3) : "—"}</small>
            </div>
          </div>

          <div class="card-foot-links">
            <button type="button" class="text-btn" data-jump-tab="market" data-jump-sub="trend">看走势与横屏图 ›</button>
            <button type="button" class="text-btn" data-jump-tab="strategy" data-jump-sub="v32">切标的 / 记状态 ›</button>
          </div>
        </section>

        <!-- 账户 B1：半导体信号灯 SMH -->
        <section class="card card-compact signal-card" data-jump-tab="strategy" data-jump-sub="semi">
          <div class="card-head">
            <span class="eyebrow">账户 B · 半导体信号灯 (SMH)</span>
            <span class="pill ${sm.tone}">${esc(sm.sig.badge || "待更新")}</span>
          </div>
          <div class="signal-price-row">
            <span class="signal-price num">$${fmt2(sm.close)}</span>
            <span class="pill plain num">买点 ${sm.passedCount}/${sm.checklist.length || 5} · 波动 ${sm.m.vol20 ? sm.m.vol20.toFixed(0) + "%" : "—"}</span>
          </div>
          <p class="signal-summary">${esc(sm.sig.headline || "等待最新 SMH 信号")}</p>
          <div class="price-rail-wrap">
            <div class="price-rail-bar">
              ${sm.ma20 > 0 ? `<span class="rail-dot" style="left:${rPos(sm.ma20)}" title="MA20"></span>` : ""}
              ${sm.close > 0 ? `<span class="rail-dot is-now" style="left:${rPos(sm.close)}" title="现价"></span>` : ""}
              ${sm.sell1 > 0 ? `<span class="rail-dot" style="left:${rPos(sm.sell1)};background:var(--danger)" title="卖点1"></span>` : ""}
              ${unlocked && sm.avgCost > 0 ? `<span class="rail-dot is-cost" style="left:${rPos(sm.avgCost)}" title="成本"></span>` : ""}
            </div>
            <div class="rail-labels num">
              <span>MA20 <b>$${Math.round(sm.ma20)}</b></span>
              <span>现价 <b style="color:var(--brand)">$${Math.round(sm.close)}</b></span>
              <span>卖点1 <b style="color:var(--danger)">$${Math.round(sm.sell1)}</b></span>
              ${unlocked && sm.avgCost > 0 ? `<span>成本 <b style="color:var(--gold)">$${Math.round(sm.avgCost)}</b></span>` : `<span>MA200 <b>$${Math.round(sm.ma200)}</b></span>`}
            </div>
          </div>
        </section>

        <!-- 账户 B2：QQQM 纯时间建仓 -->
        <section class="card card-compact signal-card" data-jump-tab="strategy" data-jump-sub="qqqm">
          <div class="card-head">
            <span class="eyebrow">账户 B · QQQM 现金建仓</span>
            <span class="pill ${qm.regimeTone}">${esc(qm.regimeLabel)}</span>
          </div>
          <div class="signal-price-row">
            <span class="signal-price num">$${fmt2(qm.price)}</span>
            <span class="pill plain num">距年线 ${fmtPct(qm.core.dev200_pct, true, 1)} · 已打卡 ${qm.fills.length} 笔</span>
          </div>
          <p class="signal-summary">${esc(qm.regimeBrief)}</p>
        </section>

        <!-- 3 项市场核心体温胶囊（点击直达行情页） -->
        <div class="pulse-strip-3">
          <button type="button" class="pulse-mini" data-jump-tab="market" data-jump-sub="trend">
            <small>纳指前瞻 PE</small>
            <strong class="num">${ndxFwd?.pe ? ndxFwd.pe.toFixed(1) + "x" : "—"}</strong>
            <span>5年 ${ndxFwd?.rank5y != null ? ndxFwd.rank5y.toFixed(0) + "%分位" : "—"}</span>
          </button>
          <button type="button" class="pulse-mini" data-jump-tab="market" data-jump-sub="trend">
            <small>恐慌指数 VIX</small>
            <strong class="num">${Number.isFinite(vixVal) ? vixVal.toFixed(1) : "—"}</strong>
            <span>${vixVal >= 28 ? "偏高警戒" : vixVal >= 20 ? "轻度抬升" : "平稳区"}</span>
          </button>
          <button type="button" class="pulse-mini" data-jump-tab="market" data-jump-sub="analogs">
            <small>历史相似 +120d</small>
            <strong class="num">${analog120?.median_120 != null ? fmtPct(analog120.median_120, true, 0) : "—"}</strong>
            <span>胜率 ${analog120?.win_rate_120 ?? "—"}% ›</span>
          </button>
        </div>
      </div>
    `;
  }

  /* ========================================================================
   * 4. 渲染 Tab 2：行情与图表（全配「⛶ 横屏全屏看图」）
   * ======================================================================== */
  function getTrendSlice(symbol, rangeKey) {
    if (symbol === "SMH") {
      const daily = state.snapshot?.semiconductor?.history_daily || [];
      const count = rangeKey === "3m" ? 65 : rangeKey === "1y" ? 260 : daily.length;
      return daily.slice(-count);
    }
    const mkt = state.snapshot?.readings?.[symbol];
    if (!mkt) return [];
    const useWeekly = rangeKey === "3y" || rangeKey === "all";
    const src = useWeekly ? (mkt.weekly || []) : (mkt.history || []);
    if (rangeKey === "3m") return src.slice(-65);
    if (rangeKey === "1y") return src.slice(-252);
    if (rangeKey === "3y") return src.slice(-156);
    return src;
  }

  function getBacktestSlice(rangeKey) {
    const ext = state.snapshot?.readings?.QQQ?.margin?.extended_replay
      || state.snapshot?.readings?.QQQ?.margin?.full_replay;
    const series = ext?.series || [];
    if (rangeKey === "1y") return series.slice(-252);
    if (rangeKey === "3y") return series.slice(-756);
    if (rangeKey === "10y") return series.slice(-2520);
    return series;
  }

  function renderMarketTab() {
    const sub = state.marketSub;
    let bodyHtml = "";

    if (sub === "trend") {
      const valList = state.snapshot?.valuation?.markets || [];
      const fwdList = state.snapshot?.forward_valuation?.markets || [];
      const etfs = state.snapshot?.etfs?.funds || {};
      const prems = state.snapshot?.premiums?.funds || {};
      const unlocked = isUnlocked();

      bodyHtml = `
        <section class="card">
          <div class="chart-card-head">
            <h2 class="chart-card-title">${state.trendSymbol === "SMH" ? "SMH 半导体价格通道" : state.trendSymbol === "^GSPC" ? "标普 500 走势与均线" : "纳指 100 (QQQ) 走势与开关"}</h2>
            <button type="button" class="landscape-btn" id="btn-fs-trend">⛶ 横屏全屏</button>
          </div>
          <div class="chip-row" style="margin-bottom:8px;">
            ${[["QQQ", "纳指 QQQ"], ["^GSPC", "标普 500"], ["SMH", "半导体 SMH"]].map(([k, lbl]) =>
              `<button type="button" class="chip-btn ${state.trendSymbol === k ? "is-active" : ""}" data-trend-sym="${k}">${lbl}</button>`
            ).join("")}
            <span style="flex:1"></span>
            ${[["3m", "3月"], ["1y", "1年"], ["3y", "3年"], ["all", "全量"]].map(([k, lbl]) =>
              `<button type="button" class="chip-btn ${state.trendRange === k ? "is-active" : ""}" data-trend-rng="${k}">${lbl}</button>`
            ).join("")}
          </div>
          <div class="chart-hud" id="trend-hud">单指按住曲线滑动查看每日精准读数</div>
          <div class="chart-stage" id="trend-stage"></div>
          <div class="chart-legend">
            <span><i style="background:#0d9488"></i>收盘价</span>
            <span><i style="background:#d97706"></i>200日线</span>
            <span><i style="background:#6366f1"></i>20日线</span>
            ${state.trendSymbol === "SMH"
              ? `<span><i style="background:#dc2626"></i>卖点1</span>${unlocked ? `<span><i style="background:#eab308"></i>你的成本</span>` : ""}`
              : `<span><i style="background:#0d9488"></i>底部色带：绿开/黄持/红关</span>`}
          </div>
        </section>

        <!-- 估值温度计 -->
        <section class="card card-compact">
          <div class="card-head">
            <span class="eyebrow">估值分位温度计（TTM & 前瞻 12M）</span>
            <span class="pill plain">${esc(state.snapshot?.forward_valuation?.as_of || "")}</span>
          </div>
          <div class="stack" style="gap:10px;">
            ${[["QQQ", "纳指 100"], ["^GSPC", "标普 500"]].map(([sym, name]) => {
              const ttm = valList.find((x) => x.symbol === sym);
              const fwd = fwdList.find((x) => x.symbol === sym);
              const pTtm = Number.isFinite(ttm?.percentile) ? ttm.percentile : 50;
              const pFwd = Number.isFinite(fwd?.rank5y) ? fwd.rank5y : 50;
              return `
                <div class="metric-tile">
                  <div class="metric-tile-top">
                    <strong style="margin:0;font-size:13.5px;">${name}</strong>
                    <span class="num">TTM <b>${ttm?.trailing_pe ? ttm.trailing_pe.toFixed(1) + "x" : "—"}</b> · 前瞻 <b>${fwd?.pe ? fwd.pe.toFixed(1) + "x" : "—"}</b></span>
                  </div>
                  <div class="metric-grid-2" style="margin-top:8px;">
                    <div>
                      <small style="margin:0;">近10年 TTM 分位 <b class="num" style="color:var(--ink)">${ttm?.percentile != null ? ttm.percentile.toFixed(0) + "%" : "—"}</b></small>
                      <div class="mini-progress"><i class="${pTtm > 75 ? "is-bad" : pTtm > 50 ? "is-warn" : ""}" style="width:${Math.max(4, Math.min(100, pTtm))}%"></i></div>
                    </div>
                    <div>
                      <small style="margin:0;">近5年前瞻分位 <b class="num" style="color:var(--ink)">${fwd?.rank5y != null ? fwd.rank5y.toFixed(0) + "%" : "—"}</b></small>
                      <div class="mini-progress"><i class="${pFwd > 75 ? "is-bad" : pFwd > 50 ? "is-warn" : ""}" style="width:${Math.max(4, Math.min(100, pFwd))}%"></i></div>
                    </div>
                  </div>
                </div>
              `;
            }).join("")}
          </div>
        </section>

        <!-- 场内 4 只纳指 ETF 溢价卡片 -->
        <section class="card card-compact">
          <div class="card-head">
            <span class="eyebrow">场内纳指 QDII 行情与溢价</span>
            <span class="pill plain">60日中位对照</span>
          </div>
          <div class="etf-grid">
            ${["513100", "159941", "159696", "513390"].map((code) => {
              const f = etfs[code] || {};
              const pr = prems[code] || {};
              const premVal = Number.isFinite(pr.previous) ? pr.previous * 100 : null;
              const medVal = Number.isFinite(pr.median) ? pr.median * 100 : null;
              const gap = premVal !== null && medVal !== null ? premVal - medVal : null;
              const hot = gap !== null && gap > 3;
              return `
                <div class="etf-tile">
                  <div class="etf-tile-head">
                    <strong>${ETF_NAMES[code].split(" ")[1]} <span style="color:var(--muted);font-weight:500">${code}</span></strong>
                    ${premVal !== null ? `<span class="pill ${hot ? "danger" : "ok"}" style="padding:2px 7px;font-size:10.5px;">溢 ${premVal.toFixed(1)}%</span>` : ""}
                  </div>
                  <div class="etf-tile-px num">¥${Number.isFinite(f.price) ? f.price.toFixed(3) : "—"}</div>
                  <small class="num">净值 ${Number.isFinite(f.nav) ? f.nav.toFixed(4) : "—"} ${medVal !== null ? `· 中位 ${medVal.toFixed(1)}%` : ""}</small>
                </div>
              `;
            }).join("")}
          </div>
        </section>
      `;
    } else if (sub === "backtest") {
      const ext = state.snapshot?.readings?.QQQ?.margin?.extended_replay;
      const sum = ext?.summary || {};
      const v2 = sum.v2 || {};
      const base = sum.base || {};
      const horizons = state.snapshot?.readings?.QQQ?.margin?.horizons || {};

      bodyHtml = `
        <section class="card">
          <div class="chart-card-head">
            <h2 class="chart-card-title">V3.2 动态融资 vs 100% 纯底仓</h2>
            <button type="button" class="landscape-btn" id="btn-fs-bt">⛶ 横屏全屏</button>
          </div>
          <div class="chip-row" style="margin-bottom:8px;">
            ${[["1y", "近1年"], ["3y", "近3年"], ["10y", "近10年"], ["all", "40年全样本"]].map(([k, lbl]) =>
              `<button type="button" class="chip-btn ${state.backtestRange === k ? "is-active" : ""}" data-bt-rng="${k}">${lbl}</button>`
            ).join("")}
          </div>
          <div class="chart-hud" id="bt-hud">单指按住曲线滑动查看任意历史日净值</div>
          <div class="chart-stage" id="bt-stage"></div>
          <div class="chart-legend">
            <span><i style="background:#0d9488"></i>V3.2 融资账户（含息费）</span>
            <span><i style="background:#94a3b8"></i>100% 纯底仓</span>
            <span><i style="background:rgba(13,148,136,0.3)"></i>底纹：融资开启时段</span>
          </div>
        </section>

        <section class="card card-compact">
          <div class="card-head">
            <span class="eyebrow">40 年全样本实证战绩（1986–2026）</span>
            <span class="pill ok">年息 2.8%</span>
          </div>
          <div class="metric-grid-2" style="margin-top:0;">
            <div class="metric-tile">
              <div class="metric-tile-top"><span>V3.2 年化收益</span></div>
              <strong class="num" style="color:var(--ok)">${v2.cagr ? v2.cagr.toFixed(2) + "%" : "—"}</strong>
              <small class="num">纯底仓 ${base.cagr ? base.cagr.toFixed(2) + "%" : "—"}（超额 +${sum.excess_cagr?.toFixed(2) ?? "—"}%）</small>
            </div>
            <div class="metric-tile">
              <div class="metric-tile-top"><span>最低盘中担保</span></div>
              <strong class="num">${v2.min_collateral ? v2.min_collateral.toFixed(1) + "%" : "—"}</strong>
              <small class="num">0 次强平 · 共 ${v2.opens ?? "—"} 轮融资</small>
            </div>
            <div class="metric-tile">
              <div class="metric-tile-top"><span>近 10 年年化</span></div>
              <strong class="num">${horizons["10y"]?.v2?.cagr ? horizons["10y"].v2.cagr.toFixed(1) + "%" : "—"}</strong>
              <small class="num">纯底仓 ${horizons["10y"]?.base?.cagr ? horizons["10y"].base.cagr.toFixed(1) + "%" : "—"}</small>
            </div>
            <div class="metric-tile">
              <div class="metric-tile-top"><span>近 3 年年化</span></div>
              <strong class="num">${horizons["3y"]?.v2?.cagr ? horizons["3y"].v2.cagr.toFixed(1) + "%" : "—"}</strong>
              <small class="num">纯底仓 ${horizons["3y"]?.base?.cagr ? horizons["3y"].base.cagr.toFixed(1) + "%" : "—"}</small>
            </div>
          </div>
        </section>
      `;
    } else {
      const assetObj = state.analogs?.assets?.[state.analogAsset] || state.analogs?.assets?.NDX;
      const winObj = assetObj?.windows?.[state.analogWindow] || assetObj?.windows?.["120"];
      const sum = winObj?.summary || {};
      const topAnalogs = (winObj?.analogs || []).slice(0, 3);
      if (state.analogIdx >= topAnalogs.length) state.analogIdx = 0;

      bodyHtml = `
        <section class="card">
          <div class="chart-card-head">
            <h2 class="chart-card-title">历史韵律相似拟合（${state.analogAsset === "SMH" ? "半导体 32年" : "纳指 41年"}）</h2>
            <button type="button" class="landscape-btn" id="btn-fs-analogs">⛶ 横屏全屏</button>
          </div>
          <div class="chip-row" style="margin-bottom:8px;">
            ${[["NDX", "纳指 100"], ["SMH", "半导体 SMH"]].map(([k, lbl]) =>
              `<button type="button" class="chip-btn ${state.analogAsset === k ? "is-active" : ""}" data-an-asset="${k}">${lbl}</button>`
            ).join("")}
            <span style="flex:1"></span>
            ${[["60", "60日短线"], ["120", "120日主窗"], ["250", "250日大周期"]].map(([k, lbl]) =>
              `<button type="button" class="chip-btn ${state.analogWindow === k ? "is-active" : ""}" data-an-win="${k}">${lbl}</button>`
            ).join("")}
          </div>
          <div class="chart-hud" id="an-hud">当前走势与历史最相似阶段叠加推演</div>
          <div class="chart-stage" id="an-stage"></div>
          <div class="chart-legend">
            <span><i style="background:#0d9488"></i>当前走势</span>
            <span><i style="background:#6366f1"></i>所选历史相似期</span>
            <span><i style="background:rgba(13,148,136,0.35)"></i>未来 P25–P75 区间</span>
          </div>
        </section>

        <div class="pulse-strip-3">
          <div class="pulse-mini" style="cursor:default;">
            <small>未来 +60日中位</small>
            <strong class="num" style="color:var(--ok)">${fmtPct(sum.median_60, true, 1)}</strong>
            <span>胜率 ${sum.win_rate_60 ?? "—"}%</span>
          </div>
          <div class="pulse-mini" style="cursor:default;">
            <small>未来 +120日中位</small>
            <strong class="num" style="color:var(--ok)">${fmtPct(sum.median_120, true, 1)}</strong>
            <span>胜率 ${sum.win_rate_120 ?? "—"}%</span>
          </div>
          <div class="pulse-mini" style="cursor:default;">
            <small>中位最大续跌</small>
            <strong class="num" style="color:var(--warn)">${fmtPct(sum.median_further_dd, true, 1)}</strong>
            <span>最差 ${fmtPct(sum.worst_further_dd, true, 1)}</span>
          </div>
        </div>

        <div class="section-label"><span>最像的历史 Top 3（点击切换叠加对比）</span></div>
        <div class="stack" style="gap:8px;">
          ${topAnalogs.map((a, idx) => `
            <button type="button" class="link-card" data-an-pick="${idx}" style="text-align:left;cursor:pointer;border-color:${idx === state.analogIdx ? "var(--brand)" : "var(--line)"};background:${idx === state.analogIdx ? "var(--brand-soft)" : "var(--surface)"}">
              <div>
                <strong>#${a.rank} · ${esc(a.short_label || a.title)}</strong>
                <span>${esc(a.start_date)} ~ ${esc(a.end_date)}</span>
              </div>
              <span class="pill ${idx === state.analogIdx ? "ok" : "plain"}">${idx === state.analogIdx ? "对比中" : "查看"}</span>
            </button>
          `).join("")}
        </div>
      `;
    }

    return `
      <div>
        <div class="seg-bar" role="tablist">
          <button type="button" class="seg-btn ${sub === "trend" ? "is-active" : ""}" data-mkt-sub="trend">走势与均线</button>
          <button type="button" class="seg-btn ${sub === "backtest" ? "is-active" : ""}" data-mkt-sub="backtest">40年回测</button>
          <button type="button" class="seg-btn ${sub === "analogs" ? "is-active" : ""}" data-mkt-sub="analogs">历史拟合</button>
        </div>
        <div class="stack">${bodyHtml}</div>
      </div>
    `;
  }

  function mountMarketCharts() {
    const ch = window.wealthMobileCharts;
    if (!ch || state.tab !== "market") return;

    if (state.marketSub === "trend") {
      const stage = $("trend-stage");
      const hud = $("trend-hud");
      const rows = getTrendSlice(state.trendSymbol, state.trendRange);
      if (state.trendSymbol === "SMH") {
        const sm = computeSemiSummary();
        ch.renderSmhChart(stage, hud, rows, {
          sell1: sm.sell1,
          avgCost: sm.avgCost,
          showCost: isUnlocked() && sm.avgCost > 0,
        });
      } else {
        ch.renderTrendChart(stage, hud, rows, { symbol: state.trendSymbol });
      }
    } else if (state.marketSub === "backtest") {
      ch.renderBacktestChart($("bt-stage"), $("bt-hud"), getBacktestSlice(state.backtestRange));
    } else if (state.marketSub === "analogs") {
      const winObj = state.analogs?.assets?.[state.analogAsset]?.windows?.[state.analogWindow];
      ch.renderAnalogsChart($("an-stage"), $("an-hud"), winObj, state.analogIdx);
    }
  }

  /* ========================================================================
   * 5. 渲染 Tab 3：策略实操（两融 V3.2 / 半导体 SMH / QQQM 建仓打卡）
   * ======================================================================== */
  function renderStrategyTab() {
    const sub = state.strategySub;
    let bodyHtml = "";

    if (sub === "v32") {
      const v32 = computeV32Decision(state.v32Symbol);
      const fState = getFinancingState();
      const prem = v32.entry?.premium;

      bodyHtml = `
        <section class="card">
          <div class="card-head">
            <span class="eyebrow">选择周检标的</span>
            <span class="pill ${v32.tone}">${esc(v32.actionTitle)} · ${esc(v32.capText)}</span>
          </div>
          <div class="chip-row" style="margin-bottom:12px;">
            ${Object.entries(ETF_NAMES).map(([code, name]) =>
              `<button type="button" class="chip-btn ${state.v32Symbol === code ? "is-active" : ""}" data-v32-sym="${code}">${name}</button>`
            ).join("")}
          </div>
          <p class="hero-reason">${esc(v32.reason)}</p>
          ${state.v32Symbol !== "QQQ" && prem ? `
            <div class="meta-box" style="margin-top:10px;margin-bottom:0;">
              <div class="meta-row"><span>前收盘估算溢价</span><strong class="num">${Number.isFinite(prem.previous) ? (prem.previous * 100).toFixed(2) + "%" : "待确认"}</strong></div>
              <div class="meta-row"><span>近 60 日溢价中位数</span><strong class="num">${Number.isFinite(prem.median) ? (prem.median * 100).toFixed(2) + "%" : "—"}</strong></div>
              <div class="meta-row"><span>下一执行窗口</span><strong>${esc(prem.execution_date || "下一开盘")} 09:30</strong></div>
            </div>
          ` : ""}
        </section>

        <section class="card card-compact">
          <div class="card-head">
            <span class="eyebrow">我的实际融资状态（${esc(ETF_NAMES[state.v32Symbol])}）</span>
            <span class="pill ${isUnlocked() ? "ok" : "plain"}">${isUnlocked() ? "已解锁 · 自动加密保存" : "示例试算"}</span>
          </div>
          <div class="grid-2" style="margin-bottom:10px;">
            <button type="button" class="${v32.pos.status !== "held" ? "btn-primary" : "btn-secondary"}" data-v32-set="flat" style="height:42px;">未融资 (0%)</button>
            <button type="button" class="${v32.pos.status === "held" ? "btn-primary" : "btn-secondary"}" data-v32-set="held" style="height:42px;">已开融资</button>
          </div>
          ${fState.history.length ? `
            <div class="section-label" style="margin-top:10px;"><span>近期操作记录</span></div>
            <div class="check-list">
              ${fState.history.slice(0, 6).map((h) => `
                <div class="check-row">
                  <strong>${esc(ETF_NAMES[h.symbol] || h.symbol)} · ${h.action === "held" || h.action === "open" ? "已融资" : "未融资/结清"}</strong>
                  <span class="check-row-val num">${esc(h.date)}</span>
                </div>
              `).join("")}
            </div>
          ` : `<p style="margin:4px 0 0;font-size:12px;color:var(--muted);">点击上方按钮即可记录该标的当前是否已开融资。</p>`}
        </section>
      `;
    } else if (sub === "semi") {
      const sm = computeSemiSummary();
      const unlocked = isUnlocked();
      const ecoScore = Number(sm.eco?.score);

      bodyHtml = `
        <section class="card">
          <div class="card-head">
            <span class="eyebrow">SMH 价格通道与买卖决策</span>
            <button type="button" class="landscape-btn" id="btn-fs-smh-direct">⛶ 横屏看通道图</button>
          </div>
          <div class="signal-price-row">
            <span class="signal-price num">$${fmt2(sm.close)}</span>
            <span class="pill ${sm.tone}">${esc(sm.sig.badge || "待更新")}</span>
          </div>
          <p class="hero-reason">${esc(sm.sig.action_summary || sm.sig.headline || "")}</p>

          <div class="metric-grid-2">
            <div class="metric-tile">
              <div class="metric-tile-top"><span>卖点 1（MA200+5%）</span></div>
              <strong class="num" style="color:var(--danger)">$${fmt2(sm.sell1)}</strong>
              <small class="num">距现价 ${sm.close > 0 ? fmtPct(((sm.sell1 / sm.close) - 1) * 100, true, 1) : "—"}</small>
            </div>
            <div class="metric-tile">
              <div class="metric-tile-top"><span>26年周期环境分</span></div>
              <strong class="num" style="color:${ecoScore >= 60 ? "var(--danger)" : "var(--ok)"}">${Number.isFinite(ecoScore) ? ecoScore.toFixed(1) : "—"} / 100</strong>
              <small>${esc(sm.eco?.state === "green" ? "健康绿区（红线 ≥60）" : sm.eco?.label || "观察中")}</small>
            </div>
          </div>
        </section>

        <!-- 5 项右侧买点门槛清单 -->
        <section class="card card-compact">
          <div class="card-head">
            <span class="eyebrow">右侧买点 5 项门槛（通过 ${sm.passedCount}/5）</span>
            <span class="pill ${sm.passedCount === 5 ? "ok" : "warn"}">${sm.passedCount === 5 ? "可复核补仓" : "等待条件齐备"}</span>
          </div>
          <div class="check-list">
            ${sm.checklist.map((c) => `
              <div class="check-row">
                <div class="check-row-left">
                  <span class="check-mark ${c.passed ? "pass" : "fail"}">${c.passed ? "✓" : "✕"}</span>
                  <div>
                    <strong>${esc(c.name)}</strong>
                    <small>目标：${esc(c.target)}</small>
                  </div>
                </div>
                <span class="check-row-val num">${esc(c.current)}</span>
              </div>
            `).join("")}
          </div>
        </section>

        <!-- 持仓与税务测算卡（透明版用标准 $100k 演示；解锁后直接展示你的完整真实持仓） -->
        <section class="card card-compact">
          <div class="card-head">
            <span class="eyebrow">${unlocked ? "我的 SMH 真实持仓与税务" : "仓位与税务参考测算（示例）"}</span>
            <button type="button" class="text-btn" id="btn-open-semi-form">${unlocked ? "修改持仓 ›" : "自定义试算 ›"}</button>
          </div>
          <div class="metric-grid-2" style="margin-top:0;">
            <div class="metric-tile">
              <div class="metric-tile-top"><span>全家庭资产占比</span></div>
              <strong class="num">${sm.weightFamily.toFixed(2)}%</strong>
              <small class="num">总资产 $${fmt0(sm.familyTotal)}</small>
            </div>
            <div class="metric-tile">
              <div class="metric-tile-top"><span>美元账户占比</span></div>
              <strong class="num">${sm.weightAcct.toFixed(2)}%</strong>
              <small class="num">$${fmt0(sm.smhValue)} / $${fmt0(sm.totalEquity)}</small>
            </div>
            <div class="metric-tile">
              <div class="metric-tile-top"><span>${unlocked ? "持仓均价与浮盈" : "演示参考线"}</span></div>
              <strong class="num" style="color:${sm.pnlPct < 0 ? "var(--danger)" : "var(--ok)"}">${fmtPct(sm.pnlPct, true, 1)}</strong>
              <small class="num">${unlocked ? `成本 $${Math.round(sm.avgCost)}${sm.toBreakevenPct > 0 ? ` · 回本 +${sm.toBreakevenPct.toFixed(1)}%` : ""}` : `参考价 $${Math.round(sm.avgCost)}`}</small>
            </div>
            <div class="metric-tile">
              <div class="metric-tile-top"><span>税务保护策略</span></div>
              <strong style="font-size:15px;">${sm.profile.taxRegime === "hk_cn_20" ? (sm.pnlPct < 0 && !(sm.profile.ytdRealizedGain > 0) ? "保留成本垫" : "20%年度互抵") : "免税/标准"}</strong>
              <small>${sm.profile.taxRegime === "hk_cn_20" ? "年内无盈利禁盲割" : "按配置口径计算"}</small>
            </div>
          </div>
        </section>
      `;
    } else {
      const qm = computeQqqmSummary();
      const unlocked = isUnlocked();
      const book = qm.book;

      bodyHtml = `
        <section class="card">
          <div class="card-head">
            <span class="eyebrow">QQQM 纯时间双态建仓</span>
            <span class="pill ${qm.regimeTone}">${esc(qm.regimeLabel)}</span>
          </div>
          <div class="signal-price-row">
            <span class="signal-price num">$${fmt2(qm.price)}</span>
            <span class="pill plain num">距 MA200 ${fmtPct(qm.core.dev200_pct, true, 1)}</span>
          </div>
          <p class="hero-reason">${esc(qm.regimeBrief)}</p>

          <div class="field" style="margin-top:12px;margin-bottom:4px;">
            <label for="qqqm-budget-inp">本轮计划建仓总预算（美元 $）${unlocked ? " · 自动加密保存" : " · 试算"}</label>
            <div style="display:flex;gap:8px;">
              <input id="qqqm-budget-inp" type="number" class="input num" min="1000" step="1000" value="${Math.round(qm.budget)}">
              <button type="button" class="btn-secondary" id="qqqm-budget-save" style="width:88px;height:44px;flex-shrink:0;">更新</button>
            </div>
          </div>
          <div class="owner-progress-row num" style="color:var(--muted);margin-top:10px;">
            <span>已投入 $${fmt0(qm.spent)} / $${fmt0(qm.budget)}</span>
            <span>${qm.totalShares > 0 ? `均价 $${fmt2(qm.avgFill)}` : `${qm.progressPct.toFixed(0)}%`}</span>
          </div>
          <div class="mini-progress" style="height:6px;"><i style="width:${qm.progressPct.toFixed(1)}%"></i></div>
        </section>

        <section class="card card-compact">
          <div class="card-head">
            <span class="eyebrow">分批买点排期与打卡（共 ${qm.tranches.length} 笔）</span>
            <span class="pill plain">每 ${qm.stepDays} 交易日</span>
          </div>
          <div class="check-list">
            ${qm.tranches.map((pctWeight, idx) => {
              const targetAmt = (qm.budget * pctWeight) / 100;
              const estShares = qm.price > 0 ? Math.floor(targetAmt / qm.price) : 0;
              const fill = qm.fills[idx];
              const done = Boolean(fill);
              return `
                <div class="tranche-row ${done ? "is-done" : ""}">
                  <div>
                    <strong>第 ${idx + 1} 笔 · ${pctWeight}% <span class="num" style="color:var(--brand)">($${fmt0(targetAmt)})</span></strong>
                    <small class="num">${done ? `已成交 ${esc(fill.date)} · $${fmt2(fill.fillPrice)} × ${fill.shares} 股` : `约 ${estShares} 股 QQQM · 建议间隔 ${idx * qm.stepDays} 交易日`}</small>
                  </div>
                  <button type="button" class="tranche-btn" data-qqqm-check="${idx}">${done ? "✓ 已打卡" : "打卡"}</button>
                </div>
              `;
            }).join("")}
          </div>
        </section>
      `;
    }

    return `
      <div>
        <div class="seg-bar" role="tablist">
          <button type="button" class="seg-btn ${sub === "v32" ? "is-active" : ""}" data-str-sub="v32">两融 V3.2</button>
          <button type="button" class="seg-btn ${sub === "semi" ? "is-active" : ""}" data-str-sub="semi">半导体 SMH</button>
          <button type="button" class="seg-btn ${sub === "qqqm" ? "is-active" : ""}" data-str-sub="qqqm">QQQM 建仓</button>
        </div>
        <div class="stack">${bodyHtml}</div>
      </div>
    `;
  }

  /* ========================================================================
   * 6. 渲染 Tab 4：研报与工具（深度阅读与次要功能归拢于此）
   * ======================================================================== */
  function renderReportsTab() {
    const unlocked = isUnlocked();
    const journal = getDecisionJournal();

    return `
      <div class="stack">
        <!-- 紧凑账户与安装快捷条 -->
        <section class="card card-compact">
          <div class="card-head" style="margin-bottom:8px;">
            <span class="eyebrow">${unlocked ? "🔓 个人完整版已开启" : "应用与版本管理"}</span>
            <span class="pill ${unlocked ? "ok" : "plain"}">${unlocked ? "全部持仓可见" : "标准公开版"}</span>
          </div>
          <div class="grid-2">
            <button type="button" class="${unlocked ? "btn-secondary" : "btn-primary"}" id="rep-vault-btn" style="height:40px;font-size:13px;">${unlocked ? "管理完整版 / 锁定" : "输密码看完整版"}</button>
            <button type="button" class="btn-secondary" id="rep-install-btn" style="height:40px;font-size:13px;">添加到手机桌面</button>
          </div>
        </section>

        <!-- 实用测算工具 -->
        <div class="section-label"><span>风险测算与外部对照工具</span></div>
        <div class="link-list">
          <a class="link-card" href="./pages/calc.html#calc">
            <div>
              <strong>两融担保与极端跌幅压力测算器</strong>
              <span>自由模拟跌幅冲击、融资利息与 130%/150%/220% 维持担保线</span>
            </div>
            <span class="link-arrow">›</span>
          </a>
          <a class="link-card" href="https://hertz-han.github.io/qdii-panel/" target="_blank" rel="noopener noreferrer">
            <div>
              <strong>QDII 场内外渠道溢价与限额对照 ↗</strong>
              <span>对比四只场内纳指 ETF 溢价率、场外限额与综合费率</span>
            </div>
            <span class="link-arrow">›</span>
          </a>
        </div>

        <!-- 6 份核心深度研报 -->
        <div class="section-label"><span>核心量化专题研报（6 份）</span></div>
        <div class="link-list">
          <a class="link-card" href="./pages/reports/v32-causal-architecture.html">
            <div><strong>V3.2 深层因果架构与反过拟合审计</strong><span>30% 波动方差拖累证明、凯利边界与 45+ 变体红队审计</span></div>
            <span class="link-arrow">›</span>
          </a>
          <a class="link-card" href="./pages/reports/v32-excess-outlook.html">
            <div><strong>V3.2 四十年超额规律与 2027 展望</strong><span>1986–2026 超额分布与 14 次深跌防守恢复路径</span></div>
            <span class="link-arrow">›</span>
          </a>
          <a class="link-card" href="./pages/reports/smh-lighthouse.html">
            <div><strong>半导体信号灯与 20% 税后策略研报</strong><span>SMH 选型对比、45% 波动边界与年度互抵陷阱测算</span></div>
            <span class="link-arrow">›</span>
          </a>
          <a class="link-card" href="./pages/reports/qqqm-model.html">
            <div><strong>QQQM 正股买点量化与机器学习审计</strong><span>32 年零偷看双塔量化与纯时间建仓实证</span></div>
            <span class="link-arrow">›</span>
          </a>
          <a class="link-card" href="./pages/reports/v32-frontier.html">
            <div><strong>V3.2 五大前沿量化课题实证</strong><span>SMH/NDX 剪刀差、CCC 利差预警与溢价双杀审计</span></div>
            <span class="link-arrow">›</span>
          </a>
          <a class="link-card" href="./pages/reports/ib-2027-accuracy.html">
            <div><strong>投行股市预测 26 年回测与 2027 展望</strong><span>华尔街目标价年均误差审计与 QQQ/半导体替代锚</span></div>
            <span class="link-arrow">›</span>
          </a>
        </div>

        <!-- 历史复盘与全球大行展望 -->
        <div class="section-label"><span>市场复盘与 2027 全球投行展望</span></div>
        <div class="link-list">
          <a class="link-card" href="./pages/review/index.html">
            <div><strong>美股历次大跌复盘（纳指 / 标普 / SMH）</strong><span>大跌回撤深度、修复节奏与极端跌幅后统计</span></div>
            <span class="link-arrow">›</span>
          </a>
          <a class="link-card" href="./pages/outlook2027/index.html">
            <div><strong>2027 全球 17 家投行年度展望图表</strong><span>GDP、美联储利率、AI 资本开支与主要分歧全景</span></div>
            <span class="link-arrow">›</span>
          </a>
        </div>

        <!-- 极简周度决策日志 -->
        <section class="card card-compact">
          <div class="card-head">
            <span class="eyebrow">周度纪律决策日志（共 ${journal.length} 条）</span>
            <button type="button" class="text-btn" id="btn-add-journal">+ 记一条</button>
          </div>
          ${journal.length ? `
            <div class="check-list">
              ${journal.slice(0, 5).map((j) => `
                <div class="check-row">
                  <div>
                    <strong>${esc(j.date)} · ${esc(j.asset)} · ${j.adherence === "follow" ? "严格守纪" : "主观偏离"}</strong>
                    <small>${esc(j.note || "无备注")}</small>
                  </div>
                  <span class="check-row-val num">${j.userProb != null ? j.userProb + "%" : ""}</span>
                </div>
              `).join("")}
            </div>
          ` : `<p style="margin:0;font-size:12.5px;color:var(--muted);">记录每周是否按机械纪律执行，长期追踪自己的决策定力。</p>`}
        </section>
      </div>
    `;
  }

  /* ========================================================================
   * 7. 横屏全屏看图调用封装（支持在全屏内切换标的与区间！）
   * ======================================================================== */
  function openTrendFullscreen() {
    const ch = window.wealthMobileCharts;
    if (!ch) return;
    const renderControls = () => `
      <div class="chip-row">
        ${[["QQQ", "QQQ"], ["^GSPC", "标普"], ["SMH", "SMH"]].map(([k, l]) =>
          `<button type="button" class="chip-btn ${state.trendSymbol === k ? "is-active" : ""}" data-fs-sym="${k}" style="height:28px;font-size:11.5px;">${l}</button>`
        ).join("")}
        ${[["3m", "3月"], ["1y", "1年"], ["3y", "3年"], ["all", "全量"]].map(([k, l]) =>
          `<button type="button" class="chip-btn ${state.trendRange === k ? "is-active" : ""}" data-fs-rng="${k}" style="height:28px;font-size:11.5px;">${l}</button>`
        ).join("")}
      </div>
    `;
    ch.openFullscreenChart({
      title: state.trendSymbol === "SMH" ? "SMH 价格通道（横屏）" : `${state.trendSymbol === "^GSPC" ? "标普 500" : "纳指 QQQ"} 走势（横屏）`,
      controlsHtml: renderControls(),
      legendHtml: `<span><i style="background:#0d9488"></i>收盘</span><span><i style="background:#d97706"></i>MA200</span><span><i style="background:#6366f1"></i>MA20</span>${state.trendSymbol === "SMH" && isUnlocked() ? `<span><i style="background:#eab308"></i>成本线</span>` : ""}`,
      onRender(stageEl, hudEl, isRotatedFn) {
        const rows = getTrendSlice(state.trendSymbol, state.trendRange);
        if (state.trendSymbol === "SMH") {
          const sm = computeSemiSummary();
          ch.renderSmhChart(stageEl, hudEl, rows, {
            fullscreen: true,
            isRotatedFn,
            sell1: sm.sell1,
            avgCost: sm.avgCost,
            showCost: isUnlocked() && sm.avgCost > 0,
          });
        } else {
          ch.renderTrendChart(stageEl, hudEl, rows, { fullscreen: true, isRotatedFn, symbol: state.trendSymbol });
        }
      },
      onBindControls(ctrlEl, rerender) {
        ctrlEl.onclick = (e) => {
          const symBtn = e.target.closest("[data-fs-sym]");
          const rngBtn = e.target.closest("[data-fs-rng]");
          if (symBtn) state.trendSymbol = symBtn.dataset.fsSym;
          else if (rngBtn) state.trendRange = rngBtn.dataset.fsRng;
          else return;
          ctrlEl.innerHTML = renderControls();
          const tEl = $("fs-chart-title");
          if (tEl) tEl.textContent = state.trendSymbol === "SMH" ? "SMH 价格通道（横屏）" : `${state.trendSymbol === "^GSPC" ? "标普 500" : "纳指 QQQ"} 走势（横屏）`;
          rerender();
        };
      },
    });
  }

  function openBacktestFullscreen() {
    const ch = window.wealthMobileCharts;
    if (!ch) return;
    const renderControls = () => `
      <div class="chip-row">
        ${[["1y", "1年"], ["3y", "3年"], ["10y", "10年"], ["all", "40年全样本"]].map(([k, l]) =>
          `<button type="button" class="chip-btn ${state.backtestRange === k ? "is-active" : ""}" data-fs-bt="${k}" style="height:28px;font-size:11.5px;">${l}</button>`
        ).join("")}
      </div>
    `;
    ch.openFullscreenChart({
      title: "V3.2 回测净值 vs 纯底仓（横屏）",
      controlsHtml: renderControls(),
      legendHtml: `<span><i style="background:#0d9488"></i>V3.2 融资账户</span><span><i style="background:#94a3b8"></i>100% 纯底仓</span>`,
      onRender(stageEl, hudEl, isRotatedFn) {
        ch.renderBacktestChart(stageEl, hudEl, getBacktestSlice(state.backtestRange), { fullscreen: true, isRotatedFn });
      },
      onBindControls(ctrlEl, rerender) {
        ctrlEl.onclick = (e) => {
          const b = e.target.closest("[data-fs-bt]");
          if (!b) return;
          state.backtestRange = b.dataset.fsBt;
          ctrlEl.innerHTML = renderControls();
          rerender();
        };
      },
    });
  }

  function openAnalogsFullscreen() {
    const ch = window.wealthMobileCharts;
    if (!ch) return;
    const renderControls = () => `
      <div class="chip-row">
        ${[["NDX", "纳指"], ["SMH", "SMH"]].map(([k, l]) =>
          `<button type="button" class="chip-btn ${state.analogAsset === k ? "is-active" : ""}" data-fs-aa="${k}" style="height:28px;font-size:11.5px;">${l}</button>`
        ).join("")}
        ${[["60", "60日"], ["120", "120日"], ["250", "250日"]].map(([k, l]) =>
          `<button type="button" class="chip-btn ${state.analogWindow === k ? "is-active" : ""}" data-fs-aw="${k}" style="height:28px;font-size:11.5px;">${l}</button>`
        ).join("")}
      </div>
    `;
    ch.openFullscreenChart({
      title: "历史韵律相似拟合（横屏）",
      controlsHtml: renderControls(),
      legendHtml: `<span><i style="background:#0d9488"></i>当前</span><span><i style="background:#6366f1"></i>历史最像</span><span><i style="background:rgba(13,148,136,0.35)"></i>未来 P25–P75</span>`,
      onRender(stageEl, hudEl, isRotatedFn) {
        const winObj = state.analogs?.assets?.[state.analogAsset]?.windows?.[state.analogWindow];
        ch.renderAnalogsChart(stageEl, hudEl, winObj, state.analogIdx, { fullscreen: true, isRotatedFn });
      },
      onBindControls(ctrlEl, rerender) {
        ctrlEl.onclick = (e) => {
          const a = e.target.closest("[data-fs-aa]");
          const w = e.target.closest("[data-fs-aw]");
          if (a) { state.analogAsset = a.dataset.fsAa; state.analogIdx = 0; }
          else if (w) { state.analogWindow = w.dataset.fsAw; state.analogIdx = 0; }
          else return;
          ctrlEl.innerHTML = renderControls();
          rerender();
        };
      },
    });
  }

  /* ========================================================================
   * 8. 通用底部抽屉（密码解锁 / 完整版管理 / SMH 持仓编辑 / 设置与安装指引）
   * ======================================================================== */
  function openSheet(title, subtitle, bodyHtml) {
    const bd = $("sheet-backdrop");
    $("sheet-title").textContent = title;
    $("sheet-sub").textContent = subtitle || "";
    $("sheet-body").innerHTML = bodyHtml;
    bd.classList.add("is-open");
    bd.setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";
  }

  function closeSheet() {
    const bd = $("sheet-backdrop");
    bd.classList.remove("is-open");
    bd.setAttribute("aria-hidden", "true");
    document.body.style.overflow = "";
  }

  function openVaultSheet() {
    const st = window.wealthVault?.getStatus?.();
    if (!st) return;

    if (!st.unlocked) {
      openSheet(
        "切换个人完整版",
        "输入密码后将在本机内存解锁你的全部持仓、成本与账本",
        `
          <form id="v2-unlock-form" autocomplete="on">
            <input type="text" name="username" value="wealth-mobile-owner" autocomplete="username" style="position:absolute;opacity:0;pointer-events:none;width:1px;height:1px;" tabindex="-1" aria-hidden="true">
            <div class="field">
              <label for="v2-unlock-pwd">输入个人密码（支持苹果 Face ID / 华为密码保险箱填充）</label>
              <div class="pwd-box">
                <input id="v2-unlock-pwd" name="password" type="password" class="input" autocomplete="current-password" placeholder="请输入密码" required>
                <button type="button" class="pwd-eye" id="v2-pwd-eye">显示</button>
              </div>
            </div>
            <p class="form-msg" id="v2-unlock-msg"></p>
            <button type="submit" class="btn-primary" id="v2-unlock-btn">解锁个人完整版</button>
          </form>
        `
      );
      const inp = $("v2-unlock-pwd");
      setTimeout(() => inp?.focus(), 200);
      $("v2-pwd-eye")?.addEventListener("click", () => {
        const show = inp.type === "password";
        inp.type = show ? "text" : "password";
        $("v2-pwd-eye").textContent = show ? "隐藏" : "显示";
      });
      $("v2-unlock-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = $("v2-unlock-btn");
        const msg = $("v2-unlock-msg");
        btn.disabled = true;
        btn.textContent = "正在验证解锁…";
        msg.className = "form-msg";
        msg.textContent = "本机安全解密中…";
        try {
          await window.wealthVault.unlock(inp.value);
          inp.value = "";
          closeSheet();
          showToast("🔓 已切换为个人完整版");
        } catch (err) {
          msg.className = "form-msg is-err";
          msg.textContent = err?.message || "密码不正确";
          btn.disabled = false;
          btn.textContent = "解锁个人完整版";
        }
      });
      return;
    }

    const rem = window.wealthVault.getRemainingLockSeconds();
    openSheet(
      "个人完整版管理",
      "已解密展示全部持仓信息 · 可随时一键锁定回正常公开版",
      `
        <div class="meta-box">
          <div class="meta-row"><span>当前状态</span><strong style="color:var(--ok)">🔓 已解锁（完整版）</strong></div>
          <div class="meta-row"><span>自动锁定</span><strong class="num">${Math.floor(rem / 60)}分${String(rem % 60).padStart(2, "0")}秒后无操作锁定</strong></div>
          <div class="meta-row"><span>加密级别</span><strong>AES-256-GCM 端到端加密</strong></div>
        </div>

        <button type="button" class="btn-danger" id="v2-lock-now">🔒 立即锁定（切回公开正常版）</button>

        <div style="margin-top:14px;">
          <label style="font-size:12.5px;font-weight:650;color:var(--ink-2);">自动锁定时长</label>
          <div class="lock-chips" id="v2-lock-mins">
            ${[1, 5, 15, 30].map((m) => `<button type="button" data-min="${m}" class="${st.autoLockMinutes === m ? "is-active" : ""}">${m}分钟</button>`).join("")}
          </div>
        </div>

        <div class="grid-2" style="margin-top:14px;">
          <button type="button" class="btn-secondary" id="v2-export-enc">导出加密备份</button>
          <button type="button" class="btn-secondary" id="v2-edit-semi-shortcut">修改持仓数字</button>
        </div>

        <details class="fold">
          <summary><span>修改解锁密码</span><span>▾</span></summary>
          <form id="v2-rekey-form" style="margin-top:10px;">
            <div class="field"><label>新密码（至少 6 位）</label><input id="v2-rk1" type="password" class="input" minlength="6" required></div>
            <div class="field"><label>确认新密码</label><input id="v2-rk2" type="password" class="input" minlength="6" required></div>
            <p class="form-msg" id="v2-rk-msg"></p>
            <button type="submit" class="btn-primary">更新密码</button>
          </form>
        </details>
      `
    );

    $("v2-lock-now")?.addEventListener("click", () => {
      window.wealthVault.lock("manual");
      closeSheet();
      showToast("🔒 已锁定，切回公开正常版");
    });
    $("v2-lock-mins")?.addEventListener("click", (e) => {
      const b = e.target.closest("[data-min]");
      if (!b) return;
      const m = window.wealthVault.setAutoLockMinutes(Number(b.dataset.min));
      openVaultSheet();
      showToast(`已设为 ${m} 分钟自动锁定`);
    });
    $("v2-export-enc")?.addEventListener("click", async () => {
      try {
        const env = await window.wealthVault.exportEncryptedEnvelope();
        const url = URL.createObjectURL(new Blob([JSON.stringify(env, null, 2) + "\n"], { type: "application/json" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = "vault.enc.json";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast("已导出最新加密密文 vault.enc.json");
      } catch {
        showToast("导出失败");
      }
    });
    $("v2-edit-semi-shortcut")?.addEventListener("click", () => openSemiEditSheet());
    $("v2-rekey-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const p1 = $("v2-rk1").value;
      const p2 = $("v2-rk2").value;
      if (p1.length < 6 || p1 !== p2) {
        $("v2-rk-msg").className = "form-msg is-err";
        $("v2-rk-msg").textContent = "两次密码需一致且至少 6 位";
        return;
      }
      await window.wealthVault.changePassword(p1);
      showToast("密码已在本机更新，导出密文可同步至云端");
      closeSheet();
    });
  }

  function openSemiEditSheet() {
    const p = getSemiProfile();
    openSheet(
      isUnlocked() ? "调整我的 SMH 持仓参数" : "自定义试算参数（仅本次预览）",
      isUnlocked() ? "保存后自动端到端加密记录在本机" : "不会保存明文，解锁完整版后可加密记录",
      `
        <form id="semi-edit-form">
          <div class="grid-2">
            <div class="field"><label>全家庭总资产 ($)</label><input id="se-fam" type="number" class="input num" value="${Math.round(p.familyTotalWealth)}" min="1000" step="1000" required></div>
            <div class="field"><label>港美股总权益 ($)</label><input id="se-eq" type="number" class="input num" value="${Math.round(p.totalEquity)}" min="1000" step="1000" required></div>
            <div class="field"><label>SMH 持仓市值 ($)</label><input id="se-val" type="number" class="input num" value="${Math.round(p.smhValue)}" min="0" step="500" required></div>
            <div class="field"><label>SMH 持仓均价 ($)</label><input id="se-cost" type="number" class="input num" value="${Math.round(p.smhAvgCost || 0)}" min="0" step="1"></div>
          </div>
          <div class="field">
            <label>税务口径</label>
            <select id="se-tax" class="input">
              <option value="hk_cn_20" ${p.taxRegime === "hk_cn_20" ? "selected" : ""}>港股 20% 年度互抵</option>
              <option value="non_us" ${p.taxRegime === "non_us" ? "selected" : ""}>免税账户 (0%)</option>
              <option value="us_std" ${p.taxRegime === "us_std" ? "selected" : ""}>美国标准税 (15%/32%)</option>
            </select>
          </div>
          <button type="submit" class="btn-primary">保存并更新测算</button>
        </form>
      `
    );
    $("semi-edit-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const next = {
        ...p,
        familyTotalWealth: Number($("se-fam").value) || p.familyTotalWealth,
        totalEquity: Number($("se-eq").value) || p.totalEquity,
        smhValue: Number($("se-val").value) || 0,
        smhAvgCost: Number($("se-cost").value) || 0,
        taxRegime: $("se-tax").value,
        useCustom: true,
      };
      writeVaultJson(STORAGE_SEMI, next);
      closeSheet();
      renderApp();
      showToast(isUnlocked() ? "✓ 持仓已更新并加密保存" : "✓ 已更新本次试算结果");
    });
  }

  function openSettingsSheet() {
    const isDark = document.documentElement.dataset.theme === "dark";
    const updated = fmtTime(state.snapshot?.updated || state.snapshot?.checked);
    openSheet(
      "外观与添加到桌面",
      "支持苹果 iPhone 与全系华为手机（含纯血鸿蒙）全屏运行",
      `
        <div class="stack" style="gap:10px;">
          <div class="meta-box" style="margin:0;">
            <div class="meta-row"><span>最新公开行情</span><strong class="num">${updated}</strong></div>
            <div class="meta-row"><span>自动更新节奏</span><strong>美股收盘后 & 工作日 10:35</strong></div>
          </div>
          <div class="grid-2">
            <button type="button" class="btn-secondary" id="set-theme-btn">${isDark ? "切换浅色 ☀" : "切换暗夜 ☾"}</button>
            <button type="button" class="btn-secondary" id="set-sync-btn">同步最新行情 ↻</button>
          </div>
          ${state.deferredInstall ? `<button type="button" class="btn-primary" id="set-install-native">一键安装到手机桌面</button>` : ""}
          <div class="meta-box" style="margin:0;line-height:1.65;">
            <strong style="display:block;margin-bottom:4px;">如何添加到手机桌面（变身独立 App）：</strong>
            <div>1. <strong>苹果 iPhone（Safari）</strong>：点底部「分享」→ 下滑选「添加到主屏幕」→ 点「添加」。</div>
            <div style="margin-top:4px;">2. <strong>华为手机（华为浏览器）</strong>：点底部菜单「≡ / ⋯」→ 选「添加书签 / 添加到桌面」即可。</div>
            <div style="margin-top:4px;color:var(--muted);">若在微信中打开，请先点右上角「⋯」选「在浏览器打开」。</div>
          </div>
        </div>
      `
    );

    $("set-theme-btn")?.addEventListener("click", () => {
      const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
      applyTheme(next);
      try { localStorage.setItem(THEME_KEY, next); } catch {}
      openSettingsSheet();
    });
    $("set-sync-btn")?.addEventListener("click", async () => {
      closeSheet();
      showToast("正在拉取云端最新公开行情…");
      await loadPublicData(true);
      showToast("✓ 已同步最新公开行情");
    });
    $("set-install-native")?.addEventListener("click", async () => {
      if (!state.deferredInstall) return;
      state.deferredInstall.prompt();
      await state.deferredInstall.userChoice.catch(() => {});
      state.deferredInstall = null;
      closeSheet();
    });
  }

  function openJournalAddSheet() {
    const todayIso = new Date().toISOString().slice(0, 10);
    openSheet(
      "记录本周纪律决策",
      isUnlocked() ? "保存后将加密写入个人保险箱" : "当前为公开预览模式，解锁后可加密长期留存",
      `
        <form id="j-add-form">
          <div class="grid-2">
            <div class="field"><label>标的</label><select id="ja-asset" class="input"><option value="QQQ">账户 A · QQQ</option><option value="SMH">账户 B · SMH</option></select></div>
            <div class="field"><label>执行情况</label><select id="ja-adh" class="input"><option value="follow">严格守纪</option><option value="override">主观偏离</option></select></div>
          </div>
          <div class="field"><label>简短复盘备注</label><input id="ja-note" type="text" class="input" placeholder="如：波动超30%按纪律保持空仓" maxlength="80" required></div>
          <button type="submit" class="btn-primary">保存记录</button>
        </form>
      `
    );
    $("j-add-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const list = getDecisionJournal();
      list.unshift({
        id: "j_" + Date.now(),
        date: todayIso,
        asset: $("ja-asset").value,
        adherence: $("ja-adh").value,
        userProb: 65,
        note: $("ja-note").value.trim(),
      });
      writeVaultJson(STORAGE_JOURNAL, list.slice(0, 50));
      closeSheet();
      renderApp();
      showToast("✓ 已保存周度决策日志");
    });
  }

  /* ========================================================================
   * 9. 统一渲染与事件委托
   * ======================================================================== */
  function syncTopChrome() {
    const titleMap = { today: "今日决策", market: "行情与图表", strategy: "策略执行", reports: "研报与工具" };
    $("appbar-title").textContent = titleMap[state.tab] || "财富研究";

    const updated = fmtTime(state.snapshot?.updated || state.snapshot?.checked);
    $("appbar-sub-text").textContent = state.snapshot ? `更新 ${updated}` : "正在加载行情…";
    const validUntil = Date.parse(state.snapshot?.valid_until || "");
    const stale = Number.isFinite(validUntil) && Date.now() > validUntil + 6 * 3600_000;
    $("appbar-dot")?.classList.toggle("is-warn", stale);

    const unlocked = isUnlocked();
    const lockBtn = $("btn-lock");
    const lockText = $("btn-lock-text");
    lockBtn?.classList.toggle("is-unlocked", unlocked);
    if (lockText) lockText.textContent = unlocked ? "完整版" : "";

    document.querySelectorAll(".tab-btn").forEach((b) => {
      const on = b.dataset.tab === state.tab;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-current", on ? "page" : "false");
    });
  }

  function renderApp() {
    syncTopChrome();
    const main = $("app-content");
    if (!main) return;
    if (!state.snapshot) {
      main.innerHTML = `<div class="card" style="text-align:center;padding:36px 16px;color:var(--muted);">正在加载最新公开市场数据…</div>`;
      return;
    }

    if (state.tab === "today") main.innerHTML = renderTodayTab();
    else if (state.tab === "market") main.innerHTML = renderMarketTab();
    else if (state.tab === "strategy") main.innerHTML = renderStrategyTab();
    else main.innerHTML = renderReportsTab();

    bindDynamicEvents();
    if (state.tab === "market") {
      requestAnimationFrame(mountMarketCharts);
    }
  }

  function bindDynamicEvents() {
    const main = $("app-content");
    if (!main) return;

    // 跨页跳转快捷按钮与卡片
    main.querySelectorAll("[data-jump-tab]").forEach((el) => {
      el.addEventListener("click", (e) => {
        if (e.target.closest("button") && e.target.closest("button") !== el) return;
        const tab = el.dataset.jumpTab;
        const sub = el.dataset.jumpSub;
        state.tab = tab;
        if (tab === "market" && sub) state.marketSub = sub;
        if (tab === "strategy" && sub) state.strategySub = sub;
        renderApp();
        window.scrollTo({ top: 0, behavior: "instant" });
      });
    });

    // 今日个人黑卡快捷键
    $("today-lock-btn")?.addEventListener("click", () => {
      window.wealthVault?.lock("manual");
      showToast("🔒 已锁定，切回公开正常版");
    });
    $("today-edit-semi")?.addEventListener("click", openSemiEditSheet);

    // 行情页分段与图表控件
    main.querySelectorAll("[data-mkt-sub]").forEach((b) => {
      b.addEventListener("click", () => { state.marketSub = b.dataset.mktSub; renderApp(); });
    });
    main.querySelectorAll("[data-trend-sym]").forEach((b) => {
      b.addEventListener("click", () => { state.trendSymbol = b.dataset.trendSym; renderApp(); });
    });
    main.querySelectorAll("[data-trend-rng]").forEach((b) => {
      b.addEventListener("click", () => { state.trendRange = b.dataset.trendRng; renderApp(); });
    });
    main.querySelectorAll("[data-bt-rng]").forEach((b) => {
      b.addEventListener("click", () => { state.backtestRange = b.dataset.btRng; renderApp(); });
    });
    main.querySelectorAll("[data-an-asset]").forEach((b) => {
      b.addEventListener("click", () => { state.analogAsset = b.dataset.anAsset; state.analogIdx = 0; renderApp(); });
    });
    main.querySelectorAll("[data-an-win]").forEach((b) => {
      b.addEventListener("click", () => { state.analogWindow = b.dataset.anWin; state.analogIdx = 0; renderApp(); });
    });
    main.querySelectorAll("[data-an-pick]").forEach((b) => {
      b.addEventListener("click", () => { state.analogIdx = Number(b.dataset.anPick) || 0; renderApp(); });
    });

    // 横屏全屏看图按钮
    $("btn-fs-trend")?.addEventListener("click", openTrendFullscreen);
    $("btn-fs-bt")?.addEventListener("click", openBacktestFullscreen);
    $("btn-fs-analogs")?.addEventListener("click", openAnalogsFullscreen);
    $("btn-fs-smh-direct")?.addEventListener("click", () => {
      state.trendSymbol = "SMH";
      state.trendRange = "1y";
      openTrendFullscreen();
    });

    // 策略页分段与实操交互
    main.querySelectorAll("[data-str-sub]").forEach((b) => {
      b.addEventListener("click", () => { state.strategySub = b.dataset.strSub; renderApp(); });
    });
    main.querySelectorAll("[data-v32-sym]").forEach((b) => {
      b.addEventListener("click", () => { state.v32Symbol = b.dataset.v32Sym; renderApp(); });
    });
    main.querySelectorAll("[data-v32-set]").forEach((b) => {
      b.addEventListener("click", () => {
        const status = b.dataset.v32Set;
        const cur = getFinancingState();
        const v32 = computeV32Decision(state.v32Symbol);
        const cap = status === "held" ? (v32.entry?.cap || 0.65) : 0;
        cur.symbol = state.v32Symbol;
        cur.positions[state.v32Symbol] = { status, cap };
        cur.history.unshift({
          symbol: state.v32Symbol,
          action: status,
          date: new Date().toISOString().slice(0, 10),
          cap,
        });
        cur.history = cur.history.slice(0, 20);
        writeVaultJson(STORAGE_FINANCING, cur);
        renderApp();
        showToast(isUnlocked() ? "✓ 融资状态已加密记录" : "✓ 已切换试算状态");
      });
    });

    $("btn-open-semi-form")?.addEventListener("click", openSemiEditSheet);

    // QQQM 预算修改与分批打卡
    $("qqqm-budget-save")?.addEventListener("click", () => {
      const val = Number($("qqqm-budget-inp")?.value);
      if (!Number.isFinite(val) || val < 100) {
        showToast("请输入有效的建仓预算金额");
        return;
      }
      const { store, book } = getQqqmBook();
      book.amount = val;
      book.updatedAt = Date.now();
      store.books[book.id] = book;
      writeVaultJson(STORAGE_QQQM, store);
      renderApp();
      showToast(isUnlocked() ? "✓ 建仓预算已加密保存" : "✓ 已更新建仓试算预算");
    });

    main.querySelectorAll("[data-qqqm-check]").forEach((b) => {
      b.addEventListener("click", () => {
        const idx = Number(b.dataset.qqqmCheck);
        const qm = computeQqqmSummary();
        const { store, book } = qm;
        if (book.fills[idx]) {
          if (!confirm(`确定撤销第 ${idx + 1} 笔成交打卡吗？`)) return;
          book.fills.splice(idx, 1);
          writeVaultJson(STORAGE_QQQM, store);
          renderApp();
          showToast("已撤销该笔打卡");
          return;
        }
        const pctW = qm.tranches[idx] || 14;
        const targetAmt = (qm.budget * pctW) / 100;
        const defPx = qm.price > 0 ? Number(qm.price.toFixed(2)) : 270;
        const pxStr = prompt(`第 ${idx + 1} 笔打卡（计划 $${fmt0(targetAmt)}）\n请输入实际成交价（美元）：`, String(defPx));
        if (pxStr === null) return;
        const fillPrice = Number(pxStr);
        if (!Number.isFinite(fillPrice) || fillPrice <= 0) {
          showToast("成交价输入无效");
          return;
        }
        const shares = Math.max(1, Math.round((targetAmt / fillPrice) * 100) / 100);
        book.fills.push({
          id: "f_" + Date.now(),
          date: new Date().toISOString().slice(0, 10),
          fillPrice,
          shares,
          symbol: "QQQM",
          updatedAt: Date.now(),
        });
        writeVaultJson(STORAGE_QQQM, store);
        renderApp();
        showToast(isUnlocked() ? `✓ 第 ${idx + 1} 笔成交已加密记录` : `✓ 第 ${idx + 1} 笔试算已打卡`);
      });
    });

    // 研报页快捷操作
    $("rep-vault-btn")?.addEventListener("click", openVaultSheet);
    $("rep-install-btn")?.addEventListener("click", openSettingsSheet);
    $("btn-add-journal")?.addEventListener("click", openJournalAddSheet);
  }

  /* ========================================================================
   * 10. 公开数据加载、主题与启动
   * ======================================================================== */
  function loadScript(src) {
    return new Promise((resolve) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = () => { s.remove(); resolve(true); };
      s.onerror = () => { s.remove(); resolve(false); };
      document.head.append(s);
    });
  }

  async function loadPublicData(force = false) {
    const q = force ? `?t=${Date.now()}` : "";
    await Promise.all([
      loadScript(`./data/snapshot-public.js${q}`),
      loadScript(`./data/analogs-public.js${q}`),
      window.wealthVault?.fetchRemoteEnvelope?.(force),
    ]);
    if (window.wealthGuideV2) state.snapshot = window.wealthGuideV2;
    if (window.wealthGuideAnalogs) state.analogs = window.wealthGuideAnalogs;
    renderApp();
  }

  function applyTheme(mode) {
    const sysDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const dark = mode === "dark" || (mode !== "light" && sysDark);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", dark ? "#080d13" : "#0c5f63");
  }

  function init() {
    try { applyTheme(localStorage.getItem(THEME_KEY)); } catch { applyTheme(null); }

    // 微信内置浏览器提示
    if (/MicroMessenger/i.test(navigator.userAgent || "")) {
      const wb = $("wechat-banner");
      if (wb) wb.hidden = false;
    }

    // 底部 4 Tab 切换
    document.querySelectorAll(".tab-btn").forEach((b) => {
      b.addEventListener("click", () => {
        state.tab = b.dataset.tab;
        renderApp();
        window.scrollTo({ top: 0, behavior: "instant" });
      });
    });

    $("btn-lock")?.addEventListener("click", openVaultSheet);
    $("btn-settings")?.addEventListener("click", openSettingsSheet);
    $("fs-chart-close")?.addEventListener("click", () => window.wealthMobileCharts?.closeFullscreenChart());

    $("sheet-backdrop")?.addEventListener("click", (e) => {
      if (e.target === $("sheet-backdrop") || e.target.closest(".sheet-close")) closeSheet();
    });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheet(); });

    window.addEventListener("wealth-vault-changed", (ev) => {
      renderApp();
      if (ev?.detail?.reason === "auto-lock-idle" || ev?.detail?.reason === "auto-lock-background") {
        showToast("🔒 超时未操作，已自动锁回公开版");
      }
    });

    // 解锁倒计时实时跳动
    setInterval(() => {
      if (isUnlocked() && state.tab === "today") {
        const btn = $("today-lock-btn");
        const rem = window.wealthVault?.getRemainingLockSeconds?.() || 0;
        if (btn) btn.textContent = `锁定 (${Math.floor(rem / 60)}:${String(rem % 60).padStart(2, "0")})`;
      }
    }, 1000);

    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      state.deferredInstall = e;
    });

    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }

    window.openWealthVaultModal = openVaultSheet;
    const h = (location.hash || "").replace(/^#/, "");
    if (h === "tab-market") state.tab = "market";
    else if (h === "tab-strategy") state.tab = "strategy";
    else if (h === "tab-reports" || h === "tab-more") state.tab = "reports";
    loadPublicData(false);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
