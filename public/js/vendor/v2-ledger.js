"use strict";

(() => {
  const pageSize = 10;
  const selection = { year: "", page: 0 };
  const prices = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const returns = new Intl.NumberFormat("zh-CN", {
    minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: "exceptZero",
  });
  const states = { "可开": "可新开", "持有不新开": "仅持有", "关": "关闭" };
  const actions = {
    open: "开融资至 60% 档", topup: "首检加至 65% 档", trim: "止盈降至 50% 档", close: "结清融资",
    hold: "维持融资", cash: "仅持底仓", stopped: "模拟终止",
  };
  const stages = {flat: "仅持底仓", first60: "60% 待首检", hold60: "60% 档", trim50: "50% 目标档",
    hold35: "35% 档", hold45: "45% 档", hold55: "55% 档", hold65: "65% 档", hold75: "75% 档", stopped: "模拟终止"};
  const outcomes = { win: "跑赢持有", loss: "跑输持有", tie: "持平" };

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function time(date) {
    const node = element("time", date || "—");
    if (date) node.dateTime = date;
    return node;
  }

  function format(value, formatter, suffix = "") {
    return Number.isFinite(value) ? formatter.format(value) + suffix : "—";
  }

  function cell(className, role = "cell") {
    const node = element("div", undefined, className);
    node.setAttribute("role", role);
    return node;
  }

  function badge(label, tone) {
    const node = element("span", label, "v2-ledger-badge");
    if (tone) node.dataset.tone = tone;
    return node;
  }

  function endpoint(date, basis, price) {
    const line = element("div", undefined, "v2-ledger-endpoint");
    line.append(time(date), element("span", basis), element("strong", format(price, prices)));
    return line;
  }

  function returnCell(label, value, suffix, outcome) {
    const item = cell("v2-ledger-return");
    const mobileLabel = element("span", label, "v2-ledger-mobile-label");
    mobileLabel.setAttribute("aria-hidden", "true");
    item.append(mobileLabel, element("strong", format(value, returns, suffix)));
    if (outcomes[outcome]) item.append(badge(outcomes[outcome], outcome));
    return item;
  }

  function decisionRow(decision, diagnostics, label) {
    const row = cell("v2-ledger-row", "row");
    const signal = cell("v2-ledger-signal", "rowheader");
    const tone = decision.signal_state === "可开" ? "win" : decision.signal_state === "关" ? "loss" : "wait";
    signal.append(time(decision.signal_date), badge(states[decision.signal_state] || decision.signal_state || "—", tone));
    if (diagnostics) {
      const volatility = format(diagnostics.volatility, prices, "%");
      const threshold = Number.isFinite(diagnostics.threshold) ? diagnostics.threshold + "%" : "—";
      const deviation = format(diagnostics.deviation, returns, "%");
      signal.append(element("small", "波动 " + volatility + " / " + threshold, "v2-ledger-subline"));
      signal.append(element("small", "距 200 日线 " + deviation + (diagnostics.repair ? " · 修复成立" : ""), "v2-ledger-subline"));
    }

    const action = cell("v2-ledger-action");
    const opening = decision.v2_action === "open" && Number.isFinite(decision.v2_entry_cap);
    const actionLabel = decision.v2_trim_target_reached === false ? "止盈减仓 · 目标未达"
      : opening ? `开融资至 ${prices.format(decision.v2_entry_cap * 100)}% 档` : actions[decision.v2_action] || "—";
    action.append(element("strong", actionLabel));
    action.append(element("small", (stages[decision.v2_stage_before] || "—") + " → " +
      (stages[decision.v2_stage_after] || "—"), "v2-ledger-subline"));
    if (opening && decision.v2_entry_reason) {
      action.append(element("small", decision.v2_entry_reason, "v2-ledger-subline"));
    }
    if (decision.delayed) action.append(badge("延后执行", "wait"));

    const range = cell("v2-ledger-range");
    range.append(endpoint(decision.execution_date, "开盘", decision.execution_price));
    range.append(endpoint(decision.end_date, decision.complete ? "开盘" : "收盘", decision.end_price));
    if (!decision.complete) range.append(badge("进行中", "wait"));

    row.append(signal, action, range, returnCell(label, decision.v2_return, "%"),
      returnCell("一直持有", decision.base_return, "%"),
      returnCell("收益差", decision.excess_vs_base, " pp", decision.base_outcome));
    return row;
  }

  function actionButton(label) {
    const button = element("button", label);
    button.type = "button";
    return button;
  }

  function note(text) {
    return element("p", text, "v2-ledger-note");
  }

  window.renderV3Ledger = (container, margin, weekly) => {
    container.classList.add("v2-ledger");
    const decisions = margin.replay?.decisions;
    if (!Array.isArray(decisions) || !decisions.length) {
      container.replaceChildren(note("逐周决策记录暂未载入。"));
      return;
    }

    const rows = [...decisions].reverse();
    const signals = new Map((weekly || []).map(row => [row.date, row]));
    const years = [...new Set(rows.map(row => row.signal_date.slice(0, 4)))];
    if (!years.includes(selection.year)) {
      selection.year = "";
    }

    const toolbar = element("div", undefined, "v2-ledger-toolbar");
    const yearLabel = element("label", "信号年份");
    const yearPicker = element("select");
    for (const year of ["", ...years]) {
      const option = element("option", year || "全部年份");
      option.value = year;
      yearPicker.append(option);
    }
    yearPicker.value = selection.year;
    yearLabel.append(yearPicker);
    const pagination = element("nav", undefined, "v2-ledger-pagination");
    pagination.setAttribute("aria-label", "逐周决策分页");
    const count = element("span", undefined, "v2-ledger-count");
    count.setAttribute("aria-live", "polite");
    const newer = actionButton("较新");
    newer.setAttribute("aria-label", "较新的决策记录");
    const older = actionButton("较早");
    older.setAttribute("aria-label", "较早的决策记录");
    pagination.append(count, newer, older);
    toolbar.append(yearLabel, pagination);

    const table = cell("v2-ledger-table", "table");
    const label = margin.strategy_version === "V3.2" ? "V3.2" : "V3.1 旧版";
    table.setAttribute("aria-label", label + " 逐周融资账本");
    const header = cell("v2-ledger-row v2-ledger-header", "row");
    for (const title of ["周收盘信号", "模拟动作", "模拟计价区间", label, "一直持有", "收益差"]) {
      const column = cell(undefined, "columnheader");
      column.textContent = title;
      header.append(column);
    }
    const body = cell("v2-ledger-body", "rowgroup");
    table.append(header, body);

    function renderPage() {
      const selectedRows = selection.year ? rows.filter(row => row.signal_date.startsWith(selection.year)) : rows;
      const lastPage = Math.max(0, Math.ceil(selectedRows.length / pageSize) - 1);
      selection.page = Math.min(selection.page, lastPage);
      const first = selection.page * pageSize;
      const end = Math.min(first + pageSize, selectedRows.length);
      count.textContent = (first + 1) + "–" + end + " / " + selectedRows.length + " 条";
      newer.disabled = selection.page === 0;
      older.disabled = selection.page === lastPage;
      body.replaceChildren(...selectedRows.slice(first, end).map(row => decisionRow(row, signals.get(row.signal_date), label)));
    }

    yearPicker.addEventListener("change", () => {
      selection.year = yearPicker.value;
      selection.page = 0;
      renderPage();
    });
    newer.addEventListener("click", () => {
      selection.page -= 1;
      renderPage();
    });
    older.addEventListener("click", () => {
      selection.page += 1;
      renderPage();
    });

    const start = margin.horizons[margin.replay.horizon]?.start_date;
    const basis = note((start ? "账本从 " + start + " 收盘起算。"
      : "") + "区间从本次评估开盘计到下次评估开盘，包含期间融资息费。进行中区间计至最近收盘。一直持有指不融资持有 QQQ。");
    container.replaceChildren(basis);
    if (margin.pending_signal) {
      const { date, state } = margin.pending_signal;
      const pending = note("");
      pending.append(time(date), document.createTextNode(" 周收盘信号「" + (states[state] || state) +
        "」截至最近收盘尚未计入模拟执行。"));
      container.append(pending);
    }
    container.append(toolbar, table);
    renderPage();
  };
})();
