(() => {
  "use strict";

  const RECENT_KEY = "wealthGuideCmdRecentV1";

  const FILLER_RE = /(帮我|请问|我想|我要|能不能|可以|查一下|看一下|看看|告诉我|了解一下|一下|怎么|为什么|啥意思|什么意思|什么|多少|现在|目前|当前|今天|最近|有没有|会不会|要不要|是不是|吗|呢|啊|吧|的|了|和|跟|与|把|给|去|到|里|中|上|下|那个|这个|哪儿|哪里)/g;

  const DOMAIN_TERMS = [
    "前瞻与技术", "技术分析", "顶背离", "底背离", "布林带", "解锁日历", "恐慌极值", "右肩",
    "蒙特卡洛模拟", "蒙特卡洛", "平行宇宙", "概率锥", "回本概率", "洗牌",
    "例会一页纸", "一页纸", "投委会", "压力测试", "一直融资", "纯底仓", "无杠杆", "超额对比",
    "超额收益", "超额规律", "后市展望", "深层因果", "因果架构", "全局定位", "反过拟合", "过拟合",
    "红队审计", "红队", "总统周期", "政治周期", "中期选举", "大选前年", "方差拖累", "专题研报",
    "前沿课题", "五大课题", "五课题", "剪刀差", "垃圾债", "分步建仓", "单向降档", "双杀", "搬砖", "套利",
    "半导体信号灯", "信号灯", "税务收割", "避税", "抵税", "基数隔离", "宽科技", "非纯半导体",
    "研究归档", "回撤修复", "大跌原因", "风险日历", "信用账户", "溢价护栏", "波动率", "市盈率",
    "担保比例", "时间轴", "简单版", "专业版", "索提诺", "卡玛", "溃疡", "追保", "强平", "爆仓",
    "凯利", "傅里叶", "自相关", "幂律", "研报", "归档", "周期", "规律",
    "回撤", "修复", "回本", "水下", "超额", "对比", "跑赢", "估值", "分位", "恐慌", "倒挂",
    "双灯", "红灯", "信用", "利差", "均线", "趋势", "利率", "利息", "成本", "周报", "简报",
    "汇报", "打印", "导出", "周检", "开仓", "结清", "加仓", "清仓", "止盈", "档位", "杠杆",
    "测算", "计算器", "保险箱", "解锁", "溢价", "展望", "投行", "高盛", "摩根", "瑞银", "拟合",
    "韵律", "复盘", "半导体", "标普", "纳指", "分年", "逐笔", "逐轮", "明细", "原因", "归因",
    "泡沫", "加息", "疫情", "熔断", "次贷", "熊市", "牛市", "深色", "浅色", "暗黑", "夜间",
    "刷新", "更新", "同步", "备份", "记录", "规则", "术语", "解释", "抄底", "便宜", "贵",
    "暴跌", "大跌", "跌", "涨", "买", "卖", "踩踏", "挤兑", "期权", "融资", "本金", "年化", "夏普",
  ];

  const SYNONYM_MAP = {
    "爆仓": ["强平", "追保", "担保比例", "130%"],
    "追保": ["强平", "担保比例", "测算"],
    "强平": ["追保", "担保比例", "一直融资"],
    "抄底": ["修复", "20日线", "75%"],
    "回本": ["回撤", "修复", "水下", "回本概率", "蒙特卡洛"],
    "蒙特卡洛": ["平行宇宙", "概率锥", "回本概率", "强平", "推演"],
    "平行宇宙": ["蒙特卡洛", "概率锥", "推演"],
    "概率锥": ["蒙特卡洛", "平行宇宙", "回本概率"],
    "技术": ["前瞻与技术", "技术分析", "rsi", "macd", "布林带", "顶背离"],
    "前瞻": ["前瞻与技术", "顶背离", "解锁日历", "恐慌极值", "vix"],
    "背离": ["前瞻与技术", "顶背离", "底背离", "macd", "rsi"],
    "解锁": ["前瞻与技术", "解锁日历", "波动率"],
    "水下": ["回撤", "修复", "溃疡", "超额"],
    "贵": ["估值", "市盈率", "分位"],
    "便宜": ["估值", "市盈率", "分位"],
    "周报": ["例会一页纸", "pdf", "打印"],
    "简报": ["例会一页纸", "pdf", "打印"],
    "汇报": ["例会一页纸", "pdf", "打印"],
    "一页纸": ["例会一页纸", "pdf", "打印"],
    "投委会": ["例会一页纸", "pdf"],
    "pdf": ["例会一页纸", "打印"],
    "打印": ["例会一页纸", "pdf"],
    "导出": ["例会一页纸", "备份", "json"],
    "超额": ["超额对比", "跑赢", "收益差", "超额规律"],
    "对比": ["超额对比", "策略对照", "纯底仓"],
    "跑赢": ["超额对比", "收益差"],
    "研报": ["专题研报", "研究归档", "后市展望", "因果架构"],
    "归档": ["研究归档", "专题研报"],
    "周期": ["总统周期", "超额规律", "傅里叶"],
    "规律": ["超额规律", "幂律", "总统周期"],
    "总统周期": ["因果架构", "大选前年", "中期选举", "y3"],
    "凯利": ["因果架构", "方差拖累", "30%"],
    "过拟合": ["反过拟合", "红队审计", "因果架构"],
    "红队": ["红队审计", "反过拟合", "因果架构", "单向降档"],
    "后市": ["后市展望", "2027", "超额规律"],
    "剪刀差": ["前沿课题", "半导体", "smh", "sox"],
    "垃圾债": ["ccc", "前沿课题", "信用", "baa10y"],
    "ccc": ["垃圾债", "前沿课题", "信用"],
    "双杀": ["前沿课题", "溢价", "qdii", "汇率"],
    "搬砖": ["套利", "前沿课题", "qdii", "限额"],
    "套利": ["搬砖", "前沿课题", "qdii", "溢价"],
    "单向降档": ["前沿课题", "红队审计", "降档"],
    "分步建仓": ["前沿课题", "vix", "倒挂", "修复"],
    "信号灯": ["半导体信号灯", "smh", "soxx", "xlk"],
    "避税": ["tlh", "税务收割", "半导体信号灯", "ltcg"],
    "抵税": ["tlh", "税务收割", "半导体信号灯"],
    "tlh": ["税务收割", "半导体信号灯", "washsale"],
    "soxx": ["半导体信号灯", "smh", "xlk"],
    "xlk": ["半导体信号灯", "vgt", "宽科技"],
    "vgt": ["半导体信号灯", "xlk", "宽科技"],
    "杠杆": ["融资", "担保", "测算", "一直融资"],
    "借钱": ["融资", "测算", "利率"],
    "跌": ["回撤", "大跌", "原因"],
    "大跌": ["回撤", "修复", "原因", "复盘"],
    "暴跌": ["回撤", "修复", "原因", "恐慌"],
    "恐慌": ["vix", "倒挂", "vvix", "波动率"],
    "踩踏": ["vix", "倒挂", "vvix", "波动率"],
    "买": ["本周", "周检", "开仓"],
    "卖": ["本周", "周检", "结清"],
    "加仓": ["本周", "周检", "开仓"],
    "清仓": ["本周", "周检", "结清"],
    "操作": ["本周", "周检", "信号"],
    "白话": ["简单版", "术语", "小白"],
    "小白": ["简单版", "术语"],
    "机构": ["专业版", "索提诺", "卡玛", "投行"],
    "算": ["测算", "计算器"],
    "年": [],
  };

  function normalize(str) {
    return String(str || "").toLowerCase().replace(/[\s·\-—_/()（）「」【】、，。,:：?？!！]+/g, "");
  }

  function extractSearchTerms(query) {
    const raw = String(query || "").trim().toLowerCase();
    if (!raw) return [];
    const terms = [];
    const push = t => {
      const clean = normalize(t);
      if (clean && !terms.includes(clean)) terms.push(clean);
    };

    const asciiMatches = raw.match(/[a-z0-9]+(?:\.[0-9]+)?%?/g) || [];
    for (const m of asciiMatches) {
      if (m.length >= 2 || /\d/.test(m)) push(m);
    }

    const cjkRaw = raw.replace(/[a-z0-9.%]+/g, " ").replace(FILLER_RE, " ");
    const cjkChunks = cjkRaw.split(/[\s·\-—_/()（）「」【】、，。,:：?？!！]+/).filter(Boolean);

    for (const chunk of cjkChunks) {
      if (chunk.length <= 2) {
        push(chunk);
        continue;
      }
      let remaining = chunk;
      let matchedAny = false;
      for (const dt of DOMAIN_TERMS) {
        if (remaining.includes(dt)) {
          push(dt);
          remaining = remaining.split(dt).join(" ");
          matchedAny = true;
        }
      }
      const leftovers = remaining.split(/\s+/).filter(Boolean);
      for (const part of leftovers) {
        if (part.length === 1) {
          if (SYNONYM_MAP[part] || !matchedAny) push(part);
        } else if (part.length === 2) {
          push(part);
        } else {
          push(part);
          for (let i = 0; i < part.length - 1; i++) {
            push(part.slice(i, i + 2));
          }
        }
      }
    }
    return terms.slice(0, 8);
  }

  function subsequenceScore(needle, haystack) {
    if (!needle || !haystack) return 0;
    let ni = 0;
    let first = -1;
    let last = -1;
    let consecutive = 0;
    let maxConsec = 0;
    for (let hi = 0; hi < haystack.length && ni < needle.length; hi++) {
      if (haystack[hi] === needle[ni]) {
        if (first < 0) first = hi;
        if (last >= 0 && hi === last + 1) {
          consecutive += 1;
          if (consecutive > maxConsec) maxConsec = consecutive;
        } else {
          consecutive = 1;
        }
        last = hi;
        ni += 1;
      }
    }
    if (ni < needle.length) return 0;
    const span = Math.max(1, last - first + 1);
    const density = needle.length / span;
    return Math.round(24 + density * 22 + maxConsec * 4);
  }

  function scoreSingleToken(t, item) {
    if (!t) return 0;
    const title = normalize(item.title);
    const sub = normalize(item.subtitle);
    const cat = normalize(item.category);
    const kw = normalize((item.keywords || []).join(" "));
    if (title === t) return 145;
    if (title.startsWith(t)) return 115;
    if (title.includes(t)) return 92;
    if (kw.includes(t)) return 76;
    if (sub.includes(t)) return 58;
    if (cat.includes(t)) return 46;
    if (t.length >= 2) {
      const subseqTitle = subsequenceScore(t, title);
      if (subseqTitle > 0) return subseqTitle + 10;
      const subseqKw = subsequenceScore(t, kw);
      if (subseqKw > 0) return subseqKw;
      return subsequenceScore(t, sub);
    }
    return 0;
  }

  function scoreTokenWithSynonyms(token, item) {
    const direct = scoreSingleToken(token, item);
    let best = direct;
    const syns = SYNONYM_MAP[token];
    if (syns && syns.length) {
      for (const syn of syns) {
        const s = Math.round(scoreSingleToken(normalize(syn), item) * 0.85);
        if (s > best) best = s;
      }
    }
    return best;
  }

  function fuzzyScore(query, item) {
    const raw = String(query || "").trim();
    if (!raw) return item.priority || 10;

    const terms = extractSearchTerms(raw);
    if (!terms.length) {
      const fallback = scoreSingleToken(normalize(raw), item);
      return fallback > 0 ? fallback + (item.priority || 0) * 0.15 : 0;
    }

    let total = 0;
    let matched = 0;
    for (const term of terms) {
      const s = scoreTokenWithSynonyms(term, item);
      if (s > 0) {
        total += s;
        matched += 1;
      }
    }
    const minRequired = terms.length === 1 ? 1 : Math.ceil(terms.length * 0.5);
    if (matched < minRequired) return 0;

    const fullBonus = matched === terms.length && terms.length > 1 ? 45 : 0;
    const coverageRatio = matched / terms.length;
    return Math.round(total * (0.75 + 0.25 * coverageRatio) + fullBonus + (item.priority || 0) * 0.2);
  }

  function synthesizeDynamicItems(query, options = {}) {
    const raw = String(query || "").trim();
    if (!raw) return [];
    const isCalcPage = Boolean(options.isCalcPage);
    const items = [];
    const yearMatches = raw.match(/\b(198[7-9]|199\d|20[01]\d|202[0-6])\b/g);
    if (yearMatches) {
      const seen = new Set();
      for (const yr of yearMatches) {
        if (seen.has(yr)) continue;
        seen.add(yr);
        items.push({
          id: "dyn-year-" + yr,
          category: "智能直达",
          tag: "年份区间",
          priority: 130,
          live: yr + "-01-01 → 12-31",
          liveTone: "info",
          title: `直达 ${yr} 年全年走势、回撤与归因诊断`,
          subtitle: `同步将全局回测区间切至 ${yr} 年（${yr}-01-01 至 ${yr}-12-31），联动策略对照、净值红线与回撤修复`,
          keywords: [yr, "年份", "区间", "回撤", "走势", "跌", "涨"],
          action: `customRange:${yr}-01-01:${yr}-12-31`,
          target: isCalcPage ? "#v-backtest" : "#v3-backtest",
          calcTab: isCalcPage ? "backtest" : null,
        });
      }
    }
    return items;
  }

  function searchCatalog(query, catalog, limit = 16, options = {}) {
    const trimmed = String(query || "").trim();
    if (!trimmed) {
      return [...catalog].sort((a, b) => (b.priority || 0) - (a.priority || 0)).slice(0, limit);
    }
    const dynamics = synthesizeDynamicItems(trimmed, options);
    const pool = [...dynamics, ...catalog];
    const scored = [];
    for (const item of pool) {
      const score = fuzzyScore(trimmed, item);
      if (score > 0) {
        const dynBoost = item.id.startsWith("dyn-") ? 90 : 0;
        scored.push({item, score: score + dynBoost});
      }
    }
    scored.sort((a, b) => b.score - a.score || (b.item.priority || 0) - (a.item.priority || 0));
    return scored.slice(0, limit).map(x => x.item);
  }

  function readLiveTelemetry(snapshot) {
    const t = {};
    const fmt = n => Number.isFinite(n) ? n.toFixed(2) : null;
    const qqq = snapshot?.readings?.QQQ;
    const latest = qqq?.history?.at(-1);
    const sumAll = (qqq?.margin?.extended_replay || qqq?.margin?.full_replay || qqq?.margin?.replay)?.summary;

    if (typeof document !== "undefined") {
      const act = document.getElementById("round-action-value")?.textContent?.trim();
      if (act && act !== "待确认") t.action = {text: "当前：" + act, tone: act.includes("底仓") || act.includes("结清") ? "warn" : "good"};
      const macro = document.getElementById("round-macro-state")?.textContent?.trim();
      if (macro && macro !== "双灯待确认") t.macro = {text: macro, tone: macro.includes("红") ? "warn" : "good"};
      const vix = document.getElementById("v2-vs-vix")?.textContent?.trim();
      const ratio = document.getElementById("v2-vs-ratio")?.textContent?.trim();
      if (vix && vix !== "—") t.vix = {text: `VIX ${vix}` + (ratio && ratio !== "—" ? ` · 比 ${ratio}` : ""), tone: Number(vix) >= 28 ? "warn" : "info"};
    }
    if (!t.vix && Number.isFinite(snapshot?.vol_stress?.series?.vix?.value)) {
      const vv = snapshot.vol_stress.series.vix.value;
      const rr = snapshot.vol_stress.ratio;
      t.vix = {
        text: `VIX ${fmt(vv)}` + (Number.isFinite(rr) ? ` · 比 ${fmt(rr)}` : ""),
        tone: vv >= 28 || (Number.isFinite(rr) && rr >= 1) ? "warn" : "info",
      };
    }
    if (latest) {
      if (Number.isFinite(latest.volatility)) {
        t.evidence = {
          text: `波动 ${fmt(latest.volatility)}%` + (latest.volatility >= 30 ? " · 超门槛" : " · 达标"),
          tone: latest.volatility >= 30 ? "warn" : "good",
        };
      }
      if (Number.isFinite(latest.drawdown)) {
        t.qqqDd = {text: `QQQ 距前高 ${fmt(latest.drawdown)}%`, tone: latest.drawdown <= -10 ? "warn" : "info"};
      }
    }
    const topQqqVal = snapshot?.valuation?.markets?.find?.(m => m.symbol === "QQQ");
    const ttm = topQqqVal?.history?.at(-1) || qqq?.valuation?.history?.at(-1);
    if (ttm && Number.isFinite(ttm.pe)) {
      t.valuation = {
        text: `TTM ${fmt(ttm.pe)}x` + (Number.isFinite(ttm.rank5y) ? ` · ${Math.round(ttm.rank5y)}%分位` : ""),
        tone: ttm.rank5y >= 80 ? "warn" : (ttm.rank5y <= 20 ? "good" : "info"),
      };
    }
    const cnItems = (snapshot?.qqqm_system?.cn_etfs?.items || []).filter(
      it => it?.status === "ready" && Number.isFinite(it.est_prem_pct)
    );
    if (cnItems.length) {
      const sorted = [...cnItems].sort((a, b) => a.est_prem_pct - b.est_prem_pct);
      const minP = sorted[0].est_prem_pct;
      const maxP = sorted.at(-1).est_prem_pct;
      t.etfPrem = {
        text: `实时估溢价 ${minP >= 0 ? "+" : ""}${minP.toFixed(1)}%–${maxP >= 0 ? "+" : ""}${maxP.toFixed(1)}%` + (maxP >= 8 ? " · 警戒" : ""),
        tone: maxP >= 8 ? "warn" : "info",
      };
    } else {
      const etfFunds = snapshot?.etfs?.funds;
      if (etfFunds && typeof etfFunds === "object") {
        let maxP = -Infinity;
        for (const info of Object.values(etfFunds)) {
          if (Number.isFinite(info?.price) && Number.isFinite(info?.nav) && info.nav > 0) {
            const p = (info.price / info.nav - 1) * 100;
            if (p > maxP) maxP = p;
          }
        }
        if (Number.isFinite(maxP)) {
          t.etfPrem = {
            text: `最高溢价 ${maxP >= 0 ? "+" : ""}${maxP.toFixed(1)}%` + (maxP >= 8 ? " · 警戒" : ""),
            tone: maxP >= 8 ? "warn" : "info",
          };
        }
      }
    }
    if (sumAll?.v2 && Number.isFinite(sumAll.v2.cagr)) {
      t.v32All = {text: `全样本年化 ${fmt(sumAll.v2.cagr)}%`, tone: "good"};
    }
    const semi = snapshot?.semiconductor;
    if (semi?.signal && semi?.metrics) {
      const st = semi.signal.state;
      t.semi = {
        text: `${semi.signal.badge.split("·")[0].trim()} · 波动 ${fmt(semi.metrics.vol20)}%`,
        tone: st === "orange" || st === "red" ? "warn" : (st === "green" ? "good" : "info"),
      };
    }
    const qSys = snapshot?.qqqm_system;
    if (qSys && (qSys.live_preview || qSys.qqqm)) {
      const healthy = qSys.data_health?.ok !== false;
      const reg = qSys.live_preview?.regime || qSys.qqqm?.regime || {};
      const cheap = qSys.cn_etfs?.cheapest_code;
      if (!healthy) {
        t.qqqm = {text: "数据暂停 · 顺延", tone: "warn"};
      } else {
        const isDef = reg.id === "defense_36w" || reg.id === "defense_24w" || reg.code === "R";
        const panicOn = Boolean(isDef && qSys.panic_accel?.active);
        const modeTxt = isDef ? (panicOn ? "防守36周·恐慌双倍" : "防守36周") : "顺风3周";
        t.qqqm = {
          text: `${modeTxt}` + (cheap ? ` · 优选 ${cheap}` : ""),
          tone: isDef ? "warn" : "good",
        };
      }
    }
    return t;
  }

  function buildDefaultCatalog(options = {}) {
    const isCalcPage = Boolean(options.isCalcPage);
    const glossary = options.glossary || {};
    const live = options.telemetry || {};
    const items = [
      /* 1. 核心作战与周检 */
      {
        id: "mod-financing-round",
        category: "核心作战",
        tag: "周检操作",
        priority: 98,
        live: live.action?.text,
        liveTone: live.action?.tone,
        title: "本周目标与 V3.2 融资周检操作",
        subtitle: "查看本周是否开仓、持有或结清融资，支持切换 QQQ 与 4 只场内纳指 ETF",
        keywords: ["本周", "操作", "要不要买", "要不要加仓", "清仓", "开仓", "档位", "周检", "信号", "溢价护栏", "zhoujian", "caozuo", "513100", "159941", "159696", "513390", "qqq"],
        href: isCalcPage ? "../index.html#financing-round" : null,
        target: "#financing-round",
      },
      {
        id: "act-open-ic-memo",
        category: "快捷指令",
        tag: "一键汇报",
        priority: 97,
        live: "A4 PDF / Markdown",
        liveTone: "info",
        title: "生成「周度投委会一页纸」（打印 / 存为 PDF / 复制简报）",
        subtitle: "一键汇总本周周检结论、宏观双灯、波动与期权恐慌、估值分位与 V3.2 绩效对照",
        keywords: ["例会一页纸", "一页纸", "投委会", "周报", "简报", "汇报", "pdf", "打印", "导出", "memo", "ic", "zhoubao", "dayin"],
        action: "openIcMemo",
        href: isCalcPage ? "../index.html#financing-round" : null,
      },
      {
        id: "mod-position-journal",
        category: "核心作战",
        tag: "本机记录",
        priority: 82,
        title: "实际融资状态确认与成交记录备份",
        subtitle: "记录当前未融资/已融资状态，导出或导入 JSON 备份",
        keywords: ["持仓", "状态", "记录", "备份", "导出", "导入", "json", "jilu", "chicang"],
        href: isCalcPage ? "../index.html#round-position-title" : null,
        target: "#round-position-title",
        openDetails: "#round-journal",
      },
      {
        id: "mod-macro-lamps",
        category: "核心作战",
        tag: "宏观双灯",
        priority: 90,
        live: live.macro?.text,
        liveTone: live.macro?.tone,
        title: "信用与金融条件双灯（BAA10Y / NFCI）",
        subtitle: "信用利差与芝加哥联储金融条件指数，任一红灯新开档位下调 20 个百分点",
        keywords: ["双灯", "红灯", "信用", "利差", "baa10y", "nfci", "流动性", "降档", "shuangdeng", "hongdeng", "xinyong"],
        href: isCalcPage ? "../index.html#round-macro-title" : null,
        target: "#round-macro-title",
      },
      {
        id: "mod-qqq-evidence",
        category: "核心作战",
        tag: "开关依据",
        priority: 86,
        live: live.evidence?.text,
        liveTone: live.evidence?.tone,
        title: "QQQ 周检依据（20日波动率 / 200日均线 / 20日线修复）",
        subtitle: "查看当前波动率是否低于 30% 门槛、距 200 日线偏离与大跌修复条款状态",
        keywords: ["波动率", "均线", "ma200", "ma20", "修复", "门槛", "30%", "趋势", "bodong", "junxian", "xiufu"],
        href: isCalcPage ? "../index.html#round-evidence-title" : null,
        target: "#round-evidence-title",
      },

      /* 2. V3.2 回测与一键动作 */
      {
        id: "mod-v3-backtest",
        category: "回测研究",
        tag: "回测总览",
        priority: 96,
        live: live.v32All?.text,
        liveTone: live.v32All?.tone,
        title: "V3.2 回测总览、策略对照与机构 6 指标",
        subtitle: "全局区间联动、主看策略切换、Sortino/Calmar/Ulcer/VaR 风险效率体检",
        keywords: ["回测", "总览", "对比", "年化", "收益", "夏普", "索提诺", "卡玛", "溃疡", "var", "cvar", "水下", "一直融资", "huice", "duibi", "zhibiao"],
        target: isCalcPage ? "#v-backtest" : "#v3-backtest",
        calcTab: isCalcPage ? "backtest" : null,
      },
      {
        id: "act-open-excess",
        category: "快捷指令",
        tag: "一键执行",
        priority: 96,
        live: "相对强弱 · 月胜率",
        liveTone: "info",
        title: "展开「多策略超额收益差与水下天数对比」",
        subtitle: "任意选择策略 A vs B，同屏看相对超额曲线、水下时间占比、最长水下天数与月度跑赢胜率",
        keywords: ["超额对比", "超额", "对比", "相对强弱", "跑赢", "胜率", "水下", "策略对比", "chaoe", "duibi", "vs"],
        action: "openExcess",
        target: isCalcPage ? "#v-backtest" : "#v3-backtest",
        calcTab: isCalcPage ? "backtest" : null,
      },
      {
        id: "act-open-recovery",
        category: "快捷指令",
        tag: "一键执行",
        priority: 95,
        live: live.qqqDd?.text,
        liveTone: live.qqqDd?.tone,
        title: "展开「回撤修复与大跌原因自动归因」",
        subtitle: "在净值曲线上直接标出下跌用时、修复用时、宏观危机背景与 V3.2 结清防守占比",
        keywords: ["回撤", "修复", "大跌", "原因", "归因", "回本", "多久", "水下", "诊断", "huiche", "xiufu", "yuanyin", "guiyin"],
        action: "openRecovery",
        target: isCalcPage ? "#v-backtest" : "#v3-backtest",
        calcTab: isCalcPage ? "backtest" : null,
      },
      {
        id: "act-focus-base",
        category: "快捷指令",
        tag: "视角切换",
        priority: 92,
        live: live.qqqDd?.text,
        liveTone: live.qqqDd?.tone,
        title: "切换主看策略 → 纯底仓 0%（一直持有 QQQ）",
        subtitle: "以无杠杆 QQQ 裸持仓为主视角查看回撤深度（如 19.9%）、修复周期与机构指标",
        keywords: ["纯底仓", "qqq", "不融资", "无杠杆", "一直持有", "裸跌", "基准", "chundicang", "jizhun"],
        action: "focus:base",
        target: isCalcPage ? "#v-backtest" : "#v3-backtest",
        calcTab: isCalcPage ? "backtest" : null,
      },
      {
        id: "act-focus-v2",
        category: "快捷指令",
        tag: "视角切换",
        priority: 91,
        title: "切换主看策略 → V3.2 双灯",
        subtitle: "恢复以 V3.2 双灯分档融资账户为主视角查看指标、红线标尺与回撤归因",
        keywords: ["v3.2", "v32", "双灯", "默认策略", "主策略", "celue"],
        action: "focus:v2",
        target: isCalcPage ? "#v-backtest" : "#v3-backtest",
        calcTab: isCalcPage ? "backtest" : null,
      },
      {
        id: "act-focus-always55",
        category: "快捷指令",
        tag: "视角切换",
        priority: 78,
        title: "切换主看策略 → 一直融资 65%（无开关对照）",
        subtitle: "查看不关开关、始终 65% 杠杆时的回撤与强平终止节点",
        keywords: ["一直融资", "65%", "55%", "强平", "无开关", "对照", "yizhirongzi", "qiangping"],
        action: "focus:always55",
        target: isCalcPage ? "#v-backtest" : "#v3-backtest",
        calcTab: isCalcPage ? "backtest" : null,
      },
      {
        id: "act-focus-v31",
        category: "快捷指令",
        tag: "视角切换",
        priority: 74,
        title: "切换主看策略 → 旧 V3.1 版本",
        subtitle: "对比升级前旧版 V3.1 的历史净值与回撤表现",
        keywords: ["v3.1", "v31", "旧版", "历史版本", "jiuban"],
        action: "focus:v31",
        target: isCalcPage ? "#v-backtest" : "#v3-backtest",
        calcTab: isCalcPage ? "backtest" : null,
      },
      {
        id: "act-mode-simple",
        category: "快捷指令",
        tag: "模式切换",
        priority: 88,
        title: "切换到「简单版」视图（3 句话白话结论）",
        subtitle: "隐藏复杂细表，聚焦收益、抗跌、强平保护与核心走势图",
        keywords: ["简单版", "简洁", "小白", "白话", "simple", "jiandan", "xiaobai"],
        action: "mode:simple",
        target: isCalcPage ? "#v-backtest" : "#v3-backtest",
        calcTab: isCalcPage ? "backtest" : null,
      },
      {
        id: "act-mode-pro",
        category: "快捷指令",
        tag: "模式切换",
        priority: 87,
        title: "切换到「专业版」视图（机构指标 + 深度拆解）",
        subtitle: "展开 Sortino/Calmar/Ulcer/VaR、分年结果、时间轴、逐笔明细与利率压力测试",
        keywords: ["专业版", "机构", "深度", "完整", "pro", "zhuanye", "jigou"],
        action: "mode:pro",
        target: isCalcPage ? "#v-backtest" : "#v3-backtest",
        calcTab: isCalcPage ? "backtest" : null,
      },
      {
        id: "act-range-2022",
        category: "快捷指令",
        tag: "危机复盘",
        priority: 84,
        title: "聚焦 2022–23 美联储激进加息熊市",
        subtitle: "同步切至 2022–2023 区间，查看加息杀估值期间 V3.2 的结清防守与修复过程",
        keywords: ["2022", "2023", "加息", "熊市", "通胀", "jiaxi", "xiongshi"],
        action: "range:2022-23",
        target: isCalcPage ? "#v-backtest" : "#v3-backtest",
        calcTab: isCalcPage ? "backtest" : null,
      },
      {
        id: "act-range-2020",
        category: "快捷指令",
        tag: "危机复盘",
        priority: 80,
        title: "聚焦 2020 疫情熔断与 V 型修复",
        subtitle: "同步切至 2020 全年区间，观察极端急跌与 20 日线修复开仓效果",
        keywords: ["2020", "疫情", "熔断", "v型", "yiqing", "rongduan"],
        action: "range:2020",
        target: isCalcPage ? "#v-backtest" : "#v3-backtest",
        calcTab: isCalcPage ? "backtest" : null,
      },
      {
        id: "act-range-2008",
        category: "快捷指令",
        tag: "危机复盘",
        priority: 79,
        title: "聚焦 2007–09 全球金融危机（次贷）",
        subtitle: "同步切至 2007–2009 区间，检验极端系统性崩盘下的生存能力",
        keywords: ["2008", "2007", "2009", "次贷", "金融危机", "gfc", "cidai"],
        action: "range:2007-09",
        target: isCalcPage ? "#v-backtest" : "#v3-backtest",
        calcTab: isCalcPage ? "backtest" : null,
      },
      {
        id: "act-range-2000",
        category: "快捷指令",
        tag: "危机复盘",
        priority: 79,
        title: "聚焦 2000–03 互联网泡沫破裂",
        subtitle: "同步切至 2000–2003 区间，查看纳指跌超 80% 时的开关保护与无开关强平对照",
        keywords: ["2000", "2001", "2002", "泡沫", "互联网", "paomo"],
        action: "range:2000-03",
        target: isCalcPage ? "#v-backtest" : "#v3-backtest",
        calcTab: isCalcPage ? "backtest" : null,
      },
      {
        id: "act-deep-rates",
        category: "回测研究",
        tag: "压力测试",
        priority: 85,
        title: "利率压力测试（2.80% / 5.0% / 6.5% / 8.35%）",
        subtitle: "对比不同融资年利率下的费后年化、最大回撤与最低担保比例",
        keywords: ["利率", "压力测试", "利息", "成本", "2.8", "8.35", "lilv", "yali", "chengben"],
        action: "deep:rates",
        target: isCalcPage ? "#v-backtest" : "#v3-backtest",
        calcTab: isCalcPage ? "backtest" : null,
      },
      {
        id: "act-deep-years",
        category: "回测研究",
        tag: "分年拆解",
        priority: 81,
        title: "分年结果与每年超额收益柱状对比",
        subtitle: "逐年查看 V3.2 与一直持有收益差及年内回撤，点年份直达走势",
        keywords: ["分年", "每年", "年度", "收益差", "fennian", "niandu"],
        action: "deep:years",
        target: isCalcPage ? "#v-backtest" : "#v3-backtest",
        calcTab: isCalcPage ? "backtest" : null,
      },
      {
        id: "act-deep-funding",
        category: "回测研究",
        tag: "逐笔账本",
        priority: 80,
        title: "逐轮融资收益与逐笔开仓结清明细",
        subtitle: "查看历史上每一轮融资的开仓日、结清日、单轮净收益与执行原因",
        keywords: ["逐笔", "逐轮", "交易记录", "开仓", "结清", "明细", "zhubi", "zhulun", "mingxi"],
        action: "deep:funding",
        target: isCalcPage ? "#v-backtest" : "#v3-backtest",
        calcTab: isCalcPage ? "backtest" : null,
      },
      {
        id: "act-deep-timeline",
        category: "回测研究",
        tag: "开关时间轴",
        priority: 83,
        title: "融资开关时间轴（按笔步进检视）",
        subtitle: "在 40 年纳指走势底纹上查看有融资区间与档位色带，支持上一笔/下一笔跳转",
        keywords: ["时间轴", "开关", "色带", "步进", "什么时候开", "什么时候关", "shijianzhou", "kaiguan"],
        action: "deep:timeline",
        tab: isCalcPage ? null : "strategy",
        target: isCalcPage ? "#v-backtest" : "#v3-backtest",
        calcTab: isCalcPage ? "backtest" : null,
      },
      {
        id: "act-deep-montecarlo",
        category: "回测研究",
        tag: "平行推演",
        priority: 95,
        live: "10,000 次 · 全状态机",
        liveTone: "good",
        title: "纳指 V3.2 机构级蒙特卡洛推演（1万/2.5万次 · 全状态机清算与压力测试）",
        subtitle: "平稳分块自举 + 真实重演 MA200/波动率/双灯与券商三道清算线，含估值回归 −4%/年 压力测试与 CVaR95",
        keywords: ["蒙特卡洛", "平行宇宙", "概率锥", "洗牌", "强平率", "推演", "模拟", "1万次", "cvar", "montecarlo", "mc", "mengtekaluo"],
        action: "deep:montecarlo",
        tab: isCalcPage ? null : "strategy",
        target: isCalcPage ? "#v-backtest" : "#v3-backtest",
        calcTab: isCalcPage ? "backtest" : null,
      },

      /* 3. 市场研究、估值、恐慌与展望 */
      {
        id: "mod-valuation",
        category: "市场与估值",
        tag: "估值分位",
        priority: 93,
        live: live.valuation?.text,
        liveTone: live.valuation?.tone,
        title: "纳指 100 / 标普 500 估值分位全景（TTM & 前瞻）",
        subtitle: "判断现在贵不贵：滚动 5 年、10 年与全历史市盈率分位对照",
        keywords: ["估值", "市盈率", "pe", "ttm", "前瞻", "贵不贵", "便宜", "分位", "guzhi", "fenwei"],
        href: isCalcPage ? "../index.html#v2-valuation-title" : null,
        tab: "signals",
        target: "#v2-valuation-title",
        openDetails: "#v2-valuation-title",
      },
      {
        id: "mod-vix-stress",
        category: "市场与估值",
        tag: "期权恐慌",
        priority: 91,
        live: live.vix?.text,
        liveTone: live.vix?.tone,
        title: "美股期权流动性挤兑观察（VIX / VIX3M 倒挂 / VVIX）",
        subtitle: "监测恐慌指数、期限倒挂与对冲盘踩踏是否退潮（纯观察体检项）",
        keywords: ["vix", "vix3m", "vvix", "恐慌", "倒挂", "期权", "踩踏", "挤兑", "vanna", "konghuang", "daogua"],
        href: isCalcPage ? "../index.html#v2-vol-stress-panel" : null,
        tab: "signals",
        target: "#v2-vol-stress-panel",
        openDetails: "#v2-vol-stress-panel",
      },
      {
        id: "mod-market-signals",
        category: "市场与估值",
        tag: "走势联动",
        priority: 86,
        title: "历史走势与同日估值联动图（支持鼠标框选）",
        subtitle: "同屏查看 QQQ / 标普 500 价格、200 日均线带、20 日波动率与估值历史",
        keywords: ["走势", "历史", "框选", "标普", "spx", "gspc", "zoushi", "biaopu"],
        href: isCalcPage ? "../index.html#market-signals" : null,
        tab: "signals",
        target: "#market-signals",
      },
      {
        id: "mod-state-rules",
        category: "市场与估值",
        tag: "规则手册",
        priority: 76,
        title: "V2 状态定义、趋势与修复条款规则说明",
        subtitle: "可新开 / 仅持有 / 关闭的精确触发条件与修复条款定义",
        keywords: ["规则", "定义", "条款", "可新开", "仅持有", "关闭", "guize", "dingyi"],
        href: isCalcPage ? "../index.html#v2-state-rules" : null,
        tab: "signals",
        target: "#v2-state-rules",
        openDetails: "#v2-state-rules",
      },
      {
        id: "mod-analogs",
        category: "市场与估值",
        tag: "历史拟合",
        priority: 89,
        title: "历史韵律拟合 · 当前市场最像哪个阶段",
        subtitle: "纳指 100（41 年）与半导体 SMH（32.5 年）定量匹配并推演未来 3–6 个月情景",
        keywords: ["历史拟合", "韵律", "最像", "刻舟求剑", "推演", "情景", "半导体", "smh", "sox", "nihe", "yunlv"],
        href: isCalcPage ? "../index.html#market-analogs" : null,
        tab: "analogs",
        target: "#market-analogs",
      },
      {
        id: "mod-qqqm-builder",
        category: "现货与工具",
        tag: "建仓系统 V3.4",
        priority: 93,
        live: live.qqqm?.text || "美元+人民币双通道",
        liveTone: live.qqqm?.tone || "good",
        title: "QQQM & 人民币纳指 ETF 多账本建仓系统 V3.4（方案 A2）",
        subtitle: "支持美元 QQQM + 人民币纳指 ETF（513390/513100 等）双通道分批（顺风 3 周 / 防守 36 周 + VIX≥35 恐慌双倍）、实时溢价 PK 与成交记账",
        keywords: ["qqqm", "建仓", "建仓系统", "v3.4", "a2", "方案a2", "纯时间", "多账本", "人民币etf", "双通道", "513390", "513100", "513870", "159696", "159941", "溢价pk", "防守36周", "顺风3周", "恐慌双倍", "vix35", "短债", "分批", "抄底", "买点", "jiancang"],
        href: isCalcPage ? "../index.html#qqqm-builder" : null,
        tab: "qqqm",
        target: "#qqqm-builder",
      },
      {
        id: "mod-qqqm-standalone",
        category: "现货与工具",
        tag: "独立分享版",
        priority: 82,
        live: "独立页 · 一键分享",
        liveTone: "info",
        title: "打开「QQQM & 人民币纳指 ETF 建仓系统」独立页面",
        subtitle: "无干扰全屏单页版，支持一键分享给朋友或导出当前多账本建仓快照",
        keywords: ["qqqm独立", "建仓独立页", "分享版", "qqqm分享", "独立页面"],
        href: isCalcPage ? "../index.html#qqqm-builder" : "#qqqm-builder",
      },
      {
        id: "mod-outlook-2027",
        category: "宏观与复盘",
        tag: "投行展望",
        priority: 88,
        title: "2027 全球投行展望 · 17 家机构共识与分歧",
        subtitle: "高盛、摩根大通、摩根士丹利、瑞银等 17 份年度报告与 2027 风险日历",
        keywords: ["2027", "展望", "投行", "高盛", "摩根", "瑞银", "巴克莱", "美联储", "风险日历", "zhanwang", "touhang"],
        href: isCalcPage ? "../index.html#outlook-2027" : null,
        tab: "review",
        target: "#outlook-2027",
        openDetails: "#outlook-2027-details",
      },
      {
        id: "report-qqqm-spot-ml-dualtower",
        category: "专题研报",
        tag: "正股买点",
        priority: 86,
        live: "双塔ML · 32年OOS",
        liveTone: "good",
        title: "QQQM 现货正股买点量化与机器学习建模研报（双塔 V1.0）",
        subtitle: "Walk-Forward ML 证伪、30年因子审计、拆解 Vanguard 68% 调研、2026零偷看回放与实时打分脚本",
        keywords: ["qqqm", "正股", "买点", "抄底", "机器学习", "ml", "双塔", "vanguard", "定投", "分批", "短债", "赔率塔", "风险塔", "maidian", "chaodi", "zhenggu"],
        href: isCalcPage ? "./reports/qqqm-model.html" : "./pages/reports/qqqm-model.html",
      },
      {
        id: "report-wallstreet-accuracy-qqq-semi",
        category: "专题研报",
        tag: "预测审计",
        priority: 87,
        live: "误差14pp · QQQ/SOX",
        liveTone: "warn",
        title: "投行股市点位预测准吗？26 年回测与 QQQ / 半导体 2027 展望",
        subtitle: "2000–2026 华尔街预测误差审计、2027 标普 7,800–9,000 全谱、为何缺 QQQ/SOX 点位及三大替代锚",
        keywords: ["准不准", "预测", "准确率", "偏离", "回测", "点位", "目标价", "qqq", "sox", "smh", "半导体", "标普", "华尔街", "yuce", "zhunbuzhun", "pianli"],
        href: isCalcPage ? "./reports/ib-2027-accuracy.html" : "./pages/reports/ib-2027-accuracy.html",
      },
      {
        id: "report-v32-excess-outlook",
        category: "专题研报",
        tag: "图文研报",
        priority: 93,
        live: "40年 · 92.9%胜率",
        liveTone: "good",
        title: "纳指 V3.2 超额收益规律与 2027 后市展望（专题研报）",
        subtitle: "40 年 9 次 ≥+15pp 大赢间隔、傅里叶频谱检验、14 次深跌防守后 1Y/2Y 超额路径与情景推演",
        keywords: ["专题研报", "研报", "超额规律", "超额收益", "后市展望", "3年周期", "大赢", "傅里叶", "自相关", "深跌防守", "2027", "yanbao", "chaoe", "guilv", "houshi"],
        href: isCalcPage ? "./reports/v32-excess-outlook.html" : "./pages/reports/v32-excess-outlook.html",
      },
      {
        id: "report-v32-causal-arch",
        category: "专题研报",
        tag: "图文研报",
        priority: 92,
        live: "凯利定律 · p=0.023",
        liveTone: "info",
        title: "V3.2 深层因果架构、反过拟合与全局定位（专题研报）",
        subtitle: "凯利方差拖累 30% 物理断崖、三时代样本外全胜、总统四年周期 p=0.0233、71 轮幂律与 45+ 变体红队审计",
        keywords: ["专题研报", "研报", "深层因果", "因果架构", "全局定位", "凯利", "方差拖累", "反过拟合", "过拟合", "红队审计", "红队", "总统周期", "政治周期", "中期选举", "大选前年", "y3", "y2", "幂律", "71轮", "失落十年", "yanbao", "kaili", "yinguo", "hongdui"],
        href: isCalcPage ? "./reports/v32-causal-architecture.html" : "./pages/reports/v32-causal-architecture.html",
      },
      {
        id: "mod-semi-lighthouse",
        category: "核心作战",
        tag: "半导体信号灯",
        priority: 97,
        live: live.semi?.text,
        liveTone: live.semi?.tone,
        title: "半导体信号灯 · SMH 价格趋势图、明确买卖点与自动提醒",
        subtitle: "SMH 日/周线均线图 + B/S 标点、买点 5 项硬门槛（含信用双灯）、+40% 红灯卖点、思科风险雷达与 macOS 提醒",
        keywords: ["半导体信号灯", "信号灯", "半导体", "smh", "买点", "卖点", "提醒", "通知", "价格趋势", "思科风险", "云金主", "soxx", "sox", "xlk", "vgt", "宽科技", "港股20%", "资本利得税", "盈亏互抵", "成本重置", "税务收割", "tlh", "避税", "抵税", "bandaoti", "xinhaodeng"],
        href: isCalcPage ? "../index.html#semiconductor-lighthouse" : null,
        tab: "semi",
        target: "#semiconductor-lighthouse",
      },
      {
        id: "act-open-semi-brief",
        category: "快捷指令",
        tag: "60秒周报",
        priority: 95,
        live: "Markdown / PDF",
        liveTone: "info",
        title: "生成「半导体信号灯 60 秒决策周报」（SMH 周度体检与下周预案）",
        subtitle: "一页纸汇总 SMH 本周灯态、5 项买点门槛、2000 思科风险分、四大云金主健康度与下周 If-Then 预案",
        keywords: ["半导体周报", "smh周报", "半导体简报", "60秒周报", "思科风险体检", "bandaotizhoubao"],
        action: "openSemiBrief",
        href: isCalcPage ? "../index.html#semiconductor-lighthouse" : null,
      },
      {
        id: "act-semi-montecarlo",
        category: "核心作战",
        tag: "回本概率",
        priority: 94,
        live: "10,000 次 · 触达 vs 站稳",
        liveTone: "info",
        title: "半导体 SMH 蒙特卡洛推演 · 挂单触达 vs 期末站稳概率（1万/2.5万次）",
        subtitle: "平稳分块自举推演涨回目标/成本价曾触达率与期末留存率，含保守折价 −4%/年 压力档与 CVaR95 二次回踩",
        keywords: ["蒙特卡洛", "回本概率", "多久回本", "smh回本", "成本线", "平行宇宙", "概率锥", "深跌同态", "站稳", "smhmc", "huibengailv"],
        href: isCalcPage ? "../index.html#semi-mc-host" : null,
        tab: "semi",
        target: "#semi-mc-host",
      },
      {
        id: "mod-leading-technicals",
        category: "核心作战",
        tag: "前瞻与技术",
        priority: 96,
        live: "RSI / MACD / 降波日历",
        liveTone: "info",
        title: "前瞻与技术结构 · 顶底背离、布林通道与开关解锁数学日历",
        subtitle: "弥补宏观滞后：实时监测高位派发顶背离（防 $634 右肩追高）、左侧恐慌极值（$400 禁割肉）与 20 日波动率剔除倒计时",
        keywords: ["前瞻与技术", "技术分析", "前瞻", "rsi", "macd", "布林带", "bollinger", "顶背离", "底背离", "右肩", "恐慌极值", "解锁日历", "波动率什么时候降", "jishu", "qianzhan", "beili"],
        href: isCalcPage ? "../index.html#leading-technicals" : null,
        tab: "signals",
        target: "#leading-technicals",
        openDetails: "#leading-technicals",
      },
      {
        id: "report-semi-lighthouse",
        category: "专题研报",
        tag: "半导体实证",
        priority: 95,
        live: "32年 · 港股20%税后",
        liveTone: "good",
        title: "半导体信号灯 · SMH vs SOXX/XLK 与港股 20% 资本利得税深度回测研报",
        subtitle: "SMH 吊打 SOXX 铁证、45%波动与+35%过热断崖、港股 20% 年度互抵如何重创高频轮动及成本重置陷阱沙盘",
        keywords: ["半导体研报", "半导体信号灯", "smh", "soxx", "xlk", "vgt", "港股20%", "资本利得税", "成本重置", "盈亏互抵", "美国税", "tlh", "专题研报", "研报"],
        href: isCalcPage ? "./reports/smh-lighthouse.html" : "./pages/reports/smh-lighthouse.html",
      },
      {
        id: "report-v32-frontier-5",
        category: "专题研报",
        tag: "前沿实证",
        priority: 94,
        live: "5大课题 · PREREG",
        liveTone: "good",
        title: "V3.2 五大前沿量化课题实证（剪刀差 / CCC / QDII 双杀搬砖 / 单向降档）",
        subtitle: "零前视预注册检验：SMH剪刀差、CCC信用传导、VIX倒挂分步证伪、QDII 17%溢价双杀与场外限额套利、红队单向降档七维审计",
        keywords: ["前沿课题", "五大课题", "五课题", "专题研报", "研报", "剪刀差", "smh", "sox", "ccc", "垃圾债", "vix", "倒挂", "分步建仓", "qdii", "溢价", "双杀", "搬砖", "套利", "限额", "单向降档", "prereg", "qianyan", "jiandaocha", "shuangsha"],
        href: isCalcPage ? "./reports/v32-frontier.html" : "./pages/reports/v32-frontier.html",
      },
      {
        id: "mod-research-archive",
        category: "专题研报",
        tag: "研究归档",
        priority: 83,
        live: "11 份专题",
        liveTone: "info",
        title: "V3.2 核心专题研报与历史研究归档库",
        subtitle: "直达三份 V3.2 图文专题研报、45+ 变体红队审计与 7 份历史因子/账本复核报告",
        keywords: ["研究归档", "归档", "历史研究", "全部研报", "红队报告", "账本复核", "guidang", "yanjiu"],
        href: isCalcPage ? "../index.html#v3-reports-section" : null,
        tab: "review",
        target: "#v3-reports-section",
        openDetails: "#research-archive",
      },
      {
        id: "mod-review",
        category: "宏观与复盘",
        tag: "专题复盘",
        priority: 80,
        title: "市场专题复盘（纳指 100 / 标普 500 / 半导体 SMH）",
        subtitle: "历次大跌幅度、波动率脉冲、极端大跌之后怎么走与跨资产对照",
        keywords: ["复盘", "专题", "极端大跌", "跨资产", "半导体", "fupan", "zhuanti"],
        href: isCalcPage ? "../index.html#review" : null,
        tab: "review",
        target: "#review",
      },

      /* 4. 账户与测算工具 */
      {
        id: "mod-calc",
        category: "账户与工具",
        tag: "压力测算",
        priority: 94,
        title: "两融担保与强平压力测算器（算最多能融多少）",
        subtitle: "输入自有资金、融资金额与溢价回落，反推 150% 展期线 / 130% 追保线 / 115% 最低线",
        keywords: ["测算", "计算器", "最多能融多少", "强平", "追保", "展期线", "130%", "140%", "150%", "115%", "担保比例", "cesuan", "qiangping", "zhuibao"],
        href: isCalcPage ? null : "./pages/calc.html#calc",
        target: isCalcPage ? "#v-calc" : null,
        calcTab: isCalcPage ? "calc" : null,
      },
      {
        id: "mod-personal-vault",
        category: "账户与工具",
        tag: "隐私保险箱",
        priority: 95,
        title: "个人加密保险箱（解锁 / 锁定完整持仓）",
        subtitle: "输入主密码在本地内存解密你的个人持仓、成本价、QQQM 账本与决策日志",
        keywords: ["保险箱", "密码", "解锁", "完整版", "透明版", "隐私", "持仓", "vault", "unlock"],
        action: "openVaultModal",
      },
      {
        id: "mod-etf-watch",
        category: "账户与工具",
        tag: "场内 ETF",
        priority: 86,
        live: live.etfPrem?.text,
        liveTone: live.etfPrem?.tone,
        title: "场内纳指 ETF 行情、净值与 QDII 溢价对照",
        subtitle: "查看国泰 513100、广发 159941、易方达 159696、博时 513390 实时场内价与净值",
        keywords: ["etf", "qdii", "溢价", "国泰", "广发", "易方达", "博时", "513100", "159941", "159696", "513390", "yijia"],
        href: isCalcPage ? "../index.html#nasdaq-etf-watch" : null,
        tab: "review",
        target: "#nasdaq-etf-watch",
        openDetails: "#nasdaq-etf-watch",
      },
      {
        id: "act-enable-casino",
        category: "快捷指令",
        tag: "♠ 高能盘口",
        priority: 82,
        title: "开启「♠ 赌场模式」· 拉斯维加斯霓虹盘口与毫秒紧迫读秒",
        subtitle: "激活顶部电光跑马灯、毫秒级锁单倒计时、老虎机 777 滚轮跳字、旋转筹码台与强力 Push 提醒",
        keywords: ["赌场", "拉斯维加斯", "老虎机", "筹码", "跑马灯", "紧迫", "push", "casino", "vegas", "jackpot", "duchang", "laohuji"],
        action: "setAmbient:casino",
      },
      {
        id: "act-toggle-ambient",
        category: "快捷指令",
        tag: "灵动视觉",
        priority: 76,
        title: "切换「✦ 灵动 / 静谧 / ♠ 赌场」动态视觉模式",
        subtitle: "在温润极光水纹（灵动）、低频微呼吸（静谧）与高能霓虹盘口（赌场）三档之间自由切换",
        keywords: ["灵动", "静谧", "动效", "动画", "呼吸", "极光", "vivid", "calm", "lingdong", "jingmi", "dongxiao"],
        action: "toggleAmbient",
      },
      {
        id: "act-toggle-theme",
        category: "快捷指令",
        tag: "外观",
        priority: 65,
        title: "切换深色 / 浅色外观模式",
        subtitle: "在深色专注模式与浅色日间阅读模式之间切换",
        keywords: ["深色", "浅色", "暗黑", "夜间", "主题", "dark", "light", "theme", "shense"],
        action: "toggleTheme",
      },
      {
        id: "act-refresh-data",
        category: "快捷指令",
        tag: "数据同步",
        priority: 72,
        title: "立即拉取云端最新行情与双灯",
        subtitle: "重新拉取最新美股、信用双灯与场内 ETF 溢价快照",
        keywords: ["刷新", "更新", "同步", "采集", "refresh", "shuaxin", "gengxin"],
        action: "refreshData",
      },
    ];

    /* 5. 自动索引小白术语词典（支持直查大白话解释） */
    for (const [key, entry] of Object.entries(glossary)) {
      if (!Array.isArray(entry) || entry.length < 2) continue;
      items.push({
        id: "term-" + key,
        category: "术语速查",
        tag: "大白话",
        priority: 55,
        title: entry[0],
        subtitle: entry[1],
        keywords: [key, entry[0], "解释", "什么意思", "术语", "小白", "jieshi", "shuyu"],
        target: isCalcPage ? "#v-backtest" : "#v3-backtest",
        calcTab: isCalcPage ? "backtest" : null,
      });
    }
    return items;
  }

  if (typeof module === "object" && module.exports) {
    module.exports = {
      normalize, extractSearchTerms, subsequenceScore, fuzzyScore,
      synthesizeDynamicItems, searchCatalog, buildDefaultCatalog, readLiveTelemetry,
    };
  }
  if (typeof document === "undefined") return;

  function loadRecent() {
    try {
      const arr = JSON.parse(window.localStorage?.getItem(RECENT_KEY) || "[]");
      return Array.isArray(arr) ? arr.slice(0, 5) : [];
    } catch { return []; }
  }
  function saveRecent(id) {
    if (!id || id.startsWith("dyn-")) return;
    try {
      const next = [id, ...loadRecent().filter(x => x !== id)].slice(0, 5);
      window.localStorage?.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {}
  }

  function highlightText(text, query) {
    const frag = document.createDocumentFragment();
    const raw = String(query || "").trim();
    if (!raw) {
      frag.append(document.createTextNode(text));
      return frag;
    }
    const tokens = extractSearchTerms(raw).filter(t => t.length >= 1).map(t => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    if (!tokens.length) {
      frag.append(document.createTextNode(text));
      return frag;
    }
    const re = new RegExp("(" + tokens.join("|") + ")", "gi");
    const parts = String(text).split(re);
    for (let i = 0; i < parts.length; i++) {
      if (!parts[i]) continue;
      if (i % 2 === 1) {
        const mark = document.createElement("mark");
        mark.textContent = parts[i];
        frag.append(mark);
      } else {
        frag.append(document.createTextNode(parts[i]));
      }
    }
    return frag;
  }

  function spotlight(el) {
    if (!el) return;
    el.classList.remove("v2-spotlight-pulse");
    void el.offsetWidth;
    el.classList.add("v2-spotlight-pulse");
    setTimeout(() => el.classList.remove("v2-spotlight-pulse"), 1650);
  }

  function executeItem(item) {
    if (!item) return;
    saveRecent(item.id);

    if (item.action === "openIcMemo" && typeof window.openWealthIcMemo === "function") {
      window.openWealthIcMemo();
      return;
    }
    if (item.action === "openSemiBrief" && typeof window.openSemiWeeklyBrief === "function") {
      window.openSemiWeeklyBrief();
      return;
    }
    if (item.action === "openVaultModal" && typeof window.openWealthVaultModal === "function") {
      window.openWealthVaultModal();
      return;
    }
    if (item.href) {
      window.location.href = item.href;
      return;
    }
    if (item.calcTab) {
      const tabLink = document.getElementById("t-" + item.calcTab);
      if (tabLink) tabLink.click();
    }
    if (item.tab) {
      const wsTab = document.querySelector('.workspace-tab[data-tab="' + item.tab + '"]');
      if (wsTab) wsTab.click();
    } else if (!item.calcTab && (item.target === "#v3-backtest" || (item.action && /^(open|focus:|mode:|range:|deep:|customRange:)/.test(item.action)))) {
      const wsStrategyTab = document.querySelector('.workspace-tab[data-tab="strategy"]');
      if (wsStrategyTab) wsStrategyTab.click();
    }
    if (item.openDetails) {
      const det = document.querySelector(item.openDetails);
      if (det && det.tagName === "DETAILS") det.open = true;
    }

    const api = window.v3BacktestApi;
    if (item.action?.startsWith("setAmbient:")) {
      const targetMode = item.action.split(":")[1];
      window.wealthAmbientApi?.setMode?.(targetMode);
      return;
    }
    if (item.action === "toggleAmbient") {
      window.wealthAmbientApi?.toggleMode?.();
      return;
    }
    if (item.action === "toggleTheme") {
      document.getElementById("theme-toggle")?.click();
      return;
    }
    if (item.action === "refreshData") {
      document.getElementById("round-manual-refresh")?.click();
      return;
    }
    if (item.action && api) {
      if (item.action === "openRecovery") api.openRecovery?.();
      else if (item.action === "openExcess") api.openExcess?.();
      else if (item.action.startsWith("customRange:")) {
        const [, from, to] = item.action.split(":");
        api.setCustomRange?.(from, to);
        return;
      }
      else if (item.action.startsWith("focus:")) api.setFocus?.(item.action.slice(6));
      else if (item.action.startsWith("mode:")) api.setMode?.(item.action.slice(5));
      else if (item.action.startsWith("range:")) api.setRange?.(item.action.slice(6));
      else if (item.action.startsWith("deep:")) api.setDeepTab?.(item.action.slice(5));
    }

    if (item.target) {
      setTimeout(() => {
        const el = document.querySelector(item.target);
        if (!el) return;
        const parentDet = el.closest("details");
        if (parentDet) parentDet.open = true;
        el.scrollIntoView({behavior: "smooth", block: "center"});
        spotlight(el);
      }, 60);
    }
  }

  function initPalette() {
    const isCalcPage = Boolean(document.getElementById("v-calc") && document.getElementById("t-backtest"));
    const isMac = /mac/i.test(navigator.platform || navigator.userAgent || "");
    const shortcutLabel = isMac ? "⌘K" : "Ctrl K";

    const quickIntents = [
      ["本周要不要操作", "本周操作"],
      ["蒙特卡洛平行推演", "蒙特卡洛"],
      ["生成例会一页纸 PDF", "一页纸"],
      ["多策略超额对比", "超额对比"],
      ["大跌原因与修复", "回撤修复"],
      ["纯底仓 QQQ 视角", "纯底仓"],
      ["现在估值贵不贵", "现在贵不贵"],
      ["算最多能融多少", "会不会爆仓"],
    ];

    let backdrop = null;
    let activeIndex = 0;
    let currentResults = [];
    let catalog = [];

    function refreshCatalog() {
      const telemetry = readLiveTelemetry(window.qqqmV3Helpers?.snapshotForSummary(window.wealthGuideV2) || {});
      catalog = buildDefaultCatalog({isCalcPage, glossary: window.V2_GLOSSARY || {}, telemetry});
    }

    function close() {
      if (!backdrop) return;
      backdrop.remove();
      backdrop = null;
      document.body.style.overflow = "";
    }

    function open(initialQuery = "") {
      refreshCatalog();
      if (backdrop) {
        const input = backdrop.querySelector(".v2-cmd-input");
        if (input) { input.value = initialQuery; input.dispatchEvent(new Event("input")); input.focus(); }
        return;
      }
      backdrop = document.createElement("div");
      backdrop.className = "v2-cmd-backdrop";
      backdrop.setAttribute("role", "dialog");
      backdrop.setAttribute("aria-modal", "true");
      backdrop.setAttribute("aria-label", "全局模糊检索与快捷指令");

      const dialog = document.createElement("div");
      dialog.className = "v2-cmd-dialog";

      const inputRow = document.createElement("div");
      inputRow.className = "v2-cmd-input-row";
      const icon = document.createElement("span");
      icon.className = "v2-cmd-search-icon";
      icon.textContent = "⌕";
      icon.setAttribute("aria-hidden", "true");
      const input = document.createElement("input");
      input.type = "search";
      input.className = "v2-cmd-input";
      input.placeholder = "直接说人话或输年份（如：2022年跌了多少 / 会不会爆仓 / 导出周报PDF / 超额对比）…";
      input.value = initialQuery;
      const clearBtn = document.createElement("button");
      clearBtn.type = "button";
      clearBtn.className = "v2-cmd-clear";
      clearBtn.textContent = "Esc";
      clearBtn.addEventListener("click", close);
      inputRow.append(icon, input, clearBtn);

      const intentsRow = document.createElement("div");
      intentsRow.className = "v2-cmd-intents";
      const intentsLabel = document.createElement("span");
      intentsLabel.className = "v2-cmd-intents-label";
      intentsLabel.textContent = "常用意图：";
      intentsRow.append(intentsLabel);
      for (const [label, q] of quickIntents) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "v2-cmd-intent-chip";
        chip.textContent = label;
        chip.addEventListener("click", () => {
          input.value = q;
          renderList();
          input.focus();
        });
        intentsRow.append(chip);
      }

      const list = document.createElement("div");
      list.className = "v2-cmd-list";
      list.setAttribute("role", "listbox");

      const footer = document.createElement("div");
      footer.className = "v2-cmd-footer";
      footer.innerHTML = `<span class="v2-cmd-footer-keys"><span><kbd class="v2-cmd-kbd">↑↓</kbd> 选择</span><span><kbd class="v2-cmd-kbd">Enter</kbd> 直达执行</span><span><kbd class="v2-cmd-kbd">Esc</kbd> 关闭</span></span><span>支持口语提问、任意年份(1987–2026)直达、同义词与实时状态预览</span>`;

      dialog.append(inputRow, intentsRow, list, footer);
      backdrop.append(dialog);
      document.body.append(backdrop);
      document.body.style.overflow = "hidden";

      function updateActive() {
        const nodes = list.querySelectorAll(".v2-cmd-item");
        nodes.forEach((el, idx) => {
          const isCur = idx === activeIndex;
          el.classList.toggle("is-active", isCur);
          el.setAttribute("aria-selected", String(isCur));
          if (isCur) el.scrollIntoView({block: "nearest"});
        });
      }

      function renderList() {
        const q = input.value.trim();
        intentsRow.hidden = Boolean(q);
        if (!q) {
          const recents = loadRecent().map(id => catalog.find(x => x.id === id)).filter(Boolean);
          const defaults = searchCatalog("", catalog, 12, {isCalcPage}).filter(x => !recents.some(r => r.id === x.id));
          currentResults = [...recents, ...defaults].slice(0, 14);
        } else {
          currentResults = searchCatalog(q, catalog, 16, {isCalcPage});
        }
        activeIndex = 0;
        list.replaceChildren();
        if (!currentResults.length) {
          const empty = document.createElement("div");
          empty.className = "v2-cmd-empty";
          empty.textContent = "没有找到匹配项，试试输入年份（如 2018）、口语问题（如「会不会爆仓」「现在贵不贵」或「导出PDF」）。";
          list.append(empty);
          return;
        }
        const recentSet = new Set(!q ? loadRecent() : []);
        let lastGroup = "";
        currentResults.forEach((item, idx) => {
          const group = (!q && recentSet.has(item.id)) ? "最近访问" : item.category;
          if (group !== lastGroup) {
            lastGroup = group;
            const gl = document.createElement("div");
            gl.className = "v2-cmd-group-label";
            gl.textContent = group;
            list.append(gl);
          }
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "v2-cmd-item" + (idx === 0 ? " is-active" : "");
          btn.setAttribute("role", "option");
          btn.setAttribute("aria-selected", String(idx === 0));
          const main = document.createElement("div");
          main.className = "v2-cmd-item-main";
          const t = document.createElement("div");
          t.className = "v2-cmd-item-title";
          t.append(highlightText(item.title, q));
          const s = document.createElement("div");
          s.className = "v2-cmd-item-sub";
          s.append(highlightText(item.subtitle, q));
          main.append(t, s);
          const aside = document.createElement("div");
          aside.className = "v2-cmd-item-aside";
          const tag = document.createElement("span");
          tag.className = "v2-cmd-item-tag";
          tag.textContent = item.tag || item.category;
          aside.append(tag);
          if (item.live) {
            const pill = document.createElement("span");
            pill.className = "v2-cmd-live-pill" + (item.liveTone === "warn" ? " is-warn" : item.liveTone === "good" ? " is-good" : "");
            pill.textContent = item.live;
            aside.append(pill);
          }
          btn.append(main, aside);
          btn.addEventListener("mouseenter", () => { activeIndex = idx; updateActive(); });
          btn.addEventListener("click", () => { close(); executeItem(item); });
          list.append(btn);
        });
      }

      input.addEventListener("input", renderList);
      input.addEventListener("keydown", event => {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          if (currentResults.length) { activeIndex = (activeIndex + 1) % currentResults.length; updateActive(); }
        } else if (event.key === "ArrowUp") {
          event.preventDefault();
          if (currentResults.length) { activeIndex = (activeIndex - 1 + currentResults.length) % currentResults.length; updateActive(); }
        } else if (event.key === "Enter") {
          event.preventDefault();
          const chosen = currentResults[activeIndex];
          if (chosen) { close(); executeItem(chosen); }
        } else if (event.key === "Escape") {
          event.preventDefault();
          close();
        }
      });
      backdrop.addEventListener("click", event => { if (event.target === backdrop) close(); });
      renderList();
      input.focus();
    }

    /* Mount Topbar Trigger (Wealth Guide) or Tabs Trigger (Calc Page) */
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "v2-cmd-trigger";
    trigger.setAttribute("aria-label", "全局模糊检索（" + shortcutLabel + "）");
    trigger.innerHTML = `<span class="v2-cmd-trigger-icon" aria-hidden="true">⌕</span><span class="v2-cmd-trigger-text">检索模块 / 意图…</span><kbd class="v2-cmd-kbd">${shortcutLabel}</kbd>`;
    trigger.addEventListener("click", () => open());

    const topbarTools = document.querySelector(".topbar-tools");
    if (topbarTools) {
      topbarTools.prepend(trigger);
    } else {
      const calcTabs = document.querySelector(".tabs");
      if (calcTabs) {
        trigger.style.marginInlineStart = "auto";
        trigger.style.marginBlock = "4px";
        calcTabs.append(trigger);
      }
    }

    /* Floating Quick Dock on Scroll */
    const dock = document.createElement("div");
    dock.className = "v2-quick-dock";
    dock.setAttribute("aria-label", "快捷悬浮导航");
    const dockSearch = document.createElement("button");
    dockSearch.type = "button";
    dockSearch.className = "v2-dock-btn";
    dockSearch.innerHTML = `<span>⌕ 检索</span><kbd class="v2-cmd-kbd">${shortcutLabel}</kbd>`;
    dockSearch.addEventListener("click", () => open());
    const dockTop = document.createElement("button");
    dockTop.type = "button";
    dockTop.className = "v2-dock-btn";
    dockTop.textContent = "↑ 顶部";
    dockTop.addEventListener("click", () => window.scrollTo({top: 0, behavior: "smooth"}));
    dock.append(dockSearch, dockTop);
    document.body.append(dock);

    const onScroll = () => dock.classList.toggle("is-visible", window.scrollY > 360);
    window.addEventListener("scroll", onScroll, {passive: true});
    onScroll();

    /* Global Hotkeys: Cmd/Ctrl + K or "/" */
    window.addEventListener("keydown", event => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (backdrop) close();
        else open();
        return;
      }
      if (event.key === "/" && !backdrop && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const tag = document.activeElement?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || document.activeElement?.isContentEditable) return;
        event.preventDefault();
        open();
      }
    });

    window.openWealthCommandPalette = open;
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initPalette);
  else initPalette();
})();
