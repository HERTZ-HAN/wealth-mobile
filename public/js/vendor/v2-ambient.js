"use strict";

(() => {
  const AMBIENT_STORAGE_KEY = "wg_ambient_mode";
  const SOUND_STORAGE_KEY = "wg_casino_sound";
  const SVG_NS = "http://www.w3.org/2000/svg";
  const VALID_MODES = ["calm", "vivid", "casino"];

  const nyPartsFmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  const bjPartsFmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  const WEEKDAY_IDX = {Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6};

  function normalizeAmbientMode(raw) {
    return VALID_MODES.includes(raw) ? raw : "vivid";
  }

  function extractClock(fmt, ms) {
    const parts = fmt.formatToParts(new Date(ms));
    let wd = 0, hr = 0, min = 0;
    for (const p of parts) {
      if (p.type === "weekday") wd = WEEKDAY_IDX[p.value] ?? 0;
      else if (p.type === "hour") hr = Number(p.value) % 24;
      else if (p.type === "minute") min = Number(p.value);
    }
    return {wd, hr, min, totalMins: hr * 60 + min};
  }

  function fmtDur(mins) {
    const m = Math.max(1, Math.round(mins));
    if (m < 60) return `${m}m`;
    const h = Math.floor(m / 60);
    const rem = m % 60;
    return rem > 0 ? `${h}h ${String(rem).padStart(2, "0")}m` : `${h}h`;
  }

  // 美股 23/5 交易（2026-12-06 起）：周日 21:00 ET 开盘 → 周五 20:00 ET 收盘，周一至周四每晚 20:00-21:00 ET 维护休市。
  // 常规盘仍为 09:30-16:00 ET；周检信号、周五锁定与日线收盘一律只认 16:00 常规收盘，盘前/盘后/夜盘价格只作展示。
  const US_PRE_START = 240;      // 04:00 ET
  const US_OPEN_START = 570;     // 09:30 ET
  const US_REGULAR_CLOSE = 960;  // 16:00 ET
  const US_POST_END = 1200;      // 20:00 ET（夜间维护起点 / 周五周收盘）
  const US_NIGHT_START = 1260;   // 21:00 ET（夜盘开盘）

  function computeMarketClockStatus(nowMs = Date.now()) {
    const ny = extractClock(nyPartsFmt, nowMs);
    const bj = extractClock(bjPartsFmt, nowMs);

    const nyWeekday = ny.wd >= 1 && ny.wd <= 5;
    const bjWeekday = bj.wd >= 1 && bj.wd <= 5;
    const t = ny.totalMins;

    if (nyWeekday && t >= US_OPEN_START && t < US_REGULAR_CLOSE) {
      const left = US_REGULAR_CLOSE - t;
      const isFri = ny.wd === 5;
      return {
        phase: "us_open",
        leftMins: left,
        headline: `美股交易中 · 距收盘 ${fmtDur(left)}`,
        note: isFri ? "今晨收盘后锁定本周正式周检" : "周中波动仅供观察 · 周五收盘锁定指令",
        casinoPush: `🔥 华尔街实盘厮杀中 · 距收盘定盘仅剩 ${fmtDur(left)}！`,
      };
    }

    if (nyWeekday && t >= US_PRE_START && t < US_OPEN_START) {
      const left = US_OPEN_START - t;
      return {
        phase: "us_pre",
        leftMins: left,
        headline: `美股盘前 · 距开盘 ${fmtDur(left)}`,
        note: "开盘初期波动偏大 · 双账户按纪律静默观察",
        casinoPush: `⚡ 美股盘前暗流涌动 · 距开盘鸣钟仅剩 ${fmtDur(left)}！`,
      };
    }

    if (bjWeekday && ((bj.totalMins >= 570 && bj.totalMins < 690) || (bj.totalMins >= 780 && bj.totalMins < 900))) {
      const left = bj.totalMins < 690 ? (690 - bj.totalMins) : (900 - bj.totalMins);
      const seg = bj.totalMins < 690 ? "距午休" : "距收盘";
      return {
        phase: "cn_open",
        leftMins: left,
        headline: `A 股场内交易中 · ${seg} ${fmtDur(left)}`,
        note: "若周五有确认指令，于场内核对溢价执行",
        casinoPush: `🔥 A 股场内抢筹窗口 · ${seg}仅剩 ${fmtDur(left)}！`,
      };
    }

    // 周五 16:00 起至 20:00 仍可交易（盘后），周五 20:00 才是本周最终收市
    if (nyWeekday && t >= US_REGULAR_CLOSE && t < US_POST_END) {
      const left = US_POST_END - t;
      const isFri = ny.wd === 5;
      return {
        phase: "us_post",
        leftMins: left,
        headline: isFri
          ? `美股盘后 · 距本周收市 ${fmtDur(left)}`
          : `美股盘后 · 距夜间维护 ${fmtDur(left)}`,
        note: "信号已按 16:00 常规收盘定盘 · 盘后价格仅供参考",
        casinoPush: `♠ 常规盘已定盘 · 盘后价格仅供参考，距${isFri ? "本周收市" : "夜间维护"}还有 ${fmtDur(left)}`,
      };
    }

    // 周一至周四 20:00-21:00 夜间维护休市
    if (ny.wd >= 1 && ny.wd <= 4 && t >= US_POST_END && t < US_NIGHT_START) {
      const left = US_NIGHT_START - t;
      return {
        phase: "us_maintenance",
        leftMins: left,
        headline: `美股夜间维护休市 · 距夜盘 ${fmtDur(left)}`,
        note: "每晚 20:00-21:00 ET 暂停 · 常规收盘信号不受影响",
        casinoPush: `⏳ 美股夜间维护中 · 距夜盘开启 ${fmtDur(left)}`,
      };
    }

    // 夜盘：周日 21:00 起至周五 04:00，贯穿到次日盘前
    const inOvernight =
      (ny.wd >= 0 && ny.wd <= 4 && t >= US_NIGHT_START) ||
      (ny.wd >= 1 && ny.wd <= 5 && t < US_PRE_START);
    if (inOvernight) {
      const left = t >= US_NIGHT_START ? (1440 - t) + US_PRE_START : US_PRE_START - t;
      return {
        phase: "us_overnight",
        leftMins: left,
        headline: `美股夜盘交易中 · 距盘前 ${fmtDur(left)}`,
        note: "夜盘成交稀薄 · 价格不计入周检信号 · 以 16:00 收盘为准",
        casinoPush: `🌙 美股夜盘进行中 · 距盘前仅剩 ${fmtDur(left)}！`,
      };
    }

    const isWeekendLocked =
      (ny.wd === 5 && t >= US_POST_END) ||
      ny.wd === 6 ||
      (ny.wd === 0 && t < US_NIGHT_START);

    if (isWeekendLocked) {
      return {
        phase: "weekend_locked",
        leftMins: 60,
        headline: "周末休市 · 本周正式周检信号已锁定",
        note: "核对首屏指令后即可安心度周末 · 周日 21:00 ET 夜盘重开",
        casinoPush: "♠ 本周官方底牌已亮出 · 立即复盘下周一筹码计划！",
      };
    }

    return {
      phase: "quiet",
      leftMins: 60,
      headline: "休市静默守候中",
      note: "后台自动巡检在线",
      casinoPush: "♠ VIP 高额桌荷官在线盯盘 · 紧盯波动率开闸红线！",
    };
  }

  function computeSyncProgress(updatedIso, nowMs = Date.now()) {
    const updatedMs = Date.parse(updatedIso);
    if (!Number.isFinite(updatedMs)) return 0.15;
    const elapsed = Math.max(0, nowMs - updatedMs);
    return Math.min(1, elapsed / 3600_000);
  }

  function formatUrgentCountdownMs(targetRemainingMs) {
    const ms = Math.max(0, Math.floor(targetRemainingMs));
    const totalSec = Math.floor(ms / 1000);
    const cs = Math.floor((ms % 1000) / 10);
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const p2 = n => String(n).padStart(2, "0");
    return hrs > 0
      ? `${p2(hrs)}:${p2(mins)}:${p2(secs)}.${p2(cs)}`
      : `${p2(mins)}:${p2(secs)}.${p2(cs)}`;
  }

  function parseNumericToken(text) {
    const s = String(text || "");
    const m = s.match(/^([^0-9+−-]*?)([+−-]?\d+(?:,\d{3})*(?:\.\d+)?)(.*)$/);
    if (!m) return null;
    const rawNumStr = m[2].replace(/,/g, "").replace("−", "-");
    const val = Number(rawNumStr);
    if (!Number.isFinite(val)) return null;
    const dotIdx = rawNumStr.indexOf(".");
    const decimals = dotIdx >= 0 ? rawNumStr.length - dotIdx - 1 : 0;
    const hasPlus = m[2].startsWith("+");
    const useMinusSign = m[2].startsWith("−");
    const useComma = m[2].includes(",");
    return {prefix: m[1], val, suffix: m[3], decimals, hasPlus, useMinusSign, useComma};
  }

  function formatTweenedToken(parsed, currentVal) {
    const absFixed = Math.abs(currentVal).toFixed(parsed.decimals);
    const parts = absFixed.split(".");
    if (parsed.useComma) {
      parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    }
    const numBody = parts.join(".");
    let sign = "";
    if (currentVal < -1e-9) sign = parsed.useMinusSign ? "−" : "-";
    else if (currentVal > 1e-9 && parsed.hasPlus) sign = "+";
    return parsed.prefix + sign + numBody + parsed.suffix;
  }

  if (typeof module === "object" && module.exports) {
    module.exports = {
      normalizeAmbientMode,
      computeMarketClockStatus,
      computeSyncProgress,
      formatUrgentCountdownMs,
      parseNumericToken,
      formatTweenedToken,
    };
  }
  if (typeof document === "undefined") return;

  // =========================================================================
  // Pure WebAudio Vegas Arcade Synthesizer (Zero external MP3s, 100% safe)
  // =========================================================================
  let audioCtx = null;
  let soundEnabled = true;
  try {
    soundEnabled = window.localStorage?.getItem(SOUND_STORAGE_KEY) !== "off";
  } catch { /* ignore */ }

  function ensureAudio() {
    if (!soundEnabled) return null;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    try {
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === "suspended") audioCtx.resume();
      return audioCtx;
    } catch {
      return null;
    }
  }

  function playTone(freq, durSec, type = "triangle", gainPeak = 0.08, delaySec = 0) {
    const ctx = ensureAudio();
    if (!ctx) return;
    try {
      const t = ctx.currentTime + delaySec;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(gainPeak, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + durSec);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + durSec + 0.02);
    } catch { /* ignore */ }
  }

  const CasinoAudio = {
    chipClick() {
      playTone(1680, 0.045, "sine", 0.045, 0);
      playTone(2420, 0.035, "triangle", 0.03, 0.018);
    },
    reelTick(pitchBoost = 0) {
      playTone(520 + pitchBoost, 0.032, "square", 0.028, 0);
    },
    reelStop(step = 0) {
      playTone(360 + step * 110, 0.09, "triangle", 0.08, 0);
    },
    enterCasino() {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => playTone(f, 0.16, "triangle", 0.065, i * 0.065));
    },
    jackpotFanfare() {
      const notes = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5, 1318.5];
      notes.forEach((f, i) => playTone(f, i === notes.length - 1 ? 0.42 : 0.12, "triangle", 0.085, i * 0.075));
    },
    bustAlert() {
      playTone(220, 0.22, "sawtooth", 0.065, 0);
      playTone(164.8, 0.34, "sawtooth", 0.07, 0.16);
    },
    heartbeat() {
      playTone(62, 0.11, "sine", 0.11, 0);
      playTone(54, 0.14, "sine", 0.08, 0.15);
    },
  };

  // =========================================================================
  // Browser Live Runtime
  // =========================================================================
  const prevValues = new WeakMap();
  const activeTweens = new WeakMap();
  const spotBound = new WeakSet();
  let casinoClockRaf = 0;
  let slotSpinning = false;
  let lastHeartbeatSec = -1;
  let calloutIdx = 0;

  function prefersReducedMotion() {
    return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  }

  function readStoredMode() {
    try {
      return normalizeAmbientMode(window.localStorage?.getItem(AMBIENT_STORAGE_KEY));
    } catch {
      return "vivid";
    }
  }

  function saveStoredMode(mode) {
    try {
      window.localStorage?.setItem(AMBIENT_STORAGE_KEY, mode);
    } catch { /* ignore */ }
  }

  let currentMode = readStoredMode();
  document.documentElement.dataset.ambientMode = currentMode;

  const TWEEN_SELECTORS = [
    ".mc-kpi strong",
    ".semi-plan-kpis strong",
    ".semi-lamp-val",
    ".v3-metric-card strong",
    ".kpi .v",
    "#round-vol",
    "#round-trend",
  ].join(",");

  const CURVE_SELECTORS = [
    "path.wg-curve-reveal",
    "svg path.ln.c-s1",
    "svg path.ln.c-s3",
  ].join(",");

  const SHIMMER_CARD_SELECTORS = [
    ".bento-primary-card",
    ".semi-hero",
    ".semi-pacing-card",
    ".mc-verdict-banner",
  ].join(",");

  const SPOTLIGHT_CARD_SELECTORS = [
    ".bento-card",
    ".semi-hero",
    ".semi-lamp",
    ".semi-card",
    ".mc-kpi",
    ".v3-metric-card",
    ".kpi",
  ].join(",");

  const DEALER_CALLOUTS = [
    "📢 <strong>荷官紧迫喊话：</strong>当前波动率红灯高悬！管住手指别在左肩乱推筹码，等右肩亮灯一把重注！",
    "📢 <strong>盘口赔率揭秘：</strong>一直满融 65% 遇股灾会被强平踢出赌桌，V3.2 提前空仓才能活到下一轮大牛市！",
    "📢 <strong>最后 10 秒封盘预警：</strong>每分钟读秒归零前进入心跳锁单时刻，随时拉动下方红球摇杆测试你的平行宇宙手气！",
    "📢 <strong>VIP 高额桌铁律：</strong>SMH 跌破 $480 后别在地板割肉送筹码，盯紧 20 日波动率跌回 45% 下方的开火信号！",
  ];

  const SLOT_SCENARIOS = [
    {
      kind: "jackpot",
      r1: ["🚀", "AI 算力狂飙牛"],
      r2: ["💰", "V3.2 狂赚 +168%"],
      r3: ["💎", "SMH 冲破 $860!"],
      bannerTitle: "🎰 777 MEGA JACKPOT · 平行宇宙天胡局！",
      bannerSub: "双账户顺风满载：V3.2 三档满开吃尽主升浪 + SMH 强势突破前高大满贯！",
    },
    {
      kind: "jackpot",
      r1: ["⚡", "美联储降息放水"],
      r2: ["🏆", "V3.2 净值 +124%"],
      r3: ["🎯", "突破前高主升!"],
      bannerTitle: "🪙 ROYAL FLUSH · 流动性顺风大赢家！",
      bannerSub: "波动率跌破 30% 解锁融资开关，SMH 连站 3 日 MA20 后重回上行通道！",
    },
    {
      kind: "shield",
      r1: ["🌪", "2000 科网级闪崩"],
      r2: ["🛡", "V3.2 空仓 0 强平!"],
      r3: ["🧘", "现货死守不割肉"],
      bannerTitle: "🛡 荷官亮底牌 · 惊险躲过连环爆仓局！",
      bannerSub: "抽中史诗级高波黑天鹅！裸融玩家当场强平出局，你凭 V3.2 空仓纪律毫发无损保留抄底子弹！",
    },
    {
      kind: "jackpot",
      r1: ["👑", "盈利估值戴维斯双击"],
      r2: ["🔥", "超额跑赢 +42pp"],
      r3: ["🚀", "SMH +40% 止盈落袋"],
      bannerTitle: "♠ ACE OF SPADES · 精准逃顶落袋局！",
      bannerSub: "SMH 偏离年线 +40% 亮红灯精准分批收口，把账面富贵稳稳换成口袋真金！",
    },
    {
      kind: "shield",
      r1: ["🎢", "华尔街宽幅猴市"],
      r2: ["🔒", "严控回撤 -16%"],
      r3: ["⏳", "W型二探洗出浮筹"],
      bannerTitle: "⚡ DEALER TEST · 高压洗盘耐力局！",
      bannerSub: "盘口剧烈上下插针洗盘，守住不追高、不地板割肉两条底线，静待波动率退潮！",
    },
  ];

  function showModeToast(mode) {
    const old = document.getElementById("wg-mode-toast");
    if (old) old.remove();
    const toast = document.createElement("div");
    toast.id = "wg-mode-toast";
    toast.className = "wg-mode-toast";
    toast.setAttribute("role", "status");
    toast.textContent = mode === "casino"
      ? "♠ 欢迎来到拉斯维加斯 VIP 高额盘口 · 心跳锁单、命运三轴老虎机与筹码音效已全开！"
      : mode === "vivid"
        ? "✦ 已切换至「灵动模式」· 温润丝绸柔晕与双波水纹（久看不累）"
        : "◦ 已切换至「静谧模式」· 极简专注低频微呼吸";
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 2150);
  }

  function showJackpotSlamBanner(title, sub, isWarn = false) {
    const old = document.getElementById("wg-jackpot-banner");
    if (old) old.remove();
    const banner = document.createElement("div");
    banner.id = "wg-jackpot-banner";
    banner.className = "wg-jackpot-banner" + (isWarn ? " is-warn" : "");
    banner.innerHTML = `<h4>${title}</h4><p>${sub}</p>`;
    document.body.appendChild(banner);
    setTimeout(() => banner.remove(), 2400);
  }

  function triggerScreenShake() {
    if (prefersReducedMotion()) return;
    document.body.classList?.remove("wg-casino-shaking");
    document.body.classList?.add("wg-casino-shaking");
    setTimeout(() => document.body.classList?.remove("wg-casino-shaking"), 380);
  }

  function syncModeGroupUI() {
    document.querySelectorAll("[data-ambient-set]").forEach(btn => {
      const m = btn.getAttribute("data-ambient-set");
      btn.setAttribute("aria-pressed", String(m === currentMode));
    });
  }

  function spinAllKpiReels() {
    if (prefersReducedMotion()) return;
    const nodes = document.querySelectorAll(TWEEN_SELECTORS);
    nodes.forEach((el, idx) => {
      if (!el || (el.children && el.children.length > 0)) return;
      const prevRaf = activeTweens.get(el);
      if (prevRaf) cancelAnimationFrame(prevRaf);

      const authoritativeText = el.dataset?.wgTrueText || el.textContent;
      const parsed = parseNumericToken(authoritativeText);
      if (!parsed) return;
      if (el.dataset) el.dataset.wgTrueText = authoritativeText;

      const duration = 480 + (idx % 5) * 60;
      const t0 = performance.now();
      const mag = Math.max(10, Math.abs(parsed.val) * 1.4);

      const spinStep = now => {
        const p = Math.min(1, (now - t0) / duration);
        if (p < 0.85) {
          const randVal = (Math.random() * mag) * (parsed.val < 0 ? -1 : 1);
          el.textContent = formatTweenedToken(parsed, randVal);
          activeTweens.set(el, requestAnimationFrame(spinStep));
        } else if (p < 1) {
          const settleP = (p - 0.85) / 0.15;
          const cur = parsed.val * (0.9 + 0.1 * settleP);
          el.textContent = formatTweenedToken(parsed, cur);
          activeTweens.set(el, requestAnimationFrame(spinStep));
        } else {
          el.textContent = el.dataset?.wgTrueText || authoritativeText;
          if (el.dataset) delete el.dataset.wgTrueText;
          el.classList?.remove("wg-slot-landed");
          el.classList?.add("wg-slot-landed");
          activeTweens.delete(el);
        }
      };
      activeTweens.set(el, requestAnimationFrame(spinStep));
    });
  }

  function burstCasinoChips(originX, originY, count = 28) {
    if (prefersReducedMotion()) return;
    const glyphs = ["♠", "♥", "♦", "♣", "🪙", "💵", "7️⃣", "✦"];
    const colors = ["#fde047", "#f59e0b", "#ef4444", "#4ade80", "#fbbf24"];
    for (let i = 0; i < count; i++) {
      const p = document.createElement("span");
      p.className = "wg-casino-particle";
      p.textContent = glyphs[i % glyphs.length];
      const angle = (-Math.PI * 0.92) + (Math.random() * Math.PI * 0.84);
      const dist = 55 + Math.random() * 190;
      const tx = Math.cos(angle) * dist;
      const ty = Math.sin(angle) * dist - 35;
      const rot = (Math.random() - 0.5) * 520;
      p.style.left = `${originX}px`;
      p.style.top = `${originY}px`;
      p.style.color = colors[i % colors.length];
      p.style.setProperty("--tx", `${tx.toFixed(0)}px`);
      p.style.setProperty("--ty", `${ty.toFixed(0)}px`);
      p.style.setProperty("--rot", `${rot.toFixed(0)}deg`);
      document.body.appendChild(p);
      setTimeout(() => p.remove(), 1100);
    }
  }

  /**
   * 摇动左下角三轴老虎机：真实棘轮声 + 三轴错峰定格 + 屏幕微震 + 大满贯横幅 + 重算 10,000 局蒙特卡洛！
   */
  function pullDestinySlotMachine(evt) {
    if (slotSpinning) return;
    slotSpinning = true;

    const leverTrack = document.getElementById("wg-lever-track");
    leverTrack?.classList?.add("is-pulled");
    setTimeout(() => leverTrack?.classList?.remove("is-pulled"), 320);

    const r1El = document.getElementById("wg-reel-1");
    const r2El = document.getElementById("wg-reel-2");
    const r3El = document.getElementById("wg-reel-3");
    const reelCells = [r1El?.parentElement, r2El?.parentElement, r3El?.parentElement];
    reelCells.forEach(c => c?.classList?.add("is-spinning"));

    const chosen = SLOT_SCENARIOS[Math.floor(Math.random() * SLOT_SCENARIOS.length)];
    const decoys1 = [["🎲", "洗牌中..."], ["⚡", "盘口跳动"], ["🔥", "高倍博弈"], ["🌪", "宏观变盘"]];
    const decoys2 = [["🎰", "测算中..."], ["📈", "杠杆冲锋"], ["🛡", "风控防守"], ["💰", "复利滚雪球"]];
    const decoys3 = [["💎", "摇奖中..."], ["🎯", "冲击前高"], ["🚀", "主升突破"], ["⏳", "缩量蓄势"]];

    // Reshuffle real 10,000-path Monte Carlo panels & spin KPI reels simultaneously!
    document.querySelectorAll("[data-mc-reshuffle], [data-smh-mc-reshuffle]").forEach(b => b.click?.());
    spinAllKpiReels();

    let tickStep = 0;
    const spinTimer = setInterval(() => {
      tickStep++;
      CasinoAudio.reelTick((tickStep % 6) * 45);
      if (tickStep < 8 && r1El) {
        const d = decoys1[tickStep % decoys1.length];
        r1El.innerHTML = `<b>${d[0]}</b>${d[1]}`;
      }
      if (tickStep < 13 && r2El) {
        const d = decoys2[tickStep % decoys2.length];
        r2El.innerHTML = `<b>${d[0]}</b>${d[1]}`;
      }
      if (tickStep < 18 && r3El) {
        const d = decoys3[tickStep % decoys3.length];
        r3El.innerHTML = `<b>${d[0]}</b>${d[1]}`;
      }

      if (tickStep === 8) {
        reelCells[0]?.classList?.remove("is-spinning");
        if (r1El) r1El.innerHTML = `<b>${chosen.r1[0]}</b>${chosen.r1[1]}`;
        CasinoAudio.reelStop(0);
      }
      if (tickStep === 13) {
        reelCells[1]?.classList?.remove("is-spinning");
        if (r2El) r2El.innerHTML = `<b>${chosen.r2[0]}</b>${chosen.r2[1]}`;
        CasinoAudio.reelStop(1);
      }
      if (tickStep >= 18) {
        clearInterval(spinTimer);
        reelCells[2]?.classList?.remove("is-spinning");
        if (r3El) r3El.innerHTML = `<b>${chosen.r3[0]}</b>${chosen.r3[1]}`;
        CasinoAudio.reelStop(2);

        const cx = evt?.clientX || (window.innerWidth ? window.innerWidth * 0.5 : 600);
        const cy = evt?.clientY || (window.innerHeight ? window.innerHeight * 0.55 : 420);
        triggerScreenShake();
        if (chosen.kind === "jackpot") {
          CasinoAudio.jackpotFanfare();
          burstCasinoChips(cx, cy, 42);
          burstCasinoChips(window.innerWidth ? window.innerWidth * 0.5 : 640, 180, 36);
          showJackpotSlamBanner(chosen.bannerTitle, chosen.bannerSub, false);
        } else {
          CasinoAudio.bustAlert();
          burstCasinoChips(cx, cy, 20);
          showJackpotSlamBanner(chosen.bannerTitle, chosen.bannerSub, true);
        }
        slotSpinning = false;
      }
    }, 65);
  }

  /**
   * 赌场毫秒级紧迫倒计时 + 每分钟最后 10 秒「封盘心跳红光压迫时刻」！
   */
  function syncCasinoUrgentLoop() {
    if (casinoClockRaf) {
      cancelAnimationFrame(casinoClockRaf);
      casinoClockRaf = 0;
    }
    if (currentMode !== "casino" || document.hidden) {
      delete document.documentElement.dataset.casinoLockdown;
      return;
    }

    const clockCode = document.getElementById("wg-casino-ms-clock");
    const roundBadge = document.getElementById("wg-casino-round-sec");
    const calloutBox = document.getElementById("wg-dealer-callout");

    const tick = () => {
      if (currentMode !== "casino" || document.hidden) {
        casinoClockRaf = 0;
        delete document.documentElement.dataset.casinoLockdown;
        return;
      }
      const now = Date.now();
      const remInHour = 3600_000 - (now % 3600_000);
      const remInMinMs = 60_000 - (now % 60_000);
      const remInMinSec = Math.ceil(remInMinMs / 1000);

      if (clockCode) clockCode.textContent = formatUrgentCountdownMs(remInHour);

      // Every minute's final 10 seconds triggers high-tension FINAL LOCKDOWN heartbeat!
      const isLockdown = remInMinSec <= 10;
      document.documentElement.dataset.casinoLockdown = isLockdown ? "true" : "false";
      if (roundBadge) {
        roundBadge.textContent = isLockdown
          ? `🚨 封盘倒数 ${remInMinSec}s!`
          : `本轮 ${remInMinSec}s`;
      }
      if (isLockdown && remInMinSec !== lastHeartbeatSec) {
        lastHeartbeatSec = remInMinSec;
        CasinoAudio.heartbeat();
      } else if (!isLockdown) {
        lastHeartbeatSec = -1;
      }

      // Rotate dealer push callouts every 7 seconds
      const slot7s = Math.floor(now / 7000);
      if (slot7s !== calloutIdx && calloutBox) {
        calloutIdx = slot7s;
        calloutBox.innerHTML = DEALER_CALLOUTS[slot7s % DEALER_CALLOUTS.length];
      }

      casinoClockRaf = requestAnimationFrame(tick);
    };
    casinoClockRaf = requestAnimationFrame(tick);
  }

  function buildCasinoMarqueeItems() {
    const snap = window.wealthGuideV2 || {};
    const qqqVol = snap?.markets?.QQQ?.current?.volatility ?? 34.8;
    const smhClose = snap?.semiconductor?.metrics?.close ?? 475.15;
    const smhVol = snap?.semiconductor?.metrics?.vol20 ?? 92.0;
    const items = [
      `<span class="wg-casino-item"><i class="wg-suit-gold">♠</i> VIP A桌 [纳指 V3.2 两融盘口] · 40年历史胜率赔率 <b>92.9%</b> · 当前20日波动 <em>${Number(qqqVol).toFixed(1)}%</em>（开闸红线 &lt;30%）— 猎手子弹已上膛！</span>`,
      `<span class="wg-casino-item"><i class="wg-suit-red">♦</i> VIP B桌 [SMH 半导体高倍台] · 实时盘口 <b>$${Number(smhClose).toFixed(2)}</b> · 波动率 <em>${Number(smhVol).toFixed(1)}%</em> — 严守 &lt;45% 铁律，未亮灯前绝不盲推筹码！</span>`,
      `<span class="wg-casino-item"><i class="wg-suit-gold">♣</i> HOUSE EDGE 庄家数学底牌 · 无脑满融 65% 遇股灾必遭强平出局，唯有 V3.2 开关纪律能把长期胜算锁死在你手里！</span>`,
      `<span class="wg-casino-item"><i class="wg-suit-red">♥</i> DESTINY SLOT 命运摇奖台 · 拉动左下角「红球摇杆」抽取 10,000 个平行宇宙实盘剧本！</span>`,
    ];
    return items.concat(items).join("");
  }

  function mountCasinoExclusiveChrome() {
    // 0. High-Tension Edge Vignette
    if (!document.getElementById("wg-casino-vignette")) {
      const vig = document.createElement("div");
      vig.id = "wg-casino-vignette";
      vig.className = "wg-casino-vignette";
      vig.setAttribute("aria-hidden", "true");
      document.body.appendChild(vig);
    }

    // 1. Top Vegas Neon Marquee
    if (!document.getElementById("wg-casino-marquee")) {
      const marquee = document.createElement("div");
      marquee.id = "wg-casino-marquee";
      marquee.className = "wg-casino-marquee";
      marquee.setAttribute("aria-label", "赌场模式实时盘口快讯");
      marquee.innerHTML = `
        <div class="wg-casino-clock-box">
          <span>⏱ 盘口锁单</span>
          <code id="wg-casino-ms-clock">59:59.99</code>
          <span class="wg-casino-round-clock" id="wg-casino-round-sec">本轮 60s</span>
        </div>
        <div class="wg-casino-track-wrap">
          <div class="wg-casino-track" id="wg-casino-track">${buildCasinoMarqueeItems()}</div>
        </div>
      `;
      const topbar = document.querySelector(".topbar");
      if (topbar) topbar.appendChild(marquee);
      else document.body.prepend(marquee);
    }

    // 2. Playable 3-Reel Destiny Slot Machine Cabinet (Bottom-Left)
    if (!document.getElementById("wg-casino-hud")) {
      const hud = document.createElement("aside");
      hud.id = "wg-casino-hud";
      hud.className = "wg-casino-hud";
      hud.setAttribute("aria-label", "拉斯维加斯三轴命运老虎机与荷官控制台");
      hud.innerHTML = `
        <div class="wg-slot-top">
          <div class="wg-slot-brand">
            <svg viewBox="0 0 44 44" class="wg-poker-chip" aria-hidden="true">
              <circle cx="22" cy="22" r="20" fill="#dc2626" stroke="#fde047" stroke-width="2.5"/>
              <circle cx="22" cy="22" r="17" fill="none" stroke="#ffffff" stroke-width="3.2" stroke-dasharray="4.5 5.5"/>
              <circle cx="22" cy="22" r="11.5" fill="#18100c" stroke="#fbbf24" stroke-width="1.5"/>
              <text x="22" y="22.5" text-anchor="middle" dominant-baseline="central" font-size="11" font-weight="900" fill="#fde047">♠</text>
            </svg>
            <span>VIP 命运摇奖台 · 10,000 局牌靴</span>
          </div>
          <div class="wg-slot-tools">
            <button type="button" class="wg-slot-icon-btn" id="wg-casino-sound-btn" title="开关赌场街机合成音效">${soundEnabled ? "🔊 音效" : "🔇 静音"}</button>
            <button type="button" class="wg-slot-icon-btn" id="wg-casino-min-btn" title="折叠或展开摇奖台">— 收起</button>
          </div>
        </div>

        <div class="wg-dealer-callout-bar">
          <div id="wg-dealer-callout">${DEALER_CALLOUTS[0]}</div>
          <div class="wg-dealer-meter"><i></i></div>
        </div>

        <div class="wg-slot-body">
          <div class="wg-slot-reels">
            <div class="wg-reel-cell">
              <span class="wg-reel-lbl">宏观天命</span>
              <div class="wg-reel-val" id="wg-reel-1"><b>♠</b>待拉杆开牌</div>
            </div>
            <div class="wg-reel-cell">
              <span class="wg-reel-lbl">A桌 · V3.2</span>
              <div class="wg-reel-val" id="wg-reel-2"><b>7️⃣</b>1万局就绪</div>
            </div>
            <div class="wg-reel-cell">
              <span class="wg-reel-lbl">B桌 · SMH</span>
              <div class="wg-reel-val" id="wg-reel-3"><b>💎</b>赔率已锁定</div>
            </div>
          </div>
          <button type="button" class="wg-lever-track" id="wg-lever-track" title="拉动红球机械摇杆开奖！">
            <span class="wg-lever-shaft" aria-hidden="true"></span>
            <span class="wg-lever-ball" aria-hidden="true"></span>
            <span class="wg-lever-caption">拉杆</span>
          </button>
        </div>

        <button type="button" class="wg-slot-cta-btn" id="wg-casino-lever-btn">🎰 摇动老虎机 · 重洗 10,000 个平行宇宙！</button>
      `;
      document.body.appendChild(hud);

      hud.querySelector("#wg-casino-lever-btn")?.addEventListener("click", pullDestinySlotMachine);
      hud.querySelector("#wg-lever-track")?.addEventListener("click", pullDestinySlotMachine);

      const soundBtn = hud.querySelector("#wg-casino-sound-btn");
      soundBtn?.addEventListener("click", () => {
        soundEnabled = !soundEnabled;
        try { window.localStorage?.setItem(SOUND_STORAGE_KEY, soundEnabled ? "on" : "off"); } catch { /* ignore */ }
        soundBtn.textContent = soundEnabled ? "🔊 音效" : "🔇 静音";
        if (soundEnabled) CasinoAudio.chipClick();
      });

      const minBtn = hud.querySelector("#wg-casino-min-btn");
      minBtn?.addEventListener("click", () => {
        const minimized = hud.classList.toggle("is-minimized");
        minBtn.textContent = minimized ? "+ 展开摇杆" : "— 收起";
        const cta = hud.querySelector("#wg-casino-lever-btn");
        if (cta) cta.style.display = minimized ? "none" : "";
      });
    }
  }

  function setAmbientMode(nextMode, announce = true) {
    currentMode = normalizeAmbientMode(nextMode);
    document.documentElement.dataset.ambientMode = currentMode;
    saveStoredMode(currentMode);
    syncModeGroupUI();
    enhanceVisuals(document);
    if (currentMode === "casino") {
      mountCasinoExclusiveChrome();
      syncCasinoUrgentLoop();
      if (announce) {
        CasinoAudio.enterCasino();
        spinAllKpiReels();
        triggerScreenShake();
        burstCasinoChips(window.innerWidth ? window.innerWidth * 0.75 : 900, 72, 34);
      }
    } else {
      syncCasinoUrgentLoop();
    }
    if (announce) showModeToast(currentMode);
    return currentMode;
  }

  function cycleAmbientMode() {
    const idx = VALID_MODES.indexOf(currentMode);
    const next = VALID_MODES[(idx + 1) % VALID_MODES.length];
    return setAmbientMode(next, true);
  }

  window.wealthAmbientApi = {
    getMode: () => currentMode,
    setMode: mode => setAmbientMode(mode, true),
    toggleMode: cycleAmbientMode,
    cycleMode: cycleAmbientMode,
    spinJackpot: pullDestinySlotMachine,
  };

  function tweenElement(el) {
    if (!el || prefersReducedMotion() || document.documentElement.dataset.ambientPaused === "true") return;
    if (el.children && el.children.length > 0) return;
    if (el.dataset?.wgTrueText) return;
    const currentText = el.textContent;
    const parsed = parseNumericToken(currentText);
    if (!parsed) return;

    const prev = prevValues.get(el);
    prevValues.set(el, parsed.val);
    if (prev === undefined || Math.abs(prev - parsed.val) < 1e-6) return;

    const prevRaf = activeTweens.get(el);
    if (prevRaf) cancelAnimationFrame(prevRaf);

    const startVal = prev;
    const endVal = parsed.val;
    const duration = 280;
    const t0 = performance.now();

    const step = now => {
      const p = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      const cur = startVal + (endVal - startVal) * eased;
      el.textContent = p < 1 ? formatTweenedToken(parsed, cur) : currentText;
      if (p < 1) {
        activeTweens.set(el, requestAnimationFrame(step));
      } else {
        activeTweens.delete(el);
      }
    };
    activeTweens.set(el, requestAnimationFrame(step));
  }

  function resolveStrokeColor(pathEl) {
    const inline = pathEl.getAttribute?.("stroke");
    if (inline && inline !== "none") return inline;
    if (typeof window.getComputedStyle === "function") {
      try {
        const cs = window.getComputedStyle(pathEl).stroke;
        if (cs && cs !== "none") return cs;
      } catch { /* ignore */ }
    }
    return "var(--accent, #0ea5e9)";
  }

  function enhanceSvgCurves(root = document) {
    if (!root?.querySelectorAll) return;
    const paths = root.querySelectorAll(CURVE_SELECTORS);
    paths.forEach(pathEl => {
      if (!pathEl || pathEl.dataset?.wgCurveEnhanced === "1") return;
      const d = pathEl.getAttribute?.("d");
      const parent = pathEl.parentElement;
      if (!d || d.length < 8 || !parent) return;
      if (pathEl.dataset) pathEl.dataset.wgCurveEnhanced = "1";

      const strokeColor = resolveStrokeColor(pathEl);

      const underglow = document.createElementNS(SVG_NS, "path");
      underglow.setAttribute("d", d);
      underglow.setAttribute("stroke", strokeColor);
      underglow.setAttribute("class", "wg-vivid-underglow");

      const surge = document.createElementNS(SVG_NS, "path");
      surge.setAttribute("d", d);
      surge.setAttribute("pathLength", "1000");
      surge.setAttribute("class", "wg-casino-surge-path");

      if (typeof parent.insertBefore === "function") {
        parent.insertBefore(underglow, pathEl);
        parent.insertBefore(surge, pathEl.nextSibling || null);
      } else {
        parent.append?.(underglow, surge);
      }
    });
  }

  function enhanceLiveAnchors(root = document) {
    if (!root?.querySelectorAll) return;
    const anchors = root.querySelectorAll(".wg-live-anchor");
    anchors.forEach(anchor => {
      if (!anchor || anchor.dataset?.wgAnchorEnhanced === "1") return;
      const core = anchor.querySelector?.(".wg-live-core") || anchor.childNodes?.[1];
      if (!core?.getAttribute) return;
      const cx = core.getAttribute("cx");
      const cy = core.getAttribute("cy");
      const rNum = Number(core.getAttribute("r")) || 3.6;
      if (!cx || !cy) return;
      if (anchor.dataset) anchor.dataset.wgAnchorEnhanced = "1";

      const halo2 = document.createElementNS(SVG_NS, "circle");
      halo2.setAttribute("cx", cx);
      halo2.setAttribute("cy", cy);
      halo2.setAttribute("r", (rNum + 1.3).toFixed(1));
      halo2.setAttribute("class", "wg-live-halo-2");
      if (typeof anchor.insertBefore === "function") {
        anchor.insertBefore(halo2, core);
      } else {
        anchor.append?.(halo2);
      }

      const svgParent = anchor.closest?.("svg") || anchor.parentElement;
      if (svgParent && svgParent.tagName?.toUpperCase() === "SVG") {
        const vb = (svgParent.getAttribute?.("viewBox") || "").trim().split(/\s+/).map(Number);
        const w = vb.length === 4 && vb[2] > 100 ? vb[2] : 860;
        const horizon = document.createElementNS(SVG_NS, "line");
        horizon.setAttribute("x1", "48");
        horizon.setAttribute("x2", String(Math.max(120, w - 24)));
        horizon.setAttribute("y1", cy);
        horizon.setAttribute("y2", cy);
        horizon.setAttribute("class", "wg-live-horizon");
        if (typeof anchor.insertBefore === "function") {
          anchor.insertBefore(horizon, anchor.firstChild || core);
        } else {
          anchor.prepend?.(horizon);
        }
      }
    });
  }

  function enhanceCardsAndSpotlights(root = document) {
    if (!root?.querySelectorAll) return;
    root.querySelectorAll(SHIMMER_CARD_SELECTORS).forEach(card => {
      if (!card || card.dataset?.wgOptics === "1") return;
      if (card.dataset) card.dataset.wgOptics = "1";
      const optics = document.createElement("span");
      optics.className = "wg-card-optics";
      optics.setAttribute("aria-hidden", "true");
      card.prepend?.(optics);

      // Attach floating Pocket Aces & Dealer Action Stamp for Casino Mode!
      const poker = document.createElement("span");
      poker.className = "wg-poker-badge";
      poker.setAttribute("aria-hidden", "true");
      poker.innerHTML = `
        <i class="wg-mini-card">♠A</i>
        <i class="wg-mini-card is-red">♥A</i>
        <b class="wg-dealer-stamp">HOLD FIRE · 抱紧筹码</b>
      `;
      card.append?.(poker);
    });

    root.querySelectorAll(SPOTLIGHT_CARD_SELECTORS).forEach(card => {
      if (!card || spotBound.has(card)) return;
      spotBound.add(card);
      card.setAttribute?.("data-wg-spot", "1");
      card.addEventListener?.("pointermove", evt => {
        if (currentMode === "calm") return;
        const rect = card.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        card.style?.setProperty?.("--wg-mx", `${(evt.clientX - rect.left).toFixed(0)}px`);
        card.style?.setProperty?.("--wg-my", `${(evt.clientY - rect.top).toFixed(0)}px`);
      });
    });
  }

  function enhanceVisuals(root = document) {
    if (!root?.querySelectorAll) return;
    root.querySelectorAll(TWEEN_SELECTORS).forEach(tweenElement);
    enhanceSvgCurves(root);
    enhanceLiveAnchors(root);
    enhanceCardsAndSpotlights(root);
  }

  function mountAuroraStage() {
    if (document.getElementById("wg-aurora-stage")) return;
    const stage = document.createElement("div");
    stage.id = "wg-aurora-stage";
    stage.className = "wg-aurora-stage";
    stage.setAttribute("aria-hidden", "true");
    stage.innerHTML = `<div class="wg-aurora-orb is-1"></div><div class="wg-aurora-orb is-2"></div><div class="wg-aurora-orb is-3"></div>`;
    document.body.prepend(stage);
  }

  function mountSegmentedModeSwitcher() {
    let group = document.getElementById("ambient-mode-group");
    if (!group) {
      group = document.createElement("div");
      group.id = "ambient-mode-group";
      group.className = "ambient-mode-seg";
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", "视觉动态模式切换");
      group.innerHTML = `
        <button type="button" data-ambient-set="calm" id="ambient-btn-calm" title="静谧模式：克制低频微呼吸，适合专注精读">静谧</button>
        <button type="button" data-ambient-set="vivid" id="ambient-btn-vivid" title="灵动模式：温润丝绸极光与柔和双波水纹（久看不累）">✦ 灵动</button>
        <button type="button" data-ambient-set="casino" id="ambient-btn-casino" title="赌场模式：拉斯维加斯霓虹盘口、命运三轴老虎机、心跳封盘与合成音效">♠ 赌场</button>
      `;
      const legacySingle = document.getElementById("ambient-mode-toggle");
      const topTools = document.querySelector(".topbar-tools");
      const themeBtn = document.getElementById("theme-toggle");
      if (legacySingle && typeof legacySingle.replaceWith === "function") {
        legacySingle.replaceWith(group);
      } else if (topTools && themeBtn && typeof topTools.insertBefore === "function") {
        topTools.insertBefore(group, themeBtn);
      } else if (topTools) {
        topTools.append(group);
      } else {
        const calcMeta = document.querySelector(".wrap > .meta");
        if (calcMeta) {
          group.classList.add("is-inline-calc");
          calcMeta.appendChild(group);
        }
      }
    }

    group.querySelectorAll("[data-ambient-set]").forEach(btn => {
      btn.addEventListener("click", () => {
        const targetMode = btn.getAttribute("data-ambient-set");
        setAmbientMode(targetMode, true);
      });
    });
    syncModeGroupUI();
  }

  function bootAmbient() {
    mountAuroraStage();

    const dateSub = document.querySelector(".workbench-date") || document.querySelector(".wrap > .meta");
    let capsule = document.getElementById("wg-ambient-capsule");
    if (dateSub && !capsule) {
      capsule = document.createElement("span");
      capsule.id = "wg-ambient-capsule";
      capsule.className = "wg-ambient-capsule";
      capsule.setAttribute("role", "status");
      dateSub.appendChild(capsule);
    }

    mountSegmentedModeSwitcher();
    mountCasinoExclusiveChrome();

    // Interactive Chip-Tap Micro-Burst + Crisp Click Audio on interactive clicks in Casino Mode!
    document.addEventListener("click", evt => {
      if (currentMode !== "casino") return;
      const tgt = evt.target?.closest?.("button, summary, a");
      if (!tgt || tgt.id === "wg-casino-lever-btn" || tgt.id === "wg-lever-track") return;
      CasinoAudio.chipClick();
      if (evt.clientX && evt.clientY) {
        burstCasinoChips(evt.clientX, evt.clientY, 8);
      }
    });

    const schedDot = document.querySelector(".schedule-popover .schedule-dot");
    let ringBar = null;
    const CIRC = 2 * Math.PI * 4.8;
    if (schedDot && schedDot.parentElement) {
      const svg = document.createElementNS(SVG_NS, "svg");
      svg.setAttribute("viewBox", "0 0 14 14");
      svg.setAttribute("class", "wg-sync-ring");
      svg.setAttribute("aria-hidden", "true");
      const track = document.createElementNS(SVG_NS, "circle");
      track.setAttribute("cx", "7");
      track.setAttribute("cy", "7");
      track.setAttribute("r", "4.8");
      track.setAttribute("class", "wg-sync-ring-track");
      ringBar = document.createElementNS(SVG_NS, "circle");
      ringBar.setAttribute("cx", "7");
      ringBar.setAttribute("cy", "7");
      ringBar.setAttribute("r", "4.8");
      ringBar.setAttribute("class", "wg-sync-ring-bar");
      ringBar.setAttribute("stroke-dasharray", CIRC.toFixed(2));
      ringBar.setAttribute("stroke-dashoffset", CIRC.toFixed(2));
      svg.append(track, ringBar);
      schedDot.replaceWith(svg);
    }

    function refreshClockAndSync() {
      if (document.hidden) return;
      const status = computeMarketClockStatus(Date.now());
      if (capsule) {
        capsule.dataset.phase = status.phase;
        capsule.innerHTML = `<i class="wg-ambient-dot" aria-hidden="true"></i><strong>${status.headline}</strong><small>· ${status.note}</small>`;
      }
      const trackEl = document.getElementById("wg-casino-track");
      if (trackEl && currentMode === "casino") {
        trackEl.innerHTML = buildCasinoMarqueeItems();
      }
      const primaryCard = document.querySelector(".bento-primary-card");
      if (primaryCard) {
        primaryCard.classList.toggle("is-weekend-locked", status.phase === "weekend_locked");
      }
      if (ringBar) {
        const updatedIso = window.wealthGuideV2?.updated;
        const prog = computeSyncProgress(updatedIso, Date.now());
        ringBar.setAttribute("stroke-dashoffset", ((1 - prog) * CIRC).toFixed(2));
      }
      const sbMode = document.getElementById("round-sandbox-popover")?.dataset?.mode;
      document.documentElement.dataset.sandbox = sbMode === "sandbox" ? "true" : "false";
    }

    refreshClockAndSync();
    setInterval(refreshClockAndSync, 15_000);

    const sbPop = document.getElementById("round-sandbox-popover");
    if (sbPop && typeof MutationObserver !== "undefined") {
      new MutationObserver(refreshClockAndSync).observe(sbPop, {attributes: true, attributeFilter: ["data-mode"]});
    }

    enhanceVisuals(document);
    if (currentMode === "casino") {
      syncCasinoUrgentLoop();
    }

    if (typeof MutationObserver !== "undefined") {
      let scheduled = false;
      const mo = new MutationObserver(() => {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(() => {
          scheduled = false;
          enhanceVisuals(document);
        });
      });
      const mainEl = document.getElementById("wealth-workbench") || document.body;
      mo.observe(mainEl, {childList: true, subtree: true, characterData: true});
    }

    const syncVisibility = () => {
      document.documentElement.dataset.ambientPaused = document.hidden ? "true" : "false";
      if (!document.hidden) {
        refreshClockAndSync();
        syncCasinoUrgentLoop();
      } else if (casinoClockRaf) {
        cancelAnimationFrame(casinoClockRaf);
        casinoClockRaf = 0;
      }
    };
    document.addEventListener("visibilitychange", syncVisibility);
    syncVisibility();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bootAmbient);
  else bootAmbient();
})();
