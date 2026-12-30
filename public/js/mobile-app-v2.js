"use strict";

// Mobile dashboard, local vault views and account-scoped ledger actions.
(() => {
  const evCore = typeof window !== "undefined" ? window.wealthEvCore :
    typeof require === "function" ? require("./vendor/v2-ev-core.js") : null;
  const STORAGE_FINANCING = "wealth-guide-financing-round.v3.2";
  const STORAGE_SEMI = "wealthGuideSemiPortfolioV1";
  const STORAGE_QQQM = "wealth-guide-qqqm-books.v4";
  const STORAGE_JOURNAL = "wg_v2_decision_journal_v1";
  const STORAGE_CUSHION = "wealth-guide-credit-cushion.v1";
  const THEME_KEY = "wealth-guide-theme.v1";
  const ENTRY_MARKET_PREF_KEY = "wm_entry_market_pref.v1";
  const APP_VERSION_DISPLAY = "4.6.0";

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
    "2025-01-01", "2025-01-09", "2025-01-20", "2025-02-17", "2025-04-18", "2025-05-26", "2025-06-19", "2025-07-04", "2025-09-01", "2025-11-27", "2025-12-25",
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
      title: "为什么把历史平均「往回拉一点」（收缩）？",
      plain: "和今天类似的行情在历史上次数很少时，碰巧多涨一两次或少跌一次，平均值就会显得特别好看或特别难看。“收缩”就是把小样本结果往 40 年长期平均拉回一点，挤掉偶然水分。",
      meaning: "样本越少，越相信 40 年长期平均；样本越多，越相信这一类行情自己的表现。期望、赔率和胜率都会同步往回拉，防止被极端数字忽悠。",
      validity: "这只是防头脑发热的保守估计，不保证这一次一定赚这么多；图里的 P20 / P50 / P80 和最差 10% 均值仍按真实历史数字展示，没有拉偏。",
    },
    win_rate: {
      title: "胜率",
      plain: "两融看一笔买卖或干满 1 年能不能跑赢“不借钱纯拿现货”。就算市场大跌，只要比纯现货跌得更少，在统计上也算跑赢。",
      meaning: "纳指建仓和半导体看一年后有没有赚钱。相似行情按表里的持有时间来算。",
      validity: "胜率只数赢了几次，不看赢多少。就算胜率很高，如果偶尔大亏一次，照样可能把利润吞光。",
    },
    time_weighted_odds: {
      title: "「新开单轮」和「持仓运行 1 年」有什么区别？",
      plain: "左边「新开单轮」＝ 算“今天借钱进场，做到还钱离场”这一笔买卖的账；右边「持仓运行 1 年」＝ 算“老实照着规则开开关关干满一整年”的账。",
      meaning: "空仓准备开融资，直接看默认的「新开单轮」最贴近今天这一笔；想看整套系统干满一年值不值得跟，再切右边。「全期日历年化」算进了空仓日子，「持仓期年化」只算借钱那些天。",
      validity: "1 年窗口赚的钱里可能混进了后面重新开仓赚的钱，不能全算在今天这一笔头上；全程没借钱算平局不算赢。这里比的是“跑赢纯现货多少”，不能和另外两个账户的绝对涨幅直接比。",
    },
    omega_ratio: {
      title: "赔率 Ω 怎么看？",
      plain: "把历史上“比纯现货多赚的部分”全加起来，除以“比纯现货跑输的部分”总和。数字越大，说明赚的时候远比亏的时候多。",
      meaning: "例如 Ω = 3.0，代表累计多赚的是累计跑输的 3 倍。它把“容不容易赢”和“赚多少/亏多少”合二为一，比单看胜率靠谱得多。",
      validity: "如果历史上跑输的次数很少（比如不到 10 次），分母很小，多来一次亏损就会让 Ω 掉一大截，别当成固定不变的护身符。",
    },
    neff_conf: {
      title: "这些历史样本够不够用？",
      plain: "每周往后看 1 年，相邻两周有 51 周是重复的，所以“108 周”不等于发生过 108 次独立行情。直接看“跨过多少个年份、最多能拆出几个不重叠的 1 年”，才最真实。",
      meaning: "系统会扣除前后重叠影响估出等效独立样本数；单轮则按真实开仓笔数分级（不到 12 轮叫极小样本，12–34 轮叫中小样本，35–59 轮叫中等样本，60 轮以上是全期基线）。",
      validity: "轮数多也不等于稳赢；像双绿修复有 28 轮，但其中只有 8 次跑输，赔率数字对下一次亏损依然很敏感。",
    },
    tail_ratio: {
      title: "P20、P50、P80 和「最差 10% 均值」怎么看？",
      plain: "把历史结果从最差排到最好：P50 是正中间最常见的水平；P20 是排在倒数 20% 的较差结果（注意：比它更差的还有整整 20%！）；P80 是顺风前 20% 的好结果。",
      meaning: "为了不让你被 P20 麻痹，旁边特意补了「最差 10% 均值」（即历史最倒霉那十分之一的平均水平，学名 CVaR10），出手前先问自己能不能扛得住。",
      validity: "千万记住：两融这里算的是“比纯现货多赚或少赚”，不是本金盈亏！就算打平纯现货，大熊市里本金照样可能大跌（V3.2 历史最大本金回撤 −83.65%）。",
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
      title: "为什么风浪大时，借钱加杠杆反而赚得更少？",
      plain: "100 万先跌一半剩 50 万，再涨一半只剩 75 万——白白亏掉 25%！市场晃得越剧烈、杠杆越高，这种“上下剧烈摇晃吃掉本金”的波动损耗就按平方暴涨。",
      meaning: "测算表假设未来风浪不变，算出不同融资比例的波动损耗和模型复利增速，并换算成更容易懂的普通年复利，帮你看清高波期为什么必须空仓观望。",
      validity: "这只是假设波动不变的理想测算，还没算进隔夜暴跌跳空、追保和强平风险——真实股灾比公式更狠。",
    },
    fractional_kelly: {
      title: "半凯利压力参考与 V3.2 开仓额度",
      plain: "半凯利按假设的收益、利率和波动率，估算不同融资比例下的复利增速。参考值只用于压力测试。",
      origin: "先求模型中复利增速最高的总敞口，扣掉一倍现货，再将融资部分减半，最高显示 75%。",
      meaning: "V3.2 周检通过后，修复优先用 75%。趋势按无量纲压缩分两档，压紧 70% / 拉开 60%。双灯任一红灯，新开额度降 20 个百分点，趋势为 50% / 40%，修复为 55%。",
      validity: "场内 ETF 还要通过相对溢价护栏。灯色和压缩只影响新开，已有融资按周检持有条件处理。",
    },
    grinold_kroner: {
      title: "五年收益估算",
      plain: "把未来 5 年股市大概能赚的钱拆成三块实在账：分红回购、企业盈利成长、估值贵了还是便宜了的回归空间。",
      meaning: "再和躺着吃息的 10 年期美债利率对比，看现在买股票性价比划不划算。",
      validity: "结果依赖对企业盈利和合理市盈率的假设，只适合看 3–5 年长线，管不了几个月内的短线涨跌。",
    },
    option_vrp: {
      title: "怎么看「期权估算波动」和「近 20 天实测波动」的差距？",
      plain: "左边是刚过去 20 天市场实际晃得有多猛（后视镜）；右边是用标普 VIX 乘 1.25 粗略推算未来 1 个月大概会晃多猛（前视镜），并非 QQQ 真实期权波动。",
      meaning: "如果短期期权没出现恐慌倒挂，且未来估算比过去实测低了至少 8 个百分点，说明期权市场觉得风浪可能比前阵子小一些（负 VRP）。",
      validity: "期权看淡风浪不能保证不二次大跌，更不会提前触发周检开仓。",
    },
    babe_ruth: {
      title: "这张「从低到高柱子图」说明了什么？",
      plain: "把历史每一笔借钱开仓到还钱离场的成绩，从最差到最好排成一排，金色柱子就是赚得最多的那十几笔大行情。",
      meaning: "绝大多数超额利润其实都靠少数几轮大主升浪，平时遇到小止损（小红柱）非常正常，别因连亏两笔就弃用规则。",
      validity: "哪一笔会变成大赢家只能事后才知道，守住开关纪律最关键。",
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
    entryChannel: typeof document === "undefined" ? "cn_etf_rmb" : readMarketPref(), // cn_etf_rmb | qqqm_usd
    entryOwnerScope: "self", // all | self | <memberId>（仅管理员可用 all/memberId）
    hidePrivateMoney: false, // 个人完整版一键隐私打码
    trials: new Map(),
    oddsOptionA: false,
    oddsV32Horizon: "round",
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

  function getCreditCushion() {
    if (!isUnlocked() || !getVaultMeta().permissions?.showV32) return null;
    const d = readVaultJson(STORAGE_CUSHION, null);
    if (!d || typeof d !== "object" || !Number.isFinite(Number(d.ratioPct))) return null;
    return {
      ratioPct: Number(d.ratioPct),
      debtWan: Number.isFinite(Number(d.debtWan)) ? Number(d.debtWan) : null,
      refPrice: Number.isFinite(Number(d.refPrice)) && Number(d.refPrice) > 0 ? Number(d.refPrice) : null,
      refSymbol: typeof d.refSymbol === "string" ? d.refSymbol : "QQQ",
      updatedAt: d.updatedAt || "",
    };
  }

  function fmtVolSafe(vol, limit = 30, digits = 2) {
    return evCore?.formatVol(vol, limit, digits) ?? "待核验";
  }

  function rebuildFinancingPositionsFromHistory(cur, symbol) {
    const latest = (cur.history || []).filter(h => h?.symbol === symbol && isIsoDay(h.date))
      .sort((a, b) => b.date.localeCompare(a.date))[0];
    if (!latest) {
      cur.positions[symbol] = { status: "flat", cap: 0 };
      return;
    }
    const isHeld = latest.action === "held" || latest.action === "open";
    cur.positions[symbol] = {
      status: isHeld ? "held" : "flat",
      cap: isHeld ? (Number.isFinite(Number(latest.cap)) && Number(latest.cap) > 0 ? Number(latest.cap) : null) : 0,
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
  const fillAmount = fill => Number(fill?.shares) * Number(fill?.fillPrice);
  const validFill = fill => isIsoDay(fill?.date) && Number(fill.shares) > 0 && Number(fill.fillPrice) > 0 &&
    Number.isFinite(fillAmount(fill));

  function summarizeBookMetrics(book) {
    const isRmb = book.market === "cn_etf_rmb";
    const fills = Array.isArray(book.fills) ? book.fills.filter(validFill) : [];
    const budget = Number(book.amount) || 0;
    const spent = fills.reduce((s, f) => s + fillAmount(f), 0);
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
  // A manifest verification covers one content pair. It is never written back
  // to the source timestamps, close dates, live ticks or weekly decisions.
  const heartbeatMs = 75 * 60000;
  const validStamp = (value, now) => typeof value === "string" && /(?:Z|[+-]\d\d:\d\d)$/.test(value) && Date.parse(value) <= now + 300000;

  function previousSession(day, tradingDay, includeToday) {
    const cursor = new Date(day + "T12:00:00Z");
    if (!includeToday) cursor.setUTCDate(cursor.getUTCDate() - 1);
    for (let i = 0; i < 20; i++, cursor.setUTCDate(cursor.getUTCDate() - 1)) {
      const iso = cursor.toISOString().slice(0, 10);
      if (tradingDay(iso)) return iso;
    }
    return null;
  }

  function snapshotIssue(snap, now = Date.now()) {
    if (!snap?.public_mode || snap.error || snap.offline || snap.stale || snap.offline_baseline)
      return "公开行情待核验";
    if (!(now < Date.parse(snap.valid_until))) return "快照已过期";
    if (![snap.updated, snap.checked].every(t => validStamp(t, now))) return "核验时间异常";
    const us = exchangeClock(now, "America/New_York");
    const cutoff = isUsEarlyClose(us.month, us.day, us.date) ? 810 : 990;
    const day = previousSession(us.date, isUsTradingDay, us.min >= cutoff);
    for (const symbol of ["QQQ", "^GSPC"]) {
      const market = snap.readings?.[symbol];
      if (!day || market?.error || market?.stale || market?.close?.date !== day ||
          !Number.isFinite(market.close.price) || market.close.price <= 0) return "美股收盘待确认";
    }
    const verified = snap === state.snapshot ? currentPack.verifiedAt : null;
    const latest = Math.max(Date.parse(snap.checked), verified <= now ? verified : 0);
    if (openExchange(now) && now - latest >= heartbeatMs) return "快照待核验";
    return "";
  }

  function validCredit(macro, date) {
    const lamps = ["BAA10Y", "NFCI"].map(k => macro?.series?.[k]);
    return !macro?.stale && !macro?.error && lamps.every(l => ["green", "red"].includes(l?.state) &&
      !l.stale && !l.error && isIsoDay(l.date) && l.date <= date &&
      (!l.cutoff || (isIsoDay(l.cutoff) && l.date <= l.cutoff && l.cutoff <= date))) &&
      macro.state === (lamps.some(l => l.state === "red") ? "red" : "green");
  }

  function weeklyIssue(snap, now = Date.now()) {
    const q = snap?.readings?.QQQ, w = q?.weekly?.at(-1), p = q?.financing_plan;
    const issue = snapshotIssue(snap, now);
    if (issue) return issue;
    const last = new Date(q.close.date + "T12:00:00Z");
    last.setUTCDate(last.getUTCDate() + 5 - last.getUTCDay());
    let due = previousSession(last.toISOString().slice(0, 10), isUsTradingDay, true);
    if (due > q.close.date) {
      last.setUTCDate(last.getUTCDate() - 7);
      due = previousSession(last.toISOString().slice(0, 10), isUsTradingDay, true);
    }
    if (!isIsoDay(w?.date) || w.date !== due || w.date !== p?.date || p.version !== "V3.2" ||
        typeof w.keep !== "boolean" || typeof w.start !== "boolean" || w.start !== p.start || w.keep !== p.keep ||
        !Number.isFinite(w.volatility) || w.volatility < 0 || w.vol_ok !== (w.volatility < 30) || (w.start && !w.keep) ||
        ((w.keep || w.start) && w.vol_ok !== true)) return "周检数据待核验";
    return validCredit(p.macro, p.date) ? "" : "信用双灯待核验";
  }

  function currentFeed(feed, snap, now) {
    return Boolean(feed && !feed.error && !feed.stale && validStamp(feed.checked, now) &&
      feed.as_of === snap?.readings?.QQQ?.close?.date &&
      (feed.valid_until == null || now < Date.parse(feed.valid_until)));
  }

  function entryIssue(snap, now = Date.now()) {
    const sys = snap?.qqqm_system, lock = sys?.weekly_lock, dh = sys?.data_health, f = sys?.factors;
    const issue = weeklyIssue(snap, now);
    if (issue) return issue;
    if (!currentFeed(sys, snap, now) || !(now < Date.parse(sys.valid_until)) || !dh?.ok ||
        dh.native_qqqm_ok !== true || dh.stale || dh.price_stale || sys.qqqm?.is_proxy ||
        sys.qqqm?.price_source === "proxy" || !Number.isFinite(sys.qqqm?.close) || sys.qqqm.close <= 0)
      return "原生 QQQM 收盘待确认";
    if (dh.macro_stale || f?.macro_stale || !["green", "red"].includes(f?.macro_state) ||
        (dh.macro_state && dh.macro_state !== f.macro_state)) return "信用双灯待核验";
    if (!["G", "R"].includes(lock?.locked_regime_code) || lock.locked_regime_code !== sys.towers?.regime?.code ||
        lock.lock_date !== snap.readings.QQQ.weekly.at(-1).date) return "建仓周锁待核验";
    return "";
  }

  function semiIssue(snap, now = Date.now()) {
    const semi = snap?.semiconductor, m = semi?.metrics;
    const issue = weeklyIssue(snap, now);
    if (issue) return issue;
    if (!currentFeed(semi, snap, now) || !Number.isFinite(m?.close) || m.close <= 0 ||
        m.date !== semi.as_of || !Number.isFinite(m.dd_252) || !Number.isFinite(m.dev200) ||
        typeof m.ma20_up !== "boolean" || typeof m.above_ma20_3d !== "boolean") return "SMH 收盘待确认";
    const audit = evCore?.inspectSemi(semi);
    return audit?.valid ? "" : audit?.reason || "SMH 五项条件待核验";
  }

  function leiView() {
    const snap = state.snapshot;
    const issue = state.detail === "v32" ? computeV32Decision(state.v32Symbol).issue
      : state.tab === "exec" ? entryIssue(snap) : weeklyIssue(snap);
    return issue ? {...snap, stale: true} : snap;
  }

  function quoteDate(item) {
    const at = Date.parse(item?.quote_at);
    const day = Number.isFinite(at) ? new Date(at + 8 * 3600000).toISOString().slice(0, 10) : null;
    if (!day || !/(?:Z|[+-]\d\d:\d\d)$/.test(item.quote_at) || (item.quote_date && item.quote_date !== day) || (item.quote_day && item.quote_day !== day)) return null;
    return day;
  }

  function validCnQuote(item, now = Date.now()) {
    const day = quoteDate(item);
    if (!day || item.quote_error || item.suspended || !Number.isFinite(item.price) || item.price <= 0) return false;
    const bj = exchangeClock(now, "Asia/Shanghai");
    const due = previousSession(bj.date, isCnTradingDay, bj.min >= 570);
    const at = Date.parse(item.quote_at);
    if (day !== due || at > now || now - at > 7 * 86400000) return false;
    return (day === bj.date && bj.min < 900) || new Date(at + 8 * 3600000).getUTCHours() >= 15;
  }

  function cnBoard(snap) {
    const board = snap?.qqqm_system?.cn_etfs || {};
    const ready = !entryIssue(snap) && board.healthy === true && !board.parent_stale;
    const items = (Array.isArray(board.items) ? board.items : []).filter(Boolean).map(row => {
      const date = quoteDate(row);
      const tradable = ready && row.tradable === true &&
        row.status === "ready" && validCnQuote(row) && Number.isFinite(row.est_prem_pct) &&
        ["nav_date", "same_us_date", "same_fx_date"].every(key => isIsoDay(row[key]) && row[key] < date);
      return {...row, quote_date: date, tradable};
    });
    return {...board, items, quote_date: items.find(item => item.tradable)?.quote_date};
  }

  function executionNote(v) {
    const gate = v.qqq?.execution_gate;
    if (!gate) return "<small>美股执行观察 · 暂无核验记录 · 不改变周检</small>";
    if (gate?.role !== "observe_only" || gate.version !== 1 || gate.signal_date !== v.plan?.date) return "";
    const now = Date.now();
    const valid = !v.issue && !gate.error && !gate.stale && validStamp(gate.checked_at, now) &&
      (gate.status === "market_closed" ? !activeQuoteSession(now) && now - Date.parse(gate.checked_at) < heartbeatMs
        : now < Date.parse(gate.valid_until));
    const status = valid && ({ready: "报价已核验", market_closed: "休市", single_source: "单一来源",
      reference_only: "仅供参考", delayed_nq: "期货延时"})[gate.status];
    return `<small>美股执行观察 · ${status || "报价待核验"}${status && gate.gap_warning ? " · 跳空预警" : ""} · 不改变周检</small>`;
  }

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

  function financingCapText(cap) {
    return Number.isFinite(cap) && cap >= 0 ? `${Number((cap * 100).toFixed(2))}%` : "待核";
  }

  function financingRecordCap(status, {pos, entry}) {
    if (status !== "held") return 0;
    if (pos.status === "held" && Number.isFinite(pos.cap) && pos.cap > 0) return pos.cap;
    return entry?.status === "ready" && Number.isFinite(entry.cap) && entry.cap > 0 ? entry.cap : null;
  }

  function heldLabel(cap) {
    return Number.isFinite(cap) && cap > 0 ? `已融资 ${financingCapText(cap)}` : "已融资（额度待核）";
  }

  function confirmedFund(snapshot, symbol, entry) {
    const quote = snapshot?.etfs?.funds?.[symbol];
    if (!validCnQuote(quote)) return false;
    if (entry?.status !== "ready") return true;
    const p = entry.premium;
    return p?.state === "ready" && isIsoDay(p.date) && isIsoDay(p.execution_date) &&
      p.date === previousSession(p.execution_date, isCnTradingDay, false) &&
      [p.date, p.execution_date].includes(quoteDate(quote)) &&
      [p.nav_date, p.index_date, p.fx_date].every(day => isIsoDay(day) && day < p.date);
  }

  function computeV32Decision(symbol) {
    const qqq = state.snapshot?.readings?.QQQ;
    const plan = qqq?.financing_plan;
    const weekly = qqq?.weekly?.at(-1);
    const close = qqq?.close;
    const fState = getFinancingState();
    const pos = fState.positions?.[symbol] || { status: "flat", cap: 0 };
    const rawEntry = symbol === "QQQ" ? plan?.usd : plan?.etfs?.[symbol];
    const macro = validCredit(plan?.macro, plan?.date) ? plan.macro : {...plan?.macro, state: "stale"};
    const prem = rawEntry?.premium;
    const liveEtfQuote = symbol !== "QQQ" ? state.snapshot?.etfs?.funds?.[symbol] : null;

    const issue = weeklyIssue(state.snapshot) || (symbol !== "QQQ" && plan?.start &&
      !confirmedFund(state.snapshot, symbol, rawEntry) ? "场内收盘或溢价待确认" : "");
    const entry = issue ? null : rawEntry;
    let actionTitle = "等待更新";
    const waiting = ["wait_premium", "wait_macro", "wait_signal"].includes(entry?.status);
    let capText = waiting ? "待核" : "—";
    let tone = "plain";
    let reason = "等待最新公开周检数据。";

    if (issue) {
      tone = "danger";
      actionTitle = "暂停执行";
      reason = issue + "，请刷新后复核。";
      capText = "待核";
    } else if (plan && weekly) {
      if (entry?.status === "wait_signal" && entry.cap == null) {
        tone = "warn";
        actionTitle = "等周检信号确认";
        reason = entry.reason || "周检数据待核，暂缓操作。";
      } else if (!plan.keep) {
        capText = "0%";
        tone = "danger";
        if (pos.status === "held") {
          actionTitle = "结清融资，保留底仓";
          reason = "周检未通过。卖券还清融资本息，剩余份额并入现货底仓。";
        } else {
          actionTitle = "暂不融资，保留现货";
          const volWhy = weekly.vol_ok === false ? `波动率 ${fmtVolSafe(weekly.volatility, 30, 1)} 达到 30% 上限` : "趋势跌破持有线且未触发修复";
          reason = `${volWhy}。本周不借钱加仓，已持有的现货不受影响。`;
        }
      } else if (pos.status === "held") {
        capText = Number.isFinite(pos.cap) && pos.cap > 0 ? financingCapText(pos.cap) : "持有·待核";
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
        capText = financingCapText(entry.cap);
        tone = entry.cap > 0 ? "ok" : "warn";
        actionTitle = entry.cap > 0 ? "可以新开融资" : "溢价过高，暂不融资";
        reason = entry.reason || "满足 V3.2 机械开仓条件。";
      } else {
        capText = waiting || !entry ? "待核" : financingCapText(entry.cap);
        tone = "warn";
        actionTitle = "暂缓融资";
        reason = entry?.reason || "等待标的开仓条件确认。";
      }
    }

    return {
      symbol,
      symbolLabel: V32_ETF_NAMES[symbol] || symbol,
      qqq, plan, weekly, close, pos, entry, macro, prem, liveEtfQuote,
      actionTitle, capText, tone, reason, issue,
      trendMeta: trendStatusMeta(weekly),
      closeTrendMeta: trendStatusMeta(close),
    };
  }

  function computeSemiSummary() {
    const semi = state.snapshot?.semiconductor;
    const m = semi?.metrics || {};
    const issue = semiIssue(state.snapshot);
    const sig = issue ? {state: "stale", badge: "暂停执行", headline: issue} : semi?.signal || {};
    const profile = getSemiProfile();
    const close = Number.isFinite(m.close) && m.close > 0 ? m.close : null;
    const ma200 = Number(m.ma200) || 0;
    const ma20 = Number(m.ma20) || 0;
    const sell1 = semi?.triggers?.strength_trim_price ?? (ma200 > 0 ? ma200 * 1.05 : null);
    const sell3 = semi?.triggers?.overheat_red_price ?? (ma200 > 0 ? ma200 * 1.40 : null);
    const avgCost = Number(profile.smhAvgCost) > 0 ? Number(profile.smhAvgCost) : close;
    const totalEquity = Math.max(100, Number(profile.totalEquity) || 100000);
    const familyTotal = Math.max(totalEquity, Number(profile.familyTotalWealth) || totalEquity);
    const smhValue = Math.max(0, Number(profile.smhValue) || 0);
    const weightAcct = (smhValue / totalEquity) * 100;
    const weightFamily = (smhValue / familyTotal) * 100;
    const shares = close > 0 ? smhValue / close : 0;
    const costBasis = shares * avgCost;
    const pnl = close ? smhValue - costBasis : null;
    const pnlPct = costBasis > 0 ? (pnl / costBasis) * 100 : 0;
    const toBreakevenPct = pnlPct < 0 && close > 0 ? ((avgCost / close) - 1) * 100 : 0;
    const checklist = issue ? [] : semi?.triggers?.buy_checklist || [];
    const passedCount = checklist.filter((c) => c.passed).length;
    const eco = semi?.ecosystem_radar || {};
    const toneMap = { orange: "warn", red: "danger", blue: "ok", green: "ok" };

    return {
      semi, m, sig, issue, profile, close, ma200, ma20, sell1, sell3, avgCost,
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
    const cn = cnBoard(state.snapshot);
    const cnItems = Array.isArray(cn.items) ? cn.items : [];
    const { store, book } = ledger;
    const isRmb = book.market === "cn_etf_rmb";

    const pickedCn = isRmb ? cnItems.find(x => x.code === book.etfCode) : null;
    const issue = entryIssue(state.snapshot) || (isRmb && !pickedCn?.tradable ? "所选 ETF 报价待确认" : "");
    const isPaused = Boolean(issue);
    const cheapestCn = isPaused ? null : cnItems.find(x => x.is_cheapest && x.tradable) || null;
    const age = Date.now() - Date.parse(live.at);
    const freshPreview = live.is_extended && age >= 0 && age <= 900000 && Number(live.price) > 0;
    const usdPrice = freshPreview ? Number(live.price) : Number(core.close) || 0;
    const marketPrice = isRmb ? Number(pickedCn?.price) : book.quoteSource === "close" ? core.close : usdPrice;
    const refPrice = isPaused ? 0 : book.quoteSource === "custom" && Number(book.customPrice) > 0
      ? Number(book.customPrice) : marketPrice;
    const macroState = dh.macro_state || qm.factors?.macro_state || "stale";
    const lockCode = lock.locked_regime_code;
    const isDefense = lockCode === "R" || lockCode === "P";
    const targetTranches = isDefense ? 10 : 4;
    const stepDays = isDefense ? 20 : 5;
    // 方案 A2 极端恐慌双倍吃笔门禁（Fail-Closed：仅防守态 + 新鲜 VIX≥35 + 2年回撤≤-15%）
    const panicSrc = qm.panic_accel || null;
    const panicVix = Number.isFinite(Number(panicSrc?.vix)) ? Number(panicSrc.vix) : (Number.isFinite(Number(qm.factors?.vix)) ? Number(qm.factors.vix) : null);
    const panicVixDate = panicSrc?.vix_date || qm.factors?.vix_date || null;
    const panicDd2y = Number.isFinite(Number(panicSrc?.dd2y_pct)) ? Number(panicSrc.dd2y_pct) : (Number.isFinite(Number(core.dd2y_pct)) ? Number(core.dd2y_pct) : null);
    const panicVixAge = (panicVixDate && /^\d{4}-\d{2}-\d{2}$/.test(panicVixDate) && qm.as_of && /^\d{4}-\d{2}-\d{2}$/.test(qm.as_of))
      ? Math.round((Date.parse(qm.as_of + "T12:00:00Z") - Date.parse(panicVixDate + "T12:00:00Z")) / 86400000)
      : null;
    const panicVixFresh = panicSrc && typeof panicSrc.vix_fresh === "boolean"
      ? panicSrc.vix_fresh
      : (panicVixAge !== null && panicVixAge >= 0 && panicVixAge <= 3);
    const panicCooldownTd = Number(panicSrc?.cooldown_td) || 10;
    const panicActive = Boolean(
      !isPaused && lockCode === "R"
      && panicVixFresh
      && panicVix !== null && panicVix >= 35
      && panicDd2y !== null && panicDd2y <= -15
      && (panicSrc ? panicSrc.active !== false : true)
    );

    // 账本资金与已完成笔数统计
    const fills = Array.isArray(book.fills) ? book.fills.filter(validFill).sort((a, b) => String(a.date || "").localeCompare(String(b.date || ""))) : [];
    const priceByCode = {};
    cnItems.forEach((it) => { if (it.tradable && Number.isFinite(it.price) && it.price > 0) priceByCode[it.code] = it.price; });

    let spent = 0;
    let totalShares = 0;
    let marketVal = 0;
    let hasAllPrices = fills.length > 0 && !isPaused;
    for (const f of fills) {
      const sh = Number(f.shares) || 0;
      spent += fillAmount(f);
      totalShares += sh;
      const symPx = isRmb ? priceByCode[f.symbol || book.etfCode] : usdPrice;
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
    const validPlanStart = isIsoDay(book.planStartDate) ? book.planStartDate : null;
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
        ? `${lastSwitchDate.slice(5)} 切换至${isDefense ? "防守 36 周慢接" : "绿灯 3 周顺风"}，已按每 ${stepDays} 交易日重算排期`
        : "");

    // 方案 A2 恐慌双倍吃笔：仅防守态已成交 >=1 笔且未触发切灯夹逼时，满 10 交易日冷却可提前双倍吃笔
    const panicNextDate = (panicActive && doneN >= 1 && !isSwitchClamp)
      ? addTradingDays(anchorDate, panicCooldownTd, isRmb)
      : null;
    const normalNextDate = (doneN >= 1 && stepDays > 0) ? addTradingDays(anchorDate, stepDays, isRmb) : null;
    const usePanicAccel = Boolean(panicNextDate && normalNextDate && panicNextDate < normalNextDate && baseRem >= 1);
    const panicNote = panicActive
      ? (doneN === 0
        ? `防守期已触发 VIX≥35 且回撤≥15%（VIX ${panicVix.toFixed(1)}，回撤 ${panicDd2y.toFixed(1)}%）：首笔仍按 10% 试水起手，成交满 ${panicCooldownTd} 个交易日后如仍处恐慌带可提前双倍吃笔。`
        : (usePanicAccel
          ? `防守期触发极端恐慌双倍吃笔（VIX ${panicVix.toFixed(1)} ≥ 35 且回撤 ${panicDd2y.toFixed(1)}% ≤ −15%）：距上笔满 ${panicCooldownTd} 个交易日可提前买入双倍份额。`
          : `防守期已激活恐慌加速门禁（VIX ${panicVix.toFixed(1)} ≥ 35，回撤 ${panicDd2y.toFixed(1)}%）。`))
      : "";

    const calcLegTiming = (k, panicFirst = false) => {
      if (isSwitchClamp) {
        const execDate = k === 0 ? switchNextDate : addTradingDays(switchNextDate, k * stepDays, isRmb);
        const tdWait = countTradingDays(lastSwitchDate, execDate, isRmb);
        return { execDate, tdWait, isSwitchTriggered: k === 0, isPanicAccel: false };
      }
      if (panicFirst && panicNextDate) {
        if (k === 0) {
          return { execDate: panicNextDate, tdWait: panicCooldownTd, isSwitchTriggered: false, isPanicAccel: true };
        }
        const execDate = addTradingDays(panicNextDate, k * stepDays, isRmb);
        const tdWait = panicCooldownTd + k * stepDays;
        return { execDate, tdWait, isSwitchTriggered: false, isPanicAccel: false };
      }
      const tdWait = doneN === 0 ? k * stepDays : (k + 1) * stepDays;
      const execDate = addTradingDays(anchorDate, tdWait, isRmb);
      return { execDate, tdWait, isSwitchTriggered: false, isPanicAccel: false };
    };

    if (!isPaused && baseRem > 0) {
      if (isRmb) {
        const minLotCost = Math.ceil(refPrice * 1000 - 1e-8) / 10;
        const totalLots = minLotCost > 0 ? Math.floor((remCash + 1e-8) / minLotCost) : 0;
        const remCount = totalLots > 0 ? Math.max(1, Math.min(baseRem, totalLots)) : 0;
        if (usePanicAccel && totalLots > 0 && remCount > 0) {
          const firstLots = remCount <= 2 ? totalLots : Math.max(1, Math.min(totalLots, Math.round(totalLots * (2 / remCount))));
          const firstSh = firstLots * 100;
          const firstCash = +(firstSh * refPrice).toFixed(2);
          const t0 = calcLegTiming(0, true);
          const wait0 = Math.round((t0.tdWait / 5) * 7);
          const int0 = t0.tdWait > 0 ? firstCash * rfDec * (wait0 / 365) : 0;
          totalInterest += int0;
          remSchedule.push({
            seq: doneN + 1,
            amount: firstCash,
            pctOfTotal: budget > 0 ? (firstCash / budget) * 100 : 0,
            tdWait: t0.tdWait,
            execDate: t0.execDate,
            isSwitchTriggered: false,
            isPanicAccel: true,
            isDue: t0.execDate < marketToday,
            isTodayDue: t0.execDate === marketToday,
            exactSh: firstSh,
            wholeSh: firstSh,
            lotCount: firstLots,
            oddCash: 0,
            estInterest: int0,
            symbol: pickedCn?.code || book.etfCode,
          });
          let lotsLeft = totalLots - firstLots;
          const remAfterCash = Math.max(0, +(remCash - firstCash).toFixed(2));
          const restBase = lotsLeft > 0 ? calcRemainingTranches(doneN + 1, remAfterCash, budget, targetTranches) : 0;
          const restCount = lotsLeft > 0 && restBase > 0 ? Math.max(1, Math.min(restBase, lotsLeft)) : 0;
          for (let j = 0; j < restCount; j += 1) {
            const legsAfter = restCount - 1 - j;
            const lots = j === restCount - 1
              ? lotsLeft
              : Math.max(1, Math.min(lotsLeft - legsAfter, Math.round(lotsLeft / (restCount - j))));
            lotsLeft -= lots;
            if (lots <= 0) continue;
            const wholeSh = lots * 100;
            const trCash = +(wholeSh * refPrice).toFixed(2);
            const { execDate, tdWait } = calcLegTiming(j + 1, true);
            const waitCalDays = Math.round((tdWait / 5) * 7);
            const estInterest = tdWait > 0 ? trCash * rfDec * (waitCalDays / 365) : 0;
            totalInterest += estInterest;
            remSchedule.push({
              seq: doneN + j + 2,
              amount: trCash,
              pctOfTotal: budget > 0 ? (trCash / budget) * 100 : 0,
              tdWait,
              execDate,
              isSwitchTriggered: false,
              isPanicAccel: false,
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
          let lotsLeft = totalLots;
          for (let k = 0; k < remCount; k += 1) {
            const legsAfter = remCount - 1 - k;
            let lots;
            if (k === remCount - 1) {
              lots = lotsLeft;
            } else {
              const firstPct = isDefense ? 0.10 : 0.25;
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
            const { execDate, tdWait, isSwitchTriggered } = calcLegTiming(k, false);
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
              isPanicAccel: false,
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
        }
      } else if (usePanicAccel) {
        const firstCash = baseRem <= 2
          ? Math.max(0, +remCash.toFixed(2))
          : Math.floor(remCash * (2 / baseRem) * 100) / 100;
        const firstSh = refPrice > 0 ? firstCash / refPrice : 0;
        if (firstCash >= 0.05 && firstSh >= 0.01) {
          const t0 = calcLegTiming(0, true);
          const wait0 = Math.round((t0.tdWait / 5) * 7);
          const int0 = t0.tdWait > 0 ? firstCash * rfDec * (wait0 / 365) : 0;
          totalInterest += int0;
          remSchedule.push({
            seq: doneN + 1,
            amount: firstCash,
            pctOfTotal: budget > 0 ? (firstCash / budget) * 100 : 0,
            tdWait: t0.tdWait,
            execDate: t0.execDate,
            isSwitchTriggered: false,
            isPanicAccel: true,
            isDue: t0.execDate < marketToday,
            isTodayDue: t0.execDate === marketToday,
            exactSh: firstSh,
            wholeSh: Math.floor(firstSh),
            lotCount: Math.floor(firstSh),
            oddCash: 0,
            estInterest: int0,
            symbol: "QQQM",
          });
        }
        const remAfter = Math.max(0, +(remCash - firstCash).toFixed(2));
        const restCount = remAfter >= 0.05 ? calcRemainingTranches(doneN + 1, remAfter, budget, targetTranches) : 0;
        let allocRest = 0;
        for (let j = 0; j < restCount; j += 1) {
          const trCash = j === restCount - 1
            ? Math.max(0, +(remAfter - allocRest).toFixed(2))
            : Math.floor((remAfter / restCount) * 100) / 100;
          allocRest = +(allocRest + trCash).toFixed(2);
          const exactSh = refPrice > 0 ? trCash / refPrice : 0;
          if (trCash < 0.05 || exactSh < 0.01) continue;
          const { execDate, tdWait } = calcLegTiming(j + 1, true);
          const waitCalDays = Math.round((tdWait / 5) * 7);
          const estInterest = tdWait > 0 ? trCash * rfDec * (waitCalDays / 365) : 0;
          totalInterest += estInterest;
          remSchedule.push({
            seq: doneN + j + 2,
            amount: trCash,
            pctOfTotal: budget > 0 ? (trCash / budget) * 100 : 0,
            tdWait,
            execDate,
            isSwitchTriggered: false,
            isPanicAccel: false,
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
      } else {
        const firstPct = isDefense ? 0.10 : 0.25;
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
          const { execDate, tdWait, isSwitchTriggered } = calcLegTiming(k, false);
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
            isPanicAccel: false,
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
      macroState, isPaused, issue, isDefense, targetTranches, stepDays,
      panicActive, usePanicAccel, panicCooldownTd, panicNote,
      lastSwitchDate, switchedAfterFill, isSwitchClamp, switchNote,
      regimeLabel: isPaused
        ? "数据待核"
        : (isDefense ? (panicActive ? "防守 · 36 周 · 恐慌双倍" : "防守 · 36 周 10 笔") : "常规 · 3 周 4 笔"),
      regimeTone: isPaused ? "danger" : (isDefense ? "warn" : "plain"),
      regimeBrief: isPaused
        ? "信用或行情数据待核。暂停排期，已记入的成交不变。"
        : (isDefense
          ? "触发防守条件。方案 A2 标准计划 36 周分 10 笔，每 20 个交易日投 10%；防守期若遇 VIX ≥ 35 且回撤 ≥ 15%，满 10 交易日冷却可提前双倍吃笔。"
          : "方案 A2 标准计划 3 周分 4 笔，每 5 个交易日投 25%。"),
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
      `【纳指 100 稳健建仓计划 V3.4 · ${ctx.book.name}】`,
      `美股基准：${ctx.qm.as_of || "最新"} ｜ 通道：${isRmb ? "人民币场内 ETF" : "美元现货"}（${targetName}）`,
      ctx.isPaused ? `暂停排期（${ctx.issue}）` : `当前节奏：${ctx.isDefense ? `防守慢接 · 36周10笔按月买${ctx.panicActive ? "（恐慌双倍已激活）" : ""}` : "绿灯顺风 · 3周4笔每周买"}`,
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
      if (ctx.panicNote) lines.push(`  恐慌加速：${ctx.panicNote}`);
      ctx.remSchedule.forEach((tr) => {
        const qty = isRmb ? `${tr.wholeSh}股(${tr.lotCount}手)` : `约${tr.wholeSh >= 1 ? tr.wholeSh : tr.exactSh.toFixed(2)}股`;
        const tag = tr.isPanicAccel ? "（恐慌双倍）" : (tr.isSwitchTriggered && !tr.isDue ? "（切灯触发）" : "");
        lines.push(`  第${tr.seq}笔｜${tr.execDate}${tag}｜${fmtMoney(tr.amount, isRmb)} (${tr.pctOfTotal.toFixed(0)}%)｜${qty}`);
      });
      lines.push(`待买闲钱放${isRmb ? "货基/银华日利 511880" : "SGOV/BIL 短债 ETF"}（按 ${ctx.rfPct.toFixed(2)}% 年化约增收 ${fmtMoney(ctx.totalInterest, isRmb)}）`);
    } else if (ctx.remCash < 1 && ctx.budget > 0) {
      lines.push("", "本轮预算已全部买入完毕，长期持有为主。");
    }
    lines.push("", "纪律提示：方案 A2 按美股原生双灯+200日年线定快慢（绿3周/防36周），仅防守期 VIX≥35 且回撤≥15% 时满10日双倍吃笔；仅投 3–5 年闲钱。");
    return lines.join("\n");
  }

  /* ========================================================================
   * 4. P2 核心量化模型（1:1 复刻桌面端 v2-ic-memo.js 与 v3-backtest.js 算法）
   * ======================================================================== */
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
    if (replay?.series_deferred === true && replay.ev_snapshot) {
      return {...replay.ev_snapshot, dataSource: "snapshot"};
    }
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
      ? etfs.map(([code, item]) => `${code} ${ready(item) && (!snapshot.public_mode || confirmedFund(snapshot, code, item)) ? `上限 ${cap(item.cap)}` : item?.status === "blocked_premium" ? "溢价禁开" : "待确认"}`).join("、")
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
      risks.push(`周检波动 ${fmtVolSafe(vol20, 30)}，距 30% 禁开线${30 - vol20 < .005 ? "不足 0.005" : "还差 " + (30 - vol20).toFixed(2)} 个百分点。`);
      if (key === "repair_green" && dev200 < 0) {
        risks.push("原研究中，波动 25–30% 且年线下双绿修复的新开仅 4 次（最近一次在 2016-02），样本极少，切勿当成确定性信号。");
      }
    }
    if (key === "option_a") {
      risks.push(`${Number.isFinite(dd2y) ? "" : "缺少两年回撤，需核验是否高于 −3%。"}关于高位改开半档的历史检验目前还没有明确结论，仅作防追高提醒。`);
    }
    if (blocked) risks.push("全期基线只描述历史表现，不能据此新开。");
    const action = snapshot?.public_mode && weeklyIssue(snapshot) ? "周检待核验，暂停执行。" : v32Execution(snapshot, latest, blocked);
    const regime = blocked ? (vol20 >= 30 ? "高波防守" : "周检关闭") : !v32State ? "等待周检读数" : entryLabels[key];
    const viz = {...odds, optionAActive, blocked, risks, vol20: Number.isFinite(vol20) ? vol20 : null,
      dev200: Number.isFinite(dev200) ? dev200 : null, dd2y: Number.isFinite(dd2y) ? dd2y : null,
      evLabel: odds.isFullBase ? "全期期望" : "期望（收缩后）",
      tone: blocked ? "danger" : gray || hot || odds.evVal < 0 ? "warn" : key === "full" ? "neutral" : "ok"};
    const stats = `${odds.horizonLabel} · ${viz.evLabel} ${signedText(odds.evVal)}% · Ω ${odds.omega?.toFixed(2) ?? "—"} · 胜率 ${odds.wr.toFixed(1)}%（${odds.sampleLabel}）`;
    return {id: "v32", account: "账户 A · 两融 V3.2", name: "两融 V3.2", regime, action, viz, stats,
      level: odds.sampleLabel, cioView: risks.join("") || odds.sampleNote};
  }

  function buildDynamicEvCards(snapshot, v32Horizon = state.oddsV32Horizon) {
    // 2. 账户 B · 建仓 V3.4 方案 A2（QQQM / 国内纳指 ETF）
    const qSys = snapshot?.qqqm_system || {};
    const qOdds = reading(qSys.towers?.odds_score);
    const qMode = entryIssue(snapshot)
      ? "P" : qSys.weekly_lock?.locked_regime_code || qSys.towers?.regime?.code || "P";
    const qPrior = { ev: 13.14, wr: 79.7, avgWin: 21.45, avgLoss: -19.43, p20: -0.3, p50: 14.2, p80: 29.0 };
    let qRegime = "待刷新", qAction = "排期以周检结果为准。", qTone = "plain";
    let qBucket = { ...qPrior, nRaw: 1407, neff: 27.1, nRawUnit: "周", neffUnit: "独立年", isFullBase: true };

    if (qMode === "G") {
      qRegime = "常规 · 3 周 4 笔";
      qAction = "标准计划每笔 25%，相隔 5 个交易日。";
      qTone = "ok";
      qBucket = { ev: 17.61, wr: 87.1, avgWin: 22.20, avgLoss: -13.33, p20: 3.8, p50: 18.6, p80: 29.3, nRaw: 805, neff: 15.5, nRawUnit: "周", neffUnit: "独立年", isFullBase: false };
    } else if (qMode === "R" && Number.isFinite(qOdds) && qOdds >= 65) {
      qRegime = "防守 · 深度回调";
      qAction = "36 周分 10 笔，每 20 个交易日投 10%（VIX≥35、两年回撤≥15%且间隔满10个交易日可双倍）。";
      qTone = "warn";
      qBucket = { ev: 13.44, wr: 72.3, avgWin: 27.63, avgLoss: -23.68, p20: -10.2, p50: 18.9, p80: 36.3, nRaw: 235, neff: 4.5, nRawUnit: "周", neffUnit: "独立年", isFullBase: false };
    } else if (qMode === "R" && Number.isFinite(qOdds) && qOdds < 45) {
      qRegime = "防守 · 高位破位";
      qAction = "防守期 36 周分 10 笔，间隔 20 个交易日（VIX≥35、两年回撤≥15%且间隔满10个交易日可双倍）。";
      qTone = "danger";
      qBucket = { ev: -0.24, wr: 64.1, avgWin: 13.35, avgLoss: -24.45, p20: -22.1, p50: 4.2, p80: 15.3, nRaw: 281, neff: 5.4, nRawUnit: "周", neffUnit: "独立年", isFullBase: false };
    } else if (qMode === "R" && Number.isFinite(qOdds)) {
      qRegime = "防守 · 中度回调";
      qAction = "36 周分 10 笔，每隔 20 个交易日买一笔。";
      qTone = "warn";
      qBucket = { ev: 14.13, wr: 81.4, avgWin: 19.67, avgLoss: -10.14, p20: 2.9, p50: 14.0, p80: 29.0, nRaw: 86, neff: 1.7, nRawUnit: "周", neffUnit: "独立年", isFullBase: false };
    } else if (qMode === "R") {
      qRegime = "防守 · 评分待核";
      qAction = "36 周分 10 笔，每隔 20 个交易日买一笔。";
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
    const sSig = semiIssue(snapshot) ? "stale" : snapshot?.semiconductor?.signal?.state;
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
      sRegime = `企稳 · 波动率 ${fmtVolSafe(sVol, 45, 1)}`;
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
    if (sSig === "warn") sAction = "信用红灯，暂停回补。";
    if (sSig === "stale") {
      sRegime = "数据待核验";
      sAction = "暂停回补，暂列全期历史均值。";
      sTone = "warn";
      sBucket = {...sPrior, nRaw: 1228, neff: 25, nRawUnit: "周", neffUnit: "独立年", isFullBase: true};
    }
    const sViz = { ...applyBayesianShrinkage(sBucket, sPrior, 6), tone: sTone };

    return [
      v32Card(snapshot, v32Horizon),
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
    const ratio = evCore?.termRatio(vs) ?? null;
    const qqq = snapshot?.readings?.QQQ || {};
    const rv20 = reading(qqq.history?.at(-1)?.volatility ?? qqq.weekly?.at(-1)?.volatility);

    let options = null;
    if (!vs.error && vs.state !== "stale" && Number.isFinite(vix) && vix > 0) {
      const ivQqq30 = Number((vix * 1.25).toFixed(1));
      const ivQqq90 = Number.isFinite(vix3m) ? Number((vix3m * 1.25).toFixed(1)) : null;
      const volSpread = Number.isFinite(rv20) ? Number((ivQqq30 - rv20).toFixed(1)) : null;
      const termInverted = ratio === null ? null : ratio > 1;
      let tone = "neutral", regime = "期权与实测波动对照";
      if (volSpread !== null && volSpread <= -8 && termInverted === false) {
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

      options = {vix, vix3m, vvix, ratio, rv20: Number.isFinite(rv20) ? rv20 : null,
        ivQqq30, ivQqq90, volSpread, inverted: termInverted, termInverted, tone, regime, shortTag, opinion};
    }
    return { valuation, options };
  }

  function buildKellyModel(snapshot, lens, scenario = "live") {
    const opts = {scenario};
    const qqq = snapshot?.readings?.QQQ || {};
    const liveDailyVol = v32Number(qqq.history?.at(-1)?.volatility);
    const liveWeeklyVol = v32Number(qqq.weekly?.at(-1)?.volatility);
    const hasLiveVol = liveDailyVol > 0 || liveWeeklyVol > 0;
    const liveVolPct = liveDailyVol > 0 ? Number(liveDailyVol.toFixed(1))
      : (liveWeeklyVol > 0 ? Number(liveWeeklyVol.toFixed(1)) : 22.0);
    const optVolPct = Number.isFinite(lens?.options?.ivQqq30) ? Number(lens.options.ivQqq30.toFixed(1)) : 25.5;
    const calmVolPct = 20.0;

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

  function computeRoundPayoff(rounds) {
    const {included: enriched, excluded: excludedCount} = closedRoundReturns(Array.isArray(rounds) ? rounds : []);
    if (!enriched.length) return null;
    const raw = payoffStats(enriched);
    const n = raw.nRaw;
    const topN = n >= 40 ? 10 : Math.max(1, Math.ceil(n * 0.2));
    const sortedRounds = [...enriched].sort((a, b) => a.excess - b.excess).map((r, i, arr) => ({ ...r, isTopTail: i >= arr.length - topN && r.excess > 0 }));
    const topSum = sortedRounds.slice(-topN).reduce((a, r) => a + r.excess, 0);
    const sumNet = raw.ev * n;
    return {
      ...raw, total: n, excludedCount, winCount: raw.wins, lossCount: raw.losses,
      winRate: raw.wr, returnBasis: enriched[0].returnBasis, topN, topSum,
      topShareNetPct: sumNet > 0 ? Number((topSum * 100 / sumNet).toFixed(1)) : null,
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
    const cost = canSeeCost() && sm.close > 0;
    const masked = Boolean(state.hidePrivateMoney);
    const maskAmt = (txt) => (masked ? "••••" : txt);
    const acct = v32.pos.status === "held" ? heldLabel(v32.pos.cap) : "未融资";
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
      ${!sm.close ? '<div class="owner-return">SMH 收盘待核验</div>' : cost ? `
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

  const LOCAL_WRITE_NOTE = "仅记录在当前手机加密副本中，不会改动 Mac 主机。";
  const TRIAL_NOTE = "仅在当前页面试算，不会改动 Mac 主机。";

  function vaultTime(value) {
    const ms = Date.parse(value);
    if (!Number.isFinite(ms)) return "—";
    return new Date(ms + 8 * 3600000).toISOString().slice(0, 23).replace("T", " ");
  }

  function cloudDescription(meta, precise = false) {
    const stamp = value => precise ? vaultTime(value) : fmtTime(value);
    const backup = meta.staticUpdatedAt ? `仅见 ${stamp(meta.staticUpdatedAt)} 静态包` : "无可用静态包";
    if (!meta.cloudReachable) return `云端未核实 · ${backup}`;
    if (meta.cloudExists === false) return `云端尚未推送主机密文 · ${backup}`;
    if (!meta.cloudUpdatedAt) return "云端密文校验失败";
    return `云端盲密文 #${meta.cloudRevision} · ${stamp(meta.cloudUpdatedAt)}`;
  }

  function vaultSource(meta) {
    if (meta.dirtyDeviceSync) return "本机未推送修改";
    if (meta.source === "remote") return "静态密文";
    if (meta.source === "cloud") {
      return meta.sourceRevision === meta.cloudRevision && meta.cloudReachable && meta.cloudExists
        ? "云端当前版本" : `已载入云端 #${meta.sourceRevision}`;
    }
    return "本机加密副本";
  }

  function vaultSummary(meta) {
    return `主账本 ${meta.qqqmMainFillCount ?? 0} 笔成交 · 最新 ${meta.qqqmLatestFillDate || "无"} · 融资持仓 ${meta.v32HeldSymbols?.join("、") || "无"}`;
  }

  function renderVaultSyncBanner(meta) {
    if (!meta?.unlocked) return "";
    const matched = !meta.dirtyDeviceSync && meta.source === "cloud" && meta.cloudReachable &&
      meta.cloudExists && meta.cloudRevision === meta.sourceRevision;
    return `<section class="sync-alert-bar${matched ? " is-current" : ""}" role="status">
      <div class="sync-alert-copy">
        <strong>${esc(cloudDescription(meta))}</strong>
        <small>${esc(vaultSource(meta))} · ${esc(fmtTime(meta.updatedAt))}${meta.hasConflict ? " · 与主机不同" : ""}</small>
        <small>${esc(vaultSummary(meta))}</small>
      </div>
      <div class="sync-alert-ops">
        <button type="button" class="mini-action-btn" id="btn-banner-reset-remote">拉取主机最新</button>
        ${meta.dirtyDeviceSync && meta.isAdmin && !meta.isMultiAccount && window.wealthCloudSync?.isConfigured() ? `<button type="button" class="mini-action-btn is-brand" id="btn-banner-push-cloud">推上云端</button>` : ""}
      </div>
    </section>`;
  }

  function renderMidweekAlertStrip(v, ctx) {
    const alerts = [];
    const wDate = v.weekly?.date;
    const c = v.close;
    const alert = v.plan?.daily_close_alert;
    if (!v.issue && alert?.active && alert.date > wDate && alert.date <= c?.date) {
      alerts.push(`QQQ ${shortDay(alert.date)} 日收转关 · ${alert.reason}`);
    } else if (!v.issue && c?.date && wDate && c.date > wDate) {
      if (Number.isFinite(c.volatility) && c.volatility >= 30 && v.weekly?.vol_ok !== false) {
        alerts.push(`QQQ ${shortDay(c.date)} 日收 20 日波动已达 ${fmtVolSafe(c.volatility, 30, 1)}（触及 30% 红线）`);
      } else if (Number.isFinite(c.deviation) && c.deviation < -2 && !c.repair && v.plan?.keep) {
        alerts.push(`QQQ ${shortDay(c.date)} 日收距 200 日线 ${fmtPct(c.deviation)}（已落至 −2% 持有线下方且未满足修复）`);
      } else if (Number.isFinite(c.deviation) && c.deviation < -2 && c.repair && v.plan?.keep) {
        alerts.push(`QQQ ${shortDay(c.date)} 日收距 200 日线 ${fmtPct(c.deviation)}（当前靠 MA20 修复托底，请留意周检收盘）`);
      }
    }
    if (!ctx.isPaused && ctx.lock?.midweek_pending_switch) {
      const review = nextReviewDate(ctx.lock);
      const dir = ctx.lock.daily_preview_code === "R" ? "盘后触防守预警" : "盘后达顺风预览";
      alerts.push(`纳指建仓周中${dir}（周中不闪切，待 ${review ? shortDay(review) : "下次周检"} 收盘确认）`);
    }
    if (!alerts.length) return "";
    return `<section class="midweek-strip" role="status">
      <div class="midweek-strip-head"><strong>周中观测提醒</strong><small>收盘锁定 · 周中不闪切</small></div>
      <p>${esc(alerts.join("；"))}。</p>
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
    if (ctx.isPaused) return { title: "暂停排期", note: ctx.issue || "行情或信用数据待核", label: fund };
    if (ctx.isRmb && !ctx.pickedCn?.tradable) return { title: "先核对报价", note: `${fund} 暂无可交易报价`, label: mode };
    if (!next) return {
      title: ctx.overSpent > .005 ? "已超出预算" : ctx.remCash < .05 ? "预算已用完" : "暂无可排期份额",
      note: "查看账本与计划参数", label: fund,
    };
    if (isPreview(ctx)) {
      const full = ctx.remCount === ctx.targetTranches;
      const matches = ctx.remSchedule.every((row) =>
        Math.round(row.pctOfTotal) === (ctx.isDefense ? 10 : 25));
      const portion = !matches ? (ctx.isRmb ? "按整手分配" : "按份额分配")
        : ctx.isDefense ? "每笔约 10%" : "每笔约 25%";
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
    const status = next.isDue ? `原定 ${date}` : next.isPanicAccel ? "恐慌双倍" : next.isSwitchTriggered ? "切灯触发" : `还剩 ${ctx.remCount} 笔`;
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
    if (sm.issue) return "暂停执行";
    const stateLabel = {
      orange: "暂不加仓", red: "复核超配部分", warn: "信用红灯 · 暂停回补", stale: "等待信用数据",
      blue: "仅低配时回补", green: "维持仓位",
    };
    return stateLabel[sm.sig.state] || "等数据更新";
  }

  function financeCaption(v) {
    if (v.issue) return v.issue;
    const w = v.weekly;
    if (!w || !v.plan) return "周检数据待更新";
    if (w.vol_ok === false) return `20 日波动率 ${fmtVolSafe(w.volatility, 30, 1)}，${w.volatility > 30 ? "高于" : "达到"} 30% 上限`;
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
      values = row("上周 → 本周波动率", `${fmtVolSafe(previous?.volatility, 30)} → ${fmtVolSafe(w?.volatility, 30)}`)
        + row("波动率要求", "低于 30%")
        + (v.pos.status === "held" && v.plan?.keep
          ? row("现有融资记录", v.capText)
          : row("本周新开上限", v.capText))
        + row("距 200 日均线", fmtPct(w?.deviation)) + row("信用环境", creditLabel(v.macro))
        + row("最新日收波动率", fmtVolSafe(v.close?.volatility, 30))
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
    ${Math.abs(last - limit) > 18 ? `<b class="${hot ? "danger" : ""}" style="top:${last * 1.25}%">${fmtVolSafe(values.at(-1), 30, 1)}</b>` : ""}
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
        ${ctx.panicActive ? row("恐慌加速", `已激活 · 满 ${ctx.panicCooldownTd} 日双倍吃笔`) : ""}
      </div>${ctx.switchNote ? `<p class="note">${esc(ctx.switchNote)}</p>` : ""}${ctx.panicNote ? `<p class="note">${esc(ctx.panicNote)}</p>` : ""}`);
  }

  function renderTodayTab() {
    const v = computeV32Decision(state.v32Symbol);
    const sm = computeSemiSummary(), ctx = todayPlan();
    const plan = planSummary(ctx);
    const smReason = sm.issue || (sm.sig.state === "orange" ? `20 日波动率 ${fmtVolSafe(sm.m.vol20, 45, 1)} · 上限 45%`
      : sm.sig.state === "red" ? "股价已高出 200 日线至少 40%" : sm.sig.state === "stale" ? "信用数据待核"
      : Number.isFinite(sm.m.dev200) ? `距 200 日线 ${fmtPct(sm.m.dev200)}` : "等待行情");
    const meta = getVaultMeta();
    return `<div class="stack today-view">
      <div class="day-focus">
        <section class="card week-card">
          <button type="button" class="week-title split" data-detail="v32">
            <span>纳指融资 · ${esc(v.symbol)}</span><span>${shortDay(v.weekly?.date)} 周检 ${icon("arrow", 15)}</span>
          </button>
          <button type="button" id="brief-info" class="focus-plot">
            <strong>${esc(v.actionTitle)}</strong><span>${esc(financeCaption(v))}</span>
            ${v.weekly?.vol_ok === true && v.plan ? `<small>20 日波动率 ${fmtVolSafe(v.weekly.volatility, 30, 1)} · 上限 30%</small>` : ""}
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
      ${renderOwnerCard(sm, v, meta)}
      ${renderVaultSyncBanner(meta)}
      ${renderMidweekAlertStrip(v, ctx)}
      <section class="card live-tape live-tape-compact" id="today-live" hidden>
        <div class="split"><h2 id="today-live-title">实时参考</h2><small>北京时间 · 不参与收盘信号</small></div>
        <div class="live-prices num" id="today-live-prices"></div>
      </section>
      <div class="menu-list day-notes">
        ${reviewRow(ctx)}
        ${menuRow("book", "决策日志", 'data-detail="journal"')}
      </div>
      ${window.wealthMobileLei?.renderMacroPanelCard(leiView()) || ""}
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
    confirmInSheet(
      "复制账本参数？",
      `将基于「${book.name}」新建一本空白参数副本（不含成交记录）。${ledgerStorageLabel()}`,
      "确认复制",
      async () => {
        const latest = ensureQqqmStore();
        const srcBook = latest.store.books[book.id] || latest.book;
        const id = makeBookId();
        latest.store.books[id] = { ...srcBook, id, name: `${srcBook.name.slice(0, 18)} 副本`, fills: [], planStartDate: null, updatedAt: Date.now() };
        latest.store.bookOrder.push(id);
        latest.store.activeBookId = id;
        if (!await saveQqqmStore(latest.store)) return;
        renderApp();
        showToast("已复制账本参数");
      }
    );
  }

  function renderLedger(ctx, member, sync) {
    const { book, isRmb, progressPct, fills } = ctx;
    const ref = ctx.isPaused ? "价格待核" : isRmb ? `${esc(ctx.pickedCn?.code || book.etfCode)} · ¥${fmt3(ctx.refPrice)}` : `QQQM · $${fmt2(ctx.refPrice)}`;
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
    const empty = ctx.isPaused ? `${esc(ctx.issue)}，已暂停排期并保留成交记录。` : ctx.overSpent > .005 ? "已超出预算，暂停排期。"
      : ctx.budget <= 0 ? "请设置建仓预算。" : ctx.remCash < .05 ? "本轮预算已全部买入。"
      : !ctx.refPrice ? "参考价待核验，暂不排期。" : `剩余现金不足${isRmb ? "一手（100 股）" : "最小买入量"}。`;
    return `<section class="card schedule-card">
      <div class="card-head"><h2>${isPreview(ctx) ? "试算排期" : "剩余排期"} <small>${remSchedule.length} 笔</small></h2>
        <small>${isRmb ? "100 股整手 · " : ""}每 ${ctx.stepDays} 个交易日</small></div>
      ${ctx.switchNote && remSchedule.length ? `<p class="switch-note">${esc(ctx.switchNote)}</p>` : ""}
      ${ctx.panicNote && remSchedule.length ? `<p class="switch-note">${esc(ctx.panicNote)}</p>` : ""}
      ${remSchedule.length ? `<ol class="timeline">
        ${remSchedule.map((tr, i) => {
          const label = isPreview(ctx) ? (i ? "" : "预计首笔") : tr.isDue ? "待核对" : tr.isPanicAccel ? "恐慌双倍" : tr.isSwitchTriggered ? "切灯触发" : tr.isTodayDue ? "今天" : "";
          const cls = isPreview(ctx) ? "future" : tr.isDue ? "due" : tr.isPanicAccel || tr.isSwitchTriggered || tr.isTodayDue ? "current" : "future";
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
          <small>${esc(f.date)} · 实付 ${fmtMoney(fillAmount(f), isRmb, 2)}</small>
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
    const items = ctx.cnItems;
    const max = Math.max(1, ...items.map((it) => Math.abs(it.est_prem_pct || 0)));
    return `<section class="card etf-rank" id="etf-rank">
      <div class="card-head"><h2>纳指 ETF 溢价榜 ${tipBtn("cn_premium")}</h2><small>${esc(cn.quote_date || "报价待核")}</small></div>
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
    const cn = cnBoard(state.snapshot);
    const items = cn.items;
    openSheet("场内 ETF 比价明细", `报价 ${cn.quote_date || "待核"} · USD/CNY ${cn.usdcny?.toFixed(4) || "—"} ${cn.usdcny_date || ""}`, items.map((it) => {
      const turnover = !Number.isFinite(it.turnover_wan) ? "—" : it.turnover_wan >= 10000 ? `${(it.turnover_wan / 10000).toFixed(2)} 亿` : `${fmt0(it.turnover_wan)} 万`;
      return `<div class="meta-box">
        <h3>${esc(it.name)} · ${esc(it.code)}</h3>
        <div class="meta-row"><span>报价日期（北京）</span><b>${esc(it.quote_date || "待核")}${it.tradable ? "" : " · 暂停"}</b></div>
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
    const stale = ctx.isPaused || !["green", "red"].includes(f.macro_state);
    const guards = [
      ["年线位置", [["距年线", ctx.core.dev200_pct, -2, -14, 14, "%", 2, true]], false, `MA200 $${fmt2(ctx.core.ma200)}`],
      ["双灯变化", [["BAA", f.baa_chg20_pp, .25, -.20, .36, "pp", 2], ["NFCI", f.nfci_chg, .12, -.10, .18, "", 3]], !!f.macro_red],
      ["绝对信用", [["BAA", f.baa10y_pct, 3, 0, 4, "%", 2], ["NFCI", f.nfci, .25, -1, .6, "", 3]]],
      ["极端估值", [["前瞻", f.fwd_pe, 32, 0, 43, "×", 1], ["相对", f.pe_prem_vs_spx, 1.65, 0, 2.2, "×", 2]]],
    ].map(([name, rows, forced, note], i) => {
      const bad = forced || rows.some(([, val, limit, , , , , reverse]) => Number.isFinite(val) && (reverse ? val <= limit : val >= limit));
      const pending = stale || (!bad && rows.some(([, x]) => !Number.isFinite(x)));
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
      ${window.wealthMobileLei?.renderTerrainCard(leiView()) || ""}
    </div>`;
  }

  function openDetail(sub) {
    state.returnY = window.scrollY;
    state.detail = sub;
    renderApp();
    window.scrollTo(0, 0);
  }

  const oddsDays = n => Number.isFinite(n) ? `${Math.round(n)} 天` : "—";
  const oddsAnnual = n => Number.isFinite(n) ? fmtPct(n) + "/年" : "—";
  const oddsPp = n => signed(n, 2, " pp/年");

  function roundTimeRows(t) {
    if (!Number.isFinite(t.annNetCagrAlpha)) return "";
    const side = (label, days, share, rate) => `<div class="meta-row">
      <span>${label}均 ${oddsDays(days)} · 占 ${fmtPct(share, false, 1)} 时间</span><b>${oddsAnnual(rate)}</b>
    </div>`;
    return `<div class="meta-row"><span>平均持仓</span><b>${t.avgDays} 天</b></div>
      ${side("赢", t.winAvgDays, t.winTimePct, t.annWinRate)}
      ${side("亏", t.lossAvgDays, t.lossTimePct, t.annLossRate)}
      <div class="meta-row"><span>持仓期对数年化</span><b>${oddsAnnual(t.annNetLogAlpha)}</b></div>
      <div class="meta-row"><span>仅开融资持仓期折算年化 ${tipBtn("time_weighted_odds")}</span><b>${oddsAnnual(t.annNetCagrAlpha)}</b></div>`;
  }

  function switchEfficiencyTable(margin) {
    const stats = computeV32Stats(margin);
    const sw = stats.switchRef;
    const live = stats.dataSource === "snapshot";
    const pair = (cagr, vol) => `${fmtPct(cagr)}<small>波动 ${fmtPct(vol, false, 1)}</small>`;
    const row = (label, on, off) => `<tr><th scope="row">${label}</th><td>${on}</td><td>${off}</td></tr>`;
    return `<section class="odds-switch" data-source="${live ? "series" : "baseline"}">
      <p class="credit-stop">${esc(describeStop(sw.alwaysStopped))}</p>
      <h3>开融资与关融资 · 年化效率对照</h3>
      <table aria-label="开关年化效率" class="compact-table num">
        <thead><tr><th scope="col">${live ? "日频实算" : "历史标定"}</th><th scope="col">开融资 ON</th><th scope="col">关融资 OFF</th></tr></thead>
        <tbody>
          ${row("交易日占比", fmtPct(sw.onTimePct, false, 1), fmtPct(sw.offTimePct, false, 1))}
          ${row("平均段长", sw.onAvgSegDays == null ? "—" : sw.onAvgSegDays + " 天", sw.offAvgSegDays == null ? "—" : sw.offAvgSegDays + " 天")}
          ${row("QQQ 年化", pair(sw.onBaseCagr, sw.onBaseVol), pair(sw.offBaseCagr, sw.offBaseVol))}
          ${row("对照年化", "<small>V3.2</small>" + pair(sw.onStratCagr, sw.onStratVol),
            "<small>每日重置 1.65 倍</small>" + pair(sw.offStay65Cagr, sw.offStay65Vol))}
          ${row("年化差值", `增厚<b>${oddsPp(sw.onAddCagrPp)}</b>`, `简化恒定杠杆理论差（不含追保强平）<b>${oddsPp(sw.offTheoryDiffPp)}</b>`)}
        </tbody>
      </table>
      <small>开仓和结清当天都算在 ON 里。关融资（OFF）栏是按“每天强行维持 65% 借款、不考虑强平”做的理论估算（换不同假设差距约 2.4 至 9.0 个百分点），不是每年稳稳能省下的钱；真实世界里一直融资早在 2001 年就已强平出局。年息按 ${fmtPct(live && Number.isFinite(margin.annual_rate) ? margin.annual_rate * 100 : 2.8, false)} 计算。</small>
    </section>`;
  }

  function renderExpectation({ id, name, regime, action, viz: v }) {
    const margin = id === "v32";
    const roundMode = margin && v.horizonMode === "round";
    const rounds = roundMode && v.isFullBase && v.dataSource === "snapshot"
      ? computeRoundPayoff(state.snapshot?.readings?.QQQ?.margin?.extended_replay?.rounds) : null;
    const {p20, p50, p80, wr, omega} = v;
    const ret = (n, digits = 1) => fmtPct(n, true, digits);
    const sample = margin ? v.sampleLabel : `样本 ${v.nRaw} ${v.nRawUnit}`;
    const legend = rounds ? [`未跑赢 ${rounds.total - rounds.winCount} 轮`, `跑赢 ${rounds.winCount} 轮`]
      : margin ? ["跑输底仓", "跑赢底仓"] : ["亏损", "盈利"];
    const metric = (key, title, value) =>
      `<button type="button" class="ev-metric" data-tip-key="${key}">
        <span>${title} ${icon("info", 13)}</span><strong>${value}</strong>
      </button>`;
    const status = margin && v.blocked
      ? `<div class="ev-focus split"><span>本周融资 <strong class="hero-value danger">0% 禁开</strong></span>
          <small>${esc(regime)} · 已有仓位按周检处理</small></div>`
      : `<p class="ev-advice">${esc(action)}</p>`;
    return `<section class="card ev-card" data-card="${id}">
      <div class="ev-intro">
        <div class="split ev-title"><h2>${name}</h2>
          ${margin ? `<button type="button" class="text-btn" id="btn-toggle-opt-a" aria-pressed="${state.oddsOptionA}">${state.oddsOptionA ? "回到本周" : "试算高位融资"} ${icon("arrow", 14)}</button>`
            : `<small>${esc(regime)}</small>`}
        </div>
        ${margin && state.oddsOptionA ? '<p class="scenario-note">模拟高位融资 · 年线 +14% · 波动率 22.4%</p>' : ""}
        ${status}
        ${margin ? `<div class="ev-cautions">${v.risks.map(s => `<small>${esc(s)}</small>`).join("")}</div>
          ${segmented("V3.2 统计窗口", "v32-horizon", v.horizonMode, [["round", "新开单轮历史"], ["1y", "持仓运行 1 年"]], "compact")}` : ""}
        <div class="ev-caption split">
          <span>${margin ? esc(sample) : "一年收益" + (v.isFullBase ? " · 全期参考" : "估算")}</span>
          ${margin ? tipBtn("time_weighted_odds") : `<small>${esc(sample)}${v.neff < 5 ? " · 小样本" : ""}</small>`}
        </div>
        <div class="ev-key-numbers num">
          ${metric("bayes_ev", margin ? v.evLabel : "平均收益", ret(v.evVal, margin ? 2 : 1))}
          ${metric("omega_ratio", "赔率 Ω", omega?.toFixed(2) ?? "—")}
          ${metric("win_rate", "胜率", fmtPct(wr, false, 1))}
        </div>
        ${margin ? `<small class="ev-source">${esc(v.sourceLabel)} · 相对底仓超额</small>` : ""}
      </div>
      <div class="return-density" data-source="${rounds ? "rounds" : "quantiles"}">
        <div class="split dist-key"><span>${legend[0]}</span><small>${margin ? roundMode ? "对数超额 (%)" : "1 年相对超额 (%)" : "分布示意"}</small><span>${legend[1]}</span></div>
        ${window.wealthMobileCharts?.returnDistribution?.(id, {p20, p50, p80, horizon: v.horizonMode}, rounds)
          || '<p class="note">曲线暂不可用，可在统计详情查看收益区间。</p>'}
        ${margin ? `<div class="ev-percentiles">
          <span>偏低分位 P20（仍有 20% 更差）<b>${ret(p20)}</b></span>
          <span>最差 10% 均值 CVaR10 <b>${ret(v.cvar10)}</b></span>
          <span>中位 P50 <b>${ret(p50)}</b>　偏高 P80 <b>${ret(p80)}</b></span>
        </div>` : ""}
      </div>
      ${margin ? `<aside class="ev-principal">${esc(v.riskText)}</aside>
        <small class="ev-sample">${esc(v.horizonNote)}${esc(v.sampleNote)}</small>` : ""}
      <details class="ev-detail">
        <summary>${margin ? "查看统计方法与回测" : `中位数 ${ret(p50)}`} <span>统计详情 ${icon("down", 15)}</span></summary>
        <div class="ev-explain">
          <p>${rounds ? "按每轮相对纯底仓的对数超额绘图，曲线越高，轮次越集中。"
            : "曲线用偏低、中位、偏高三个分位值画出大致形状，面积不代表实际概率。"}</p>
          ${!v.isFullBase ? `<div class="meta-row"><span>同类行情权重 ${tipBtn("bayes_ev")}</span><b>${fmtPct(100 * v.shrinkWeight, false, 1)}</b></div>` : ""}
          ${margin ? `
            <p>${roundMode ? "每一笔从借钱开仓到还钱离场算 1 轮。" : "每 5 个交易日取一个起点，往后看 252 个交易日。全程没借钱算平局，计入样本总数。"}${tipBtn("neff_conf")}</p>
            ${roundMode && Number.isFinite(v.timeMeta.avgDays) ? `<div class="meta-row"><span>同组平均持仓</span><b>${oddsDays(v.timeMeta.avgDays)}</b></div>` : ""}
            <button type="button" class="text-btn" data-jump-tab="research" data-jump-sub="history" data-anchor="odds-rounds">查看逐轮回测与开关对照 ${icon("arrow", 14)}</button>` : `
            <div class="meta-row"><span>偏低分位 P20（仍有 20% 更差）</span><b>${ret(p20)}</b></div>
            <div class="meta-row"><span>偏高分位 P80</span><b>${ret(p80)}</b></div>
            <div class="meta-row"><span>有效样本 ${tipBtn("neff_conf")}</span><b>${v.neff} ${esc(v.neffUnit)}</b></div>
            <div class="meta-row"><span>同类均值 → 调整后</span><b>${ret(v.rawEv)} → ${ret(v.evVal)}</b></div>
            <div class="meta-row"><span>全期均值</span><b>${ret(v.priorEv)}</b></div>
            ${Number.isFinite(v.oddsScore) ? `<div class="meta-row"><span>建仓评分</span><b>${v.oddsScore.toFixed(1)} / 100</b></div>` : ""}`}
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
    const vol = n => fmtVolSafe(n, 30, 1);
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
        <small class="model-note">${esc(opt.opinion)}</small>
        <details class="ev-detail">
          <summary>两者相差 ${Number.isFinite(opt.volSpread) ? Math.abs(opt.volSpread).toFixed(1) + " 个百分点" : "—"} <span>期权指标 ${icon("down", 15)}</span></summary>
          <div class="ev-explain">
            <div class="meta-row"><span>VIX / 三个月 VIX</span><b>${fmt2(opt.vix)} / ${fmt2(opt.vix3m)}</b></div>
            <div class="meta-row"><span>短期与中期比值</span><b>${esc(evCore?.formatTerm(opt.ratio) || "待核验")}</b></div>
            <div class="meta-row"><span>波动率指数 VVIX</span><b>${fmt2(opt.vvix)}</b></div>
            <div class="meta-row"><span>波动率溢价</span><b>${signed(opt.volSpread, 1, " 个百分点")}</b></div>
          </div>
        </details>` : '<p class="note">暂无期权波动率数据。</p>'}
      </section>`;
  }

  function oddsSnapshot() {
    let evalSnap = state.snapshot;
    if (state.oddsOptionA) {
      evalSnap = {
        ...state.snapshot,
        readings: {
          ...(state.snapshot?.readings || {}),
          QQQ: {
            ...(state.snapshot?.readings?.QQQ || {}),
            history: [{ date: "预演示例", volatility: 22.4, deviation: 14.0, drawdown: -1.8 }],
            weekly: [{ date: "预演示例", state: "可开", volatility: 22.4, deviation: 14.0, drawdown: -1.8, repair: false }],
          },
        },
      };
    }

    return evalSnap;
  }

  function renderResearchOdds() {
    const evalSnap = oddsSnapshot();
    const cards = buildDynamicEvCards(evalSnap);
    const lens = buildForwardMarketLens(evalSnap);
    const kelly = buildKellyModel(evalSnap, lens, state.oddsKellyScenario);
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
          <h2 class="chart-card-title">凯利压力参考 ${tipBtn("ergodicity_drag")}</h2>
          <button type="button" class="landscape-btn" id="btn-fs-kelly">${icon("expand", 18)} 全屏</button>
        </div>
        ${segmented("波动情景", "kelly-sc", state.oddsKellyScenario, [
          ["live", `${state.oddsOptionA ? "预演" : kelly.hasLiveVol ? "实测" : "假设"} ${kelly.liveVolPct}%`], ["option", `${lens.options ? "期权" : "假设"} ${kelly.optVolPct}%`], ["calm", `低波 ${kelly.calmVolPct}%`],
        ], "compact")}
        <div class="split kelly-status">
          <b class="${kelly.tone}">${esc(kelly.statusBadge)}</b>
          <span>半凯利压力参考 ${kelly.safeCapPct}% ${tipBtn("fractional_kelly")}</span>
        </div>
        <p class="kelly-verdict">${esc(kelly.cioVerdict)}</p>
        <div class="chart-hud" id="kelly-hud"></div>
        <div class="chart-stage" id="kelly-stage" style="height:210px;"></div>
        <p class="kelly-flip">${esc(kelly.flipNote)}</p>
        <details class="ev-detail">
          <summary>对比 ${kelly.displayTiers.length} 种融资比例 <span>查看测算 ${icon("down", 15)}</span></summary>
          <div class="ev-explain">
            <table class="compact-table kelly-table">
              <thead><tr><th>融资比例</th><th>波动损耗</th><th>对数增长率 g(L)</th><th>普通年复利</th><th>较底仓</th></tr></thead>
              <tbody>
                ${kelly.displayTiers.map(t => `
                  <tr>
                    <td><strong>${esc(t.name)}</strong></td>
                    <td>−${t.drag.toFixed(2)}%</td>
                    <td>${fmtPct(t.g)}</td>
                    <td>${fmtPct(t.cagrEq)}</td>
                    <td>${t.marginPct === 0 ? "基准" : `${esc(t.deltaText)} pp`}</td>
                  </tr>`).join("")}
              </tbody>
            </table>
            <small>上表假设未来风浪一直停在当前水平：波动越大，“波动损耗”吃掉的收益越多；“较底仓”为正代表模型里比纯现货多赚，为负代表反而少赚（单位：百分点/年，普通年复利由对数增长率 g 换算而来）。模型半凯利参考封顶显示 75%。</small>
          </div>
        </details>
        <small class="model-note">${esc(kelly.disclaimer)}</small>
      </section>

      ${renderValuation(lens)}
    `;
  }

  function backtestStopLabel(stop) {
    if (!stop) return "未触发模拟强平";
    const label = {
      open_liquidation: "开盘模拟强平",
      intraday_liquidation: "盘中模拟强平",
      margin_call_liquidation: "追保未达标，模拟强平",
      maturity_not_renewed: "到期未展期，模拟终止",
      repayment_shortfall: "还款不足，模拟终止",
    }[stop.reason] || "模拟终止";
    return stop.date ? `${label} · ${stop.date}` : label;
  }

  function renderResearchHistory() {
    const margin = state.snapshot?.readings?.QQQ?.margin;
    const ext = margin?.extended_replay;
    const sum = ext?.summary || {};
    const v2 = sum.v2 || {};
    const base = sum.base || {};
    const horizons = state.snapshot?.readings?.QQQ?.margin?.horizons || {};
    const extRounds = ext?.rounds || [];
    const payoff = computeRoundPayoff(extRounds);
    const stats = computeV32Stats(margin);
    const sw = stats.switchRef;
    const isLog = payoff?.returnBasis === "log_rel";
    const payoffPct = value => signed(value, 2, isLog ? "%" : " pp");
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
        <p class="note">历史连续切片曲线沿用区间开始前的持仓，按约 252 个交易日折算一年。下方近 3 年、近 10 年为独立起算指标，各自从期初纯底仓开始。</p>
        <div class="metric-grid-2 bt-summary">
          <div class="metric-tile">
            <div class="metric-tile-top"><span>全期年化 · 两融 V3.2</span></div>
            <strong class="num" style="color:var(--ok)">${v2.cagr ? v2.cagr.toFixed(2) + "%" : "—"}</strong>
            <small class="num">纯底仓 ${fmtPct(base.cagr, false)}</small>
          </div>
          <div class="metric-tile">
            <div class="metric-tile-top"><span>最低盘中担保</span></div>
            <strong class="num">${v2.min_collateral ? v2.min_collateral.toFixed(1) + "%" : "—"}</strong>
            <small class="num">触发追保次数 ${v2.margin_calls ?? "—"} · 共 ${v2.opens ?? "—"} 轮融资</small>
            <small>${esc(backtestStopLabel(v2.stopped))}</small>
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
            <h2 class="chart-card-title inline-title">${payoff.total} 轮${isLog ? "对数复利超额" : "原算术差"}${tipBtn("babe_ruth")}</h2>
            <button type="button" class="landscape-btn" id="btn-fs-wf">${icon("expand", 18)} 全屏</button>
          </div>
          <small class="ev-source">${esc(basisText(stats))} · 相对纯底仓</small>
          ${payoff.excludedCount ? `<small>另 ${payoff.excludedCount} 轮收益数据不完整，未计入。</small>` : ""}
          <div class="ev-metrics-row payoff-kpis">
            ${stat("胜率", fmtPct(payoff.winRate, false, 1))}
            ${stat("实测赔率 Ω", payoff.omega != null ? payoff.omega.toFixed(2) + " 倍" : "—")}
            ${stat("单轮平均超额", payoffPct(payoff.ev))}
          </div>
          <div class="payoff-annual">
            ${stat("全期日历相对年化", oddsAnnual(sw.fullCalendarRelCagrPct))}
            ${stat("仅开融资持仓期折算年化", oddsAnnual(payoff.annNetCagrAlpha))}
          </div>
          <small class="payoff-period">全期含 ${(100 - sw.leveredCalendarTimePct).toFixed(1)}% 未融资时间。${sw.calendarYears} 个完整自然年中有 ${sw.yearsBehind} 年跑输底仓。持仓期只按已结清轮次借钱的天数折算。</small>
          <p class="credit-stop">${esc(describeStop(sw.alwaysStopped))}</p>
          <div class="chart-hud" id="wf-hud"></div>
          <div class="chart-stage" id="wf-stage" style="height:196px;"></div>
          ${payoff.topShareNetPct != null ? `<p class="payoff-story">表现最好的 ${payoff.topN} 轮贡献了 <b>${payoff.topShareNetPct}%</b> 的净超额。</p>` : ""}
          <details class="ev-detail">
            <summary>持仓时间与开关效率 <span>统计详情 ${icon("down", 15)}</span></summary>
            <div class="ev-explain">
              <p>每根柱子是一轮融资相对纯底仓的${isLog ? "对数复利超额，可跨轮相加" : "收益算术差，单位为百分点"}。按从低到高排列，虚线为单轮均值 ${payoffPct(payoff.ev)}。</p>
              ${roundTimeRows(payoff)}
              <div class="meta-row"><span>跑赢 ${payoff.winCount} 轮 · 平均超额</span><b>${payoff.winCount ? payoffPct(payoff.avgWin) : "—"}</b></div>
              <div class="meta-row"><span>未跑赢 ${payoff.lossCount} 轮 · 平均超额</span><b>${payoff.lossCount ? payoffPct(payoff.avgLoss) : "—"}</b></div>
              <div class="meta-row"><span>最差 10% · 平均超额</span><b>${payoffPct(payoff.cvar10)}</b></div>
              <h3>按开仓条件</h3>
              <table class="compact-table odds-groups">
                <thead><tr><th>开仓条件</th><th>轮数</th><th>实测期望</th><th>实测赔率 Ω</th></tr></thead>
                <tbody>${["repair_green", "repair_red", "trend_green", "trend_red", "option_a"].map(key => {
                  const b = stats.rounds[key];
                  return b ? `<tr><td>${entryLabels[key]}</td><td>${b.nRaw}</td><td>${fmtPct(b.ev)}</td><td>${b.omega?.toFixed(2) ?? "—"}</td></tr>` : "";
                }).join("")}</tbody>
              </table>
              <small>按主开关真实开仓记录分组。选项 A 只是趋势开仓里“高出年线 ≥ +12% 且离近两年高点跌幅不到 3%”的高位子集，不重复计数；关于高位改开半档的历史检验目前尚无定论，仅作防追高参考。</small>
              ${switchEfficiencyTable(margin)}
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
      <small class="version-label">Easy赚 ${APP_VERSION_DISPLAY}</small>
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
      const evalSnap = oddsSnapshot();
      const lens = buildForwardMarketLens(evalSnap);
      const kelly = buildKellyModel(evalSnap, lens, state.oddsKellyScenario);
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
    const cnItems = cnBoard(state.snapshot).items.slice(0, 6);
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

        <section class="card live-tape" id="market-live" hidden>
          <div class="split"><h2>盘中参考</h2><small>北京时间 · 不参与收盘信号</small></div>
          <div class="live-prices num" id="live-prices"></div>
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
                    ${!it.tradable ? '<span class="pill warn">待核</span>' : Number.isFinite(it.est_prem_pct) ? `<span class="pill ${hot ? "danger" : warm ? "warn" : "ok"}" style="padding:2px 6px;font-size:10px;">溢 ${it.est_prem_pct.toFixed(1)}%</span>` : ""}
                  </div>
                  <div class="etf-tile-px num">¥${fmt3(it.price)} <small>${esc(it.quote_date || "待核")}</small></div>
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

  function renderHoldGuardCard(v32) {
    const close = v32.close;
    const weekly = v32.weekly;
    const vol = Number.isFinite(close?.volatility) ? close.volatility : weekly?.volatility;
    const dev = Number.isFinite(close?.deviation) ? close.deviation : weekly?.deviation;
    const price = Number(close?.price);
    const ma200 = Number(close?.ma200);
    const ma20 = Number(close?.ma20);
    const holdFloor = Number.isFinite(ma200) && ma200 > 0 ? ma200 * 0.98 : null;
    const volRoom = Number.isFinite(vol) ? 30 - vol : null;
    const volTone = !Number.isFinite(vol) ? "plain" : vol >= 30 ? "danger" : vol >= 25 ? "warn" : "ok";
    const repairOn = Boolean(close?.repair);
    const trendSafe = close?.trend_keep ?? ((Number.isFinite(dev) && dev >= -2) || repairOn);
    const trendTone = !Number.isFinite(dev) ? "plain" : !trendSafe ? "danger" : dev < -2 && repairOn ? "warn" : "ok";
    const holdGapPct = Number.isFinite(price) && holdFloor ? ((price / holdFloor) - 1) * 100 : null;
    const macroTone = v32.macro?.state === "green" ? "ok" : v32.macro?.state === "red" ? "danger" : "warn";
    return `<section class="card card-compact hold-guard-card">
      <div class="card-head">
        <h2>${v32.pos.status === "held" ? "持仓守护仪" : "周中三防线观测"} <small>${shortDay(close?.date)}</small></h2>
        <span class="pill ${volTone === "danger" || trendTone === "danger" ? "danger" : volTone === "warn" || trendTone === "warn" ? "warn" : "ok"}">${v32.pos.status === "held" ? heldLabel(v32.pos.cap) : "未开融资"}</span>
      </div>
      <div class="guard-tri">
        <div class="guard-cell">
          <small>20 日波动防线</small>
          <strong class="num ${volTone}">${fmtVolSafe(vol, 30)}</strong>
          <small class="num">${Number.isFinite(volRoom) ? (volRoom === 0 ? "已触线" : `${volRoom > 0 ? "距红线余" : "超红线 "}${Math.abs(volRoom) < .05 ? "不足 0.05" : Math.abs(volRoom).toFixed(1)}pp`) : "上限 30%"}</small>
        </div>
        <div class="guard-cell">
          <small>持有趋势防线</small>
          <strong class="num ${trendTone}">${fmtPct(dev, true, 2)}</strong>
          <small class="num">${repairOn ? `MA20 修复托底 ($${fmt2(ma20)})` : holdGapPct != null ? `距−2%线 ${fmtPct(holdGapPct, true, 1)}` : "200日线 ±2%"}</small>
        </div>
        <div class="guard-cell">
          <small>双灯信用环境</small>
          <strong class="${macroTone}">${creditLabel(v32.macro)}</strong>
          <small>${v32.macro?.state === "red" ? "新开降 20pp" : "仅影响新开"}</small>
        </div>
      </div>
      <p class="redline-note">三条红线：波动 ≥30% / 跌破持有线且无修复 / 场内溢价超中位禁开。触任一红线即跳过本周，不次日补买；已有仓位按周五收盘周检决定是否结清。</p>
    </section>`;
  }

  function renderCreditCushionCard(v32) {
    if (!isUnlocked() || !getVaultMeta().permissions?.showV32) return "";
    const cushion = getCreditCushion();
    const masked = Boolean(state.hidePrivateMoney);
    const mask = (s) => (masked ? "••••" : s);
    if (!cushion) {
      return `<section class="card card-compact">
        <div class="card-head">
          <h2>信用账户安全垫</h2>
          <button type="button" class="text-btn" id="btn-edit-cushion">+ 录入维保比例</button>
        </div>
        <small>录入维保比例与负债后，可结合最新收盘估算距追保线（140%）与强平线（130%）的跌幅缓冲（仅加密保存于本机/个人保险箱）。</small>
      </section>`;
    }
    const qqqPx = Number(v32.close?.price);
    let estRatio = cushion.ratioPct;
    let estMoved = false;
    if (cushion.refPrice && Number.isFinite(qqqPx) && qqqPx > 0 && cushion.ratioPct > 100) {
      const k = qqqPx / cushion.refPrice;
      const denom = 1;
      const baseAsset = cushion.ratioPct / 100;
      const nextRatio = (baseAsset * k / denom) * 100;
      if (Number.isFinite(nextRatio) && nextRatio > 0) {
        estRatio = nextRatio;
        estMoved = Math.abs(k - 1) >= 0.001;
      }
    }
    const dropTo140 = estRatio > 140 ? (1 - 140 / estRatio) * 100 : 0;
    const dropTo130 = estRatio > 130 ? (1 - 130 / estRatio) * 100 : 0;
    const tone = estRatio <= 150 ? "danger" : estRatio <= 185 ? "warn" : "ok";
    return `<section class="card card-compact">
      <div class="card-head">
        <h2>信用账户安全垫 <small>${cushion.updatedAt ? fmtTime(cushion.updatedAt) : ""}</small></h2>
        <button type="button" class="text-btn" id="btn-edit-cushion">更新 ›</button>
      </div>
      <div class="guard-tri">
        <div class="guard-cell">
          <small>${estMoved ? "估算当前维保" : "录入维保比例"}</small>
          <strong class="num ${tone}">${estRatio.toFixed(1)}%</strong>
          <small class="num">基线 ${cushion.ratioPct.toFixed(1)}%</small>
        </div>
        <div class="guard-cell">
          <small>距追保 (140%)</small>
          <strong class="num ${tone}">−${dropTo140.toFixed(1)}%</strong>
          <small class="num">平仓线 −${dropTo130.toFixed(1)}%</small>
        </div>
        <div class="guard-cell">
          <small>融资负债</small>
          <strong class="num">${cushion.debtWan != null ? mask(`¥${cushion.debtWan.toFixed(2)}万`) : "—"}</strong>
          <small class="num">${cushion.refPrice ? `基准 $${fmt2(cushion.refPrice)}` : "未设基准价"}</small>
        </div>
      </div>
    </section>`;
  }

  function renderMoreTab(sub) {
    const unlocked = isUnlocked();
    const journal = getDecisionJournal();
    let panelHtml = "";

    if (sub === "v32") {
      const v32 = computeV32Decision(state.v32Symbol);
      const fState = getFinancingState();
      const prem = v32.prem;
      const meta = getVaultMeta();
      panelHtml = `
        ${renderVaultSyncBanner(meta)}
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
          ${executionNote(v32)}
          <div class="brief-stats">
            ${stat("QQQ 收盘", "$" + fmt2(v32.close?.price), `${shortDay(v32.close?.date)} · 日收`)}
            <button type="button" data-tip-key="vol20">${stat("20 日波动", fmtVolSafe(v32.weekly?.volatility, 30, 1), "红线 30%", v32.weekly?.vol_ok === false ? "danger" : "")}</button>
            <button type="button" data-tip-key="dev200">${stat("距 200 日线", fmtPct(v32.weekly?.deviation), esc(v32.trendMeta.label))}</button>
          </div>
        </section>
        ${renderHoldGuardCard(v32)}
        ${renderCreditCushionCard(v32)}
        ${window.wealthMobileLei?.renderSpringCard(leiView(), state.v32Symbol) || ""}
        ${window.wealthMobileLei?.renderSimulatorCard(leiView()) || ""}
        <section class="card">
          <div class="card-head"><h2>融资标的</h2><small>仅切换查看，不会修改记录</small></div>
          <div class="symbol-grid">
            ${["QQQ", "513100", "159941", "159696", "513390"].map((code) =>
              `<button type="button" class="chip-btn ${state.v32Symbol === code ? "is-active" : ""}" aria-pressed="${state.v32Symbol === code}" data-v32-sym="${code}">${V32_ETF_NAMES[code]}</button>`
            ).join("")}
          </div>
          ${state.v32Symbol !== "QQQ" && prem ? `
            <div class="meta-box" style="margin-top:10px;margin-bottom:0;">
              <div class="meta-row"><span>报价日期（北京）</span><strong>${esc(quoteDate(v32.liveEtfQuote) || "待核")}</strong></div>
              <div class="meta-row"><span>前收盘估算溢价</span><strong class="num">${Number.isFinite(prem.previous) ? (prem.previous * 100).toFixed(2) + "%" : "待确认"}</strong></div>
              <div class="meta-row"><span>近 60 日溢价中位数</span><strong class="num">${Number.isFinite(prem.median) ? (prem.median * 100).toFixed(2) + "%" : "—"}</strong></div>
              <div class="meta-row"><span>下一执行窗口</span><strong>${esc(prem.execution_date || "下一开盘")} 09:30</strong></div>
            </div>
          ` : ""}
        </section>

        <section class="card card-compact">
          <div class="card-head">
            <h2>${esc(v32.symbolLabel)} · 状态记录</h2>
            <span class="pill ${unlocked ? "ok" : "plain"}">${unlocked && !trialOnly(STORAGE_FINANCING) ? "需确认 · 仅存本机" : "示例试算"}</span>
          </div>
          <p class="note">${v32.pos.status === "held" ? `${heldLabel(v32.pos.cap)}。` : "当前未融资（0%）。"}点击下方按钮会先弹出确认框，不会误触改写，也不会自动篡改 Mac 主机。</p>
          <div class="grid-2" style="margin-bottom:8px;">
            <button type="button" class="${v32.pos.status !== "held" ? "btn-primary" : "btn-secondary"}" data-v32-set="flat" style="height:40px;font-size:13.5px;">记录未融资 (0%)</button>
            <button type="button" class="${v32.pos.status === "held" ? "btn-primary" : "btn-secondary"}" data-v32-set="held" style="height:40px;font-size:13.5px;">${v32.pos.status === "held" ? "调整已开融资" : "记录已开融资"}</button>
          </div>
          ${fState.history.length ? `
            <div class="split" style="margin-top:10px;margin-bottom:6px;">
              <small>最近变动（${fState.history.length} 条 · 可撤销/删除）</small>
              <button type="button" class="text-btn danger" id="btn-v32-undo-latest">撤销最近一条</button>
            </div>
            <div class="check-list">
              ${fState.history.slice(0, 8).map((h, idx) => `
                <div class="check-row v32-hist-row">
                  <div>
                    <strong>${esc(V32_ETF_NAMES[h.symbol] || h.symbol)} · ${h.action === "held" || h.action === "open" ? heldLabel(h.cap) : "未融资/结清"}</strong>
                    <small class="num">${esc(h.date)}</small>
                  </div>
                  <button type="button" class="mini-action-btn is-danger" data-v32-del="${idx}">删除</button>
                </div>
              `).join("")}
            </div>
          ` : `<small>确认记录融资状态后，可在这里查看或随时撤销最近变动。</small>`}
        </section>
      `;
    } else if (sub === "semi") {
      const sm = computeSemiSummary();
      const ecoScore = sm.eco?.score;
      const ecoIncomplete = sm.eco?.coverage_complete === false || sm.eco?.score_status === "unknown";
      const summary = {
        orange: `20 日波动率 ${fmtVolSafe(sm.m.vol20, 45, 1)}。回补需低于 45%，并连续 3 天收在上行的 20 日均线上方。`,
        red: "价格已高出 200 日均线至少 40%。复核超配部分、目标权重和税费。",
        warn: "投资级信用亮红灯（BAA10Y/NFCI 触发），暂停一切右侧回补，等待双灯恢复绿灯。",
        green: "美元账户占比在 10% 至 20% 时维持不动。超出 20% 时，再核对价格与均线。",
        blue: "五项条件已满足。只在实际持仓低于目标时分步回补。",
        stale: (sm.issue || "信用待核验") + "，暂停回补。",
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
            <span class="pill ${ecoIncomplete ? "warn" : ecoScore >= 60 ? "danger" : "ok"} num">${ecoIncomplete ? `覆盖不足 · ${Number.isFinite(ecoScore) ? ecoScore.toFixed(1) : "—"}` : Number.isFinite(ecoScore) ? `${ecoScore < 40 ? "健康" : ecoScore < 60 ? "中性" : "警戒"} · ${ecoScore.toFixed(1)}/100` : "—"}</span>
          </div>
          <p class="hero-reason">${ecoIncomplete ? "部分信用或周期数据待核验，补齐前暂停综合评级。" : Number.isFinite(sm.eco.score_chg_4w) ? `较 4 周前 ${signed(sm.eco.score_chg_4w, 1)} 分` : "暂无四周对比"}</p>
          <div class="pillar-list">
            ${comps.map((c) => {
              const hasPts = Number.isFinite(Number(c.points)) && c.points !== null;
              const ratio = hasPts && c.max > 0 ? Math.min(100, (Number(c.points) / Number(c.max)) * 100) : 0;
              const barCls = c.state === "red" ? "is-bad" : (c.state === "warn" || !hasPts) ? "is-warn" : "";
              return `
                <div class="pillar-row">
                  <div class="pillar-head">
                    <strong>${esc(pillars[c.id] || c.name)}</strong>
                    <span class="num" style="font-weight:700">${hasPts ? `${c.points} / ${c.max}` : "待核"}</span>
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
    const evalSnap = oddsSnapshot();
    const lens = buildForwardMarketLens(evalSnap);
    const model = buildKellyModel(evalSnap, lens);
    const renderControls = () => `
      <div class="chip-row is-scroll">
        ${[["live", model.hasLiveVol ? "实测" : "假设 22%"], ["option", lens.options ? "期权" : "假设 25.5%"], ["calm", "低波"]].map(([k, l]) =>
          `<button type="button" class="chip-btn is-sm ${state.oddsKellyScenario === k ? "is-active" : ""}" data-fs-ks="${k}">${l}</button>`
        ).join("")}
      </div>
    `;
    ch.openFullscreenChart({
      title: "凯利压力参考 · 对数增长率",
      controlsHtml: renderControls(),
      legendHtml: `<span><i style="background:var(--brand)"></i>对数增长率 g(L)</span><span><i style="background:var(--warn)"></i>0%基线</span>`,
      onRender(stageEl, hudEl, isRotatedFn) {
        ch.renderKellyChart(stageEl, hudEl, buildKellyModel(evalSnap, lens, state.oddsKellyScenario), { fullscreen: true, isRotatedFn });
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
      title: payoff.returnBasis === "log_rel" ? "单轮对数复利超额" : "单轮原算术差",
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

  let pullController = null;
  let sheetReturn = null;
  let clearSheetTimer;
  const motion = () => !matchMedia("(prefers-reduced-motion: reduce)").matches;
  function jumpTo(node) {
    node?.scrollIntoView({ block: "start", behavior: motion() ? "smooth" : "instant" });
  }

  function openSheet(title, subtitle, bodyHtml) {
    pullController?.abort();
    pullController = null;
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
    pullController?.abort();
    pullController = null;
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
    const epoch = sessionEpoch;
    openSheet(title, note, `<div class="grid-2">
      <button type="button" class="btn-secondary" id="action-cancel">取消</button>
      <button type="button" class="btn-danger" id="action-confirm">${esc(action)}</button></div>`);
    $("action-cancel").onclick = closeSheet;
    $("action-confirm").onclick = e => {
      e.currentTarget.disabled = true;
      closeSheet(true);
      if (sessionEpoch !== epoch) return showToast("账户已变化，请重新核对");
      onConfirm();
    };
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
    // Browsing changes the view only, including guest and managed ledgers.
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
    : getActiveEntryOwner().startsWith("cloud:") ? "正在代管云端成员，确认后会更新对方的云端账本，不会改动 Mac 主机。" : LOCAL_WRITE_NOTE;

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
      `撤销后按剩余现金重算排期。${ledgerStorageLabel()}`,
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
        `确定要删除「${book.name}」及其所有打卡记录吗？${ledgerStorageLabel()}`,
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
      `导入后将新增账本，保留现有记录。${ledgerStorageLabel()}`,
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
        if (!await saveQqqmStore(cur.store)) return;
        saveMarketPref(state.entryChannel);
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

  function openFinancingRecordSheet(targetStatus) {
    const symbol = state.v32Symbol;
    const v32 = computeV32Decision(symbol);
    const curPos = v32.pos || { status: "flat", cap: 0 };
    const isHeld = targetStatus === "held";
    const personal = isUnlocked() && !trialOnly(STORAGE_FINANCING);
    const defaultCap = isHeld ? financingRecordCap("held", v32) : 0;
    const defaultPct = isHeld && Number.isFinite(defaultCap) && defaultCap > 0 ? Number((defaultCap * 100).toFixed(2)) : "";
    const curDesc = curPos.status === "held" ? heldLabel(curPos.cap) : "未融资 (0%)";
    const title = isHeld
      ? (curPos.status === "held" ? `调整 ${v32.symbolLabel} 融资记录` : `确认记录「已开融资」`)
      : `确认记录「未融资 / 已结清」`;
    const sub = personal
      ? LOCAL_WRITE_NOTE : TRIAL_NOTE;
    openSheet(
      title,
      sub,
      `
        <form id="v32-record-form">
          <div class="meta-box">
            <div class="meta-row"><span>标的</span><strong>${esc(v32.symbolLabel)}</strong></div>
            <div class="meta-row"><span>当前状态</span><strong>${esc(curDesc)}</strong></div>
            <div class="meta-row"><span>将变更为</span><strong style="color:${isHeld ? "var(--brand)" : "var(--ok)"}">${isHeld ? "已开融资" : "未融资 (0%)"}</strong></div>
          </div>
          ${isHeld ? `
            <div class="grid-2">
              <div class="field"><label for="v32-rec-cap">实际融资比例（%，可留空）</label><input id="v32-rec-cap" type="number" inputmode="decimal" class="input num" min="0.01" max="75" step="any" value="${defaultPct}" placeholder="留空记为待核"></div>
              <div class="field"><label for="v32-rec-date">生效日期</label><input id="v32-rec-date" type="date" class="input num" value="${bjTodayIso()}" required></div>
            </div>
          ` : `
            <div class="field"><label for="v32-rec-date">结清 / 确认日期</label><input id="v32-rec-date" type="date" class="input num" value="${bjTodayIso()}" required></div>
          `}
          <label class="cloud-option" style="margin-bottom:12px;" ${personal ? "" : "hidden"}>
            <input type="checkbox" id="v32-rec-journal">
            <span>同步写入决策日志<small>自动记录本次操作与当时周检信号，方便日后复盘。</small></span>
          </label>
          <p class="form-msg" id="v32-rec-msg"></p>
          <div class="grid-2">
            <button type="button" class="btn-secondary" id="v32-rec-cancel">取消</button>
            <button type="submit" class="btn-primary" id="v32-rec-confirm">确认记录</button>
          </div>
        </form>
      `
    );
    $("v32-rec-cancel")?.addEventListener("click", closeSheet);
    $("v32-record-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const dt = $("v32-rec-date")?.value || bjTodayIso();
      if (!isIsoDay(dt)) {
        $("v32-rec-msg").className = "form-msg is-err";
        $("v32-rec-msg").textContent = "请选择有效的日期";
        return;
      }
      let cap = 0;
      if (isHeld) {
        const rawCap = ($("v32-rec-cap")?.value || "").trim();
        if (rawCap === "") {
          cap = null;
        } else {
          const pctVal = Number(rawCap);
          if (!Number.isFinite(pctVal) || pctVal <= 0 || pctVal > 75) {
            $("v32-rec-msg").className = "form-msg is-err";
            $("v32-rec-msg").textContent = "融资比例须在 0% 到 75% 之间，或留空";
            return;
          }
          // Preserve exact precision when unchanged from the suggested default cap.
          cap = (defaultPct !== "" && pctVal === defaultPct && Number.isFinite(defaultCap))
            ? defaultCap
            : Number((pctVal / 100).toFixed(4));
        }
      }
      const cur = getFinancingState();
      cur.symbol = symbol;
      cur.history.unshift({
        symbol,
        action: isHeld ? "open" : "flat",
        date: dt,
        cap,
      });
      cur.history.sort((a, b) => String(b.date).localeCompare(String(a.date)));
      rebuildFinancingPositionsFromHistory(cur, symbol);
      writeVaultJson(STORAGE_FINANCING, cur);
      if (personal && $("v32-rec-journal")?.checked) {
        const list = getDecisionJournal();
        list.unshift({
          id: "v32_" + dt + "_" + symbol + "_" + (isHeld ? "open" : "flat"),
          date: dt,
          asset: "QQQ",
          adherence: "follow",
          userProb: 75,
          note: `${v32.symbolLabel} ${isHeld ? `确认已开融资 ${financingCapText(cap)}` : "确认未融资/已结清"}（手机端记录）`,
          createdAt: new Date().toISOString(),
        });
        writeVaultJson(STORAGE_JOURNAL, list);
      }
      closeSheet(true);
      renderApp();
      showToast(personal ? "已确认记录（可随时撤销或推上云端）" : "已更新本次试算状态");
    });
  }

  function confirmDeleteFinancingHistory(idx) {
    const cur = getFinancingState();
    const item = cur.history[idx];
    if (!item) return;
    const symLabel = V32_ETF_NAMES[item.symbol] || item.symbol;
    const actLabel = item.action === "held" || item.action === "open" ? heldLabel(item.cap) : "未融资/结清";
    confirmInSheet(
      idx === 0 ? "撤销最近一条融资记录？" : "删除这条融资记录？",
      `将移除「${symLabel} · ${actLabel} (${item.date})」，并按剩余历史回滚该标的状态。${isUnlocked() && !trialOnly(STORAGE_FINANCING) ? LOCAL_WRITE_NOTE : TRIAL_NOTE}`,
      idx === 0 ? "确认撤销" : "确认删除",
      () => {
        const latest = getFinancingState();
        if (JSON.stringify(latest.history[idx]) !== JSON.stringify(item)) {
          showToast("融资历史已变化，请重新核对");
          return;
        }
        const targetSym = latest.history[idx].symbol;
        latest.history.splice(idx, 1);
        rebuildFinancingPositionsFromHistory(latest, targetSym);
        writeVaultJson(STORAGE_FINANCING, latest);
        renderApp();
        showToast("已撤销记录并回滚该标的融资状态");
      }
    );
  }

  function openCreditCushionSheet() {
    if (!isUnlocked() || !getVaultMeta().permissions?.showV32) return;
    const cur = getCreditCushion();
    const v32 = computeV32Decision(state.v32Symbol);
    const defRef = cur?.refPrice || Number(v32.close?.price) || "";
    openSheet(
      "更新信用账户安全垫",
      LOCAL_WRITE_NOTE,
      `
        <form id="cushion-form">
          <div class="grid-2">
            <div class="field"><label for="cu-ratio">当前维保比例（%）</label><input id="cu-ratio" type="number" inputmode="decimal" class="input num" min="100" max="9999" step="0.1" value="${cur?.ratioPct ?? ""}" placeholder="例如 245" required></div>
            <div class="field"><label for="cu-debt">融资负债（万元，可选）</label><input id="cu-debt" type="number" inputmode="decimal" class="input num" min="0" max="100000" step="0.01" value="${cur?.debtWan ?? ""}" placeholder="例如 60"></div>
          </div>
          <div class="field"><label for="cu-ref">录入时 QQQ 参考价（$，可选）</label><input id="cu-ref" type="number" inputmode="decimal" class="input num" min="1" max="1000000" step="0.01" value="${defRef}"></div>
          <p class="form-msg" id="cu-msg"></p>
          <div class="grid-2">
            ${cur ? `<button type="button" class="btn-secondary" id="cu-clear">清除记录</button>` : `<button type="button" class="btn-secondary" id="cu-cancel">取消</button>`}
            <button type="submit" class="btn-primary">保存安全垫</button>
          </div>
        </form>
      `
    );
    $("cu-cancel")?.addEventListener("click", closeSheet);
    $("cu-clear")?.addEventListener("click", () => {
      confirmInSheet("清除安全垫记录？", LOCAL_WRITE_NOTE, "确认清除", () => {
        writeVaultJson(STORAGE_CUSHION, null);
        renderApp();
        showToast("已清除安全垫记录");
      });
    });
    $("cushion-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const ratioPct = Number($("cu-ratio").value);
      const debtRaw = $("cu-debt").value.trim();
      const refRaw = $("cu-ref").value.trim();
      if (!Number.isFinite(ratioPct) || ratioPct < 100 || ratioPct > 9999) {
        $("cu-msg").className = "form-msg is-err";
        $("cu-msg").textContent = "维保比例需在 100% 到 9999% 之间";
        return;
      }
      const debtWan = debtRaw === "" ? null : Number(debtRaw);
      const refPrice = refRaw === "" ? null : Number(refRaw);
      if (debtWan !== null && (!Number.isFinite(debtWan) || debtWan < 0)) {
        $("cu-msg").className = "form-msg is-err";
        $("cu-msg").textContent = "负债金额无效";
        return;
      }
      if (refPrice !== null && (!Number.isFinite(refPrice) || refPrice <= 0)) {
        $("cu-msg").className = "form-msg is-err";
        $("cu-msg").textContent = "参考价格无效";
        return;
      }
      writeVaultJson(STORAGE_CUSHION, {
        ratioPct,
        debtWan,
        refPrice,
        refSymbol: "QQQ",
        updatedAt: new Date().toISOString(),
      });
      closeSheet(true);
      renderApp();
      showToast("已更新信用账户安全垫");
    });
  }

  function openPickCnConfirmSheet(code) {
    const ctx = computeEntryContext();
    const item = ctx.cnItems.find((x) => x.code === code);
    if (!item || !item.tradable) {
      showToast("该标的当前停牌或待确认，暂不可选为执行标的");
      return;
    }
    const currentCode = ctx.pickedCn?.code || ctx.book.etfCode;
    if (currentCode === code) {
      openEtfDetails();
      return;
    }
    openSheet(
      `切换执行标的为 ${code}？`,
      `当前账本「${ctx.book.name}」执行标的将由 ${currentCode} 改为 ${code} ${item.name}。${ledgerStorageLabel()}`,
      `
        <div class="meta-box">
          <div class="meta-row"><span>标的</span><strong>${esc(item.name)} · ${esc(code)}</strong></div>
          <div class="meta-row"><span>现价 · 费率</span><strong class="num">¥${fmt3(item.price)} · ${esc(item.fee_pct)}%</strong></div>
          <div class="meta-row"><span>估算溢价 · 60日中位</span><strong class="num">${fmtPct(item.est_prem_pct)} · ${fmtPct(item.med60_prem_pct)}</strong></div>
        </div>
        <div class="grid-2">
          <button type="button" class="btn-secondary" id="pick-cn-cancel">取消</button>
          <button type="button" class="btn-primary" id="pick-cn-confirm">确认切换</button>
        </div>
      `
    );
    $("pick-cn-cancel")?.addEventListener("click", closeSheet);
    $("pick-cn-confirm")?.addEventListener("click", async () => {
      const { store, book } = ensureQqqmStore();
      if (book.id !== ctx.book.id || book.etfCode !== ctx.book.etfCode) {
        closeSheet(true);
        showToast("账本或标的已变化，请重新核对");
        return;
      }
      book.etfCode = code;
      book.updatedAt = Date.now();
      store.books[book.id] = book;
      if (!await saveQqqmStore(store)) return;
      closeSheet(true);
      renderApp();
      showToast(`已切换执行标的为 ${code} ${CN_ETF_META[code] || ""}`);
    });
  }

  function alignAccountView() {
    const store = readVaultJson(STORAGE_QQQM, null);
    const book = store?.books?.[store.activeBookId] ||
      Object.values(store?.books || {}).find(b => b?.fills?.length);
    if (book?.market) state.entryChannel = book.market;
    state.v32Symbol = getFinancingState().symbol;
  }

  async function triggerResetToRemote() {
    if (!isUnlocked()) return;
    openSheet("核对主机版本", "正在重新读取云端密文和静态备份…",
      '<button type="button" class="btn-secondary" id="pull-cancel">取消</button>');
    $("pull-cancel").onclick = closeSheet;
    const controller = pullController = new AbortController();
    const remote = await window.wealthVault.fetchRemoteEnvelope(true).catch(() => null);
    if (controller.signal.aborted || !isUnlocked()) return;
    if (!remote) {
      $("sheet-sub").textContent = "本次检查失败，已保留手机数据。";
      return;
    }
    const meta = getVaultMeta();
    const stamp = remote.remoteUpdatedAt;
    const older = Date.parse(stamp) < Date.parse(meta.updatedAt);
    const empty = remote.cloudExists === false;
    const blocked = !remote.cloudReachable || empty || remote.selectedOrigin !== "cloud" || older;
    const comparison = `<div class="vault-comparison num">
      <div>当前手机 <b>${esc(vaultTime(meta.updatedAt))}</b></div>
      <div>云端盲密文${remote.cloudRevision ? ` #${remote.cloudRevision}` : ""} <b>${esc(vaultTime(remote.cloudUpdatedAt))}</b></div>
      ${meta.isMultiAccount && remote.cloudExists ? `<div>当前账号 <b>${esc(vaultTime(stamp))}</b></div>` : ""}
      <div>静态备份 <b>${esc(vaultTime(remote.staticUpdatedAt))}</b></div>
      <small>北京时间 · ${esc(vaultSummary(meta))}</small>
    </div>`;
    renderApp();
    if (blocked) {
      const reason = !remote.cloudReachable ? "无法连接云端，未核实主机版本。"
        : empty ? "云端尚未推送主机密文。" : older ? "云端版本早于手机数据。" : "云端密文校验失败。";
      openSheet("已阻止覆盖", `${reason}已保留手机数据，请先在 Mac 推送并完成回查。`,
        `${comparison}
         <button type="button" class="btn-primary" id="pull-cancel">保留本机数据</button>
         ${empty && remote.staticUpdatedAt ? `<button type="button" class="btn-secondary" id="pull-static">单独核对 ${esc(vaultTime(stamp).slice(0, 10))} 静态备份</button>` : ""}`);
      $("pull-cancel").onclick = closeSheet;
      $("pull-static")?.addEventListener("click", () => confirmPull(true));
      return;
    }
    confirmPull(false);

    function confirmPull(useStatic) {
      const label = useStatic ? "回退到静态备份" : "拉取主机版";
      const target = useStatic ? `静态备份 ${vaultTime(stamp)}` : `云端 #${remote.cloudRevision}`;
      openSheet(`确认${label}？`, `验证通过后，${target} 将替换本机副本，未推送的修改将丢失。不会改动 Mac 主机。`,
        `${comparison}<form id="pull-form">
          <div class="field" id="pull-password-field" ${remote.needsPassword ? "" : "hidden"}>
            <label for="pull-password">主机已重新加密，请输入主密码在本机验证</label>
            <input class="input" id="pull-password" type="password" autocomplete="off">
          </div>
          <p class="form-msg" role="status" id="pull-msg"></p>
          <div class="grid-2">
            <button type="button" class="btn-secondary" id="pull-cancel">取消</button>
            <button type="submit" class="btn-danger" id="pull-confirm">确认${label}</button>
          </div>
        </form>`);
      const pending = pullController = new AbortController();
      const input = $("pull-password"), field = $("pull-password-field");
      const button = $("pull-confirm"), msg = $("pull-msg");
      $("pull-cancel").onclick = closeSheet;
      pending.signal.addEventListener("abort", () => { input.value = ""; });
      $("pull-form").onsubmit = async e => {
        e.preventDefault();
        if (button.disabled || pending.signal.aborted) return;
        if (!field.hidden && !input.value) {
          msg.textContent = "请输入主密码，或取消并保留本机数据";
          input.focus();
          return;
        }
        button.disabled = true;
        msg.textContent = "正在核对版本并在本机解密…";
        const request = window.wealthVault.resetToRemote({
          allowStaticFallback: useStatic, password: input.value || null, signal: pending.signal,
          expectedRevision: remote.cloudRevision, expectedUpdatedAt: stamp, expectedLocalUpdatedAt: meta.updatedAt,
        });
        input.value = "";
        const result = await request.catch(() => ({ ok: false, error: "验证未完成，请重新核对版本" }));
        if (pending.signal.aborted) return;
        if (!result.ok) {
          msg.className = "form-msg is-err";
          msg.textContent = result.error;
          if (["PASSWORD_REQUIRED", "DECRYPT_FAILED"].includes(result.code)) {
            button.disabled = false;
            field.hidden = false;
            input.focus();
          }
          renderApp();
          return;
        }
        closeSheet(true);
        alignAccountView();
        renderApp();
        showToast(`已载入${target} · ${vaultSummary(getVaultMeta())}`, 4600);
      };
    }
  }

  async function triggerPushVaultToCloud({ force = false, confirmed = false } = {}) {
    const cloud = window.wealthCloudSync;
    if (!cloud?.isConfigured?.()) { showToast("云同步服务未配置"); return; }
    if (!cloud.isAdminAuthed()) {
      openCloudLogin();
      showToast("请先输入管理员密码连接云端后再推送");
      return;
    }
    if (!force && !confirmed) {
      return confirmInSheet("确认将手机副本推上云端？",
        `${vaultSummary(getVaultMeta())}。将替换云端盲密文，不会改动 Mac 主机。`,
        "确认推送", () => triggerPushVaultToCloud({ confirmed: true }));
    }
    showToast("正在端到端加密并推送盲密文…");
    const res = await window.wealthVault.pushToCloud({ force });
    if (res?.ok) {
      closeSheet(true);
      renderApp();
      showToast(`已加密同步至云端（版本 #${res.revision}）`);
      return;
    }
    if (res?.conflict) {
      confirmInSheet(
        "云端已有更新版本",
        `云端版本 #${res.revision}（${fmtTime(res.vaultUpdatedAt)}）较新。建议先拉取主机最新核对，或确认强制覆盖云端。`,
        "仍强制覆盖云端",
        () => triggerPushVaultToCloud({ force: true })
      );
      return;
    }
    showToast(res?.error || "推送未完成，请稍后重试", 3500);
  }

  function openVaultSheet() {
    const st = window.wealthVault?.getStatus?.();
    if (!st) return;
    if (!st.unlocked) {
      window.wealthVault.fetchRemoteEnvelope?.(true).then(() => {
        const latestSt = window.wealthVault?.getStatus?.();
        const hint = $("v2-remote-hint");
        if (hint && latestSt) {
          hint.textContent = cloudDescription(latestSt, true);
          const account = $("v2-unlock-acct");
          if (account) {
            account.required = Boolean(latestSt.isMultiAccount);
            account.parentElement.hidden = !account.required;
          }
        }
      }).catch(() => {});
      const isMulti = Boolean(st.isMultiAccount);
      openSheet(
        isMulti ? "登录我的加密账本" : "切换个人完整版",
        isMulti ? "使用专属账号和密码解密本机数据" : "在本机解密个人持仓与账本（优先拉取云端最新盲密文）",
        `
          <form id="v2-unlock-form" autocomplete="on">
            <p class="note" id="v2-remote-hint" style="margin-top:0;">${esc(cloudDescription(st, true))}</p>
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
              <span>同时连接云端总览与密文推送<small>仅管理员勾选后，将此密码发给同步服务验证，支持查看云端成员及推送加密备份。</small></span></label>` : ""}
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
        msg.textContent = "拉取最新密文并在本机安全解密…";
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
          alignAccountView();
          closeSheet(true);
          renderApp();
          showToast(next.hasConflict ? "已解锁（注意：本机有未同步修改，可点顶部恢复主机版）" : "已解锁个人账本", next.hasConflict ? 4200 : 2400);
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
    const sourceText = vaultSource(st);
    openSheet(
      `${st.ownerLabel || "账户管理"}`,
      "数据仅在内存解密 · 可随时锁定回标准公开版",
      `
        <div class="meta-box">
          <div class="meta-row"><span>当前身份</span><strong style="color:var(--ok)">${esc(roleLabel)}</strong></div>
          <div class="meta-row"><span>数据来源</span><strong id="account-source" style="color:${st.dirtyDeviceSync ? "var(--warn)" : "var(--ink)"}">${esc(sourceText)}</strong></div>
          <div class="meta-row"><span>当前手机</span><strong class="num">${esc(vaultTime(st.updatedAt))}</strong></div>
          <div class="meta-row"><span>自动锁定</span><strong class="num">${Math.floor(rem / 60)}分${String(rem % 60).padStart(2, "0")}秒后无操作锁定</strong></div>
        </div>
        <div class="vault-comparison" id="account-sync" role="status">
          <strong class="${st.cloudExists && st.cloudUpdatedAt ? "" : "vault-warning"}">${esc(cloudDescription(st, true))}</strong>
          <small>北京时间 · ${esc(vaultSummary(st))}</small>
        </div>
        <div class="grid-2" style="margin-bottom:10px;">
          <button type="button" class="btn-secondary" id="v2-reset-remote">拉取主机最新</button>
          ${st.isAdmin && !st.isMultiAccount && window.wealthCloudSync?.isConfigured() ? `<button type="button" class="btn-primary" id="v2-push-cloud">推送加密到云端</button>` : ""}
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
          <small>${LOCAL_WRITE_NOTE}云端管理员密码保持不变。</small>
          <form id="v2-rekey-form" style="margin-top:10px;">
            <div class="field"><label>新密码（至少 6 位）</label><input id="v2-rk1" type="password" class="input" minlength="6" required></div>
            <div class="field"><label>确认新密码</label><input id="v2-rk2" type="password" class="input" minlength="6" required></div>
            <p class="form-msg" id="v2-rk-msg"></p>
            <button type="submit" class="btn-primary">更新密码</button>
          </form>
        </details>
      `
    );
    const accountSync = $("account-sync");
    window.wealthVault.fetchRemoteEnvelope(true).then(() => {
      if (!accountSync.isConnected || !isUnlocked()) return;
      const latest = getVaultMeta();
      $("account-source").textContent = vaultSource(latest);
      const status = accountSync.querySelector("strong");
      status.textContent = cloudDescription(latest, true);
      status.classList.toggle("vault-warning", !latest.cloudExists || !latest.cloudUpdatedAt);
      renderApp();
    });
    $("v2-reset-remote")?.addEventListener("click", triggerResetToRemote);
    $("v2-push-cloud")?.addEventListener("click", () => triggerPushVaultToCloud({ force: false }));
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
      personal ? LOCAL_WRITE_NOTE : TRIAL_NOTE,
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
              <option value="hk_cn_20_carry" ${p.taxRegime === "hk_cn_20_carry" ? "selected" : ""}>港股 20% 跨年结转</option>
              <option value="us_high" ${p.taxRegime === "us_high" ? "selected" : ""}>美国高税率</option>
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
    const cnDate = cnBoard(state.snapshot).quote_date || "待核";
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
      openSettingsSheet();
    });
    $("set-sync-btn")?.addEventListener("click", async () => {
      closeSheet(); showToast("正在检查新版并刷新行情…");
      const result = await manualRefreshAll();
      const message = result.snapshotOk ? (result.quotesOk ? "收盘快照已核验，实时参考已更新" : "已核验公开快照")
        : result.quotesOk ? "仅更新实时参考，收盘快照待核验" : "刷新未完成，保留上次行情";
      showToast(message + (result.remoteVaultNewer ? " · 保险箱有新版，可在锁头查看" : ""), 3800);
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
      isUnlocked() ? LOCAL_WRITE_NOTE : TRIAL_NOTE,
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
      writeVaultJson(STORAGE_JOURNAL, list);
      closeSheet(); renderApp(); showToast("✓ 已保存周度决策日志");
    });
  }

  /* ========================================================================
   * 12. 统一渲染、事件绑定与启动
   * ======================================================================== */
  function syncSnapshotTime() {
    const updated = fmtTime(state.snapshot?.updated || state.snapshot?.checked);
    const issue = weeklyIssue(state.snapshot);
    $("appbar-sub-text").textContent = state.snapshot
      ? (issue ? `${issue === "快照已过期" ? "已过期" : "待核验"} · ${updated}` : `${updated} 更新`)
      : "更新中";
    $("appbar-dot").classList.toggle("is-warn", Boolean(issue));
  }

  function syncTopChrome() {
    const titleMap = { today: document.title, exec: "建仓", market: "行情", research: "研究" };
    const detailMap = { v32: "纳指融资", semi: "半导体", journal: "决策日志" };
    $("appbar-title").textContent = detailMap[state.detail] || titleMap[state.tab] || document.title;
    $("app-mark")?.toggleAttribute("hidden", state.tab !== "today" || !!state.detail);
    $("more-back").hidden = !state.detail;
    syncSnapshotTime();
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
    deferredPaint = false;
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
    window.wealthMobileLei?.mountInteractions(main, leiView());
    if (state.detail) return;
    if (state.tab === "today") {
      paintLiveQuotes();
    } else if (state.tab === "market") {
      paintLiveQuotes();
      requestAnimationFrame(mountMarketCharts);
    } else if (state.tab === "research") requestAnimationFrame(mountResearchCharts);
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
    $("btn-banner-reset-remote")?.addEventListener("click", triggerResetToRemote);
    $("btn-banner-push-cloud")?.addEventListener("click", () => triggerPushVaultToCloud({ force: false }));
    $("btn-edit-cushion")?.addEventListener("click", openCreditCushionSheet);
    $("btn-v32-undo-latest")?.addEventListener("click", () => confirmDeleteFinancingHistory(0));
    main.querySelectorAll("[data-v32-del]").forEach((b) => {
      b.addEventListener("click", () => confirmDeleteFinancingHistory(Number(b.dataset.v32Del)));
    });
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
      renderApp();
    }));
    $("toggle-params")?.addEventListener("click", e => {
      state.entryParamsOpen = !state.entryParamsOpen;
      e.currentTarget.setAttribute("aria-expanded", state.entryParamsOpen);
      $("params-panel").hidden = !state.entryParamsOpen;
      if (state.entryParamsOpen && $("params-panel").getBoundingClientRect().bottom > innerHeight - 110) jumpTo($("params-panel"));
      if (!state.entryParamsOpen && deferredPaint) renderApp();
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
      card.addEventListener("click", () => {
        if (card.dataset.tradable !== "1") { showToast("该标的当前停牌或待确认，暂不可选为执行标的"); return; }
        openPickCnConfirmSheet(card.dataset.pickCn);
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
      confirmInSheet("确认更新建仓参数？", `将更新「${book.name}」的预算、利率和排期。${ledgerStorageLabel()}`, "确认保存", async () => {
        if (!await saveQqqmStore(store)) return;
        state.entryParamsOpen = false;
        renderApp();
        jumpTo(main);
        showToast("计划参数已更新");
      });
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
    $("btn-toggle-opt-a")?.addEventListener("click", () => { state.oddsOptionA = !state.oddsOptionA; state.oddsKellyScenario = "live"; renderApp(); });
    main.querySelectorAll("[data-v32-horizon]").forEach(b => {
      b.addEventListener("click", () => {
        if (b.dataset.v32Horizon === state.oddsV32Horizon) return;
        state.oddsV32Horizon = b.dataset.v32Horizon;
        renderApp();
        main.querySelector('[data-v32-horizon][aria-pressed="true"]')?.focus({preventScroll: true});
      });
    });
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
      b.addEventListener("click", () => openFinancingRecordSheet(b.dataset.v32Set));
    });
    $("btn-fs-smh-direct")?.addEventListener("click", () => { state.trendSymbol = "SMH"; state.trendRange = "1y"; openTrendFullscreen(); });
    $("btn-open-semi-form")?.addEventListener("click", openSemiEditSheet);
    $("btn-add-journal")?.addEventListener("click", openJournalAddSheet);
    main.querySelectorAll("[data-j-del]").forEach((b) => {
      b.addEventListener("click", () => {
        const index = Number(b.dataset.jDel);
        const entry = getDecisionJournal()[index];
        if (!entry) return;
        confirmInSheet("删除这条日志？", `${entry.date} · ${entry.asset}，删除后无法恢复。${isUnlocked() ? LOCAL_WRITE_NOTE : TRIAL_NOTE}`, "确认删除", () => {
          const list = getDecisionJournal();
          if (JSON.stringify(list[index]) !== JSON.stringify(entry)) return showToast("日志已变化，请重新核对");
          list.splice(index, 1);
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
      && (!data.checked || data.checked === snapshot.checked)
      && replay?.extended_replay?.series?.length >= 2;
    try {
      const pack = currentPack;
      const query = navigator.onLine === false ? "" : versionQuery(pack.version);
      const read = async (file, name, hash) => {
        if (navigator.onLine === false && !await window.caches?.match("./data/" + file)) return null;
        return (await readPack(file, name, query, hash).catch(() => null))?.value;
      };
      const packageData = await read("snapshot-replay.js", "wealthGuideV2Replay", pack.replay_sha256);
      if (state.snapshot !== snapshot) return;
      let replay;
      if (usable(packageData, packageData)) {
        window.wealthGuideV2Replay = replay = packageData;
      } else {
        const full = await read("snapshot-public.js", "wealthGuideV2", pack.full_sha256);
        const fallback = full?.readings?.QQQ?.margin;
        if (state.snapshot !== snapshot || !usable(full, fallback)) return;
        window.wealthGuideV2 = full;
        replay = fallback;
      }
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

  // Keep packs together and parse the public assignment as JSON without executing it.
  let currentPack = {};
  let loadingPack = false;
  let deferredPaint = false;
  const versionQuery = version => version ? "?v=" + encodeURIComponent(version) : "";

  async function readPack(file, name, query, expectedHash) {
    const src = "./data/" + file + query;
    if (location.protocol === "file:") {
      const previous = window[name];
      if (await loadScript(src) && window[name] !== previous) return { value: window[name] };
      throw new Error("Local pack unavailable");
    }
    const pair = file === "snapshot-core.js" || file === "analogs-public.js";
    const stage = query && pair && navigator.serviceWorker;
    const response = await fetch(src, {
      headers: stage ? { "X-WM-Pending-Pair": "1" } : {},
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout?.(20000),
    });
    if (!response.ok) throw new Error("Pack unavailable");
    const bytes = await response.arrayBuffer();
    const digest = await window.crypto?.subtle?.digest("SHA-256", bytes);
    const hash = digest && Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, "0")).join("");
    if (expectedHash && hash !== expectedHash) {
      // During a Pages rollout an older response can briefly occupy a new edge key.
      // Recheck the same digest once under a short-lived, unversioned key.
      if (hash && query.startsWith("?v=") && navigator.onLine !== false) {
        return readPack(file, name, "?t=" + Date.now(), expectedHash);
      }
      throw new Error("Unexpected pack digest");
    }
    const raw = new TextDecoder().decode(bytes).replace(/^(?:\s*\/\/[^\n]*\n)*/, "").trim();
    const prefix = "window." + name + " = ";
    if (!raw.startsWith(prefix) || !raw.endsWith(";")) throw new Error("Unexpected pack wrapper");
    return { value: JSON.parse(raw.slice(prefix.length, -1)), hash, bytes: stage ? bytes : null };
  }

  async function cacheVerifiedPair(core, analogs) {
    if (!core?.bytes || !analogs?.bytes) return;
    try {
      const { active } = await navigator.serviceWorker.ready;
      active?.postMessage({
        type: "snapshot-pair", checked: core.value.checked, core: core.bytes, analogs: analogs.bytes,
      }, [core.bytes, analogs.bytes]);
    } catch {
      // Cache storage may be unavailable in private browsing.
    }
  }

  function olderThanCurrent(next) {
    const prior = state.snapshot;
    if (!prior) return false;
    const oldDate = prior.readings?.QQQ?.close?.date;
    const newDate = next.qqq_date || next.readings?.QQQ?.close?.date;
    return Date.parse(next.updated) < Date.parse(prior.updated)
      || Date.parse(next.checked) < Date.parse(prior.checked)
      || (oldDate && newDate && newDate < oldDate);
  }

  async function loadPublicData(force = false, mobile = null) {
    if (loadingPack || (force && state.snapshot && navigator.onLine === false)) return false;
    loadingPack = true;
    try {
      if (force) window.wealthVault?.fetchRemoteEnvelope?.(true);
      const query = force ? "?t=" + Date.now() : versionQuery(mobile?.version);
      const [core, analogs] = await Promise.all([
        readPack("snapshot-core.js", "wealthGuideV2Core", query, mobile?.sha256).catch(() => null),
        readPack("analogs-public.js", "wealthGuideAnalogs", query, mobile?.analogs_sha256).catch(() => null),
      ]);
      let prices = core?.value;
      const fromCore = prices?.public_mode === true;
      if (!fromCore && !mobile) {
        const full = await readPack("snapshot-public.js", "wealthGuideV2", query).catch(() => null);
        prices = full?.value;
      }
      const usable = prices?.public_mode === true && prices.readings?.QQQ?.close?.date;
      const complete = Boolean(usable && analogs?.value?.assets);
      if (!complete && (mobile || state.snapshot)) return false;
      if (mobile && ((mobile.valid_until && prices.valid_until !== mobile.valid_until) || prices.updated !== mobile.updated || (mobile.checked && prices.checked !== mobile.checked)
        || (mobile.qqq_date && prices.readings.QQQ.close.date !== mobile.qqq_date))) return false;
      if (usable && olderThanCurrent(prices)) return false;
      if (usable) {
        if (fromCore && complete) cacheVerifiedPair(core, analogs);
        state.snapshot = prices;
        window[fromCore ? "wealthGuideV2Core" : "wealthGuideV2"] = prices;
        state.replayError = false;
        currentPack = { ...mobile, sha256: core?.hash, analogs_sha256: analogs?.hash,
          verifiedAt: mobile?.sha256 && mobile.analogs_sha256 && fromCore && core.hash === mobile.sha256 &&
            analogs.hash === mobile.analogs_sha256 ? Date.now() : null };
        scheduleChecks();
      }
      if (analogs?.value?.assets) state.analogs = window.wealthGuideAnalogs = analogs.value;
      // An open plan editor has unsaved DOM values. Repaint when it closes.
      if (mobile && state.tab === "exec" && state.entryParamsOpen) {
        deferredPaint = true;
      } else {
        renderApp();
      }
      if (!state.snapshot) {
        $("app-content").innerHTML = '<div class="card">暂时无法读取行情。<button type="button" class="text-btn" id="reload-data">重新加载</button></div>';
        $("reload-data").onclick = () => loadPublicData(true);
      }
      return complete;
    } finally {
      loadingPack = false;
    }
  }

  let nextExpiry, gateState;
  function scheduleChecks() {
    const snap = state.snapshot;
    if (!snap) return;
    const gate = snap.readings?.QQQ?.execution_gate;
    gateState = JSON.stringify([weeklyIssue(snap), entryIssue(snap), semiIssue(snap),
      cnBoard(snap).items.map(x => x.tradable), Date.now() < Date.parse(gate?.valid_until)]);
    if (typeof setTimeout !== "function") return;
    clearTimeout(nextExpiry);
    const now = Date.now();
    const expiry = [snap.valid_until, snap.qqqm_system?.valid_until, snap.semiconductor?.valid_until,
      snap.readings?.QQQ?.execution_gate?.valid_until].map(t => Date.parse(t));
    expiry.push(Math.max(Date.parse(snap.checked), currentPack.verifiedAt || 0) + heartbeatMs);
    const next = Math.min(...expiry.filter(t => t > now));
    if (Number.isFinite(next)) nextExpiry = setTimeout(refreshGateDisplay, next - now);
  }

  function refreshGateDisplay() {
    const before = gateState;
    scheduleChecks();
    syncSnapshotTime();
    if (before === gateState) return;
    if (state.tab === "exec" && state.entryParamsOpen) deferredPaint = true;
    else renderApp();
  }

  let checkingManifest = false;
  let lastManifestCheck = -Infinity;
  async function checkManifest(reconnected = false) {
    if (document.hidden) return false;
    refreshGateDisplay();
    const now = Date.now();
    if (navigator.onLine === false || checkingManifest || loadingPack
      || (!reconnected && now - lastManifestCheck < 15000)) return;
    const before = state.snapshot;
    lastManifestCheck = now;
    checkingManifest = true;
    try {
      const res = await fetch("./data/manifest.json", {
        cache: "no-store", redirect: "error", signal: AbortSignal.timeout?.(10000),
      });
      if (res.status !== 200) return false;
      const { schema_version, domain, mobile } = await res.json();
      if (schema_version !== 1 || (domain && domain !== "otterwealth.win")
        || typeof mobile?.version !== "string" || !mobile.version || mobile.available === false
        || !Number.isFinite(Date.parse(mobile.updated)) || !Number.isFinite(Date.parse(mobile.checked))
        || ![mobile.sha256, mobile.analogs_sha256].every(s => /^[a-f0-9]{64}$/.test(s))
        || before !== state.snapshot || loadingPack || olderThanCurrent(mobile)) return false;
      if (before?.updated === mobile.updated && before.checked === mobile.checked
        && (!mobile.valid_until || before.valid_until === mobile.valid_until)
        && (!mobile.qqq_date || before.readings.QQQ.close.date === mobile.qqq_date)
        && (!currentPack.version || currentPack.version === mobile.version)
        && currentPack.sha256 === mobile.sha256 && currentPack.analogs_sha256 === mobile.analogs_sha256) {
        currentPack = { ...currentPack, ...mobile, verifiedAt: Date.now() };
        refreshGateDisplay();
        return true;
      }
      return await loadPublicData(false, mobile);
    } catch {
      // A partial deployment, captive portal or offline transition leaves the prior pair active.
      return false;
    } finally {
      checkingManifest = false;
    }
  }

  // Reference quotes never enter the snapshot, strategy calculations, ledger or vault.
  const liveSymbols = ["QQQ", "QQQM", "^GSPC", "SMH", "^VIX", "^VIX3M", "^VVIX", "^VXN"];
  const todayLiveSymbols = ["QQQ", "QQQM", "SMH", "^VIX"];
  let liveQuotes = null;
  let lastQuoteCheck = -Infinity, quoteRequest = 0;

  function exchangeClock(now, timeZone) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(now);
    const { year, month, day, hour, minute } = Object.fromEntries(parts.map(p => [p.type, p.value]));
    return { year, month, day, date: [year, month, day].join("-"), min: Number(hour) * 60 + Number(minute) };
  }

  function isUsEarlyClose(month, day, date) {
    const weekday = new Date(date).getUTCDay();
    return (month === "11" && weekday === 5 && day >= 23 && day <= 29)
      || (month === "12" && day === "24") || (month === "07" && day === "03" && weekday <= 4);
  }

  function openExchange(now) {
    const us = exchangeClock(now, "America/New_York");
    if (isUsTradingDay(us.date)) {
      const closeMin = isUsEarlyClose(us.month, us.day, us.date) ? 780 : 960;
      if (us.min >= 570 && us.min < closeMin) return { cn: false, date: us.date };
    }
    const cn = exchangeClock(now, "Asia/Shanghai");
    if (isCnTradingDay(cn.date) && ((cn.min >= 570 && cn.min < 690) || (cn.min >= 780 && cn.min < 900))) {
      return { cn: true, date: cn.date };
    }
    return null;
  }

  function activeQuoteSession(now) {
    const regular = openExchange(now);
    if (regular) {
      return { ...regular, state: "REGULAR", maxAgeMs: 180000, title: regular.cn ? "A股盘中参考" : "美股盘中参考", badge: "盘中" };
    }
    const us = exchangeClock(now, "America/New_York");
    if (isUsTradingDay(us.date)) {
      const early = isUsEarlyClose(us.month, us.day, us.date);
      if (us.min >= 240 && us.min < 570) {
        return { cn: false, date: us.date, state: "PRE", maxAgeMs: 900000, title: "美股盘前参考", badge: "盘前" };
      }
      if (!early && us.min >= 960 && us.min < 1200) {
        return { cn: false, date: us.date, state: "POST", maxAgeMs: 900000, title: "美股盘后参考", badge: "盘后" };
      }
    }
    return null;
  }

  function renderQuoteStripHtml(session, keys, now) {
    const table = session?.cn ? liveQuotes?.cn_etfs : liveQuotes?.quotes;
    return keys.map(symbol => {
      const q = table?.[symbol];
      const ts = q?.marketTime * 1000;
      if (q?.marketState !== session.state || (q.symbol && q.symbol !== symbol)
        || q.tradeDate !== session.date || !Number.isFinite(q.price) || q.price <= 0
        || !Number.isFinite(ts) || ts > now || now - ts > session.maxAgeMs) return "";
      const label = session.cn ? symbol.slice(2) : symbol === "^GSPC" ? "标普 500" : symbol.replace(/^\^/, "");
      const time = new Date(ts).toLocaleTimeString("zh-CN", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
      const tone = q.changePct > 0 ? "ok" : q.changePct < 0 ? "danger" : "";
      return `<span><small>${label} · ${time}</small><b>${session.cn ? fmt3(q.price) : fmt2(q.price)}</b>
        <small class="${tone}">${fmtPct(q.changePct)}</small></span>`;
    }).join("");
  }

  function paintLiveQuotes() {
    const now = Date.now();
    const session = liveQuotes && navigator.onLine !== false && activeQuoteSession(now);
    const cnKeys = session?.cn ? Object.keys(liveQuotes?.cn_etfs || {}).filter(k => /^(sh|sz)\d{6}$/.test(k)) : null;

    const marketHost = $("market-live");
    if (marketHost) {
      const keys = session?.cn ? cnKeys : liveSymbols;
      const html = session ? renderQuoteStripHtml(session, keys, now) : "";
      const h2 = marketHost.querySelector?.("h2");
      if (h2 && session) h2.textContent = session.title;
      marketHost.hidden = !html;
      const lp = $("live-prices");
      if (lp) lp.innerHTML = html || "";
    }

    const todayHost = $("today-live");
    if (todayHost) {
      const keys = session?.cn ? cnKeys.slice(0, 4) : todayLiveSymbols;
      const html = session ? renderQuoteStripHtml(session, keys, now) : "";
      const titleEl = $("today-live-title");
      if (titleEl && session) titleEl.textContent = session.title;
      todayHost.hidden = !html;
      const tlp = $("today-live-prices");
      if (tlp) tlp.innerHTML = html || "";
    }
  }

  function needsQuotes(now) {
    return now - Date.parse(state.snapshot?.updated || state.snapshot?.checked || "") > 180000;
  }

  async function checkLiveQuotes(force = false) {
    if (document.hidden) return false;
    const now = Date.now();
    const session = activeQuoteSession(now);
    if (navigator.onLine === false || (!force && !needsQuotes(now)) || !session) {
      liveQuotes = null;
      paintLiveQuotes();
      return false;
    }
    paintLiveQuotes();
    if (!force && now - lastQuoteCheck < 60000) return false;
    lastQuoteCheck = now;
    const request = ++quoteRequest;
    try {
      const apiBase = window.wealthCloudSync?.apiBase?.() || "https://otterwealth.win";
      const res = await fetch(apiBase + "/api/live-quotes?symbols=" + liveSymbols.join(",") + "&cn=1", {
        cache: "no-store", credentials: "omit", redirect: "error", signal: AbortSignal.timeout?.(15000),
      });
      const data = res.ok && await res.json();
      if (request !== quoteRequest) return false;
      const active = activeQuoteSession(Date.now());
      if (data?.ok === true && navigator.onLine !== false && active?.date === session.date &&
          active.state === session.state && active.cn === session.cn) {
        const prior = liveQuotes;
        liveQuotes = data;
        const keys = active.cn ? Object.keys(data.cn_etfs || {}).filter(k => /^(sh|sz)\d{6}$/.test(k)) : liveSymbols;
        if (renderQuoteStripHtml(active, keys, Date.now())) {
          paintLiveQuotes();
          return true;
        }
        liveQuotes = prior;
      }
    } catch {
      // The last valid tick can remain on screen until it expires.
    }
    paintLiveQuotes();
    return false;
  }

  async function manualRefreshAll() {
    if (navigator.onLine === false) return { snapshotOk: false, quotesOk: false, remoteVaultNewer: false };
    try {
      const reg = await navigator.serviceWorker?.getRegistration?.();
      reg?.update?.().catch(() => {});
    } catch {}
    const beforeVaultTime = Date.parse(getVaultMeta().updatedAt || "") || 0;
    const vaultTask = window.wealthVault?.fetchRemoteEnvelope?.(true).catch(() => null);
    const [verified, quotesOk] = await Promise.all([checkManifest(true), checkLiveQuotes(true)]);
    const snapshotOk = Boolean(verified && !weeklyIssue(state.snapshot));
    await vaultTask;
    const st = getVaultMeta();
    const remoteTime = Date.parse(st.remoteUpdatedAt || "") || 0;
    const remoteVaultNewer = Boolean(st.unlocked && st.remoteOrigin === "cloud" && remoteTime > beforeVaultTime);
    if (st.unlocked) renderApp();
    syncSnapshotTime();
    return { snapshotOk, quotesOk, remoteVaultNewer };
  }

  function startFreshness() {
    if (location.protocol === "file:") return;
    const wake = () => { checkManifest(); checkLiveQuotes(); };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    window.addEventListener("online", () => { checkManifest(true); checkLiveQuotes(); });
    window.addEventListener("offline", () => { liveQuotes = null; paintLiveQuotes(); });
    setInterval(checkManifest, 300000);
    setInterval(() => { refreshGateDisplay(); checkLiveQuotes(); }, 60000);
    wake();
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
      const hadController = Boolean(navigator.serviceWorker.controller);
      let swReloading = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!hadController || swReloading) return;
        swReloading = true;
        showToast("Easy赚 已更新至最新版，正在刷新…", 2000);
        setTimeout(() => location.reload(), 650);
      });
      navigator.serviceWorker.register("./sw.js").then((reg) => {
        reg?.update?.().catch(() => {});
      }).catch(() => {});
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
    loadPublicData(false).then(startFreshness);
  }

  // The public collector computes the core snapshot with this exact engine.
  if (typeof document === "undefined" && typeof module === "object" && module.exports) {
    module.exports = {computeV32Stats, buildKellyModel, v32Card};
    return;
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
