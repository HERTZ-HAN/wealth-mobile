"use strict";

// Mobile dashboard, local vault views and account-scoped ledger actions.
(() => {
  const STORAGE_FINANCING = "wealth-guide-financing-round.v3.2";
  const STORAGE_SEMI = "wealthGuideSemiPortfolioV1";
  const STORAGE_QQQM = "wealth-guide-qqqm-books.v4";
  const STORAGE_JOURNAL = "wg_v2_decision_journal_v1";
  const THEME_KEY = "wealth-guide-theme.v1";
  const ENTRY_MARKET_PREF_KEY = "wm_entry_market_pref.v1";

  const V32_ETF_NAMES = {
    QQQ: "QQQ 美股",
    "513100": "513100 国泰",
    "159941": "159941 广发",
    "159696": "159696 易方达",
    "513390": "513390 博时",
  };

  const CN_ETF_META = {
    "513390": "博时纳指100",
    "513870": "富国纳指ETF",
    "159659": "招商纳指100",
    "159696": "易方达纳指",
    "513100": "国泰纳指ETF",
    "159941": "广发纳指ETF",
  };

  // 2025–2030 法定休市日历（与后端 v2_qqqm.py / v32_premium.py 保持一致）
  const CN_HOLIDAY_RANGES = {
    2025: [["01-01", "01-01"], ["01-28", "02-04"], ["04-04", "04-06"], ["05-01", "05-05"], ["05-31", "06-02"], ["10-01", "10-08"]],
    2026: [["01-01", "01-03"], ["02-15", "02-23"], ["04-04", "04-06"], ["05-01", "05-05"], ["06-19", "06-21"], ["09-25", "09-27"], ["10-01", "10-07"]],
    2027: [["01-01", "01-03"], ["02-05", "02-13"], ["04-03", "04-05"], ["05-01", "05-05"], ["06-09", "06-09"], ["09-15", "09-15"], ["10-01", "10-07"]],
    2028: [["01-01", "01-03"], ["01-25", "02-01"], ["04-04", "04-04"], ["05-01", "05-05"], ["05-28", "05-28"], ["10-01", "10-08"]],
    2029: [["01-01", "01-01"], ["02-12", "02-18"], ["04-04", "04-04"], ["05-01", "05-05"], ["06-16", "06-16"], ["09-22", "09-22"], ["10-01", "10-07"]],
    2030: [["01-01", "01-01"], ["02-02", "02-08"], ["04-05", "04-05"], ["05-01", "05-05"], ["06-05", "06-05"], ["09-12", "09-12"], ["10-01", "10-07"]],
  };

  const US_HOLIDAYS = new Set([
    "2025-01-01", "2025-01-20", "2025-02-17", "2025-04-18", "2025-05-26", "2025-06-19", "2025-07-04", "2025-09-01", "2025-11-27", "2025-12-25",
    "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
    "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
    "2028-01-17", "2028-02-21", "2028-04-14", "2028-05-29", "2028-06-19", "2028-07-04", "2028-09-04", "2028-11-23", "2028-12-25",
    "2029-01-01", "2029-01-15", "2029-02-19", "2029-03-30", "2029-05-28", "2029-06-19", "2029-07-04", "2029-09-03", "2029-11-22", "2029-12-25",
    "2030-01-01", "2030-01-21", "2030-02-18", "2030-04-19", "2030-05-27", "2030-06-19", "2030-07-04", "2030-09-02", "2030-11-28", "2030-12-25",
  ]);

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

  const GLOSSARY_CARDS = {
    vol20: {
      title: "20 日年化波动率",
      plain: "把最近 20 个交易日的日收益波动换算成年度尺度。数字越大，短期价格起伏越大。",
      meaning: "融资周检要求低于 30%，等于 30% 也不能开。SMH 回补另看 45% 的门槛。",
      validity: "历史波动不表示接下来会跌多少。",
    },
    dev200: {
      title: "200 日均线与趋势",
      plain: "过去 200 个交易日的平均收盘价。偏离为负，说明现价低于这条均线。",
      meaning: "常规融资开仓线在均线上方 2%，持有线在下方 2%。中间的缓冲区用来减少反复开关。",
      validity: "还需核对修复条件和 20 日波动率。",
    },
    repair: {
      title: "深跌后的趋势修复",
      plain: "从高点回落至少 10% 后，价格重新站上 20 日均线，且这条均线开始上行。",
      meaning: "满足修复条件时，即使价格还在 200 日线下，也可能通过融资的趋势检查。",
      validity: "波动率仍须低于 30%，新开额度还受信用环境和标的溢价限制。",
    },
    baa10y: {
      title: "企业债利差 BAA10Y",
      plain: "美国 Baa 级企业债收益率减去 10 年期美债收益率。利差扩大，企业借钱的相对成本变高。",
      meaning: "最近 20 个观测期上升至少 0.25 个百分点，触发信用预警。",
      validity: "数据来自美联储 FRED，按观测日期比较。",
    },
    nfci: {
      title: "金融条件指数 NFCI",
      plain: "芝加哥联储每周汇总信贷、风险和杠杆等数据，数值上升代表融资环境收紧。",
      meaning: "8 周上升 0.12 或以上，触发金融条件预警。即使指数仍为负，也可能触发。",
      validity: "周度数据有发布时差，历史值可能修订。",
    },
    cn_premium: {
      title: "场内 ETF 溢价",
      plain: "场内价格高于基金每份估算净值的比例。净值 1 元、成交价 1.10 元，溢价就是 10%。",
      meaning: "溢价收窄会损耗收益。比较同一指数的基金时，还要看费用、成交量和买卖价差。",
      validity: "跨市场时差和汇率变动会影响净值估算。",
    },
    bayes_ev: {
      title: "历史均值与贝叶斯收缩",
      plain: "先算相似情形的平均收益，再按有效样本量向全部历史样本的均值调整。",
      meaning: "相似样本越少，全期均值占的权重越大，能减轻少数极端涨跌的影响。",
      validity: "EV 是模型估计的平均值，单次结果可能相差很远。",
    },
    win_rate: {
      title: "胜率",
      plain: "两融看每轮能否跑赢同期纯底仓。两者都下跌时，跌得更少也算跑赢。",
      meaning: "纳指建仓和半导体看一年后的收益是否大于零。相似行情按表中的持有期统计。",
      validity: "胜率只衡量次数。即使胜率高，少数几次大亏仍可能抵消收益。",
    },
    omega_ratio: {
      title: "赔率 Ω",
      plain: "把正收益的总和除以负收益绝对值的总和。两融按每轮相对纯底仓的超额收益计算。",
      meaning: "例如赔率 2.0，表示累计正收益是累计亏损的两倍。盈利和亏损的次数也会影响这个比值。",
      validity: "Ω 以零为分界。估算值用调整后的正、负收益贡献计算，不能从图形面积相除得到。",
    },
    neff_conf: {
      title: "有效样本量",
      plain: "相邻几周可能经历同一轮行情。扣除时间重叠或权重集中后，能独立提供信息的样本会变少。",
      meaning: "有效样本越少，平均收益越容易受个别行情影响。",
      validity: "页内按独立轮次或等效年数展示。",
    },
    tail_ratio: {
      title: "收益分位与尾部比",
      plain: "把历史收益从小到大排列，P20、P50、P80 分别是处在 20%、50% 和 80% 位置的收益。",
      meaning: "尾部比比较 P80 与负向 P20 的绝对值。P20 为正时，单独标明。",
      validity: "区间以外仍有更极端的盈亏。",
    },
    mahalanobis_rbp: {
      title: "相似行情与马氏距离",
      plain: "同时比较估值、走势等特征，并考虑它们之间的相关性，减少同一条信息被重复计算。",
      meaning: "与本期越接近的历史阶段，计算后续平均收益时权重越高。",
      validity: "相似度受特征和历史范围影响，无法涵盖没有先例的冲击。",
    },
    turbulence: {
      title: "市场异常程度",
      plain: "把当前市场的联合变化与历史常态比较。分位越高，说明这种组合越少见。",
      meaning: "当相似记录很少时，收益分布更容易被个别年份左右。",
      validity: "异常程度本身没有涨跌方向。",
    },
    ergodicity_drag: {
      title: "波动对复利的影响",
      plain: "本金先跌一半再涨一半，最后只剩原来的 75%。杠杆会放大这种损耗。",
      meaning: "曲线用杠杆和波动率估算长期复合收益，也计入假设的融资成本。",
      validity: "模型无法完整反映隔夜跳空和强平。",
    },
    fractional_kelly: {
      title: "半凯利仓位",
      plain: "根据收益、风险和资金成本估算理论仓位，再取一半，以减轻估计误差。",
      meaning: "可用来比较不同波动水平下的杠杆风险。实际融资额度由 V3.2 周检决定。",
      validity: "预期收益变化会显著影响估算。",
    },
    grinold_kroner: {
      title: "五年收益估算",
      plain: "将年化收益拆成现金回报、盈利增长和估值变化。",
      meaning: "将估算收益与 10 年期美债收益率比较，可了解模型给股票的风险补偿。",
      validity: "Grinold–Kroner 模型的结果取决于盈利和目标市盈率假设。",
    },
    option_vrp: {
      title: "波动率溢价 VRP",
      plain: "期权价格隐含的波动率减去近期实际波动率。正值表示期权定价包含了更高的波动。",
      meaning: "同时看短期和中期期权，可以比较市场对不同期限风险的定价。",
      validity: "这里用 VIX × 1.25 近似纳指期权波动率，观察窗口也与历史波动率不同。",
    },
    babe_ruth: {
      title: "各轮融资的收益贡献",
      plain: "将每轮融资相对纯底仓的收益从低到高排列，一根柱子对应一轮。",
      meaning: "对照中位数和均值，就能判断总收益受少数大涨影响有多大。",
      validity: "历史轮次的顺序与持续时间可在回测曲线中查看。",
    },
    scissors: {
      title: "半导体与纳指回撤差",
      plain: "比较 SMH 和 QQQ 各自从近一年高点回落的幅度，相差多少用百分点表示。",
      meaning: "正值越大，说明半导体相对纳指回落得越多。",
      validity: "两个高点可能发生在不同日期，回补仍须核对五项条件。",
    },
    eco_radar: {
      title: "半导体风险评分",
      plain: "汇总信用、波动、产业链个股与行业周期四组数据，最高 100 分。",
      meaning: "分数越高，代表同时出现的风险信号越多。展开各项可以定位变化来源。",
      validity: "用于观察行业背景，回补条件单独判断。",
    },
  };

  function readMarketPref() {
    try {
      const v = localStorage.getItem(ENTRY_MARKET_PREF_KEY);
      if (v === "qqqm_usd" || v === "cn_etf_rmb") return v;
    } catch {}
    return "cn_etf_rmb"; // 默认面向国内用户友好：人民币场内纳指 ETF 通道
  }

  function saveMarketPref(m) {
    try { localStorage.setItem(ENTRY_MARKET_PREF_KEY, m); } catch {}
  }

  const state = {
    tab: "today",            // today | exec | market | research
    detail: "",              // v32 | semi | journal
    returnY: 0,
    researchSub: "odds",     // odds | history | library
    entryChannel: readMarketPref(), // cn_etf_rmb | qqqm_usd
    entryOwnerScope: "self", // all | self | <memberId>（仅管理员可用 all/memberId）
    hidePrivateMoney: false, // 个人完整版一键隐私打码
    trials: new Map(),
    oddsOptionA: false,
    oddsRbpAsset: "NDX",     // NDX | SMH
    oddsKellyScenario: "live", // live | option | calm
    oddsRecovKey: null,
    trendSymbol: "QQQ",      // QQQ | ^GSPC | SMH
    trendRange: "1y",        // 3m | 1y | 3y | all
    backtestRange: "10y",    // 1y | 3y | 10y | all
    analogAsset: "NDX",      // NDX | SMH
    analogWindow: "120",     // 60 | 120 | 250
    analogIdx: 0,
    pkExpanded: false,
    entryParamsOpen: false,
    scopeBooks: new Map(),
    v32Symbol: "QQQ",
    snapshot: null,
    analogs: null,
    replayError: false,
    deferredInstall: null,
    toastTimer: null,
  };

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const reading = value => value == null || String(value).trim() === "" ? NaN : Number(value);
  const fmt0 = (n) => (Number.isFinite(n) ? Math.round(n).toLocaleString("en-US") : "—");
  const fmt2 = (n) => (Number.isFinite(n) ? n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—");
  const fmt3 = (n) => (Number.isFinite(n) ? n.toLocaleString("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 3 }) : "—");
  const fmtPct = (n, signed = true, digits = 2) =>
    Number.isFinite(n) ? `${signed && n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(digits)}%` : "—";
  const fmtMoney = (n, isRmb, digits = 0) => {
    if (!Number.isFinite(n)) return "—";
    const sym = isRmb ? "¥" : "$";
    const val = digits > 0
      ? Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })
      : Math.round(Math.abs(n)).toLocaleString("en-US");
    return `${n < 0 ? "−" : ""}${sym}${val}`;
  };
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
  const tipBtn = (key) =>
    GLOSSARY_CARDS[key]
      ? `<button type="button" class="tip-btn" data-tip-key="${esc(key)}" aria-label="解释 ${esc(GLOSSARY_CARDS[key].title)}">?</button>`
      : "";

  function showToast(msg, ms = 2400) {
    const el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("is-show");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.remove("is-show"), ms);
  }

  /* ========================================================================
   * 1. 保险箱代理读写（严格隔离透明试算态 vs 解锁完整版）
   * ======================================================================== */
  const isUnlocked = () => Boolean(window.wealthVault?.isUnlocked?.());
  const getVaultMeta = () => window.wealthVault?.getStatus?.() || { unlocked: false, isAdmin: false, role: "guest", managedCount: 0, ownerLabel: "透明访客版", permissions: { showPersonalCard: false, showV32: false, showSemi: false } };
  const getManagedMembers = () => {
    if (!getVaultMeta().isAdmin) return [];
    const localM = window.wealthVault?.getManagedAccounts?.() || [];
    const cloudM = window.wealthCloudSync?.getCloudMembers?.() || [];
    return [...localM, ...cloudM];
  };
  const getActiveEntryOwner = () => getVaultMeta().isAdmin ? state.entryOwnerScope : "self";
  const ledgerScopes = new WeakMap();
  let sessionEpoch = 0;

  const trialOnly = key => isUnlocked() && (
    (key === STORAGE_SEMI && !getVaultMeta().permissions?.showSemi) ||
    (key === STORAGE_FINANCING && !getVaultMeta().permissions?.showV32)
  );

  function readVaultJson(key, fallback) {
    if (trialOnly(key)) return state.trials.get(key) ?? fallback;
    try {
      const raw = window.wealthVault ? window.wealthVault.getItem(key) : null;
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function writeVaultJson(key, obj) {
    if (trialOnly(key)) { state.trials.set(key, obj); return; }
    try {
      window.wealthVault?.setItem(key, JSON.stringify(obj));
    } catch {}
  }

  function getFinancingState() {
    const d = readVaultJson(STORAGE_FINANCING, null);
    return {
      symbol: d?.symbol && Object.hasOwn(V32_ETF_NAMES, d.symbol) ? d.symbol : "QQQ",
      positions: d?.positions && typeof d.positions === "object" ? d.positions : {},
      history: Array.isArray(d?.history) ? d.history : [],
    };
  }

  function getSemiProfile() {
    const saved = readVaultJson(STORAGE_SEMI, null);
    if (!isUnlocked() && !saved) return { ...DEMO_SEMI_PROFILE };
    return { ...DEMO_SEMI_PROFILE, ...(saved || {}) };
  }

  function makeBookId() {
    return `b_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function makeFillId() {
    return `f_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function getDefaultCnCode() {
    const cn = state.snapshot?.qqqm_system?.cn_etfs || {};
    if (cn.cheapest_code && CN_ETF_META[cn.cheapest_code]) return cn.cheapest_code;
    return "513390";
  }

  function readScopedQqqmRaw(scopeId) {
    if (scopeId && scopeId !== "self" && scopeId !== "all") {
      const m = getManagedMembers().find((x) => x.id === scopeId);
      return m?.qqqmStore || null;
    }
    if (!isUnlocked() && window.wealthCloudSync) {
      return window.wealthCloudSync.readGuestStore();
    }
    return readVaultJson(STORAGE_QQQM, null);
  }

  function ensureQqqmStore(overrideScope = null) {
    const owner = overrideScope || getActiveEntryOwner();
    const effectiveScope = owner === "all" ? "self" : owner;
    const raw = readScopedQqqmRaw(effectiveScope);
    const unlocked = isUnlocked();
    const store = (raw && typeof raw === "object" && raw.books && typeof raw.books === "object")
      ? {
          version: 4,
          activeBookId: raw.activeBookId || "",
          bookOrder: Array.isArray(raw.bookOrder) ? [...new Set(raw.bookOrder.filter(id => Object.hasOwn(raw.books, id) && raw.books[id]))] : Object.keys(raw.books),
          books: structuredClone(raw.books),
        }
      : { version: 4, activeBookId: "", bookOrder: [], books: {} };

    const selected = state.scopeBooks.get(effectiveScope);
    if (selected && Object.hasOwn(store.books, selected)) store.activeBookId = selected;
    for (const id of Object.keys(store.books)) {
      if (!store.bookOrder.includes(id)) store.bookOrder.push(id);
    }

    if (!store.bookOrder.length) {
      const cnId = "b_cn_main";
      const usdId = "b_usd_main";
      const cnCode = getDefaultCnCode();
      store.books[cnId] = {
        id: cnId,
        name: unlocked ? "主账本 · 人民币纳指" : "人民币试算账本",
        market: "cn_etf_rmb",
        etfCode: cnCode,
        amount: 100000,
        rfRate: state.snapshot?.qqqm_system?.cn_etfs?.default_rf_pct ?? 1.5,
        planStartDate: null,
        fills: [],
        updatedAt: Date.now(),
      };
      store.books[usdId] = {
        id: usdId,
        name: unlocked ? "主账本 · 美元 QQQM" : "美元 QQQM 试算",
        market: "qqqm_usd",
        etfCode: "QQQM",
        amount: unlocked ? 20000 : 10000,
        rfRate: state.snapshot?.qqqm_system?.factors?.rf_rate_pct ?? 3.88,
        planStartDate: null,
        fills: [],
        updatedAt: Date.now(),
      };
      store.bookOrder = [cnId, usdId];
      store.activeBookId = state.entryChannel === "qqqm_usd" ? usdId : cnId;
    }

    // 优先保证 activeBookId 与当前选中的通道匹配（除非用户刚切过账本）
    if (!Object.hasOwn(store.books, store.activeBookId)) store.activeBookId = store.bookOrder[0];
    const active = store.books[store.activeBookId];
    if (!active) {
      store.activeBookId = store.bookOrder[0];
    } else if (active.market !== state.entryChannel) {
      const sameMarketId = store.bookOrder.find((id) => store.books[id]?.market === state.entryChannel);
      if (sameMarketId) {
        store.activeBookId = sameMarketId;
      } else {
        // 自动补充一个对应通道的默认账本，确保双通道切换永远丝滑
        const newId = state.entryChannel === "cn_etf_rmb" ? "b_cn_auto" : "b_usd_auto";
        if (!store.books[newId]) {
          const isRmb = state.entryChannel === "cn_etf_rmb";
          store.books[newId] = {
            id: newId,
            name: isRmb ? (unlocked ? "人民币纳指账本" : "人民币试算账本") : (unlocked ? "美元 QQQM 账本" : "美元 QQQM 试算"),
            market: state.entryChannel,
            etfCode: isRmb ? getDefaultCnCode() : "QQQM",
            amount: isRmb ? 100000 : (unlocked ? 20000 : 10000),
            rfRate: isRmb ? (state.snapshot?.qqqm_system?.cn_etfs?.default_rf_pct ?? 1.5) : (state.snapshot?.qqqm_system?.factors?.rf_rate_pct ?? 3.88),
            planStartDate: null,
            fills: [],
            updatedAt: Date.now(),
          };
          store.bookOrder.push(newId);
        }
        store.activeBookId = newId;
      }
    }

    const book = store.books[store.activeBookId] || store.books[store.bookOrder[0]];
    if (!Array.isArray(book.fills)) book.fills = [];
    ledgerScopes.set(store, { owner: effectiveScope, sessionEpoch });
    return { store, book };
  }

  let savingMember = null;
  async function saveQqqmStore(store, overrideScope = null) {
    const origin = ledgerScopes.get(store);
    const effectiveScope = overrideScope || getActiveEntryOwner();
    const meta = getVaultMeta();
    const valid = origin && origin.sessionEpoch === sessionEpoch && origin.owner === effectiveScope
      && (effectiveScope === "self" || (meta.isAdmin && getManagedMembers().some(m => m.id === effectiveScope && !m.storeInvalid)));
    if (!valid) {
      closeSheet(true);
      state.entryOwnerScope = meta.isAdmin ? "all" : "self";
      renderApp();
      showToast("账本或登录状态已改变，本次未保存，请重新选择");
      return false;
    }
    store.updatedAt = Date.now();
    if (effectiveScope.startsWith("cloud:")) {
      if (savingMember) return false;
      // The worker replaces a complete ledger. Do not allow a second edit based on stale data.
      savingMember = origin;
      closeSheet();
      renderApp();
      const ok = await window.wealthCloudSync.adminUpdateMember(effectiveScope.slice(6), { store });
      if (savingMember !== origin || origin.sessionEpoch !== sessionEpoch) return false;
      savingMember = null;
      if (ok) state.scopeBooks.set(effectiveScope, store.activeBookId);
      if (!ok || state.tab !== "exec" || getActiveEntryOwner() !== effectiveScope || !$("sheet-backdrop").inert) {
        if (state.tab === "exec") renderApp();
        showToast(ok ? "已保存云端成员账本" : "云端保存未确认，请刷新核对");
        return false;
      }
      return true;
    }
    state.scopeBooks.set(effectiveScope, store.activeBookId);
    if (effectiveScope !== "self") {
      return window.wealthVault.updateManagedAccountStore(effectiveScope, store);
    }
    if (!isUnlocked() && window.wealthCloudSync) {
      if (window.wealthCloudSync.writeGuestStore(store)) return true;
      showToast("本机存储不可用，账本未保存，请检查存储空间", 5000);
      return false;
    }
    writeVaultJson(STORAGE_QQQM, store);
    return true;
  }

  /**
   * 汇总指定 store 下的全部账本进度（用于跨通道角标与管理员全景总览）
   */
  function summarizeBookMetrics(book) {
    const isRmb = book.market === "cn_etf_rmb";
    const fills = Array.isArray(book.fills) ? book.fills : [];
    const budget = Number(book.amount) || 0;
    const spent = fills.reduce((s, f) => s + (Number(f.fillPrice) || 0) * (Number(f.shares) || 0), 0);
    const pct = budget > 0 ? Math.min(100, (spent / budget) * 100) : 0;
    return { isRmb, budget, spent, pct, fillCount: fills.length };
  }

  function getDecisionJournal() {
    const arr = readVaultJson(STORAGE_JOURNAL, []);
    return Array.isArray(arr) ? arr : [];
  }

  /* ========================================================================
   * 2. 交易日历与统一公式（与桌面端 v2_qqqm.py / v2-qqqm.js 逐行一致）
   * ======================================================================== */
  function isCnTradingDay(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
    const d = new Date(`${iso}T12:00:00Z`);
    const wd = d.getUTCDay();
    if (wd === 0 || wd === 6) return false;
    const yr = d.getUTCFullYear();
    const md = iso.slice(5, 10);
    const ranges = CN_HOLIDAY_RANGES[yr];
    if (ranges && ranges.some(([lo, hi]) => md >= lo && md <= hi)) return false;
    return true;
  }

  function isUsTradingDay(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
    const d = new Date(`${iso}T12:00:00Z`);
    const wd = d.getUTCDay();
    if (wd === 0 || wd === 6) return false;
    return !US_HOLIDAYS.has(iso);
  }

  function addTradingDays(startIso, n, isRmb) {
    const check = isRmb ? isCnTradingDay : isUsTradingDay;
    const cur = new Date(`${startIso}T12:00:00Z`);
    // 若启动日自身不是交易日，先顺延至最近交易日
    for (let g = 0; g < 20 && !check(cur.toISOString().slice(0, 10)); g += 1) {
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
    let left = Math.max(0, n);
    let guard = 0;
    while (left > 0 && guard < 400) {
      cur.setUTCDate(cur.getUTCDate() + 1);
      guard += 1;
      if (check(cur.toISOString().slice(0, 10))) left -= 1;
    }
    return cur.toISOString().slice(0, 10);
  }

  function countTradingDays(startIso, endIso, isRmb) {
    if (!startIso || !endIso || endIso <= startIso) return 0;
    const check = isRmb ? isCnTradingDay : isUsTradingDay;
    const cur = new Date(`${startIso}T12:00:00Z`);
    let count = 0;
    let guard = 0;
    while (guard < 600) {
      cur.setUTCDate(cur.getUTCDate() + 1);
      guard += 1;
      const iso = cur.toISOString().slice(0, 10);
      if (iso > endIso) break;
      if (check(iso)) count += 1;
    }
    return count;
  }

  function resolveLastRegimeSwitch(qm, targetCode) {
    if (!targetCode || targetCode === "P") return null;
    const markers = Array.isArray(qm?.signal_markers_full) && qm.signal_markers_full.length
      ? qm.signal_markers_full
      : (Array.isArray(qm?.signal_markers) ? qm.signal_markers : []);
    for (let i = markers.length - 1; i >= 0; i -= 1) {
      const m = markers[i];
      if (m && m.quad === targetCode && /^\d{4}-\d{2}-\d{2}$/.test(String(m.date || ""))) {
        return { date: String(m.date).slice(0, 10), type: m.type || "", quad: m.quad, label: m.label || "" };
      }
    }
    const wk = Array.isArray(qm?.history_weekly_full) && qm.history_weekly_full.length
      ? qm.history_weekly_full
      : (Array.isArray(qm?.history_weekly) ? qm.history_weekly : []);
    for (let i = wk.length - 1; i >= 1; i -= 1) {
      const cur = wk[i];
      const prev = wk[i - 1];
      if (cur?.[10] === targetCode && prev?.[10] && prev[10] !== targetCode && /^\d{4}-\d{2}-\d{2}$/.test(String(cur[0] || ""))) {
        return { date: String(cur[0]).slice(0, 10), type: targetCode === "G" ? "B1" : "C", quad: targetCode, label: "" };
      }
    }
    return null;
  }

  function calcRemainingTranches(doneN, remCash, totalBudget, targetTranches) {
    if (!(remCash > 1e-6) || !(totalBudget > 0) || !(targetTranches > 0)) return 0;
    if (doneN <= 0) return targetTranches;
    const byCap = Math.ceil(remCash / (totalBudget * 0.255));
    return Math.max(1, targetTranches - doneN, byCap);
  }

  function usTodayIso() {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  }

  function bjTodayIso() {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date());
  }

  /* ========================================================================
   * 3. 核心业务计算模型（V3.2 / SMH / 建仓双通道）
   * ======================================================================== */
  function trendStatusMeta(row) {
    if (!row || !Number.isFinite(row.deviation)) {
      return { label: "待核", color: "var(--muted)", tone: "plain" };
    }
    if (row.deviation >= 2) {
      return { label: "站上+2%趋势线", color: "var(--ok)", tone: "ok" };
    }
    if (row.repair) {
      return { label: "均线下修复", color: "var(--brand)", tone: "ok" };
    }
    if (row.deviation >= -2) {
      return { label: "±2%缓冲区", color: "var(--warn)", tone: "warn" };
    }
    return { label: "均线下偏弱", color: "var(--danger)", tone: "danger" };
  }

  function computeV32Decision(symbol) {
    const qqq = state.snapshot?.readings?.QQQ;
    const plan = qqq?.financing_plan;
    const weekly = qqq?.weekly?.at(-1);
    const close = qqq?.close;
    const fState = getFinancingState();
    const pos = fState.positions?.[symbol] || { status: "flat", cap: 0 };
    const entry = symbol === "QQQ" ? plan?.usd : plan?.etfs?.[symbol];
    const macro = plan?.macro || {};
    const prem = entry?.premium;
    const liveEtfQuote = symbol !== "QQQ" ? state.snapshot?.etfs?.funds?.[symbol] : null;

    let actionTitle = "等待更新";
    let capText = "—";
    let tone = "plain";
    let reason = "等待最新公开周检数据。";

    if (plan && weekly) {
      if (!plan.keep) {
        capText = "0%";
        tone = "danger";
        if (pos.status === "held") {
          actionTitle = "结清融资，保留底仓";
          reason = "周检未通过。卖券还清融资本息，剩余份额并入现货底仓。";
        } else {
          actionTitle = "暂不融资，保留现货";
          const volWhy = weekly.vol_ok === false ? `波动率 ${fmtPct(weekly.volatility, false, 1)} 达到 30% 上限` : "趋势跌破持有线且未触发修复";
          reason = `${volWhy}。本周不借钱加仓，已持有的现货不受影响。`;
        }
      } else if (pos.status === "held") {
        capText = pos.cap ? `${Math.round(pos.cap * 100)}%` : "持有";
        tone = "ok";
        actionTitle = "维持现有融资";
        reason = "周检仍满足持有条件。信用变化只影响新开的融资。";
      } else if (!plan.start) {
        capText = "0%";
        tone = "warn";
        actionTitle = "暂不新增融资";
        reason = "处于 200 日线 ±2% 缓冲带，仅允许已有融资继续持有。";
      } else if (macro.state !== "green" && macro.state !== "red") {
        capText = "待核";
        tone = "warn";
        actionTitle = "等信用数据更新";
        reason = "信用利差或金融条件待确认，暂不新增融资。";
      } else if (entry?.status === "ready" && Number.isFinite(entry.cap)) {
        capText = `${Math.round(entry.cap * 100)}%`;
        tone = entry.cap > 0 ? "ok" : "warn";
        actionTitle = entry.cap > 0 ? "可以新开融资" : "溢价过高，暂不融资";
        reason = entry.reason || "满足 V3.2 机械开仓条件。";
      } else {
        capText = "0%";
        tone = "warn";
        actionTitle = "暂缓融资";
        reason = entry?.reason || "等待标的开仓条件确认。";
      }
    }

    return {
      symbol,
      symbolLabel: V32_ETF_NAMES[symbol] || symbol,
      qqq, plan, weekly, close, pos, entry, macro, prem, liveEtfQuote,
      actionTitle, capText, tone, reason,
      trendMeta: trendStatusMeta(weekly),
      closeTrendMeta: trendStatusMeta(close),
    };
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

  function computeEntryContext(scope = null, ledger = ensureQqqmStore(scope)) {
    const qm = state.snapshot?.qqqm_system || {};
    const dh = qm.data_health || {};
    const core = qm.qqqm || {};
    const lock = qm.weekly_lock || {};
    const live = qm.live_preview || {};
    const cn = qm.cn_etfs || {};
    const cnItems = Array.isArray(cn.items) ? cn.items : [];
    const { store, book } = ledger;
    const isRmb = book.market === "cn_etf_rmb";

    const pickedCn = isRmb
      ? (cnItems.find((x) => x.code === book.etfCode) || cnItems.find((x) => x.is_cheapest) || cnItems.find((x) => x.tradable) || cnItems[0] || null)
      : null;
    const cheapestCn = cnItems.find(x => x.is_cheapest && x.tradable && Number.isFinite(x.est_prem_pct)) || null;
    const usdPrice = Number(live.price) || Number(core.close) || 0;
    const refPrice = isRmb ? (Number(pickedCn?.price) || 0) : usdPrice;

    // 节奏状态判定（与后端 V3.3 保持一致）
    const macroState = dh.macro_state || qm.factors?.macro_state || "stale";
    const lockCode = lock.locked_regime_code || qm.towers?.regime?.code || "R";
    const isPaused = qm.stale === true || dh.ok !== true || lockCode === "P";
    const isDefense = lockCode === "R" || lockCode === "P";
    const targetTranches = isDefense ? 7 : 4;
    const stepDays = isDefense ? 20 : 10;

    // 账本资金与已完成笔数统计
    const fills = Array.isArray(book.fills) ? [...book.fills].sort((a, b) => String(a.date || "").localeCompare(String(b.date || ""))) : [];
    const priceByCode = {};
    cnItems.forEach((it) => { if (Number.isFinite(it.price) && it.price > 0) priceByCode[it.code] = it.price; });

    let spent = 0;
    let totalShares = 0;
    let marketVal = 0;
    let hasAllPrices = fills.length > 0;
    for (const f of fills) {
      const sh = Number(f.shares) || 0;
      const px = Number(f.fillPrice) || 0;
      spent += sh * px;
      totalShares += sh;
      const symPx = isRmb ? priceByCode[f.symbol] : usdPrice;
      if (Number.isFinite(symPx) && symPx > 0) marketVal += sh * symPx;
      else hasAllPrices = false;
    }
    const budget = Math.max(0, Number(book.amount) || 0);
    const remCash = Math.max(0, budget - spent);
    const overSpent = Math.max(0, spent - budget);
    const avgFill = totalShares > 0 ? spent / totalShares : 0;
    const pnl = hasAllPrices ? marketVal - spent : null;
    const pnlPct = hasAllPrices && spent > 0 ? (pnl / spent) * 100 : null;
    const progressPct = budget > 0 ? Math.min(100, (spent / budget) * 100) : 0;

    // 默认短债利率（优先用户自定义 > 账本记录 > 系统默认）
    const sysDefRf = isRmb ? (Number(cn.default_rf_pct) || 1.5) : (Number(qm.factors?.rf_rate_pct) || 3.88);
    const rfRaw = book.rfRate;
    const rfPct = (rfRaw !== null && rfRaw !== undefined && rfRaw !== "" && Number.isFinite(Number(rfRaw)) && Number(rfRaw) >= 0) ? Number(rfRaw) : sysDefRf;
    const rfDec = rfPct / 100;

    // 使用与桌面端 v2-qqqm.js 100% 逐行同构的锚点与剩余排期公式
    const marketToday = isRmb ? bjTodayIso() : usTodayIso();
    const marketRefCloseDay = isRmb ? (cn.quote_day || marketToday) : (qm.as_of || marketToday);
    const firstFillDate = fills.length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(String(fills[0].date || "")) ? String(fills[0].date).slice(0, 10) : null;
    const lastFillDate = fills.length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(String(fills[fills.length - 1].date || "")) ? String(fills[fills.length - 1].date).slice(0, 10) : null;
    const validPlanStart = book.planStartDate && /^\d{4}-\d{2}-\d{2}$/.test(book.planStartDate) ? book.planStartDate : null;
    // 核心对齐：已有成交时严格以首笔成交日为启动锚点、以最近成交日为后续顺延起点；
    // 0 笔且未自定锚点的新账本若遇盘后/周末，则顺延至最近可交易日预演，避免把模拟首笔误标成「已到期·待核」。
    const defaultOpenDay = (/^\d{4}-\d{2}-\d{2}$/.test(marketRefCloseDay) && marketRefCloseDay >= marketToday)
      ? marketRefCloseDay
      : addTradingDays(marketToday, 0, isRmb);
    const effectiveStart = firstFillDate || validPlanStart || defaultOpenDay;
    const anchorDate = fills.length > 0 ? (lastFillDate || effectiveStart) : effectiveStart;
    const doneN = fills.length;
    const remSchedule = [];
    let totalInterest = 0;
    const lot = isRmb ? 100 : 1;
    const baseRem = (overSpent <= 0.005 && remCash >= 0.05 && refPrice > 0)
      ? calcRemainingTranches(doneN, remCash, budget, targetTranches)
      : 0;

    // 切灯衔接校验（方案 A，经 27 年配对回测与 33 次独立 R→G 事件检验优于重置冷静期）：
    // 若上笔成交后发生过周五切灯，且距上笔成交已满新档步长，则下一笔夹逼到「切灯后首个交易日」，
    // 后续笔数从该执行日按新步长顺延——避免回溯标成「已到期·待核」误导为漏单。
    const lastSwitch = !isPaused ? resolveLastRegimeSwitch(qm, lockCode) : null;
    const lastSwitchDate = lastSwitch?.date || null;
    const switchedAfterFill = Boolean(doneN > 0 && lastFillDate && lastSwitchDate && lastSwitchDate > lastFillDate && !isPaused);
    const tdSinceLastFillAtSwitch = switchedAfterFill ? countTradingDays(lastFillDate, lastSwitchDate, isRmb) : 0;
    const switchNextDate = switchedAfterFill ? addTradingDays(lastSwitchDate, 1, isRmb) : null;
    const rawFirstDate = switchedAfterFill && stepDays > 0 ? addTradingDays(anchorDate, stepDays, isRmb) : null;
    const isSwitchClamp = Boolean(switchedAfterFill && stepDays > 0 && tdSinceLastFillAtSwitch >= stepDays && rawFirstDate < switchNextDate);
    const switchNote = isSwitchClamp
      ? `${shortDay(lastSwitchDate)} 转为${isDefense ? "防守" : "常规"}节奏。距上笔已满 ${tdSinceLastFillAtSwitch} 个交易日，达到 ${stepDays} 日间隔，顺延到切换后的首个交易日。`
      : (switchedAfterFill
        ? `${lastSwitchDate.slice(5)} 切换至${isDefense ? "防守 24 周慢接" : "绿灯 6 周顺风"}，已按每 ${stepDays} 交易日重算排期`
        : "");

    const calcLegTiming = (k) => {
      if (isSwitchClamp) {
        const execDate = k === 0 ? switchNextDate : addTradingDays(switchNextDate, k * stepDays, isRmb);
        const tdWait = countTradingDays(lastSwitchDate, execDate, isRmb);
        return { execDate, tdWait, isSwitchTriggered: k === 0 };
      }
      const tdWait = doneN === 0 ? k * stepDays : (k + 1) * stepDays;
      const execDate = addTradingDays(anchorDate, tdWait, isRmb);
      return { execDate, tdWait, isSwitchTriggered: false };
    };

    if (!isPaused && baseRem > 0) {
      if (isRmb) {
        const minLotCost = Math.ceil(refPrice * 1000 - 1e-8) / 10;
        const totalLots = minLotCost > 0 ? Math.floor((remCash + 1e-8) / minLotCost) : 0;
        const remCount = totalLots > 0 ? Math.max(1, Math.min(baseRem, totalLots)) : 0;
        let lotsLeft = totalLots;
        for (let k = 0; k < remCount; k += 1) {
          const legsAfter = remCount - 1 - k;
          let lots;
          if (k === remCount - 1) {
            lots = lotsLeft;
          } else {
            const firstPct = isDefense ? 0.16 : 0.25;
            const w = doneN === 0
              ? (k === 0 ? firstPct : (1 - firstPct) / Math.max(1, remCount - 1))
              : 1 / remCount;
            const targetLots = Math.round(totalLots * w);
            lots = Math.max(1, Math.min(lotsLeft - legsAfter, targetLots));
          }
          lotsLeft -= lots;
          if (lots <= 0) continue;
          const wholeSh = lots * 100;
          const trCash = +(wholeSh * refPrice).toFixed(2);
          const { execDate, tdWait, isSwitchTriggered } = calcLegTiming(k);
          const waitCalDays = Math.round((tdWait / 5) * 7);
          const estInterest = tdWait > 0 ? trCash * rfDec * (waitCalDays / 365) : 0;
          totalInterest += estInterest;
          remSchedule.push({
            seq: doneN + k + 1,
            amount: trCash,
            pctOfTotal: budget > 0 ? (trCash / budget) * 100 : 0,
            tdWait,
            execDate,
            isSwitchTriggered,
            isDue: execDate < marketToday,
            isTodayDue: execDate === marketToday,
            exactSh: wholeSh,
            wholeSh,
            lotCount: lots,
            oddCash: 0,
            estInterest,
            symbol: pickedCn?.code || book.etfCode,
          });
        }
      } else {
        const firstPct = isDefense ? 0.16 : 0.25;
        let allocatedSoFar = 0;
        for (let k = 0; k < baseRem; k += 1) {
          let trCash;
          if (doneN === 0) {
            const w = k === 0 ? firstPct : (1 - firstPct) / Math.max(1, baseRem - 1);
            trCash = k === baseRem - 1
              ? Math.max(0, +(remCash - allocatedSoFar).toFixed(2))
              : Math.floor(remCash * w * 100) / 100;
          } else {
            trCash = k === baseRem - 1
              ? Math.max(0, +(remCash - allocatedSoFar).toFixed(2))
              : Math.floor((remCash / baseRem) * 100) / 100;
          }
          allocatedSoFar = +(allocatedSoFar + trCash).toFixed(2);
          const exactSh = refPrice > 0 ? trCash / refPrice : 0;
          if (trCash < 0.05 || exactSh < 0.01) continue;
          const { execDate, tdWait, isSwitchTriggered } = calcLegTiming(k);
          const waitCalDays = Math.round((tdWait / 5) * 7);
          const estInterest = tdWait > 0 ? trCash * rfDec * (waitCalDays / 365) : 0;
          totalInterest += estInterest;
          remSchedule.push({
            seq: doneN + k + 1,
            amount: trCash,
            pctOfTotal: budget > 0 ? (trCash / budget) * 100 : 0,
            tdWait,
            execDate,
            isSwitchTriggered,
            isDue: execDate < marketToday,
            isTodayDue: execDate === marketToday,
            exactSh,
            wholeSh: Math.floor(exactSh),
            lotCount: Math.floor(exactSh),
            oddCash: 0,
            estInterest,
            symbol: "QQQM",
          });
        }
      }
    }
    const remCount = remSchedule.length;

    return {
      qm, dh, core, lock, live, cn, cnItems, pickedCn, cheapestCn,
      store, book, isRmb, usdPrice, refPrice, lot,
      macroState, isPaused, isDefense, targetTranches, stepDays,
      lastSwitchDate, switchedAfterFill, isSwitchClamp, switchNote,
      regimeLabel: isPaused ? "数据待核" : (isDefense ? "防守 · 24 周 7 笔" : "常规 · 6 周 4 笔"),
      regimeTone: isPaused ? "danger" : (isDefense ? "warn" : "plain"),
      regimeBrief: isPaused
        ? "信用或行情数据待核。暂停排期，已记入的成交不变。"
        : (isDefense
          ? "触发防守条件。标准计划首笔投 16%，之后每隔 20 个交易日投 14%。"
          : "标准计划每笔投 25%，相隔 10 个交易日。"),
      fills, spent, totalShares, marketVal, avgFill, pnl, pnlPct, hasAllPrices,
      budget, remCash, overSpent, progressPct, rfPct, rfDec,
      effectiveStart, firstFillDate, lastFillDate, anchorDate, marketToday,
      remCount, remSchedule, totalInterest,
    };
  }

  function buildWechatShareText(ctx) {
    const isRmb = ctx.isRmb;
    const targetName = isRmb
      ? (ctx.pickedCn ? `${ctx.pickedCn.code} ${ctx.pickedCn.name}` : ctx.book.etfCode)
      : "美元现货 QQQM";
    const lines = [
      `【纳指 100 纯时间稳健建仓计划 · ${ctx.book.name}】`,
      `美股基准：${ctx.qm.as_of || "最新"} ｜ 通道：${isRmb ? "人民币场内 ETF" : "美元现货"}（${targetName}）`,
      `当前节奏：${ctx.isDefense ? "防守慢接 · 24周7笔按月买" : "绿灯顺风 · 6周4笔双周买"}${ctx.isPaused ? "（注：部分宏观灯号待更新确认）" : ""}`,
      `QQQM 参考：$${fmt2(ctx.usdPrice)} ｜ 距年线 ${fmtPct(ctx.core.dev200_pct, true, 1)} ｜ 双灯：${ctx.macroState === "green" ? "绿灯" : ctx.macroState === "red" ? "红灯" : "待核"}`,
      `账本进度：预算 ${fmtMoney(ctx.budget, isRmb)} ｜ 已买 ${ctx.fills.length} 笔 (${fmtMoney(ctx.spent, isRmb)}) ｜ 剩余 ${fmtMoney(ctx.remCash, isRmb)}`,
    ];
    if (isRmb && ctx.cheapestCn) {
      const saveTxt = Number.isFinite(ctx.cn.save_vs_ref_pp) && ctx.cn.save_ref_code
        ? `，较 ${ctx.cn.save_ref_code} 省 ${ctx.cn.save_vs_ref_pp.toFixed(2)}pp`
        : "";
      lines.push(
        `场内比价 · 低费率组最低溢价  ${ctx.cheapestCn.code} ${ctx.cheapestCn.name}（¥${fmt3(ctx.cheapestCn.price)}，估算溢价 ${fmtPct(ctx.cheapestCn.est_prem_pct, true, 2)}${saveTxt}，费率 ${ctx.cheapestCn.fee_pct}%）`
      );
    }
    if (ctx.remSchedule.length) {
      lines.push("", `剩余 ${ctx.remSchedule.length} 笔排期（参考价 ${isRmb ? "¥" + fmt3(ctx.refPrice) : "$" + fmt2(ctx.refPrice)}）：`);
      if (ctx.switchNote) lines.push(`  说明：${ctx.switchNote}`);
      ctx.remSchedule.forEach((tr) => {
        const qty = isRmb ? `${tr.wholeSh}股(${tr.lotCount}手)` : `约${tr.wholeSh >= 1 ? tr.wholeSh : tr.exactSh.toFixed(2)}股`;
        const tag = tr.isSwitchTriggered && !tr.isDue ? "（切灯触发）" : "";
        lines.push(`  第${tr.seq}笔｜${tr.execDate}${tag}｜${fmtMoney(tr.amount, isRmb)} (${tr.pctOfTotal.toFixed(0)}%)｜${qty}`);
      });
      lines.push(`待买闲钱放${isRmb ? "货基/银华日利 511880" : "SGOV/BIL 短债 ETF"}（按 ${ctx.rfPct.toFixed(2)}% 年化约增收 ${fmtMoney(ctx.totalInterest, isRmb)}）`);
    } else if (ctx.remCash < 1 && ctx.budget > 0) {
      lines.push("", "本轮预算已全部买入完毕，长期持有为主。");
    }
    lines.push("", "纪律提示：按美股原生双灯+200日年线定快慢，全程纯时间不猜底；仅投 3–5 年闲钱。");
    return lines.join("\n");
  }

  /* ========================================================================
   * 4. P2 核心量化模型（1:1 复刻桌面端 v2-ic-memo.js 与 v3-backtest.js 算法）
   * ======================================================================== */
  function applyBayesianShrinkage(bucket, prior, kappa = 10) {
    const isFullBase = Boolean(bucket.isFullBase);
    const neff = Number.isFinite(bucket.neff) && bucket.neff > 0 ? bucket.neff : (bucket.nRaw || 1);
    const w = isFullBase || !(kappa > 0) ? 1 : neff / (neff + kappa);
    const calcMu = (obj) => {
      if (Number.isFinite(obj.muPos) && Number.isFinite(obj.muNeg)) return { muPos: obj.muPos, muNeg: obj.muNeg };
      const p = Math.max(0, Math.min(1, (obj.wr || 0) / 100));
      return { muPos: p * Math.max(0, obj.avgWin || 0), muNeg: (1 - p) * Math.abs(obj.avgLoss || 0) };
    };
    const rawMu = calcMu(bucket);
    const baseMu = calcMu(prior);
    const rawEv = Number.isFinite(bucket.ev) ? bucket.ev : (rawMu.muPos - rawMu.muNeg);
    const sMuPos = w * rawMu.muPos + (1 - w) * baseMu.muPos;
    const sMuNeg = w * rawMu.muNeg + (1 - w) * baseMu.muNeg;
    const shrunkEv = isFullBase ? rawEv : (sMuPos - sMuNeg);
    const shrunkWr = isFullBase ? bucket.wr : (w * bucket.wr + (1 - w) * prior.wr);
    const shrunkOmega = sMuNeg > 1e-9 ? sMuPos / sMuNeg : (sMuPos > 0 ? null : 0);
    const shrunkP20 = isFullBase ? bucket.p20 : (w * bucket.p20 + (1 - w) * prior.p20);
    const shrunkP50 = isFullBase ? bucket.p50 : (w * bucket.p50 + (1 - w) * prior.p50);
    const shrunkP80 = isFullBase ? bucket.p80 : (w * bucket.p80 + (1 - w) * prior.p80);
    const tailRatio = shrunkP20 < -0.5 ? Math.max(0, shrunkP80) / Math.abs(shrunkP20) : (shrunkP80 > 0 ? null : 0);
    return {
      isFullBase, nRaw: bucket.nRaw || neff, nRawUnit: bucket.nRawUnit || "轮",
      neff: Number(neff.toFixed(1)), neffUnit: bucket.neffUnit || "轮",
      shrinkWeight: Number(w.toFixed(3)),
      evVal: Number(shrunkEv.toFixed(2)), wr: Number(shrunkWr.toFixed(1)),
      omega: shrunkOmega !== null ? Number(shrunkOmega.toFixed(2)) : null,
      p20: Number(shrunkP20.toFixed(1)), p50: Number(shrunkP50.toFixed(1)), p80: Number(shrunkP80.toFixed(1)),
      tailRatio: tailRatio !== null ? Number(tailRatio.toFixed(2)) : null,
      p20Positive: shrunkP20 >= 0,
      muPos: Number(sMuPos.toFixed(2)), muNeg: Number(sMuNeg.toFixed(2)),
      rawEv: Number(rawEv.toFixed(2)),
      priorEv: Number((Number.isFinite(prior.ev) ? prior.ev : (baseMu.muPos - baseMu.muNeg)).toFixed(2)),
    };
  }

  function buildDynamicEvCards(snapshot) {
    const qqq = snapshot?.readings?.QQQ || {};
    const latest = qqq.weekly?.at(-1) || qqq.history?.at(-1) || {};
    const dev200 = latest.deviation;
    const vol20 = latest.volatility;
    const v32State = latest.state || "";

    // 1. 账户 A · 两融 V3.2
    const v32Prior = { ev: 5.06, wr: 59.2, avgWin: 10.65, avgLoss: -3.02, muPos: 6.30, muNeg: 1.24, p20: -2.9, p50: 0.85, p80: 12.3 };
    let v32Regime = "等待周检读数", v32Action = "等待本周收盘数据。", v32Tone = "plain";
    let v32Bucket = { ...v32Prior, nRaw: 71, neff: 71, nRawUnit: "轮", neffUnit: "独立轮", isFullBase: true };

    if ((Number.isFinite(vol20) && vol20 >= 30) || v32State === "关") {
      const hv = Number.isFinite(vol20) && vol20 >= 30;
      v32Regime = hv ? `波动率 ${vol20.toFixed(1)}%` : `趋势未达标 ${fmtPct(dev200, true, 1)}`;
      v32Action = "下方统计取自历史开仓轮次，本周不计入。";
      v32Tone = "danger";
    } else if (v32State === "可开" && Number.isFinite(dev200) && dev200 >= 12) {
      v32Regime = `高于均线 ${dev200.toFixed(1)}%`;
      v32Action = "高位规则将新开额度降至 35%，已有融资不变。";
      v32Tone = "warn";
      v32Bucket = { ev: 0.50, wr: 47.1, avgWin: 4.76, avgLoss: -3.29, muPos: 2.24, muNeg: 1.74, p20: -3.6, p50: -0.45, p80: 3.1, nRaw: 17, neff: 17, nRawUnit: "轮", neffUnit: "独立轮", isFullBase: false };
    } else if (v32State === "可开" && (latest.repair || (Number.isFinite(dev200) && dev200 < 0))) {
      v32Regime = `深跌后修复 (${fmtPct(dev200, true, 1)})`;
      v32Action = "修复档基础上限 75%，信用预警时降至 55%。";
      v32Tone = "ok";
      v32Bucket = { ev: 7.85, wr: 75.0, avgWin: 10.78, avgLoss: -0.93, muPos: 8.08, muNeg: 0.23, p20: -0.2, p50: 1.24, p80: 14.0, nRaw: 20, neff: 20, nRawUnit: "轮", neffUnit: "独立轮", isFullBase: false };
    } else if (v32State) {
      v32Regime = `常规趋势区间 (${fmtPct(dev200, true, 1)})`;
      v32Action = v32State === "持有不新开" ? "只允许持有已有融资。" : "趋势档基础上限 65%，信用预警时降至 45%。";
      v32Tone = "ok";
      v32Bucket = { ev: 4.99, wr: 63.6, avgWin: 9.70, avgLoss: -3.25, muPos: 6.17, muNeg: 1.18, p20: -2.2, p50: 1.79, p80: 12.8, nRaw: 44, neff: 44, nRawUnit: "轮", neffUnit: "独立轮", isFullBase: false };
    }
    const v32Viz = { ...applyBayesianShrinkage(v32Bucket, v32Prior, 10), tone: v32Tone, vol20 };

    // 2. 账户 B · 建仓 V3.3（QQQM / 国内纳指 ETF）
    const qSys = snapshot?.qqqm_system || {};
    const qOdds = reading(qSys.towers?.odds_score);
    const qMode = qSys.stale === true || qSys.data_health?.ok !== true
      ? "P" : qSys.weekly_lock?.locked_regime_code || qSys.towers?.regime?.code || "P";
    const qPrior = { ev: 12.28, wr: 78.8, avgWin: 21.33, avgLoss: -21.34, p20: -1.2, p50: 14.4, p80: 28.2 };
    let qRegime = "待刷新", qAction = "排期以周检结果为准。", qTone = "plain";
    let qBucket = { ...qPrior, nRaw: 1405, neff: 27.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: true };

    if (qMode === "G") {
      qRegime = "常规 · 6 周 4 笔";
      qAction = "标准计划每笔 25%，相隔 10 个交易日。";
      qTone = "ok";
      qBucket = { ev: 18.36, wr: 86.8, avgWin: 23.33, avgLoss: -14.39, p20: 4.2, p50: 20.0, p80: 29.3, nRaw: 736, neff: 14.2, nRawUnit: "周", neffUnit: "独立年", isFullBase: false };
    } else if (qMode === "R" && Number.isFinite(qOdds) && qOdds >= 65) {
      qRegime = "防守 · 深度回调";
      qAction = "标准计划首笔 16%，此后每 20 个交易日投 14%。";
      qTone = "warn";
      qBucket = { ev: 12.30, wr: 71.9, avgWin: 27.33, avgLoss: -26.19, p20: -17.0, p50: 20.2, p80: 35.5, nRaw: 235, neff: 4.5, nRawUnit: "周", neffUnit: "独立年", isFullBase: false };
    } else if (qMode === "R" && Number.isFinite(qOdds) && qOdds < 45) {
      qRegime = "防守 · 高位破位";
      qAction = "防守期分七笔投入，间隔 20 个交易日。";
      qTone = "danger";
      qBucket = { ev: -0.43, wr: 66.3, avgWin: 12.65, avgLoss: -26.15, p20: -20.2, p50: 5.3, p80: 14.4, nRaw: 347, neff: 6.7, nRawUnit: "周", neffUnit: "独立年", isFullBase: false };
    } else if (qMode === "R" && Number.isFinite(qOdds)) {
      qRegime = "防守 · 中度回调";
      qAction = "24 周分 7 笔，每隔 20 个交易日买一笔。";
      qTone = "warn";
      qBucket = { ev: 14.29, wr: 80.5, avgWin: 20.88, avgLoss: -12.85, p20: 3.5, p50: 15.8, p80: 31.4, nRaw: 87, neff: 3.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: false };
    } else if (qMode === "R") {
      qRegime = "防守 · 评分待核";
      qAction = "24 周分 7 笔，每隔 20 个交易日买一笔。";
      qTone = "warn";
    } else if (qMode === "P") {
      const pCode = qSys.weekly_lock?.daily_preview_code;
      const pNote = pCode === "G" ? "日频参考绿灯" : pCode === "R" ? "日频参考防守" : "待双灯恢复";
      qRegime = `数据待核（${pNote}）`;
      qAction = "排期暂停，暂列全期历史均值。";
      qTone = "warn";
    }
    const qViz = { ...applyBayesianShrinkage(qBucket, qPrior, 6), tone: qTone, oddsScore: qOdds };

    // 3. 账户 B · SMH（20% 税口径）
    const sm = snapshot?.semiconductor?.metrics || {};
    const sSig = snapshot?.semiconductor?.signal?.state || "";
    const sDev = reading(sm.dev200);
    const sDd = reading(sm.dd_252 ?? sm.dd_ath);
    const sVol = reading(sm.vol20);
    const sPrior = { ev: 19.61, wr: 68.7, avgWin: 36.80, avgLoss: -18.12, muPos: 25.28, muNeg: 5.67, p20: -8.9, p50: 18.2, p80: 47.4 };
    let sRegime = "待刷新", sAction = "数据待更新。", sTone = "plain";
    let sBucket = { ...sPrior, nRaw: 1228, neff: 25.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: true };

    if (Number.isFinite(sVol) && sVol >= 45 && Number.isFinite(sDd) && sDd <= -25) {
      sRegime = `深跌 · 波动率 ${sVol.toFixed(1)}%`;
      sAction = "波动率须低于 45%，并满足其余四项回补条件。";
      sTone = "warn";
      sBucket = { ev: 29.47, wr: 71.4, avgWin: 55.95, avgLoss: -36.64, muPos: 39.95, muNeg: 10.48, p20: -35.2, p50: 41.7, p80: 66.2, nRaw: 112, neff: 6.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: false };
    } else if (Number.isFinite(sDev) && sDev >= 40) {
      sRegime = `高于长期均线 (+${sDev.toFixed(1)}%)`;
      sAction = "核对美元账户实际权重、目标和税费。";
      sTone = "danger";
      sBucket = { ev: 13.49, wr: 62.7, avgWin: 31.08, avgLoss: -16.09, muPos: 19.49, muNeg: 6.00, p20: -16.0, p50: 6.2, p80: 43.6, nRaw: 51, neff: 6.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: false };
    } else if (sSig === "blue") {
      sRegime = `企稳 · 波动率 ${fmtPct(sVol, false, 1)}`;
      sAction = "低于目标时，按差额分步回补。";
      sTone = "ok";
      sBucket = { ev: 27.88, wr: 79.7, avgWin: 41.68, avgLoss: -26.26, muPos: 33.22, muNeg: 5.33, p20: 0.0, p50: 30.3, p80: 57.2, nRaw: 64, neff: 6.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: false };
    } else if (Number.isFinite(sDev) && sDev >= 5) {
      sRegime = `高于长期均线 (+${sDev.toFixed(1)}%)`;
      sAction = "按实际持仓占比复核超配部分。";
      sTone = "ok";
      sBucket = { ev: 21.00, wr: 69.2, avgWin: 36.40, avgLoss: -13.60, muPos: 25.19, muNeg: 4.19, p20: -6.4, p50: 22.0, p80: 46.2, nRaw: 613, neff: 20.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: false };
    } else if (Number.isFinite(sDev)) {
      sRegime = `距长期均线 (${sDev.toFixed(1)}%)`;
      sAction = "等待波动率与均线信号。";
      sTone = "plain";
      sBucket = { ev: 15.89, wr: 66.7, avgWin: 35.01, avgLoss: -22.40, muPos: 23.35, muNeg: 7.46, p20: -13.0, p50: 13.6, p80: 43.5, nRaw: 490, neff: 20.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: false };
    }
    if (sSig === "orange") sAction = "20 日波动率未降至 45% 以下，暂停回补。";
    if (sSig === "stale") sAction = "信用数据待核，暂停回补。";
    const sViz = { ...applyBayesianShrinkage(sBucket, sPrior, 6), tone: sTone };

    return [
      { id: "v32", name: "两融 V3.2", regime: v32Regime, action: v32Action, viz: v32Viz },
      { id: "qqqm", name: "纳指建仓", regime: qRegime, action: qAction, viz: qViz },
      { id: "smh", name: "半导体 SMH", regime: sRegime, action: sAction, viz: sViz },
    ];
  }

  function buildForwardMarketLens(snapshot) {
    const qFwd = snapshot?.forward_valuation?.markets?.find?.((m) => m.symbol === "QQQ") || null;
    const fwdHist = Array.isArray(qFwd?.history) ? qFwd.history : [];
    const latestFwd = fwdHist.at(-1) || {};
    const fwdPe = Number(qFwd?.pe ?? latestFwd.pe);
    const rank5y = reading(qFwd?.rank5y ?? latestFwd.rank5y);
    const median5y = Number(qFwd?.median5y) || 24.25;
    let fullMedian = 20.4;
    if (fwdHist.length >= 20) {
      const pes = fwdHist.map((x) => Number(x?.pe)).filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
      if (pes.length) fullMedian = Number(pes[Math.floor((pes.length - 1) * 0.5)].toFixed(2));
    }
    const rawRf = Number(state.analogs?.assets?.NDX?.current?.dgs10);
    const rf10y = Number.isFinite(rawRf) && rawRf > 0 ? Number(rawRf.toFixed(2)) : null;

    let valuation = null;
    if (Number.isFinite(fwdPe) && fwdPe > 0) {
      const peTarget = Number((0.5 * fullMedian + 0.5 * median5y).toFixed(2));
      const cashYield = 1.4;
      const epsGrowth = 8.5;
      const reprice5y = Number(Math.max(-12, Math.min(12, (((peTarget / fwdPe) ** 0.2) - 1) * 100)).toFixed(1));
      const expected5y = Number((cashYield + epsGrowth + reprice5y).toFixed(1));
      const earningsYield = Number((100 / fwdPe).toFixed(2));
      const erp5y = rf10y !== null ? Number((expected5y - rf10y).toFixed(1)) : null;
      let tone = "plain", regime = "估值适中";
      if ((Number.isFinite(rank5y) && rank5y <= 15) || reprice5y >= 2.5) { tone = "ok"; regime = "估值偏低"; }
      else if ((Number.isFinite(rank5y) && rank5y >= 80) || reprice5y <= -2.5) { tone = "danger"; regime = "估值偏高"; }
      valuation = { fwdPe, rank5y, fullMedian, median5y, peTarget, cashYield, epsGrowth, reprice5y, expected5y, earningsYield, rf10y, erp5y, tone, regime };
    }

    const vs = snapshot?.vol_stress || {};
    const vix = reading(vs.series?.vix?.value);
    const vix3m = reading(vs.series?.vix3m?.value);
    const vvix = reading(vs.series?.vvix?.value);
    const ratio = Number.isFinite(reading(vs.ratio)) ? Number(vs.ratio) : (Number.isFinite(vix) && vix3m > 0 ? Number((vix / vix3m).toFixed(3)) : null);
    const qqq = snapshot?.readings?.QQQ || {};
    const rv20 = reading(qqq.history?.at(-1)?.volatility ?? qqq.weekly?.at(-1)?.volatility);

    let options = null;
    if (Number.isFinite(vix) && vix > 0) {
      const ivQqq30 = Number((vix * 1.25).toFixed(1));
      const ivQqq90 = Number.isFinite(vix3m) ? Number((vix3m * 1.25).toFixed(1)) : null;
      const volSpread = Number.isFinite(rv20) ? Number((ivQqq30 - rv20).toFixed(1)) : null;
      const inverted = ratio !== null && ratio >= 1.0;
      let tone = "plain", regime = "波动平稳";
      if ((ratio !== null && ratio >= 1.05) || (Number.isFinite(vvix) && vvix >= 115) || vix >= 32) { tone = "danger"; regime = "短期风险偏高"; }
      else if (Number.isFinite(rv20) && rv20 >= 30 && volSpread !== null && volSpread <= -8 && !inverted) { tone = "ok"; regime = "隐含波动低于实测"; }
      else if (vix < 15 && (volSpread === null || volSpread >= 2)) { tone = "warn"; regime = "波动偏低"; }
      options = { vix, vix3m, vvix, ratio, rv20: Number.isFinite(rv20) ? Number(rv20.toFixed(1)) : null, ivQqq30, ivQqq90, volSpread, inverted, tone, regime };
    }
    return { valuation, options };
  }

  function buildKellyModel(snapshot, lens, scenario = "live") {
    const qqq = snapshot?.readings?.QQQ || {};
    const latestVol = Number(qqq.history?.at(-1)?.volatility ?? qqq.weekly?.at(-1)?.volatility);
    const liveVolPct = Number((latestVol || 22.0).toFixed(1));
    const optVolPct = Number((Number(lens?.options?.ivQqq30) || 25.5).toFixed(1));
    const calmVolPct = 20.0;
    const volPct = scenario === "option" ? optVolPct : scenario === "calm" ? calmVolPct : liveVolPct;
    const val5y = Number(lens?.valuation?.expected5y);
    const muPct = Number(Math.max(6, Math.min(20, Number.isFinite(val5y) ? (0.5 * 15.5 + 0.5 * val5y) : 15.0)).toFixed(1));
    const rawRate = Number(qqq.margin?.annual_rate);
    const ratePct = Number.isFinite(rawRate) && rawRate > 0 ? Number((rawRate < 0.5 ? rawRate * 100 : rawRate).toFixed(2)) : 2.8;
    const mu = muPct / 100, r = ratePct / 100, sig = Math.max(0.05, volPct / 100), sig2 = sig * sig;

    const evalAt = (marginPct) => {
      const m = marginPct / 100, L = 1 + m;
      const gross = L * mu * 100, interest = m * r * 100, drag = 0.5 * L * L * sig2 * 100;
      return { marginPct, L: Number(L.toFixed(2)), gross, interest, drag: Number(drag.toFixed(2)), g: Number((gross - interest - drag).toFixed(2)) };
    };
    const fullKellyL = Math.max(0, (mu - r) / sig2);
    const halfKellyMarginPct = Number((0.5 * Math.max(0, fullKellyL - 1) * 100).toFixed(1));
    const safeCapPct = Math.min(75, Math.round(halfKellyMarginPct));
    const baseG = evalAt(0).g;
    const tiers = [
      { marginPct: 0, name: "0% 纯底仓" },
      { marginPct: 35, name: "35% 半档" },
      { marginPct: 65, name: "65% 趋势档" },
      { marginPct: 75, name: "75% 修复档" },
    ].map((t) => {
      const e = evalAt(t.marginPct);
      return { ...t, ...e, deltaVsBase: Number((e.g - baseG).toFixed(2)), beatsBase: e.g >= baseG };
    });
    const curve = [];
    for (let mp = 0; mp <= 150; mp += 5) curve.push(evalAt(mp));
    const t35 = tiers[1];
    const tone = (halfKellyMarginPct < 10 || t35.deltaVsBase < 0) ? "danger" : (halfKellyMarginPct < 65 ? "warn" : "ok");
    const statusBadge = tone === "danger" ? "杠杆风险偏高" : tone === "warn" ? "杠杆空间有限" : "波动较低";
    return { scenario, hasLiveVol: Boolean(latestVol), liveVolPct, optVolPct, calmVolPct, volPct, muPct, ratePct, fullKellyL: Number(fullKellyL.toFixed(2)), halfKellyMarginPct, safeCapPct, tiers, curve, tone, statusBadge };
  }

  function computeRoundPayoff(rounds) {
    const closed = (Array.isArray(rounds) ? rounds : []).filter((r) => r && r.status !== "open" && Number.isFinite(r.excess_vs_base));
    if (!closed.length) return null;
    const dayMs = 86400_000;
    const enriched = closed.map((r) => {
      const s = Date.parse(r.start_date), e = Date.parse(r.end_date);
      return { ...r, excess: r.excess_vs_base, days: Number.isFinite(s) && Number.isFinite(e) ? Math.max(0, Math.round((e - s) / dayMs)) : null };
    });
    const vals = enriched.map((r) => r.excess);
    const wins = vals.filter((v) => v > 0);
    const losses = vals.filter((v) => v <= 0);
    const n = vals.length;
    const sumPos = wins.reduce((a, b) => a + b, 0);
    const sumNeg = losses.reduce((a, b) => a + b, 0);
    const muPos = sumPos / n, muNeg = Math.abs(sumNeg) / n;
    const ev = muPos - muNeg;
    const omega = muNeg > 1e-9 ? muPos / muNeg : null;
    const sortedVals = [...vals].sort((a, b) => a - b);
    const q = (p) => {
      const idx = (sortedVals.length - 1) * p;
      const lo = Math.floor(idx), hi = Math.ceil(idx);
      return lo === hi ? sortedVals[lo] : sortedVals[lo] + (sortedVals[hi] - sortedVals[lo]) * (idx - lo);
    };
    const topN = n >= 40 ? 10 : Math.max(1, Math.ceil(n * 0.2));
    const sortedRounds = [...enriched].sort((a, b) => a.excess - b.excess).map((r, i, arr) => ({ ...r, isTopTail: i >= arr.length - topN }));
    const topSum = sortedRounds.slice(-topN).reduce((a, r) => a + r.excess, 0);
    const sumNet = sumPos + sumNeg;
    const tailN = Math.max(1, Math.floor(n * 0.1));
    return {
      total: n, winCount: wins.length, lossCount: losses.length,
      winRate: (wins.length / n) * 100,
      avgWin: wins.length ? sumPos / wins.length : 0,
      avgLoss: losses.length ? sumNeg / losses.length : 0,
      ev, omega, p20: q(0.2), p50: q(0.5), p80: q(0.8),
      cvar10: sortedVals.slice(0, tailN).reduce((a, b) => a + b, 0) / tailN,
      topN, topSum,
      topShareNetPct: sumNet > 0 ? Math.round((topSum / sumNet) * 100) : null,
      sortedRounds,
    };
  }

  const ICONS = {
    arrow: "m9 5 7 7-7 7",
    down: "m5 9 7 7 7-7",
    back: "m15 5-7 7 7 7",
    more: "M5 12h.15m6.78 0h.14m6.78 0H19",
    plus: "M12 5v14M5 12h14",
    check: "m5 12 4.5 4.5L19 7",
    expand: "M9 4H4v5m11-5h5v5M9 20H4v-5m11 5h5v-5",
    edit: "m4 16 12-12a2.83 2.83 0 0 1 4 4L8 20l-5 1 1-5Zm10-10 4 4",
    copy: "M8 10q0-2 2-2h9q2 0 2 2v9q0 2-2 2h-9q-2 0-2-2ZM16 5q0-2-2-2H5Q3 3 3 5v9q0 2 2 2",
    trash: "M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7",
    share: "M12 14V2m-4 4 4-4 4 4M7 9H5q-1 0-1 2v8q0 2 2 2h12q2 0 2-2v-8q0-2-2-2h-1",
    download: "M12 3v12m-5-5 5 5 5-5M4 16v3q0 2 2 2h12q2 0 2-2v-3",
    cloud: "M7 19h10a4.5 4.5 0 0 0 1-9 6.5 6.5 0 0 0-12.6-.7A5 5 0 0 0 7 19Z",
    refresh: "M20 11a8 8 0 1 0-2 6M20 4v7h-7",
    chart: "M3 20h18M4 15l5-6 4 4 7-9m-5 0h5v5",
    chip: "M5 5h14v14H5ZM9 9h6v6H9ZM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3M19 9h3m-3 6h3",
    book: "M6 3h13v18H6q-3 0-3-3V6q0-3 3-3Zm13 13H6q-3 0-3 3M8 7h7m-7 4h4",
    calc: "M6 2h12q2 0 2 2v16q0 2-2 2H6q-2 0-2-2V4q0-2 2-2Zm2 5h8M8 12h.1m3.85 0h.1M16 12h.1M8 17h.1m3.85 0h.1M16 17h.1",
    bars: "M5 20V11m7 9V4m7 16V8",
    file: "M5 3h9l5 5v13H5ZM14 3v6h5M9 13h6m-6 4h4",
    moon: "M20.8 14A9 9 0 0 1 10 3.2 9 9 0 1 0 20.8 14Z",
    user: "M8 8a4 4 0 1 0 8 0 4 4 0 1 0-8 0M4 20q0-6 8-6t8 6",
    lock: "M7 10V7a5 5 0 0 1 10 0v3M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2ZM12 14v3",
    info: "M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M12 12v4m0-8v.2",
    sliders: "M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0 2 2 0 0 0-4 0m6 10a2 2 0 1 0 4 0 2 2 0 0 0-4 0",
    external: "M6 18 18 6M7 6h11v11",
    eye: "M2 12s3.8-7 10-7 10 7 10 7-3.8 7-10 7-10-7-10-7Zm10 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
    eyeOff: "M3 3l18 18M10.6 10.6a3 3 0 0 0 4.2 4.2M9.9 5.2A10.7 10.7 0 0 1 12 5c6.2 0 10 7 10 7a17 17 0 0 1-3.3 4.3M6.5 6.6A17 17 0 0 0 2 12s3.8 7 10 7a10.4 10.4 0 0 0 3.7-.7",
  };
  const icon = (name, size = 20) => `<svg class="glyph glyph-${name}" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;
  const clamp = (n, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));
  const signed = (n, precision = 2, unit = "") => Number.isFinite(n)
    ? `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(precision)}${unit}` : "—";
  const stat = (label, value, detail = "", tone = "") => `
    <div class="stat"><small>${label}</small><strong class="num ${tone}">${value}</strong>${detail ? `<small>${detail}</small>` : ""}</div>`;
  const progress = (pct, cls = "") => `<div class="mini-progress ${cls}"><i style="width:${clamp(pct).toFixed(2)}%"></i></div>`;
  const canSeeCost = () => isUnlocked() && getVaultMeta().permissions?.showSemi && Number(getSemiProfile().smhAvgCost) > 0;

  function segmented(label, attr, selected, choices, extra = "") {
    return `<div class="seg-bar ${extra}" style="--items:${choices.length};--active-index:${Math.max(0, choices.findIndex(([k]) => k === selected))}" role="group" aria-label="${esc(label)}" data-segment="${attr}">
      ${choices.map(([k, l]) => `<button type="button" class="seg-btn ${k === selected ? "is-active" : ""}" aria-pressed="${k === selected}" data-${attr}="${esc(k)}">${l}</button>`).join("")}
    </div>`;
  }

  // Show the threshold itself, even when the observation is unavailable.
  function gauge(value, limit, low, high, tone, reverse = false) {
    const pos = (v) => clamp((v - low) * 100 / (high - low), 1, 99);
    return `<div class="gauge ${tone} ${reverse ? "reverse" : ""}" aria-hidden="true" style="--limit:${pos(limit)}%">
      ${Number.isFinite(value) ? `<i style="left:${pos(value)}%"></i>` : ""}
    </div>`;
  }

  function renderOwnerCard(sm, v32, meta) {
    if (!meta.unlocked || !meta.permissions?.showPersonalCard) return "";
    const count = Object.keys(readScopedQqqmRaw("self")?.books || {}).length;
    const cost = canSeeCost();
    const masked = Boolean(state.hidePrivateMoney);
    const maskAmt = (txt) => (masked ? "••••" : txt);
    const acct = v32.pos.status === "held" ? `已融资 ${v32.pos.cap ? Math.round(v32.pos.cap * 100) + "%" : ""}` : "未融资";
    const costProgress = cost && sm.avgCost > 0 ? clamp(100 * sm.close / sm.avgCost) : 0;
    return `<section class="owner-vault-card" aria-label="我的完整持仓总览">
      <div class="owner-vault-head">
        <strong>${esc(meta.ownerLabel)} <span> / 持仓</span></strong>
        <div class="owner-tools">
          <button type="button" id="today-mask-btn" aria-pressed="${masked}" aria-label="${masked ? "显示敏感金额" : "隐藏敏感金额"}">${icon(masked ? "eyeOff" : "eye", 15)} <span>${masked ? "显示" : "隐藏"}</span></button>
          <button type="button" id="today-lock-btn" aria-label="立即锁定">${icon("lock", 15)} <span id="today-lock-clock">锁定</span></button>
        </div>
      </div>
      <div class="owner-kpis">
        ${stat("家庭 SMH 占比", sm.weightFamily.toFixed(1) + "%", `总额 ${maskAmt("$" + fmt0(sm.familyTotal))}`)}
        ${stat("美元账户占比", sm.weightAcct.toFixed(1) + "%", `${maskAmt("$" + fmt0(sm.smhValue))} / ${maskAmt("$" + fmt0(sm.totalEquity))}`)}
        ${stat("SMH 浮盈亏", cost ? fmtPct(sm.pnlPct, true, 1) : "—", cost ? `成本 ${maskAmt("$" + fmt2(sm.avgCost))}` : "未设成本")}
      </div>
      ${cost ? `
        <div class="owner-progress-label">
          <span>回本进度 · 现价 $${fmt2(sm.close)}</span>
          <span>${sm.toBreakevenPct > 0 ? `距回本 +${sm.toBreakevenPct.toFixed(1)}%` : "已站上成本线"}</span>
        </div>
        ${progress(costProgress)}
      ` : `<div class="owner-return split"><span>现价 $${fmt2(sm.close)} · 卖点 1 $${fmt2(sm.sell1)}</span><span>未设成本</span></div>`}
      <div class="owner-links split"><span>${esc(v32.symbol)} ${acct} · ${count} 本账本</span>
        ${meta.permissions.showSemi ? `<button type="button" id="today-edit-semi">调整持仓 ${icon("arrow", 14)}</button>` : ""}
      </div>
    </section>`;
  }

  const shortDay = day => isIsoDay(day) ? `${Number(day.slice(5, 7))}月${Number(day.slice(8))}日` : "—";
  const creditLabel = macro => ({ green: "正常", red: "收紧" }[macro.state] || "待核");
  const isPreview = ctx => !ctx.fills.length && !isIsoDay(ctx.book.planStartDate);

  function todayPlan() {
    // Rank only personal books with an explicit start or actual fills. Browsing must not save a book.
    const current = computeEntryContext("self");
    const { store } = current;
    let first = null;
    for (const id of [store.activeBookId, ...store.bookOrder.filter(key => key !== store.activeBookId)]) {
      const book = store.books[id];
      if (!book?.fills?.length && !isIsoDay(book?.planStartDate)) continue;
      const ctx = id === store.activeBookId ? current : computeEntryContext("self", { store, book });
      const next = ctx.remSchedule[0];
      if (!first || (next && (!first.remSchedule.length || next.execDate < first.remSchedule[0].execDate))) first = ctx;
    }
    return first || current;
  }

  function planSummary(ctx) {
    const next = ctx.remSchedule[0];
    const fund = ctx.isRmb ? ctx.pickedCn?.code || ctx.book.etfCode : "QQQM";
    const cadence = `每隔 ${ctx.stepDays} 个交易日买一笔`;
    const mode = ctx.isDefense ? "防守" : "常规";
    if (ctx.isPaused) return { title: "暂停排期", note: "行情或信用数据待核", label: fund };
    if (ctx.isRmb && !ctx.pickedCn?.tradable) return { title: "先核对报价", note: `${fund} 暂无可交易报价`, label: mode };
    if (!next) return {
      title: ctx.overSpent > .005 ? "已超出预算" : ctx.remCash < .05 ? "预算已用完" : "暂无可排期份额",
      note: "查看账本与计划参数", label: fund,
    };
    if (isPreview(ctx)) {
      const full = ctx.remCount === ctx.targetTranches;
      const matches = ctx.remSchedule.every((row, i) =>
        Math.round(row.pctOfTotal) === (ctx.isDefense ? (i === 0 ? 16 : 14) : 25));
      const portion = !matches ? (ctx.isRmb ? "按整手分配" : "按份额分配")
        : ctx.isDefense ? "首笔约 16%，之后 14%" : "每笔约 25%";
      return {
        title: full ? `${(ctx.targetTranches - 1) * ctx.stepDays / 5} 周分 ${ctx.targetTranches} 笔` : `按预算可买 ${ctx.remCount} 笔`,
        label: `${mode} · 排期试算`,
        note: full ? `${cadence} · ${portion}`
          : ctx.remCount > 1 ? cadence : "以可买份额为准",
        schedule: true,
      };
    }
    const date = shortDay(next.execDate);
    const title = next.isDue ? `核对第 ${next.seq} 笔` : `${next.isTodayDue ? "今天" : date} · 第 ${next.seq} 笔`;
    const status = next.isDue ? `原定 ${date}` : next.isSwitchTriggered ? "切灯触发" : `还剩 ${ctx.remCount} 笔`;
    let note = `${cadence} · ${status}`;
    if (next.isDue && ctx.lock?.midweek_pending_switch) {
      const review = nextReviewDate(ctx.lock);
      const preview = ctx.lock.daily_preview_code === "R" ? "触防守预警" : "达顺风预览";
      note = `${status} · 周中${preview}，建议暂缓补买，待${review ? shortDay(review) : "本次复核"}收盘确认后按最新档位执行`;
    }
    return { title, note, label: `${fund} · ${mode}`, schedule: true };
  }

  function planTimeline(ctx) {
    // The schedule and its order are owned by the ledger, including odd lots and regime switches.
    const dates = ctx.remSchedule.map(({ execDate }) => execDate);
    const paid = ctx.fills.map(f => f.date).filter(isIsoDay);
    const recent = paid.slice(Math.max(0, paid.length + dates.length - 7));
    const shown = [...recent, ...dates];
    if (shown.length < 2 || !shown.every(isIsoDay)) return "";
    return `<span class="plan-dates num" data-count="${shown.length}">${shown.map((date, i) => {
      const done = i < recent.length, next = i === recent.length;
      const label = done ? "已成交" : isPreview(ctx) ? "试算" : next ? "下一笔" : "计划";
      return `<time datetime="${date}" class="${done ? "filled" : next ? "upcoming" : ""}" aria-label="${label} ${date}">
        <i aria-hidden="true">${done ? icon("check", 10) : ""}</i>${date.slice(5, 7)}/${date.slice(8)}
      </time>`;
    }).join("")}</span>`;
  }

  function semiAction(sm) {
    const stateLabel = {
      orange: "暂不加仓", red: "复核超配部分", stale: "等待信用数据",
      blue: "仅低配时回补", green: "维持仓位",
    };
    return stateLabel[sm.sig.state] || "等数据更新";
  }

  function financeCaption(v) {
    const w = v.weekly;
    if (!w || !v.plan) return "周检数据待更新";
    if (w.vol_ok === false) return `20 日波动率 ${fmtPct(w.volatility, false, 1)}，${w.volatility > 30 ? "高于" : "达到"} 30% 上限`;
    if (!v.plan.keep) return "跌破持有线，尚未满足修复条件";
    if (v.pos.status === "held") return "趋势和波动仍满足持有条件";
    if (!v.plan.start) return "未越过开仓线，也未满足修复条件";
    if (v.entry?.status === "ready" && v.entry.cap > 0) return `${v.entry.kind === "repair" ? "趋势修复" : "趋势达标"}，融资上限 ${v.capText}`;
    return v.reason;
  }

  function openDecisionSheet(kind = "volatility") {
    const v = computeV32Decision(state.v32Symbol);
    const w = v.weekly, previous = v.qqq?.weekly?.at(-2);
    const { BAA10Y: baa, NFCI: nfci } = v.macro.series || {};
    const row = (name, value) => `<div class="meta-row"><span>${esc(name)}</span><strong class="num">${esc(value)}</strong></div>`;
    let title, text, values, keys;
    if (kind === "credit") {
      title = `信用环境${creditLabel(v.macro)}`;
      text = "企业借款成本和金融条件，任一指标达到阈值都会收紧新开融资额度。已有融资仍按周检决定是否保留。";
      values = row("企业债利差 · 20 日变化", `${signed(baa?.change, 2)} 个百分点`)
        + row(`${shortDay(baa?.reference_date)} → ${shortDay(baa?.date)}`, `${fmtPct(baa?.reference_value, false)} → ${fmtPct(baa?.value, false)}`)
        + row("触发线", "+0.25 个百分点")
        + row("金融条件 · 8 周变化", signed(nfci?.change, 3))
        + row(`${shortDay(nfci?.reference_date)} → ${shortDay(nfci?.date)}`, `${signed(nfci?.reference_value, 3)} → ${signed(nfci?.value, 3)}`)
        + row("触发线", "+0.12");
      keys = ["baa10y", "nfci"];
    } else if (kind === "trend") {
      title = "价格与长期趋势";
      text = "高出 200 日均线 2% 才满足常规新开条件，低于均线 2% 则失去常规持有条件。深跌后的修复有单独规则，仍需通过波动检查。";
      values = row("周检收盘", `$${fmt2(w?.price)}`) + row("200 日均线", `$${fmt2(w?.ma200)}`)
        + row("上周 → 本周偏离", `${fmtPct(previous?.deviation)} → ${fmtPct(w?.deviation)}`)
        + row("修复条件", w ? w.repair ? "已满足" : "未满足" : "待核")
        + row("最新日收偏离", fmtPct(v.close?.deviation));
      keys = ["dev200", "repair"];
    } else {
      title = v.actionTitle;
      text = v.reason;
      values = row("上周 → 本周波动率", `${fmtPct(previous?.volatility, false)} → ${fmtPct(w?.volatility, false)}`)
        + row("波动率要求", "低于 30%")
        + (v.pos.status === "held" && v.plan?.keep
          ? row("现有融资记录", v.capText)
          : row("本周新开上限", v.capText))
        + row("距 200 日均线", fmtPct(w?.deviation)) + row("信用环境", creditLabel(v.macro))
        + row("最新日收波动率", fmtPct(v.close?.volatility, false))
        + (v.liveEtfQuote ? row(v.symbolLabel, `¥${fmt3(v.liveEtfQuote.price)}`) : "");
      keys = ["vol20", "dev200", "repair", "baa10y", "nfci"];
    }
    openSheet(title, `${v.symbolLabel} · ${w?.date || "—"} 周检`, `
      <p class="sheet-copy">${esc(text)}</p>
      <div class="meta-box">${values}</div>
      <div class="menu-list">${keys.map(key =>
        `<button type="button" class="menu-row" data-tip-key="${key}"><span>${esc(GLOSSARY_CARDS[key].title)}</span>${icon("arrow", 16)}</button>`).join("")}</div>
      ${state.detail === "v32" ? "" : '<button type="button" id="open-finance" class="btn-secondary">融资明细与记录</button>'}`);
    $("open-finance")?.addEventListener("click", () => { closeSheet(true); openDetail("v32"); });
  }

  // Use actual observations through the weekly decision date, never a midweek preview.
  function volatilityPlot(v) {
    const rows = (v.qqq?.history || []).filter(r => r.date <= v.weekly?.date).slice(-65);
    if (rows.length < 2 || rows.at(-1).date !== v.weekly.date || rows.some(r => !Number.isFinite(r.volatility))) return "";
    const values = rows.map(r => r.volatility);
    const lo = Math.min(27, ...values), hi = Math.max(33, ...values);
    const y = val => (9 + 61 * (hi - val) / (hi - lo)).toFixed(2);
    const d = values.map((n, i) => `${(3 + i * 264 / (values.length - 1)).toFixed(2)} ${y(n)}`).join(" L");
    const last = y(values.at(-1)), limit = y(30);
    const hot = values.at(-1) >= 30;
    const edge = (Number(limit) / 80).toFixed(4);
    return `<span class="vol-plot"><svg viewBox="0 0 320 80" preserveAspectRatio="none" role="img" aria-label="截至周检前 ${rows.length} 个交易日的 20 日年化波动率，虚线为 30% 上限">
      <defs>
        <linearGradient id="vol-line" x2="0" y2="1" gradientUnits="userSpaceOnUse" gradientTransform="scale(80)">
          <stop offset="${edge}" stop-color="var(--vol-high)"/><stop offset="${edge}" stop-color="var(--brand)"/>
        </linearGradient>
        <linearGradient id="vol-area" x2="0" y2="1" gradientUnits="userSpaceOnUse" gradientTransform="scale(80)">
          <stop stop-color="var(--vol-high)" stop-opacity=".24"/>
          <stop offset="${edge}" stop-color="var(--vol-high)" stop-opacity=".08"/>
          <stop offset="${edge}" stop-color="var(--brand)" stop-opacity=".15"/>
          <stop offset="1" stop-color="var(--brand)" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <path d="M${d} V80 H3 Z" fill="url(#vol-area)"/>
      <path d="M3 ${limit} H286" stroke="var(--muted)" opacity=".62" stroke-dasharray="3 4"/>
      <path d="M${d}" fill="none" stroke="url(#vol-line)" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.15" vector-effect="non-scaling-stroke"/>
      <g fill="${hot ? "var(--vol-high)" : "var(--brand)"}">
        <circle cx="267" cy="${last}" r="7" opacity=".16"/><circle cx="267" cy="${last}" r="3.4"/>
      </g>
    </svg>
    ${Math.abs(last - limit) > 18 ? `<b class="${hot ? "danger" : ""}" style="top:${last * 1.25}%">${fmtPct(values.at(-1), false, 1)}</b>` : ""}
    <b class="vol-limit" style="top:${limit * 1.25}%">30%</b></span>`;
  }

  function priceRow([symbol, name]) {
    const rows = getTrendSlice(symbol, "3m").slice(-22);
    const prices = rows.map(r => symbol === "SMH" ? r[1] : r.price);
    const last = prices.at(-1), prev = prices.at(-2);
    const change = Number.isFinite(last) && prev > 0 ? (last / prev - 1) * 100 : null;
    const lo = Math.min(...prices), hi = Math.max(...prices);
    const points = prices.length > 1 && prices.every(Number.isFinite) ? prices.map((n,i) =>
      `${(i * 86 / (prices.length-1)).toFixed(1)},${(28 - 24 * (n-lo) / (hi-lo || 1)).toFixed(1)}`).join(" ") : "";
    return `<button type="button" class="price-row" data-jump-tab="market" data-symbol="${symbol}">
      <span><b>${symbol === "^GSPC" ? "标普 500" : symbol}</b><small>${name}</small></span>
      <svg viewBox="0 0 86 30" aria-hidden="true">${points ? `<polyline points="${points}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>` : ""}</svg>
      <span class="num"><b>${fmt2(last)}</b><small class="${change > 0 ? "ok" : change < 0 ? "danger" : ""}">${fmtPct(change)}</small></span>
    </button>`;
  }

  function reviewTransition(ctx) {
    const { lock, qm } = ctx;
    if (ctx.isPaused) return "行情或信用数据待核";
    const history = qm.history_weekly_full?.length ? qm.history_weekly_full : qm.history_weekly || [];
    const i = history.findIndex(r => r[0] === lock.lock_date);
    const current = lock.locked_regime_code;
    const prior = i > 0 && history[i][10] === current ? history[i - 1][10] : null;
    if (current === "G" && prior === "R") return "建仓由防守转为常规";
    if (current === "R" && prior === "G") return "建仓由常规转为防守";
    if (prior === "P") return "恢复建仓排期";
    return ctx.isDefense ? "按防守节奏建仓" : "按常规节奏建仓";
  }

  function nextReviewDate(lock) {
    const day = lock.next_review_date;
    return isIsoDay(day) && day >= usTodayIso() ? day : null;
  }

  function reviewRow(ctx) {
    const { lock } = ctx;
    const next = nextReviewDate(lock);
    const date = next || lock.lock_date;
    if (!isIsoDay(date)) return "";
    const note = isIsoDay(lock.lock_date) && next ? shortDay(lock.lock_date) + " · " : "";
    return `<button type="button" class="menu-row review-row" id="today-review" aria-haspopup="dialog">
      <time datetime="${date}"><span>${Number(date.slice(5, 7))} 月</span>${Number(date.slice(8))}</time>
      <span>${next ? "下次建仓周检" : "最近建仓周检"}<small>${note}${reviewTransition(ctx)}</small></span>${icon("arrow", 16)}
    </button>`;
  }

  function openPaceSheet(ctx) {
    const first = ctx.firstFillDate ? ctx.firstFillDate + " · 已锁定"
      : ctx.isPaused ? "暂停" : ctx.remSchedule[0]?.execDate || "暂无排期";
    const dev = ctx.lock.locked_dev200_pct;
    const credit = ({ green: "正常", red: "预警" })[ctx.macroState] || "待核";
    const review = nextReviewDate(ctx.lock);
    const day = review ? new Date(review + "T12:00:00Z").getUTCDay() : null;
    const weekday = review ? "周" + "日一二三四五六"[day] : "";
    const reviewLabel = !review ? "待更新" : day === 5 ? review : `${review}（${weekday}·节假日提前）`;
    const pending = !ctx.isPaused && ctx.lock.midweek_pending_switch;
    const preview = ctx.lock.daily_preview_code === "R" ? "盘后触防守" : "盘后达顺风";
    const confirmText = review ? `待 ${shortDay(review)} ${weekday}确认` : "待复核日期更新";
    const row = (name, value) => `<div class="meta-row"><span>${name}</span><strong>${esc(value)}</strong></div>`;
    openSheet(ctx.regimeLabel, "纳指建仓 · 美东收盘后周检", `<p class="sheet-copy">${esc(ctx.regimeBrief)}</p>
      <div class="meta-box">
        ${row("最近周检", ctx.lock.lock_date || "—")}
        ${row("建仓变化", reviewTransition(ctx))}
        ${row("QQQM 距 200 日线", fmtPct(dev))}
        ${row("信用环境", credit)}
        ${row("下次复核", reviewLabel)}
        ${pending ? row("周中预览", `${preview}（${confirmText}）`) : ""}
      </div>
      ${pending ? '<p class="note">周中不闪切。若原定计划日漏买且遇周中反向预警，建议暂缓补买，待本次复核收盘确认后再按最新档位执行。</p>' : ""}
      <div class="meta-box">
        ${row(isPreview(ctx) ? "试算首笔" : "首笔日期", first)}
        ${row("最近成交", ctx.lastFillDate || "—")}
        ${row("排期间隔", ctx.isPaused ? "暂停" : `${ctx.stepDays} 个交易日`)}
      </div>${ctx.switchNote ? `<p class="note">${esc(ctx.switchNote)}</p>` : ""}`);
  }

  function renderTodayTab() {
    const v = computeV32Decision(state.v32Symbol);
    const sm = computeSemiSummary(), ctx = todayPlan();
    const plan = planSummary(ctx);
    const smReason = sm.sig.state === "orange" ? `20 日波动率 ${fmtPct(sm.m.vol20, false, 1)} · 上限 45%`
      : sm.sig.state === "red" ? "股价已高出 200 日线至少 40%" : sm.sig.state === "stale" ? "信用数据待核"
      : Number.isFinite(sm.m.dev200) ? `距 200 日线 ${fmtPct(sm.m.dev200)}` : "等待行情";
    return `<div class="stack today-view">
      <div class="day-focus">
        <section class="card week-card">
          <button type="button" class="week-title split" data-detail="v32">
            <span>纳指融资 · ${esc(v.symbol)}</span><span>${shortDay(v.weekly?.date)} 周检 ${icon("arrow", 15)}</span>
          </button>
          <button type="button" id="brief-info" class="focus-plot">
            <strong>${esc(v.actionTitle)}</strong><span>${esc(financeCaption(v))}</span>
            ${v.weekly?.vol_ok === true && v.plan ? `<small>20 日波动率 ${fmtPct(v.weekly.volatility, false, 1)} · 上限 30%</small>` : ""}
            ${volatilityPlot(v)}
          </button>
          <div class="week-signals">
            <button type="button" data-signal="trend">距 200 日线 <b>${fmtPct(v.weekly?.deviation)}</b> ${icon("arrow", 13)}</button>
            <button type="button" data-signal="credit">信用环境 <b class="${v.macro.state === "green" ? "ok" : v.macro.state === "red" ? "danger" : ""}">${creditLabel(v.macro)}</b> ${icon("arrow", 13)}</button>
          </div>
        </section>
        <section class="card plan-rows${plan.schedule ? " with-dates" : ""}">
          <button type="button" class="plan-row" id="today-plan" data-book="${esc(ctx.book.id)}" data-channel="${esc(ctx.book.market)}">
            <span class="plan-label split"><span>纳指建仓</span><small>${esc(plan.label)} ${icon("arrow", 15)}</small></span>
            <strong>${esc(plan.title)}</strong>
            <span class="plan-reason">${esc(plan.note)}</span>
            ${plan.schedule ? planTimeline(ctx) : ""}
          </button>
          <button type="button" class="plan-row semi-row" data-detail="semi">
            <span class="plan-label">半导体 · SMH</span>
            <strong>${esc(semiAction(sm))}</strong>
            <span class="plan-reason">${esc(smReason)}</span>
            ${sm.checklist.length ? `<span class="semi-count">
              <span>回补条件</span><b>${sm.passedCount}<small> / ${sm.checklist.length}</small></b>
              <span class="condition-marks" aria-hidden="true">${sm.checklist.map(c => `<i class="${c.passed ? "met" : ""}"></i>`).join("")}</span>
            </span>` : ""}
            ${icon("arrow", 15)}
          </button>
        </section>
      </div>
      ${renderOwnerCard(sm, v, getVaultMeta())}
      <div class="menu-list day-notes">
        ${reviewRow(ctx)}
        ${menuRow("book", "决策日志", 'data-detail="journal"')}
      </div>
    </div>`;
  }

  function menuRow(name, title, attr, detail = "", cls = "") {
    return `<button type="button" class="menu-row ${cls}" ${attr}>
      ${icon(name, 21)}<span>${esc(title)}${detail ? `<small>${esc(detail)}</small>` : ""}</span>${icon("arrow", 16)}
    </button>`;
  }

  function bookOwnerLine(meta, member, sync) {
    if (!meta.unlocked) {
      const status = { local: "已存本机", syncing: "同步中", synced: "云端已同步", conflict: "两端不同 · 保留本机", error: "同步失败" };
      return `<button type="button" class="ledger-owner" id="btn-guest-profile">
        ${icon("user", 16)}<span>${esc(sync.nickname)} · 昵称与找回</span>
        <small id="guest-sync-badge">${status[sync.syncState] || "已存本机"}</small>${icon("arrow", 15)}
      </button>`;
    }
    if (member?.isCloud) return `<div class="ledger-owner">
      <button type="button" data-entry-scope="all">${icon("back", 14)} 云端总览</button>
      <button type="button" id="btn-cloud-member-mgr" data-dev="${esc(member.deviceId)}">管理成员 ${icon("arrow", 14)}</button>
    </div>`;
    return `<div class="ledger-owner"><span>${icon("lock", 15)} ${member ? "代管 · " + esc(member.displayName) : "本机加密保存"}</span>
      ${meta.isAdmin ? `<button type="button" data-entry-scope="all">${icon("cloud", 17)}云端总览${icon("arrow", 14)}</button>` : ""}
    </div>`;
  }

  function renderBooksOverview(meta, members, sync) {
    const scope = [{ id: "self", displayName: "我自己", qqqmStore: readScopedQqqmRaw("self") }, ...members];
    const cloudStatus = !sync.configured ? "本机账本" : !sync.adminAuthed ? "云端未连接"
      : sync.adminState === "error" ? "更新失败，显示上次结果" : sync.adminState === "loading" ? "正在获取云端账本"
      : `已连接 · ${sync.cloudMemberCount} 位云端成员`;
    return `<div class="stack">
      <div class="split">
        <button type="button" class="sub-link" data-entry-scope="self">${icon("back", 16)}我的账本</button>
        ${sync.configured ? `<button type="button" class="sub-link" id="btn-cloud-refresh">${icon(sync.adminAuthed ? "refresh" : "cloud", 17)}${sync.adminAuthed ? "刷新云端" : "连接云端"}</button>` : ""}
      </div>
      <section class="card overview">
        <div class="card-head"><h2>全部账本</h2><small id="cloud-state" role="status">${cloudStatus}</small></div>
        ${scope.map((owner) => {
          const books = owner.qqqmStore?.books || {};
          const order = new Set([...(owner.qqqmStore?.bookOrder || []), ...Object.keys(books)]);
          return `<div class="owner-group">
            <div class="split"><h3>${esc(owner.displayName)}</h3><small>${owner.isCloud ? "云端" : "已加密"} · ${Object.keys(books).length} 本</small></div>
            ${owner.storeInvalid ? '<p class="notice-strip">账本格式异常，已暂停编辑。</p>' : [...order].map((id) => {
              const book = books[id];
              if (!book) return "";
              const m = summarizeBookMetrics(book);
              return `<button type="button" class="overview-book-card" data-jump-owner="${esc(owner.id)}" data-jump-book="${esc(id)}" data-jump-market="${esc(book.market)}">
                <span class="split"><b>${esc(book.name || "未命名")}</b> ${icon("arrow", 16)}</span>
                <span class="split"><small>${esc(book.etfCode)} · ${m.fillCount} 笔</small><small>${fmtMoney(m.spent, m.isRmb)} / ${fmtMoney(m.budget, m.isRmb)}</small></span>
                ${progress(m.pct)}
              </button>`;
            }).join("") || `<button type="button" class="text-btn" data-entry-scope="${esc(owner.id)}">查看或新建账本 ${icon("arrow", 16)}</button>`}
          </div>`;
        }).join("")}
      </section>
    </div>`;
  }

  function openBookPicker() {
    const { store, book } = ensureQqqmStore();
    const owner = getActiveEntryOwner();
    openSheet("切换账本", "可直接切换币种和账本", `<div class="menu-list">
      ${store.bookOrder.map((id) => {
        const b = store.books[id];
        const m = summarizeBookMetrics(b);
        return `<button type="button" class="menu-row ${book.id === id ? "selected" : ""}" data-book-pick="${esc(id)}" data-jump-owner="${esc(owner)}" data-jump-market="${esc(b.market)}" aria-pressed="${book.id === id}">
          <span class="currency">${m.isRmb ? "¥" : "$"}</span>
          <span>${esc(b.name)}<small>${esc(b.etfCode)} · ${m.fillCount} 笔 · 已投 ${m.pct.toFixed(1)}%</small></span>
          ${icon(book.id === id ? "check" : "arrow", 17)}
        </button>`;
      }).join("")}
      ${menuRow("plus", "新建账本", 'data-book-action="new"')}
    </div>`);
  }

  function openBookMenu() {
    const { store, book } = ensureQqqmStore();
    const sameMarket = Object.values(store.books).filter((b) => b.market === book.market);
    openSheet("管理账本", book.name, `<div class="menu-list">
      ${menuRow("share", "微信分享计划", 'id="btn-entry-share" data-book-action="share"')}
      ${menuRow("plus", "新建账本", 'id="btn-book-new" data-book-action="new"')}
      ${menuRow("edit", "重命名", 'id="btn-book-rename" data-book-action="rename"')}
      ${menuRow("copy", "复制账本", 'id="btn-book-clone" data-book-action="clone"', "只复制参数，不含成交")}
      ${menuRow("download", "导入 JSON", 'id="btn-book-import" data-book-action="import"')}
      ${menuRow("file", "导出 JSON", 'id="btn-book-export" data-book-action="export"')}
      ${sameMarket.length > 1 ? menuRow("trash", "删除账本", 'id="btn-book-del" data-book-action="del"', "", "danger") : ""}
    </div>`);
  }

  async function openBookAction(action) {
    if (["new", "rename", "del"].includes(action)) return openBookFormSheet(action);
    if (["import", "export"].includes(action)) return openBookIoSheet(action);
    if (action === "share") return openShareSheet(computeEntryContext());
    if (action !== "clone") return;
    const { store, book } = ensureQqqmStore();
    const id = makeBookId();
    store.books[id] = { ...book, id, name: `${book.name.slice(0, 18)} 副本`, fills: [], planStartDate: null, updatedAt: Date.now() };
    store.bookOrder.push(id);
    store.activeBookId = id;
    if (!await saveQqqmStore(store)) return;
    closeSheet();
    renderApp();
    showToast("已复制账本参数");
  }

  function renderLedger(ctx, member, sync) {
    const { book, isRmb, progressPct, fills } = ctx;
    const ref = isRmb ? `${esc(ctx.pickedCn?.code || book.etfCode)} · ¥${fmt3(ctx.refPrice)}` : `QQQM · $${fmt2(ctx.refPrice)}`;
    const avg = ctx.totalShares > 0 ? `均价 ${isRmb ? "¥" + fmt3(ctx.avgFill) : "$" + fmt2(ctx.avgFill)}` : "尚无成交";
    const pnl = ctx.pnl === null ? "—" : fmtMoney(ctx.pnl, isRmb);
    return `<section class="card ledger" aria-label="当前账本">
      <div class="split ledger-head">
        <button type="button" id="btn-book-picker" aria-haspopup="dialog"><strong>${esc(book.name)}</strong>${icon("down", 17)}</button>
        <button type="button" id="btn-book-actions" class="round-btn" aria-label="管理账本" aria-haspopup="dialog">${icon("more", 22)}</button>
      </div>
      ${member ? `<small class="managed-label">正在代管 · ${esc(member.displayName)}</small>` : ""}
      <div class="balance-head">
        <div><small>剩余现金 · ${isRmb ? "CNY" : "USD"}</small>
          <strong class="hero-value" data-private>${fmtMoney(ctx.remCash, isRmb)}</strong></div>
        <div class="ring" aria-label="已投入 ${progressPct.toFixed(1)}%">
          <svg viewBox="0 0 80 80" aria-hidden="true">
            <circle cx="40" cy="40" r="35" fill="none" stroke="var(--track)" stroke-width="6"/>
            ${progressPct > 0 ? `<circle cx="40" cy="40" r="35" fill="none" stroke="var(--brand)" stroke-linecap="round" stroke-width="6" pathLength="100" stroke-dasharray="${progressPct} 100" transform="rotate(-90 40 40)"/>` : ""}
          </svg>
          <span><b>${progressPct.toFixed(0)}%</b><small>已投</small></span>
        </div>
      </div>
      <div class="ledger-kpis" data-private>
        ${stat("总预算", fmtMoney(ctx.budget, isRmb), `已投 ${fmtMoney(ctx.spent, isRmb)}`)}
        ${stat("持仓 · " + fills.length + " 笔", ctx.totalShares ? `${isRmb ? fmt0(ctx.totalShares) : fmt2(ctx.totalShares)} 股` : "—", avg)}
        ${stat("浮动盈亏", ctx.pnlPct === null ? "—" : fmtPct(ctx.pnlPct, true, 1), ctx.pnl === null && ctx.totalShares ? "价格待核" : pnl, ctx.pnl === null ? "" : ctx.pnl >= 0 ? "ok" : "danger")}
      </div>
      ${ctx.overSpent > 0.005 ? `<p class="notice-strip is-danger" data-private>超出预算 ${fmtMoney(ctx.overSpent, isRmb, 2)}，请核对参数和记录。</p>` : ""}
      <div class="ledger-target split">
        <button type="button" id="entry-rhythm" class="${ctx.regimeTone}" aria-haspopup="dialog">
          <b>${esc(ctx.regimeLabel)} ${icon("info", 14)}</b>
          <small>${ctx.isPaused ? "暂停排期" : `每隔 ${ctx.stepDays} 个交易日一笔`}</small>
        </button>
        ${isRmb ? `<button type="button" class="text-btn" id="jump-pk"><span>${ref}${Number.isFinite(ctx.pickedCn?.est_prem_pct) ? `<small>溢价 ${fmtPct(ctx.pickedCn.est_prem_pct)}</small>` : ""}</span> ${icon("down", 14)}</button>` : `<span>${ref}</span>`}
      </div>
      <div class="grid-2">
        <button type="button" id="toggle-params" class="btn-secondary" aria-controls="params-panel" aria-expanded="${state.entryParamsOpen}">${icon("sliders", 17)} 计划参数</button>
        <button type="button" id="entry-manual-fill" class="btn-primary">${icon("plus", 18)} 记一笔</button>
      </div>
      ${bookOwnerLine(getVaultMeta(), member, sync)}
    </section>`;
  }

  function renderEntryParams(ctx) {
    const rmb = ctx.isRmb;
    const amounts = rmb ? [2, 5, 10, 20, 30, 50] : [5, 10, 20, 30, 50, 100];
    return `<section id="params-panel" class="card" ${state.entryParamsOpen ? "" : "hidden"}>
      <div class="card-head"><h2>计划参数</h2><small>${rmb ? "人民币 ETF" : "美元 QQQM"}</small></div>
      <div class="field">
        <label for="entry-budget-inp">总预算（${rmb ? "¥" : "$"}）</label>
        <input id="entry-budget-inp" type="number" inputmode="decimal" class="input num" min="0" step="any" value="${ctx.budget}" required>
        <div class="preset-grid">
          ${amounts.map((n) => {
            const amt = n * (rmb ? 10000 : 1000);
            return `<button type="button" class="preset-btn ${ctx.budget === amt ? "is-active" : ""}" data-entry-preset="${amt}">${rmb ? `¥${n} 万` : `$${n}k`}</button>`;
          }).join("")}
        </div>
      </div>
      <div class="grid-2">
        <div class="field"><label for="entry-rf-inp">短债年化（%）</label>
          <input id="entry-rf-inp" type="number" inputmode="decimal" class="input num" min="0" max="20" step="any" value="${ctx.rfPct.toFixed(2)}" required></div>
        <div class="field"><label for="entry-start-inp">启动锚点 ${ctx.firstFillDate ? "· 已锁定" : ""}</label>
          <input id="entry-start-inp" type="date" class="input num" value="${esc(ctx.effectiveStart)}" ${ctx.firstFillDate ? "disabled" : ""}></div>
      </div>
      <small class="note">${ctx.firstFillDate ? `锚点为首笔成交日，后续从 ${esc(ctx.lastFillDate)} 顺延。` : "首次成交前可调整锚点，留空取最近交易日。"}</small>
      <button type="button" class="btn-primary" id="entry-params-save">更新参数与锚点</button>
    </section>`;
  }

  function renderSchedule(ctx) {
    const { isRmb, remSchedule, fills } = ctx;
    const empty = ctx.isPaused ? "数据待核验，已暂停排期并保留成交记录。" : ctx.overSpent > .005 ? "已超出预算，暂停排期。"
      : ctx.budget <= 0 ? "请设置建仓预算。" : ctx.remCash < .05 ? "本轮预算已全部买入。"
      : !ctx.refPrice ? "参考价待核验，暂不排期。" : `剩余现金不足${isRmb ? "一手（100 股）" : "最小买入量"}。`;
    return `<section class="card schedule-card">
      <div class="card-head"><h2>${isPreview(ctx) ? "试算排期" : "剩余排期"} <small>${remSchedule.length} 笔</small></h2>
        <small>${isRmb ? "100 股整手 · " : ""}每 ${ctx.stepDays} 个交易日</small></div>
      ${ctx.switchNote && remSchedule.length ? `<p class="switch-note">${esc(ctx.switchNote)}</p>` : ""}
      ${remSchedule.length ? `<ol class="timeline">
        ${remSchedule.map((tr, i) => {
          const label = isPreview(ctx) ? (i ? "" : "预计首笔") : tr.isDue ? "待核对" : tr.isSwitchTriggered ? "切灯触发" : tr.isTodayDue ? "今天" : "";
          const cls = isPreview(ctx) ? "future" : tr.isDue ? "due" : tr.isSwitchTriggered || tr.isTodayDue ? "current" : "future";
          const qty = isRmb ? `${fmt0(tr.wholeSh)} 股 · ${tr.lotCount} 手` : `约 ${tr.wholeSh >= 1 ? tr.wholeSh : tr.exactSh.toFixed(2)} 股`;
          return `<li class="tranche-row ${cls}">
            <div>
              <div class="tranche-head"><time datetime="${esc(tr.execDate)}">${esc(tr.execDate)}</time><span>${label}</span></div>
              <b>第 ${tr.seq} 笔 · <span data-private>${fmtMoney(tr.amount, isRmb)}</span> <small>${tr.pctOfTotal.toFixed(0)}%</small></b>
              <small data-private>${esc(tr.symbol)} · ${qty}${tr.estInterest >= 1 ? ` · 息 +${fmtMoney(tr.estInterest, isRmb)}` : ""}</small>
            </div>
            <button type="button" class="tranche-btn" data-tranche-fill="${i}" aria-label="第 ${tr.seq} 笔${tr.isDue ? "补打卡" : "打卡"}">${tr.isDue ? "补打卡" : "打卡"}</button>
          </li>`;
        }).join("")}</ol><div class="split schedule-foot"><small>已跳过休市日</small><small data-private>短债 ${ctx.rfPct.toFixed(2)}% · 预计增息 ${fmtMoney(ctx.totalInterest, isRmb)}</small></div>`
        : `<p class="note">${empty}</p>`}
    </section>
    <section class="card fills">
      <div class="card-head"><h2>成交记录 <small>${fills.length} 笔</small></h2>
        <button type="button" class="text-btn" id="entry-share">${icon("share", 16)} 微信分享</button></div>
      ${fills.map((f, idx) => `<div class="fill-row">
        <div class="fill-row-info" data-private>
          <strong>${esc(f.symbol)} · ${isRmb ? "¥" + fmt3(Number(f.fillPrice)) : "$" + fmt2(Number(f.fillPrice))} × ${esc(f.shares)} 股</strong>
          <small>${esc(f.date)} · 实付 ${fmtMoney(Number(f.fillPrice) * Number(f.shares), isRmb, 2)}</small>
        </div>
        <div class="fill-row-ops">
          <button type="button" class="text-btn" data-fill-edit="${idx}">修改</button>
          <button type="button" class="text-btn danger" data-fill-del="${idx}">撤销</button>
        </div>
      </div>`).join("") || `<small>打卡后，可在这里修改或撤销成交。</small>`}
    </section>`;
  }

  function renderEtfRank(ctx) {
    if (!ctx.isRmb) return "";
    const { cn, cheapestCn: best } = ctx;
    const premium = (it) => it.tradable && Number.isFinite(it.est_prem_pct) ? it.est_prem_pct : Infinity;
    const items = [...ctx.cnItems].sort((a, b) => premium(a) - premium(b));
    const max = Math.max(1, ...items.map((it) => Math.abs(it.est_prem_pct || 0)));
    return `<section class="card etf-rank" id="etf-rank">
      <div class="card-head"><h2>纳指 ETF 溢价榜 ${tipBtn("cn_premium")}</h2><small>${esc(cn.quote_day || "报价待核")}</small></div>
      ${best && Number.isFinite(cn.save_vs_ref_pp) && cn.save_vs_ref_pp > 0 ? `<div class="pk-summary"><div><b>溢价低 ${cn.save_vs_ref_pp.toFixed(2)} 个百分点</b><small>${esc(best.code)} 对比 ${esc(cn.save_ref_code || "513100")}</small></div><small>按估算溢价排序</small></div>` : ""}
      <div class="pk-list">
        ${items.map((it, i) => {
          const picked = it.code === ctx.pickedCn?.code;
          const unavailable = !it.tradable;
          const badge = unavailable ? it.suspended || it.status === "suspended" ? "停牌" : "待核" : picked ? "已选" : "";
          const cls = it.est_prem_pct >= 12 ? "danger" : it.vs_med60_pp > 3 ? "warn" : "";
          return `<div class="pk-card ${picked ? "is-picked" : ""}" ${!state.pkExpanded && i >= 3 ? "hidden" : ""}>
            <button type="button" class="pk-choice" data-pick-cn="${esc(it.code)}" data-tradable="${it.tradable ? "1" : "0"}" aria-pressed="${picked}">
              <span class="pk-rank">${i + 1}</span>
              <span><b>${esc(it.name)}</b> <em>${badge}</em><small>${esc(it.code)} · ¥${fmt3(it.price)} · 费率 ${esc(it.fee_pct)}%</small></span>
              <span class="pk-bar"><strong class="${cls}">${fmtPct(it.est_prem_pct)}</strong>${progress(Math.abs(it.est_prem_pct || 0) / max * 100)}</span>
            </button>
          </div>`;
        }).join("")}
      </div>
      <div class="split">
        <button type="button" class="text-btn" id="toggle-pk" aria-expanded="${state.pkExpanded}">${state.pkExpanded ? "收起" : `展开全部 ${items.length} 只`} ${icon("down", 15)}</button>
        <button type="button" class="text-btn" id="pk-details">比价明细 ${icon("arrow", 15)}</button>
      </div>
    </section>`;
  }

  function openEtfDetails() {
    const cn = state.snapshot?.qqqm_system?.cn_etfs || {};
    const items = Array.isArray(cn.items) ? cn.items : [];
    openSheet("场内 ETF 比价明细", `报价 ${cn.quote_day || "待核"} · USD/CNY ${cn.usdcny?.toFixed(4) || "—"} ${cn.usdcny_date || ""}`, items.map((it) => {
      const turnover = !Number.isFinite(it.turnover_wan) ? "—" : it.turnover_wan >= 10000 ? `${(it.turnover_wan / 10000).toFixed(2)} 亿` : `${fmt0(it.turnover_wan)} 万`;
      return `<div class="meta-box">
        <h3>${esc(it.name)} · ${esc(it.code)}</h3>
        <div class="meta-row"><span>${it.low_fee ? "低费率" : "高费率对照"} ${esc(it.fee_pct)}%</span><strong>溢价 ${fmtPct(it.est_prem_pct)}</strong></div>
        <div class="meta-row"><span>现价 · 涨跌</span><b>¥${fmt3(it.price)} · ${fmtPct(it.chg_pct)}</b></div>
        <div class="meta-row"><span>估算净值 · 成交额</span><b>${it.est_nav?.toFixed(4) || "—"} · ${turnover}</b></div>
        ${[30, 60].map((d) => `<div class="meta-row"><span>${d} 日中位 · 偏离</span><b>${fmtPct(it[`med${d}_prem_pct`])} · ${signed(it[`vs_med${d}_pp`], 2, "pp")}</b></div>`).join("")}
        <div class="meta-row"><span>下次开盘参考净值</span><b>${it.next_open_est_nav?.toFixed(4) || "—"} · 隔夜 ${fmtPct(it.overnight_us_chg_pct)}</b></div>
      </div>`;
    }).join("") + `<small>默认短债年化 ${esc(cn.default_rf_pct ?? 1.5)}%</small>`);
  }

  function renderGuards(ctx) {
    const f = ctx.qm.factors || {};
    const stale = f.macro_state === "stale";
    const guards = [
      ["年线位置", [["距年线", ctx.core.dev200_pct, -2, -14, 14, "%", 2, true]], false, `MA200 $${fmt2(ctx.core.ma200)}`],
      ["双灯变化", [["BAA", f.baa_chg20_pp, .25, -.20, .36, "pp", 2], ["NFCI", f.nfci_chg, .12, -.10, .18, "", 3]], !!f.macro_red],
      ["绝对信用", [["BAA", f.baa10y_pct, 3, 0, 4, "%", 2], ["NFCI", f.nfci, .25, -1, .6, "", 3]]],
      ["极端估值", [["前瞻", f.fwd_pe, 32, 0, 43, "×", 1], ["相对", f.pe_prem_vs_spx, 1.65, 0, 2.2, "×", 2]]],
    ].map(([name, rows, forced, note], i) => {
      const bad = forced || rows.some(([, val, limit, , , , , reverse]) => Number.isFinite(val) && (reverse ? val <= limit : val >= limit));
      const pending = ((i === 1 || i === 2) && stale) || (!bad && rows.some(([, x]) => !Number.isFinite(x)));
      const tone = pending ? "warn" : bad ? "danger" : "ok";
      return { name, tone, html: `<div class="guard"><h3 class="signal ${tone}">${name}<small>${pending ? "待核" : bad ? "触发" : "通过"}</small></h3>
        ${rows.map(([label, val, limit, low, high, unit, dp, reverse]) => {
          const value = i === 1 || reverse || unit === "" ? signed(val, dp, unit) : Number.isFinite(val) ? val.toFixed(dp) + unit : "—";
          return `<div class="guard-pair"><small>${label}</small> <b>${value}</b> <small>/ ${i === 1 ? "+" : ""}${limit}${unit}</small></div>
            ${gauge(val, limit, low, high, tone, reverse)}`;
        }).join("")}${note ? `<small>${note}</small>` : ""}
      </div>` };
    });
    const status = guards.some((g) => g.tone === "danger") ? "触发防守" : guards.some((g) => g.tone === "warn") ? "等待核验" : "全部通过";
    return `<section class="card guards">
      <div class="card-head"><h2>四道防守护栏</h2><small>周检 · ${status}</small></div>
      <div class="guard-grid">${guards.map((g) => g.html).join("")}</div>
    </section>`;
  }

  function renderEntryTab() {
    if (savingMember) return '<section class="card" aria-busy="true" role="status">正在保存云端成员账本…</section>';
    const meta = getVaultMeta();
    const members = meta.isAdmin ? getManagedMembers() : [];
    const owner = getActiveEntryOwner();
    const sync = window.wealthCloudSync?.getStatus() || {};
    if (meta.isAdmin && owner !== "self" && !members.some(m => m.id === owner && !m.storeInvalid)) return renderBooksOverview(meta, members, sync);
    const ctx = computeEntryContext();
    return `<div class="stack entry-view">
      ${segmented("建仓通道", "entry-ch", ctx.book.market, [["cn_etf_rmb", "人民币 ETF"], ["qqqm_usd", "美元 QQQM"]], "compact")}
      ${ctx.isPaused ? `<div class="notice-strip">部分行情或双灯数据待核验，暂停自动排期。已记录的成交不受影响。</div>` : ""}
      ${renderLedger(ctx, members.find((m) => m.id === owner), sync)}
      ${renderEntryParams(ctx)}
      ${renderSchedule(ctx)}
      ${renderEtfRank(ctx)}
      ${renderGuards(ctx)}
    </div>`;
  }

  function openDetail(sub) {
    state.returnY = window.scrollY;
    state.detail = sub;
    renderApp();
    window.scrollTo(0, 0);
  }

  function renderExpectation({ id, name, regime, action, viz: v }) {
    const margin = id === "v32";
    const halted = margin && v.tone === "danger";
    // Only the complete historical group has individual returns. Keep conditional estimates separate.
    const rounds = margin && v.isFullBase
      ? computeRoundPayoff(state.snapshot?.readings?.QQQ?.margin?.extended_replay?.rounds) : null;
    const wr = rounds ? rounds.winRate : v.wr;
    const omega = rounds ? rounds.omega : v.omega;
    const mean = rounds ? rounds.ev : v.evVal;
    const { p20, p50, p80 } = rounds || v;
    const unit = margin ? " 个百分点" : "%";
    const ret = (n, digits = 1) => signed(n, digits, unit);
    const tail = v.p20Positive ? "低位仍非负" : v.tailRatio != null ? v.tailRatio.toFixed(1) + "×" : "—";
    const sample = rounds ? `历史 ${rounds.total} 轮` : `样本 ${v.nRaw} ${v.nRawUnit}`;
    const scope = margin ? "单轮超额收益" : "一年收益";
    const legend = rounds
      ? [`未跑赢 ${rounds.lossCount} 轮`, `跑赢 ${rounds.winCount} 轮`]
      : margin ? ["跑输底仓", "跑赢底仓"] : ["亏损", "盈利"];
    const metric = (key, title, value) =>
      `<button type="button" class="ev-metric" data-tip-key="${key}">
        <span>${title} ${icon("info", 13)}</span><strong>${value}</strong>
      </button>`;
    const status = halted
      ? `<div class="ev-focus split">
          <span>本周融资 <strong class="hero-value danger">0% 禁开</strong></span>
          <small>${esc(regime)}${v.vol20 >= 30 ? " · 上限 30%" : ""}</small>
        </div>`
      : `<p class="ev-advice">${esc(action)}</p>`;
    return `<section class="card ev-card" data-card="${id}">
      <div class="ev-intro">
        <div class="split ev-title"><h2>${name}</h2>
          ${margin ? `<button type="button" class="text-btn" id="btn-toggle-opt-a" aria-pressed="${state.oddsOptionA}">${state.oddsOptionA ? "回到本周" : "试算高位融资"} ${icon("arrow", 14)}</button>`
            : `<small>${esc(regime)}</small>`}
        </div>
        ${margin && state.oddsOptionA ? '<p class="scenario-note">模拟高位融资 · 高于 200 日线 14%，波动率 22.4%。</p>' : ""}
        ${status}
        <div class="ev-caption split">
          <span>${scope}${rounds ? " · 对比纯底仓" : v.isFullBase ? " · 全期参考" : "估算"}</span>
          <small>${esc(sample)}${!rounds && v.neff < 5 ? " · 小样本" : ""}</small>
        </div>
        <div class="ev-key-numbers num">
          ${metric("win_rate", "胜率", fmtPct(wr, false, 1))}
          ${metric("omega_ratio", "赔率 Ω", omega != null ? omega.toFixed(2) + "<small> 倍</small>" : "—")}
          <div class="ev-metric"><span>${margin ? "平均超额" : "平均收益"}</span>
            <strong>${margin ? signed(mean, 2) + "<small> 个百分点</small>" : fmtPct(mean, true, 1)}</strong>
          </div>
        </div>
      </div>
      <div class="return-density" data-source="${rounds ? "rounds" : "quantiles"}">
        <div class="split dist-key"><span>${legend[0]}</span><small>${rounds ? "超额（百分点）" : margin ? "示意（百分点）" : "分布示意"}</small><span>${legend[1]}</span></div>
        ${window.wealthMobileCharts?.returnDistribution?.(id, { p20, p50, p80 }, rounds)
          || '<p class="note">曲线暂不可用，可在统计详情查看收益区间。</p>'}
      </div>
      <details class="ev-detail">
        <summary>中位数 ${ret(p50, rounds ? 2 : 1)} <span>统计详情 ${icon("down", 15)}</span></summary>
        <div class="ev-explain">
          <p>${rounds ? "横轴是每轮融资比纯持有多赚或少赚的百分点。曲线越高，该区间的轮次越集中。"
            : "曲线用偏低、中位、偏高三个收益值画出大致形状，面积不代表实际概率。虚线左边" + (margin ? "跑输纯底仓，右边跑赢。" : "亏损，右边盈利。")}</p>
          <div class="meta-row"><span>中间 60% 的结果</span><b>${margin ? signed(p20, 1) : ret(p20)} 至 ${ret(p80)}</b></div>
          ${rounds ? `
            <div class="meta-row"><span>跑赢时平均多赚</span><b>${rounds.winCount ? ret(rounds.avgWin, 2) : "—"}</b></div>
            <div class="meta-row"><span>未跑赢时平均差额</span><b>${rounds.lossCount ? ret(rounds.avgLoss, 2) : "—"}</b></div>
            <small>仅统计已结束的融资轮次。跑赢底仓时，账户仍可能亏损。</small>
            <button type="button" class="text-btn" data-jump-tab="research" data-jump-sub="history" data-anchor="odds-rounds">查看逐轮回测 ${icon("arrow", 14)}</button>`
            : `<div class="meta-row"><span>有效样本 ${tipBtn("neff_conf")}</span><b>${v.neff} ${esc(v.neffUnit)}</b></div>
              ${!v.isFullBase ? `<div class="meta-row"><span>同类行情权重 ${tipBtn("bayes_ev")}</span><b>${fmtPct(100 * v.shrinkWeight, false, 1)}</b></div>
                <div class="meta-row"><span>同类均值 → 调整后</span><b>${margin ? signed(v.rawEv, 1) : ret(v.rawEv)} → ${ret(v.evVal)}</b></div>` : ""}
              <div class="meta-row"><span>全期均值</span><b>${ret(v.priorEv)}</b></div>
              <div class="meta-row"><span>尾部比 ${tipBtn("tail_ratio")}</span><b>${tail}</b></div>
              ${Number.isFinite(v.oddsScore) ? `<div class="meta-row"><span>建仓评分</span><b>${v.oddsScore.toFixed(1)} / 100</b></div>` : ""}
              ${margin ? `<small>${esc(regime)} · ${state.oddsOptionA ? "仅作情景试算，周检和账本保持不变。" : "历史估算仅供参考。"}</small>` : ""}`}
        </div>
      </details>
    </section>`;
  }

  function renderSimilarMarkets(rbp) {
    const rel = rbp?.reliability;
    const periods = [60, 120, 250].map(d => rbp?.horizons?.[`d${d}`]);
    const limit = rbp?.crash_thr;
    const limited = ["danger", "warn"].includes(rel?.tone);
    const row = (label, read) => `<tr><th scope="row">${label}</th>${periods.map(h =>
      `<td>${h ? read(h) : "—"}</td>`).join("")}</tr>`;
    const pct = x => fmtPct(x, true, 1);
    return `<section class="card" id="odds-rbp">
      <div class="card-head">
        <h2>相似行情 ${tipBtn("mahalanobis_rbp")}</h2>
        ${segmented("历史相似行情", "rbp-asset", state.oddsRbpAsset, [["NDX", "纳指"], ["SMH", "半导体"]], "compact")}
      </div>
      ${periods.some(Boolean) ? `
        ${limited ? '<p class="sample-note">相近的历史阶段较少，估算波动较大。</p>' : ""}
        <table class="compact-table rbp-table" aria-label="相似行情后不同持有期的收益和风险估算">
          <thead><tr><th scope="col">持有期</th>${[60,120,250].map(d => `<th scope="col">${d} 日</th>`).join("")}</tr></thead>
          <tbody>
            ${row("平均收益", h => `<b class="${h.ev > 0 ? "ok" : h.ev < 0 ? "danger" : ""}">${pct(h.ev)}</b>`)}
            ${row("胜率", h => fmtPct(h.win_rate, false, 1))}
            ${row("赔率 Ω", h => Number.isFinite(h.omega) ? h.omega.toFixed(2) + " 倍" : "—")}
            ${row("平均最大回撤", h => pct(h.expected_max_dd))}
            ${Number.isFinite(limit) && periods.every(h => !h || h.crash_thr === limit)
              ? row(`回撤 ≥ ${Math.abs(limit)}% 的概率`, h => fmtPct(h.crash_prob, false, 1))
              : row("回撤风险", h => `${fmtPct(h.crash_prob, false, 1)}<small>（${pct(h.crash_thr)}）</small>`)}
          </tbody>
        </table>
        <details class="ev-detail">
          <summary>历史相似度与样本 <span>查看依据 ${icon("down", 15)}</span></summary>
          <div class="ev-explain">
            <p>比较估值、趋势等特征，越接近当前行情的阶段权重越高。回撤按持有期内从高点到低点的最大跌幅统计。</p>
            ${rel ? `<div class="meta-row"><span>异常程度 ${tipBtn("turbulence")}</span><b>${fmt0(rel.turbulence_pct)}% 分位</b></div>
              <div class="meta-row"><span>最近 6 例的距离</span><b>${fmt2(rel.nn_mahal)} · ${fmt0(rel.nn_mahal_pct)}% 分位</b></div>` : ""}
            <div class="meta-row"><span>有效样本 ${tipBtn("neff_conf")}</span><b>${periods.map(h => h?.n_eff?.toFixed(1) || "—").join(" / ")}</b></div>
            <small>依次为 60、120 和 250 个交易日，重叠时段已折算。</small>
          </div>
        </details>` : '<p class="note">暂无相似行情数据。</p>'}
    </section>`;
  }

  function renderValuation({ valuation: val, options: opt }) {
    const avg = n => fmtPct(n, true, 1);
    const vol = n => fmtPct(n, false, 1);
    const maxVol = Math.max(opt?.ivQqq30 || 0, opt?.rv20 || 0, 1);
    const volatility = (label, n) => `<div class="vol-compare">
        <div class="split"><span>${label}</span><b>${vol(n)}</b></div>
        ${Number.isFinite(n) ? progress(100 * n / maxVol) : ""}
      </div>`;
    return `<div class="section-label" id="odds-forward"><h2>估值与期权</h2></div>
      <section class="card lens-card">
        <div class="card-head">
          <h2>纳指五年估值 ${tipBtn("grinold_kroner")}</h2>
          ${val ? `<small>${val.regime}</small>` : ""}
        </div>
        ${val ? `<div class="ev-metrics-row">
          ${stat("预估年化收益", avg(val.expected5y))}
          ${stat("预期市盈率", val.fwdPe.toFixed(1) + "×")}
          ${stat("10 年期美债", fmtPct(val.rf10y, false, 2))}
        </div>
        <details class="ev-detail">
          <summary>近五年估值分位 ${Number.isFinite(val.rank5y) ? fmt0(val.rank5y) + "%" : "—"} <span>估算假设 ${icon("down", 15)}</span></summary>
          <div class="ev-explain">
            <div class="meta-row"><span>现金回报</span><b>${avg(val.cashYield)}</b></div>
            <div class="meta-row"><span>盈利增长</span><b>${avg(val.epsGrowth)}</b></div>
            <div class="meta-row"><span>估值回归</span><b>${avg(val.reprice5y)}</b></div>
            <div class="meta-row"><span>目标市盈率</span><b>${val.peTarget.toFixed(2)}×</b></div>
            <div class="meta-row"><span>股权风险溢价</span><b>${signed(val.erp5y, 1, " 个百分点")}</b></div>
            <small>前三项相加得到年化收益估算，减去 10 年期美债收益率后得到股权风险溢价。</small>
          </div>
        </details>` : '<p class="note">暂无估值数据。</p>'}
      </section>
      <section class="card lens-card">
        <div class="card-head">
          <h2>纳指波动率 ${tipBtn("option_vrp")}</h2>
          ${opt ? `<small>${opt.regime}</small>` : ""}
        </div>
        ${opt ? `${volatility("近 20 日实测", opt.rv20)}
        ${volatility("未来 30 日估算", opt.ivQqq30)}
        <details class="ev-detail">
          <summary>两者相差 ${Number.isFinite(opt.volSpread) ? Math.abs(opt.volSpread).toFixed(1) + " 个百分点" : "—"} <span>期权指标 ${icon("down", 15)}</span></summary>
          <div class="ev-explain">
            <p>未来 30 日按 VIX 的 1.25 倍估算。这里比较的是波动幅度，无法判断涨跌方向。</p>
            <div class="meta-row"><span>VIX / 三个月 VIX</span><b>${fmt2(opt.vix)} / ${fmt2(opt.vix3m)}</b></div>
            <div class="meta-row"><span>短期与中期比值</span><b>${fmt3(opt.ratio)}</b></div>
            <div class="meta-row"><span>波动率指数 VVIX</span><b>${fmt2(opt.vvix)}</b></div>
            <div class="meta-row"><span>波动率溢价</span><b>${signed(opt.volSpread, 1, " 个百分点")}</b></div>
          </div>
        </details>` : '<p class="note">暂无期权波动率数据。</p>'}
      </section>`;
  }

  function renderResearchOdds() {
    let evalSnap = state.snapshot;
    if (state.oddsOptionA) {
      evalSnap = {
        ...state.snapshot,
        readings: {
          ...(state.snapshot?.readings || {}),
          QQQ: {
            ...(state.snapshot?.readings?.QQQ || {}),
            weekly: [{ date: "预演示例", state: "可开", volatility: 22.4, deviation: 14.0, drawdown: -1.8, repair: false }],
          },
        },
      };
    }

    const cards = buildDynamicEvCards(evalSnap);
    const lens = buildForwardMarketLens(state.snapshot);
    const kelly = buildKellyModel(state.snapshot, lens, state.oddsKellyScenario);
    const rbp = state.analogs?.assets?.[state.oddsRbpAsset]?.mahalanobis_rbp;

    return `
      ${cards.map(renderExpectation).join("")}
      <div class="quick-nav">
        ${[["rbp", "相似行情"], ["kelly", "杠杆试算"], ["forward", "估值与期权"]].map(([id, name]) =>
          `<button type="button" data-section="${id}">${name} ${icon("down", 12)}</button>`).join("")}
      </div>
      ${renderSimilarMarkets(rbp)}
      <section class="card" id="odds-kelly">
        <div class="chart-card-head">
          <h2 class="chart-card-title">融资对复利的影响 ${tipBtn("ergodicity_drag")}</h2>
          <button type="button" class="landscape-btn" id="btn-fs-kelly">${icon("expand", 18)} 全屏</button>
        </div>
        ${segmented("波动情景", "kelly-sc", state.oddsKellyScenario, [
          ["live", `${kelly.hasLiveVol ? "实测" : "假设"} ${kelly.liveVolPct}%`], ["option", `${lens.options ? "期权" : "假设"} ${kelly.optVolPct}%`], ["calm", `低波 ${kelly.calmVolPct}%`],
        ], "compact")}
        <div class="split kelly-status">
          <b class="${kelly.tone}">${esc(kelly.statusBadge)}</b>
          <span>半凯利上限 ${kelly.safeCapPct}% ${tipBtn("fractional_kelly")}</span>
        </div>
        <div class="chart-hud" id="kelly-hud"></div>
        <div class="chart-stage" id="kelly-stage" style="height:210px;"></div>
        <details class="ev-detail">
          <summary>对比 ${kelly.tiers.length} 种融资比例 <span>查看测算 ${icon("down", 15)}</span></summary>
          <div class="ev-explain">
          <table class="compact-table">
            <thead><tr><th>融资比例</th><th>总敞口</th><th>年化复利</th><th>波动损耗</th><th>较底仓</th></tr></thead>
            <tbody>
              ${kelly.tiers.map((t) => `
                <tr class="${t.marginPct === 65 && t.beatsBase ? "is-hi" : (!t.beatsBase ? "is-bad" : "")}">
                  <td><strong>${esc(t.name)}</strong></td>
                  <td>${t.L.toFixed(2)}x</td>
                  <td style="color:${t.g >= 0 ? "var(--ok)" : "var(--danger)"};font-weight:700">${fmtPct(t.g, true, 1)}</td>
                  <td>−${t.drag.toFixed(1)}%</td>
                  <td style="color:${t.deltaVsBase >= 0 ? "var(--ok)" : "var(--danger)"}">${t.marginPct === 0 ? "基线" : `${t.deltaVsBase > 0 ? "+" : ""}${t.deltaVsBase.toFixed(1)}`}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
          <small>年收益假设 ${fmtPct(kelly.muPct, false, 1)}，融资成本 ${fmtPct(kelly.ratePct, false, 2)}。最后一列为年化复利差，单位为百分点。</small>
          </div>
        </details>
        <small class="model-note">仅作情景测算。实际融资额度以本周信号为准。</small>
      </section>

      ${renderValuation(lens)}
    `;
  }

  function renderResearchHistory() {
    const ext = state.snapshot?.readings?.QQQ?.margin?.extended_replay;
    const sum = ext?.summary || {};
    const v2 = sum.v2 || {};
    const base = sum.base || {};
    const horizons = state.snapshot?.readings?.QQQ?.margin?.horizons || {};
    const extRounds = ext?.rounds || [];
    const payoff = computeRoundPayoff(extRounds);
    const ddRec = state.analogs?.drawdown_recovery || state.analogs?.assets?.NDX?.drawdown_recovery || null;
    const assetObj = state.analogs?.assets?.[state.analogAsset] || state.analogs?.assets?.NDX;
    const winObj = assetObj?.windows?.[state.analogWindow] || assetObj?.windows?.["120"];
    const anSum = winObj?.summary || {};
    const topAnalogs = (winObj?.analogs || []).slice(0, 3);
    if (state.analogIdx >= topAnalogs.length) state.analogIdx = 0;
    const hasReplaySeries = getBacktestSlice(state.backtestRange).length >= 2;

    return `
      <section class="card">
        <div class="chart-card-head">
          <h2 class="chart-card-title">融资与纯底仓对比</h2>
          <button type="button" class="landscape-btn" id="btn-fs-bt" ${hasReplaySeries ? "" : "disabled"}>${icon("expand", 18)} 全屏</button>
        </div>
        ${segmented("回测区间", "bt-rng", state.backtestRange, [["1y", "1 年"], ["3y", "3 年"], ["10y", "10 年"], ["all", "全量"]], "compact")}
        ${hasReplaySeries ? `<div class="chart-hud" id="bt-hud"></div>
          <div class="chart-stage" id="bt-stage"></div>
          <div class="chart-legend">
            <span><i style="background:var(--brand)"></i>V3.2 融资账户（含息费）</span>
            <span><i style="background:#94a3b8"></i>100% 纯底仓</span>
            <span><i style="background:rgba(8,121,82,0.3)"></i>融资开启时段</span>
          </div>` : `<div class="replay-state" role="status">
            ${state.replayError ? '本期回测曲线暂不可用，已保留统计摘要。<button type="button" id="retry-replay" class="text-btn">重新加载</button>' : "正在加载历史净值…"}
          </div>`}
        <div class="metric-grid-2 bt-summary">
          <div class="metric-tile">
            <div class="metric-tile-top"><span>全期年化 · 两融 V3.2</span></div>
            <strong class="num" style="color:var(--ok)">${v2.cagr ? v2.cagr.toFixed(2) + "%" : "—"}</strong>
            <small class="num">纯底仓 ${fmtPct(base.cagr, false)}</small>
          </div>
          <div class="metric-tile">
            <div class="metric-tile-top"><span>最低盘中担保</span></div>
            <strong class="num">${v2.min_collateral ? v2.min_collateral.toFixed(1) + "%" : "—"}</strong>
            <small class="num">${v2.margin_calls ?? "—"} 次强平 · 共 ${v2.opens ?? "—"} 轮融资</small>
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
        ${Number.isFinite(sum.excess_cagr) ? `<p class="backtest-delta">全期年化收益差 <strong>${signed(sum.excess_cagr, 2, " 个百分点")}</strong></p>` : ""}
      </section>

      ${payoff ? `
        <section class="card" id="odds-rounds">
          <div class="chart-card-head">
            <h2 class="chart-card-title inline-title">${payoff.total} 轮融资超额收益${tipBtn("babe_ruth")}</h2>
            <button type="button" class="landscape-btn" id="btn-fs-wf">${icon("expand", 18)} 全屏</button>
          </div>
          <div class="ev-metrics-row payoff-kpis">
            ${stat("胜率", fmtPct(payoff.winRate, false, 1))}
            ${stat("赔率 Ω", payoff.omega != null ? payoff.omega.toFixed(2) + " 倍" : "—")}
            ${stat("跑赢底仓", `${payoff.winCount} 轮`)}
          </div>
          <div class="chart-hud" id="wf-hud"></div>
          <div class="chart-stage" id="wf-stage" style="height:196px;"></div>
          ${payoff.topShareNetPct != null ? `<p class="payoff-story">表现最好的 ${payoff.topN} 轮贡献了 <b>${payoff.topShareNetPct}%</b> 的净超额。</p>` : ""}
          <details class="ev-detail">
            <summary>各轮收益差 <span>查看明细 ${icon("down", 15)}</span></summary>
            <div class="ev-explain">
              <p>每根柱子是一轮融资相对纯持有的收益差，按从低到高排列。净超额按各轮差额相加计算。</p>
              <div class="meta-row"><span>跑赢 ${payoff.winCount} 轮 · 平均差额</span><b>${payoff.winCount ? signed(payoff.avgWin, 2, " 个百分点") : "—"}</b></div>
              <div class="meta-row"><span>未跑赢 ${payoff.lossCount} 轮 · 平均差额</span><b>${payoff.lossCount ? signed(payoff.avgLoss, 2, " 个百分点") : "—"}</b></div>
              <div class="meta-row"><span>最差 10% · 平均差额</span><b>${signed(payoff.cvar10, 2, " 个百分点")}</b></div>
            </div>
          </details>
        </section>
      ` : ""}

      ${ddRec?.episodes?.length ? `
        <section class="card" id="odds-recovery">
          <div class="chart-card-head">
            <h2 class="chart-card-title">回撤修复路径 <small>${ddRec.summary.count} 次跌破 ${fmtPct(ddRec.threshold_dd, true, 1)}</small></h2>
            <button type="button" class="landscape-btn" id="btn-fs-recov">${icon("expand", 18)} 全屏</button>
          </div>
          <div class="ev-metrics-row" style="margin-top:0;margin-bottom:8px;">
            <div class="ev-mini-kpi"><small>形态分布</small><strong class="num" style="font-size:15px;">${ddRec.summary.v_count}V·${ddRec.summary.w_count}W·${ddRec.summary.l_count}L</strong></div>
            <div class="ev-mini-kpi"><small>续跌中位数</small><strong class="num" style="color:var(--danger)">${fmtPct(ddRec.summary.median_further_dd, true, 1)}</strong></div>
            <div class="ev-mini-kpi"><small>回本中位数</small><strong class="num" style="color:var(--ok)">${ddRec.summary.median_recovery_days} 日</strong></div>
          </div>
          <div class="chart-hud" id="recov-hud"></div>
          <div class="chart-stage" id="recov-stage" style="height:210px;"></div>
          <div class="dd-ep-chips">
            ${ddRec.episodes.map((e) => {
              const isAct = (state.oddsRecovKey || ddRec.episodes[ddRec.episodes.length - 1].key) === e.key;
              return `<button type="button" class="dd-ep-chip ${isAct ? "is-active" : ""}" data-recov-key="${esc(e.key)}">${esc(e.key.slice(0, 7))}</button>`;
            }).join("")}
          </div>
          ${ddRec.credit_split ? `
            <div class="metric-grid-2" style="margin-top:10px;">
              <div class="metric-tile">
                <div class="metric-tile-top"><span style="color:var(--ok);font-weight:700">信用温和 (BAA&lt;2%)</span></div>
                <strong class="num" style="font-size:15px;">${ddRec.credit_split.calm.count} 次 · ${ddRec.credit_split.calm.median_recovery_days}日回本</strong>
                <small class="num">续跌中位 ${fmtPct(ddRec.credit_split.calm.median_further_dd, true, 1)}</small>
              </div>
              <div class="metric-tile">
                <div class="metric-tile-top"><span style="color:var(--danger);font-weight:700">信用承压 (BAA≥2%)</span></div>
                <strong class="num" style="font-size:15px;">${ddRec.credit_split.stressed.count} 次 · ${ddRec.credit_split.stressed.median_recovery_days}日回本</strong>
                <small class="num">续跌中位 ${fmtPct(ddRec.credit_split.stressed.median_further_dd, true, 1)}</small>
              </div>
            </div>
          ` : ""}
        </section>
      ` : ""}

      <!-- 历史相似阶段（根治 P0-2：去大绿字 100% 胜率误导，强提示小样本仅作形态参考） -->
      <section class="card" id="research-analogs">
        <div class="chart-card-head">
          <h2 class="chart-card-title">历史相似形态 <small>仅局部样例</small></h2>
          <button type="button" class="landscape-btn" id="btn-fs-analogs">${icon("expand", 18)} 全屏</button>
        </div>
        ${segmented("拟合标的", "an-asset", state.analogAsset, [["NDX", "纳指 100"], ["SMH", "半导体 SMH"]], "compact")}
        ${segmented("拟合窗口", "an-win", state.analogWindow, [["60", "60 日"], ["120", "120 日"], ["250", "250 日"]], "compact")}
        <div class="chart-hud" id="an-hud">当前走势与历史最相似阶段叠加对照</div>
        <div class="chart-stage" id="an-stage"></div>
        <div class="chart-legend">
          <span><i style="background:var(--brand)"></i>当前走势</span>
          <span><i style="background:var(--ma-short)"></i>所选历史相似期</span>
          <span><i style="background:rgba(8,121,82,0.35)"></i>中间 50% 的样例</span>
        </div>
        <div class="caution-note">
          仅展示少量相似样本。上涨占比只描述这些样本，不能推算未来胜率。
        </div>
        <div class="ev-metrics-row" style="margin-top:12px;text-align:center;">
          <div class="stat"><small>样例 +60日中位</small><strong class="num">${fmtPct(anSum.median_60, true, 1)}</strong><small>样本上涨占比 ${anSum.win_rate_60 ?? "—"}%</small></div>
          <div class="stat"><small>样例 +120日中位</small><strong class="num">${fmtPct(anSum.median_120, true, 1)}</strong><small>样本上涨占比 ${anSum.win_rate_120 ?? "—"}%</small></div>
          <div class="stat"><small>续跌中位数</small><strong class="num warn">${fmtPct(anSum.median_further_dd, true, 1)}</strong><small>最差 ${fmtPct(anSum.worst_further_dd, true, 1)}</small></div>
        </div>
        <div class="stack" style="gap:8px;margin-top:10px;">
          ${topAnalogs.map((a, idx) => `
            <button type="button" class="link-card" data-an-pick="${idx}" style="text-align:left;cursor:pointer;border-color:${idx === state.analogIdx ? "var(--brand)" : "var(--line)"};background:${idx === state.analogIdx ? "var(--brand-soft)" : "var(--surface)"}">
              <div>
                <strong>#${a.rank} · ${esc(a.short_label || a.title)}</strong>
                <small style="display:block;margin-top:2px;">${esc(a.start_date)} ~ ${esc(a.end_date)}</small>
              </div>
              <span class="pill ${idx === state.analogIdx ? "ok" : "plain"}">${idx === state.analogIdx ? "对比中" : "查看"}</span>
            </button>
          `).join("")}
        </div>
      </section>
    `;
  }

  function renderResearchLibrary() {
    const report = (file, title, note) => readingLink("file", title, `./pages/reports/${file}.html`, note);
    return `<div class="stack more-home">
      <nav class="card library-tools" aria-label="常用工具">
        <a href="./pages/calc.html#calc" aria-label="两融担保与压力测算">${icon("calc", 23)}担保测算</a>
        <a href="https://hertz-han.github.io/qdii-panel/" target="_blank" rel="noopener noreferrer" aria-label="QDII 溢价与限额，打开外部网站">
          ${icon("bars", 23)}溢价限额${icon("external", 11)}
        </a>
        <button type="button" id="more-glossary">${icon("info", 23)}金融术语</button>
        <button type="button" data-detail="journal">${icon("book", 23)}决策日志</button>
      </nav>
      <section><h2>建仓与半导体</h2>
        <div class="menu-list">
          ${readingLink("chart", "纳指分批建仓", "./pages/reports/qqqm-model.html", "QQQM 常规与防守节奏的历史表现")}
          ${readingLink("chip", "半导体信号与税后策略", "./pages/reports/smh-lighthouse.html", "SMH 选型、波动风险与年度互抵")}
        </div>
      </section>
      <section><h2>纳指融资 · V3.2</h2>
        <div class="menu-list">
          ${report("v32-causal-architecture", "融资策略的依据与检验", "杠杆成本、仓位上限与过拟合风险")}
          ${report("v32-excess-outlook", "40 年超额收益与 2027 展望", "收益集中在哪些阶段，深跌后如何修复")}
          ${report("v32-frontier", "融资策略的五个量化课题", "剪刀差、低评级债券预警与场内溢价")}
        </div>
      </section>
      <section><h2>市场复盘与展望</h2>
        <div class="menu-list">
          ${readingLink("chart", "美股历次大跌复盘", "./pages/review/index.html", "纳指、标普与半导体的跌幅和修复时间")}
          ${readingLink("bars", "全球 17 家投行年度展望", "./pages/outlook2027/index.html", "2027 年宏观与行业观点汇总")}
          ${report("ib-2027-accuracy", "投行预测有多准", "历年目标价误差与 2027 年预测")}
        </div>
      </section>
      <small class="version-label">Easy赚 4.3.1</small>
    </div>`;
  }

  function renderResearchTab() {
    const sub = state.researchSub || "odds";
    const body = sub === "odds" ? renderResearchOdds() : sub === "history" ? renderResearchHistory() : renderResearchLibrary();
    return `<div class="stack research-view">
      ${segmented("研究频道", "res-sub", sub, [["odds", "收益分布"], ["history", "历史回测"], ["library", "研报与工具"]])}
      ${body}
    </div>`;
  }

  function mountResearchCharts() {
    const ch = window.wealthMobileCharts;
    if (!ch || state.tab !== "research" || state.detail) return;
    if (state.researchSub === "odds") {
      const lens = buildForwardMarketLens(state.snapshot);
      const kelly = buildKellyModel(state.snapshot, lens, state.oddsKellyScenario);
      ch.renderKellyChart($("kelly-stage"), $("kelly-hud"), kelly);
    } else if (state.researchSub === "history") {
      const btRows = getBacktestSlice(state.backtestRange);
      if (btRows.length >= 2) {
        ch.renderBacktestChart($("bt-stage"), $("bt-hud"), btRows);
      } else if (!state.replayError) {
        ensureReplayLoaded();
      }
      const extRounds = state.snapshot?.readings?.QQQ?.margin?.extended_replay?.rounds || [];
      const payoff = computeRoundPayoff(extRounds);
      if (payoff) ch.renderWaterfallChart($("wf-stage"), $("wf-hud"), payoff.sortedRounds, payoff.ev);

      const ddRec = state.analogs?.drawdown_recovery || state.analogs?.assets?.NDX?.drawdown_recovery || null;
      if (ddRec) {
        const selKey = state.oddsRecovKey || ddRec.episodes[ddRec.episodes.length - 1]?.key;
        ch.renderRecoveryChart($("recov-stage"), $("recov-hud"), ddRec, selKey);
      }
      const winObj = state.analogs?.assets?.[state.analogAsset]?.windows?.[state.analogWindow];
      ch.renderAnalogsChart($("an-stage"), $("an-hud"), winObj, state.analogIdx);
    }
  }

  /* ========================================================================
   * 8. 渲染 Tab 4：行情与图表（修复 P0 Bug 5：双行控件零裁切）
   * ======================================================================== */
  function getTrendSlice(symbol, rangeKey) {
    if (symbol === "SMH") {
      const daily = state.snapshot?.semiconductor?.history_daily || [];
      if (rangeKey === "3m" || rangeKey === "1y") return daily.slice(rangeKey === "3m" ? -65 : -260);
      const weekly = state.snapshot?.semiconductor?.history_weekly || [];
      if (!weekly.length) return daily;
      const series = rangeKey === "3y" ? weekly.slice(-156) : weekly;
      return series.map((r) => [r[0], r[6], r[8], r[9], r[7], r[5], r[4], r[10]]);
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

  const marketSymbols = [["QQQ", "QQQ"], ["^GSPC", "标普 500"], ["SMH", "SMH"]];
  const marketRanges = [["3m", "3 月"], ["1y", "1 年"], ["3y", "3 年"], ["all", "全量"]];
  const symbolName = () => ({ QQQ: "纳指 100", "^GSPC": "标普 500", SMH: "半导体 SMH" }[state.trendSymbol]);

  function trendLegend() {
    const smh = state.trendSymbol === "SMH";
    const items = [["brand", "收盘"], ["ma-long", "MA200"], ["ma-short", "MA20"]];
    if (smh) {
      items.push(["danger", "卖点 1"]);
      if (canSeeCost() && !state.hidePrivateMoney) items.push(["gold", "你的成本"]);
    }
    return items.map(([color, title]) => `<span><i style="background:var(--${color})"></i>${title}</span>`).join("") +
      (smh ? "" : `<span class="band-key"><i></i>开 / 持 / 关</span>`);
  }

  function renderMarketTab() {
    const valList = state.snapshot?.valuation?.markets || [];
    const fwdList = state.snapshot?.forward_valuation?.markets || [];
    const cnItems = (state.snapshot?.qqqm_system?.cn_etfs?.items || []).slice(0, 6);
    const weekly = ["3y", "all"].includes(state.trendRange);

    return `
      <div class="stack market-view">
        <section class="card trend-card">
          ${segmented("行情标的", "trend-sym", state.trendSymbol, marketSymbols, "symbols")}
          <div class="chart-card-head">
            <h2 class="chart-card-title">${symbolName()} <small>${weekly ? "周线" : "日线"}</small></h2>
            <button type="button" class="landscape-btn" id="btn-fs-trend" aria-label="横屏全屏">${icon("expand", 18)} 全屏</button>
          </div>
          <div class="chart-hud price-hud" id="trend-hud"></div>
          <div class="chart-stage" id="trend-stage"></div>
          ${segmented("行情区间", "trend-rng", state.trendRange, marketRanges, "compact")}
          <div class="chart-legend" id="trend-legend">${trendLegend()}</div>
        </section>

        <section class="card price-list">
          <div class="split close-heading"><h2>美股收盘</h2><small>${shortDay(state.snapshot?.readings?.QQQ?.close?.date)} · 日涨跌</small></div>
          ${[["QQQ","纳指 100"],["^GSPC","大盘指数"],["SMH","半导体"]].map(priceRow).join("")}
        </section>
        <section class="card card-compact" id="market-valuation">
          <div class="card-head">
            <span class="eyebrow">估值分位</span>
            <span class="pill plain">${esc(state.snapshot?.forward_valuation?.as_of || "")}</span>
          </div>
          <div class="stack" style="gap:10px;">
            ${[["QQQ", "纳指 100"], ["^GSPC", "标普 500"]].map(([sym, name]) => {
              const ttm = valList.find((x) => x.symbol === sym);
              const fwd = fwdList.find((x) => x.symbol === sym);
              const pTtm = Number.isFinite(ttm?.percentile) ? ttm.percentile : 0;
              const pFwd = Number.isFinite(fwd?.rank5y) ? fwd.rank5y : 0;
              return `
                <div class="metric-tile">
                  <div class="metric-tile-top">
                    <strong style="margin:0;font-size:13.5px;">${name}</strong>
                    <span class="num">TTM <b>${ttm?.trailing_pe ? ttm.trailing_pe.toFixed(1) + "x" : "—"}</b> · 前瞻 <b>${fwd?.pe ? fwd.pe.toFixed(1) + "x" : "—"}</b></span>
                  </div>
                  <div class="metric-grid-2" style="margin-top:8px;">
                    <div>
                      <small style="margin:0;">近10年 TTM 分位 <b class="num" style="color:var(--ink)">${ttm?.percentile != null ? ttm.percentile.toFixed(0) + "%" : "—"}</b></small>
                      <div class="mini-progress"><i class="${pTtm > 75 ? "is-bad" : pTtm > 50 ? "is-warn" : ""}" style="width:${clamp(pTtm)}%"></i></div>
                    </div>
                    <div>
                      <small style="margin:0;">近5年前瞻分位 <b class="num" style="color:var(--ink)">${fwd?.rank5y != null ? fwd.rank5y.toFixed(0) + "%" : "—"}</b></small>
                      <div class="mini-progress"><i class="${pFwd > 75 ? "is-bad" : pFwd > 50 ? "is-warn" : ""}" style="width:${clamp(pFwd)}%"></i></div>
                    </div>
                  </div>
                </div>
              `;
            }).join("")}
          </div>
        </section>

        <!-- 6 只场内纳指 ETF 速览 -->
        <section class="card card-compact">
          <div class="card-head">
            <span class="eyebrow">场内 ETF 溢价</span>
            <button type="button" class="text-btn" id="market-compare">查看比价 ${icon("arrow", 14)}</button>
          </div>
          <div class="etf-grid">
            ${cnItems.map((it) => {
              const hot = Number.isFinite(it.est_prem_pct) && it.est_prem_pct >= 12;
              const warm = Number.isFinite(it.est_prem_pct) && it.est_prem_pct >= 5;
              return `
                <div class="etf-tile">
                  <div class="etf-tile-head">
                    <strong>${esc((it.name || "").replace("纳指100", "").replace("纳指ETF", "").replace("纳指", ""))} <span style="color:var(--muted);font-weight:500">${esc(it.code)}</span></strong>
                    ${Number.isFinite(it.est_prem_pct) ? `<span class="pill ${hot ? "danger" : warm ? "warn" : "ok"}" style="padding:2px 6px;font-size:10px;">溢 ${it.est_prem_pct.toFixed(1)}%</span>` : ""}
                  </div>
                  <div class="etf-tile-px num">¥${Number.isFinite(it.price) ? it.price.toFixed(3) : "—"}</div>
                  <small class="num">净值 ${Number.isFinite(it.nav) ? it.nav.toFixed(4) : "—"} · 中位 ${Number.isFinite(it.med60_prem_pct) ? it.med60_prem_pct.toFixed(1) + "%" : "—"}</small>
                </div>
              `;
            }).join("")}
          </div>
        </section>

        <button type="button" class="link-card" data-jump-tab="research" data-jump-sub="history">
          <div>
            <strong>40 年回测与历史回撤修复</strong>
            <small style="display:block;margin-top:2px;">对照融资和纯底仓的历史净值</small>
          </div>
          ${icon("arrow", 17)}
        </button>
      </div>
    `;
  }

  function mountMarketCharts() {
    const ch = window.wealthMobileCharts;
    if (!ch || state.tab !== "market") return;
    const rows = getTrendSlice(state.trendSymbol, state.trendRange);
    if (state.trendSymbol === "SMH") {
      const sm = computeSemiSummary();
      ch.renderSmhChart($("trend-stage"), $("trend-hud"), rows, { sell1: sm.sell1, avgCost: sm.avgCost, showCost: canSeeCost() && !state.hidePrivateMoney });
    } else {
      ch.renderTrendChart($("trend-stage"), $("trend-hud"), rows, { symbol: state.trendSymbol });
    }
  }

  /* ========================================================================
   * 9. 渲染 Tab 5：更多（V3.2 / 半导体生态雷达+剪刀差 / 决策日志 / 后置折叠研报）
   * ======================================================================== */
  function readingLink(glyph, title, href, detail) {
    return `<a class="menu-row" href="${esc(href)}">
      ${icon(glyph, 21)}<span>${esc(title)}<small>${esc(detail)}</small></span>${icon("arrow", 16)}
    </a>`;
  }

  function renderMoreTab(sub) {
    const unlocked = isUnlocked();
    const journal = getDecisionJournal();
    let panelHtml = "";

    if (sub === "v32") {
      const v32 = computeV32Decision(state.v32Symbol);
      const fState = getFinancingState();
      const prem = v32.prem;
      panelHtml = `
        <section class="card card-compact">
          <div class="card-head">
            <h2>周检结论</h2>
            <button type="button" class="sub-link" id="brief-info">${esc(v32.weekly?.date || "待更新")} ${icon("info", 16)}</button>
          </div>
          <div class="split v32-focus">
            <strong class="hero-value">${esc(v32.capText)}</strong>
            <span class="signal ${v32.tone}">${esc(v32.actionTitle)}</span>
          </div>
          <p class="hero-reason">${esc(v32.reason)}</p>
          <div class="brief-stats">
            ${stat("QQQ 收盘", "$" + fmt2(v32.close?.price), "美元 · 日收")}
            <button type="button" data-tip-key="vol20">${stat("20 日波动", fmtPct(v32.weekly?.volatility, false, 1), "红线 30%", v32.weekly?.vol_ok === false ? "danger" : "")}</button>
            <button type="button" data-tip-key="dev200">${stat("距 200 日线", fmtPct(v32.weekly?.deviation), esc(v32.trendMeta.label))}</button>
          </div>
        </section>
        <section class="card">
          <div class="card-head"><h2>融资标的</h2><small>同步到今日页</small></div>
          <div class="symbol-grid">
            ${["QQQ", "513100", "159941", "159696", "513390"].map((code) =>
              `<button type="button" class="chip-btn ${state.v32Symbol === code ? "is-active" : ""}" aria-pressed="${state.v32Symbol === code}" data-v32-sym="${code}">${V32_ETF_NAMES[code]}</button>`
            ).join("")}
          </div>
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
            <h2>${esc(v32.symbolLabel)} · 记录</h2>
            <span class="pill ${unlocked ? "ok" : "plain"}">${unlocked && !trialOnly(STORAGE_FINANCING) ? "自动加密保存" : "示例试算"}</span>
          </div>
          <div class="grid-2" style="margin-bottom:8px;">
            <button type="button" class="${v32.pos.status !== "held" ? "btn-primary" : "btn-secondary"}" data-v32-set="flat" style="height:40px;font-size:13.5px;">未融资 (0%)</button>
            <button type="button" class="${v32.pos.status === "held" ? "btn-primary" : "btn-secondary"}" data-v32-set="held" style="height:40px;font-size:13.5px;">已开融资</button>
          </div>
          ${fState.history.length ? `
            <div class="check-list" style="margin-top:8px;">
              ${fState.history.slice(0, 6).map((h) => `
                <div class="check-row">
                  <strong>${esc(V32_ETF_NAMES[h.symbol] || h.symbol)} · ${h.action === "held" || h.action === "open" ? "已融资" : "未融资/结清"}</strong>
                  <span class="check-row-val num">${esc(h.date)}</span>
                </div>
              `).join("")}
            </div>
          ` : `<small>记录融资状态后，可在这里查看最近 6 次变动。</small>`}
        </section>
      `;
    } else if (sub === "semi") {
      const sm = computeSemiSummary();
      const ecoScore = sm.eco?.score;
      const summary = {
        orange: `20 日波动率 ${fmtPct(sm.m.vol20, false, 1)}。回补需低于 45%，并连续 3 天收在上行的 20 日均线上方。`,
        red: "价格已高出 200 日均线至少 40%。复核超配部分、目标权重和税费。",
        green: "美元账户占比在 10% 至 20% 时维持不动。超出 20% 时，再核对价格与均线。",
        blue: "五项条件已满足。只在实际持仓低于目标时分步回补。",
        stale: "等待信用利差和金融条件数据更新。",
      }[sm.sig.state] || "行情待更新。";
      const pillars = { credit_fin: "信用与金融条件", vol_options: "股价与期权波动", chain_breadth: "产业链个股", real_cycle: "行业周期" };
      const conditions = { baa_green: "信用环境正常", deep_dd: "较一年高点回落至少 20%", vol_calm: "20 日波动率", above_ma20_3d: "连续 3 天站上 20 日线", ma20_up: "20 日均线方向" };
      const comps = Array.isArray(sm.eco?.components) ? sm.eco.components : [];
      panelHtml = `
        <section class="card card-compact">
          <div class="card-head">
            <h2>SMH <small>${shortDay(sm.m.date)}</small></h2>
            <button type="button" class="landscape-btn" id="btn-fs-smh-direct">${icon("expand", 18)} 全屏</button>
          </div>
          <div class="signal-price-row">
            <span class="signal-price num">$${fmt2(sm.close)}</span>
            <span class="pill ${sm.tone}">${semiAction(sm)}</span>
          </div>
          <p class="hero-reason">${esc(summary)}</p>
          <details class="smh-notes"><summary>持仓与税费 ${icon("down", 14)}</summary><p>示例按 20% 税率、同账户年内盈亏互抵估算。卖出盈利持仓换仓可能提前产生税费，实际以账户适用规则为准。</p></details>
          <div class="metric-grid-2">
            <div class="metric-tile">
              <div class="metric-tile-top"><span class="inline-title">回撤差 · 对比 QQQ${tipBtn("scissors")}</span></div>
              <strong class="num" style="color:${Number(sm.m.scissors_pp) >= 15 ? "var(--warn)" : "var(--ink)"}">${Number.isFinite(Number(sm.m.scissors_pp)) ? `${Number(sm.m.scissors_pp) > 0 ? "+" : ""}${Number(sm.m.scissors_pp).toFixed(1)}pp` : "—"}</strong>
              <small class="num">SMH ${fmtPct(sm.m.dd_252, true, 1)}<br>QQQ ${fmtPct(sm.m.qqq_dd_252, true, 1)}</small>
            </div>
            <div class="metric-tile">
              <div class="metric-tile-top"><span>200 日线以上 5%</span></div>
              <strong class="num" style="color:var(--danger)">$${fmt2(sm.sell1)}</strong>
              <small class="num">距现价 ${sm.close > 0 ? fmtPct(((sm.sell1 / sm.close) - 1) * 100, true, 1) : "—"}</small>
            </div>
          </div>
        </section>

        <!-- 4 支柱 26 年周期生态雷达 -->
        <section class="card card-compact">
          <div class="card-head">
            <h2 class="inline-title">行业风险 ${tipBtn("eco_radar")}</h2>
            <span class="pill ${ecoScore >= 60 ? "danger" : "ok"} num">${Number.isFinite(ecoScore) ? `${ecoScore < 40 ? "健康" : ecoScore < 60 ? "中性" : "警戒"} · ${ecoScore.toFixed(1)}/100` : "—"}</span>
          </div>
          <p class="hero-reason">${Number.isFinite(sm.eco.score_chg_4w) ? `较 4 周前 ${signed(sm.eco.score_chg_4w, 1)} 分` : "暂无四周对比"}</p>
          <div class="pillar-list">
            ${comps.map((c) => {
              const ratio = c.max > 0 ? Math.min(100, (Number(c.points) / Number(c.max)) * 100) : 0;
              const barCls = c.state === "red" ? "is-bad" : c.state === "warn" ? "is-warn" : "";
              return `
                <div class="pillar-row">
                  <div class="pillar-head">
                    <strong>${esc(pillars[c.id] || c.name)}</strong>
                    <span class="num" style="font-weight:700">${c.points} / ${c.max}</span>
                  </div>
                  <div class="mini-progress" style="height:5px;"><i class="${barCls}" style="width:${Math.max(0, ratio).toFixed(0)}%"></i></div>
                  <div class="pillar-sub">
                    <span>${esc(c.reading)}</span>
                  </div>
                </div>
              `;
            }).join("")}
          </div>
        </section>

        <!-- 5 项右侧买点门槛清单 -->
        <section class="card card-compact">
          <div class="card-head">
            <h2>回补条件 <small>${sm.passedCount} / ${sm.checklist.length}</small></h2>
            <small>${!sm.checklist.length ? "待核" : sm.passedCount === sm.checklist.length ? "已满足" : `还差 ${sm.checklist.length - sm.passedCount} 项`}</small>
          </div>
          <div class="check-list">
            ${sm.checklist.map((c) => `
              <div class="check-row">
                <div class="check-row-left">
                  <span class="check-mark ${c.passed ? "pass" : "fail"}">${c.passed ? "✓" : "✕"}</span>
                  <div>
                    <strong>${esc(conditions[c.id] || c.name)}</strong>
                    <small>目标：${esc(c.target)}</small>
                  </div>
                </div>
                <span class="check-row-val num">${esc(c.current)}</span>
              </div>
            `).join("")}
          </div>
        </section>

        <!-- 持仓与税务测算卡（未授权成员仅展示脱敏参考；开启隐身时同步遮蔽金额） -->
        ${(() => {
          const isRealSemi = unlocked && getVaultMeta().permissions?.showSemi;
          const m = (txt) => (isRealSemi && state.hidePrivateMoney ? "••••" : txt);
          return `<section class="card card-compact">
          <div class="card-head">
            <span class="eyebrow">${isRealSemi ? "我的 SMH 真实持仓与税务" : "仓位与税务参考测算（示例）"}</span>
            <button type="button" class="text-btn" id="btn-open-semi-form">${isRealSemi ? "修改持仓 ›" : "自定义试算 ›"}</button>
          </div>
          <div class="metric-grid-2" style="margin-top:0;">
            <div class="metric-tile">
              <div class="metric-tile-top"><span>全家庭资产占比</span></div>
              <strong class="num">${sm.weightFamily.toFixed(2)}%</strong>
              <small class="num">总资产 ${m("$" + fmt0(sm.familyTotal))}</small>
            </div>
            <div class="metric-tile">
              <div class="metric-tile-top"><span>美元账户占比</span></div>
              <strong class="num">${sm.weightAcct.toFixed(2)}%</strong>
              <small class="num">${m("$" + fmt0(sm.smhValue))} / ${m("$" + fmt0(sm.totalEquity))}</small>
            </div>
            <div class="metric-tile">
              <div class="metric-tile-top"><span>${isRealSemi ? "持仓均价与浮盈" : "演示参考线"}</span></div>
              <strong class="num" style="color:${sm.pnlPct < 0 ? "var(--danger)" : "var(--ok)"}">${fmtPct(sm.pnlPct, true, 1)}</strong>
              <small class="num">${isRealSemi ? `成本 ${m("$" + Math.round(sm.avgCost))}${sm.toBreakevenPct > 0 ? ` · 回本 +${sm.toBreakevenPct.toFixed(1)}%` : ""}` : `参考价 $${Math.round(sm.avgCost)}`}</small>
            </div>
            <div class="metric-tile">
              <div class="metric-tile-top"><span>税务保护策略</span></div>
              <strong style="font-size:14.5px;">${sm.profile.taxRegime === "hk_cn_20" ? (sm.pnlPct < 0 && !(sm.profile.ytdRealizedGain > 0) ? "保留成本垫" : "20%年度互抵") : "免税/标准"}</strong>
              <small>${sm.profile.taxRegime === "hk_cn_20" ? "年内无盈利禁盲割" : "按配置口径计算"}</small>
            </div>
          </div>
        </section>`;
        })()}
      `;
    } else {
      panelHtml = `
        <section class="card card-compact">
          <div class="card-head">
            <h2>每周记录 <small>${journal.length} 条</small></h2>
            <button type="button" class="text-btn" id="btn-add-journal">+ 记一条</button>
          </div>
          ${journal.length ? `
            <div class="check-list">
              ${journal.slice(0, 50).map((j, idx) => `
                <div class="fill-row">
                  <div class="fill-row-info">
                    <strong>${esc(j.date)} · ${esc(j.asset)} · ${j.adherence === "follow" ? "按计划" : "调整计划"}</strong>
                    <small>${esc(j.note || "无备注")}${j.userProb != null ? ` · 把握 ${esc(j.userProb)}%` : ""}</small>
                  </div>
                  <button type="button" class="mini-action-btn is-danger" data-j-del="${idx}">删除</button>
                </div>
              `).join("")}
            </div>
          ` : `<div class="empty-journal"><p>本周还没有记录</p><small>写下当时的信号、实际操作和理由，方便下次复盘。</small></div>`}
        </section>
      `;
    }

    return `<div class="stack more-detail">${panelHtml}</div>`;
  }

  function openTrendFullscreen() {
    const ch = window.wealthMobileCharts;
    if (!ch) return;
    const renderControls = () => `
      ${segmented("全屏标的", "fs-sym", state.trendSymbol, [["QQQ", "QQQ"], ["^GSPC","标普"], ["SMH","SMH"]], "compact")}
      ${segmented("全屏区间", "fs-rng", state.trendRange, marketRanges, "compact")}`;
    ch.openFullscreenChart({
      title: symbolName(),
      controlsHtml: renderControls(),
      legendHtml: trendLegend(),
      onRender(stageEl, hudEl, isRotatedFn) {
        const rows = getTrendSlice(state.trendSymbol, state.trendRange);
        if (state.trendSymbol === "SMH") {
          const sm = computeSemiSummary();
          ch.renderSmhChart(stageEl, hudEl, rows, { fullscreen: true, isRotatedFn, sell1: sm.sell1, avgCost: sm.avgCost, showCost: canSeeCost() && !state.hidePrivateMoney });
        } else {
          ch.renderTrendChart(stageEl, hudEl, rows, { fullscreen: true, isRotatedFn, symbol: state.trendSymbol });
        }
      },
      onBindControls(ctrlEl, rerender) {
        ctrlEl.onclick = (e) => {
          const s = e.target.closest("[data-fs-sym]");
          const r = e.target.closest("[data-fs-rng]");
          if (s) state.trendSymbol = s.dataset.fsSym;
          else if (r) state.trendRange = r.dataset.fsRng;
          else return;
          ctrlEl.innerHTML = renderControls();
          $("fs-chart-title").textContent = symbolName();
          $("fs-chart-legend").innerHTML = trendLegend();
          rerender();
        };
      },
    });
  }

  function openBacktestFullscreen() {
    const ch = window.wealthMobileCharts;
    if (!ch) return;
    if (getBacktestSlice(state.backtestRange).length < 2) return;
    const renderControls = () => `
      <div class="chip-row is-scroll">
        ${[["1y", "1年"], ["3y", "3年"], ["10y", "10年"], ["all", "40年"]].map(([k, l]) =>
          `<button type="button" class="chip-btn is-sm ${state.backtestRange === k ? "is-active" : ""}" data-fs-bt="${k}">${l}</button>`
        ).join("")}
      </div>
    `;
    ch.openFullscreenChart({
      title: "V3.2 回测净值",
      controlsHtml: renderControls(),
      legendHtml: `<span><i style="background:var(--brand)"></i>V3.2 融资</span><span><i style="background:#94a3b8"></i>纯底仓</span>`,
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
      <div class="chip-row is-scroll">
        ${[["NDX", "NDX"], ["SMH", "SMH"]].map(([k, l]) =>
          `<button type="button" class="chip-btn is-sm ${state.analogAsset === k ? "is-active" : ""}" data-fs-aa="${k}">${l}</button>`
        ).join("")}
        ${[["60", "60日"], ["120", "120日"], ["250", "250日"]].map(([k, l]) =>
          `<button type="button" class="chip-btn is-sm ${state.analogWindow === k ? "is-active" : ""}" data-fs-aw="${k}">${l}</button>`
        ).join("")}
      </div>
    `;
    ch.openFullscreenChart({
      title: "历史相似拟合",
      controlsHtml: renderControls(),
      legendHtml: `<span><i style="background:var(--brand)"></i>当前</span><span><i style="background:var(--ma-short)"></i>历史相似</span>`,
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

  function openKellyFullscreen() {
    const ch = window.wealthMobileCharts;
    if (!ch) return;
    const lens = buildForwardMarketLens(state.snapshot);
    const model = buildKellyModel(state.snapshot, lens);
    const renderControls = () => `
      <div class="chip-row is-scroll">
        ${[["live", model.hasLiveVol ? "实测" : "假设 22%"], ["option", lens.options ? "期权" : "假设 25.5%"], ["calm", "低波"]].map(([k, l]) =>
          `<button type="button" class="chip-btn is-sm ${state.oddsKellyScenario === k ? "is-active" : ""}" data-fs-ks="${k}">${l}</button>`
        ).join("")}
      </div>
    `;
    ch.openFullscreenChart({
      title: "融资比例与年化复利",
      controlsHtml: renderControls(),
      legendHtml: `<span><i style="background:var(--brand)"></i>净复利曲线</span><span><i style="background:var(--warn)"></i>0%基线</span>`,
      onRender(stageEl, hudEl, isRotatedFn) {
        ch.renderKellyChart(stageEl, hudEl, buildKellyModel(state.snapshot, lens, state.oddsKellyScenario), { fullscreen: true, isRotatedFn });
      },
      onBindControls(ctrlEl, rerender) {
        ctrlEl.onclick = (e) => {
          const b = e.target.closest("[data-fs-ks]");
          if (!b) return;
          state.oddsKellyScenario = b.dataset.fsKs;
          ctrlEl.innerHTML = renderControls();
          rerender();
        };
      },
    });
  }

  function openWaterfallFullscreen() {
    const ch = window.wealthMobileCharts;
    const payoff = computeRoundPayoff(state.snapshot?.readings?.QQQ?.margin?.extended_replay?.rounds || []);
    if (!ch || !payoff) return;
    ch.openFullscreenChart({
      title: "各轮融资超额收益",
      legendHtml: `<span><i style="background:var(--loss)"></i>未跑赢</span><span><i style="background:var(--gain)"></i>跑赢</span><span><i style="background:var(--gold)"></i>前 ${payoff.topN} 轮</span>`,
      onRender(stageEl, hudEl, isRotatedFn) {
        ch.renderWaterfallChart(stageEl, hudEl, payoff.sortedRounds, payoff.ev, { fullscreen: true, isRotatedFn });
      },
    });
  }

  function openRecoveryFullscreen() {
    const ch = window.wealthMobileCharts;
    const ddRec = state.analogs?.drawdown_recovery || state.analogs?.assets?.NDX?.drawdown_recovery || null;
    if (!ch || !ddRec?.episodes?.length) return;
    const renderControls = () => `
      <select class="fs-episode" aria-label="选择回撤修复阶段" id="fs-episode">
        ${ddRec.episodes.map((ep) => `<option value="${esc(ep.key)}" ${(state.oddsRecovKey || ddRec.episodes.at(-1).key) === ep.key ? "selected" : ""}>${esc(ep.label)}</option>`).join("")}
      </select>`;
    ch.openFullscreenChart({
      title: "回撤修复路径对照",
      controlsHtml: renderControls(),
      legendHtml: `<span><i style="background:var(--brand)"></i>V型</span><span><i style="background:var(--warn)"></i>W型</span><span><i style="background:var(--danger)"></i>L型长熊</span>`,
      onRender(stageEl, hudEl, isRotatedFn) {
        const key = state.oddsRecovKey || ddRec.episodes[ddRec.episodes.length - 1].key;
        ch.renderRecoveryChart(stageEl, hudEl, ddRec, key, { fullscreen: true, isRotatedFn });
      },
      onBindControls(ctrlEl, rerender) {
        ctrlEl.onchange = (e) => {
          state.oddsRecovKey = e.target.value;
          rerender();
        };
      },
    });
  }

  let sheetReturn = null;
  let clearSheetTimer;
  const motion = () => !matchMedia("(prefers-reduced-motion: reduce)").matches;
  function jumpTo(node) {
    node?.scrollIntoView({ block: "start", behavior: motion() ? "smooth" : "instant" });
  }

  function openSheet(title, subtitle, bodyHtml) {
    const bd = $("sheet-backdrop");
    const sheet = bd.querySelector(".sheet");
    clearTimeout(clearSheetTimer);
    if (!bd.classList.contains("is-open")) sheetReturn = document.activeElement;
    $("sheet-title").textContent = title;
    $("sheet-sub").textContent = subtitle || "";
    $("sheet-body").innerHTML = bodyHtml;
    sheet.style.removeProperty("--drag");
    sheet.scrollTop = 0;
    $("sheet-body").scrollTop = 0;
    document.body.style.setProperty("--focus-y", `${scrollY + innerHeight * .45}px`);
    document.body.classList.add("sheet-active");
    bd.inert = false;
    bd.setAttribute("aria-hidden", "false");
    bd.classList.add("is-open");
    sheet.focus({ preventScroll: true });
    document.querySelectorAll(".app-main,.appbar,.tabbar").forEach(n => { n.inert = true; });
  }

  function closeSheet(immediate = false) {
    const bd = $("sheet-backdrop");
    if ($("v2-unlock-pwd") && !isUnlocked()) window.wealthVault?.cancelUnlock?.();
    const wipe = () => {
      $("sheet-body").replaceChildren();
      $("sheet-title").textContent = "";
      $("sheet-sub").textContent = "";
    };
    if (bd.classList.contains("is-open")) {
      bd.classList.remove("is-open");
      document.body.classList.remove("sheet-active");
      document.querySelectorAll(".app-main,.appbar,.tabbar").forEach(n => { n.inert = false; });
      bd.inert = true;
      if (sheetReturn?.isConnected) sheetReturn.focus({ preventScroll: true });
      sheetReturn = null;
      bd.setAttribute("aria-hidden", "true");
    }
    clearTimeout(clearSheetTimer);
    if (immediate === true || !motion()) wipe();
    else clearSheetTimer = setTimeout(wipe, 300);
  }

  function confirmInSheet(title, note, action, onConfirm) {
    openSheet(title, note, `<div class="grid-2">
      <button type="button" class="btn-secondary" id="action-cancel">取消</button>
      <button type="button" class="btn-danger" id="action-confirm">${esc(action)}</button></div>`);
    $("action-cancel").onclick = closeSheet;
    $("action-confirm").onclick = () => { closeSheet(true); onConfirm(); };
  }

  function selectBook(btn) {
    const owner = btn.dataset.jumpOwner || "self";
    const id = btn.dataset.jumpBook || btn.dataset.bookPick;
    const market = btn.dataset.jumpMarket;
    if (!id || !["cn_etf_rmb", "qqqm_usd"].includes(market)) return;
    if (owner !== "self" && !getManagedMembers().some(m => m.id === owner && !m.storeInvalid)) return;
    state.entryOwnerScope = owner;
    state.entryChannel = market;
    state.entryParamsOpen = false;
    state.scopeBooks.set(owner, id);
    saveMarketPref(market);
    if (owner === "self") {
      const { store } = ensureQqqmStore(owner);
      if (Object.hasOwn(store.books, id)) saveQqqmStore(store, owner);
    }
    closeSheet();
    renderApp();
    window.scrollTo(0, 0);
  }

  function bindSheet() {
    const bd = $("sheet-backdrop");
    const sheet = bd.querySelector(".sheet");
    let drag = null;
    bd.addEventListener("click", e => {
      const btn = e.target.closest("button");
      if (e.target === bd || btn?.matches(".sheet-close")) return closeSheet();
      if (btn?.dataset.tipKey) openGlossarySheet(btn.dataset.tipKey);
      if (btn?.dataset.bookPick) selectBook(btn);
      if (btn?.dataset.bookAction) openBookAction(btn.dataset.bookAction);
    });
    sheet.addEventListener("pointerdown", e => {
      if (!e.isPrimary || e.target.closest("button") || !e.target.closest(".sheet-head,.sheet-handle")) return;
      drag = { id: e.pointerId, top: e.clientY, start: performance.now(), offset: 0 };
      sheet.setPointerCapture(e.pointerId);
    });
    sheet.addEventListener("pointermove", e => {
      if (drag?.id !== e.pointerId) return;
      drag.offset = Math.max(0, e.clientY - drag.top);
      sheet.classList.add("dragging");
      sheet.style.setProperty("--drag", `${drag.offset}px`);
    });
    const finish = e => {
      if (drag?.id !== e.pointerId) return;
      const speed = drag.offset / Math.max(1, performance.now() - drag.start);
      const dismiss = drag.offset > 90 || (drag.offset > 35 && speed > .6);
      drag = null;
      sheet.classList.remove("dragging");
      sheet.style.removeProperty("--drag");
      if (e.type === "pointerup" && dismiss) closeSheet();
    };
    ["pointercancel", "pointerup", "lostpointercapture"].forEach(evt => sheet.addEventListener(evt, finish));
    document.addEventListener("keydown", (e) => {
      if (!bd.inert && e.key === "Escape") closeSheet();
    });
  }

  function openGlossaryIndex() {
    openSheet("金融术语", "", `<div class="menu-list" data-glossary-index>
      ${Object.entries(GLOSSARY_CARDS).map(([key, item]) =>
        `<button type="button" class="menu-row" data-tip-key="${key}"><span>${esc(item.title)}</span>${icon("arrow", 16)}</button>`
      ).join("")}
    </div>`);
  }

  const ledgerStorageLabel = () => !isUnlocked() ? "访客账本保存在本机，并同步至云端供管理员汇总。"
    : getActiveEntryOwner().startsWith("cloud:") ? "正在代管云端成员，保存后会更新对方的账本。" : "保存后在本机加密，不上传个人账本。";

  function openGlossarySheet(key) {
    const c = GLOSSARY_CARDS[key];
    if (!c) return;
    const fromIndex = $("sheet-body").querySelector("[data-glossary-index]");
    openSheet(c.title, "", `<div class="term-copy">
        <p>${esc(c.plain)}</p><p>${esc(c.meaning)}</p><small>${esc(c.validity)}</small>
      </div>${fromIndex ? '<button type="button" id="glossary-back" class="btn-secondary">返回术语表</button>' : ""}`);
    $("glossary-back")?.addEventListener("click", openGlossaryIndex);
  }

  const isIsoDay = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

  // Legacy exports may omit fill IDs, and the display order is chronological.
  function fillIndex(book, ctx, row) {
    if (book.id !== ctx.book.id || JSON.stringify(book.fills) !== JSON.stringify(ctx.book.fills)) {
      closeSheet();
      showToast("成交记录已变更，请重新核对");
      return -1;
    }
    return ctx.book.fills.indexOf(row);
  }

  function openFillSheet({ mode = "create", editIdx = -1, trancheIdx = -1 } = {}) {
    const ctx = computeEntryContext();
    const isRmb = ctx.isRmb;
    const existing = mode === "edit" ? ctx.fills[editIdx] : null;
    const tranche = trancheIdx >= 0 ? ctx.remSchedule[trancheIdx] : null;

    const defDate = existing?.date || ctx.marketToday;
    const defSym = existing?.symbol || tranche?.symbol || (isRmb ? (ctx.pickedCn?.code || ctx.book.etfCode) : "QQQM");
    const quote = isRmb ? Number(ctx.cnItems.find(x => x.code === defSym)?.price) : ctx.refPrice;
    const defPx = existing?.fillPrice ? Number(existing.fillPrice) : (Number.isFinite(quote) && quote > 0 ? quote : "");
    const defShares = existing?.shares
      ? Number(existing.shares)
      : (tranche ? (isRmb ? Math.max(100, tranche.wholeSh) : Math.max(1, tranche.wholeSh)) : (isRmb ? 1000 : 10));

    const symOptions = isRmb
      ? Object.entries(CN_ETF_META).map(([code, name]) =>
          `<option value="${code}" ${defSym === code ? "selected" : ""}>${code} ${name.split("纳指")[0]}</option>`
        ).join("")
      : `<option value="QQQM" selected>QQQM 美元</option>`;

    openSheet(
      mode === "edit" ? "修改成交打卡记录" : (tranche ? `第 ${tranche.seq} 笔成交打卡` : "手动记一笔成交"),
      ledgerStorageLabel(),
      `
        <form id="fill-sheet-form" novalidate>
          <div class="grid-2">
            <div class="field"><label for="fs-date">实际成交日期</label><input id="fs-date" type="date" class="input num" value="${esc(defDate)}" required></div>
            <div class="field"><label for="fs-sym">成交标的</label><select id="fs-sym" class="input">${symOptions}</select></div>
            <div class="field"><label for="fs-px">成交均价（${isRmb ? "¥" : "$"}）</label><input id="fs-px" type="number" class="input num" inputmode="decimal" min="${isRmb ? "0.001" : "0.01"}" step="any" placeholder="输入实际均价" value="${defPx}" required></div>
            <div class="field"><label for="fs-sh">成交股数${isRmb ? "（整手）" : ""}</label><input id="fs-sh" type="number" inputmode="decimal" class="input num" min="${isRmb ? "100" : "0.01"}" step="${isRmb ? "100" : "0.0001"}" value="${defShares}" required></div>
          </div>
          <div class="meta-box" style="margin-bottom:12px;">
            <div class="meta-row"><span>本次实付金额</span><strong id="fs-calc-amt" class="num">${defPx ? fmtMoney(defPx * defShares, isRmb, 2) : "—"}</strong></div>
            ${tranche ? `<div class="meta-row"><span>原计划预算</span><strong class="num">${fmtMoney(tranche.amount, isRmb)}</strong></div>` : ""}
          </div>
          <p class="form-msg" id="fs-msg"></p>
          <button type="submit" class="btn-primary">${mode === "edit" ? "保存修改" : "确认打卡"}</button>
        </form>
      `
    );

    const calcPreview = () => {
      const px = Number($("fs-px").value) || 0;
      const sh = Number($("fs-sh").value) || 0;
      const amtEl = $("fs-calc-amt");
      if (amtEl) amtEl.textContent = px > 0 && sh > 0 && Number.isFinite(px * sh) ? fmtMoney(px * sh, isRmb, 2) : "—";
    };
    $("fs-px")?.addEventListener("input", calcPreview);
    $("fs-sh")?.addEventListener("input", calcPreview);
    $("fs-sym")?.addEventListener("change", () => {
      if (!isRmb) return;
      const code = $("fs-sym").value;
      const found = ctx.cnItems.find((x) => x.code === code);
      $("fs-px").value = Number.isFinite(found?.price) && found.price > 0 ? found.price.toFixed(3) : "";
      calcPreview();
    });

    $("fill-sheet-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const dt = $("fs-date").value;
      const sym = $("fs-sym").value;
      const px = Number($("fs-px").value);
      const sh = Number($("fs-sh").value);
      const msg = $("fs-msg");
      if (!isIsoDay(dt) || !Number.isFinite(px * sh) || px < (isRmb ? .001 : .01) || sh <= 0) {
        msg.className = "form-msg is-err";
        msg.textContent = "请填写有效的日期、成交价与股数";
        return;
      }
      if (!isRmb && (sh < .01 || Number(sh.toFixed(4)) !== sh)) {
        msg.textContent = "美元成交至少 0.01 股，最多保留 4 位小数";
        return;
      }
      if (isRmb && sh % 100 !== 0) {
        msg.className = "form-msg is-err";
        msg.textContent = "人民币 ETF 的股数须为 100 的整数倍";
        return;
      }
      const { store, book } = ensureQqqmStore();
      if (book.id !== ctx.book.id) { closeSheet(); showToast("账本已变更，请重新填写"); return; }
      if (!Array.isArray(book.fills)) book.fills = [];
      if (mode === "edit" && existing) {
        const target = book.fills[fillIndex(book, ctx, existing)];
        if (!target) return;
        if (target) {
          target.date = dt;
          target.symbol = sym;
          target.fillPrice = px;
          target.shares = isRmb ? Math.round(sh) : Number(sh.toFixed(4));
          target.updatedAt = Date.now();
        }
      } else {
        book.fills.push({
          id: makeFillId(),
          date: dt,
          symbol: sym,
          fillPrice: px,
          shares: isRmb ? Math.round(sh) : Number(sh.toFixed(4)),
          updatedAt: Date.now(),
        });
      }
      book.fills.sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));
      if (!book.planStartDate) book.planStartDate = book.fills[0].date;
      book.updatedAt = Date.now();
      store.books[book.id] = book;
      if (!await saveQqqmStore(store)) return;
      closeSheet();
      renderApp();
      showToast("已记录成交并更新排期");
    });
  }

  function openConfirmDeleteFillSheet(fillIdx) {
    const ctx = computeEntryContext();
    const f = ctx.fills[fillIdx];
    if (!f) return;
    openSheet(
      "撤销该笔成交打卡",
      "撤销后将立即按剩余现金重新计算后续排期",
      `
        <div class="meta-box">
          <div class="meta-row"><span>成交标的</span><strong>${esc(f.symbol)}</strong></div>
          <div class="meta-row"><span>成交日期</span><strong class="num">${esc(f.date)}</strong></div>
          <div class="meta-row"><span>价格 × 股数</span><strong class="num">${esc(f.fillPrice)} × ${esc(f.shares)}</strong></div>
        </div>
        <div class="grid-2">
          <button type="button" class="btn-secondary" id="cd-cancel">取消</button>
          <button type="button" class="btn-danger" id="cd-confirm">确认撤销</button>
        </div>
      `
    );
    $("cd-cancel")?.addEventListener("click", closeSheet);
    $("cd-confirm")?.addEventListener("click", async () => {
      const { store, book } = ensureQqqmStore();
      const idx = fillIndex(book, ctx, f);
      if (idx < 0) return;
      book.fills.splice(idx, 1);
      book.updatedAt = Date.now();
      store.books[book.id] = book;
      if (!await saveQqqmStore(store)) return;
      closeSheet();
      renderApp();
      showToast("已撤销该笔打卡并重算排期");
    });
  }

  function openBookFormSheet(mode = "new") {
    const { store, book } = ensureQqqmStore();
    const isRmb = state.entryChannel === "cn_etf_rmb";
    if (mode === "del") {
      openSheet(
        "删除独立账本",
        `确定要删除「${book.name}」及其所有打卡记录吗？`,
        `
          <div class="grid-2">
            <button type="button" class="btn-secondary" id="bk-del-cancel">取消</button>
            <button type="button" class="btn-danger" id="bk-del-ok">确认删除</button>
          </div>
        `
      );
      $("bk-del-cancel")?.addEventListener("click", closeSheet);
      $("bk-del-ok")?.addEventListener("click", async () => {
        delete store.books[book.id];
        store.bookOrder = store.bookOrder.filter((id) => id !== book.id);
        store.activeBookId = store.bookOrder.find((id) => store.books[id]?.market === state.entryChannel) || store.bookOrder[0] || "";
        if (!await saveQqqmStore(store)) return;
        closeSheet();
        renderApp();
        showToast("已删除账本");
      });
      return;
    }

    const isRename = mode === "rename";
    openSheet(
      isRename ? "重命名账本" : "新建独立建仓账本",
      ledgerStorageLabel(),
      `
        <form id="bk-form">
          <div class="field"><label for="bk-name">账本名称</label><input id="bk-name" type="text" class="input" maxlength="24" value="${isRename ? esc(book.name) : (isRmb ? "新人民币纳指计划" : "新美元 QQQM 计划")}" required></div>
          ${!isRename ? `<div class="field"><label for="bk-amt">初始总预算（${isRmb ? "人民币 ¥" : "美元 $"}）</label><input id="bk-amt" type="number" class="input num" min="1000" inputmode="decimal" step="any" value="${isRmb ? 100000 : 20000}" required></div>` : ""}
          <button type="submit" class="btn-primary">${isRename ? "保存名称" : "创建账本"}</button>
        </form>
      `
    );
    $("bk-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = $("bk-name").value.trim().slice(0, 24);
      if (!name) return;
      if (isRename) {
        book.name = name;
        book.updatedAt = Date.now();
        store.books[book.id] = book;
      } else {
        const nid = makeBookId();
        const amt = Math.max(0, Number($("bk-amt")?.value) || (isRmb ? 100000 : 20000));
        store.books[nid] = {
          id: nid, name, market: state.entryChannel,
          etfCode: isRmb ? getDefaultCnCode() : "QQQM",
          amount: amt,
          rfRate: isRmb ? (state.snapshot?.qqqm_system?.cn_etfs?.default_rf_pct ?? 1.5) : (state.snapshot?.qqqm_system?.factors?.rf_rate_pct ?? 3.88),
          planStartDate: null, fills: [], updatedAt: Date.now(),
        };
        store.bookOrder.push(nid);
        store.activeBookId = nid;
      }
      if (!await saveQqqmStore(store)) return;
      closeSheet();
      renderApp();
      showToast(isRename ? "已重命名账本" : "✓ 已创建新账本");
    });
  }

  function openShareSheet(ctx) {
    const text = buildWechatShareText(ctx);
    openSheet(
      "微信分享计划文案",
      "计划包含账本名与金额，分享前请核对。",
      `
        <textarea class="share-textarea" id="wx-share-text" readonly>${esc(text)}</textarea>
        <div class="grid-2">
          ${navigator.share ? `<button type="button" class="btn-secondary" id="wx-native">系统分享</button>` : `<button type="button" class="btn-secondary" id="wx-close">关闭</button>`}
          <button type="button" class="btn-primary" id="wx-copy-btn">一键复制文案</button>
        </div>
      `
    );
    $("wx-close")?.addEventListener("click", closeSheet);
    $("wx-native")?.addEventListener("click", async () => {
      try { await navigator.share({ text }); }
      catch (e) { if (e.name !== "AbortError") showToast("分享未完成，可复制文案"); }
    });
    $("wx-copy-btn")?.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(text);
        showToast("✓ 已复制微信计划文案");
      } catch {
        const ta = $("wx-share-text");
        ta?.select();
        try { document.execCommand("copy"); showToast("✓ 已复制微信计划文案"); } catch { showToast("请长按文本框手动复制"); }
      }
    });
  }

  function parseAnyImportedBooks(rawText) {
    let obj;
    try { obj = JSON.parse(rawText); } catch { throw new Error("JSON 格式无效，请检查文件或粘贴内容"); }
    const numeric = v => (typeof v === "number" || (typeof v === "string" && v.trim())) && Number.isFinite(Number(v));
    const normalize = (src, idx) => {
      const fail = message => { throw new Error(`第 ${idx + 1} 本账本${message}，未导入任何账本`); };
      if (!src || Array.isArray(src) || typeof src !== "object" || !numeric(src.amount) || Number(src.amount) < 0) fail("预算无效");
      const market = src.market ?? "qqqm_usd";
      if (market !== "cn_etf_rmb" && market !== "qqqm_usd") fail("市场类型无效");
      const cn = market === "cn_etf_rmb";
      const code = cn ? String(src.etfCode || getDefaultCnCode()) : "QQQM";
      if (cn && !Object.hasOwn(CN_ETF_META, code)) fail("标的代码无效");
      if (src.planStartDate && !isIsoDay(src.planStartDate)) fail("启动日期无效");
      const rf = src.rfRate === "" || src.rfRate == null ? null : src.rfRate;
      if (rf !== null && (!numeric(rf) || Number(rf) < 0)) fail("利率无效");
      if (src.fills != null && !Array.isArray(src.fills)) fail("成交列表无效");
      const fills = (src.fills || []).map((f, i) => {
        const date = String(f?.date || "").slice(0, 10);
        const symbol = String(f?.symbol || code);
        const px = Number(f?.fillPrice), shares = Number(f?.shares);
        if (!isIsoDay(date) || !numeric(f?.fillPrice) || !numeric(f?.shares) ||
            !Number.isFinite(px * shares) || px <= 0 || shares <= 0 ||
            (cn ? !Object.hasOwn(CN_ETF_META, symbol) || shares % 100 !== 0 : symbol !== "QQQM")) {
          fail(`第 ${i + 1} 笔成交无效`);
        }
        return { id: makeFillId(), date, symbol, fillPrice: px, shares, updatedAt: Date.now() };
      });
      return {
        id: makeBookId(), name: String(src.name || "").trim().slice(0, 24) || "导入账本",
        market, etfCode: code, amount: Number(src.amount), rfRate: rf === null ? null : Number(rf),
        planStartDate: src.planStartDate || null, fills, updatedAt: Date.now(),
      };
    };

    // Preserve the complete book order, even if a legacy export omitted some IDs.
    let list;
    if (obj?.books && typeof obj.books === "object") {
      const order = Array.isArray(obj.bookOrder) ? obj.bookOrder : [];
      const keys = new Set([...order, ...Object.keys(obj.books)]);
      list = Array.from(keys, id => Object.hasOwn(obj.books, id) ? obj.books[id] : null);
    } else {
      list = Array.isArray(obj) ? obj : [obj];
    }
    if (!list.length) throw new Error("找不到可导入的账本");
    return list.map((item, i) => normalize(item?.book || item, i));
  }

  function openBookIoSheet(mode) {
    const { store, book } = ensureQqqmStore();
    if (mode === "export") {
      const singleJson = JSON.stringify({
        schema: "wealth-guide-qqqm-book/v2",
        exportedAt: new Date().toISOString(),
        book: {
          name: book.name,
          market: book.market,
          etfCode: book.etfCode,
          amount: book.amount,
          rfRate: book.rfRate,
          planStartDate: book.planStartDate || null,
          fills: book.fills || [],
        },
      }, null, 2);
      const allJson = JSON.stringify({
        version: 4,
        activeBookId: store.activeBookId,
        bookOrder: store.bookOrder,
        books: store.books,
      }, null, 2);
      openSheet(
        "导出建仓账本 JSON",
        "导出内容为明文，包含预算与成交记录，请妥善保管。",
        `
          <textarea id="book-export-ta" class="share-textarea num" rows="9" readonly>${esc(singleJson)}</textarea>
          <div class="grid-2">
            <button type="button" class="btn-primary" id="btn-exp-copy" style="height:40px;font-size:13px;">复制当前账本</button>
            <button type="button" class="btn-secondary" id="btn-exp-dl-all" style="height:40px;font-size:13px;">下载全部(${Object.keys(store.books).length}本)</button>
          </div>
        `
      );
      $("btn-exp-copy")?.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(singleJson); showToast("✓ 已复制当前账本 JSON"); }
        catch { $("book-export-ta")?.select(); try { document.execCommand("copy"); showToast("✓ 已复制 JSON"); } catch { showToast("请长按手动复制"); } }
      });
      $("btn-exp-dl-all")?.addEventListener("click", () => {
        const url = URL.createObjectURL(new Blob([allJson], { type: "application/json" }));
        const a = document.createElement("a");
        a.href = url; a.download = "qqqm-books-all.json"; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast("✓ 已下载全部账本 JSON");
      });
      return;
    }

    openSheet(
      "导入桌面端建仓账本",
      "支持桌面端单本导出的 JSON、多本数组或整份 qqqmStore（绝不覆盖现有记录）",
      `
        <div class="field">
          <label for="book-imp-file">方式一：选择 .json 文件（可选）</label>
          <input id="book-imp-file" type="file" accept=".json,application/json" class="input" style="padding-top:9px;">
        </div>
        <div class="field">
          <label for="book-imp-ta">方式二：粘贴 JSON 内容</label>
          <textarea id="book-imp-ta" class="share-textarea num" rows="7" placeholder="粘贴桌面端「📤 导出」获得的 JSON 内容…"></textarea>
        </div>
        <p class="form-msg" id="book-imp-msg"></p>
        <button type="button" class="btn-primary" id="btn-imp-confirm">确认导入账本</button>
      `
    );
    $("book-imp-file")?.addEventListener("change", async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try { $("book-imp-ta").value = await f.text(); } catch {}
    });
    $("btn-imp-confirm")?.addEventListener("click", async () => {
      const msg = $("book-imp-msg");
      try {
        const imported = parseAnyImportedBooks($("book-imp-ta").value);
        const cur = ensureQqqmStore();
        for (const b of imported) {
          cur.store.books[b.id] = b;
          cur.store.bookOrder.push(b.id);
          cur.store.activeBookId = b.id;
        }
        state.entryChannel = imported[imported.length - 1].market;
        saveMarketPref(state.entryChannel);
        if (!await saveQqqmStore(cur.store)) return;
        closeSheet();
        renderApp();
        showToast(`✓ 已导入 ${imported.length} 本建仓账本`);
      } catch (err) {
        msg.className = "form-msg is-err";
        msg.textContent = err?.message || "JSON 格式无效";
      }
    });
  }

  function openGuestProfileSheet() {
    const st = window.wealthCloudSync?.getStatus?.();
    if (!st) return;
    openSheet(
      "我的昵称与换机找回",
      st.configured ? "无需注册也能用，改昵称方便汇总；绑定找回口令后换手机不丢数据" : "当前数据已自动保存在本机浏览器（刷新不丢），云端同步接入后自动同步",
      `
        <form id="guest-nick-form">
          <div class="field">
            <label for="gp-nick">我的昵称（如：妈妈、大伯、自己小名）</label>
            <input id="gp-nick" type="text" class="input" maxlength="20" value="${esc(st.nickname || "")}" placeholder="请输入昵称" required>
          </div>
          <button type="submit" class="btn-primary">保存昵称${st.configured ? "并同步" : ""}</button>
        </form>
        ${st.configured ? `
          <details class="fold" style="margin-top:12px;">
            <summary><span>绑定找回名 + 口令（防换机/清缓存丢失）</span><span>▾</span></summary>
            <form id="guest-bind-form" style="margin-top:10px;">
              <div class="field"><label for="gb-code">专属找回名（2~24位中英文/数字）</label><input id="gb-code" type="text" class="input" value="${esc(st.syncCode || "")}" placeholder="如：mama2026" required></div>
              <div class="field"><label for="gb-pwd">同步口令（至少 4 位）</label><input id="gb-pwd" type="password" class="input" minlength="4" required></div>
              <p class="form-msg" id="gb-msg"></p>
              <button type="submit" class="btn-secondary">绑定到云端</button>
            </form>
          </details>
          <details class="fold" style="margin-top:8px;">
            <summary><span>换了新手机？从云端找回我的账本</span><span>▾</span></summary>
            <form id="guest-rec-form" style="margin-top:10px;">
              <div class="field"><label for="gr-code">之前绑定的找回名</label><input id="gr-code" type="text" class="input" required></div>
              <div class="field"><label for="gr-pwd">同步口令</label><input id="gr-pwd" type="password" class="input" required></div>
              <p class="form-msg" id="gr-msg"></p>
              <button type="submit" class="btn-secondary">立即找回</button>
            </form>
          </details>
        ` : ""}
      `
    );
    $("guest-nick-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const nick = $("gp-nick").value.trim();
      if (!nick) return;
      const cred = window.wealthCloudSync.getOrCreateDeviceCred();
      cred.nickname = nick.slice(0, 20);
      try { localStorage.setItem("wm_sync_device_cred.v1", JSON.stringify(cred)); } catch {}
      const { store } = ensureQqqmStore("self");
      if (!await saveQqqmStore(store, "self")) return;
      const result = st.configured ? await window.wealthCloudSync.pushGuestNow(store, cred.nickname) : null;
      if (isUnlocked() || !e.target.isConnected) return;
      closeSheet(); renderApp();
      showToast(result && !result.ok ? "昵称已存本机，待联网同步" : "昵称已保存");
    });
    $("guest-bind-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = $("gb-msg");
      try {
        await window.wealthCloudSync.bindLogin($("gb-code").value.trim(), $("gb-pwd").value, $("gp-nick").value.trim(), ensureQqqmStore("self").store);
        if (isUnlocked() || !msg.isConnected) return;
        closeSheet(); renderApp(); showToast("已绑定找回名与口令");
      } catch (err) {
        msg.className = "form-msg is-err";
        msg.textContent = err?.message || "绑定失败";
      }
    });
    $("guest-rec-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = $("gr-msg");
      try {
        const res = await window.wealthCloudSync.recoverByLogin($("gr-code").value.trim(), $("gr-pwd").value);
        if (isUnlocked()) return;
        state.scopeBooks.delete("self");
        if (!msg.isConnected) { renderApp(); return; }
        const recovered = res.store?.books?.[res.store.activeBookId];
        if (recovered) state.entryChannel = recovered.market;
        closeSheet(); renderApp(); showToast(`✓ 已找回「${res.nickname}」的账本`);
      } catch (err) {
        msg.className = "form-msg is-err";
        msg.textContent = err?.message || "找回失败";
      }
    });
  }

  function openCloudMemberManageSheet(deviceId) {
    const member = getManagedMembers().find((m) => m.deviceId === deviceId);
    if (!member) return;
    openSheet(
      "管理云端成员备注",
      `设备 ${deviceId}`,
      `
        <form id="cm-rename-form">
          <div class="field"><label for="cm-nick">备注昵称</label><input id="cm-nick" type="text" class="input" maxlength="20" value="${esc(member.displayName)}" required></div>
          <button type="submit" class="btn-primary">保存备注</button>
        </form>
        <div style="margin-top:14px;">
          <button type="button" class="btn-danger" id="cm-del-btn">移除此设备记录</button>
        </div>
      `
    );
    $("cm-rename-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const epoch = sessionEpoch;
      const ok = await window.wealthCloudSync.adminUpdateMember(deviceId, { nickname: $("cm-nick").value.trim() });
      if (epoch !== sessionEpoch || !e.target.isConnected) return;
      closeSheet(); renderApp(); showToast(ok ? "✓ 已更新成员备注" : "更新失败");
    });
    $("cm-del-btn")?.addEventListener("click", () => {
      confirmInSheet("移除云端记录？", "将移除这台设备的云端账本，操作无法撤销。", "确认移除", async () => {
        const ok = await window.wealthCloudSync.adminDeleteMember(deviceId);
        if (!isUnlocked()) return;
        if (ok) state.entryOwnerScope = "all";
        renderApp();
        showToast(ok ? "已移除云端设备记录" : "移除失败");
      });
    });
  }

  function openCloudLogin() {
    if (!getVaultMeta().isAdmin) return;
    openSheet("连接云端总览", "管理员密码仅发送至已配置的同步服务。个人持仓与加密账本留在本机。", `
      <form id="cloud-login">
        <div class="field"><label for="cloud-password">云端管理员密码</label>
          <input class="input" id="cloud-password" type="password" autocomplete="current-password" required></div>
        <p class="form-msg is-err" id="cloud-message" role="status"></p>
        <button type="submit" class="btn-primary">连接云端</button>
      </form>`);
    $("cloud-login").onsubmit = async e => {
      e.preventDefault();
      const form = e.currentTarget;
      const submit = form.querySelector("button");
      submit.disabled = true;
      const res = await window.wealthCloudSync.authAdmin($("cloud-password").value);
      if (!getVaultMeta().isAdmin) return;
      if (res.ok) {
        if (form.isConnected) closeSheet();
        renderApp();
        showToast("已连接云端总览");
      } else if (form.isConnected) {
        submit.disabled = false;
        $("cloud-message").textContent = res.reason === "unauthorized" ? "管理员密码未通过验证" : "未能连接同步服务，请检查网络后重试。本机账本仍可使用。";
      }
    };
  }

  function openVaultSheet() {
    const st = window.wealthVault?.getStatus?.();
    if (!st) return;
    if (!st.unlocked) {
      const isMulti = Boolean(st.isMultiAccount);
      openSheet(
        isMulti ? "登录我的加密账本" : "切换个人完整版",
        isMulti ? "使用专属账号和密码解密本机数据" : "在本机解密个人持仓与账本",
        `
          <form id="v2-unlock-form" autocomplete="on">
            <div class="field" ${isMulti ? "" : "hidden"}>
              <label for="v2-unlock-acct">${isMulti ? "专属账号" : "账号（当前单密码模式可留空）"}</label>
              <input id="v2-unlock-acct" name="username" type="text" class="input" autocomplete="username" autocapitalize="none" autocorrect="off" placeholder="${isMulti ? "请输入你的专属账号" : "可留空，直接输密码"}" ${isMulti ? "required" : ""}>
            </div>
            <div class="field">
              <label for="v2-unlock-pwd">密码</label>
              <div class="pwd-box">
                <input id="v2-unlock-pwd" name="password" type="password" class="input" autocomplete="current-password" placeholder="请输入密码" required>
                <button type="button" class="pwd-eye" id="v2-pwd-eye">显示</button>
              </div>
            </div>
            ${window.wealthCloudSync?.isConfigured() ? `<label class="cloud-option"><input type="checkbox" id="v2-cloud-opt">
              <span>同时连接云端总览<small>仅管理员勾选后，将此密码发给同步服务验证。</small></span></label>` : ""}
            <p class="form-msg" id="v2-unlock-msg" role="status"></p>
            <button type="submit" class="btn-primary" id="v2-unlock-btn">${isMulti ? "登录解锁" : "解锁个人完整版"}</button>
          </form>
        `
      );
      const acctInp = $("v2-unlock-acct");
      const inp = $("v2-unlock-pwd");
      (isMulti ? acctInp : inp)?.focus({ preventScroll: true });
      $("v2-pwd-eye")?.addEventListener("click", () => {
        const show = inp.type === "password";
        inp.type = show ? "text" : "password";
        $("v2-pwd-eye").textContent = show ? "隐藏" : "显示";
      });
      $("v2-unlock-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = $("v2-unlock-btn"), msg = $("v2-unlock-msg");
        btn.disabled = true;
        btn.textContent = "正在验证解锁…";
        msg.className = "form-msg";
        msg.textContent = "本机安全解密中…";
        try {
          const pwdVal = inp.value;
          const connect = $("v2-cloud-opt")?.checked;
          const next = await window.wealthVault.unlock(pwdVal, acctInp?.value || "");
          inp.value = "";
          if (!inp.isConnected || $("sheet-backdrop").inert) {
            window.wealthVault.lock("cancelled");
            return;
          }
          state.entryOwnerScope = "self";
          if (next.isAdmin && connect && window.wealthCloudSync?.isConfigured()) {
            window.wealthCloudSync.authAdmin(pwdVal).then((r) => {
              if (!getVaultMeta().isAdmin) return;
              if (state.tab === "exec" && state.entryOwnerScope === "all") renderApp();
              if (!r.ok) showToast("已本机解锁，云端总览未连接");
            });
          }
          // 解锁后优先对齐到用户自己的 activeBookId（或有成交的主账本）所在通道，避免默认停在空通道看不到已买记录
          const rawMy = readVaultJson(STORAGE_QQQM, null);
          if (rawMy?.books) {
            const prefBk = rawMy.books[rawMy.activeBookId] || Object.values(rawMy.books).find((b) => Array.isArray(b?.fills) && b.fills.length > 0);
            if (prefBk?.market) {
              state.entryChannel = prefBk.market;
              saveMarketPref(prefBk.market);
            }
          }
          state.v32Symbol = getFinancingState().symbol;
          closeSheet(true);
          renderApp();
          showToast("已解锁个人账本");
        } catch (err) {
          msg.className = "form-msg is-err";
          msg.textContent = err?.message || "账号或密码不正确";
          btn.disabled = false;
          btn.textContent = isMulti ? "登录解锁" : "解锁个人完整版";
        }
      });
      return;
    }

    const rem = window.wealthVault.getRemainingLockSeconds();
    const roleLabel = st.isAdmin ? (st.managedCount > 0 ? `管理员全景（托管 ${st.managedCount} 位成员）` : "个人完整版（管理员）") : "专属加密账本（仅本人可见）";
    openSheet(
      `${st.ownerLabel || "账户管理"}`,
      "数据仅在内存解密 · 可随时锁定回标准公开版",
      `
        <div class="meta-box">
          <div class="meta-row"><span>当前身份</span><strong style="color:var(--ok)">${esc(roleLabel)}</strong></div>
          <div class="meta-row"><span>自动锁定</span><strong class="num">${Math.floor(rem / 60)}分${String(rem % 60).padStart(2, "0")}秒后无操作锁定</strong></div>
          <div class="meta-row"><span>加密级别</span><strong>AES-256-GCM 端到端隔离</strong></div>
        </div>
        <button type="button" class="btn-danger" id="v2-lock-now">立即锁定</button>
        <div style="margin-top:14px;">
          <label style="font-size:12.5px;font-weight:650;color:var(--ink-2);">自动锁定时长</label>
          <div class="lock-chips" id="v2-lock-mins">
            ${[1, 5, 15, 30].map((m) => `<button type="button" data-min="${m}" class="${st.autoLockMinutes === m ? "is-active" : ""}">${m}分钟</button>`).join("")}
          </div>
        </div>
        <div class="grid-2" style="margin-top:14px;">
          <button type="button" class="btn-secondary" id="v2-export-enc">导出加密备份</button>
          ${st.permissions?.showSemi ? `<button type="button" class="btn-secondary" id="v2-edit-semi-shortcut">修改持仓数字</button>` : `<button type="button" class="btn-secondary" id="v2-jump-entry-shortcut">管理我的建仓</button>`}
        </div>
        <details class="fold">
          <summary>修改本机密码</summary>
          <small>只更新此设备的加密副本。原始密文和云端管理员密码不会随之改变。</small>
          <form id="v2-rekey-form" style="margin-top:10px;">
            <div class="field"><label>新密码（至少 6 位）</label><input id="v2-rk1" type="password" class="input" minlength="6" required></div>
            <div class="field"><label>确认新密码</label><input id="v2-rk2" type="password" class="input" minlength="6" required></div>
            <p class="form-msg" id="v2-rk-msg"></p>
            <button type="submit" class="btn-primary">更新密码</button>
          </form>
        </details>
      `
    );
    $("v2-lock-now")?.addEventListener("click", () => { window.wealthVault.lock("manual"); closeSheet(); showToast("已锁定，返回公开版"); });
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
        a.href = url; a.download = "vault.enc.json"; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast("已导出最新加密密文备份");
      } catch { showToast("导出失败"); }
    });
    $("v2-edit-semi-shortcut")?.addEventListener("click", openSemiEditSheet);
    $("v2-jump-entry-shortcut")?.addEventListener("click", () => { closeSheet(); state.tab = "exec"; state.detail = ""; renderApp(); });
    $("v2-rekey-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const p1 = $("v2-rk1").value, p2 = $("v2-rk2").value;
      if (p1.length < 6 || p1 !== p2) {
        $("v2-rk-msg").className = "form-msg is-err";
        $("v2-rk-msg").textContent = "两次密码需一致且至少 6 位";
        return;
      }
      const form = e.currentTarget;
      const button = form.querySelector("button");
      button.disabled = true;
      try {
        await window.wealthVault.changePassword(p1);
        showToast("本机密码已更新，远端密文未改变");
        if (form.isConnected) closeSheet(true);
      } catch (err) {
        if (form.isConnected) $("v2-rk-msg").textContent = err.message || "未能更新密码";
      } finally {
        button.disabled = false;
      }
    });
  }

  function openSemiEditSheet() {
    const personal = isUnlocked() && !trialOnly(STORAGE_SEMI);
    const p = getSemiProfile();
    openSheet(
      personal ? "调整我的 SMH 持仓参数" : "自定义试算参数（仅本次预览）",
      personal ? "保存在本机加密账本中" : "试算数据只在当前页面生效",
      `
        <form id="semi-edit-form">
          <div class="grid-2">
            <div class="field"><label>全家庭总资产 ($)</label><input id="se-fam" type="number" class="input num" value="${Number(p.familyTotalWealth)}" inputmode="decimal" min="1000" step="any" required></div>
            <div class="field"><label>港美股总权益 ($)</label><input id="se-eq" type="number" class="input num" value="${Number(p.totalEquity)}" inputmode="decimal" min="1000" step="any" required></div>
            <div class="field"><label>SMH 持仓市值 ($)</label><input id="se-val" type="number" class="input num" value="${Number(p.smhValue)}" inputmode="decimal" min="0" step="any" required></div>
            <div class="field"><label>SMH 持仓均价 ($)</label><input id="se-cost" type="number" class="input num" value="${Number(p.smhAvgCost || 0)}" inputmode="decimal" min="0" step="any"></div>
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
      writeVaultJson(STORAGE_SEMI, {
        ...p,
        familyTotalWealth: Number($("se-fam").value) || p.familyTotalWealth,
        totalEquity: Number($("se-eq").value) || p.totalEquity,
        smhValue: Number($("se-val").value) || 0,
        smhAvgCost: Number($("se-cost").value) || 0,
        taxRegime: $("se-tax").value,
        useCustom: true,
      });
      closeSheet(); renderApp();
      showToast(personal ? "已更新持仓" : "已更新本次试算结果");
    });
  }

  function openSettingsSheet() {
    const isDark = document.documentElement.dataset.theme === "dark";
    const meta = getVaultMeta();
    const updated = fmtTime(state.snapshot?.updated || state.snapshot?.checked);
    const usDate = state.snapshot?.readings?.QQQ?.close?.date || state.snapshot?.qqqm_system?.as_of || "—";
    const cnDate = state.snapshot?.qqqm_system?.cn_etfs?.quote_day || "—";
    const baaDate = state.snapshot?.readings?.QQQ?.financing_plan?.macro?.series?.BAA10Y?.date || "—";
    const nfciDate = state.snapshot?.readings?.QQQ?.financing_plan?.macro?.series?.NFCI?.date || "—";
    openSheet(
      "设置与数据",
      "时间均为北京时间，收盘日按当地市场列示",
      `
        <div class="stack" style="gap:10px;">
          <div class="meta-box" style="margin:0;">
            <div class="meta-row"><span>快照生成时间</span><strong class="num">${updated}</strong></div>
            <div class="meta-row"><span>美股收盘基准</span><strong class="num">${esc(usDate)}</strong></div>
            <div class="meta-row"><span>A 股纳指 ETF</span><strong class="num">${esc(cnDate)}</strong></div>
            <div class="meta-row"><span>宏观双灯 FRED</span><strong class="num">BAA ${esc(baaDate.slice(5))} · NFCI ${esc(nfciDate.slice(5))}</strong></div>
          </div>
          <div class="grid-2">
            <button type="button" class="btn-secondary" id="set-theme-btn">${isDark ? "切换浅色模式" : "切换深色模式"}</button>
            <button type="button" class="btn-primary" id="set-sync-btn">刷新行情</button>
          </div>
          ${state.deferredInstall ? `<button type="button" class="btn-primary" id="set-install-native">安装 Easy赚</button>` : ""}
          <div class="menu-list" style="box-shadow:none;margin-inline:calc(-1 * var(--inset));border:0;">
            ${menuRow("lock", meta.unlocked ? "管理个人账户与锁定" : "解锁个人完整版", 'id="set-vault-btn"', meta.unlocked ? "已解锁 · 内存加密会话" : "查看持仓和加密账本")}
            ${menuRow("info", "金融术语", 'id="set-glossary-btn"', "指标与计算方法")}
          </div>
          <div class="meta-box" style="margin:0;line-height:1.65;">
            <strong style="display:block;margin-bottom:4px;">把 Easy赚 添加到手机桌面</strong>
            <div>iPhone 在 Safari 的「分享」中选「添加到主屏幕」。</div>
            <div style="margin-top:4px;">安卓或华为手机在浏览器菜单中选「添加到桌面」。</div>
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
      closeSheet(); showToast("正在刷新行情…");
      const ok = await loadPublicData(true);
      showToast(ok ? "行情已刷新" : "刷新未完成，保留上次行情");
    });
    $("set-vault-btn")?.addEventListener("click", () => { closeSheet(); openVaultSheet(); });
    $("set-glossary-btn")?.addEventListener("click", () => { closeSheet(); openGlossaryIndex(); });
    $("set-install-native")?.addEventListener("click", async () => {
      if (!state.deferredInstall) return;
      state.deferredInstall.prompt();
      await state.deferredInstall.userChoice.catch(() => {});
      state.deferredInstall = null; closeSheet();
    });
  }

  function openJournalAddSheet() {
    const todayIso = bjTodayIso();
    openSheet(
      "记录本周决策",
      isUnlocked() ? "保存后将加密写入个人保险箱" : "当前为公开预览模式，解锁后可加密长期留存",
      `
        <form id="j-add-form">
          <div class="grid-2">
            <div class="field"><label>标的</label><select id="ja-asset" class="input"><option value="QQQ">账户 A · QQQ</option><option value="CN">账户 B · 国内纳指</option><option value="SMH">账户 B · SMH</option></select></div>
            <div class="field"><label>执行情况</label><select id="ja-adh" class="input"><option value="follow">按计划</option><option value="override">调整计划</option></select></div>
          </div>
          <div class="field"><label>简短复盘备注</label><input id="ja-note" type="text" class="input" placeholder="补充原因或当时的想法" maxlength="80" required></div>
          <button type="submit" class="btn-primary">保存记录</button>
        </form>
      `
    );
    $("j-add-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const list = getDecisionJournal();
      list.unshift({
        id: "j_" + Date.now(), date: todayIso,
        asset: $("ja-asset").value, adherence: $("ja-adh").value,
        userProb: 65, note: $("ja-note").value.trim(),
      });
      writeVaultJson(STORAGE_JOURNAL, list.slice(0, 50));
      closeSheet(); renderApp(); showToast("✓ 已保存周度决策日志");
    });
  }

  /* ========================================================================
   * 12. 统一渲染、事件绑定与启动
   * ======================================================================== */
  function syncTopChrome() {
    const titleMap = { today: document.title, exec: "建仓", market: "行情", research: "研究" };
    const detailMap = { v32: "纳指融资", semi: "半导体", journal: "决策日志" };
    $("appbar-title").textContent = detailMap[state.detail] || titleMap[state.tab] || document.title;
    $("app-mark")?.toggleAttribute("hidden", state.tab !== "today" || !!state.detail);
    $("more-back").hidden = !state.detail;
    const updated = fmtTime(state.snapshot?.updated || state.snapshot?.checked);
    const validUntil = Date.parse(state.snapshot?.valid_until || "");
    const stale = Number.isFinite(validUntil) && Date.now() > validUntil + 6 * 3600_000;
    $("appbar-sub-text").textContent = state.snapshot
      ? (stale ? `已过期 · ${updated}` : `${updated} 更新`)
      : "更新中";
    $("appbar-dot").classList.toggle("is-warn", stale);
    const unlocked = isUnlocked();
    $("btn-lock").classList.toggle("is-unlocked", unlocked);
    $("btn-lock").setAttribute("aria-label", unlocked ? "管理账户与锁定" : "解锁个人完整版");
    $("btn-lock").querySelector(".shackle").setAttribute("d", unlocked ? "M8 10V7a4 4 0 0 1 8 0" : "M8 10V7a4 4 0 0 1 8 0v3");
    document.querySelectorAll(".tab-btn").forEach((b, i) => {
      const on = b.dataset.tab === state.tab;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-current", on ? "page" : "false");
      if (on) b.parentNode.style.setProperty("--active-index", i);
    });
  }

  function positionSegments(root, previous = {}) {
    root.querySelectorAll(".seg-bar").forEach(group => {
      const buttons = [...group.children];
      const index = Math.max(0, buttons.findIndex(b => b.classList.contains("is-active")));
      group.style.setProperty("--items", buttons.length);
      group.style.setProperty("--active-index", index);
      const old = previous[group.dataset.segment];
      if (motion() && old !== undefined && old !== index) {
        group.style.setProperty("--old-index", old);
        group.classList.add("switching");
      }
    });
  }

  function updateLockClock() {
    const node = $("today-lock-clock");
    if (!node || !isUnlocked()) return;
    const rem = window.wealthVault.getRemainingLockSeconds();
    node.textContent = `锁定 ${Math.floor(rem / 60)}:${String(rem % 60).padStart(2, "0")}`;
  }

  function renderApp() {
    if (state.tab !== "research" || state.researchSub !== "odds") state.oddsOptionA = false;
    syncTopChrome();
    const main = $("app-content");
    if (!main) return;
    if (!state.snapshot) {
      main.innerHTML = `<div class="card" style="text-align:center;padding:36px 16px;color:var(--muted);">正在加载最新公开市场数据…</div>`;
      return;
    }
    const previous = Object.fromEntries([...main.querySelectorAll(".seg-bar")].map(group =>
      [group.dataset.segment, Number(group.style.getPropertyValue("--active-index"))]));
    const previousTab = main.dataset.view;
    main.dataset.view = state.tab;
    main.dataset.detail = state.detail;
    if (state.detail) main.innerHTML = renderMoreTab(state.detail);
    else if (state.tab === "today") main.innerHTML = renderTodayTab();
    else if (state.tab === "exec") main.innerHTML = renderEntryTab();
    else if (state.tab === "market") main.innerHTML = renderMarketTab();
    else main.innerHTML = renderResearchTab();

    positionSegments(main, previous);
    updateLockClock();
    if (previousTab && previousTab !== state.tab && motion()) {
      main.firstElementChild?.animate([{ opacity: .62, transform: "translateY(5px)" }, { opacity: 1, transform: "translateY(0)" }], { duration: 230, easing: "ease-out" });
    }
    bindDynamicEvents();
    if (state.detail) return;
    if (state.tab === "market") requestAnimationFrame(mountMarketCharts);
    else if (state.tab === "research") requestAnimationFrame(mountResearchCharts);
  }

  function bindDynamicEvents() {
    const main = $("app-content");
    if (!main) return;

    // 专业名词白话提示抽屉（拦截冒泡以免误触发卡片跳转）
    main.querySelectorAll("[data-tip-key]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        e.preventDefault();
        openGlossarySheet(btn.dataset.tipKey);
      });
    });

    main.querySelectorAll("[data-jump-tab]").forEach(el => {
      el.addEventListener("click", () => {
        const { jumpTab, jumpSub, symbol, anchor } = el.dataset;
        state.detail = "";
        state.tab = jumpTab;
        if (jumpTab === "research" && jumpSub) state.researchSub = jumpSub;
        if (symbol) state.trendSymbol = symbol;
        renderApp();
        if (anchor) $(anchor)?.scrollIntoView({ block: "start", behavior: "instant" });
        else window.scrollTo({ top: 0, behavior: "instant" });
      });
    });

    $("brief-info")?.addEventListener("click", () => openDecisionSheet());
    main.querySelectorAll("[data-signal]").forEach(b => b.onclick = () => openDecisionSheet(b.dataset.signal));
    main.querySelectorAll("[data-detail]").forEach(b => b.onclick = () => openDetail(b.dataset.detail));
    $("today-plan")?.addEventListener("click", ev => {
      const { channel, book } = ev.currentTarget.dataset;
      state.entryOwnerScope = "self";
      state.entryChannel = channel;
      state.entryParamsOpen = false;
      state.scopeBooks.set("self", book);
      state.tab = "exec";
      renderApp();
      window.scrollTo(0, 0);
    });
    $("today-mask-btn")?.addEventListener("click", () => {
      state.hidePrivateMoney = !state.hidePrivateMoney;
      renderApp();
      showToast(state.hidePrivateMoney ? "已隐藏持仓卡金额" : "已显示持仓卡金额");
    });
    $("today-lock-btn")?.addEventListener("click", () => { window.wealthVault.lock("manual"); showToast("已锁定，返回公开版"); });
    $("today-edit-semi")?.addEventListener("click", openSemiEditSheet);
    main.querySelectorAll("[data-res-sub]").forEach(b => b.addEventListener("click", () => {
      if (b.dataset.resSub === state.researchSub) return;
      state.researchSub = b.dataset.resSub;
      renderApp();
      window.scrollTo({ top: 0, behavior: "instant" });
    }));
    main.querySelectorAll("[data-entry-scope]").forEach(b => b.addEventListener("click", () => {
      state.entryOwnerScope = b.dataset.entryScope;
      state.entryParamsOpen = false;
      renderApp();
      window.scrollTo(0, 0);
    }));
    main.querySelectorAll("[data-jump-book]").forEach(b => b.addEventListener("click", () => selectBook(b)));
    $("btn-book-picker")?.addEventListener("click", openBookPicker);
    $("btn-book-actions")?.addEventListener("click", openBookMenu);
    $("entry-share")?.addEventListener("click", () => openShareSheet(computeEntryContext()));
    $("btn-guest-profile")?.addEventListener("click", openGuestProfileSheet);
    $("btn-cloud-refresh")?.addEventListener("click", async e => {
      const cloud = window.wealthCloudSync;
      if (!cloud.isAdminAuthed()) return openCloudLogin();
      e.currentTarget.disabled = true;
      $("cloud-state").textContent = "正在获取云端账本";
      await cloud.fetchAdminLedgers();
      if (!getVaultMeta().isAdmin || getActiveEntryOwner() !== "all" || state.tab !== "exec") return;
      const status = cloud.getStatus();
      renderApp();
      showToast(!status.adminAuthed ? "云端登录已过期" : status.adminState === "error" ? "未能更新云端账本" : "已刷新云端账本");
    });
    $("btn-cloud-member-mgr")?.addEventListener("click", (e) => openCloudMemberManageSheet(e.currentTarget.dataset.dev));
    main.querySelectorAll("[data-entry-ch]").forEach(b => b.addEventListener("click", () => {
      if (b.dataset.entryCh === state.entryChannel) return;
      state.entryChannel = b.dataset.entryCh;
      state.entryParamsOpen = false;
      saveMarketPref(state.entryChannel);
      renderApp();
    }));
    $("toggle-params")?.addEventListener("click", e => {
      state.entryParamsOpen = !state.entryParamsOpen;
      e.currentTarget.setAttribute("aria-expanded", state.entryParamsOpen);
      $("params-panel").hidden = !state.entryParamsOpen;
      if (state.entryParamsOpen && $("params-panel").getBoundingClientRect().bottom > innerHeight - 110) jumpTo($("params-panel"));
    });
    $("entry-rhythm")?.addEventListener("click", () => openPaceSheet(computeEntryContext()));
    $("today-review")?.addEventListener("click", () => openPaceSheet(todayPlan()));
    $("jump-pk")?.addEventListener("click", () => jumpTo($("etf-rank")));
    $("pk-details")?.addEventListener("click", openEtfDetails);
    $("market-compare")?.addEventListener("click", openEtfDetails);
    $("toggle-pk")?.addEventListener("click", () => {
      state.pkExpanded = !state.pkExpanded;
      const top = $("etf-rank").getBoundingClientRect().top;
      renderApp();
      if (!state.pkExpanded && top < 0) jumpTo($("etf-rank"));
    });
    main.querySelectorAll("[data-section]").forEach(b => b.addEventListener("click", () => jumpTo($(`odds-${b.dataset.section}`))));
    main.querySelectorAll("[data-pick-cn]").forEach((card) => {
      card.addEventListener("click", async () => {
        if (card.dataset.tradable !== "1") { showToast("该标的当前停牌或待确认，暂不可选为执行标的"); return; }
        const code = card.dataset.pickCn;
        const { store, book } = ensureQqqmStore();
        book.etfCode = code;
        book.updatedAt = Date.now();
        store.books[book.id] = book;
        if (!await saveQqqmStore(store)) return; renderApp();
        showToast(`已切换执行标的为 ${code} ${CN_ETF_META[code] || ""}`);
      });
    });

    main.querySelectorAll("[data-entry-preset]").forEach((b) => {
      b.addEventListener("click", () => {
        const amt = Number(b.dataset.entryPreset);
        const inp = $("entry-budget-inp");
        if (inp) inp.value = String(amt);
        main.querySelectorAll("[data-entry-preset]").forEach(btn => btn.classList.toggle("is-active", btn === b));
      });
    });
    $("entry-budget-inp")?.addEventListener("input", e => {
      main.querySelectorAll("[data-entry-preset]").forEach(btn => btn.classList.toggle("is-active", Number(btn.dataset.entryPreset) === e.target.valueAsNumber));
    });
    $("entry-params-save")?.addEventListener("click", async () => {
      const amt = Number($("entry-budget-inp")?.value);
      const rf = Number($("entry-rf-inp")?.value);
      const startVal = ($("entry-start-inp")?.value || "").trim();
      if (!$("entry-rf-inp").checkValidity() || rf < 0 || rf > 20) { showToast("年化利率须在 0% 到 20% 之间"); return; }
      if (!$("entry-budget-inp").checkValidity() || !Number.isFinite(amt) || amt < 0) { showToast("请输入有效的预算金额"); return; }
      const { store, book } = ensureQqqmStore();
      book.amount = amt;
      if (Number.isFinite(rf) && rf >= 0 && rf <= 20) book.rfRate = rf;
      if (!Array.isArray(book.fills) || book.fills.length === 0) {
        book.planStartDate = /^\d{4}-\d{2}-\d{2}$/.test(startVal) ? startVal : null;
      }
      book.updatedAt = Date.now();
      store.books[book.id] = book;
      state.entryParamsOpen = false;
      if (!await saveQqqmStore(store)) return;
      renderApp();
      jumpTo(main);
      showToast("计划参数已更新");
    });
    $("entry-manual-fill")?.addEventListener("click", () => openFillSheet({ mode: "create" }));
    main.querySelectorAll("[data-tranche-fill]").forEach((b) => {
      b.addEventListener("click", () => openFillSheet({ mode: "create", trancheIdx: Number(b.dataset.trancheFill) }));
    });
    main.querySelectorAll("[data-fill-edit]").forEach((b) => {
      b.addEventListener("click", () => openFillSheet({ mode: "edit", editIdx: Number(b.dataset.fillEdit) }));
    });
    main.querySelectorAll("[data-fill-del]").forEach((b) => {
      b.addEventListener("click", () => openConfirmDeleteFillSheet(Number(b.dataset.fillDel)));
    });

    // 赔率页（选项A预演 / 马氏切换 / 凯利常景 / 回撤路径 / 横屏全屏）
    $("btn-toggle-opt-a")?.addEventListener("click", () => { state.oddsOptionA = !state.oddsOptionA; renderApp(); });
    main.querySelectorAll("[data-rbp-asset]").forEach((b) => {
      b.addEventListener("click", () => { state.oddsRbpAsset = b.dataset.rbpAsset; renderApp(); });
    });
    main.querySelectorAll("[data-kelly-sc]").forEach((b) => {
      b.addEventListener("click", () => { state.oddsKellyScenario = b.dataset.kellySc; renderApp(); });
    });
    main.querySelectorAll("[data-recov-key]").forEach((b) => {
      b.addEventListener("click", () => { state.oddsRecovKey = b.dataset.recovKey; renderApp(); });
    });
    $("btn-fs-kelly")?.addEventListener("click", openKellyFullscreen);
    $("btn-fs-wf")?.addEventListener("click", openWaterfallFullscreen);
    $("btn-fs-recov")?.addEventListener("click", openRecoveryFullscreen);

    // 行情页与研究回测控件
    main.querySelectorAll("[data-trend-sym]").forEach((b) => b.addEventListener("click", () => { state.trendSymbol = b.dataset.trendSym; renderApp(); }));
    main.querySelectorAll("[data-trend-rng]").forEach((b) => b.addEventListener("click", () => { state.trendRange = b.dataset.trendRng; renderApp(); }));
    main.querySelectorAll("[data-bt-rng]").forEach((b) => b.addEventListener("click", () => { state.backtestRange = b.dataset.btRng; renderApp(); }));
    main.querySelectorAll("[data-an-asset]").forEach((b) => b.addEventListener("click", () => { state.analogAsset = b.dataset.anAsset; state.analogIdx = 0; renderApp(); }));
    main.querySelectorAll("[data-an-win]").forEach((b) => b.addEventListener("click", () => { state.analogWindow = b.dataset.anWin; state.analogIdx = 0; renderApp(); }));
    main.querySelectorAll("[data-an-pick]").forEach((b) => b.addEventListener("click", () => { state.analogIdx = Number(b.dataset.anPick) || 0; renderApp(); }));
    $("btn-fs-trend")?.addEventListener("click", openTrendFullscreen);
    $("retry-replay")?.addEventListener("click", () => {
      state.replayError = false;
      renderApp();
    });
    $("btn-fs-bt")?.addEventListener("click", openBacktestFullscreen);
    $("btn-fs-analogs")?.addEventListener("click", openAnalogsFullscreen);

    // 研报工具与策略控制
    $("more-glossary")?.addEventListener("click", openGlossaryIndex);
    main.querySelectorAll("[data-v32-sym]").forEach((b) => b.addEventListener("click", () => { state.v32Symbol = b.dataset.v32Sym; renderApp(); }));
    main.querySelectorAll("[data-v32-set]").forEach((b) => {
      b.addEventListener("click", () => {
        const status = b.dataset.v32Set;
        const cur = getFinancingState();
        const v32 = computeV32Decision(state.v32Symbol);
        const cap = status === "held" ? (v32.entry?.cap || 0.65) : 0;
        cur.symbol = state.v32Symbol;
        cur.positions[state.v32Symbol] = { status, cap };
        cur.history.unshift({ symbol: state.v32Symbol, action: status, date: bjTodayIso(), cap });
        cur.history = cur.history.slice(0, 20);
        writeVaultJson(STORAGE_FINANCING, cur);
        renderApp(); showToast(isUnlocked() && !trialOnly(STORAGE_FINANCING) ? "已更新融资状态" : "已切换试算状态");
      });
    });
    $("btn-fs-smh-direct")?.addEventListener("click", () => { state.trendSymbol = "SMH"; state.trendRange = "1y"; openTrendFullscreen(); });
    $("btn-open-semi-form")?.addEventListener("click", openSemiEditSheet);
    $("btn-add-journal")?.addEventListener("click", openJournalAddSheet);
    main.querySelectorAll("[data-j-del]").forEach((b) => {
      b.addEventListener("click", () => {
        confirmInSheet("删除这条日志？", "删除后无法恢复。", "删除", () => {
          const list = getDecisionJournal();
          list.splice(Number(b.dataset.jDel), 1);
          writeVaultJson(STORAGE_JOURNAL, list);
          renderApp(); showToast("已删除日志");
        });
      });
    });
  }

  function loadScript(src) {
    return new Promise((resolve) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = () => { s.remove(); resolve(true); };
      s.onerror = () => { s.remove(); resolve(false); };
      document.head.append(s);
    });
  }

  // An older request may finish after a manual refresh. Only merge data for its own snapshot.
  let replayPending = null;
  function isHistoryOpen() {
    return state.tab === "research" && state.researchSub === "history" && !state.detail;
  }

  async function ensureReplayLoaded() {
    if (replayPending || getBacktestSlice(state.backtestRange).length >= 2) return;
    const snapshot = state.snapshot;
    const margin = snapshot?.readings?.QQQ?.margin;
    if (!margin) {
      state.replayError = true;
      return renderApp();
    }
    replayPending = snapshot;
    const usable = (data, replay) => data?.public_mode && data.updated === snapshot.updated
      && replay?.extended_replay?.series?.length >= 2;
    try {
      const file = "./data/snapshot-replay.js";
      const available = async path => navigator.onLine || Boolean(await window.caches?.match(path));
      const loaded = await available(file) && await loadScript(file);
      if (state.snapshot !== snapshot) return;
      const packageData = window.wealthGuideV2Replay;
      let replay = loaded && usable(packageData, packageData) ? packageData : null;
      const fullFile = "./data/snapshot-public.js";
      if (!replay && await available(fullFile)) {
        const ok = await loadScript(fullFile);
        const full = window.wealthGuideV2, fallback = full?.readings?.QQQ?.margin;
        if (ok && usable(full, fallback)) replay = fallback;
      }
      if (state.snapshot !== snapshot || !replay) return;
      margin.extended_replay = replay.extended_replay;
      if (replay.full_replay) margin.full_replay = replay.full_replay;
    } catch {
      // Storage access can be denied in private browsing.
    } finally {
      replayPending = null;
      if (snapshot === state.snapshot) state.replayError = getBacktestSlice(state.backtestRange).length < 2;
      if (isHistoryOpen()) {
        // A deep link to the closed rounds must stay put when the chart above finishes loading.
        const target = $("odds-rounds");
        const y = target?.getBoundingClientRect().top;
        const padding = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop);
        renderApp();
        const updated = $("odds-rounds");
        if (updated && Number.isFinite(y) && y <= padding + 2) {
          window.scrollBy({ top: updated.getBoundingClientRect().top - y, behavior: "instant" });
        }
      }
    }
  }

  async function loadPublicData(force = false) {
    if (force && state.snapshot && navigator.onLine === false) return false;
    const priorCore = window.wealthGuideV2Core || window.wealthGuideV2;
    const priorAnalogs = window.wealthGuideAnalogs;
    const q = force ? `?t=${Date.now()}` : "";
    // 优先秒载轻量核心包（gzip ~248 KB），若未派生则平滑回退全量包
    let [pricesOk, analogsOk] = await Promise.all([
      loadScript(`./data/snapshot-core.js${q}`),
      loadScript(`./data/analogs-public.js${q}`),
      window.wealthVault?.fetchRemoteEnvelope?.(force),
    ]);
    let prices = window.wealthGuideV2Core;
    if (!pricesOk || !prices?.public_mode) {
      pricesOk = await loadScript(`./data/snapshot-public.js${q}`);
      prices = window.wealthGuideV2;
    }
    const analogs = window.wealthGuideAnalogs;
    const fresh = pricesOk && analogsOk && prices?.public_mode && analogs?.assets
      && prices !== priorCore && analogs !== priorAnalogs;
    if (!fresh && state.snapshot) return false;
    if (pricesOk && prices?.public_mode) {
      state.snapshot = prices;
      state.replayError = false;
    }
    if (analogs?.assets) state.analogs = analogs;
    renderApp();
    if (!state.snapshot) {
      $("app-content").innerHTML = '<div class="card">暂时无法读取行情。<button type="button" class="text-btn" id="reload-data">重新加载</button></div>';
      $("reload-data").onclick = () => loadPublicData(true);
    }
    return Boolean(fresh);
  }

  function applyTheme(mode) {
    const sysDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const dark = mode === "dark" || (mode !== "light" && sysDark);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", dark ? "#000000" : "#f5f5f7");
  }

  function init() {
    try { applyTheme(localStorage.getItem(THEME_KEY)); } catch { applyTheme(null); }
    const collapse = () => document.body.classList.toggle("scrolled", window.scrollY > 12);
    window.addEventListener("scroll", collapse, { passive: true });
    collapse();
    document.querySelectorAll(".tab-btn").forEach((b) => {
      b.addEventListener("click", () => {
        state.tab = b.dataset.tab;
        state.detail = "";
        renderApp();
        window.scrollTo({ top: 0, behavior: "instant" });
      });
    });
    $("more-back").onclick = () => { state.detail = ""; renderApp(); window.scrollTo(0, state.returnY); };
    $("btn-lock").onclick = openVaultSheet;
    $("btn-prefs")?.addEventListener("click", openSettingsSheet);
    $("btn-refresh-bar")?.addEventListener("click", openSettingsSheet);
    $("fs-chart-close").onclick = () => window.wealthMobileCharts?.closeFullscreenChart();
    bindSheet();
    window.addEventListener("online", () => {
      if (!state.replayError) return;
      state.replayError = false;
      if (isHistoryOpen()) renderApp();
    });
    window.addEventListener("wealth-chart-resize", () => {
      if (state.tab === "market") mountMarketCharts();
      if (state.tab === "research") mountResearchCharts();
    });
    window.addEventListener("wealth-chart-closed", () => {
      if (state.tab === "market" || state.tab === "research") renderApp();
    });
    window.addEventListener("wealth-vault-save-error", () => showToast("本机加密保存失败，请检查存储空间", 5000));
    window.addEventListener("wealth-vault-changed", ev => {
      sessionEpoch += 1;
      savingMember = null;
      state.entryOwnerScope = "self";
      state.scopeBooks.clear();
      state.trials.clear();
      state.entryParamsOpen = false;
      if (!ev?.detail?.unlocked) {
        state.hidePrivateMoney = false;
        closeSheet(true);
        window.wealthMobileCharts?.closeFullscreenChart();
        $("toast").textContent = "";
        $("toast").classList.remove("is-show");
        state.v32Symbol = "QQQ";
      }
      renderApp();
      if (ev?.detail?.reason?.startsWith("auto-lock")) showToast("已自动锁定，返回公开版");
    });
    window.addEventListener("wealth-guest-changed", () => {
      if (isUnlocked()) return;
      sessionEpoch += 1;
      state.scopeBooks.clear();
      closeSheet(true);
      renderApp();
      showToast("访客账本已切换，请核对后继续");
    });
    window.addEventListener("wealth-cloud-sync-changed", (ev) => {
      // 温和更新未登录状态徽标，不打断正在输入的表单
      const badge = $("guest-sync-badge");
      if (badge && ev?.detail?.syncState) {
        const map = { local: ["plain", "已存本机"], syncing: ["warn", "同步中…"], synced: ["ok", "云端已同步"], conflict: ["warn", "两端不同 · 保留本机"], error: ["warn", "待联网重试"] };
        const [cls, txt] = map[ev.detail.syncState] || map.local;
        badge.className = cls;
        badge.textContent = txt;
      }
    });
    // Existing devices can restore a missing guest ledger or retry an interrupted write.
    if (!isUnlocked() && window.wealthCloudSync?.isConfigured?.()) {
      window.wealthCloudSync.pullGuestFromCloud().then((remote) => {
        if (remote?.applied && !isUnlocked()) {
          state.scopeBooks.delete("self");
          if (state.tab === "exec" || state.tab === "today") {
            if (!$("sheet-backdrop").inert && state.tab === "exec") {
              closeSheet(true);
              showToast("已读取更新的云端账本，请核对后继续");
            }
            renderApp();
          }
        }
      }).catch(() => {});
    }

    setInterval(updateLockClock, 1000);

    window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); state.deferredInstall = e; });

    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }

    window.openWealthVaultModal = openVaultSheet;
    const h = location.hash.slice(1);
    if (h === "review" || h === "outlook-2027") {
      location.replace(h === "review" ? "./pages/review/index.html" : "./pages/outlook2027/index.html");
      return;
    }
    if (["tab-exec", "tab-entry", "tab-strategy", "qqqm-builder", "nasdaq-etf-watch"].includes(h)) {
      state.tab = "exec"; state.detail = "";
    } else if (["tab-more-semi", "semiconductor-lighthouse", "semi-mc-host"].includes(h)) {
      state.tab = "today"; state.detail = "semi";
    } else if (["tab-more-v32", "financing-round", "round-position-title", "round-macro-title", "round-evidence-title", "v2-state-rules"].includes(h)) {
      state.tab = "today"; state.detail = "v32";
    } else if (["tab-odds", "tab-research"].includes(h)) {
      state.tab = "research"; state.researchSub = "odds";
    } else if (["market-analogs"].includes(h)) {
      state.tab = "research"; state.researchSub = "history";
    } else if (["tab-market", "market-signals", "leading-technicals", "v2-valuation-title", "v2-vol-stress-panel"].includes(h)) {
      state.tab = "market";
    } else if (["tab-more", "tab-reports", "v3-reports-section"].includes(h)) {
      state.tab = "research"; state.researchSub = "library";
    }
    loadPublicData(false);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
