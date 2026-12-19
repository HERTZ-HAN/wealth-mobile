"use strict";

/**
 * 财富研究 · 移动原生 V3 应用主引擎
 *
 * 底部 5 槽导航：
 * - 今日 (today)：3 秒看三账户状态 + 4 格核心指标（修复均线下修复误标、联动当前标的）+ [完整版: 个人持仓黑卡]
 * - 建仓 (entry)：国内 6 只人民币纳指 ETF PK 榜 & 美元 QQQM 双通道 + 多账本 + 100 股整手动态排期 + 抽屉打卡 + 微信分享文案
 * - 赔率 (odds)：独立胜率×赔率 EV 分析（三账户动态期望 + 马氏 RBP + 半凯利 g(L) + 前视镜双卡 + 71 轮画像 + 回撤修复）
 * - 行情 (market)：走势均线 / 40 年回测 / 历史拟合（双行防裁切控件 + 全配一键横屏全屏看图）
 * - 更多 (more)：两融 V3.2 标的切换与记录 + 半导体 SMH（5 项门槛/4 支柱生态雷达/剪刀差）+ 决策日志 + 测算器 + 后置折叠研报
 */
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
      meaning: "空心圈 ○ 是原始小样本均值，实心圆 ● 是挤完水分后的稳健期望；样本越少，拉回幅度越大。",
      validity: "在高噪音金融市场极其有效；代价是在极罕见的结构大拐点初期会略偏保守。",
    },
    omega_ratio: {
      title: "Omega 欧米伽比率 Ω(0)",
      plain: "把概率分布图里「0% 右边的绿面积（所有赚钱可能）」除以「0% 左边的红面积（所有亏钱可能）」。大于 1 才正期望，大于 3 属于很舒服的亏小赚大。",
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
    tab: "today",            // today | entry | odds | market | more
    entryChannel: readMarketPref(), // cn_etf_rmb | qqqm_usd
    entryOwnerScope: "self", // all | self | <memberId>（仅管理员可用 all/memberId）
    customRfByMarket: { cn_etf_rmb: null, qqqm_usd: null },
    oddsOptionA: false,
    oddsRbpAsset: "NDX",     // NDX | SMH
    oddsKellyScenario: "live", // live | option | calm
    oddsRecovKey: null,
    marketSub: "trend",      // trend | backtest | analogs
    trendSymbol: "QQQ",      // QQQ | ^GSPC | SMH
    trendRange: "1y",        // 3m | 1y | 3y | all
    backtestRange: "10y",    // 1y | 3y | 10y | all
    analogAsset: "NDX",      // NDX | SMH
    analogWindow: "120",     // 60 | 120 | 250
    analogIdx: 0,
    moreSub: "v32",          // v32 | semi | journal
    v32Symbol: "QQQ",
    snapshot: null,
    analogs: null,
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
  const getActiveEntryOwner = () => {
    const meta = getVaultMeta();
    if (!meta.unlocked || !meta.isAdmin) return "self";
    if (state.entryOwnerScope === "all") return "all";
    if (state.entryOwnerScope !== "self") {
      const exists = getManagedMembers().some((m) => m.id === state.entryOwnerScope);
      if (exists) return state.entryOwnerScope;
    }
    return "self";
  };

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
          bookOrder: Array.isArray(raw.bookOrder) ? raw.bookOrder.filter((id) => raw.books[id]) : Object.keys(raw.books),
          books: { ...raw.books },
        }
      : { version: 4, activeBookId: "", bookOrder: [], books: {} };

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
        amount: unlocked ? 100000 : 100000,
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
    const active = store.books[store.activeBookId] || store.books[store.bookOrder[0]];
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
    return { store, book };
  }

  function saveQqqmStore(store, overrideScope = null) {
    store.updatedAt = Date.now();
    const owner = overrideScope || getActiveEntryOwner();
    const effectiveScope = owner === "all" ? "self" : owner;
    if (effectiveScope !== "self" && getVaultMeta().isAdmin) {
      if (String(effectiveScope).startsWith("cloud:")) {
        const deviceId = String(effectiveScope).slice(6);
        window.wealthCloudSync?.adminUpdateMember?.(deviceId, { store });
        return;
      }
      window.wealthVault?.updateManagedAccountStore?.(effectiveScope, store);
      return;
    }
    if (!isUnlocked() && window.wealthCloudSync) {
      window.wealthCloudSync.writeGuestStore(store);
      return;
    }
    writeVaultJson(STORAGE_QQQM, store);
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

  function computeEntryContext() {
    const qm = state.snapshot?.qqqm_system || {};
    const dh = qm.data_health || {};
    const core = qm.qqqm || {};
    const lock = qm.weekly_lock || {};
    const live = qm.live_preview || {};
    const cn = qm.cn_etfs || {};
    const cnItems = Array.isArray(cn.items) ? cn.items : [];
    const { store, book } = ensureQqqmStore();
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
    // 核心对齐：已有成交时严格以首笔成交日为启动锚点、以最近成交日为后续顺延起点，绝不被历史遗留 planStartDate 覆盖！
    const effectiveStart = firstFillDate || validPlanStart || (/^\d{4}-\d{2}-\d{2}$/.test(marketRefCloseDay) ? marketRefCloseDay : marketToday);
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
      sAction = "装死拿住底仓：不割肉、不抢跑抄底，静待 Vol <45% 蓝灯。";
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

  function renderDistSvg(viz, id) {
    const W = 320, H = 96, padL = 8, padR = 8, plotW = W - padL - padR, baseY = 64, peakH = 36;
    const minV = viz.rangeMin, maxV = viz.rangeMax;
    const xOf = (val) => padL + Math.max(0, Math.min(1, (val - minV) / Math.max(1e-6, maxV - minV))) * plotW;
    const clampLblX = (x) => Math.max(padL + 28, Math.min(W - padR - 28, x));
    const sigL = Math.max(1.8, Math.abs(viz.p50 - viz.p20) / 0.8416);
    const sigR = Math.max(1.8, Math.abs(viz.p80 - viz.p50) / 0.8416);
    const pts = [];
    for (let i = 0; i <= 56; i += 1) {
      const val = minV + ((maxV - minV) * i) / 56;
      const z = (val - viz.p50) / (val < viz.p50 ? sigL : sigR);
      pts.push([xOf(val), baseY - Math.exp(-0.5 * z * z) * peakH]);
    }
    const lineD = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    const areaD = `${lineD} L${pts[pts.length - 1][0].toFixed(1)},${baseY} L${pts[0][0].toFixed(1)},${baseY} Z`;
    const xZero = xOf(0), xRaw = xOf(viz.rawEv), xEv = xOf(viz.evVal);
    // 防止 P20 / 中位 / P80 文字横坐标过近导致重叠：间距 < 54 时将「中位」下沉至第二行
    const rawP20 = clampLblX(xOf(viz.p20));
    const rawP50 = clampLblX(xOf(viz.p50));
    const rawP80 = clampLblX(xOf(viz.p80));
    const p50Crowded = Math.abs(rawP50 - rawP20) < 54 || Math.abs(rawP80 - rawP50) < 54;
    const p20Y = p50Crowded ? baseY + 13 : baseY + 16;
    const p50Y = p50Crowded ? baseY + 26 : baseY + 16;
    const p80Y = p50Crowded ? baseY + 13 : baseY + 16;
    const p20X = Math.abs(rawP80 - rawP20) < 56 ? Math.max(padL + 28, rawP20 - 16) : rawP20;
    const p80X = Math.abs(rawP80 - rawP20) < 56 ? Math.min(W - padR - 28, rawP80 + 16) : rawP80;
    return `
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="收益概率分布图">
        <defs>
          <clipPath id="cl-${id}"><rect x="${padL}" y="18" width="${Math.max(0, xZero - padL).toFixed(1)}" height="${baseY - 18}"/></clipPath>
          <clipPath id="cr-${id}"><rect x="${xZero.toFixed(1)}" y="18" width="${Math.max(0, W - padR - xZero).toFixed(1)}" height="${baseY - 18}"/></clipPath>
        </defs>
        <text x="${padL}" y="11" font-size="9.5" fill="var(--muted)">红=亏损面 / 绿=盈利面</text>
        <text x="${W - padR}" y="11" font-size="9.5" text-anchor="end" fill="var(--brand)">${viz.isFullBase ? "全期基准" : `原${fmtPct(viz.rawEv, true, 1)} → 收${fmtPct(viz.evVal, true, 1)}`}</text>
        <path d="${areaD}" fill="var(--danger)" fill-opacity="0.28" clip-path="url(#cl-${id})"/>
        <path d="${areaD}" fill="var(--ok)" fill-opacity="0.28" clip-path="url(#cr-${id})"/>
        <path d="${lineD}" fill="none" stroke="var(--ink-2)" stroke-width="1.3" opacity="0.5"/>
        <line x1="${padL}" y1="${baseY}" x2="${W - padR}" y2="${baseY}" stroke="var(--line-strong)" stroke-width="1"/>
        <line x1="${xZero.toFixed(1)}" y1="20" x2="${xZero.toFixed(1)}" y2="${baseY + 3}" stroke="var(--muted)" stroke-width="1" stroke-dasharray="2 2"/>
        ${!viz.isFullBase ? `<circle cx="${xRaw.toFixed(1)}" cy="22" r="3.2" fill="var(--surface)" stroke="var(--muted)" stroke-width="1.4"/>` : ""}
        <circle cx="${xEv.toFixed(1)}" cy="22" r="3.8" fill="${viz.evVal >= 0 ? "var(--ok)" : "var(--danger)"}" stroke="var(--surface)" stroke-width="1.3"/>
        ${p50Crowded ? `<line x1="${xOf(viz.p50).toFixed(1)}" y1="${baseY}" x2="${rawP50.toFixed(1)}" y2="${p50Y - 9}" stroke="var(--muted)" stroke-width="0.8" stroke-dasharray="1.5 1.5"/>` : ""}
        <text x="${p20X.toFixed(1)}" y="${p20Y}" text-anchor="middle" font-size="9" fill="var(--danger)">P20 ${fmtPct(viz.p20, true, 0)}</text>
        <text x="${rawP50.toFixed(1)}" y="${p50Y}" text-anchor="middle" font-size="9" fill="var(--ink)">中位 ${fmtPct(viz.p50, true, 0)}</text>
        <text x="${p80X.toFixed(1)}" y="${p80Y}" text-anchor="middle" font-size="9" fill="var(--ok)">P80 ${fmtPct(viz.p80, true, 0)}</text>
      </svg>
    `;
  }

  /* ========================================================================
   * 5. 渲染 Tab 1：今日决策（极简清晰 · 状态零误标 · 联动当前标的）
   * ======================================================================== */
  function renderTodayTab() {
    const v32 = computeV32Decision(state.v32Symbol);
    const sm = computeSemiSummary();
    const ctx = computeEntryContext();
    const valMarkets = state.snapshot?.forward_valuation?.markets || [];
    const ndxFwd = valMarkets.find((x) => x.symbol === "QQQ");
    const vixVal = state.snapshot?.vol_stress?.series?.vix?.value ?? ctx.qm.factors?.vix;
    const ndxRbp120 = state.analogs?.assets?.NDX?.mahalanobis_rbp?.horizons?.d120;

    const unlocked = isUnlocked();
    const baa = v32.macro?.series?.BAA10Y;
    const nfci = v32.macro?.series?.NFCI;
    const vol = v32.weekly?.volatility;
    const volPct = Number.isFinite(vol) ? Math.min(100, (vol / 50) * 100) : 0;
    const dev200 = v32.weekly?.deviation;
    const closeDev200 = v32.close?.deviation;
    const showCloseHint = Number.isFinite(closeDev200) && Math.abs(closeDev200 - (dev200 ?? closeDev200)) > 0.3;

    // 仅在拥有 showPersonalCard 权限（管理员/本人完整版）时展示「个人持仓黑卡」，成员绝不可见
    const vaultMeta = getVaultMeta();
    let ownerCardHtml = "";
    if (unlocked && vaultMeta.permissions?.showPersonalCard) {
      const remSec = window.wealthVault?.getRemainingLockSeconds?.() || 0;
      const remTxt = `${Math.floor(remSec / 60)}:${String(remSec % 60).padStart(2, "0")}`;
      const progressToCost = sm.avgCost > 0 ? Math.max(4, Math.min(100, (sm.close / sm.avgCost) * 100)) : 100;
      const acctAText = v32.pos.status === "held" ? `已融资 ${v32.pos.cap ? Math.round(v32.pos.cap * 100) + "%" : ""}` : "未融资";
      const allMyBooks = Object.values(ctx.store.books || {});
      const bookSummaryTxt = allMyBooks.length > 1 ? `已建 ${allMyBooks.length} 本账本` : `建仓预算 ${fmtMoney(ctx.budget, ctx.isRmb)}`;
      ownerCardHtml = `
        <section class="owner-vault-card" aria-label="我的完整持仓总览">
          <div class="owner-vault-head">
            <span class="owner-vault-title">🔓 ${esc(vaultMeta.ownerLabel || "我的完整账户")} · 持仓总览</span>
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
            <span>账户 A：${acctAText} · ${esc(bookSummaryTxt)}</span>
            <button type="button" class="owner-quick-link" id="today-edit-semi">调整持仓 ›</button>
          </div>
        </section>
      `;
    }

    const railPts = [sm.ma20, sm.close, sm.ma200, sm.sell1, unlocked ? sm.avgCost : null].filter((x) => Number.isFinite(x) && x > 0);
    const rLo = railPts.length ? Math.min(...railPts) * 0.94 : 300;
    const rHi = railPts.length ? Math.max(...railPts) * 1.04 : 650;
    const rPos = (v) => `${Math.max(3, Math.min(97, ((v - rLo) / Math.max(1, rHi - rLo)) * 100)).toFixed(1)}%`;

    const macroLabel = (st) => {
      if (!st) return { txt: "待核", col: "var(--warn)" };
      if (st.state === "green") return { txt: "● 绿灯", col: "var(--ok)" };
      if (st.state === "red") return { txt: "● 红灯", col: "var(--danger)" };
      return { txt: st.fallback_from_cache ? "暂用旧值" : "待核", col: "var(--warn)" };
    };
    const baaMeta = macroLabel(baa);
    const nfciMeta = macroLabel(nfci);

    const activePxLabel = v32.symbol !== "QQQ" && Number.isFinite(v32.liveEtfQuote?.price)
      ? `${v32.symbolLabel} ¥${fmt3(v32.liveEtfQuote.price)} · QQQ $${fmt2(v32.close?.price)}`
      : `QQQ 基准 $${fmt2(v32.close?.price)}`;

    const entrySubLine = ctx.isRmb && ctx.cheapestCn
      ? `最便宜 ${ctx.cheapestCn.code} 溢 ${fmtPct(ctx.cheapestCn.est_prem_pct, true, 1)}`
      : `距年线 ${fmtPct(ctx.core.dev200_pct, true, 1)}`;

    return `
      <div class="stack">
        ${ownerCardHtml}

        <!-- 核心英雄卡：账户 A · 纳指 V3.2 本周决策 -->
        <section class="card hero-decision" data-tone="${v32.tone}">
          <div class="card-head">
            <span class="eyebrow inline-title">账户 A · 两融 V3.2 (${esc(v32.symbolLabel)}) ${tipBtn("vol20")}</span>
            <span class="pill ${v32.tone}">${esc(v32.actionTitle)}</span>
          </div>
          <div class="hero-main">
            <span class="hero-value num">${esc(v32.capText)}</span>
            <span class="hero-action-tag num" style="text-align:right;font-size:12px;">
              周检 ${esc(v32.weekly?.date || "—")}<br>${esc(activePxLabel)}
            </span>
          </div>
          <p class="hero-reason">${esc(v32.reason)}</p>

          <div class="metric-grid-2">
            <div class="metric-tile">
              <div class="metric-tile-top">
                <span class="inline-title">20日波动${tipBtn("vol20")}</span>
                <span style="color:${v32.weekly?.vol_ok ? "var(--ok)" : "var(--danger)"};font-weight:700">${v32.weekly?.vol_ok ? "通过" : "超红线"}</span>
              </div>
              <strong class="num">${Number.isFinite(vol) ? vol.toFixed(1) + "%" : "—"}</strong>
              <div class="mini-progress"><i class="${v32.weekly?.vol_ok ? "" : "is-bad"}" style="width:${volPct.toFixed(0)}%"></i></div>
              <small>须低于 30.0%（日收 ${Number.isFinite(v32.close?.volatility) ? v32.close.volatility.toFixed(1) + "%" : "—"}）</small>
            </div>
            <div class="metric-tile">
              <div class="metric-tile-top">
                <span class="inline-title">距200日线${tipBtn("dev200")}</span>
                <span style="color:${v32.trendMeta.color};font-weight:700">${esc(v32.trendMeta.label)}</span>
              </div>
              <strong class="num">${fmtPct(dev200, true, 2)}</strong>
              <small class="num">MA200 $${fmt2(v32.weekly?.ma200)}${showCloseHint ? ` · 日收 ${fmtPct(closeDev200, true, 2)}${v32.close?.repair ? "(修复)" : ""}` : " · 新开+2%"}</small>
            </div>
            <div class="metric-tile">
              <div class="metric-tile-top">
                <span class="inline-title">信用 BAA${tipBtn("baa10y")}</span>
                <span style="color:${baaMeta.col};font-weight:700">${baaMeta.txt}</span>
              </div>
              <strong class="num">${Number.isFinite(baa?.value) ? baa.value.toFixed(2) + "%" : "—"}</strong>
              <small class="num">${baa?.date ? `${baa.date.slice(5)} · ` : ""}20日 ${Number.isFinite(baa?.change) ? (baa.change > 0 ? "+" : "") + baa.change.toFixed(2) + "pp" : "—"}</small>
            </div>
            <div class="metric-tile">
              <div class="metric-tile-top">
                <span class="inline-title">金融 NFCI${tipBtn("nfci")}</span>
                <span style="color:${nfciMeta.col};font-weight:700">${nfciMeta.txt}</span>
              </div>
              <strong class="num">${Number.isFinite(nfci?.value) ? nfci.value.toFixed(3) : "—"}</strong>
              <small class="num">${nfci?.date ? `${nfci.date.slice(5)} · ` : ""}8周 ${Number.isFinite(nfci?.change) ? (nfci.change > 0 ? "+" : "") + nfci.change.toFixed(3) : "—"}</small>
            </div>
          </div>

          <div class="card-foot-links">
            <button type="button" class="text-btn" data-jump-tab="market" data-jump-sub="trend">看走势与横屏图 ›</button>
            <button type="button" class="text-btn" data-jump-tab="more" data-jump-sub="v32">切标的 / 记融资 ›</button>
          </div>
        </section>

        <!-- 账户 B：现金建仓（直达国内人民币纳指 ETF / QQQM） -->
        <section class="card card-compact signal-card" data-jump-tab="entry">
          <div class="card-head">
            <span class="eyebrow">账户 B · ${ctx.isRmb ? "国内纳指 ETF 建仓" : "美元 QQQM 建仓"}</span>
            <span class="pill ${ctx.regimeTone}">${esc(ctx.regimeLabel)}</span>
          </div>
          <div class="signal-price-row">
            <span class="signal-price num">${ctx.isRmb ? `¥${fmt3(ctx.cheapestCn?.price || ctx.refPrice)}` : `$${fmt2(ctx.usdPrice)}`}</span>
            <span class="pill plain num">${esc(entrySubLine)} · 已打卡 ${ctx.fills.length} 笔</span>
          </div>
          <p class="signal-summary">${esc(ctx.regimeBrief)}</p>
        </section>

        <!-- 账户 B：半导体信号灯 SMH -->
        <section class="card card-compact signal-card" data-jump-tab="more" data-jump-sub="semi">
          <div class="card-head">
            <span class="eyebrow inline-title">账户 B · 半导体信号灯 (SMH)${tipBtn("scissors")}</span>
            <span class="pill ${sm.tone}">${esc(sm.sig.badge || "待更新")}</span>
          </div>
          <div class="signal-price-row">
            <span class="signal-price num">$${fmt2(sm.close)}</span>
            <span class="pill plain num">买点 ${sm.passedCount}/${sm.checklist.length || 5} · 生态 ${Number.isFinite(Number(sm.eco?.score)) ? Number(sm.eco.score).toFixed(0) + "分" : "—"}</span>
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

        <!-- 3 项核心体温胶囊 -->
        <div class="pulse-strip-3">
          <button type="button" class="pulse-mini" data-jump-tab="market" data-jump-sub="trend">
            <small>纳指前瞻 PE</small>
            <strong class="num">${ndxFwd?.pe ? ndxFwd.pe.toFixed(1) + "x" : "—"}</strong>
            <span>5年 ${ndxFwd?.rank5y != null ? ndxFwd.rank5y.toFixed(0) + "%分位" : "—"}</span>
          </button>
          <button type="button" class="pulse-mini" data-jump-tab="odds">
            <small>恐慌指数 VIX</small>
            <strong class="num">${Number.isFinite(vixVal) ? vixVal.toFixed(1) : "—"}</strong>
            <span>${vixVal >= 28 ? "偏高警戒" : vixVal >= 20 ? "轻度抬升" : "平稳区"}</span>
          </button>
          <button type="button" class="pulse-mini" data-jump-tab="odds">
            <small>马氏120日 EV</small>
            <strong class="num">${ndxRbp120?.ev != null ? fmtPct(ndxRbp120.ev, true, 1) : "—"}</strong>
            <span>Ω ${ndxRbp120?.omega != null ? ndxRbp120.omega.toFixed(2) : "—"} ›</span>
          </button>
        </div>
      </div>
    `;
  }

  /* ========================================================================
   * 6. 渲染 Tab 2：建仓（P1 人民币场内纳指 ETF PK 榜 + 美元 QQQM 双通道）
   * ======================================================================== */
  function renderEntryTab() {
    const vaultMeta = getVaultMeta();
    const unlocked = vaultMeta.unlocked;
    const isAdmin = vaultMeta.isAdmin;
    const members = isAdmin ? getManagedMembers() : [];
    const activeOwner = getActiveEntryOwner();
    const activeMember = activeOwner !== "self" && activeOwner !== "all" ? members.find((m) => m.id === activeOwner) : null;

    const syncSt = window.wealthCloudSync?.getStatus?.() || { configured: false, syncState: "local", nickname: "本机访客" };
    const syncBadgeMap = {
      local: { cls: "plain", txt: "已存本机" },
      syncing: { cls: "warn", txt: "同步中…" },
      synced: { cls: "ok", txt: "云端已同步" },
      error: { cls: "warn", txt: "待联网重试" },
    };
    const sb = syncBadgeMap[syncSt.syncState] || syncBadgeMap.local;

    // 管理员多账号视角切换条（管理员且存在本地托管或云端上报成员时显示；也可一键刷新云端）
    const selfRawCount = Object.keys(readScopedQqqmRaw("self")?.books || {}).length;
    const totalAllCount = selfRawCount + members.reduce((acc, m) => acc + Object.keys(m.qqqmStore?.books || {}).length, 0);
    const scopeBarHtml = (isAdmin && (members.length > 0 || syncSt.configured)) ? `
      <div class="owner-scope-bar" role="tablist" aria-label="成员视角切换">
        <button type="button" class="scope-pill ${activeOwner === "all" ? "is-active" : ""}" data-entry-scope="all">全部总览 (${totalAllCount})</button>
        <button type="button" class="scope-pill ${activeOwner === "self" ? "is-active" : ""}" data-entry-scope="self">我自己 (${selfRawCount})</button>
        ${members.map((m) => {
          const mc = Object.keys(m.qqqmStore?.books || {}).length;
          return `<button type="button" class="scope-pill ${activeOwner === m.id ? "is-active" : ""}" data-entry-scope="${esc(m.id)}">${esc(m.displayName)} (${mc})</button>`;
        }).join("")}
        ${syncSt.configured ? `<button type="button" class="scope-pill" id="btn-cloud-refresh" style="border-style:dashed;">↻ 刷新云端</button>` : ""}
      </div>
    ` : "";

    // 未登录亲友端极简身份条（打开免注册即用，刷新不丢，可选改昵称与换机找回）
    const guestSyncBarHtml = !unlocked ? `
      <section class="card card-compact" style="padding:9px 12px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <div style="min-width:0;display:flex;align-items:center;gap:6px;">
            <span style="font-size:12.5px;font-weight:650;color:var(--ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">我的账本：${esc(syncSt.nickname)}</span>
            <span class="pill ${sb.cls}" id="guest-sync-badge" style="padding:2px 7px;font-size:10px;flex-shrink:0;">${sb.txt}</span>
          </div>
          <button type="button" class="mini-action-btn" id="btn-guest-profile" style="flex-shrink:0;">昵称 / 找回</button>
        </div>
      </section>
    ` : "";

    // 若管理员切到「全部总览」，展示全部成员 + 全部币种账本全景卡片，点击任意一张直达对应详情
    if (isAdmin && members.length > 0 && activeOwner === "all") {
      const allEntries = [];
      const selfStore = readScopedQqqmRaw("self") || { books: {}, bookOrder: [] };
      const pushStoreEntries = (ownerId, ownerName, st) => {
        const bks = st?.books || {};
        const ord = Array.isArray(st?.bookOrder) && st.bookOrder.length ? st.bookOrder : Object.keys(bks);
        for (const bid of ord) {
          const b = bks[bid];
          if (b) allEntries.push({ ownerId, ownerName, book: b, stats: summarizeBookMetrics(b) });
        }
      };
      pushStoreEntries("self", vaultMeta.ownerLabel || "我自己", selfStore);
      for (const m of members) pushStoreEntries(m.id, m.displayName, m.qqqmStore);

      return `
        <div class="stack">
          ${scopeBarHtml}
          <section class="card">
            <div class="card-head" style="margin-bottom:8px;">
              <span class="eyebrow">🔓 全部成员建仓账本全景（${allEntries.length} 本）</span>
              <span class="pill ok">仅管理员可见</span>
            </div>
            <p class="hero-reason" style="font-size:12px;margin-bottom:10px;">点选任意账本即可切入该成员视角查看排期、打卡成交、修改预算或生成微信计划。各成员用自己的账号和密码登录时仅能看到自己的数据。</p>
            <div class="overview-book-list">
              ${allEntries.length ? allEntries.map((item) => `
                <button type="button" class="overview-book-card" data-jump-owner="${esc(item.ownerId)}" data-jump-book="${esc(item.book.id)}" data-jump-market="${esc(item.book.market || "cn_etf_rmb")}">
                  <div class="overview-book-top">
                    <span class="overview-book-title">${esc(item.book.name || "未命名账本")}</span>
                    <span class="pill ${item.stats.isRmb ? "ok" : "plain"}" style="font-size:10px;padding:2px 7px;flex-shrink:0;">${item.stats.isRmb ? "人民币" : "美元"} · ${esc(item.book.etfCode || (item.stats.isRmb ? "513390" : "QQQM"))}</span>
                  </div>
                  <div class="overview-book-meta num">
                    <span>归属：${esc(item.ownerName)}</span>
                    <span>已投 ${fmtMoney(item.stats.spent, item.stats.isRmb)} / ${fmtMoney(item.stats.budget, item.stats.isRmb)}（${item.stats.fillCount}笔）</span>
                  </div>
                  <div class="mini-progress" style="height:4px;margin-top:2px;"><i style="width:${item.stats.pct.toFixed(1)}%"></i></div>
                </button>
              `).join("") : `<p style="margin:0;font-size:12.5px;color:var(--muted);">暂无建仓账本，切到「我自己」新建或导入 JSON。</p>`}
            </div>
          </section>
        </div>
      `;
    }

    const ctx = computeEntryContext();
    const isRmb = ctx.isRmb;
    const allScopeBooks = ctx.store.bookOrder.map((id) => ctx.store.books[id]).filter(Boolean);
    const cnCount = allScopeBooks.filter((b) => b.market === "cn_etf_rmb").length;
    const usdCount = allScopeBooks.filter((b) => b.market === "qqqm_usd").length;
    const sameMarketBooks = allScopeBooks.filter((b) => b.market === ctx.book.market);

    const presets = isRmb
      ? [[20000, "¥2万"], [50000, "¥5万"], [100000, "¥10万"], [200000, "¥20万"], [300000, "¥30万"], [500000, "¥50万"]]
      : [[5000, "$5k"], [10000, "$10k"], [20000, "$20k"], [30000, "$30k"], [50000, "$50k"], [100000, "$100k"]];

    const pauseBanner = ctx.isPaused
      ? `<div class="notice-strip">⚠ 部分宏观双灯或核心读数处于核验中（<code>${esc(ctx.macroState)}</code>），当前展示最近有效收盘与排期供试算，正式下单前请核对实时盘面。</div>`
      : "";

    // 跨通道全账本直达胶囊（附带成交笔数角标，杜绝切通道后找不到已买账本）
    const crossChannelStrip = (cnCount > 0 && usdCount > 0) ? `
      <div class="all-books-strip" aria-label="全部账本直达">
        ${allScopeBooks.map((b) => {
          const isB = b.id === ctx.book.id;
          const fc = Array.isArray(b.fills) ? b.fills.length : 0;
          return `<button type="button" class="mini-book-chip ${isB ? "is-active" : ""}" data-jump-owner="${esc(activeOwner)}" data-jump-book="${esc(b.id)}" data-jump-market="${esc(b.market)}"><b>${b.market === "cn_etf_rmb" ? "¥" : "$"}</b>${esc(b.name)}${fc > 0 ? `<em style="font-style:normal;color:${isB ? "var(--brand)" : "var(--ok)"};font-weight:700;">·${fc}笔</em>` : ""}</button>`;
        }).join("")}
      </div>
    ` : "";

    const ledgerTitle = activeMember
      ? `正在代管：${esc(activeMember.displayName)}${activeMember.isCloud ? ` <button type="button" class="mini-action-btn" id="btn-cloud-member-mgr" data-dev="${esc(activeMember.deviceId)}" style="margin-left:4px;height:22px;padding:0 7px;font-size:10.5px;">改备注/移除</button>` : ""}`
      : (unlocked ? `🔓 ${esc(vaultMeta.ownerLabel || "我的独立加密账本")}` : "独立账本（本机自动保存）");

    // 6 只人民币场内纳指 ETF 溢价 PK 榜
    const cnPkHtml = isRmb ? `
      <section class="card card-compact">
        <div class="card-head">
          <span class="eyebrow inline-title">6 只国内纳指 ETF 实时溢价 PK 榜${tipBtn("cn_premium")}</span>
          <span class="pill plain num">${ctx.cn.quote_day ? `报价 ${esc(ctx.cn.quote_day.slice(5))}` : "实时比价"}</span>
        </div>
        ${ctx.cheapestCn && Number.isFinite(ctx.cn.save_vs_ref_pp) && ctx.cn.save_vs_ref_pp > 0 ? `
          <div class="notice-strip is-ok" style="margin-bottom:10px;">
            当前低费率最便宜：<strong>${esc(ctx.cheapestCn.code)} ${esc(ctx.cheapestCn.name)}</strong>（估算溢价 <strong>${fmtPct(ctx.cheapestCn.est_prem_pct, true, 2)}</strong>），较 ${esc(ctx.cn.save_ref_code || "513100")} 立省 <strong class="num">${ctx.cn.save_vs_ref_pp.toFixed(2)}pp</strong> · 点击卡片切换执行标的
          </div>
        ` : ""}
        <div class="pk-list">
          ${ctx.cnItems.map((it) => {
            const isBest = Boolean(it.is_cheapest && it.tradable);
            const isPicked = ctx.pickedCn?.code === it.code;
            const susp = Boolean(it.suspended || it.status === "suspended");
            const amtTxt = Number.isFinite(it.turnover_wan)
              ? (it.turnover_wan >= 10000 ? `${(it.turnover_wan / 10000).toFixed(2)}亿` : `${Math.round(it.turnover_wan)}万`)
              : "—";
            const premTone = !Number.isFinite(it.est_prem_pct) ? "plain" : it.est_prem_pct >= 12 ? "danger" : it.vs_med60_pp > 3 ? "warn" : "ok";
            return `
              <div class="pk-card ${isBest ? "is-best" : ""} ${isPicked ? "is-picked" : ""} ${susp ? "is-suspended" : ""}" data-pick-cn="${esc(it.code)}" data-tradable="${it.tradable ? "1" : "0"}">
                <div class="pk-top">
                  <div class="pk-name">
                    <strong>${esc(it.name)}</strong>
                    <span class="num">${esc(it.code)} · 费率 ${it.fee_pct}%</span>
                    ${isBest ? `<span class="pill ok" style="padding:2px 7px;font-size:10px;">最便宜</span>` : ""}
                    ${susp ? `<span class="pill danger" style="padding:2px 7px;font-size:10px;">停牌</span>` : ""}
                    ${!it.low_fee ? `<span class="pill plain" style="padding:2px 6px;font-size:10px;">高费率对照</span>` : ""}
                  </div>
                  <span class="pill ${premTone} num" style="padding:3px 8px;font-size:11px;">${Number.isFinite(it.est_prem_pct) ? `溢 ${fmtPct(it.est_prem_pct, true, 2)}` : "待核"}</span>
                </div>
                <div class="pk-meta num">
                  <span>现价 <b>¥${fmt3(it.price)}</b> ${Number.isFinite(it.chg_pct) ? `<em style="font-style:normal;color:${it.chg_pct >= 0 ? "var(--danger)" : "var(--ok)"}">${fmtPct(it.chg_pct, true, 2)}</em>` : ""}</span>
                  <span>估净值 <b>${Number.isFinite(it.est_nav) ? it.est_nav.toFixed(4) : "—"}</b></span>
                  <span>成交额 <b>${amtTxt}</b></span>
                </div>
                <div class="pk-sub num">
                  <span>${(() => {
                    const parts = [];
                    if (Number.isFinite(it.med30_prem_pct)) {
                      const d30 = Number.isFinite(it.vs_med30_pp) ? ` (${it.vs_med30_pp > 0 ? "+" : ""}${it.vs_med30_pp.toFixed(1)}pp)` : "";
                      parts.push(`30日中位 ${fmtPct(it.med30_prem_pct, true, 1)}${d30}`);
                    }
                    if (Number.isFinite(it.med60_prem_pct)) {
                      const d60 = Number.isFinite(it.vs_med60_pp) ? ` (${it.vs_med60_pp > 0 ? "+" : ""}${it.vs_med60_pp.toFixed(1)}pp)` : "";
                      parts.push(`60日中位 ${fmtPct(it.med60_prem_pct, true, 1)}${d60}`);
                    }
                    return parts.length ? parts.join(" · ") : "历史溢价中位积累中";
                  })()}</span>
                  <span style="white-space:nowrap;">${isPicked ? "✓ 当前选用" : (it.tradable ? "点选切换" : "不可买")}</span>
                </div>
                ${Number.isFinite(it.next_open_est_nav) ? `<div class="pk-sub num" style="color:var(--brand)">下一开盘参考净值 ${it.next_open_est_nav.toFixed(4)}${Number.isFinite(it.overnight_us_chg_pct) ? `（隔夜美股 ${fmtPct(it.overnight_us_chg_pct, true, 2)}）` : ""}</div>` : ""}
              </div>
            `;
          }).join("")}
        </div>
        ${Number.isFinite(ctx.cn.usdcny) ? `<small style="display:block;margin-top:8px;color:var(--muted);" class="num">参考汇率 USD/CNY ${ctx.cn.usdcny.toFixed(4)}（${esc(ctx.cn.usdcny_date || "")}）· 短债默认年化 ${ctx.cn.default_rf_pct ?? 1.5}%</small>` : ""}
      </section>
    ` : "";

    return `
      <div class="stack">
        ${scopeBarHtml}
        ${guestSyncBarHtml}
        <!-- 双通道切换（附带当前视角下各通道账本数量） -->
        <div class="seg-bar" role="tablist" aria-label="建仓通道">
          <button type="button" class="seg-btn ${isRmb ? "is-active" : ""}" data-entry-ch="cn_etf_rmb">🇨🇳 人民币 ETF${cnCount ? ` (${cnCount})` : ""}</button>
          <button type="button" class="seg-btn ${!isRmb ? "is-active" : ""}" data-entry-ch="qqqm_usd">🇺🇸 美元 QQQM${usdCount ? ` (${usdCount})` : ""}</button>
        </div>

        ${pauseBanner}

        <!-- 多账本切换与管理 -->
        <section class="card card-compact">
          <div class="card-head" style="margin-bottom:8px;">
            <span class="eyebrow">${ledgerTitle}</span>
            <span class="pill ${ctx.regimeTone}">${esc(ctx.regimeLabel)}</span>
          </div>
          ${crossChannelStrip}
          <div class="book-bar">
            ${sameMarketBooks.map((b) =>
              `<button type="button" class="book-tab ${b.id === ctx.book.id ? "is-active" : ""}" data-book-pick="${esc(b.id)}">${esc(b.name)}</button>`
            ).join("")}
            <button type="button" class="book-tab is-add" id="btn-book-new">＋ 新建账本</button>
          </div>
          <div class="book-actions-row">
            <button type="button" class="mini-action-btn is-brand" id="btn-entry-share">微信</button>
            <button type="button" class="mini-action-btn" id="btn-book-import">导入</button>
            <button type="button" class="mini-action-btn" id="btn-book-export">导出</button>
            <button type="button" class="mini-action-btn" id="btn-book-rename">改名</button>
            <button type="button" class="mini-action-btn" id="btn-book-clone">复制</button>
            ${sameMarketBooks.length > 1 ? `<button type="button" class="mini-action-btn is-danger" id="btn-book-del">删</button>` : ""}
          </div>
        </section>

        <!-- 当前执行摘要与预算/短债设置 -->
        <section class="card">
          <div class="card-head">
            <span class="eyebrow">${isRmb ? `当前执行标的 · ${esc(ctx.pickedCn?.code || ctx.book.etfCode)} ${esc(ctx.pickedCn?.name || "")}` : "当前执行标的 · 美元现货 QQQM"}</span>
            <span class="pill plain num">${isRmb ? `¥${fmt3(ctx.refPrice)}` : `$${fmt2(ctx.refPrice)}`}</span>
          </div>
          <p class="hero-reason" style="font-size:12.5px;margin-bottom:10px;">${esc(ctx.regimeBrief)}</p>

          <div class="grid-2">
            <div class="field" style="margin-bottom:0;">
              <label for="entry-budget-inp">总预算（${isRmb ? "人民币 ¥" : "美元 $"}）</label>
              <input id="entry-budget-inp" type="number" class="input num" min="0" step="${isRmb ? 5000 : 1000}" value="${Math.round(ctx.budget)}">
            </div>
            <div class="field" style="margin-bottom:0;">
              <label for="entry-rf-inp">短债年化（%）</label>
              <input id="entry-rf-inp" type="number" class="input num" min="0" max="15" step="0.1" value="${ctx.rfPct.toFixed(2)}">
            </div>
          </div>
          <div class="field" style="margin-top:8px;margin-bottom:0;">
            <label for="entry-start-inp">${ctx.firstFillDate
              ? `启动锚点日期（已按首笔成交日锁定 · 后续从 ${esc(ctx.lastFillDate)} 顺延）`
              : "启动锚点日期（未成交前可自定，留空取最近交易日）"}</label>
            <input id="entry-start-inp" type="date" class="input num" value="${esc(ctx.effectiveStart || "")}" ${ctx.firstFillDate ? "disabled" : ""}>
          </div>
          <div class="preset-grid">
            ${presets.map(([amt, lbl]) =>
              `<button type="button" class="preset-btn num ${Math.round(ctx.budget) === amt ? "is-active" : ""}" data-entry-preset="${amt}">${lbl}</button>`
            ).join("")}
          </div>
          <div style="display:flex;gap:8px;margin-top:10px;">
            <button type="button" class="btn-secondary" id="entry-params-save" style="height:38px;font-size:13px;">更新参数与锚点</button>
            <button type="button" class="btn-primary" id="entry-manual-fill" style="height:38px;font-size:13px;">＋ 记一笔成交</button>
          </div>

          <div class="owner-progress-row num" style="color:var(--muted);margin-top:12px;">
            <span>已投 ${fmtMoney(ctx.spent, isRmb)} / ${fmtMoney(ctx.budget, isRmb)}</span>
            <span>${ctx.totalShares > 0 ? `均价 ${isRmb ? "¥" + fmt3(ctx.avgFill) : "$" + fmt2(ctx.avgFill)}` : `${ctx.progressPct.toFixed(0)}%`}</span>
          </div>
          <div class="mini-progress" style="height:6px;"><i style="width:${ctx.progressPct.toFixed(1)}%"></i></div>
          <div class="metric-grid-2" style="margin-top:10px;">
            <div class="metric-tile">
              <div class="metric-tile-top"><span>剩余待买现金</span></div>
              <strong class="num">${fmtMoney(ctx.remCash, isRmb)}</strong>
              <small class="num">${ctx.overSpent > 0.5 ? `⚠ 已超支 ${fmtMoney(ctx.overSpent, isRmb)}` : `剩余 ${ctx.remCount} 笔 · 约增息 ${fmtMoney(ctx.totalInterest, isRmb)}`}</small>
            </div>
            <div class="metric-tile">
              <div class="metric-tile-top"><span>已购持仓与浮盈</span></div>
              <strong class="num" style="color:${ctx.pnlPct === null ? "var(--ink)" : ctx.pnlPct >= 0 ? "var(--ok)" : "var(--danger)"}">${ctx.pnlPct !== null ? fmtPct(ctx.pnlPct, true, 1) : "—"}</strong>
              <small class="num">${ctx.totalShares > 0 ? `${isRmb ? `${Math.round(ctx.totalShares)}股` : `${ctx.totalShares.toFixed(2)}股`} · ${ctx.pnl !== null ? fmtMoney(ctx.pnl, isRmb) : "待核"}` : "尚未打卡成交"}</small>
            </div>
          </div>
        </section>

        ${cnPkHtml}

        <!-- 与电脑端对齐：4 道防守护栏最新距离 -->
        ${(() => {
          const f = ctx.qm.factors || {};
          const dev = Number(ctx.core.dev200_pct);
          const baaPct = Number(f.baa10y_pct);
          const baaChg = Number(f.baa_chg20_pp);
          const nfciV = Number(f.nfci);
          const nfciChg = Number(f.nfci_chg);
          const fwdPe = Number(f.fwd_pe);
          const pePrem = Number(f.pe_prem_vs_spx);
          const g1Ok = Number.isFinite(dev) ? dev > -2.0 : null;
          const g2Red = Boolean(f.macro_red) || (Number.isFinite(baaChg) && baaChg >= 0.25) || (Number.isFinite(nfciChg) && nfciChg >= 0.12);
          const g2Stale = f.macro_state === "stale";
          const g3Red = (Number.isFinite(baaPct) && baaPct >= 3.00) || (Number.isFinite(nfciV) && nfciV >= 0.25);
          const g4Red = (Number.isFinite(fwdPe) && fwdPe >= 32) || (Number.isFinite(pePrem) && pePrem >= 1.65);
          return `
            <section class="card card-compact">
              <div class="card-head" style="margin-bottom:8px;">
                <span class="eyebrow">4 道防守护栏距离（周五锁档）</span>
                <span class="pill ${g2Stale ? "warn" : (g1Ok && !g2Red && !g3Red && !g4Red ? "ok" : "danger")}">${g2Stale ? "双灯核验中" : (g1Ok && !g2Red && !g3Red && !g4Red ? "全绿顺风" : "触发防守")}</span>
              </div>
              <div class="metric-grid-2" style="margin-top:0;">
                <div class="metric-tile">
                  <div class="metric-tile-top"><span>年线 −2%</span><span style="color:${g1Ok === false ? "var(--danger)" : "var(--ok)"};font-weight:700;">${g1Ok === false ? "已跌破" : "站上"}</span></div>
                  <strong class="num" style="font-size:15.5px;">${fmtPct(dev, true, 2)}</strong>
                  <small class="num">MA200 $${fmt2(ctx.core.ma200)}</small>
                </div>
                <div class="metric-tile">
                  <div class="metric-tile-top"><span>双灯变化</span><span style="color:${g2Stale ? "var(--warn)" : (g2Red ? "var(--danger)" : "var(--ok)")};font-weight:700;">${g2Stale ? "暂用旧值" : (g2Red ? "转紧" : "温和")}</span></div>
                  <strong class="num" style="font-size:14.5px;">${Number.isFinite(baaChg) ? (baaChg > 0 ? "+" : "") + baaChg.toFixed(2) + "pp" : "—"}</strong>
                  <small class="num">红线 +0.25 / NFCI ${Number.isFinite(nfciChg) ? (nfciChg > 0 ? "+" : "") + nfciChg.toFixed(3) : "—"} (红线 +0.12)</small>
                </div>
                <div class="metric-tile">
                  <div class="metric-tile-top"><span>绝对信用</span><span style="color:${g3Red ? "var(--danger)" : "var(--ok)"};font-weight:700;">${g3Red ? "冻结" : "安全"}</span></div>
                  <strong class="num" style="font-size:15.5px;">${Number.isFinite(baaPct) ? baaPct.toFixed(2) + "%" : "—"}</strong>
                  <small class="num">红线 ≥3.00% / NFCI ${Number.isFinite(nfciV) ? nfciV.toFixed(3) : "—"}</small>
                </div>
                <div class="metric-tile">
                  <div class="metric-tile-top"><span>极端估值</span><span style="color:${g4Red ? "var(--danger)" : "var(--ok)"};font-weight:700;">${g4Red ? "泡沫" : "安全"}</span></div>
                  <strong class="num" style="font-size:15.5px;">${Number.isFinite(fwdPe) ? fwdPe.toFixed(1) + "x" : "—"}</strong>
                  <small class="num">&lt;32x · 相对标普 ${Number.isFinite(pePrem) ? pePrem.toFixed(2) + "x" : "—"}</small>
                </div>
              </div>
            </section>
          `;
        })()}

        <!-- 剩余动态分批排期 -->
        <section class="card card-compact">
          <div class="card-head">
            <span class="eyebrow">剩余排期（${isRmb ? "100股整手 · " : ""}跳过休市日）</span>
            <span class="pill plain num">共 ${ctx.remSchedule.length} 笔 · 每 ${ctx.stepDays} 交易日</span>
          </div>
          ${ctx.switchNote ? `
            <div style="margin:-2px 0 9px;padding:7px 10px;border-radius:10px;background:${ctx.isSwitchClamp ? "var(--brand-soft)" : "rgba(148,163,184,0.12)"};border:1px solid ${ctx.isSwitchClamp ? "rgba(13,148,136,0.28)" : "var(--line)"};font-size:11.5px;line-height:1.45;color:var(--ink-2);">
              <strong style="color:${ctx.isSwitchClamp ? "var(--brand)" : "var(--ink)"};">${ctx.isSwitchClamp ? "切灯衔接" : "节奏切换"}：</strong>${esc(ctx.switchNote)}
            </div>
          ` : ""}
          ${ctx.remSchedule.length ? `
            <div class="check-list">
              ${ctx.remSchedule.map((tr) => `
                <div class="tranche-row" style="${tr.isDue ? "border-color:rgba(217,119,6,0.55);background:rgba(217,119,6,0.06);" : ((tr.isTodayDue || tr.isSwitchTriggered) ? "border-color:var(--brand);background:var(--brand-soft);" : "")}">
                  <div style="min-width:0;">
                    <strong style="display:flex;align-items:center;flex-wrap:wrap;gap:5px;">
                      <span>第 ${tr.seq} 笔 · ${tr.pctOfTotal.toFixed(0)}%</span>
                      <span class="num" style="color:var(--brand)">(${fmtMoney(tr.amount, isRmb)})</span>
                      ${tr.isDue ? `<span class="pill warn" style="padding:1px 6px;font-size:10px;">已到期·待核</span>` : (tr.isSwitchTriggered ? `<span class="pill ok" style="padding:1px 6px;font-size:10px;">切灯触发</span>` : (tr.isTodayDue ? `<span class="pill ok" style="padding:1px 6px;font-size:10px;">今日执行</span>` : `<span class="pill plain" style="padding:1px 6px;font-size:10px;">未到期</span>`))}
                    </strong>
                    <small class="num">
                      ${esc(tr.execDate)} · ${isRmb ? `${tr.wholeSh} 股（${tr.lotCount} 手）` : `约 ${tr.wholeSh >= 1 ? tr.wholeSh : tr.exactSh.toFixed(2)} 股`} ${esc(tr.symbol)}
                      ${isRmb && tr.oddCash >= 1 ? ` · <span style="white-space:nowrap">零头 ${fmtMoney(tr.oddCash, true)}</span>` : ""}
                      ${tr.estInterest >= 1 ? ` · <span style="white-space:nowrap">息 +${fmtMoney(tr.estInterest, isRmb)}</span>` : ""}
                    </small>
                  </div>
                  <button type="button" class="tranche-btn" data-tranche-fill="${tr.seq - ctx.fills.length - 1}">${tr.isDue ? "补打卡" : "打卡"}</button>
                </div>
              `).join("")}
            </div>
          ` : `<p style="margin:0;font-size:12.5px;color:var(--muted);">${ctx.overSpent > 0.5 ? "当前已超支，已停止后续排期，请核对预算或成交明细。" : "本轮预算已全部买入完成，稳步长期持有。"}</p>`}
        </section>

        <!-- 已成交明细（支持修改与撤销，全走底部抽屉） -->
        <section class="card card-compact">
          <div class="card-head">
            <span class="eyebrow">已打卡成交记录（共 ${ctx.fills.length} 笔）</span>
            <span class="pill ${unlocked ? "ok" : "plain"}">${unlocked ? "AES-256 加密保存" : "本机自动保存"}</span>
          </div>
          ${ctx.fills.length ? `
            <div class="check-list">
              ${ctx.fills.map((f, idx) => `
                <div class="fill-row">
                  <div class="fill-row-info">
                    <strong class="num">${esc(f.symbol)} · ${isRmb ? fmt3(Number(f.fillPrice)) : "$" + fmt2(Number(f.fillPrice))} × ${f.shares} 股</strong>
                    <small class="num">${esc(f.date)} · 实付 ${fmtMoney((Number(f.fillPrice) || 0) * (Number(f.shares) || 0), isRmb)}</small>
                  </div>
                  <div class="fill-row-ops">
                    <button type="button" class="mini-action-btn" data-fill-edit="${idx}">修改</button>
                    <button type="button" class="mini-action-btn is-danger" data-fill-del="${idx}">撤销</button>
                  </div>
                </div>
              `).join("")}
            </div>
          ` : `<p style="margin:0;font-size:12.5px;color:var(--muted);">暂无打卡成交记录。点击上方任意排期的「打卡」或「＋ 记一笔成交」即可用清爽底部表单录入。</p>`}
        </section>
      </div>
    `;
  }

  /* ========================================================================
   * 7. 渲染 Tab 3：赔率（P2 独立胜率 × 赔率 EV 分析一级模块）
   * ======================================================================== */
  function renderOddsTab() {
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
    const ddRec = state.analogs?.drawdown_recovery || state.analogs?.assets?.NDX?.drawdown_recovery || null;
    const extRounds = state.snapshot?.readings?.QQQ?.margin?.extended_replay?.rounds || [];
    const payoff = computeRoundPayoff(extRounds);

    // 首席参谋总判
    const v32Card = cards[0];
    const volHigh = Number.isFinite(v32Card.viz.vol20) && v32Card.viz.vol20 >= 30;
    const cheapVal = lens.valuation && Number.isFinite(lens.valuation.rank5y) && lens.valuation.rank5y <= 20;
    let briefTone = "ok", briefTitle = "顺风低波 · 胜率赔率共振", briefText = "各账户所处水位较均衡，严格跟随周检机械信号与固定档位执行。";
    if (state.oddsOptionA) {
      briefTone = "warn";
      briefTitle = "选项 A 预演：偏离年线 +14% 高位警戒";
      briefText = "高位新开收缩 Ω 显著低于全期均值，空仓新开建议主动收手至 35% 半档试探；已持仓不减。";
    } else if (volHigh && cheapVal) {
      briefTone = "warn";
      briefTitle = "高波洗盘错配 · 前视镜已显安全垫";
      briefText = `前瞻 PE 处于低分位、期权定价提示风浪退潮，但实测波动仍偏高（${v32Card.viz.vol20?.toFixed(1)}%）。坚持「现货敢拿、闲钱按月慢接、两融死守 0%」，等波动跌回 30% 以下。`;
    } else if (volHigh) {
      briefTone = "danger";
      briefTitle = "高波禁飞期 · 严拒杠杆方差税";
      briefText = "当前两融空仓不是看空，而是拒绝给剧烈震荡交天价方差税。耐心等待右侧波动率收敛。";
    }

    return `
      <div class="stack">
        <!-- 首席参谋本周总判 -->
        <section class="card card-compact hero-decision" data-tone="${briefTone}">
          <div class="card-head" style="margin-bottom:6px;">
            <span class="eyebrow inline-title">首席参谋本周总判${tipBtn("bayes_ev")}</span>
            <button type="button" class="mini-action-btn ${state.oddsOptionA ? "is-brand" : ""}" id="btn-toggle-opt-a">${state.oddsOptionA ? "✓ 预演选项A中" : "预演选项A (+14%)"}</button>
          </div>
          <strong style="display:block;font-size:14.5px;margin-bottom:4px;">${esc(briefTitle)}</strong>
          <p class="hero-reason" style="font-size:12.5px;">${esc(briefText)}</p>
        </section>

        <!-- 1. 三账户动态期望卡 -->
        <div class="section-label"><span>① 三账户动态期望（贝叶斯收缩 · Ω 赔率）</span>${tipBtn("omega_ratio")}</div>
        ${cards.map((c) => {
          const v = c.viz;
          return `
            <section class="card card-compact ev-card" data-tone="${v.tone}">
              <div class="card-head" style="margin-bottom:4px;">
                <strong style="font-size:14px;">${esc(c.account)}</strong>
                <span class="pill ${v.tone}" style="font-size:10.5px;">${esc(c.regime)}</span>
              </div>
              <div class="ev-metrics-row">
                <div class="ev-mini-kpi">
                  <small>${esc(c.horizon)}${tipBtn("bayes_ev")}</small>
                  <strong class="num" style="color:${v.evVal >= 0 ? "var(--ok)" : "var(--danger)"}">${fmtPct(v.evVal, true, 1)}</strong>
                </div>
                <div class="ev-mini-kpi">
                  <small>欧米伽 Ω(0)${tipBtn("omega_ratio")}</small>
                  <strong class="num">${v.omega !== null ? v.omega.toFixed(2) : "∞"}</strong>
                </div>
                <div class="ev-mini-kpi">
                  <small>胜率 · Tail${tipBtn("tail_ratio")}</small>
                  <strong class="num" style="font-size:14px;">${v.wr.toFixed(0)}% / ${v.p20Positive ? "P20+" : (v.tailRatio != null ? v.tailRatio.toFixed(1) + "x" : "—")}</strong>
                </div>
              </div>
              <div class="ev-dist-wrap">${renderDistSvg(v, c.id)}</div>
              <div class="ev-ruler">
                <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;">
                  <span><span class="conf-bars">${[1, 2, 3, 4].map((n) => `<i class="${n <= v.confBars ? "is-on" : ""}"></i>`).join("")}</span>${esc(v.confLabel)} · Neff ${v.neff}${esc(v.neffUnit)}</span>
                  <span class="num" style="color:var(--muted)">基准 ${fmtPct(v.priorEv, true, 1)}</span>
                </div>
                <div class="ev-ruler-track"><span class="ev-ruler-dot" style="left:${v.rulerPct.toFixed(1)}%"></span></div>
                <div class="ev-ruler-labels num">${v.rulerLabels.map((l) => `<span>${esc(l)}</span>`).join("")}</div>
              </div>
              <p class="ev-advice">${esc(c.action)}</p>
            </section>
          `;
        }).join("")}

        <!-- 2. 马氏距离连续核 RBP -->
        <section class="card card-compact">
          <div class="card-head">
            <span class="eyebrow inline-title">② 马氏距离连续核 RBP${tipBtn("mahalanobis_rbp")}</span>
            <div class="chip-row" style="gap:4px;">
              ${[["NDX", "NDX"], ["SMH", "SMH"]].map(([k, l]) =>
                `<button type="button" class="chip-btn is-sm ${state.oddsRbpAsset === k ? "is-active" : ""}" data-rbp-asset="${k}">${l}</button>`
              ).join("")}
            </div>
          </div>
          ${rbpRel ? `
            <div class="notice-strip ${rbpRel.tone === "danger" ? "is-danger" : rbpRel.tone === "ok" ? "is-ok" : ""}" style="margin-bottom:8px;">
              <strong class="inline-title">${esc(rbpRel.badge)}${tipBtn("turbulence")}</strong><br>
              <span style="font-size:11.5px;">最近 6 例距离 ${rbpRel.nn_mahal?.toFixed(2)}（${rbpRel.nn_mahal_pct?.toFixed(0)}% 分位）· 有效独立周期 Neff ${rbpRel.neff_120?.toFixed(1)}</span>
            </div>
          ` : ""}
          ${rbp?.horizons ? `
            <div class="rbp-grid">
              ${[["d60", "60日 (~3月)", false], ["d120", "120日 (主窗)", true], ["d250", "250日 (~1年)", false]].map(([hk, hl, isMain]) => {
                const h = rbp.horizons[hk];
                if (!h) return "";
                return `
                  <div class="rbp-col ${isMain ? "is-main" : ""}">
                    <small>${hl}</small>
                    <strong class="num" style="color:${h.ev >= 0 ? "var(--ok)" : "var(--danger)"}">${fmtPct(h.ev, true, 1)}</strong>
                    <div class="rbp-sub num">
                      胜率 ${h.win_rate?.toFixed(0)}% · Ω ${h.omega?.toFixed(2) ?? "—"}<br>
                      回撤 ${fmtPct(h.expected_max_dd, true, 1)}<br>
                      ≤${h.crash_thr}% <b>${h.crash_prob?.toFixed(1)}%</b>
                    </div>
                  </div>
                `;
              }).join("")}
            </div>
            <small style="display:block;margin-top:8px;color:var(--muted);">30 年滚动盲测提示：马氏核强项在预判 120 日最大回撤与尾部暴跌概率；点预测涨幅仅作语境参考。</small>
          ` : `<p style="margin:0;color:var(--muted);font-size:12.5px;">暂无马氏距离连续核数据。</p>`}
        </section>

        <!-- 3. 两融几何复利与半凯利安全仪 g(L) -->
        <section class="card">
          <div class="chart-card-head">
            <h2 class="chart-card-title inline-title">③ 几何复利与半凯利 g(L)${tipBtn("ergodicity_drag")}</h2>
            <button type="button" class="landscape-btn" id="btn-fs-kelly">⛶ 横屏全屏</button>
          </div>
          <div class="chip-row" style="margin-bottom:8px;">
            ${[
              ["live", `实测波动 ${kelly.liveVolPct}%`],
              ["option", `期权前瞻 ${kelly.optVolPct}%`],
              ["calm", `低波常景 ${kelly.calmVolPct}%`],
            ].map(([k, l]) =>
              `<button type="button" class="chip-btn is-sm ${state.oddsKellyScenario === k ? "is-active" : ""}" data-kelly-sc="${k}">${l}</button>`
            ).join("")}
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
            <span class="pill ${kelly.tone}">${esc(kelly.statusBadge)}</span>
            <span class="num inline-title" style="font-size:11.5px;color:var(--muted);">半凯利上限 ${kelly.safeCapPct}%${tipBtn("fractional_kelly")}</span>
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

        <!-- 4. 前视镜双卡 -->
        <div class="section-label"><span>④ 市场前视镜（定价了什么）</span></div>
        <div class="grid-2" style="grid-template-columns:1fr;gap:10px;">
          <section class="card card-compact">
            <div class="card-head" style="margin-bottom:6px;">
              <span class="eyebrow inline-title">前视镜① · Grinold-Kroner 5Y 估值锚${tipBtn("grinold_kroner")}</span>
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
              <span class="eyebrow inline-title">前视镜② · 期权隐含曲面与 VRP${tipBtn("option_vrp")}</span>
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

        <!-- 5. 40 年 71 轮真实盈亏画像（Babe Ruth 右尾瀑布图） -->
        ${payoff ? `
          <section class="card">
            <div class="chart-card-head">
              <h2 class="chart-card-title inline-title">⑤ 71 轮真实盈亏画像${tipBtn("babe_ruth")}</h2>
              <button type="button" class="landscape-btn" id="btn-fs-wf">⛶ 横屏全屏</button>
            </div>
            <div class="ev-metrics-row" style="margin-top:0;margin-bottom:10px;">
              <div class="ev-mini-kpi"><small>全期 Ω(0)</small><strong class="num" style="color:var(--ok)">${payoff.omega?.toFixed(2) ?? "—"}</strong></div>
              <div class="ev-mini-kpi"><small>单轮 EV · 胜率</small><strong class="num" style="font-size:14px;">${fmtPct(payoff.ev, true, 1)} · ${payoff.winRate.toFixed(0)}%</strong></div>
              <div class="ev-mini-kpi"><small>前 ${payoff.topN} 轮占比</small><strong class="num" style="color:var(--gold)">${payoff.topShareNetPct ?? "—"}%</strong></div>
            </div>
            <div class="chart-hud" id="wf-hud">滑动查看任意一轮历史开仓区间与超额收益</div>
            <div class="chart-stage" id="wf-stage" style="height:196px;"></div>
            <small style="display:block;margin-top:6px;color:var(--muted);" class="num">${payoff.winCount} 胜（均盈 ${fmtPct(payoff.avgWin, true, 1)}pp）/ ${payoff.lossCount} 负（均亏 ${fmtPct(payoff.avgLoss, true, 1)}pp）· CVaR10 ${fmtPct(payoff.cvar10, true, 1)}pp</small>
          </section>
        ` : ""}

        <!-- 6. 历史同深度回撤修复路径统计 -->
        ${ddRec?.episodes?.length ? `
          <section class="card">
            <div class="chart-card-head">
              <h2 class="chart-card-title">⑥ 回撤修复路径（${ddRec.summary.count} 次跌破 ${fmtPct(ddRec.threshold_dd, true, 1)}）</h2>
              <button type="button" class="landscape-btn" id="btn-fs-recov">⛶ 横屏全屏</button>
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
      </div>
    `;
  }

  function mountOddsCharts() {
    const ch = window.wealthMobileCharts;
    if (!ch || state.tab !== "odds") return;
    const lens = buildForwardMarketLens(state.snapshot);
    const kelly = buildKellyModel(state.snapshot, lens, state.oddsKellyScenario);
    ch.renderKellyChart($("kelly-stage"), $("kelly-hud"), kelly);

    const extRounds = state.snapshot?.readings?.QQQ?.margin?.extended_replay?.rounds || [];
    const payoff = computeRoundPayoff(extRounds);
    if (payoff) ch.renderWaterfallChart($("wf-stage"), $("wf-hud"), payoff.sortedRounds, payoff.ev);

    const ddRec = state.analogs?.drawdown_recovery || state.analogs?.assets?.NDX?.drawdown_recovery || null;
    if (ddRec) {
      const selKey = state.oddsRecovKey || ddRec.episodes[ddRec.episodes.length - 1]?.key;
      ch.renderRecoveryChart($("recov-stage"), $("recov-hud"), ddRec, selKey);
    }
  }

  /* ========================================================================
   * 8. 渲染 Tab 4：行情与图表（修复 P0 Bug 5：双行控件零裁切）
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
      const cnItems = (state.snapshot?.qqqm_system?.cn_etfs?.items || []).slice(0, 6);
      const unlocked = isUnlocked();

      bodyHtml = `
        <section class="card">
          <div class="chart-card-head">
            <h2 class="chart-card-title">${state.trendSymbol === "SMH" ? "SMH 半导体价格通道" : state.trendSymbol === "^GSPC" ? "标普 500 走势与均线" : "纳指 100 (QQQ) 走势与开关"}</h2>
            <button type="button" class="landscape-btn" id="btn-fs-trend">⛶ 横屏全屏</button>
          </div>
          <!-- 两行独立控件，390px 竖屏 100% 可见、零裁切 -->
          <div class="chip-stack">
            <div class="chip-line">
              <span class="chip-line-lbl">标的</span>
              ${[["QQQ", "QQQ"], ["^GSPC", "标普 500"], ["SMH", "SMH"]].map(([k, lbl]) =>
                `<button type="button" class="chip-btn is-sm ${state.trendSymbol === k ? "is-active" : ""}" data-trend-sym="${k}">${lbl}</button>`
              ).join("")}
            </div>
            <div class="chip-line">
              <span class="chip-line-lbl">区间</span>
              ${[["3m", "3月"], ["1y", "1年"], ["3y", "3年"], ["all", "全量"]].map(([k, lbl]) =>
                `<button type="button" class="chip-btn is-sm ${state.trendRange === k ? "is-active" : ""}" data-trend-rng="${k}">${lbl}</button>`
              ).join("")}
            </div>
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

        <!-- 6 只场内纳指 ETF 速览 -->
        <section class="card card-compact">
          <div class="card-head">
            <span class="eyebrow">场内纳指 QDII 实时溢价速览</span>
            <button type="button" class="text-btn" data-jump-tab="entry">去建仓PK榜 ›</button>
          </div>
          <div class="etf-grid">
            ${cnItems.map((it) => {
              const hot = Number.isFinite(it.est_prem_pct) && it.est_prem_pct >= 12;
              return `
                <div class="etf-tile">
                  <div class="etf-tile-head">
                    <strong>${esc((it.name || "").replace("纳指100", "").replace("纳指ETF", "").replace("纳指", ""))} <span style="color:var(--muted);font-weight:500">${esc(it.code)}</span></strong>
                    ${Number.isFinite(it.est_prem_pct) ? `<span class="pill ${hot ? "danger" : "ok"}" style="padding:2px 6px;font-size:10px;">溢 ${it.est_prem_pct.toFixed(1)}%</span>` : ""}
                  </div>
                  <div class="etf-tile-px num">¥${Number.isFinite(it.price) ? it.price.toFixed(3) : "—"}</div>
                  <small class="num">净值 ${Number.isFinite(it.nav) ? it.nav.toFixed(4) : "—"} · 中位 ${Number.isFinite(it.med60_prem_pct) ? it.med60_prem_pct.toFixed(1) + "%" : "—"}</small>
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
              `<button type="button" class="chip-btn is-sm ${state.backtestRange === k ? "is-active" : ""}" data-bt-rng="${k}">${lbl}</button>`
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
          <!-- 两行独立控件，零裁切 -->
          <div class="chip-stack">
            <div class="chip-line">
              <span class="chip-line-lbl">标的</span>
              ${[["NDX", "纳指 100"], ["SMH", "半导体 SMH"]].map(([k, lbl]) =>
                `<button type="button" class="chip-btn is-sm ${state.analogAsset === k ? "is-active" : ""}" data-an-asset="${k}">${lbl}</button>`
              ).join("")}
            </div>
            <div class="chip-line">
              <span class="chip-line-lbl">窗口</span>
              ${[["60", "60日短线"], ["120", "120日主窗"], ["250", "250日大周期"]].map(([k, lbl]) =>
                `<button type="button" class="chip-btn is-sm ${state.analogWindow === k ? "is-active" : ""}" data-an-win="${k}">${lbl}</button>`
              ).join("")}
            </div>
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
      const rows = getTrendSlice(state.trendSymbol, state.trendRange);
      if (state.trendSymbol === "SMH") {
        const sm = computeSemiSummary();
        ch.renderSmhChart($("trend-stage"), $("trend-hud"), rows, { sell1: sm.sell1, avgCost: sm.avgCost, showCost: isUnlocked() && sm.avgCost > 0 });
      } else {
        ch.renderTrendChart($("trend-stage"), $("trend-hud"), rows, { symbol: state.trendSymbol });
      }
    } else if (state.marketSub === "backtest") {
      ch.renderBacktestChart($("bt-stage"), $("bt-hud"), getBacktestSlice(state.backtestRange));
    } else if (state.marketSub === "analogs") {
      const winObj = state.analogs?.assets?.[state.analogAsset]?.windows?.[state.analogWindow];
      ch.renderAnalogsChart($("an-stage"), $("an-hud"), winObj, state.analogIdx);
    }
  }

  /* ========================================================================
   * 9. 渲染 Tab 5：更多（V3.2 / 半导体生态雷达+剪刀差 / 决策日志 / 后置折叠研报）
   * ======================================================================== */
  function renderMoreTab() {
    const unlocked = isUnlocked();
    const sub = state.moreSub;
    const journal = getDecisionJournal();
    let panelHtml = "";

    if (sub === "v32") {
      const v32 = computeV32Decision(state.v32Symbol);
      const fState = getFinancingState();
      const prem = v32.prem;
      panelHtml = `
        <section class="card card-compact">
          <div class="card-head">
            <span class="eyebrow">两融 V3.2 · 标的切换（联动今日页）</span>
            <span class="pill ${v32.tone}">${esc(v32.actionTitle)} · ${esc(v32.capText)}</span>
          </div>
          <div class="chip-row" style="margin-bottom:10px;">
            ${Object.entries(V32_ETF_NAMES).map(([code, name]) =>
              `<button type="button" class="chip-btn is-sm ${state.v32Symbol === code ? "is-active" : ""}" data-v32-sym="${code}">${name}</button>`
            ).join("")}
          </div>
          <p class="hero-reason" style="font-size:12.5px;">${esc(v32.reason)}</p>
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
            <span class="eyebrow">我的融资状态记录（${esc(v32.symbolLabel)}）</span>
            <span class="pill ${unlocked ? "ok" : "plain"}">${unlocked ? "自动加密保存" : "示例试算"}</span>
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
          ` : `<p style="margin:4px 0 0;font-size:12px;color:var(--muted);">切换后将同步更新「今日」页账户 A 的标的与状态。</p>`}
        </section>
      `;
    } else if (sub === "semi") {
      const sm = computeSemiSummary();
      const ecoScore = Number(sm.eco?.score);
      const comps = Array.isArray(sm.eco?.components) ? sm.eco.components : [];
      panelHtml = `
        <section class="card card-compact">
          <div class="card-head">
            <span class="eyebrow">SMH 价格通道与剪刀差</span>
            <button type="button" class="landscape-btn" id="btn-fs-smh-direct">⛶ 横屏通道图</button>
          </div>
          <div class="signal-price-row">
            <span class="signal-price num">$${fmt2(sm.close)}</span>
            <span class="pill ${sm.tone}">${esc(sm.sig.badge || "待更新")}</span>
          </div>
          <p class="hero-reason" style="font-size:12.5px;">${esc(sm.sig.action_summary || sm.sig.headline || "")}</p>
          <div class="metric-grid-2">
            <div class="metric-tile">
              <div class="metric-tile-top"><span class="inline-title">SMH/NDX 剪刀差${tipBtn("scissors")}</span></div>
              <strong class="num" style="color:${Number(sm.m.scissors_pp) >= 15 ? "var(--warn)" : "var(--ink)"}">${Number.isFinite(Number(sm.m.scissors_pp)) ? `${Number(sm.m.scissors_pp) > 0 ? "+" : ""}${Number(sm.m.scissors_pp).toFixed(1)}pp` : "—"}</strong>
              <small class="num">SMH ${fmtPct(sm.m.dd_252, true, 1)} vs QQQ ${fmtPct(sm.m.qqq_dd_252, true, 1)}</small>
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
            <span class="eyebrow inline-title">4 支柱 26 年周期生态雷达${tipBtn("eco_radar")}</span>
            <span class="pill ${ecoScore >= 60 ? "danger" : "ok"} num">${Number.isFinite(ecoScore) ? ecoScore.toFixed(1) : "—"} / 100</span>
          </div>
          <p class="hero-reason" style="font-size:12px;margin-bottom:8px;">${esc(sm.eco?.label || "观察中")} · ${esc(sm.eco?.trend_label || "")}</p>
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
                  <div class="mini-progress" style="height:5px;"><i class="${barCls}" style="width:${Math.max(3, ratio).toFixed(0)}%"></i></div>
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

        <!-- 持仓与税务测算卡（未授权成员仅展示脱敏参考） -->
        <section class="card card-compact">
          <div class="card-head">
            <span class="eyebrow">${(unlocked && getVaultMeta().permissions?.showSemi) ? "我的 SMH 真实持仓与税务" : "仓位与税务参考测算（示例）"}</span>
            <button type="button" class="text-btn" id="btn-open-semi-form">${(unlocked && getVaultMeta().permissions?.showSemi) ? "修改持仓 ›" : "自定义试算 ›"}</button>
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
              <div class="metric-tile-top"><span>${(unlocked && getVaultMeta().permissions?.showSemi) ? "持仓均价与浮盈" : "演示参考线"}</span></div>
              <strong class="num" style="color:${sm.pnlPct < 0 ? "var(--danger)" : "var(--ok)"}">${fmtPct(sm.pnlPct, true, 1)}</strong>
              <small class="num">${(unlocked && getVaultMeta().permissions?.showSemi) ? `成本 $${Math.round(sm.avgCost)}${sm.toBreakevenPct > 0 ? ` · 回本 +${sm.toBreakevenPct.toFixed(1)}%` : ""}` : `参考价 $${Math.round(sm.avgCost)}`}</small>
            </div>
            <div class="metric-tile">
              <div class="metric-tile-top"><span>税务保护策略</span></div>
              <strong style="font-size:14.5px;">${sm.profile.taxRegime === "hk_cn_20" ? (sm.pnlPct < 0 && !(sm.profile.ytdRealizedGain > 0) ? "保留成本垫" : "20%年度互抵") : "免税/标准"}</strong>
              <small>${sm.profile.taxRegime === "hk_cn_20" ? "年内无盈利禁盲割" : "按配置口径计算"}</small>
            </div>
          </div>
        </section>
      `;
    } else {
      panelHtml = `
        <section class="card card-compact">
          <div class="card-head">
            <span class="eyebrow">周度纪律决策日志（共 ${journal.length} 条）</span>
            <button type="button" class="text-btn" id="btn-add-journal">+ 记一条</button>
          </div>
          ${journal.length ? `
            <div class="check-list">
              ${journal.slice(0, 12).map((j, idx) => `
                <div class="fill-row">
                  <div class="fill-row-info">
                    <strong>${esc(j.date)} · ${esc(j.asset)} · ${j.adherence === "follow" ? "严格守纪" : "主观偏离"}</strong>
                    <small>${esc(j.note || "无备注")}${j.userProb != null ? ` · 把握 ${j.userProb}%` : ""}</small>
                  </div>
                  <button type="button" class="mini-action-btn is-danger" data-j-del="${idx}">删除</button>
                </div>
              `).join("")}
            </div>
          ` : `<p style="margin:0;font-size:12.5px;color:var(--muted);">记录每周是否严格按机械纪律执行，长期沉淀个人决策定力。</p>`}
        </section>
      `;
    }

    return `
      <div class="stack">
        <!-- 紧凑账户与安装快捷条 -->
        <section class="card card-compact">
          <div class="card-head" style="margin-bottom:8px;">
            <span class="eyebrow">${unlocked ? `🔓 ${esc(getVaultMeta().ownerLabel || "已解锁账户")}` : "版本与安装"}</span>
            <span class="pill ${unlocked ? "ok" : "plain"}">${unlocked ? (getVaultMeta().isAdmin ? "管理员全景" : "专属加密账本") : "标准公开版"}</span>
          </div>
          <div class="grid-2">
            <button type="button" class="${unlocked ? "btn-secondary" : "btn-primary"}" id="rep-vault-btn" style="height:40px;font-size:13px;">${unlocked ? "管理账户 / 锁定" : "登录我的账本"}</button>
            <button type="button" class="btn-secondary" id="rep-install-btn" style="height:40px;font-size:13px;">外观与安装桌面</button>
          </div>
        </section>

        <!-- 策略工具分段（两融 V3.2 / 半导体 SMH / 决策日志） -->
        <div class="seg-bar" role="tablist">
          <button type="button" class="seg-btn ${sub === "v32" ? "is-active" : ""}" data-more-sub="v32">两融 V3.2</button>
          <button type="button" class="seg-btn ${sub === "semi" ? "is-active" : ""}" data-more-sub="semi">半导体 SMH</button>
          <button type="button" class="seg-btn ${sub === "journal" ? "is-active" : ""}" data-more-sub="journal">决策日志</button>
        </div>
        <div class="stack">${panelHtml}</div>

        <!-- 脱敏两融测算工具 -->
        <div class="section-label"><span>实用测算与外部对照</span></div>
        <div class="link-list">
          <a class="link-card" href="./pages/calc.html#calc">
            <div>
              <strong>两融担保与极端跌幅压力测算器</strong>
              <span>自由模拟跌幅冲击、利息成本与 130%/150%/220% 担保线</span>
            </div>
            <span class="link-arrow">›</span>
          </a>
          <a class="link-card" href="https://hertz-han.github.io/qdii-panel/" target="_blank" rel="noopener noreferrer">
            <div>
              <strong>QDII 场内外渠道溢价与限额对照 ↗</strong>
              <span>对比场内纳指 ETF 溢价率、场外限额与费率</span>
            </div>
            <span class="link-arrow">›</span>
          </a>
        </div>

        <!-- 后置折叠：6 份长篇研报 + 大跌复盘 + 2027 展望（默认收起，不占首屏） -->
        <details class="fold-card">
          <summary>
            <div>
              <strong>研报库、大跌复盘与 2027 展望（展开阅读）</strong>
              <span>6 份核心量化专题研报 · 美股大跌复盘 · 17 家投行 2027 展望</span>
            </div>
            <span class="fold-chevron">▾</span>
          </summary>
          <div class="fold-inner">
            <a class="link-card" href="./pages/reports/v32-causal-architecture.html">
              <div><strong>V3.2 深层因果架构与反过拟合审计</strong><span>30% 方差拖累证明、凯利边界与红队审计</span></div>
              <span class="link-arrow">›</span>
            </a>
            <a class="link-card" href="./pages/reports/v32-excess-outlook.html">
              <div><strong>V3.2 四十年超额规律与 2027 展望</strong><span>1986–2026 超额分布与深跌防守恢复路径</span></div>
              <span class="link-arrow">›</span>
            </a>
            <a class="link-card" href="./pages/reports/smh-lighthouse.html">
              <div><strong>半导体信号灯与 20% 税后策略研报</strong><span>SMH 选型、45% 波动边界与年度互抵陷阱</span></div>
              <span class="link-arrow">›</span>
            </a>
            <a class="link-card" href="./pages/reports/qqqm-model.html">
              <div><strong>QQQM 正股买点量化与机器学习审计</strong><span>32 年零偷看双塔量化与纯时间建仓实证</span></div>
              <span class="link-arrow">›</span>
            </a>
            <a class="link-card" href="./pages/reports/v32-frontier.html">
              <div><strong>V3.2 五大前沿量化课题实证</strong><span>SMH/NDX 剪刀差、CCC 预警与溢价双杀</span></div>
              <span class="link-arrow">›</span>
            </a>
            <a class="link-card" href="./pages/reports/ib-2027-accuracy.html">
              <div><strong>投行股市预测 26 年回测与 2027 展望</strong><span>华尔街目标价年均误差与替代估值锚</span></div>
              <span class="link-arrow">›</span>
            </a>
            <a class="link-card" href="./pages/review/index.html">
              <div><strong>美股历次大跌复盘（纳指 / 标普 / SMH）</strong><span>大跌回撤深度、修复节奏与极端后统计</span></div>
              <span class="link-arrow">›</span>
            </a>
            <a class="link-card" href="./pages/outlook2027/index.html">
              <div><strong>2027 全球 17 家投行年度展望图表</strong><span>GDP、美联储利率、AI 开支与主要分歧</span></div>
              <span class="link-arrow">›</span>
            </a>
          </div>
        </details>
      </div>
    `;
  }

  /* ========================================================================
   * 10. 横屏全屏看图器封装（全系图表一键横屏）
   * ======================================================================== */
  function openTrendFullscreen() {
    const ch = window.wealthMobileCharts;
    if (!ch) return;
    const renderControls = () => `
      <div class="chip-row is-scroll">
        ${[["QQQ", "QQQ"], ["^GSPC", "标普"], ["SMH", "SMH"]].map(([k, l]) =>
          `<button type="button" class="chip-btn is-sm ${state.trendSymbol === k ? "is-active" : ""}" data-fs-sym="${k}">${l}</button>`
        ).join("")}
        ${[["3m", "3月"], ["1y", "1年"], ["3y", "3年"], ["all", "全量"]].map(([k, l]) =>
          `<button type="button" class="chip-btn is-sm ${state.trendRange === k ? "is-active" : ""}" data-fs-rng="${k}">${l}</button>`
        ).join("")}
      </div>
    `;
    ch.openFullscreenChart({
      title: state.trendSymbol === "SMH" ? "SMH 通道" : (state.trendSymbol === "^GSPC" ? "标普 500" : "QQQ 走势"),
      controlsHtml: renderControls(),
      legendHtml: `<span><i style="background:#0d9488"></i>收盘</span><span><i style="background:#d97706"></i>MA200</span><span><i style="background:#6366f1"></i>MA20</span>${state.trendSymbol === "SMH" && isUnlocked() ? `<span><i style="background:#eab308"></i>成本线</span>` : ""}`,
      onRender(stageEl, hudEl, isRotatedFn) {
        const rows = getTrendSlice(state.trendSymbol, state.trendRange);
        if (state.trendSymbol === "SMH") {
          const sm = computeSemiSummary();
          ch.renderSmhChart(stageEl, hudEl, rows, { fullscreen: true, isRotatedFn, sell1: sm.sell1, avgCost: sm.avgCost, showCost: isUnlocked() && sm.avgCost > 0 });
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
          $("fs-chart-title").textContent = state.trendSymbol === "SMH" ? "SMH 通道" : (state.trendSymbol === "^GSPC" ? "标普 500" : "QQQ 走势");
          rerender();
        };
      },
    });
  }

  function openBacktestFullscreen() {
    const ch = window.wealthMobileCharts;
    if (!ch) return;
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
      legendHtml: `<span><i style="background:#0d9488"></i>V3.2 融资</span><span><i style="background:#94a3b8"></i>纯底仓</span>`,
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
      legendHtml: `<span><i style="background:#0d9488"></i>当前</span><span><i style="background:#6366f1"></i>历史相似</span>`,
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
      legendHtml: `<span><i style="background:#0d9488"></i>净复利曲线</span><span><i style="background:#d97706"></i>0%基线</span>`,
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
      title: "71轮 Babe Ruth 右尾图",
      legendHtml: `<span><i style="background:#dc2626"></i>试错保费</span><span><i style="background:#0d9488"></i>常规盈利</span><span><i style="background:#d97706"></i>前10轮大牛右尾</span>`,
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
      <div class="chip-row is-scroll">
        ${ddRec.episodes.map((e) => {
          const act = (state.oddsRecovKey || ddRec.episodes[ddRec.episodes.length - 1].key) === e.key;
          return `<button type="button" class="chip-btn is-sm ${act ? "is-active" : ""}" data-fs-rk="${esc(e.key)}">${esc(e.key.slice(0, 7))}</button>`;
        }).join("")}
      </div>
    `;
    ch.openFullscreenChart({
      title: "回撤修复路径对照",
      controlsHtml: renderControls(),
      legendHtml: `<span><i style="background:#0d9488"></i>V型</span><span><i style="background:#d97706"></i>W型</span><span><i style="background:#dc2626"></i>L型长熊</span>`,
      onRender(stageEl, hudEl, isRotatedFn) {
        const key = state.oddsRecovKey || ddRec.episodes[ddRec.episodes.length - 1].key;
        ch.renderRecoveryChart(stageEl, hudEl, ddRec, key, { fullscreen: true, isRotatedFn });
      },
      onBindControls(ctrlEl, rerender) {
        ctrlEl.onclick = (e) => {
          const b = e.target.closest("[data-fs-rk]");
          if (!b) return;
          state.oddsRecovKey = b.dataset.fsRk;
          ctrlEl.innerHTML = renderControls();
          rerender();
        };
      },
    });
  }

  /* ========================================================================
   * 11. 通用底部抽屉（白话小课堂 / 建仓打卡 / 账本管理 / 微信分享 / 锁 / 设置）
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

  function openGlossarySheet(key) {
    const c = GLOSSARY_CARDS[key];
    if (!c) return;
    openSheet(
      c.title,
      "投研白话小课堂 · 点蒙层空白处关闭",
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

  function openFillSheet({ mode = "create", editIdx = -1, trancheIdx = -1 } = {}) {
    const ctx = computeEntryContext();
    const isRmb = ctx.isRmb;
    const existing = mode === "edit" ? ctx.fills[editIdx] : null;
    const tranche = trancheIdx >= 0 ? ctx.remSchedule[trancheIdx] : null;

    const defDate = existing?.date || bjTodayIso();
    const defSym = existing?.symbol || tranche?.symbol || (isRmb ? (ctx.pickedCn?.code || ctx.book.etfCode) : "QQQM");
    const defPx = existing?.fillPrice
      ? Number(existing.fillPrice)
      : (isRmb
          ? (Number(ctx.cnItems.find((x) => x.code === defSym)?.price) || ctx.refPrice || 2.3)
          : (ctx.refPrice || 270));
    const defShares = existing?.shares
      ? Number(existing.shares)
      : (tranche ? (isRmb ? Math.max(100, tranche.wholeSh) : Math.max(1, tranche.wholeSh)) : (isRmb ? 1000 : 10));

    const symOptions = isRmb
      ? Object.entries(CN_ETF_META).map(([code, name]) =>
          `<option value="${code}" ${defSym === code ? "selected" : ""}>${code} ${name}</option>`
        ).join("")
      : `<option value="QQQM" selected>QQQM 美元现货</option>`;

    openSheet(
      mode === "edit" ? "修改成交打卡记录" : (tranche ? `第 ${tranche.seq} 笔成交打卡` : "手动记一笔成交"),
      isUnlocked() ? "保存后将自动 AES-256-GCM 加密写入个人保险箱" : "当前为试算模式，刷新后复原，不会污染真实账本",
      `
        <form id="fill-sheet-form">
          <div class="grid-2">
            <div class="field"><label for="fs-date">实际成交日期</label><input id="fs-date" type="date" class="input num" value="${esc(defDate)}" required></div>
            <div class="field"><label for="fs-sym">成交标的</label><select id="fs-sym" class="input">${symOptions}</select></div>
            <div class="field"><label for="fs-px">成交均价（${isRmb ? "¥" : "$"}）</label><input id="fs-px" type="number" class="input num" min="0.001" step="${isRmb ? "0.001" : "0.01"}" value="${defPx}" required></div>
            <div class="field"><label for="fs-sh">成交股数（${isRmb ? "整手100的倍数" : "股"}）</label><input id="fs-sh" type="number" class="input num" min="${isRmb ? "100" : "0.01"}" step="${isRmb ? "100" : "0.01"}" value="${defShares}" required></div>
          </div>
          <div class="meta-box" style="margin-bottom:12px;">
            <div class="meta-row"><span>本次实付金额</span><strong id="fs-calc-amt" class="num">${fmtMoney(defPx * defShares, isRmb, 2)}</strong></div>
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
      if (amtEl) amtEl.textContent = fmtMoney(px * sh, isRmb, 2);
    };
    $("fs-px")?.addEventListener("input", calcPreview);
    $("fs-sh")?.addEventListener("input", calcPreview);
    $("fs-sym")?.addEventListener("change", () => {
      if (!isRmb) return;
      const code = $("fs-sym").value;
      const found = ctx.cnItems.find((x) => x.code === code);
      if (found && Number.isFinite(found.price) && found.price > 0) {
        $("fs-px").value = found.price.toFixed(3);
        calcPreview();
      }
    });

    $("fill-sheet-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const dt = $("fs-date").value;
      const sym = $("fs-sym").value;
      const px = Number($("fs-px").value);
      const sh = Number($("fs-sh").value);
      const msg = $("fs-msg");
      if (!dt || !Number.isFinite(px) || px <= 0 || !Number.isFinite(sh) || sh <= 0) {
        msg.className = "form-msg is-err";
        msg.textContent = "请填写有效的日期、成交价与股数";
        return;
      }
      const { store, book } = ensureQqqmStore();
      if (!Array.isArray(book.fills)) book.fills = [];
      if (mode === "edit" && existing) {
        const target = book.fills.find((f) => f.id === existing.id) || book.fills[editIdx];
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
      saveQqqmStore(store);
      closeSheet();
      renderApp();
      showToast(isUnlocked() ? "✓ 成交已加密记录并重算剩余排期" : "✓ 试算打卡已更新");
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
          <div class="meta-row"><span>价格 × 股数</span><strong class="num">${f.fillPrice} × ${f.shares}</strong></div>
        </div>
        <div class="grid-2">
          <button type="button" class="btn-secondary" id="cd-cancel">取消</button>
          <button type="button" class="btn-danger" id="cd-confirm">确认撤销</button>
        </div>
      `
    );
    $("cd-cancel")?.addEventListener("click", closeSheet);
    $("cd-confirm")?.addEventListener("click", () => {
      const { store, book } = ensureQqqmStore();
      const idx = book.fills.findIndex((x) => x.id === f.id);
      if (idx >= 0) book.fills.splice(idx, 1);
      else book.fills.splice(fillIdx, 1);
      book.updatedAt = Date.now();
      store.books[book.id] = book;
      saveQqqmStore(store);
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
      $("bk-del-ok")?.addEventListener("click", () => {
        delete store.books[book.id];
        store.bookOrder = store.bookOrder.filter((id) => id !== book.id);
        store.activeBookId = store.bookOrder.find((id) => store.books[id]?.market === state.entryChannel) || store.bookOrder[0] || "";
        saveQqqmStore(store);
        closeSheet();
        renderApp();
        showToast("已删除账本");
      });
      return;
    }

    const isRename = mode === "rename";
    openSheet(
      isRename ? "重命名账本" : "新建独立建仓账本",
      isUnlocked() ? "多账本相互隔离，全部端到端加密保存" : "试算模式下仅存于内存，刷新复原",
      `
        <form id="bk-form">
          <div class="field"><label for="bk-name">账本名称</label><input id="bk-name" type="text" class="input" maxlength="24" value="${isRename ? esc(book.name) : (isRmb ? "新人民币纳指计划" : "新美元 QQQM 计划")}" required></div>
          ${!isRename ? `<div class="field"><label for="bk-amt">初始总预算（${isRmb ? "人民币 ¥" : "美元 $"}）</label><input id="bk-amt" type="number" class="input num" min="1000" step="${isRmb ? 5000 : 1000}" value="${isRmb ? 100000 : 20000}" required></div>` : ""}
          <button type="submit" class="btn-primary">${isRename ? "保存名称" : "创建账本"}</button>
        </form>
      `
    );
    $("bk-form")?.addEventListener("submit", (e) => {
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
      saveQqqmStore(store);
      closeSheet();
      renderApp();
      showToast(isRename ? "已重命名账本" : "✓ 已创建新账本");
    });
  }

  function openShareSheet(ctx) {
    const text = buildWechatShareText(ctx);
    openSheet(
      "微信分享计划文案",
      "可一键复制发送给家人朋友，或直接长按下方文本框全选复制",
      `
        <textarea class="share-textarea" id="wx-share-text" readonly>${esc(text)}</textarea>
        <div class="grid-2">
          <button type="button" class="btn-secondary" id="wx-close">关闭</button>
          <button type="button" class="btn-primary" id="wx-copy-btn">一键复制文案</button>
        </div>
      `
    );
    $("wx-close")?.addEventListener("click", closeSheet);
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
    const obj = JSON.parse(String(rawText || ""));
    const list = [];
    const normOne = (src) => {
      if (!src || typeof src !== "object") return null;
      const market = src.market === "cn_etf_rmb" ? "cn_etf_rmb" : "qqqm_usd";
      const defSym = market === "cn_etf_rmb" ? (CN_ETF_META[String(src.etfCode || "")] ? String(src.etfCode) : getDefaultCnCode()) : "QQQM";
      const fills = Array.isArray(src.fills) ? src.fills.filter((f) => f && Number(f.fillPrice) > 0 && Number(f.shares) > 0).map((f) => ({
        id: makeFillId(),
        date: String(f.date || bjTodayIso()).slice(0, 10),
        symbol: String(f.symbol || defSym),
        fillPrice: Number(f.fillPrice),
        shares: Number(f.shares),
        updatedAt: Date.now(),
      })) : [];
      const amt = Number(src.amount);
      return {
        id: makeBookId(),
        name: String(src.name || "导入账本").trim().slice(0, 24),
        market,
        etfCode: defSym,
        amount: Number.isFinite(amt) && amt >= 0 ? amt : (market === "cn_etf_rmb" ? 100000 : 20000),
        rfRate: Number.isFinite(Number(src.rfRate)) && src.rfRate !== null ? Number(src.rfRate) : (market === "cn_etf_rmb" ? 1.5 : 3.88),
        planStartDate: src.planStartDate || null,
        fills,
        updatedAt: Date.now(),
      };
    };

    if (obj?.book && typeof obj.book === "object") {
      // 兼容桌面端单本导出格式 wealth-guide-qqqm-book/v2
      const b = normOne(obj.book);
      if (b) list.push(b);
    } else if (obj?.books && typeof obj.books === "object") {
      // 兼容整份 qqqmStore 批量导入
      const order = Array.isArray(obj.bookOrder) && obj.bookOrder.length ? obj.bookOrder : Object.keys(obj.books);
      for (const k of order) {
        const b = normOne(obj.books[k]);
        if (b) list.push(b);
      }
    } else if (Array.isArray(obj)) {
      for (const item of obj) {
        const b = normOne(item?.book || item);
        if (b) list.push(b);
      }
    } else {
      const b = normOne(obj);
      if (b) list.push(b);
    }
    if (!list.length) throw new Error("未识别到有效的账本 JSON（支持桌面端单本导出或整份多账本）");
    return list;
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
        "与桌面端 QQQM 建仓系统双向兼容，可备份或发给电脑封包",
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
    $("btn-imp-confirm")?.addEventListener("click", () => {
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
        saveQqqmStore(cur.store);
        closeSheet();
        renderApp();
        showToast(`✓ 已导入 ${imported.length} 本建仓账本${isUnlocked() ? "并加密保存" : "（试算沙盒）"}`);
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
      saveQqqmStore(store, "self");
      if (st.configured) await window.wealthCloudSync.pushGuestNow(store, cred.nickname);
      closeSheet(); renderApp(); showToast(`✓ 昵称已设为「${cred.nickname}」`);
    });
    $("guest-bind-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = $("gb-msg");
      try {
        await window.wealthCloudSync.bindLogin($("gb-code").value.trim(), $("gb-pwd").value, $("gp-nick").value.trim());
        closeSheet(); renderApp(); showToast("✓ 已绑定找回名与口令");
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
      const ok = await window.wealthCloudSync.adminUpdateMember(deviceId, { nickname: $("cm-nick").value.trim() });
      closeSheet(); renderApp(); showToast(ok ? "✓ 已更新成员备注" : "更新失败");
    });
    $("cm-del-btn")?.addEventListener("click", async () => {
      const ok = await window.wealthCloudSync.adminDeleteMember(deviceId);
      if (ok) state.entryOwnerScope = "all";
      closeSheet(); renderApp(); showToast(ok ? "✓ 已移除该云端设备" : "移除失败");
    });
  }

  function openVaultSheet() {
    const st = window.wealthVault?.getStatus?.();
    if (!st) return;
    if (!st.unlocked) {
      const isMulti = Boolean(st.isMultiAccount);
      openSheet(
        isMulti ? "登录我的加密账本" : "切换个人完整版",
        isMulti ? "输入专属账号和密码，仅解密属于你自己的数据" : "输入密码解锁全部持仓与账本（支持单密码或专属账号）",
        `
          <form id="v2-unlock-form" autocomplete="on">
            <div class="field">
              <label for="v2-unlock-acct">${isMulti ? "专属账号" : "账号（当前单密码模式可留空）"}</label>
              <input id="v2-unlock-acct" name="username" type="text" class="input" autocomplete="username" autocapitalize="none" autocorrect="off" placeholder="${isMulti ? "请输入你的专属账号" : "可留空，直接输密码"}" ${isMulti ? "required" : ""}>
            </div>
            <div class="field">
              <label for="v2-unlock-pwd">密码（支持苹果 Face ID / 华为密码保险箱填充）</label>
              <div class="pwd-box">
                <input id="v2-unlock-pwd" name="password" type="password" class="input" autocomplete="current-password" placeholder="请输入密码" required>
                <button type="button" class="pwd-eye" id="v2-pwd-eye">显示</button>
              </div>
            </div>
            <p class="form-msg" id="v2-unlock-msg"></p>
            <button type="submit" class="btn-primary" id="v2-unlock-btn">${isMulti ? "登录解锁" : "解锁个人完整版"}</button>
          </form>
        `
      );
      const acctInp = $("v2-unlock-acct");
      const inp = $("v2-unlock-pwd");
      setTimeout(() => (isMulti ? acctInp : inp)?.focus(), 200);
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
          const next = await window.wealthVault.unlock(pwdVal, acctInp?.value || "");
          inp.value = "";
          // 若已部署云同步服务，顺带静默验证管理员 Token 并拉取全员最新账本（失败不影响本地黑卡）
          if (next.isAdmin && window.wealthCloudSync?.isConfigured?.()) {
            window.wealthCloudSync.authAdmin(pwdVal).then((r) => {
              if (r?.ok && window.wealthCloudSync.getCloudMembers().length > 0 && state.tab === "entry") {
                state.entryOwnerScope = "all";
                renderApp();
              }
            }).catch(() => {});
          }
          if (next.isAdmin && next.managedCount > 0) state.entryOwnerScope = "all";
          else state.entryOwnerScope = "self";
          // 解锁后优先对齐到用户自己的 activeBookId（或有成交的主账本）所在通道，避免默认停在空通道看不到已买记录
          const rawMy = readVaultJson(STORAGE_QQQM, null);
          if (rawMy?.books) {
            const prefBk = rawMy.books[rawMy.activeBookId] || Object.values(rawMy.books).find((b) => Array.isArray(b?.fills) && b.fills.length > 0);
            if (prefBk?.market) {
              state.entryChannel = prefBk.market;
              saveMarketPref(prefBk.market);
            }
          }
          closeSheet();
          showToast(next.isAdmin ? "🔓 已登录管理员全景账户" : `🔓 已登录：${next.ownerLabel}`);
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
          <div class="meta-row"><span>当前身份</span><strong style="color:var(--ok)">🔓 ${esc(roleLabel)}</strong></div>
          <div class="meta-row"><span>自动锁定</span><strong class="num">${Math.floor(rem / 60)}分${String(rem % 60).padStart(2, "0")}秒后无操作锁定</strong></div>
          <div class="meta-row"><span>加密级别</span><strong>AES-256-GCM 端到端隔离</strong></div>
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
          ${st.permissions?.showSemi ? `<button type="button" class="btn-secondary" id="v2-edit-semi-shortcut">修改持仓数字</button>` : `<button type="button" class="btn-secondary" id="v2-jump-entry-shortcut">管理我的建仓</button>`}
        </div>
        <details class="fold">
          <summary><span>修改登录密码</span><span>▾</span></summary>
          <form id="v2-rekey-form" style="margin-top:10px;">
            <div class="field"><label>新密码（至少 6 位）</label><input id="v2-rk1" type="password" class="input" minlength="6" required></div>
            <div class="field"><label>确认新密码</label><input id="v2-rk2" type="password" class="input" minlength="6" required></div>
            <p class="form-msg" id="v2-rk-msg"></p>
            <button type="submit" class="btn-primary">更新密码</button>
          </form>
        </details>
      `
    );
    $("v2-lock-now")?.addEventListener("click", () => { window.wealthVault.lock("manual"); closeSheet(); showToast("🔒 已锁定，切回公开正常版"); });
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
    $("v2-jump-entry-shortcut")?.addEventListener("click", () => { closeSheet(); state.tab = "entry"; renderApp(); });
    $("v2-rekey-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const p1 = $("v2-rk1").value, p2 = $("v2-rk2").value;
      if (p1.length < 6 || p1 !== p2) {
        $("v2-rk-msg").className = "form-msg is-err";
        $("v2-rk-msg").textContent = "两次密码需一致且至少 6 位";
        return;
      }
      await window.wealthVault.changePassword(p1);
      showToast("密码已更新，导出密文可同步至云端");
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
            <div style="margin-top:4px;">2. <strong>华为手机（华为浏览器）</strong>：点底部菜单「≡ / ⋯」→ 选「添加到桌面」即可。</div>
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
      closeSheet(); showToast("正在拉取云端最新公开行情…");
      await loadPublicData(true); showToast("✓ 已同步最新公开行情");
    });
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
    const titleMap = { today: "今日决策", entry: "纳指建仓", odds: "胜率与赔率", market: "行情与图表", more: "策略与更多" };
    $("appbar-title").textContent = titleMap[state.tab] || "财富研究";
    const updated = fmtTime(state.snapshot?.updated || state.snapshot?.checked);
    $("appbar-sub-text").textContent = state.snapshot ? `更新 ${updated}` : "正在加载行情…";
    const validUntil = Date.parse(state.snapshot?.valid_until || "");
    const stale = Number.isFinite(validUntil) && Date.now() > validUntil + 6 * 3600_000;
    $("appbar-dot")?.classList.toggle("is-warn", stale);

    const meta = getVaultMeta();
    const unlocked = meta.unlocked;
    $("btn-lock")?.classList.toggle("is-unlocked", unlocked);
    const lockText = $("btn-lock-text");
    if (lockText) lockText.textContent = unlocked ? (meta.isAdmin ? "完整版" : meta.ownerLabel.slice(0, 6)) : "";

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
    else if (state.tab === "entry") main.innerHTML = renderEntryTab();
    else if (state.tab === "odds") main.innerHTML = renderOddsTab();
    else if (state.tab === "market") main.innerHTML = renderMarketTab();
    else main.innerHTML = renderMoreTab();

    bindDynamicEvents();
    if (state.tab === "market") requestAnimationFrame(mountMarketCharts);
    else if (state.tab === "odds") requestAnimationFrame(mountOddsCharts);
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

    // 跨页跳转
    main.querySelectorAll("[data-jump-tab]").forEach((el) => {
      el.addEventListener("click", (e) => {
        if (e.target.closest("[data-tip-key]")) return;
        if (e.target.closest("button") && e.target.closest("button") !== el) return;
        const tab = el.dataset.jumpTab, sub = el.dataset.jumpSub;
        state.tab = tab;
        if (tab === "market" && sub) state.marketSub = sub;
        if (tab === "more" && sub) state.moreSub = sub;
        renderApp();
        window.scrollTo({ top: 0, behavior: "instant" });
      });
    });

    // 今日个人黑卡快捷键
    $("today-lock-btn")?.addEventListener("click", () => { window.wealthVault?.lock("manual"); showToast("🔒 已锁定，切回公开正常版"); });
    $("today-edit-semi")?.addEventListener("click", openSemiEditSheet);

    // 管理员视角切换、全景账本跳转 & 账本导入导出
    main.querySelectorAll("[data-entry-scope]").forEach((b) => {
      b.addEventListener("click", () => {
        state.entryOwnerScope = b.dataset.entryScope;
        renderApp();
      });
    });
    main.querySelectorAll("[data-jump-book]").forEach((b) => {
      b.addEventListener("click", () => {
        const ownerId = b.dataset.jumpOwner || "self";
        const bookId = b.dataset.jumpBook;
        const market = b.dataset.jumpMarket || "cn_etf_rmb";
        state.entryOwnerScope = ownerId;
        state.entryChannel = market;
        saveMarketPref(market);
        const { store } = ensureQqqmStore(ownerId);
        if (store.books[bookId]) {
          store.activeBookId = bookId;
          saveQqqmStore(store, ownerId);
        }
        renderApp();
      });
    });
    $("btn-book-import")?.addEventListener("click", () => openBookIoSheet("import"));
    $("btn-book-export")?.addEventListener("click", () => openBookIoSheet("export"));
    $("btn-guest-profile")?.addEventListener("click", openGuestProfileSheet);
    $("btn-cloud-refresh")?.addEventListener("click", async () => {
      showToast("正在同步云端全员账本…");
      await window.wealthCloudSync?.fetchAdminLedgers?.();
      renderApp();
      showToast(`✓ 已刷新（当前 ${window.wealthCloudSync?.getCloudMembers?.().length || 0} 位云端成员）`);
    });
    $("btn-cloud-member-mgr")?.addEventListener("click", (e) => {
      openCloudMemberManageSheet(e.currentTarget.dataset.dev);
    });

    // 建仓页（双通道 / 多账本 / PK 榜 / 整手预算 / 抽屉打卡 / 微信分享）
    main.querySelectorAll("[data-entry-ch]").forEach((b) => {
      b.addEventListener("click", () => {
        state.entryChannel = b.dataset.entryCh;
        saveMarketPref(state.entryChannel);
        renderApp();
      });
    });
    main.querySelectorAll("[data-book-pick]").forEach((b) => {
      b.addEventListener("click", () => {
        const { store } = ensureQqqmStore();
        store.activeBookId = b.dataset.bookPick;
        saveQqqmStore(store);
        renderApp();
      });
    });
    $("btn-book-new")?.addEventListener("click", () => openBookFormSheet("new"));
    $("btn-book-rename")?.addEventListener("click", () => openBookFormSheet("rename"));
    $("btn-book-del")?.addEventListener("click", () => openBookFormSheet("del"));
    $("btn-book-clone")?.addEventListener("click", () => {
      const { store, book } = ensureQqqmStore();
      const nid = makeBookId();
      store.books[nid] = {
        ...JSON.parse(JSON.stringify(book)),
        id: nid, name: `${book.name.slice(0, 18)} 副本`, fills: [], planStartDate: null, updatedAt: Date.now(),
      };
      store.bookOrder.push(nid);
      store.activeBookId = nid;
      saveQqqmStore(store); renderApp(); showToast("✓ 已复制账本（不含成交）");
    });
    $("btn-entry-share")?.addEventListener("click", () => openShareSheet(computeEntryContext()));

    main.querySelectorAll("[data-pick-cn]").forEach((card) => {
      card.addEventListener("click", () => {
        if (card.dataset.tradable !== "1") { showToast("该标的当前停牌或待确认，暂不可选为执行标的"); return; }
        const code = card.dataset.pickCn;
        const { store, book } = ensureQqqmStore();
        book.etfCode = code;
        book.updatedAt = Date.now();
        store.books[book.id] = book;
        saveQqqmStore(store); renderApp();
        showToast(`已切换执行标的为 ${code} ${CN_ETF_META[code] || ""}`);
      });
    });

    main.querySelectorAll("[data-entry-preset]").forEach((b) => {
      b.addEventListener("click", () => {
        const amt = Number(b.dataset.entryPreset);
        const inp = $("entry-budget-inp");
        if (inp) inp.value = String(amt);
        const { store, book } = ensureQqqmStore();
        book.amount = amt; book.updatedAt = Date.now();
        store.books[book.id] = book;
        saveQqqmStore(store); renderApp();
      });
    });
    $("entry-params-save")?.addEventListener("click", () => {
      const amt = Number($("entry-budget-inp")?.value);
      const rf = Number($("entry-rf-inp")?.value);
      const startVal = ($("entry-start-inp")?.value || "").trim();
      if (!Number.isFinite(amt) || amt < 0) { showToast("请输入有效的预算金额"); return; }
      const { store, book } = ensureQqqmStore();
      book.amount = amt;
      if (Number.isFinite(rf) && rf >= 0 && rf <= 20) book.rfRate = rf;
      if (!Array.isArray(book.fills) || book.fills.length === 0) {
        book.planStartDate = /^\d{4}-\d{2}-\d{2}$/.test(startVal) ? startVal : null;
      }
      book.updatedAt = Date.now();
      store.books[book.id] = book;
      saveQqqmStore(store); renderApp();
      showToast(isUnlocked() ? "✓ 预算、利率与启动锚点已加密保存" : "✓ 已更新试算参数与锚点");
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

    // 行情页
    main.querySelectorAll("[data-mkt-sub]").forEach((b) => b.addEventListener("click", () => { state.marketSub = b.dataset.mktSub; renderApp(); }));
    main.querySelectorAll("[data-trend-sym]").forEach((b) => b.addEventListener("click", () => { state.trendSymbol = b.dataset.trendSym; renderApp(); }));
    main.querySelectorAll("[data-trend-rng]").forEach((b) => b.addEventListener("click", () => { state.trendRange = b.dataset.trendRng; renderApp(); }));
    main.querySelectorAll("[data-bt-rng]").forEach((b) => b.addEventListener("click", () => { state.backtestRange = b.dataset.btRng; renderApp(); }));
    main.querySelectorAll("[data-an-asset]").forEach((b) => b.addEventListener("click", () => { state.analogAsset = b.dataset.anAsset; state.analogIdx = 0; renderApp(); }));
    main.querySelectorAll("[data-an-win]").forEach((b) => b.addEventListener("click", () => { state.analogWindow = b.dataset.anWin; state.analogIdx = 0; renderApp(); }));
    main.querySelectorAll("[data-an-pick]").forEach((b) => b.addEventListener("click", () => { state.analogIdx = Number(b.dataset.anPick) || 0; renderApp(); }));
    $("btn-fs-trend")?.addEventListener("click", openTrendFullscreen);
    $("btn-fs-bt")?.addEventListener("click", openBacktestFullscreen);
    $("btn-fs-analogs")?.addEventListener("click", openAnalogsFullscreen);

    // 更多页
    main.querySelectorAll("[data-more-sub]").forEach((b) => b.addEventListener("click", () => { state.moreSub = b.dataset.moreSub; renderApp(); }));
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
        renderApp(); showToast(isUnlocked() ? "✓ 融资状态已加密记录" : "✓ 已切换试算状态");
      });
    });
    $("btn-fs-smh-direct")?.addEventListener("click", () => { state.trendSymbol = "SMH"; state.trendRange = "1y"; openTrendFullscreen(); });
    $("btn-open-semi-form")?.addEventListener("click", openSemiEditSheet);
    $("rep-vault-btn")?.addEventListener("click", openVaultSheet);
    $("rep-install-btn")?.addEventListener("click", openSettingsSheet);
    $("btn-add-journal")?.addEventListener("click", openJournalAddSheet);
    main.querySelectorAll("[data-j-del]").forEach((b) => {
      b.addEventListener("click", () => {
        const list = getDecisionJournal();
        list.splice(Number(b.dataset.jDel), 1);
        writeVaultJson(STORAGE_JOURNAL, list);
        renderApp(); showToast("已删除日志");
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
    if (/MicroMessenger/i.test(navigator.userAgent || "")) {
      const wb = $("wechat-banner");
      if (wb) wb.hidden = false;
    }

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
      if (!ev?.detail?.unlocked) state.entryOwnerScope = "self";
      renderApp();
      if (ev?.detail?.reason === "auto-lock-idle" || ev?.detail?.reason === "auto-lock-background") {
        showToast("🔒 超时未操作，已自动锁回公开版");
      }
    });
    window.addEventListener("wealth-cloud-sync-changed", (ev) => {
      // 温和更新未登录状态徽标，不打断正在输入的表单
      const badge = $("guest-sync-badge");
      if (badge && ev?.detail?.syncState) {
        const map = { local: ["plain", "已存本机"], syncing: ["warn", "同步中…"], synced: ["ok", "云端已同步"], error: ["warn", "待联网重试"] };
        const [cls, txt] = map[ev.detail.syncState] || map.local;
        badge.className = `pill ${cls}`;
        badge.textContent = txt;
      }
    });
    // 若未登录且配置了云同步，启动时静默拉取本设备最新状态
    if (!isUnlocked() && window.wealthCloudSync?.isConfigured?.()) {
      window.wealthCloudSync.pullGuestFromCloud().then((remote) => {
        if (remote?.store && !window.wealthCloudSync.readGuestStore()) {
          window.wealthCloudSync.writeGuestStore(remote.store);
          if (state.tab === "entry") renderApp();
        }
      }).catch(() => {});
    }

    setInterval(() => {
      if (isUnlocked() && state.tab === "today") {
        const btn = $("today-lock-btn");
        const rem = window.wealthVault?.getRemainingLockSeconds?.() || 0;
        if (btn) btn.textContent = `锁定 (${Math.floor(rem / 60)}:${String(rem % 60).padStart(2, "0")})`;
      }
    }, 1000);

    window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); state.deferredInstall = e; });

    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }

    window.openWealthVaultModal = openVaultSheet;
    const h = (location.hash || "").replace(/^#/, "");
    if (h === "tab-entry" || h === "tab-strategy") state.tab = "entry";
    else if (h === "tab-odds") state.tab = "odds";
    else if (h === "tab-market") state.tab = "market";
    else if (h === "tab-more-semi") { state.tab = "more"; state.moreSub = "semi"; }
    else if (h === "tab-more" || h === "tab-reports") state.tab = "more";
    loadPublicData(false);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
