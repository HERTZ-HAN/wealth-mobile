"use strict";

(() => {
  const amount = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });
  const signedAmount = new Intl.NumberFormat("zh-CN", {
    minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: "exceptZero",
  });
  const unsignedAmount = new Intl.NumberFormat("zh-CN", {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  });
  const stateLabels = { "可开": "可新开", "持有不新开": "仅持有", "关": "关闭" };
  const actionLabels = {
    open: "开启融资", close: "结清融资", topup: "补借", trim: "止盈降档",
    hold: "保持融资", cash: "维持无融资", stopped: "模拟终止",
  };
  const stopReasons = {
    open_liquidation: "开盘触及强平线",
    intraday_liquidation: "盘中触及强平线",
    margin_call_liquidation: "未达到补担保要求",
    maturity_not_renewed: "到期未通过续期条件",
    repayment_shortfall: "偿债资金不足",
  };
  const horizons = [["3m", "近 3 个月"], ["1y", "近 1 年"], ["3y", "近 3 年"], ["5y", "近 5 年"], ["10y", "近 10 年"]];
  const PLAN_NAME = "纳指周检分档融资 V3.2";
  let selectedHorizon = "3m";

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function note(text) {
    return element("p", text, "v2-margin-note");
  }

  function format(value, unit, formatter = unsignedAmount) {
    return Number.isFinite(value) ? formatter.format(value) + unit : "—";
  }

  function rate(value) {
    return Number.isFinite(value) ? format(value * 100, "%", amount) : "—";
  }

  function returnCell(value, unit, emphasized = false) {
    const node = element("td", format(value, unit, signedAmount), emphasized ? "v2-margin-primary-value" : "");
    if (Number.isFinite(value) && Math.abs(value) >= 0.005) node.dataset.effect = value > 0 ? "positive" : "negative";
    return node;
  }

  function metricRow(label, cells) {
    const row = element("tr");
    const heading = element("th", label);
    heading.scope = "row";
    row.append(heading, ...cells);
    return row;
  }

  function scenarioTable(horizon, annualize, scenarios) {
    const table = element("table", undefined, "v2-margin-comparison");
    table.setAttribute("aria-label", "纳指底仓与融资策略模拟对照");
    const head = element("thead");
    const heading = element("tr");
    const metric = element("th", "指标");
    metric.scope = "col";
    heading.append(metric);
    for (const [, label, description] of scenarios) {
      const cell = element("th", label);
      cell.scope = "col";
      cell.append(element("small", description));
      heading.append(cell);
    }
    head.append(heading);

    const body = element("tbody");
    const results = scenarios.map(([key]) => horizon[key]);
    body.append(metricRow("累计收益", results.map((result, index) => returnCell(result?.total_return, "%", index === 0))));
    const years = (Date.parse(horizon.end_date) - Date.parse(horizon.start_date)) / (365.25 * 86_400_000);
    if (annualize && years > 0) {
      body.append(metricRow("年化收益", results.map(result => {
        const value = result?.final_value;
        const annualized = Number.isFinite(value) && value >= 0 ? ((value / 100) ** (1 / years) - 1) * 100 : null;
        return element("td", format(annualized, "%", signedAmount));
      })));
    }
    const metrics = [
      ["最大回撤", "max_drawdown", "%"],
      ["累计利息", "interest", ""],
      ["累计交易费", "trade_fees", ""],
      ["最低担保比例", "min_collateral", "%"],
      ["触发补担保", "margin_calls", " 次"],
    ];
    for (const [label, key, unit] of metrics) {
      body.append(metricRow(label, results.map(result => {
        const formatter = key === "margin_calls" ? amount : unsignedAmount;
        return element("td", format(result?.[key], unit, formatter));
      })));
    }
    body.append(metricRow("偿债动用底仓", results.map(result => {
      const cell = element("td", format(result?.core_trim_value, ""));
      if (result?.core_trim_count > 0) {
        cell.append(document.createTextNode(" "), element("small", "（" + result.core_trim_count + " 次）", "v2-margin-trim-count"));
      }
      return cell;
    })));
    table.append(head, body);
    return table;
  }

  function relativeResult(horizon, strategyName) {
    const comparisons = [
      ["较一直持有", horizon.excess_vs_base],
      ["较融资常开", horizon.excess_vs_always],
    ].filter(([, value]) => Number.isFinite(value));
    if (!comparisons.length) return null;
    const phrases = comparisons.map(([label, value]) => label + " " + format(value, " 个百分点", signedAmount));
    return note(strategyName + "累计收益" + phrases.join("，") + "。");
  }

  function stops(horizon, scenarios) {
    const notices = [];
    for (const [key, label] of scenarios) {
      const stop = horizon[key]?.stopped;
      if (!stop) continue;
      const ratio = Number.isFinite(stop.ratio) ? "（担保比例 " + format(stop.ratio, "%") + "）" : "";
      const reason = stopReasons[stop.reason] || "触及模拟终止条件";
      notices.push(note(label + "于 " + stop.date + " " + reason + ratio + "，该路径在此停止。"));
    }
    return notices;
  }

  function winRate(horizon, strategyName) {
    const stats = horizon.against_base;
    if (!stats?.completed_windows) return null;
    const counts = [
      format(stats.win_count, " 胜", amount),
      format(stats.loss_count, " 负", amount),
      format(stats.tie_count, " 平", amount),
    ];
    const rate = format(stats.win_rate, "%", amount);
    return note(strategyName + "对一直持有，已结束 " + stats.completed_windows + " 个评估区间，" + counts.join(" · ") +
      "。跑赢比例 " + rate + "，分母为胜负区间。");
  }

  function assumptions(data) {
    const details = element("details", undefined, "v2-margin-assumptions");
    details.append(element("summary", "模拟口径与融资成本"));
    const sizing = data.strategy_version === "V3.2"
      ? "趋势开仓借入净值的 65%，修复开仓借入 75%。双灯红灯时新开下降 20 个百分点（45% / 55%）。持有期间维持融资，V2 周检关闭时卖券还款结清。"
      : "旧 V3.1 分档融资以 60% 起步，首检通过才补至 65%，净赚 8% 降至 50%，周检信号关闭优先结清。";
    const pricing = data.price_basis === "dividend_adjusted"
      ? "价格采用 Yahoo Finance 的 QQQ 美元复权序列，计入分红。页面列示原始成交价。"
      : "价格采用 Yahoo Finance 的 QQQ 美元价格，未计入分红。";
    details.append(
      note("各区间从 100 初始净值全仓持有 QQQ 起算。" + sizing),
      note("关闭融资时，卖出足够的 QQQ 份额还借款和利息，剩余份额并入底仓继续持有。若卖出整个融资仓仍不足以还款，模拟卖出刚好够偿债的底仓。"),
      note("按周收盘 V2 信号，用下一美股交易日的开盘价代理成交。利息按实际天数除以 360 计提。"),
      note("风险检查采用研究参数。盘中强平线 115%，追保线 130%，补担保目标 140%，180 日续期需要 150% 担保比例。触及模拟强平或续期失败后，该路径停止。"),
      note(pricing + "累计收益已扣模拟利息和交易费，以美元计。券商实际利率、担保规则和成交条件取决于具体账户。")
    );
    return details;
  }

  function comparison(data, strategyName) {
    const scenarios = [
      ["v2", strategyName, "底仓 + 分档融资"],
      ["base", "纯底仓 0%", "全仓 QQQ"],
    ];
    if (data.strategy_version === "V3.2") {
      scenarios.push(["always55", "一直融资 65%", "底仓 + 持续 65%"], ["v31", "旧 V3.1", "原工作台规则"]);
    } else {
      scenarios.push(["always", "融资常开", "底仓 + 持续融资"]);
    }
    const available = horizons.filter(([key]) => data.horizons[key]);
    if (!available.length) return note("可比行情尚未覆盖模拟区间。");
    if (!available.some(([key]) => key === selectedHorizon)) selectedHorizon = available.at(-1)[0];
    const content = element("div");
    const toolbar = element("div", undefined, "v2-margin-toolbar");
    const label = element("label", "回测区间");
    const select = element("select");
    for (const [key, title] of available) {
      const option = element("option", title);
      option.value = key;
      select.append(option);
    }
    select.value = selectedHorizon;
    label.append(select);
    const period = element("span", undefined, "v2-margin-period");
    period.setAttribute("aria-live", "polite");
    toolbar.append(label, period);
    const tableMount = element("div");
    content.append(toolbar, tableMount);

    function draw() {
      const horizon = data.horizons[selectedHorizon];
      period.textContent = horizon.start_date + " 至 " + horizon.end_date;
      tableMount.replaceChildren(scenarioTable(horizon, selectedHorizon !== "3m", scenarios));
      const relative = relativeResult(horizon, strategyName);
      if (relative) tableMount.append(relative);
      const outcomes = winRate(horizon, strategyName);
      if (outcomes) tableMount.append(outcomes);
      tableMount.append(...stops(horizon, scenarios));
      if (horizon.missing_lows > 0) {
        tableMount.append(note("有 " + horizon.missing_lows + " 个交易日缺少盘中最低价，模拟的盘中担保检查覆盖有限。"));
      }
      if (horizon.missing_opens > 0) {
        tableMount.append(note("有 " + horizon.missing_opens + " 个交易日缺少开盘价，模拟使用可用开盘价执行。"));
      }
    }
    select.addEventListener("change", () => {
      selectedHorizon = select.value;
      draw();
    });
    draw();
    return content;
  }

  function latestDecision(data, strategyName) {
    const row = data.recent?.[0];
    const pending = data.pending_signal;
    if (!row && !pending) return null;
    const panel = element("section", undefined, "v2-margin-decision");
    panel.append(element("h5", "最近的模拟融资评估"));
    if (row) {
      const signal = stateLabels[row.signal_state] || row.signal_state;
      const action = row.v2_trim_target_reached === false ? "止盈减仓（融资仓不足，实际比例高于 50%）"
        : actionLabels[row.v2_action] || "—";
      const alwaysAction = row.always_action ? "，融资常开 " + (actionLabels[row.always_action] || "—") : "";
      const price = Number.isFinite(row.execution_price) ? "（QQQ " + format(row.execution_price, " 美元") + "）" : "";
      const signalText = row.signal_date ? row.signal_date + " 周收盘「" + signal + "」。" : "";
      panel.append(note(signalText + row.execution_date + " 开盘" + price +
        "，" + strategyName + " " + action + (row.v2_entry_reason ? "（" + row.v2_entry_reason + "）" : "") + alwaysAction + "。"));

      const period = row.start_date + " 开盘至 " + row.end_date + (row.complete ? " 开盘" : " 收盘 · 进行中");
      const values = [[strategyName, row.v2_return], ["一直持有", row.base_return]];
      if (row.always_action) values.push(["融资常开", row.always_return]);
      const returns = values.map(([label, value]) => label + " " + format(value, "%", signedAmount));
      panel.append(note(period + "。该段 " + returns.join(" · ") + "。"));
      if (Number.isFinite(row.excess_vs_always) && Number.isFinite(row.excess_vs_base)) {
        panel.append(note(strategyName + "较一直持有 " + format(row.excess_vs_base, " 个百分点", signedAmount) +
          "，较融资常开 " + format(row.excess_vs_always, " 个百分点", signedAmount) + "。"));
      }
      if (row.v2_core_trim > 0) {
        const share = Number.isFinite(row.v2_core_trim_pct)
          ? "，占卖出前净资产的 " + format(row.v2_core_trim_pct, "%") : "";
        panel.append(note("本次偿债动用底仓 " + format(row.v2_core_trim, " 个初始净值单位") + share + "。"));
      }
      panel.append(note("上述区间来自最长可用的账户模拟。"));
    }
    if (pending) {
      panel.append(note(pending.date + " 周收盘信号为「" + (stateLabels[pending.state] || pending.state) +
        "」，截至最近收盘尚未计入模拟执行。"));
    }
    return panel;
  }

  function latestRound(round, strategyName) {
    if (!round) return null;
    const panel = element("section", undefined, "v2-margin-decision");
    const statuses = { closed: "已结清", stopped: "模拟终止，显示最后可用读数" };
    const stages = {first60: "60% 待首检", hold60: "60% 档", trim50: "50% 目标档",
      hold35: "35% 档", hold45: "45% 档", hold55: "55% 档", hold65: "65% 档", hold75: "75% 档"};
    panel.append(element("h5", strategyName + " 最近一轮融资"), note(
      round.start_date + " 至 " + round.end_date + " · " + (statuses[round.status] || stages[round.stage] || "进行中") +
      " · 净收益 " + format(round.net_return_pct, "%", signedAmount) +
      " · 累计实借本金 " + format(round.cumulative_principal, ""),
    ));
    return panel;
  }

  window.renderV3Margin = (container, data, stale = false) => {
    container.classList.add("v2-margin");
    if (!data?.horizons) {
      container.replaceChildren(note("等待本机 V3.2 回测快照。"));
      return;
    }
    const strategyName = data.strategy_version === "V3.2" ? data.strategy_name || PLAN_NAME : "V3.1 旧版";
    container.replaceChildren(
      note((stale ? "上次成功快照 · " : "") + "QQQ 美元账户 · 截至 " + data.as_of + " 美股收盘"),
      note("独立起跑的各区间从 100 净值和无融资底仓重新起算。回测总览的连续截窗继承先前仓位、债务和融资阶段，收益与回撤可能不同。"),
      note("模拟融资年利率 " + rate(data.annual_rate) + "，单向交易费率 " + rate(data.trade_cost) +
        "。利息、费用及偿债动用底仓均以 100 初始净值为基准。"),
      comparison(data, strategyName),
    );
    const decision = latestDecision(data, strategyName);
    if (decision) container.append(decision);
    const round = latestRound(data.latest_round, strategyName);
    if (round) container.append(round);
    container.append(assumptions(data));
  };
})();
