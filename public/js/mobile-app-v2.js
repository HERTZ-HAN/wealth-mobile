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

  // 手机端白话小课堂知识库（点击 ? 底部轻抽屉即看）
  const GLOSSARY_CARDS = {
    vol20: {
      title: "20 日年化波动率（30% 红线）",
      plain: "衡量最近约一个月（20 个交易日）美股每天上蹿下跳有多剧烈。低于 30% 说明风浪可控，适合谈杠杆；≥30% 说明剧烈震荡，加杠杆会白交高额“方差税”。",
      origin: "V3.2 40 年因果架构与方差拖累公式（½L²σ²）。",
      meaning: "帮助你心安理得地在暴跌暴涨期空仓融资，而不是在最危险时情绪化冲进去。",
      validity: "在极端股灾初期非常灵敏；代价是在急跌转V反最初几天会稍微滞后，但长期极大避免强平与深套。",
    },
    dev200: {
      title: "距 200 日均线（趋势强弱尺）",
      plain: "把今天的收盘价和过去大约一年的平均成交价（MA200）对比：站上 +2% 叫趋势强，±2% 之间是缓冲带，跌到年线下方通常属于偏弱防守区。",
      origin: "经典趋势跟踪规则叠加 V3.2 的 ±2% 迟滞缓冲带（防假突破反复打脸）。",
      meaning: "注意：即使价格在年线下方（负数），只要符合“跌超 10% + 站上上扬的 20 日线”，也可能触发「均线下修复」条款——两者不是一回事。",
      validity: "最擅长躲开 2000/2008/2022 式长熊；在横向拉锯市里偶尔会出现短期反复摩擦。",
    },
    repair: {
      title: "什么是「均线下修复」条款？",
      plain: "当纳指从历史高点已经跌了 10% 以上，同时价格重新站上 20 日线且 20 日线开始向上翘头时，即便还没涨回 200 日年线，也允许在波动率 <30% 后提前试水修复档。",
      origin: "V3.2 40 年 71 轮回测中赔率最高的击球区间（修复档历史胜率明显高于高位追涨）。",
      meaning: "它不是“站上 +2% 趋势强”，而是大跌退潮后的右侧早班车，所以必须配严格的双灯与波动率闸门。",
      validity: "仅当 20 日波动率真降到 30% 以下且双灯可用时生效，高波期绝不抢跑。",
    },
    baa10y: {
      title: "信用利差 BAA10Y（企业债温度计）",
      plain: "穆迪 Baa 级（偏边缘投资级）公司债利率减去 10 年美国国债利率的差值。它变高说明市场开始担心公司还不起债了。",
      origin: "FRED 官方公开序列 BAA10Y；V3.2 监控近 20 个观测是否猛涨 ≥+0.25pp。",
      meaning: "若利差暴涨亮红灯，新开融资自动降档 20pp（如 65%→45%）；若数据拉取失败会诚实标「待核/滞后」，绝不假装绿灯。",
      validity: "对系统性信用危机（如 2008/2020）极其敏锐；通常比股价暴跌略滞后 1–2 个交易日更新。",
    },
    nfci: {
      title: "芝加哥联储金融条件指数 NFCI",
      plain: "打包衡量美国货币市场、债券、股市和银行信贷松紧程度的综合指标。小于 0 表示金融水池宽松好借钱，持续走高说明市场在偷偷抽水。",
      origin: "芝加哥联邦储备银行每周五更新（2011 年后公开发布）。",
      meaning: "近 8 周上行 ≥+0.12 亮红灯，与 BAA10Y 构成双灯防线，挡住流动性冻结大熊。",
      validity: "周频发布（比日频慢几天），专门防中期宏观收紧，不适合盯短线涨跌。",
    },
    cn_premium: {
      title: "场内纳指 QDII 估算溢价率",
      plain: "你在 A 股花真金白银买场内纳指 ETF 的成交价，比它背后那篮子美股真实价值贵了多少百分点。比如 +14% 就意味着你多掏了 14% 的“抢购门票费”。",
      origin: "严格同刻对齐公式：只用严格早于报价日的官方净值、美股收盘与汇率滚动推算，绝不混入未发生的夜盘涨幅。",
      meaning: "买 6 只纳指 ETF 追踪的是同一个指数，横向挑低费率里溢价最便宜的，买进去那一刻就直接省下好几个百分点！",
      validity: "当外汇额度放开或情绪降温时，高溢价会快速压缩回吐，形成“美股涨、场内ETF却亏钱”的双杀风险。",
    },
    bayes_ev: {
      title: "贝叶斯收缩 EV（给小样本挤水分）",
      plain: "把当前环境的小样本平均收益，按样本厚度往几十年长期平均拉回一点，得出更靠谱的真实期望。",
      origin: "统计学 James-Stein 收缩定理与 Black-Litterman 思想，防止买方看到几次偶然连赢就重仓盲冲。",
      meaning: "空心圈 ○ 是原始小样本均值，实心圆 ● 是收缩后的期望；样本越少，拉回幅度越大。",
      validity: "在高噪音金融市场极其有效；代价是在极罕见的结构大拐点初期会略偏保守。",
    },
    omega_ratio: {
      title: "Omega 欧米伽比率 Ω(0)",
      plain: "把正收益的加权贡献除以负收益加权贡献的绝对值。Ω 大于 1 表示样本期望为正，仍需结合尾部亏损判断。",
      origin: "Keating & Shadwick (2002)，比夏普比率更能捕捉暴涨暴跌肥尾。",
      meaning: "把两融、现货建仓、半导体三个不同风格账户放在同一把尺子上直观横向对比。",
      validity: "适合衡量不对称收益；仍基于历史分布，需配合估值与宏观共同判断。",
    },
    neff_conf: {
      title: "有效独立样本 Neff 与置信条",
      plain: "剔除时间重叠后，历史上真正独立发生过的次数。信号格越满越扎实（4 格高置信 / 1 格小样本）。",
      origin: "Newey-West / Hansen-Hodrick 重叠窗口自相关修正——每周滚动算 1 年收益，相邻两周有 51 周是重复的。",
      meaning: "拆穿“上千周回测很稳”的假象：1,405 周其实只相当于约 27 个独立年份。",
      validity: "几乎人人必备的防坑排雷针，能过滤掉大量虚假高胜率。",
    },
    tail_ratio: {
      title: "尾部分位比 Tail（P80 / |P20|）",
      plain: "拿“前 20% 顺风时赚多少（P80）”除以“最倒霉 20% 会亏多少（|P20|）”。超过 2x 说明涨起来空间明显大过跌下去的坑。",
      origin: "非参数不对称风险尺（抗极值干扰）。",
      meaning: "平均数会被一两次大牛拉高，用分位数说话更能提前做心理建设。",
      validity: "无法覆盖比 20% 更罕见的百年黑天鹅，极端情景须配合 CVaR10 查看。",
    },
    mahalanobis_rbp: {
      title: "马氏距离连续核 RBP",
      plain: "过去挑最像的 6 个历史年份容易被偶然小样本忽悠；马氏距离连续核把 40 年全部历史请进陪审团，按去共线后的真实相似度连续打权重。",
      origin: "State Street Associates（Mark Kritzman）相关性预测框架（2020–2023）。",
      meaning: "30 年滚动盲测证实：它的真正强项是预测未来 120 日最大回撤和暴跌概率，而非精确报点涨幅。",
      validity: "先例稀疏（高动荡）时误差会翻倍，请务必同时看上方可靠性徽章。",
    },
    turbulence: {
      title: "动荡度（Turbulence）可靠度徽章",
      plain: "衡量“今天这个市场组合在历史上有多罕见”。如果动荡度飙到 90% 以上，说明处于史无前例盲区，历史拟合结果要打折看。",
      origin: "Kritzman & Li (2010) 金融动荡度指标（常态均值 = 1.0）。",
      meaning: "绿灯可靠可以多参考；红灯盲区时严禁凭历史均值抄底或加杠杆，老实守右侧规则。",
      validity: "高可靠与低可靠盲区的样本外预测误差相差逾 2 倍，区分度极强。",
    },
    ergodicity_drag: {
      title: "几何复利 g(L) 与杠杆方差税",
      plain: "先跌 50% 再涨 50%，算术平均是 0%，真钱却亏了 25%！波动越猛、杠杆越高，这种隐形复利损耗（½L²σ²）按平方暴涨。",
      origin: "Ed Thorp 与遍历性经济学（Ergodicity Economics）。",
      meaning: "解释了为何高波动期 0% 空仓融资是复利最高的最优解——不是保守，而是拒绝交天价方差税。",
      validity: "连续公式还没算隔夜跳空和强平线，真实高杠杆尾部风险比曲线更陡峭。",
    },
    fractional_kelly: {
      title: "半凯利安全带（防误用说明）",
      plain: "理论满油门（全凯利）稍微估错一点就会腰斩；半凯利只踩一半油门。但它只适合当“≥30% 高波禁开闸门”。",
      origin: "40 年预注册两融实证（2026-12-18）已证伪“按半凯利周周微调仓位”。",
      meaning: "解锁（Vol <30%）后不要用半凯利乱砍 25%–30% 的黄金修复仓位，也绝不突破 65%/75% 固定上限！",
      validity: "用来止损防高波绝佳，用来动态择时加杠杆反而会踩坑。",
    },
    grinold_kroner: {
      title: "Grinold-Kroner 5 年供给侧估值锚",
      plain: "不靠猜K线，把未来 5 年年化回报拆成 3 块实在积木：① 分红回购现金；② 盈利增长；③ 估值向历史中枢回归的顺/逆风，再减去 10 年美债利率算性价比（ERP）。",
      origin: "Barclays Global Investors (2002)，全球主流资管长期假设底座。",
      meaning: "帮你分清“眼下是便宜货还是透支泡沫”，看清高利率到底压制了多少估值空间。",
      validity: "3–7 年中长期方向很靠谱；但对未来 3–6 个月短线择时几乎无效。",
    },
    option_vrp: {
      title: "期权隐含曲面与波动剪刀差（VRP）",
      plain: "对比“过去 20 天刚摔完的实际波动（RV20）”与“期权大资金定出的未来 30 天波动（等效 IV）”，看看机构是在吓破胆抢保险，还是已在押注风浪退潮。",
      origin: "VIX / VIX3M 期限结构与方差风险溢价（VRP）理论。",
      meaning: "若刚暴跌完 RV20 很高，但 VIX/VIX3M < 1 未倒挂、VVIX 冷静且 30D IV 明显更低，往往暗示最恐慌高潮已过——不过仍须等实测波动跌破 30% 再出手。",
      validity: "对 1–3 个月波动率走向很敏感，但防不住突发黑天鹅新闻。",
    },
    babe_ruth: {
      title: "71 轮 Babe Ruth 右尾瀑布图",
      plain: "把 40 年 71 轮融资从最惨到最牛排一排：左边细短红柱是小亏止损保费，右边少数金绿大柱吃掉了绝大部分净超额收益。",
      origin: "Michael Mauboussin《Babe Ruth 效应》：全垒打之王同时也是三振王，靠赔率不靠高胜率。",
      meaning: "治好“连亏两三轮就想弃用系统”的心病——大牛来时绝不恐高提前下车砍断右尾。",
      validity: "趋势策略百年稳固结构；前提是不被情绪洗出局。",
    },
    scissors: {
      title: "SMH / QQQ 回撤剪刀差",
      plain: "半导体 ETF（SMH）距年内高点的回撤，比纳指 100（QQQ）多摔了多少个百分点。数字越大，说明芯片跌得比科技大盘狠得多。",
      origin: "行业 Beta 与拥挤度去杠杆观测指标（历史约 1.5x Beta）。",
      meaning: "用来衡量芯片板块情绪是否出清到位；20% 扁平税下切忌因为剪刀差扩大就盲目卖浮盈 QQQ 换仓。",
      validity: "仅作周期位置观察，买点仍须等 5 项右侧门槛全部达标。",
    },
    eco_radar: {
      title: "4 支柱 26 年周期生态雷达",
      plain: "综合打分半导体当前处于健康还是高危（0–100 分，≥60 红线）：① 投资级信用金融；② 波动物理与期权；③ 全链 13 龙头宽度；④ 实体芯片周期。",
      origin: "26.3 年无幸存者偏差回测（深跌落回绿区后踩雷率极低）。",
      meaning: "帮你分清是“健康周期洗盘”还是“产业/信用连环崩盘”，提高拿稳底仓的定力。",
      validity: "综合观察仪，不替代 SMH 5 项右侧买卖门槛。",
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
    execSub: "entry",        // entry | v32 | semi | journal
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
    replayLoaded: false,
    replayLoading: false,
    deferredInstall: null,
    toastTimer: null,
  };

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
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
      if (!ok || state.tab !== "exec" || state.execSub !== "entry" || getActiveEntryOwner() !== effectiveScope || !$("sheet-backdrop").inert) {
        if (state.tab === "exec" && state.execSub === "entry") renderApp();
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
          actionTitle = "卖券还款结清";
          reason = "V2 周检关闭，按纪律清偿全部融资本息，盈利份额并入底仓。";
        } else {
          actionTitle = "不动融资（仅持底仓）";
          const volWhy = weekly.vol_ok === false ? `波动率 ${fmtPct(weekly.volatility, false, 1)} 触及 30% 红线` : "趋势跌破持有线且未触发修复";
          reason = `${volWhy}，暂停融资杠杆，正常持有现货底仓等待波动回落。`;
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

  function computeEntryContext(scope = null) {
    const qm = state.snapshot?.qqqm_system || {};
    const dh = qm.data_health || {};
    const core = qm.qqqm || {};
    const lock = qm.weekly_lock || {};
    const live = qm.live_preview || {};
    const cn = qm.cn_etfs || {};
    const cnItems = Array.isArray(cn.items) ? cn.items : [];
    const { store, book } = ensureQqqmStore(scope);
    const isRmb = book.market === "cn_etf_rmb";

    const pickedCn = isRmb
      ? (cnItems.find((x) => x.code === book.etfCode) || cnItems.find((x) => x.is_cheapest) || cnItems.find((x) => x.tradable) || cnItems[0] || null)
      : null;
    const cheapestCn = cnItems.find((x) => x.is_cheapest && x.tradable) || cnItems.find((x) => x.low_fee && x.tradable) || null;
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
    const marketToday = isRmb ? bjTodayIso() : new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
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
      ? `${lastSwitchDate.slice(5)} 由防守切回绿灯（距上笔已满 ${tdSinceLastFillAtSwitch}≥${stepDays} 交易日），第 ${doneN + 1} 笔将于 ${switchNextDate} 衔接执行（非漏单）`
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
      regimeLabel: isPaused ? "数据核验暂停" : (isDefense ? "防守 · 24周 7笔" : "顺风 · 6周 4笔"),
      regimeTone: isPaused ? "danger" : (isDefense ? "warn" : "ok"),
      regimeBrief: isPaused
        ? "宏观双灯或核心行情数据待核验，按 Fail-Closed 暂停自动排期，历史成交完整保留。"
        : (isDefense
          ? "跌破年线防守线或触发保护，拉长至 24 周按月慢接（首笔 16%，此后每 20 交易日 14%），余钱放短债吃息。"
          : "年线与双灯顺风，按 6 周分 4 笔双周等额建仓（每 10 交易日 25%）。"),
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
        `场内比价：最便宜为 ${ctx.cheapestCn.code} ${ctx.cheapestCn.name}（¥${fmt3(ctx.cheapestCn.price)}，估算溢价 ${fmtPct(ctx.cheapestCn.est_prem_pct, true, 2)}${saveTxt}，费率 ${ctx.cheapestCn.fee_pct}%）`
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
    const confBars = neff >= 20 ? 4 : neff >= 10 ? 3 : neff >= 5 ? 2 : 1;
    const confLabel = confBars === 4 ? "高置信" : confBars === 3 ? "中高置信" : confBars === 2 ? "中置信" : "小样本";
    return {
      isFullBase, nRaw: bucket.nRaw || neff, nRawUnit: bucket.nRawUnit || "轮",
      neff: Number(neff.toFixed(1)), neffUnit: bucket.neffUnit || "轮",
      shrinkWeight: Number(w.toFixed(3)), confBars, confLabel,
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
    const dev200 = Number(latest.deviation);
    const vol20 = Number(latest.volatility);
    const v32State = latest.state || "";

    // 1. 账户 A · 两融 V3.2
    const v32Prior = { ev: 5.06, wr: 59.2, avgWin: 10.65, avgLoss: -3.02, muPos: 6.30, muNeg: 1.24, p20: -2.9, p50: 0.85, p80: 12.3 };
    let v32Regime = "等待周检读数", v32Action = "周中不动手，等待周五美股收盘确认开关。", v32Tone = "plain", v32OptionA = false;
    let v32Bucket = { ...v32Prior, nRaw: 71, neff: 71, nRawUnit: "轮", neffUnit: "独立轮", isFullBase: true };

    if ((Number.isFinite(vol20) && vol20 >= 30) || v32State === "关") {
      const hv = Number.isFinite(vol20) && vol20 >= 30;
      v32Regime = hv ? `高波防守 (Vol ${vol20.toFixed(1)}%)` : `均线下偏弱 (${fmtPct(dev200, true, 1)})`;
      v32Action = "保持 0% 融资只拿现货底仓，等 Vol <30% 且站上新开/修复线再动。";
      v32Tone = "danger";
    } else if (v32State === "可开" && Number.isFinite(dev200) && dev200 >= 12) {
      v32Regime = `高位追涨区 (偏离 +${dev200.toFixed(1)}% · 选项A)`;
      v32Action = "空仓新开可按选项 A 主动收手只开 35% 半档试探（已持仓不减）。";
      v32Tone = "warn";
      v32OptionA = true;
      v32Bucket = { ev: 0.50, wr: 47.1, avgWin: 4.76, avgLoss: -3.29, muPos: 2.24, muNeg: 1.74, p20: -3.6, p50: -0.45, p80: 3.1, nRaw: 17, neff: 17, nRawUnit: "轮", neffUnit: "独立轮", isFullBase: false };
    } else if (v32State === "可开" && (latest.repair || (Number.isFinite(dev200) && dev200 < 0))) {
      v32Regime = `急跌修复高赔率区 (${fmtPct(dev200, true, 1)})`;
      v32Action = "按 V3.2 修复档位果断执行（双灯绿 75% / 红 55%）。";
      v32Tone = "ok";
      v32Bucket = { ev: 7.85, wr: 75.0, avgWin: 10.78, avgLoss: -0.93, muPos: 8.08, muNeg: 0.23, p20: -0.2, p50: 1.24, p80: 14.0, nRaw: 20, neff: 20, nRawUnit: "轮", neffUnit: "独立轮", isFullBase: false };
    } else if (v32State) {
      v32Regime = `常规趋势区间 (${fmtPct(dev200, true, 1)})`;
      v32Action = v32State === "持有不新开" ? "已在车上继续持有；尚未融资保持 0% 等待。" : "按 V3.2 趋势档位执行（双灯绿 65% / 红 45%）。";
      v32Tone = "ok";
      v32Bucket = { ev: 4.99, wr: 63.6, avgWin: 9.70, avgLoss: -3.25, muPos: 6.17, muNeg: 1.18, p20: -2.2, p50: 1.79, p80: 12.8, nRaw: 44, neff: 44, nRawUnit: "轮", neffUnit: "独立轮", isFullBase: false };
    }
    const v32Viz = { ...applyBayesianShrinkage(v32Bucket, v32Prior, 10), tone: v32Tone, rangeMin: -12, rangeMax: 22, dev200, vol20, optionAActive: v32OptionA, rulerPct: Number.isFinite(dev200) ? Math.max(4, Math.min(96, ((dev200 + 15) / 35) * 100)) : 50, rulerLabels: ["−15%修复", "0%年线", "+12%选项A线", "+20%过热"] };

    // 2. 账户 B · 建仓 V3.3（QQQM / 国内纳指 ETF）
    const qSys = snapshot?.qqqm_system || {};
    const qOdds = Number(qSys.towers?.odds_score);
    const qReg = qSys.live_preview?.regime || qSys.towers?.regime || {};
    const qMode = qReg.code || (qReg.id === "defense_24w" ? "R" : qReg.id === "normal_6w" ? "G" : "");
    const qPrior = { ev: 12.28, wr: 78.8, avgWin: 21.33, avgLoss: -21.34, p20: -1.2, p50: 14.4, p80: 28.2 };
    let qRegime = "待刷新", qAction = "有新闲钱按周五锁定节奏纯时间买入，不猜底。", qTone = "plain";
    let qBucket = { ...qPrior, nRaw: 1405, neff: 27.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: true };

    if (qMode === "G") {
      qRegime = `绿灯顺风 (6周4笔${Number.isFinite(qOdds) ? ` · 赔率${qOdds.toFixed(0)}` : ""})`;
      qAction = "快买：首笔 25%，此后每 10 交易日买 25%。";
      qTone = "ok";
      qBucket = { ev: 18.36, wr: 86.8, avgWin: 23.33, avgLoss: -14.39, p20: 4.2, p50: 20.0, p80: 29.3, nRaw: 736, neff: 14.2, nRawUnit: "周", neffUnit: "独立年", isFullBase: false };
    } else if (qMode === "R" && Number.isFinite(qOdds) && qOdds >= 65) {
      qRegime = `防守深跌高赔率 (赔率 ${qOdds.toFixed(1)})`;
      qAction = "按月慢买（首笔 16%，每 20 交易日 14%），余钱吃短债息。";
      qTone = "warn";
      qBucket = { ev: 12.30, wr: 71.9, avgWin: 27.33, avgLoss: -26.19, p20: -17.0, p50: 20.2, p80: 35.5, nRaw: 235, neff: 4.5, nRawUnit: "周", neffUnit: "独立年", isFullBase: false };
    } else if (qMode === "R" && Number.isFinite(qOdds) && qOdds < 45) {
      qRegime = `防守高位破位 (赔率 ${qOdds.toFixed(1)})`;
      qAction = "严守 24 周按月慢接，绝不提前打光子弹。";
      qTone = "danger";
      qBucket = { ev: -0.43, wr: 66.3, avgWin: 12.65, avgLoss: -26.15, p20: -20.2, p50: 5.3, p80: 14.4, nRaw: 347, neff: 6.7, nRawUnit: "周", neffUnit: "独立年", isFullBase: false };
    } else if (qMode === "R") {
      qRegime = `防守中度回调${Number.isFinite(qOdds) ? ` (赔率 ${qOdds.toFixed(1)})` : ""}`;
      qAction = "按月慢买稳步建仓，待站稳 MA200−2% 且双灯绿切回 6 周。";
      qTone = "warn";
      qBucket = { ev: 14.29, wr: 80.5, avgWin: 20.88, avgLoss: -12.85, p20: 3.5, p50: 15.8, p80: 31.4, nRaw: 87, neff: 3.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: false };
    } else if (qMode === "P") {
      const pCode = qSys.weekly_lock?.daily_preview_code;
      const pNote = pCode === "G" ? "日频参考绿灯" : pCode === "R" ? "日频参考防守" : "待双灯恢复";
      qRegime = `核验中 · 基准先验（${pNote}）`;
      qAction = `宏观双灯或核心数据待核验，按 Fail-Closed 暂缓自动切档${Number.isFinite(qOdds) ? `（当前赔率参考 ${qOdds.toFixed(1)}）` : ""}，下表暂列全期基准先验。`;
      qTone = "warn";
    }
    const qViz = { ...applyBayesianShrinkage(qBucket, qPrior, 6), tone: qTone, rangeMin: -36, rangeMax: 48, oddsScore: qOdds, rulerPct: Number.isFinite(qOdds) ? Math.max(4, Math.min(96, qOdds)) : 50, rulerLabels: ["0 高位破位", "45 分界", "65 深跌区", "100"] };

    // 3. 账户 B · SMH（20% 税口径）
    const sm = snapshot?.semiconductor?.metrics || {};
    const sSig = snapshot?.semiconductor?.signal?.state || "";
    const sDev = Number(sm.dev200);
    const sDd = Number(sm.dd_252 ?? sm.dd_ath);
    const sVol = Number(sm.vol20);
    const sPrior = { ev: 19.61, wr: 68.7, avgWin: 36.80, avgLoss: -18.12, muPos: 25.28, muNeg: 5.67, p20: -8.9, p50: 18.2, p80: 47.4 };
    let sRegime = "待刷新", sAction = "20% 扁平税下低换手持有，蓝灯仅动账户外新钱。", sTone = "plain";
    let sBucket = { ...sPrior, nRaw: 1228, neff: 25.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: true };

    if (Number.isFinite(sVol) && sVol >= 45 && Number.isFinite(sDd) && sDd <= -25) {
      sRegime = `深跌高波踩踏 (波 ${sVol.toFixed(0)}%)`;
      sAction = "保留底仓，等待波动率低于 45% 且蓝灯亮起。";
      sTone = "warn";
      sBucket = { ev: 29.47, wr: 71.4, avgWin: 55.95, avgLoss: -36.64, muPos: 39.95, muNeg: 10.48, p20: -35.2, p50: 41.7, p80: 66.2, nRaw: 112, neff: 6.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: false };
    } else if (Number.isFinite(sDev) && sDev >= 40) {
      sRegime = `极端泡沫区 (+${sDev.toFixed(1)}%)`;
      sAction = "若仓位超家庭安全红线，可为控风险削峰回安全线。";
      sTone = "danger";
      sBucket = { ev: 13.49, wr: 62.7, avgWin: 31.08, avgLoss: -16.09, muPos: 19.49, muNeg: 6.00, p20: -16.0, p50: 6.2, p80: 43.6, nRaw: 51, neff: 6.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: false };
    } else if (sSig === "blue") {
      sRegime = `深跌企稳蓝灯 (波 ${sVol.toFixed(0)}%)`;
      sAction = "仅用账户外新钱分批捡便宜，严禁卖浮盈 QQQ 换仓。";
      sTone = "ok";
      sBucket = { ev: 27.88, wr: 79.7, avgWin: 41.68, avgLoss: -26.26, muPos: 33.22, muNeg: 5.33, p20: 0.0, p50: 30.3, p80: 57.2, nRaw: 64, neff: 6.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: false };
    } else if (Number.isFinite(sDev) && sDev >= 5) {
      sRegime = `主升巡航区 (+${sDev.toFixed(1)}%)`;
      sAction = "拿住不卖，切勿在 +5%~+30% 中途减仓白交 20% 税。";
      sTone = "ok";
      sBucket = { ev: 21.00, wr: 69.2, avgWin: 36.40, avgLoss: -13.60, muPos: 25.19, muNeg: 4.19, p20: -6.4, p50: 22.0, p80: 46.2, nRaw: 613, neff: 20.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: false };
    } else if (Number.isFinite(sDev)) {
      sRegime = `均线下磨底 (${sDev.toFixed(1)}%)`;
      sAction = "稳拿底仓不瞎动，等待波动率与均线企稳信号。";
      sTone = "plain";
      sBucket = { ev: 15.89, wr: 66.7, avgWin: 35.01, avgLoss: -22.40, muPos: 23.35, muNeg: 7.46, p20: -13.0, p50: 13.6, p80: 43.5, nRaw: 490, neff: 20.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: false };
    }
    const sViz = { ...applyBayesianShrinkage(sBucket, sPrior, 6), tone: sTone, rangeMin: -46, rangeMax: 78, dev200: sDev, vol20: sVol, rulerPct: Number.isFinite(sDev) ? Math.max(4, Math.min(96, ((sDev + 25) / 75) * 100)) : 50, rulerLabels: ["−25%深跌", "+5%主升", "+40%极热", "+50%"] };

    return [
      { id: "v32", account: "账户 A · 两融 V3.2", horizon: "单轮超额 EV", regime: v32Regime, action: v32Action, viz: v32Viz },
      { id: "qqqm", account: "账户 B · 纳指建仓 V3.3", horizon: "1年期望 EV", regime: qRegime, action: qAction, viz: qViz },
      { id: "smh", account: "账户 B · 半导体 SMH", horizon: "1年期望 EV", regime: sRegime, action: sAction, viz: sViz },
    ];
  }

  function buildForwardMarketLens(snapshot) {
    const qFwd = snapshot?.forward_valuation?.markets?.find?.((m) => m.symbol === "QQQ") || null;
    const fwdHist = Array.isArray(qFwd?.history) ? qFwd.history : [];
    const latestFwd = fwdHist.at(-1) || {};
    const fwdPe = Number(qFwd?.pe ?? latestFwd.pe);
    const rank5y = Number(qFwd?.rank5y ?? latestFwd.rank5y);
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
      let tone = "plain", regime = "估值合理中性带";
      if ((Number.isFinite(rank5y) && rank5y <= 15) || reprice5y >= 2.5) { tone = "ok"; regime = "低估安全垫 · 修复顺风"; }
      else if ((Number.isFinite(rank5y) && rank5y >= 80) || reprice5y <= -2.5) { tone = "danger"; regime = "估值透支区 · 回归逆风"; }
      valuation = { fwdPe, rank5y, fullMedian, median5y, peTarget, cashYield, epsGrowth, reprice5y, expected5y, earningsYield, rf10y, erp5y, tone, regime };
    }

    const vs = snapshot?.vol_stress || {};
    const vix = Number(vs?.series?.vix?.value);
    const vix3m = Number(vs?.series?.vix3m?.value);
    const vvix = Number(vs?.series?.vvix?.value);
    const ratio = Number.isFinite(Number(vs?.ratio)) ? Number(vs.ratio) : (Number.isFinite(vix) && Number.isFinite(vix3m) && vix3m > 0 ? Number((vix / vix3m).toFixed(3)) : null);
    const qqq = snapshot?.readings?.QQQ || {};
    const rv20 = Number(qqq.history?.at(-1)?.volatility ?? qqq.weekly?.at(-1)?.volatility);

    let options = null;
    if (Number.isFinite(vix)) {
      const ivQqq30 = Number((vix * 1.25).toFixed(1));
      const ivQqq90 = Number.isFinite(vix3m) ? Number((vix3m * 1.25).toFixed(1)) : null;
      const volSpread = Number.isFinite(rv20) ? Number((ivQqq30 - rv20).toFixed(1)) : null;
      const inverted = ratio !== null && ratio >= 1.0;
      let tone = "plain", regime = "期权正常保险溢价期";
      if ((ratio !== null && ratio >= 1.05) || (Number.isFinite(vvix) && vvix >= 115) || vix >= 32) { tone = "danger"; regime = "近月恐慌抢险倒挂"; }
      else if (Number.isFinite(rv20) && rv20 >= 30 && volSpread !== null && volSpread <= -8 && !inverted) { tone = "ok"; regime = "押注风浪退潮 (负VRP)"; }
      else if (vix < 15 && (volSpread === null || volSpread >= 2)) { tone = "warn"; regime = "低波自满区 (防突发)"; }
      options = { vix, vix3m, vvix, ratio, rv20: Number.isFinite(rv20) ? Number(rv20.toFixed(1)) : null, ivQqq30, ivQqq90, volSpread, inverted, tone, regime };
    }
    return { valuation, options };
  }

  function buildKellyModel(snapshot, lens, scenario = "live") {
    const qqq = snapshot?.readings?.QQQ || {};
    const liveVolPct = Number((Number(qqq.history?.at(-1)?.volatility ?? qqq.weekly?.at(-1)?.volatility) || 22.0).toFixed(1));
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
    const statusBadge = tone === "danger" ? "高波方差税倒挂 · 最优 0%" : tone === "warn" ? "过渡区 · 解锁仍守 65/75" : "低波甜蜜区 · 65/75 占优";
    return { scenario, liveVolPct, optVolPct, calmVolPct, volPct, muPct, ratePct, fullKellyL: Number(fullKellyL.toFixed(2)), halfKellyMarginPct, safeCapPct, tiers, curve, tone, statusBadge };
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
          <button type="button" id="today-mask-btn" aria-pressed="${masked}" aria-label="${masked ? "显示敏感金额" : "隐藏敏感金额"}">${icon(masked ? "eyeOff" : "eye", 15)} <span>${masked ? "显示" : "隐身"}</span></button>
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
          <span>回本进度（现价 $${fmt2(sm.close)} / 成本 ${maskAmt("$" + fmt2(sm.avgCost))}）</span>
          <span>${sm.toBreakevenPct > 0 ? `距回本 +${sm.toBreakevenPct.toFixed(1)}%` : "已站上成本线"}</span>
        </div>
        ${progress(costProgress)}
      ` : `<div class="owner-return split"><span>现价 $${fmt2(sm.close)} · 卖点 1 $${fmt2(sm.sell1)}</span><span>未设成本</span></div>`}
      <div class="owner-links split"><span>账户 A · ${acct} · ${count} 本账本 · 卖点 1 $${fmt2(sm.sell1)}</span>
        ${meta.permissions.showSemi ? `<button type="button" id="today-edit-semi">调整持仓 ${icon("arrow", 14)}</button>` : ""}
      </div>
    </section>`;
  }

  function openDecisionSheet() {
    const v = computeV32Decision(state.v32Symbol);
    openSheet("本周融资判断", `${v.symbolLabel} · 周检 ${v.weekly?.date || "—"}`, `
      <div class="sheet-lead"><strong>${esc(v.capText)} · ${esc(v.actionTitle)}</strong><p>${esc(v.reason)}</p></div>
      <div class="meta-box">
        <div class="meta-row"><span>周检距 200 日线</span><strong>${fmtPct(v.weekly?.deviation)} · ${esc(v.trendMeta.label)}</strong></div>
        <div class="meta-row"><span>200 日均线</span><strong>$${fmt2(v.weekly?.ma200)}</strong></div>
        <div class="meta-row"><span>周检波动率</span><strong>${fmtPct(v.weekly?.volatility, false)} / 30%</strong></div>
        <div class="meta-row"><span>日收距 200 日线</span><strong>${fmtPct(v.close?.deviation)} · ${esc(v.closeTrendMeta.label)}</strong></div>
        <div class="meta-row"><span>日收波动率</span><strong>${fmtPct(v.close?.volatility, false)}</strong></div>
        ${v.liveEtfQuote ? `<div class="meta-row"><span>${esc(v.symbolLabel)}</span><strong>¥${fmt3(v.liveEtfQuote.price)}</strong></div>` : ""}
      </div>
      <div class="menu-list">${["vol20", "dev200", "repair", "baa10y", "nfci"].map((key) =>
        `<button type="button" class="menu-row" data-tip-key="${key}"><span>${esc(GLOSSARY_CARDS[key].title)}</span>${icon("arrow", 16)}</button>`).join("")}</div>`);
  }

  function renderTodayTab() {
    const v = computeV32Decision(state.v32Symbol);
    const sm = computeSemiSummary();
    const ctx = computeEntryContext("self");
    const meta = getVaultMeta();
    const ndx = state.snapshot?.forward_valuation?.markets?.find((x) => x.symbol === "QQQ");
    const vix = state.snapshot?.vol_stress?.series?.vix?.value ?? ctx.qm.factors?.vix;
    const rbp = state.analogs?.assets?.NDX?.mahalanobis_rbp?.horizons?.d120;
    const vol = v.weekly?.volatility;
    const isCn = ctx.isRmb;
    const next = ctx.remSchedule[0];
    const baa = v.macro?.series?.BAA10Y;
    const nfci = v.macro?.series?.NFCI;
    const macroTone = v.macro?.state === "green" ? "ok" : v.macro?.state === "red" ? "danger" : "warn";
    const volTone = !Number.isFinite(vol) ? "warn" : v.weekly?.vol_ok ? "ok" : "danger";
    const premPct = Number(ctx.pickedCn?.est_prem_pct);
    const cnHighPrem = isCn && Number.isFinite(premPct) && premPct >= 5;
    const ecoScore = Number(sm.eco?.score);
    const ecoPlain = !Number.isFinite(ecoScore) ? "生态待核" : ecoScore < 40 ? `生态健康（风险 ${fmt0(ecoScore)}/100）` : ecoScore < 60 ? `生态中性（风险 ${fmt0(ecoScore)}/100）` : `生态警戒（风险 ${fmt0(ecoScore)}/100）`;

    // 第 1 层：一句话白话总决策（无需懂任何术语也能 5 秒读懂本周动作）
    const levPart = v.tone === "danger"
      ? (v.pos.status === "held" ? "先清偿融资" : "杠杆先不开")
      : v.tone === "ok"
      ? (v.pos.status === "held" ? "继续持有现有融资" : `杠杆可开 ${v.capText}`)
      : "杠杆继续观望";
    const spotPart = ctx.isPaused
      ? "纳指数据核验中"
      : ctx.isDefense
      ? "纳指按月慢买"
      : cnHighPrem
      ? "纳指顺风但避开高溢价"
      : "纳指按表分批买";
    const semiPart = sm.sig?.state === "blue" ? "半导体可分批低吸" : sm.sig?.state === "red" ? "半导体警戒减仓" : "半导体先观望";
    const headline = `${levPart}，${spotPart}，${semiPart}`;
    const subCopy = v.tone === "danger"
      ? "美股信用底盘正常，但近期短期波动超 30% 红线，严守纪律只拿现货底仓、不加杠杆。"
      : "三账户信号已按美股最新收盘与周五锁档对齐；点开下方任意一条证据查看完整因果逻辑。";

    // 第 2 层：三条可折叠核心证据（A1 波动 / B1 信用 / C1 节奏与溢价）
    const a1Val = Number.isFinite(vol) ? `${fmtPct(vol, false, 1)}${v.weekly?.vol_ok ? " 安全" : " 超红线"}` : "待核";
    const b1Val = macroTone === "ok" ? "双灯全绿" : macroTone === "danger" ? "信用转紧" : "暂用旧值";
    const c1Tone = ctx.isPaused ? "warn" : cnHighPrem ? "warn" : ctx.isDefense ? "warn" : "ok";
    const c1Title = isCn ? "国内场内溢价与选基" : "纳指位置与建仓衔接";
    const c1Sub = isCn
      ? `${esc(ctx.pickedCn?.code || "513390")} 估算溢价 ${fmtPct(premPct, true, 2)}`
      : (ctx.isSwitchClamp ? `12-18 防守切回绿灯 · 12-21 衔接` : `QQQM 距 200 日年线 ${fmtPct(ctx.core.dev200_pct, true, 2)}`);
    const c1Val = isCn
      ? (cnHighPrem ? `偏高 ${fmtPct(premPct, true, 1)}` : fmtPct(premPct, true, 1))
      : (ctx.isDefense ? "24周慢买" : "6周顺风");

    // 紧迫行动条（有切灯触发 / 今日执行 / 已到期真实批次时置顶提示；公开版 0 笔给清晰引导）
    let urgentHtml = "";
    if (!ctx.isPaused && next && (next.isSwitchTriggered || next.isDue || next.isTodayDue)) {
      const uTitle = next.isSwitchTriggered
        ? `${next.execDate} 切灯触发 · 第 ${next.seq} 笔待执行`
        : next.isDue
        ? `${next.execDate} 已到期 · 第 ${next.seq} 笔待补打卡`
        : `今日执行 · 第 ${next.seq} 笔 ${fmtMoney(next.amount, isCn)}`;
      const uSub = `${esc(ctx.book.name)} · 约 ${fmtMoney(next.amount, isCn)}（${isCn ? `${next.lotCount} 手` : `约 ${next.wholeSh} 股`} ${esc(next.symbol)}）`;
      urgentHtml = `<button type="button" class="urgent-strip ${next.isDue ? "is-warn" : ""}" data-jump-tab="exec" data-jump-sub="entry">
        <div><strong>${esc(uTitle)}</strong><small>${esc(uSub)}</small></div>
        <span class="urgent-cta">${next.isDue ? "去补卡" : "去执行"}</span>
      </button>`;
    } else if (!meta.unlocked && ctx.fills.length === 0) {
      urgentHtml = `<button type="button" class="urgent-strip ${cnHighPrem ? "is-warn" : ""}" data-jump-tab="exec" data-jump-sub="entry">
        <div>
          <strong>${cnHighPrem ? `国内场内溢价偏高（最便宜 ${fmtPct(premPct, true, 1)}），先比价再买` : "按节奏开启你的纳指分批定投计划"}</strong>
          <small>${isCn && Number.isFinite(ctx.cn.save_vs_ref_pp) ? `当前选 ${esc(ctx.cheapestCn?.code || "513390")} 比 ${esc(ctx.cn.save_ref_code || "513100")} 立省 ${ctx.cn.save_vs_ref_pp.toFixed(2)}pp · 免注册本机保存` : "支持人民币 ETF / 美元 QQQM 双通道试算与记账"}</small>
        </div>
        <span class="urgent-cta">去建仓</span>
      </button>`;
    }

    const smPlainStatus = sm.sig?.state === "orange" ? "高波冻结 · 暂停加仓" : sm.sig?.state === "blue" ? "蓝灯企稳 · 可低吸" : sm.sig?.state === "red" ? "红灯过热 · 警惕" : (sm.sig?.badge || "观察中");
    const entryNextHint = ctx.isPaused ? "暂停排期" : next
      ? (next.isSwitchTriggered ? `切灯衔接 ${next.execDate.slice(5)}` : next.isDue ? `待补卡 ${next.execDate.slice(5)}` : ctx.fills.length === 0 ? `预演首笔 ${next.execDate.slice(5)}` : `下一笔 ${next.execDate.slice(5)}`)
      : `已完成 ${ctx.fills.length} 笔`;

    return `<div class="stack today-view">
      <!-- 第 1 层 + 第 2 层：5 秒结论先行 + 可折叠证据链 A1 / B1 / C1 -->
      <section class="card verdict-card">
        <div class="split verdict-top">
          <span class="eyebrow">本周结论先行</span>
          <button type="button" class="sub-link" id="brief-info">周检 ${esc(v.weekly?.date?.slice(5) || "—")} ${icon("info", 15)}</button>
        </div>
        <h2 class="verdict-headline">${esc(headline)}</h2>
        <p class="verdict-sub">${esc(subCopy)}</p>
        <div class="verdict-pills">
          <span class="v-pill ${v.tone}"><i></i>杠杆 ${esc(v.capText)}·${esc(v.tone === "danger" ? "不动" : v.actionTitle)}</span>
          <span class="v-pill ${cnHighPrem ? "warn" : ctx.regimeTone}"><i></i>纳指 ${esc(ctx.isDefense ? "防守24周" : "顺风6周")}${cnHighPrem ? "·高溢警惕" : ""}</span>
          <span class="v-pill ${sm.tone}"><i></i>半导体 ${esc(sm.passedCount)}/5买点</span>
        </div>

        <div class="ev-chain-head">
          <span>为什么这样决策？（点击证据展开因果）</span>
          <small>默认折叠</small>
        </div>
        <div class="ev-chain">
          <details class="ev-node">
            <summary>
              <span class="ev-code ${volTone}">A1</span>
              <span class="ev-node-title">市场波动决定杠杆开关<small>20 日波动 vs 30% 物理红线</small></span>
              <span class="ev-node-val num ${volTone}">${esc(a1Val)}</span>
              ${icon("down", 15)}
            </summary>
            <div class="ev-node-body">
              <p><strong>① 现在什么情况：</strong>QQQ 收盘 $${fmt2(v.close?.price)}，20 日年化波动 <strong>${fmtPct(vol, false, 1)}</strong>（${Number.isFinite(vol) && vol >= 30 ? `超出 30% 红线 ${(vol - 30).toFixed(1)}pp` : "位于 30% 安全区内"}），距 200 日年线 ${fmtPct(v.weekly?.deviation)}（${esc(v.trendMeta.label)}）。</p>
              ${gauge(vol, 30, 0, 55, volTone)}
              <span class="split gauge-labels"><small>0% 平稳</small><small>30% 禁开红线（右侧斜纹区）</small></span>
              <p><strong>② 过去怎么判定：</strong>40 年回测证实，波动 ≥30% 时加杠杆会被隐形“方差税”反噬，年化净复利低于纯底仓，所以系统强制 0% 融资、只拿现货底仓。</p>
              <p><strong>③ 什么时候改变：</strong>周五美股收盘 20 日波动回落至 <strong>&lt; 30%</strong>，且价格站回趋势线或触发修复条款，下周重新开放融资档位。</p>
              <div class="ev-node-links">
                <button type="button" class="text-btn" data-jump-tab="exec" data-jump-sub="v32">去两融 V3.2 ${icon("arrow", 14)}</button>
                <button type="button" class="text-btn" data-jump-tab="research" data-jump-sub="odds">看半凯利证明 ${icon("arrow", 14)}</button>
              </div>
            </div>
          </details>

          <details class="ev-node">
            <summary>
              <span class="ev-code ${macroTone}">B1</span>
              <span class="ev-node-title">宏观信用防火墙<small>企业债利差 BAA10Y · 金融条件 NFCI</small></span>
              <span class="ev-node-val num ${macroTone}">${esc(b1Val)}</span>
              ${icon("down", 15)}
            </summary>
            <div class="ev-node-body">
              <p><strong>① 现在什么情况：</strong>BAA10Y 利差 <strong>${fmtPct(baa?.value, false)}</strong>（20 日变化 ${signed(baa?.change, 2, "pp")}，红线 +0.25pp，日期 ${esc(baa?.date?.slice(5) || "—")}）；NFCI 金融条件 <strong>${signed(nfci?.value, 3)}</strong>（8 周变化 ${signed(nfci?.change, 3)}，红线 +0.12，日期 ${esc(nfci?.date?.slice(5) || "—")}）。</p>
              ${gauge(baa?.change, 0.25, -0.2, 0.36, baa?.state === "green" ? "ok" : baa?.state === "red" ? "danger" : "warn")}
              <span class="split gauge-labels"><small>BAA 20日变化</small><small>红线 +0.25pp</small></span>
              <p><strong>② 为什么看这两盏灯：</strong>2008 / 2020 等系统性大熊市前，企业债利差与金融条件往往先于大盘持续抽紧；当前双灯均温和，说明基本面未出现信贷冻结。</p>
              <p><strong>③ 什么时候改变：</strong>任一指标突破红线（BAA +0.25pp 或 NFCI +0.12）即亮红灯，现货建仓拉长至 24 周慢接，新开融资自动降档 20pp。</p>
              <div class="ev-node-links">
                <button type="button" class="text-btn" data-jump-tab="market">看行情与估值 ${icon("arrow", 14)}</button>
                <button type="button" class="text-btn" data-jump-tab="research" data-jump-sub="odds">看马氏 RBP ${icon("arrow", 14)}</button>
              </div>
            </div>
          </details>

          <details class="ev-node">
            <summary>
              <span class="ev-code ${c1Tone}">C1</span>
              <span class="ev-node-title">${esc(c1Title)}<small>${esc(c1Sub)}</small></span>
              <span class="ev-node-val num ${c1Tone}">${esc(c1Val)}</span>
              ${icon("down", 15)}
            </summary>
            <div class="ev-node-body">
              ${isCn ? `
                <p><strong>① 现在什么情况：</strong>美股原生双灯全绿且 QQQM 回到年线 −2% 缓冲带上方，节奏为 <strong>${esc(ctx.regimeLabel)}</strong>；但 A 股场内纳指 ETF 普遍存在较高溢价，当前最低的 <strong>${esc(ctx.cheapestCn?.code || "513390")} ${esc(ctx.cheapestCn?.name || "")}</strong> 估算溢价仍达 <strong>${fmtPct(ctx.cheapestCn?.est_prem_pct, true, 2)}</strong>。</p>
                <p><strong>② 为什么必须注意：</strong>追买高溢价相当于提前多付门票费，一旦限额放开溢价回吐可能跑输指数；横向挑最低溢价标的（较 ${esc(ctx.cn.save_ref_code || "513100")} 立省 <strong>${Number.isFinite(ctx.cn.save_vs_ref_pp) ? ctx.cn.save_vs_ref_pp.toFixed(2) + "pp" : "—"}</strong>）或改用美元通道能大幅减少损耗。</p>
              ` : `
                <p><strong>① 现在什么情况：</strong>QQQM 现价 <strong>$${fmt2(ctx.usdPrice)}</strong>（距 MA200 ${fmtPct(ctx.core.dev200_pct, true, 2)}），已于周五锁档为 <strong>${esc(ctx.regimeLabel)}</strong>。${ctx.switchNote ? esc(ctx.switchNote) + "。" : ""}</p>
                <p><strong>② 为什么按纯时间执行：</strong>27 年配对回测证明，防守切回绿灯且距上笔已满 10 交易日时，在下个交易日直接衔接优于重新等 10 天冷却（独立事件胜率 66.7%，均值多赚 +0.93%）。</p>
              `}
              <div class="ev-node-links">
                <button type="button" class="text-btn" data-jump-tab="exec" data-jump-sub="entry">进入纳指建仓与比价 ${icon("arrow", 14)}</button>
                <button type="button" class="text-btn" data-tip-key="cn_premium">什么是溢价率？</button>
              </div>
            </div>
          </details>
        </div>
      </section>

      ${renderOwnerCard(sm, v, meta)}
      ${urgentHtml}

      <!-- 三账户统一语言快览（去歧义、去无图例轨道条） -->
      <section class="card acct-list" aria-label="三账户状态快览">
        <button type="button" class="acct-row" data-jump-tab="exec" data-jump-sub="v32">
          <div class="acct-row-main">
            <div class="acct-row-top">
              <b>两融杠杆 <small>账户 A · V3.2</small></b>
              <strong class="num">$${fmt2(v.close?.price)}</strong>
            </div>
            <div class="acct-row-verdict">
              <span class="signal ${v.tone}">${esc(v.capText)} · ${esc(v.actionTitle)}</span>
            </div>
            <div class="acct-row-meta">
              <span>波动 ${fmtPct(vol, false, 1)}（红线 30%）</span>
              <span>距年线 ${fmtPct(v.weekly?.deviation)}</span>
            </div>
          </div>
          ${icon("arrow", 17)}
        </button>

        <button type="button" class="acct-row" data-jump-tab="exec" data-jump-sub="entry">
          <div class="acct-row-main">
            <div class="acct-row-top">
              <b>${isCn ? "纳指 ETF 建仓" : "美元 QQQM 建仓"} <small>账户 B</small></b>
              <strong class="num">${isCn ? `¥${fmt3(ctx.refPrice)}` : `$${fmt2(ctx.usdPrice)}`}</strong>
            </div>
            <div class="acct-row-verdict">
              <span class="signal ${ctx.regimeTone}">${esc(ctx.regimeLabel)}</span>
              ${cnHighPrem ? `<span class="acct-tag ${premPct >= 12 ? "danger" : ""}">溢价 ${fmtPct(premPct, true, 1)} 警惕</span>` : ""}
            </div>
            <div class="acct-row-meta">
              <span>${isCn ? `${esc(ctx.pickedCn?.code || "513390")} · 较国泰省 ${Number.isFinite(ctx.cn.save_vs_ref_pp) ? ctx.cn.save_vs_ref_pp.toFixed(2) + "pp" : "—"}` : `已投 ${ctx.progressPct.toFixed(0)}% · 距年线 ${fmtPct(ctx.core.dev200_pct)}`}</span>
              <span>${esc(entryNextHint)}</span>
            </div>
          </div>
          ${icon("arrow", 17)}
        </button>

        <button type="button" class="acct-row" data-jump-tab="exec" data-jump-sub="semi">
          <div class="acct-row-main">
            <div class="acct-row-top">
              <b>半导体 SMH <small>账户 B · 行业</small></b>
              <strong class="num">$${fmt2(sm.close)}</strong>
            </div>
            <div class="acct-row-verdict">
              <span class="signal ${sm.tone}">${esc(smPlainStatus)}</span>
            </div>
            <div class="acct-row-meta">
              <span>买点 ${sm.passedCount}/${sm.checklist.length || 5} · ${esc(ecoPlain)}</span>
              <span>卖点 1 $${fmt2(sm.sell1)}</span>
            </div>
          </div>
          ${icon("arrow", 17)}
        </button>
      </section>

      <!-- 市场底层温度速览 -->
      <div class="pulse-strip-3 card">
        <button type="button" class="pulse-mini" data-jump-tab="market">${stat("纳指前瞻 PE", ndx?.pe ? ndx.pe.toFixed(1) + "×" : "—", `5 年 ${fmt0(ndx?.rank5y)}% 分位`)}</button>
        <button type="button" class="pulse-mini" data-jump-tab="research" data-jump-sub="odds">${stat("恐慌指数 VIX", vix?.toFixed(1) || "—", !Number.isFinite(vix) ? "待核" : vix >= 28 ? "偏高警戒" : vix >= 20 ? "轻度抬升" : "平稳区")}</button>
        <button type="button" class="pulse-mini" data-jump-tab="research" data-jump-sub="odds">${stat("马氏 120 日 EV", fmtPct(rbp?.ev, true, 1), `Ω ${rbp?.omega?.toFixed(2) || "—"}`)}</button>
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
        ${isRmb ? `<button type="button" class="text-btn" id="jump-pk">${ref} ${icon("down", 14)}</button>` : `<span>${ref}</span>`}
        <button type="button" class="signal ${ctx.regimeTone}" id="entry-rhythm">${esc(ctx.regimeLabel)} ${icon("info", 15)}</button>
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
      <div class="card-head"><h2>剩余排期 <small>${remSchedule.length} 笔</small></h2>
        <small>${isRmb ? "100 股整手 · " : ""}每 ${ctx.stepDays} 个交易日</small></div>
      ${ctx.switchNote && remSchedule.length ? `<p class="switch-note">${esc(ctx.switchNote)}</p>` : ""}
      ${remSchedule.length ? `<ol class="timeline">
        ${remSchedule.map((tr, i) => {
          const label = tr.isDue ? "已到期·待核" : tr.isSwitchTriggered ? "切灯触发" : tr.isTodayDue ? "今日执行" : "未到期";
          const cls = tr.isDue ? "due" : tr.isSwitchTriggered || tr.isTodayDue ? "current" : "future";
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
      ${best && Number.isFinite(cn.save_vs_ref_pp) && cn.save_vs_ref_pp > 0 ? `<div class="pk-summary"><div><b>低费率最省 ${cn.save_vs_ref_pp.toFixed(2)}pp</b><small>${esc(best.code)} 对比 ${esc(cn.save_ref_code || "513100")}</small></div><small>按估算溢价排序</small></div>` : ""}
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
    const ctx = computeEntryContext();
    const { cn } = ctx;
    openSheet("场内 ETF 比价明细", `报价 ${cn.quote_day || "待核"} · USD/CNY ${cn.usdcny?.toFixed(4) || "—"} ${cn.usdcny_date || ""}`, ctx.cnItems.map((it) => {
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
      <div class="card-head"><h2>四道防守护栏</h2><small>周五锁档 · ${status}</small></div>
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

  function renderExecTab() {
    const sub = state.execSub || "entry";
    if (sub === "journal") return renderMoreTab("journal");
    const topBar = `<div class="exec-toolbar">
      ${segmented("执行账户", "exec-sub", sub, [["entry", "纳指建仓"], ["v32", "两融 V3.2"], ["semi", "半导体 SMH"]])}
      <button type="button" class="journal-pill-btn" data-exec-sub="journal" aria-label="决策日志">${icon("book", 16)}<span>日志</span></button>
    </div>`;
    const body = sub === "entry" ? renderEntryTab() : renderMoreTab(sub);
    return `<div class="stack exec-view">${topBar}${body}</div>`;
  }

  function renderExpectation(card) {
    const v = card.viz;
    const pos = (n) => 6 + 308 * clamp((n - v.rangeMin) / (v.rangeMax - v.rangeMin), 0, 1);
    const left = pos(v.p20), mid = pos(v.p50), right = pos(v.p80), zero = pos(0);
    const markers = [v.p20, v.p50, v.p80];
    const name = { v32: "两融 V3.2", qqqm: "纳指建仓 V3.3", smh: "半导体 SMH" }[card.id];
    const tail = v.p20Positive ? "P20 为正" : v.tailRatio != null ? v.tailRatio.toFixed(1) + "×" : "—";
    const omega = v.omega === null ? 100 : v.omega / (1 + v.omega) * 100;
    const v32Halted = card.id === "v32" && v.tone === "danger";
    const heroVal = v32Halted ? "0% 禁开" : fmtPct(v.evVal, true, 1);
    const heroCls = v32Halted ? "danger" : (v.evVal >= 0 ? "ok" : "danger");
    const subPrior = v32Halted
      ? `历史开仓基准 ${fmtPct(v.priorEv, true, 1)}（未触发）`
      : `全期基准 ${fmtPct(v.priorEv, true, 1)}`;
    return `<section class="card ev-card" data-tone="${v.tone}">
      <div class="split ev-title"><h2>${name}</h2><small>${esc(v32Halted ? "当前高波禁开" : card.horizon)} ${tipBtn("bayes_ev")}</small></div>
      <div class="split ev-focus">
        <strong class="hero-value ${heroCls}">${heroVal}</strong>
        <span><b>${esc(card.regime)}</b><small>${subPrior}</small></span>
      </div>
      <div class="ev-metrics-row">
        <button type="button" data-tip-key="neff_conf" class="stat"><small>有效样本 Neff</small><strong>${v.neff} <small>${esc(v.neffUnit)}</small></strong>
          <span class="conf-bars" aria-label="${esc(v.confLabel)}">${[1, 2, 3, 4].map(n => `<i class="${n <= v.confBars ? "is-on" : ""}"></i>`).join("")}</span></button>
        <div class="stat"><small>胜率</small><strong>${fmtPct(v.wr, false, 1)}</strong>${progress(v.wr)}</div>
        <button type="button" data-tip-key="omega_ratio" class="stat"><small>Omega Ω</small><strong>${v.omega?.toFixed(2) ?? "∞"}</strong>
          ${progress(omega, "omega-share")}</button>
      </div>
      <div class="ev-dist-wrap">
        <svg viewBox="0 0 320 36" role="img" aria-label="收益分位区间 P20 至 P80，中位数 ${fmtPct(v.p50)}">
          <line x1="6" x2="314" y1="20" y2="20" stroke="var(--track)" stroke-width="3" stroke-linecap="round"/>
          <rect x="${left}" y="15" width="${Math.max(0, right-left)}" height="10" rx="5" fill="var(--brand)" opacity=".22"/>
          ${left < zero ? `<path d="M${left} 20H${Math.min(zero,right)}" stroke="var(--danger)" stroke-width="3" stroke-linecap="round"/>` : ""}
          <path d="M${zero} 6V33" stroke="var(--muted)" stroke-dasharray="2 2"/>
          <path d="M${left} 13v14M${right} 13v14" stroke="var(--brand)" stroke-width="1.5"/>
          <circle cx="${mid}" cy="20" r="5.6" fill="var(--brand)" stroke="var(--surface)" stroke-width="2"/>
          ${!v.isFullBase ? `<circle cx="${pos(v.rawEv)}" cy="6" r="3" stroke="var(--muted)" fill="var(--surface)"/>` : ""}
          <circle cx="${pos(v.evVal)}" cy="6" r="3" fill="var(--ink)"/>
        </svg>
        <div class="split">${markers.map((x, i) => `<span>${["P20", "P50", "P80"][i]} <b>${fmtPct(x, true, 1)}</b></span>`).join("")}</div>
      </div>
      <p class="ev-advice">${esc(card.action)}</p>
      <details class="ev-detail">
        <summary>${esc(v.confLabel)} · 尾部比 ${tail} ${icon("down", 15)}</summary>
        <div class="meta-row"><span>${v32Halted ? "全期历史均值（仅参考）" : "原始 EV → 收缩 EV"} ${tipBtn("bayes_ev")}</span><b>${fmtPct(v.rawEv)} → ${fmtPct(v.evVal)}</b></div>
        <div class="meta-row"><span>尾部分位比 ${tipBtn("tail_ratio")}</span><b>${tail}</b></div>
        <div class="ev-ruler-track"><span class="ev-ruler-dot" style="left:${v.rulerPct}%"></span></div>
        <div class="split ev-ruler-labels">${v.rulerLabels.map(l => `<small>${esc(l)}</small>`).join("")}</div>
        <small>${v32Halted ? "注：当前波动率触发 30% 物理红线，实际融资净复利为负（见下方半凯利曲线），以上 71 轮为低波达标期历史参考。" : "有效样本条为置信等级，Ω 条表示正期望贡献占正负贡献绝对值之和的比例。区间图虚线为零，圆点为中位数。"}</small>
      </details>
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
    const lens = buildForwardMarketLens(evalSnap);
    const kelly = buildKellyModel(evalSnap, lens, state.oddsKellyScenario);
    const rbpAsset = state.analogs?.assets?.[state.oddsRbpAsset] || state.analogs?.assets?.NDX;
    const rbp = rbpAsset?.mahalanobis_rbp || null;
    const rbpRel = rbp?.reliability || null;

    const v32Card = cards[0];
    const volHigh = Number.isFinite(v32Card.viz.vol20) && v32Card.viz.vol20 >= 30;
    const cheapVal = lens.valuation && Number.isFinite(lens.valuation.rank5y) && lens.valuation.rank5y <= 20;
    let briefTone = "ok", briefTitle = "低波动，按周检档位执行", briefText = "各账户所处水位较均衡，严格跟随周检机械信号与固定档位执行。";
    if (state.oddsOptionA) {
      briefTone = "warn";
      briefTitle = "选项 A 预演：偏离年线 +14% 高位警戒";
      briefText = "预演年线偏离 +14% 时的收益分布。选项 A 将新开档位降至 35%，已持仓不减。";
    } else if (volHigh && cheapVal) {
      briefTone = "warn";
      briefTitle = "估值偏低但波动偏高 · 暂禁杠杆";
      briefText = `20 日波动率 ${v32Card.viz.vol20.toFixed(1)}% 高于 30% 红线，融资保持 0%（仅持底仓），现货按周五锁定节奏执行。`;
    } else if (volHigh) {
      briefTone = "danger";
      briefTitle = "高波动，暂停新开融资";
      briefText = "20 日波动率触及 30% 红线，待波动回落后再核对开仓条件。";
    }

    return `
      <section class="card card-compact hero-decision" data-tone="${briefTone}">
        <div class="card-head"><span class="eyebrow">本周赔率总判 ${tipBtn("bayes_ev")}</span>
          <button type="button" class="text-btn" id="btn-toggle-opt-a" aria-pressed="${state.oddsOptionA}">${state.oddsOptionA ? "退出选项 A 预演" : "预演选项 A +14%"}</button>
        </div>
        <h2 class="odds-brief">${esc(briefTitle)}</h2>
        <p class="hero-reason">${esc(briefText)}</p>
        <div class="quick-nav">
          ${[["rbp", "马氏 RBP"], ["kelly", "半凯利"], ["forward", "前视镜"]].map(([id, name]) =>
            `<button type="button" data-section="${id}">${name}</button>`).join("")}
          <button type="button" data-res-sub="history">40 年回测 ›</button>
        </div>
      </section>
      <div class="section-label"><h2>三账户动态期望</h2><span>贝叶斯收缩 ${tipBtn("omega_ratio")}</span></div>
      ${cards.map(renderExpectation).join("")}
      <section class="card" id="odds-rbp">
        <div class="card-head"><h2>马氏距离 RBP ${tipBtn("mahalanobis_rbp")}</h2>
          ${segmented("马氏距离标的", "rbp-asset", state.oddsRbpAsset, [["NDX", "NDX"], ["SMH", "SMH"]], "compact")}
        </div>
        ${rbpRel ? `
          <div class="notice-strip ${rbpRel.tone === "danger" ? "is-danger" : rbpRel.tone === "ok" ? "is-ok" : ""}" style="margin-bottom:8px;">
            <strong class="inline-title">${esc(rbpRel.badge)}${tipBtn("turbulence")}</strong><br>
            <span class="rbp-sample">最近 6 例距离 ${rbpRel.nn_mahal?.toFixed(2)} · ${rbpRel.nn_mahal_pct?.toFixed(0)}% 分位 · Neff ${rbpRel.neff_120?.toFixed(1)}</span>
          </div>
        ` : ""}
        ${rbp?.horizons ? `
            <table class="compact-table rbp-table">
            <thead><tr><th>周期</th><th>EV</th><th>胜率</th><th>Ω</th><th>预期回撤</th></tr></thead>
            <tbody>${[60,120,250].map(days => {
              const h = rbp.horizons[`d${days}`];
              if (!h) return "";
              return `<tr class="${days === 120 ? "is-hi" : ""}"><th>${days} 日</th><td>${fmtPct(h.ev, true, 1)}</td><td>${fmtPct(h.win_rate, false, 0)}</td><td>${h.omega?.toFixed(2) ?? "—"}</td><td>${fmtPct(h.expected_max_dd, true, 1)}</td></tr>`;
            }).join("")}</tbody>
          </table>
          <div class="ev-metrics-row">${[60,120,250].map(days => {
            const h = rbp.horizons[`d${days}`];
            return h ? stat(`${days} 日 ≤${esc(h.crash_thr)}%`, fmtPct(h.crash_prob, false, 1)) : "";
          }).join("")}</div>
          <small>下排为各周期跌破对应阈值的概率。30 年滚动盲测证实：120 日最大回撤与尾部风险比单点涨幅预测更可靠。</small>
        ` : `<p style="margin:0;color:var(--muted);font-size:12.5px;">暂无马氏距离连续核数据。</p>`}
      </section>

      <section class="card" id="odds-kelly">
        <div class="chart-card-head">
          <h2 class="chart-card-title">半凯利与复利 g(L) ${tipBtn("ergodicity_drag")}</h2>
          <button type="button" class="landscape-btn" id="btn-fs-kelly">${icon("expand", 18)} 全屏</button>
        </div>
        ${segmented("波动情景", "kelly-sc", state.oddsKellyScenario, [
          ["live", `实测 ${kelly.liveVolPct}%`], ["option", `期权 ${kelly.optVolPct}%`], ["calm", `低波 ${kelly.calmVolPct}%`],
        ], "compact")}
        <div class="split kelly-status">
          <b class="${kelly.tone}">${esc(kelly.statusBadge)}</b>
          <span>上限 ${kelly.safeCapPct}% ${tipBtn("fractional_kelly")}</span>
        </div>
        <div class="chart-hud" id="kelly-hud">按住曲线滑动查看任意杠杆率方差税与净复利</div>
        <div class="chart-stage" id="kelly-stage" style="height:210px;"></div>
        <div class="compact-table-wrap">
          <table class="compact-table">
            <thead><tr><th>档位</th><th>总敞口</th><th>净复利/年</th><th>方差税</th><th>较底仓</th></tr></thead>
            <tbody>
              ${kelly.tiers.map((t) => `
                <tr class="${t.marginPct === 65 && t.beatsBase ? "is-hi" : (!t.beatsBase ? "is-bad" : "")}">
                  <td><strong>${esc(t.name)}</strong></td>
                  <td>${t.L.toFixed(2)}x</td>
                  <td style="color:${t.g >= 0 ? "var(--ok)" : "var(--danger)"};font-weight:700">${fmtPct(t.g, true, 1)}</td>
                  <td>−${t.drag.toFixed(1)}%</td>
                  <td style="color:${t.deltaVsBase >= 0 ? "var(--ok)" : "var(--danger)"}">${t.marginPct === 0 ? "基线" : `${t.deltaVsBase > 0 ? "+" : ""}${t.deltaVsBase.toFixed(1)}pp`}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
        <small style="display:block;margin-top:6px;color:var(--muted);">40 年回测结论：半凯利仅作 ≥30% 高波禁开闸门，解锁后死守固定 65%/75%，切勿周周动态砍仓。</small>
      </section>

      <div class="section-label" id="odds-forward"><h2>市场前视镜</h2></div>
      <div class="grid-2" style="grid-template-columns:1fr;gap:10px;">
        <section class="card card-compact">
          <div class="card-head" style="margin-bottom:6px;">
            <span class="eyebrow inline-title">① 五年估值锚${tipBtn("grinold_kroner")}</span>
            ${lens.valuation ? `<span class="pill ${lens.valuation.tone}" style="font-size:10.5px;">${esc(lens.valuation.regime)}</span>` : ""}
          </div>
          ${lens.valuation ? `
            <div class="ev-metrics-row">
              <div class="ev-mini-kpi"><small>5Y 供给锚</small><strong class="num" style="color:var(--ok)">${fmtPct(lens.valuation.expected5y, true, 1)}</strong></div>
              <div class="ev-mini-kpi"><small>前瞻 P/E</small><strong class="num">${lens.valuation.fwdPe.toFixed(1)}x</strong></div>
              <div class="ev-mini-kpi"><small>股权溢价 ERP</small><strong class="num">${lens.valuation.erp5y !== null ? fmtPct(lens.valuation.erp5y, true, 1) : "—"}</strong></div>
            </div>
            <small style="display:block;margin-top:8px;color:var(--ink-2);" class="num">拆解：现金回购 +${lens.valuation.cashYield}% + 盈利 +${lens.valuation.epsGrowth}% + 估值回归 ${lens.valuation.reprice5y >= 0 ? "+" : ""}${lens.valuation.reprice5y}% · 目标锚 ${lens.valuation.peTarget}x${lens.valuation.rf10y ? ` · 10Y美债 ${lens.valuation.rf10y}%` : ""}</small>
          ` : `<p style="margin:0;color:var(--muted);font-size:12.5px;">暂无前瞻估值数据。</p>`}
        </section>

        <section class="card card-compact">
          <div class="card-head" style="margin-bottom:6px;">
            <span class="eyebrow inline-title">② 期权与 VRP${tipBtn("option_vrp")}</span>
            ${lens.options ? `<span class="pill ${lens.options.tone}" style="font-size:10.5px;">${esc(lens.options.regime)}</span>` : ""}
          </div>
          ${lens.options ? `
            <div class="ev-metrics-row">
              <div class="ev-mini-kpi"><small>VIX / VIX3M</small><strong class="num">${lens.options.ratio !== null ? lens.options.ratio.toFixed(3) : "—"}</strong></div>
              <div class="ev-mini-kpi"><small>30D等效 IV</small><strong class="num">${lens.options.ivQqq30.toFixed(1)}%</strong></div>
              <div class="ev-mini-kpi"><small>VRP (IV−RV)</small><strong class="num" style="color:${lens.options.volSpread !== null && lens.options.volSpread < -5 ? "var(--ok)" : "var(--ink)"}">${lens.options.volSpread !== null ? `${lens.options.volSpread > 0 ? "+" : ""}${lens.options.volSpread.toFixed(1)}pp` : "—"}</strong></div>
            </div>
            <small style="display:block;margin-top:8px;color:var(--ink-2);" class="num">VIX ${lens.options.vix.toFixed(2)} · VIX3M ${lens.options.vix3m?.toFixed(2) ?? "—"} · VVIX ${lens.options.vvix?.toFixed(1) ?? "—"} · QQQ 实测波动 ${lens.options.rv20?.toFixed(1) ?? "—"}%</small>
          ` : `<p style="margin:0;color:var(--muted);font-size:12.5px;">暂无期权隐含曲面数据。</p>`}
        </section>
      </div>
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
    const hasReplaySeries = Boolean(getBacktestSlice(state.backtestRange).length >= 2);

    return `
      <section class="card">
        <div class="chart-card-head">
          <h2 class="chart-card-title">V3.2 与纯底仓（40 年回测）</h2>
          <button type="button" class="landscape-btn" id="btn-fs-bt">${icon("expand", 18)} 全屏</button>
        </div>
        ${segmented("回测区间", "bt-rng", state.backtestRange, [["1y", "1 年"], ["3y", "3 年"], ["10y", "10 年"], ["all", "全量"]], "compact")}
        <div class="chart-hud" id="bt-hud">${hasReplaySeries ? "单指按住曲线滑动查看任意历史日净值" : "正在按需加载 40 年日频回测序列…"}</div>
        <div class="chart-stage" id="bt-stage"></div>
        <div class="chart-legend">
          <span><i style="background:var(--brand)"></i>V3.2 融资账户（含息费）</span>
          <span><i style="background:#94a3b8"></i>100% 纯底仓</span>
          <span><i style="background:rgba(8,121,82,0.3)"></i>底纹：融资开启时段</span>
        </div>
        <div class="metric-grid-2" style="margin-top:14px;border-top:.5px solid var(--line);padding-top:12px;">
          <div class="metric-tile">
            <div class="metric-tile-top"><span>V3.2 40 年年化</span></div>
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

      ${payoff ? `
        <section class="card" id="odds-rounds">
          <div class="chart-card-head">
            <h2 class="chart-card-title inline-title">${payoff.total} 轮盈亏分布${tipBtn("babe_ruth")}</h2>
            <button type="button" class="landscape-btn" id="btn-fs-wf">${icon("expand", 18)} 全屏</button>
          </div>
          <div class="ev-metrics-row" style="margin-top:0;margin-bottom:10px;">
            <div class="ev-mini-kpi"><small>全期 Ω(0)</small><strong class="num" style="color:var(--ok)">${payoff.omega?.toFixed(2) ?? "—"}</strong></div>
            <div class="ev-mini-kpi"><small>单轮 EV · 胜率</small><strong class="num" style="font-size:14px;">${fmtPct(payoff.ev, true, 1)} · ${payoff.winRate.toFixed(0)}%</strong></div>
            <div class="ev-mini-kpi"><small>前 ${payoff.topN} 轮占比</small><strong class="num" style="color:var(--gold)">${payoff.topShareNetPct ?? "—"}%</strong></div>
          </div>
          <div class="chart-hud" id="wf-hud">滑动查看任意一轮历史开仓区间与超额收益</div>
          <div class="chart-stage" id="wf-stage" style="height:196px;"></div>
          <small style="display:block;margin-top:6px;color:var(--muted);" class="num">${payoff.winCount} 胜（均盈 ${signed(payoff.avgWin, 1, "pp")}）/ ${payoff.lossCount} 负（均亏 ${signed(payoff.avgLoss, 1, "pp")}）· CVaR10 ${signed(payoff.cvar10, 1, "pp")}</small>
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
          <div class="chart-hud" id="recov-hud">点击下方历史年份胶囊切换高亮修复轨迹</div>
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
          <span><i style="background:rgba(8,121,82,0.35)"></i>样例 P25–P75 区间</span>
        </div>
        <div class="caution-note">
          <strong>小样本防误读提示：</strong>下方仅统计最相似的局部样例（样本极少，绝非真实预测胜率）；全局概率与回撤评估请以「胜率赔率 → 马氏连续核 RBP」为准。
        </div>
        <div class="ev-metrics-row" style="margin-top:12px;text-align:center;">
          <div class="stat"><small>样例 +60日中位</small><strong class="num">${fmtPct(anSum.median_60, true, 1)}</strong><small>样例正比 ${anSum.win_rate_60 ?? "—"}%</small></div>
          <div class="stat"><small>样例 +120日中位</small><strong class="num">${fmtPct(anSum.median_120, true, 1)}</strong><small>样例正比 ${anSum.win_rate_120 ?? "—"}%</small></div>
          <div class="stat"><small>样例最大续跌</small><strong class="num warn">${fmtPct(anSum.median_further_dd, true, 1)}</strong><small>最差 ${fmtPct(anSum.worst_further_dd, true, 1)}</small></div>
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
    return `<div class="stack more-home">
      <section><h2>工具与白话词典</h2>
        <div class="menu-list">
          ${readingLink("calc", "两融担保与压力测算", "./pages/calc.html#calc", "自由试算维持担保比例与极限回撤")}
          ${readingLink("bars", "QDII 溢价与限额", "https://hertz-han.github.io/qdii-panel/", "外部实时限额与场内溢价看板", true)}
          ${menuRow("info", "白话小课堂", 'id="more-glossary"', "15 个核心金融概念白话解释")}
          ${menuRow("book", "每周决策日志", 'data-jump-tab="exec" data-jump-sub="journal"', "记录执行与复盘，避免事后归因偏差")}
        </div>
      </section>
      <section><h2>专题研报与市场复盘（8 篇）</h2>
        <div class="menu-list">
          ${reports.map(([file, title, note]) => readingLink("file", title, `./pages/reports/${file}.html`, note)).join("")}
          ${readingLink("chart", "美股历次大跌复盘", "./pages/review/index.html", "纳指、标普与半导体历次深跌结构")}
          ${readingLink("bars", "全球 17 家投行年度展望", "./pages/outlook2027/index.html", "2027 年宏观与行业观点汇总")}
        </div>
      </section>
      <small class="version-label">财富研究 · 4.1.0 · 结论先行四槽架构</small>
    </div>`;
  }

  function renderResearchTab() {
    const sub = state.researchSub || "odds";
    const body = sub === "odds" ? renderResearchOdds() : sub === "history" ? renderResearchHistory() : renderResearchLibrary();
    return `<div class="stack research-view">
      ${segmented("研究频道", "res-sub", sub, [["odds", "胜率赔率"], ["history", "历史回测"], ["library", "研报工具"]])}
      ${body}
    </div>`;
  }

  function mountResearchCharts() {
    const ch = window.wealthMobileCharts;
    if (!ch || state.tab !== "research") return;
    if (state.researchSub === "odds") {
      const lens = buildForwardMarketLens(state.snapshot);
      const kelly = buildKellyModel(state.snapshot, lens, state.oddsKellyScenario);
      ch.renderKellyChart($("kelly-stage"), $("kelly-hud"), kelly);
    } else if (state.researchSub === "history") {
      const btRows = getBacktestSlice(state.backtestRange);
      if (btRows.length >= 2) {
        ch.renderBacktestChart($("bt-stage"), $("bt-hud"), btRows);
      } else {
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
      if (canSeeCost()) items.push(["gold", "你的成本"]);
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

        <!-- 估值温度计 -->
        <section class="card card-compact">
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
            <button type="button" class="text-btn" data-jump-tab="exec" data-jump-sub="entry">比价执行 ${icon("arrow", 14)}</button>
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
            <small style="display:block;margin-top:2px;">已归口至「研究 → 历史回测」</small>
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
      ch.renderSmhChart($("trend-stage"), $("trend-hud"), rows, { sell1: sm.sell1, avgCost: sm.avgCost, showCost: canSeeCost() });
    } else {
      ch.renderTrendChart($("trend-stage"), $("trend-hud"), rows, { symbol: state.trendSymbol });
    }
  }

  /* ========================================================================
   * 9. 渲染 Tab 5：更多（V3.2 / 半导体生态雷达+剪刀差 / 决策日志 / 后置折叠研报）
   * ======================================================================== */
  const reports = [
    ["v32-causal-architecture", "V3.2 因果架构与反过拟合", "方差拖累、凯利边界与红队审计"],
    ["v32-excess-outlook", "四十年超额规律与 2027 展望", "超额分布与深跌后的修复"],
    ["smh-lighthouse", "半导体信号灯与税后策略", "SMH 选型、波动边界与年度互抵"],
    ["qqqm-model", "QQQM 买点量化建模", "双塔模型与纯时间建仓实证"],
    ["v32-frontier", "V3.2 五大前沿量化课题", "剪刀差、CCC 预警与溢价风险"],
    ["ib-2027-accuracy", "投行预测回测与 2027 展望", "目标价误差与年度展望"],
  ];

  function readingLink(glyph, title, href, detail = "", external = false) {
    return `<a class="menu-row" href="${esc(href)}" ${external ? 'target="_blank" rel="noopener noreferrer"' : ""}>
      ${icon(glyph, 21)}<span>${esc(title)}${detail ? `<small>${esc(detail)}</small>` : ""}</span>${icon(external ? "external" : "arrow", 16)}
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
      const [summary, ...notes] = String(sm.sig.action_summary || sm.sig.headline || "").split("注：");
      const comps = Array.isArray(sm.eco?.components) ? sm.eco.components : [];
      panelHtml = `
        <section class="card card-compact">
          <div class="card-head">
            <h2>价格与回撤</h2>
            <button type="button" class="landscape-btn" id="btn-fs-smh-direct">${icon("expand", 18)} 全屏</button>
          </div>
          <div class="signal-price-row">
            <span class="signal-price num">$${fmt2(sm.close)}</span>
            <span class="pill ${sm.tone}">${esc(sm.sig.badge || "待更新")}</span>
          </div>
          <p class="hero-reason">${esc(summary)}</p>
          ${notes.length ? `<details class="smh-notes"><summary>持仓与税务说明 ${icon("down", 14)}</summary><p>${esc(notes.join("注："))}</p></details>` : ""}
          <div class="metric-grid-2">
            <div class="metric-tile">
              <div class="metric-tile-top"><span class="inline-title">SMH/NDX 剪刀差${tipBtn("scissors")}</span></div>
              <strong class="num" style="color:${Number(sm.m.scissors_pp) >= 15 ? "var(--warn)" : "var(--ink)"}">${Number.isFinite(Number(sm.m.scissors_pp)) ? `${Number(sm.m.scissors_pp) > 0 ? "+" : ""}${Number(sm.m.scissors_pp).toFixed(1)}pp` : "—"}</strong>
              <small class="num">SMH ${fmtPct(sm.m.dd_252, true, 1)}<br>QQQ ${fmtPct(sm.m.qqq_dd_252, true, 1)}</small>
            </div>
            <div class="metric-tile">
              <div class="metric-tile-top"><span>卖点 1（MA200+5%）</span></div>
              <strong class="num" style="color:var(--danger)">$${fmt2(sm.sell1)}</strong>
              <small class="num">距现价 ${sm.close > 0 ? fmtPct(((sm.sell1 / sm.close) - 1) * 100, true, 1) : "—"}</small>
            </div>
          </div>
        </section>

        <!-- 4 支柱 26 年周期生态雷达 -->
        <section class="card card-compact">
          <div class="card-head">
            <h2 class="inline-title">生态风险雷达 ${tipBtn("eco_radar")}</h2>
            <span class="pill ${ecoScore >= 60 ? "danger" : "ok"} num">${Number.isFinite(ecoScore) ? `${ecoScore < 40 ? "健康" : ecoScore < 60 ? "中性" : "警戒"} · ${ecoScore.toFixed(1)}/100` : "—"}</span>
          </div>
          <p class="hero-reason">${esc(sm.eco?.label || "观察中")} · ${esc(sm.eco?.trend_label || "")}</p>
          <div class="pillar-list">
            ${comps.map((c) => {
              const ratio = c.max > 0 ? Math.min(100, (Number(c.points) / Number(c.max)) * 100) : 0;
              const barCls = c.state === "red" ? "is-bad" : c.state === "warn" ? "is-warn" : "";
              return `
                <div class="pillar-row">
                  <div class="pillar-head">
                    <strong>${esc(c.name)}</strong>
                    <span class="num" style="font-weight:700">${c.points} / ${c.max}</span>
                  </div>
                  <div class="mini-progress" style="height:5px;"><i class="${barCls}" style="width:${Math.max(0, ratio).toFixed(0)}%"></i></div>
                  <div class="pillar-sub">
                    <span>${esc(c.reading)}</span>
                    <span>${esc(c.note)}</span>
                  </div>
                </div>
              `;
            }).join("")}
          </div>
        </section>

        <!-- 5 项右侧买点门槛清单 -->
        <section class="card card-compact">
          <div class="card-head">
            <h2>买点门槛 · ${sm.passedCount}/5</h2>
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
                    <strong>${esc(j.date)} · ${esc(j.asset)} · ${j.adherence === "follow" ? "严格守纪" : "主观偏离"}</strong>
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
          ch.renderSmhChart(stageEl, hudEl, rows, { fullscreen: true, isRotatedFn, sell1: sm.sell1, avgCost: sm.avgCost, showCost: canSeeCost() });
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

  async function openBacktestFullscreen() {
    const ch = window.wealthMobileCharts;
    if (!ch) return;
    if (getBacktestSlice(state.backtestRange).length < 2) {
      await ensureReplayLoaded();
    }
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
    const renderControls = () => `
      <div class="chip-row is-scroll">
        ${[["live", "实测"], ["option", "期权"], ["calm", "低波"]].map(([k, l]) =>
          `<button type="button" class="chip-btn is-sm ${state.oddsKellyScenario === k ? "is-active" : ""}" data-fs-ks="${k}">${l}</button>`
        ).join("")}
      </div>
    `;
    ch.openFullscreenChart({
      title: "半凯利 g(L) 曲线",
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
      legendHtml: `<span><i style="background:var(--danger)"></i>负超额</span><span><i style="background:var(--brand)"></i>正超额</span><span><i style="background:var(--warn)"></i>前 10 轮超额</span>`,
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
    openSheet("白话小课堂", "查看指标含义、计算依据和适用边界", `<div class="menu-list">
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
    openSheet(
      c.title,
      "白话小课堂",
      `
        <div class="glossary-list">
          <div class="glossary-item"><span class="glossary-item-tag">白话含义</span><p>${esc(c.plain)}</p></div>
          <div class="glossary-item"><span class="glossary-item-tag is-plain">理论来源</span><p>${esc(c.origin)}</p></div>
          <div class="glossary-item"><span class="glossary-item-tag is-ok">对你意义</span><p>${esc(c.meaning)}</p></div>
          <div class="glossary-item"><span class="glossary-item-tag is-warn">有效性边界</span><p>${esc(c.validity)}</p></div>
        </div>
        <button type="button" class="btn-secondary" id="glossary-ok-btn" style="margin-top:12px;">看懂了</button>
      `
    );
    $("glossary-ok-btn")?.addEventListener("click", closeSheet);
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
              if (state.tab === "exec" && state.execSub === "entry" && state.entryOwnerScope === "all") renderApp();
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
    $("v2-jump-entry-shortcut")?.addEventListener("click", () => { closeSheet(); state.tab = "exec"; state.execSub = "entry"; renderApp(); });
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
      "偏好、数据与安装",
      "随时核对各数据源更新日期与外观",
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
            <button type="button" class="btn-primary" id="set-sync-btn">立即同步最新行情</button>
          </div>
          ${state.deferredInstall ? `<button type="button" class="btn-primary" id="set-install-native">一键安装到手机桌面</button>` : ""}
          <div class="menu-list" style="box-shadow:none;margin-inline:calc(-1 * var(--inset));border:0;">
            ${menuRow("lock", meta.unlocked ? "管理个人账户与锁定" : "解锁个人完整版", 'id="set-vault-btn"', meta.unlocked ? "已解锁 · 内存加密会话" : "查看私人黑卡与加密账本")}
            ${menuRow("info", "白话小课堂", 'id="set-glossary-btn"', "15 个核心金融概念通俗解释")}
          </div>
          <div class="meta-box" style="margin:0;line-height:1.65;">
            <strong style="display:block;margin-bottom:4px;">添加到手机桌面（独立全屏 App）：</strong>
            <div>1. <strong>苹果 iPhone（Safari）</strong>：点底部「分享」→ 下滑选「添加到主屏幕」。</div>
            <div style="margin-top:4px;">2. <strong>安卓 / 华为浏览器</strong>：点底部菜单「≡ / ⋯」→「添加到桌面」。</div>
          </div>
        </div>
      `
    );
    $("set-theme-btn")?.addEventListener("click", () => {
      const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
      applyTheme(next);
      try { localStorage.setItem(THEME_KEY, next); } catch {}
      updateThemeSwitch();
      openSettingsSheet();
    });
    $("set-sync-btn")?.addEventListener("click", async () => {
      closeSheet(); showToast("正在拉取云端最新公开行情…");
      const ok = await loadPublicData(true);
      showToast(ok ? "已同步最新公开行情" : "已是最新或暂未更新");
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
      "记录本周纪律决策",
      isUnlocked() ? "保存后将加密写入个人保险箱" : "当前为公开预览模式，解锁后可加密长期留存",
      `
        <form id="j-add-form">
          <div class="grid-2">
            <div class="field"><label>标的</label><select id="ja-asset" class="input"><option value="QQQ">账户 A · QQQ</option><option value="CN">账户 B · 国内纳指</option><option value="SMH">账户 B · SMH</option></select></div>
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
    const titleMap = { today: "今日", exec: "执行", market: "行情", research: "研究" };
    const isJournal = state.tab === "exec" && state.execSub === "journal";
    $("appbar-title").textContent = isJournal ? "决策日志" : (titleMap[state.tab] || "今日");
    $("more-back").hidden = !isJournal;
    const usDate = state.snapshot?.readings?.QQQ?.close?.date?.slice(5);
    const updated = fmtTime(state.snapshot?.updated || state.snapshot?.checked);
    const validUntil = Date.parse(state.snapshot?.valid_until || "");
    const stale = Number.isFinite(validUntil) && Date.now() > validUntil + 6 * 3600_000;
    $("appbar-sub-text").textContent = state.snapshot
      ? (stale ? `上次更新 ${updated} ↻` : usDate ? `美股 ${usDate} · ${updated} ↻` : `更新 ${updated} ↻`)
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

  function updateThemeSwitch() {
    const dark = document.documentElement.dataset.theme === "dark";
    $("quick-theme")?.setAttribute("aria-checked", String(dark));
  }

  function updateLockClock() {
    const node = $("today-lock-clock");
    if (!node || !isUnlocked()) return;
    const rem = window.wealthVault.getRemainingLockSeconds();
    node.textContent = `锁定 ${Math.floor(rem / 60)}:${String(rem % 60).padStart(2, "0")}`;
  }

  function renderApp() {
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
    if (state.tab === "today") main.innerHTML = renderTodayTab();
    else if (state.tab === "exec") main.innerHTML = renderExecTab();
    else if (state.tab === "market") main.innerHTML = renderMarketTab();
    else main.innerHTML = renderResearchTab();

    positionSegments(main, previous);
    updateLockClock();
    if (previousTab && previousTab !== state.tab && motion()) {
      main.firstElementChild?.animate([{ opacity: .62, transform: "translateY(5px)" }, { opacity: 1, transform: "translateY(0)" }], { duration: 230, easing: "ease-out" });
    }
    bindDynamicEvents();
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

    // 跨页跳转（同时兼容新四槽路由与历史 tab 名）
    main.querySelectorAll("[data-jump-tab]").forEach((el) => {
      el.addEventListener("click", (e) => {
        if (e.target.closest("[data-tip-key]")) return;
        if (e.target.closest("button") && e.target.closest("button") !== el) return;
        let tab = el.dataset.jumpTab, sub = el.dataset.jumpSub;
        if (tab === "entry") { tab = "exec"; sub = "entry"; }
        else if (tab === "odds") { tab = "research"; sub = "odds"; }
        else if (tab === "more") {
          if (sub === "v32" || sub === "semi" || sub === "journal") { tab = "exec"; }
          else { tab = "research"; sub = "library"; }
        }
        if (tab === "exec" && sub === "entry" && state.tab === "today") state.entryOwnerScope = "self";
        state.tab = tab;
        if (tab === "exec" && sub) state.execSub = sub;
        if (tab === "research" && sub) state.researchSub = sub;
        if (el.dataset.symbol) state.trendSymbol = el.dataset.symbol;
        renderApp();
        window.scrollTo({ top: 0, behavior: "instant" });
      });
    });

    $("brief-info")?.addEventListener("click", openDecisionSheet);
    $("quote-info")?.addEventListener("click", openDecisionSheet);
    $("today-mask-btn")?.addEventListener("click", () => {
      state.hidePrivateMoney = !state.hidePrivateMoney;
      renderApp();
      showToast(state.hidePrivateMoney ? "已隐藏敏感金额" : "已恢复显示金额");
    });
    $("today-lock-btn")?.addEventListener("click", () => { window.wealthVault.lock("manual"); showToast("已锁定，返回公开版"); });
    $("today-edit-semi")?.addEventListener("click", openSemiEditSheet);
    main.querySelectorAll("[data-exec-sub]").forEach(b => b.addEventListener("click", () => {
      if (b.dataset.execSub === state.execSub) return;
      state.execSub = b.dataset.execSub;
      state.entryParamsOpen = false;
      renderApp();
      window.scrollTo({ top: 0, behavior: "instant" });
    }));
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
    $("entry-rhythm")?.addEventListener("click", () => {
      const ctx = computeEntryContext();
      openSheet(ctx.regimeLabel, "建仓节奏 · 美股周五锁定", `<p class="sheet-copy">${esc(ctx.regimeBrief)}</p>
        <div class="meta-box">
          <div class="meta-row"><span>启动锚点</span><strong>${esc(ctx.effectiveStart)}${ctx.firstFillDate ? " · 已锁定" : ""}</strong></div>
          <div class="meta-row"><span>最近成交</span><strong>${esc(ctx.lastFillDate || "—")}</strong></div>
          <div class="meta-row"><span>排期间隔</span><strong>${ctx.stepDays} 个交易日</strong></div>
        </div>${ctx.switchNote ? `<p class="note">${esc(ctx.switchNote)}</p>` : ""}`);
    });
    $("jump-pk")?.addEventListener("click", () => jumpTo($("etf-rank")));
    $("pk-details")?.addEventListener("click", openEtfDetails);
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
    $("btn-fs-bt")?.addEventListener("click", openBacktestFullscreen);
    $("btn-fs-analogs")?.addEventListener("click", openAnalogsFullscreen);

    // 研报工具与策略控制
    $("more-glossary")?.addEventListener("click", openGlossaryIndex);
    $("quick-theme")?.addEventListener("click", () => {
      const mode = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
      applyTheme(mode);
      try { localStorage.setItem(THEME_KEY, mode); } catch {}
      updateThemeSwitch();
    });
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
    $("rep-vault-btn")?.addEventListener("click", openVaultSheet);
    $("rep-install-btn")?.addEventListener("click", openSettingsSheet);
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

  async function ensureReplayLoaded(force = false) {
    if (!force && (state.replayLoaded || state.replayLoading)) return state.replayLoaded;
    if (state.snapshot?.readings?.QQQ?.margin?.extended_replay?.series?.length > 10 && !force) {
      state.replayLoaded = true;
      return true;
    }
    state.replayLoading = true;
    const q = force ? `?t=${Date.now()}` : "";
    try {
      let ok = await loadScript(`./data/snapshot-replay.js${q}`);
      const rep = window.wealthGuideV2Replay;
      if (ok && rep?.public_mode && state.snapshot?.readings?.QQQ?.margin) {
        if (rep.extended_replay) state.snapshot.readings.QQQ.margin.extended_replay = rep.extended_replay;
        if (rep.full_replay) state.snapshot.readings.QQQ.margin.full_replay = rep.full_replay;
        state.replayLoaded = true;
      } else {
        // 兜底兼容完整快照
        ok = await loadScript(`./data/snapshot-public.js${q}`);
        const full = window.wealthGuideV2;
        if (ok && full?.readings?.QQQ?.margin && state.snapshot?.readings?.QQQ) {
          state.snapshot.readings.QQQ.margin = full.readings.QQQ.margin;
          state.replayLoaded = true;
        }
      }
    } finally {
      state.replayLoading = false;
    }
    if (state.replayLoaded && state.tab === "research" && state.researchSub === "history") {
      mountResearchCharts();
    }
    return state.replayLoaded;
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
      if (prices?.readings?.QQQ?.margin?.extended_replay?.series?.length > 10) state.replayLoaded = true;
    } else if (force) {
      state.replayLoaded = false;
    }
    const analogs = window.wealthGuideAnalogs;
    const fresh = pricesOk && analogsOk && prices?.public_mode && analogs?.assets
      && prices !== priorCore && analogs !== priorAnalogs;
    if (!fresh && state.snapshot) return false;
    if (prices?.public_mode) state.snapshot = prices;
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
        if (state.tab === "exec" && state.execSub === "journal") state.execSub = "entry";
        renderApp();
        window.scrollTo({ top: 0, behavior: "instant" });
      });
    });
    $("more-back").onclick = () => { state.execSub = "entry"; renderApp(); window.scrollTo(0, 0); };
    $("btn-lock").onclick = openVaultSheet;
    $("btn-prefs")?.addEventListener("click", openSettingsSheet);
    $("btn-refresh-bar")?.addEventListener("click", openSettingsSheet);
    $("fs-chart-close").onclick = () => window.wealthMobileCharts?.closeFullscreenChart();
    bindSheet();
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
          if ((state.tab === "exec" && state.execSub === "entry") || state.tab === "today") {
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
      state.tab = "exec"; state.execSub = "entry";
    } else if (["tab-more-semi", "semiconductor-lighthouse", "semi-mc-host"].includes(h)) {
      state.tab = "exec"; state.execSub = "semi";
    } else if (["tab-more-v32", "financing-round", "round-position-title", "round-macro-title", "round-evidence-title", "v2-state-rules"].includes(h)) {
      state.tab = "exec"; state.execSub = "v32";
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
