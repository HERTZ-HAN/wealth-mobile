"use strict";

/**
 * 财富手机APP V2 · 移动原生高清矢量图表引擎 + 智能横屏全屏看图器
 *
 * 特点：
 * 1. 专为手机触屏打造：高对比度线条、清晰大号坐标字、零遮挡顶部 HUD 读数条；
 * 2. 支持 4 种核心专业金融图表：
 *    - trend：QQQ / SPX 价格 + 200日均线 + 20日线 + 底部 V2 开关状态色带
 *    - smh：SMH 价格通道 + MA200/MA20 + 卖点1/成本线（完整版）+ 底部灯号色带
 *    - backtest：V3.2 融资策略净值 vs 100% 纯底仓（自动对数/线性切换）+ 杠杆区间底纹
 *    - analogs：历史韵律相似拟合（当前曲线 + 历史最像曲线 + 未来 P25-P75 预测区间带）
 * 3. 双引擎横屏全屏看图：
 *    - 优先尝试 screen.orientation.lock('landscape')；
 *    - 在 iOS Safari 等不支持 API 锁屏的手机竖握态下，自动启用 90° CSS 旋转铺满长边，
 *      并自动对触摸事件坐标 (clientX, clientY) 做逆旋转映射，手指横滑十字准星丝滑精准！
 */
(() => {
  const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const fmt2 = (v) => (Number.isFinite(v) ? v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—");
  const fmtPct = (v, signed = true) =>
    Number.isFinite(v) ? `${signed && v > 0 ? "+" : ""}${v.toFixed(1)}%` : "—";

  function downsample(arr, maxPoints) {
    if (!Array.isArray(arr) || arr.length <= maxPoints) return arr || [];
    const step = (arr.length - 1) / (maxPoints - 1);
    const out = [];
    for (let i = 0; i < maxPoints; i += 1) {
      out.push(arr[Math.round(i * step)]);
    }
    return out;
  }

  /**
   * 绑定单指触摸/鼠标滑动查价（自动兼容正常模式与 90° 旋转横屏全屏模式！）
   */
  function bindInteractiveScrub(stageEl, count, padLeftRatio, padRightRatio, onIndex, isRotatedFn = () => false) {
    if (!stageEl || count <= 1) return;
    let active = false;

    const locate = (clientX, clientY) => {
      const rect = stageEl.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      let ratio;
      if (isRotatedFn()) {
        // 顺时针旋转 90° 后：图表视觉上的“从左到右”对应物理屏幕的“从上到下”(clientY)
        const relY = (clientY - rect.top) / rect.height;
        ratio = (relY - padLeftRatio) / Math.max(0.05, 1 - padLeftRatio - padRightRatio);
      } else {
        const relX = (clientX - rect.left) / rect.width;
        ratio = (relX - padLeftRatio) / Math.max(0.05, 1 - padLeftRatio - padRightRatio);
      }
      const clamped = Math.max(0, Math.min(1, ratio));
      const idx = Math.round(clamped * (count - 1));
      onIndex(idx);
    };

    const onPointerDown = (e) => {
      active = true;
      locate(e.clientX, e.clientY);
    };
    const onPointerMove = (e) => {
      if (!active && e.pointerType !== "mouse") return;
      if (e.pointerType === "mouse" && e.buttons === 0 && !active) {
        locate(e.clientX, e.clientY);
        return;
      }
      if (active) locate(e.clientX, e.clientY);
    };
    const onPointerUp = () => {
      active = false;
    };

    stageEl.onpointerdown = onPointerDown;
    stageEl.onpointermove = onPointerMove;
    stageEl.onpointerup = onPointerUp;
    stageEl.onpointercancel = onPointerUp;
  }

  /* ========================================================================
   * 图表 1：QQQ / SPX 走势 + 200日均线 + V2 开关色带
   * ======================================================================== */
  function renderTrendChart(stageEl, hudEl, rawRows, opts = {}) {
    const isFs = Boolean(opts.fullscreen);
    const isRotatedFn = opts.isRotatedFn || (() => false);
    const rows = downsample(rawRows, isFs ? 360 : 180);
    if (!stageEl || rows.length < 2) {
      if (stageEl) stageEl.innerHTML = `<div style="display:grid;place-items:center;height:100%;color:var(--muted);font-size:13px;">暂无走势数据</div>`;
      return;
    }

    const W = isFs ? 860 : 400;
    const H = isFs ? 300 : 228;
    const pad = { top: 14, right: 12, bottom: 38, left: 46 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom - 14; // 底部留 14px 给 V2 状态色带

    const vals = [];
    for (const r of rows) {
      if (Number.isFinite(r.price)) vals.push(r.price);
      if (Number.isFinite(r.ma200)) vals.push(r.ma200);
    }
    const minV = Math.min(...vals) * 0.97;
    const maxV = Math.max(...vals) * 1.03;
    const xAt = (i) => pad.left + (i / (rows.length - 1)) * plotW;
    const yAt = (v) => pad.top + (1 - (v - minV) / Math.max(1e-6, maxV - minV)) * plotH;

    const pathOf = (key) => {
      let d = "";
      let started = false;
      rows.forEach((r, i) => {
        const v = r[key];
        if (!Number.isFinite(v)) { started = false; return; }
        d += `${started ? "L" : "M"}${xAt(i).toFixed(1)},${yAt(v).toFixed(1)} `;
        started = true;
      });
      return d.trim();
    };

    const pricePath = pathOf("price");
    const ma200Path = pathOf("ma200");
    const ma20Path = pathOf("ma20");
    const areaPath = `${pricePath} L${xAt(rows.length - 1).toFixed(1)},${(pad.top + plotH).toFixed(1)} L${xAt(0).toFixed(1)},${(pad.top + plotH).toFixed(1)} Z`;

    // 底部 V2 状态色带合并段
    const bandY = pad.top + plotH + 6;
    const bandH = 7;
    const stateColor = (st) => (st === "可开" ? "#0d9488" : st === "持有不新开" ? "#d97706" : "#dc2626");
    let bands = "";
    let segStart = 0;
    for (let i = 1; i <= rows.length; i += 1) {
      if (i === rows.length || rows[i].state !== rows[segStart].state) {
        const x1 = xAt(segStart);
        const x2 = xAt(Math.min(rows.length - 1, i));
        bands += `<rect x="${x1.toFixed(1)}" y="${bandY}" width="${Math.max(1.5, x2 - x1).toFixed(1)}" height="${bandH}" fill="${stateColor(rows[segStart].state)}" opacity="0.88" rx="1"/>`;
        segStart = i;
      }
    }

    // Y 轴 4 条刻度
    let yGrid = "";
    for (let k = 0; k <= 3; k += 1) {
      const v = minV + ((maxV - minV) * k) / 3;
      const y = yAt(v);
      yGrid += `<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${W - pad.right}" y2="${y.toFixed(1)}" stroke="currentColor" stroke-opacity="0.09" stroke-dasharray="3 3"/>`;
      yGrid += `<text x="${pad.left - 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="currentColor" fill-opacity="0.58" font-size="${isFs ? 11 : 10}">${v >= 1000 ? Math.round(v) : v.toFixed(0)}</text>`;
    }

    // X 轴日期刻度（首 / 中 / 尾）
    const tickIndices = isFs
      ? [0, Math.floor(rows.length * 0.25), Math.floor(rows.length * 0.5), Math.floor(rows.length * 0.75), rows.length - 1]
      : [0, Math.floor(rows.length * 0.5), rows.length - 1];
    const xTicks = tickIndices.map((idx, pos) => {
      const anchor = pos === 0 ? "start" : pos === tickIndices.length - 1 ? "end" : "middle";
      return `<text x="${xAt(idx).toFixed(1)}" y="${H - 6}" text-anchor="${anchor}" fill="currentColor" fill-opacity="0.55" font-size="${isFs ? 11 : 10}">${esc(rows[idx].date)}</text>`;
    }).join("");

    const gradId = `tg-${Math.random().toString(36).slice(2, 7)}`;
    stageEl.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="市场走势与均线图">
        <defs>
          <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#0d9488" stop-opacity="0.22"/>
            <stop offset="100%" stop-color="#0d9488" stop-opacity="0.01"/>
          </linearGradient>
        </defs>
        ${yGrid}
        <path d="${areaPath}" fill="url(#${gradId})"/>
        ${ma200Path ? `<path d="${ma200Path}" fill="none" stroke="#d97706" stroke-width="${isFs ? 2 : 1.6}" stroke-dasharray="5 4"/>` : ""}
        ${ma20Path ? `<path d="${ma20Path}" fill="none" stroke="#6366f1" stroke-width="1.2" stroke-opacity="0.72"/>` : ""}
        <path d="${pricePath}" fill="none" stroke="#0d9488" stroke-width="${isFs ? 2.4 : 2}" stroke-linejoin="round"/>
        ${bands}
        ${xTicks}
        <line class="ch-vline" x1="0" y1="${pad.top}" x2="0" y2="${pad.top + plotH}" stroke="currentColor" stroke-opacity="0.35" stroke-dasharray="3 3" visibility="hidden"/>
        <circle class="ch-dot" cx="0" cy="0" r="${isFs ? 5 : 4}" fill="#0d9488" stroke="var(--surface)" stroke-width="2" visibility="hidden"/>
      </svg>
    `;

    const vline = stageEl.querySelector(".ch-vline");
    const dot = stageEl.querySelector(".ch-dot");
    const unit = opts.symbol === "^GSPC" ? "" : "$";
    const stateLabel = (s) => (s === "可开" ? "可新开" : s === "持有不新开" ? "仅持有" : "关闭");

    const updateCursor = (idx) => {
      const r = rows[idx];
      if (!r) return;
      const cx = xAt(idx).toFixed(1);
      const cy = yAt(r.price).toFixed(1);
      vline?.setAttribute("x1", cx);
      vline?.setAttribute("x2", cx);
      vline?.setAttribute("visibility", "visible");
      dot?.setAttribute("cx", cx);
      dot?.setAttribute("cy", cy);
      dot?.setAttribute("visibility", "visible");
      if (hudEl) {
        const tone = r.state === "可开" ? "var(--ok)" : r.state === "持有不新开" ? "var(--warn)" : "var(--danger)";
        hudEl.innerHTML = `
          <span><strong>${esc(r.date)}</strong> · 收盘 <strong>${unit}${fmt2(r.price)}</strong></span>
          <span>MA200 <b>${unit}${fmt2(r.ma200)}</b> · 波动 <b>${fmt2(r.volatility)}%</b> · <b style="color:${tone}">${stateLabel(r.state)}</b></span>
        `;
      }
    };

    updateCursor(rows.length - 1);
    bindInteractiveScrub(stageEl, rows.length, pad.left / W, pad.right / W, updateCursor, isRotatedFn);
  }

  /* ========================================================================
   * 图表 2：SMH 半导体价格通道 + 买卖参考线 + [完整版: 成本线]
   * ======================================================================== */
  function renderSmhChart(stageEl, hudEl, rawDaily, opts = {}) {
    const isFs = Boolean(opts.fullscreen);
    const isRotatedFn = opts.isRotatedFn || (() => false);
    const rows = downsample(rawDaily, isFs ? 260 : 140);
    if (!stageEl || rows.length < 2) {
      if (stageEl) stageEl.innerHTML = `<div style="display:grid;place-items:center;height:100%;color:var(--muted);font-size:13px;">暂无 SMH 行情数据</div>`;
      return;
    }
    // row format: [date, close, ma20, ma60, ma200, vol20, scissors, state]
    const W = isFs ? 860 : 400;
    const H = isFs ? 300 : 228;
    const pad = { top: 16, right: 12, bottom: 38, left: 46 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom - 14;

    const costLine = opts.showCost && Number.isFinite(opts.avgCost) && opts.avgCost > 0 ? opts.avgCost : null;
    const sell1Line = Number.isFinite(opts.sell1) && opts.sell1 > 0 ? opts.sell1 : null;

    const vals = [];
    rows.forEach((r) => {
      if (Number.isFinite(r[1])) vals.push(r[1]);
      if (Number.isFinite(r[4])) vals.push(r[4]);
    });
    if (costLine) vals.push(costLine);
    if (sell1Line) vals.push(sell1Line);

    const minV = Math.min(...vals) * 0.96;
    const maxV = Math.max(...vals) * 1.04;
    const xAt = (i) => pad.left + (i / (rows.length - 1)) * plotW;
    const yAt = (v) => pad.top + (1 - (v - minV) / Math.max(1e-6, maxV - minV)) * plotH;

    const buildPath = (colIdx) => {
      let d = "";
      let started = false;
      rows.forEach((r, i) => {
        const v = r[colIdx];
        if (!Number.isFinite(v)) { started = false; return; }
        d += `${started ? "L" : "M"}${xAt(i).toFixed(1)},${yAt(v).toFixed(1)} `;
        started = true;
      });
      return d.trim();
    };

    const closePath = buildPath(1);
    const ma20Path = buildPath(2);
    const ma200Path = buildPath(4);

    const bandY = pad.top + plotH + 6;
    const colorMap = { red: "#dc2626", orange: "#f59e0b", blue: "#0284c7", green: "#0d9488" };
    let bands = "";
    let s = 0;
    for (let i = 1; i <= rows.length; i += 1) {
      if (i === rows.length || rows[i][7] !== rows[s][7]) {
        const x1 = xAt(s);
        const x2 = xAt(Math.min(rows.length - 1, i));
        bands += `<rect x="${x1.toFixed(1)}" y="${bandY}" width="${Math.max(1.5, x2 - x1).toFixed(1)}" height="7" fill="${colorMap[rows[s][7]] || "#94a3b8"}" opacity="0.88" rx="1"/>`;
        s = i;
      }
    }

    let yGrid = "";
    for (let k = 0; k <= 3; k += 1) {
      const v = minV + ((maxV - minV) * k) / 3;
      const y = yAt(v);
      yGrid += `<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${W - pad.right}" y2="${y.toFixed(1)}" stroke="currentColor" stroke-opacity="0.09" stroke-dasharray="3 3"/>`;
      yGrid += `<text x="${pad.left - 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="currentColor" fill-opacity="0.58" font-size="${isFs ? 11 : 10}">$${Math.round(v)}</text>`;
    }

    const refLines = [
      sell1Line ? `<line x1="${pad.left}" y1="${yAt(sell1Line).toFixed(1)}" x2="${W - pad.right}" y2="${yAt(sell1Line).toFixed(1)}" stroke="#dc2626" stroke-width="1.3" stroke-dasharray="4 4"/><text x="${W - pad.right - 2}" y="${(yAt(sell1Line) - 4).toFixed(1)}" text-anchor="end" fill="#dc2626" font-size="10" font-weight="700">卖点1 $${Math.round(sell1Line)}</text>` : "",
      costLine ? `<line x1="${pad.left}" y1="${yAt(costLine).toFixed(1)}" x2="${W - pad.right}" y2="${yAt(costLine).toFixed(1)}" stroke="#eab308" stroke-width="1.6" stroke-dasharray="6 3"/><text x="${W - pad.right - 2}" y="${(yAt(costLine) - 4).toFixed(1)}" text-anchor="end" fill="#eab308" font-size="10.5" font-weight="750">你的成本 $${Math.round(costLine)}</text>` : "",
    ].join("");

    const tickIndices = isFs
      ? [0, Math.floor(rows.length * 0.25), Math.floor(rows.length * 0.5), Math.floor(rows.length * 0.75), rows.length - 1]
      : [0, Math.floor(rows.length * 0.5), rows.length - 1];
    const xTicks = tickIndices.map((idx, pos) => {
      const anchor = pos === 0 ? "start" : pos === tickIndices.length - 1 ? "end" : "middle";
      return `<text x="${xAt(idx).toFixed(1)}" y="${H - 6}" text-anchor="${anchor}" fill="currentColor" fill-opacity="0.55" font-size="${isFs ? 11 : 10}">${esc(rows[idx][0])}</text>`;
    }).join("");

    stageEl.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="SMH 半导体价格通道图">
        ${yGrid}
        ${refLines}
        ${ma200Path ? `<path d="${ma200Path}" fill="none" stroke="#d97706" stroke-width="1.6" stroke-dasharray="5 4"/>` : ""}
        ${ma20Path ? `<path d="${ma20Path}" fill="none" stroke="#6366f1" stroke-width="1.3" stroke-opacity="0.8"/>` : ""}
        <path d="${closePath}" fill="none" stroke="#0d9488" stroke-width="${isFs ? 2.4 : 2}" stroke-linejoin="round"/>
        ${bands}
        ${xTicks}
        <line class="ch-vline" x1="0" y1="${pad.top}" x2="0" y2="${pad.top + plotH}" stroke="currentColor" stroke-opacity="0.35" stroke-dasharray="3 3" visibility="hidden"/>
        <circle class="ch-dot" cx="0" cy="0" r="${isFs ? 5 : 4}" fill="#0d9488" stroke="var(--surface)" stroke-width="2" visibility="hidden"/>
      </svg>
    `;

    const vline = stageEl.querySelector(".ch-vline");
    const dot = stageEl.querySelector(".ch-dot");
    const lampName = { orange: "橙灯高波", red: "红灯过热", blue: "蓝灯修复", green: "绿灯巡航" };

    const updateCursor = (idx) => {
      const r = rows[idx];
      if (!r) return;
      const cx = xAt(idx).toFixed(1);
      const cy = yAt(r[1]).toFixed(1);
      vline?.setAttribute("x1", cx);
      vline?.setAttribute("x2", cx);
      vline?.setAttribute("visibility", "visible");
      dot?.setAttribute("cx", cx);
      dot?.setAttribute("cy", cy);
      dot?.setAttribute("visibility", "visible");
      if (hudEl) {
        hudEl.innerHTML = `
          <span><strong>${esc(r[0])}</strong> · SMH <strong>$${fmt2(r[1])}</strong></span>
          <span>MA200 <b>$${fmt2(r[4])}</b> · 波动 <b>${fmt2(r[5])}%</b> · <b>${lampName[r[7]] || r[7]}</b></span>
        `;
      }
    };
    updateCursor(rows.length - 1);
    bindInteractiveScrub(stageEl, rows.length, pad.left / W, pad.right / W, updateCursor, isRotatedFn);
  }

  /* ========================================================================
   * 图表 3：V3.2 40年动态回测净值对比（V3.2 融资 vs 100% 纯底仓）
   * ======================================================================== */
  function renderBacktestChart(stageEl, hudEl, rawSeries, opts = {}) {
    const isFs = Boolean(opts.fullscreen);
    const isRotatedFn = opts.isRotatedFn || (() => false);
    const rows = downsample(rawSeries, isFs ? 380 : 180);
    if (!stageEl || rows.length < 2) {
      if (stageEl) stageEl.innerHTML = `<div style="display:grid;place-items:center;height:100%;color:var(--muted);font-size:13px;">暂无回测净值序列</div>`;
      return;
    }

    // 归一化为起点 = 100
    const v0 = rows[0][1] || 100;
    const b0 = rows[0][2] || 100;
    const norm = rows.map((r) => ({
      date: r[0],
      v2: (r[1] / v0) * 100,
      base: (r[2] / b0) * 100,
      stage: r[3],
    }));

    const W = isFs ? 860 : 400;
    const H = isFs ? 300 : 228;
    const pad = { top: 14, right: 12, bottom: 34, left: 50 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const allV = norm.flatMap((r) => [r.v2, r.base]).filter((x) => x > 0);
    const minRaw = Math.min(...allV);
    const maxRaw = Math.max(...allV);
    const useLog = maxRaw / Math.max(1, minRaw) > 6;

    const tr = (v) => (useLog ? Math.log10(Math.max(1, v)) : v);
    const minT = tr(minRaw) * (useLog ? 0.98 : 0.95);
    const maxT = tr(maxRaw) * (useLog ? 1.02 : 1.05);
    const xAt = (i) => pad.left + (i / (norm.length - 1)) * plotW;
    const yAt = (v) => pad.top + (1 - (tr(v) - minT) / Math.max(1e-6, maxT - minT)) * plotH;

    // 融资开启时段淡青背景底纹
    let leverBg = "";
    let s = -1;
    for (let i = 0; i <= norm.length; i += 1) {
      const on = i < norm.length && norm[i].stage !== "flat";
      if (on && s < 0) s = i;
      if (!on && s >= 0) {
        const x1 = xAt(s);
        const x2 = xAt(Math.min(norm.length - 1, i));
        leverBg += `<rect x="${x1.toFixed(1)}" y="${pad.top}" width="${Math.max(1.5, x2 - x1).toFixed(1)}" height="${plotH}" fill="#0d9488" opacity="0.1"/>`;
        s = -1;
      }
    }

    const v2Path = norm.map((r, i) => `${i === 0 ? "M" : "L"}${xAt(i).toFixed(1)},${yAt(r.v2).toFixed(1)}`).join(" ");
    const basePath = norm.map((r, i) => `${i === 0 ? "M" : "L"}${xAt(i).toFixed(1)},${yAt(r.base).toFixed(1)}`).join(" ");

    let yGrid = "";
    for (let k = 0; k <= 3; k += 1) {
      const tVal = minT + ((maxT - minT) * k) / 3;
      const v = useLog ? Math.pow(10, tVal) : tVal;
      const y = pad.top + (1 - k / 3) * plotH;
      const lbl = v >= 10000 ? `${(v / 10000).toFixed(1)}万` : v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)}`;
      yGrid += `<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${W - pad.right}" y2="${y.toFixed(1)}" stroke="currentColor" stroke-opacity="0.09" stroke-dasharray="3 3"/>`;
      yGrid += `<text x="${pad.left - 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="currentColor" fill-opacity="0.58" font-size="${isFs ? 11 : 10}">${lbl}</text>`;
    }

    const tickIndices = isFs
      ? [0, Math.floor(norm.length * 0.25), Math.floor(norm.length * 0.5), Math.floor(norm.length * 0.75), norm.length - 1]
      : [0, Math.floor(norm.length * 0.5), norm.length - 1];
    const xTicks = tickIndices.map((idx, pos) => {
      const anchor = pos === 0 ? "start" : pos === tickIndices.length - 1 ? "end" : "middle";
      return `<text x="${xAt(idx).toFixed(1)}" y="${H - 6}" text-anchor="${anchor}" fill="currentColor" fill-opacity="0.55" font-size="${isFs ? 11 : 10}">${esc(norm[idx].date)}</text>`;
    }).join("");

    stageEl.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="V3.2 回测净值对比图">
        ${leverBg}
        ${yGrid}
        <path d="${basePath}" fill="none" stroke="#94a3b8" stroke-width="${isFs ? 2 : 1.6}" stroke-dasharray="4 3"/>
        <path d="${v2Path}" fill="none" stroke="#0d9488" stroke-width="${isFs ? 2.5 : 2.1}" stroke-linejoin="round"/>
        ${xTicks}
        <line class="ch-vline" x1="0" y1="${pad.top}" x2="0" y2="${pad.top + plotH}" stroke="currentColor" stroke-opacity="0.35" stroke-dasharray="3 3" visibility="hidden"/>
        <circle class="ch-dot" cx="0" cy="0" r="${isFs ? 5 : 4}" fill="#0d9488" stroke="var(--surface)" stroke-width="2" visibility="hidden"/>
      </svg>
    `;

    const vline = stageEl.querySelector(".ch-vline");
    const dot = stageEl.querySelector(".ch-dot");
    const updateCursor = (idx) => {
      const r = norm[idx];
      if (!r) return;
      const cx = xAt(idx).toFixed(1);
      const cy = yAt(r.v2).toFixed(1);
      vline?.setAttribute("x1", cx);
      vline?.setAttribute("x2", cx);
      vline?.setAttribute("visibility", "visible");
      dot?.setAttribute("cx", cx);
      dot?.setAttribute("cy", cy);
      dot?.setAttribute("visibility", "visible");
      if (hudEl) {
        const vRet = ((r.v2 / 100) - 1) * 100;
        const bRet = ((r.base / 100) - 1) * 100;
        const stText = r.stage === "flat" ? "仅底仓" : `融资中 (${r.stage})`;
        hudEl.innerHTML = `
          <span><strong>${esc(r.date)}</strong> · <b style="color:var(--ok)">V3.2 ${fmtPct(vRet)}</b></span>
          <span>纯底仓 <b>${fmtPct(bRet)}</b> · <b>${stText}</b>${useLog ? " · 对数轴" : ""}</span>
        `;
      }
    };
    updateCursor(norm.length - 1);
    bindInteractiveScrub(stageEl, norm.length, pad.left / W, pad.right / W, updateCursor, isRotatedFn);
  }

  /* ========================================================================
   * 图表 4：历史韵律相似拟合叠加图（过去形态 + 未来 P25-P75 区间带）
   * ======================================================================== */
  function renderAnalogsChart(stageEl, hudEl, winObj, analogIndex = 0, opts = {}) {
    const isFs = Boolean(opts.fullscreen);
    const isRotatedFn = opts.isRotatedFn || (() => false);
    if (!stageEl || !winObj || !Array.isArray(winObj.current_past)) {
      if (stageEl) stageEl.innerHTML = `<div style="display:grid;place-items:center;height:100%;color:var(--muted);font-size:13px;">暂无历史拟合数据</div>`;
      return;
    }

    const pastX = winObj.past_offsets || [];
    const fwdX = winObj.fwd_offsets || [];
    const curPast = winObj.current_past || [];
    const analog = (winObj.analogs || [])[analogIndex] || (winObj.analogs || [])[0];
    const env = winObj.envelope || {};

    const W = isFs ? 860 : 400;
    const H = isFs ? 300 : 228;
    const pad = { top: 14, right: 14, bottom: 32, left: 46 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const allX = [...pastX, ...fwdX];
    const minX = Math.min(...allX);
    const maxX = Math.max(...allX);

    const allY = [
      ...curPast,
      ...(analog?.past || []),
      ...(analog?.fwd || []),
      ...(env.p25 || []),
      ...(env.p75 || []),
    ].filter(Number.isFinite);
    const minY = Math.min(-10, ...allY) - 3;
    const maxY = Math.max(10, ...allY) + 3;

    const xAt = (x) => pad.left + ((x - minX) / Math.max(1e-6, maxX - minX)) * plotW;
    const yAt = (y) => pad.top + (1 - (y - minY) / Math.max(1e-6, maxY - minY)) * plotH;

    const lineFrom = (xs, ys) =>
      xs.map((x, i) => Number.isFinite(ys[i]) ? `${i === 0 ? "M" : "L"}${xAt(x).toFixed(1)},${yAt(ys[i]).toFixed(1)}` : "").filter(Boolean).join(" ");

    // P25–P75 预测扇形区间带
    let bandPoly = "";
    if (Array.isArray(env.p75) && Array.isArray(env.p25) && fwdX.length === env.p75.length) {
      const upper = fwdX.map((x, i) => `${xAt(x).toFixed(1)},${yAt(env.p75[i]).toFixed(1)}`);
      const lower = [...fwdX].reverse().map((x, idx) => {
        const i = fwdX.length - 1 - idx;
        return `${xAt(x).toFixed(1)},${yAt(env.p25[i]).toFixed(1)}`;
      });
      bandPoly = `<polygon points="${upper.concat(lower).join(" ")}" fill="#0d9488" opacity="0.16"/>`;
    }

    const curPath = lineFrom(pastX, curPast);
    const p50Path = Array.isArray(env.p50) ? lineFrom(fwdX, env.p50) : "";
    const anPastPath = analog ? lineFrom(pastX, analog.past || []) : "";
    const anFwdPath = analog ? lineFrom(fwdX, analog.fwd || []) : "";
    const zeroX = xAt(0);
    const zeroY = yAt(0);

    let yGrid = "";
    for (let k = 0; k <= 4; k += 1) {
      const v = minY + ((maxY - minY) * k) / 4;
      const y = yAt(v);
      yGrid += `<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${W - pad.right}" y2="${y.toFixed(1)}" stroke="currentColor" stroke-opacity="0.08" stroke-dasharray="3 3"/>`;
      yGrid += `<text x="${pad.left - 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="currentColor" fill-opacity="0.58" font-size="${isFs ? 11 : 10}">${v > 0 ? "+" : ""}${Math.round(v)}%</text>`;
    }

    const xMarks = [minX, 0, Math.round(maxX / 2), maxX];
    const xTicks = xMarks.map((xv, i) => {
      const anchor = i === 0 ? "start" : i === xMarks.length - 1 ? "end" : "middle";
      const lbl = xv === 0 ? "今天" : `${xv > 0 ? "+" : ""}${xv}日`;
      return `<text x="${xAt(xv).toFixed(1)}" y="${H - 6}" text-anchor="${anchor}" fill="currentColor" fill-opacity="0.6" font-size="${isFs ? 11 : 10}" font-weight="${xv === 0 ? 700 : 400}">${lbl}</text>`;
    }).join("");

    stageEl.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="历史韵律相似拟合图">
        ${yGrid}
        <line x1="${pad.left}" y1="${zeroY.toFixed(1)}" x2="${W - pad.right}" y2="${zeroY.toFixed(1)}" stroke="currentColor" stroke-opacity="0.22"/>
        <line x1="${zeroX.toFixed(1)}" y1="${pad.top}" x2="${zeroX.toFixed(1)}" y2="${pad.top + plotH}" stroke="#d97706" stroke-width="1.4" stroke-dasharray="4 3"/>
        ${bandPoly}
        ${p50Path ? `<path d="${p50Path}" fill="none" stroke="#0d9488" stroke-width="1.8" stroke-dasharray="4 3"/>` : ""}
        ${anPastPath ? `<path d="${anPastPath}" fill="none" stroke="#6366f1" stroke-width="1.6" stroke-opacity="0.82"/>` : ""}
        ${anFwdPath ? `<path d="${anFwdPath}" fill="none" stroke="#6366f1" stroke-width="1.8" stroke-dasharray="5 3"/>` : ""}
        <path d="${curPath}" fill="none" stroke="#0d9488" stroke-width="${isFs ? 2.8 : 2.3}" stroke-linejoin="round"/>
        <circle cx="${zeroX.toFixed(1)}" cy="${zeroY.toFixed(1)}" r="4" fill="#d97706"/>
        ${xTicks}
      </svg>
    `;

    if (hudEl && analog) {
      const sum = winObj.summary || {};
      hudEl.innerHTML = `
        <span>对比 <strong>${esc(analog.short_label || analog.title)}</strong> (${esc(analog.end_date)})</span>
        <span>+120日中位 <b style="color:var(--ok)">${fmtPct(sum.median_120)}</b> · 胜率 <b>${sum.win_rate_120 ?? "—"}%</b></span>
      `;
    }
  }

  /* ========================================================================
   * 图表 5：两融几何复利 g(L) 与半凯利安全仪曲线
   * ======================================================================== */
  function renderKellyChart(stageEl, hudEl, kellyModel, opts = {}) {
    const isFs = Boolean(opts.fullscreen);
    const isRotatedFn = opts.isRotatedFn || (() => false);
    const curve = Array.isArray(kellyModel?.curve) ? kellyModel.curve : [];
    if (!stageEl || curve.length < 2) {
      if (stageEl) stageEl.innerHTML = `<div style="display:grid;place-items:center;height:100%;color:var(--muted);font-size:13px;">暂无凯利曲线数据</div>`;
      return;
    }
    const W = isFs ? 860 : 400;
    const H = isFs ? 300 : 210;
    const pad = { top: 18, right: 16, bottom: 32, left: 46 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const gVals = curve.map((p) => p.g);
    const minY = Math.min(-2, Math.floor(Math.min(...gVals) - 2));
    const maxY = Math.max(10, Math.ceil(Math.max(...gVals) + 2));
    const minX = curve[0].marginPct;
    const maxX = curve[curve.length - 1].marginPct;

    const xAt = (mp) => pad.left + ((mp - minX) / Math.max(1, maxX - minX)) * plotW;
    const yAt = (v) => pad.top + (1 - (v - minY) / Math.max(1e-6, maxY - minY)) * plotH;

    const gPath = curve.map((p, i) => `${i === 0 ? "M" : "L"}${xAt(p.marginPct).toFixed(1)},${yAt(p.g).toFixed(1)}`).join(" ");
    const baseG = curve[0].g;
    const zeroY = yAt(0);
    const baseY = yAt(baseG);
    const halfK = Math.max(0, Math.min(maxX, Number(kellyModel.halfKellyMarginPct) || 0));

    let yGrid = "";
    for (let k = 0; k <= 4; k += 1) {
      const v = minY + ((maxY - minY) * k) / 4;
      const y = yAt(v);
      yGrid += `<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${W - pad.right}" y2="${y.toFixed(1)}" stroke="currentColor" stroke-opacity="0.09" stroke-dasharray="3 3"/>`;
      yGrid += `<text x="${pad.left - 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="currentColor" fill-opacity="0.58" font-size="${isFs ? 11 : 10}">${v > 0 ? "+" : ""}${Math.round(v)}%</text>`;
    }

    const xTicks = [0, 35, 75, 110, 150].filter((x) => x >= minX && x <= maxX).map((x) => {
      const anchor = x === 0 ? "start" : x === 150 ? "end" : "middle";
      return `<text x="${xAt(x).toFixed(1)}" y="${H - 6}" text-anchor="${anchor}" fill="currentColor" fill-opacity="0.58" font-size="${isFs ? 11 : 10}">${x}%</text>`;
    }).join("");

    // 半凯利安全带阴影
    const safeBand = halfK > 0
      ? `<rect x="${pad.left}" y="${pad.top}" width="${Math.max(0, xAt(halfK) - pad.left).toFixed(1)}" height="${plotH}" fill="#0d9488" opacity="0.1"/>`
      : "";

    // 标出 0 / 35 / 65 / 75 四个实盘档位圆点
    const markers = [0, 35, 65, 75].map((mp) => {
      const pt = curve.find((c) => c.marginPct === mp);
      if (!pt) return "";
      const col = pt.g >= baseG ? "#0d9488" : "#dc2626";
      return `<circle cx="${xAt(mp).toFixed(1)}" cy="${yAt(pt.g).toFixed(1)}" r="${isFs ? 4.5 : 3.5}" fill="${col}" stroke="var(--surface)" stroke-width="1.6"/>`;
    }).join("");

    stageEl.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="两融几何复利与半凯利安全仪曲线图">
        ${safeBand}
        ${yGrid}
        ${minY < 0 && maxY > 0 ? `<line x1="${pad.left}" y1="${zeroY.toFixed(1)}" x2="${W - pad.right}" y2="${zeroY.toFixed(1)}" stroke="currentColor" stroke-opacity="0.28"/>` : ""}
        <line x1="${pad.left}" y1="${baseY.toFixed(1)}" x2="${W - pad.right}" y2="${baseY.toFixed(1)}" stroke="#d97706" stroke-width="1.3" stroke-dasharray="4 3" opacity="0.8"/>
        ${halfK > 0 ? `<line x1="${xAt(halfK).toFixed(1)}" y1="${pad.top}" x2="${xAt(halfK).toFixed(1)}" y2="${pad.top + plotH}" stroke="#0d9488" stroke-width="1.2" stroke-dasharray="3 3" opacity="0.8"/>` : ""}
        <path d="${gPath}" fill="none" stroke="#0d9488" stroke-width="${isFs ? 2.6 : 2.2}" stroke-linejoin="round"/>
        ${markers}
        ${xTicks}
        <line class="ch-vline" x1="0" y1="${pad.top}" x2="0" y2="${pad.top + plotH}" stroke="currentColor" stroke-opacity="0.35" stroke-dasharray="3 3" visibility="hidden"/>
        <circle class="ch-dot" cx="0" cy="0" r="${isFs ? 5.5 : 4.5}" fill="#0c5f63" stroke="var(--surface)" stroke-width="2" visibility="hidden"/>
      </svg>
    `;

    const vline = stageEl.querySelector(".ch-vline");
    const dot = stageEl.querySelector(".ch-dot");
    const updateCursor = (idx) => {
      const p = curve[idx];
      if (!p) return;
      const cx = xAt(p.marginPct).toFixed(1);
      const cy = yAt(p.g).toFixed(1);
      vline?.setAttribute("x1", cx);
      vline?.setAttribute("x2", cx);
      vline?.setAttribute("visibility", "visible");
      dot?.setAttribute("cx", cx);
      dot?.setAttribute("cy", cy);
      dot?.setAttribute("visibility", "visible");
      if (hudEl) {
        const diff = p.g - baseG;
        const col = diff >= 0 ? "var(--ok)" : "var(--danger)";
        hudEl.innerHTML = `
          <span>融资 <strong>${p.marginPct}%</strong> (${p.L.toFixed(2)}x) · 净复利 <strong style="color:${col}">${fmtPct(p.g)}/年</strong></span>
          <span>方差税 <b>−${p.drag.toFixed(1)}%</b> · 较底仓 <b style="color:${col}">${diff > 0 ? "+" : ""}${diff.toFixed(1)}pp</b></span>
        `;
      }
    };
    const initIdx = curve.findIndex((c) => c.marginPct === 65);
    updateCursor(initIdx >= 0 ? initIdx : 0);
    bindInteractiveScrub(stageEl, curve.length, pad.left / W, pad.right / W, updateCursor, isRotatedFn);
  }

  /* ========================================================================
   * 图表 6：V3.2 40年 71 轮 Babe Ruth 右尾瀑布图
   * ======================================================================== */
  function renderWaterfallChart(stageEl, hudEl, sortedRounds, avgEv, opts = {}) {
    const isFs = Boolean(opts.fullscreen);
    const isRotatedFn = opts.isRotatedFn || (() => false);
    const rows = Array.isArray(sortedRounds) ? sortedRounds : [];
    if (!stageEl || !rows.length) {
      if (stageEl) stageEl.innerHTML = `<div style="display:grid;place-items:center;height:100%;color:var(--muted);font-size:13px;">暂无 71 轮明细数据</div>`;
      return;
    }

    const W = isFs ? 860 : 400;
    const H = isFs ? 290 : 196;
    const pad = { top: 20, right: 12, bottom: 26, left: 42 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const maxPos = Math.max(15, ...rows.map((r) => r.excess));
    const minNeg = Math.min(-6, ...rows.map((r) => r.excess));
    const yAt = (v) => pad.top + ((maxPos - v) / Math.max(1e-6, maxPos - minNeg)) * plotH;
    const yZero = yAt(0);
    const step = plotW / rows.length;
    const barW = Math.max(2, step * 0.72);
    const topStartIdx = rows.findIndex((r) => r.isTopTail);

    let grid = "";
    const ticks = [Math.round(maxPos / 10) * 10, Math.round(maxPos / 20) * 10, 0, -10].filter((v, i, a) => v <= maxPos + 2 && v >= minNeg - 2 && a.indexOf(v) === i);
    for (const tv of ticks) {
      const y = yAt(tv);
      grid += `<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${W - pad.right}" y2="${y.toFixed(1)}" stroke="currentColor" stroke-opacity="${tv === 0 ? 0.3 : 0.08}" stroke-dasharray="${tv === 0 ? "" : "3 3"}"/>`;
      grid += `<text x="${pad.left - 5}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="currentColor" fill-opacity="0.58" font-size="${isFs ? 11 : 10}">${tv > 0 ? "+" : ""}${tv}%</text>`;
    }

    const topBg = topStartIdx >= 0
      ? `<rect x="${(pad.left + topStartIdx * step - 1).toFixed(1)}" y="${pad.top - 4}" width="${(W - pad.right - (pad.left + topStartIdx * step) + 2).toFixed(1)}" height="${plotH + 6}" fill="#d97706" opacity="0.1" rx="4"/>`
      : "";

    const bars = rows.map((r, i) => {
      const bx = pad.left + i * step + (step - barW) / 2;
      const yv = yAt(r.excess);
      const by = Math.min(yv, yZero);
      const bh = Math.max(2, Math.abs(yZero - yv));
      const fill = r.excess <= 0 ? "#dc2626" : (r.isTopTail ? "#d97706" : "#0d9488");
      return `<rect class="wf-bar" data-idx="${i}" x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" fill="${fill}" opacity="0.88" rx="1"/>`;
    }).join("");

    const evLine = Number.isFinite(avgEv)
      ? `<line x1="${pad.left}" y1="${yAt(avgEv).toFixed(1)}" x2="${W - pad.right}" y2="${yAt(avgEv).toFixed(1)}" stroke="#0284c7" stroke-width="1.3" stroke-dasharray="4 3"/>`
      : "";

    stageEl.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="V3.2 40年71轮超额瀑布图">
        ${topBg}
        ${grid}
        ${bars}
        ${evLine}
        <text x="${pad.left}" y="${H - 6}" text-anchor="start" fill="#dc2626" font-size="${isFs ? 11 : 10}" font-weight="600">最差试错保费</text>
        <text x="${W - pad.right}" y="${H - 6}" text-anchor="end" fill="#d97706" font-size="${isFs ? 11 : 10}" font-weight="700">前10轮大牛右尾 →</text>
        <line class="ch-vline" x1="0" y1="${pad.top}" x2="0" y2="${pad.top + plotH}" stroke="currentColor" stroke-opacity="0.45" stroke-dasharray="2 2" visibility="hidden"/>
      </svg>
    `;

    const vline = stageEl.querySelector(".ch-vline");
    const barEls = stageEl.querySelectorAll(".wf-bar");
    const updateCursor = (idx) => {
      const r = rows[idx];
      if (!r) return;
      const cx = (pad.left + (idx + 0.5) * step).toFixed(1);
      vline?.setAttribute("x1", cx);
      vline?.setAttribute("x2", cx);
      vline?.setAttribute("visibility", "visible");
      barEls.forEach((b, i) => b.setAttribute("opacity", i === idx ? "1" : "0.62"));
      if (hudEl) {
        const rank = rows.length - idx;
        const col = r.excess <= 0 ? "var(--danger)" : (r.isTopTail ? "var(--gold)" : "var(--ok)");
        hudEl.innerHTML = `
          <span>第 <strong>${rank}/${rows.length}</strong> 轮 · <strong>${esc(r.start_date)} → ${esc(r.end_date)}</strong></span>
          <span>超额 <b style="color:${col}">${r.excess > 0 ? "+" : ""}${r.excess.toFixed(2)}pp</b>${r.days != null ? ` · 持仓 <b>${r.days}天</b>` : ""}</span>
        `;
      }
    };
    updateCursor(rows.length - 1);
    bindInteractiveScrub(stageEl, rows.length, pad.left / W, pad.right / W, updateCursor, isRotatedFn);
  }

  /* ========================================================================
   * 图表 7：历史同深度回撤修复路径对照图（V / W / L）
   * ======================================================================== */
  function renderRecoveryChart(stageEl, hudEl, ddRec, selectedKey, opts = {}) {
    const isFs = Boolean(opts.fullscreen);
    const eps = Array.isArray(ddRec?.episodes) ? ddRec.episodes : [];
    const offsets = Array.isArray(ddRec?.path_offsets) ? ddRec.path_offsets : [];
    if (!stageEl || !eps.length || !offsets.length) {
      if (stageEl) stageEl.innerHTML = `<div style="display:grid;place-items:center;height:100%;color:var(--muted);font-size:13px;">暂无回撤修复路径</div>`;
      return;
    }

    const activeEp = eps.find((e) => e.key === selectedKey) || eps[eps.length - 1];
    const medPath = Array.isArray(ddRec.median_path) ? ddRec.median_path : [];
    const W = isFs ? 860 : 400;
    const H = isFs ? 290 : 210;
    const pad = { top: 16, right: 14, bottom: 28, left: 44 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const minX = 0;
    const maxX = offsets[offsets.length - 1] || 250;
    let minY = -45;
    for (const e of eps) {
      for (const v of (e.dd_path || [])) {
        if (Number.isFinite(v) && v < minY) minY = v;
      }
    }
    minY = Math.max(-90, Math.floor((minY - 5) / 10) * 10);
    const maxY = 5;
    const xAt = (x) => pad.left + ((x - minX) / Math.max(1, maxX - minX)) * plotW;
    const yAt = (y) => pad.top + ((maxY - y) / Math.max(1e-6, maxY - minY)) * plotH;
    const buildPath = (ys) => offsets.map((x, i) => (Number.isFinite(ys[i]) ? `${i === 0 ? "M" : "L"}${xAt(x).toFixed(1)},${yAt(ys[i]).toFixed(1)}` : "")).filter(Boolean).join(" ");

    const colOf = (tone) => (tone === "ok" ? "#0d9488" : tone === "danger" ? "#dc2626" : "#d97706");
    let grid = "";
    const step = minY <= -70 ? 20 : 15;
    for (let y = 0; y >= minY; y -= step) {
      const py = yAt(y).toFixed(1);
      grid += `<line x1="${pad.left}" y1="${py}" x2="${W - pad.right}" y2="${py}" stroke="${y === 0 ? "#0d9488" : "currentColor"}" stroke-opacity="${y === 0 ? 0.65 : 0.08}" stroke-dasharray="${y === 0 ? "5 3" : "3 3"}"/>`;
      grid += `<text x="${pad.left - 5}" y="${(Number(py) + 3.5).toFixed(1)}" text-anchor="end" fill="${y === 0 ? "#0d9488" : "currentColor"}" fill-opacity="${y === 0 ? 0.95 : 0.58}" font-size="${isFs ? 11 : 10}" font-weight="${y === 0 ? 700 : 400}">${y === 0 ? "0%回本" : y + "%"}</text>`;
    }

    const xTicks = [0, 60, 120, 180, 250].map((x, i, a) => {
      const anchor = i === 0 ? "start" : i === a.length - 1 ? "end" : "middle";
      return `<text x="${xAt(x).toFixed(1)}" y="${H - 6}" text-anchor="${anchor}" fill="currentColor" fill-opacity="0.58" font-size="${isFs ? 11 : 10}">${x === 0 ? "T=0触及" : "+" + x + "日"}</text>`;
    }).join("");

    const ordered = [...eps.filter((e) => e.key !== activeEp.key), activeEp];
    const paths = ordered.map((e) => {
      const isAct = e.key === activeEp.key;
      return `<path d="${buildPath(e.dd_path || [])}" fill="none" stroke="${colOf(e.tone)}" stroke-width="${isAct ? (isFs ? 3.2 : 2.8) : 1.25}" stroke-opacity="${isAct ? 0.98 : 0.3}" stroke-linejoin="round"/>`;
    }).join("");

    const medSvg = medPath.length
      ? `<path d="${buildPath(medPath)}" fill="none" stroke="var(--ink)" stroke-width="${isFs ? 2.3 : 1.9}" stroke-dasharray="5 4" opacity="0.88"/>`
      : "";

    stageEl.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="历史同深度回撤修复路径图">
        ${grid}
        ${paths}
        ${medSvg}
        ${xTicks}
      </svg>
    `;

    if (hudEl && activeEp) {
      hudEl.innerHTML = `
        <span>高亮 <strong>${esc(activeEp.label)}</strong> · ${esc(activeEp.regime)}</span>
        <span>续跌 <b style="color:var(--danger)">${fmtPct(activeEp.further_dd)}</b> · 回本 <b>${activeEp.days_to_recovery ? activeEp.days_to_recovery + "日" : "未修复"}</b></span>
      `;
    }
  }

  /* ========================================================================
   * 智能横屏全屏看图器控制器
   * ======================================================================== */
  let _fsOpen = false;
  let _fsRenderFn = null;

  function isPortraitNow() {
    return window.innerHeight > window.innerWidth;
  }

  function syncFsOrientation() {
    const overlay = document.getElementById("fs-chart-overlay");
    if (!overlay || !_fsOpen) return;
    // 如果手机已经物理横握，就取消 CSS 旋转；仍为竖握则启用 90° 旋转铺满长边
    overlay.classList.toggle("is-rotated", isPortraitNow());
    if (_fsRenderFn) _fsRenderFn(() => overlay.classList.contains("is-rotated"));
  }

  async function openFullscreenChart({ title, controlsHtml = "", legendHtml = "", onRender, onBindControls }) {
    const overlay = document.getElementById("fs-chart-overlay");
    const titleEl = document.getElementById("fs-chart-title");
    const ctrlEl = document.getElementById("fs-chart-controls");
    const hudEl = document.getElementById("fs-chart-hud");
    const stageEl = document.getElementById("fs-chart-stage");
    const legEl = document.getElementById("fs-chart-legend");
    if (!overlay || !stageEl) return;

    _fsOpen = true;
    if (titleEl) titleEl.textContent = title || "横屏全屏看图";
    if (ctrlEl) ctrlEl.innerHTML = controlsHtml;
    if (legEl) legEl.innerHTML = legendHtml;

    overlay.classList.add("is-open");
    overlay.setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";

    // 尝试原生锁横屏（华为/Android PWA 全屏下可直接原生横屏；iOS Safari 会安全忽略并自动走 CSS 90° 旋转）
    try {
      if (screen.orientation && typeof screen.orientation.lock === "function") {
        await screen.orientation.lock("landscape");
      }
    } catch {}

    _fsRenderFn = (isRotatedFn) => {
      onRender(stageEl, hudEl, isRotatedFn);
    };
    if (typeof onBindControls === "function") {
      onBindControls(ctrlEl, () => syncFsOrientation());
    }
    syncFsOrientation();
  }

  function closeFullscreenChart() {
    const overlay = document.getElementById("fs-chart-overlay");
    if (!overlay) return;
    _fsOpen = false;
    _fsRenderFn = null;
    overlay.classList.remove("is-open", "is-rotated");
    overlay.setAttribute("aria-hidden", "true");
    document.body.style.overflow = "";
    try {
      if (screen.orientation && typeof screen.orientation.unlock === "function") {
        screen.orientation.unlock();
      }
    } catch {}
  }

  window.addEventListener("resize", () => { if (_fsOpen) syncFsOrientation(); }, { passive: true });
  window.addEventListener("orientationchange", () => { if (_fsOpen) setTimeout(syncFsOrientation, 120); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && _fsOpen) closeFullscreenChart(); });

  window.wealthMobileCharts = Object.freeze({
    renderTrendChart,
    renderSmhChart,
    renderBacktestChart,
    renderAnalogsChart,
    renderKellyChart,
    renderWaterfallChart,
    renderRecoveryChart,
    openFullscreenChart,
    closeFullscreenChart,
  });
})();
