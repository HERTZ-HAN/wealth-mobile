"use strict";

/* Interactive SVG charts. Use the same domains for drawing, pointers and keyboard. */
(() => {
  const byId = id => document.getElementById(id);
  const esc = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  const finite = Number.isFinite;

  const stageNumber = new Intl.NumberFormat("en-US", {maximumFractionDigits: 2});
  function parseFinancingStage(stage) {
    if (typeof window !== "undefined" && typeof window.parseFinancingStage === "function") {
      return window.parseFinancingStage(stage);
    }
    const result = (kind, pct, label, tone, shortLabel = label) => ({
      kind, active: pct > 0, cap: pct === null ? null : pct / 100, pct,
      label, shortLabel, tone, valid: kind !== "empty" && kind !== "unknown",
    });
    if (stage == null || stage === "") return result("empty", null, "—", null);
    if (stage === "flat") return result("flat", 0, "仅底仓", "flat");
    if (stage === "stopped") return result("stopped", null, "模拟终止", "stopped");
    if (stage === "first60") return result("legacy_v31", 60, "60% 待首检", "tier60");
    if (stage === "trim50") return result("legacy_v31", 50, "50% 目标档", "tier50");
    const match = typeof stage === "string" && /^hold(\d+(?:\.\d+)?(?:e[+-]?\d+)?)$/i.exec(stage);
    const pct = match ? Number(match[1]) : NaN;
    if (!Number.isFinite(pct) || pct <= 0 || pct > 200) return result("unknown", null, "档位待核", "unknown");
    const tone = [35, 40, 45, 50, 55, 60, 65, 70, 75].includes(pct) ? "tier" + pct : "tierCustom";
    const shortLabel = stageNumber.format(pct) + "%";
    return result("hold", pct, shortLabel + " 档", tone, shortLabel);
  }

  const fmt = (v, digits = 2) => finite(v) ? v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }) : "—";
  const signed = (v, suffix = "%", digits = 2) => finite(v) ? (v > 0 ? "+" : "") + fmt(v, digits) + suffix : "—";
  const px = n => n.toFixed(2);
  const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
  const primary = "var(--brand)";
  const short = "var(--ma-short)";
  const muted = "var(--muted)";
  const fill = (id, opacity = .2) => `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="${primary}" stop-opacity="${opacity}"/>
    <stop offset="100%" stop-color="${primary}" stop-opacity=".005"/>
  </linearGradient></defs>`;
  const line = (x1, y1, x2, y2, color, width = 1, extra = "") =>
    `<line x1="${px(x1)}" y1="${px(y1)}" x2="${px(x2)}" y2="${px(y2)}" stroke="${color}" stroke-width="${width}" ${extra}/>`;
  const dot = (x, y, color, radius = 3) =>
    `<circle cx="${px(x)}" cy="${px(y)}" r="${radius}" stroke="var(--surface)" stroke-width="1.4" fill="${color}"/>`;
  const text = (x, y, label, anchor = "middle", color = muted) =>
    `<text x="${px(x)}" y="${px(y)}" text-anchor="${anchor}" fill="${color}">${esc(label)}</text>`;
  const path = (d, color = primary, width = 2, extra = "") => d
    ? `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" ${extra}/>` : "";
  const pair = (main, extra) => `<div class="hud-primary">${main}</div><div class="hud-secondary">${extra}</div>`;
  const compactNumber = v => Math.abs(v) >= 10000 ? fmt(v / 10000, 1) + "万" : fmt(v, 0);

  function clearInteraction(stage) {
    if (!stage) return;
    stage.onpointerdown = stage.onpointermove = stage.onpointerup = stage.onpointercancel = null;
    stage.onlostpointercapture = stage.onkeydown = null;
    if (stage.scrubFrame) cancelAnimationFrame(stage.scrubFrame);
    stage.scrubFrame = 0;
    for (const attr of ["tabindex", "role", "aria-label", "aria-valuemin", "aria-valuemax", "aria-valuenow", "aria-valuetext"]) {
      stage.removeAttribute(attr);
    }
  }

  function empty(stage, hud) {
    if (!stage) return;
    clearInteraction(stage);
    stage.replaceChildren();
    hud.textContent = "该区间暂无可用数据";
  }

  function niceTicks(min, max, count) {
    const unit = (max - min) / count;
    const scale = Math.pow(10, Math.floor(Math.log10(unit)));
    const next = [1, 2, 2.5, 5, 10].find(n => n * scale >= unit) || 10;
    const step = next * scale;
    const ticks = [];
    for (let i = Math.ceil(min / step); i <= Math.floor(max / step); i++) ticks.push(i === 0 ? 0 : i * step);
    return ticks;
  }

  function deferIfUnmeasured(stage, fn, retries = 4) {
    if (!stage) return true;
    if (stage.clientWidth >= 80 && stage.clientHeight >= 60) return false;
    if (retries > 0 && stage.isConnected) {
      requestAnimationFrame(() => {
        if (stage.isConnected && !deferIfUnmeasured(stage, fn, retries - 1)) fn();
      });
    }
    return true;
  }

  function layout(stage, domainX, values, { band = false, log = false, right = 43, format = compactNumber } = {}) {
    if (!stage || stage.clientWidth < 80 || stage.clientHeight < 60) return null;
    const W = stage.clientWidth;
    const H = stage.clientHeight;
    const left = 5, top = 11, end = Math.max(left + 20, W - right), bottom = Math.max(top + 20, H - (band ? 38 : 26));
    const width = Math.max(1, end - left), height = Math.max(1, bottom - top);
    const t = log ? v => Math.log10(Math.max(1, v)) : v => v;
    const ys = values.filter(finite).map(t);
    const low = Math.min(...ys), high = Math.max(...ys), pad = Math.max(.01, (high - low) * .073);
    const min = low - pad, max = high + pad;
    const [startX, endX] = domainX;
    const x = v => left + (v - startX) / Math.max(1, endX - startX) * width;
    const y = v => top + (max - t(v)) / (max - min) * height;
    const nTicks = Math.max(3, Math.min(6, Math.round(height / 38)));
    const ticks = log ? Array.from({ length: nTicks }, (_, i) => 10 ** (low + (high - low) * i / (nTicks - 1))) : niceTicks(min, max, nTicks);
    const grid = ticks.map(v =>
      line(left, y(v), end, y(v), "var(--line)", .8, 'stroke-dasharray="2 3"') + text(W - .5, y(v) + 3.5, format(v), "end")
    ).join("");
    const labels = (xs, render) => xs.map((v, i) =>
      text(x(v), H - 5, render(v), !i ? "start" : i === xs.length - 1 ? "end" : "middle")
    ).join("");
    function series(rows, value, at = (_, i) => i) {
      let next = "M", d = "";
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i], v = value(r, i);
        if (!finite(v)) { next = "M"; continue; }
        d += next + px(x(at(r, i))) + "," + px(y(v));
        next = "L";
      }
      return d;
    }
    function dates(rows) {
      const count = Math.min(rows.length, Math.max(3, Math.min(7, Math.floor(width / 83))));
      const xs = Array.from({ length: count }, (_, i) => Math.round(i * (rows.length - 1) / (count - 1)));
      const years = rows[0].date.slice(0,4) !== rows.at(-1).date.slice(0,4);
      return labels(xs, i => years ? rows[i].date.slice(0,7) : rows[i].date.slice(5));
    }
    return { W, H, left, top, bottom, end, width, height, x, y, grid, labels, dates, series };
  }

  function mount(stage, hud, opts, plot, { label, svg, points, read, initial = points.length - 1 }) {
    clearInteraction(stage);
    const { left, end, top, bottom, W, H, x, y } = plot;
    stage.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(label)}">
      ${svg}
      <g class="ch-guide" opacity=".56" stroke="var(--ink-2)" stroke-width=".85" stroke-dasharray="3 3">
        <line class="ch-vline" y1="${top}" y2="${bottom}"/><line class="ch-hline" x1="${left}" x2="${end}"/>
      </g>
      <circle class="ch-halo" r="8" fill="${primary}" fill-opacity=".16"/>
      <circle class="ch-dot" r="4.4" fill="${primary}" stroke="var(--surface)" stroke-width="2"/>
    </svg>`;
    stage.tabIndex = 0;
    stage.setAttribute("role", "slider");
    stage.setAttribute("aria-label", label + "，左右滑动查值");
    stage.setAttribute("aria-valuemin", "1");
    stage.setAttribute("aria-valuemax", points.length);
    const vline = stage.querySelector(".ch-vline"), hline = stage.querySelector(".ch-hline");
    const halo = stage.querySelector(".ch-halo"), cursor = stage.querySelector(".ch-dot");
    const bars = stage.querySelectorAll(".wf-bar");
    const xs = points.map(p => x(p[0]));
    let active = -1;
    function select(i) {
      if (active === i) return;
      if (bars[active]) bars[active].removeAttribute("stroke");
      active = i;
      if (bars[i]) bars[i].setAttribute("stroke", "var(--ink)");
      const cx = px(xs[i]), cy = px(y(points[i][1]));
      vline.setAttribute("x1", cx);
      vline.setAttribute("x2", cx);
      hline.setAttribute("y1", cy);
      hline.setAttribute("y2", cy);
      for (const el of [halo, cursor]) {
        el.setAttribute("cx", cx);
        el.setAttribute("cy", cy);
      }
      hud.innerHTML = read(i);
      stage.setAttribute("aria-valuenow", i + 1);
      stage.setAttribute("aria-valuetext", hud.textContent);
    }

    // Binary search handles irregular trading-day offsets as well as uniform bars.
    function atPointer(e) {
      const rect = stage.getBoundingClientRect();
      const rotated = opts.isRotatedFn?.();
      const value = (rotated ? (e.clientY - rect.top) / rect.height : (e.clientX - rect.left) / rect.width) * W;
      let lo = 0, hi = xs.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (value < (xs[mid] + xs[mid + 1]) / 2) hi = mid;
        else lo = mid + 1;
      }
      select(lo);
    }

    let pointer = null, pending;
    stage.onpointerdown = e => {
      if (!e.isPrimary || e.button !== 0) return;
      pointer = e.pointerId;
      stage.setPointerCapture(pointer);
      atPointer(e);
    };
    stage.onpointermove = e => {
      if (e.pointerId !== pointer) return;
      pending = e;
      if (!stage.scrubFrame) stage.scrubFrame = requestAnimationFrame(() => {
        stage.scrubFrame = 0;
        if (pointer !== null) atPointer(pending);
      });
    };
    stage.onpointerup = stage.onpointercancel = stage.onlostpointercapture = e => {
      if (e.pointerId !== pointer) return;
      if (stage.scrubFrame) cancelAnimationFrame(stage.scrubFrame);
      stage.scrubFrame = 0;
      pointer = null;
      if (e.type === "pointerup") atPointer(e);
    };
    stage.onkeydown = e => {
      const index = { ArrowRight: active + 1, ArrowLeft: active - 1, Home: 0, End: points.length - 1 }[e.key];
      if (!finite(index)) return;
      e.preventDefault();
      select(clamp(index, 0, points.length - 1));
    };
    select(Math.max(0, initial));
  }


  function stateBands(plot, rows, key, paint) {
    const { x, left, end } = plot;
    let html = "", first = 0;
    for (let i = 1; i <= rows.length; i++) {
      if (i < rows.length && key(rows[i]) === key(rows[first])) continue;
      const start = first === 0 ? left : x(first - .5);
      const stop = i === rows.length ? end : x(i - .5);
      html += paint(key(rows[first]), start, stop, first);
      first = i;
    }
    return html;
  }

  const lamps = {
    "可开": ["可新开", "ok"], "持有不新开": ["仅持有", "warn"], "关": ["融资关闭", "danger"],
    green: ["绿灯巡航", "ok"], orange: ["橙灯高波", "warn"], blue: ["蓝灯修复", "brand"], red: ["红灯过热", "danger"],
  };
  const lamp = key => lamps[key] || ["待核", "muted"];

  function renderTrendChart(stage, hud, rawRows, opts = {}) {
    if (!stage) return;
    const smh = opts.symbol === "SMH";
    const rows = (rawRows || []).filter(row => finite(row?.price));
    if (rows.length < 2) return empty(stage, hud);
    if (deferIfUnmeasured(stage, () => renderTrendChart(stage, hud, rawRows, opts))) return;
    const refs = [];
    if (smh && finite(opts.sell1) && opts.sell1 > 0) refs.push(["sell", "卖点 1", opts.sell1, "danger"]);
    if (smh && opts.showCost && finite(opts.avgCost) && opts.avgCost > 0) refs.push(["cost", "成本", opts.avgCost, "gold"]);
    const n = rows.length;
    const unit = opts.symbol === "^GSPC" ? "" : "$";
    const values = rows.flatMap(r => [r.price, r.ma200, r.ma20]).concat(refs.map(r => r[2]));
    const plot = layout(stage, [0, n - 1], values, { band: true, right: unit ? 36 : 43 });
    if (!plot) return;
    const { grid, x, y, left, end, bottom, series, dates } = plot;
    const id = stage.id + "-area";
    const close = series(rows, r => r.price);
    const shade = `<path d="${close}L${end},${bottom}H${left}Z" fill="url(#${id})"/>`;
    let prevX = -100;
    const bands = stateBands(plot, rows, r => r.state, (key, a, b, i) => {
      const color = `var(--${lamp(key)[1]})`;
      let result = line(a, bottom + 9, b, bottom + 9, color, 4, 'opacity=".78"');
      // Keep the complete state band, stagger visual change markers at dense scales.
      if (i && x(i) - prevX > 9 && i !== n - 1) {
        result += `<g class="switch-marker"><title>${esc(rows[i].date)} · ${lamp(key)[0]}</title>${dot(x(i), y(rows[i].price), color, 3.15)}</g>`;
        prevX = x(i);
      }
      return result;
    });
    const refLines = refs.map(([name, label, price, tone], i) => {
      const color = `var(--${tone})`, pos = y(price);
      const alignRight = i > 0;
      return `<g class="ref-${name}">${line(left, pos, end, pos, color, 1.2, 'stroke-dasharray="5 4"')}
        <g paint-order="stroke" stroke="var(--surface)" stroke-width="3">${text(alignRight ? end : left, pos - 4, label + " $" + fmt(price), alignRight ? "end" : "start", color)}</g></g>`;
    }).join("");
    const svg = grid + fill(id, .23) + shade + path(series(rows, r => r.ma200), "var(--ma-long)", 1.5)
      + path(series(rows, r => r.ma20), short, 1.25) + path(close, primary, opts.fullscreen ? 2.05 : 1.85)
      + bands + dates(rows) + refLines;
    mount(stage, hud, opts, plot, {
      label: opts.symbol + " 收盘、均线与切灯", svg, points: rows.map((r, i) => [i, r.price]),
      read(i) {
        const r = rows[i], [state, tone] = lamp(r.state);
        return `<div class="quote-hero"><strong class="hero-value">${unit}${fmt(r.price)}</strong>
          <span><small><time>${esc(r.date)}</time></small><b style="color:var(--${tone})">${state}</b></span></div>
          <div class="hud-secondary"><span>MA20 <b>${fmt(r.ma20)}</b></span><span>MA200 <b>${fmt(r.ma200)}</b></span><span>波动 <b>${finite(r.volatility) ? fmt(r.volatility) + "%" : "—"}</b></span></div>`;
      },
    });
  }

  function renderSmhChart(stage, hud, rows, opts = {}) {
    const series = (rows || []).map(r => ({ date: r[0], price: r[1], ma20: r[2], ma200: r[4], volatility: r[5], state: r[7] }));
    renderTrendChart(stage, hud, series, { ...opts, symbol: "SMH" });
  }

  function renderBacktestChart(stage, hud, data, opts = {}) {
    if (!stage) return;
    if (data?.length < 2 || !data?.[0]?.[1] || !data[0][2]) return empty(stage, hud);
    if (deferIfUnmeasured(stage, () => renderBacktestChart(stage, hud, data, opts))) return;
    const rows = data.map(([date, financing, underlying, state]) => ({
      date, v2: financing / data[0][1] * 100, base: underlying / data[0][2] * 100,
      stage: parseFinancingStage(state),
    }));
    const values = rows.flatMap(r => [r.v2, r.base]).filter(v => v > 0);
    const log = Math.max(...values) / Math.max(1, Math.min(...values)) > 6;
    const plot = layout(stage, [0, rows.length - 1], values, { log, right: 46 });
    if (!plot) return;
    const { grid, series, dates, top, height } = plot;
    const periods = stateBands(plot, rows, r => r.stage.active, (on, a, b) =>
      on && b > a ? `<rect x="${px(a)}" y="${px(top)}" width="${px(Math.max(0, b - a))}" height="${px(Math.max(0, height))}" fill="var(--ok)" opacity=".075"/>` : "");
    const svg = periods + grid + path(series(rows, r => r.base), "#94a3b8", 1.5)
      + path(series(rows, r => r.v2), primary, 1.65) + dates(rows);
    mount(stage, hud, opts, plot, {
      label: "融资与纯底仓净值对比", svg, points: rows.map((r, i) => [i, r.v2]),
      read(i) {
        const r = rows[i];
        return pair(`<span>${esc(r.date)}</span><b>V3.2 ${signed(r.v2 - 100)}</b>`,
          `<span>纯底仓 <b>${signed(r.base - 100)}</b></span><span>${r.stage.active ? "融资中 · " : ""}${esc(r.stage.label)}${log ? " · 对数轴" : ""}</span>`);
      },
    });
  }

  function renderAnalogsChart(stage, hud, data, index = 0, opts = {}) {
    if (!stage) return;
    const analog = data?.analogs?.[index] || data?.analogs?.[0];
    if (!analog || !data.past_offsets?.length || !data.fwd_offsets?.length) return empty(stage, hud);
    if (deferIfUnmeasured(stage, () => renderAnalogsChart(stage, hud, data, index, opts))) return;
    const { past_offsets: past, fwd_offsets: fwd, current_past: cur, envelope: env = {}, summary = {} } = data;
    const { p25 = [], p50 = [], p75 = [] } = env;
    const values = [-10, 10, ...cur, ...analog.past, ...analog.fwd, ...p25, ...p50, ...p75];
    const plot = layout(stage, [past[0], fwd.at(-1)], values, { format: v => fmt(v, 0) + "%" });
    if (!plot) return;
    const { x, y, grid, series, labels, left, end, top, bottom } = plot;
    const trace = (offsets, arr) => series(offsets, (_, i) => arr[i], d => d);
    const band = fwd.map((d, i) => [d, p25[i], p75[i]]).filter(row => row.every(finite));
    const area = band.length ? `<polygon points="${[...band.map(([d,, hi]) => [x(d), y(hi)]),
      ...[...band].reverse().map(([d, lo]) => [x(d), y(lo)])].map(([a,b]) => px(a) + "," + px(b)).join(" ")}" fill="var(--ok)" opacity=".13"/>` : "";
    const marks = [past[0], 0];
    if (end - x(0) > 130) marks.push(60);
    marks.push(fwd.at(-1));
    const offsetLabel = n => !n ? "今天" : signed(n, " 日", 0);
    const svg = grid + area + line(left, y(0), end, y(0), "var(--line-strong)")
      + line(x(0), top, x(0), bottom, muted, .8, 'stroke-dasharray="3 3"')
      + path(trace(past, analog.past), short, 1.6) + path(trace(fwd, analog.fwd), short, 1.65, 'stroke-dasharray="5 3"')
      + path(trace(fwd, p50), "var(--ok)", 1.5, 'stroke-dasharray="3 3"') + path(trace(past, cur), primary, 2.2)
      + labels(marks, offsetLabel);
    const samples = [
      ...past.map((d, i) => [d, cur[i], analog.past[i]]),
      ...fwd.map((d, i) => [d, p50[i] ?? analog.fwd[i], analog.fwd[i], p50[i]]).filter(([d]) => d > 0),
    ].filter(([, v]) => finite(v));
    if (!samples.length) return empty(stage, hud);
    mount(stage, hud, opts, plot, {
      label: "相似历史路径及远期分位", svg, points: samples, initial: samples.findIndex(r => r[0] === 0),
      read(i) {
        const [d, v, historical, median] = samples[i];
        if (!d) return pair(`<span>对比 <b>${esc(analog.short_label || analog.title)}</b></span><span>${esc(analog.end_date)}</span>`,
          `<span>+120 日中位 <b>${signed(summary.median_120)}</b></span><span>样本上涨占比 <b>${fmt(summary.win_rate_120, 0)}%</b></span>`);
        return pair(`<span>${offsetLabel(d)}</span><b>${d > 0 ? "历史中位" : "当前"} ${signed(d > 0 ? median : v)}</b>`,
          `<span>${esc(analog.short_label || analog.end_date)}</span><span>相似期 <b>${signed(historical)}</b></span>`);
      },
    });
  }


  // Actual rounds use a Gaussian kernel. A three-quantile outline is schematic only.
  // Neither curve is used to derive a probability or a payoff ratio.
  function returnDistribution(id, { p20, p50, p80, horizon }, rounds = null) {
    if (![p20, p50, p80].every(finite) || p20 > p50 || p50 > p80) return "";
    const values = rounds?.sortedRounds.map(r => r.excess) || [];
    const observed = values.length > 0;
    const bell = z => Math.exp(-.5 * z * z);
    const spread = Math.max(1, p80 - p20);
    const bandwidth = Math.max(.5, .35 * spread * Math.pow(Math.max(values.length, 1), -.2));
    const height = v => observed
      ? values.reduce((sum, n) => sum + bell((v - n) / bandwidth), 0)
      : bell(.8416 * (v - p50) / Math.max(.5, v < p50 ? p50 - p20 : p80 - p50));
    const lo = Math.max(id === "v32" ? -Infinity : -100,
      Math.min(-1, observed ? values[0] - 2 * bandwidth : p20 - spread));
    const hi = Math.max(1, observed ? values.at(-1) + 2 * bandwidth : p80 + spread);
    const ticks = niceTicks(lo, hi, 7);
    const left = 2, right = 318, base = 84;
    const x = v => left + (v - lo) / (hi - lo) * (right - left);
    const sides = [[lo, 0], [0, hi]].map(([a, b]) => {
      const steps = Math.max(2, Math.ceil((x(b) - x(a)) / 2));
      return Array.from({ length: steps + 1 }, (_, i) => {
        const v = a + (b - a) * i / steps;
        return [x(v), height(v)];
      });
    });
    const peak = Math.max(...sides.flat().map(p => p[1]));
    if (!(peak > 0)) return "";
    const curves = sides.map((side, i) => {
      const tone = i ? "var(--gain)" : "var(--loss)";
      const name = `dist-${id}-${i}`;
      const d = "M" + side.map(([a, b]) => px(a) + " " + px(base - b / peak * 75)).join(" L");
      return `<defs><linearGradient id="${name}" x2="0" y2="${base}" gradientUnits="userSpaceOnUse">
        <stop stop-color="${tone}" stop-opacity=".38"/><stop offset="1" stop-color="${tone}" stop-opacity=".09"/>
      </linearGradient></defs>
      <path class="area" d="${d} V${base} H${px(side[0][0])} Z" fill="url(#${name})"/>
      ${path(d, tone, 2.1)}`;
    }).join("");
    const unit = rounds?.returnBasis === "fallback_pp" ? " pp" : "%";
    const basis = unit === " pp" ? "原算术差" : observed || horizon === "round" ? "对数复利超额" : "1 年相对超额";
    const label = (observed ? `已结束轮次的${basis}分布` : `按第 20、50、80 百分位绘制的${id === "v32" ? basis : "收益"}示意`)
      + `，中位数 ${signed(p50, unit)}，虚线为零`;
    return `<svg viewBox="0 0 320 107" role="img" aria-label="${esc(label)}">
      ${curves}
      ${line(left, base, right, base, "var(--line-strong)")}
      ${line(x(0), 2, x(0), base + 3, muted, 1, 'stroke-dasharray="3 3"')}
      ${ticks.map(n => {
        const label = signed(n, unit, Number.isInteger(n) ? 0 : 1);
        const inset = label.length * 3.6 + 2;
        return text(clamp(x(n), inset, 320 - inset), 102, label, "middle", n ? muted : "var(--ink)");
      }).join("")}
    </svg>`;
  }

  function renderKellyChart(stage, hud, model, opts = {}) {
    if (!stage) return;
    const curve = model?.curve;
    if (!curve?.length) return empty(stage, hud);
    if (deferIfUnmeasured(stage, () => renderKellyChart(stage, hud, model, opts))) return;
    const base = curve[0].g, max = curve.at(-1).marginPct;
    const plot = layout(stage, [0, max], [-2, 10, ...curve.map(p => p.g)], { format: v => fmt(v, 0) + "%" });
    if (!plot) return;
    const { x, y, grid, series, labels, left, end, top, height, bottom } = plot;
    const half = clamp(model.safeCapPct, 0, max);
    const reference = line(x(half), top, x(half), bottom, "#7890aa", 1.4, 'stroke-dasharray="4 4"')
      + text(x(half) + 3, top + 11, `模型半凯利参考 ${half}%`, "start");
    const markers = model.tiers.map(p => dot(x(p.marginPct), y(p.g),
      p.tied ? muted : p.beatsBase ? primary : "var(--danger)")).join("");
    const curvePath = series(curve, r => r.g, r => r.marginPct);
    const svg = grid
      + `<path d="${curvePath} V${px(y(base))} H${px(left)}Z" fill="var(--brand)" opacity=".075"/>`
      + line(left, y(0), end, y(0), "var(--warn)", .9)
      + line(left, y(base), end, y(base), muted, .8, 'stroke-dasharray="4 3"')
      + reference
      + path(curvePath, primary, 2.3) + markers
      + labels([0, 35, 75, 110, 150], v => v + "%");
    mount(stage, hud, opts, plot, {
      label: "融资比例与对数增长率", svg, initial: 0,
      points: curve.map(p => [p.marginPct, p.g]),
      read(i) {
        const p = curve[i];
        return pair(`<span>融资 <b>${p.marginPct}%</b> · ${fmt(p.L)}×</span><b>对数增长率 ${signed(p.g)}</b>`,
          `<span>波动损耗 <b>−${fmt(p.drag, 1)}%</b></span><span>较底仓 <b>${esc(p.deltaText)} pp/年</b></span>`);
      },
    });
  }

  function renderWaterfallChart(stage, hud, rows, mean, opts = {}) {
    if (!stage) return;
    if (!rows?.length) return empty(stage, hud);
    if (deferIfUnmeasured(stage, () => renderWaterfallChart(stage, hud, rows, mean, opts))) return;
    const legacy = rows[0].returnBasis === "fallback_pp";
    const unit = legacy ? " pp" : "%";
    const basis = legacy ? "原算术差" : "对数复利超额";
    const plot = layout(stage, [0, rows.length], [0, ...rows.map(r => r.excess)], { format: v => fmt(v, 0) + unit });
    if (!plot) return;
    const { x, y, grid, left, end, top, height, W, H, width } = plot;
    const tail = rows.findIndex(r => r.isTopTail);
    const barWidth = Math.max(1, width / rows.length * .75);
    const zero = y(0);
    const bars = rows.map((r, i) => {
      const pos = y(r.excess);
      const color = r.excess <= 0 ? "loss" : r.isTopTail ? "gold" : "gain";
      return `<rect class="wf-bar" x="${px(x(i + .5) - barWidth / 2)}" width="${px(barWidth)}" y="${px(Math.min(zero, pos))}"
        height="${px(Math.max(.8, Math.abs(zero - pos)))}" rx="1" fill="var(--${color})"/>`;
    }).join("");
    const tailW = tail < 0 ? 0 : Math.max(0, end - x(tail));
    const svg = grid + (tailW > 0 ? `<rect x="${px(x(tail))}" y="${px(top)}" width="${px(tailW)}" height="${px(Math.max(0, height))}" fill="var(--warn)" opacity=".07"/>` : "")
      + line(left, zero, end, zero, "var(--line-strong)") + bars
      + (finite(mean) ? line(left, y(mean), end, y(mean), muted, .95, 'stroke-dasharray="3 3"') : "")
      + text(left, H - 5, "最低超额", "start") + text((W - 36) / 2, H - 5, "均值 " + signed(mean, unit))
      + text(end, H - 5, "最高超额", "end");
    mount(stage, hud, opts, plot, {
      label: `各轮融资${basis}从低到高排列`, svg, points: rows.map((r, i) => [i + .5, r.excess]),
      read(i) {
        const r = rows[i];
        const other = finite(r.relExcess) ? `<span>相对 S/B−1 ${signed(r.relExcess)}</span>` : "";
        return pair(`<span>排名 ${rows.length - i} / ${rows.length}</span><b>${basis} ${signed(r.excess, unit)}</b>`,
          `${other}<span>${r.days != null ? "持仓 " + r.days + " 天" : ""}</span><span>${esc(r.start_date)} 至 ${esc(r.end_date)}</span>`);
      },
    });
  }

  function renderRecoveryChart(stage, hud, data, selected, opts = {}) {
    if (!stage) return;
    if (!data?.episodes?.length || !data.path_offsets?.length) return empty(stage, hud);
    if (deferIfUnmeasured(stage, () => renderRecoveryChart(stage, hud, data, selected, opts))) return;
    const { episodes, path_offsets: offsets, median_path: median = [] } = data;
    const active = episodes.find(e => e.key === selected) || episodes.at(-1);
    const values = [0, ...median, ...episodes.flatMap(e => e.dd_path)];
    const plot = layout(stage, [0, offsets.at(-1)], values, { format: v => fmt(v, 0) + "%" });
    if (!plot) return;
    const { y, grid, labels, series, left, end, top } = plot;
    const trace = ys => series(offsets, (_, i) => ys[i], d => d);
    const palette = { ok: primary, warn: "var(--warn)", danger: "var(--danger)" };
    const other = episodes.filter(e => e !== active).map(e =>
      path(trace(e.dd_path), palette[e.tone] || muted, 1.2, 'stroke-opacity=".24"')).join("");
    const recovW = Math.max(0, end - left), recovH = Math.max(0, y(0) - top);
    const svg = grid + (recovW > 0 && recovH > 0 ? `<rect x="${px(left)}" y="${px(top)}" width="${px(recovW)}" height="${px(recovH)}" fill="var(--ok)" opacity=".08"/>` : "")
      + line(left, y(0), end, y(0), "var(--ok)", 1, 'opacity=".55"')
      + other + path(trace(median), muted, 1.4, 'stroke-dasharray="4 4"')
      + path(trace(active.dd_path), palette[active.tone] || primary, 2.4)
      + labels([0,60,120,180,250], v => v + " 日");
    const points = offsets.map((d,i) => [d, active.dd_path[i], median[i]]).filter(p => finite(p[1]));
    if (!points.length) return empty(stage, hud);
    mount(stage, hud, opts, plot, {
      label: "回撤修复路径 " + active.label, svg, points, initial: 0,
      read(i) {
        const [d, dd, med] = points[i];
        const duration = active.days_to_recovery != null ? active.days_to_recovery + " 日" : "未修复";
        return pair(`<span><b>${esc(active.label)}</b></span><span>${esc(active.regime)}</span>`,
          i ? `<span>第 ${d} 日 <b>${signed(dd)}</b></span><span>中位 <b>${signed(med)}</b></span>`
            : `<span>续跌 <b>${signed(active.further_dd)}</b></span><span>回本 <b>${duration}</b></span>`);
      },
    });
  }

  let fullscreen = null;
  let frame = 0;
  function renderFullscreen() {
    if (!fullscreen) return;
    const { overlay, render } = fullscreen;
    overlay.classList.toggle("is-rotated", innerHeight > innerWidth);
    render(byId("fs-chart-stage"), byId("fs-chart-hud"), () => overlay.classList.contains("is-rotated"));
  }

  function openFullscreenChart({ title, controlsHtml = "", legendHtml = "", onRender, onBindControls }) {
    const overlay = byId("fs-chart-overlay");
    const controls = byId("fs-chart-controls");
    if (!overlay || fullscreen) return;
    fullscreen = { overlay, render: onRender, trigger: document.activeElement };
    byId("fs-chart-title").textContent = title;
    controls.innerHTML = controlsHtml;
    byId("fs-chart-legend").innerHTML = legendHtml;
    overlay.inert = false;
    overlay.setAttribute("aria-hidden", "false");
    overlay.classList.add("is-open");
    byId("fs-chart-close").focus({ preventScroll: true });
    document.querySelectorAll(".appbar,.app-main,.tabbar").forEach(n => { n.inert = true; });
    onBindControls?.(controls, renderFullscreen);
    renderFullscreen();
    // The CSS fallback must already work while Android processes the lock request.
    try {
      screen.orientation?.lock?.("landscape").then(() => {
        if (!fullscreen) screen.orientation.unlock();
      }).catch(() => {});
    } catch {}
  }

  function closeFullscreenChart() {
    if (!fullscreen) return;
    const { overlay, trigger } = fullscreen;
    fullscreen = null;
    overlay.inert = true;
    document.querySelectorAll(".appbar,.app-main,.tabbar").forEach(n => { n.inert = false; });
    overlay.classList.remove("is-open", "is-rotated");
    overlay.setAttribute("aria-hidden", "true");
    clearInteraction(byId("fs-chart-stage"));
    const controls = byId("fs-chart-controls");
    controls.onclick = controls.onchange = null;
    overlay.querySelectorAll("#fs-chart-stage,#fs-chart-hud,#fs-chart-controls,#fs-chart-legend").forEach(n => n.replaceChildren());
    try { screen.orientation?.unlock?.(); } catch {}
    window.dispatchEvent(new Event("wealth-chart-closed"));
    if (trigger?.id) byId(trigger.id)?.focus({ preventScroll: true });
  }

  window.addEventListener("resize", () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (fullscreen) renderFullscreen();
      else window.dispatchEvent(new Event("wealth-chart-resize"));
    });
  }, { passive: true });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && fullscreen) closeFullscreenChart();
  });

  window.wealthMobileCharts = Object.freeze({
    renderTrendChart, renderSmhChart, renderBacktestChart, renderAnalogsChart,
    returnDistribution, renderKellyChart, renderWaterfallChart, renderRecoveryChart, openFullscreenChart, closeFullscreenChart,
  });
})();
