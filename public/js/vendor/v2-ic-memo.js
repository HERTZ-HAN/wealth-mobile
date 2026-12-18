(() => {
  "use strict";

  const fmt = new Intl.NumberFormat("zh-CN", {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const pct = (v, signed = false) => Number.isFinite(v) ? (signed && v > 0 ? "+" : "") + fmt.format(v) + "%" : "—";

  function domText(id, fallback = "—") {
    if (typeof document === "undefined") return fallback;
    const t = document.getElementById(id)?.textContent?.trim();
    return t || fallback;
  }

  function pickMarketValuation(snapshot, symbol = "QQQ") {
    const qqq = snapshot?.readings?.[symbol] || {};
    const topTtm = snapshot?.valuation?.markets?.find?.(m => m.symbol === symbol);
    const ttmHist = topTtm?.history?.at(-1) || qqq.valuation?.history?.at(-1) || null;
    const ttm = ttmHist
      ? {pe: ttmHist.pe, rank5y: ttmHist.rank5y}
      : (Number.isFinite(topTtm?.trailing_pe) ? {pe: topTtm.trailing_pe, rank5y: topTtm.percentile} : null);

    const topFwd = snapshot?.forward_valuation?.markets?.find?.(m => m.symbol === symbol) || topTtm?.forward;
    const fwdHist = topFwd?.history?.at(-1) || qqq.forward?.history?.at(-1) || null;
    const fwd = fwdHist
      ? {pe: fwdHist.pe, rank5y: fwdHist.rank5y}
      : (Number.isFinite(topFwd?.pe) ? {pe: topFwd.pe, rank5y: topFwd.rank5y} : null);
    return {ttm, fwd};
  }

  function summarizeDomesticPremiums(snapshot) {
    // 优先 1：使用 QQQM V3.3 实时估净值溢价（与人民币通道看板同源同口径）
    const cnItems = (snapshot?.qqqm_system?.cn_etfs?.items || []).filter(
      it => it?.status === "ready" && Number.isFinite(it.est_prem_pct)
    );
    if (cnItems.length) {
      const rows = cnItems
        .map(it => ({code: it.code, prem: Number(it.est_prem_pct), navDate: it.nav_date || ""}))
        .sort((a, b) => b.prem - a.prem);
      const max = rows[0];
      const min = rows.at(-1);
      return {
        rows,
        maxCode: max.code,
        minCode: min.code,
        maxPrem: Number(max.prem.toFixed(2)),
        minPrem: Number(min.prem.toFixed(2)),
        highAlert: max.prem >= 8,
        basis: "live_est",
        summary: `${min.prem.toFixed(1)}%–${max.prem.toFixed(1)}%（按实时估净值：最低 ${min.code} ${min.prem >= 0 ? "+" : ""}${min.prem.toFixed(1)}% / 最高 ${max.code} ${max.prem >= 0 ? "+" : ""}${max.prem.toFixed(1)}%）`,
      };
    }

    // 优先 2：使用 V3.2 严格 60 日相对溢价估算（前一场内收盘对同日估净值）
    const premFunds = snapshot?.premiums?.funds;
    if (premFunds && typeof premFunds === "object") {
      const rows = [];
      for (const [code, info] of Object.entries(premFunds)) {
        if (info?.state === "ready" && Number.isFinite(info.previous)) {
          rows.push({code, prem: info.previous * 100, navDate: info.date || ""});
        }
      }
      if (rows.length) {
        rows.sort((a, b) => b.prem - a.prem);
        const max = rows[0];
        const min = rows.at(-1);
        return {
          rows,
          maxCode: max.code,
          minCode: min.code,
          maxPrem: Number(max.prem.toFixed(2)),
          minPrem: Number(min.prem.toFixed(2)),
          highAlert: max.prem >= 8,
          basis: "v32_prior_close",
          summary: `${min.prem.toFixed(1)}%–${max.prem.toFixed(1)}%（按 ${max.navDate || "前一收盘"} 估净值：最低 ${min.code} ${min.prem >= 0 ? "+" : ""}${min.prem.toFixed(1)}% / 最高 ${max.code} ${max.prem >= 0 ? "+" : ""}${max.prem.toFixed(1)}%）`,
        };
      }
    }

    // 回退 3：兼容仅含 etfs.funds 的旧版/测试快照
    const funds = snapshot?.etfs?.funds;
    if (!funds || typeof funds !== "object") return null;
    const rows = [];
    for (const [code, info] of Object.entries(funds)) {
      if (Number.isFinite(info?.price) && Number.isFinite(info?.nav) && info.nav > 0) {
        rows.push({code, prem: ((info.price / info.nav) - 1) * 100, navDate: info.nav_date || ""});
      }
    }
    if (!rows.length) return null;
    rows.sort((a, b) => b.prem - a.prem);
    const max = rows[0];
    const min = rows.at(-1);
    return {
      rows,
      maxCode: max.code,
      maxPrem: Number(max.prem.toFixed(2)),
      minPrem: Number(min.prem.toFixed(2)),
      highAlert: max.prem >= 8,
      basis: "raw_nav",
      summary: `${min.prem.toFixed(1)}%–${max.prem.toFixed(1)}%（最高 ${max.code} ${max.prem >= 0 ? "+" : ""}${max.prem.toFixed(1)}%，对 ${max.navDate || "最新"} 净值）`,
    };
  }

  function summarizeQqqmSystem(snapshot) {
    const qSys = snapshot?.qqqm_system;
    if (!qSys || (!qSys.live_preview && !qSys.qqqm)) return null;
    const healthy = qSys.data_health?.ok !== false;
    const lp = qSys.live_preview || {};
    const qm = qSys.qqqm || {};
    const reg = lp.regime || qm.regime || {};
    const price = Number.isFinite(lp.price) ? lp.price : qm.price;
    const dd2y = Number.isFinite(lp.dd2y_pct) ? lp.dd2y_pct : qm.dd2y_pct;
    const cn = qSys.cn_etfs || {};
    const cheapItem = (cn.items || []).find(it => it.code === cn.cheapest_code && it.status === "ready");
    const cnHint = cheapItem && Number.isFinite(cheapItem.est_prem_pct)
      ? ` · 人民币优选 ${cheapItem.code} 估溢价 ${cheapItem.est_prem_pct >= 0 ? "+" : ""}${cheapItem.est_prem_pct.toFixed(1)}%` +
        (Number.isFinite(cn.save_vs_ref_pp) && cn.save_ref_code ? `（较 ${cn.save_ref_code} 省 ${cn.save_vs_ref_pp.toFixed(1)}pp）` : "")
      : "";
    if (!healthy) {
      return `数据健康暂停（顺延建仓，不盲目下单）${cnHint}`;
    }
    const modeName = reg.quadrant || (reg.code === "R" ? "防守慢接 · 24 周 7 笔" : "绿灯顺风 · 6 周 4 笔");
    return `${modeName}（QQQM ${Number.isFinite(price) ? "$" + fmt.format(price) : "—"} · 2年回撤 ${pct(dd2y)}${cnHint}）`;
  }

  // Empirical Bayes shrinkage + Omega(0) + Tail Ratio statistical core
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

    const confBars = neff >= 20 ? 4 : neff >= 10 ? 3 : neff >= 5 ? 2 : 1;
    const confLabel = confBars === 4 ? "高置信" : confBars === 3 ? "中高置信" : confBars === 2 ? "中置信" : "小样本";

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
      // Shrunk primary figures (shown prominently)
      evVal: Number(shrunkEv.toFixed(2)),
      wr: Number(shrunkWr.toFixed(1)),
      omega: shrunkOmega !== null ? Number(shrunkOmega.toFixed(2)) : null,
      p20: Number(shrunkP20.toFixed(1)),
      p50: Number(shrunkP50.toFixed(1)),
      p80: Number(shrunkP80.toFixed(1)),
      tailRatio: tailRatio !== null ? Number(tailRatio.toFixed(2)) : null,
      p20Positive,
      muPos: Number(sMuPos.toFixed(2)),
      muNeg: Number(sMuNeg.toFixed(2)),
      // Raw & prior figures (shown transparently as anchor/reference)
      rawEv: Number(rawEv.toFixed(2)),
      rawWr: Number(bucket.wr.toFixed(1)),
      rawOmega: rawOmega !== null ? Number(rawOmega.toFixed(2)) : null,
      rr: Number.isFinite(bucket.rr) ? Number(bucket.rr.toFixed(2)) : null,
      avgWin: bucket.avgWin,
      avgLoss: bucket.avgLoss,
      priorEv: Number(priorEv.toFixed(2)),
      priorWr: Number(prior.wr.toFixed(1)),
      priorOmega: priorOmega !== null ? Number(priorOmega.toFixed(2)) : null,
    };
  }

  function buildDynamicEvCards(snapshot) {
    const qqq = snapshot?.readings?.QQQ || {};
    const latest = qqq.weekly?.at(-1) || qqq.history?.at(-1) || {};
    const dev200 = Number(latest.deviation);
    const vol20 = Number(latest.volatility);
    const v32State = latest.state || "";

    const esc = s => String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

    // 1. Account A · V3.2 Margin (40y 71-round unconditional prior)
    const v32Prior = {ev: 5.06, wr: 59.2, avgWin: 10.65, avgLoss: -3.02, muPos: 6.30, muNeg: 1.24, p20: -2.9, p50: 0.85, p80: 12.3};
    let v32Regime = "等待周检读数";
    let v32Level = "等待本周五美股收盘后的正式周检坐标";
    let v32Cio = "周中波动大多是噪音，参谋建议耐住性子，把所有融资决定留到周五收盘后的客观信号再落子。";
    let v32Action = "周中不动手，等待周五美股收盘确认开关。";
    let v32Tone = "neutral";
    let v32EvLabel = "71轮基准超额 EV";
    let v32OptionA = false;
    let v32Bucket = {
      ...v32Prior, rr: 3.52, nRaw: 71, neff: 71, nRawUnit: "轮", neffUnit: "独立轮", isFullBase: true,
    };

    if ((Number.isFinite(vol20) && vol20 >= 30) || v32State === "关") {
      const highVol = Number.isFinite(vol20) && vol20 >= 30;
      v32Regime = `高波/均线下防守（Vol ${Number.isFinite(vol20) ? vol20.toFixed(1) + "%" : "—"}）`;
      v32Level = highVol
        ? `高波禁飞水位（Vol ${vol20.toFixed(1)}% 远超 30% 红线，属历史上最颠簸的前 5% 动荡区）`
        : `均线下偏弱防守区（距年线 ${Number.isFinite(dev200) ? pct(dev200, true) : "—"}，趋势尚未转强）`;
      v32Cio = highVol
        ? "我的判断：此刻空仓融资绝不是看空纳指，而是拒绝给剧烈暴涨暴跌交“杠杆方差税”。只要熬过波动回落到 30% 以下，若在年线下方触发修复开仓，那才是历史赔率最肥美的黄金击球点。"
        : "我的判断：趋势未企稳前借钱加杠杆性价比很差，留着 0% 融资只拿现货底仓，既不踏空长牛又能安稳睡好觉。";
      v32Action = "保持 0% 融资只拿现货底仓，等 Vol < 30% 且站上新开/修复线再动。";
      v32Tone = "danger";
      v32EvLabel = "全期策略基准 EV";
    } else if (v32State === "可开" && Number.isFinite(dev200) && dev200 >= 12) {
      v32Regime = `高位追涨新开区（dev200 +${dev200.toFixed(1)}% · 选项 A）`;
      v32Level = `高位过热追涨水位（偏离年线 +${dev200.toFixed(1)}% ≥ +12% 警戒线，历史假突破频发区）`;
      v32Cio = "我的判断：这时候从空仓直接打满 65% 性价比已明显缩水（收缩 Ω 跌到 2.41，不到全期一半）。别被踏空焦虑推着满仓追高，建议按选项 A 主动收手只开 35% 半档试探——涨了有仓位、假突破回撤砍半。";
      v32Action = "主开关维持原档，空仓新开可按选项 A 主动收手只开 35% 半档试探（已持仓不减）。";
      v32Tone = "warn";
      v32EvLabel = "收缩高位超额 EV";
      v32OptionA = true;
      v32Bucket = {
        ev: 0.50, wr: 47.1, avgWin: 4.76, avgLoss: -3.29, muPos: 2.24, muNeg: 1.74, rr: 1.45,
        p20: -3.6, p50: -0.45, p80: 3.1, nRaw: 17, neff: 17, nRawUnit: "轮", neffUnit: "独立轮", isFullBase: false,
      };
    } else if (v32State === "可开" && (latest.repair || (Number.isFinite(dev200) && dev200 < 0))) {
      v32Regime = `急跌修复高赔率区（dev200 ${Number.isFinite(dev200) ? pct(dev200, true) : "—"}）`;
      v32Level = `恐慌退潮后的黄金修复水位（波动已回落且股价仍在年线下方，全策略历史赔率最高带）`;
      v32Cio = "我的判断：这是你整套系统等待已久的“甜点击球区”——哪怕挤掉小样本水分后收缩 Ω 仍高达 9.5+。此时市场情绪往往还心有余悸，最容易手软不敢买，建议严格信纪律果断上车。";
      v32Action = "按 V3.2 修复档位果断执行（双灯绿 75% / 红 55%）。";
      v32Tone = "ok";
      v32EvLabel = "收缩修复超额 EV";
      v32Bucket = {
        ev: 7.85, wr: 75.0, avgWin: 10.78, avgLoss: -0.93, muPos: 8.08, muNeg: 0.23, rr: 11.64,
        p20: -0.2, p50: 1.24, p80: 14.0, nRaw: 20, neff: 20, nRawUnit: "轮", neffUnit: "独立轮", isFullBase: false,
      };
    } else if (v32State) {
      v32Regime = `常规趋势区间（dev200 ${Number.isFinite(dev200) ? pct(dev200, true) : "—"}）`;
      v32Level = `温和健康的顺风趋势水位（波动可控、未严重超买，历史样本量最厚实区间）`;
      v32Cio = v32State === "持有不新开"
        ? "我的判断：多头趋势仍在延续，已在车上千万别因恐高乱砍仓位（大牛右尾正是这样吃出来的）；若此前空仓，则耐心等下一次新开窗口，不必违规追单。"
        : "我的判断：44 轮大样本验证过的标准顺风盘，胜率与 Ω 非常均衡，按主开关节奏平稳执行即可。";
      v32Action = v32State === "持有不新开"
        ? "已在车上继续持有；尚未融资则保持 0% 等待。"
        : "按 V3.2 趋势档位执行（双灯绿 65% / 红 45%）。";
      v32Tone = "ok";
      v32EvLabel = "收缩趋势超额 EV";
      v32Bucket = {
        ev: 4.99, wr: 63.6, avgWin: 9.70, avgLoss: -3.25, muPos: 6.17, muNeg: 1.18, rr: 2.98,
        p20: -2.2, p50: 1.79, p80: 12.8, nRaw: 44, neff: 44, nRawUnit: "轮", neffUnit: "独立轮", isFullBase: false,
      };
    }
    const v32Shrunk = applyBayesianShrinkage(v32Bucket, v32Prior, 10);
    const v32Stats = v32Shrunk.isFullBase
      ? `40年 71 轮基准：收缩 Ω ${v32Shrunk.omega.toFixed(2)} · 单轮 EV +${v32Shrunk.evVal.toFixed(1)}% · 胜率 ${v32Shrunk.wr}%（Neff=71 轮）`
      : `贝叶斯收缩 EV ${v32Shrunk.evVal >= 0 ? "+" : ""}${v32Shrunk.evVal.toFixed(1)}% · Ω ${v32Shrunk.omega.toFixed(2)} · 胜率 ${v32Shrunk.wr}%（原始 ${v32Shrunk.rawEv >= 0 ? "+" : ""}${v32Shrunk.rawEv.toFixed(1)}% · Neff=${v32Shrunk.neff}轮）`;
    const v32Viz = {
      ...v32Shrunk,
      tone: v32Tone,
      evLabel: v32EvLabel,
      rangeMin: -12,
      rangeMax: 22,
      dev200: Number.isFinite(dev200) ? Number(dev200.toFixed(1)) : null,
      vol20: Number.isFinite(vol20) ? Number(vol20.toFixed(1)) : null,
      optionAActive: v32OptionA,
      scaleLabel: "选项 A 偏离尺（≥+12% 提示半档）",
    };

    // 2. Account A · V3.3 QQQM Entry (27y 1,405-week rolling 1Y prior, Neff = 27.0 independent years)
    const qSys = snapshot?.qqqm_system || {};
    const qTowers = qSys.towers || {};
    const qOdds = Number(qTowers.odds_score);
    const qReg = qSys.live_preview?.regime || qTowers.regime || {};
    const qMode = qReg.code || (qReg.id === "defense_24w" ? "R" : qReg.id === "green_6w" ? "G" : "");
    const qqqmPrior = {ev: 12.28, wr: 78.8, avgWin: 21.33, avgLoss: -21.34, p20: -1.2, p50: 14.4, p80: 28.2};
    let qqqmRegime = "待刷新";
    let qqqmLevel = "等待周五赔率塔读数";
    let qqqmCio = "闲钱建仓的核心是克服“买早了套牢、买晚了踏空”的内耗，按系统锁定节奏机械执行最省心。";
    let qqqmAction = "有新闲钱按周五锁定节奏纯时间买入，不猜底。";
    let qqqmTone = "neutral";
    let qqqmBucket = {
      ...qqqmPrior, rr: 1.00, nRaw: 1405, neff: 27.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: true,
    };

    if (qMode === "G") {
      qqqmRegime = `绿灯顺风区（6 周 4 笔${Number.isFinite(qOdds) ? " · 赔率分 " + qOdds.toFixed(0) : ""}）`;
      qqqmLevel = `宏观与趋势双顺风水位（14.2 个独立年高置信验证，顺风加速入场区）`;
      qqqmCio = "我的判断：市场健康上行时慢慢拖反而容易一路买高。现在顺风概率极佳（收缩胜率超 84%），新闲钱直接按 6 周 4 笔干脆买进去，早日享受复利。";
      qqqmAction = "快买：首笔 25%，此后每 2 周买 25%。";
      qqqmTone = "ok";
      qqqmBucket = {
        ev: 18.36, wr: 86.8, avgWin: 23.33, avgLoss: -14.39, rr: 1.62,
        p20: 4.2, p50: 20.0, p80: 29.3, nRaw: 736, neff: 14.2, nRawUnit: "周", neffUnit: "独立年", isFullBase: false,
      };
    } else if (qMode === "R" && Number.isFinite(qOdds) && qOdds >= 65) {
      qqqmRegime = `防守深跌高赔率区（24 周 7 笔 · 赔率分 ${qOdds.toFixed(1)}）`;
      qqqmLevel = `中深跌高赔率建仓带（赔率分 ${qOdds.toFixed(1)}/100 已跌出便宜货，但历史仅 4.5 个独立年走过类似深坑）`;
      qqqmCio = "我的判断：跌到这里很多人会急着一把梭怕踏空，我反而建议沉住气按月慢买——因为历史上这类深跌里既有一蹴而就的 V 反，也有 2001/2008 式腰斩中继。24 周慢买只少赚约 1.5% 均值，却把最倒霉的亏损从 −28% 锁死到 −17%，这笔保险费极值。";
      qqqmAction = "按月慢买（首笔 16%，每 20 交易日 14%），余钱放短债吃息，绝不猜底梭哈。";
      qqqmTone = "warn";
      qqqmBucket = {
        ev: 12.30, wr: 71.9, avgWin: 27.33, avgLoss: -26.19, rr: 1.04,
        p20: -17.0, p50: 20.2, p80: 35.5, nRaw: 235, neff: 4.5, nRawUnit: "周", neffUnit: "独立年", isFullBase: false,
      };
    } else if (qMode === "R" && Number.isFinite(qOdds) && qOdds < 45) {
      qqqmRegime = `防守高位破位区（24 周 7 笔 · 赔率分 ${qOdds.toFixed(1)}）`;
      qqqmLevel = `高位刚破位危险水位（赔率分仅 ${qOdds.toFixed(1)}/100，估值与跌幅均未消化充分）`;
      qqqmCio = "我的判断：这是最容易在半山腰接飞刀的位置！历史上一把买在这里 1 年平均是亏钱的（P20 暴跌 −32.8%）。必须死守 24 周慢接把子弹拉长到半年，这是 V3.3 最救命的时刻。";
      qqqmAction = "严守 24 周按月慢接，绝不提前打光子弹。";
      qqqmTone = "danger";
      qqqmBucket = {
        ev: -0.43, wr: 66.3, avgWin: 12.65, avgLoss: -26.15, rr: 0.48,
        p20: -20.2, p50: 5.3, p80: 14.4, nRaw: 347, neff: 6.7, nRawUnit: "周", neffUnit: "独立年", isFullBase: false,
      };
    } else if (qMode === "R") {
      qqqmRegime = `防守中度回调区（24 周 7 笔${Number.isFinite(qOdds) ? " · 赔率分 " + qOdds.toFixed(1) : ""}）`;
      qqqmLevel = `中度回调过渡水位（赔率逐步改善，但独立样本仅 3 个年份，趋势仍未翻多）`;
      qqqmCio = "我的判断：现在不上不下，既不必恐慌停买、也没到激进加速的时候。稳步按月定投积累筹码，等市场自己重新站稳年线就会切回快买。";
      qqqmAction = "按月慢买，稳步建仓，待站稳 MA200−2% 且双灯绿后自动切回 6 周快买。";
      qqqmTone = "warn";
      qqqmBucket = {
        ev: 14.29, wr: 80.5, avgWin: 20.88, avgLoss: -12.85, rr: 1.62,
        p20: 3.5, p50: 15.8, p80: 31.4, nRaw: 87, neff: 3.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: false,
      };
    }
    const qqqmShrunk = applyBayesianShrinkage(qqqmBucket, qqqmPrior, 6);
    const qqqmStats = `收缩 1Y EV ${qqqmShrunk.evVal >= 0 ? "+" : ""}${qqqmShrunk.evVal.toFixed(1)}% · Ω ${qqqmShrunk.omega.toFixed(2)} · 胜率 ${qqqmShrunk.wr}%（原始 ${qqqmShrunk.rawEv >= 0 ? "+" : ""}${qqqmShrunk.rawEv.toFixed(1)}% · ${qqqmShrunk.nRaw}周 / Neff=${qqqmShrunk.neff}独立年）`;
    const qqqmViz = {
      ...qqqmShrunk,
      tone: qqqmTone,
      evLabel: qqqmShrunk.isFullBase ? "1年基准期望 EV" : "收缩 1年期望 EV",
      rangeMin: -36,
      rangeMax: 48,
      oddsScore: Number.isFinite(qOdds) ? Number(qOdds.toFixed(1)) : null,
      scaleLabel: "赔率塔水位尺（45 / 65 分界）",
    };

    // 3. Account B · SMH (20% flat tax, 25y 1,228-week real empirical prior)
    const semi = snapshot?.semiconductor || {};
    const sm = semi.metrics || {};
    const sSig = semi.signal?.state || "";
    const sDev = Number(sm.dev200);
    const sDd = Number(sm.dd_252 ?? sm.dd_ath);
    const sVol = Number(sm.vol20);
    const smhPrior = {ev: 19.61, wr: 68.7, avgWin: 36.80, avgLoss: -18.12, muPos: 25.28, muNeg: 5.67, p20: -8.9, p50: 18.2, p80: 47.4};
    let smhRegime = "待刷新";
    let smhLevel = "等待最新半导体收盘读数";
    let smhCio = "在 20% 扁平资本利得税下，频繁波段几乎全是给税务局打工，核心纪律是低换手拿住周期红利。";
    let smhAction = "20% 扁平税下优先低换手持有，蓝灯仅动账户外新钱。";
    let smhTone = "neutral";
    let smhBucket = {
      ...smhPrior, rr: 2.03, nRaw: 1228, neff: 25.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: true,
    };

    if (Number.isFinite(sVol) && sVol >= 45 && Number.isFinite(sDd) && sDd <= -25) {
      smhRegime = `深跌高波踩踏区（回撤 ${sDd.toFixed(1)}% · Vol ${sVol.toFixed(1)}%）`;
      smhLevel = `极端踩踏高波水位（回撤 ${sDd.toFixed(1)}% 且波动高达 ${sVol.toFixed(1)}%，市场正在暴力出清筹码）`;
      smhCio = "我的判断：挤完小样本水分后未来 1 年稳健期望仍有 +24.5%（Ω 4.04），所以我态度很明确——手里筹码绝不割肉！但 92% 的剧烈波动说明血还没止住（历史半年内常再摔 15%+），现在抄底极易挨打，安心装死等波动回落到 45% 以下蓝灯再动账户外新钱。";
      smhAction = "彻底装死拿住底仓：不割肉、不抄底，静待 Vol < 45% 蓝灯亮起。";
      smhTone = "warn";
      smhBucket = {
        ev: 29.47, wr: 71.4, avgWin: 55.95, avgLoss: -36.64, muPos: 39.95, muNeg: 10.48, rr: 1.53,
        p20: -35.2, p50: 41.7, p80: 66.2, nRaw: 112, neff: 6.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: false,
      };
    } else if (Number.isFinite(sDev) && sDev >= 40) {
      smhRegime = `极端泡沫区（dev200 +${sDev.toFixed(1)}% ≥ +40%）`;
      smhLevel = `极热泡沫透支水位（超年线 +${sDev.toFixed(1)}%，未来 1 年中位数大幅塌陷至 +6% 附近）`;
      smhCio = "我的判断：半导体已涨到极度拥挤区，此时继续满载仓位的风险远大于收益。虽然卖出要交 20% 税，但若仓位已超家庭风控红线，此刻是为了保命主动削峰的唯一合理窗口。";
      smhAction = "若仓位超家庭安全红线，可为控风险削峰回 12% 安全线。";
      smhTone = "danger";
      smhBucket = {
        ev: 13.49, wr: 62.7, avgWin: 31.08, avgLoss: -16.09, muPos: 19.49, muNeg: 6.00, rr: 1.93,
        p20: -16.0, p50: 6.2, p80: 43.6, nRaw: 51, neff: 6.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: false,
      };
    } else if (sSig === "blue") {
      smhRegime = `深跌企稳蓝灯区（Vol ${Number.isFinite(sVol) ? sVol.toFixed(1) + "%" : "<45%"}）`;
      smhLevel = `深跌止血后的黄金击球水位（恐慌退潮 Vol < 45%，历史 Ω 高达 5.3+）`;
      smhCio = "我的判断：这是半导体最难得的高胜算窗口——跌得够深且不再乱蹦。但请牢记 20% 扁平税铁律：只用账户外新钱分批捡便宜，千万别卖掉浮盈 QQQ 来换仓，白白交税反而跑输纯持有。";
      smhAction = "只用账户外新钱分批补仓，严禁卖浮盈 QQQ 换仓（防 20% 双向税耗）。";
      smhTone = "ok";
      smhBucket = {
        ev: 27.88, wr: 79.7, avgWin: 41.68, avgLoss: -26.26, muPos: 33.22, muNeg: 5.33, rr: 1.59,
        p20: 0.0, p50: 30.3, p80: 57.2, nRaw: 64, neff: 6.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: false,
      };
    } else if (Number.isFinite(sDev) && sDev >= 5) {
      smhRegime = `主升巡航区（dev200 +${sDev.toFixed(1)}%）`;
      smhLevel = `高置信主升肥肉段（20 个独立年验证，Ω 5.58 属全周期最舒服的持仓区间）`;
      smhCio = "我的判断：千万别手痒“涨了 15% 就想落袋为安”！PREREG 26 年实证早已证明，在 +5%~+30% 主升段中途卖出会让你既白交 20% 税、又卖飞后半段主升浪，安心躺赢才是大智慧。";
      smhAction = "躺赢不卖！切勿在 +5%~+30% 主升段中途过早减仓白交 20% 税。";
      smhTone = "ok";
      smhBucket = {
        ev: 21.00, wr: 69.2, avgWin: 36.40, avgLoss: -13.60, muPos: 25.19, muNeg: 4.19, rr: 2.68,
        p20: -6.4, p50: 22.0, p80: 46.2, nRaw: 613, neff: 20.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: false,
      };
    } else if (Number.isFinite(sDev)) {
      smhRegime = `均线下弱势观察区（dev200 ${sDev.toFixed(1)}%）`;
      smhLevel = `均线下磨底震荡水位（20 个独立年验证，涨跌拉锯较耗心态）`;
      smhCio = "我的判断：虽然短期走势磨人，但长周期期望依然是正的（+16.7% · Ω 3.4）。此时折腾换仓毫无意义，稳拿底仓等下一轮半导体周期抬头即可。";
      smhAction = "稳拿底仓不瞎动，等待波动率与均线企稳信号。";
      smhTone = "neutral";
      smhBucket = {
        ev: 15.89, wr: 66.7, avgWin: 35.01, avgLoss: -22.40, muPos: 23.35, muNeg: 7.46, rr: 1.56,
        p20: -13.0, p50: 13.6, p80: 43.5, nRaw: 490, neff: 20.0, nRawUnit: "周", neffUnit: "独立年", isFullBase: false,
      };
    }
    const smhShrunk = applyBayesianShrinkage(smhBucket, smhPrior, 6);
    const smhStats = `收缩 1Y EV ${smhShrunk.evVal >= 0 ? "+" : ""}${smhShrunk.evVal.toFixed(1)}% · Ω ${smhShrunk.omega.toFixed(2)} · 胜率 ${smhShrunk.wr}%（原始 ${smhShrunk.rawEv >= 0 ? "+" : ""}${smhShrunk.rawEv.toFixed(1)}% · ${smhShrunk.nRaw}周 / Neff=${smhShrunk.neff}独立年）`;
    const smhViz = {
      ...smhShrunk,
      tone: smhTone,
      evLabel: smhShrunk.isFullBase ? "1年基准期望 EV" : "收缩 1年期望 EV",
      rangeMin: -46,
      rangeMax: 78,
      dev200: Number.isFinite(sDev) ? Number(sDev.toFixed(1)) : null,
      vol20: Number.isFinite(sVol) ? Number(sVol.toFixed(1)) : null,
      scaleLabel: "SMH 均线水位尺（+5%主升 / +40%极热）",
    };

    return [
      {id: "v32", account: "账户 A · 两融 V3.2", regime: v32Regime, level: v32Level, cioView: v32Cio, stats: v32Stats, action: v32Action, viz: v32Viz},
      {id: "qqqm", account: "账户 A · 建仓 V3.3", regime: qqqmRegime, level: qqqmLevel, cioView: qqqmCio, stats: qqqmStats, action: qqqmAction, viz: qqqmViz},
      {id: "smh", account: "账户 B · SMH (20%税)", regime: smhRegime, level: smhLevel, cioView: smhCio, stats: smhStats, action: smhAction, viz: smhViz},
    ];
  }

  function buildForwardMarketLens(snapshot, analogsRoot) {
    // Pillar 1: Grinold-Kroner Supply-Side 5Y Valuation Anchor (QQQ Forward P/E + 10Y Treasury)
    const qFwdObj = snapshot?.forward_valuation?.markets?.find?.(m => m.symbol === "QQQ")
      || snapshot?.readings?.QQQ?.forward
      || null;
    const fwdHist = Array.isArray(qFwdObj?.history) ? qFwdObj.history : [];
    const latestFwd = fwdHist.at(-1) || {};
    const fwdPe = Number(qFwdObj?.pe ?? latestFwd.pe);
    const rank5y = Number(qFwdObj?.rank5y ?? latestFwd.rank5y);
    const fullRank = Number(qFwdObj?.fullRank);
    const median5y = Number(qFwdObj?.median5y);
    let fullMedian = 20.4;
    if (fwdHist.length >= 20) {
      const pes = fwdHist.map(x => Number(x?.pe)).filter(v => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
      if (pes.length) fullMedian = Number(pes[Math.floor((pes.length - 1) * 0.5)].toFixed(2));
    }

    const rootAnalogs = analogsRoot || (typeof window !== "undefined" ? window.wealthGuideAnalogs : null);
    const rawRf = Number(rootAnalogs?.assets?.NDX?.current?.dgs10 ?? snapshot?.macro?.dgs10);
    const rf10y = Number.isFinite(rawRf) && rawRf > 0 ? Number(rawRf.toFixed(2)) : null;

    let valuation = null;
    if (Number.isFinite(fwdPe) && fwdPe > 0) {
      const m5 = Number.isFinite(median5y) && median5y > 0 ? median5y : 24.25;
      const peTarget = Number((0.5 * fullMedian + 0.5 * m5).toFixed(2));
      const cashYield = 1.4; // Conservative NDX dividend (~0.6%) + net buyback (~0.8%)
      const epsGrowth = 8.5; // Conservative nominal EPS growth (~2.5% inflation + 6.0% real)
      const calcReprice = target => Math.max(-12, Math.min(12, ((target / fwdPe) ** (1 / 5) - 1) * 100));
      const reprice5y = Number(calcReprice(peTarget).toFixed(1));
      const expected5y = Number((cashYield + epsGrowth + reprice5y).toFixed(1));
      const expected5yLow = Number((cashYield + epsGrowth + calcReprice(fullMedian)).toFixed(1));
      const expected5yHigh = Number((cashYield + epsGrowth + calcReprice(m5)).toFixed(1));
      const earningsYield = Number((100 / fwdPe).toFixed(2));
      const staticSpread = rf10y !== null ? Number((earningsYield - rf10y).toFixed(2)) : null;
      const erp5y = rf10y !== null ? Number((expected5y - rf10y).toFixed(1)) : null;

      let tone = "neutral";
      let regime = "估值合理中性带";
      let opinion = `当前 QQQ 前瞻 P/E ${fwdPe.toFixed(1)}x 贴近历史中枢（目标锚 ${peTarget.toFixed(1)}x），未来 5 年主要赚取盈利增长与分红回购的稳健钱（约 +${expected5y.toFixed(1)}%/年）。`;
      if ((Number.isFinite(rank5y) && rank5y <= 15) || reprice5y >= 2.5) {
        tone = "ok";
        regime = "低估安全垫 · 估值修复顺风";
        opinion = `我的判断：前瞻 P/E 已跌至 ${fwdPe.toFixed(1)}x（近 5 年 ${Number.isFinite(rank5y) ? rank5y.toFixed(1) + "%" : "极低"} 分位${Number.isFinite(fullRank) ? ` · 全史 ${fullRank.toFixed(0)}% 分位` : ""}），给未来 5 年腾出了约 +${reprice5y.toFixed(1)}%/年的估值修复顺风（总供给侧期望 ~+${expected5y.toFixed(1)}%/年）。${rf10y !== null && rf10y >= 4.5 ? `眼下唯一压着股价没立刻起飞的，是高达 ${rf10y.toFixed(2)}% 的 10 年美债利率——属于长线很香、短线受高利率压制的耐心博弈。` : "中长期估值赔率非常厚实，现货底仓值得坚定拿住。"}`;
      } else if ((Number.isFinite(rank5y) && rank5y >= 80) || reprice5y <= -2.5) {
        tone = "danger";
        regime = "估值透支区 · 均值回归逆风";
        opinion = `我的判断：前瞻 P/E 高达 ${fwdPe.toFixed(1)}x（近 5 年 ${Number.isFinite(rank5y) ? rank5y.toFixed(0) + "%" : "高位"} 分位），估值回归会倒扣约 ${reprice5y.toFixed(1)}%/年，将未来 5 年供给侧合理期望压低至 +${expected5y.toFixed(1)}%/年${rf10y !== null ? `（对照 10Y 美债 ${rf10y.toFixed(2)}% 性价比变薄）` : ""}。此时切忌盲目追高加满杠杆。`;
      }

      valuation = {
        date: qFwdObj?.date || latestFwd.date || "",
        fwdPe: Number(fwdPe.toFixed(2)),
        rank5y: Number.isFinite(rank5y) ? Number(rank5y.toFixed(2)) : null,
        fullRank: Number.isFinite(fullRank) ? Number(fullRank.toFixed(1)) : null,
        fullMedian,
        median5y: Number(m5.toFixed(2)),
        peTarget,
        cashYield,
        epsGrowth,
        reprice5y,
        expected5y,
        expected5yLow: Math.min(expected5yLow, expected5yHigh),
        expected5yHigh: Math.max(expected5yLow, expected5yHigh),
        earningsYield,
        rf10y,
        staticSpread,
        erp5y,
        tone,
        regime,
        opinion,
      };
    }

    // Pillar 2: Forward Option Implied Volatility Curve (VIX / VIX3M / VVIX vs QQQ Realized Vol20)
    const vs = snapshot?.vol_stress || {};
    const vix = Number(vs?.series?.vix?.value);
    const vix3m = Number(vs?.series?.vix3m?.value);
    const vvix = Number(vs?.series?.vvix?.value);
    const ratio = Number.isFinite(Number(vs?.ratio))
      ? Number(vs.ratio)
      : (Number.isFinite(vix) && Number.isFinite(vix3m) && vix3m > 0 ? Number((vix / vix3m).toFixed(3)) : null);
    const qqq = snapshot?.readings?.QQQ || {};
    const rvDaily = Number(qqq.history?.at(-1)?.volatility);
    const rvWeekly = Number(qqq.weekly?.at(-1)?.volatility);
    const rv20 = Number.isFinite(rvDaily) ? Number(rvDaily.toFixed(1)) : (Number.isFinite(rvWeekly) ? Number(rvWeekly.toFixed(1)) : null);

    let options = null;
    if (Number.isFinite(vix)) {
      const qqqBetaVol = 1.25; // Empirical NDX/SPX implied volatility beta
      const ivQqq30 = Number((vix * qqqBetaVol).toFixed(1));
      const ivQqq90 = Number.isFinite(vix3m) ? Number((vix3m * qqqBetaVol).toFixed(1)) : null;
      const volSpread = rv20 !== null ? Number((ivQqq30 - rv20).toFixed(1)) : null;
      const termInverted = ratio !== null && ratio >= 1.0;
      const vvixCalm = Number.isFinite(vvix) && vvix < 100;

      let tone = "neutral";
      let regime = "期权正常保险溢价期";
      let shortTag = "正常正 VRP";
      let opinion = `期权市场对未来 30 天 QQQ 等效波动定价约 ${ivQqq30.toFixed(1)}%（VIX ${vix.toFixed(1)} · VIX/VIX3M ${ratio !== null ? ratio.toFixed(3) : "—"}），与近期实测波动（${rv20 !== null ? rv20.toFixed(1) + "%" : "—"}）基本匹配，属机构常年买避险保险的常态环境。`;

      if ((ratio !== null && ratio >= 1.05) || (Number.isFinite(vvix) && vvix >= 115) || vix >= 32) {
        tone = "danger";
        regime = "期权拉响恐慌倒挂警报";
        shortTag = "近月恐慌抢险";
        opinion = `我的判断：期权曲面已明显倒挂（VIX/VIX3M = ${ratio?.toFixed(3) ?? "—"} · VVIX ${Number.isFinite(vvix) ? vvix.toFixed(0) : "—"}），说明华尔街机构正在不计成本抢购近月崩盘 Put 保险！此时风浪远未见顶，严禁抄底或提前动用杠杆。`;
      } else if (rv20 !== null && rv20 >= 30 && volSpread !== null && volSpread <= -8 && !termInverted) {
        tone = "ok";
        regime = "期权押注风浪退潮（深度负 VRP）";
        shortTag = `看低未来波动 ${volSpread.toFixed(1)}pp`;
        opinion = `我的判断：这是一个极有价值的前瞻背离！后视镜里 QQQ 刚经历完 ${rv20.toFixed(1)}% 的剧烈动荡，但前视镜里期权曲面并未倒挂（VIX/VIX3M ${ratio?.toFixed(3) ?? "—"} < 1、VVIX ${Number.isFinite(vvix) ? vvix.toFixed(0) : "—"} ${vvixCalm ? "冷静" : "受控"}），且真金白银把未来 30 天 QQQ 波动定回 ${ivQqq30.toFixed(1)}%${ivQqq30 < 30 ? "（已落回 30% 解锁线下方）" : ""}——暗示最恐慌的时刻大概率已过，离 V3.2 波动率退潮解锁窗口可能比感觉的更近，但执行仍须等实测 Vol 真跌破 30% 再出手。`;
      } else if (vix < 15 && (volSpread === null || volSpread >= 2)) {
        tone = "warn";
        regime = "期权低波自满期（防黑天鹅）";
        shortTag = "隐含波动极低";
        opinion = `我的判断：VIX 压至 ${vix.toFixed(1)} 的极度平静区，市场定价几乎不防备突发风险。低波本身利好顺风持仓，但也要提防高位突发事件导致的波动率急跳。`;
      }

      options = {
        date: vs?.series?.vix?.date || "",
        vix: Number(vix.toFixed(2)),
        vix3m: Number.isFinite(vix3m) ? Number(vix3m.toFixed(2)) : null,
        ratio,
        vvix: Number.isFinite(vvix) ? Number(vvix.toFixed(1)) : null,
        rv20,
        rvWeekly: Number.isFinite(rvWeekly) ? Number(rvWeekly.toFixed(1)) : null,
        ivQqq30,
        ivQqq90,
        volSpread,
        termInverted,
        tone,
        regime,
        shortTag,
        opinion,
      };
    }

    const memoParts = [];
    if (valuation) {
      memoParts.push(`供给侧 5Y 锚 +${valuation.expected5y.toFixed(1)}%/年（QQQ 前瞻 P/E ${valuation.fwdPe.toFixed(1)}x · 5年分位 ${valuation.rank5y !== null ? valuation.rank5y.toFixed(1) + "%" : "—"}${valuation.rf10y !== null ? ` · 10Y美债 ${valuation.rf10y.toFixed(2)}%` : ""}）`);
    }
    if (options) {
      memoParts.push(`期权定态：${options.regime}（RV20 ${options.rv20 !== null ? options.rv20.toFixed(1) + "%" : "—"} → 30D等效IV ${options.ivQqq30.toFixed(1)}% · VIX/VIX3M ${options.ratio !== null ? options.ratio.toFixed(3) : "—"}）`);
    }

    return {
      ready: Boolean(valuation || options),
      valuation,
      options,
      memoLine: memoParts.length ? memoParts.join(" ｜ ") : null,
    };
  }

  function buildMarginGeometricKellyModel(snapshot, forwardLens = null, opts = {}) {
    const lens = forwardLens || buildForwardMarketLens(snapshot);
    const qqq = snapshot?.readings?.QQQ || {};
    const liveDailyVol = Number(qqq.history?.at(-1)?.volatility);
    const liveWeeklyVol = Number(qqq.weekly?.at(-1)?.volatility);
    const liveVolPct = Number.isFinite(liveDailyVol) ? Number(liveDailyVol.toFixed(1))
      : (Number.isFinite(liveWeeklyVol) ? Number(liveWeeklyVol.toFixed(1)) : 22.0);
    const optVolPct = Number.isFinite(lens?.options?.ivQqq30) ? Number(lens.options.ivQqq30.toFixed(1)) : 25.5;
    const calmVolPct = 20.0;

    const scenario = opts.scenario || "live";
    let volPct = liveVolPct;
    let scenarioLabel = `今日实测波动 (${liveVolPct.toFixed(1)}%)`;
    if (Number.isFinite(opts.volPct) && opts.volPct > 1) {
      volPct = Number(opts.volPct.toFixed(1));
      scenarioLabel = `自定义波动 (${volPct.toFixed(1)}%)`;
    } else if (scenario === "option") {
      volPct = optVolPct;
      scenarioLabel = `期权前瞻定价 (~${optVolPct.toFixed(1)}%)`;
    } else if (scenario === "calm") {
      volPct = calmVolPct;
      scenarioLabel = `顺风低波常景 (${calmVolPct.toFixed(1)}%)`;
    }

    // Drift mu: 50/50 Bayesian blend of 40y NDX arithmetic base (15.5%) & Stage-2 supply-side 5Y anchor
    const histMuBase = 15.5;
    const valAnchor5y = Number(lens?.valuation?.expected5y);
    const muPct = Number(Math.max(6, Math.min(20,
      Number.isFinite(valAnchor5y) ? (0.5 * histMuBase + 0.5 * valAnchor5y) : 15.0
    )).toFixed(1));

    const rawRate = Number(qqq.margin?.annual_rate);
    const ratePct = Number.isFinite(rawRate) && rawRate > 0
      ? Number((rawRate < 0.5 ? rawRate * 100 : rawRate).toFixed(2))
      : 2.80;

    const mu = muPct / 100;
    const r = ratePct / 100;
    const sig = Math.max(0.05, volPct / 100);
    const sig2 = sig * sig;

    const evalAt = marginPct => {
      const m = marginPct / 100;
      const L = 1 + m;
      const gross = L * mu * 100;
      const interest = m * r * 100;
      const drag = 0.5 * L * L * sig2 * 100;
      const g = gross - interest - drag;
      return {
        marginPct,
        L: Number(L.toFixed(2)),
        gross: Number(gross.toFixed(2)),
        interest: Number(interest.toFixed(2)),
        drag: Number(drag.toFixed(2)),
        g: Number(g.toFixed(2)),
      };
    };

    const fullKellyL = Math.max(0, (mu - r) / sig2);
    const fullKellyMarginPct = Number((Math.max(0, fullKellyL - 1) * 100).toFixed(1));
    const halfKellyMarginPct = Number((0.5 * Math.max(0, fullKellyL - 1) * 100).toFixed(1));
    const safeCapPct = Math.min(75, Math.round(halfKellyMarginPct));

    const baseTier = evalAt(0);
    const tierDefs = [
      {marginPct: 0, name: "0% 纯底仓", role: "防守零杠杆基线"},
      {marginPct: 35, name: "35% 半档", role: "选项 A 高位试探"},
      {marginPct: 65, name: "65% 趋势档", role: "V3.2 标准绿灯"},
      {marginPct: 75, name: "75% 修复档", role: "V3.2 深跌修复"},
    ];
    const tiers = tierDefs.map(td => {
      const e = evalAt(td.marginPct);
      const deltaVsBase = Number((e.g - baseTier.g).toFixed(2));
      const inHalfKelly = td.marginPct === 0 || td.marginPct <= halfKellyMarginPct + 0.5;
      const beatsBase = td.marginPct === 0 ? true : deltaVsBase > 0;
      return {...td, ...e, deltaVsBase, inHalfKelly, beatsBase};
    });

    // Dense curve points from 0% to 150% margin (L = 1.0x to 2.5x)
    const curve = [];
    for (let mp = 0; mp <= 150; mp += 5) {
      curve.push(evalAt(mp));
    }

    const t35 = tiers[1];
    const t65 = tiers[2];
    const t75 = tiers[3];
    let tone = "ok";
    let statusBadge = "低波复利甜蜜区 · 65/75 占优";
    let cioVerdict = `我的判断：在 ${volPct.toFixed(1)}% 的温和波动下，杠杆方差税退居次位，65%/75% 相比纯底仓每年可净增厚 +${t65.deltaVsBase.toFixed(1)} ~ +${t75.deltaVsBase.toFixed(1)} pp 复利。注意：虽理论半凯利宽至 ${halfKellyMarginPct.toFixed(0)}%，但 40 年两融回测铁证“低波突破 75% 加至 100%+ 会击穿 200% 担保线并挨黑天鹅第一棒”——严守 65%/75% 固定上限绝不贪多。`;

    if (halfKellyMarginPct < 10 || t35.deltaVsBase < 0) {
      tone = "danger";
      statusBadge = "高波方差税倒挂 · 最优融资 0%";
      cioVerdict = `我的判断：在当前 ${volPct.toFixed(1)}% 高波下，理论全凯利敞口已被压低至 ${fullKellyL.toFixed(2)}x，加 35% 半档就会比死拿纯现货倒亏 ${t35.deltaVsBase.toFixed(1)} pp/年，加 65% 光“方差税”就吞掉 −${t65.drag.toFixed(1)}%/年（净复利跌成 ${t65.g >= 0 ? "+" : ""}${t65.g.toFixed(1)}%/年）！此刻 0% 空仓融资不是保守，而是数学上复利最高的最优解。`;
    } else if (halfKellyMarginPct < 65) {
      tone = "warn";
      statusBadge = `过渡区 · 仅作高波防线（解锁仍守 65/75）`;
      cioVerdict = `我的判断：一旦波动率收敛至 ${volPct.toFixed(1)}%，65%/75% 全部重新跑赢纯底仓（净增 +${t65.deltaVsBase.toFixed(1)} ~ +${t75.deltaVsBase.toFixed(1)} pp/年）。注意：理论半凯利虽算到 ${safeCapPct}%，但 40 年实证已确认 25–30% 恰是大跌修复最肥主升段（按半凯利砍仓全线跑输）——本仪只守 ≥30% 禁开闸门，解锁后仍按 V3.2 原档执行（仅高位追涨时参考选项 A）。`;
    }

    const memoLine = `Vol ${volPct.toFixed(1)}% 下全凯利总敞口 ${fullKellyL.toFixed(2)}x · 半凯利安全融资上限 ${safeCapPct}%（0% 净复利 ${baseTier.g >= 0 ? "+" : ""}${baseTier.g.toFixed(1)}% vs 65% 净复利 ${t65.g >= 0 ? "+" : ""}${t65.g.toFixed(1)}%，方差税 −${t65.drag.toFixed(1)}%/年）`;

    return {
      scenario,
      scenarioLabel,
      liveVolPct,
      optVolPct,
      calmVolPct,
      volPct,
      muPct,
      ratePct,
      fullKellyL: Number(fullKellyL.toFixed(2)),
      fullKellyMarginPct,
      halfKellyMarginPct,
      safeCapPct,
      tiers,
      curve,
      tone,
      statusBadge,
      cioVerdict,
      memoLine,
    };
  }

  function buildCioAdvisoryBrief(snapshot, cards, isPreviewOptA = false, forwardLens = null) {
    const lens = forwardLens || buildForwardMarketLens(snapshot);
    const val = lens?.valuation;
    const opt = lens?.options;
    const v32 = cards?.[0]?.viz || {};
    const qqqm = cards?.[1]?.viz || {};
    const smh = cards?.[2]?.viz || {};
    const fwdText = val
      ? `QQQ 前瞻 P/E ${val.fwdPe.toFixed(1)}x（近 5 年 ${val.rank5y !== null ? val.rank5y.toFixed(1) + "%" : "—"} 分位，供给侧 5 年年化锚 +${val.expected5y.toFixed(1)}%/年）`
      : "";
    const optCoolHint = opt && opt.tone === "ok" && opt.ivQqq30 < 30
      ? `；同时前视镜显示期权大资金未恐慌倒挂（VIX/VIX3M ${opt.ratio?.toFixed(3)}），正在把未来 30 天 QQQ 波动定回 ~${opt.ivQqq30.toFixed(1)}%（已低于 30% 解锁线）`
      : "";

    if (isPreviewOptA || v32.optionAActive) {
      return {
        tone: "warn",
        badge: "高位追涨警戒 · 赔率收窄",
        headline: "市场处于「短期偏热、追高赔率显著收窄」的高位带",
        levelSummary: `QQQ 偏离 200 日年线达 +${v32.dev200 ?? 14.0}%，已越过选项 A（+12%）风控提示线；高位新开收缩 Ω 仅 ${v32.omega?.toFixed(2) ?? "2.41"}，不及全期平均一半。`,
        advice: "如果你已在车上，绝不因恐高乱砍大牛右尾；但如果是空仓准备新开，此时情绪最容易让人怕踏空而一把打满——建议按选项 A 主动收手只开 35% 半档试探，把主动权留在自己手里。",
      };
    }

    const volHigh = Number.isFinite(v32.vol20) && v32.vol20 >= 30;
    const cheapVal = val && val.rank5y !== null && val.rank5y <= 20;
    const smhRbp = typeof window !== "undefined" ? window.wealthGuideAnalogs?.assets?.SMH?.mahalanobis_rbp : null;
    const smhNovelHint = smhRbp?.reliability?.turbulence_pct >= 90 && smhRbp?.horizons?.d120?.crash_prob
      ? `，马氏核亦提示 SMH 处历史 ${smhRbp.reliability.turbulence_pct.toFixed(0)}% 高动荡盲区（未来 120 日 ≤${smhRbp.crash_thr}% 概率 ${smhRbp.horizons.d120.crash_prob.toFixed(1)}%）`
      : "";
    if (volHigh && (cheapVal || (qqqm.oddsScore !== null && qqqm.oddsScore >= 65))) {
      return {
        tone: "warn",
        badge: "高波洗盘错配期 · 前视镜已显曙光",
        headline: "前视镜估值与期权已亮出长线安全垫，但眼下风浪仍未落定",
        levelSummary: `${fwdText ? fwdText + "、" : ""}V3.3 赔率分 ${qqqm.oddsScore ?? "—"} 均指向便宜区${optCoolHint}；不过眼下刚发生的 QQQ 实测波动仍高达 ${opt?.rv20 ?? v32.vol20?.toFixed(1) ?? "—"}%（SMH ${smh.vol20?.toFixed(0) ?? "—"}%${smhNovelHint}），高利率（${val?.rf10y ? val.rf10y.toFixed(2) + "%" : "高美债"}）仍在压制节奏。`,
        advice: "这是最考验定力的“黎明前大风浪”。此刻最容易犯两个错——看估值便宜+期权看退潮就抢跑上两融/抄底 SMH（易被二次急杀打脸），或被剧烈波动吓到割肉底仓。建议坚持「现货敢拿、闲钱按月慢接、两融死守 0%」，耐心等实测波动真正跌回 30% 以下再亮剑。",
      };
    }

    if (v32.tone === "ok" && qqqm.tone === "ok") {
      return {
        tone: "ok",
        badge: "顺风低波扩张期 · 胜率赔率共振",
        headline: "趋势与低波动形成罕见共振，属于策略最舒服的顺风吃肉期",
        levelSummary: `${fwdText ? fwdText + "；" : ""}QQQ 波动温和（Vol ${v32.vol20?.toFixed(1) ?? "<30"}%），V3.2 两融与 V3.3 绿灯顺风同向发力，历史 Ω 与胜率均站在有利一侧。`,
        advice: "顺风盘最容易犯的错不是买错，而是“赚了一点就手痒想落袋为安”。只要主开关与宏观双灯未翻脸，请把仓位稳稳拿住，让大趋势的右尾替你完成年度超额。",
      };
    }

    return {
      tone: "accent",
      badge: "震荡分化观察期 · 纪律优先",
      headline: "三账户所处周期水位分化，宜各守纪律、忌情绪串台",
      levelSummary: `${fwdText ? fwdText + "；" : ""}V3.2（${cards?.[0]?.regime || "—"}）、V3.3（${cards?.[1]?.regime || "—"}）与 SMH（${cards?.[2]?.regime || "—"}）分别运行在各自独立轨道上。`,
      advice: "不要用同一个情绪同时管三个账户——两融严守波动与趋势开关，现货建仓靠时间纪律摊薄风险，20% 税账户坚持低换手。鼠标悬停下方任意圆点、色区或问号，可随时细看每一项依据。",
    };
  }

  function summarizeAnalogExpectancy() {
    if (typeof window === "undefined") return null;
    const fn = window.computeAnalogExpectancy;
    const root = window.wealthGuideAnalogs;
    const ndxAsset = root?.assets?.NDX || root;
    const win120 = ndxAsset?.windows?.["120"];
    if (typeof fn !== "function" || !win120?.analogs?.length) return null;
    const ndxRbp = ndxAsset?.mahalanobis_rbp || root?.mahalanobis_rbp || null;
    const ev = fn(win120.analogs, {mahalanobisRbp: ndxRbp});
    const p = ev?.buckets?.d120;
    if (!p) return null;
    if (p.engineMode === "mahalanobis" && ev.reliability) {
      const omStr = Number.isFinite(p.shrunkOmega) ? `核 Ω ${p.shrunkOmega.toFixed(2)}` : "Ω —";
      const smhRbp = root?.assets?.SMH?.mahalanobis_rbp;
      const smhWarn = smhRbp?.reliability && smhRbp.reliability.turbulence_pct >= 85 && smhRbp.horizons?.d120
        ? ` ｜ SMH ⚠ 动荡 ${smhRbp.reliability.turbulence_pct.toFixed(0)}% 分位盲区（≤${smhRbp.crash_thr}% 概率 ${smhRbp.horizons.d120.crash_prob.toFixed(1)}%）`
        : "";
      return `NDX 120日马氏连续核 EV ${pct(p.shrunkEv, true)} · ${omStr} · 胜率 ${p.shrunkWr}% · 预期最大回撤 ${pct(p.expectedMaxDd, true)}（≤${p.crashThr}% 概率 ${p.crashProb?.toFixed(1)}% · 动荡 ${ev.reliability.turbulence_pct.toFixed(0)}% 分位）${smhWarn}`;
    }
    const omStr = Number.isFinite(p.shrunkOmega) ? `收缩 Ω ${p.shrunkOmega.toFixed(2)}` : "Ω —";
    return `120日主窗贝叶斯收缩 EV ${pct(p.shrunkEv, true)} · ${omStr} · 收缩胜率 ${p.shrunkWr}%（Top ${p.n} 原始 ${pct(p.weightedEv, true)} · 最差2例 ${pct(p.worst2Avg, true)}）`;
  }

  function buildIcMemoData(snapshot) {
    const qqq = snapshot?.readings?.QQQ || {};
    const margin = qqq.margin || {};
    const latestHist = qqq.history?.at(-1) || {};
    const replay = margin.extended_replay || margin.full_replay || margin.replay || {};
    const sumAll = replay.summary || {};
    const allAlways55 = sumAll.always55 || replay.comparisons?.always55?.summary || null;
    const h1y = margin.horizons?.["1y"] || {};
    const {ttm: valTtm, fwd: valFwd} = pickMarketValuation(snapshot, "QQQ");
    const volStress = snapshot?.vol_stress || {};
    const etfPrem = summarizeDomesticPremiums(snapshot);

    const instrument = typeof document !== "undefined"
      ? (document.getElementById("round-instrument")?.selectedOptions?.[0]?.textContent?.trim() || "QQQ · 美股")
      : "QQQ · 美股";

    let latestDd = null;
    if (replay.series?.length) {
      let peak = -Infinity, peakDate = replay.series[0][0], trough = Infinity, troughDate = peakDate;
      for (const [d, sNav] of replay.series) {
        if (!Number.isFinite(sNav) || sNav <= 0) continue;
        if (sNav >= peak) { peak = sNav; peakDate = d; trough = sNav; troughDate = d; }
        else if (sNav < trough) { trough = sNav; troughDate = d; }
      }
      if (peak > 0 && trough < peak) {
        latestDd = {
          peakDate,
          troughDate,
          depth: Number(((trough / peak - 1) * 100).toFixed(2)),
          ongoing: troughDate === replay.series.at(-1)[0],
        };
      }
    }

    const snapVix = Number.isFinite(volStress?.series?.vix?.value) ? fmt.format(volStress.series.vix.value) : "—";
    const snapRatio = Number.isFinite(volStress?.ratio) ? fmt.format(volStress.ratio) : "—";
    const snapVvix = Number.isFinite(volStress?.series?.vvix?.value) ? fmt.format(volStress.series.vvix.value) : "—";
    const domVix = domText("v2-vs-vix", "—");
    const domRatio = domText("v2-vs-ratio", "—");
    const domVvix = domText("v2-vs-vvix", "—");

    return {
      generatedAt: new Date().toLocaleString("zh-CN", {hour12: false}),
      asOf: latestHist.date || margin.as_of || "—",
      instrument,
      actionValue: domText("round-action-value", latestHist.state === "关" ? "仅持底仓（0% 融资）" : (latestHist.state || "—")),
      actionReason: domText("round-action-reason", ""),
      marketStatus: domText("round-market", latestHist.state || "—"),
      positionValue: domText("round-position-value", "待确认"),
      windowSummary: domText("round-window-summary", "—"),
      macroState: domText("round-macro-state", "—"),
      baa10y: domText("round-baa10y-value", "—") + "（20日 " + domText("round-baa10y-change", "—") + " · " + domText("round-baa10y-state", "—") + "）",
      nfci: domText("round-nfci-value", "—") + "（8周 " + domText("round-nfci-change", "—") + " · " + domText("round-nfci-state", "—") + "）",
      vol20: Number.isFinite(latestHist.volatility) ? pct(latestHist.volatility) : domText("round-vol", "—"),
      trendDev: Number.isFinite(latestHist.deviation) ? pct(latestHist.deviation, true) : domText("round-trend", "—"),
      repairStatus: domText("round-repair", latestHist.repair ? "已触发" : "未触发"),
      vix: domVix !== "—" ? domVix : snapVix,
      vixRatio: domRatio !== "—" ? domRatio : snapRatio,
      vvix: domVvix !== "—" ? domVvix : snapVvix,
      valTtm: valTtm ? (fmt.format(valTtm.pe) + "x（5年分位 " + (Number.isFinite(valTtm.rank5y) ? fmt.format(valTtm.rank5y) + "%" : "—") + "）") : "—",
      valFwd: valFwd ? (fmt.format(valFwd.pe) + "x（5年分位 " + (Number.isFinite(valFwd.rank5y) ? fmt.format(valFwd.rank5y) + "%" : "—") + "）") : "—",
      qqqDrawdown: Number.isFinite(latestHist.drawdown) ? pct(latestHist.drawdown) : "—",
      etfPrem,
      semiLine: snapshot?.semiconductor?.signal && snapshot?.semiconductor?.metrics
        ? `${snapshot.semiconductor.signal.badge}（SMH $${fmt.format(snapshot.semiconductor.metrics.close)} · 回撤 ${pct(snapshot.semiconductor.metrics.dd_ath)} · 波动 ${fmt.format(snapshot.semiconductor.metrics.vol20)}% · 剪刀差 ${snapshot.semiconductor.metrics.scissors_pp >= 0 ? "+" : ""}${fmt.format(snapshot.semiconductor.metrics.scissors_pp)}pp）`
        : null,
      qqqmLine: summarizeQqqmSystem(snapshot),
      evCards: buildDynamicEvCards(snapshot),
      forwardLensLine: buildForwardMarketLens(snapshot).memoLine,
      kellyMemoLine: buildMarginGeometricKellyModel(snapshot).memoLine,
      analogEvLine: summarizeAnalogExpectancy(),
      perfRows: [
        {
          name: "V3.2 双灯",
          allCagr: pct(sumAll.v2?.cagr),
          allMdd: pct(sumAll.v2?.max_drawdown),
          allCol: pct(sumAll.v2?.min_collateral),
          y1Ret: pct(h1y.v2?.cagr ?? h1y.v2?.total_return, true),
          y1Mdd: pct(h1y.v2?.max_drawdown),
        },
        {
          name: "纯底仓 0% (QQQ)",
          allCagr: pct(sumAll.base?.cagr),
          allMdd: pct(sumAll.base?.max_drawdown),
          allCol: "无负债",
          y1Ret: pct(h1y.base?.cagr ?? h1y.base?.total_return, true),
          y1Mdd: pct(h1y.base?.max_drawdown),
        },
        {
          name: "一直融资 65%",
          allCagr: allAlways55?.stopped ? "强平终止" : pct(allAlways55?.cagr),
          allMdd: allAlways55?.stopped ? "强平出局" : pct(allAlways55?.max_drawdown),
          allCol: pct(allAlways55?.min_collateral),
          y1Ret: h1y.always55?.stopped ? "强平终止" : pct(h1y.always55?.cagr ?? h1y.always55?.total_return, true),
          y1Mdd: pct(h1y.always55?.max_drawdown),
        },
      ],
      latestDd,
    };
  }

  function formatIcMemoMarkdown(m) {
    const lines = [
      `# 纳指周检分档融资 V3.2 · 周度投委会一页纸（Weekly IC Memo）`,
      `> 基准收盘日：${m.asOf} ｜ 周检标的：${m.instrument} ｜ 生成时间：${m.generatedAt}`,
      ``,
      `## 01 · 本周执行结论与纪律`,
      `- **本周目标**：${m.actionValue}（市场状态：${m.marketStatus}）`,
      `- **执行窗口**：${m.windowSummary} ｜ **本机记录状态**：${m.positionValue}`,
      m.actionReason ? `- **判定依据**：${m.actionReason}` : null,
      ``,
      ...(Array.isArray(m.evCards) && m.evCards.length ? [
        `## 01B · 本周动态期望与大白话实操坐标（胜率 × 赔率）`,
        `| 账户 / 模块 | 当前所处象限 | 历史条件动态期望 | 本周大白话动作 |`,
        `| :--- | :--- | :--- | :--- |`,
        ...m.evCards.map(c => `| ${c.account} | ${c.regime} | ${c.stats} | ${c.action} |`),
        m.forwardLensLine ? `- **市场前瞻定价（前视镜）**：${m.forwardLensLine}` : null,
        m.kellyMemoLine ? `- **两融几何复利与凯利体检**：${m.kellyMemoLine}` : null,
        m.analogEvLine ? `- **历史韵律拟合加权 EV**：${m.analogEvLine}` : null,
        ``,
      ] : []),
      `## 02 · 宏观双灯、波动率与期权恐慌体检`,
      `- **双灯总状态**：${m.macroState}`,
      `- **信用利差 BAA10Y**：${m.baa10y}`,
      `- **金融条件 NFCI**：${m.nfci}`,
      `- **QQQ 技术门槛**：20日波动率 ${m.vol20}（门槛 <30%）｜ 距200日线 ${m.trendDev} ｜ 20日线修复：${m.repairStatus}`,
      `- **期权恐慌观察（不改开关）**：VIX ${m.vix} ｜ VIX/VIX3M ${m.vixRatio} ｜ VVIX ${m.vvix}`,
      ``,
      `## 03 · 估值分位、实盘溢价与当前位置`,
      `- **QQQ TTM 市盈率**：${m.valTtm}`,
      `- **QQQ 前瞻 12M 市盈率**：${m.valFwd}`,
      `- **QQQ 标的距前高裸跌**：${m.qqqDrawdown}`,
      m.semiLine ? `- **半导体信号灯（SMH 卫星仓）**：${m.semiLine}` : null,
      m.qqqmLine ? `- **现货建仓系统（QQQM / 人民币 ETF V3.3）**：${m.qqqmLine}` : null,
      m.etfPrem ? `- **场内纳指 ETF 溢价摩擦**：${m.etfPrem.summary}${m.etfPrem.highAlert ? "（高溢价警戒：历史 ≥12% 后 1Y 压缩率 100%，严守溢价护栏）" : ""}` : null,
      ``,
      `## 04 · V3.2 绩效对照与当前回撤观察`,
      `| 策略 | 全样本费后年化 | 全样本最大回撤 | 最低模拟担保 | 近1年收益 | 近1年最大回撤 |`,
      `| :--- | :---: | :---: | :---: | :---: | :---: |`,
      ...m.perfRows.map(r => `| ${r.name} | ${r.allCagr} | ${r.allMdd} | ${r.allCol} | ${r.y1Ret} | ${r.y1Mdd} |`),
      m.latestDd ? `\n- **当前/最近回撤波段**：自 ${m.latestDd.peakDate} 见顶至 ${m.latestDd.troughDate}，V3.2 账户回撤 **${pct(m.latestDd.depth)}**（同期 QQQ 标的回撤 ${m.qqqDrawdown}）${m.latestDd.ongoing ? "，尚未创新高修复" : ""}。` : null,
    ];
    return lines.filter(l => l !== null).join("\n");
  }

  // ---------- Decision Journal & Ex-Post Brier Calibration Engine ----------
  const JOURNAL_STORAGE_KEY = "wg_v2_decision_journal_v1";

  function extractPriceSeriesMap(snapshot) {
    const out = {QQQ: [], SMH: []};
    const qHist = snapshot?.readings?.QQQ?.history;
    if (Array.isArray(qHist)) {
      for (const r of qHist) {
        if (r && typeof r.date === "string" && Number.isFinite(Number(r.price)) && Number(r.price) > 0) {
          out.QQQ.push({date: r.date, close: Number(r.price)});
        }
      }
      out.QQQ.sort((a, b) => a.date.localeCompare(b.date));
    }
    const sHist = snapshot?.semiconductor?.history_daily;
    if (Array.isArray(sHist)) {
      for (const r of sHist) {
        if (Array.isArray(r) && typeof r[0] === "string" && Number.isFinite(Number(r[1])) && Number(r[1]) > 0) {
          out.SMH.push({date: r[0], close: Number(r[1])});
        } else if (r && typeof r.date === "string" && Number.isFinite(Number(r.close)) && Number(r.close) > 0) {
          out.SMH.push({date: r.date, close: Number(r.close)});
        }
      }
      out.SMH.sort((a, b) => a.date.localeCompare(b.date));
    }
    return out;
  }

  function buildDecisionSnapshot(snapshot, analogsRoot, assetKey = "QQQ") {
    const key = assetKey === "SMH" ? "SMH" : "QQQ";
    const seriesMap = extractPriceSeriesMap(snapshot);
    const series = seriesMap[key] || [];
    const latestBar = series.at(-1) || null;
    const lens = buildForwardMarketLens(snapshot, analogsRoot);
    const cards = buildDynamicEvCards(snapshot);
    const root = analogsRoot || (typeof window !== "undefined" ? window.wealthGuideAnalogs : null);
    const rbp = key === "SMH"
      ? (root?.assets?.SMH?.mahalanobis_rbp || null)
      : (root?.assets?.NDX?.mahalanobis_rbp || root?.mahalanobis_rbp || null);
    const rbp120 = rbp?.horizons?.d120 || null;
    const rel = rbp?.reliability || null;

    if (key === "SMH") {
      const semi = snapshot?.semiconductor || {};
      const sig = semi.signal || {};
      const m = semi.metrics || {};
      return {
        asset: "SMH",
        accountLabel: "账户 B · 20% 扁平税半导体",
        date: latestBar?.date || semi.as_of || new Date().toISOString().slice(0, 10),
        price: latestBar ? Number(latestBar.close.toFixed(2)) : (Number.isFinite(Number(m.price)) ? Number(Number(m.price).toFixed(2)) : null),
        systemSignal: `${sig.badge || cards[2]?.regime || "观望"} · ${cards[2]?.action || "不割肉"}`,
        vol20: Number.isFinite(Number(m.vol20)) ? Number(Number(m.vol20).toFixed(1)) : null,
        fwd5yAnchor: lens?.valuation?.expected5y ?? null,
        optIv30: lens?.options?.ivQqq30 ?? null,
        mahalEv120: rbp120 ? rbp120.ev : null,
        mahalWr120: rbp120 ? rbp120.win_rate : 64.6,
        mahalTurbPct: rel ? rel.turbulence_pct : null,
        mahalCrashProb: rbp120 ? rbp120.crash_prob : null,
        baseWr: rbp120 ? rbp120.base_wr : 64.6,
      };
    }

    const qqq = snapshot?.readings?.QQQ || {};
    const latestW = qqq.weekly?.at(-1) || {};
    const qqqmOdds = Number(snapshot?.qqqm_system?.towers?.odds_score);
    return {
      asset: "QQQ",
      accountLabel: "账户 A · V3.2 两融 & V3.3 建仓",
      date: latestBar?.date || latestW.date || new Date().toISOString().slice(0, 10),
      price: latestBar ? Number(latestBar.close.toFixed(2)) : (Number.isFinite(Number(latestW.price)) ? Number(Number(latestW.price).toFixed(2)) : null),
      systemSignal: `V3.2 ${cards[0]?.action || "按周检执行"}${Number.isFinite(qqqmOdds) ? ` · V3.3 赔率 ${qqqmOdds.toFixed(0)}` : ""}`,
      vol20: Number.isFinite(Number(qqq.history?.at(-1)?.volatility)) ? Number(Number(qqq.history.at(-1).volatility).toFixed(1)) : null,
      fwd5yAnchor: lens?.valuation?.expected5y ?? null,
      optIv30: lens?.options?.ivQqq30 ?? null,
      mahalEv120: rbp120 ? rbp120.ev : null,
      mahalWr120: rbp120 ? rbp120.win_rate : 74.9,
      mahalTurbPct: rel ? rel.turbulence_pct : null,
      mahalCrashProb: rbp120 ? rbp120.crash_prob : null,
      baseWr: rbp120 ? rbp120.base_wr : 74.9,
    };
  }

  function buildDemoJournalEntries(priceSeriesMap) {
    const q = priceSeriesMap?.QQQ || [];
    const s = priceSeriesMap?.SMH || [];
    const pickAt = (arr, targetDate) => {
      if (!arr.length) return null;
      const found = arr.find(x => x.date >= targetDate) || arr[Math.max(0, Math.floor(arr.length * 0.5))];
      return found;
    };
    const templates = [
      {asset: "QQQ", target: "2024-08-09", adherence: "follow", userProb: 70, mahalProb: 75, mahalEv: 8.4, systemSignal: "V3.2 波动率突破 30% 关闭融资 · V3.3 逢跌分批", note: "日元套息平仓大跌时忍住没急着开两融，只用闲钱按计划接了一笔现货。"},
      {asset: "QQQ", target: "2025-02-28", adherence: "override", userProb: 85, mahalProb: 68, mahalEv: 5.2, systemSignal: "V3.2 偏离高位转弱 · 建议收紧防御", note: "主观太乐观觉得 AI 回调就是送钱，提前手动抢跑加仓，结果撞上 3–4 月关税急杀。"},
      {asset: "QQQ", target: "2025-04-25", adherence: "follow", userProb: 55, mahalProb: 74, mahalEv: 9.6, systemSignal: "V3.2 等波动 <30% 再解锁 · 现货底仓不割肉", note: "盘面极度恐慌，但看了前视镜与几何方差税死守底仓没割肉，等右侧解锁才动手。"},
      {asset: "SMH", target: "2026-01-16", adherence: "follow", userProb: 65, mahalProb: 66, mahalEv: 9.1, systemSignal: "SMH 舒适趋势持有 · 20% 税账户不频繁换手", note: "芯片走稳顺风，严格忍住不因小幅震荡做波段，避免触发 20% 资本利得税。"},
      {asset: "SMH", target: "2026-06-26", adherence: "override", userProb: 85, mahalProb: 58, mahalEv: 4.3, systemSignal: "SMH 极热红灯警戒 · 禁止追高加仓", note: "看着上半年大涨 80% 怕踏空，违背红灯纪律高位加了芯片，很快遭遇 7 月回撤。"},
      {asset: "QQQ", target: "2026-09-18", adherence: "tweak", userProb: 60, mahalProb: 72, mahalEv: 7.9, systemSignal: "V3.2 顺风持有 · 高位新开参考选项 A 半档", note: "油价二次冲高心里发毛，把计划新开档位从全档温和降为半档试探。"},
    ];
    const demos = [];
    templates.forEach((tpl, idx) => {
      const bar = pickAt(tpl.asset === "SMH" ? s : q, tpl.target);
      if (!bar) return;
      demos.push({
        id: `demo_${idx + 1}`,
        isDemo: true,
        date: bar.date,
        asset: tpl.asset,
        entryPrice: Number(bar.close.toFixed(2)),
        systemSignal: tpl.systemSignal,
        adherence: tpl.adherence,
        userProb: tpl.userProb,
        mahalProb: tpl.mahalProb,
        mahalEv: tpl.mahalEv,
        note: tpl.note,
      });
    });
    return demos;
  }

  function evaluateJournalEntries(entries, priceSeriesMap) {
    const list = Array.isArray(entries) ? entries : [];
    const evaluated = list.map(entry => {
      const asset = entry.asset === "SMH" ? "SMH" : "QQQ";
      const series = priceSeriesMap?.[asset] || [];
      let idx0 = series.findIndex(r => r.date >= entry.date);
      if (idx0 < 0 && series.length) idx0 = series.length - 1;
      const p0 = Number.isFinite(Number(entry.entryPrice)) && Number(entry.entryPrice) > 0
        ? Number(entry.entryPrice)
        : (idx0 >= 0 ? series[idx0].close : null);
      const latestBar = series.length ? series[series.length - 1] : null;
      const daysElapsed = (idx0 >= 0 && series.length) ? (series.length - 1 - idx0) : 0;

      const calcAt = h => {
        if (idx0 < 0 || !p0) return {ret: null, pendingDays: h, date: null};
        const tIdx = idx0 + h;
        if (tIdx < series.length) {
          const ret = ((series[tIdx].close / p0) - 1) * 100;
          return {ret: Number(ret.toFixed(2)), pendingDays: 0, date: series[tIdx].date};
        }
        return {ret: null, pendingDays: Math.max(1, h - daysElapsed), date: null};
      };

      const h20 = calcAt(20);
      const h60 = calcAt(60);
      const h120 = calcAt(120);
      const retLatest = (latestBar && p0 && daysElapsed > 0)
        ? Number((((latestBar.close / p0) - 1) * 100).toFixed(2))
        : (latestBar && p0 ? 0.0 : null);

      // Primary scoring horizon: prefer 120d -> 60d -> 20d (strictly realized)
      let scoreHorizon = null;
      let scoreRet = null;
      if (h60.ret !== null) { scoreHorizon = 60; scoreRet = h60.ret; }
      else if (h20.ret !== null) { scoreHorizon = 20; scoreRet = h20.ret; }

      const outcomeBin = scoreRet !== null ? (scoreRet > 0 ? 1 : 0) : null;
      const uProb = Math.max(1, Math.min(99, Number(entry.userProb) || 50)) / 100;
      const mProb = Number.isFinite(Number(entry.mahalProb))
        ? Math.max(1, Math.min(99, Number(entry.mahalProb))) / 100
        : (asset === "SMH" ? 0.646 : 0.749);
      const bProb = asset === "SMH" ? 0.646 : 0.749;

      const userBrier = outcomeBin !== null ? Number(((uProb - outcomeBin) ** 2).toFixed(4)) : null;
      const mahalBrier = outcomeBin !== null ? Number(((mProb - outcomeBin) ** 2).toFixed(4)) : null;
      const baseBrier = outcomeBin !== null ? Number(((bProb - outcomeBin) ** 2).toFixed(4)) : null;

      return {
        ...entry,
        asset,
        entryPrice: p0,
        daysElapsed,
        retLatest,
        ret20: h20.ret, pending20: h20.pendingDays,
        ret60: h60.ret, pending60: h60.pendingDays,
        ret120: h120.ret, pending120: h120.pendingDays,
        scoreHorizon,
        scoreRet,
        outcomeBin,
        userBrier,
        mahalBrier,
        baseBrier,
      };
    });

    const total = evaluated.length;
    const followAll = evaluated.filter(e => e.adherence === "follow");
    const tweakAll = evaluated.filter(e => e.adherence === "tweak");
    const overrideAll = evaluated.filter(e => e.adherence === "override");
    const followRatePct = total ? Number(((followAll.length / total) * 100).toFixed(1)) : null;

    const scored = evaluated.filter(e => e.scoreRet !== null);
    const meanOf = arr => (arr.length ? Number((arr.reduce((s, x) => s + x, 0) / arr.length).toFixed(2)) : null);
    const mean4 = arr => (arr.length ? Number((arr.reduce((s, x) => s + x, 0) / arr.length).toFixed(4)) : null);

    const followScored = scored.filter(e => e.adherence === "follow");
    const tweakScored = scored.filter(e => e.adherence === "tweak");
    const overrideScored = scored.filter(e => e.adherence === "override");

    const followAvgRet = meanOf(followScored.map(e => e.scoreRet));
    const tweakAvgRet = meanOf(tweakScored.map(e => e.scoreRet));
    const overrideAvgRet = meanOf(overrideScored.map(e => e.scoreRet));
    const followWinPct = followScored.length ? Number((100 * followScored.filter(e => e.scoreRet > 0).length / followScored.length).toFixed(1)) : null;
    const overrideWinPct = overrideScored.length ? Number((100 * overrideScored.filter(e => e.scoreRet > 0).length / overrideScored.length).toFixed(1)) : null;
    const overrideAlpha = (followAvgRet !== null && overrideAvgRet !== null)
      ? Number((overrideAvgRet - followAvgRet).toFixed(2))
      : null;

    const userBrier = mean4(scored.map(e => e.userBrier));
    const mahalBrier = mean4(scored.map(e => e.mahalBrier));
    const baseBrier = mean4(scored.map(e => e.baseBrier));
    const userHitPct = scored.length
      ? Number((100 * scored.filter(e => ((e.userProb >= 50) ? 1 : 0) === e.outcomeBin).length / scored.length).toFixed(1))
      : null;
    const mahalHitPct = scored.length
      ? Number((100 * scored.filter(e => ((e.mahalProb >= 50) ? 1 : 0) === e.outcomeBin).length / scored.length).toFixed(1))
      : null;

    let winner = "pending";
    if (userBrier !== null && mahalBrier !== null) {
      winner = userBrier + 0.005 < mahalBrier ? "user" : (mahalBrier + 0.005 < userBrier ? "mahal" : "tie");
    }

    let cioReview = "还没有实盘记录。花 5 秒记下本周决策与心态，满 20 / 60 / 120 个交易日后系统会自动拉取真实行情给你算账——也可以先点右上角「预览示范账本」体验完整打分效果。";
    let reviewTone = "neutral";
    if (total > 0 && scored.length === 0) {
      reviewTone = "accent";
      cioReview = `已记录 ${total} 条实盘决策（纪律遵守率 ${followRatePct}%），目前均处于跟踪窗口内。耐心等待满 20 / 60 个交易日，系统会自动回填真实涨跌幅与 Brier Score，绝不靠事后记忆拍脑袋！`;
    } else if (scored.length > 0) {
      const parts = [];
      if (overrideAlpha !== null) {
        if (overrideAlpha < -1.5) {
          reviewTone = "danger";
          parts.push(`纪律警报：已兑现记录中，你「严格遵照系统」平均赚 ${followAvgRet >= 0 ? "+" : ""}${followAvgRet}%，而「手动偏离纪律」平均为 ${overrideAvgRet >= 0 ? "+" : ""}${overrideAvgRet}%（手痒偏离平均倒亏 ${overrideAlpha} pp！）——这就是守纪律最值钱的铁证。`);
        } else if (overrideAlpha > 1.5) {
          reviewTone = "ok";
          parts.push(`纪律体检：已兑现记录中，手动偏离暂领先遵照系统 ${overrideAlpha >= 0 ? "+" : ""}${overrideAlpha} pp（样本数 ${overrideScored.length} 笔，需继续扩大样本验证是否来自运气）。`);
        } else {
          reviewTone = "ok";
          parts.push(`纪律体检：遵照系统（均回报 ${followAvgRet >= 0 ? "+" : ""}${followAvgRet}%）与偏离记录表现接近，保持高纪律率（${followRatePct}%）能省心防大错。`);
        }
      } else {
        reviewTone = followRatePct >= 80 ? "ok" : "warn";
        parts.push(`纪律执行优秀：已兑现 ${scored.length} 笔决策，纪律遵守率 ${followRatePct}%${followAvgRet !== null ? `，遵照系统均回报 ${followAvgRet >= 0 ? "+" : ""}${followAvgRet}%` : ""}。`);
      }
      if (userBrier !== null && mahalBrier !== null) {
        if (userBrier > mahalBrier + 0.02) {
          parts.push(`概率校准：个人主观 Brier Score 为 ${userBrier.toFixed(3)}，明显逊于马氏连续核（${mahalBrier.toFixed(3)}）——提示主观判断容易过度自信或受情绪放大，建议给系统模型更高信任权重。`);
        } else if (userBrier + 0.01 < mahalBrier) {
          parts.push(`概率校准：个人主观 Brier Score（${userBrier.toFixed(3)}）目前跑赢马氏连续核（${mahalBrier.toFixed(3)}），概率直觉校准非常扎实！`);
        } else {
          parts.push(`概率校准：个人主观 Brier Score（${userBrier.toFixed(3)}）与马氏连续核（${mahalBrier.toFixed(3)}）旗鼓相当，保持谦逊校准。`);
        }
      }
      cioReview = parts.join(" ");
    }

    return {
      entries: evaluated,
      scoredCount: scored.length,
      pendingCount: total - scored.length,
      discipline: {
        total,
        followCount: followAll.length,
        tweakCount: tweakAll.length,
        overrideCount: overrideAll.length,
        followRatePct,
        followAvgRet,
        tweakAvgRet,
        overrideAvgRet,
        followWinPct,
        overrideWinPct,
        overrideAlpha,
      },
      calibration: {
        scoredN: scored.length,
        userBrier,
        mahalBrier,
        baseBrier,
        userHitPct,
        mahalHitPct,
        winner,
      },
      cioReview,
      reviewTone,
    };
  }

  function formatJournalMarkdown(evalRes, isDemo = false) {
    const d = evalRes.discipline;
    const c = evalRes.calibration;
    const adhLbl = a => (a === "follow" ? "遵照系统" : a === "tweak" ? "轻度微调" : "手动偏离");
    const fRet = (v, pend) => (v !== null ? `${v >= 0 ? "+" : ""}${v.toFixed(1)}%` : `待兑现(差${pend}日)`);
    const lines = [
      `# 实盘周度决策日志与事后自动打分复盘本${isDemo ? "（真实行情示范账本）" : ""}`,
      ``,
      `- **记录总数**：${d.total} 笔（已兑现评分 ${evalRes.scoredCount} 笔 / 跟踪中 ${evalRes.pendingCount} 笔）`,
      `- **纪律遵守率**：${d.followRatePct !== null ? d.followRatePct + "%" : "—"}（遵照 ${d.followCount} / 微调 ${d.tweakCount} / 偏离 ${d.overrideCount}）`,
      `- **纪律盈亏账本**：遵照系统均回报 ${d.followAvgRet !== null ? (d.followAvgRet >= 0 ? "+" : "") + d.followAvgRet + "%" : "—"} vs 手动偏离 ${d.overrideAvgRet !== null ? (d.overrideAvgRet >= 0 ? "+" : "") + d.overrideAvgRet + "%" : "—"}${d.overrideAlpha !== null ? `（偏离差 ${d.overrideAlpha >= 0 ? "+" : ""}${d.overrideAlpha} pp）` : ""}`,
      `- **Brier Score 校准（越低越准）**：我的主观 ${c.userBrier !== null ? c.userBrier.toFixed(3) : "—"} vs 马氏连续核 ${c.mahalBrier !== null ? c.mahalBrier.toFixed(3) : "—"} vs 基准率 ${c.baseBrier !== null ? c.baseBrier.toFixed(3) : "—"}`,
      `- **首席参谋复盘**：${evalRes.cioReview}`,
      ``,
      `| 日期 | 标的 | 收盘价 | 纪律 | 主观/马氏把握 | +20日 | +60日 | +120日 | 心态与备注 |`,
      `| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |`,
      ...evalRes.entries.map(e => `| ${e.date} | ${e.asset} | ${e.entryPrice ?? "—"} | ${adhLbl(e.adherence)} | ${e.userProb}% / ${Math.round(e.mahalProb || 0)}% | ${fRet(e.ret20, e.pending20)} | ${fRet(e.ret60, e.pending60)} | ${fRet(e.ret120, e.pending120)} | ${String(e.note || "").replace(/\|/g, "/")} |`),
    ];
    return lines.join("\n");
  }

  if (typeof module === "object" && module.exports) {
    module.exports = {
      buildIcMemoData, formatIcMemoMarkdown, buildDynamicEvCards, applyBayesianShrinkage,
      buildCioAdvisoryBrief, buildForwardMarketLens, buildMarginGeometricKellyModel,
      extractPriceSeriesMap, buildDecisionSnapshot, buildDemoJournalEntries, evaluateJournalEntries, formatJournalMarkdown,
    };
  }
  if (typeof document === "undefined") return;

  function openIcMemo() {
    const data = buildIcMemoData(window.qqqmV3Helpers?.snapshotForSummary(window.wealthGuideV2) || {});
    const backdrop = document.createElement("div");
    backdrop.className = "v2-memo-backdrop";
    backdrop.setAttribute("role", "dialog");
    backdrop.setAttribute("aria-modal", "true");
    backdrop.setAttribute("aria-label", "周度投委会一页纸");

    const shell = document.createElement("div");
    shell.className = "v2-memo-shell";

    const toolbar = document.createElement("div");
    toolbar.className = "v2-memo-toolbar";
    const tTitle = document.createElement("h3");
    tTitle.className = "v2-memo-toolbar-title";
    tTitle.textContent = "周度投委会一页纸（Weekly IC Memo · A4 打印就绪）";
    const actions = document.createElement("div");
    actions.className = "v2-memo-toolbar-actions";

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "v2-memo-btn";
    copyBtn.textContent = "复制 Markdown";
    copyBtn.addEventListener("click", () => {
      navigator.clipboard?.writeText(formatIcMemoMarkdown(data)).then(() => {
        copyBtn.textContent = "已复制 ✓";
        setTimeout(() => { copyBtn.textContent = "复制 Markdown"; }, 1600);
      }).catch(() => {});
    });

    const printBtn = document.createElement("button");
    printBtn.type = "button";
    printBtn.className = "v2-memo-btn is-primary";
    printBtn.textContent = "打印 / 存为 PDF";
    printBtn.addEventListener("click", () => {
      document.body.classList.add("v2-printing-memo");
      window.print();
      setTimeout(() => document.body.classList.remove("v2-printing-memo"), 400);
    });

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "v2-memo-btn";
    closeBtn.textContent = "关闭 (Esc)";

    actions.append(copyBtn, printBtn, closeBtn);
    toolbar.append(tTitle, actions);

    const paper = document.createElement("article");
    paper.className = "v2-memo-paper";
    paper.innerHTML = `
      <header class="v2-memo-head">
        <div>
          <h1>纳指周检分档融资 V3.2 · 周度投委会一页纸</h1>
          <div style="font-size:12px;color:#475569;margin-top:3px;">Weekly Investment Committee Memo · 标的：${data.instrument}</div>
        </div>
        <div class="v2-memo-meta">
          <div>美股基准收盘：<strong>${data.asOf}</strong></div>
          <div>生成时间：${data.generatedAt}</div>
        </div>
      </header>

      <section class="v2-memo-section">
        <h2>01 · 本周执行结论与风控纪律</h2>
        <div class="v2-memo-hero">
          <div class="v2-memo-box"><small>本周行动目标</small><strong>${data.actionValue}</strong><span>市场信号：${data.marketStatus}</span></div>
          <div class="v2-memo-box"><small>本机实际持仓状态</small><strong>${data.positionValue}</strong><span>执行窗口：${data.windowSummary}</span></div>
          <div class="v2-memo-box"><small>宏观双灯总览</small><strong>${data.macroState}</strong><span>任一红灯新开档位减 20 pp</span></div>
        </div>
        ${data.actionReason ? `<p style="margin:0;font-size:12px;color:#334155;"><strong>判定依据：</strong>${data.actionReason}</p>` : ""}
      </section>

      ${Array.isArray(data.evCards) && data.evCards.length ? `
      <section class="v2-memo-section">
        <h2>01B · 本周动态期望与实操坐标（胜率 × 赔率）</h2>
        <table class="v2-memo-table v2-memo-ev-table">
          <thead><tr><th>账户 / 模块</th><th>当前象限</th><th>历史条件动态期望（胜率×赔率）</th><th>大白话本周动作</th></tr></thead>
          <tbody>
            ${data.evCards.map(c => `<tr><td>${c.account}</td><td>${c.regime}</td><td>${c.stats}</td><td>${c.action}</td></tr>`).join("")}
          </tbody>
        </table>
        ${data.forwardLensLine ? `<p style="margin:6px 0 0;font-size:11.5px;color:#334155;"><strong>市场前瞻定价（前视镜）：</strong>${data.forwardLensLine}</p>` : ""}
        ${data.kellyMemoLine ? `<p style="margin:4px 0 0;font-size:11.5px;color:#334155;"><strong>两融几何复利体检：</strong>${data.kellyMemoLine}</p>` : ""}
        ${data.analogEvLine ? `<p style="margin:4px 0 0;font-size:11.5px;color:#334155;"><strong>历史韵律拟合加权 EV：</strong>${data.analogEvLine}</p>` : ""}
      </section>` : ""}

      <section class="v2-memo-section">
        <h2>02 · 宏观双灯、波动门槛与期权恐慌体检</h2>
        <ul class="v2-memo-bullets">
          <li><strong>信用利差 BAA10Y：</strong>${data.baa10y} ｜ <strong>金融条件 NFCI：</strong>${data.nfci}</li>
          <li><strong>QQQ 核心门槛：</strong>20 日年化波动率 <strong>${data.vol20}</strong>（须 &lt;30%）｜ 距 200 日均线 <strong>${data.trendDev}</strong> ｜ 20 日线修复：<strong>${data.repairStatus}</strong></li>
          <li><strong>期权微观恐慌（纯观察）：</strong>^VIX ${data.vix} ｜ VIX/VIX3M 倒挂比 ${data.vixRatio} ｜ ^VVIX ${data.vvix}</li>
        </ul>
      </section>

      <section class="v2-memo-section">
        <h2>03 · 估值分位、场内溢价与市场位置</h2>
        <ul class="v2-memo-bullets">
          <li><strong>QQQ TTM 市盈率：</strong>${data.valTtm} ｜ <strong>前瞻 12 个月市盈率：</strong>${data.valFwd}</li>
          <li><strong>QQQ 标的距历史前高裸跌：</strong>${data.qqqDrawdown}${data.latestDd ? ` ｜ <strong>V3.2 账户当前/最近回撤波段：</strong>${data.latestDd.peakDate} → ${data.latestDd.troughDate}（<strong>${pct(data.latestDd.depth)}</strong>${data.latestDd.ongoing ? "，尚未创新高修复" : ""}）` : ""}</li>
          ${data.semiLine ? `<li><strong>半导体信号灯（SMH 卫星仓）：</strong>${data.semiLine}</li>` : ""}
          ${data.qqqmLine ? `<li><strong>现货建仓系统（QQQM / 人民币 ETF V3.3）：</strong>${data.qqqmLine}</li>` : ""}
          ${data.etfPrem ? `<li><strong>场内纳指 ETF 溢价摩擦：</strong>${data.etfPrem.summary}${data.etfPrem.highAlert ? ` <strong style="color:#dc2626;">（高溢价双杀警戒 · 严守溢价护栏）</strong>` : ""}</li>` : ""}
        </ul>
      </section>

      <section class="v2-memo-section">
        <h2>04 · 策略长期与近 1 年核心绩效对照</h2>
        <table class="v2-memo-table">
          <thead><tr><th>策略</th><th>全样本费后年化</th><th>全样本最大回撤</th><th>最低模拟担保</th><th>近 1 年收益</th><th>近 1 年回撤</th></tr></thead>
          <tbody>
            ${data.perfRows.map(r => `<tr><td>${r.name}</td><td>${r.allCagr}</td><td>${r.allMdd}</td><td>${r.allCol}</td><td>${r.y1Ret}</td><td>${r.y1Mdd}</td></tr>`).join("")}
          </tbody>
        </table>
      </section>

      <footer class="v2-memo-foot">
        <span>本简报由本地财富研究工作台基于实时快照自动汇总，仅供个人投研纪律复核，不构成外部投资建议。</span>
        <span>V3.2 基准利率 2.80% · 含息费</span>
      </footer>
    `;

    shell.append(toolbar, paper);
    backdrop.append(shell);
    document.body.append(backdrop);

    function close() {
      window.removeEventListener("keydown", onEsc, true);
      backdrop.remove();
    }
    function onEsc(e) { if (e.key === "Escape") { e.stopPropagation(); close(); } }
    closeBtn.addEventListener("click", close);
    backdrop.addEventListener("click", e => { if (e.target === backdrop) close(); });
    window.addEventListener("keydown", onEsc, true);
  }

  function initMemoTrigger() {
    const actions = document.querySelector(".workbench-heading-actions");
    if (!actions) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "v2-memo-trigger";
    btn.textContent = "例会一页纸";
    btn.title = "一键生成本周投委会一页纸简报（支持打印 / 存为 PDF / 复制 Markdown）";
    btn.addEventListener("click", openIcMemo);
    actions.prepend(btn);
  }

  let evPreviewOptionA = false;
  let lastEvRadarSnap = null;
  let kellyScenario = "live";

  function clampPct(v, min, max) {
    if (!Number.isFinite(v)) return 50;
    return Math.max(0, Math.min(100, ((v - min) / (max - min)) * 100));
  }

  function renderHomeEvRadar(host, snapshot) {
    if (!host) return;
    lastEvRadarSnap = snapshot || lastEvRadarSnap || {};
    let evalSnap = lastEvRadarSnap;
    if (evPreviewOptionA) {
      // Non-destructive preview snapshot showing Option A (+14% dev200 opening)
      evalSnap = {
        ...lastEvRadarSnap,
        readings: {
          ...(lastEvRadarSnap.readings || {}),
          QQQ: {
            ...(lastEvRadarSnap.readings?.QQQ || {}),
            weekly: [{date: "预演示例", state: "可开", volatility: 22.4, deviation: 14.0, drawdown: -1.8, repair: false}],
          },
        },
      };
    }
    const cards = buildDynamicEvCards(evalSnap);
    const forwardLens = buildForwardMarketLens(evalSnap);
    const kellyModel = buildMarginGeometricKellyModel(evalSnap, forwardLens, {scenario: kellyScenario});
    const cioBrief = buildCioAdvisoryBrief(evalSnap, cards, evPreviewOptionA, forwardLens);
    const analogLine = summarizeAnalogExpectancy();
    const sFmt = v => Number.isFinite(v) ? `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%` : "—";
    const escA = s => String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
    const mentorBtn = (key, title) => (typeof window !== "undefined" && typeof window.makeMentorTipHtml === "function")
      ? window.makeMentorTipHtml(key, title)
      : "";
    const inspectAttrs = ({title, badge, value, tone, body, note}) =>
      `class="wg-inspectable" tabindex="0" data-inspect-title="${escA(title)}" data-inspect-badge="${escA(badge || "图元解读")}" data-inspect-value="${escA(value || "")}" data-inspect-tone="${escA(tone || "accent")}" data-inspect-body="${escA(body || "")}"${note ? ` data-inspect-note="${escA(note)}"` : ""}`;

    const renderDistSvg = (c, v) => {
      const W = 336, H = 104;
      const padL = 10, padR = 10, plotW = W - padL - padR;
      const baseY = 80;
      const peakH = 42;
      const minV = v.rangeMin, maxV = v.rangeMax;
      const xOf = val => padL + (clampPct(val, minV, maxV) / 100) * plotW;

      // Split-normal density curve fitted to [P20, P50, P80] (z_0.8 = 0.8416)
      const sigmaL = Math.max(1.8, Math.abs(v.p50 - v.p20) / 0.8416);
      const sigmaR = Math.max(1.8, Math.abs(v.p80 - v.p50) / 0.8416);
      const steps = 64;
      const pts = [];
      for (let i = 0; i <= steps; i++) {
        const val = minV + ((maxV - minV) * i) / steps;
        const sig = val < v.p50 ? sigmaL : sigmaR;
        const z = (val - v.p50) / sig;
        const dens = Math.exp(-0.5 * z * z);
        pts.push([xOf(val), baseY - dens * peakH]);
      }
      const lineD = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
      const areaD = `${lineD} L${pts[pts.length - 1][0].toFixed(1)},${baseY} L${pts[0][0].toFixed(1)},${baseY} Z`;

      const xZero = xOf(0);
      const xP20 = xOf(v.p20);
      const xP50 = xOf(v.p50);
      const xP80 = xOf(v.p80);
      const xRaw = xOf(v.rawEv);
      const xShrunk = xOf(v.evVal);
      const xPrior = xOf(v.priorEv);
      const clipIdL = `ev-clip-l-${c.id}`;
      const clipIdR = `ev-clip-r-${c.id}`;

      const yRail = 22;
      const shrunkColor = v.evVal >= 0 ? "var(--ok, #22c55e)" : "var(--danger, #ef4444)";
      const showShrinkArrow = !v.isFullBase && Math.abs(xShrunk - xRaw) >= 6;
      const dir = xShrunk >= xRaw ? 1 : -1;
      const wPct = Math.round(v.shrinkWeight * 100);

      return `
        <svg class="ev-dist-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${c.account} 收益概率密度与贝叶斯收缩图">
          <defs>
            <clipPath id="${clipIdL}"><rect x="${padL}" y="28" width="${Math.max(0, xZero - padL).toFixed(1)}" height="${baseY - 28}" /></clipPath>
            <clipPath id="${clipIdR}"><rect x="${xZero.toFixed(1)}" y="28" width="${Math.max(0, W - padR - xZero).toFixed(1)}" height="${baseY - 28}" /></clipPath>
            <linearGradient id="ev-grad-loss-${c.id}" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="var(--danger, #ef4444)" stop-opacity="0.48" />
              <stop offset="100%" stop-color="var(--danger, #ef4444)" stop-opacity="0.06" />
            </linearGradient>
            <linearGradient id="ev-grad-gain-${c.id}" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="var(--ok, #22c55e)" stop-opacity="0.48" />
              <stop offset="100%" stop-color="var(--ok, #22c55e)" stop-opacity="0.06" />
            </linearGradient>
          </defs>

          <!-- Top Legend Row -->
          <text x="${padL}" y="10" text-anchor="start" fill="var(--muted)" font-size="8.6">红=亏损面 / 绿=盈利面 (悬停任意点看解读)</text>
          <text x="${W - padR}" y="10" text-anchor="end" fill="var(--accent, #38bdf8)" font-size="8.6" font-family="var(--numbers)">${v.isFullBase ? "●全期基准" : `○原${sFmt(v.rawEv)} → ●收${sFmt(v.evVal)}`}</text>

          <!-- Baseline & Zero Axis -->
          <line x1="${padL}" y1="${baseY}" x2="${W - padR}" y2="${baseY}" stroke="var(--line-strong, var(--line))" stroke-width="1" />
          <line x1="${xZero.toFixed(1)}" y1="28" x2="${xZero.toFixed(1)}" y2="${baseY + 4}" stroke="var(--muted)" stroke-width="1.1" stroke-dasharray="2.5 2.5" opacity="0.75" />

          <!-- Interactive Loss Area & Gain Area -->
          <g ${inspectAttrs({
            title: "左侧红色区域 · 亏损概率面积 (μ⁻)",
            badge: "Omega 分母",
            value: `期望亏损面 −${v.muNeg.toFixed(2)}%`,
            tone: "danger",
            body: `这是 0% 零轴左侧的所有亏钱情景的加权面积。红区越窄越小，代表下行保护越厚实；Omega 比率 Ω = 右侧绿面积 ÷ 左侧红面积。`,
            note: `当前象限历史均亏 ${sFmt(v.avgLoss)} · 败率 ${(100 - v.wr).toFixed(1)}%（收缩后）`,
          })}>
            <path d="${areaD}" fill="url(#ev-grad-loss-${c.id})" clip-path="url(#${clipIdL})" />
          </g>
          <g ${inspectAttrs({
            title: "右侧绿色区域 · 盈利概率面积 (μ⁺)",
            badge: "Omega 分子",
            value: `期望盈利面 +${v.muPos.toFixed(2)}%`,
            tone: "ok",
            body: `这是 0% 零轴右侧所有赚钱情景的加权面积。绿面积比红面积大 ${v.omega?.toFixed(2) ?? "—"} 倍（即 Ω = ${v.omega?.toFixed(2) ?? "—"}），说明从概率整体看明显“赚大亏小”。`,
            note: `当前象限历史均盈 ${sFmt(v.avgWin)} · 收缩胜率 ${v.wr.toFixed(1)}%`,
          })}>
            <path d="${areaD}" fill="url(#ev-grad-gain-${c.id})" clip-path="url(#${clipIdR})" />
          </g>
          <path d="${lineD}" fill="none" stroke="var(--ink-2)" stroke-width="1.45" stroke-opacity="0.82" pointer-events="none" />

          <!-- Interactive Base Rate Prior Dashed Line -->
          ${!v.isFullBase ? `
          <g ${inspectAttrs({
            title: "青色虚线 · 全期无条件基准率 (Base Rate)",
            badge: "先验引力锚",
            value: `长期基准 EV ${sFmt(v.priorEv)}`,
            tone: "accent",
            body: `不管今天什么行情，该策略过去几十年（全样本）的平均单次表现。它是贝叶斯收缩的“地心引力”——当当前象限样本偏少时，机构会把数字往这条稳健线拉回。`,
            note: `全期基准胜率 ${v.priorWr.toFixed(1)}% · 基准 Ω ${v.priorOmega?.toFixed(2) ?? "—"}`,
          })}>
            <line x1="${xPrior.toFixed(1)}" y1="${yRail - 4}" x2="${xPrior.toFixed(1)}" y2="${baseY}" stroke="transparent" stroke-width="12" />
            <line x1="${xPrior.toFixed(1)}" y1="${yRail - 4}" x2="${xPrior.toFixed(1)}" y2="${baseY}" stroke="var(--accent, #38bdf8)" stroke-width="1.15" stroke-dasharray="2.5 3" opacity="0.62" />
          </g>` : ""}

          <!-- P20 / P50 / P80 Interactive Markers with wide hit targets -->
          <line x1="${xP20.toFixed(1)}" y1="${baseY}" x2="${xP80.toFixed(1)}" y2="${baseY}" stroke="var(--accent, #38bdf8)" stroke-width="2.6" stroke-opacity="0.48" stroke-linecap="round" pointer-events="none" />
          <g ${inspectAttrs({
            title: "红点 · 悲观情景底线 (P20)",
            badge: "20% 最差防线",
            value: sFmt(v.p20),
            tone: v.p20 >= 0 ? "ok" : "danger",
            body: v.p20 >= 0
              ? `极罕见的好位置：即使遇到最倒霉的前 20% 悲观情形，历史收缩结果依然在 ${sFmt(v.p20)} 以上。`
              : `含义：历史上每 5 次遇到类似环境，最倒霉的那 1 次大概会跌到 ${sFmt(v.p20)} 左右。下单前先问自己：能承受这个坑，才值得参与。`,
            note: "经贝叶斯收缩平滑后的 20 分位保守底线",
          })}>
            <circle cx="${xP20.toFixed(1)}" cy="${baseY}" r="11" fill="transparent" />
            <circle cx="${xP20.toFixed(1)}" cy="${baseY}" r="4.2" fill="var(--danger, #ef4444)" stroke="var(--card-solid)" stroke-width="1.5" />
          </g>
          <g ${inspectAttrs({
            title: "白菱形 · 基准中位数 (P50)",
            badge: "最典型结果",
            value: sFmt(v.p50),
            tone: v.p50 >= 0 ? "ok" : "warn",
            body: `一半历史情况比 ${sFmt(v.p50)} 更好、一半比它更差。相比平均数，中位数不会被某一次世纪大暴涨拉偏，最贴近你平时能体验到的“正常收益”。`,
            note: `对比收缩均值 EV ${sFmt(v.evVal)}：均值高于中位数说明具备上行暴涨肥尾`,
          })}>
            <circle cx="${xP50.toFixed(1)}" cy="${baseY}" r="11" fill="transparent" />
            <polygon points="${xP50.toFixed(1)},${baseY - 5.6} ${(xP50 + 5.2).toFixed(1)},${baseY} ${xP50.toFixed(1)},${baseY + 5.6} ${(xP50 - 5.2).toFixed(1)},${baseY}" fill="var(--ink)" stroke="var(--card-solid)" stroke-width="1.3" />
          </g>
          <g ${inspectAttrs({
            title: "绿点 · 乐观顺风情景 (P80)",
            badge: "前 20% 顺风回报",
            value: sFmt(v.p80),
            tone: "ok",
            body: `意思是如果这次走得比较顺（排进历史前 20% 好运气），有望拿到的收益水平。它与左端红点 P20 的比值就是 Tail Ratio（${v.p20Positive ? "P20>0" : (v.tailRatio ? v.tailRatio.toFixed(2) + "x" : "—")}）。`,
            note: "代表上行肥尾空间，而非必然承诺目标",
          })}>
            <circle cx="${xP80.toFixed(1)}" cy="${baseY}" r="11" fill="transparent" />
            <circle cx="${xP80.toFixed(1)}" cy="${baseY}" r="4.2" fill="var(--ok, #22c55e)" stroke="var(--card-solid)" stroke-width="1.5" />
          </g>

          <!-- Top Shrinkage Rail: Raw (hollow) -> Shrunk EV (solid) -->
          <line x1="${padL}" y1="${yRail}" x2="${W - padR}" y2="${yRail}" stroke="var(--line)" stroke-width="0.9" opacity="0.5" pointer-events="none" />
          ${showShrinkArrow ? `<line x1="${(xRaw + dir * 4.5).toFixed(1)}" y1="${yRail}" x2="${(xShrunk - dir * 6).toFixed(1)}" y2="${yRail}" stroke="var(--accent, #38bdf8)" stroke-width="1.7" stroke-dasharray="2.5 1.8" pointer-events="none" />` : ""}
          ${!v.isFullBase ? `
          <g ${inspectAttrs({
            title: "空心圈 ○ · 原始小样本均值 (未去水分)",
            badge: `原始观测 · ${v.nRaw}${v.nRawUnit}`,
            value: `原始 EV ${sFmt(v.rawEv)}`,
            tone: "neutral",
            body: `只看历史类似这 ${v.nRaw} ${v.nRawUnit}（有效独立样本仅 ${v.neff} ${v.neffUnit}）算出的裸平均值。因为独立样本有限，容易受偶然大涨或大跌影响而偏虚高/偏极端。`,
            note: `在贝叶斯收缩中赋予 ${wPct}% 权重，拉向全期基准 ${sFmt(v.priorEv)}`,
          })}>
            <circle cx="${xRaw.toFixed(1)}" cy="${yRail}" r="11" fill="transparent" />
            <circle cx="${xRaw.toFixed(1)}" cy="${yRail}" r="4.1" fill="var(--card-solid)" stroke="var(--ink-2)" stroke-width="1.6" />
          </g>` : ""}
          <g ${inspectAttrs({
            title: v.isFullBase ? "实心绿点 ● · 全期无条件基准 EV" : "实心亮点 ● · 贝叶斯收缩稳健期望 (推荐看它)",
            badge: v.isFullBase ? `全期基线 · Neff ${v.neff}` : `去噪后主读数 · 权重 ${wPct}%`,
            value: sFmt(v.evVal),
            tone: v.evVal >= 0 ? "ok" : "danger",
            body: v.isFullBase
              ? `这是该策略过去完整 40 年 / 71 轮的长期基准平均超额收益（目前主开关防守 0% 融资，用全期基准提醒策略本身的长期正期望底牌）。`
              : `这就是经过经验贝叶斯“挤水分”后的主期望：由 ${wPct}% 的当前象限原始均值（${sFmt(v.rawEv)}）+ ${100 - wPct}% 的全期长期基准（${sFmt(v.priorEv)}）融合而成，比原始值更诚实抗噪。`,
            note: `对应收缩后 Omega Ω = ${v.omega?.toFixed(2) ?? "—"} · 收缩胜率 ${v.wr.toFixed(1)}%`,
          })}>
            <circle cx="${xShrunk.toFixed(1)}" cy="${yRail}" r="11" fill="transparent" />
            <circle cx="${xShrunk.toFixed(1)}" cy="${yRail}" r="5.3" fill="${shrunkColor}" stroke="var(--card-solid)" stroke-width="1.8" />
          </g>

          <!-- Axis Labels -->
          <text x="${padL}" y="${H - 5}" text-anchor="start" fill="var(--muted)" font-size="9" font-family="var(--numbers)">${minV}%</text>
          <text x="${xZero.toFixed(1)}" y="${H - 5}" text-anchor="middle" fill="var(--ink-2)" font-size="9.5" font-weight="700" font-family="var(--numbers)">0%</text>
          <text x="${W - padR}" y="${H - 5}" text-anchor="end" fill="var(--muted)" font-size="9" font-family="var(--numbers)">+${maxV}%</text>
        </svg>`;
    };

    const renderConfBars = (bars, label, v) => {
      const cells = [1, 2, 3, 4].map(i => `<i class="${i <= bars ? "is-on" : ""}"></i>`).join("");
      const wPct = Math.round(v.shrinkWeight * 100);
      return `<span class="ev-conf-pill level-${bars} wg-inspectable" tabindex="0" data-inspect-title="样本置信度与有效样本量 Neff" data-inspect-badge="${escA(v.confLabel)}" data-inspect-value="Neff = ${v.neff} ${escA(v.neffUnit)}（原始 ${v.nRaw}${escA(v.nRawUnit)}）" data-inspect-tone="${bars >= 3 ? "ok" : bars === 2 ? "warn" : "danger"}" data-inspect-body="剥离相邻周重复计算后，历史上真正算得上独立发生过的次数为 ${v.neff} ${escA(v.neffUnit)}。样本越少，系统自动把越多的权重拉回长期基准率，防小样本错觉。" data-inspect-note="当前贝叶斯权重：${wPct}% 信本象限 + ${100 - wPct}% 拉回全期基准"><span class="ev-conf-bars" aria-hidden="true">${cells}</span><span>${label}</span></span>`;
    };

    const renderCard = c => {
      const v = c.viz || {};

      // Card-specific interactive visual gauge
      let gaugeHtml = "";
      if (c.id === "v32") {
        const ptr = clampPct(v.dev200 ?? 0, -20, 25).toFixed(1);
        const line12 = clampPct(12, -20, 25).toFixed(1);
        const line0 = clampPct(0, -20, 25).toFixed(1);
        gaugeHtml = `
          <div class="ev-gauge">
            <div class="ev-gauge-head">
              <span class="ev-lbl-with-tip">${v.scaleLabel}${mentorBtn("ruler_gauge")}</span>
              <strong class="${v.optionAActive ? "is-warn" : ""}">${v.dev200 !== null ? "当前 " + sFmt(v.dev200) : "待更新"}${v.optionAActive ? " · 触发半档" : ""}</strong>
            </div>
            <div class="ev-ruler">
              <span class="ev-ruler-zone is-ok wg-inspectable" style="left:0;width:${line0}%" data-inspect-title="均线下高赔率修复区 (dev200 < 0%)" data-inspect-badge="黄金赔率带" data-inspect-value="历史收缩 EV +6.9% · Ω 13.3" data-inspect-tone="ok" data-inspect-body="股价跌破 200 日年线后一旦波动率回落触发修复开仓，历史上是 V3.2 赔率最肥美的上车区（20 轮 15 胜）。"></span>
              <span class="ev-ruler-zone is-mid wg-inspectable" style="left:${line0}%;width:${(Number(line12) - Number(line0)).toFixed(1)}%" data-inspect-title="常规顺风起涨区 (0% ~ +12%)" data-inspect-badge="标准趋势带" data-inspect-value="历史收缩 EV +6.0% · Ω 5.2" data-inspect-tone="accent" data-inspect-body="最健康、样本最厚实的主流趋势带（30 轮），按主开关 65% 标准档位平稳执行。"></span>
              <span class="ev-ruler-zone is-warn wg-inspectable" style="left:${line12}%;right:0" data-inspect-title="选项 A 高位追涨区 (dev200 ≥ +12%)" data-inspect-badge="半档风控提示区" data-inspect-value="历史收缩 EV +2.2% · Ω 2.4" data-inspect-tone="warn" data-inspect-body="空仓状态下若股价已超年线 +12% 以上才新开，假突破比例明显抬头。按你拍板的选项 A：不改主开关，但提示主动收手只开 35% 半档试探（已持仓不减）。"></span>
              <i class="ev-ruler-mark" style="left:${line0}%"><em>0%</em></i>
              <i class="ev-ruler-mark is-alert" style="left:${line12}%"><em>+12%</em></i>
              ${v.dev200 !== null ? `<b class="ev-ruler-pin ${v.optionAActive ? "is-warn" : ""} wg-inspectable" style="left:${ptr}%" data-inspect-title="今天 QQQ 实时水位定位针" data-inspect-badge="当前坐标" data-inspect-value="距 200 日年线 ${sFmt(v.dev200)}" data-inspect-tone="${v.optionAActive ? "warn" : "accent"}" data-inspect-body="${v.optionAActive ? "已越过 +12% 选项 A 提示线！若当前为空仓新开，建议主动收缩至 35% 半档试探。" : `目前距离 +12% 选项 A 高位提示线还有 ${(12 - v.dev200).toFixed(1)} 个百分点空间。`}"></b>` : ""}
            </div>
          </div>`;
      } else if (c.id === "qqqm") {
        const ptr = clampPct(v.oddsScore ?? 50, 0, 100).toFixed(1);
        gaugeHtml = `
          <div class="ev-gauge">
            <div class="ev-gauge-head">
              <span class="ev-lbl-with-tip">${v.scaleLabel}${mentorBtn("ruler_gauge")}</span>
              <strong>${v.oddsScore !== null ? "赔率分 " + v.oddsScore.toFixed(1) + " / 100" : "待更新"}</strong>
            </div>
            <div class="ev-ruler">
              <span class="ev-ruler-zone is-bad wg-inspectable" style="left:0;width:45%" data-inspect-title="0–45 分 · 顶部高位破位区" data-inspect-badge="高危接刀区" data-inspect-value="一把买历史 P20 −32.8%" data-inspect-tone="danger" data-inspect-body="股价刚从高位转弱、估值和跌幅还没消化。24 周慢买在这里立头功，能把最差 20% 情景救回 +12.6 个百分点。"></span>
              <span class="ev-ruler-zone is-mid wg-inspectable" style="left:45%;width:20%" data-inspect-title="45–65 分 · 中度回调过渡区" data-inspect-badge="中性积累带" data-inspect-value="收缩 1Y EV +13.0%" data-inspect-tone="accent" data-inspect-body="涨跌幅处于中位区间，不贵也不算极限便宜，按系统当前周锁节奏稳步买入。"></span>
              <span class="ev-ruler-zone is-ok wg-inspectable" style="left:65%;width:35%" data-inspect-title="65–100 分 · 深跌高赔率建仓带" data-inspect-badge="长期便宜区" data-inspect-value="收缩 1Y EV +12.3% · P80 +31.3%" data-inspect-tone="ok" data-inspect-body="估值与跌幅均已给出不错折扣。但在防守态下仍坚持 24 周按月慢买，用极小均值代价锁死腰斩中继的左尾风险。"></span>
              <i class="ev-ruler-mark" style="left:45%"><em>45</em></i>
              <i class="ev-ruler-mark" style="left:65%"><em>65</em></i>
              ${v.oddsScore !== null ? `<b class="ev-ruler-pin wg-inspectable" style="left:${ptr}%" data-inspect-title="今天 QQQM 赔率塔定位针" data-inspect-badge="当前坐标" data-inspect-value="赔率分 ${v.oddsScore.toFixed(1)} / 100" data-inspect-tone="${v.oddsScore >= 65 ? "ok" : v.oddsScore < 45 ? "danger" : "accent"}" data-inspect-body="分数越高说明价格跌得越透、中长期便宜程度越高。当前 ${v.oddsScore.toFixed(1)} 分已进入 ${v.oddsScore >= 65 ? "65+ 深跌高赔率区间" : v.oddsScore < 45 ? "0–45 偏高警惕区" : "45–65 中性回调区"}。"></b>` : ""}
            </div>
          </div>`;
      } else {
        const ptr = clampPct(v.dev200 ?? 0, -30, 50).toFixed(1);
        const zM20 = clampPct(-20, -30, 50).toFixed(1);
        const zP5 = clampPct(5, -30, 50).toFixed(1);
        const zP30 = clampPct(30, -30, 50).toFixed(1);
        const zP40 = clampPct(40, -30, 50).toFixed(1);
        gaugeHtml = `
          <div class="ev-gauge">
            <div class="ev-gauge-head">
              <span class="ev-lbl-with-tip">${v.scaleLabel}${mentorBtn("ruler_gauge")}</span>
              <strong>${v.dev200 !== null ? "距年线 " + sFmt(v.dev200) : "待更新"}${v.vol20 !== null ? " · Vol " + v.vol20.toFixed(0) + "%" : ""}</strong>
            </div>
            <div class="ev-ruler">
              <span class="ev-ruler-zone is-ok wg-inspectable" style="left:0;width:${zM20}%" data-inspect-title="极度深跌高赔率区 (dev200 < −20%)" data-inspect-badge="黄金便宜区" data-inspect-value="未来1年长期期望极正" data-inspect-tone="ok" data-inspect-body="半导体深跌超年线 −20% 以下属于极佳长期赔率区，但必须等波动率 Vol 回落至 45% 以下蓝灯才动账户外新钱补仓。"></span>
              <span class="ev-ruler-zone is-mid wg-inspectable" style="left:${zM20}%;width:${(Number(zP5) - Number(zM20)).toFixed(1)}%" data-inspect-title="均线附近弱势观察区 (−20% ~ +5%)" data-inspect-badge="持股熬波区" data-inspect-value="收缩 1Y EV +16.7% · Ω 3.4" data-inspect-tone="accent" data-inspect-body="震荡拉锯消耗心态的区域，20% 扁平税下瞎折腾最亏，稳拿底仓不乱动。"></span>
              <span class="ev-ruler-zone is-ok wg-inspectable" style="left:${zP5}%;width:${(Number(zP30) - Number(zP5)).toFixed(1)}%" data-inspect-title="主升免税躺赢黄金段 (+5% ~ +30%)" data-inspect-badge="坚决拿住不卖" data-inspect-value="收缩 1Y EV +20.7% · Ω 5.6" data-inspect-tone="ok" data-inspect-body="PREREG 26 年实证最关键结论：这才是半导体赔率最肥的主升浪，切忌涨了一点就卖掉交 20% 税！"></span>
              <span class="ev-ruler-zone is-warn wg-inspectable" style="left:${zP30}%;width:${(Number(zP40) - Number(zP30)).toFixed(1)}%" data-inspect-title="偏热警惕过渡带 (+30% ~ +40%)" data-inspect-badge="开始警惕拥挤" data-inspect-value="斜率放缓 · 留意仓位上限" data-inspect-tone="warn" data-inspect-body="涨幅已经偏陡，不再追买，密切观察是否冲入 +40% 极热削峰区。"></span>
              <span class="ev-ruler-zone is-bad wg-inspectable" style="left:${zP40}%;right:0" data-inspect-title="极热泡沫削峰区 (dev200 ≥ +40%)" data-inspect-badge="控风险削峰线" data-inspect-value="1年中位数跌回 +6%" data-inspect-tone="danger" data-inspect-body="动态期望彻底塌陷的泡沫区，只有在仓位超家庭安全红线时，才值得扛着 20% 税把超配部分削峰回安全线。"></span>
              <i class="ev-ruler-mark" style="left:${zP5}%"><em>+5%</em></i>
              <i class="ev-ruler-mark is-alert" style="left:${zP40}%"><em>+40%</em></i>
              ${v.dev200 !== null ? `<b class="ev-ruler-pin wg-inspectable" style="left:${ptr}%" data-inspect-title="今天 SMH 实时水位定位针" data-inspect-badge="当前坐标" data-inspect-value="距年线 ${sFmt(v.dev200)} · Vol ${v.vol20?.toFixed(1) ?? "—"}%" data-inspect-tone="${v.vol20 >= 45 ? "warn" : "accent"}" data-inspect-body="当前股价在 200 日年线${v.dev200 < 0 ? "下方" : "上方"} ${Math.abs(v.dev200).toFixed(1)}%，20 日年化波动率 ${v.vol20?.toFixed(1) ?? "—"}%${v.vol20 >= 45 ? "（远超 45% 蓝灯冷静线，严禁现在抄底接刀）" : ""}。"></b>` : ""}
            </div>
          </div>`;
      }

      const evTone = v.evVal > 0 ? "pos" : v.evVal < 0 ? "neg" : "";
      const omTone = v.omega >= 3.0 ? "pos" : v.omega < 1.3 ? "neg" : "mid";
      const chipTone = v.tone === "ok" ? "ok" : v.tone === "danger" ? "danger" : v.tone === "warn" ? "warn" : "plain";
      const tailTxt = v.p20Positive ? "P20>0" : (v.tailRatio !== null ? `${v.tailRatio.toFixed(2)}x` : "—");
      const neffLabel = `Neff ${v.neff}${v.neffUnit === "独立年" ? "年" : "轮"} · ${v.confLabel}`;

      return `
        <article class="ev-radar-card tone-${v.tone}">
          <div class="ev-radar-card-head">
            <div class="ev-radar-card-title-row">
              <strong>${c.account}</strong>
              <span class="ev-conf-group">${renderConfBars(v.confBars, neffLabel, v)}${mentorBtn("neff_conf")}</span>
            </div>
            <span class="chip ${chipTone}">${c.regime}</span>
          </div>

          <div class="ev-radar-nums">
            <div class="ev-kpi-box">
              <small class="ev-lbl-with-tip">${v.evLabel}${mentorBtn("bayes_ev")}</small>
              <b class="${evTone}">${sFmt(v.evVal)}</b>
              <span class="ev-kpi-sub">${v.isFullBase ? `全期基线 · 胜率 ${v.wr.toFixed(1)}%` : `原 ${sFmt(v.rawEv)} → 基准 ${sFmt(v.priorEv)}`}</span>
            </div>
            <div class="ev-kpi-box">
              <small class="ev-lbl-with-tip">Omega Ω(0) · 胜率${mentorBtn("omega_ratio")}</small>
              <b class="${omTone}">Ω ${Number.isFinite(v.omega) ? v.omega.toFixed(2) : "—"} <em>· ${v.wr.toFixed(0)}%</em></b>
              <span class="ev-kpi-sub ev-lbl-with-tip">Tail ${tailTxt}${mentorBtn("tail_ratio")}${!v.isFullBase && v.rawOmega !== null ? ` · 原Ω ${v.rawOmega.toFixed(1)}` : ` · RR ${v.rr !== null ? v.rr.toFixed(1) + "x" : "—"}`}</span>
            </div>
          </div>

          <div class="ev-dist-box">
            <div class="ev-dist-box-head">
              <span class="ev-lbl-with-tip">收益分布小山峰与收缩轨迹${mentorBtn("dist_curve")}</span>
            </div>
            ${renderDistSvg(c, v)}
            <div class="ev-prob-labels">
              <span>悲观 P20 <b class="${v.p20 >= 0 ? "pos" : "neg"}">${sFmt(v.p20)}</b></span>
              <span>基准 P50 <b class="${v.p50 >= 0 ? "pos" : "neg"}">${sFmt(v.p50)}</b></span>
              <span>乐观 P80 <b class="${v.p80 >= 0 ? "pos" : "neg"}">${sFmt(v.p80)}</b></span>
            </div>
          </div>

          ${gaugeHtml}

          <div class="ev-radar-cio">
            <div class="ev-cio-level"><span>当下水平：</span>${c.level}</div>
            <p class="ev-cio-opinion">${c.cioView}</p>
            <div class="ev-radar-action"><strong>本周明确动作：</strong>${c.action}</div>
          </div>
        </article>`;
    };

    const renderValuationSvg = val => {
      const W = 456, H = 94;
      const padL = 10, padR = 56, plotW = W - padL - padR;
      const maxX = Math.max(20, Math.ceil(Math.max(val.expected5y, val.cashYield + val.epsGrowth, val.rf10y || 0) + 3));
      const xOf = v => padL + (Math.max(0, Math.min(maxX, v)) / maxX) * plotW;

      const x0 = xOf(0);
      const xCash = xOf(val.cashYield);
      const xEps = xOf(val.cashYield + val.epsGrowth);
      const xNet = xOf(Math.max(0, val.expected5y));
      const barY = 23, barH = 22;

      const repriceBlock = val.reprice5y >= 0
        ? `<g ${inspectAttrs({
            title: "积木 ③ · 估值均值回归顺风 (ΔP/E)",
            badge: "估值打折红利",
            value: `+${val.reprice5y.toFixed(1)}% / 年`,
            tone: "ok",
            body: `当前 QQQ 前瞻 P/E 为 ${val.fwdPe.toFixed(1)}x，低于机构稳健回归锚 ${val.peTarget.toFixed(1)}x（25年全史中位 ${val.fullMedian}x 与近5年中位 ${val.median5y}x 的折中），假设 5 年温和修复，每年额外贡献 +${val.reprice5y.toFixed(1)}% 收益。`,
            note: `全历史分位 ${val.fullRank !== null ? val.fullRank.toFixed(0) + "%" : "—"} · 近5年分位 ${val.rank5y !== null ? val.rank5y.toFixed(1) + "%" : "—"}`,
          })}><rect x="${xEps.toFixed(1)}" y="${barY}" width="${Math.max(4, xNet - xEps).toFixed(1)}" height="${barH}" rx="4" fill="var(--ok, #22c55e)" fill-opacity="0.86" />${(xNet - xEps) > 42 ? `<text x="${((xEps + xNet) / 2).toFixed(1)}" y="${barY + 14.5}" text-anchor="middle" fill="#07130d" font-size="9.5" font-weight="800" font-family="var(--numbers)">+${val.reprice5y.toFixed(1)}%</text>` : ""}</g>`
        : `<g ${inspectAttrs({
            title: "积木 ③ · 估值均值回归逆风 (ΔP/E)",
            badge: "高估透支扣减",
            value: `${val.reprice5y.toFixed(1)}% / 年`,
            tone: "danger",
            body: `当前前瞻 P/E ${val.fwdPe.toFixed(1)}x 高于历史稳健中枢 ${val.peTarget.toFixed(1)}x，若 5 年内向中枢回归，估值消化每年将倒扣 ${Math.abs(val.reprice5y).toFixed(1)}% 收益。`,
            note: `估值越贵，未来 5 年的逆风扣减越大`,
          })}><rect x="${xNet.toFixed(1)}" y="${barY}" width="${Math.max(4, xEps - xNet).toFixed(1)}" height="${barH}" rx="4" fill="var(--danger, #ef4444)" fill-opacity="0.82" /></g>`;

      const rfSvg = val.rf10y !== null
        ? (() => {
            const xRf = xOf(val.rf10y);
            return `
              <g ${inspectAttrs({
                title: "10 年期美债无风险基准锚 (DGS10)",
                badge: "无风险机会成本",
                value: `${val.rf10y.toFixed(2)}% / 年`,
                tone: val.rf10y >= 4.5 ? "warn" : "accent",
                body: `这是躺着不动买美国国债能拿到的无风险年化收益率。当前 QQQ 静态盈利收益率（1÷P/E）为 ${val.earningsYield.toFixed(2)}%，仅比美债高 ${val.staticSpread >= 0 ? "+" : ""}${val.staticSpread.toFixed(2)}%；但算上成长与修复，5 年动态超额风险溢价（ERP）仍有 +${val.erp5y.toFixed(1)}%/年。`,
                note: val.rf10y >= 4.5 ? "5% 附近高利率是当前压制科技股估值弹性的核心宏观阻力" : "温和利率环境对成长股估值友好",
              })}>
                <line x1="${xRf.toFixed(1)}" y1="18" x2="${xRf.toFixed(1)}" y2="73" stroke="transparent" stroke-width="14" />
                <line x1="${xRf.toFixed(1)}" y1="20" x2="${xRf.toFixed(1)}" y2="70" stroke="var(--warn, #f59e0b)" stroke-width="1.5" stroke-dasharray="3 2.5" />
                <polygon points="${xRf.toFixed(1)},63 ${(xRf + 5).toFixed(1)},68 ${xRf.toFixed(1)},73 ${(xRf - 5).toFixed(1)},68" fill="var(--warn, #f59e0b)" stroke="var(--card-solid)" stroke-width="1.2" />
                <text x="${(xRf + 8).toFixed(1)}" y="71.5" fill="var(--warn, #f59e0b)" font-size="9.5" font-weight="700" font-family="var(--numbers)">10Y 美债 ${val.rf10y.toFixed(2)}%（5Y ERP ${val.erp5y >= 0 ? "+" : ""}${val.erp5y.toFixed(1)}%）</text>
              </g>`;
          })()
        : "";

      return `
        <svg class="ev-lens-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Grinold-Kroner 5年年化供给侧收益积木图">
          <text x="${padL}" y="12" fill="var(--muted)" font-size="9">Grinold-Kroner 5 年年化积木拆解（悬停各块看假设与来源）</text>
          <text x="${W - 6}" y="12" text-anchor="end" fill="var(--accent, #38bdf8)" font-size="9" font-family="var(--numbers)">区间 +${val.expected5yLow.toFixed(1)}%~+${val.expected5yHigh.toFixed(1)}%</text>

          <rect x="${padL}" y="${barY}" width="${plotW}" height="${barH}" rx="5" fill="var(--card-2)" stroke="var(--line)" stroke-width="0.9" />

          <g ${inspectAttrs({
            title: "积木 ① · 股息 + 净回购现金回报",
            badge: "真金白银现金流",
            value: `+${val.cashYield.toFixed(1)}% / 年`,
            tone: "accent",
            body: "纳指 100 科技巨头每年直接分红（约 0.6%）加上真金白银回购注销股份（约 0.8%）带来的每股底薪回报。",
            note: "采用机构偏保守口径（不外推极限回购年）",
          })}>
            <rect x="${x0.toFixed(1)}" y="${barY}" width="${Math.max(10, xCash - x0).toFixed(1)}" height="${barH}" rx="4" fill="#6366f1" fill-opacity="0.88" />
          </g>

          <g ${inspectAttrs({
            title: "积木 ② · 名义盈利增长 (通胀 + 实际 EPS)",
            badge: "长期核心引擎",
            value: `+${val.epsGrowth.toFixed(1)}% / 年`,
            tone: "accent",
            body: "按机构稳健假设估算（约 2.5% 通胀 + 6.0% 实际盈利年增），已刻意比纳指过去 15 年实际 13%+ 的盈利增速大幅打折，留足安全边际。",
            note: "即使 AI 变现节奏放缓，也尽量避免盲目乐观拍高增速",
          })}>
            <rect x="${(xCash + 1.5).toFixed(1)}" y="${barY}" width="${Math.max(18, xEps - xCash - 3).toFixed(1)}" height="${barH}" rx="3" fill="var(--accent, #38bdf8)" fill-opacity="0.84" />
            <text x="${((xCash + xEps) / 2).toFixed(1)}" y="${barY + 14.5}" text-anchor="middle" fill="#06131a" font-size="9.5" font-weight="800" font-family="var(--numbers)">成长 +${val.epsGrowth.toFixed(1)}%</text>
          </g>

          ${repriceBlock}

          <text x="${(xNet + 7).toFixed(1)}" y="${barY + 15.5}" fill="${val.expected5y >= 10 ? "var(--ok, #22c55e)" : "var(--ink)"}" font-size="12" font-weight="800" font-family="var(--numbers)">+${val.expected5y.toFixed(1)}%</text>

          <line x1="${padL}" y1="68" x2="${padL + plotW}" y2="68" stroke="var(--line)" stroke-width="1" />
          ${rfSvg}
          <text x="${padL}" y="87" fill="var(--muted)" font-size="8.8" font-family="var(--numbers)">0%</text>
          <text x="${xOf(10).toFixed(1)}" y="87" text-anchor="middle" fill="var(--muted)" font-size="8.8" font-family="var(--numbers)">10%</text>
          <text x="${(padL + plotW).toFixed(1)}" y="87" text-anchor="end" fill="var(--muted)" font-size="8.8" font-family="var(--numbers)">${maxX}%/年</text>
        </svg>`;
    };

    const renderOptionCurveSvg = opt => {
      const W = 456, H = 94;
      const padL = 34, padR = 16, topY = 20, botY = 74;
      const plotH = botY - topY;
      const maxVol = Math.max(50, Math.ceil((Math.max(opt.rv20 || 30, opt.ivQqq30, opt.ivQqq90 || 30) + 6) / 10) * 10);
      const yOf = v => topY + ((maxVol - Math.max(0, Math.min(maxVol, v))) / maxVol) * plotH;
      const y30 = yOf(30);

      const x1 = 96, x2 = 248, x3 = 388;
      const y1 = opt.rv20 !== null ? yOf(opt.rv20) : yOf(opt.ivQqq30);
      const y2 = yOf(opt.ivQqq30);
      const y3 = opt.ivQqq90 !== null ? yOf(opt.ivQqq90) : y2;
      const c1 = (opt.rv20 || 0) >= 30 ? "var(--danger, #ef4444)" : "var(--ok, #22c55e)";
      const c2 = opt.ivQqq30 < 30 && !opt.termInverted ? "var(--ok, #22c55e)" : (opt.termInverted ? "var(--danger, #ef4444)" : "var(--warn, #f59e0b)");
      const c3 = opt.ivQqq90 !== null && opt.ivQqq90 < 30 ? "var(--accent, #38bdf8)" : "var(--warn, #f59e0b)";

      return `
        <svg class="ev-lens-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="已实现波动与期权前瞻波动曲面演化图">
          <text x="${padL}" y="12" fill="var(--muted)" font-size="9">后视镜实测波动 → 前视镜期权定价（悬停各点看解读）</text>
          <text x="${W - padR}" y="12" text-anchor="end" fill="${opt.volSpread !== null && opt.volSpread < 0 ? "var(--ok, #22c55e)" : "var(--muted)"}" font-size="9" font-family="var(--numbers)">${opt.volSpread !== null ? `波动剪刀差 ${opt.volSpread > 0 ? "+" : ""}${opt.volSpread.toFixed(1)}pp` : ""}</text>

          <!-- High-vol No-Fly Zone (>30%) & Safe Unlock Zone (<30%) -->
          <rect x="${padL}" y="${topY}" width="${W - padL - padR}" height="${Math.max(0, y30 - topY).toFixed(1)}" fill="var(--danger, #ef4444)" opacity="0.065" />
          <rect x="${padL}" y="${y30.toFixed(1)}" width="${W - padL - padR}" height="${Math.max(0, botY - y30).toFixed(1)}" fill="var(--ok, #22c55e)" opacity="0.065" />

          <!-- V3.2 30% Unlock Threshold -->
          <g ${inspectAttrs({
            title: "30% 虚线 · V3.2 两融波动率生死红线",
            badge: "策略核心开关门槛",
            value: "Vol < 30% 解锁",
            tone: "accent",
            body: "V3.2 经过 40 年验证的铁律：QQQ 20 日年化波动 ≥ 30% 时方差拖累极重，强制 0% 防守；只有实测波动回落到这条红线下方，才允许重新动用两融杠杆。",
            note: "注意：期权预期低于 30% 是好兆头，但真金白银开仓必须等实测 Vol20 真跌破 30%",
          })}>
            <line x1="${padL}" y1="${y30.toFixed(1)}" x2="${W - padR}" y2="${y30.toFixed(1)}" stroke="transparent" stroke-width="12" />
            <line x1="${padL}" y1="${y30.toFixed(1)}" x2="${W - padR}" y2="${y30.toFixed(1)}" stroke="var(--accent, #38bdf8)" stroke-width="1.2" stroke-dasharray="4 3" opacity="0.88" />
          </g>
          <text x="${padL - 5}" y="${(y30 + 3).toFixed(1)}" text-anchor="end" fill="var(--accent, #38bdf8)" font-size="9" font-weight="700" font-family="var(--numbers)">30%</text>
          <text x="${padL - 5}" y="${(topY + 5).toFixed(1)}" text-anchor="end" fill="var(--muted)" font-size="8.5" font-family="var(--numbers)">${maxVol}%</text>
          <text x="${padL - 5}" y="${botY}" text-anchor="end" fill="var(--muted)" font-size="8.5" font-family="var(--numbers)">0%</text>

          <!-- Trajectory Lines -->
          <line x1="${x1}" y1="${y1.toFixed(1)}" x2="${x2}" y2="${y2.toFixed(1)}" stroke="var(--ink-2)" stroke-width="1.8" stroke-dasharray="4 3" opacity="0.75" />
          ${opt.ivQqq90 !== null ? `<line x1="${x2}" y1="${y2.toFixed(1)}" x2="${x3}" y2="${y3.toFixed(1)}" stroke="${opt.termInverted ? "var(--danger, #ef4444)" : "var(--ok, #22c55e)"}" stroke-width="2" opacity="0.85" />` : ""}

          <!-- Node 1: Realized Vol20 (Backward) -->
          ${opt.rv20 !== null ? `
          <g ${inspectAttrs({
            title: "左点 · QQQ 过去 20 日实测波动 (后视镜)",
            badge: opt.rv20 >= 30 ? "高波禁飞中" : "低波安全区",
            value: `实测 RV20 = ${opt.rv20.toFixed(1)}%`,
            tone: opt.rv20 >= 30 ? "danger" : "ok",
            body: `这是刚刚过去 20 个交易日已经真真切切发生过的市场剧烈摇晃程度${opt.rvWeekly !== null ? `（上周五周检读数 ${opt.rvWeekly.toFixed(1)}%）` : ""}。因为还在 30% 红线上方，V3.2 两融保持 0% 防守。`,
            note: "它是回头看过去 1 个月的风浪，不包含市场对未来的预期",
          })}>
            <circle cx="${x1}" cy="${y1.toFixed(1)}" r="14" fill="transparent" />
            <circle cx="${x1}" cy="${y1.toFixed(1)}" r="5.5" fill="${c1}" stroke="var(--card-solid)" stroke-width="1.8" />
            <text x="${x1}" y="${Math.max(topY + 9, y1 - 8).toFixed(1)}" text-anchor="middle" fill="${c1}" font-size="10.5" font-weight="800" font-family="var(--numbers)">${opt.rv20.toFixed(1)}%</text>
          </g>` : ""}

          <!-- Node 2: 30D Implied QQQ Vol (Forward) -->
          <g ${inspectAttrs({
            title: "中点 · 期权定价未来 30 天 QQQ 等效波动 (前视镜)",
            badge: opt.ivQqq30 < 30 ? "已回落至 30% 下方" : "期权仍看高波",
            value: `等效 IV30 ≈ ${opt.ivQqq30.toFixed(1)}%（VIX ${opt.vix.toFixed(1)}）`,
            tone: opt.ivQqq30 < 30 && !opt.termInverted ? "ok" : "warn",
            body: `由大盘 30 天期权恐慌指数 VIX（${opt.vix.toFixed(1)}）乘以纳指长期波动率弹性系数 1.25x 换算而来，代表华尔街期权交易员真金白银押注的未来 1 个月纳指预期风浪。`,
            note: opt.volSpread !== null ? `比过去 20 天实测波动${opt.volSpread < 0 ? `低了 ${Math.abs(opt.volSpread).toFixed(1)} 个百分点（期权在押注风浪退潮）` : `高出 +${opt.volSpread.toFixed(1)} 个百分点（含正常保险溢价）`}` : "",
          })}>
            <circle cx="${x2}" cy="${y2.toFixed(1)}" r="14" fill="transparent" />
            <circle cx="${x2}" cy="${y2.toFixed(1)}" r="5.8" fill="${c2}" stroke="var(--card-solid)" stroke-width="1.8" />
            <text x="${x2}" y="${(y2 > botY - 16 ? y2 - 9 : y2 + 16).toFixed(1)}" text-anchor="middle" fill="${c2}" font-size="10.5" font-weight="800" font-family="var(--numbers)">~${opt.ivQqq30.toFixed(1)}%</text>
          </g>

          <!-- Node 3: 90D Implied QQQ Vol (Term Structure) -->
          ${opt.ivQqq90 !== null ? `
          <g ${inspectAttrs({
            title: "右点 · 期权定价未来 3 个月波动 (VIX3M 期限结构)",
            badge: opt.termInverted ? "曲线倒挂 · 近月更慌" : "正向温和 · 未倒挂",
            value: `等效 IV3M ≈ ${opt.ivQqq90.toFixed(1)}%（VIX3M ${opt.vix3m.toFixed(1)}）`,
            tone: opt.termInverted ? "danger" : "accent",
            body: `对比 30 天 VIX（${opt.vix.toFixed(1)}）与 90 天 VIX3M（${opt.vix3m.toFixed(1)}），比值为 ${opt.ratio?.toFixed(3) ?? "—"}。${opt.termInverted ? "近月高于远月（倒挂）说明市场正在为眼前崩盘疯狂抢购保险，风险极高！" : "远月高于近月（正常 Contango 结构）说明期权市场并未陷入失控踩踏。"}`,
            note: opt.vvix !== null ? `二阶恐慌指数 VVIX = ${opt.vvix.toFixed(1)}（<100 属冷静受控）` : "",
          })}>
            <circle cx="${x3}" cy="${y3.toFixed(1)}" r="14" fill="transparent" />
            <circle cx="${x3}" cy="${y3.toFixed(1)}" r="5.2" fill="${c3}" stroke="var(--card-solid)" stroke-width="1.8" />
            <text x="${x3}" y="${Math.max(topY + 9, y3 - 8).toFixed(1)}" text-anchor="middle" fill="${c3}" font-size="10.5" font-weight="750" font-family="var(--numbers)">~${opt.ivQqq90.toFixed(1)}%</text>
          </g>` : ""}

          <!-- Bottom X Axis Labels -->
          <text x="${x1}" y="89" text-anchor="middle" fill="var(--muted)" font-size="9">过去 20日实测</text>
          <text x="${x2}" y="89" text-anchor="middle" fill="var(--ink-2)" font-size="9" font-weight="700">未来 30天期权</text>
          <text x="${x3}" y="89" text-anchor="middle" fill="var(--muted)" font-size="9">未来 90天期权</text>
        </svg>`;
    };

    const renderForwardLensSection = lens => {
      if (!lens || !lens.ready) return "";
      const val = lens.valuation;
      const opt = lens.options;
      const valCard = val ? `
        <article class="ev-lens-card tone-${val.tone}">
          <div class="ev-lens-card-head">
            <div>
              <span class="ev-lens-eyebrow">前视镜 ① · 供给侧基本面估值锚${mentorBtn("grinold_kroner")}</span>
              <h4>QQQ 未来 5 年供给侧合理年化期望</h4>
            </div>
            <span class="chip ${val.tone === "ok" ? "ok" : val.tone === "danger" ? "danger" : "plain"}">${val.regime}</span>
          </div>
          <div class="ev-lens-metrics">
            <div class="ev-lens-metric">
              <small>5年供给侧期望</small>
              <strong class="${val.expected5y >= 10 ? "pos" : val.expected5y < 6 ? "neg" : ""}">+${val.expected5y.toFixed(1)}%<em>/年</em></strong>
            </div>
            <div class="ev-lens-metric">
              <small>QQQ 前瞻 P/E</small>
              <strong>${val.fwdPe.toFixed(1)}x <em>${val.rank5y !== null ? `5年${val.rank5y.toFixed(1)}%` : ""}</em></strong>
            </div>
            <div class="ev-lens-metric">
              <small>${val.rf10y !== null ? "5Y ERP（减10Y美债）" : "前瞻盈利收益率"}</small>
              <strong class="${val.erp5y !== null ? (val.erp5y >= 5 ? "pos" : "mid") : ""}">${val.erp5y !== null ? `+${val.erp5y.toFixed(1)}%` : `${val.earningsYield.toFixed(2)}%`}<em>${val.rf10y !== null ? ` · 10Y ${val.rf10y.toFixed(2)}%` : ""}</em></strong>
            </div>
          </div>
          <div class="ev-lens-svg-box">${renderValuationSvg(val)}</div>
          <p class="ev-lens-opinion">${val.opinion}</p>
        </article>` : "";

      const optCard = opt ? `
        <article class="ev-lens-card tone-${opt.tone}">
          <div class="ev-lens-card-head">
            <div>
              <span class="ev-lens-eyebrow">前视镜 ② · 期权隐含曲面与 VRP${mentorBtn("option_vrp")}</span>
              <h4>期权大资金如何定价未来 1–3 个月风浪？</h4>
            </div>
            <span class="chip ${opt.tone === "ok" ? "ok" : opt.tone === "danger" ? "danger" : opt.tone === "warn" ? "warn" : "plain"}">${opt.regime}</span>
          </div>
          <div class="ev-lens-metrics">
            <div class="ev-lens-metric">
              <small>期权 30D QQQ 等效波动</small>
              <strong class="${opt.ivQqq30 < 30 ? "pos" : "neg"}">~${opt.ivQqq30.toFixed(1)}%<em>（VIX ${opt.vix.toFixed(1)}）</em></strong>
            </div>
            <div class="ev-lens-metric">
              <small>期限结构 VIX/VIX3M</small>
              <strong class="${opt.termInverted ? "neg" : "pos"}">${opt.ratio !== null ? opt.ratio.toFixed(3) : "—"}<em>${opt.termInverted ? " 倒挂" : " 未倒挂"}</em></strong>
            </div>
            <div class="ev-lens-metric">
              <small>二阶恐慌 VVIX</small>
              <strong class="${opt.vvix !== null && opt.vvix >= 115 ? "neg" : opt.vvix !== null && opt.vvix < 100 ? "pos" : ""}">${opt.vvix !== null ? opt.vvix.toFixed(1) : "—"}<em>${opt.vvix !== null ? (opt.vvix < 100 ? " 冷静" : opt.vvix < 115 ? " 警惕" : " 恐慌") : ""}</em></strong>
            </div>
          </div>
          <div class="ev-lens-svg-box">${renderOptionCurveSvg(opt)}</div>
          <p class="ev-lens-opinion">${opt.opinion}</p>
        </article>` : "";

      return `
        <section class="ev-forward-lens" aria-label="市场前瞻定价前视镜">
          <div class="ev-forward-lens-head">
            <span class="ev-lens-section-title">
              <strong>市场前瞻定价 · 双轨前视镜（What is Priced In）</strong>
              ${mentorBtn("forward_lens")}
            </span>
            <span class="ev-lens-section-sub">先看市场今天已经定价了什么（估值 + 期权），再对照下方 40 年历史动态期望</span>
          </div>
          <div class="ev-lens-grid">${valCard}${optCard}</div>
        </section>`;
    };

    const renderKellyCurveSvg = km => {
      const W = 540, H = 178;
      const pad = {top: 32, right: 20, bottom: 26, left: 42};
      const plotW = W - pad.left - pad.right;
      const plotH = H - pad.top - pad.bottom;

      const allG = km.curve.map(pt => pt.g);
      const rawMax = Math.max(12, ...allG);
      const rawMin = Math.min(-6, ...allG);
      const maxY = Math.ceil((rawMax + 3) / 5) * 5;
      const minY = Math.floor((rawMin - 3) / 5) * 5;
      const xOf = mp => pad.left + (Math.max(0, Math.min(150, mp)) / 150) * plotW;
      const yOf = g => pad.top + ((maxY - Math.max(minY, Math.min(maxY, g))) / (maxY - minY)) * plotH;
      const yZero = yOf(0);

      const lineD = km.curve.map((pt, i) => `${i === 0 ? "M" : "L"}${xOf(pt.marginPct).toFixed(1)},${yOf(pt.g).toFixed(1)}`).join(" ");
      const areaD = `${lineD} L${xOf(150).toFixed(1)},${yZero.toFixed(1)} L${xOf(0).toFixed(1)},${yZero.toFixed(1)} Z`;

      // Horizontal ticks
      const spanY = maxY - minY;
      const stepY = spanY > 45 ? 15 : spanY > 28 ? 10 : 5;
      let yGrid = "";
      for (let v = Math.ceil(minY / stepY) * stepY; v <= maxY; v += stepY) {
        const ty = yOf(v).toFixed(1);
        yGrid += `<line x1="${pad.left}" y1="${ty}" x2="${W - pad.right}" y2="${ty}" stroke="${v === 0 ? "var(--ink-2)" : "var(--line)"}" stroke-width="${v === 0 ? 1.2 : 0.75}" stroke-dasharray="${v === 0 ? "" : "3 3"}" opacity="${v === 0 ? 0.78 : 0.55}" />`;
        yGrid += `<text x="${pad.left - 6}" y="${(Number(ty) + 3.5).toFixed(1)}" text-anchor="end" fill="${v === 0 ? "var(--ink-2)" : "var(--muted)"}" font-size="9.2" font-weight="${v === 0 ? 700 : 500}" font-family="var(--numbers)">${v > 0 ? "+" : ""}${v}%</text>`;
      }

      // Half-Kelly Safe Zone Backdrop
      const safeX = xOf(Math.min(150, km.halfKellyMarginPct));
      const safeAnchor = safeX > W - pad.right - 72 ? "end" : (safeX < pad.left + 72 ? "start" : "middle");
      const safeLblX = safeAnchor === "end" ? safeX - 5 : (safeAnchor === "start" ? safeX + 5 : safeX);
      const safeBand = km.halfKellyMarginPct >= 3
        ? `<g ${inspectAttrs({
            title: "绿色安全带 · 贝叶斯半凯利安全融资区间",
            badge: `理论半凯利上限 ${km.halfKellyMarginPct.toFixed(0)}%`,
            value: `0% ~ ${km.safeCapPct}%（受 75% 硬上限约束）`,
            tone: "ok",
            body: `在当前波动率 ${km.volPct.toFixed(1)}% 下，全凯利理论最高总敞口为 ${km.fullKellyL.toFixed(2)}x（融资 ${km.fullKellyMarginPct.toFixed(0)}%）。机构按 50% 半凯利打折留出防估计误差安全带，绿色区域内属于风险收益比最舒适的复利加速区。`,
            note: "即使半凯利超过 75%，实盘仍严守 V3.2 的 65%/75% 封顶红线",
          })}>
            <rect x="${pad.left}" y="${pad.top}" width="${Math.max(2, safeX - pad.left).toFixed(1)}" height="${plotH}" fill="var(--ok, #22c55e)" opacity="0.095" />
            <line x1="${safeX.toFixed(1)}" y1="${pad.top}" x2="${safeX.toFixed(1)}" y2="${H - pad.bottom}" stroke="var(--ok, #22c55e)" stroke-width="1.2" stroke-dasharray="3 2.5" opacity="0.82" />
            <text x="${safeLblX.toFixed(1)}" y="${pad.top - 6}" text-anchor="${safeAnchor}" fill="var(--ok, #22c55e)" font-size="9.2" font-weight="740" font-family="var(--numbers)">半凯利安全线 ${km.halfKellyMarginPct.toFixed(0)}%</text>
          </g>`
        : `<g ${inspectAttrs({
            title: "高波警报 · 半凯利安全融资上限已压缩至 0%",
            badge: "方差税吞噬复利",
            value: `全凯利敞口仅 ${km.fullKellyL.toFixed(2)}x`,
            tone: "danger",
            body: `当前波动率高达 ${km.volPct.toFixed(1)}%，理论全凯利已低于 1.0x 纯现货——意味着任何比例的融资都在倒贴杠杆方差税，数学最优融资就是 0%。`,
          })}>
            <text x="${pad.left + 4}" y="${pad.top - 6}" fill="var(--danger, #ef4444)" font-size="9.3" font-weight="750">⚠ 高波下安全融资上限 = 0%（加杠杆即倒亏复利）</text>
          </g>`;

      // Interactive 4 V3.2 tier markers (stagger label positions for 65% & 75% to avoid collision)
      const tierDots = km.tiers.map(t => {
        const cx = xOf(t.marginPct);
        const cy = yOf(t.g);
        const dotColor = t.marginPct === 0
          ? "var(--accent, #38bdf8)"
          : (!t.beatsBase ? "var(--danger, #ef4444)" : (t.inHalfKelly ? "var(--ok, #22c55e)" : "var(--warn, #f59e0b)"));
        const dotTone = t.marginPct === 0 ? "accent" : (!t.beatsBase ? "danger" : (t.inHalfKelly ? "ok" : "warn"));
        const lblDx = t.marginPct === 65 ? -10 : (t.marginPct === 75 ? 14 : 0);
        const lblDy = t.marginPct === 75 ? 16 : -10;
        const lblY = Math.max(pad.top + 10, Math.min(H - pad.bottom - 5, cy + lblDy));
        const deltaStr = t.marginPct === 0 ? "纯底仓基准" : `相对纯底仓 ${t.deltaVsBase >= 0 ? "+" : ""}${t.deltaVsBase.toFixed(1)} pp/年`;
        const bodyTxt = `名义放大收益 +${t.gross.toFixed(1)}% − 融资利息 −${t.interest.toFixed(1)}% − 杠杆方差税 −${t.drag.toFixed(1)}% = 净几何复利 ${t.g >= 0 ? "+" : ""}${t.g.toFixed(1)}%/年。${t.marginPct === 0 ? "这是 0 负债底仓的基准复利线。" : (t.beatsBase ? `在此波动下比纯现货多复利 +${t.deltaVsBase.toFixed(1)} 个百分点/年。` : `警告：方差税已彻底吞没增益，比死拿现货反而倒亏 ${Math.abs(t.deltaVsBase).toFixed(1)} 个百分点/年！`)}`;
        return `
          <g ${inspectAttrs({
            title: `${t.name}（总敞口 ${t.L.toFixed(2)}x · ${t.role}）`,
            badge: deltaStr,
            value: `净几何复利 ${t.g >= 0 ? "+" : ""}${t.g.toFixed(1)}% / 年`,
            tone: dotTone,
            body: bodyTxt,
            note: `波动率 ${km.volPct.toFixed(1)}% · 融合漂移 μ=${km.muPct}% · 年息 ${km.ratePct}%`,
          })}>
            <line x1="${cx.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${H - pad.bottom}" stroke="${dotColor}" stroke-width="0.9" stroke-dasharray="2 2" opacity="0.45" />
            <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="13" fill="transparent" />
            <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="5.2" fill="${dotColor}" stroke="var(--card-solid)" stroke-width="1.8" />
            <text x="${(cx + lblDx).toFixed(1)}" y="${lblY.toFixed(1)}" text-anchor="middle" fill="${dotColor}" font-size="9.6" font-weight="780" font-family="var(--numbers)">${t.g >= 0 ? "+" : ""}${t.g.toFixed(1)}%</text>
          </g>`;
      }).join("");

      const xLabels = [0, 35, 65, 75, 100, 150].map(mp =>
        `<text x="${xOf(mp).toFixed(1)}" y="${H - 7}" text-anchor="middle" fill="${mp === 0 || mp === 35 || mp === 65 || mp === 75 ? "var(--ink-2)" : "var(--muted)"}" font-size="9" font-weight="${mp === 65 || mp === 75 ? 700 : 500}" font-family="var(--numbers)">${mp}%</text>`
      ).join("");

      return `
        <svg class="ev-kelly-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="两融几何复利增长曲线 g(L) 与半凯利安全带">
          <defs>
            <clipPath id="ev-kelly-pos"><rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${Math.max(0, yZero - pad.top).toFixed(1)}" /></clipPath>
            <clipPath id="ev-kelly-neg"><rect x="${pad.left}" y="${yZero.toFixed(1)}" width="${plotW}" height="${Math.max(0, H - pad.bottom - yZero).toFixed(1)}" /></clipPath>
            <linearGradient id="ev-kelly-grad-pos" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="var(--ok, #22c55e)" stop-opacity="0.34" />
              <stop offset="100%" stop-color="var(--ok, #22c55e)" stop-opacity="0.03" />
            </linearGradient>
            <linearGradient id="ev-kelly-grad-neg" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="var(--danger, #ef4444)" stop-opacity="0.06" />
              <stop offset="100%" stop-color="var(--danger, #ef4444)" stop-opacity="0.38" />
            </linearGradient>
          </defs>
          <text x="${W - pad.right}" y="11" text-anchor="end" fill="var(--muted)" font-size="8.6" font-family="var(--numbers)">g(L)=Lμ−(L−1)r−½L²σ² · μ=${km.muPct}% · r=${km.ratePct}%</text>
          ${yGrid}
          ${safeBand}
          <path d="${areaD}" fill="url(#ev-kelly-grad-pos)" clip-path="url(#ev-kelly-pos)" pointer-events="none" />
          <path d="${areaD}" fill="url(#ev-kelly-grad-neg)" clip-path="url(#ev-kelly-neg)" pointer-events="none" />
          <path d="${lineD}" fill="none" stroke="var(--ink)" stroke-width="2" stroke-opacity="0.88" pointer-events="none" />
          ${tierDots}
          ${xLabels}
        </svg>`;
    };

    const renderKellySection = km => {
      const chipTone = km.tone === "ok" ? "ok" : km.tone === "danger" ? "danger" : "warn";
      return `
        <section class="ev-kelly-panel tone-${km.tone}" aria-label="账户 A 两融几何复利护身符与实时分数凯利安全仪">
          <div class="ev-kelly-head">
            <div class="ev-kelly-title-group">
              <span class="ev-lens-eyebrow">账户 A 两融专属护身符 · 遍历性几何复利 g(L) 与分数凯利${mentorBtn("ergodicity_drag")}${mentorBtn("fractional_kelly")}</span>
              <h4>不同波动风浪下，哪一档融资才真能帮你多复利？</h4>
            </div>
            <div class="ev-kelly-switches" role="group" aria-label="波动率情景一键切换对比">
              <button type="button" class="ev-kelly-sw ${km.scenario === "live" ? "is-active" : ""}" data-kelly-sc="live">今日实盘 (${km.liveVolPct.toFixed(1)}%)</button>
              <button type="button" class="ev-kelly-sw ${km.scenario === "option" ? "is-active" : ""}" data-kelly-sc="option">期权前瞻 (~${km.optVolPct.toFixed(1)}%)</button>
              <button type="button" class="ev-kelly-sw ${km.scenario === "calm" ? "is-active" : ""}" data-kelly-sc="calm">顺风低波 (${km.calmVolPct.toFixed(0)}%)</button>
              <span class="chip ${chipTone}">${km.statusBadge}</span>
            </div>
          </div>
          <div class="ev-kelly-body">
            <div class="ev-kelly-chart-box">
              ${renderKellyCurveSvg(km)}
              <div class="ev-kelly-chart-foot">
                <span>纪律边界：本仪仅守 Vol≥30% 禁开闸门，40 年实证确认 &lt;30% 解锁后死守固定 65/75 优于动态调仓</span>
                <span>悬停或点击圆点看账本</span>
              </div>
            </div>
            <div class="ev-kelly-side">
              <div class="ev-kelly-kpis">
                <div>
                  <small>当前模拟波动 σ</small>
                  <strong class="${km.volPct >= 30 ? "neg" : "pos"}">${km.volPct.toFixed(1)}%</strong>
                </div>
                <div>
                  <small>理论全凯利敞口</small>
                  <strong>${km.fullKellyL.toFixed(2)}x</strong>
                </div>
                <div>
                  <small>半凯利安全融资</small>
                  <strong class="${km.safeCapPct === 0 ? "neg" : km.safeCapPct < 65 ? "mid" : "pos"}">${km.safeCapPct}%</strong>
                </div>
              </div>
              <table class="ev-kelly-table">
                <thead>
                  <tr><th>V3.2 档位</th><th>方差税</th><th>净复利 g(L)</th><th>相对纯底仓</th></tr>
                </thead>
                <tbody>
                  ${km.tiers.map(t => {
                    const gCls = t.g >= 0 ? "pos" : "neg";
                    const dCls = t.marginPct === 0 ? "" : (t.deltaVsBase > 0 ? "pos" : "neg");
                    const dTxt = t.marginPct === 0 ? "基准" : `${t.deltaVsBase >= 0 ? "+" : ""}${t.deltaVsBase.toFixed(1)} pp`;
                    return `<tr class="${t.marginPct === 0 ? "is-base" : (!t.beatsBase ? "is-bad" : "")}">
                      <td><strong>${t.name}</strong></td>
                      <td class="neg">−${t.drag.toFixed(1)}%</td>
                      <td class="${gCls}"><strong>${t.g >= 0 ? "+" : ""}${t.g.toFixed(1)}%</strong></td>
                      <td class="${dCls}">${dTxt}</td>
                    </tr>`;
                  }).join("")}
                </tbody>
              </table>
              <p class="ev-kelly-verdict">${km.cioVerdict}</p>
            </div>
          </div>
        </section>`;
    };

    host.innerHTML = `
      <div class="ev-radar-head">
        <div class="ev-radar-title-group">
          <span class="account-eyebrow-tag">机构统计 2.3 · 前视镜定价 × 马氏连续核 RBP × 几何凯利 g(L)</span>
          <h3 class="ev-radar-title">
            三账户动态概率全景雷达
            ${mentorBtn("dist_curve", "2.3 全景雷达使用指南（所有小问号与图形均可悬停/点击）")}
          </h3>
          ${evPreviewOptionA ? `<span class="chip warn">正在预演：QQQ 涨至 +14% 触发选项 A 高位半档提示</span>` : ""}
        </div>
        <div class="ev-radar-links">
          <button type="button" class="ev-radar-pill-btn ${evPreviewOptionA ? "is-active" : ""}" id="ev-radar-preview-opt-a">${evPreviewOptionA ? "退出高位预演" : "预演选项 A (+14%)"}</button>
          <a class="ev-radar-pill-link" href="#v3-backtest" data-target-tab="strategy" data-v3-deep="funding">71轮右尾瀑布 ↓</a>
          <a class="ev-radar-pill-link" href="#market-analogs" data-target-tab="analogs">历史拟合点阵 ↓</a>
          <a class="ev-radar-pill-link" href="#decision-journal-hub" data-target-tab="review">决策复盘本 ↗</a>
          <button type="button" class="ev-radar-pill-btn" id="ev-radar-open-memo">例会一页纸 ↗</button>
        </div>
      </div>
      <div class="ev-cio-banner tone-${cioBrief.tone}">
        <div class="ev-cio-banner-head">
          <div class="ev-cio-banner-title">
            <span class="ev-cio-role-tag">首席参谋本周总判</span>
            <strong>${cioBrief.headline}</strong>
            ${mentorBtn("cio_brief")}
          </div>
          <span class="chip ${cioBrief.tone === "ok" ? "ok" : cioBrief.tone === "warn" ? "warn" : "plain"}">${cioBrief.badge}</span>
        </div>
        <div class="ev-cio-banner-body">
          <p><strong>当下所处水平：</strong>${cioBrief.levelSummary}</p>
          <p><strong>我的解读与建议：</strong>${cioBrief.advice}</p>
        </div>
      </div>
      ${renderForwardLensSection(forwardLens)}
      <div class="ev-radar-grid">
        ${cards.map(renderCard).join("")}
      </div>
      ${renderKellySection(kellyModel)}
      ${analogLine ? `<div class="ev-radar-foot"><span><strong>历史拟合马氏连续核联动（30年 OOS 验证）：</strong>${analogLine}</span><a href="#market-analogs" data-target-tab="analogs">展开马氏可靠度与尾部回撤体检 →</a></div>` : ""}
    `;

    const optBtn = host.querySelector("#ev-radar-preview-opt-a");
    if (optBtn) {
      optBtn.addEventListener("click", () => {
        evPreviewOptionA = !evPreviewOptionA;
        renderHomeEvRadar(host, lastEvRadarSnap);
      });
    }
    const memoBtn = host.querySelector("#ev-radar-open-memo");
    if (memoBtn) {
      memoBtn.addEventListener("click", () => openIcMemo());
    }
    host.querySelectorAll(".ev-kelly-sw[data-kelly-sc]").forEach(btn => {
      btn.addEventListener("click", () => {
        kellyScenario = btn.dataset.kellySc || "live";
        renderHomeEvRadar(host, lastEvRadarSnap);
      });
    });
    renderDecisionJournal(lastEvRadarSnap);
  }

  // ---------- Decision Journal UI Controller ----------
  const journalUiState = {
    asset: "QQQ",
    adherence: "follow",
    userProb: 65,
    demoMode: false,
    feedback: "",
  };

  function loadStoredJournal() {
    try {
      const raw = window.wealthVault ? window.wealthVault.getItem(JOURNAL_STORAGE_KEY) : localStorage.getItem(JOURNAL_STORAGE_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr.filter(x => x && typeof x.date === "string" && x.asset) : [];
    } catch {
      return [];
    }
  }

  function saveStoredJournal(list) {
    try {
      if (window.wealthVault) window.wealthVault.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(list));
      else localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(list));
      return true;
    } catch {
      return false;
    }
  }

  function renderJournalCalibrationSvg(evalRes) {
    const W = 440, H = 136;
    const d = evalRes.discipline;
    const c = evalRes.calibration;
    const esc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const inspect = (title, badge, val, tone, body, note) =>
      `class="wg-inspectable" tabindex="0" data-inspect-title="${esc(title)}" data-inspect-badge="${esc(badge)}" data-inspect-value="${esc(val)}" data-inspect-tone="${esc(tone)}" data-inspect-body="${esc(body)}" data-inspect-note="${esc(note)}"`;

    // Left half (x 8..212): Discipline avg return bars (Follow vs Override)
    const fVal = d.followAvgRet;
    const oVal = d.overrideAvgRet;
    const maxAbs = Math.max(12, Math.abs(fVal || 0), Math.abs(oVal || 0));
    const zeroX = 106;
    const barScale = 50 / maxAbs;
    const barRect = (val, y, col, label, title, body) => {
      if (val === null) {
        return `<text x="10" y="${y + 11}" fill="var(--muted)" font-size="10">${label}</text><text x="${zeroX}" y="${y + 11}" fill="var(--muted)" font-size="9.5">暂无已兑现样本</text>`;
      }
      const w = Math.max(4, Math.abs(val) * barScale);
      const x = val >= 0 ? zeroX : zeroX - w;
      const lblX = val >= 0 ? zeroX + w + 5 : zeroX + 5;
      return `<g ${inspect(title, "纪律盈亏归因", `${val >= 0 ? "+" : ""}${val.toFixed(1)}%`, val >= 0 ? "ok" : "danger", body, "按已满 60 日（不足则满 20 日）真实收盘价自动结算")}>
        <rect x="8" y="${y - 2}" width="204" height="22" fill="transparent" />
        <text x="10" y="${y + 11}" fill="var(--ink-2)" font-size="10" font-weight="650">${label}</text>
        <rect x="${x.toFixed(1)}" y="${y}" width="${w.toFixed(1)}" height="15" rx="3" fill="${col}" fill-opacity="0.86" />
        <text x="${lblX.toFixed(1)}" y="${y + 11.5}" text-anchor="start" fill="${col}" font-size="9.8" font-weight="780" font-family="var(--numbers)">${val >= 0 ? "+" : ""}${val.toFixed(1)}%</text>
      </g>`;
    };

    // Right half (x 234..436): Brier Score bars (0.00 -> 0.35, shorter is better!)
    const bsBar = (val, y, col, label, title, body) => {
      const bx0 = 294;
      if (val === null) {
        return `<text x="234" y="${y + 10}" fill="var(--muted)" font-size="9.8">${label}</text><text x="${bx0}" y="${y + 10}" fill="var(--muted)" font-size="9.5">待满20日评分</text>`;
      }
      const w = Math.min(96, Math.max(6, (val / 0.35) * 96));
      return `<g ${inspect(title, "Brier 越低越准", `BS = ${val.toFixed(3)}`, val <= 0.20 ? "ok" : val <= 0.25 ? "warn" : "danger", body, "0.00 = 完美神算，0.25 = 盲猜抛硬币")}>
        <rect x="230" y="${y - 2}" width="206" height="19" fill="transparent" />
        <text x="234" y="${y + 10.5}" fill="var(--ink-2)" font-size="9.8" font-weight="650">${label}</text>
        <rect x="${bx0}" y="${y}" width="${w.toFixed(1)}" height="13" rx="3" fill="${col}" fill-opacity="0.86" />
        <text x="${(bx0 + w + 5).toFixed(1)}" y="${y + 10.5}" fill="${col}" font-size="9.8" font-weight="780" font-family="var(--numbers)">${val.toFixed(3)}</text>
      </g>`;
    };
    const coinX = (294 + (0.25 / 0.35) * 96).toFixed(1);

    return `
      <svg class="dj-chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="纪律盈亏归因与 Brier Score 概率校准双图">
        <text x="10" y="16" fill="var(--ink)" font-size="10.5" font-weight="740">① 遵照 vs 手动偏离（真实均回报）</text>
        <line x1="${zeroX}" y1="26" x2="${zeroX}" y2="112" stroke="var(--line-strong, var(--line))" stroke-width="1.2" />
        ${barRect(fVal, 36, "var(--ok, #22c55e)", "遵照系统", "严格遵照系统纪律", `已兑现 ${d.followCount} 笔中遵照系统执行的平均真实回报为 ${fVal !== null ? (fVal >= 0 ? "+" : "") + fVal + "%" : "—"}。`)}
        ${barRect(oVal, 74, "var(--danger, #ef4444)", "手动偏离", "手动违背/偏离纪律", `已兑现手动偏离记录的平均真实回报为 ${oVal !== null ? (oVal >= 0 ? "+" : "") + oVal + "%" : "—"}。对照遵照系统即可一眼看出手痒到底值不值。`)}
        <text x="${zeroX}" y="126" text-anchor="middle" fill="var(--muted)" font-size="8.8" font-family="var(--numbers)">0% 盈亏线</text>

        <line x1="220" y1="12" x2="220" y2="126" stroke="var(--line)" stroke-dasharray="3 3" />
        <text x="234" y="16" fill="var(--ink)" font-size="10.5" font-weight="740">② 概率校准 Brier（越短越准）</text>
        <line x1="${coinX}" y1="26" x2="${coinX}" y2="112" stroke="var(--warn, #f59e0b)" stroke-width="1.1" stroke-dasharray="2.5 2.5" opacity="0.7" />
        ${bsBar(c.userBrier, 32, "var(--accent, #38bdf8)", "我的主观", "个人主观判断 Brier Score", `根据你每次记录的主观上涨把握度与真实涨跌自动核算。当前命中率 ${c.userHitPct !== null ? c.userHitPct + "%" : "—"}。`)}
        ${bsBar(c.mahalBrier, 62, "var(--ok, #22c55e)", "马氏连续核", "马氏连续核 Brier Score", `同期自动存档的 State Street 马氏连续核胜率打分。当前命中率 ${c.mahalHitPct !== null ? c.mahalHitPct + "%" : "—"}。`)}
        ${bsBar(c.baseBrier, 92, "var(--muted)", "历史基准率", "40 年历史基准率 Brier Score", "永远无脑押长期历史平均胜率得到的基线分数；任何预测若长期差于此线，说明正在过度自信。")}
        <text x="${coinX}" y="126" text-anchor="middle" fill="var(--warn, #f59e0b)" font-size="8.6" font-family="var(--numbers)">0.25 抛硬币线</text>
      </svg>`;
  }

  function renderDecisionJournal(snapshot) {
    const host = document.getElementById("v2-decision-journal-root");
    if (!host) return;
    const snap = snapshot || window.qqqmV3Helpers?.snapshotForSummary(window.wealthGuideV2) || window.wealthGuideV2 || {};
    const seriesMap = extractPriceSeriesMap(snap);
    const liveSnap = buildDecisionSnapshot(snap, window.wealthGuideAnalogs, journalUiState.asset);
    const stored = loadStoredJournal();
    const activeEntries = journalUiState.demoMode ? buildDemoJournalEntries(seriesMap) : stored;
    const evalRes = evaluateJournalEntries(activeEntries, seriesMap);
    const d = evalRes.discipline;
    const c = evalRes.calibration;

    const esc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const mentorBtn = (key, title) => (typeof window !== "undefined" && typeof window.makeMentorTipHtml === "function")
      ? window.makeMentorTipHtml(key, title)
      : "";
    const adhBadge = a => (
      a === "follow" ? `<span class="dj-adh is-follow">✓ 遵照系统</span>`
      : a === "tweak" ? `<span class="dj-adh is-tweak">~ 轻度微调</span>`
      : `<span class="dj-adh is-override">✕ 手动偏离</span>`
    );
    const fmtCell = (ret, pend) => {
      if (ret !== null) {
        const cls = ret > 0 ? "pos" : ret < 0 ? "neg" : "";
        return `<strong class="${cls}">${ret > 0 ? "+" : ""}${ret.toFixed(1)}%</strong>`;
      }
      return `<span class="dj-pending">差 ${pend} 日</span>`;
    };

    host.innerHTML = `
      <div class="dj-shell">
        <div class="dj-head">
          <div class="dj-head-left">
            <span class="account-eyebrow-tag">自我进化闭环 · 桥水纪律账本 × 超预测 Brier Score</span>
            <h2 id="decision-journal-heading">
              实盘周度决策日志 &amp; 事后自动打分复盘本
              ${mentorBtn("decision_journal")}${mentorBtn("brier_calibration")}
            </h2>
            <p>5 秒记录本周操作与主观把握度；满 20 / 60 / 120 交易日后自动拉取本机真实行情结算盈亏，专治“事后美化记忆”与“手痒违背纪律”。</p>
          </div>
          <div class="dj-toolbar">
            <button type="button" class="ev-radar-pill-btn ${journalUiState.demoMode ? "is-active" : ""}" id="dj-toggle-demo">${journalUiState.demoMode ? "返回我的真实账本" : "预览示范账本（真实行情算分）"}</button>
            <button type="button" class="ev-radar-pill-btn" id="dj-copy-md">复制 Markdown</button>
            <button type="button" class="ev-radar-pill-btn" id="dj-export-json">导出备份</button>
            <label class="ev-radar-pill-btn dj-import-label" for="dj-import-file">导入恢复<input type="file" id="dj-import-file" accept=".json" hidden></label>
          </div>
        </div>

        ${journalUiState.demoMode ? `<div class="dj-demo-banner">当前正在预览 <strong>6 笔真实历史行情示范账本</strong>（已自动回填 QQQ / SMH 真实涨跌与 Brier 打分），绝不会覆盖或污染你的本地真实记录。</div>` : ""}

        <div class="dj-top-grid">
          <!-- Left: 5-second Decision Recorder -->
          <section class="dj-card dj-form-card" aria-label="快速记录本周决策">
            <div class="dj-card-head">
              <strong>① 5 秒记账 · 自动抓取今日快照</strong>
              <div class="dj-asset-switch" role="group" aria-label="选择记录标的">
                <button type="button" class="dj-seg-btn ${journalUiState.asset === "QQQ" ? "is-active" : ""}" data-dj-asset="QQQ">账户 A · QQQ</button>
                <button type="button" class="dj-seg-btn ${journalUiState.asset === "SMH" ? "is-active" : ""}" data-dj-asset="SMH">账户 B · SMH</button>
              </div>
            </div>
            <div class="dj-snap-strip">
              <div><small>基准收盘</small><strong>${esc(liveSnap.date)} · ${liveSnap.asset === "SMH" ? "$" : ""}${liveSnap.price ?? "—"}</strong></div>
              <div><small>马氏核 120d 胜率</small><strong>${liveSnap.mahalWr120 ?? "—"}%${liveSnap.mahalTurbPct !== null ? ` · 动荡${liveSnap.mahalTurbPct.toFixed(0)}%` : ""}</strong></div>
              <div class="dj-snap-full"><small>当前系统建议</small><strong>${esc(liveSnap.systemSignal)}</strong></div>
            </div>
            <div class="dj-field">
              <label>我的实际执行纪律</label>
              <div class="dj-adh-group" role="group" aria-label="选择执行纪律">
                <button type="button" class="dj-adh-btn is-follow ${journalUiState.adherence === "follow" ? "is-active" : ""}" data-dj-adh="follow">✓ 严格遵照系统</button>
                <button type="button" class="dj-adh-btn is-tweak ${journalUiState.adherence === "tweak" ? "is-active" : ""}" data-dj-adh="tweak">~ 轻度微调</button>
                <button type="button" class="dj-adh-btn is-override ${journalUiState.adherence === "override" ? "is-active" : ""}" data-dj-adh="override">✕ 手动偏离纪律</button>
              </div>
            </div>
            <div class="dj-field">
              <label>我主观认为未来 3–6 月上涨的把握度（用于事后算 Brier Score）</label>
              <div class="dj-prob-group" role="group" aria-label="主观上涨把握度">
                ${[25, 40, 55, 65, 75, 85].map(p => `<button type="button" class="dj-prob-btn ${journalUiState.userProb === p ? "is-active" : ""}" data-dj-prob="${p}">${p}%</button>`).join("")}
              </div>
            </div>
            <div class="dj-field">
              <label for="dj-note-input">本周操作与心态备注（一句话，给 3 个月后的自己看）</label>
              <input type="text" id="dj-note-input" class="dj-note-input" maxlength="160" placeholder="例：估值很便宜手痒想加 35%，但看了 g(L) 方差税曲线忍住保持 0%..." />
            </div>
            <div class="dj-form-foot">
              <button type="button" class="dj-save-btn" id="dj-save-btn">一键存档本周决策（存入本机）</button>
              <span class="dj-feedback" id="dj-feedback" role="status">${esc(journalUiState.feedback)}</span>
            </div>
          </section>

          <!-- Right: Ex-Post Auto-Scoring Dashboard -->
          <section class="dj-card dj-score-card" aria-label="事后自动打分与纪律账本">
            <div class="dj-card-head">
              <strong>② 事后自动打分总览（${journalUiState.demoMode ? "示范账本" : `真实存档 ${d.total} 笔`}）</strong>
              <span class="chip ${evalRes.reviewTone === "ok" ? "ok" : evalRes.reviewTone === "danger" ? "danger" : evalRes.reviewTone === "warn" ? "warn" : "plain"}">已结算 ${evalRes.scoredCount} · 跟踪 ${evalRes.pendingCount}</span>
            </div>
            <div class="dj-kpi-grid">
              <div>
                <small>纪律遵守率</small>
                <strong class="${d.followRatePct !== null ? (d.followRatePct >= 75 ? "pos" : d.followRatePct < 55 ? "neg" : "mid") : ""}">${d.followRatePct !== null ? d.followRatePct + "%" : "—"}</strong>
                <em>遵照 ${d.followCount} / 偏离 ${d.overrideCount}</em>
              </div>
              <div>
                <small>偏离纪律盈亏差</small>
                <strong class="${d.overrideAlpha !== null ? (d.overrideAlpha < 0 ? "neg" : "pos") : ""}">${d.overrideAlpha !== null ? `${d.overrideAlpha >= 0 ? "+" : ""}${d.overrideAlpha} pp` : "待对照"}</strong>
                <em>偏离 − 遵照均回报</em>
              </div>
              <div>
                <small>我的主观 Brier</small>
                <strong class="${c.userBrier !== null ? (c.userBrier <= 0.20 ? "pos" : c.userBrier > 0.25 ? "neg" : "mid") : ""}">${c.userBrier !== null ? c.userBrier.toFixed(3) : "—"}</strong>
                <em>命中率 ${c.userHitPct !== null ? c.userHitPct + "%" : "待满20日"}</em>
              </div>
              <div>
                <small>马氏连续核 Brier</small>
                <strong class="${c.mahalBrier !== null ? (c.mahalBrier <= 0.20 ? "pos" : "mid") : ""}">${c.mahalBrier !== null ? c.mahalBrier.toFixed(3) : "—"}</strong>
                <em>基准线 ${c.baseBrier !== null ? c.baseBrier.toFixed(3) : "—"}</em>
              </div>
            </div>
            <div class="dj-chart-box">
              ${renderJournalCalibrationSvg(evalRes)}
            </div>
            <p class="dj-cio-review"><strong>首席参谋复盘：</strong>${esc(evalRes.cioReview)}</p>
          </section>
        </div>

        <!-- Bottom: Ex-Post Ledger Table -->
        <div class="dj-table-card">
          <div class="dj-table-head">
            <strong>③ 逐笔实盘追踪与自动回填账本</strong>
            <span>每当行情刷新，系统自动按 +20 / +60 / +120 交易日真实收盘价结算每一笔决策</span>
          </div>
          ${evalRes.entries.length ? `
          <div class="dj-table-wrap">
            <table class="dj-table">
              <thead>
                <tr>
                  <th>日期 &amp; 标的</th>
                  <th>执行纪律</th>
                  <th>当时系统建议</th>
                  <th>主观 / 马氏把握</th>
                  <th>最新跟踪</th>
                  <th>+20日</th>
                  <th>+60日</th>
                  <th>+120日</th>
                  <th>操作与心态备注</th>
                  ${journalUiState.demoMode ? "" : "<th>操作</th>"}
                </tr>
              </thead>
              <tbody>
                ${evalRes.entries.map(e => `
                  <tr>
                    <td class="dj-col-date"><strong>${esc(e.date)}</strong><small>${esc(e.asset)} · ${e.asset === "SMH" ? "$" : ""}${e.entryPrice ?? "—"}</small></td>
                    <td>${adhBadge(e.adherence)}</td>
                    <td class="dj-col-sig">${esc(e.systemSignal)}</td>
                    <td class="dj-col-num"><strong>${e.userProb}%</strong> <small>/ ${Math.round(e.mahalProb || 0)}%</small></td>
                    <td class="dj-col-num">${e.retLatest !== null ? `<strong class="${e.retLatest >= 0 ? "pos" : "neg"}">${e.retLatest >= 0 ? "+" : ""}${e.retLatest.toFixed(1)}%</strong><small>${e.daysElapsed}日</small>` : "当日"}</td>
                    <td class="dj-col-num">${fmtCell(e.ret20, e.pending20)}</td>
                    <td class="dj-col-num">${fmtCell(e.ret60, e.pending60)}</td>
                    <td class="dj-col-num">${fmtCell(e.ret120, e.pending120)}</td>
                    <td class="dj-col-note">${esc(e.note || "—")}</td>
                    ${journalUiState.demoMode ? "" : `<td><button type="button" class="dj-del-btn" data-dj-del="${esc(e.id)}" aria-label="删除记录">删</button></td>`}
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>` : `
          <div class="dj-empty">
            还没有你的本地真实决策记录。点击左侧<strong>「一键存档本周决策」</strong>即可开启你的复盘账本，或点右上角<strong>「预览示范账本」</strong>提前看满数据自动算分效果。
          </div>`}
        </div>
      </div>
    `;

    host.querySelectorAll("[data-dj-asset]").forEach(btn => {
      btn.addEventListener("click", () => {
        journalUiState.asset = btn.dataset.djAsset;
        journalUiState.feedback = "";
        renderDecisionJournal(snap);
      });
    });
    host.querySelectorAll("[data-dj-adh]").forEach(btn => {
      btn.addEventListener("click", () => {
        journalUiState.adherence = btn.dataset.djAdh;
        renderDecisionJournal(snap);
      });
    });
    host.querySelectorAll("[data-dj-prob]").forEach(btn => {
      btn.addEventListener("click", () => {
        journalUiState.userProb = Number(btn.dataset.djProb);
        renderDecisionJournal(snap);
      });
    });
    host.querySelector("#dj-toggle-demo")?.addEventListener("click", () => {
      journalUiState.demoMode = !journalUiState.demoMode;
      journalUiState.feedback = "";
      renderDecisionJournal(snap);
    });
    host.querySelector("#dj-save-btn")?.addEventListener("click", () => {
      const noteEl = host.querySelector("#dj-note-input");
      const note = noteEl ? noteEl.value.trim() : "";
      const list = loadStoredJournal();
      const rec = {
        id: `dj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        date: liveSnap.date,
        asset: liveSnap.asset,
        entryPrice: liveSnap.price,
        systemSignal: liveSnap.systemSignal,
        adherence: journalUiState.adherence,
        userProb: journalUiState.userProb,
        mahalProb: liveSnap.mahalWr120,
        mahalEv: liveSnap.mahalEv120,
        note,
        createdAt: new Date().toISOString(),
      };
      list.unshift(rec);
      const ok = saveStoredJournal(list);
      journalUiState.demoMode = false;
      journalUiState.feedback = ok ? `已存档 ${rec.date} ${rec.asset} 决策 ✓` : "浏览器暂不支持本地存储";
      renderDecisionJournal(snap);
    });
    host.querySelectorAll("[data-dj-del]").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.djDel;
        const list = loadStoredJournal().filter(x => x.id !== id);
        saveStoredJournal(list);
        journalUiState.feedback = "已删除该条记录";
        renderDecisionJournal(snap);
      });
    });
    host.querySelector("#dj-copy-md")?.addEventListener("click", evt => {
      const btn = evt.currentTarget;
      navigator.clipboard?.writeText(formatJournalMarkdown(evalRes, journalUiState.demoMode)).then(() => {
        btn.textContent = "已复制 Markdown ✓";
        setTimeout(() => { btn.textContent = "复制 Markdown"; }, 1600);
      }).catch(() => {});
    });
    host.querySelector("#dj-export-json")?.addEventListener("click", () => {
      const payload = JSON.stringify({version: 1, exportedAt: new Date().toISOString(), entries: loadStoredJournal()}, null, 2);
      const blob = new Blob([payload], {type: "application/json"});
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `wealth-decision-journal-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    host.querySelector("#dj-import-file")?.addEventListener("change", evt => {
      const file = evt.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result || ""));
          const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.entries) ? parsed.entries : null);
          if (!arr) throw new Error("格式无效");
          const valid = arr.filter(x => x && typeof x.date === "string" && (x.asset === "QQQ" || x.asset === "SMH"));
          saveStoredJournal(valid);
          journalUiState.demoMode = false;
          journalUiState.feedback = `成功恢复 ${valid.length} 条记录 ✓`;
          renderDecisionJournal(snap);
        } catch {
          journalUiState.feedback = "导入失败：JSON 格式不正确";
          renderDecisionJournal(snap);
        }
      };
      reader.readAsText(file);
    });
  }

  window.openWealthIcMemo = openIcMemo;
  window.renderHomeEvRadar = renderHomeEvRadar;
  window.renderDecisionJournal = renderDecisionJournal;
  window.addEventListener("wealth-vault-changed", () => {
    const snap = window.__wealthCurrentSnapshot || window.wealthGuideV2;
    if (!snap) return;
    const jHost = document.getElementById("v2-decision-journal-root");
    const rHost = document.getElementById("home-ev-radar");
    if (jHost) renderDecisionJournal(jHost, snap);
    if (rHost) renderHomeEvRadar(rHost, snap);
  });
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      initMemoTrigger();
      renderDecisionJournal();
    });
  } else {
    initMemoTrigger();
    renderDecisionJournal();
  }
})();
