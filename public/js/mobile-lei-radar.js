"use strict";

(() => {
  const finite = Number.isFinite;
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c =>
    ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})[c]);
  const fmt = (n, digits = 2) => finite(n) ? (digits === 2 ? round2(n) : n).toFixed(digits) : "—";
  const pct = n => finite(n) ? fmt(n) + "%" : "—";
  const signed = n => finite(n) ? (n > 0 ? "+" : "") + pct(n) : "—";
  const capPct = n => finite(n) ? Number((100 * n).toFixed(2)) + "%" : "待确认";
  const clamp = (n, lo = 0, hi = 100) => finite(n) ? Math.max(lo, Math.min(hi, n)) : lo;
  const tone = state => ({"可开": "ok", "仅持有": "warn", "关闭": "danger"})[state] || "muted";
  const chip = (text, color) => `<span class="lei-m-chip lei-m-${color}">${esc(text)}</span>`;
  const meter = (value, color) => `<div class="lei-m-meter" aria-hidden="true"><i class="lei-m-${color}" style="width:${clamp(value)}%"></i></div>`;
  const missing = text => `<p class="lei-m-note">${esc(text)}</p>`;
  const valid = c => finite(c?.z) && ["tight", "wide"].includes(c.state);
  const ready = r => Array.isArray(r?.history) && r.history.length >= 230 &&
    r.history.every(x => finite(x) && x > 0) && finite(r.today?.peak) && r.today.price > 0 &&
    Array.isArray(r.future) && r.future.length === 10 && r.future.every(f => f?.day && f.lower > 0 && f.upper > 0);

  // Keep the public stress simulator identical to the original mobile implementation.
  function sum(values) {
    let total = 0;
    let error = 0;
    for (const x of values) {
      const next = total + x;
      error += Math.abs(total) >= Math.abs(x) ? (total - next) + x : (x - next) + total;
      total = next;
    }
    return total + error;
  }

  function round2(x) {
    if (Math.abs(x * 8) % 2 === 1) return Math.round(x * 50) / 50;
    return Number(x.toFixed(2));
  }

  function fmtVolDisplay(vol, threshold = 30) {
    if (!finite(vol)) return "—";
    return window.wealthEvCore?.formatVol(vol, threshold, 2) ??
      (vol < threshold && round2(vol) >= threshold ? String(vol) + "%" : pct(vol));
  }

  function variance(trail) {
    const changes = trail.slice(1).map((price, i) => Math.log(price / trail[i]));
    const mean = sum(changes) / 20;
    return sum(changes.map((x) => (x - mean) ** 2)) / 19;
  }

  const NORMAL_DAILY_VAR = (0.20 * 0.20) / 252;

  function simulateMode(radar, k, shock, volMode = "normal") {
    const prices = radar.history;
    const p = prices[prices.length - 1];
    const price = p * (1 + shock / 100);
    const path = Array.from({ length: k }, (_, j) => (j === k - 1 ? price : p + ((price - p) * (j + 1)) / k));
    const ma = (n) => sum(prices.slice(-n + k).concat(path)) / n;
    const ma200 = ma(200);
    const ma20 = ma(20);
    const lower = 0.98 * ma200;
    const upper = 1.02 * ma200;
    const observed = prices.slice(-21);
    const raw = variance(observed.slice(k).concat(path));
    const extraVar = volMode === "quiet" ? 0 : volMode === "normal" ? NORMAL_DAILY_VAR : variance(observed);
    const vol = Math.sqrt(252 * (raw + ((k - 1) * extraVar) / 19)) * 100;
    const repair = price <= 0.9 * Math.max(radar.today.peak, price) && price >= ma20 && price > prices[prices.length - 20 + k - 1];
    const calm = vol < (radar.vol_threshold ?? 30);
    const start = calm && (price >= upper || repair);
    const keep = calm && (price >= lower || repair);
    const dev = round2((round2(price) / round2(ma200) - 1) * 100);
    return {
      price,
      ma200,
      ma20,
      lower,
      upper,
      vol,
      quiet_vol: Math.sqrt(252 * raw) * 100,
      repair,
      start,
      keep,
      state: start ? "可开" : keep ? "仅持有" : "关闭",
      dev_rounded: dev,
      defense: dev <= -2,
    };
  }

  function simulate(radar, k, shock) {
    return simulateMode(radar, k, shock, "stress");
  }

  // Residual daily volatility allowed on top of the straight-line path.
  function dailyVolBudget(k, quietVol, threshold) {
    if (quietVol >= threshold) return "余量耗尽";
    if (k === 1) return "单日已定";
    const daily = Math.sqrt((threshold ** 2 - quietVol ** 2) * 19 / (252 * (k - 1)));
    return daily < .01 ? "不足 0.01%" : "约 ±" + pct(daily);
  }

  const modes = {quiet: "温和顺走", normal: "正常震荡", stress: "暴震压测"};
  const periods = [20, 60, 120];
  const distance = (price, ref) => ref > 0 ? (price / ref - 1) * 100 : null;
  const gapText = (price, ref) => {
    const value = distance(price, ref);
    if (!finite(value)) return "—";
    if (Math.abs(value) < 1e-9) return "0.00%";
    if (round2(value) === 0) return (value > 0 ? "+" : "") + fmt(value, 4) + "%";
    return signed(value);
  };
  const defenseLabel = s => s.defense ? "触发防守价条件" : "未触发防守价条件";
  // Translate display text only. The chart and the snapshot keep their original codes.
  const directions = {"绿": ["多头顺风", "顺风 ↑", "ok"], "灰": ["方向分歧", "分歧 ↔", "muted"],
    "黑": ["空头逆风", "逆风 ↓", "black"]};
  const direction = color => directions[color] || ["方向待确认", "待定", "muted"];
  const directionChip = (color, compact = false) => {
    const [name, short, shade] = direction(color);
    return chip(compact ? short : name, shade);
  };
  const zoneName = t => ({"水面之上": "站上 20 日线", "浅水回踩区": "回踩 20–60 线",
    "中浅水区": "回踩 60–120 线", "深水区": "跌破 120 日线"})[t?.water_zone?.label] || "均线位置待确认";
  const massName = p => p?.mode === "下山" ? "托底占优" : p?.mode === "爬山" ? "套牢偏重" : "筹码待确认";
  const turnName = (name, compact = false) => name === "破底翻" ? (compact ? "破底收回" : "跌破收回（破底翻）") :
    name === "假突破" ? (compact ? "冲高回落" : "冲高回落（假突破）") : "2B";
  const compressionName = w => !valid(w) ? "均线聚散待确认" : w.state === "tight" ? "均线压紧（蓄势）" : "均线拉开";
  const pair = (label, value) => `<div class="lei-m-pair"><span>${label}</span><b>${value}</b></div>`;
  const shortDay = day => esc(day?.slice(5));
  const selection = (value, active) => `aria-pressed="${value === active}"`;
  const pick = (host, selector) => host.querySelector?.(selector);
  const all = (host, selector) => host.querySelectorAll?.(selector) || [];
  const fill = (host, selector, html) => {
    const node = pick(host, selector);
    if (node) node.innerHTML = html;
  };

  // A rolling sum for each window and two moments of the last 20 log returns.
  // Seed each EMA with the mean of its first complete window, as in the snapshot.
  function indicators(series, radar) {
    const bars = Array.isArray(series?.bars) && series.bars.slice(-252);
    const candles = bars?.length && bars.at(-1)?.[0] === radar.today.date &&
      bars.every(b => Array.isArray(b) && b.length === 6 && b.slice(1).every(finite) &&
        b[3] > 0 && b[3] <= Math.min(b[1], b[4]) && b[2] >= Math.max(b[1], b[4]) && b[5] >= 0);
    const warm = candles ? series.warmup_closes?.slice(-200) || [] : [];
    const dates = radar.dates || [];
    // Dates cover only the last 30 of 230 closes. Align from the common end,
    // and only restore precision where the compact quote agrees to the cent.
    const closes = candles ? warm.concat(bars.map((bar, i) => {
      const offset = i - bars.length, price = radar.history.at(offset);
      return Math.abs(price - bar[4]) <= .00500001 && (!dates.at(offset) || dates.at(offset) === bar[0])
        ? price : bar[4];
    })) : radar.history;
    const rows = [], returns = new Float64Array(20);
    let a = 0, b = 0, c = 0, d = 0, e20, e60, e120, total = 0, squares = 0;
    for (let i = 0; i < closes.length; i++) {
      const close = closes[i], prev = closes[i - 1], old = closes[i - 20];
      a += close - (old || 0);
      b += close - (closes[i - 60] || 0);
      c += close - (closes[i - 120] || 0);
      d += close - (closes[i - 200] || 0);
      const prevEMA = e20;
      if (i >= 19) e20 = i === 19 ? a / 20 : e20 + (2 / 21) * (close - e20);
      if (i >= 59) e60 = i === 59 ? b / 60 : e60 + (2 / 61) * (close - e60);
      if (i >= 119) e120 = i === 119 ? c / 120 : e120 + (2 / 121) * (close - e120);
      const ret = i ? Math.log(close / prev) : 0, removed = returns[i % 20];
      returns[i % 20] = ret;
      total += ret - removed;
      squares += ret * ret - removed * removed;
      if (i < Math.max(warm.length, closes.length - 252)) continue;
      const bar = candles && bars[i - warm.length], ago = closes.length - 1 - i;
      const ma200 = i >= 199 ? d / 200 : null;
      const color = close > old && close > prevEMA && close >= e20 ? "绿" :
        close < old && close < prevEMA && close <= e20 ? "黑" : "灰";
      rows.push({
        day: bar?.[0] || dates.at(-ago - 1) || (ago ? `T−${ago}` : radar.today.date),
        open: bar ? bar[1] : null, high: bar ? bar[2] : close, low: bar ? bar[3] : close,
        close, volume: bar ? bar[5] : null, change: distance(close, prev), color,
        ma20: i >= 19 ? a / 20 : null, ema20: e20, ma60: i >= 59 ? b / 60 : null, ema60: e60,
        ma120: i >= 119 ? c / 120 : null, ema120: e120, ma200,
        lower: ma200 && .98 * ma200, upper: ma200 && 1.02 * ma200,
        vol: i >= 20 ? Math.sqrt(252 * Math.max(0, squares - total * total / 20) / 19) * 100 : null
      });
    }
    return rows;
  }

  // Split at exact price conditions first. Find both volatility crossings around
  // the minimum so even a safe interval narrower than one slider step survives.
  function intervalsFor(radar, k, mode) {
    const f = radar.future[k - 1], p = radar.today.price;
    if (mode === "stress" && f.intervals?.length) return f.intervals;
    const lo = p * .92, hi = p * 1.08;
    const at = price => simulateMode(radar, k, distance(price, p), mode);
    const limit = radar.vol_threshold ?? 30;
    const cuts = [f.lower, f.upper, f.ma20, f.up_above, f.repair_ceiling].filter(x => x > lo && x < hi);
    let left = lo, right = hi;
    for (let i = 0; i < 36; i++) {
      const step = (right - left) / 3;
      if (at(left + step).vol < at(right - step).vol) right -= step;
      else left += step;
    }
    const center = (left + right) / 2;
    if (at(center).vol < limit) {
      for (const end of [lo, hi]) {
        if (at(end).vol < limit) continue;
        let inside = center, outside = end;
        for (let i = 0; i < 42; i++) {
          const mid = (inside + outside) / 2;
          if (at(mid).vol < limit) inside = mid;
          else outside = mid;
        }
        cuts.push(inside);
      }
    }
    const result = [];
    let start = lo;
    for (const end of [...cuts.sort((a, b) => a - b), hi]) {
      if (end <= start) continue;
      const state = at((start + end) / 2).state;
      if (result.at(-1)?.state === state) result.at(-1).hi = end;
      else result.push({lo: start, hi: end, state});
      start = end;
    }
    for (const seg of result) {
      const a = Math.ceil(seg.lo * 100 - 1e-7) / 100, b = Math.floor(seg.hi * 100 + 1e-7) / 100;
      seg.lo_cent = at(a).state === seg.state ? a : a + .01;
      seg.hi_cent = at(b).state === seg.state ? b : b - .01;
    }
    return result;
  }

  function makeModel(node, symbol) {
    const defense = symbol === "QQQM", radar = node.radar[symbol], series = node.chart?.[symbol];
    const terrain = defense ? node.qqqm_terrain : series;
    const rows = indicators(series, radar), h = radar.history;
    // A finite warmup can leave a small EMA error. Only the final session has
    // an authoritative full-history reading, so never backfill earlier rows.
    const last = rows.at(-1);
    if (defense && terrain?.date === last.day && terrain.dual) {
      for (const n of periods) {
        const ema = terrain.dual[n]?.ema;
        if (finite(ema)) last["ema" + n] = ema;
      }
      last.color = terrain.dual[20]?.color || last.color;
    }
    if (finite(radar.today.vol)) last.vol = radar.today.vol;
    const future = radar.future.map((f, i) => ({
      ...f, k: i + 1, old20: f.removed?.[20]?.price ?? h.at(i - 20),
      old200: f.removed?.[200]?.price ?? h.at(i - 200),
      drop: 100 * Math.log(h.at(i - 20) / h.at(i - 21))
    }));
    const recent = new Set(rows.slice(-60).map(row => row.day));
    // The terrain feed already covers 60 sessions. A legacy close-only series
    // has 30 dates, so retain the feed but draw only markers we can locate.
    const events = (terrain?.events || []).filter(e => !rows[0].open || recent.has(e.day));
    const profile = terrain?.profile;
    return {symbol, defense, radar, future, rows, events, terrain, profile, node,
      threshold: radar.vol_threshold ?? 30, k: 5, shock: 0, mode: "normal", scale: "log",
      layers: {ma20: true, ma60: true, ma120: true, ma200: true, paint: !!rows[0].open,
        profile: Boolean(profile?.volumes?.length && profile.width > 0), future: true, vol: true, marks: defense}};
  }

  function project(m) {
    const {k, mode, shock, radar, defense} = m;
    m.projection = m.future.map(f => {
      const sim = simulateMode(radar, f.k, shock, mode);
      return {...f, sim, budget: dailyVolBudget(f.k, sim.quiet_vol, m.threshold)};
    });
    m.selected = m.projection[k - 1];
    const qm = m.node.radar.QQQM;
    const synced = ready(qm) && qm.today.date === radar.today.date && qm.future[k - 1].day === m.selected.day;
    m.peer = synced && !defense ? {sim: simulateMode(qm, k, shock, mode), fence: qm.future[k - 1].defense_last_cent} : null;
    if (!defense && m.intervalKey !== k + mode) {
      m.intervals = intervalsFor(radar, k, mode);
      m.intervalKey = k + mode;
    }
  }

  const dictionary = {
    spring_z: ["弹簧松紧度 Z", "用近 20 日六线最窄宽度除以 60 日年化波动，衡量成本挤得多紧。",
      "把六条均线当作一束橡皮筋。市场晃得越厉害，衡量松紧的尺子就越长。",
      "看周检锁定档。分界约 28.17%，压紧时趋势新开 70%，拉开时 60%。收盘预览不重定已有仓位。"],
    ruler_a: ["尺子 A", "把近 60 日的波动折算成 20 个交易日的典型波幅。",
      "像给船舷画一道当地平均浪高线，海况变化，标尺也会变。",
      "对齐两根微条看。B 短于 A 表示成本相对集中，最终档位以未舍入的周检数据为准。"],
    ruler_b: ["尺子 B", "记录最近 20 日里，六条均线从最低到最高挤得最紧时的宽度。",
      "六个不同速度的跑者，量的是他们最靠近那天首尾相隔多远。",
      "与尺子 A 比较，别把今天的宽度当成近 20 日的最窄值。"],
    shadow_c: ["C_safe70 影子对照", "按六线绝对宽度分为 70%、60%、45% 三档，供对照。",
      "像在副驾驶放一张备选路线图，方向盘还在原处。",
      "对照周检档位。宽度在 4.5% 和 7% 两处分档，影子读数始终不改自动额度。"],
    ma200: ["200 日均线", "把最近 200 个交易日的收盘价取平均。",
      "像排满 200 人的队伍，每进一人，最早入队的人就离开。",
      "对照旧价圆点。新收盘高于移出价，均线就抬升。下界按新均线的 98% 计算。"],
    corridor: ["策略走廊", "均线乘以 98% 和 102% 得到两条价格边界，开关还要看波动和修复条件。",
      "像一条有缓冲带的车道，碰到路肩和越过护栏含义不同。",
      "点色带试价。QQQ 波动达到红线时关闭，QQQM 把价格和均线取到美分，再算两位偏离率，≤ −2% 才满足防守价条件。"],
    vol_mode: ["震荡想定与日均余量", "日均余量是扣除直线路径波动后，模型还能容纳的额外日波动估值。",
      "像杯里已有一部分水，旧的大波动移出后会腾出空间。",
      "正常档按年化 20% 补波动，温和档只走直线，压测档延续近期波动。副图每个未来点都按同一累计涨跌幅单独试算，余量不保证真实路径安全。"],
    deduction: ["移出价与泄压日", "新一天收盘加入时，会挤出对应窗口最早的收盘和日收益。",
      "像移动相框往右挪一格，左端的旧画面就移出去了。",
      "点未来列，沿虚线回看移出的 20 日和 200 日旧价。大波动退出只意味着有机会泄压，还要核对新波动。"],
    water_zone: ["收盘与均线位置", "从 20 日线开始，看收盘守住了哪条均线。",
      "站上 20 日线、回踩 20–60 线、回踩 60–120 线、跌破 120 日线，对应老雷的水面之上、浅水回踩区、中浅水区、深水区。",
      "直接标明均线区间，区分价格位置和策略开关。防守价条件另看 200 日线偏离。"],
    dual_ma: ["双均线 · 顺逆着色", "MA 对每天等权，EMA 更看重近期。两线同升且收盘配合为多头顺风，同降且收盘配合为空头逆风，其余为方向分歧。",
      "老雷用绿、灰、黑表示多头协同、关键波动、空头协同。这里直接写方向，避免与主策略开关、信用双灯混淆。",
      "看 20 日双线着色，再核对 60、120 日方向。关闭顺逆着色后看当日涨跌。"],
    clock: ["趋势时钟", "把收盘价的走势斜率转成指针方向，分别看一年和 60 日。",
      "把向右的三点钟当作平路，向上转是爬坡，向下转是下坡。",
      "比较长短两针。越接近 12 点涨得越快，越接近 6 点跌得越快。两针分歧时分别读两个周期。"],
    vrvp: ["成交量分布 VRVP", "把成交量按价格分组，成交最多的一档叫主峰 POC，周围约七成成交构成价值区。",
      "下方筹码至少一半叫托底占优，上方筹码过半叫套牢偏重，对应老雷的下山、爬山。",
      "名称直接说明哪边筹码多，避免与主策略开关、信用双灯混淆。筹码按成交量估算，支撑峰也可能跌破。"],
    turn_2b: ["2B 反转确认", "跌破前低又收回叫跌破收回（破底翻），突破前高又跌回叫冲高回落（假突破）。",
      "老雷原称破底翻、假突破。图中简写破底收回、冲高回落，直接标出价格变化，以免误读成开关指令。",
      "看确认日菱形，核对峰谷与越界日。只记录越界后五个交易日内确认的事件，不改发单节奏。"],
    entry_odds: ["条件胜率与赔率", "仅统计已结束的轮次。按信号日已知条件分组，超额是策略相对底仓的收益差，超额大于零算胜，绝对收益看策略本身。",
      "盈亏比比较平均盈利与平均亏损，Omega 比较盈利总额与亏损总额。少数大赚可以拉高期望，即使多数轮次跑输底仓。",
      "先看样本数与最差结果。收缩胜率把小样本向全期胜率拉近。20 日内止损指持有不超过 20 个交易日且超额不为正，未必发生止损委托。历史分组不改变周检。"],
    macro_DXY: ["美元指数", "衡量美元相对一篮子货币的强弱。",
      "像同一张美元钞票，能换到的外币越多，美元越强。",
      "看 20 日变化和历史分位，再对照长债利率和利差，单项不触发信用门禁。"],
    macro_US10Y: ["10Y 美债", "美国十年期国债收益率反映长期资金的定价水平。",
      "像一张长期借款报价单，利率越高，锁定资金的成本越高。",
      "看 20 日变动了多少个基点，再看美元是否同向。信用门禁仍看 BAA10Y/NFCI。"],
    macro_spread: ["10Y−3M 利差", "十年期美债收益率减去三个月期收益率，负数称为倒挂。",
      "像把长期和短期的租金单价摆在一起，短租更贵时差值就为负。",
      "看利差是否收窄或倒挂，结合美元、长债和同日 QQQ 变化核对背离。"],
    macro_oil: ["油金比", "用原油价格除以黄金价格，比较二者的相对强弱。",
      "像拿固定数量的黄金换油，能换到的油越少，比值越高。",
      "先看 60 日方向，再看 20 日有无转向。比值上升也可能来自金价下跌。"],
    macro_copper: ["铜金比", "用铜价除以金价，观察工业金属相对黄金的表现。",
      "像天平两边分别放着工厂用铜和储备黄金，指针显示哪边更重。",
      "对照 60 日变化和油金比，只作背景观察，信用双灯仍是主门禁。"]
  };

  // Keep the same chart, slider and open calendar when lessons are switched.
  let teachEnabled = false, anchor, wordCard, barObserver, wordObserver;
  const teachButton = () => `<button type="button" data-lei-teach aria-pressed="${teachEnabled}">🎓 教学</button>`;
  const badge = key => teachEnabled ? `<button type="button" class="lei-m-term" data-lei-term="${key}"
    aria-haspopup="dialog" aria-controls="lei-m-word-card" aria-expanded="false" aria-label="解释${dictionary[key][0]}">?</button>` : "";
  const term = key => `<span data-lei-help="${key}">${badge(key)}</span>`;

  function closeWord(restore = false) {
    if (!anchor) return;
    const button = anchor;
    anchor = null;
    barObserver?.disconnect();
    wordObserver?.disconnect();
    button.setAttribute("aria-expanded", "false");
    wordCard.hidden = true;
    if (restore && button.isConnected) button.focus({preventScroll: true});
  }

  function placeWord() {
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect(), vp = window.visualViewport;
    const x = vp?.offsetLeft || 0, y = vp?.offsetTop || 0;
    const w = vp?.width || window.innerWidth, h = vp?.height || window.innerHeight;
    const top = Math.max(y, pick(document, ".appbar")?.getBoundingClientRect().bottom || 0) + 8;
    const bottom = Math.min(y + h, pick(document, ".tabbar")?.getBoundingClientRect().top ?? Infinity) - 8;
    if (!anchor.isConnected || !rect.width || rect.right <= x || rect.left >= x + w ||
        rect.bottom <= top || rect.top >= bottom) return closeWord();

    const above = rect.top - top - 8, below = bottom - rect.bottom - 8;
    const style = wordCard.style;
    style.maxWidth = w - 24 + "px";
    style.maxHeight = Math.max(above, below) + "px";
    const width = wordCard.offsetWidth, height = wordCard.offsetHeight;
    const center = (rect.left + rect.right - width) / 2;
    style.left = clamp(center, x + 12, x + w - 12 - width) + "px";
    style.top = (height <= below ? rect.bottom + 8 : rect.top - 8 - height) + "px";
  }

  function showWord(button) {
    if (anchor === button) return closeWord();
    closeWord();
    if (!teachEnabled) return;
    if (!wordCard) {
      wordCard = document.createElement("aside");
      wordCard.id = "lei-m-word-card";
      wordCard.setAttribute("role", "dialog");
      wordCard.setAttribute("aria-labelledby", "lei-m-word-title");
      document.body.appendChild(wordCard);
      if (window.ResizeObserver) barObserver = new ResizeObserver(placeWord);
      if (window.MutationObserver) wordObserver = new MutationObserver(() => {
        if (anchor && !anchor.isConnected) closeWord();
      });
    }
    const [title, meaning, example, action] = dictionary[button.dataset.leiTerm];
    wordCard.innerHTML = `<button type="button" aria-label="关闭词典">×</button><h3 id="lei-m-word-title">${title}</h3>
      <p>${meaning}</p><p><b>想象一下</b>${example}</p><p><b>实战怎么看 / 怎么用</b>${action}</p>`;
    anchor = button;
    anchor.setAttribute("aria-expanded", "true");
    wordCard.hidden = false;
    wordCard.scrollTop = 0;
    for (const bar of all(document, ".appbar, .tabbar")) barObserver?.observe(bar);
    wordObserver?.observe(document.body, {childList: true, subtree: true});
    placeWord();
    const close = pick(wordCard, "button");
    close.onclick = () => closeWord(true);
    if (anchor) close.focus({preventScroll: true});
  }

  if (typeof document !== "undefined") {
    const dismissOutside = e => {
      if (anchor && !anchor.parentElement?.contains(e.target) && !wordCard.contains(e.target)) closeWord();
    };
    document.addEventListener("pointerdown", dismissOutside, true);
    document.addEventListener("click", dismissOutside, true);
    document.addEventListener("keydown", e => {
      if (e.key === "Escape" && anchor) {
        e.stopPropagation();
        closeWord(true);
      }
    }, true);
    document.addEventListener("scroll", e => {
      if (e.target !== wordCard) placeWord();
    }, {capture: true, passive: true});
    window.addEventListener("resize", placeWord);
    window.visualViewport?.addEventListener("resize", placeWord);
    window.visualViewport?.addEventListener("scroll", placeWord);
  }

  function renderSpringCard(snapshot, symbol = "QQQ") {
    const data = snapshot?.lei_radar?.compression || {}, qqq = snapshot?.readings?.QQQ;
    const weekly = qqq?.weekly?.at(-1), plan = qqq?.financing_plan;
    const w = data.weekly || weekly?.compression, c = data.close || qqq?.close?.compression;
    const head = `<section class="lei-m-card" id="lei-m-spring">
      <div class="lei-m-head"><div><h2>均线聚散 · 弹簧松紧度${term("spring_z")}</h2>
        <small>周检 ${esc(data.weekly_date || weekly?.date || "待确认")}</small></div>${teachButton()}</div>`;
    if (!valid(w) || snapshot.stale || snapshot.lei_radar?.audit?.ok === false ||
        (data.weekly_date && data.weekly_date !== weekly?.date)) {
      return head + missing("周检或压缩数据待核验，暂停执行。趋势两档分界为 28.17%。") + "</section>";
    }
    const tight = w.state === "tight", color = tight ? "ok" : "warn";
    const scale = Math.max(w.month_vol || 0, w.bw_min20 || 0, .01);
    const ruler = (key, label, v, shade) => `<div class="lei-m-ruler">${pair(label + term(key), pct(v))}
      ${meter(v / scale * 100, shade)}</div>`;
    const shadow = symbol === "QQQ" ? data.shadow_c_safe70 : plan?.etfs?.[symbol]?.shadow_c_safe70;
    return `${head}
      <div class="lei-m-verdict">${compressionName(w)}，趋势新开 <b>${tight ? "70%" : "60%"}</b>。${plan?.usd?.kind === "repair" ? "本周" : ""}修复仍为 <b>75%</b>。</div>
      <div class="lei-m-block">
        <div class="lei-m-pair lei-m-score"><strong>Z ${pct(w.z_pct ?? w.z * 100)}</strong>
          ${chip("分界 28.17%", color)}</div>
        ${ruler("ruler_a", "A · 一个月典型波幅", w.month_vol, "accent")}
        ${ruler("ruler_b", "B · 近 20 日六线最窄宽度", w.bw_min20, color)}
      </div>
      <div class="lei-m-block">
        ${pair("C_safe70 · 只读影子" + term("shadow_c"), "趋势对照 " + capPct(w.shadow_c_safe70_cap))}
        <p>${finite(shadow?.cap) ? esc(symbol) + " 影子净额度 " + capPct(shadow.cap) + "，" : ""}影子对照不改自动额度。</p>
        <p>${valid(c) ? esc(data.close_date || "") + " 收盘预览 · " + compressionName(c) + " Z " + pct(c.z_pct ?? c.z * 100) : "收盘预览待确认"}，已持仓不重定档。</p>
      </div>
    </section>`;
  }

  function clocks(clock) {
    if (!clock) return "";
    return `<div class="lei-m-divider"><h4>趋势时钟${term("clock")}</h4>${[252, 60].map(n => {
      const c = clock[n];
      if (!finite(c?.angle)) return "";
      const color = ["danger", "danger", "muted", "ok", "warn"][c.bucket];
      return `<div class="lei-m-clock lei-m-${color}"><span>${n === 252 ? "1 年" : "60 日"}</span>
        <i class="lei-m-dial" style="--r:${-c.angle}deg"></i><b>${esc(c.label)}</b><span>${fmt(c.angle, 1)}°</span>
        <div class="lei-m-steps" aria-hidden="true">${[0, 1, 2, 3, 4].map(i => `<i class="${i <= c.bucket ? "on" : ""}"></i>`).join("")}</div></div>`;
    }).join("")}</div>`;
  }

  function water(t) {
    if (!t?.dual) return missing(t?.reason || "均线位置待确认");
    return `<div class="lei-m-pair"><h3>均线位置与方向${term("water_zone")}</h3>${chip(zoneName(t), "accent")}</div>
      <p>${esc(t.water_zone?.note)}</p><div class="wm-table-scroll"><table><thead>
      <tr><th>周期</th><th>双线${term("dual_ma")}</th><th>MA</th><th>EMA</th><th>10 日抵扣</th></tr></thead>
      <tbody>${periods.map(n => {
        const d = t.dual[n] || {};
        return `<tr><th>${n} 日</th><td>${directionChip(d.color, true)}</td><td>${fmt(d.ma)}</td><td>${fmt(d.ema)}</td><td>${esc(d.slope)}</td></tr>`;
      }).join("")}</tbody></table></div>${clocks(t.clock)}`;
  }

  function masses({symbol, profile: p}) {
    const title = `<h3>${symbol} 筹码地形${term("vrvp")}</h3>`;
    if (!p?.volumes?.length) return title + missing("缺少成交量分布，主峰 POC 待确认。");
    return `<div class="lei-m-pair">${title}<small>${p.count || 252} 日 VRVP</small></div>
      <div class="lei-m-pair">${chip(massName(p), p.mode === "下山" ? "ok" : "warn")}
        <small>${p.mode === "下山" ? "下方筹码多" : p.mode === "爬山" ? "上方筹码多" : ""}</small>
        <b class="lei-m-accent">主峰 POC ${fmt(p.poc)}</b></div>
      <div class="lei-m-massbar"><i style="width:${clamp(p.below_pct)}%"></i></div>
      <div class="lei-m-pair"><span class="lei-m-ok">下方托举 ${pct(p.below_pct)}</span><span class="lei-m-warn">上方套牢 ${pct(p.above_pct)}</span></div>
      ${pair("70% 价值区", `${fmt(p.val)} – ${fmt(p.vah)}`)}
      ${pair("最近支撑峰 / 阻力峰", `${fmt(p.support?.[0])} / ${fmt(p.resistance?.[0])}`)}`;
  }

  function calendar(m) {
    return `<details class="lei-m-calendar"><summary>${m.defense ? "QQQM 10 日防守临界表" : "10 日移出价与泄压日历"}</summary>
      <div class="wm-table-scroll"><table><thead><tr><th>交易日${term("deduction")}</th><th>移出 20<br>移出 200</th>
      <th>−2% ${m.defense ? "下界" : "卖出线"}<br>+2% 上界</th><th>${m.defense ? "防守末价" : "移出涨跌<br>日均余量"}</th></tr></thead>
      <tbody>${m.future.map(f => `<tr data-lei-row-day="${f.k}" tabindex="0" title="切换到 T+${f.k} · ${esc(f.day)}">
        <th scope="row">T+${f.k}<br>${shortDay(f.day)}</th>
        <td>${fmt(f.old20)}<br>${fmt(f.old200)}</td><td>${fmt(f.lower)}<br>${fmt(f.upper)}</td>
        <td>${m.defense ? fmt(f.defense_last_cent) : `<span class="${Math.abs(f.drop) >= 2 ? "lei-m-ok" : ""}">${Math.abs(f.drop) >= 2 ? "泄压 " : ""}${signed(f.drop)}</span><br><span data-lei-budget></span>`}</td>
      </tr>`).join("")}</tbody></table></div>
      <p>临界价按各日直线路径反解。${m.defense ? "防守末价按美分报价核对。" : "移出日涨跌绝对值 ≥ 2% 标为泄压，余量随情景更新。"}</p></details>`;
  }

  function diagnosis(m) {
    const {sim: s} = m.selected;
    if (m.defense) return s.defense ? "按两位偏离率已触及防守线，等待周检收盘确认。" :
      "尚未触及防守线，模拟结果不改变本周已锁定的节奏。";
    if (s.vol >= m.threshold) return `预估波动触及 ${m.threshold}% 熔断线，模拟清仓融资部分。`;
    if (s.repair) return "深跌后重新站上上行的 20 日线，满足修复条件。";
    if (s.start) return "价格达到趋势上界，波动也低于红线。";
    if (s.keep) return "价格在缓冲带内，已有仓位可保持，空仓不开。";
    return "跌破 −2% 卖出线且未满足修复条件，模拟清仓融资部分。";
  }

  function peerNote(peer) {
    if (!peer) return "QQQM 同日数据缺失，防守待确认。";
    const s = peer.sim;
    return `QQQM 同幅防守 · <b>${fmt(s.price)} / ${signed(s.dev_rounded)}</b> · <span class="lei-m-${s.defense ? "warn" : "ok"}">${defenseLabel(s)}</span> · 防守末价 ${fmt(peer.fence)}`;
  }

  function diagnostic(m) {
    const {k, shock, defense, threshold, selected: {sim: s, day, old200, budget, defense_last_cent: fence}} = m;
    const status = defense ? chip(defenseLabel(s), s.defense ? "warn" : "ok") : chip("V3.2 模拟 · " + s.state, tone(s.state));
    const vol = `<span class="lei-m-${s.vol >= threshold ? "danger" : s.vol >= .9 * threshold ? "warn" : "ok"}">${fmtVolDisplay(s.vol, threshold)}</span>`;
    const metric = (label, value) => `<div><small>${label}</small><strong>${value}</strong></div>`;
    const price = round2(s.price), gap = distance(price, fence);
    return `<div class="lei-m-pair"><h3>T+${k} · ${esc(day)}</h3>${status}</div>
      <div class="lei-m-target">${signed(shock)} → ${fmt(s.price)}</div>
      <p>${diagnosis(m)}</p>
      <div class="lei-m-metrics">
        ${metric("MA200", fmt(s.ma200))}${metric("20 日预估波动率", vol)}
        ${metric(defense ? "−2% 理论下界" : "−2% 卖出线", fmt(s.lower))}
        ${defense ? metric("防守末价", fmt(fence)) : metric("+2% 上界", fmt(s.upper))}
      </div>
      ${pair("日均振幅安全余量", budget)}
      ${defense ? `${pair("偏离 MA200 / 距防守末价", signed(s.dev_rounded) + " / " + gapText(price, fence))}
        ${zeroMeter(gap, Math.max(10, Math.abs(gap)))}
        <div class="lei-m-scale"><span>线下</span><span>0</span><span>线上</span></div>
        <p>价格和均线先取到美分。两位偏离率 ≤ −2.00% 才触发防守价条件。</p>` :
        `${pair("移出 200 日旧价", fmt(old200))}<p class="lei-m-divider">${peerNote(m.peer)}</p>`}`;
  }

  const rate = n => finite(n) ? fmt(n, 1) + "%" : "—";
  const changePct = n => signed(n).replace("-", "−");
  const lossPct = n => finite(n) ? changePct(-Math.abs(n)) : "—";

  function historySpan(odds, today) {
    const first = Number(odds.rounds?.[0]?.sig?.slice(0, 4));
    const last = Number((odds.current?.date || today)?.slice(0, 4));
    return first && last > first ? {period: `${first}–${last}`, years: `${last - first}年`} : {period: "", years: ""};
  }

  function caseList(odds, b) {
    const cases = Array.isArray(b.examples) ? b.examples.slice(0, 3) : [];
    if (!cases.length) return "";
    const mixed = cases.some(e => e.excess > 0) && cases.some(e => e.excess < 0);
    return `<details class="lei-m-odds-cases"><summary>${cases.length} 个历史真实镜像案例${mixed ? "（正反面对照）" : ""}</summary>
      ${cases.map(e => {
        // Match signal dates, not the following trade dates.
        const row = odds.rounds?.find(r => r.sig === e.sig) || e;
        return `<div><b>${esc(e.sig)}</b> · 持有 ${fmt(e.hold_days, 0)} 日 · 超额
          <b class="lei-m-${e.excess < 0 ? "danger" : "ok"}">${changePct(e.excess)}</b>
          <small>信号日波动 ${pct(row.vol20)} · 距年线 ${changePct(row.dev200)} · 策略收益 ${changePct(e.strat_ret)}</small></div>`;
      }).join("")}</details>`;
  }

  function oddsStats(odds, key) {
    const b = odds.buckets[key];
    if (!b?.n) return missing("该条件下暂无已结束轮次，请切换口径查看。");
    const adjusted = finite(b.shrunk_win_rate) ? `收缩参考 ${rate(b.shrunk_win_rate)}` : key === "all" ? "全期基准" : "收缩参考 —";
    const payoff = `${fmt(b.pl_ratio)} / ${fmt(b.omega)}`;
    const metric = (label, value, line1, line2, shade = "accent") =>
      `<div><h4>${label}</h4><strong class="lei-m-${shade}">${value}</strong>
        <small>${line1}</small><small>${line2}</small></div>`;
    return `<div class="lei-m-odds-meta">${esc(b.label)} · ${esc(b.conf || "已结束样本")} · ${fmt(b.wins, 0)} 胜 / ${fmt(b.losses, 0)} 负</div>
      <div class="lei-m-odds-grid">
        ${metric("同类胜率（超额）", rate(b.win_rate), `绝对胜率 ${rate(b.abs_win_rate)}`, adjusted)}
        ${metric("盈亏比 / Omega", payoff, `均赚 ${changePct(b.avg_win)}`, `均亏 ${lossPct(b.avg_loss)}`)}
        ${metric("单轮期望（超额）", changePct(b.ev), `绝对期望 ${changePct(b.abs_ev)}`, `中位 ${changePct(b.median)}`,
          b.ev > 0 ? "ok" : b.ev < 0 ? "danger" : "muted")}
        ${metric("试错与打脸风险", rate(b.whipsaw20_pct), "20 日内止损", `最惨超额 ${changePct(b.worst_excess)}`, "warn")}
      </div>
      ${caseList(odds, b)}`;
  }

  function oddsBand(m) {
    const odds = m.node.entry_odds, {buckets} = odds;
    const span = historySpan(odds, m.radar.today.date);
    const tabs = [["strict_match", "最像今天"], ["same_kind", "同开仓类"],
      ["vol_band", "同波动带"], ["all", span.years + "全期"]];
    if (!buckets[m.oddsKey]) m.oddsKey = tabs.find(([key]) => buckets[key])?.[0];
    const buttons = tabs.map(([key, label]) => {
      const b = buckets[key];
      return `<button type="button" data-lei-odds="${key}" ${selection(key, m.oddsKey)}
        title="${esc(b?.label || label)}" ${b ? "" : "disabled"}>${label} (${fmt(b?.n, 0)})</button>`;
    }).join("");
    return `<div class="lei-m-odds">
      <div class="lei-m-pair"><h3>${span.years}历史同类胜率与赔率${term("entry_odds")}</h3><small>${span.period}</small></div>
      <div class="lei-m-odds-tabs" role="group" aria-label="切换历史开仓分组">${buttons}</div>
      <div data-lei-stats aria-live="polite">${oddsStats(odds, m.oddsKey)}</div>
      <small>按信号日分组，仅计已结束轮次。止损指持有 ≤ 20 个交易日且超额 ≤ 0。</small>
    </div>`;
  }

  function bindOdds(m) {
    const {host, node: {entry_odds: odds}} = m;
    const buttons = all(host, "[data-lei-odds]");
    for (const btn of buttons) btn.onclick = () => {
      const key = btn.dataset.leiOdds;
      if (key === m.oddsKey || !odds.buckets[key]) return;
      const expanded = pick(host, ".lei-m-odds-cases")?.open;
      m.oddsKey = key;
      markButtons(host, "[data-lei-odds]", d => d.leiOdds === key);
      fill(host, "[data-lei-stats]", oddsStats(odds, key));
      const cases = pick(host, ".lei-m-odds-cases");
      if (cases && expanded) cases.open = true;
    };
  }

  const regimes = {
    borderline_open: ["擦边刚达标 · 赔率极优但易反复", "warn"],
    steady_open: ["稳健达标 · 顺风延续", "ok"],
    hold_band: ["缓冲观望 · 已有仓持有 / 空仓等突破", "warn"],
    risk_off: ["风控关闭 · 暂停融资守底仓", "danger"]
  };

  function advHero(title, shade, meta, observation, action) {
    return `<div class="lei-m-adv-hero">
      <div>${chip("智能参谋", shade)}<h3 class="lei-m-${shade}">${title}</h3></div>
      <small>${meta}</small><p>${observation}</p>
      <p class="lei-m-next"><b>下一步</b> ${action}</p></div>`;
  }

  function entryHero(m, plan, credit, stale, instrument) {
    const {radar: {today}, threshold, node: {compression, entry_odds: odds}} = m;
    const c = odds.current, tag = c.regime_tag, strict = odds.buckets.strict_match;
    const borderline = tag === "borderline_open";
    let [title, shade] = regimes[tag] || ["收盘状态待确认", "muted"];
    if (borderline && (!strict?.n || !(strict.pl_ratio > 1 && strict.ev > 0))) {
      title = "擦边刚达标 · 留意反复";
    }
    const entry = instrument === "QQQ" ? plan?.usd : plan?.etfs?.[instrument];
    const kind = entry?.kind || c.kind;
    const locked = plan?.start && plan.keep !== false && entry?.status === "ready" && finite(entry.cap) && entry.cap > 0;
    const grade = locked ? `${kind === "repair" ? "深跌修复" : "趋势开仓"} ${capPct(entry.cap)}` :
      entry?.status === "hold_only" ? "仅持有" : entry?.status === "off" || entry?.cap === 0 ? "暂停融资" : "额度待确认";
    const meta = `周检 ${esc(plan?.date || compression?.weekly_date || "待确认")} · ${compressionName(compression?.weekly)} · ${esc(instrument)} ${grade}`;
    const payoff = finite(strict?.pl_ratio) ? `盈亏比 ${fmt(strict.pl_ratio)}:1，` : "";
    const history = strict?.n ?
      `最像今天的 ${fmt(strict.n, 0)} 轮，超额胜率 ${rate(strict.win_rate)}，${payoff}单轮期望超额 ${changePct(strict.ev)}。` :
      "最相似条件暂无已结束轮次，暂不能估算胜率与赔率。";
    const upper = `+2% 趋势线 ${fmt(today.upper)}`;
    const lower = `−2% 卖出线 ${fmt(today.lower)}（相距 ${gapText(today.price, today.lower)}）`;
    let action;
    if (stale) action = "快照仅供回看，先更新收盘与周检数据。";
    else if (tag === "risk_off") {
      const reason = (c.vol20 ?? today.vol) >= threshold ? `波动触及 ${threshold}% 熔断线` : `已跌破 ${lower}`;
      action = `${reason}，按周检暂停融资。波动回到 ${threshold}% 以下后，再看能否重上 ${upper} 或满足深跌修复。`;
    } else if (tag === "hold_band") {
      action = `已有仓盯住 ${lower}，空仓等周检突破 ${upper} 或确认深跌修复，波动须低于 ${threshold}%。`;
    } else if (!regimes[tag] || !locked || !["green", "red"].includes(credit) || (entry?.kind && c.kind !== entry.kind)) {
      action = `先核对周检信号、信用双灯和净额度，确认前不按收盘预览加仓。关注 ${lower}。`;
    } else {
      const guard = credit === "red" ? "信用降档后" : "周检锁定";
      const caution = borderline && strict?.avg_loss > 0 ?
        `留足试错余量，历史平均超额亏损 ${pct(Math.abs(strict.avg_loss))} 并非损失上限。` :
        `盯住 ${lower} 与 ${threshold}% 熔断线。`;
      action = `新开前核对维持担保比例，再按${guard}的${grade} 额度执行。${caution}`;
    }
    return advHero(title, shade, meta, history, action);
  }

  function optionReading(data, date) {
    const {ratio, state, series} = data || {};
    const vvix = series?.vvix?.value;
    if (data?.error || !["calm", "watch", "stress"].includes(state) ||
        !finite(ratio) || ratio <= 0 || !finite(vvix) || vvix <= 0 ||
        [series.vix, series.vix3m, series.vvix].some(q => q?.date && q.date !== date)) return null;
    const calm = state === "calm" && ratio < .95 && vvix < 100;
    const level = calm ? "恐慌平稳" : state === "stress" ? "压力偏高" : "留意波动";
    return {calm, text: `期权 VIX/VIX3M = ${fmt(ratio, 3)} ${ratio > 1 ? "已倒挂" : "未倒挂"} · VVIX = ${fmt(vvix, 1)} ${level}`};
  }

  function balance(m, credit, volStress, release) {
    const {radar: {today}, node: {entry_odds: {current: c}}, profile: p, threshold, flatBudget} = m;
    const risks = [], cushions = [];
    const vol = finite(today.vol) && round2(today.vol) === c.vol20 ? today.vol : c.vol20 ?? today.vol;
    const margin = threshold - vol, dev = c.dev200 ?? today.dev_rounded;
    const angle = m.terrain?.clock?.[60]?.angle;
    const option = optionReading(volStress, today.date);
    if (!finite(vol)) risks.push("波动率待确认");
    else if (margin <= 0) risks.push(`波动率 ${pct(vol)}，已触及 ${threshold}% 熔断线`);
    else {
      const amount = margin < .005 ? "不足 0.01" : fmt(margin);
      const edge = c.is_vol_edge || vol >= 25;
      (edge ? risks : cushions).push(`波动率 ${fmtVolDisplay(vol, threshold)}，距 ${threshold}% 熔断${edge ? "仅余" : "还有"} ${amount} 个百分点`);
    }
    if (!finite(dev)) risks.push("年线偏离待确认");
    else (dev <= 3 ? risks : cushions).push(`距年线（200 日线）${changePct(dev)}，${dev < 0 ? "仍在年线下方" : dev <= 3 ? "接近开仓门槛" : "高于趋势线"}`);
    if (finite(angle)) {
      const trend = angle < -60 ? "急跌" : angle <= -15 ? "下跌" : angle >= 15 ? "上涨" : "走平";
      (angle <= -15 ? risks : cushions).push(`近 60 日斜率角 ${fmt(angle, 1).replace("-", "−")}°，走势${trend}`);
    }
    const relief = release ? `T+${release.k}（${shortDay(release.day)}）移出 ${changePct(release.drop)} 泄压，` : "";
    const room = flatBudget === "余量耗尽" ? "横盘 5 日日均振幅余量耗尽" : `横盘 5 日，日均振幅安全余量${flatBudget}`;
    (flatBudget === "余量耗尽" ? risks : cushions).push(relief + room);
    if (option) (option.calm ? cushions : risks).push(option.text);
    const support = credit === "green" ? ["BAA10Y/NFCI 信用双灯双绿"] : [];
    if (!support.length) risks.push("BAA10Y/NFCI 信用双灯" + (credit === "red" ? "触发降档" : "待确认"));
    if (finite(p?.below_pct)) {
      const below = `下方筹码 ${rate(p.below_pct)}`;
      if (p.below_pct >= 50) support.push(below + " 托底占优");
      else risks.push(below + "，套牢偏重");
    }
    if (support.length) cushions.push(support.join(" · "));
    if (!risks.length) risks.push("当前波动与均线位置均有余量");
    if (!cushions.length) cushions.push("暂无已确认的保护垫，等待周检复核");
    const section = (title, shade, lines) => `<div><h4 class="lei-m-${shade}">${title}</h4>
      <ul>${lines.map(line => `<li>${line}</li>`).join("")}</ul></div>`;
    return `<div class="lei-m-balance">${section("⚠️ 风险与擦边项", "warn", risks)}${section("🛡️ 现实保护垫", "ok", cushions)}</div>`;
  }

  function advisor(m, snapshot, instrument = "QQQ") {
    const {entry_odds: odds} = m.node;
    const stale = snapshot.error || snapshot.offline || snapshot.stale || !(Date.now() < Date.parse(snapshot.valid_until)) ||
      m.node.audit?.ok === false || m.node.as_of !== snapshot.readings?.QQQ?.close?.date;
    if (stale) return missing("快照或雷达审计待核验，暂停执行。历史图表仅供回看。");
    if (m.defense) return terrainAdvice(m, snapshot.qqqm_system, stale);
    const release = m.future.find(f => Math.abs(f.drop) >= 2);
    if (!odds?.current || !odds.buckets) {
      return `<div class="lei-m-verdict">未来 5 日若横盘，日均振幅安全余量 <b>${m.flatBudget}</b>。` +
        (release ? `最近泄压日 <b>T+${release.k} · ${shortDay(release.day)}</b>，移出 ${signed(release.drop)} 的旧波动。` :
          "未来 10 日没有 ≥ 2% 的旧波动移出。") + "</div>";
    }
    const plan = snapshot.readings?.QQQ?.financing_plan;
    const credit = plan?.macro?.state;
    if (!["green", "red"].includes(credit)) return missing("信用双灯待核验，暂停执行。");
    return `<div class="lei-m-advisor">${entryHero(m, plan, credit, stale, instrument)}
      ${oddsBand(m)}${balance(m, credit, snapshot.vol_stress, release)}</div>`;
  }

  function terrainAdvice(m, system, stale) {
    const {terrain, profile: p, radar: {today}, future} = m;
    const lock = system?.weekly_lock;
    const color = terrain?.dual?.[20]?.color;
    const defensive = today.defense || lock?.locked_regime_code === "R";
    const favorable = !defensive && color === "绿" && p?.mode === "下山";
    const title = (defensive ? "防守" : favorable ? "顺风" : "谨慎") + "微择时参考 · 方案 A2 节奏照旧";
    const ma200 = today.ma200 ?? today.ma?.[200];
    let position = "防守末价待确认";
    if (finite(ma200) && ma200 > 0) {
      // Find the last cent whose two-decimal deviation is still <= -2.00%.
      const ma = round2(ma200), price = round2(today.price);
      let fence = round2(ma * .98005);
      if (round2((fence / ma - 1) * 100) > -2) fence = round2(fence - .01);
      const gap = `${gapText(price, fence)}（${fmt(Math.abs(price - fence))} 美元）`;
      position = today.defense ? `已触及 −2% 防守线，相对防守末价 ${gap}` : `距 −2% 防守线仍有 ${gap}缓冲`;
    }
    const mass = p?.mode === "下山" ? `${pct(p.below_pct)} 筹码在下方托底` :
      p?.mode === "爬山" ? `${pct(p.above_pct)} 筹码在上方套牢` : "筹码待确认";
    const observation = `${zoneName(terrain)}，${mass}，${position}。`;
    const review = lock?.next_review_date ? future.find(f => f.day === lock.next_review_date) :
      future.find((f, i) => new Date(f.day).getUTCDay() > new Date(future[i + 1]?.day).getUTCDay());
    const support = p?.support?.[0];
    const timing = finite(support) ? `不追高，回踩支撑峰 ${fmt(support)} 附近再观察` : "不追高，不提前加速";
    const trigger = finite(review?.defense_last_cent) ?
      `按直线路径预演，${shortDay(review.day)} 周检收盘 ≤ ${fmt(review.defense_last_cent)} 满足 36 周防守慢接的价格条件。` :
      "周五收盘周检（假期提前）再核对 36 周防守慢接条件。";
    const paused = system?.stale || system?.data_health?.ok === false || lock?.locked_regime_code === "P";
    const action = stale || paused ? "快照仅供回看，请先核对最新周检。" : `按方案 A2 原定计划执行，${timing}。${trigger}`;
    return `<div class="lei-m-advisor">${advHero(title, favorable ? "ok" : "warn", massName(p), observation, action)}</div>`;
  }

  function coachWeather({symbol, radar: {today}, rows, terrain, node, defense, threshold}) {
    const color = terrain?.dual?.[20]?.color || rows.at(-1).color;
    const phase = defense ? zoneName(terrain) : "周检" + compressionName(node.compression?.weekly);
    const clock = terrain?.clock;
    const trend = n => esc(clock?.[n]?.label?.split(" ").at(-1) || "待确认");
    const opposed = (clock?.[252]?.bucket - 2) * (clock?.[60]?.bucket - 2) < 0;
    return [
      `${symbol} 收 <b>${fmt(today.price)}</b>，20 日双线<b>${direction(color)[0]}</b>，${esc(phase)}。`,
      `1 年时钟${trend(252)}，近 60 日${trend(60)}。`,
      `${opposed ? "长短期方向相反，" : ""}20 日年化波动 <b>${fmtVolDisplay(today.vol, threshold)}</b>。`
    ];
  }

  function coachTerrain({profile: p, future, radar: {today}}) {
    const mass = finite(p?.poc) ? `主峰 POC <b>${fmt(p.poc)}</b>，下方托举 <b>${pct(p.below_pct)}</b>、上方套牢 <b>${pct(p.above_pct)}</b>。` :
      "筹码分布待确认。";
    const pressure = p?.mode ? massName(p) + "。" : "";
    const ends = key => `<b>${fmt(future[0][key])}→${fmt(future.at(-1)[key])}</b>`;
    // The endpoints describe the outgoing prices. The net MA change uses all ten sessions.
    const slope = key => {
      const change = sum(future.map(f => today.price - f[key]));
      return change > 0 ? "抬升" : change < 0 ? "下移" : "走平";
    };
    const short = slope("old20"), long = slope("old200");
    const effect = short === long ? `两线都${short}` : `20 日线${short}、200 日线${long}`;
    return [mass, `${pressure}未来 10 日若横盘，${effect}。`,
      `20 日移出价 ${ends("old20")}，200 日 ${ends("old200")}。`];
  }

  function coachDiscipline({k, defense, threshold, selected: f}) {
    const s = f.sim;
    const state = defense ? defenseLabel(s) : s.vol >= threshold ? "波动触线，关闭" : s.repair ? "深跌修复可开" : s.state;
    const price = defense ? round2(s.price) : s.price;
    const line = defense ? f.defense_last_cent ?? s.lower : s.lower;
    const delta = price - line, amount = Math.abs(delta);
    const relation = amount < 1e-9 ? "距" : delta > 0 ? "高于" : "低于";
    const dollars = amount >= 1e-9 && amount < .005 ? "不足 0.01" : fmt(amount);
    const budget = s.quiet_vol >= threshold ? `${k} 天日均振幅已无安全余量。` :
      k === 1 ? "单日涨跌已定，不另估日均余量。" : `${k} 天日均振幅安全余量<b>${f.budget}</b>。`;
    return [
      `T+${k} 模拟收在 <b>${fmt(s.price)}</b>，<b>${state}</b>。`,
      `${relation} ${defense ? "防守末价" : "−2% 卖出线"} <b>${dollars} 美元（${gapText(price, line)}）</b>。`,
      `${budget}<small>纯观察，不改锁定策略。</small>`
    ];
  }

  function coach(m) {
    const column = (title, lines) => `<div><h4>${title}</h4>${lines.map(line => `<span>${line}</span>`).join("")}</div>`;
    return column("🌤️ 当前天气", coachWeather(m)) + column("⛰️ 脚下地形", coachTerrain(m)) +
      column("🛡️ 行动纪律", coachDiscipline(m));
  }

  function corridor(m) {
    const list = m.intervals, span = list.at(-1).hi - list[0].lo;
    const weights = list.map(s => Math.max(.16, (s.hi - s.lo) / span));
    const widths = weights.map(w => w * 100 / sum(weights));
    const text = s => finite(s.lo_cent) && finite(s.hi_cent) && s.hi_cent >= s.lo_cent ?
      `${fmt(s.lo_cent)}–${fmt(s.hi_cent)}` : `${fmt(s.lo, 4)}–${fmt(s.hi, 4)}`;
    const jump = seg => seg ? `data-lei-jump-shock="${distance((seg.lo + seg.hi) / 2, m.radar.today.price)}"` : "disabled";
    const blocks = list.map((s, i) => `<div role="button" tabindex="0" class="lei-m-seg lei-m-${tone(s.state)}" ${jump(s)}
      style="width:${widths[i]}%" aria-label="${s.state} ${text(s)}" title="${s.state} ${text(s)}"></div>`).join("");
    const watches = [["可开", "🟢 可开安全区"], ["仅持有", "🟡 仅持有缓冲"], ["关闭", "🔴 卖出 / 熔断边线"]];
    const zones = watches.map(([state, label]) => {
      const group = list.filter(s => s.state === state);
      return `<button type="button" class="lei-m-zone lei-m-${tone(state)}" ${jump(group[0])}><span>${label}</span>
        <b>${group.map(text).join("<br>") || "范围内暂无"}</b></button>`;
    }).join("");
    return `<div class="lei-m-corridor">${blocks}<i class="lei-m-needle"></i></div>${zones}`;
  }

  function moveNeedle(m) {
    const {price, state} = m.selected.sim;
    let left = 0;
    for (const [i, seg] of m.intervals.entries()) {
      const button = m.segments[i];
      if (!button) return;
      const width = parseFloat(button.style.width);
      if (price < seg.hi - 1e-8 || (price <= seg.hi + 1e-8 && state === seg.state)) {
        left += width * clamp((price - seg.lo) / (seg.hi - seg.lo), 0, 1);
        break;
      }
      left += width;
    }
    m.needle.style.left = `clamp(2px, ${left}%, 100% - 2px)`;
  }

  function zeroMeter(value, max) {
    const width = clamp(Math.abs(value) / max * 50, 0, 50);
    return `<div class="lei-m-meter-zero" aria-hidden="true"><i class="lei-m-${value < 0 ? "danger" : "ok"}"
      style="left:${value < 0 ? 50 - width : 50}%;width:${width}%"></i></div>`;
  }

  function eventFeed(m) {
    const events = m.events.slice().reverse().map(e => `<div class="lei-m-event">
      <b class="lei-m-${e.name === "假突破" ? "danger" : "ok"}">${shortDay(e.day)} ${turnName(e.name)} ${fmt(e.price)}</b>
      <span>${e.name === "假突破" ? "峰" : "谷"} ${shortDay(e.pivot)} · 越界 ${shortDay(e.broken)}</span></div>`);
    const older = events.slice(5);
    return `<h3>近 60 日 · 2B 确认记录${term("turn_2b")}</h3>
      <div class="lei-m-events">${events.slice(0, 5).join("") || missing("暂无确认的 2B 反转。")}</div>
      ${older.length ? `<details class="lei-m-older"><summary>更早的 ${older.length} 条记录</summary>${older.join("")}</details>` : ""}`;
  }

  function consoleMarkup(m) {
    const quick = [-3, 0, 1, 3].map(n => `<button type="button" data-lei-preset="${n}">${
      (n === 0 ? "" : n > 0 ? "+" : "−") + Math.abs(n) + "%"}</button>`).join("");
    return `<div class="lei-m-block">
      <div class="lei-m-pair"><h3>${m.defense ? "10 日防守临界试算" : "推演控制台"}${term(m.defense ? "corridor" : "vol_mode")}</h3>
        <b class="lei-m-accent" data-lei-day-label></b></div>
      <div class="lei-m-buttons" role="group" aria-label="预演交易日">${[1, 5, 10].map(k =>
        `<button type="button" data-lei-day="${k}" ${selection(k, m.k)}>T+${k}</button>`).join("")}</div>
      ${m.defense ? "" : `<div class="lei-m-buttons" role="group" aria-label="震荡想定">${Object.entries(modes).map(([key, name]) =>
        `<button type="button" data-lei-vol-mode="${key}" ${selection(key, m.mode)}>${name}${key === "normal" ? " 20%" : ""}</button>`).join("")}</div>`}
      <div class="lei-m-buttons lei-m-quick" role="group" aria-label="快捷情景">${quick}
        <button type="button" data-lei-snap-lower>${m.defense ? "落到防守线" : "落到卖出线"}</button></div>
      <div class="lei-m-pair"><span>累计涨跌</span><b data-lei-price></b></div>
      <div class="lei-m-slider">−8%<input type="range" data-lei-range min="-8" max="8" step="0.1" value="0"
        aria-label="${m.symbol} 模拟累计涨跌幅">+8%</div>
    </div>
    <div class="lei-m-block" data-lei-output aria-live="polite">${diagnostic(m)}</div>
    ${m.defense ? "" : `<div class="lei-m-block"><div class="lei-m-pair"><h3>状态走廊${term("corridor")}</h3><b data-lei-pin></b></div>
      <div data-lei-zones></div><small>窄段已放大，点色段或盯盘价试算。</small></div>`}`;
  }

  const layers = [
    ...periods.map(n => ["ma" + n, n + "双线", "dual_ma", `MA/EMA ${n} · ${n} 日普通与指数均线`]),
    ["ma200", "MA200±2%", "ma200", "MA200 与 ±2% 策略走廊"],
    ["paint", "顺逆着色", "dual_ma", "按 20 日双线顺风/分歧/逆风给K线着色，关闭则按当日涨跌着色"],
    ["profile", "筹码分布", "vrvp", "成交量分布 · 主峰 POC 与 70% 价值区"],
    ["future", "未来抵扣", "deduction", "未来 10 日抵扣价与模拟路径"],
    ["vol", "波动率", "vol_mode", "20 日年化波动率副图"],
    ["marks", "2B反转", "turn_2b", "近 60 日 2B 确认 · 跌破收回（破底翻）与冲高回落（假突破）"]
  ];
  const activeLines = m => ["ma20", "ema20", "ma60", "ema60", "ma120", "ema120", "ma200"]
    .filter(key => m.layers[key.replace("ema", "ma")]);
  function legend(m) {
    const row = m.rows.at(-1);
    const item = (key, label, value) => `<span><i style="background:var(--lei-${key})"></i>${label} <b>${value}</b></span>`;
    const values = activeLines(m).map(key => item(key, key.toUpperCase(), fmt(row[key])));
    if (m.layers.profile) values.push(item("profile", "POC", fmt(m.profile.poc)));
    if (m.layers.marks) values.push(item("marks", "2B", m.events.length));
    return values.join("");
  }

  function layerTools(m) {
    return layers.filter(([key]) => key !== "marks" || m.defense).map(([key, label, help, title]) => {
      const unavailable = (key === "profile" && !(m.profile?.width > 0 && m.profile.volumes?.length)) ||
        (key === "paint" && !m.rows[0].open);
      const guard = key === "ma200" && m.defense;
      return `<span><button type="button" data-lei-layer="${key}" ${selection(m.layers[key], true)}
        title="${guard ? "MA200 与 −2% 防守线" : title}" ${unavailable ? "disabled" : ""}
        style="--swatch:var(--lei-${key})">${guard ? "MA200防守" : label}</button>${term(help)}</span>`;
    }).join("");
  }

  const observe = `<div class="lei-m-boundary">仅作单笔微择时参考，不改动方案 A2 主节奏</div>`;
  const block = html => `<div class="lei-m-block">${html}</div>`;
  const models = new WeakMap();

  function modelFor(node, symbol) {
    const radar = node.radar[symbol];
    let m = models.get(radar);
    if (!m || m.node !== node) {
      m = makeModel(node, symbol);
      project(m);
      m.flatBudget = m.projection[4].budget;
      models.set(radar, m);
    }
    return m;
  }

  function terminal(snapshot, symbol) {
    const node = snapshot?.lei_radar, defense = symbol === "QQQM";
    const id = defense ? "lei-m-terrain-b1" : "lei-m-radar-a";
    const start = `<section class="lei-m-card" id="${id}" data-lei-symbol="${symbol}">`;
    const boundary = defense ? chip("纯观察 · 不改方案 A2", "readonly") : "";
    if (!ready(node?.radar?.[symbol])) {
      return `${start}<div class="lei-m-head"><h2>${symbol} ${defense ? "地形 · POC" : "V3.2 模拟"}</h2>${teachButton()}</div>
        ${boundary}${defense ? observe : ""}${missing("原生收盘日线不足，预演暂不可用。")}</section>`;
    }
    const m = modelFor(node, symbol), {radar: {today: t, history}, rows, terrain} = m;
    const change = distance(t.price, history.at(-2));
    const status = defense ? boundary : chip("收盘 · " + t.state, tone(t.state));
    const tools = ["log", "linear"].map(key => `<button type="button" data-lei-scale="${key}"
      ${selection(key, m.scale)}>${key === "log" ? "对数" : "线性"}</button>`).join("");
    return `${start}
      <div class="lei-m-head">
        <h2>${symbol} · ${defense ? "单笔地形" : "抵扣推演"}</h2>
        <div class="lei-m-actions">${tools}${teachButton()}</div>
        <div class="lei-m-quote"><strong>${fmt(t.price)}</strong><b class="lei-m-${change < 0 ? "danger" : "ok"}">${signed(change)}</b>
          <small>${shortDay(t.date)} 收盘</small>${status}</div>
      </div>
      ${defense ? observe : ""}
      ${advisor(m, snapshot)}
      <div data-lei-coach>${teachEnabled ? `<div class="lei-m-coach">${coach(m)}</div>` : ""}</div>
      <div class="lei-m-tools">${layerTools(m)}</div>
      <div class="lei-m-legend">${legend(m)}</div>
      <div class="lei-m-plot">
        <canvas class="lei-m-main-canvas" aria-label="${symbol} 日线、均线、筹码与波动率"></canvas>
        <canvas class="lei-m-cross-canvas" tabindex="0" aria-label="轻触、横划或用左右键逐日查看，回车选择未来交易日，Esc 清除"></canvas>
        <div class="lei-m-hud lei-m-tooltip" hidden></div>
      </div>
      <div class="lei-m-caption"><span>${rows.length} 日${rows[0].open ? " K 线" : "收盘折线"} · ${defense ? "仅观察" : "周检锁定"}</span>
        <span>横划读数 · 点未来列试算</span></div>
      ${defense ? block(water(terrain)) + block(masses(m)) + block(eventFeed(m)) + consoleMarkup(m) :
        consoleMarkup(m) + block(masses(m) + clocks(terrain?.clock))}
      ${calendar(m)}
    </section>`;
  }

  function renderSimulatorCard(snapshot) {
    return terminal(snapshot, "QQQ");
  }

  function renderTerrainCard(snapshot) {
    return terminal(snapshot, "QQQM");
  }

  function renderMacroPanelCard(snapshot) {
    const panel = snapshot?.lei_radar?.macro_panel || {};
    const cards = panel.cards || {};
    const names = {DXY: "美元指数", US10Y: "10Y 美债", spread: "10Y−3M 利差", oil: "油金比", copper: "铜金比"};
    const rows = Object.entries(names).map(([key, title]) => {
      const c = cards[key], rate = key === "US10Y" || key === "spread";
      const name = `<h3>${title}${term("macro_" + key)}</h3>`;
      if (!finite(c?.value)) return `<div>${name}${missing("暂缺读数")}</div>`;
      const max = Math.max(Math.abs(c.change20 || 0), Math.abs(c.change60 || 0), .001);
      const delta = (days, v) => `<div class="lei-m-delta">${days} 日${zeroMeter(v, max)}
        <b class="lei-m-${v > 0 ? "ok" : v < 0 ? "danger" : "muted"}">${finite(v) ?
          (v > 0 ? "+" : "") + fmt(rate ? v * 100 : v) + (rate ? " bp" : "%") : "—"}</b></div>`;
      const digits = key === "oil" ? 5 : key === "copper" ? 6 : rate ? 3 : 2;
      return `<div><div class="lei-m-pair">${name}<small>${shortDay(c.date)}</small></div>
        <strong>${fmt(c.value, digits)}${key === "US10Y" ? "%" : key === "spread" ? " 个百分点" : ""}</strong>
        <p>${rate || key === "DXY" ? 20 : 60} 日 · ${esc(c.label)}</p>
        ${delta(20, c.change20)}${delta(60, c.change60)}
        ${meter(c.percentile, "accent")}<small>历史分位 ${pct(c.percentile)}${c.n ? ` · ${esc(c.n)} 日` : ""}</small></div>`;
    }).join("");
    const high = cards.DXY?.percentile >= 80 && cards.US10Y?.percentile >= 80;
    const summary = panel.divergence ? `同步背离 · 美元与长债利率走高，利差收窄或倒挂，QQQ 近 20 日仍上涨 ${pct(panel.qqq20)}。` :
      !panel.synced ? "同日数据不足，背离待核对。" :
      `尚未触发背离 · ${high ? "美元和 10Y 利率均在历史高分位。" : `QQQ 同期 ${signed(panel.qqq20)}。`}`;
    const old = Object.values(panel.sources || {}).includes("stale");
    return `<section class="lei-m-card" id="lei-m-macro">
      <div class="lei-m-head"><div><h2>宏观流动性 · 五项观察</h2>
        <small>${old ? "部分沿用旧缓存 · " : ""}同步核对 ${esc(panel.synced || "待确认")}</small></div>${teachButton()}</div>
      <div class="lei-m-verdict lei-m-${panel.divergence ? "danger" : high ? "warn" : "accent"}">${summary}</div>
      <div class="lei-m-macro-grid">${rows}</div>
      <div class="lei-m-caption">仅供观察，主门禁仍以 BAA10Y/NFCI 信用双灯为准。利率变化以基点计，100 bp 为 1 个百分点。</div>
    </section>`;
  }

  function context(canvas, w, h) {
    const ctx = canvas?.getContext?.("2d");
    if (!ctx) return null;
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(w * ratio), height = Math.round(h * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.setTransform(width / w, 0, 0, height / h, 0, 0);
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.clearRect(0, 0, w, h);
    return ctx;
  }

  function palette(canvas) {
    const style = window.getComputedStyle(canvas);
    const keys = ["base", "ink", "muted", "rule", "aqua", "up", "dn", "gold", "blue", "black", "gray", "edge",
      "peak", "mass", "dim", "ma20", "ema20", "ma60", "ema60", "ma120", "ema120", "ma200", "mono",
      "cross-bg", "cross-ink"];
    return Object.fromEntries(keys.map(key => [key, style.getPropertyValue("--lei-" + key).trim()]));
  }

  function line(g, x1, y1, x2, y2, color, width = 1, dash = []) {
    g.strokeStyle = color;
    g.lineWidth = width;
    g.setLineDash(dash);
    g.beginPath();
    g.moveTo(x1, y1);
    g.lineTo(x2, y2);
    g.stroke();
  }

  function path(g, rows, get, x, y, color, width = 1.2, dash = []) {
    let active = false;
    g.beginPath();
    g.strokeStyle = color;
    g.lineWidth = width;
    g.setLineDash(dash);
    rows.forEach((r, i) => {
      const v = get(r);
      if (!finite(v)) { active = false; return; }
      if (active) g.lineTo(x(i), y(v));
      else g.moveTo(x(i), y(v));
      active = true;
    });
    g.stroke();
  }

  function rect(g, left, top, w, h, color, opacity = 1) {
    g.fillStyle = color;
    g.globalAlpha = opacity;
    g.fillRect(left, top, w, h);
    g.globalAlpha = 1;
  }

  function dot(g, x, y, color, radius = 2) {
    g.beginPath();
    g.arc(x, y, radius, 0, 2 * Math.PI);
    g.fillStyle = color;
    g.fill();
  }

  function label(g, text, x, y, color, align = "left", halo) {
    g.textAlign = align;
    if (halo) {
      g.lineWidth = 3;
      g.strokeStyle = halo;
      g.setLineDash([]);
      g.strokeText(text, x, y);
    }
    g.fillStyle = color;
    g.fillText(text, x, y);
  }

  function tag(g, text, left, y, w, bg, fg) {
    g.beginPath();
    g.fillStyle = bg;
    if (typeof g.roundRect === "function") g.roundRect(left, y - 9, w, 18, 6);
    else g.rect(left, y - 9, w, 18);
    g.fill();
    label(g, text, left + w / 2, y, fg, "center");
  }

  // Both canvases and hit testing share these transforms. Projection columns
  // are enlarged so the final ten sessions remain individually selectable.
  function geometry(m, w, h) {
    const {rows, layers: on, projection, threshold} = m;
    const small = w < 610, L = small ? 7 : 14, R = w - (small ? 51 : 64);
    const top = 19, floor = h - 25, volTop = on.vol ? floor - (small ? 62 : 78) : h;
    const volumeEnd = on.vol ? volTop - 27 : floor;
    const bottom = volumeEnd - (rows[0].open ? small ? 32 : 42 : 10);
    const profileW = on.profile ? (R - L) * .14 : 0;
    const end = R - profileW - (profileW ? 5 : 0);
    const fw = on.future ? Math.min((end - L) * .34, Math.max(small ? 76 : 118, (end - L) * .14)) : 0;
    const split = end - fw, dx = (split - L) / rows.length, step = fw / 10;
    const last = rows.length - 1, count = rows.length + (on.future ? 10 : 0);
    const x = i => i <= last ? L + dx * (i + .5) : split + step * (i - last - .5);
    const index = px => px < split || !on.future ? clamp(Math.floor((px - L) / dx), 0, last) :
      last + 1 + clamp(Math.floor((px - split) / step), 0, 9);
    const lines = activeLines(m), limits = [];
    for (const row of rows) {
      limits.push(row.low, row.high);
      for (const key of lines) if (row[key] > 0) limits.push(row[key]);
      if (on.ma200 && row.lower) limits.push(row.lower, m.defense ? row.ma200 : row.upper);
    }
    if (on.profile) limits.push(m.profile.low, m.profile.high);
    if (on.future) for (const f of projection) {
      limits.push(f.sim.price, f.old20, f.old200);
      if (on.ma200) limits.push(f.lower, m.defense ? f.defense_last_cent : f.upper);
    }
    const values = limits.filter(v => finite(v) && v > 0);
    const log = m.scale === "log", projectY = log ? Math.log : v => v, inverse = log ? Math.exp : v => v;
    const max = projectY(Math.max(...values)), min = projectY(Math.min(...values));
    const pad = (max - min || Math.abs(max) * .02 || .02) * .085;
    const span = max - min + 2 * pad;
    const y = v => top + (max + pad - projectY(v)) / span * (bottom - top);
    const priceAt = py => inverse(max + pad - (py - top) / (bottom - top) * span);
    const volMax = Math.max(threshold * 1.22, ...rows.map(r => r.vol || 0),
      ...(on.future ? projection.map(f => f.sim.vol) : [])) * 1.06;
    const vy = v => floor - v / volMax * (floor - volTop);
    const volAt = py => (floor - py) / (floor - volTop) * volMax;
    return {w, h, small, L, R, end, split, top, floor, volTop, volumeEnd, bottom, profileW, dx, step,
      last, count, x, y, vy, index, priceAt, volAt, lines, rightTicks: [], dateTicks: []};
  }

  function axes(g, m, a, c) {
    const {w, h, small, L, R, top, bottom, volumeEnd, volTop, floor, x, y, split, end, priceAt, step, last} = a;
    const {layers: on, rows, k} = m;
    const spot = y(m.radar.today.price);
    const poc = on.profile && y(m.profile.poc);
    // Offset the POC tag only. Its dashed line stays on the real price.
    let peakTag = poc;
    if (on.profile && Math.abs(spot - poc) < 21) {
      const dy = poc < spot ? -21 : 21;
      peakTag = spot + dy;
      if (peakTag < top - 5 || peakTag > bottom + 5) peakTag = spot - dy;
    }
    a.rightTicks.push(spot);
    if (on.profile) a.rightTicks.push(peakTag);
    const dateTick = (text, tx, align = "center") => {
      const width = g.measureText?.(text)?.width || text.length * 7;
      const left = align === "left" ? tx : tx - width / 2;
      a.dateTicks.push([left - 2, left + width + 2]);
      label(g, text, tx, h - 11, c.muted, align);
    };
    const ticks = small ? 5 : 6;
    for (let i = 0; i <= ticks; i++) {
      const py = top + i / ticks * (bottom - top);
      line(g, L, py, R, py, c.rule, .8);
      if (a.rightTicks.every(tick => Math.abs(py - tick) > 20)) {
        a.rightTicks.push(py);
        label(g, fmt(priceAt(py)), w - 6, py, c.muted, "right");
      }
    }
    const every = Math.ceil(rows.length / Math.max(2, Math.floor((split - L) / (small ? 68 : 90))));
    for (let i = 0; i < rows.length; i += every) {
      if (x(i) > split - 25) break;
      line(g, x(i), top, x(i), volumeEnd, c.rule, .75);
      if (on.vol) line(g, x(i), volTop, x(i), floor, c.rule, .75);
      const day = rows[i].day;
      dateTick(small && day.length === 10 ? day.slice(2, 7) : day.slice(0, 7), x(i), i ? "center" : "left");
    }
    label(g, m.symbol + " · " + (m.scale === "log" ? "对数" : "线性"), L, 9, c.muted);
    if (on.future) {
      rect(g, split, top, end - split, volumeEnd - top, c.blue, .045);
      for (const [start, stop] of on.vol ? [[top, volumeEnd], [volTop, floor]] : [[top, volumeEnd]]) {
        rect(g, x(last + k) - step / 2, start, step, stop - start, c.aqua, .14);
        line(g, split, start, split, stop, c.muted, 1, [3, 4]);
      }
      if (split - L > 120) label(g, "已收盘", split - 6, 9, c.muted, "right");
      label(g, "+10日预演", (split + end) / 2, 9, c.aqua, "center");
      for (const d of [1, 5, 10]) dateTick("+" + d, x(last + d));
      label(g, "T+" + k, clamp(x(last + k), split + 14, end - 14), volumeEnd - 9, c.aqua, "center");
    }
    if (on.profile) {
      const p = m.profile, max = Math.max(...p.volumes) || 1;
      rect(g, R - a.profileW, y(p.vah), a.profileW, y(p.val) - y(p.vah), c.peak, .11);
      p.volumes.forEach((mass, i) => {
        const low = p.low + i * p.width, high = low + p.width, center = (high + low) / 2;
        const width = a.profileW * mass / max;
        const shade = mass === max ? c.peak : center >= p.val && center <= p.vah ? c.mass : c.dim;
        rect(g, R - width, y(high) + .35, width, Math.max(.6, y(low) - y(high) - .7), shade);
      });
      line(g, L, poc, R, poc, c.peak, 1, [4, 4]);
      if (peakTag !== poc) line(g, R - 6, poc, R + 2, peakTag, c.peak);
      tag(g, fmt(p.poc), R + 2, peakTag, w - R - 4, c.peak, c.base);
      label(g, small ? "POC" : "筹码 · 70%", R - a.profileW / 2, volumeEnd - 9, c.mass, "center");
    }
    return spot;
  }

  function drawBand(g, m, a, c) {
    const {rows, projection, layers, defense} = m, {x, y} = a;
    const data = layers.future ? rows.concat(projection) : rows;
    const first = data.findIndex(r => r.lower > 0);
    if (first < 0) return;
    if (!defense) {
      g.beginPath();
      for (let i = first; i < data.length; i++) g.lineTo(x(i), y(data[i].upper));
      for (let i = data.length - 1; i >= first; i--) g.lineTo(x(i), y(data[i].lower));
      g.closePath();
      g.fillStyle = c.ma200;
      g.globalAlpha = .075;
      g.fill();
      g.globalAlpha = .78;
      path(g, data, r => r.upper, x, y, c.ma200, 1, [4, 3]);
    }
    path(g, data, r => defense ? r.defense_last_cent ?? r.lower : r.lower, x, y, c.dn, 1.15);
    g.globalAlpha = 1;
  }

  function drawHistory(g, m, a, c) {
    const {x, y, dx, volumeEnd, bottom, lines} = a, {rows, layers: on} = m;
    if (!rows[0].open) {
      path(g, rows, r => r.close, x, y, c.ink, 1.6);
    } else {
      const width = clamp(dx * .75, .48, 12), peak = Math.max(1, ...rows.map(r => r.volume));
      rows.forEach((r, i) => {
        const black = on.paint && r.color === "黑";
        const color = on.paint ? (black ? c.edge : r.color === "绿" ? c.up : c.gray) : r.close >= r.open ? c.up : c.dn;
        const tx = x(i), top = y(Math.max(r.open, r.close)), height = Math.max(1, Math.abs(y(r.open) - y(r.close)));
        line(g, tx, y(r.high), tx, y(r.low), color, Math.min(1, dx * .84));
        rect(g, tx - width / 2, top, width, height, black ? c.black : color);
        if (black) {
          g.strokeStyle = c.edge;
          g.lineWidth = Math.min(.7, width / 3);
          g.strokeRect(tx - width / 2, top, width, height);
        }
        const vh = (volumeEnd - bottom - 8) * r.volume / peak;
        rect(g, tx - width / 2, volumeEnd - vh, width, vh, color, .44);
      });
    }
    for (const key of lines) path(g, rows, b => b[key], x, y, c[key], key.startsWith("ema") ? 1.15 : 1);
    if (!on.marks) return;
    // On a phone, label only the latest confirmation in each direction.
    const latest = new Map();
    for (const e of m.events) {
      const i = rows.findIndex(r => r.day === e.day);
      if (i < 0) continue;
      const upper = e.name === "假突破", sign = upper ? -1 : 1, color = upper ? c.dn : c.up;
      const tx = x(i), ty = y(upper ? rows[i].high : rows[i].low) + sign * 10;
      g.beginPath();
      g.moveTo(tx, ty - 4);
      g.lineTo(tx + 4, ty);
      g.lineTo(tx, ty + 4);
      g.lineTo(tx - 4, ty);
      g.closePath();
      g.fillStyle = color;
      g.fill();
      g.strokeStyle = c.base;
      g.lineWidth = .9;
      g.setLineDash([]);
      g.stroke();
      latest.set(e.name, {tx, ty, sign, color});
    }
    for (const [name, {tx, ty, sign, color}] of latest) {
      const half = 23, center = clamp(tx, a.L + half, a.split - half - 2);
      const near = rows.slice(a.index(center - half), a.index(center + half) + 1);
      const edge = Math.max(...near.map(r => sign * y(sign < 0 ? r.high : r.low)));
      const target = clamp(sign * Math.max(edge + 9, sign * ty + 11), a.top + 4, bottom);
      label(g, turnName(name, true), center, target, color, "center", c.base);
    }
  }

  function drawProjection(g, m, a, c, shade) {
    const {x, y, last, split, bottom} = a, {projection, k, selected: {sim}} = m;
    const fx = i => x(last + i + 1);
    for (const n of [20, 200]) {
      const field = "old" + n, color = n === 20 ? c.ma20 : c.ma200;
      const i = last - n + k, tx = x(i), ty = y(m.selected[field]);
      if (i >= 0) {
        g.globalAlpha = .65;
        line(g, tx, ty, fx(k - 1), ty, color, 1, [4, 4]);
        line(g, tx, ty, tx, bottom, color, 1, [2, 4]);
        g.globalAlpha = 1;
        dot(g, tx, ty, color, 3.1);
        label(g, String(n), Math.min(tx, split - 9), bottom + 4, color, "center");
      }
      path(g, projection, f => f[field], fx, y, color, 1.15);
      projection.forEach((f, j) => dot(g, fx(j), y(f[field]), color, f.k === k ? 2.9 : 1.45));
    }
    const px = x(last + k), py = y(sim.price);
    const prices = Array.from({length: k + 1}, (_, i) => m.radar.today.price * (1 + m.shock * i / k / 100));
    path(g, prices, v => v, i => x(last + i), y, shade, 1.8, [4, 3]);
    dot(g, px, py, c.base, 5.6);
    dot(g, px, py, shade, 4.2);
  }

  function drawVol(g, m, a, c, shade) {
    const {L, R, w, floor, volTop, x, vy, last, volumeEnd} = a;
    const {threshold, rows, radar, projection, k} = m;
    const red = vy(threshold);
    line(g, L, volumeEnd + 3, R, volumeEnd + 3, c.rule);
    rect(g, L, volTop, R - L, red - volTop, c.dn, .075);
    for (const value of [0, threshold, threshold / 2]) {
      if (value === threshold / 2 && floor - vy(value) < 14) continue;
      const py = vy(value), color = value === threshold ? c.dn : c.muted;
      line(g, L, py, R, py, value === threshold ? c.dn : c.rule, 1, value ? [4, 3] : []);
      a.rightTicks.push(py);
      label(g, value + "%", w - 7, py, color, "right");
    }
    const heading = `20日年化 ${fmtVolDisplay(radar.today.vol, threshold)}`;
    label(g, heading, L, volTop - 13, c.ink);
    label(g, `${m.defense ? "参考" : "熔断"} ${threshold}%`, L + 110, volTop - 13, c.dn);
    if (m.layers.future) {
      label(g, `同幅 T+${k} ${fmtVolDisplay(m.selected.sim.vol, threshold)}`, w - 6, volTop - 13, shade, "right");
    }
    path(g, rows, r => r.vol, x, vy, c.blue, 1.5);
    if (m.layers.future) {
      const extension = [rows.at(-1).vol, ...projection.map(f => f.sim.vol)];
      path(g, extension, v => v, i => x(last + i), vy, c.blue, 1.5, [4, 2]);
      dot(g, x(last + k), vy(extension[k]), extension[k] >= threshold ? c.dn : c.up, 3.5);
    }
  }

  function drawChart(m) {
    const {canvas, cross, layers: on, radar, selected: {sim}} = m;
    if (!canvas) return;
    const {clientWidth: w, clientHeight: h} = canvas;
    if (w < 135 || h < 150) return;
    const g = context(canvas, w, h);
    if (!g) return;
    const c = palette(canvas), a = geometry(m, w, h);
    m.chart = a;
    a.colors = c;
    a.overlay = context(cross, w, h);
    g.font = `${a.small ? 10 : 11}px ${c.mono}`;
    if (a.overlay) a.overlay.font = g.font;
    rect(g, 0, 0, w, h, c.base);
    const spot = axes(g, m, a, c);
    if (on.ma200) drawBand(g, m, a, c);
    drawHistory(g, m, a, c);
    const shade = m.defense ? (sim.defense ? c.dn : c.up) : (sim.start ? c.up : sim.keep ? c.gold : c.dn);
    if (on.future) drawProjection(g, m, a, c, shade);
    line(g, a.L, spot, a.R, spot, c.ink, .9, [2, 4]);
    tag(g, fmt(radar.today.price), a.R + 2, spot, w - a.R - 4, c.ink, c.base);
    if (on.vol) drawVol(g, m, a, c, sim.vol >= m.threshold ? c.dn : c.blue);
    if (m.cursor) hover(m, m.cursor.i, m.cursor.py, true);
  }

  function tooltip(m, i) {
    const r = m.rows[i];
    if (r) {
      const event = m.events.find(e => e.day === r.day);
      const title = direction(r.color)[0];
      const quotes = r.open
        ? pair("开 / 高", `${fmt(r.open)} / ${fmt(r.high)}`) + pair("低 / 收", `${fmt(r.low)} / ${fmt(r.close)}`)
        : pair("收盘", fmt(r.close));
      return pair(esc(r.day), title + " " + signed(r.change)) + quotes +
        (event ? pair("2B " + turnName(event.name), fmt(event.price)) : "") +
        pair("MA20 / 60 / 120", periods.map(n => fmt(r["ma" + n])).join(" · ")) +
        pair("EMA20 / 60 / 120", periods.map(n => fmt(r["ema" + n])).join(" · ")) +
        pair("MA200 / 20日波动", fmt(r.ma200) + " / " + fmtVolDisplay(r.vol, m.threshold));
    }
    const f = m.projection[i - m.rows.length], s = f.sim;
    return pair(`T+${f.k} · ${esc(f.day)}`, m.defense ? defenseLabel(s) : s.state) +
      pair("模拟价 / 20日波动", fmt(s.price) + " / " + fmtVolDisplay(s.vol, m.threshold)) +
      pair(m.defense ? "下界 / 防守末价" : "−2% 卖出线 / 上界", fmt(f.lower) + " / " + fmt(m.defense ? f.defense_last_cent : f.upper)) +
      pair("移出 20 / 200 日", fmt(f.old20) + " / " + fmt(f.old200)) +
      pair("旧涨跌 / 日均余量", signed(f.drop) + " / " + f.budget);
  }

  function clearCross(m) {
    m.cursor = null;
    const a = m.chart;
    a?.overlay?.clearRect(0, 0, a.w, a.h);
    if (m.tip) m.tip.hidden = true;
  }

  function hover(m, index, py, force = false) {
    const a = m.chart, tip = m.tip;
    if (!a?.overlay || !tip) return;
    const {overlay: g, colors: c, x, y, vy, last, top, bottom, L, R, w, h, floor, volTop} = a;
    const i = clamp(index, 0, a.count - 1), r = m.rows[i], f = m.projection[i - last - 1];
    const price = r ? r.close : f.sim.price, vol = r ? r.vol : f.sim.vol;
    const tx = x(i), sub = m.layers.vol && py >= volTop;
    const ty = sub ? clamp(py, volTop, floor) : clamp(py ?? y(price), top, bottom);
    const day = r ? r.day : `T+${f.k} ${shortDay(f.day)}`;
    g.clearRect(0, 0, w, h);
    line(g, tx, top, tx, floor, c.muted, 1, [4, 4]);
    line(g, L, ty, R, ty, c.muted, 1, [4, 4]);
    dot(g, tx, y(price), c.ink, 3.7);
    if (m.layers.vol && finite(vol)) dot(g, tx, vy(vol), c.blue, 3.4);
    // Mask each colliding tick in full on the overlay, including the part outside the live tag.
    const left = clamp(tx - 45, 0, R - 90);
    for (const tick of a.rightTicks) {
      if (Math.abs(ty - tick) <= 20) rect(g, R, Math.floor(tick) - 10, w - R, 21, c.base);
    }
    for (const [start, end] of a.dateTicks) {
      if (start <= left + 90 && end >= left) rect(g, start, h - 22, end - start, 22, c.base);
    }
    const bg = c["cross-bg"], ink = c["cross-ink"];
    tag(g, sub ? fmtVolDisplay(a.volAt(ty), m.threshold) : fmt(a.priceAt(ty)), R + 2, ty, w - R - 4, bg, ink);
    tag(g, day, left, h - 12, 90, bg, ink);
    if (force || i !== m.cursor?.i) {
      tip.innerHTML = tooltip(m, i);
      tip.hidden = false;
    }
    // The HUD stays out of the live price axis and avoids the finger.
    tip.classList.toggle("lei-m-below", ty < h * .43);
    m.cursor = {i, py};
  }

  function bindChart(m, select) {
    const {host} = m;
    m.canvas = pick(host, ".lei-m-main-canvas");
    m.cross = pick(host, ".lei-m-cross-canvas");
    m.tip = pick(host, ".lei-m-hud");
    if (window.ResizeObserver && m.canvas) {
      m.resize = new window.ResizeObserver(() => drawChart(m));
      m.resize.observe(m.canvas);
    }
    const cross = m.cross;
    if (!cross) return;
    const point = e => {
      const rect = cross.getBoundingClientRect(), a = m.chart;
      const px = (e.clientX - rect.left) * a.w / rect.width;
      return {i: px >= a.end ? a.last : a.index(px), py: (e.clientY - rect.top) * a.h / rect.height};
    };
    let pending, frame, startX, dragged;
    const cancel = () => {
      if (frame != null) window.cancelAnimationFrame?.(frame);
      frame = null;
    };
    const flush = () => {
      frame = null;
      if (!m.chart || !pending) return;
      const {i, py} = point(pending);
      hover(m, i, py);
    };
    cross.onpointermove = cross.onpointerdown = e => {
      if (e.type === "pointerdown") {
        startX = e.clientX;
        dragged = false;
        cross.focus({preventScroll: true});
      } else if (e.buttons && Math.abs(e.clientX - startX) > 5) {
        dragged = true;
      }
      pending = e;
      if (frame != null) return;
      if (window.requestAnimationFrame) frame = window.requestAnimationFrame(flush);
      else flush();
    };
    cross.onpointerleave = e => {
      if (e.pointerType === "mouse") cross.onblur();
    };
    cross.onpointercancel = cross.onblur = () => {
      cancel();
      clearCross(m);
    };
    cross.onclick = e => {
      if (!m.chart || dragged) return;
      cancel();
      const {i, py} = point(e);
      hover(m, i, py);
      if (i > m.chart.last) select(i - m.chart.last);
    };
    cross.onkeydown = e => {
      if (!m.chart) return;
      cancel();
      const i = m.cursor?.i ?? m.chart.last;
      if (e.key === "Escape") clearCross(m);
      else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        hover(m, i + (e.key === "ArrowLeft" ? -1 : 1));
      } else if ((e.key === "Enter" || e.key === " ") && i > m.chart.last) {
        e.preventDefault();
        select(i - m.chart.last);
      } else return;
      e.stopPropagation?.();
    };
    m.cancel = cancel;
  }

  function markButtons(host, selector, active) {
    for (const button of all(host, selector)) button.setAttribute("aria-pressed", String(active(button.dataset)));
  }

  function activate(e) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.currentTarget.click();
    }
  }

  function bindTerminal(m) {
    const {host, defense} = m;
    if (!defense) bindOdds(m);
    const range = pick(host, "[data-lei-range]");
    const rows = all(host, "[data-lei-row-day]");
    const jump = shock => {
      m.shock = shock;
      if (range) range.value = clamp(shock, -8, 8).toFixed(1);
      update();
    };
    function update() {
      const previous = m.intervalKey;
      project(m);
      const {k, shock, selected: {day, sim: s}} = m;
      markButtons(host, "[data-lei-day]", d => +d.leiDay === k);
      markButtons(host, "[data-lei-vol-mode]", d => d.leiVolMode === m.mode);
      markButtons(host, "[data-lei-preset]", d => +d.leiPreset === shock);
      for (const row of rows) {
        const active = +row.dataset.leiRowDay === k;
        row.classList.toggle("is-selected", active);
        row.setAttribute("aria-current", String(active));
      }
      all(host, "[data-lei-budget]").forEach((el, i) => { el.textContent = m.projection[i].budget; });
      fill(host, "[data-lei-day-label]", `T+${k} · ${esc(day)}`);
      fill(host, "[data-lei-price]", `${signed(shock)} → ${fmt(s.price)}${Math.abs(shock) > 8 ? "（超滑块范围）" : ""}`);
      fill(host, "[data-lei-output]", diagnostic(m));
      if (teachEnabled) fill(host, ".lei-m-coach", coach(m));
      if (!defense) {
        if (previous !== m.intervalKey || !m.segments) {
          fill(host, "[data-lei-zones]", corridor(m));
          m.segments = all(host, ".lei-m-seg");
          m.needle = pick(host, ".lei-m-needle");
          for (const btn of all(host, "[data-lei-jump-shock]")) {
            btn.onclick = () => jump(+btn.dataset.leiJumpShock);
            if (btn.matches('[role="button"]')) btn.onkeydown = activate;
          }
        }
        if (m.needle) moveNeedle(m);
        fill(host, "[data-lei-pin]", Math.abs(shock) > 8 ? "超出 ±8%" : `指针 ${fmt(s.price)}`);
        if (m.needle) m.needle.hidden = Math.abs(shock) > 8;
      }
      drawChart(m);
    }
    const select = k => {
      if (!(k >= 1 && k <= 10)) return;
      m.k = k;
      update();
    };
    if (range) {
      range.value = clamp(m.shock, -8, 8).toFixed(1);
      range.oninput = () => jump(Number(range.value));
    }
    for (const btn of all(host, "[data-lei-day]")) btn.onclick = () => select(+btn.dataset.leiDay);
    for (const row of rows) {
      row.onclick = () => select(+row.dataset.leiRowDay);
      row.onkeydown = activate;
    }
    for (const btn of all(host, "[data-lei-vol-mode]")) btn.onclick = () => {
      m.mode = btn.dataset.leiVolMode;
      update();
    };
    for (const btn of all(host, "[data-lei-preset]")) btn.onclick = () => jump(+btn.dataset.leiPreset);
    const snap = pick(host, "[data-lei-snap-lower]");
    if (snap) snap.onclick = () => {
      const f = m.future[m.k - 1], ref = m.radar.today.price;
      if (defense) return jump(distance(f.defense_last_cent ?? f.lower, ref));
      // A price-to-percent round trip may land one ULP below the inclusive boundary.
      let target = f.lower;
      const s = simulateMode(m.radar, m.k, distance(target, ref), m.mode);
      if (s.price < s.lower && s.lower - s.price <= 4 * Number.EPSILON * target) {
        target = s.lower + Number.EPSILON * target;
      }
      jump(distance(target, ref));
    };
    for (const btn of all(host, "[data-lei-layer]")) btn.onclick = () => {
      const key = btn.dataset.leiLayer;
      btn.setAttribute("aria-pressed", String(m.layers[key] = !m.layers[key]));
      fill(host, ".lei-m-legend", legend(m));
      clearCross(m);
      drawChart(m);
    };
    for (const btn of all(host, "[data-lei-scale]")) btn.onclick = () => {
      m.scale = btn.dataset.leiScale;
      markButtons(host, "[data-lei-scale]", d => d.leiScale === m.scale);
      drawChart(m);
    };
    bindChart(m, select);
    update();
  }

  const active = new Set();
  function redraw() {
    for (const m of active) drawChart(m);
  }

  if (typeof document !== "undefined") {
    if (window.MutationObserver) {
      new MutationObserver(redraw).observe(document.documentElement, {attributes: true, attributeFilter: ["data-theme"]});
    }
    window.addEventListener("resize", redraw);
  }

  function toggleTeaching(root) {
    closeWord();
    teachEnabled = !teachEnabled;
    markButtons(root, "[data-lei-teach]", () => teachEnabled);
    for (const slot of all(root, "[data-lei-help]")) slot.innerHTML = badge(slot.dataset.leiHelp);
    for (const m of active) {
      fill(m.host, "[data-lei-coach]", teachEnabled ? `<div class="lei-m-coach">${coach(m)}</div>` : "");
    }
  }

  function mountInteractions(root, snapshot) {
    closeWord();
    // The host replaces app-content on each tab change. Release all detached nodes.
    for (const m of active) {
      m.resize?.disconnect();
      m.cancel?.();
      m.resize = m.cancel = m.host = m.canvas = m.cross = m.tip = null;
      m.chart = m.cursor = m.needle = m.segments = null;
    }
    active.clear();
    if (!root) return;
    for (const host of all(root, ".lei-m-card")) {
      host.onclick = e => {
        const button = e.target.closest("[data-lei-help]")?.querySelector("[data-lei-term]");
        if (button) showWord(button);
        if (e.target.closest("[data-lei-teach]")) toggleTeaching(root);
      };
      const symbol = host.dataset.leiSymbol;
      if (!symbol || !pick(host, ".lei-m-plot")) continue;
      const m = modelFor(snapshot.lei_radar, symbol);
      m.host = host;
      // The selected ETF is known only after the parent view has mounted.
      const instrument = pick(root, '[data-v32-sym][aria-pressed="true"]')?.dataset.v32Sym;
      if (!m.defense && instrument && instrument !== "QQQ" && pick(host, ".lei-m-advisor")) {
        pick(host, ".lei-m-advisor").outerHTML = advisor(m, snapshot, instrument);
      }
      active.add(m);
      bindTerminal(m);
    }
  }

  window.wealthMobileLei = {
    simulate,
    simulateMode,
    renderSpringCard,
    renderSimulatorCard,
    renderTerrainCard,
    renderMacroPanelCard,
    mountInteractions,
  };
})();
