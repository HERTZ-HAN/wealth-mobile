"use strict";

(() => {
  const timesFormat = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });
  const returnFormat = new Intl.NumberFormat("zh-CN", {
    minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: "exceptZero",
  });
  const amountFormat = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const horizons = [
    ["3m", "近 3 个月"], ["1y", "近 1 年"], ["3y", "近 3 年"], ["5y", "近 5 年"], ["10y", "近 10 年"],
  ];
  const tickers = { QQQ: "QQQ", "^GSPC": "SPX" };

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function multiple(value) {
    return Number.isFinite(value) ? timesFormat.format(value) + "x" : "—";
  }

  function signed(value, unit) {
    return Number.isFinite(value) ? returnFormat.format(value) + unit : "—";
  }

  function note(text) {
    return element("p", text, "v2-research-note");
  }

  function sourceLink(source) {
    if (!source?.name) return document.createTextNode("");
    try {
      const url = new URL(source.url);
      if (url.protocol === "https:") {
        const link = element("a", source.name);
        link.href = url.href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        return link;
      }
    } catch {
      // Fallback to plain text when no valid URL is provided
    }
    return document.createTextNode(source.name);
  }

  function zoneTag(value) {
    if (!Number.isFinite(value)) return ["暂缺", "plain"];
    if (value < 20) return ["极低位", "low"];
    if (value < 40) return ["偏低区", "low"];
    if (value <= 60) return ["中位区", "mid"];
    if (value <= 80) return ["偏高区", "high"];
    return ["高估区", "high"];
  }

  function percentileRow(label, value, subMeta = "") {
    const wrap = element("div", undefined, "v2-val-rank-row");
    const head = element("div", undefined, "v2-val-rank-head");
    const left = element("span", label, "v2-val-rank-label");
    if (subMeta) left.append(element("small", " · " + subMeta));
    const right = element("div", undefined, "v2-val-rank-right");

    if (!Number.isFinite(value) || value < 0 || value > 100) {
      right.append(element("span", "样本不足", "v2-val-zone-pill"));
      head.append(left, right);
      wrap.append(head);
      return wrap;
    }

    const [zoneText, zoneTone] = zoneTag(value);
    const badge = element("span", zoneText, "v2-val-zone-pill");
    badge.dataset.zone = zoneTone;
    right.append(element("strong", amountFormat.format(value) + "%", "v2-val-rank-num"), badge);
    head.append(left, right);

    const track = element("div", undefined, "v2-research-percentile-track");
    const fill = element("span", undefined, "v2-research-percentile-fill");
    fill.style.width = value + "%";
    fill.dataset.zone = zoneTone;
    const marker = element("i", undefined, "v2-research-percentile-marker");
    marker.style.left = value + "%";
    track.append(fill, marker);
    track.setAttribute("aria-hidden", "true");

    wrap.append(head, track);
    return wrap;
  }

  function renderValuation(container, data, symbol) {
    if (!data?.markets?.length) {
      container.replaceChildren(note("估值数据暂未载入。"));
      return;
    }

    const grid = element("div", undefined, "v2-research-grid");
    for (const market of data.markets) {
      const panel = element("div", undefined, "v2-research-panel");
      panel.dataset.selected = String(market.symbol === symbol);

      const panelHeader = element("div", undefined, "v2-val-panel-head");
      panelHeader.append(
        element("h5", market.name + " (" + market.symbol + ")"),
        element("span", market.symbol === symbol ? "当前图表选中" : "对照指数", "v2-val-active-tag")
      );
      panel.append(panelHeader);

      const cardsWrap = element("div", undefined, "v2-val-subcards");

      // Subcard 1: TTM P/E
      const ttmCard = element("div", undefined, "v2-val-subcard");
      const ttmTop = element("div", undefined, "v2-val-subcard-top");
      const ttmTitleBlock = element("div");
      ttmTitleBlock.append(
        element("span", "TTM 市盈率（过去 12 个月实际盈利）", "v2-val-subtitle"),
        element("strong", multiple(market.trailing_pe), "v2-val-big-pe")
      );
      const ttmMeta = element("div", undefined, "v2-val-meta-col");
      if (Number.isFinite(market.median)) {
        ttmMeta.append(element("span", "10年中位 " + multiple(market.median), "v2-val-median-pill"));
      }
      const ttmDateNote = element("small", data.as_of + " · ");
      ttmDateNote.append(sourceLink(data.source));
      ttmMeta.append(ttmDateNote);
      ttmTop.append(ttmTitleBlock, ttmMeta);
      ttmCard.append(ttmTop);

      const latestTtm = market.history?.at(-1);
      const ttmRank5y = latestTtm?.date === data.as_of && latestTtm.pe === market.trailing_pe ? latestTtm.rank5y : null;
      ttmCard.append(
        percentileRow("过去 5 年滚动周分位", ttmRank5y, "与上方图表同口径"),
        percentileRow("近 10 年历史分位", market.percentile, market.observations ? `${market.observations} 期样本` : "雪球口径")
      );
      cardsWrap.append(ttmCard);

      // Subcard 2: Forward 12M P/E
      const forward = market.forward;
      const fwdCard = element("div", undefined, "v2-val-subcard");
      const fwdTop = element("div", undefined, "v2-val-subcard-top");
      const fwdTitleBlock = element("div");
      fwdTitleBlock.append(
        element("span", "前瞻市盈率（未来 12 个月预期盈利）", "v2-val-subtitle"),
        element("strong", multiple(forward?.pe), "v2-val-big-pe")
      );
      const fwdMeta = element("div", undefined, "v2-val-meta-col");
      if (Number.isFinite(forward?.median5y)) {
        fwdMeta.append(element("span", "5年中位 " + multiple(forward.median5y), "v2-val-median-pill"));
      }
      if (forward) {
        const fwdDateNote = element("small", (forward.date ? forward.date + " · " : ""));
        fwdDateNote.append(sourceLink(forward.estimate_source || forward.source));
        fwdMeta.append(fwdDateNote);
      }
      fwdTop.append(fwdTitleBlock, fwdMeta);
      fwdCard.append(fwdTop);

      if (forward) {
        fwdCard.append(
          percentileRow("过去 5 年滚动周分位", forward.rank5y, "与上方图表同口径"),
          percentileRow(
            (forward.fullFrom ? `${forward.fullFrom} 年以来` : "全历史") + "周分位",
            forward.fullRank,
            forward.archive_through ? `终端样本接 ${forward.archive_through}` : ""
          )
        );
        if (forward.comparison) {
          const refFoot = element("div", "机构交叉参照：" + multiple(forward.comparison.pe) + "（" + forward.comparison.date + " · ", "v2-val-ref-foot");
          refFoot.append(sourceLink(forward.comparison.source), document.createTextNode("）"));
          fwdCard.append(refFoot);
        }
      }
      cardsWrap.append(fwdCard);

      panel.append(cardsWrap);
      grid.append(panel);
    }

    const summaryBar = element("div", undefined, "v2-val-summary-bar");
    summaryBar.append(note(data.note || "TTM 采用过去 12 个月实际净利润，前瞻采用未来 12 个月一致预期盈利。V2 融资开关依据波动率与趋势，估值分位用于观察长周期安全边际。"));
    container.replaceChildren(grid, summaryBar);
  }

  function table(caption, columns) {
    const box = element("div", undefined, "v2-research-table-box");
    box.tabIndex = 0;
    box.setAttribute("role", "region");
    box.setAttribute("aria-label", caption);
    const display = element("table", undefined, "v2-research-table");
    const head = element("thead");
    const header = element("tr");
    for (const [labelText, emphasized] of columns) {
      const cell = element("th", labelText, emphasized ? "v2-research-key-column" : "");
      cell.scope = "col";
      header.append(cell);
    }
    head.append(header);
    const body = element("tbody");
    display.append(element("caption", caption), head, body);
    box.append(display);
    return { box, body };
  }

  function differenceBadge(difference, unit = " pp") {
    const cell = element("td", undefined, "v2-research-key-column");
    if (!Number.isFinite(difference)) {
      cell.textContent = "—";
      return cell;
    }
    const badge = element("span", signed(difference, unit), "v2-research-difference");
    if (Math.abs(difference) >= 0.005) {
      badge.dataset.sign = difference > 0 ? "positive" : "negative";
    }
    cell.append(badge);
    return cell;
  }

  function appendReturns(row, values) {
    row.append(element("td", signed(values?.v2?.total_return, "%")), element("td", signed(values?.base?.total_return, "%")));
    row.append(differenceBadge(values?.excess_vs_base, " pp"));
  }

  function elapsedDays(startIso, endIso) {
    if (!startIso || !endIso) return null;
    const ms = Date.parse(endIso + "T00:00:00Z") - Date.parse(startIso + "T00:00:00Z");
    return Number.isFinite(ms) ? Math.round(ms / 86400000) : null;
  }

  function getCalmar(side) {
    if (Number.isFinite(side?.calmar)) return side.calmar;
    if (Number.isFinite(side?.cagr) && Number.isFinite(side?.max_drawdown) && Math.abs(side.max_drawdown) > 1e-9) {
      return side.cagr / Math.abs(side.max_drawdown);
    }
    return null;
  }

  function formatPair(left, right, formatter) {
    if (!Number.isFinite(left) && !Number.isFinite(right)) return "—";
    return `${formatter(left)} / ${formatter(right)}`;
  }

  function formatNum(value) {
    return Number.isFinite(value) ? amountFormat.format(value) : "—";
  }

  function formatPct(value) {
    return Number.isFinite(value) ? amountFormat.format(value) + "%" : "—";
  }

  function formatSignedPct(value) {
    return signed(value, "%");
  }

  function renderAnnualDiagnostics(container, data, label) {
    const annualWrap = element("div", undefined, "v2-research-annual");

    // A. 区间年化与风险调整 · 已扣息费
    const hasHorizons = Object.values(data.horizons).some((item) => item && (item.v2 || item.base));
    if (hasHorizons) {
      const annualTable = table("区间年化与风险调整 · 已扣息费", [
        ["区间"], [label + " 年化"], ["一直持有年化"], ["年化超额", true],
        ["夏普 " + label + " / 持有"], ["卡玛 " + label + " / 持有"],
        ["年化波动 " + label + " / 持有"], ["融资在场时间"],
      ]);
      for (const [key, labelText] of horizons) {
        const values = data.horizons[key];
        const row = element("tr");
        const daysCount = elapsedDays(values?.start_date, values?.end_date);
        const subYear = daysCount !== null && daysCount < 360;
        const period = headingCell(labelText, values ? (subYear ? "不足 1 年不年化" : "") : "数据不足");
        if (values && !subYear) appendDates(period, values);
        row.append(period);

        const v2 = values?.v2;
        const base = values?.base;
        if (!values || subYear) {
          row.append(
            element("td", "—"),
            element("td", "—"),
            differenceBadge(null, " pp"),
            element("td", "—"),
            element("td", "—")
          );
        } else {
          const excessCagr = Number.isFinite(values.excess_cagr)
            ? values.excess_cagr
            : (Number.isFinite(v2?.cagr) && Number.isFinite(base?.cagr) ? v2.cagr - base.cagr : null);
          row.append(
            element("td", signed(v2?.cagr, "%")),
            element("td", signed(base?.cagr, "%")),
            differenceBadge(excessCagr, " pp"),
            element("td", formatPair(v2?.sharpe, base?.sharpe, formatNum)),
            element("td", formatPair(getCalmar(v2), getCalmar(base), formatNum))
          );
        }
        row.append(
          element("td", values ? formatPair(v2?.volatility, base?.volatility, formatPct) : "—"),
          element("td", values ? formatPct(v2?.time_levered_pct) : "—")
        );
        annualTable.body.append(row);
      }
      annualWrap.append(annualTable.box);
    }

    // B. 近 10 年拆段 · 连续账本
    const segments = data.diagnostics?.segments;
    if (Array.isArray(segments) && segments.length > 0) {
      const segTable = table("近 10 年拆段 · 连续账本", [
        ["区段"], [label + " 年化"], ["一直持有年化"], ["年化超额", true],
        ["夏普 " + label + " / 持有"], ["最大回撤 " + label + " / 持有"], ["融资在场"],
      ]);
      for (const seg of segments) {
        if (!seg) continue;
        const row = element("tr");
        const period = headingCell(seg.label || "—");
        if (seg.start_date && seg.end_date) appendDates(period, seg);
        row.append(
          period,
          element("td", signed(seg.v2?.cagr, "%")),
          element("td", signed(seg.base?.cagr, "%")),
          differenceBadge(seg.excess_cagr, " pp"),
          element("td", formatPair(seg.v2?.sharpe, seg.base?.sharpe, formatNum)),
          element("td", formatPair(seg.v2?.max_drawdown, seg.base?.max_drawdown, formatSignedPct)),
          element("td", formatPct(seg.time_levered_pct))
        );
        segTable.body.append(row);
      }
      annualWrap.append(segTable.box);
    }

    // C. 历史滚动窗口 · 年化超额分布
    const rolling = data.diagnostics?.rolling_excess;
    const rollingRows = Array.isArray(rolling?.rows)
      ? rolling.rows.filter((item) => Number.isFinite(item?.samples) && item.samples > 0)
      : [];
    if (rollingRows.length > 0) {
      const startHint = rolling.sample_start ? `${rolling.sample_start} 起连续账本` : "连续账本";
      const rollingTable = table(`历史滚动窗口 · 年化超额分布（${startHint}）`, [
        ["窗口"], ["样本数"], ["跑赢比例"], ["P10"], ["中位数"], ["P90"],
        ["当前窗口", true], ["当前所处分位"],
      ]);
      for (const item of rollingRows) {
        const row = element("tr");
        const winLabel = headingCell(
          `滚动 ${item.years} 年`,
          item.latest_start ? `当前起算 ${item.latest_start}` : ""
        );
        row.append(
          winLabel,
          element("td", String(item.samples)),
          element("td", formatPct(item.win_rate)),
          element("td", signed(item.p10, " pp")),
          element("td", signed(item.median, " pp")),
          element("td", signed(item.p90, " pp")),
          differenceBadge(item.latest, " pp"),
          element("td", Number.isFinite(item.latest_rank) ? `第 ${amountFormat.format(item.latest_rank)} 百分位` : "—")
        );
        rollingTable.body.append(row);
      }
      annualWrap.append(rollingTable.box);

      // D. 自动生成模板解读句（数据驱动）
      const byYears = new Map(rollingRows.map((item) => [item.years, item]));
      const parts = [];
      const r10 = byYears.get(10);
      if (r10 && Number.isFinite(r10.latest) && Number.isFinite(r10.latest_rank)) {
        parts.push(`近 10 年年化超额 ${signed(r10.latest, " pp")}，位于历史滚动 10 年第 ${amountFormat.format(r10.latest_rank)} 百分位`);
      }
      const r5 = byYears.get(5);
      if (r5 && Number.isFinite(r5.latest) && Number.isFinite(r5.latest_rank)) {
        parts.push(`近 5 年 ${signed(r5.latest, " pp")}，第 ${amountFormat.format(r5.latest_rank)} 百分位`);
      }
      const r1 = byYears.get(1);
      if (r1 && Number.isFinite(r1.latest) && Number.isFinite(r1.latest_rank)) {
        const winTxt = Number.isFinite(r1.win_rate) ? `（该期限历史跑赢比例 ${amountFormat.format(r1.win_rate)}%）` : "";
        parts.push(`近 1 年 ${signed(r1.latest, " pp")}，第 ${amountFormat.format(r1.latest_rank)} 百分位${winTxt}`);
      }
      if (parts.length > 0) {
        annualWrap.append(element("div", parts.join("；") + "。", "v2-research-window-note"));
      }
    }

    // E. 指标说明
    if (annualWrap.childElementCount > 0) {
      annualWrap.append(
        note("累计收益差会被复利放大，跨区间请看年化超额；夏普按日收益、无风险利率 0 计算；卡玛 = 年化 ÷ |最大回撤|；滚动分布为连续账本口径，1999 年前为纳指 100 代理，与上方独立起算区间略有出入。")
      );
    }
    return annualWrap;
  }

  function headingCell(labelText, sublabel) {
    const cell = element("th", labelText);
    cell.scope = "row";
    if (sublabel) cell.append(element("small", sublabel, "v2-research-cell-note"));
    return cell;
  }

  function appendDates(cell, row) {
    const dates = element("span", undefined, "v2-research-dates");
    dates.append(element("time", row.start_date));
    if (row.start_date !== row.end_date) dates.append(element("span", "→ " + row.end_date));
    cell.append(dates);
  }

  function renderWinRates(container, data, label) {
    if (!Object.values(data.horizons).some((row) => row?.against_base)) return;
    const rates = table("已结束评估区间 · " + label + " 对比一直持有", [["区间"], ["跑赢比例", true], ["跑赢"], ["跑输"], ["持平"]]);
    for (const [key, labelText] of horizons) {
      const values = data.horizons[key]?.against_base;
      const row = element("tr");
      const sample = Number.isFinite(values?.completed_windows) ? values.completed_windows + " 个已结束区间" : "";
      const rate = Number.isFinite(values?.win_rate) ? amountFormat.format(values.win_rate) + "%" : "—";
      row.append(headingCell(labelText, sample), element("td", rate, "v2-research-key-column"));
      for (const field of ["win_count", "loss_count", "tie_count"]) {
        row.append(element("td", Number.isFinite(values?.[field]) ? String(values[field]) : "—"));
      }
      rates.body.append(row);
    }
    container.append(rates.box, note("跑赢比例 = 跑赢 ÷（跑赢 + 跑输）。统计各区间内已结束的周检评估。"));
  }

  window.renderV3Performance = (container, data, weekly) => {
    if (!data?.horizons) {
      container.replaceChildren(note("等待本机 V3.2 回测快照。"));
      return;
    }
    const label = data.strategy_version === "V3.2" ? "V3.2" : "V3.1 旧版";
    const basis = note("截至 " + data.as_of + " 美股收盘。各区间从 100 净值起算，" + label + " 已扣息费，底仓持有 QQQ。");
    const commonColumns = [[label], ["一直持有"], ["收益差", true]];
    const long = table("区间累计收益", [["区间"], ...commonColumns]);
    for (const [key, labelText] of horizons) {
      const values = data.horizons[key];
      const row = element("tr");
      const period = headingCell(labelText, values ? "" : "数据不足");
      if (values) appendDates(period, values);
      row.append(period);
      appendReturns(row, values);
      long.body.append(row);
    }

    const tables = element("div", undefined, "v2-research-horizons");
    tables.append(long.box);
    const hasDrawdown = Object.values(data.horizons).some(values =>
      Number.isFinite(values?.v2?.max_drawdown) || Number.isFinite(values?.base?.max_drawdown));
    if (hasDrawdown) {
      tables.dataset.drawdown = "";
      const risk = table("区间最大回撤 · 按收盘计算", [["区间"], [label], ["一直持有"]]);
      for (const [key, labelText] of horizons) {
        const values = data.horizons[key];
        const row = element("tr");
        row.append(headingCell(labelText), element("td", signed(values?.v2?.max_drawdown, "%")),
          element("td", signed(values?.base?.max_drawdown, "%")));
        risk.body.append(row);
      }
      tables.append(risk.box);
    }

    const annualDiagnostics = renderAnnualDiagnostics(container, data, label);

    const ledgerDetails = element("details", undefined, "v2-v3-ledger-details");
    ledgerDetails.append(element("summary", "逐周融资账本和跑赢比例"));
    renderWinRates(ledgerDetails, data, label);
    const ledger = element("div");
    ledgerDetails.append(ledger);
    window.renderV3Ledger?.(ledger, data, weekly);
    container.replaceChildren(basis, tables, annualDiagnostics, ledgerDetails);
  };

  window.renderV2Research = (valuationContainer, { valuation, symbol }) => {
    if (valuationContainer) renderValuation(valuationContainer, valuation, symbol);
  };
})();
