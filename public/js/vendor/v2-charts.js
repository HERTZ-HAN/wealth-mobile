(() => {
  'use strict';

  const svgNamespace = 'http://www.w3.org/2000/svg';
  const mounted = new WeakMap();
  const number = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 2, minimumFractionDigits: 2});
  const axisNumber = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 2});
  const wholeNumber = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 0});

  function element(tag, classes, text) {
    const node = document.createElement(tag);
    if (classes) node.className = classes;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function mark(tag, attributes, text) {
    const node = document.createElementNS(svgNamespace, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function tickScale(values) {
    const min = Math.min(...values);
    const max = Math.max(...values);
    const pad = Math.max(0.02, (max - min || 1) * 0.12);
    const rawStep = (max - min + 2 * pad) / 4;
    const magnitude = 10 ** Math.floor(Math.log10(rawStep));
    const step = [1, 2, 2.5, 5, 10].map(value => value * magnitude).find(value => value >= rawStep);
    const lower = Math.max(0, Math.floor((min - pad) / step) * step);
    const upper = Math.ceil((max + pad) / step) * step;
    const ticks = Array.from({length: Math.round((upper - lower) / step) + 1}, (_, i) => lower + i * step);
    return {lower, upper, ticks};
  }

  function accountLogScale(values) {
    const low = Math.min(...values), high = Math.max(...values);
    const span = Math.log(high / low);
    const padding = Math.exp(Math.max(0.01, span / 4) / 3);
    return {
      lower: low / padding, upper: high * padding,
      ticks: Array.from({length: low === high ? 1 : 5}, (_, i) => low * Math.exp(span * i / 4)),
    };
  }

  function legend(items) {
    const key = element('div', 'v2-chart-key');
    for (const [kind, labelText] of items) {
      const entry = element('span', 'v2-chart-key-item');
      const sample = element('i', 'v2-chart-swatch v2-chart-' + kind);
      sample.setAttribute('aria-hidden', 'true');
      entry.append(sample, document.createTextNode(labelText));
      key.append(entry);
    }
    return key;
  }

  function dateTicks(rows, x) {
    const last = rows.length - 1;
    if (last === 0) return [{index: 0, text: rows[0].date, anchor: 'middle', offset: 0}];

    const ticks = [
      {index: 0, text: rows[0].date, anchor: 'middle', offset: 0},
      {index: last, text: rows[last].date, anchor: 'end', offset: 9},
    ];
    const bounds = ({index, text, anchor, offset}) => {
      const width = text.length * 6.5;
      const left = x(index) + offset - (anchor === 'end' ? width : width / 2);
      return [left, left + width];
    };
    function add(index, text) {
      const candidate = {index, text, anchor: 'middle', offset: 0};
      const [left, right] = bounds(candidate);
      if (ticks.every(tick => {
        const [start, end] = bounds(tick);
        return right + 9 <= start || left >= end + 9;
      })) ticks.push(candidate);
    }

    const yearChanges = [];
    const midYears = [];
    const multipleYears = rows[0].date.slice(0, 4) !== rows[last].date.slice(0, 4);
    for (let i = 1; i < last; i++) {
      const date = rows[i].date;
      const month = date.slice(0, 7);
      const previous = rows[i - 1].date;
      if (date.slice(0, 4) !== previous.slice(0, 4)) yearChanges.push([i, date.slice(0, 4)]);
      else if (month.endsWith('-07') && month !== previous.slice(0, 7)) midYears.push([i, month]);
    }
    for (const [index, labelText] of yearChanges) add(index, labelText);
    if (yearChanges.length >= 2) {
      for (const [index, labelText] of midYears) add(index, labelText);
    } else {
      for (const fraction of [0.5, 0.25, 0.75]) {
        const index = Math.round(last * fraction);
        const date = rows[index].date;
        add(index, multipleYears ? date : date.slice(5));
      }
    }
    return ticks.sort((a, b) => a.index - b.index);
  }

  const signalStates = {
    '可开': ['可新开', 'on'],
    '持有不新开': ['仅持有', 'hold'],
    '关': ['关闭', 'off'],
  };
  const actions = {
    open: '开融资', topup: '加至 65% 档', trim: '止盈降档', hold: '维持融资',
    close: '结清融资', cash: '仅持底仓', stopped: '模拟终止',
  };
  const stageNumber = new Intl.NumberFormat('en-US', {maximumFractionDigits: 2});
  function parseFinancingStage(stage) {
    const result = (kind, pct, label, tone, shortLabel = label) => ({
      kind, active: pct > 0, cap: pct === null ? null : pct / 100, pct,
      label, shortLabel, tone, valid: kind !== 'empty' && kind !== 'unknown',
    });
    if (stage == null || stage === '') return result('empty', null, '—', null);
    if (stage === 'flat') return result('flat', 0, '仅底仓', 'flat');
    if (stage === 'stopped') return result('stopped', null, '模拟终止', 'stopped');
    if (stage === 'first60') return result('legacy_v31', 60, '60% 待首检', 'tier60');
    if (stage === 'trim50') return result('legacy_v31', 50, '50% 目标档', 'tier50');
    const match = typeof stage === 'string' && /^hold(\d+(?:\.\d+)?(?:e[+-]?\d+)?)$/i.exec(stage);
    const pct = match ? Number(match[1]) : NaN;
    if (!Number.isFinite(pct) || pct <= 0 || pct > 200) return result('unknown', null, '档位待核', 'unknown');
    const tone = [35, 40, 45, 50, 55, 60, 65, 70, 75].includes(pct) ? 'tier' + pct : 'tierCustom';
    const shortLabel = stageNumber.format(pct) + '%';
    return result('hold', pct, shortLabel + ' 档', tone, shortLabel);
  }

  function financingKeys(label, rows = []) {
    const tones = new Set();
    const holds = new Set();
    for (const row of rows) {
      const stage = parseFinancingStage(Array.isArray(row) ? row[3] : row.financingStage);
      tones.add(stage.tone);
      if (stage.kind === 'hold') holds.add(stage.pct);
    }
    // V3.1 also used hold60. Its first60 and trim50 markers are not new-tier evidence.
    const newTiers = [40, 50, 60, 70].some(pct => holds.has(pct));
    const v32 = label === 'V3.2' || holds.has(40) || holds.has(50) || holds.has(70) ||
      (holds.has(60) && !label?.startsWith('V3.1'));
    const legacy = !newTiers && (holds.has(65) || holds.has(45));
    const keys = [['flat', '仅底仓']];
    if (v32) {
      for (const pct of legacy ? [45, 55, 65, 75] : [40, 50, 55, 60, 70, 75]) {
        keys.push(['tier' + pct, pct + '%']);
      }
    } else {
      keys.push(['tier60', '60%'], ['tier65', '65%'], ['tier50', '50% 目标档']);
    }
    for (const [tone, title] of [['tierCustom', '溢价扣减档'], ['tier65', '65%'], ['tier45', '45%'],
      ['tier35', '35%'], ['stopped', '模拟终止'], ['unknown', '档位待核']]) {
      if (tones.has(tone) && !keys.some(([key]) => key === tone)) keys.push([tone, title]);
    }
    return keys;
  }

  const oneDay = 86_400_000;
  const maxValuationAge = 9;
  const percent = (value, signed = false) => Number.isFinite(value)
    ? (signed && value > 0 ? '+' : '') + number.format(value) + '%' : '—';
  const label = state => signalStates[state]?.[0] ?? '待更新';

  function rankZoneLabel(rank) {
    if (!Number.isFinite(rank)) return '样本不足';
    if (rank < 20) return '极低位';
    if (rank < 40) return '偏低';
    if (rank <= 60) return '中位区';
    if (rank <= 80) return '偏高';
    return '高估区';
  }

  function periodAt(periods, date) {
    return periods.findLast(period => period.start_date <= date &&
      (date < period.end_date || (!period.complete && date === period.end_date)));
  }

  function valuationAt(history, date) {
    const latest = history?.findLast(quote => quote.date <= date);
    return latest && Date.parse(date) - Date.parse(latest.date) <= maxValuationAge * oneDay ? latest : null;
  }

  function historyView(rows, {replay, pendingSignal, valuation, forward, events = [], previousState, rangeStart = rows[0]?.date} = {}) {
    const decisions = replay?.decisions || [];
    const bySignalDate = new Map(decisions.map(row => [row.signal_date, row]));
    const byCloseDate = new Map((replay?.series || []).map(point => [point[0], point]));
    const eventPoints = events.filter(event => event.date >= rangeStart && event.date <= rows.at(-1)?.date)
      .map(event => ({...event, index: rows.findIndex(row => row.date >= event.date)}));

    return {
      events: eventPoints,
      rows: rows.map((row, index) => {
        const decision = bySignalDate.get(row.date);
        const point = byCloseDate.get(row.date);
        const pending = pendingSignal?.date === row.date;
        const outcome = pending ? null : decision || periodAt(decisions, row.date);
        const matched = valuationAt(valuation?.history, row.date);
        const expected = valuationAt(forward?.history, row.date);
        return {
          ...row,
          previousState: rows[index - 1]?.state || previousState,
          decision, pending, outcome, strategyNav: point?.[1], baseNav: point?.[2], financingStage: point?.[3],
          valuation: matched, pe: matched?.pe, trailingRank: matched?.rank5y,
          forward: expected, forwardPe: expected?.pe, forwardRank: expected?.rank5y,
          events: eventPoints.filter(event => event.index === index),
        };
      }),
    };
  }

  function navStats(points, column) {
    if (points.some(point => !Number.isFinite(point[column]) || point[column] <= 0)) {
      return {change: null, drawdown: null};
    }
    const first = points[0][column];
    let peak = first;
    let drawdown = 0;
    for (const point of points) {
      const nav = point[column];
      peak = Math.max(peak, nav);
      drawdown = Math.min(drawdown, (nav / peak - 1) * 100);
    }
    return {change: (points.at(-1)[column] / first - 1) * 100, drawdown};
  }

  function accountBrush(series, start, end) {
    const points = series?.filter(([day]) => start <= day && day <= end);
    if (!points?.length || points[0][0] !== start || points.at(-1)[0] !== end) return null;
    const strategy = navStats(points, 1);
    const benchmark = navStats(points, 2);
    const excess = strategy.change === null || benchmark.change === null ? null : strategy.change - benchmark.change;
    const rounded = value => value === null ? null : Number(value.toFixed(2)) || 0;
    return {
      strategyReturn: rounded(strategy.change), benchmarkReturn: rounded(benchmark.change), excess: rounded(excess),
      strategyDrawdown: rounded(strategy.drawdown), benchmarkDrawdown: rounded(benchmark.drawdown),
    };
  }

  function summarizeBrush(rows, startIdx, endIdx, series) {
    if (!Array.isArray(rows) || !rows.length) return null;
    const lo = Math.max(0, Math.min(startIdx, endIdx));
    const hi = Math.min(rows.length - 1, Math.max(startIdx, endIdx));
    if (hi <= lo) return null;
    const slice = rows.slice(lo, hi + 1);
    const first = slice[0];
    const last = slice.at(-1);
    const priceReturn = Number.isFinite(first.price) && first.price > 0 && Number.isFinite(last.price)
      ? Number(((last.price / first.price - 1) * 100).toFixed(2))
      : null;

    let peak = first.price;
    let maxDrawdown = 0;
    let switches = 0;
    const counts = {'可开': 0, '持有不新开': 0, '关': 0};
    for (let i = 0; i < slice.length; i++) {
      const r = slice[i];
      if (Number.isFinite(r.price)) {
        if (r.price > peak) peak = r.price;
        if (peak > 0) {
          const dd = (r.price / peak - 1) * 100;
          if (dd < maxDrawdown) maxDrawdown = dd;
        }
      }
      if (Object.hasOwn(counts, r.state)) counts[r.state] += 1;
      if (i > 0 && r.state !== slice[i - 1].state) switches += 1;
    }

    const ttmChange = Number.isFinite(first.pe) && Number.isFinite(last.pe)
      ? {start: first.pe, end: last.pe, delta: Number((last.pe - first.pe).toFixed(2))}
      : null;
    const forwardChange = Number.isFinite(first.forwardPe) && Number.isFinite(last.forwardPe)
      ? {start: first.forwardPe, end: last.forwardPe, delta: Number((last.forwardPe - first.forwardPe).toFixed(2))}
      : null;

    return {
      startIndex: lo,
      endIndex: hi,
      startDate: first.date,
      endDate: last.date,
      periods: slice.length,
      priceReturn,
      maxDrawdown: Number(maxDrawdown.toFixed(2)),
      switches,
      counts,
      ttmChange,
      forwardChange,
      account: accountBrush(series, first.date, last.date),
    };
  }

  function intervalMarks(chart, rows, left, right, x, y1, y2, kind, getTone) {
    let start = 0;
    let tone = rows.length ? getTone(rows[0]) : null;
    const edge = index => index === 0 ? left : index === rows.length ? right : (x(index - 1) + x(index)) / 2;
    for (let i = 1; i <= rows.length; i++) {
      const nextTone = i < rows.length ? getTone(rows[i]) : null;
      if (tone === nextTone) continue;
      if (tone) chart.append(mark('rect', {
        class: 'v2-chart-' + kind, 'data-tone': tone, x: edge(start), y: y1, width: edge(i) - edge(start), height: y2 - y1,
      }));
      start = i;
      tone = nextTone;
    }
  }

  function seriesPath(rows, key, x, y, stepped) {
    let path = '';
    let hasPrevious = false;
    for (const [index, row] of rows.entries()) {
      if (!Number.isFinite(row[key])) {
        hasPrevious = false;
        continue;
      }
      const px = x(index).toFixed(2);
      const py = y(row[key]).toFixed(2);
      path += hasPrevious && stepped ? 'H' + px + 'V' + py : (hasPrevious ? 'L' : 'M') + px + ',' + py;
      hasPrevious = true;
    }
    return path;
  }

  function openExpandModal(targetEl, titleText, triggerBtn) {
    if (!targetEl || !targetEl.parentNode) return;
    const placeholder = element('div', 'v2-chart-placeholder');
    targetEl.parentNode.insertBefore(placeholder, targetEl);
    const backdrop = element('div', 'v2-chart-modal-backdrop');
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-label', titleText || '放大图表');
    const shell = element('div', 'v2-chart-modal-shell');
    const head = element('div', 'v2-chart-modal-head');
    head.append(element('h3', 'v2-chart-modal-title', titleText || '全景图表'));
    const closeBtn = element('button', 'v2-chart-modal-close', '收起 (Esc)');
    closeBtn.type = 'button';
    head.append(closeBtn);
    const body = element('div', 'v2-chart-modal-body');
    body.append(targetEl);
    shell.append(head, body);
    backdrop.append(shell);
    document.body.append(backdrop);
    if (triggerBtn) triggerBtn.hidden = true;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    function close() {
      window.removeEventListener('keydown', onEsc, true);
      if (placeholder.parentNode) {
        placeholder.parentNode.insertBefore(targetEl, placeholder);
        placeholder.remove();
      }
      backdrop.remove();
      document.body.style.overflow = prevOverflow;
      if (triggerBtn) {
        triggerBtn.hidden = false;
        triggerBtn.focus({preventScroll: true});
      }
    }
    function onEsc(event) {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      close();
    }
    closeBtn.addEventListener('click', close);
    backdrop.addEventListener('click', event => {
      if (event.target === backdrop) close();
    });
    window.addEventListener('keydown', onEsc, true);
    closeBtn.focus({preventScroll: true});
  }

  function makeExpandButton(targetEl, titleText, labelText = '⤢ 放大') {
    const btn = element('button', 'v2-chart-expand-btn', labelText);
    btn.type = 'button';
    btn.title = '放大全屏查看 ' + (titleText || '');
    btn.addEventListener('click', () => openExpandModal(targetEl, titleText, btn));
    return btn;
  }

  function makePanel(rows, config, callbacks) {
    const {
      title, unit, lines, markerKeys, keys, showSwitches, events = [], liveBadge,
      tickFormat = axisNumber.format, hideDateAxis = false, paneClass = '',
      showLegend = true, expandable = true,
    } = config;
    const {onSelect, onBrushStart, onBrushMove, onBrushEnd} = callbacks;
    const panel = element('section', 'v2-chart-panel' + (config.wide ? ' v2-chart-wide' : '') + (paneClass ? ' ' + paneClass : ''));
    const head = element('div', 'v2-chart-panel-head');
    const titleGroup = element('div', 'v2-chart-title-group');
    titleGroup.append(element('h4', 'v2-chart-title', title));
    const liveReadout = element('span', 'v2-chart-live-pill');
    titleGroup.append(liveReadout);
    const actionsWrap = element('div', 'v2-chart-panel-actions');
    if (showLegend && keys?.length) actionsWrap.append(legend(keys));
    if (expandable) actionsWrap.append(makeExpandButton(panel, title));
    head.append(titleGroup, actionsWrap);
    const chart = mark('svg', {class: 'v2-chart-plot', role: 'img', 'aria-label': title});
    panel.append(head, chart);
    const scale = config.scale || (config.rank ? {lower: 0, upper: 100, ticks: [0, 25, 50, 75, 100]} :
      tickScale(rows.flatMap(row => lines.map(([key]) => row[key])).filter(Number.isFinite)));
    const project = config.log ? Math.log : value => value;
    const yMin = project(scale.lower);
    const ySpan = project(scale.upper) - yMin;
    const primaryKey = config.primaryKey || lines.at(-1)?.[0];
    let width;
    let right;
    let x;
    let y;
    let guide;
    let guideH;
    let cursorBadge;
    let cursorPill;
    let cursorDate;
    let cursorYBadge;
    let cursorYPill;
    let cursorYText;
    let episodeLayer;
    let currentEpisode = null;
    let brushRect;
    let markers;
    let liveAnchor;
    let height;
    let bottom;
    const left = 54;
    const top = 20;

    function formatYBadge(val) {
      if (config.yBadgeFormat) return config.yBadgeFormat(val);
      return config.rate ? percent(val) : (Math.abs(val) >= 1000 ? wholeNumber.format(val) : axisNumber.format(val));
    }

    function addEpisodePill(layer, centerX, pillY, text, tone) {
      const pillW = Math.max(52, text.length * 7.2 + 12);
      const half = pillW / 2;
      const cx = Math.max(left + half + 2, Math.min(right - half - 2, centerX));
      layer.append(
        mark('rect', {class: 'v2-chart-dd-pill-bg ' + tone, x: cx - half, y: pillY, width: pillW, height: 17, rx: 4, ry: 4}),
        mark('text', {class: 'v2-chart-dd-pill-text', x: cx, y: pillY + 8.5, 'text-anchor': 'middle', 'dominant-baseline': 'central'}, text),
      );
    }

    function applyEpisode() {
      if (!episodeLayer || !x || !y) return;
      episodeLayer.replaceChildren();
      if (!currentEpisode) return;
      const ep = currentEpisode;
      const xPeak = x(ep.peakIndex);
      const xTrough = x(ep.troughIndex);
      const xEnd = x(ep.recoveryIndex);
      const fallW = Math.max(2, Math.abs(xTrough - xPeak));
      episodeLayer.append(mark('rect', {
        class: 'v2-chart-dd-fall', x: Math.min(xPeak, xTrough), y: top, width: fallW, height: bottom - top,
      }));
      const recoverW = xEnd - xTrough;
      if (recoverW > 1) {
        episodeLayer.append(mark('rect', {
          class: ep.recovered ? 'v2-chart-dd-recover' : 'v2-chart-dd-open',
          x: xTrough, y: top, width: recoverW, height: bottom - top,
        }));
      }
      const peakVal = primaryKey ? rows[ep.peakIndex]?.[primaryKey] : null;
      const troughVal = primaryKey ? rows[ep.troughIndex]?.[primaryKey] : null;
      const endVal = primaryKey ? rows[ep.recoveryIndex]?.[primaryKey] : null;
      if (Number.isFinite(peakVal)) {
        const yPeak = y(peakVal);
        episodeLayer.append(
          mark('line', {class: 'v2-chart-dd-waterline', x1: xPeak, x2: xEnd, y1: yPeak, y2: yPeak}),
          mark('line', {class: 'v2-chart-dd-edge is-peak', x1: xPeak, x2: xPeak, y1: top, y2: bottom}),
          mark('circle', {class: 'v2-chart-dd-dot is-peak', cx: xPeak, cy: yPeak, r: 4.5}),
        );
      }
      if (Number.isFinite(troughVal)) {
        episodeLayer.append(
          mark('line', {class: 'v2-chart-dd-edge is-trough', x1: xTrough, x2: xTrough, y1: top, y2: bottom}),
          mark('circle', {class: 'v2-chart-dd-dot is-trough', cx: xTrough, cy: y(troughVal), r: 5}),
        );
      }
      if (Number.isFinite(endVal) && ep.recoveryIndex > ep.troughIndex) {
        episodeLayer.append(
          mark('line', {class: 'v2-chart-dd-edge ' + (ep.recovered ? 'is-recover' : 'is-trough'), x1: xEnd, x2: xEnd, y1: top, y2: bottom}),
          mark('circle', {class: 'v2-chart-dd-dot ' + (ep.recovered ? 'is-recover' : 'is-open'), cx: xEnd, cy: y(endVal), r: 5}),
        );
      }
      if (config.annotateEpisode) {
        const fallLabel = '↓ 跌' + ep.fallDays + '天 ' + percent(ep.depth);
        const recLabel = ep.recovered ? '↑ 修' + ep.recoverDays + '天' : '⏳ 未修复';
        const fallMid = (xPeak + xTrough) / 2;
        const recMid = (xTrough + xEnd) / 2;
        const overlap = recoverW > 1 && Math.abs(recMid - fallMid) < 92;
        addEpisodePill(episodeLayer, fallMid, top + 4, fallLabel, 'is-fall');
        if (recoverW > 1) {
          addEpisodePill(episodeLayer, recMid, overlap ? top + 24 : top + 4, recLabel, ep.recovered ? 'is-recover' : 'is-open');
        }
      }
    }

    function setHighlight(episode) {
      currentEpisode = episode || null;
      applyEpisode();
    }

    function select(index) {
      const row = rows[index];
      if (liveBadge && row) {
        liveReadout.textContent = liveBadge(row);
      }
      if (!guide) return;
      const position = x(index);
      guide.setAttribute('x1', position);
      guide.setAttribute('x2', position);
      const primaryVal = primaryKey && row ? row[primaryKey] : null;
      if (guideH && cursorYBadge && Number.isFinite(primaryVal)) {
        const py = y(primaryVal);
        guideH.setAttribute('y1', py);
        guideH.setAttribute('y2', py);
        guideH.setAttribute('visibility', 'visible');
        const labelText = formatYBadge(primaryVal);
        const clampedY = Math.max(top + 9, Math.min(bottom - 9, py));
        cursorYPill.setAttribute('x', 2);
        cursorYPill.setAttribute('y', clampedY - 8.5);
        cursorYPill.setAttribute('width', left - 5);
        cursorYText.setAttribute('x', (left - 1) / 2);
        cursorYText.setAttribute('y', clampedY);
        cursorYText.textContent = labelText;
        cursorYBadge.setAttribute('visibility', 'visible');
      } else if (guideH && cursorYBadge) {
        guideH.setAttribute('visibility', 'hidden');
        cursorYBadge.setAttribute('visibility', 'hidden');
      }
      if (cursorBadge && row) {
        const text = row.date || '';
        const pillWidth = Math.max(66, text.length * 6.8 + 12);
        const half = pillWidth / 2;
        const clampedX = Math.max(left + half, Math.min(right - half, position));
        const pillY = bottom + (showSwitches || config.showStages ? 11 : 5);
        cursorPill.setAttribute('x', clampedX - half);
        cursorPill.setAttribute('y', pillY);
        cursorPill.setAttribute('width', pillWidth);
        cursorDate.setAttribute('x', clampedX);
        cursorDate.setAttribute('y', pillY + 8.5);
        cursorDate.textContent = text;
        cursorBadge.setAttribute('visibility', 'visible');
      }
      for (const [key, marker] of markers) {
        const valid = Number.isFinite(row[key]);
        marker.setAttribute('visibility', valid ? 'visible' : 'hidden');
        if (valid) {
          marker.setAttribute('cx', position);
          marker.setAttribute('cy', y(row[key]));
        }
      }
      if (liveAnchor) {
        if (index < rows.length - 1) liveAnchor.setAttribute('data-hover-dim', 'true');
        else liveAnchor.removeAttribute('data-hover-dim');
      }
    }

    function setBrush(lo, hi) {
      if (!brushRect || !x) return;
      if (lo === null || hi === null || hi <= lo) {
        brushRect.setAttribute('visibility', 'hidden');
        return;
      }
      const x1 = x(lo);
      const x2 = x(hi);
      brushRect.setAttribute('x', Math.min(x1, x2));
      brushRect.setAttribute('width', Math.max(2, Math.abs(x2 - x1)));
      brushRect.setAttribute('visibility', 'visible');
    }

    function paint(index, brushRange) {
      const measuredWidth = chart.clientWidth;
      const measuredHeight = chart.clientHeight;
      if (measuredWidth <= left + 20 || measuredHeight <= 54 ||
          (measuredWidth === width && measuredHeight === height)) return;
      width = measuredWidth;
      height = measuredHeight;
      bottom = hideDateAxis ? height - 10 : height - 36;
      right = width - 14;
      x = idx => rows.length === 1 ? (left + right) / 2 : left + idx * (right - left) / (rows.length - 1);
      y = value => bottom - (project(value) - yMin) / ySpan * (bottom - top);
      chart.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
      chart.replaceChildren();

      if (showSwitches) {
        intervalMarks(chart, rows, left, right, x, top, bottom, 'signal-band', row => signalStates[row.state]?.[1]);
      }
      if (config.financingBackdrop) {
        intervalMarks(chart, rows, left, right, x, top, bottom, 'financed-backdrop', row =>
          parseFinancingStage(row.financingStage).active ? 'financed' : null);
      }
      if (showSwitches || config.showStages) {
        intervalMarks(chart, rows, left, right, x, bottom + 3, bottom + 9, 'exposure-band',
          row => parseFinancingStage(row.financingStage).tone);
      }
      if (config.price && rows.length > 1) {
        const points = (key, data) => data.map(([i, row]) => x(i).toFixed(2) + ',' + y(row[key]).toFixed(2));
        const pairs = [...rows.entries()];
        chart.append(mark('polygon', {
          class: 'v2-chart-band-fill', points: points('upper', pairs).concat(points('lower', pairs.reverse())).join(' '),
        }));
      }

      for (const tick of scale.ticks) {
        const at = y(tick);
        const gridline = 'v2-chart-gridline' + (config.rank && tick === 50 ? ' v2-chart-mid-rank' : '');
        chart.append(
          mark('line', {class: gridline, x1: left, x2: right, y1: at, y2: at}),
          mark('text', {x: left - 7, y: at, 'text-anchor': 'end', 'dominant-baseline': 'central'}, tickFormat(tick) + (config.rate ? '%' : '')),
        );
      }
      chart.append(
        mark('line', {class: 'v2-chart-axis', x1: left, x2: right, y1: bottom, y2: bottom}),
        mark('text', {x: left, y: 10, class: 'v2-chart-unit-label'}, unit),
      );
      if (!hideDateAxis) {
        for (const tick of dateTicks(rows, x)) {
          const at = x(tick.index);
          chart.append(
            mark('line', {class: 'v2-chart-axis', x1: at, x2: at, y1: bottom, y2: bottom + 3}),
            mark('text', {class: 'v2-chart-date-tick', x: at + tick.offset, y: height - 8, 'text-anchor': tick.anchor}, tick.text),
          );
        }
      }

      for (const [key, kind] of lines) {
        const revealCls = (!config.valuation && key === primaryKey) ? ' wg-curve-reveal' : '';
        chart.append(mark('path', {class: 'v2-chart-line v2-chart-' + kind + revealCls, d: seriesPath(rows, key, x, y, config.valuation)}));
        if (!config.valuation) continue;
        for (const [i, row] of rows.entries()) {
          if (!Number.isFinite(row[key]) || Number.isFinite(rows[i - 1]?.[key]) || Number.isFinite(rows[i + 1]?.[key])) continue;
          chart.append(mark('circle', {class: 'v2-chart-point v2-chart-' + kind, cx: x(i), cy: y(row[key]), r: 2.5}));
        }
      }
      liveAnchor = null;
      if (!config.valuation && primaryKey && rows.length > 1) {
        let lastValid = -1;
        for (let k = rows.length - 1; k >= 0; k--) {
          if (Number.isFinite(rows[k]?.[primaryKey])) { lastValid = k; break; }
        }
        if (lastValid >= 0) {
          const lx = x(lastValid);
          const ly = y(rows[lastValid][primaryKey]);
          const tail = rows[lastValid];
          const pulseTone = tail.state === '关' ? 'sleep'
            : tail.state === '可开' ? 'ok'
            : parseFinancingStage(tail.financingStage).active ? 'ok'
            : 'accent';
          liveAnchor = mark('g', {class: 'wg-live-anchor', 'data-pulse-tone': pulseTone});
          liveAnchor.append(
            mark('circle', {class: 'wg-live-halo', cx: lx, cy: ly, r: 4.6}),
            mark('circle', {class: 'wg-live-core', cx: lx, cy: ly, r: 3.5}),
          );
          chart.append(liveAnchor);
        }
      }
      for (const [i, tone] of new Map(events.map(event => [event.index, event.tone || '']))) {
        const at = x(i);
        chart.append(
          mark('line', {class: 'v2-chart-event-line', 'data-action': tone, x1: at, x2: at, y1: top, y2: bottom}),
          mark('circle', {class: 'v2-chart-event-dot', 'data-action': tone, cx: at, cy: top, r: 4}),
        );
      }

      episodeLayer = mark('g', {class: 'v2-chart-episode-layer'});
      brushRect = mark('rect', {class: 'v2-chart-brush', y: top, height: bottom - top, visibility: 'hidden'});
      guide = mark('line', {class: 'v2-chart-cursor', y1: top, y2: hideDateAxis ? height : bottom});
      guideH = mark('line', {class: 'v2-chart-cursor-h', x1: left, x2: right, visibility: 'hidden'});
      markers = markerKeys.map(([key, kind]) => [key, mark('circle', {class: 'v2-chart-point v2-chart-' + kind + ' wg-magnetic-dot', r: 4.5})]);
      chart.append(episodeLayer, brushRect, guideH, guide, ...markers.map(([, marker]) => marker));
      cursorYBadge = mark('g', {class: 'v2-chart-cursor-y-badge', visibility: 'hidden'});
      cursorYPill = mark('rect', {class: 'v2-chart-cursor-pill', rx: 4, ry: 4, height: 17});
      cursorYText = mark('text', {class: 'v2-chart-cursor-date', 'text-anchor': 'middle', 'dominant-baseline': 'central'});
      cursorYBadge.append(cursorYPill, cursorYText);
      chart.append(cursorYBadge);
      if (!hideDateAxis) {
        cursorBadge = mark('g', {class: 'v2-chart-cursor-badge', visibility: 'hidden'});
        cursorPill = mark('rect', {class: 'v2-chart-cursor-pill', rx: 4, ry: 4, height: 17});
        cursorDate = mark('text', {class: 'v2-chart-cursor-date', 'text-anchor': 'middle', 'dominant-baseline': 'central'});
        cursorBadge.append(cursorPill, cursorDate);
        chart.append(cursorBadge);
      } else {
        cursorBadge = cursorPill = cursorDate = null;
      }
      applyEpisode();
      select(index);
      if (brushRange) setBrush(brushRange[0], brushRange[1]);
    }

    function indexFromEvent(event) {
      if (!x) return null;
      const bounds = chart.getBoundingClientRect();
      const position = (event.clientX - bounds.left) * width / bounds.width;
      const distance = x(rows.length - 1) - x(0);
      const index = distance === 0 ? 0 : Math.round((position - x(0)) * (rows.length - 1) / distance);
      return Math.max(0, Math.min(rows.length - 1, index));
    }

    let dragging = false;
    chart.addEventListener('pointerdown', event => {
      if (event.button !== 0 && event.pointerType === 'mouse') return;
      const idx = indexFromEvent(event);
      if (idx === null) return;
      dragging = true;
      chart.setPointerCapture?.(event.pointerId);
      onBrushStart(idx);
    });
    chart.addEventListener('pointermove', event => {
      const idx = indexFromEvent(event);
      if (idx === null) return;
      if (dragging) {
        onBrushMove(idx);
      } else if (event.pointerType === 'mouse') {
        onSelect(idx);
      }
    });
    chart.addEventListener('pointerup', event => {
      if (!dragging) return;
      dragging = false;
      const idx = indexFromEvent(event);
      onBrushEnd(idx);
    });
    chart.addEventListener('pointercancel', () => {
      if (!dragging) return;
      dragging = false;
      onBrushEnd(null);
    });

    function setFinancingBackdrop(enabled, index) {
      config.financingBackdrop = Boolean(enabled);
      width = 0;
      paint(index);
      if (index !== undefined) select(index);
    }

    return {panel, chart, paint, select, setBrush, setHighlight, setFinancingBackdrop};
  }

  function makeHudCell(labelTitle, primaryNode, secondaryText) {
    const cell = element('div', 'v2-hud-cell');
    cell.append(element('span', 'v2-hud-label', labelTitle), primaryNode);
    if (secondaryText) cell.append(element('small', 'v2-hud-sub', secondaryText));
    return cell;
  }

  function renderHudCells(row, weekly, hasReplay, strategyLabel) {
    const cells = [];

    const priceMain = element('div', 'v2-hud-main');
    priceMain.append(
      element('strong', 'v2-hud-num', number.format(row.price)),
      element('span', 'v2-hud-tag', (row.deviation > 0 ? '+' : '') + number.format(row.deviation) + '% 距200日线')
    );
    const bandNote = `200日线 ${number.format(row.ma200)} · 新开 ${number.format(row.upper)} · 持有 ${number.format(row.lower)}`;
    cells.push(makeHudCell(weekly ? '周收盘与均线带' : '日收盘与均线带', priceMain, bandNote));

    const volPass = typeof row.vol_ok === 'boolean' ? row.vol_ok : row.volatility < row.threshold;
    const volMain = element('div', 'v2-hud-main');
    const volBadge = element('span', 'v2-hud-tag', volPass ? '低于门槛' : '超门槛');
    volBadge.dataset.tone = volPass ? 'on' : 'off';
    volMain.append(element('strong', 'v2-hud-num', percent(row.volatility)), volBadge);
    const trendReason = row.repair ? '20日线修复已触发' : row.trend_start ? '趋势站上 +2% 新开线' :
      row.trend_keep ? '处于 ±2% 缓冲带（仅持有）' : '跌破 −2% 持有线';
    cells.push(makeHudCell(`20日波动率 (门槛 <${axisNumber.format(row.threshold)}%)`, volMain, trendReason));

    if (row.outcome) {
      const replayMain = element('div', 'v2-hud-main');
      const {v2_return, base_return, excess_vs_base, start_date, end_date, complete} = row.outcome;
      replayMain.append(
        element('strong', 'v2-hud-num', `${strategyLabel} ${percent(v2_return, true)}`),
        element('span', 'v2-hud-vs', `一直持有 ${percent(base_return, true)}`),
      );
      if (Number.isFinite(excess_vs_base)) {
        const gap = element('span', 'v2-hud-tag', `差 ${excess_vs_base > 0 ? '+' : ''}${number.format(excess_vs_base)} pp`);
        if (Math.abs(excess_vs_base) >= 0.01) gap.dataset.tone = excess_vs_base > 0 ? 'on' : 'off';
        replayMain.append(gap);
      }
      const execHint = row.outcome.v2_trim_target_reached === false ? '止盈减仓 · 目标未达'
        : actions[row.outcome.v2_action];
      cells.push(makeHudCell(
        `${row.decision ? '后续' : '当前'} ${strategyLabel} 评估区间`,
        replayMain,
        `${start_date} 开盘 → ${end_date} ${complete ? '开盘' : '收盘 · 进行中'}${execHint ? ' · ' + execHint : ''}`
      ));
    } else if (hasReplay) {
      const primary = element('strong', 'v2-hud-num', row.pending ? '等待下一有效开盘' : '暂无周检动作');
      cells.push(makeHudCell(strategyLabel + ' 逐周回放', primary));
    }

    if (row.valuation || row.forward) {
      const valMain = element('div', 'v2-hud-main v2-hud-val-pair');
      if (row.valuation) {
        const r5 = Number.isFinite(row.valuation.rank5y) ? `${number.format(row.valuation.rank5y)}% (${rankZoneLabel(row.valuation.rank5y)})` : '分位不足';
        const item = element('span', 'v2-hud-val-item');
        item.append(element('b', '', `TTM ${number.format(row.valuation.pe)}x`), element('em', '', `5年分位 ${r5}`));
        valMain.append(item);
      }
      if (row.forward) {
        const f5 = Number.isFinite(row.forward.rank5y) ? `${number.format(row.forward.rank5y)}% (${rankZoneLabel(row.forward.rank5y)})` : '分位不足';
        const item = element('span', 'v2-hud-val-item');
        item.append(element('b', '', `前瞻 ${number.format(row.forward.pe)}x`), element('em', '', `5年分位 ${f5}`));
        valMain.append(item);
      }
      const dates = [
        row.valuation ? `TTM 样本 ${row.valuation.date}` : '',
        row.forward ? `前瞻样本 ${row.forward.date}` : '',
      ].filter(Boolean).join(' · ');
      cells.push(makeHudCell('同日估值与过去 5 年滚动周分位', valMain, dates));
    }

    return cells;
  }

  function valuationCharts(rows) {
    const metrics = [
      {pe: 'pe', rank: 'trailingRank', kind: 'valuation-series', label: 'TTM (过去12个月)'},
      {pe: 'forwardPe', rank: 'forwardRank', kind: 'forward-series', label: '前瞻 (未来12个月)'},
    ];
    const panels = [];
    for (const [metric, title, unit] of [['pe', '同日估值倍数 (TTM vs 前瞻)', '倍 (x)'], ['rank', '过去 5 年滚动估值分位', '分位 %']]) {
      const available = metrics.filter(item => rows.some(row => Number.isFinite(row[item[metric]])));
      if (!available.length) continue;
      const lines = available.map(item => [item[metric], item.kind]);
      panels.push({
        title, unit, valuation: true, rank: metric === 'rank', rate: metric === 'rank',
        keys: available.map(item => [item.kind, item.label]),
        lines, markerKeys: lines,
        liveBadge: row => {
          if (metric === 'pe') {
            const parts = [];
            if (Number.isFinite(row.pe)) parts.push(`TTM ${number.format(row.pe)}x`);
            if (Number.isFinite(row.forwardPe)) parts.push(`前瞻 ${number.format(row.forwardPe)}x`);
            return parts.join(' · ') || '—';
          }
          const parts = [];
          if (Number.isFinite(row.trailingRank)) parts.push(`TTM分位 ${number.format(row.trailingRank)}%`);
          if (Number.isFinite(row.forwardRank)) parts.push(`前瞻分位 ${number.format(row.forwardRank)}%`);
          return parts.join(' · ') || '样本未满5年';
        },
      });
    }
    if (panels.length === 1) panels[0].wide = true;
    return panels;
  }

  function sourceNote(text, sources = []) {
    const paragraph = element('p', 'v2-chart-source', text);
    for (const source of sources) {
      if (!source?.url) continue;
      const link = element('a', '', source.name);
      link.href = source.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      paragraph.append(document.createTextNode(' '), link);
    }
    return paragraph;
  }

  function drawdownEpisodes(rows, navKey = 'strategyNav') {
    if (!Array.isArray(rows) || rows.length < 2) return [];
    const episodes = [];
    let peakIdx = -1;
    let peakVal = -Infinity;
    let troughIdx = -1;
    let troughVal = Infinity;
    const daysBetween = (a, b) => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / oneDay));
    for (let i = 0; i < rows.length; i++) {
      const val = rows[i]?.[navKey];
      if (!Number.isFinite(val) || val <= 0) continue;
      if (peakIdx < 0) {
        peakIdx = troughIdx = i;
        peakVal = troughVal = val;
        continue;
      }
      if (val >= peakVal) {
        if (troughVal < peakVal) {
          episodes.push({
            peakIndex: peakIdx, peakDate: rows[peakIdx].date,
            troughIndex: troughIdx, troughDate: rows[troughIdx].date,
            recoveryIndex: i, recoveryDate: rows[i].date, recovered: true,
            depth: Number(((troughVal / peakVal - 1) * 100).toFixed(2)),
            fallDays: daysBetween(rows[peakIdx].date, rows[troughIdx].date),
            recoverDays: daysBetween(rows[troughIdx].date, rows[i].date),
            totalDays: daysBetween(rows[peakIdx].date, rows[i].date),
          });
        }
        peakIdx = troughIdx = i;
        peakVal = troughVal = val;
      } else if (val < troughVal) {
        troughVal = val;
        troughIdx = i;
      }
    }
    if (peakIdx >= 0 && troughVal < peakVal) {
      const lastIdx = rows.findLastIndex(row => Number.isFinite(row?.[navKey]) && row[navKey] > 0);
      const endIdx = lastIdx >= troughIdx ? lastIdx : troughIdx;
      episodes.push({
        peakIndex: peakIdx, peakDate: rows[peakIdx].date,
        troughIndex: troughIdx, troughDate: rows[troughIdx].date,
        recoveryIndex: endIdx, recoveryDate: null, recovered: false,
        depth: Number(((troughVal / peakVal - 1) * 100).toFixed(2)),
        fallDays: daysBetween(rows[peakIdx].date, rows[troughIdx].date),
        recoverDays: null,
        totalDays: daysBetween(rows[peakIdx].date, rows[endIdx].date),
      });
    }
    return episodes;
  }

  function formatDuration(days) {
    if (!Number.isFinite(days)) return '—';
    if (days >= 365) return days + ' 天（约 ' + (days / 365.25).toFixed(1) + ' 年）';
    if (days >= 60) return days + ' 天（约 ' + (days / 30.44).toFixed(1) + ' 月）';
    return days + ' 天';
  }

  const MACRO_EPISODES = [
    {from: '1987-08-01', to: '1988-03-01', name: '1987 黑色星期一崩盘', desc: '程序化止损与利率飙升引发美股单日暴跌'},
    {from: '1990-07-01', to: '1991-02-01', name: '1990 海湾危机与美国衰退', desc: '油价飙升叠加经济衰退拖累科技与成长股'},
    {from: '1998-07-01', to: '1998-11-15', name: '1998 亚洲金融危机与 LTCM 冲击', desc: '新兴市场债务违约与对冲基金去杠杆引发急跌'},
    {from: '2000-03-01', to: '2003-06-01', name: '2000–2002 互联网泡沫破裂', desc: '科技股极端估值出清叠加盈利下修，纳指深跌逾 80%'},
    {from: '2007-10-01', to: '2009-06-01', name: '2008 全球金融危机（GFC）', desc: '次贷危机演变为系统性信用冻结与全球衰退'},
    {from: '2011-05-01', to: '2011-11-01', name: '2011 欧债危机与美债评级下调', desc: '主权信用担忧与全球增长放缓引发剧烈震荡'},
    {from: '2015-07-01', to: '2016-04-01', name: '2015–2016 全球增长担忧与美联储首次加息', desc: '汇率波动、油价暴跌与货币周期转向压制估值'},
    {from: '2018-09-01', to: '2019-03-01', name: '2018 Q4 美联储缩表与贸易摩擦', desc: '流动性收紧叠加盈利增速见顶引发年末急跌'},
    {from: '2020-02-01', to: '2020-06-01', name: '2020 全球疫情流动性冲击', desc: '全球封锁引发恐慌抛售，随后超宽松政策推动 V 型修复'},
    {from: '2021-11-01', to: '2023-06-01', name: '2022 美联储激进加息与杀估值', desc: '高通胀倒逼快速加息，长久期科技股估值大幅压缩'},
    {from: '2024-07-01', to: '2024-09-15', name: '2024 Q3 日元套息平仓与衰退担忧', desc: '日本加息引发套息交易平仓与短线波动飙升'},
    {from: '2025-02-01', to: '2025-06-01', name: '2025 关税冲击与科技股回调', desc: '贸易政策不确定性与高估值科技板块集中消化'},
    {from: '2026-08-01', to: '2026-12-31', name: '2026 高位波动升温与获利回吐', desc: '波动率突破 30% 门槛触发防御机制，高位估值回撤'},
  ];

  function explainDrawdownEpisode(rows, ep, trades = [], label = 'V3.2', focusKey = 'strategy') {
    if (!ep || !Array.isArray(rows) || !rows.length) return null;
    const macro = MACRO_EPISODES.find(m => ep.peakDate <= m.to && ep.troughDate >= m.from)
      || {name: '常态趋势波动 / 获利回吐', desc: '未对应历史极端系统性危机，主要为趋势运行中的阶段性回撤与情绪消化'};
    const fallSlice = rows.slice(ep.peakIndex, ep.troughIndex + 1);
    let flatDays = 0;
    let financedDays = 0;
    for (const r of fallSlice) {
      const stage = parseFinancingStage(r.financingStage);
      if (stage.kind === 'flat') flatDays += 1;
      else if (stage.active) financedDays += 1;
    }
    const totalFallSessions = Math.max(1, flatDays + financedDays);
    const flatShare = Math.round((flatDays / totalFallSessions) * 100);
    const closeEvents = trades.filter(t => t.v2_action === 'close' && t.execution_date >= ep.peakDate && t.execution_date <= ep.troughDate);
    const peakBase = rows[ep.peakIndex]?.baseNav;
    const troughBase = rows[ep.troughIndex]?.baseNav;
    const baseDrop = peakBase > 0 && Number.isFinite(troughBase) ? Number(((troughBase / peakBase - 1) * 100).toFixed(2)) : null;
    const peakStrat = rows[ep.peakIndex]?.strategyNav;
    const troughStrat = rows[ep.troughIndex]?.strategyNav;
    const stratDrop = peakStrat > 0 && Number.isFinite(troughStrat) ? Number(((troughStrat / peakStrat - 1) * 100).toFixed(2)) : null;
    const requiredGain = ep.depth < 0 && ep.depth > -99.9 ? Number(((-ep.depth / (100 + ep.depth)) * 100).toFixed(1)) : null;
    let executionNote;
    if (focusKey === 'base') {
      executionNote = '当前查看的是无杠杆纯底仓 0%（QQQ 标的自身），回撤完全来自市场价格波动，不含任何融资杠杆放大或利息影响。';
    } else if (focusKey === 'always55') {
      executionNote = '「一直融资 65%」全程无风控开关，下跌期间始终保持约 1.65 倍敞口，回撤会被杠杆直接放大。';
    } else if (focusKey === 'v31') {
      executionNote = '当前查看的是旧 V3.1 版本账户回撤轨迹，可用于对比新版 V3.2 双灯定档后的风控改进。';
    } else if (flatShare >= 75) {
      executionNote = `下跌段有 ${flatShare}% 交易日处于「仅底仓」防守状态` +
        (closeEvents.length ? `（于 ${closeEvents[0].execution_date} 结清融资）` : '') + '，有效避免杠杆放大深跌。';
    } else if (closeEvents.length) {
      executionNote = `前段带融资承受了部分回撤，随后于 ${closeEvents[0].execution_date} 触发 V2 关闭并结清融资（下跌段仅底仓占比 ${flatShare}%），阻断了后段连锁下跌。`;
    } else if (financedDays > 0) {
      executionNote = `下跌段全程或大部分时间维持融资（带融资占 ${100 - flatShare}%），因尚未触及 V2 波动或均线关闭线，回撤幅度较纯底仓有所放大。`;
    } else {
      executionNote = `该段基本处于无融资底仓状态，回撤与标的本身一致。`;
    }
    let compareNote = '';
    if (focusKey === 'base') {
      compareNote = stratDrop !== null
        ? `同期 V3.2 双灯账户变动 ${percent(stratDrop)}（相对纯底仓差 ${percent(stratDrop - ep.depth, true)}）；按修复不对称度，跌 ${percent(ep.depth)} 需反弹 +${requiredGain}% 才能回本创新高。`
        : (requiredGain ? `按修复不对称度，跌 ${percent(ep.depth)} 需反弹 +${requiredGain}% 才能回本创新高。` : '');
    } else {
      compareNote = baseDrop !== null
        ? `同期纯底仓 0% 变动 ${percent(baseDrop)}，${label} 为 ${percent(ep.depth)}（差 ${percent(ep.depth - baseDrop, true)}）；按修复不对称度，跌 ${percent(ep.depth)} 需反弹 +${requiredGain}% 才能回本创新高。`
        : (requiredGain ? `按修复不对称度，跌 ${percent(ep.depth)} 需反弹 +${requiredGain}% 才能回本创新高。` : '');
    }
    return {macro, flatShare, closeDate: closeEvents[0]?.execution_date || null, baseDrop, requiredGain, executionNote, compareNote};
  }

  const V2_GLOSSARY = {
    '费后年化': ['费后年化收益率', '扣掉融资利息和交易手续费后，平均每年复利涨了多少。比如 19% 意味着按复利算约 4 年翻一倍。'],
    '区间累计收益': ['区间累计收益', '所选时间段从起点到终点的总涨跌幅（已扣融资利息和手续费），适合观察 1 年以内的短期表现。'],
    '最大回撤': ['最大回撤（Max Drawdown）', '从历史最高点跌到最低点的最大跌幅。比如 -50% 代表账户最惨时曾腰斩，直接考验心态和风控底线。'],
    '夏普': ['夏普比率（Sharpe）', '每承受 1 份总波动换来多少收益。数值越高性价比越好：一般 >0.5 合格，>1.0 优秀。'],
    '最低模拟担保': ['最低模拟担保比例', '担保比例 = 总资产 ÷ 融资负债。两融通常 140% 预警、130% 强平；本策略目标守在 240% 以上，留足安全垫。'],
    '<240% 天数': ['低于 240% 警戒线天数', '全区间内盘中担保比例跌破 240% 警戒线的天数。天数越少，安全垫越厚、心态越稳。'],
    '<230% 天数': ['低于 230% 深度警戒天数', '盘中担保比例跌破 230% 的天数。越接近 0，离 140% 追保和 130% 强平就越遥远。'],
    '一直融资 65%': ['一直融资 65%（无开关对照组）', '完全不看开关信号、始终维持 65% 融资杠杆的对照组，触发严格强平线即出局。用来验证 V3.2 开关的避险价值。'],
    '索提诺比率': ['Sortino 索提诺比率', '夏普比率的升级版——不惩罚上涨波动，只惩罚下跌波动。对纳指和融资策略更公平，数值越高越好。'],
    '卡玛比率': ['Calmar 卡玛比率', '年化收益 ÷ |最大回撤|。直观回答「每扛 1% 的最大跌幅，能换回多少年化收益」，越高越划算。'],
    '溃疡指数': ['Ulcer 溃疡指数 & 马丁比率', '衡量心理煎熬度：同时算跌得有多深、在水下熬了多久，越低越舒服。马丁比率 = 年化 ÷ 溃疡指数，越高越好。'],
    '95% 日 VaR / CVaR': ['95% 日 VaR 与 CVaR（尾部风险）', '在 95% 的正常交易日里，单日跌幅不会超过 VaR；万一遇上最惨的 5% 极端日，平均单日会跌 CVaR。'],
    '上 / 下行捕获': ['上行 / 下行捕获率', '对比纯底仓 0%：纳指涨的日子你跟涨了百分之几（上行），跌的日子跟跌了百分之几（下行）。上行远大于下行说明择时有效。'],
    '水下时间占比': ['水下时间占比 & 最长水下', '账户净值低于历史前高、处于「还没回本创新高」状态的天数占比。比例越低、最长水下越短，拿得越安心。'],
    '综合效率': ['综合风险效率（Sortino / Calmar）', '快速一眼看风险性价比：Sortino 看下行波动效率，Calmar 看回撤换收益效率，两者都是越高越好。'],
    '回撤修复': ['回撤与修复拆解', '不只看跌了多深，还把每次大跌拆成「下跌用时」和「爬回前高的修复用时」，并自动匹配宏观危机与 V3.2 结清防守动作。'],
    '仅底仓防守占比': ['下跌段仅底仓防守占比', '在这段大跌期间，V3.2 处于「0 融资仅持底仓」的交易日占比。占比越高，说明开关越早关掉了杠杆、避开了深跌放大。'],
    '修复不对称度': ['回撤修复不对称度', '数学规律：跌 20% 需涨 25% 才回本，跌 50% 需涨 100%，跌 80% 需涨 400%。所以深跌后的修复通常比下跌漫长得多。'],
    '利率情景': ['利率压力测试', '模拟不同两融年化利率（2.8% 到 8.35%）下，扣完利息后的年化、最大回撤与最低担保变化，检验高利率下的生存能力。'],
    '单轮融资净收益': ['单轮融资净收益', '从开仓借钱到结清还钱为止，这一轮实借本金扣除利息与手续费后的净收益率。'],
    '20日波动率': ['20 日年化波动率', '最近 20 个交易日纳指涨跌剧烈程度的年化值。超过 30% 门槛说明市场进入恐慌剧震期，策略会收紧或关闭融资。'],
    '5年分位': ['过去 5 年滚动估值分位', '把当前市盈率放到过去 5 年所有周样本里排队：20% 以下属于极低位，80% 以上属于历史高估区。'],
    '超额收益差': ['超额收益差（Relative Strength）', '把策略 A 与策略 B 统一起点后相除减 1：曲线在 0% 上方（绿色）说明 A 跑赢 B，下方（红色）说明 A 跑输 B；斜率向上代表这段时间正在持续创造超额。'],
    '凯利方差拖累': ['凯利方差拖累（30% 波动物理断崖）', '加杠杆的长期复利约等于 k×收益 − ½×k²×波动²。当 20 日波动率冲过 30%，平方项会把复利吃成负数，所以 V3.2 在 30% 以上清杠杆是数学定律，不是拍脑袋参数。'],
    '回撤剪刀差': ['半导体 vs 纳指回撤剪刀差', '纳指 100 距高点回撤减去半导体（SOX/SMH）距高点回撤。正值越大表示半导体比大盘多跌多少个百分点，反映高弹性筹码提前出清与短线 W 型回踩风险。'],
    'CCC 利差': ['CCC 垃圾债信用利差（BAMLH0A3HYC）', '信用评级最弱的企业债比无风险美债多付的年化利息。它比投资级 BAA10Y 更敏感，常提前约 2 周冒黄警，但误报偏高，适合做宏观观察哨而非主开关。'],
    'VIX/VIX3M 倒挂': ['期权期限结构倒挂（VIX / VIX3M）', '近 1 个月恐慌指数（VIX）除以未来 3 个月预期恐慌（VIX3M）。大于 1.0 说明眼前发生剧烈恐慌踩踏；小于 1.0 表示恐慌正在退潮。'],
    'QDII 溢价压缩': ['场内 QDII 高溢价压缩风险', '国内场内纳指 ETF 成交价高出实际净值的比例。历史统计只要溢价 ≥12%，1 年内 100% 发生压缩，若叠加人民币升值会直接吞噬美股反弹收益并压低担保比例。'],
    '单向降档': ['免手动盈亏单向降档', '不用手工记录账户赚了多少，只看公开收盘价（如高于 200 日线 +20%）一次性把杠杆往低降，持仓中只减不增。实测对现行 V3.2 仅微增 +0.001 夏普，未达改规则门槛。'],
    '反过拟合红线': ['PREREG 与 White\'s Reality Check', '回测前先定好验收标准，并检验是不是“试了太多参数碰巧撞大运”。防止把历史噪音当成规律塞进策略开关，确保策略在未来实盘依然有效。'],
    '总统四年周期': ['美国总统四年政治经济周期', '统计 1987–2026 四十年：Y2 中期选举年（如 2026）常因政策博弈出清回调，Y3 大选前一年（如 2027）因连任稳经济与低基数，历史上 6/10 年出现 ≥+15pp 大赢（p=0.0233）。'],
    '半导体信号灯': ['半导体信号灯（SMH 四态系统）', '专门管理高弹性纯半导体持仓的机械系统：用 45% 波动断崖防高波复利黑洞、用 +35% MA200 红线防泡沫过热、用 10%–20% 走廊与港股 20% 盈利税护栏（兼容美税）大幅降低税损，且严禁给 SMH 上两融。'],
    '港股20%盈亏互抵': ['港股账户 20% 资本利得税（年度互抵）', '内地税务居民通过港股账户交易美股盈利通常按 20% 计征，不分持有期长短、无美国 30 天洗售禁令，实务按自然年度内盈亏互抵、跨年亏损通常不结转。若当年已有盈利，12 月 31 日前卖浮亏超配 SMH 可直接抵税省 20%。'],
    '成本重置陷阱': ['成本重置税负陷阱（Basis Reset Trap）', '在港股 20% 年度互抵（跨年不结转）口径下，若今年已实现盈利为 0，盲目把浮亏 SMH（如成本 $615、现价 $400）卖掉换其他标的，亏损年底作废（省税 $0）且新仓位成本永久砸低至 $400，未来涨回 $615 解套时反而凭空多交 20% 冤枉税。'],
    '税务收割 TLH': ['税务收割（Tax-Loss Harvesting）', '在有当年盈利可抵（港股 20%）或支持亏损结转（美税）前提下，趁持仓浮亏且超配卖出超额部分锁定抵税亏损，同一分钟无缝买进 XLK / VGT / QQQ 保持满仓不踏空。'],
    'Wash Sale 规则': ['Wash Sale 30 天清洗销售规则（仅美税）', '美国 IRS 税法规定亏损卖出某 ETF 后 30 天内买回实质相同标的会导致抵税失效；港股账户按中国内地 20% 个税口径无此 30 天禁令。'],
    'LTCG 长期资本利得': ['长期 vs 短期资本利得税（仅美税区分）', '美国税制区分持满 365 天（LTCG 15%/23.8%）与短期（32%/37%）；港股 20% 盈利税不分持有期，一律按 20% 征收。'],
    '基数隔离': ['V3.2 两融基数隔离铁律', '因为 SMH 自带约 1.45 倍纳指 Beta，当未来 V3.2 重启两融时，仅拿非 SMH 的 QQQ 核心持仓作为融资基数、绝不把 SMH 算进抵押去放大负债，可把全组合等效 Beta 稳控在 ~1.60x。'],
    '蒙特卡洛模拟': ['平稳分块自举蒙特卡洛（Stationary Bootstrap · 10,000 次）', '采用 Politis-Romano 平稳分块自举法，从几十年真实行情中按随机几何块长抽取重组 10,000–25,000 条平行未来，并在每条路径上真实运行策略状态机与券商清算规则。对检验强平破产率、CVaR 95% 尾部回撤可信度高；看收益与回本时建议搭配「估值回归/保守折价 −4%」压力档过滤历史顺风偏差。'],
    '顶背离与右肩预警': ['跨波段动量顶背离（Bearish Divergence）', '当股价逼近前高或走出 M 头右肩（如 2026-10-05 SMH $634），宏观违约利差往往仍在绿区装睡，但归一化 MACD 动能与内部创新高宽度较前峰大幅衰减。属于「高位追涨禁区」：老底仓不必盲目清仓交税，但严禁新钱追高，超配仓位可提前在右肩分批收口。'],
    '左侧恐慌极值': ['底部左侧恐慌衰竭极值（Capitulation）', '当深跌中 RSI(14)≤30、刺穿布林 2σ 下轨且 13 只芯片股均线宽度归零时（26 年仅 0.63% 交易日出现，如 2026-11-20 $400），后 6 个月胜率达 78%（均涨 +23.5%）。用于提醒「严禁地板恐慌割肉」，提前备好资金静待右侧 MA20 达标。'],
    '波动率窗口滑出': ['20 日波动率巨震样本滑出日历（Drop-Off Calendar）', '因为 20 日波动率严格取最近 20 根日 K 线计算，一旦出现单日 ±7%~±15% 巨震，在这几根 K 线滑出 20 日滚动窗口之前，波动率在数学上无法跌回门槛下方。通过推演剔除倒计时，可提前 2–4 周锁定开关最早解锁日。'],
  };

  function compareStrategyPair(rows, keyA = 'strategyNav', keyB = 'baseNav') {
    if (!Array.isArray(rows) || rows.length < 2) return null;
    let a0 = null, b0 = null;
    for (const r of rows) {
      if (Number.isFinite(r[keyA]) && r[keyA] > 0 && Number.isFinite(r[keyB]) && r[keyB] > 0) {
        a0 = r[keyA];
        b0 = r[keyB];
        break;
      }
    }
    if (!a0 || !b0) return null;
    const relSeries = [];
    let lastA = null, lastB = null;
    const uwStats = key => {
      let peak = -Infinity, peakDate = rows[0].date, uwDays = 0, valid = 0, maxSpan = 0;
      for (const r of rows) {
        const v = r[key];
        if (!Number.isFinite(v) || v <= 0) continue;
        valid += 1;
        if (v >= peak) { peak = v; peakDate = r.date; }
        else {
          uwDays += 1;
          const span = Math.round((Date.parse(r.date) - Date.parse(peakDate)) / oneDay);
          if (span > maxSpan) maxSpan = span;
        }
      }
      return {pct: valid ? (uwDays / valid) * 100 : null, maxDays: maxSpan};
    };
    const monthly = new Map();
    for (let i = 0; i < rows.length; i++) {
      const a = rows[i][keyA], b = rows[i][keyB];
      if (Number.isFinite(a) && a > 0 && Number.isFinite(b) && b > 0) {
        const rel = ((a / a0) / (b / b0) - 1) * 100;
        relSeries.push(rel);
        lastA = a;
        lastB = b;
        const ym = rows[i].date.slice(0, 7);
        const m = monthly.get(ym) || {aStart: a, bStart: b, aEnd: a, bEnd: b};
        m.aEnd = a;
        m.bEnd = b;
        monthly.set(ym, m);
      } else {
        relSeries.push(null);
      }
    }
    let winMonths = 0, totalMonths = 0, bestDiff = -Infinity, worstDiff = Infinity;
    for (const m of monthly.values()) {
      if (m.aStart > 0 && m.bStart > 0) {
        const diff = ((m.aEnd / m.aStart - 1) - (m.bEnd / m.bStart - 1)) * 100;
        totalMonths += 1;
        if (diff > 0) winMonths += 1;
        if (diff > bestDiff) bestDiff = diff;
        if (diff < worstDiff) worstDiff = diff;
      }
    }
    const endExcessPp = ((lastA / a0 - 1) - (lastB / b0 - 1)) * 100;
    const endRelPct = ((lastA / a0) / (lastB / b0) - 1) * 100;
    return {
      relSeries,
      endExcessPp,
      endRelPct,
      uwA: uwStats(keyA),
      uwB: uwStats(keyB),
      winMonths,
      totalMonths,
      winRatePct: totalMonths ? (winMonths / totalMonths) * 100 : null,
      bestMonthDiff: totalMonths ? bestDiff : null,
      worstMonthDiff: totalMonths ? worstDiff : null,
    };
  }

  if (typeof window !== 'undefined') {
    window.parseFinancingStage = parseFinancingStage;
    window.financingKeys = financingKeys;
  }
  if (typeof module === 'object' && module.exports) module.exports = {
    parseFinancingStage, financingKeys, historyView, seriesPath, summarizeBrush,
    drawdownEpisodes, explainDrawdownEpisode, compareStrategyPair, V2_GLOSSARY,
  };
  if (typeof document === 'undefined') return;

  let activePopover = null;
  let activeTrigger = null;
  let hideTimer = null;
  let pinnedTrigger = null;

  function closeHelpPopover() {
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
    if (activePopover) { activePopover.remove(); activePopover = null; }
    if (activeTrigger) { activeTrigger.setAttribute('aria-expanded', 'false'); activeTrigger = null; }
    pinnedTrigger = null;
  }

  function positionPopover(trigger, pop) {
    const rect = trigger.getBoundingClientRect();
    const pw = pop.offsetWidth || 280;
    const ph = pop.offsetHeight || 88;
    const left = Math.max(12, Math.min(window.innerWidth - pw - 12, rect.left + rect.width / 2 - pw / 2));
    let top = rect.top - ph - 8;
    if (top < 12) top = Math.min(window.innerHeight - ph - 12, rect.bottom + 8);
    pop.style.left = left + 'px';
    pop.style.top = Math.max(12, top) + 'px';
  }

  function openHelpPopover(trigger, title, body, pin) {
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
    if (activeTrigger === trigger && activePopover) {
      if (pin) pinnedTrigger = trigger;
      positionPopover(trigger, activePopover);
      return;
    }
    closeHelpPopover();
    const pop = element('div', 'v2-help-popover');
    pop.setAttribute('role', 'tooltip');
    pop.append(element('strong', 'v2-help-popover-title', title), element('p', 'v2-help-popover-body', body));
    pop.addEventListener('mouseenter', () => { if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; } });
    pop.addEventListener('mouseleave', () => { if (!pinnedTrigger) scheduleHidePopover(); });
    document.body.append(pop);
    activePopover = pop;
    activeTrigger = trigger;
    if (pin) pinnedTrigger = trigger;
    trigger.setAttribute('aria-expanded', 'true');
    positionPopover(trigger, pop);
  }

  function scheduleHidePopover() {
    if (pinnedTrigger) return;
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { if (!pinnedTrigger) closeHelpPopover(); }, 90);
  }

  document.addEventListener('click', event => {
    if (!activePopover) return;
    if (activePopover.contains(event.target) || activeTrigger?.contains(event.target)) return;
    closeHelpPopover();
  });
  window.addEventListener('keydown', event => { if (event.key === 'Escape' && activePopover) closeHelpPopover(); });
  window.addEventListener('scroll', () => { if (activePopover && activeTrigger) positionPopover(activeTrigger, activePopover); }, true);

  function createHelpTip(termKey, customTitle, customBody) {
    const entry = V2_GLOSSARY[termKey];
    const title = customTitle || entry?.[0] || termKey;
    const body = customBody || entry?.[1];
    if (!body) return null;
    const btn = element('button', 'v2-help-btn', '?');
    btn.type = 'button';
    btn.setAttribute('aria-label', '解释：' + title);
    btn.setAttribute('aria-expanded', 'false');
    btn.addEventListener('mouseenter', () => openHelpPopover(btn, title, body, false));
    btn.addEventListener('mouseleave', scheduleHidePopover);
    btn.addEventListener('focus', () => openHelpPopover(btn, title, body, false));
    btn.addEventListener('blur', () => { if (!pinnedTrigger) scheduleHidePopover(); });
    btn.addEventListener('click', event => {
      event.stopPropagation();
      if (pinnedTrigger === btn) closeHelpPopover();
      else openHelpPopover(btn, title, body, true);
    });
    return btn;
  }

  window.V2_GLOSSARY = V2_GLOSSARY;
  window.v2HelpTip = createHelpTip;

  window.drawV3FinancingTimeline = (container, rows, eventDate, qqqFrom, onSelect, label) => {
    const lines = [['baseNav', 'reference']];
    const boundary = rows.findIndex(row => row.date === qqqFrom);
    const panel = makePanel(rows, {
      title: (qqqFrom ? '纳指 100' : 'QQQ') + ' 与 ' + label + ' 融资区间',
      unit: '持有净值 · 起点 100 · 对数坐标',
      lines, markerKeys: lines, keys: [['reference', qqqFrom ? '指数代理 → QQQ' : '一直持有 QQQ']],
      events: boundary >= 0 ? [{index: boundary, tone: 'qqq-source'}] : [],
      showStages: true, financingBackdrop: true, log: true,
      scale: accountLogScale(rows.map(row => row.baseNav)), tickFormat: wholeNumber.format,
      liveBadge: row => number.format(row.baseNav),
    }, {onSelect: inspect, onBrushStart: inspect, onBrushMove: inspect, onBrushEnd: inspect});
    let selected = rows.length - 1;
    function inspect(index) {
      if (!rows[index]) return;
      selected = index;
      panel.select(index);
      onSelect(rows[index]);
    }
    function selectDate(date) {
      const i = date ? rows.findIndex(row => row.date === date) : -1;
      inspect(i < 0 ? rows.length - 1 : i);
    }
    panel.chart.setAttribute('tabindex', '0');
    panel.chart.setAttribute('aria-description', '左右方向键切换交易日，Home 和 End 跳到区间两端');
    panel.chart.addEventListener('keydown', event => {
      const index = {ArrowLeft: selected - 1, ArrowRight: selected + 1, Home: 0, End: rows.length - 1}[event.key];
      if (index === undefined) return;
      event.preventDefault();
      inspect(Math.min(rows.length - 1, Math.max(0, index)));
    });
    container.replaceChildren(panel.panel);
    selectDate(eventDate);
    panel.paint(selected);
    const observer = new ResizeObserver(() => panel.paint(selected));
    observer.observe(panel.chart);
    return {selectDate, disconnect: () => observer.disconnect()};
  };

  window.drawV3AccountCurves = (container, rows, trades, selectedDate, onSelectDate, interval, label, focus) => {
    mounted.get(container)?.disconnect();
    const byDate = new Map(trades.map(row => [row.execution_date, row]));
    const events = rows.flatMap((row, index) => {
      const trade = byDate.get(row.date);
      return trade ? [{index, tone: trade.v2_action}] : [];
    });
    const curves = [
      ['strategy', 'series', label], ['base', 'benchmark', '纯底仓 0%'],
      ['always55', 'always55', '一直融资 65%'], ['v31', 'v31', '旧 V3.1'],
    ].filter(([name]) => rows.some(row => Number.isFinite(row[name + 'Nav'])));
    const legendKeys = curves.map(([, tone, title]) => [tone, title]);
    const nav = rows.flatMap(row => curves.map(([name]) => row[name + 'Nav'])).filter(Number.isFinite);
    const navLow = Math.min(...nav);
    const navHigh = Math.max(...nav);
    const navScale = interval ? tickScale(nav) : accountLogScale(nav);
    const maxDrawdown = Math.min(0, ...rows.flatMap(row => curves.map(([name]) => row[name + 'Drawdown']))
      .filter(Number.isFinite));
    const drawdownStep = Math.max(1, Math.ceil(-maxDrawdown / 4));
    const drawdownScale = {
      lower: -4 * drawdownStep, upper: 0, ticks: [-4, -3, -2, -1, 0].map(i => i * drawdownStep),
    };
    const formats = [
      {title: '账户净值', unit: interval ? '期初净值 100 · 线性坐标' : '全样本起点 100 · 对数坐标',
        suffix: 'Nav', format: v => number.format(v), log: !interval,
        scale: navScale, tickFormat: navHigh - navLow > 6 ? wholeNumber.format : axisNumber.format, events,
        hideDateAxis: true, showStages: false, showLegend: true, expandable: false, annotateEpisode: true, paneClass: 'v2-chart-pane-primary'},
      {title: '收盘回撤', unit: interval ? '距各自在区间内的前高' : '距各自历史前高',
        suffix: 'Drawdown', format: v => percent(v), rate: true, scale: drawdownScale,
        hideDateAxis: false, showStages: true, showLegend: false, expandable: false, annotateEpisode: false, paneClass: 'v2-chart-pane-secondary'},
    ];
    const wrapper = element('div', 'v3-curves-stage');
    const unified = element('div', 'v2-chart-unified');
    const inspection = element('div', 'v3-curve-time');
    const inspectionMain = element('div', 'v3-curve-time-main');
    const day = element('strong', '');
    const actionLine = element('span', 'v3-curve-action');
    const input = element('input', 'v2-chart-scrubber');
    input.type = 'range';
    input.min = '0';
    input.max = String(rows.length - 1);
    input.disabled = rows.length < 2;
    input.setAttribute('aria-label', '选择交易日');
    let selected = rows.findIndex(row => row.date === selectedDate);
    if (selected < 0) selected = rows.length - 1;
    const focusKey = focus?.key || 'strategy';
    const focusLabel = focus?.label || label;
    const episodes = drawdownEpisodes(rows, focusKey + 'Nav');
    const majorEpisodes = [...episodes].filter(ep => ep.depth <= -5).sort((a, b) => a.depth - b.depth).slice(0, 6);
    const deepestEpisode = [...episodes].sort((a, b) => a.depth - b.depth)[0] || null;
    const episodeList = majorEpisodes.length ? majorEpisodes : (deepestEpisode ? [deepestEpisode] : []);
    const maxUnderwater = Math.max(1, ...episodeList.map(ep => ep.totalDays || 1));
    let showRecovery = false;
    let pinnedEpisode = null;
    const recoveryPanel = element('div', 'v2-recovery-panel');
    recoveryPanel.hidden = true;
    const recoveryHead = element('div', 'v2-recovery-head');
    const recoveryTitle = element('span', 'v2-recovery-title v2-term-wrap');
    recoveryTitle.append(document.createTextNode(focusLabel + ' 回撤与修复拆解（点击下方任意一行可锁定高亮）'), createHelpTip('回撤修复'));
    const unpinBtn = element('button', 'v2-chart-layout-btn', '已锁定当前周期 · 恢复跟随鼠标');
    unpinBtn.type = 'button';
    unpinBtn.hidden = true;
    unpinBtn.addEventListener('click', () => {
      pinnedEpisode = null;
      unpinBtn.hidden = true;
      updateRecovery(selected);
    });
    recoveryHead.append(recoveryTitle, unpinBtn);
    const recoveryFlow = element('div', 'v2-recovery-flow');
    const attributionBox = element('div', 'v2-attribution-box');
    const recoveryTableWrap = element('div', 'v3-table-wrap');
    recoveryPanel.append(recoveryHead, recoveryFlow, attributionBox, recoveryTableWrap);
    const rowElements = new Map();

    function activeEpisodeFor(index) {
      if (pinnedEpisode) return pinnedEpisode;
      const covering = episodes.find(ep => ep.peakIndex <= index && index <= ep.recoveryIndex && ep.depth <= -1);
      return covering || deepestEpisode;
    }

    function makeStep(stepLabel, valueText, tone = '') {
      const box = element('div', 'v2-recovery-step' + (tone ? ' ' + tone : ''));
      box.append(element('small', '', stepLabel), element('strong', '', valueText));
      return box;
    }

    function updateRecovery(index) {
      if (!showRecovery) {
        for (const panel of panels) panel.setHighlight(null);
        return;
      }
      const ep = activeEpisodeFor(index);
      for (const panel of panels) panel.setHighlight(ep);
      for (const [item, tr] of rowElements) tr.classList.toggle('is-selected', item === ep);
      recoveryFlow.replaceChildren();
      attributionBox.replaceChildren();
      if (!ep) {
        recoveryFlow.append(document.createTextNode('当前区间内未出现明显回撤周期。'));
        attributionBox.hidden = true;
        return;
      }
      const fallArrow = element('div', 'v2-recovery-arrow is-fall', `↓ 下跌 ${formatDuration(ep.fallDays)} · ${percent(ep.depth)}`);
      const recArrow = ep.recovered
        ? element('div', 'v2-recovery-arrow is-recover', `↑ 修复 ${formatDuration(ep.recoverDays)}`)
        : element('div', 'v2-recovery-arrow is-open', '⏳ 尚未创新高');
      const totalBox = element('div', 'v2-recovery-total');
      totalBox.append(document.createTextNode(ep.recovered ? '总水下 ' : '已水下 '), element('strong', '', formatDuration(ep.totalDays)));
      recoveryFlow.append(
        makeStep('① 见顶前高', ep.peakDate),
        fallArrow,
        makeStep('② 跌至谷底', ep.troughDate, 'is-trough'),
        recArrow,
        makeStep(ep.recovered ? '③ 创新高修复' : '③ 当前状态', ep.recovered ? ep.recoveryDate : '截至期末未修复', ep.recovered ? 'is-recover' : 'is-open'),
        totalBox,
      );
      const diag = explainDrawdownEpisode(rows, ep, trades, focusLabel, focusKey);
      if (diag) {
        attributionBox.hidden = false;
        const head = element('div', 'v2-attribution-head');
        const defBadge = focusKey === 'strategy' ? element('span', 'v2-attribution-badge is-defense v2-term-wrap') : null;
        if (defBadge) defBadge.append(document.createTextNode('下跌段仅底仓防守占比 ' + diag.flatShare + '%'), createHelpTip('仅底仓防守占比'));
        const asymBadge = element('span', 'v2-term-wrap');
        if (diag.requiredGain) asymBadge.append(element('span', 'v2-attribution-badge', '回本需涨 +' + diag.requiredGain + '%'), createHelpTip('修复不对称度'));
        head.append(
          element('span', 'v2-attribution-badge', '宏观背景 · ' + diag.macro.name),
          ...(defBadge ? [defBadge] : []),
          ...(diag.requiredGain ? [asymBadge] : []),
        );
        const list = element('ul', 'v2-attribution-list');
        for (const line of [diag.macro.desc, diag.executionNote, diag.compareNote].filter(Boolean)) {
          list.append(element('li', '', line));
        }
        attributionBox.append(head, list);
      } else {
        attributionBox.hidden = true;
      }
    }

    function renderRecoveryTable() {
      rowElements.clear();
      if (!episodeList.length) {
        recoveryTableWrap.hidden = true;
        return;
      }
      recoveryTableWrap.hidden = false;
      const table = document.createElement('table');
      table.setAttribute('aria-label', label + ' 主要回撤与修复周期');
      const thead = table.createTHead().insertRow();
      for (const h of ['前高 → 谷底 → 修复', '最大回撤', '下跌 / 修复比例条', '下跌用时', '修复用时', '总水下']) {
        const th = element('th', '', h);
        th.scope = 'col';
        thead.append(th);
      }
      const tbody = table.createTBody();
      for (const ep of episodeList) {
        const tr = tbody.insertRow();
        tr.className = 'v2-recovery-row';
        rowElements.set(ep, tr);
        tr.addEventListener('click', () => {
          pinnedEpisode = ep;
          unpinBtn.hidden = false;
          inspect(ep.troughIndex);
        });
        const th = element('th', '', `${ep.peakDate} → ${ep.troughDate} → ${ep.recovered ? ep.recoveryDate : '未修复'}`);
        th.scope = 'row';
        tr.append(th);
        tr.insertCell().textContent = percent(ep.depth);
        const barCell = tr.insertCell();
        const track = element('span', 'v2-recovery-bar-track');
        const fallPct = Math.max(4, (ep.fallDays / maxUnderwater) * 100);
        const fallSeg = element('span', 'v2-recovery-bar-fall');
        fallSeg.style.width = fallPct.toFixed(1) + '%';
        track.append(fallSeg);
        const recDays = ep.recovered ? ep.recoverDays : Math.max(0, ep.totalDays - ep.fallDays);
        if (recDays > 0) {
          const recPct = Math.max(4, (recDays / maxUnderwater) * 100);
          const recSeg = element('span', ep.recovered ? 'v2-recovery-bar-recover' : 'v2-recovery-bar-open');
          recSeg.style.width = Math.min(100 - fallPct, recPct).toFixed(1) + '%';
          track.append(recSeg);
        }
        barCell.append(track);
        tr.insertCell().textContent = formatDuration(ep.fallDays);
        tr.insertCell().textContent = ep.recovered ? formatDuration(ep.recoverDays) : '未修复';
        tr.insertCell().textContent = formatDuration(ep.totalDays);
      }
      recoveryTableWrap.replaceChildren(table);
    }
    renderRecoveryTable();

    function inspect(index) {
      const row = rows[index];
      if (!row) return;
      selected = index;
      day.textContent = row.date + (row.isBaseline ? ' 期初基准 · ' : ' 收盘 · ') + parseFinancingStage(row.financingStage).label;
      input.value = String(index);
      input.setAttribute('aria-valuetext', day.textContent);
      const trade = byDate.get(row.date);
      actionLine.textContent = trade ? '当日开盘 ' + actions[trade.v2_action] + ' · 周检 ' + trade.signal_date : '';
      for (const panel of panels) panel.select(index);
      updateRecovery(index);
      updateExcessCursor(index);
      if (typeof updateSwitchStrip === 'function') updateSwitchStrip(index);
      onSelectDate(row.date);
    }
    const callbacks = {onSelect: inspect, onBrushStart: inspect, onBrushMove: inspect, onBrushEnd: inspect};
    const panels = formats.map(({suffix, format, ...spec}) => {
      const ordered = [...curves].sort(([a], [b]) => (a === focusKey ? 1 : b === focusKey ? -1 : 0));
      const lines = ordered.map(([name, tone]) => [name + suffix, tone]);
      return makePanel(rows, {...spec, primaryKey: focusKey + suffix, lines, markerKeys: lines, keys: legendKeys,
        liveBadge: row => curves.map(([name, , title]) => {
          const value = row[name + suffix];
          return title + ' ' + (Number.isFinite(value) ? format(value) : '—');
        }).join(' · '),
      }, callbacks);
    });
    let showExcess = false;
    let excessKeyA = focusKey;
    let excessKeyB = focusKey === 'base' ? 'strategy' : 'base';
    const curveMap = new Map(curves.map(([name, , title]) => [name, title]));
    if (!curveMap.has(excessKeyB)) excessKeyB = curves.find(([n]) => n !== excessKeyA)?.[0] || excessKeyA;

    const excessPanel = element('div', 'v2-excess-panel');
    excessPanel.hidden = true;
    const excessHead = element('div', 'v2-excess-head');
    const excessTitle = element('span', 'v2-recovery-title v2-term-wrap');
    excessTitle.append(document.createTextNode('多策略超额收益差与水下对比'), createHelpTip('超额收益差'));
    const excessPickers = element('div', 'v2-excess-pickers');
    const makeStrategySelect = (val, ariaLabel, onChange) => {
      const sel = document.createElement('select');
      sel.setAttribute('aria-label', ariaLabel);
      for (const [name, , title] of curves) sel.add(new Option(title, name));
      sel.value = val;
      sel.addEventListener('change', () => onChange(sel.value));
      return sel;
    };
    const selA = makeStrategySelect(excessKeyA, '策略 A', v => { excessKeyA = v; paintExcess(); });
    const selB = makeStrategySelect(excessKeyB, '对比基准策略 B', v => { excessKeyB = v; paintExcess(); });
    excessPickers.append(document.createTextNode('策略 A '), selA, document.createTextNode(' vs 基准 B '), selB);
    excessHead.append(excessTitle, excessPickers);
    const excessKpis = element('div', 'v2-excess-kpis');
    const excessChartWrap = element('div', 'v2-excess-chart-wrap');
    const excessLive = element('div', 'v2-chart-panel-head');
    const excessLiveTitle = element('span', 'v2-hud-label', '相对超额曲线 (A ÷ B − 1)');
    const excessLiveVal = element('span', 'v2-chart-live-pill', '—');
    excessLive.append(excessLiveTitle, excessLiveVal);
    const excessSvg = mark('svg', {class: 'v2-excess-svg', role: 'img', 'aria-label': '超额收益差曲线'});
    excessChartWrap.append(excessLive, excessSvg);
    excessPanel.append(excessHead, excessKpis, excessChartWrap);

    let excessComp = null;
    let excessX = null;
    let excessY = null;
    let excessCursor = null;
    let excessDot = null;

    function updateExcessCursor(index) {
      if (!showExcess || !excessComp) return;
      const val = excessComp.relSeries[index];
      const nameA = curveMap.get(excessKeyA) || excessKeyA;
      const nameB = curveMap.get(excessKeyB) || excessKeyB;
      excessLiveVal.textContent = rows[index]?.date + ' · ' + nameA + ' vs ' + nameB + '：' + (Number.isFinite(val) ? percent(val, true) : '—');
      if (excessCursor && excessX) {
        const px = excessX(index);
        excessCursor.setAttribute('x1', px);
        excessCursor.setAttribute('x2', px);
        excessCursor.setAttribute('visibility', 'visible');
        if (excessDot && excessY && Number.isFinite(val)) {
          excessDot.setAttribute('cx', px);
          excessDot.setAttribute('cy', excessY(val));
          excessDot.setAttribute('visibility', 'visible');
        } else if (excessDot) {
          excessDot.setAttribute('visibility', 'hidden');
        }
      }
    }

    function paintExcess() {
      if (!showExcess) return;
      excessComp = compareStrategyPair(rows, excessKeyA + 'Nav', excessKeyB + 'Nav');
      const nameA = curveMap.get(excessKeyA) || excessKeyA;
      const nameB = curveMap.get(excessKeyB) || excessKeyB;
      excessKpis.replaceChildren();
      excessSvg.replaceChildren();
      if (!excessComp) {
        excessKpis.append(element('p', 'v2-chart-source', '当前区间内所选两策略缺乏共同有效净值，无法计算超额。'));
        return;
      }
      const addKpi = (lbl, main, sub, tone = '') => {
        const c = element('div', 'v2-excess-kpi');
        const st = element('strong', tone, main);
        c.append(element('small', '', lbl), st, element('span', '', sub));
        excessKpis.append(c);
      };
      addKpi(
        '期末相对超额 (' + nameA + ' / ' + nameB + ')',
        percent(excessComp.endRelPct, true),
        '累计收益差 ' + (excessComp.endExcessPp >= 0 ? '+' : '') + number.format(excessComp.endExcessPp) + ' pp',
        excessComp.endRelPct >= 0 ? 'is-up' : 'is-down',
      );
      addKpi(
        '水下时间占比对比',
        percent(excessComp.uwA.pct) + ' vs ' + percent(excessComp.uwB.pct),
        nameA + ' 相对 ' + nameB + (excessComp.uwA.pct <= excessComp.uwB.pct ? ' 更少熬水下' : ' 水下占比更高'),
      );
      addKpi(
        '最长单次水下天数',
        excessComp.uwA.maxDays + ' 天 vs ' + excessComp.uwB.maxDays + ' 天',
        nameA + ' vs ' + nameB + '（越短越省心）',
      );
      addKpi(
        '月度跑赢胜率',
        percent(excessComp.winRatePct) + ' (' + excessComp.winMonths + '/' + excessComp.totalMonths + '月)',
        '单月最好 ' + percent(excessComp.bestMonthDiff, true) + ' · 最差 ' + percent(excessComp.worstMonthDiff, true),
      );

      const w = excessSvg.clientWidth || 640;
      const h = excessSvg.clientHeight || 158;
      if (w < 80) return;
      const padL = 54, padR = 14, padT = 14, padB = 22;
      const vals = excessComp.relSeries.filter(Number.isFinite);
      if (!vals.length) return;
      const lo = Math.min(0, ...vals);
      const hi = Math.max(0, ...vals);
      const span = Math.max(1, hi - lo);
      const yMin = lo - span * 0.1;
      const yMax = hi + span * 0.1;
      excessX = idx => rows.length === 1 ? (padL + w - padR) / 2 : padL + idx * (w - padL - padR) / (rows.length - 1);
      excessY = v => (h - padB) - ((v - yMin) / (yMax - yMin)) * (h - padB - padT);
      const y0 = excessY(0);
      excessSvg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
      for (const tick of [yMin, 0, yMax]) {
        const ty = excessY(tick);
        excessSvg.append(
          mark('line', {class: tick === 0 ? 'v2-excess-zero' : 'v2-chart-gridline', x1: padL, x2: w - padR, y1: ty, y2: ty}),
          mark('text', {x: padL - 7, y: ty, 'text-anchor': 'end', 'dominant-baseline': 'central'}, (tick > 0 ? '+' : '') + axisNumber.format(tick) + '%'),
        );
      }
      let lineD = '', posD = '', negD = '';
      let prevValid = false;
      for (let i = 0; i < excessComp.relSeries.length; i++) {
        const v = excessComp.relSeries[i];
        if (!Number.isFinite(v)) { prevValid = false; continue; }
        const px = excessX(i).toFixed(1), py = excessY(v).toFixed(1);
        lineD += (prevValid ? 'L' : 'M') + px + ',' + py;
        prevValid = true;
      }
      const firstValidIdx = excessComp.relSeries.findIndex(Number.isFinite);
      const lastValidIdx = excessComp.relSeries.findLastIndex(Number.isFinite);
      if (firstValidIdx >= 0 && lastValidIdx > firstValidIdx) {
        const posPts = [], negPts = [];
        for (let i = firstValidIdx; i <= lastValidIdx; i++) {
          const v = excessComp.relSeries[i];
          if (!Number.isFinite(v)) continue;
          const px = excessX(i).toFixed(1);
          posPts.push(px + ',' + excessY(Math.max(0, v)).toFixed(1));
          negPts.push(px + ',' + excessY(Math.min(0, v)).toFixed(1));
        }
        const xStart = excessX(firstValidIdx).toFixed(1);
        const xEnd = excessX(lastValidIdx).toFixed(1);
        const yZero = y0.toFixed(1);
        posD = 'M' + xStart + ',' + yZero + 'L' + posPts.join('L') + 'L' + xEnd + ',' + yZero + 'Z';
        negD = 'M' + xStart + ',' + yZero + 'L' + negPts.join('L') + 'L' + xEnd + ',' + yZero + 'Z';
      }
      if (posD) excessSvg.append(mark('path', {class: 'v2-excess-pos-area', d: posD}));
      if (negD) excessSvg.append(mark('path', {class: 'v2-excess-neg-area', d: negD}));
      if (lineD) excessSvg.append(mark('path', {class: 'v2-excess-line', d: lineD}));
      excessCursor = mark('line', {class: 'v2-chart-cursor', y1: padT, y2: h - padB, visibility: 'hidden'});
      excessDot = mark('circle', {class: 'v2-chart-point v2-chart-series', r: 4, visibility: 'hidden'});
      excessSvg.append(excessCursor, excessDot);
      updateExcessCursor(selected);
    }

    excessSvg.addEventListener('pointermove', event => {
      if (!excessX) return;
      const bounds = excessSvg.getBoundingClientRect();
      const pos = (event.clientX - bounds.left) * (excessSvg.clientWidth || 640) / bounds.width;
      const dist = excessX(rows.length - 1) - excessX(0);
      if (dist <= 0) return;
      const idx = Math.max(0, Math.min(rows.length - 1, Math.round((pos - excessX(0)) * (rows.length - 1) / dist)));
      inspect(idx);
    });

    let showSwitches = false;
    const tradeIndices = [];
    for (let i = 0; i < rows.length; i++) {
      if (byDate.has(rows[i].date)) tradeIndices.push(i);
    }
    const openCount = tradeIndices.filter(i => byDate.get(rows[i].date)?.v2_action === 'open').length;
    const closeCount = tradeIndices.filter(i => byDate.get(rows[i].date)?.v2_action === 'close').length;

    const switchStrip = element('div', 'v3-switch-strip');
    switchStrip.hidden = true;
    const switchSummary = element('span', 'v3-switch-summary');
    const switchNav = element('div', 'v3-switch-nav');
    const prevSwitchBtn = element('button', 'v2-chart-layout-btn', '‹ 上一笔');
    prevSwitchBtn.type = 'button';
    const nextSwitchBtn = element('button', 'v2-chart-layout-btn', '下一笔 ›');
    nextSwitchBtn.type = 'button';
    let prevSwitchIdx = -1;
    let nextSwitchIdx = -1;
    prevSwitchBtn.addEventListener('click', () => { if (prevSwitchIdx >= 0) inspect(prevSwitchIdx); });
    nextSwitchBtn.addEventListener('click', () => { if (nextSwitchIdx >= 0) inspect(nextSwitchIdx); });
    switchNav.append(prevSwitchBtn, nextSwitchBtn);
    switchStrip.append(switchSummary, switchNav);

    function updateSwitchStrip(index) {
      if (!showSwitches) return;
      prevSwitchIdx = -1;
      nextSwitchIdx = -1;
      for (const ti of tradeIndices) {
        if (ti < index) prevSwitchIdx = ti;
        else if (ti > index && nextSwitchIdx < 0) nextSwitchIdx = ti;
      }
      prevSwitchBtn.disabled = prevSwitchIdx < 0;
      nextSwitchBtn.disabled = nextSwitchIdx < 0;
      const curRow = rows[index];
      const stageName = parseFinancingStage(curRow?.financingStage).label;
      const curTrade = curRow ? byDate.get(curRow.date) : null;
      const tradeNote = curTrade ? ` · 当日开盘「${actions[curTrade.v2_action] || curTrade.v2_action}」` : '';
      switchSummary.innerHTML = `<i class="v3-switch-swatch"></i>蓝色底纹＝有融资区间（本区间开仓 <b>${openCount}</b> 次 · 结清 <b>${closeCount}</b> 次）｜ 当前 <b>${curRow?.date || '—'}</b>：<b>${stageName}</b>${tradeNote}`;
    }

    const switchBtn = element('button', 'v2-chart-layout-btn', '融资开关区间');
    switchBtn.type = 'button';
    switchBtn.dataset.action = 'switches-toggle';
    switchBtn.setAttribute('aria-pressed', 'false');
    switchBtn.title = '在走势图上叠加蓝色开仓区间底纹，并按笔跳转每次开仓与结清时点';
    switchBtn.addEventListener('click', () => {
      showSwitches = !showSwitches;
      switchBtn.setAttribute('aria-pressed', String(showSwitches));
      switchStrip.hidden = !showSwitches;
      for (const panel of panels) panel.setFinancingBackdrop(showSwitches, selected);
      if (showSwitches) updateSwitchStrip(selected);
    });

    const recoveryBtn = element('button', 'v2-chart-layout-btn', '回撤修复');
    recoveryBtn.type = 'button';
    recoveryBtn.dataset.action = 'recovery-toggle';
    recoveryBtn.setAttribute('aria-pressed', 'false');
    recoveryBtn.title = '叠加显示下跌段、修复段与主要回撤修复周期表';
    recoveryBtn.addEventListener('click', () => {
      showRecovery = !showRecovery;
      recoveryBtn.setAttribute('aria-pressed', String(showRecovery));
      recoveryPanel.hidden = !showRecovery;
      updateRecovery(selected);
    });
    const excessBtn = element('button', 'v2-chart-layout-btn', '超额对比');
    excessBtn.type = 'button';
    excessBtn.dataset.action = 'excess-toggle';
    excessBtn.setAttribute('aria-pressed', 'false');
    excessBtn.title = '同屏对比任意两策略的超额收益差曲线、水下天数与月度胜率';
    excessBtn.addEventListener('click', () => {
      showExcess = !showExcess;
      excessBtn.setAttribute('aria-pressed', String(showExcess));
      excessPanel.hidden = !showExcess;
      if (showExcess) paintExcess();
    });
    const curveActions = element('div', 'v3-curve-actions');
    curveActions.append(switchBtn, recoveryBtn, excessBtn, makeExpandButton(wrapper, label + ' 账户净值与收盘回撤全景', '⤢ 放大全景'));
    inspectionMain.append(day, input, actionLine);
    inspection.append(inspectionMain, curveActions);
    unified.append(...panels.map(panel => panel.panel));
    const stages = element('div', 'v3-financing-key');
    stages.append(element('span', '', '图底横条 · 收盘融资档位'), legend(financingKeys(label, rows)));
    const tradeKeys = [['trade-open', '开仓'], ['trade-close', '结清']];
    if (label !== 'V3.2') tradeKeys.push(['trade-adjust', '调档']);
    const tradeKey = legend(tradeKeys);
    tradeKey.classList.add('v3-trade-key');
    stages.append(element('span', '', '净值图圆点 · 模拟开盘执行'), tradeKey);
    wrapper.append(inspection, switchStrip, unified, stages, recoveryPanel, excessPanel);
    container.replaceChildren(wrapper);
    input.addEventListener('input', () => inspect(input.valueAsNumber));
    inspect(selected);
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        if (entry.target === excessSvg) { if (showExcess) paintExcess(); continue; }
        panels.find(panel => panel.chart === entry.target)?.paint(selected);
      }
    });
    for (const panel of panels) {
      panel.paint(selected);
      observer.observe(panel.chart);
    }
    observer.observe(excessSvg);
    mounted.set(container, {disconnect: () => observer.disconnect()});
    return () => observer.disconnect();
  };

  window.drawV2Charts = (container, rawRows, options) => {
    mounted.get(container)?.disconnect();
    container.replaceChildren();
    if (!rawRows.length) {
      container.append(element('p', 'v2-chart-empty', '暂无历史收盘数据'));
      return () => false;
    }

    const {weekly, layers, onSelect, date: selectedDate, replay, strategyLabel = 'V3.1 旧版'} = options;
    const {rows, events} = historyView(rawRows, options);
    const hasReplay = rows.some(row => Number.isFinite(row.baseNav));
    const grid = element('div', 'v2-chart-grid is-stacked');
    const inspector = element('div', 'v2-chart-inspector');
    const closeLabel = weekly ? '周收盘价' : '日收盘价';

    const hudTop = element('div', 'v2-hud-top');
    const hudIdentity = element('div', 'v2-hud-identity');
    const hudDate = element('strong', 'v2-hud-date');
    const hudSignalChip = element('span', 'chip plain');
    const hudExposureChip = element('span', 'v2-chart-exposure-label');
    const hudEventChip = element('a', 'v2-hud-event-pill');
    hudEventChip.target = '_blank';
    hudEventChip.rel = 'noopener noreferrer';
    hudEventChip.hidden = true;
    hudIdentity.append(hudDate, hudSignalChip, hudExposureChip, hudEventChip);

    const control = element('div', 'v2-chart-control');
    const previous = element('button', 'v2-chart-step', '‹');
    previous.type = 'button';
    previous.setAttribute('aria-label', weekly ? '上一周' : '上一个交易日');
    const scrubber = element('input', 'v2-chart-scrubber');
    scrubber.setAttribute('aria-label', weekly ? '查看交易周' : '查看交易日');
    scrubber.type = 'range';
    scrubber.min = '0';
    scrubber.max = String(rows.length - 1);
    scrubber.disabled = rows.length === 1;
    const next = element('button', 'v2-chart-step', '›');
    next.type = 'button';
    next.setAttribute('aria-label', weekly ? '下一周' : '下一个交易日');
    control.append(previous, scrubber, next);
    hudTop.append(hudIdentity, control);

    const hudGrid = element('div', 'v2-hud-grid');
    const brushBar = element('div', 'v2-hud-brush-bar');
    brushBar.hidden = true;
    inspector.append(hudTop, hudGrid, brushBar);

    let current = -1;
    let brushAnchor = null;
    let brushRange = null;

    function clearBrush() {
      brushAnchor = null;
      brushRange = null;
      brushBar.hidden = true;
      for (const plot of panels) plot.setBrush(null, null);
    }

    function renderBrushSummary(lo, hi) {
      const summary = summarizeBrush(rows, lo, hi, replay?.series);
      if (!summary) {
        brushBar.hidden = true;
        return;
      }
      brushBar.hidden = false;
      const metrics = element('div', 'v2-brush-metrics');
      const addItem = (labelText, valueText, tone = '') => {
        const item = element('span', 'v2-brush-item');
        const val = element('strong', '', valueText);
        if (tone) val.dataset.tone = tone;
        item.append(document.createTextNode(labelText + ' '), val);
        metrics.append(item);
      };
      addItem('框选区间', `${summary.startDate} → ${summary.endDate} (${summary.periods}${weekly ? '周' : '日'})`);
      if (summary.account) {
        const {strategyReturn, benchmarkReturn, excess, strategyDrawdown, benchmarkDrawdown} = summary.account;
        addItem(strategyLabel + ' 收益', percent(strategyReturn, true));
        addItem('一直持有', percent(benchmarkReturn, true));
        if (Number.isFinite(excess)) addItem('收益差', `${excess > 0 ? '+' : ''}${number.format(excess)} pp`);
        addItem('最大回撤（' + strategyLabel + ' / 持有）', `${percent(strategyDrawdown)} / ${percent(benchmarkDrawdown)}`);
      } else {
        addItem('价格涨跌幅', percent(summary.priceReturn, true));
        addItem('价格最大回撤', percent(summary.maxDrawdown));
      }
      addItem('信号变化', `${summary.switches} 次`);
      if (summary.ttmChange) {
        const d = summary.ttmChange.delta;
        addItem('TTM 估值', `${number.format(summary.ttmChange.start)}x → ${number.format(summary.ttmChange.end)}x (${d > 0 ? '+' : ''}${number.format(d)}x)`);
      }
      if (summary.forwardChange) {
        const d = summary.forwardChange.delta;
        addItem('前瞻估值', `${number.format(summary.forwardChange.start)}x → ${number.format(summary.forwardChange.end)}x (${d > 0 ? '+' : ''}${number.format(d)}x)`);
      }
      const clearBtn = element('button', 'v2-brush-clear', '清除框选 (Esc)');
      clearBtn.type = 'button';
      clearBtn.addEventListener('click', clearBrush);
      brushBar.replaceChildren(metrics, clearBtn);
    }

    function inspect(index) {
      const row = rows[index];
      if (!row || current === index) return;
      current = index;
      previous.disabled = index === 0;
      next.disabled = index === rows.length - 1;
      scrubber.value = String(index);
      scrubber.setAttribute('aria-valuetext', row.date + ' · ' + label(row.state) + ' · 波动率 ' + percent(row.volatility));

      hudDate.textContent = (weekly ? '周收盘 ' : '日收盘 ') + row.date;
      const stateTransition = (row.previousState && row.previousState !== row.state ? label(row.previousState) + ' → ' : '') + label(row.state);
      hudSignalChip.textContent = '信号：' + stateTransition;
      hudSignalChip.dataset.tone = signalStates[row.state]?.[1] || '';

      const stage = parseFinancingStage(row.financingStage);
      hudExposureChip.hidden = stage.kind === 'empty';
      hudExposureChip.textContent = strategyLabel + ' 收盘 · ' + stage.label;
      hudExposureChip.dataset.tone = stage.tone || '';

      if (row.events?.length) {
        const ev = row.events[0];
        hudEventChip.hidden = false;
        hudEventChip.textContent = '事件：' + ev.label + ' ↗';
        hudEventChip.href = ev.url || '#';
      } else {
        hudEventChip.hidden = true;
      }

      hudGrid.replaceChildren(...renderHudCells(row, weekly, hasReplay, strategyLabel));
      for (const plot of panels) plot.select(index);
    }

    function choose(index) {
      if (!rows[index]) return;
      if (current !== index) onSelect?.(rows[index].date);
      inspect(index);
    }

    const callbacks = {
      onSelect: choose,
      onBrushStart: (idx) => {
        brushAnchor = idx;
        choose(idx);
      },
      onBrushMove: (idx) => {
        if (brushAnchor === null) return;
        const lo = Math.min(brushAnchor, idx);
        const hi = Math.max(brushAnchor, idx);
        if (hi > lo) {
          brushRange = [lo, hi];
          for (const plot of panels) plot.setBrush(lo, hi);
          renderBrushSummary(lo, hi);
        }
        choose(idx);
      },
      onBrushEnd: (idx) => {
        if (brushAnchor === null) return;
        if (idx === null || idx === brushAnchor) {
          clearBrush();
        } else {
          const lo = Math.min(brushAnchor, idx);
          const hi = Math.max(brushAnchor, idx);
          brushRange = [lo, hi];
          for (const plot of panels) plot.setBrush(lo, hi);
          renderBrushSummary(lo, hi);
        }
        brushAnchor = null;
      },
    };

    const configurations = [
      {
        title: '价格走势与 200 日均线缓冲带', unit: container.dataset.priceUnit || '价格', price: true, showSwitches: layers.switches, events,
        keys: [['series', closeLabel], ['average', '200 日均线'], ['band', '±2% 缓冲区']],
        lines: [['upper', 'band-edge'], ['lower', 'band-edge'], ['ma200', 'average'], ['price', 'series']],
        markerKeys: [['price', 'series'], ['ma200', 'average']],
        liveBadge: row => `${number.format(row.price)} (${percent(row.deviation, true)})`,
      },
      {
        title: '20 日年化波动率', unit: '年化 %', rate: true,
        keys: [['series', '波动率'], ['limit', '门槛 ' + axisNumber.format(rows[0].threshold) + '%']],
        lines: [['threshold', 'limit'], ['volatility', 'series']],
        markerKeys: [['volatility', 'series'], ['threshold', 'limit']],
        liveBadge: row => `${percent(row.volatility)} / ${axisNumber.format(row.threshold)}%`,
      },
    ];
    const estimates = layers.valuation ? valuationCharts(rows) : [];
    if (hasReplay) {
      const lines = [['baseNav', 'benchmark'], ['strategyNav', 'series']];
      configurations.unshift({
        title: strategyLabel + ' 收盘净值与一直持有', unit: '起始净值 100', wide: true,
        keys: [['series', strategyLabel + ' 费后'], ['benchmark', '一直持有']],
        lines, markerKeys: lines,
        liveBadge: row => `${strategyLabel} ${row.strategyNav == null ? '—' : number.format(row.strategyNav)} · 持有 ${row.baseNav == null ? '—' : number.format(row.baseNav)}`,
      });
    }
    configurations.push(...estimates);
    const panels = configurations.map(config => makePanel(rows, config, callbacks));
    grid.append(...panels.map(panel => panel.panel));

    container.append(inspector);

    const metaBar = element('div', 'v2-chart-meta-bar');
    if (layers.switches) {
      const signals = legend([['signal-on', '可新开'], ['signal-hold', '仅持有'], ['signal-off', '关闭']]);
      const labels = element('div', 'v2-chart-state-keys');
      const groups = [['图底色 · 收盘信号', signals]];
      if (hasReplay) groups.push(['底横条 · ' + strategyLabel + ' 融资档位', legend(financingKeys(strategyLabel, rows))]);
      for (const [title, key] of groups) {
        const group = element('div', 'v2-chart-state-key');
        group.append(element('b', '', title), key);
        labels.append(group);
      }
      metaBar.append(labels);
    }
    if (layers.events && events.length) {
      const list = element('div', 'v2-chart-events');
      list.append(element('span', 'v2-chart-events-title', '事件定位：'));
      for (const event of events) {
        const item = element('div', 'v2-chart-event');
        const button = element('button', 'v2-chart-event-button', event.date.slice(0, 7) + ' ' + event.label);
        button.type = 'button';
        button.title = '定位到 ' + rows[event.index].date + ' 收盘';
        button.addEventListener('click', () => { clearBrush(); choose(event.index); });
        item.append(button);
        list.append(item);
      }
      metaBar.append(list);
    }
    const layoutGroup = element('div', 'v2-chart-layout-group');
    const stackBtn = element('button', 'v2-chart-layout-btn', '纵览堆叠');
    stackBtn.type = 'button';
    stackBtn.setAttribute('aria-pressed', 'true');
    const splitBtn = element('button', 'v2-chart-layout-btn', '双列并排');
    splitBtn.type = 'button';
    splitBtn.setAttribute('aria-pressed', 'false');
    stackBtn.addEventListener('click', () => {
      grid.classList.add('is-stacked');
      stackBtn.setAttribute('aria-pressed', 'true');
      splitBtn.setAttribute('aria-pressed', 'false');
    });
    splitBtn.addEventListener('click', () => {
      grid.classList.remove('is-stacked');
      stackBtn.setAttribute('aria-pressed', 'false');
      splitBtn.setAttribute('aria-pressed', 'true');
    });
    layoutGroup.append(stackBtn, splitBtn);
    metaBar.append(layoutGroup, element('span', 'v2-chart-drag-hint', '提示：按住鼠标拖拽可框选统计，点右上角可放大单图'));
    container.append(metaBar);

    container.append(grid);

    const footBox = element('div', 'v2-chart-footnotes');
    if (layers.valuation) {
      const first = options.valuation?.history?.[0];
      const last = options.valuation?.history?.at(-1);
      const ttmPeriod = first && last ? `TTM 样本 ${first.date} 至 ${last.date}` : '等待 TTM 历史';
      const {forward} = options;
      footBox.append(
        sourceNote(
          `估值与分位口径：向前回溯最多 9 日匹配最近样本；5 年分位取此前 5 年每周最后工作日样本（排除当周，不足 200 周留空）。${ttmPeriod}。`,
          [options.valuationSource, forward?.source, forward?.estimate_source]
        )
      );
    }
    if (hasReplay) footBox.append(element('p', 'v2-chart-source',
      `曲线沿用 ${replay.series[0][0]} 起算的 ${strategyLabel} 账户。框选收益与回撤按区间内每日收盘净值计算。`));
    if (footBox.childNodes.length) container.append(footBox);

    previous.addEventListener('click', () => { clearBrush(); choose(current - 1); });
    scrubber.addEventListener('input', () => { clearBrush(); choose(scrubber.valueAsNumber); });
    next.addEventListener('click', () => { clearBrush(); choose(current + 1); });

    const onKeyDown = (event) => {
      if (event.key === 'Escape' && brushRange) clearBrush();
    };
    window.addEventListener('keydown', onKeyDown);

    const firstDate = rows[0].date;
    const lastDate = rows.at(-1).date;
    const anchor = selectedDate >= firstDate && selectedDate <= lastDate ? rows.findIndex(row => row.date >= selectedDate) : rows.length - 1;
    inspect(anchor);
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        panels.find(panel => panel.chart === entry.target)?.paint(current, brushRange);
      }
    });
    for (const panel of panels) {
      panel.paint(current, brushRange);
      observer.observe(panel.chart);
    }
    mounted.set(container, {
      disconnect() {
        observer.disconnect();
        window.removeEventListener('keydown', onKeyDown);
      },
    });

    return date => {
      const index = rows.findIndex(row => row.date === date);
      if (index < 0) return false;
      clearBrush();
      choose(index);
      return true;
    };
  };
})();
