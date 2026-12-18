"use strict";

/**
 * QQQM & 人民币场内纳指 ETF 双通道 · 多独立账本纯时间建仓系统 V3.3（事务化零缺陷版）
 *
 * V3.3 核心安全不变量：
 * 1. 纯时间双态节奏（账户 A/B 独立管理，无 Sell Put，无 -10% 闪崩提前买）：
 *    - 绿灯顺风：6 周分 4 笔双周买（每 10 交易日 25%）；
 *    - 防守慢接：24 周分 7 笔按月慢买（首笔 16% + 6×14%，每 20 交易日）；
 *    - 前后端共用唯一变档公式 calcRemainingTranches。
 * 2. 单一权威健康门禁 evaluateExecutionHealth（首页脉冲、排期、微信分享、打卡、参考价 100% 共用）：
 *    - 严格核验原生 QQQM 来源（拒绝代理冒充可执行）、非未来日期、0..7 天时效、顶层 stale 与人民币同日报价健康度。
 * 3. 原生 IndexedDB（wealth-guide-qqqm-ledger.v5）ACID 事务存储 + 字段级补丁：
 *    - books 与 fills 分表存储，彻底消除 500 墓碑截断上限（清空任意笔数 0 残留）；
 *    - 单事务串行化字段级更新（并发改同一成交的价格与股数、同一账本金额与 ETF、多账本改金额 0 丢字段）；
 *    - 必须等事务提交成功（tx.oncomplete）才更新内存与 UI，存储拒写时回滚并弹出显式红色错误横幅；
 *    - BroadcastChannel 增量同步保留各页独立 activeBookId 与未提交草稿；首次启动无损迁移旧 v4/v3/v2 数据。
 * 4. 严格区分「试算预演」与「实际成交」：
 *    - 假设试算价（custom）、未来排期与超 2030 日历行仅作预览，禁止一键市价打卡；
 *    - 计划打卡在单事务内原子复核幂等键 planOpKey、实时余额、整手与非停牌；
 *    - 手动补记必须由用户在确认表单填写实际日期、标的、成交价与股数（超预算需显式勾选确认）后方可入账。
 */
(() => {
  const IDB_NAME = "wealth-guide-qqqm-ledger.v5";
  const IDB_VERSION = 1;
  const BC_CHANNEL_NAME = "wealth-guide-qqqm-v5-sync";
  const SESSION_BOOK_KEY = "wealth-guide-qqqm-active-book.v5";
  const STORAGE_KEY_V4 = "wealth-guide-qqqm-books.v4";
  const STORAGE_KEY_V3_LEGACY = "wealth-guide-qqqm-plan.v3";
  const STORAGE_KEY_V2_LEGACY = "wealth-guide-qqqm-plan.v2";
  const CALENDAR_MIN_YEAR = 2025;
  const CALENDAR_MAX_YEAR = 2030;

  // 美股纳斯达克法定休市日历（2025–2030，含周末调休日）
  const US_MARKET_HOLIDAYS = new Set([
    "2025-01-01", "2025-01-09", "2025-01-20", "2025-02-17", "2025-04-18",
    "2025-05-26", "2025-06-19", "2025-07-04", "2025-09-01", "2025-11-27", "2025-12-25",
    "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25",
    "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
    "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31",
    "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
    "2028-01-17", "2028-02-21", "2028-04-14", "2028-05-29", "2028-06-19",
    "2028-07-04", "2028-09-04", "2028-11-23", "2028-12-25",
    "2029-01-01", "2029-01-15", "2029-02-19", "2029-03-30", "2029-05-28",
    "2029-06-19", "2029-07-04", "2029-09-03", "2029-11-22", "2029-12-25",
    "2030-01-01", "2030-01-21", "2030-02-18", "2030-04-19", "2030-05-27",
    "2030-06-19", "2030-07-04", "2030-09-02", "2030-11-28", "2030-12-25",
  ]);

  // 沪深 A 股法定节假日休市日历（2025–2030）
  const CN_HOLIDAY_RANGES = {
    2025: [["01-01", "01-01"], ["01-28", "02-04"], ["04-04", "04-06"], ["05-01", "05-05"], ["05-31", "06-02"], ["10-01", "10-08"]],
    2026: [["01-01", "01-03"], ["02-15", "02-23"], ["04-04", "04-06"], ["05-01", "05-05"], ["06-19", "06-21"], ["09-25", "09-27"], ["10-01", "10-07"]],
    2027: [["01-01", "01-03"], ["02-05", "02-13"], ["04-03", "04-05"], ["05-01", "05-05"], ["06-09", "06-09"], ["09-15", "09-15"], ["10-01", "10-07"]],
    2028: [["01-01", "01-03"], ["01-25", "02-01"], ["04-04", "04-04"], ["05-01", "05-05"], ["05-28", "05-28"], ["10-01", "10-08"]],
    2029: [["01-01", "01-01"], ["02-12", "02-18"], ["04-04", "04-04"], ["05-01", "05-05"], ["06-16", "06-16"], ["09-22", "09-22"], ["10-01", "10-07"]],
    2030: [["01-01", "01-01"], ["02-02", "02-08"], ["04-05", "04-05"], ["05-01", "05-05"], ["06-05", "06-05"], ["09-12", "09-12"], ["10-01", "10-07"]],
  };

  const STATE_META = {
    G: { name: "绿灯顺风·6周4笔", color: "#16a34a", bg: "transparent" },
    R: { name: "防守慢接·24周7笔", color: "#9333ea", bg: "rgba(147,51,234,0.12)" },
    P: { name: "数据暂停", color: "#dc2626", bg: "rgba(220,38,38,0.08)" },
  };

  const MARKER_META = {
    C: { ch: "防", color: "#9333ea", dy: -16, name: "切入防守24周慢接" },
    B1: { ch: "顺", color: "#16a34a", dy: 16, name: "解除防守回归6周" },
  };

  const fmtUsd = (n, digits = 0) =>
    Number.isFinite(n)
      ? (n < 0 ? "-$" : "$") +
        Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })
      : "—";
  const fmtMoney = (n, isRmb = false, digits = 0) =>
    Number.isFinite(n)
      ? (n < 0 ? (isRmb ? "-¥" : "-$") : (isRmb ? "¥" : "$")) +
        Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })
      : "—";
  // 超支金额精确展示：小于 100 或存在非零美分/分位时自动保留 2 位小数，绝不把 $0.216 四舍五入显示成 $0
  const fmtOverSpent = (n, isRmb = false) => {
    if (!Number.isFinite(n) || n <= 0) return fmtMoney(0, isRmb, 0);
    const hasCents = Math.abs(n - Math.round(n)) >= 0.005 || n < 10;
    return fmtMoney(n, isRmb, hasCents ? 2 : 0);
  };
  const fmtPx = (n, isRmb = false) =>
    Number.isFinite(n) ? (isRmb ? "¥" + n.toFixed(3) : "$" + n.toFixed(2)) : "—";
  const fmtNum = (n, digits = 2) => (Number.isFinite(n) ? n.toFixed(digits) : "—");
  const fmtPct = (n, signed = false, digits = 1) =>
    Number.isFinite(n) ? (signed && n > 0 ? "+" : "") + n.toFixed(digits) + "%" : "—";
  const escHtml = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  const bjtFmt = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai",
    dateStyle: "short",
    timeStyle: "short",
  });
  const nyDateFmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const bjDateFmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const fmtTime = (iso) => {
    const t = Date.parse(iso);
    return Number.isFinite(t) ? bjtFmt.format(t) : "";
  };
  const nyTodayIso = (nowMs = Date.now()) => nyDateFmt.format(new Date(nowMs));
  const bjTodayIso = (nowMs = Date.now()) => bjDateFmt.format(new Date(nowMs));

  function isValidIsoDate(s) {
    if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const y = Number(s.slice(0, 4));
    const m = Number(s.slice(5, 7));
    const d = Number(s.slice(8, 10));
    if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d;
  }

  function diffIsoDays(olderIso, newerIso) {
    if (!isValidIsoDate(olderIso) || !isValidIsoDate(newerIso)) return NaN;
    const t1 = Date.parse(olderIso + "T00:00:00Z");
    const t2 = Date.parse(newerIso + "T00:00:00Z");
    return Math.round((t2 - t1) / 86400000);
  }

  function isCalendarOutOfRange(iso) {
    if (!isValidIsoDate(iso)) return false;
    const yr = Number(iso.slice(0, 4));
    return yr < CALENDAR_MIN_YEAR || yr > CALENDAR_MAX_YEAR;
  }

  function isUsTradingDay(iso) {
    if (!isValidIsoDate(iso)) return false;
    const dt = new Date(iso + "T12:00:00Z");
    const dow = dt.getUTCDay();
    if (dow === 0 || dow === 6) return false;
    return !US_MARKET_HOLIDAYS.has(iso);
  }

  function isCnTradingDay(iso) {
    if (!isValidIsoDate(iso)) return false;
    const dt = new Date(iso + "T12:00:00Z");
    const dow = dt.getUTCDay();
    if (dow === 0 || dow === 6) return false;
    const yr = Number(iso.slice(0, 4));
    const md = iso.slice(5, 10);
    const ranges = CN_HOLIDAY_RANGES[yr];
    if (!ranges) return true;
    return !ranges.some(([lo, hi]) => md >= lo && md <= hi);
  }

  function addCalendarTradingDays(baseIso, tradingDays, checker) {
    const safeIso = isValidIsoDate(baseIso) ? baseIso : new Date().toISOString().slice(0, 10);
    const cur = new Date(safeIso + "T12:00:00Z");
    if (tradingDays <= 0) {
      let guard = 0;
      while (!checker(cur.toISOString().slice(0, 10)) && guard < 20) {
        cur.setUTCDate(cur.getUTCDate() + 1);
        guard++;
      }
      return cur.toISOString().slice(0, 10);
    }
    let added = 0;
    let guard = 0;
    while (added < tradingDays && guard < 450) {
      cur.setUTCDate(cur.getUTCDate() + 1);
      guard++;
      if (checker(cur.toISOString().slice(0, 10))) added++;
    }
    return cur.toISOString().slice(0, 10);
  }

  function addUsTradingDays(baseIso, tradingDays) {
    return addCalendarTradingDays(baseIso, tradingDays, isUsTradingDay);
  }

  function addCnTradingDays(baseIso, tradingDays) {
    return addCalendarTradingDays(baseIso, tradingDays, isCnTradingDay);
  }

  const TAB_ID = "tab_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
  let _idSeq = 0;
  function makeFillId() {
    _idSeq = (_idSeq + 1) % 100000;
    return "f_" + Date.now().toString(36) + "_" + _idSeq.toString(36) + "_" + Math.random().toString(36).slice(2, 6);
  }

  function makeBookId() {
    _idSeq = (_idSeq + 1) % 100000;
    return "b_" + Date.now().toString(36) + "_" + _idSeq.toString(36) + "_" + Math.random().toString(36).slice(2, 6);
  }

  function sanitizeId(raw, fallbackFn) {
    const s = String(raw || "").trim();
    return /^[A-Za-z0-9_-]{1,64}$/.test(s) ? s : fallbackFn();
  }

  function sanitizeSymbol(raw, defaultSym) {
    const s = String(raw || "").trim().toUpperCase();
    return /^[A-Za-z0-9._-]{1,12}$/.test(s) ? s : defaultSym;
  }

  function resolveBookAmount(book) {
    const isRmb = book?.market === "cn_etf_rmb";
    if (book && book.amount !== null && book.amount !== undefined && book.amount !== "") {
      const v = Number(book.amount);
      if (Number.isFinite(v) && v >= 0) return v;
    }
    return isRmb ? 100000 : 20000;
  }

  function defaultUiPrefs() {
    return {
      chartRange: "1y",
      chartSub: "dd2y",
      showZones: true,
      showMAs: true,
      showMarkers: true,
      benchTab: "full_27y",
      quadTrail: "60d",
      quadSpan: "full",
    };
  }

  function sanitizeFills(arr, defaultSym = "QQQM", bookId = "b_main") {
    if (!Array.isArray(arr)) return [];
    const byId = new Map();
    for (const f of arr) {
      if (!f || typeof f !== "object") continue;
      const px = Number(f.fillPrice);
      const sh = Number(f.shares);
      if (!Number.isFinite(px) || px <= 0 || !Number.isFinite(sh) || sh <= 0) continue;
      const dateStr = String(f.date || "").slice(0, 10);
      if (!isValidIsoDate(dateStr)) continue;
      const id = sanitizeId(f.id, makeFillId);
      const rec = {
        id,
        bookId: String(f.bookId || bookId),
        date: dateStr,
        fillPrice: +px.toFixed(4),
        shares: +sh.toFixed(4),
        symbol: sanitizeSymbol(f.symbol, defaultSym),
        planOpKey: typeof f.planOpKey === "string" && f.planOpKey.length <= 96 ? f.planOpKey : null,
        updatedAt: Number.isFinite(Number(f.updatedAt)) && Number(f.updatedAt) > 0 ? Number(f.updatedAt) : 1,
      };
      const prev = byId.get(id);
      if (!prev || rec.updatedAt >= prev.updatedAt) byId.set(id, rec);
    }
    const out = [...byId.values()];
    out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id.localeCompare(b.id)));
    return out;
  }

  function createBookRecord(overrides = {}) {
    const id = sanitizeId(overrides.id, makeBookId);
    const market = overrides.market === "cn_etf_rmb" ? "cn_etf_rmb" : "qqqm_usd";
    const isRmb = market === "cn_etf_rmb";
    const defSym = isRmb ? "513390" : "QQQM";
    const etfCode = sanitizeSymbol(overrides.etfCode, defSym);
    const hasAmt = overrides.amount !== undefined && overrides.amount !== null && overrides.amount !== "";
    const parsedAmt = hasAmt ? Number(overrides.amount) : NaN;
    const amount = Number.isFinite(parsedAmt) && parsedAmt >= 0 ? parsedAmt : (isRmb ? 100000 : 20000);
    const rawRf = overrides.rfRate;
    const rfRate =
      rawRf !== undefined && rawRf !== null && rawRf !== "" && Number.isFinite(Number(rawRf)) && Number(rawRf) >= 0
        ? Number(rawRf)
        : null;
    const planStartDate = isValidIsoDate(overrides.planStartDate) ? overrides.planStartDate : null;
    const delSet = new Set(Array.isArray(overrides.deletedFillIds) ? overrides.deletedFillIds : []);
    const fills = sanitizeFills(overrides.fills, etfCode, id).filter((f) => !delSet.has(f.id));
    return {
      id,
      name: String(overrides.name || (isRmb ? "人民币场内纳指计划" : "主账本 · 美元 QQQM")).slice(0, 32),
      market,
      etfCode,
      amount,
      rfRate,
      quoteSource: overrides.quoteSource === "close" || overrides.quoteSource === "custom" ? overrides.quoteSource : "auto",
      customPrice: Number.isFinite(Number(overrides.customPrice)) && Number(overrides.customPrice) > 0 ? Number(overrides.customPrice) : null,
      planStartDate,
      fills,
      updatedAt: Number.isFinite(Number(overrides.updatedAt)) && Number(overrides.updatedAt) > 0 ? Number(overrides.updatedAt) : 1,
    };
  }

  function readLegacyInitialStore() {
    const fallbackMain = createBookRecord({ id: "b_main", name: window.wealthVault?.isUnlocked?.() ? "主账本 · 美元 QQQM" : "演示账本 · 美元 QQQM", market: "qqqm_usd", amount: 10000 });
    const base = {
      activeBookId: "b_main",
      bookOrder: ["b_main"],
      books: { b_main: fallbackMain },
      ui: defaultUiPrefs(),
    };
    try {
      const rawV4 = window.wealthVault ? window.wealthVault.getItem(STORAGE_KEY_V4) : localStorage.getItem(STORAGE_KEY_V4);
      if (rawV4) {
        const parsed = JSON.parse(rawV4);
        if (parsed && typeof parsed === "object" && parsed.books && typeof parsed.books === "object") {
          const delBooks = new Set(Array.isArray(parsed.deletedBookIds) ? parsed.deletedBookIds : []);
          const books = {};
          for (const [bid, bk] of Object.entries(parsed.books)) {
            if (bk && typeof bk === "object" && !delBooks.has(bid)) {
              const safeBid = sanitizeId(bid, makeBookId);
              books[safeBid] = createBookRecord({ ...bk, id: safeBid });
            }
          }
          const ids = Object.keys(books);
          if (ids.length > 0) {
            const order = Array.isArray(parsed.bookOrder)
              ? [...new Set([...parsed.bookOrder.filter((id) => books[id]), ...ids])]
              : ids;
            const active = books[parsed.activeBookId] ? parsed.activeBookId : order[0];
            return {
              activeBookId: active,
              bookOrder: order,
              books,
              ui: { ...defaultUiPrefs(), ...(parsed.ui || {}) },
            };
          }
        }
      }
      const rawV3 = window.wealthVault ? null : localStorage.getItem(STORAGE_KEY_V3_LEGACY);
      if (rawV3) {
        const old = JSON.parse(rawV3);
        if (old && typeof old === "object") {
          const mainBk = createBookRecord({
            id: "b_main",
            name: "主账本 · 美元 QQQM",
            market: "qqqm_usd",
            amount: old.amount,
            rfRate: old.rfRate,
            quoteSource: old.quoteSource,
            customPrice: old.customPrice,
            planStartDate: old.planStartDate,
            fills: old.fills,
            deletedFillIds: old.deletedFillIds,
          });
          return {
            activeBookId: "b_main",
            bookOrder: ["b_main"],
            books: { b_main: mainBk },
            ui: {
              ...defaultUiPrefs(),
              chartRange: old.chartRange || "1y",
              chartSub: old.chartSub || "dd2y",
              showZones: old.showZones !== false,
              showMAs: old.showMAs !== false,
              showMarkers: old.showMarkers !== false,
              benchTab: old.benchTab || "full_27y",
              quadTrail: old.quadTrail || "60d",
              quadSpan: old.quadSpan || "full",
            },
          };
        }
      }
      const rawV2 = window.wealthVault ? null : localStorage.getItem(STORAGE_KEY_V2_LEGACY);
      if (rawV2) {
        const old = JSON.parse(rawV2);
        if (old && typeof old === "object") {
          const migratedFills = [];
          if (old.completed && typeof old.completed === "object") {
            for (const [k, v] of Object.entries(old.completed)) {
              const dt = String(v?.at || new Date().toISOString().slice(0, 10)).slice(0, 10);
              if (v?.done && Number(v.fillPrice) > 0 && Number(v.shares) > 0 && isValidIsoDate(dt)) {
                migratedFills.push({
                  id: sanitizeId(`legacy_${k}_${dt}`, makeFillId),
                  date: dt,
                  fillPrice: Number(v.fillPrice),
                  shares: Number(v.shares),
                  symbol: "QQQM",
                  updatedAt: 1,
                });
              }
            }
          }
          const mainBk = createBookRecord({
            id: "b_main",
            name: "主账本 · 美元 QQQM",
            market: "qqqm_usd",
            amount: old.amount,
            rfRate: old.rfRate,
            fills: migratedFills,
          });
          return { ...base, books: { b_main: mainBk } };
        }
      }
    } catch {}
    return base;
  }

  // 测试钩子：可模拟存储配额超限 / 权限拒写
  let _storageFaultInjected = false;
  function setStorageFaultForTest(flag) {
    _storageFaultInjected = Boolean(flag);
  }

  function stripBookScalars(book) {
    return {
      id: book.id,
      name: book.name,
      market: book.market,
      etfCode: book.etfCode,
      amount: book.amount,
      rfRate: book.rfRate,
      quoteSource: book.quoteSource,
      customPrice: book.customPrice,
      planStartDate: book.planStartDate,
      updatedAt: book.updatedAt || Date.now(),
    };
  }

  function assembleStoreSnapshot(bookRows, fillRows, orderArr, uiObj, preferredActiveId) {
    const books = {};
    for (const rawB of bookRows) {
      if (!rawB || !rawB.id) continue;
      books[rawB.id] = createBookRecord({ ...rawB, fills: [] });
    }
    if (!Object.keys(books).length) {
      const fb = createBookRecord({ id: "b_main", name: "主账本 · 美元 QQQM", market: "qqqm_usd", amount: 20000 });
      books.b_main = fb;
    }
    for (const rawF of fillRows) {
      if (!rawF || !rawF.bookId || !books[rawF.bookId]) continue;
      books[rawF.bookId].fills.push(rawF);
    }
    for (const bk of Object.values(books)) {
      const defSym = bk.market === "cn_etf_rmb" ? bk.etfCode : "QQQM";
      bk.fills = sanitizeFills(bk.fills, defSym, bk.id);
    }
    const ids = Object.keys(books);
    const bookOrder = Array.isArray(orderArr)
      ? [...new Set([...orderArr.filter((id) => books[id]), ...ids])]
      : ids;
    const activeBookId = preferredActiveId && books[preferredActiveId] ? preferredActiveId : bookOrder[0];
    return {
      version: 5,
      activeBookId,
      bookOrder,
      books,
      ui: { ...defaultUiPrefs(), ...(uiObj || {}) },
    };
  }

  // 双模事务适配器：浏览器使用原生 IndexedDB 串行 readwrite 事务；无 IndexedDB 的 Node VM 测试使用同步原子事务
  function createLedgerRepo(onExternalSync) {
    const hasIdb = !(typeof window !== "undefined" && window.wealthVault) && typeof window !== "undefined" && window.indexedDB && typeof window.indexedDB.open === "function";
    let bc = null;
    if (typeof BroadcastChannel === "function") {
      try {
        bc = new BroadcastChannel(BC_CHANNEL_NAME);
        bc.onmessage = (ev) => {
          if (ev?.data?.tabId && ev.data.tabId !== TAB_ID) {
            onExternalSync?.();
          }
        };
      } catch {
        bc = null;
      }
    }

    const notifyPeers = () => {
      try { bc?.postMessage({ tabId: TAB_ID, at: Date.now() }); } catch {}
    };

    if (!hasIdb) {
      // 同步原子事务适配器（供无 IndexedDB 的 Node VM 单测环境，具备同等防重、防超支、字段级补丁与拒写回滚语义）
      const readSyncDisk = (preferredActive) => {
        const legacy = readLegacyInitialStore();
        if (preferredActive && legacy.books[preferredActive]) legacy.activeBookId = preferredActive;
        return legacy;
      };
      const writeSyncDisk = (st) => {
        if (_storageFaultInjected) throw new Error("Simulated QuotaExceededError");
        const serialized = JSON.stringify({
          version: 4,
          activeBookId: st.activeBookId,
          bookOrder: st.bookOrder,
          books: st.books,
          deletedBookIds: [],
          ui: st.ui,
        });
        if (window.wealthVault) window.wealthVault.setItem(STORAGE_KEY_V4, serialized);
        else localStorage.setItem(STORAGE_KEY_V4, serialized);
      };
      const runSyncMutate = (preferredActive, mutator) => {
        try {
          const cur = readSyncDisk(preferredActive);
          const metaRes = mutator(cur) || {};
          writeSyncDisk(cur);
          notifyPeers();
          return { ok: true, store: readSyncDisk(metaRes.nextActiveId || preferredActive), meta: metaRes, isSync: true };
        } catch (err) {
          return { ok: false, error: err?.message || String(err), isSync: true };
        }
      };
      return {
        isAsyncIdb: false,
        init(preferredActive) {
          return { ok: true, store: readSyncDisk(preferredActive), isSync: true };
        },
        reload(preferredActive) {
          return { ok: true, store: readSyncDisk(preferredActive), isSync: true };
        },
        mutate: runSyncMutate,
      };
    }

    // 真实浏览器原生 IndexedDB ACID 事务引擎
    let dbPromise = null;
    function openDb() {
      if (dbPromise) return dbPromise;
      dbPromise = new Promise((resolve, reject) => {
        let req;
        try {
          req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
        } catch (err) {
          dbPromise = null;
          reject(err);
          return;
        }
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "k" });
          if (!db.objectStoreNames.contains("books")) db.createObjectStore("books", { keyPath: "id" });
          if (!db.objectStoreNames.contains("fills")) {
            const fs = db.createObjectStore("fills", { keyPath: "id" });
            fs.createIndex("by_book", "bookId", { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
          dbPromise = null;
          reject(req.error || new Error("IndexedDB open failed"));
        };
      });
      return dbPromise;
    }

    const reqToPromise = (r) =>
      new Promise((resolve, reject) => {
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });

    async function readAllInTx(tx, preferredActive) {
      const metaStore = tx.objectStore("meta");
      const booksStore = tx.objectStore("books");
      const fillsStore = tx.objectStore("fills");
      const [orderRec, uiRec, bookRows, fillRows] = await Promise.all([
        reqToPromise(metaStore.get("bookOrder")),
        reqToPromise(metaStore.get("ui")),
        reqToPromise(booksStore.getAll()),
        reqToPromise(fillsStore.getAll()),
      ]);
      return assembleStoreSnapshot(bookRows || [], fillRows || [], orderRec?.v, uiRec?.v, preferredActive);
    }

    async function ensureInitialized(preferredActive) {
      const db = await openDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(["meta", "books", "fills"], "readwrite");
        let snapshotOut = null;
        tx.oncomplete = () => resolve({ ok: true, store: snapshotOut });
        tx.onerror = () => reject(tx.error || new Error("IndexedDB init transaction failed"));
        tx.onabort = () => reject(tx.error || new Error("IndexedDB init transaction aborted"));

        (async () => {
          const metaStore = tx.objectStore("meta");
          const booksStore = tx.objectStore("books");
          const fillsStore = tx.objectStore("fills");
          const initFlag = await reqToPromise(metaStore.get("initialized"));
          if (!initFlag?.v) {
            const seed = readLegacyInitialStore();
            metaStore.put({ k: "initialized", v: true });
            metaStore.put({ k: "bookOrder", v: seed.bookOrder });
            metaStore.put({ k: "ui", v: seed.ui });
            for (const bk of Object.values(seed.books)) {
              booksStore.put(stripBookScalars(bk));
              for (const f of bk.fills) {
                fillsStore.put({ ...f, bookId: bk.id });
              }
            }
          }
          snapshotOut = await readAllInTx(tx, preferredActive || null);
        })().catch((e) => {
          try { tx.abort(); } catch {}
          reject(e);
        });
      });
    }

    async function reloadFromDb(preferredActive) {
      const db = await openDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(["meta", "books", "fills"], "readonly");
        let snapshotOut = null;
        tx.oncomplete = () => resolve({ ok: true, store: snapshotOut });
        tx.onerror = () => reject(tx.error || new Error("IndexedDB read failed"));
        readAllInTx(tx, preferredActive).then((s) => { snapshotOut = s; }).catch(reject);
      });
    }

    async function mutateInIdb(preferredActive, mutator) {
      if (_storageFaultInjected) {
        return { ok: false, error: "模拟存储写入被拒绝（QuotaExceededError / 权限受限）" };
      }
      try {
        const db = await openDb();
        const res = await new Promise((resolve, reject) => {
          const tx = db.transaction(["meta", "books", "fills"], "readwrite");
          let snapshotOut = null;
          let metaRes = {};
          tx.oncomplete = () => resolve({ ok: true, store: snapshotOut, meta: metaRes });
          tx.onerror = () => reject(tx.error || new Error("IndexedDB 写入事务失败"));
          tx.onabort = () => reject(tx.error || new Error("IndexedDB 写入事务中止"));

          (async () => {
            const cur = await readAllInTx(tx, preferredActive);
            const mStore = tx.objectStore("meta");
            const bStore = tx.objectStore("books");
            const fStore = tx.objectStore("fills");
            metaRes = (await mutator(cur, { mStore, bStore, fStore, reqToPromise })) || {};
            if (metaRes.abortedReason) {
              // 业务层校验拦截（如防重或余额不足），无需抛存储级错误，只取消写入并返回业务提示
              snapshotOut = await readAllInTx(tx, metaRes.nextActiveId || preferredActive);
              return;
            }
            snapshotOut = await readAllInTx(tx, metaRes.nextActiveId || preferredActive);
          })().catch((err) => {
            try { tx.abort(); } catch {}
            reject(err);
          });
        });
        if (!res.meta?.abortedReason) notifyPeers();
        return res;
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
    }

    return {
      isAsyncIdb: true,
      init: (pref) => ensureInitialized(pref).catch((err) => ({ ok: false, error: err?.message || String(err) })),
      reload: (pref) => reloadFromDb(pref).catch((err) => ({ ok: false, error: err?.message || String(err) })),
      mutate: mutateInIdb,
      async resetAndReloadFromV4ForTest(pref) {
        const db = await openDb();
        await new Promise((resolve, reject) => {
          const tx = db.transaction(["meta", "books", "fills"], "readwrite");
          tx.oncomplete = resolve;
          tx.onerror = () => reject(tx.error);
          tx.objectStore("meta").clear();
          tx.objectStore("books").clear();
          tx.objectStore("fills").clear();
        });
        return ensureInitialized(pref);
      },
    };
  }

  function settleResult(resOrPromise, onDone) {
    if (resOrPromise && typeof resOrPromise.then === "function") {
      resOrPromise.then(onDone);
    } else {
      onDone(resOrPromise);
    }
  }

  function getActiveBook(store) {
    return store.books[store.activeBookId] || store.books[store.bookOrder[0]];
  }

  // 与后端 v2_qqqm.py 逐行同构的 V3.3 中途变档剩余笔数公式
  function calcRemainingTranches(doneN, remCash, totalBudget, targetTranches) {
    if (!(remCash > 1e-6) || !(totalBudget > 0) || !(targetTranches > 0)) return 0;
    if (doneN <= 0) return targetTranches;
    const byCap = Math.ceil(remCash / (totalBudget * 0.255));
    return Math.max(1, targetTranches - doneN, byCap);
  }

  function classifyV3Regime(macroState, structuralFreeze, structuralBubble, belowMa200, dataMissing, dd2yPct, dev200Pct) {
    if (dataMissing || (macroState !== "green" && macroState !== "red")) {
      return {
        id: "data_paused",
        code: "P",
        quadrant: "数据缺失 / 过期 · 暂停自动建议",
        tone: "danger",
        tranches: 0,
        weeks: 0,
        first_pct: 0,
        rest_pct: 0,
        step_days: 0,
        summary: "宏观双灯（BAA10Y / NFCI）或核心行情数据缺失/过期（stale）：遵循 Fail-Closed 安全原则，暂停自动建仓建议，请先点击刷新确认数据恢复。",
      };
    }
    if (macroState === "red" || structuralFreeze || structuralBubble || belowMa200) {
      const reasons = [];
      if (macroState === "red") reasons.push("信用/金融双灯亮红");
      if (structuralFreeze) reasons.push("绝对信用冻结");
      if (structuralBubble) reasons.push("极端估值泡沫");
      if (belowMa200) reasons.push(`跌破200日年线下方2%${Number.isFinite(dev200Pct) ? `（现 ${dev200Pct >= 0 ? "+" : ""}${dev200Pct.toFixed(1)}%）` : ""}`);
      return {
        id: "defense_24w",
        code: "R",
        quadrant: "防守慢接 · 24 周 7 笔按月买",
        tone: "danger",
        tranches: 7,
        weeks: 24,
        first_pct: 16,
        rest_pct: 14,
        step_days: 20,
        summary: `触发防守护栏（${reasons.join("；")}）：强制拉长至精确 24 周（半年）分 7 笔纯时间按月慢买（首笔 16%，此后每 20 交易日买 14%，不猜底不提前接刀），余钱放短债/货基吃息；每周五美股收盘锁定复核一次（周中不闪切），待周五收盘重回 MA200−2% 上方且双灯全绿后下周切回双周买。`,
      };
    }
    const maPosTxt =
      Number.isFinite(dev200Pct) && dev200Pct < 0
        ? "处于 200 日年线 −2% 缓冲带上方"
        : "站在 200 日年线上方";
    return {
      id: "normal_6w",
      code: "G",
      quadrant: "绿灯顺风 · 6 周 4 笔双周买",
      tone: "ok",
      tranches: 4,
      weeks: 6,
      first_pct: 25,
      rest_pct: 25,
      step_days: 10,
      summary:
        Number.isFinite(dd2yPct) && dd2yPct <= -5
          ? `信用双灯绿灯、底盘健康且${maPosTxt}（距 2 年高点 ${dd2yPct.toFixed(1)}%）：采用精确 6 周分 4 笔纯时间双周买（每 10 交易日买 25%），每周五美股收盘锁定复核一次，余钱放短债/货基吃息。`
          : `信用双灯绿灯、无泡沫且${maPosTxt}：采用精确 6 周分 4 笔纯时间双周买完（首笔 25%，每 10 交易日买 25%）；每周五美股收盘锁定复核一次（周中不闪切），余钱放短债/货基吃息。`,
    };
  }

  function getCnEtfItems(sys) {
    const items = sys?.cn_etfs?.items;
    return Array.isArray(items) ? items : [];
  }

  function freshTime(value, nowMs = Date.now()) {
    const age = nowMs - Date.parse(value);
    return Number.isFinite(age) && age >= -300000 && age <= 75 * 60000;
  }

  function isSnapshotFresh(snapshot, nowMs = Date.now()) {
    return !snapshot?.error && !snapshot?.offline && freshTime(snapshot?.updated, nowMs) &&
      nowMs < Date.parse(snapshot?.valid_until);
  }

  function matchesCore(sys, snapshot) {
    const qqq = snapshot?.readings?.QQQ;
    return Boolean(qqq?.close?.date && qqq?.weekly?.length &&
      sys?.as_of === qqq.close.date && sys.weekly_lock?.lock_date === qqq.weekly.at(-1).date);
  }

  function expectedCnDay(nowMs = Date.now()) {
    const bj = new Date(nowMs + 8 * 3600000);
    if (bj.getUTCHours() * 60 + bj.getUTCMinutes() < 570) bj.setUTCDate(bj.getUTCDate() - 1);
    for (let i = 0; i < 20; i++) {
      const day = bj.toISOString().slice(0, 10);
      if (isCnTradingDay(day)) return day;
      bj.setUTCDate(bj.getUTCDate() - 1);
    }
    return null;
  }

  function validCnItems(sys, nowMs = Date.now()) {
    const day = expectedCnDay(nowMs);
    if (!sys?.cn_etfs?.healthy || !day || diffIsoDays(day, bjTodayIso(nowMs)) > 7) return [];
    return getCnEtfItems(sys).filter(it => it?.quote_day === day && isCnItemTradable(it));
  }

  function snapshotForSummary(snapshot, nowMs = Date.now()) {
    if (!isSnapshotFresh(snapshot, nowMs)) return {};
    const sys = snapshot.qqqm_system;
    const semi = snapshot.semiconductor;
    const paused = !matchesCore(sys, snapshot) || evaluateExecutionHealth(sys, null, nowMs).usPaused;
    const items = paused ? [] : validCnItems(sys, nowMs);
    const cheapest = items.find(it => it.is_cheapest);
    const semiOk = semi && !semi.error && !semi.stale && freshTime(semi.checked, nowMs) &&
      semi.as_of && semi.as_of === snapshot.readings?.QQQ?.close?.date &&
      (semi.signal?.state !== "blue" || (semi.credit_ladder?.macro_state === "green" &&
       semi.triggers?.buy_checklist?.length === 5 && semi.triggers.buy_checklist.every(c => c?.passed === true)));
    return {...snapshot, semiconductor:semiOk ? semi : null,
      qqqm_system:paused ? null : {...sys, live_preview:null,
        qqqm:{...sys.qqqm, price:sys.qqqm.close, regime:sys.towers.regime},
        cn_etfs:{...sys.cn_etfs, items, cheapest_code:cheapest?.code}}};
  }

  function isCnItemTradable(it) {
    if (!it || typeof it !== "object") return false;
    if (it.tradable !== true || it.suspended === true || it.status !== "ready") return false;
    if (!isValidIsoDate(it.quote_day) || !isCnTradingDay(it.quote_day)) return false;
    return Number.isFinite(Number(it.price)) && Number(it.price) > 0;
  }

  // 全局唯一权威“行情可执行健康门禁”（首页脉冲、排期、微信分享、打卡、参考价 100% 共用）
  function evaluateExecutionHealth(sys, book = null, nowMs = Date.now()) {
    const qm = sys?.qqqm || {};
    const fac = sys?.factors || {};
    const dh = sys?.data_health || {};
    const reg = sys?.towers?.regime || classifyV3Regime("stale", false, false, false, true, null, null);
    const nyToday = nyTodayIso(nowMs);
    const bjToday = bjTodayIso(nowMs);

    let usPaused = false;
    let usReason = "";
    if (!sys || sys.isMissingSnapshot || sys.stale === true) {
      usPaused = true;
      usReason = dh.reason || "本机快照断流或已标记过期（stale）";
    } else if (dh.ok !== true || dh.macro_stale || fac.macro_stale || !["green", "red"].includes(fac.macro_state)) {
      usPaused = true;
      usReason = `美股行情或宏观双灯未就绪（${fac.macro_state || "stale"}）`;
    } else if (dh.native_qqqm_ok !== true || qm.is_proxy === true || qm.price_source === "proxy") {
      usPaused = true;
      usReason = "缺失原生 QQQM 确认收盘行情（当前仅含代理参考价，暂停自动下单建议）";
    } else if (!Number.isFinite(Number(qm.close)) || Number(qm.close) <= 0) {
      usPaused = true;
      usReason = "QQQM 收盘价缺失";
    } else if (!isValidIsoDate(sys.as_of)) {
      usPaused = true;
      usReason = "美股基准收盘日期格式无效";
    } else {
      const ageDays = diffIsoDays(sys.as_of, nyToday);
      if (!Number.isFinite(ageDays) || ageDays < 0 || ageDays > 7) {
        usPaused = true;
        usReason = ageDays < 0
          ? `美股行情日期异常超前（${sys.as_of} 晚于美东今日 ${nyToday}）`
          : `美股行情已超过 7 天未更新（基准 ${sys.as_of}，距今 ${ageDays} 天）`;
      } else if (!(nowMs < Date.parse(sys.valid_until))) {
        usPaused = true;
        usReason = "等待最近应到的美股常规收盘确认";
      } else if (!freshTime(sys.checked, nowMs)) {
        usPaused = true;
        usReason = "本机快照检查时间异常或已超过 75 分钟未同步";
      }
    }
    if (!usPaused && (reg.id === "data_paused" || reg.code === "P")) {
      usPaused = true;
      usReason = "策略状态机处于数据暂停态";
    }

    const isRmb = book?.market === "cn_etf_rmb";
    let cnPaused = false;
    let cnReason = "";
    const tradableCnItems = isRmb ? validCnItems(sys, nowMs) : [];
    if (isRmb) {
      if (!sys?.cn_etfs?.healthy || tradableCnItems.length === 0) {
        cnPaused = true;
        cnReason = "人民币场内 ETF 报价缺失、过期或全池停牌";
      }
    }

    const isPaused = usPaused || cnPaused;
    return {
      isPaused,
      usPaused,
      cnPaused,
      pauseReason: usPaused ? usReason : cnReason,
      tradableCnItems,
      nyToday,
      bjToday,
    };
  }

  function computeCashPool(book, realSpotPx, totalBudget, priceBySymbol = null) {
    const isRmb = book.market === "cn_etf_rmb";
    const defSym = isRmb ? book.etfCode : "QQQM";
    const fills = sanitizeFills(book.fills, defSym, book.id);
    let spentUsd = 0;
    let totalShares = 0;
    let marketVal = 0;
    let pricedCost = 0;
    let unpricedCount = 0;
    const unpricedSymbols = new Set();
    const safeBudget = Number.isFinite(totalBudget) && totalBudget >= 0 ? totalBudget : 0;

    for (const f of fills) {
      const cost = f.fillPrice * f.shares;
      spentUsd += cost;
      totalShares += f.shares;
      let symPx = null;
      if (isRmb) {
        const candidate = priceBySymbol && priceBySymbol[f.symbol];
        if (Number.isFinite(candidate) && candidate > 0) symPx = candidate;
      } else if (Number.isFinite(realSpotPx) && realSpotPx > 0) {
        symPx = realSpotPx;
      }
      if (symPx !== null) {
        marketVal += f.shares * symPx;
        pricedCost += cost;
      } else {
        unpricedCount += 1;
        unpricedSymbols.add(f.symbol);
      }
    }
    const avgCost = totalShares > 0 ? spentUsd / totalShares : null;
    const hasCompleteValuation = totalShares > 0 && unpricedCount === 0 && pricedCost > 0;
    const pnlUsd = hasCompleteValuation ? marketVal - spentUsd : null;
    const pnlPct = hasCompleteValuation && spentUsd > 0 ? (pnlUsd / spentUsd) * 100 : null;
    const remCash = Math.max(0, safeBudget - spentUsd);
    const overSpent = Math.max(0, spentUsd - safeBudget);
    return {
      fills,
      fillCount: fills.length,
      spentUsd,
      totalShares,
      avgCost,
      marketVal,
      hasCompleteValuation,
      unpricedCount,
      unpricedSymbols: [...unpricedSymbols],
      pnlUsd,
      pnlPct,
      remCash,
      overSpent,
      firstFillDate: fills.length > 0 ? fills[0].date : null,
      lastFillDate: fills.length > 0 ? fills[fills.length - 1].date : null,
    };
  }

  function resolveSystemPayload(rawData, fullSnapshot) {
    const sys = rawData || fullSnapshot?.qqqm_system || null;
    if (!sys || !sys.qqqm || !Number.isFinite(Number(sys.qqqm.close))) {
      return {
        version: "3.3-paused",
        as_of: fullSnapshot?.readings?.QQQ?.close?.date || "",
        checked: fullSnapshot?.updated || "",
        isMissingSnapshot: true,
        stale: true,
        data_health: { ok: false, macro_state: "stale", macro_stale: true, price_stale: true, native_qqqm_ok: false, dna_missing: true },
        qqqm: { close: null, peak_2y: null, ma20: null, ma60: null, ma200: null, dd2y_pct: null, dev200_pct: null, vol20_pct: null },
        factors: { macro_state: "stale", macro_red: false, macro_stale: true, below_ma200: false, rf_rate_pct: 3.88 },
        towers: {
          odds_score: null,
          risk_score: null,
          regime: classifyV3Regime("stale", false, false, false, true, null, null),
        },
        live_preview: null,
        history_daily: [],
        history_weekly: [],
        history_weekly_full: [],
        signal_markers: [],
        signal_markers_full: [],
        benchmarks: null,
        cn_etfs: null,
      };
    }
    return sys;
  }

  function buildWechatShareText(book, sys, reg, pool, remList, planPx, rfDec, totalInterest, isPaused = false, pauseReason = "", invalidBudget = false) {
    const isRmb = book.market === "cn_etf_rmb";
    if (isPaused) {
      return [
        `【纳指 100 建仓暂停提醒 · ${book.name}】`,
        `状态：🛑 Fail-Closed 安全暂停（${pauseReason || "美股行情/双灯或人民币场内报价缺失、过期或停牌"}）`,
        `说明：系统严禁在数据异常时输出自动建仓排期，请先刷新确认数据恢复后再执行。`,
        `当前账本已记录成交：${pool.fillCount} 笔（实付 ${fmtMoney(pool.spentUsd, isRmb, 0)}）。`,
      ].join("\n");
    }

    const isDefense = reg.id === "defense_24w" || reg.code === "R";
    const cnItems = isRmb ? validCnItems(sys) : [];
    const pickedEtf = isRmb ? (cnItems.find((x) => x.code === book.etfCode) || cnItems[0] || null) : null;
    const bestEtf = isRmb ? (cnItems.find((x) => x.is_cheapest) || cnItems[0] || null) : null;
    const amt = invalidBudget ? 0 : resolveBookAmount(book);
    const lines = [
      `【纳指 100 纯时间稳健建仓计划 V3.3 · ${book.name}】`,
      `生成基准：美股 ${sys.as_of || "最新"} 收盘 | 通道：${isRmb ? `🇨🇳 人民币场内 ETF (${pickedEtf ? `${pickedEtf.code} ${pickedEtf.name}` : book.etfCode})` : "🇺🇸 美元现货 QQQM"}`,
      `当前节奏：${isDefense ? "🟣 防守慢接 · 24周7笔按月买（每周五收盘锁定 · 纯时间纪律）" : "🟢 绿灯顺风 · 6周4笔双周买（每周五收盘锁定 · 纯时间纪律）"}${sys.weekly_lock?.lock_date ? `（锁定于 ${sys.weekly_lock.lock_date}，下次复核 ${sys.weekly_lock.next_review_date || "下周五"}）` : ""}`,
      `触发依据：美股双灯 ${sys.factors?.macro_red ? "🔴红灯" : "🟢绿灯"} | QQQM 现 $${fmtNum(sys.qqqm?.close)} vs 年线 $${fmtNum(sys.qqqm?.ma200)} (${fmtPct(sys.qqqm?.dev200_pct, true, 1)})`,
      `资金概况：总预算 ${invalidBudget ? "未设有效预算" : fmtMoney(amt, isRmb)} | 已买 ${pool.fillCount} 笔 (${fmtMoney(pool.spentUsd, isRmb)}) | ${pool.overSpent > 0.005 ? `⚠️ 已超支 ${fmtOverSpent(pool.overSpent, isRmb)}` : `剩余 ${fmtMoney(pool.remCash, isRmb)}`}`,
    ];
    if (isRmb && bestEtf) {
      lines.push(
        `横向比价：${bestEtf.quote_day || "最新"} 同日低费率最便宜为 ${bestEtf.code} ${bestEtf.name}（现价 ${fmtPx(bestEtf.price, true)}，同日估算溢价 ${fmtPct(bestEtf.est_prem_pct, true, 1)}，费率 ${bestEtf.fee_pct}%，近60日中位 ${fmtPct(bestEtf.med60_prem_pct, true, 1)} 仅供参考）`
      );
      if (sys.cn_etfs?.overnight_us_date && Number.isFinite(bestEtf.next_open_est_nav)) {
        lines.push(
          `下一开盘参考：基准 ${sys.cn_etfs.overnight_us_date}${Number.isFinite(sys.cn_etfs.overnight_us_chg_pct) ? ` 美股 ${fmtPct(sys.cn_etfs.overnight_us_chg_pct, true, 2)}` : ""}，理论参考净值 ${bestEtf.next_open_est_nav.toFixed(4)}（未混入同日溢价）`
        );
      }
    }
    if (invalidBudget || amt <= 0) {
      lines.push("", "⚠️ 请先设置大于 0 的本轮投入预算。");
    } else if (pool.overSpent > 0.005) {
      lines.push("", `⚠️ 当前账本已超支 ${fmtOverSpent(pool.overSpent, isRmb)}，已停止后续排期，请核对预算或成交记录。`);
    } else if (remList && remList.length) {
      lines.push("", `📅 剩余 ${remList.length} 笔排期（参考价 ${fmtPx(planPx, isRmb)}，2025–2030 已跳${isRmb ? "A股" : "美股"}休市日）：`);
      for (const tr of remList) {
        const qtyTxt = isRmb ? `${tr.wholeSh}股 (${Math.round(tr.wholeSh / 100)}手)` : (tr.wholeSh >= 1 ? `约${tr.wholeSh}股` : `约${tr.exactSh.toFixed(2)}股`);
        const calNote = tr.outOfCalendar ? " (超2030表·未扣节假日)" : (tr.isFutureAnchorFirst ? " (未来锚点预演)" : (tr.waitTd === 0 ? "(首笔)" : ""));
        lines.push(`  第${tr.idx}笔 | ${tr.execDate}${calNote} | ${fmtMoney(tr.usd, isRmb)} (${tr.pctOfTotal}%) | ${qtyTxt}`);
      }
      lines.push(`待买闲钱放${isRmb ? "银华日利 511880 / 华宝添益 511990" : "SGOV / BIL 短债 ETF"}（按 ${fmtPct(rfDec * 100, false, 2)} 年化约增收 ${fmtMoney(totalInterest, isRmb)}）`);
    } else if (pool.remCash < 1) {
      lines.push("", "✅ 本轮预算已全部买入完毕，长持为主。");
    }
    lines.push("", "核心纪律：按美股原生双灯+200日年线定快慢，全程纯时间纪律不猜底；只投 3–5 年闲钱。");
    return lines.join("\n");
  }

  function exportBookJson(book) {
    return JSON.stringify(
      {
        schema: "wealth-guide-qqqm-book/v2",
        exportedAt: new Date().toISOString(),
        book: {
          name: book.name,
          market: book.market,
          etfCode: book.etfCode,
          amount: resolveBookAmount(book),
          rfRate: book.rfRate,
          planStartDate: book.planStartDate,
          fills: book.fills,
        },
      },
      null,
      2
    );
  }

  function parseImportedBook(rawText) {
    const obj = JSON.parse(String(rawText || ""));
    const src = obj?.book && typeof obj.book === "object" ? obj.book : obj;
    if (!src || typeof src !== "object" || (!Number.isFinite(Number(src.amount)) && !Array.isArray(src.fills))) {
      throw new Error("无效的账本 JSON 格式");
    }
    if (src.planStartDate !== undefined && src.planStartDate !== null && src.planStartDate !== "") {
      if (!isValidIsoDate(String(src.planStartDate))) {
        throw new Error(`无效的启动锚点日期：${src.planStartDate}`);
      }
    }
    if (Array.isArray(src.fills)) {
      for (const f of src.fills) {
        if (!f || typeof f !== "object") throw new Error("成交明细中包含无效条目");
        const dStr = String(f.date || "").slice(0, 10);
        if (!isValidIsoDate(dStr)) throw new Error(`无效的成交日期：${f.date}`);
        if (!(Number(f.fillPrice) > 0) || !(Number(f.shares) > 0)) {
          throw new Error(`成交价格或股数必须大于 0（日期 ${dStr}）`);
        }
      }
    }
    const market = src.market === "cn_etf_rmb" ? "cn_etf_rmb" : "qqqm_usd";
    const defSym = market === "cn_etf_rmb" ? sanitizeSymbol(src.etfCode, "513390") : "QQQM";
    const newBookId = makeBookId();
    const cleanFills = sanitizeFills(src.fills, defSym, newBookId).map((f) => ({
      ...f,
      id: makeFillId(),
      bookId: newBookId,
      updatedAt: Date.now(),
    }));
    const amtNum = Number(src.amount);
    return createBookRecord({
      id: newBookId,
      name: (src.name ? String(src.name) : "导入的账本").slice(0, 26) + " (导入)",
      market,
      etfCode: defSym,
      amount: Number.isFinite(amtNum) && amtNum >= 0 ? amtNum : (market === "cn_etf_rmb" ? 100000 : 20000),
      rfRate: src.rfRate,
      planStartDate: src.planStartDate || null,
      fills: cleanFills,
      updatedAt: Date.now(),
    });
  }

  // 首页脉冲与主模块共用同一 evaluateExecutionHealth 判定
  function syncHomePulse(sys, nowMs = Date.now()) {
    const pulse = document.getElementById("home-qqqm-pulse");
    if (!pulse || !sys) return;
    const badgeEl = document.getElementById("home-qqqm-badge");
    const headEl = document.getElementById("home-qqqm-headline");
    const metaEl = document.getElementById("home-qqqm-metrics");
    const reg = sys.towers?.regime || classifyV3Regime("stale", false, false, false, true, null, null);
    const health = evaluateExecutionHealth(sys, null, nowMs);

    if (health.usPaused) {
      if (badgeEl) { badgeEl.textContent = "数据暂停"; badgeEl.className = "chip danger"; }
      if (headEl) headEl.textContent = `${health.pauseReason} · 已暂停自动建仓建议`;
      if (metaEl) metaEl.innerHTML = `<span>状态 <b>Fail-Closed 安全暂停</b></span><span>请点击顶部刷新恢复</span>`;
      return;
    }

    const useFreshExt = Boolean(sys.live_preview?.is_extended);
    const px = useFreshExt ? sys.live_preview.price : sys.qqqm.close;
    const fac = sys.factors || {};
    const isDefense = reg.id === "defense_24w" || reg.code === "R";
    if (badgeEl) {
      badgeEl.textContent = isDefense ? "防守慢接" : "绿灯顺风";
      badgeEl.className = "chip " + (isDefense ? "danger" : "ok");
    }
    if (headEl) {
      headEl.textContent = `QQQM $${fmtNum(px)}${useFreshExt ? "（实时）" : ""} · ${reg.weeks} 周分 ${reg.tranches} 笔（首笔 ${reg.first_pct}% · ${isDefense ? "按月慢接" : "双周均衡"}）`;
    }
    if (metaEl) {
      const bestCn = validCnItems(sys, nowMs).find(x => x.is_cheapest);
      metaEl.innerHTML =
        `<span>年线 <b>${fmtPct(sys.qqqm.dev200_pct, true, 1)}</b></span>` +
        `<span>双灯 <b>${fac.macro_red ? "🔴 红灯" : "🟢 绿灯"}</b></span>` +
        (bestCn ? `<span>场内最便宜 <b>${escHtml(bestCn.code)} (${fmtPct(bestCn.est_prem_pct, true, 1)})</b></span>` : `<span>2Y回撤 <b>${fmtPct(sys.qqqm.dd2y_pct, true, 1)}</b></span>`);
    }
  }

  const instances = new WeakMap();

  function mountSkeleton(container) {
    container.innerHTML = `
      <div class="qqqm-hero" id="qqqm-hero-box">
        <div class="qqqm-hero-top">
          <div>
            <span class="qqqm-badge" id="qqqm-quad-badge">读取中…</span>
            <h3 class="qqqm-headline" id="qqqm-headline">正在加载双通道多账本极简建仓系统 V3.3…</h3>
            <p class="qqqm-summary" id="qqqm-summary"></p>
          </div>
          <div class="qqqm-quote-box" id="qqqm-quote-box"></div>
        </div>
        <div id="qqqm-pause-host"></div>
        <div class="qqqm-towers-grid" id="qqqm-towers-grid"></div>
        <div id="qqqm-switch-host"></div>
      </div>

      <section class="qqqm-console" aria-label="多独立账本与分批排期控制台">
        <div id="qqqm-storage-alert"></div>
        <div class="qqqm-books-bar" id="qqqm-books-bar">
          <div class="qqqm-books-tabs" id="qqqm-books-tabs" role="tablist" aria-label="独立账本切换"></div>
          <div class="qqqm-books-actions">
            <button type="button" class="qqqm-mini-btn primary" id="qqqm-btn-new-book">＋ 新建账本</button>
            <button type="button" class="qqqm-mini-btn" id="qqqm-btn-rename-book">重命名</button>
            <button type="button" class="qqqm-mini-btn" id="qqqm-btn-clone-book">复制</button>
            <button type="button" class="qqqm-mini-btn" id="qqqm-btn-share-wx" title="生成清爽文字版发微信给朋友">📋 复制微信计划</button>
            <button type="button" class="qqqm-mini-btn" id="qqqm-btn-export-book">📤 导出</button>
            <button type="button" class="qqqm-mini-btn" id="qqqm-btn-import-book">📥 导入</button>
            <button type="button" class="qqqm-mini-btn danger" id="qqqm-btn-del-book">删除</button>
          </div>
        </div>
        <div class="qqqm-book-drawer" id="qqqm-book-drawer" hidden></div>
        <div id="qqqm-cn-board-host"></div>

        <div class="qqqm-console-head">
          <div>
            <h3 id="qqqm-console-title">💰 现金建仓排期与独立实盘账本（双灯+年线纯时间纪律 · 自动跳休市日 · 事务级防丢单）</h3>
          </div>
          <div class="qqqm-mode-seg" role="group" aria-label="价格参考基准" id="qqqm-quote-seg">
            <button type="button" id="qqqm-qmode-auto" data-qmode="auto" aria-pressed="true">最新参考价</button>
            <button type="button" id="qqqm-qmode-close" data-qmode="close" aria-pressed="false">确认收盘价</button>
            <button type="button" id="qqqm-qmode-custom" data-qmode="custom" aria-pressed="false">假设试算价</button>
          </div>
        </div>

        <div class="qqqm-inputs-row qqqm-inputs-3col">
          <div class="qqqm-field">
            <label for="qqqm-inp-amount" id="qqqm-lbl-amount">本轮拟投入总现金（美元 USD）</label>
            <div class="qqqm-input-wrap">
              <span class="qqqm-input-prefix" id="qqqm-amt-prefix">$</span>
              <input type="number" id="qqqm-inp-amount" min="0" step="500" value="20000">
            </div>
          </div>
          <div class="qqqm-field">
            <label for="qqqm-inp-rf" id="qqqm-lbl-rf">待买期短债年化利率（可填 0）</label>
            <div class="qqqm-input-wrap">
              <input type="number" id="qqqm-inp-rf" min="0" max="15" step="0.05" value="3.88">
              <span class="qqqm-input-suffix">%</span>
            </div>
          </div>
          <div class="qqqm-field">
            <label for="qqqm-inp-start">建仓启动锚点日（锁定防飘移）</label>
            <div class="qqqm-input-wrap">
              <input type="date" id="qqqm-inp-start">
            </div>
          </div>
        </div>

        <div class="qqqm-presets" id="qqqm-presets">
          <span>快捷金额：</span>
          <span id="qqqm-presets-usd" style="display:inline-flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="qqqm-preset-btn" id="qqqm-preset-5k" data-amt="5000">$5,000</button>
            <button type="button" class="qqqm-preset-btn" id="qqqm-preset-10k" data-amt="10000">$10,000</button>
            <button type="button" class="qqqm-preset-btn" id="qqqm-preset-20k" data-amt="20000">$20,000</button>
            <button type="button" class="qqqm-preset-btn" id="qqqm-preset-30k" data-amt="30000">$30,000</button>
            <button type="button" class="qqqm-preset-btn" id="qqqm-preset-50k" data-amt="50000">$50,000</button>
            <button type="button" class="qqqm-preset-btn" id="qqqm-preset-100k" data-amt="100000">$100,000</button>
          </span>
          <span id="qqqm-presets-rmb" style="display:inline-flex;gap:6px;flex-wrap:wrap;" hidden>
            <button type="button" class="qqqm-preset-btn" id="qqqm-preset-cn-2w" data-amt="20000">¥2万</button>
            <button type="button" class="qqqm-preset-btn" id="qqqm-preset-cn-5w" data-amt="50000">¥5万</button>
            <button type="button" class="qqqm-preset-btn" id="qqqm-preset-cn-10w" data-amt="100000">¥10万</button>
            <button type="button" class="qqqm-preset-btn" id="qqqm-preset-cn-20w" data-amt="200000">¥20万</button>
            <button type="button" class="qqqm-preset-btn" id="qqqm-preset-cn-30w" data-amt="300000">¥30万</button>
            <button type="button" class="qqqm-preset-btn" id="qqqm-preset-cn-50w" data-amt="500000">¥50万</button>
          </span>
          <button type="button" class="qqqm-btn secondary" id="qqqm-btn-reset-ledger" style="margin-left:auto;" title="清空当前账本的已记录成交与启动锚点">清空当前账本成交</button>
        </div>

        <div class="qqqm-custom-px-row" id="qqqm-custom-row" hidden>
          <label for="qqqm-inp-custom-px"><strong id="qqqm-custom-lbl">纯价格预演（仅预览股数，禁止直接市价打卡，不影响账面实盘浮盈亏）· 假设价格：</strong></label>
          <div class="qqqm-input-wrap" style="width:150px;height:34px;">
            <span class="qqqm-input-prefix" id="qqqm-custom-prefix">$</span>
            <input type="number" id="qqqm-inp-custom-px" min="0.5" max="1000" step="0.05">
          </div>
          <span style="color:var(--muted);">如需录入实际成交，请切回最新参考价/确认收盘价或点击下方「手动补记成交」</span>
        </div>

        <div class="qqqm-cash-pool" id="qqqm-cash-pool"></div>
        <div class="qqqm-verdict-banner" id="qqqm-verdict-banner"></div>

        <div class="qqqm-table-wrap">
          <table class="qqqm-table" aria-label="剩余资金分批排期表">
            <thead>
              <tr>
                <th>剩余计划批次</th>
                <th>计划分配现金（占比）</th>
                <th id="qqqm-th-qty">按当前价预估股数</th>
                <th id="qqqm-th-date">精确美股交易日（已跳过休市日）</th>
                <th>执行规则</th>
                <th id="qqqm-th-int">待买期短债息</th>
                <th>实盘执行记录</th>
              </tr>
            </thead>
            <tbody id="qqqm-tranche-tbody"></tbody>
          </table>
        </div>

        <div class="qqqm-fills-panel" id="qqqm-fills-panel">
          <div class="qqqm-fills-head">
            <h4 id="qqqm-fills-title">📋 当前账本独立实盘成交（IndexedDB 原子事务持久化 · 跨页字段级防覆盖）</h4>
            <button type="button" class="qqqm-check-btn" id="qqqm-btn-add-fill">＋ 手动补记一笔成交</button>
          </div>
          <div class="qqqm-manual-form" id="qqqm-manual-fill-form" hidden></div>
          <div id="qqqm-fills-table-wrap"></div>
          <div class="qqqm-ledger-bar" id="qqqm-ledger-bar"></div>
        </div>
      </section>

      <section class="qqqm-chart-card" aria-label="QQQM 多周期趋势、均线与双灯+年线防守带">
        <div class="qqqm-chart-toolbar">
          <div>
            <h3 style="margin:0 0 3px;font-size:16.5px;color:var(--ink);">📈 美股原生 QQQM / NDX 多周期走势 · 均线通道与 100% 实盘同源防守色带</h3>
            <p id="qqqm-chart-subnote" style="margin:0;font-size:12.3px;color:var(--muted);">均线（MA20/60/200）× 实盘同源 24 周防守区（信用红灯 / 极端泡沫 / 跌破 MA200−2%）× 独立账本持仓均价线</p>
          </div>
        </div>

        <div class="qqqm-chart-toolbar" style="margin-bottom:8px;">
          <div class="qqqm-chart-controls">
            <div class="qqqm-mode-seg" role="group" aria-label="时间跨度" id="qqqm-range-seg">
              <button type="button" id="qqqm-range-6m" data-range="6m" aria-pressed="false">6月</button>
              <button type="button" id="qqqm-range-1y" data-range="1y" aria-pressed="true">1年</button>
              <button type="button" id="qqqm-range-3y" data-range="3y" aria-pressed="false">3年</button>
              <button type="button" id="qqqm-range-5y" data-range="5y" aria-pressed="false">5年</button>
              <button type="button" id="qqqm-range-10y" data-range="10y" aria-pressed="false">10年</button>
              <button type="button" id="qqqm-range-15y" data-range="15y" aria-pressed="false">15年</button>
              <button type="button" id="qqqm-range-27y" data-range="27y" aria-pressed="false">27年</button>
            </div>
            <div class="qqqm-mode-seg" role="group" aria-label="副图客观指标" id="qqqm-sub-seg">
              <button type="button" id="qqqm-sub-dd2y" data-sub="dd2y" aria-pressed="true">2年回撤深度</button>
              <button type="button" id="qqqm-sub-vol" data-sub="vol" aria-pressed="false">20日波动率</button>
              <button type="button" id="qqqm-sub-dev200" data-sub="dev200" aria-pressed="false">年线乖离率</button>
            </div>
          </div>
          <div class="qqqm-chart-toggles">
            <label><input type="checkbox" id="qqqm-chk-quads" checked> 防守24周色带</label>
            <label><input type="checkbox" id="qqqm-chk-mas" checked> 均线通道</label>
            <label><input type="checkbox" id="qqqm-chk-markers" checked> 状态切换点</label>
          </div>
        </div>

        <div id="qqqm-chart-box"></div>
        <details class="qqqm-markers-disclosure" id="qqqm-markers-disclosure">
          <summary>
            <span id="qqqm-markers-summary">防守/顺风切换历史记录（与周收盘严格对齐 · 零吸附偏位）</span>
            <span style="font-size:11.8px;color:var(--muted);font-weight:500;">点击展开查看</span>
          </summary>
          <div id="qqqm-markers-table-wrap" style="margin-top:10px;"></div>
        </details>
      </section>

      <details class="qqqm-guide-panel" id="qqqm-bench-box" open style="margin-top:16px;">
        <summary>
          <span>📊 27 年动态实证对照表（代码实时重算 · 零硬编码）：纯时间「双灯 + 200日年线」vs 固定周期定投</span>
          <span class="qqqm-guide-hint">前后端变档公式一致 · 2011 前严格不用未公开 NFCI</span>
        </summary>
        <div class="qqqm-guide-body" id="qqqm-bench-body"></div>
      </details>

      <details class="qqqm-guide-panel" id="qqqm-playbook-box" style="margin-top:14px;">
        <summary>
          <span>🧭 实操配套与 4 条物理边界备忘（美元 / 人民币双通道现货纪律 · 绝不当作卖点信号）</span>
          <span class="qqqm-guide-hint">点击展开查看落地细则与本策略管不到的事</span>
        </summary>
        <div class="qqqm-guide-body">
          <div class="qqqm-tldr-grid">
            <div class="qqqm-tldr-card is-ok">
              <div class="qqqm-tldr-k">实操配套 ① · 待买闲钱不空转</div>
              <div class="qqqm-tldr-v">美元放 SGOV / 人民币放银华日利</div>
              <p style="margin:0;">美元待买资金放 <strong>SGOV / BIL</strong> 短债 ETF；人民币待买资金放场内货币 ETF（<strong>511880 银华日利 / 511990 华宝添益</strong>，T+0 卖出立即可买纳指 ETF）或逆回购。人民币买前看上方同日横比表挑当日最低溢价可交易标的，<strong>不赌绝对溢价回落</strong>。</p>
            </div>
            <div class="qqqm-tldr-card is-warn">
              <div class="qqqm-tldr-k">实操配套 ② · 场内现货优势与溢价风险</div>
              <div class="qqqm-tldr-v">A 股免 20% 利得税 · 严防溢价回撤</div>
              <p style="margin:0;">A 股场内纳指 ETF <strong>免征 20% 个人资本利得税</strong>，适合长期现货持有；但需清醒认识高溢价风险——若未来外汇额度政策放开，溢价中枢可能回落。横向挑最低溢价仅减损，不能消除溢价收敛本身。</p>
            </div>
            <div class="qqqm-tldr-card is-danger">
              <div class="qqqm-tldr-k">必须清醒认知的 4 条物理边界</div>
              <div class="qqqm-tldr-v">管买不管卖 · 防守档绝非减仓信号</div>
              <p style="margin:0;">① <strong>管买不管卖</strong>：防守档仅代表新增资金放慢按月买，绝不是减仓或清仓信号；② <strong>买完仍可回撤 30%+</strong>，必须用 3–5 年闲钱；③ <strong>依赖纳指长期新高</strong>；④ <strong>全程纯时间按表买入</strong>，不猜底、不提前接刀。</p>
            </div>
          </div>
        </div>
      </details>

      <details class="qqqm-guide-panel" id="qqqm-thermo-box" style="margin-top:14px;">
        <summary>
          <span>🌡️ 纯研究观测 · 历史温度分布图（仅作历史位置观察 · 绝不参与建仓切档或买卖决策）</span>
          <span class="qqqm-guide-hint">点击展开查看严格成熟 1Y 历史相似坐标</span>
        </summary>
        <div class="qqqm-guide-body" id="qqqm-quad-map-host"></div>
      </details>

      <section class="qqqm-console" id="qqqm-cn-note-section" style="margin-top:16px;" hidden aria-label="人民币场内现货通道说明">
        <div class="qqqm-console-head">
          <div>
            <h3>🇨🇳 人民币场内纳指 ETF 现货通道说明（同日比价 · 免 20% 个人利得税）</h3>
          </div>
          <span class="chip ok" id="qqqm-cn-fx-chip">USD/CNY —</span>
        </div>
        <div class="qqqm-callout ok" style="margin-top:4px;">
          <strong>1. 为什么不设绝对溢价门槛？</strong>跨境额度收紧阶段场内溢价中枢可能长期高于 10%，写死绝对值（如 ≥5%）实测容易持续踏空或越等越贵；本通道改用<strong>每笔下单前在低费率可交易池横向挑同日估算溢价最低者</strong>，并自动剔除停牌或过期标的。<br>
          <strong>2. 独立现货通道定位：</strong>本页面专注无杠杆现货分批建仓纪律（A 股场内免征 20% 个人资本利得税），与账户 A 两融策略各自独立管理；若未来额度放开导致高溢价回落，仍需以长期持有心态承受溢价波动。
        </div>
      </section>
    `;
  }

  function setStorageBanner(inst, errMsg) {
    inst.storageError = errMsg || null;
    const host = document.getElementById("qqqm-storage-alert");
    if (!host) return;
    host.innerHTML = errMsg
      ? `<div class="qqqm-storage-err" role="alert">⚠️ <strong>账本持久化保存失败：</strong>${escHtml(errMsg)}。本次操作未写入磁盘，界面已保持原已保存状态；请检查浏览器存储权限/空间或先点击「导出」备份 JSON。</div>`
      : "";
  }

  function renderPriceChart(inst, userAvgCost) {
    const { sys, store } = inst;
    const ui = store.ui;
    const book = getActiveBook(store);
    const isRmb = book.market === "cn_etf_rmb";
    const box = document.getElementById("qqqm-chart-box");
    if (!box) return;

    const rangeKey = ui.chartRange || "1y";
    const subMode = ui.chartSub === "vol" || ui.chartSub === "dev200" ? ui.chartSub : "dd2y";
    const showZones = ui.showZones !== false;
    const showMAs = ui.showMAs !== false;
    const showMarkers = ui.showMarkers !== false;

    const daily = Array.isArray(sys.history_daily) ? sys.history_daily : [];
    const weekly15 = Array.isArray(sys.history_weekly) ? sys.history_weekly : [];
    const weeklyFull = Array.isArray(sys.history_weekly_full) ? sys.history_weekly_full : weekly15;
    const allMarkers =
      rangeKey === "27y" && Array.isArray(sys.signal_markers_full)
        ? sys.signal_markers_full
        : Array.isArray(sys.signal_markers)
        ? sys.signal_markers
        : [];

    const toObj = (r) => ({
      date: r[0], close: r[1], ma20: r[2], ma60: r[3], ma200: r[4],
      odds: r[5], risk: r[6], vol20: r[8], dd2y: r[9],
      stateCode: r[10] === "R" || r[10] === "CG" ? "R" : "G",
      dev200: r[4] > 0 ? ((r[1] / r[4]) - 1) * 100 : 0,
    });

    let series = [];
    const isShort = rangeKey === "6m" || rangeKey === "1y";
    if (isShort && daily.length >= 20) {
      series = daily.slice(-(rangeKey === "6m" ? 126 : daily.length)).map(toObj);
    } else if (rangeKey === "27y" && weeklyFull.length >= 20) {
      series = weeklyFull.map(toObj);
    } else if (weekly15.length >= 20) {
      const weeksMap = { "6m": 27, "1y": 53, "3y": 157, "5y": 261, "10y": 522, "15y": weekly15.length };
      series = weekly15.slice(-(weeksMap[rangeKey] || weekly15.length)).map(toObj);
    }

    if (series.length < 5) {
      box.innerHTML = `<p style="font-size:13px;color:var(--muted);padding:12px 0;">历史走势数据尚未就绪，请点击顶部「立即刷新」重新采集。</p>`;
      return;
    }

    const W = 960, H1 = 275, H2 = 136;
    const padL = 58, padR = 68, padT = 18, padB = 20;
    const xOf = (i) => padL + (i / Math.max(1, series.length - 1)) * (W - padL - padR);

    const dateIdxMap = new Map(series.map((r, i) => [r.date, i]));
    const visMarkers = [];
    for (const mk of allMarkers) {
      const exactIdx = dateIdxMap.get(mk.date);
      if (exactIdx !== undefined) visMarkers.push({ ...mk, idx: exactIdx });
    }

    const chartAvgCost = !isRmb && Number.isFinite(userAvgCost) && userAvgCost > 0 ? userAvgCost : null;
    const ys = [];
    for (const r of series) {
      ys.push(r.close);
      if (showMAs) {
        if (Number.isFinite(r.ma200)) ys.push(r.ma200);
        if (Number.isFinite(r.ma60)) ys.push(r.ma60);
        if (Number.isFinite(r.ma20)) ys.push(r.ma20);
      }
    }
    const maxRaw = Math.max(...ys), minRaw = Math.min(...ys);
    if (chartAvgCost && chartAvgCost <= maxRaw * 1.4 && chartAvgCost >= minRaw * 0.6) ys.push(chartAvgCost);
    const minY1 = Math.min(...ys) * 0.96;
    const maxY1 = Math.max(...ys) * 1.04;
    const y1Of = (v) => padT + (1 - (v - minY1) / Math.max(1e-6, maxY1 - minY1)) * (H1 - padT - padB);
    const path1 = (getter) => {
      const cmds = [];
      let started = false;
      for (let i = 0; i < series.length; i++) {
        const v = getter(series[i]);
        if (!Number.isFinite(v)) {
          started = false;
          continue;
        }
        cmds.push(`${started ? "L" : "M"}${xOf(i).toFixed(1)},${y1Of(v).toFixed(1)}`);
        started = true;
      }
      return cmds.join(" ");
    };

    let zoneRects = "";
    if (showZones) {
      let runStart = 0;
      for (let i = 1; i <= series.length; i++) {
        if (i === series.length || series[i].stateCode !== series[runStart].stateCode) {
          if (series[runStart].stateCode === "R") {
            const x1 = runStart === 0 ? padL : (xOf(runStart - 1) + xOf(runStart)) / 2;
            const x2 = i === series.length ? W - padR : (xOf(i - 1) + xOf(i)) / 2;
            zoneRects += `<rect x="${x1.toFixed(1)}" y="${padT}" width="${Math.max(1.5, x2 - x1).toFixed(1)}" height="${H1 - padT - padB}" fill="rgba(147,51,234,0.13)"/>`;
          }
          runStart = i;
        }
      }
    }

    const ticks1 = [minY1, minY1 + (maxY1 - minY1) * 0.33, minY1 + (maxY1 - minY1) * 0.67, maxY1];
    const grid1 = ticks1
      .map(
        (t) =>
          `<line x1="${padL}" x2="${W - padR}" y1="${y1Of(t).toFixed(1)}" y2="${y1Of(t).toFixed(1)}" class="qqqm-grid"/>` +
          `<text x="${padL - 8}" y="${y1Of(t).toFixed(1)}" text-anchor="end" dominant-baseline="central" class="qqqm-axis">$${Math.round(t)}</text>`
      )
      .join("");

    const maLayers = showMAs
      ? `
        <path d="${path1((r) => r.ma200)}" fill="none" stroke="#a855f7" stroke-width="1.8" opacity="0.9"/>
        <path d="${path1((r) => r.ma60)}" fill="none" stroke="#f59e0b" stroke-width="1.3" stroke-dasharray="3 3" opacity="0.8"/>
        <path d="${path1((r) => r.ma20)}" fill="none" stroke="#38bdf8" stroke-width="1.5" opacity="0.92"/>
      `
      : "";

    let costLine = "";
    if (chartAvgCost && chartAvgCost >= minY1 && chartAvgCost <= maxY1) {
      const yc = y1Of(chartAvgCost);
      const tagY = Math.max(padT + 2, yc - 21);
      costLine = `
        <line x1="${padL}" x2="${W - padR}" y1="${yc.toFixed(1)}" y2="${yc.toFixed(1)}" stroke="#eab308" stroke-width="1.8" stroke-dasharray="6 4"/>
        <rect x="${padL + 6}" y="${tagY.toFixed(1)}" width="92" height="18" rx="4" fill="#eab308"/>
        <text x="${padL + 52}" y="${(tagY + 9).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="9.8" font-weight="800" fill="#0f172a">均价 $${chartAvgCost.toFixed(2)}</text>
      `;
    }

    let mkSvg = "";
    if (showMarkers) {
      let lastX = -999;
      for (const mk of visMarkers) {
        const mxNum = xOf(mk.idx);
        if (mxNum - lastX < 18) continue;
        lastX = mxNum;
        const mm = MARKER_META[mk.type] || MARKER_META.C;
        const my = y1Of(series[mk.idx].close);
        const cy = Math.max(padT + 10, Math.min(H1 - padB - 10, my + mm.dy));
        mkSvg += `
          <g>
            <line x1="${mxNum.toFixed(1)}" x2="${mxNum.toFixed(1)}" y1="${my.toFixed(1)}" y2="${cy.toFixed(1)}" stroke="${mm.color}" stroke-width="1.2"/>
            <circle cx="${mxNum.toFixed(1)}" cy="${cy.toFixed(1)}" r="7.8" fill="${mm.color}" stroke="#fff" stroke-width="1.4"/>
            <text x="${mxNum.toFixed(1)}" y="${(cy + 0.5).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="8.8" font-weight="800" fill="#fff">${mm.ch}</text>
          </g>
        `;
      }
    }

    const lastR = series[series.length - 1];
    const xLast = xOf(series.length - 1).toFixed(1);
    const yLast = y1Of(lastR.close).toFixed(1);
    const liveColor = lastR.stateCode === "R" ? "#9333ea" : "#16a34a";
    const nowTag = `
      <g class="wg-live-anchor" id="qqqm-live-anchor" data-pulse-tone="${lastR.stateCode === "R" ? "red" : "green"}">
        <circle class="wg-live-halo" cx="${xLast}" cy="${yLast}" r="5.5" fill="${liveColor}" opacity="0.28"/>
        <circle class="wg-live-core" cx="${xLast}" cy="${yLast}" r="3.8" fill="${liveColor}" stroke="#fff" stroke-width="1.4"/>
      </g>
      <rect x="${W - padR + 4}" y="${(Number(yLast) - 9).toFixed(1)}" width="62" height="18" rx="4" fill="${liveColor}"/>
      <text x="${W - padR + 35}" y="${yLast}" text-anchor="middle" dominant-baseline="central" font-size="10" font-weight="750" fill="#fff">$${lastR.close.toFixed(1)}</text>
    `;

    const subMainGetter = (r) => (subMode === "dd2y" ? r.dd2y : subMode === "vol" ? r.vol20 : r.dev200);
    const vals = series.map(subMainGetter);
    let minY2, maxY2, thrHi, thrLo, subDotColor, lbl;
    if (subMode === "dd2y") {
      minY2 = Math.min(-25, ...vals) - 2;
      maxY2 = 2;
      thrHi = -10;
      thrLo = -20;
      subDotColor = "#0284c7";
      lbl = "−10% 标准回调线 / −20% 熊市深坑线";
    } else if (subMode === "vol") {
      minY2 = 0;
      maxY2 = Math.max(40, ...vals) + 4;
      thrHi = 30;
      thrLo = null;
      subDotColor = "#dc2626";
      lbl = "30% 高波警戒参考线";
    } else {
      minY2 = Math.min(-18, ...vals) - 2;
      maxY2 = Math.max(20, ...vals) + 3;
      thrHi = 15;
      thrLo = -2;
      subDotColor = "#a855f7";
      lbl = "+15% 偏热参考线 / −2% 200日年线防守触发线";
    }
    const y2Of = (v) => 16 + (1 - (v - minY2) / Math.max(1e-6, maxY2 - minY2)) * (H2 - 36);
    const pSub = series.map((r, i) => `${i === 0 ? "M" : "L"}${xOf(i).toFixed(1)},${y2Of(subMainGetter(r)).toFixed(1)}`).join(" ");
    const subSvgInner = `
      ${subMode === "dev200" || subMode === "dd2y" ? `<line x1="${padL}" x2="${W - padR}" y1="${y2Of(0).toFixed(1)}" y2="${y2Of(0).toFixed(1)}" class="qqqm-zero"/>` : ""}
      <line x1="${padL}" x2="${W - padR}" y1="${y2Of(thrHi).toFixed(1)}" y2="${y2Of(thrHi).toFixed(1)}" stroke="${subMode === "dd2y" ? "#d97706" : "#dc2626"}" stroke-width="1.15" stroke-dasharray="4 3"/>
      <text x="${padL - 8}" y="${y2Of(thrHi).toFixed(1)}" text-anchor="end" dominant-baseline="central" class="qqqm-axis-warn">${thrHi > 0 ? "+" + thrHi : thrHi}%</text>
      ${thrLo !== null ? `<line x1="${padL}" x2="${W - padR}" y1="${y2Of(thrLo).toFixed(1)}" y2="${y2Of(thrLo).toFixed(1)}" stroke="#0c635b" stroke-width="1.15" stroke-dasharray="4 3"/><text x="${padL - 8}" y="${y2Of(thrLo).toFixed(1)}" text-anchor="end" dominant-baseline="central" class="qqqm-axis" fill="#0c635b">${thrLo}%</text>` : ""}
      <text x="${W - padR}" y="12" text-anchor="end" class="qqqm-axis">${lbl}</text>
      <path d="${pSub}" fill="none" stroke="${subDotColor}" stroke-width="2"/>
    `;

    const dateIdx = [0, Math.floor(series.length * 0.25), Math.floor(series.length * 0.5), Math.floor(series.length * 0.75), series.length - 1];
    const xLabels = dateIdx
      .map(
        (i) =>
          `<text x="${xOf(i).toFixed(1)}" y="${H2 - 4}" text-anchor="${i === series.length - 1 ? "end" : i === 0 ? "start" : "middle"}" class="qqqm-axis">${series[i].date.slice(0, 10)}</text>`
      )
      .join("");

    const proxyWarn = sys.qqqm?.is_proxy
      ? ` <span style="color:var(--warn);font-weight:700;">（当前为 QQQ 代理换算参考曲线）</span>`
      : "";

    box.innerHTML = `
      <div class="qqqm-chart-readout" id="qqqm-chart-readout">
        悬停下方走势图，查看任意交易日 <b>QQQM 价格 · MA20/60/200 · 2年回撤 · 年线乖离</b> 与顺风/防守状态${proxyWarn}
      </div>
      <div class="qqqm-svg-stack">
        <svg viewBox="0 0 ${W} ${H1}" class="qqqm-svg" id="qqqm-svg-top" role="img" aria-label="QQQM 价格趋势、均线与防守色带">
          ${zoneRects}${grid1}${maLayers}${costLine}
          <path d="${path1((r) => r.close)}" fill="none" stroke="#2563eb" stroke-width="2.3"/>
          ${mkSvg}${nowTag}
          <line id="qqqm-cx1" x1="0" x2="0" y1="${padT}" y2="${H1 - padB}" class="qqqm-cross" visibility="hidden"/>
          <line id="qqqm-cy1" x1="${padL}" x2="${W - padR}" y1="0" y2="0" class="qqqm-cross" visibility="hidden"/>
          <circle id="qqqm-dot1" r="4.5" fill="#2563eb" stroke="#fff" stroke-width="1.5" visibility="hidden"/>
          <rect x="${padL}" y="${padT}" width="${W - padL - padR}" height="${H1 - padT - padB}" fill="transparent"/>
        </svg>
        <svg viewBox="0 0 ${W} ${H2}" class="qqqm-svg" id="qqqm-svg-bot" role="img" aria-label="客观指标副图">
          ${subSvgInner}
          <line id="qqqm-cx2" x1="0" x2="0" y1="16" y2="${H2 - 20}" class="qqqm-cross" visibility="hidden"/>
          <circle id="qqqm-dot2" r="4" fill="${subDotColor}" stroke="#fff" stroke-width="1.5" visibility="hidden"/>
          ${xLabels}
          <rect x="${padL}" y="16" width="${W - padL - padR}" height="${H2 - 36}" fill="transparent"/>
        </svg>
      </div>
      <div class="qqqm-legend">
        <span><i style="background:#2563eb"></i>QQQM 价格</span>
        <span><i style="background:#38bdf8"></i>MA20</span>
        <span><i style="background:#f59e0b"></i>MA60</span>
        <span><i style="background:#a855f7"></i>MA200(牛熊线)</span>
        <span><i style="background:#eab308"></i>美元账本均价线</span>
        <span><b class="qqqm-legend-swatch" style="background:rgba(147,51,234,0.25)"></b>防守24周慢接区（红灯/泡沫/破MA200−2%）</span>
      </div>
    `;

    const readout = document.getElementById("qqqm-chart-readout");
    const cx1 = document.getElementById("qqqm-cx1");
    const cy1 = document.getElementById("qqqm-cy1");
    const cx2 = document.getElementById("qqqm-cx2");
    const dot1 = document.getElementById("qqqm-dot1");
    const dot2 = document.getElementById("qqqm-dot2");
    const svgTop = document.getElementById("qqqm-svg-top");
    const svgBot = document.getElementById("qqqm-svg-bot");

    const onMove = (evt, svgEl) => {
      if (!svgEl?.getBoundingClientRect) return;
      const rect = svgEl.getBoundingClientRect();
      if (!rect.width) return;
      const relX = ((evt.clientX - rect.left) / rect.width) * W;
      const frac = Math.max(0, Math.min(1, (relX - padL) / (W - padL - padR)));
      const idx = Math.round(frac * (series.length - 1));
      const r = series[idx];
      const xx = xOf(idx).toFixed(1);
      const yy1 = y1Of(r.close).toFixed(1);
      const yy2 = y2Of(subMainGetter(r)).toFixed(1);
      for (const el of [cx1, cy1, cx2, dot1, dot2]) el?.setAttribute("visibility", "visible");
      cx1?.setAttribute("x1", xx); cx1?.setAttribute("x2", xx);
      cy1?.setAttribute("y1", yy1); cy1?.setAttribute("y2", yy1);
      cx2?.setAttribute("x1", xx); cx2?.setAttribute("x2", xx);
      dot1?.setAttribute("cx", xx); dot1?.setAttribute("cy", yy1);
      dot2?.setAttribute("cx", xx); dot2?.setAttribute("cy", yy2);
      const stInfo = STATE_META[r.stateCode] || STATE_META.G;
      if (readout) {
        readout.innerHTML =
          `<strong>${escHtml(r.date)}</strong> <span class="qqqm-qpill ${r.stateCode}">${stInfo.name}</span> ｜ QQQM <b>$${fmtNum(r.close)}</b> ｜ 2Y回撤 <b>${fmtPct(r.dd2y, true, 1)}</b> · 年线乖离 <b>${fmtPct(r.dev200, true, 1)}</b> · 20日波 <b>${fmtPct(r.vol20, false, 1)}</b>`;
      }
    };
    const onLeave = () => {
      for (const el of [cx1, cy1, cx2, dot1, dot2]) el?.setAttribute("visibility", "hidden");
    };
    for (const sEl of [svgTop, svgBot]) {
      sEl?.addEventListener("mousemove", (e) => onMove(e, sEl));
      sEl?.addEventListener("mouseleave", onLeave);
    }

    const mkSum = document.getElementById("qqqm-markers-summary");
    const mkWrap = document.getElementById("qqqm-markers-table-wrap");
    const revMarkers = [...visMarkers].reverse();
    if (mkSum) mkSum.textContent = `当前视窗（${rangeKey.toUpperCase()}）顺风/防守状态切换记录（共 ${revMarkers.length} 次 · 严格周收盘对齐）`;
    if (mkWrap) {
      if (!revMarkers.length) {
        mkWrap.innerHTML = `<p style="font-size:12.5px;color:var(--muted);margin:4px 0;">当前时间窗口内无防守状态切换记录（可切换 3年 / 5年 / 15年 / 27年 查看完整历史切换）。</p>`;
      } else {
        mkWrap.innerHTML = `
          <div class="qqqm-table-wrap">
            <table class="qqqm-table">
              <thead><tr><th>周收盘日</th><th>切换事件</th><th>当时 QQQM</th><th>当时 2Y 回撤</th><th>事后 1 年涨幅</th><th>事后 2 年涨幅</th></tr></thead>
              <tbody>
                ${revMarkers
                  .slice(0, 30)
                  .map((mk) => {
                    const mm = MARKER_META[mk.type] || MARKER_META.C;
                    const f1Cls = Number.isFinite(mk.fwd1y) ? (mk.fwd1y >= 0 ? "qqqm-pnl-pos" : "qqqm-pnl-neg") : "";
                    const f2Cls = Number.isFinite(mk.fwd2y) ? (mk.fwd2y >= 0 ? "qqqm-pnl-pos" : "qqqm-pnl-neg") : "";
                    return `
                      <tr>
                        <td class="qqqm-mono">${escHtml(mk.date)}</td>
                        <td><span class="qqqm-qpill ${escHtml(mk.quad)}">${mm.name}</span></td>
                        <td class="qqqm-mono">$${fmtNum(mk.price)}</td>
                        <td class="qqqm-mono">${fmtPct(mk.dd2y, true, 1)}</td>
                        <td class="${f1Cls}">${Number.isFinite(mk.fwd1y) ? fmtPct(mk.fwd1y, true, 1) : "未满1年"}</td>
                        <td class="${f2Cls}">${Number.isFinite(mk.fwd2y) ? fmtPct(mk.fwd2y, true, 1) : "未满2年"}</td>
                      </tr>
                    `;
                  })
                  .join("")}
              </tbody>
            </table>
          </div>
        `;
      }
    }
  }

  function persistUiPatch(inst, patch) {
    settleResult(
      inst.repo.mutate(inst.store.activeBookId, (cur, idb) => {
        cur.ui = { ...cur.ui, ...patch };
        if (idb) idb.mStore.put({ k: "ui", v: cur.ui });
      }),
      (res) => {
        if (res?.ok) {
          inst.store = res.store;
          setStorageBanner(inst, null);
        } else if (res?.error) {
          setStorageBanner(inst, res.error);
        }
      }
    );
  }

  function renderDynamicBenchmarks(inst) {
    const body = document.getElementById("qqqm-bench-body");
    if (!body) return;
    const bm = inst.sys?.benchmarks;
    if (!bm || !Array.isArray(bm.full_27y)) {
      body.innerHTML = `<p style="font-size:12.5px;color:var(--muted);">暂无动态回测对照数据，请点击刷新重新生成。</p>`;
      return;
    }
    const ui = inst.store.ui;
    const tab = ui.benchTab === "recent_15y" || ui.benchTab === "recent_dip10" ? ui.benchTab : "full_27y";
    const rows = bm[tab] || bm.full_27y;
    const rb = Array.isArray(bm.risk_quintiles) ? bm.risk_quintiles : [];

    body.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
        <div class="qqqm-mode-seg" role="group" aria-label="动态回测周期">
          <button type="button" id="qqqm-bench-full_27y" aria-pressed="${tab === "full_27y"}">27年全周期 (1999–2025)</button>
          <button type="button" id="qqqm-bench-recent_15y" aria-pressed="${tab === "recent_15y"}">近15年 (2011+ 实时NFCI)</button>
          <button type="button" id="qqqm-bench-recent_dip10" aria-pressed="${tab === "recent_dip10"}">仅大跌≥10%入场 (2011+)</button>
        </div>
        <span style="font-size:11.5px;color:var(--muted);">${escHtml(bm.methodology || "")}</span>
      </div>
      <div class="qqqm-table-wrap">
        <table class="qqqm-table">
          <thead>
            <tr>
              <th>建仓方案（动态现金流实算）</th>
              <th>样本周数</th>
              <th>1Y 均收益</th>
              <th>2Y 均收益</th>
              <th>1Y 路径均最大回撤</th>
              <th>最差 10% 收益 (CVaR)</th>
              <th>1Y 平均股票暴露</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (r) => `
                  <tr class="${r.key === "v3_2state" ? "is-current-regime is-ok" : ""}">
                    <td><strong>${escHtml(r.name)}</strong>${r.key === "v3_2state" ? '<span class="qqqm-now-pill">当前采用</span>' : ""}</td>
                    <td class="qqqm-mono">${r.n_1y}</td>
                    <td class="qqqm-mono" style="font-weight:700;">${fmtPct(r.avg_1y_pct, true, 2)}</td>
                    <td class="qqqm-mono">${Number.isFinite(r.avg_2y_pct) ? fmtPct(r.avg_2y_pct, true, 2) : "—"}</td>
                    <td class="qqqm-mono">${fmtPct(r.avg_mdd1y_pct, true, 2)}</td>
                    <td class="qqqm-mono">${fmtPct(r.cvar10_1y_pct, true, 2)}</td>
                    <td class="qqqm-mono">${fmtPct(r.avg_equity_exp_pct, false, 1)}</td>
                  </tr>
                `
              )
              .join("")}
          </tbody>
        </table>
      </div>
      ${
        rb.length
          ? `
            <div style="margin-top:12px;">
              <div style="font-size:12px;font-weight:700;color:var(--ink);margin-bottom:6px;">📉 真实波动风险分箱（27年日频次日收盘入场动态重算 · 仅作持有波动心理预期管理）</div>
              <div class="qqqm-table-wrap">
                <table class="qqqm-table">
                  <thead><tr><th>波动风险温度档</th><th>成熟周数</th><th>半年内跌 ≥12% 真实频率</th><th>半年内跌 ≥20% 真实频率</th><th>半年最低中位跌幅</th></tr></thead>
                  <tbody>
                    ${rb
                      .map((x) => {
                        const curRisk = Number(inst.sys?.towers?.risk_score);
                        const isHit = Number.isFinite(curRisk) && curRisk >= x.lo && curRisk < x.hi;
                        return `
                          <tr class="${isHit ? "is-current-regime is-danger" : ""}">
                            <td>${escHtml(x.band)}${isHit ? '<span class="qqqm-now-pill">当前在这</span>' : ""}</td>
                            <td class="qqqm-mono">${x.n}</td>
                            <td class="qqqm-mono" style="font-weight:700;">${fmtPct(x.prob_dd12_6m, false, 1)}</td>
                            <td class="qqqm-mono">${fmtPct(x.prob_dd20_6m, false, 1)}</td>
                            <td class="qqqm-mono">${fmtPct(x.med_worst6m, true, 1)}</td>
                          </tr>
                        `;
                      })
                      .join("")}
                  </tbody>
                </table>
              </div>
            </div>
          `
          : ""
      }
      <p style="font-size:11.5px;color:var(--muted);margin:10px 0 0;">
        口径与样本外边界说明：历史回放按每周收盘变档、次日收盘成交并计入 DFF 利息；2011 后 NFCI 采用 FRED 现行修订序列，长序列由 NDX 价格指数与末段 QQQ 拼接，<strong>不含分红、人民币场内高溢价波动、汇兑与 100 股整手损耗</strong>。主要用于验证大熊市尾部回撤保护（CVaR），不构成样本外超额收益保证。
      </p>
    `;

    for (const tk of ["full_27y", "recent_15y", "recent_dip10"]) {
      document.getElementById("qqqm-bench-" + tk)?.addEventListener("click", () => {
        inst.store.ui.benchTab = tk;
        persistUiPatch(inst, { benchTab: tk });
        renderDynamicBenchmarks(inst);
      });
    }
  }

  // 严格成熟 1Y 因果相似样本（早于首周的 asOfDate 直接返空，杜绝 1998-12-31 回退到末尾周穿越！）
  function findStrictCausalTwins(weekly, targetOdds, targetRisk, asOfDate, radius = 18) {
    const n = Array.isArray(weekly) ? weekly.length : 0;
    if (n < 60 || !Number.isFinite(targetOdds) || !Number.isFinite(targetRisk)) return { count: 0, topMatches: [] };
    let asOfIdx = asOfDate ? -1 : n - 1;
    if (asOfDate) {
      for (let i = n - 1; i >= 0; i--) {
        if (weekly[i][0] <= asOfDate) { asOfIdx = i; break; }
      }
    }
    if (asOfIdx < 0) return { count: 0, topMatches: [] };
    const maxSearchIdx = asOfIdx - 52;
    if (maxSearchIdx < 0) return { count: 0, topMatches: [] };
    const hits = [];
    for (let i = 0; i <= maxSearchIdx; i++) {
      const r = weekly[i];
      const o = Number(r[5]), rk = Number(r[6]), px = Number(r[1]);
      if (!Number.isFinite(o) || !Number.isFinite(rk) || !Number.isFinite(px) || px <= 0) continue;
      const dist = Math.hypot(o - targetOdds, rk - targetRisk);
      if (dist <= radius) {
        const fwd1y = i + 52 <= asOfIdx && weekly[i + 52]?.[1] > 0 ? ((weekly[i + 52][1] / px) - 1) * 100 : null;
        if (!Number.isFinite(fwd1y)) continue;
        let dd6m = null;
        if (i + 26 <= asOfIdx) {
          let minP = Infinity;
          for (let j = i + 1; j <= i + 26; j++) {
            const pj = Number(weekly[j]?.[1]);
            if (Number.isFinite(pj) && pj > 0 && pj < minP) minP = pj;
          }
          if (minP < Infinity) dd6m = ((minP / px) - 1) * 100;
        }
        hits.push({ idx: i, date: r[0], px, odds: o, risk: rk, dist, fwd1y, dd6m, sc: r[10] === "R" ? "R" : "G" });
      }
    }
    const clusters = [];
    for (const h of hits) {
      if (!clusters.length || h.idx - clusters[clusters.length - 1][clusters[clusters.length - 1].length - 1].idx >= 12) {
        clusters.push([h]);
      } else {
        clusters[clusters.length - 1].push(h);
      }
    }
    const reps = clusters.map((cl) => cl.reduce((b, c) => (c.dist < b.dist ? c : b), cl[0]));
    reps.sort((a, b) => a.dist - b.dist);
    return { count: reps.length, topMatches: reps.slice(0, 4) };
  }

  function renderThermometerMap(inst, opts = {}) {
    const host = document.getElementById("qqqm-quad-map-host");
    if (!host) return;
    const { sys, store } = inst;
    const ui = store.ui;
    const weekly = ui.quadSpan === "15y" ? (sys.history_weekly || []) : (sys.history_weekly_full || sys.history_weekly || []);
    const daily = sys.history_daily || [];
    const trailSrc = ui.quadTrail === "1y" ? weekly.slice(-52) : daily.slice(-60);
    const fullTrail = trailSrc
      .filter((_, i, a) => i === 0 || i === a.length - 1 || i % (ui.quadTrail === "1y" ? 2 : 4) === 0)
      .map((r) => ({ date: r[0], close: r[1], odds: r[5], risk: r[6], dd2y: r[9], sc: r[10] === "R" ? "R" : "G" }));

    const hasScrub = fullTrail.length >= 2 && Number.isInteger(inst.quadScrubIdx) && inst.quadScrubIdx >= 0 && inst.quadScrubIdx < fullTrail.length - 1;
    const scrubIdx = hasScrub ? inst.quadScrubIdx : Math.max(0, fullTrail.length - 1);
    const curPt = fullTrail[scrubIdx] || { date: sys.as_of, close: sys.qqqm.close, odds: sys.towers.odds_score, risk: sys.towers.risk_score, dd2y: sys.qqqm.dd2y_pct, sc: sys.towers.regime?.code || "G" };
    const activeTrail = fullTrail.slice(0, scrubIdx + 1);
    const twins = findStrictCausalTwins(weekly, curPt.odds, curPt.risk, curPt.date, 18);

    const W = 640, H = 360, padL = 54, padR = 24, padT = 26, padB = 46;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const xOf = (o) => padL + (Math.max(0, Math.min(100, Number.isFinite(o) ? o : 50)) / 100) * plotW;
    const yOf = (r) => padT + (1 - Math.max(0, Math.min(100, Number.isFinite(r) ? r : 50)) / 100) * plotH;
    const lx = xOf(curPt.odds), ly = yOf(curPt.risk);
    const liveColor = curPt.sc === "R" ? "#9333ea" : "#16a34a";

    const trailPath = activeTrail.map((p, i) => `${i === 0 ? "M" : "L"}${xOf(p.odds).toFixed(1)},${yOf(p.risk).toFixed(1)}`).join(" ");
    const xTicks = [0, 50, 100].map((v) => `<text x="${xOf(v).toFixed(1)}" y="${padT + plotH + 14}" text-anchor="middle" font-size="9.5" fill="var(--muted)">${v}</text>`).join("");
    const yTicks = [0, 60, 100].map((v) => `<text x="${padL - 8}" y="${yOf(v).toFixed(1)}" text-anchor="end" dominant-baseline="central" font-size="9.5" fill="${v === 60 ? "#d97706" : "var(--muted)"}">${v}</text>`).join("");

    const svgHtml = `
      <svg viewBox="0 0 ${W} ${H}" class="qqqm-quad-svg" id="qqqm-quad-svg" role="img" aria-label="市场温度二维研究观测图">
        <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="var(--card-solid)" stroke="var(--line-strong)" stroke-width="1"/>
        <line x1="${xOf(50).toFixed(1)}" x2="${xOf(50).toFixed(1)}" y1="${padT}" y2="${padT + plotH}" stroke="var(--line)" stroke-dasharray="3 3"/>
        <line x1="${padL}" x2="${padL + plotW}" y1="${yOf(60).toFixed(1)}" y2="${yOf(60).toFixed(1)}" stroke="#d97706" stroke-dasharray="4 3" opacity="0.6"/>
        <text x="${padL + 8}" y="${padT + 16}" font-size="10.5" fill="var(--muted)">低赔率低波区</text>
        <text x="${(xOf(50) + 10).toFixed(1)}" y="${(yOf(60) - 8).toFixed(1)}" text-anchor="start" font-size="10.5" fill="#d97706" font-weight="700">高波剧震区</text>
        <text x="${padL + plotW - 8}" y="${padT + plotH - 8}" text-anchor="end" font-size="10.5" fill="#16a34a" font-weight="700">高赔率低波区</text>
        ${trailPath ? `<path d="${trailPath}" fill="none" stroke="#0284c7" stroke-width="2" opacity="0.85"/>` : ""}
        ${twins.topMatches.map((tm) => `<circle cx="${xOf(tm.odds).toFixed(1)}" cy="${yOf(tm.risk).toFixed(1)}" r="4" fill="none" stroke="${liveColor}" stroke-width="1.5"/>`).join("")}
        <g id="qqqm-quad-live-dot">
          <circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="9" fill="${liveColor}" opacity="0.22"/>
          <circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="5" fill="${liveColor}" stroke="#fff" stroke-width="1.8"/>
        </g>
        ${xTicks}${yTicks}
        <text x="${padL + plotW / 2}" y="${H - 8}" text-anchor="middle" font-size="10.5" fill="var(--ink-2)" font-weight="700">赔率温度分位 (0–100 · 纯研究观测)</text>
        <text x="15" y="${padT + plotH / 2}" text-anchor="middle" font-size="10.5" fill="var(--ink-2)" font-weight="700" transform="rotate(-90 15 ${padT + plotH / 2})">短期波动温度分位 (0–100)</text>
      </svg>
    `;

    const twinsHtml = `
      <div class="qqqm-twins-card" id="qqqm-twins-card">
        <div class="qqqm-twins-head">
          <span>🧭 截止 ${escHtml(curPt.date)} 之前已满 1Y 的历史相似温度（零前视）</span>
          <span class="qqqm-twins-badge">已满1Y独立事件 n=${twins.count}</span>
        </div>
        ${
          twins.topMatches.length
            ? `<div class="qqqm-twins-list">${twins.topMatches
                .map(
                  (tm, idx) => `
                  <div class="qqqm-twin-row">
                    <span><strong>#${idx + 1} ${escHtml(tm.date)}</strong> <span class="qqqm-qpill ${tm.sc}">${tm.sc === "R" ? "防守24周" : "绿灯6周"}</span></span>
                    <span>6M周收最低 <b>${Number.isFinite(tm.dd6m) ? fmtPct(tm.dd6m, true, 1) : "—"}</b> · 1Y <b>${fmtPct(tm.fwd1y, true, 1)}</b></span>
                  </div>
                `
                )
                .join("")}</div>`
            : `<p style="margin:0;font-size:12px;color:var(--muted);">截止 ${escHtml(curPt.date)} 之前暂无已满 1Y 的近邻历史温度样本。</p>`
        }
        <p style="margin:8px 0 0;font-size:11px;color:var(--muted);">定位说明：纯研究观测图，<strong>绝不参与 6 周/24 周切档，也不作为追加资金、抄底或卖出依据</strong>。6M 跌幅按周收盘计算，仅统计截止观察日已满 1 年（至少 52 周前）的独立历史事件。</p>
      </div>
    `;

    const existingCanvas = opts.fromScrub ? document.getElementById("qqqm-quad-canvas") : null;
    const existingInsp = opts.fromScrub ? document.getElementById("qqqm-quad-inspector") : null;
    if (opts.fromScrub && existingCanvas && existingInsp) {
      existingCanvas.innerHTML = svgHtml;
      existingInsp.innerHTML = twinsHtml;
      const dEl = document.getElementById("qqqm-scrub-date");
      if (dEl) dEl.textContent = `${curPt.date} · $${fmtNum(curPt.close, 1)} (${hasScrub ? "历史回放中" : "最新"})`;
      const lBtn = document.getElementById("qqqm-qscrub-latest");
      if (lBtn) lBtn.hidden = !hasScrub;
      return;
    }

    host.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
        <span style="font-size:12px;color:var(--muted);">当前观测坐标：赔率温度 <b>${fmtNum(curPt.odds, 1)}</b> · 波动温度 <b>${fmtNum(curPt.risk, 1)}</b>（仅研究观察，不触发切档）</span>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <div class="qqqm-mode-seg" role="group">
            <button type="button" id="qqqm-qtrail-60d" aria-pressed="${ui.quadTrail !== "1y"}">近60日</button>
            <button type="button" id="qqqm-qtrail-1y" aria-pressed="${ui.quadTrail === "1y"}">近1年</button>
          </div>
          <div class="qqqm-mode-seg" role="group">
            <button type="button" id="qqqm-qspan-full" aria-pressed="${ui.quadSpan !== "15y"}">27年全样本</button>
            <button type="button" id="qqqm-qspan-15y" aria-pressed="${ui.quadSpan === "15y"}">近15年</button>
          </div>
        </div>
      </div>
      <div class="qqqm-quad-shell">
        <div class="qqqm-quad-stage">
          <div class="qqqm-quad-canvas" id="qqqm-quad-canvas">${svgHtml}</div>
          ${
            fullTrail.length >= 2
              ? `<div class="qqqm-quad-scrubber">
                  <input type="range" class="qqqm-scrub-range" id="qqqm-qscrub-range" min="0" max="${fullTrail.length - 1}" value="${scrubIdx}" aria-label="拖动查看零前视历史温度位置">
                  <span class="qqqm-scrub-date" id="qqqm-scrub-date">${escHtml(curPt.date)} · $${fmtNum(curPt.close, 1)}</span>
                  <button type="button" class="qqqm-quad-back-btn" id="qqqm-qscrub-latest"${hasScrub ? "" : " hidden"}>回到最新</button>
                </div>`
              : ""
          }
        </div>
        <aside class="qqqm-quad-inspector" id="qqqm-quad-inspector">${twinsHtml}</aside>
      </div>
    `;

    document.getElementById("qqqm-qtrail-60d")?.addEventListener("click", () => {
      inst.store.ui.quadTrail = "60d";
      inst.quadScrubIdx = null;
      persistUiPatch(inst, { quadTrail: "60d" });
      renderThermometerMap(inst);
    });
    document.getElementById("qqqm-qtrail-1y")?.addEventListener("click", () => {
      inst.store.ui.quadTrail = "1y";
      inst.quadScrubIdx = null;
      persistUiPatch(inst, { quadTrail: "1y" });
      renderThermometerMap(inst);
    });
    document.getElementById("qqqm-qspan-full")?.addEventListener("click", () => {
      inst.store.ui.quadSpan = "full";
      persistUiPatch(inst, { quadSpan: "full" });
      renderThermometerMap(inst);
    });
    document.getElementById("qqqm-qspan-15y")?.addEventListener("click", () => {
      inst.store.ui.quadSpan = "15y";
      persistUiPatch(inst, { quadSpan: "15y" });
      renderThermometerMap(inst);
    });
    const scrubEl = document.getElementById("qqqm-qscrub-range");
    scrubEl?.addEventListener("input", (ev) => {
      const idx = Number(ev?.target?.value ?? scrubEl.value);
      if (!Number.isFinite(idx)) return;
      inst.quadScrubIdx = idx >= fullTrail.length - 1 ? null : idx;
      renderThermometerMap(inst, { fromScrub: true });
    });
    document.getElementById("qqqm-qscrub-latest")?.addEventListener("click", () => {
      inst.quadScrubIdx = null;
      renderThermometerMap(inst);
    });
  }

  function renderBooksBar(inst) {
    const tabsEl = document.getElementById("qqqm-books-tabs");
    const delBtn = document.getElementById("qqqm-btn-del-book");
    if (!tabsEl) return;
    const { store } = inst;
    tabsEl.innerHTML = store.bookOrder
      .map((bid) => {
        const bk = store.books[bid];
        if (!bk) return "";
        const isAct = bid === store.activeBookId;
        const isRmb = bk.market === "cn_etf_rmb";
        const flag = isRmb ? "🇨🇳" : "🇺🇸";
        const amt = resolveBookAmount(bk);
        const amtTag = isRmb
          ? (amt >= 10000 ? `¥${(amt / 10000).toFixed(amt % 10000 === 0 ? 0 : 1)}万` : `¥${Math.round(amt)}`)
          : fmtUsd(amt, 0);
        const safeBid = escHtml(bid);
        return `
          <button type="button" class="qqqm-book-pill${isAct ? " is-active" : ""}" id="qqqm-booktab-${safeBid}" data-book-id="${safeBid}" role="tab" aria-selected="${isAct}">
            <span>${flag} ${escHtml(bk.name)}</span>
            <span class="qqqm-book-meta">${amtTag}${bk.fills.length ? ` · ${bk.fills.length}笔` : ""}</span>
          </button>
        `;
      })
      .join("");
    if (delBtn) delBtn.hidden = store.bookOrder.length <= 1;
  }

  function renderCnEtfBoard(inst, book, health, autoSwitchNote = "") {
    const host = document.getElementById("qqqm-cn-board-host");
    if (!host) return;
    if (book.market !== "cn_etf_rmb") {
      host.innerHTML = "";
      return;
    }
    const cn = inst.sys?.cn_etfs || null;
    const items = getCnEtfItems(inst.sys);
    const tradableItems = health.tradableCnItems || [];
    if (!cn || health.cnPaused || !tradableItems.length) {
      host.innerHTML = `
        <div class="qqqm-pause-box" id="qqqm-cn-pause-box" style="margin:0 0 14px;">
          <strong>🛑 人民币场内 ETF 报价缺失、过期或全池停牌（Fail-Closed 安全暂停）：</strong>
          当前本机快照中无可用的新鲜人民币场内纳指 ETF 报价。系统严禁使用硬编码假数据排期，请点击顶部「立即刷新」重新抓取实时行情。
        </div>
      `;
      return;
    }

    const best = tradableItems.find((x) => x.is_cheapest) || tradableItems[0];
    const saveTxt = Number.isFinite(cn.save_vs_ref_pp) && cn.save_vs_ref_pp > 0.05
      ? `相对 ${escHtml(cn.save_ref_code || "同池高溢价")} 立省 ${cn.save_vs_ref_pp.toFixed(2)}pp`
      : "当前可交易低费率池最优";
    const overnightBanner = cn.overnight_us_date
      ? `<div class="qqqm-cn-overnight">ℹ️ <strong>下一开盘参考已与同日溢价严格分离：</strong>基准 <b>${escHtml(cn.overnight_us_date)}</b>${Number.isFinite(cn.overnight_us_chg_pct) ? ` 美股 <b>${fmtPct(cn.overnight_us_chg_pct, true, 2)}</b>` : ""}。下表“同日估算溢价”仅用早于 A 股报价日（${escHtml(cn.quote_day || "")}）的已知净值、美股与完整日汇率计算；下一开盘理论参考净值已单列于括号内。</div>`
      : "";
    const switchBanner = autoSwitchNote
      ? `<div class="qqqm-cn-overnight is-warn">⚠️ ${escHtml(autoSwitchNote)}</div>`
      : "";

    host.innerHTML = `
      <div class="qqqm-cn-board" id="qqqm-cn-board">
        <div class="qqqm-cn-board-head">
          <h4>🇨🇳 场内纳指 100 ETF 同日比价（A 股 ${escHtml(cn.quote_day || "最新")} · 美股常规收盘估算，不含夜盘）</h4>
          <span style="font-size:11.8px;color:var(--muted);">
            可交易低费率最便宜：<strong style="color:var(--ok);">${escHtml(best.code)} ${escHtml(best.name)}</strong>（${saveTxt}）· 30/60日中位仅供参考
          </span>
        </div>
        ${switchBanner}
        ${overnightBanner}
        <div class="qqqm-table-wrap">
          <table class="qqqm-table" aria-label="人民币场内纳指ETF同日估算溢价横比表">
            <thead>
              <tr>
                <th>基金代码与名称</th>
                <th>最新场内价</th>
                <th>同日基准净值 / 同日估算净值</th>
                <th>估算溢价（A股同日）</th>
                <th>近30日 / 60日中位 (纯参考)</th>
                <th>年化费率</th>
                <th>日成交额</th>
                <th>选为当前排期标的</th>
              </tr>
            </thead>
            <tbody>
              ${items
                .map((it) => {
                  const tradable = tradableItems.some((t) => t.code === it.code);
                  const isPicked = tradable && it.code === book.etfCode;
                  const diff60 = Number.isFinite(it.vs_med60_pp)
                    ? ` <small style="color:${it.vs_med60_pp >= 2.5 ? "var(--warn)" : "var(--muted)"};">(${it.vs_med60_pp >= 0 ? "+" : ""}${it.vs_med60_pp.toFixed(1)}pp)</small>`
                    : "";
                  let tagHtml = "";
                  if (it.status === "suspended" || it.suspended) {
                    tagHtml = '<span class="qqqm-cn-tag danger">停牌不可买</span>';
                  } else if (!tradable) {
                    tagHtml = '<span class="qqqm-cn-tag danger">报价过期</span>';
                  } else if (it.is_cheapest) {
                    tagHtml = '<span class="qqqm-cn-tag best">★今日最便宜</span>';
                  } else if (!it.low_fee) {
                    tagHtml = '<span class="qqqm-cn-tag warn">高费率对照</span>';
                  }
                  const nextNavSub = Number.isFinite(it.next_open_est_nav)
                    ? `<br><small style="color:var(--muted);">下一开盘参考 ${it.next_open_est_nav.toFixed(4)}</small>`
                    : "";
                  const sampleCnt = Number.isFinite(it.med60_n) ? `n=${it.med60_n} · ` : "";
                  const medAsOfSub = it.med_as_of
                    ? `<br><small style="color:${(cn.quote_day && it.med_as_of < cn.quote_day) || (Number.isFinite(it.med60_n) && it.med60_n < 55) ? "var(--warn)" : "var(--muted)"};">${sampleCnt}截至 ${escHtml(it.med_as_of.slice(5))}</small>`
                    : "";
                  const safeCode = escHtml(it.code);
                  const btnHtml = tradable
                    ? `<button type="button" class="qqqm-cn-pick-btn${isPicked ? " is-picked" : ""}" id="qqqm-cnpick-${safeCode}" data-pick-etf="${safeCode}">${isPicked ? "✓ 当前采用" : "选用此标的"}</button>`
                    : `<button type="button" class="qqqm-cn-pick-btn" id="qqqm-cnpick-${safeCode}" disabled>${it.suspended || it.status === "suspended" ? "停牌禁用" : "不可用"}</button>`;
                  return `
                    <tr class="${isPicked ? "qqqm-cn-row-active" : (!tradable ? "qqqm-cn-row-disabled" : "")}">
                      <td><strong>${safeCode}</strong> ${escHtml(it.name)}${tagHtml}</td>
                      <td class="qqqm-mono"><strong>${fmtPx(it.price, true)}</strong><br><small>北京时间 ${escHtml(fmtTime(it.quote_at) || it.quote_day || "—")}</small>${Number.isFinite(it.chg_pct) ? ` <small class="${it.chg_pct >= 0 ? "qqqm-pnl-pos" : "qqqm-pnl-neg"}">${fmtPct(it.chg_pct, true, 1)}</small>` : ""}</td>
                      <td class="qqqm-mono">${Number.isFinite(it.nav) ? it.nav.toFixed(4) : "—"} / <strong>${Number.isFinite(it.est_nav) ? it.est_nav.toFixed(4) : "—"}</strong>${nextNavSub}<br><small>净值日 ${escHtml(it.nav_date || "—")}</small></td>
                      <td class="qqqm-mono" style="font-weight:750;">${fmtPct(it.est_prem_pct, true, 2)}${it.same_us_date ? `<br><small style="color:var(--muted);font-weight:500;">美股 ${escHtml(it.same_us_date)} · FX ${escHtml(it.same_fx_date || "—")}</small>` : ""}</td>
                      <td class="qqqm-mono">${fmtPct(it.med30_prem_pct, true, 1)} / ${fmtPct(it.med60_prem_pct, true, 1)}${diff60}${medAsOfSub}</td>
                      <td class="qqqm-mono">${fmtPct(it.fee_pct, false, 2)}</td>
                      <td class="qqqm-mono">${Number.isFinite(it.turnover_wan) ? (it.turnover_wan >= 10000 ? (it.turnover_wan / 10000).toFixed(2) + "亿" : Math.round(it.turnover_wan) + "万") : "—"}</td>
                      <td>${btnHtml}</td>
                    </tr>
                  `;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function rememberTabActiveBook(bid) {
    try { sessionStorage.setItem(SESSION_BOOK_KEY, bid); } catch {}
  }

  function readTabActiveBook() {
    try { return sessionStorage.getItem(SESSION_BOOK_KEY) || null; } catch { return null; }
  }

  function openBookDrawer(inst, mode) {
    const drawer = document.getElementById("qqqm-book-drawer");
    if (!drawer) return;
    if (!mode || inst.drawerMode === mode) {
      inst.drawerMode = null;
      drawer.hidden = true;
      drawer.innerHTML = "";
      return;
    }
    inst.drawerMode = mode;
    drawer.hidden = false;
    const book = getActiveBook(inst.store);

    if (mode === "new") {
      const defCnCode = inst.sys?.cn_etfs?.cheapest_code || "513390";
      drawer.innerHTML = `
        <strong>＋ 新建独立账本（独立预算、锚点日与成交流水，方便追加新资金或帮朋友算）</strong>
        <div class="qqqm-book-drawer-row">
          <label>账本名称：<input type="text" id="qqqm-new-name" placeholder="例：追加第2笔 / 人民币计划 / 朋友小李" value="" style="width:230px;"></label>
          <label>市场通道：
            <select id="qqqm-new-market">
              <option value="qqqm_usd">🇺🇸 美元现货 QQQM (USD)</option>
              <option value="cn_etf_rmb">🇨🇳 人民币场内纳指 ETF (RMB)</option>
            </select>
          </label>
          <label>拟投金额：<input type="number" id="qqqm-new-amount" min="1" step="1000" value="20000" style="width:120px;"></label>
          <button type="button" class="qqqm-mini-btn primary" id="qqqm-new-confirm">确认创建</button>
          <button type="button" class="qqqm-mini-btn" id="qqqm-drawer-close">取消</button>
          <span id="qqqm-new-err" style="color:var(--danger);font-size:12px;"></span>
        </div>
      `;
      const mSel = document.getElementById("qqqm-new-market");
      const aInp = document.getElementById("qqqm-new-amount");
      mSel?.addEventListener("change", () => {
        if (aInp) aInp.value = mSel.value === "cn_etf_rmb" ? "100000" : "20000";
      });
      document.getElementById("qqqm-new-confirm")?.addEventListener("click", () => {
        const market = mSel?.value === "cn_etf_rmb" ? "cn_etf_rmb" : "qqqm_usd";
        const rawAmt = Number(aInp?.value);
        const errEl = document.getElementById("qqqm-new-err");
        if (!Number.isFinite(rawAmt) || rawAmt <= 0) {
          if (errEl) errEl.textContent = "请输入大于 0 的有效金额";
          return;
        }
        const rawName = (document.getElementById("qqqm-new-name")?.value || "").trim();
        const count = inst.store.bookOrder.length + 1;
        const name = rawName || (market === "cn_etf_rmb" ? `人民币纳指 #${count}` : `美元 QQQM #${count}`);
        const nb = createBookRecord({
          name,
          market,
          etfCode: market === "cn_etf_rmb" ? defCnCode : "QQQM",
          amount: rawAmt,
          rfRate: null,
          updatedAt: Date.now(),
        });
        settleResult(
          inst.repo.mutate(nb.id, (cur, idb) => {
            cur.books[nb.id] = nb;
            cur.bookOrder.push(nb.id);
            cur.activeBookId = nb.id;
            if (idb) {
              idb.bStore.put(stripBookScalars(nb));
              idb.mStore.put({ k: "bookOrder", v: cur.bookOrder });
            }
            return { nextActiveId: nb.id };
          }),
          (res) => {
            if (!res?.ok) {
              setStorageBanner(inst, res?.error || "创建账本失败");
              return;
            }
            setStorageBanner(inst, null);
            inst.store = res.store;
            inst.invalidAmountRaw = null;
            inst.manualDraft = null;
            rememberTabActiveBook(nb.id);
            inst.drawerMode = null;
            drawer.hidden = true;
            drawer.innerHTML = "";
            syncBookInputs(inst);
            updateView(inst, false);
          }
        );
      });
    } else if (mode === "rename") {
      drawer.innerHTML = `
        <strong>重命名当前账本</strong>
        <div class="qqqm-book-drawer-row">
          <input type="text" id="qqqm-ren-input" value="${escHtml(book.name)}" style="width:260px;">
          <button type="button" class="qqqm-mini-btn primary" id="qqqm-ren-confirm">保存名称</button>
          <button type="button" class="qqqm-mini-btn" id="qqqm-drawer-close">取消</button>
        </div>
      `;
      document.getElementById("qqqm-ren-confirm")?.addEventListener("click", () => {
        const nm = (document.getElementById("qqqm-ren-input")?.value || "").trim().slice(0, 32);
        if (!nm) return;
        const targetId = book.id;
        settleResult(
          inst.repo.mutate(targetId, async (cur, idb) => {
            if (!cur.books[targetId]) return;
            cur.books[targetId].name = nm;
            cur.books[targetId].updatedAt = Date.now();
            if (idb) {
              const latest = (await idb.reqToPromise(idb.bStore.get(targetId))) || stripBookScalars(cur.books[targetId]);
              latest.name = nm;
              latest.updatedAt = Date.now();
              idb.bStore.put(latest);
            }
          }),
          (res) => {
            if (!res?.ok) {
              setStorageBanner(inst, res?.error || "保存名称失败");
              return;
            }
            setStorageBanner(inst, null);
            inst.store = res.store;
            inst.drawerMode = null;
            drawer.hidden = true;
            drawer.innerHTML = "";
            updateView(inst, false);
          }
        );
      });
    } else if (mode === "share_wx") {
      const txt = inst.lastWechatShareText || "暂无可分享计划";
      drawer.innerHTML = `
        <div class="qqqm-book-drawer-row" style="justify-content:space-between;">
          <strong>📋 微信分享计划卡片（实时同步最新状态，粘贴即可发朋友）</strong>
          <div style="display:flex;gap:8px;align-items:center;">
            <span class="qqqm-toast-hint" id="qqqm-copy-toast"></span>
            <button type="button" class="qqqm-mini-btn primary" id="qqqm-copy-wx-btn">一键复制文字</button>
            <button type="button" class="qqqm-mini-btn" id="qqqm-drawer-close">收起</button>
          </div>
        </div>
        <textarea id="qqqm-wx-textarea" readonly>${escHtml(txt)}</textarea>
      `;
      const wxTa = document.getElementById("qqqm-wx-textarea");
      if (wxTa) wxTa.value = txt;
      // 复制时始终动态读取最新 inst.lastWechatShareText，绝不冻结打开抽屉那一刻的旧文本！
      const doCopy = async () => {
        const latestTxt = inst.lastWechatShareText || "暂无可分享计划";
        const ta = document.getElementById("qqqm-wx-textarea");
        if (ta) ta.value = latestTxt;
        const toast = document.getElementById("qqqm-copy-toast");
        try {
          await navigator.clipboard.writeText(latestTxt);
          if (toast) toast.textContent = "已复制最新计划到剪贴板 ✓";
        } catch {
          ta?.select?.();
          if (toast) toast.textContent = "已全选最新内容，按 Cmd+C 复制";
        }
      };
      document.getElementById("qqqm-copy-wx-btn")?.addEventListener("click", doCopy);
      doCopy();
    } else if (mode === "export") {
      const jsonTxt = exportBookJson(book);
      drawer.innerHTML = `
        <div class="qqqm-book-drawer-row" style="justify-content:space-between;">
          <strong>📤 导出当前账本（单本 JSON 备份 / 发给朋友导入查看）</strong>
          <div style="display:flex;gap:8px;align-items:center;">
            <span class="qqqm-toast-hint" id="qqqm-exp-toast"></span>
            <button type="button" class="qqqm-mini-btn primary" id="qqqm-exp-download">下载 .json 文件</button>
            <button type="button" class="qqqm-mini-btn" id="qqqm-exp-copy">复制 JSON</button>
            <button type="button" class="qqqm-mini-btn" id="qqqm-drawer-close">收起</button>
          </div>
        </div>
        <textarea id="qqqm-exp-textarea" readonly>${escHtml(jsonTxt)}</textarea>
      `;
      const expTa = document.getElementById("qqqm-exp-textarea");
      if (expTa) expTa.value = jsonTxt;
      document.getElementById("qqqm-exp-copy")?.addEventListener("click", async () => {
        const latestJson = exportBookJson(getActiveBook(inst.store));
        const ta = document.getElementById("qqqm-exp-textarea");
        if (ta) ta.value = latestJson;
        const toast = document.getElementById("qqqm-exp-toast");
        try {
          await navigator.clipboard.writeText(latestJson);
          if (toast) toast.textContent = "JSON 已复制 ✓";
        } catch {
          ta?.select?.();
          if (toast) toast.textContent = "已全选，按 Cmd+C 复制";
        }
      });
      document.getElementById("qqqm-exp-download")?.addEventListener("click", () => {
        try {
          const curBk = getActiveBook(inst.store);
          const latestJson = exportBookJson(curBk);
          const blob = new Blob([latestJson], { type: "application/json;charset=utf-8" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `qqqm-book-${curBk.name.replace(/[^\w\u4e00-\u9fa5-]+/g, "_")}.json`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch {}
      });
    } else if (mode === "import") {
      drawer.innerHTML = `
        <div class="qqqm-book-drawer-row" style="justify-content:space-between;">
          <strong>📥 导入独立账本（自动新增为新账本，绝不覆盖现有任何实盘记录）</strong>
          <button type="button" class="qqqm-mini-btn" id="qqqm-drawer-close">取消</button>
        </div>
        <textarea id="qqqm-imp-textarea" placeholder="在此粘贴对方导出的账本 JSON 内容…"></textarea>
        <div class="qqqm-book-drawer-row">
          <button type="button" class="qqqm-mini-btn primary" id="qqqm-imp-confirm">确认导入为新账本</button>
          <span id="qqqm-imp-err" style="color:var(--danger);font-size:12px;"></span>
        </div>
      `;
      document.getElementById("qqqm-imp-confirm")?.addEventListener("click", () => {
        const errEl = document.getElementById("qqqm-imp-err");
        try {
          const raw = document.getElementById("qqqm-imp-textarea")?.value || "";
          const imported = parseImportedBook(raw);
          settleResult(
            inst.repo.mutate(imported.id, (cur, idb) => {
              cur.books[imported.id] = imported;
              cur.bookOrder.push(imported.id);
              cur.activeBookId = imported.id;
              if (idb) {
                idb.bStore.put(stripBookScalars(imported));
                for (const f of imported.fills) idb.fStore.put({ ...f, bookId: imported.id });
                idb.mStore.put({ k: "bookOrder", v: cur.bookOrder });
              }
              return { nextActiveId: imported.id };
            }),
            (res) => {
              if (!res?.ok) {
                if (errEl) errEl.textContent = "存储写入失败：" + (res?.error || "");
                setStorageBanner(inst, res?.error || "导入保存失败");
                return;
              }
              setStorageBanner(inst, null);
              inst.store = res.store;
              inst.invalidAmountRaw = null;
              rememberTabActiveBook(imported.id);
              inst.drawerMode = null;
              drawer.hidden = true;
              drawer.innerHTML = "";
              syncBookInputs(inst);
              updateView(inst, false);
            }
          );
        } catch (err) {
          if (errEl) errEl.textContent = "导入失败：" + (err?.message || "请确认粘贴的是完整的导出 JSON");
        }
      });
    }

    document.getElementById("qqqm-drawer-close")?.addEventListener("click", () => {
      inst.drawerMode = null;
      drawer.hidden = true;
      drawer.innerHTML = "";
    });
  }

  function syncBookInputs(inst) {
    const byId = (id) => document.getElementById(id);
    const book = getActiveBook(inst.store);
    const isRmb = book.market === "cn_etf_rmb";
    const defRf = isRmb ? (inst.sys?.cn_etfs?.default_rf_pct ?? 1.5) : (inst.sys?.factors?.rf_rate_pct ?? 3.88);
    const inpAmt = byId("qqqm-inp-amount");
    const inpRf = byId("qqqm-inp-rf");
    const inpCustom = byId("qqqm-inp-custom-px");
    if (inpAmt && document.activeElement !== inpAmt && inst.invalidAmountRaw === null) {
      inpAmt.step = isRmb ? "5000" : "500";
      inpAmt.value = String(resolveBookAmount(book));
    }
    if (inpRf && document.activeElement !== inpRf) {
      inpRf.value = String(book.rfRate !== null && book.rfRate !== undefined ? book.rfRate : defRf);
    }
    if (inpCustom && document.activeElement !== inpCustom) {
      inpCustom.step = isRmb ? "0.02" : "1";
      const curSpot = isRmb
        ? (validCnItems(inst.sys).find(x => x.code === book.etfCode)?.price || 0)
        : (Number(inst.sys?.qqqm?.close) || 260);
      inpCustom.value = String(book.customPrice || (isRmb ? +(curSpot * 0.95).toFixed(3) : Math.round(curSpot * 0.92)));
    }
  }

  // 手动补记成交确认表单：绝不在未确认前写入假占位扣减现金！
  function renderManualFillForm(inst, book, health, realSpotPx, remCash) {
    const host = document.getElementById("qqqm-manual-fill-form");
    if (!host) return;
    if (!inst.manualDraft) {
      host.hidden = true;
      host.innerHTML = "";
      return;
    }
    // 跨标签页刷新时若表单已挂载且用户正在输入，保留用户未提交草稿不重刷 DOM
    if (!host.hidden && host.dataset.bookId === book.id && host.querySelector("#qqqm-mf-submit")) {
      return;
    }
    const isRmb = book.market === "cn_etf_rmb";
    const cnItems = isRmb ? getCnEtfItems(inst.sys) : [];
    const maxAllowedDate = isRmb ? health.bjToday : health.nyToday;
    const defaultDate = !health.isPaused && isValidIsoDate(isRmb ? inst.sys?.cn_etfs?.quote_day : inst.sys?.as_of)
      ? (isRmb ? inst.sys.cn_etfs.quote_day : inst.sys.as_of)
      : maxAllowedDate;
    const defaultPx = !health.isPaused && realSpotPx > 0 ? (isRmb ? realSpotPx.toFixed(3) : realSpotPx.toFixed(2)) : "";

    host.hidden = false;
    host.dataset.bookId = book.id;
    const symSelectHtml = isRmb
      ? `<label>成交标的：<select id="qqqm-mf-sym">${
          (cnItems.length ? cnItems : [{ code: book.etfCode, name: "场内ETF" }])
            .map((it) => `<option value="${escHtml(it.code)}"${it.code === book.etfCode ? " selected" : ""}>${escHtml(it.code)} ${escHtml(it.name)}</option>`)
            .join("")
        }</select></label>`
      : "";

    host.innerHTML = `
      <div><strong>✍️ 手动补记真实成交（请核对券商实际交割单后确认入账，未点确认前不扣减现金）</strong></div>
      <div class="qqqm-manual-form-row">
        <label>成交日期：<input type="date" id="qqqm-mf-date" max="${escHtml(maxAllowedDate)}" value="${escHtml(defaultDate)}"></label>
        ${symSelectHtml}
        <label>成交单价 (${isRmb ? "¥" : "$"})：<input type="number" id="qqqm-mf-px" step="${isRmb ? "0.001" : "0.01"}" min="0.001" placeholder="必填实盘价" value="${escHtml(defaultPx)}" style="width:108px;"></label>
        <label>成交股数：<input type="number" id="qqqm-mf-sh" step="${isRmb ? "100" : "0.01"}" min="0.01" placeholder="${isRmb ? "例: 1000" : "例: 10"}" value="" style="width:104px;"></label>
        <button type="button" class="qqqm-mini-btn primary" id="qqqm-mf-submit">确认入账</button>
        <button type="button" class="qqqm-mini-btn" id="qqqm-mf-cancel">取消</button>
      </div>
      <div id="qqqm-mf-over-wrap" hidden style="color:var(--danger);font-weight:600;">
        <label style="cursor:pointer;"><input type="checkbox" id="qqqm-mf-over-chk"> 已知晓本笔实付超出当前剩余预算（${fmtMoney(remCash, isRmb, 2)}），确认按真实已发生交易补记入账并保留超支提示</label>
      </div>
      <div id="qqqm-mf-err" style="color:var(--danger);font-size:12px;"></div>
    `;

    const checkOver = () => {
      const px = Number(document.getElementById("qqqm-mf-px")?.value);
      const sh = Number(document.getElementById("qqqm-mf-sh")?.value);
      const curPool = computeCashPool(getActiveBook(inst.store), inst.lastRealSpotPx, resolveBookAmount(getActiveBook(inst.store)), inst.lastPriceBySymbol);
      const wrap = document.getElementById("qqqm-mf-over-wrap");
      if (wrap) {
        wrap.hidden = !(Number.isFinite(px) && px > 0 && Number.isFinite(sh) && sh > 0 && px * sh > curPool.remCash + 0.01);
      }
    };
    document.getElementById("qqqm-mf-px")?.addEventListener("input", checkOver);
    document.getElementById("qqqm-mf-sh")?.addEventListener("input", checkOver);

    document.getElementById("qqqm-mf-cancel")?.addEventListener("click", () => {
      inst.manualDraft = null;
      host.hidden = true;
      host.innerHTML = "";
    });

    document.getElementById("qqqm-mf-submit")?.addEventListener("click", () => {
      const errEl = document.getElementById("qqqm-mf-err");
      const curBk = getActiveBook(inst.store);
      const curIsRmb = curBk.market === "cn_etf_rmb";
      const dVal = String(document.getElementById("qqqm-mf-date")?.value || "").trim();
      const pxVal = Number(document.getElementById("qqqm-mf-px")?.value);
      const shVal = Number(document.getElementById("qqqm-mf-sh")?.value);
      const symVal = curIsRmb
        ? sanitizeSymbol(document.getElementById("qqqm-mf-sym")?.value, curBk.etfCode)
        : "QQQM";
      const maxDay = curIsRmb ? bjTodayIso() : nyTodayIso();
      if (!isValidIsoDate(dVal) || dVal > maxDay) {
        if (errEl) errEl.textContent = `请填写真实非未来的有效成交日期（不晚于 ${maxDay}）`;
        return;
      }
      if (!Number.isFinite(pxVal) || pxVal <= 0) {
        if (errEl) errEl.textContent = "请输入大于 0 的实际成交单价";
        return;
      }
      if (!Number.isFinite(shVal) || shVal <= 0) {
        if (errEl) errEl.textContent = "请输入大于 0 的实际成交股数";
        return;
      }
      const curPool = computeCashPool(curBk, inst.lastRealSpotPx, resolveBookAmount(curBk), inst.lastPriceBySymbol);
      const willOverspend = pxVal * shVal > curPool.remCash + 0.01;
      const overChk = document.getElementById("qqqm-mf-over-chk");
      if (willOverspend && !overChk?.checked) {
        const wrap = document.getElementById("qqqm-mf-over-wrap");
        if (wrap) wrap.hidden = false;
        if (errEl) errEl.textContent = "本笔金额超出当前账本剩余预算，请勾选上方超预算确认框后再提交";
        return;
      }

      const newFill = {
        id: makeFillId(),
        bookId: curBk.id,
        date: dVal,
        fillPrice: +(curIsRmb ? pxVal.toFixed(3) : pxVal.toFixed(4)),
        shares: +shVal.toFixed(4),
        symbol: symVal,
        planOpKey: null,
        updatedAt: Date.now(),
      };
      settleResult(
        inst.repo.mutate(curBk.id, async (cur, idb) => {
          const b = cur.books[curBk.id];
          if (!b) return;
          b.fills.push(newFill);
          if (!b.planStartDate) b.planStartDate = dVal;
          if (idb) {
            idb.fStore.put(newFill);
            const latestB = (await idb.reqToPromise(idb.bStore.get(curBk.id))) || stripBookScalars(b);
            if (!latestB.planStartDate) {
              latestB.planStartDate = dVal;
              latestB.updatedAt = Date.now();
              idb.bStore.put(latestB);
            }
          }
        }),
        (res) => {
          if (!res?.ok) {
            setStorageBanner(inst, res?.error || "补记成交写入失败");
            if (errEl) errEl.textContent = "存储写入失败：" + (res?.error || "");
            return;
          }
          setStorageBanner(inst, null);
          inst.store = res.store;
          inst.manualDraft = null;
          host.hidden = true;
          host.innerHTML = "";
          updateView(inst, false);
        }
      );
    });
  }

  function renderFillsAndLedger(inst, book, realSpotPx, totalBudget, priceBySymbol, preserveFocus = false) {
    const isRmb = book.market === "cn_etf_rmb";
    const pool = computeCashPool(book, realSpotPx, totalBudget, priceBySymbol);
    const poolEl = document.getElementById("qqqm-cash-pool");
    const cnItems = isRmb ? getCnEtfItems(inst.sys) : [];
    const multiSym = isRmb && new Set(pool.fills.map((f) => f.symbol)).size > 1;

    let pnlMainHtml = "—";
    let pnlCls = "";
    let pnlSub = "绝不受假设试算价污染";
    if (pool.totalShares > 0) {
      if (pool.hasCompleteValuation && Number.isFinite(pool.pnlUsd)) {
        pnlCls = pool.pnlUsd >= 0 ? "qqqm-pnl-pos" : "qqqm-pnl-neg";
        pnlMainHtml = `${pool.pnlUsd >= 0 ? "+" : ""}${fmtMoney(pool.pnlUsd, isRmb, 0)} (${fmtPct(pool.pnlPct, true, 2)})`;
      } else {
        pnlCls = "";
        pnlMainHtml = "待补报价";
        pnlSub = `缺 ${escHtml(pool.unpricedSymbols.join("/"))} 自身有效现价，严禁跨标的借价估值`;
      }
    }

    if (poolEl) {
      const budgetTxt = inst.invalidAmountRaw !== null ? "输入无效" : fmtMoney(totalBudget, isRmb, 0);
      poolEl.innerHTML = `
        <div class="qqqm-cash-item">
          <small>当前账本总预算（${escHtml(book.name)}）</small>
          <strong style="${inst.invalidAmountRaw !== null ? "color:var(--danger);" : ""}">${budgetTxt}</strong>
          <span>全局唯一现金上限</span>
        </div>
        <div class="qqqm-cash-item">
          <small>已成交实付（${pool.fillCount} 笔）</small>
          <strong>${fmtMoney(pool.spentUsd, isRmb, pool.spentUsd > 0 && pool.spentUsd < 100 ? 2 : 0)}</strong>
          <span>${pool.totalShares > 0 ? (multiSym ? `合计 ${Math.round(pool.totalShares)} 股 · 多只场内ETF` : `${isRmb ? Math.round(pool.totalShares) : +pool.totalShares.toFixed(2)} 股 · 均价 ${fmtPx(pool.avgCost, isRmb)}`) : "尚未记录成交"}</span>
        </div>
        <div class="qqqm-cash-item">
          <small>剩余待买可用现金</small>
          <strong style="color:${pool.overSpent > 0.005 ? "var(--danger)" : "var(--ok)"};">${pool.overSpent > 0.005 ? "超支 " + fmtOverSpent(pool.overSpent, isRmb) : fmtMoney(pool.remCash, isRmb, pool.remCash > 0 && pool.remCash < 100 ? 2 : 0)}</strong>
          <span>${isRmb ? "待买放银华日利 511880 / 逆回购" : "待买放 SGOV / BIL 短债 ETF"}</span>
        </div>
        <div class="qqqm-cash-item">
          <small>实盘账面浮盈亏（按${multiSym ? "各ETF自身实盘价" : (Number.isFinite(realSpotPx) && realSpotPx > 0 ? `实盘价 ${fmtPx(realSpotPx, isRmb)}` : "自身实盘价")}）</small>
          <strong class="${pnlCls}">${pnlMainHtml}</strong>
          <span>${pnlSub}</span>
        </div>
      `;
    }

    const fillsWrap = document.getElementById("qqqm-fills-table-wrap");
    if (fillsWrap && !preserveFocus) {
      if (!pool.fills.length) {
        fillsWrap.innerHTML = `<p style="margin:2px 0 6px;font-size:12.3px;color:var(--muted);">当前账本尚无成交记录。当期批次在实盘成交后可点击排期表「按市价记一笔」，或点击右上角「＋ 手动补记一笔成交」填写真实交割数据后确认入账。</p>`;
      } else {
        fillsWrap.innerHTML = `
          <div class="qqqm-table-wrap">
            <table class="qqqm-table">
              <thead><tr><th>成交日期</th>${isRmb ? "<th>标的ETF</th>" : ""}<th>实际成交单价 (${isRmb ? "¥" : "$"})</th><th>实际股数</th><th>实付金额</th><th>操作</th></tr></thead>
              <tbody id="qqqm-fills-tbody">
                ${pool.fills
                  .map((f) => {
                    const safeId = escHtml(f.id);
                    const safeDate = escHtml(f.date);
                    let symCell = "";
                    if (isRmb) {
                      const opts = [...cnItems];
                      if (!opts.some((it) => it.code === f.symbol)) {
                        opts.unshift({ code: f.symbol, name: "历史持仓" });
                      }
                      symCell = `<td><select id="qqqm-fsym-${safeId}" data-fill-id="${safeId}" data-fill-field="symbol" style="font-size:12px;">${opts
                        .map((it) => `<option value="${escHtml(it.code)}"${it.code === f.symbol ? " selected" : ""}>${escHtml(it.code)} ${escHtml(it.name)}</option>`)
                        .join("")}</select></td>`;
                    }
                    const spentDigits = f.fillPrice * f.shares < 100 ? 2 : 0;
                    return `
                    <tr>
                      <td><input type="date" id="qqqm-fdate-${safeId}" data-fill-id="${safeId}" data-fill-field="date" value="${safeDate}" style="font-size:12px;"></td>
                      ${symCell}
                      <td><input type="number" id="qqqm-fpx-${safeId}" data-fill-id="${safeId}" data-fill-field="fillPrice" step="${isRmb ? "0.001" : "0.01"}" min="0.01" value="${isRmb ? f.fillPrice.toFixed(3) : f.fillPrice.toFixed(2)}" style="width:92px;"></td>
                      <td><input type="number" id="qqqm-fsh-${safeId}" data-fill-id="${safeId}" data-fill-field="shares" step="${isRmb ? "100" : "0.1"}" min="0.01" value="${f.shares}" style="width:84px;"></td>
                      <td class="qqqm-mono" id="qqqm-fspent-${safeId}">${fmtMoney(f.fillPrice * f.shares, isRmb, spentDigits)}</td>
                      <td><button type="button" class="qqqm-undo-btn" id="qqqm-fdel-${safeId}" data-del-fill="${safeId}">删除</button></td>
                    </tr>
                  `;
                  })
                  .join("")}
              </tbody>
            </table>
          </div>
        `;
      }
    }

    const ledgerBar = document.getElementById("qqqm-ledger-bar");
    if (ledgerBar) {
      const checkedStr = fmtTime(inst.sys?.checked);
      ledgerBar.innerHTML = `
        <span>账本校验（${escHtml(book.name)}）：<b>${pool.fillCount}</b> 笔独立成交 · 持仓 <b>${isRmb ? Math.round(pool.totalShares) : +pool.totalShares.toFixed(2)}</b> 股${pool.avgCost && !multiSym ? ` · 持仓均价 <b>${fmtPx(pool.avgCost, isRmb)}</b>` : ""}</span>
        <span>${checkedStr ? `本机快照检查时间：${checkedStr}` : "本机快照未同步"}</span>
      `;
    }
    return pool;
  }

  // 与后端 v2_qqqm.py 100% 同源的 MA200−2% 精确切换美分价（后端口径：round((close/ma200 - 1)*100, 2) <= -2.0 触发防守）
  function calcMa200SwitchPrices(ma200) {
    const m = Number(ma200);
    if (!Number.isFinite(m) || m <= 0) return null;
    const rawLine = m * 0.98;
    let unlockPx = Math.ceil(rawLine * 100) / 100;
    const roundDev2 = (px) => Math.round(((px / m - 1) * 100) * 100) / 100;
    let guard = 0;
    while (roundDev2(unlockPx) <= -2.0 && guard < 10) {
      unlockPx = +(unlockPx + 0.01).toFixed(2);
      guard += 1;
    }
    const triggerPx = +(unlockPx - 0.01).toFixed(2);
    return {
      rawLine: +rawLine.toFixed(2),
      unlockPx,
      triggerPx,
    };
  }

  // 纯只读预演：复用 calcRemainingTranches 与整手约束，计算切到对立档位后的完整排期结果
  // One 100-share lot at a mill price costs exactly 10 * ticks cents.
  function lotCount(cash, price) {
    if (!(Number.isFinite(cash) && Number.isFinite(price) && price > 0 && cash > 0)) return 0;
    const cents = Math.floor(cash * 100 + 1e-7);
    const cost = Math.ceil(price * 1000 - 1e-8) * 10;
    if (!Number.isSafeInteger(cents) || !Number.isSafeInteger(cost) || cost <= 0) return 0;
    return Math.floor(cents / cost);
  }

  function simulateSchedulePreview(opts) {
    const { targetReg, doneN, remCash, totalBudget, planPx, isRmb, minLotCost, anchorBase, addDaysFn } = opts;
    if (!targetReg || !(remCash > 0.05) || !(totalBudget > 0) || !(planPx > 0)) {
      return { baseRem: 0, legs: [], capTriggered: false, lotShrunk: false };
    }
    const baseRem = calcRemainingTranches(doneN, remCash, totalBudget, targetReg.tranches);
    const byTarget = Math.max(1, targetReg.tranches - doneN);
    const capTriggered = doneN > 0 && baseRem > byTarget;
    const legs = [];
    if (isRmb) {
      const totalLots = minLotCost > 0 ? lotCount(remCash, planPx) : 0;
      if (totalLots <= 0) return { baseRem, legs: [], capTriggered, lotShrunk: false };
      const remCount = Math.max(1, Math.min(baseRem, totalLots));
      let lotsLeft = totalLots;
      for (let k = 0; k < remCount; k++) {
        const legsAfter = remCount - 1 - k;
        let lots;
        if (k === remCount - 1) {
          lots = lotsLeft;
        } else {
          const w = doneN === 0
            ? (k === 0 ? targetReg.first_pct / 100 : (1 - targetReg.first_pct / 100) / Math.max(1, remCount - 1))
            : 1 / remCount;
          const targetLots = Math.round(totalLots * w);
          lots = Math.max(1, Math.min(lotsLeft - legsAfter, targetLots));
        }
        lotsLeft -= lots;
        if (lots <= 0) continue;
        const wholeSh = lots * 100;
        const usd = +(wholeSh * planPx).toFixed(2);
        const waitTd = doneN === 0 ? k * targetReg.step_days : (k + 1) * targetReg.step_days;
        const execDate = addDaysFn(anchorBase, waitTd);
        legs.push({
          idx: doneN + k + 1,
          usd,
          pctOfTotal: totalBudget > 0 ? Math.round((usd / totalBudget) * 100) : 0,
          wholeSh,
          waitTd,
          execDate,
        });
      }
      return { baseRem, legs, capTriggered, lotShrunk: legs.length > 0 && legs.length < baseRem };
    }

    let allocated = 0;
    for (let k = 0; k < baseRem; k++) {
      let usd;
      if (doneN === 0) {
        const w = k === 0 ? targetReg.first_pct / 100 : (1 - targetReg.first_pct / 100) / Math.max(1, baseRem - 1);
        usd = k === baseRem - 1
          ? Math.max(0, +(remCash - allocated).toFixed(2))
          : Math.floor(remCash * w * 100) / 100;
      } else {
        usd = k === baseRem - 1
          ? Math.max(0, +(remCash - allocated).toFixed(2))
          : Math.floor((remCash / baseRem) * 100) / 100;
      }
      allocated = +(allocated + usd).toFixed(2);
      const exactSh = planPx > 0 ? usd / planPx : 0;
      if (usd < 0.05 || exactSh < 0.01) continue;
      const waitTd = doneN === 0 ? k * targetReg.step_days : (k + 1) * targetReg.step_days;
      const execDate = addDaysFn(anchorBase, waitTd);
      legs.push({
        idx: doneN + k + 1,
        usd,
        pctOfTotal: totalBudget > 0 ? Math.round((usd / totalBudget) * 100) : 0,
        wholeSh: Math.floor(exactSh),
        waitTd,
        execDate,
      });
    }
    return { baseRem, legs, capTriggered, lotShrunk: false };
  }

  function renderRegimeSwitchStrip(ctx) {
    const host = document.getElementById("qqqm-switch-host");
    if (!host) return;
    const {
      isPaused, isDefense, sys, reg, pool, remList, amt, planPx, isRmb,
      minLotCost, anchorBase, addDaysFn, invalidBudget,
    } = ctx;

    // 严格遵守 Fail-Closed：暂停态绝不展示自动切换预演
    if (isPaused) {
      host.innerHTML = "";
      return;
    }

    const qm = sys.qqqm || {};
    const fac = sys.factors || {};
    const dna = sys.structural_dna || {};

    const closePx = Number(qm.close);
    const ma200 = Number(qm.ma200);
    const dev200 = Number(qm.dev200_pct);
    const vol20 = Number(qm.vol20_pct);
    const swPx = calcMa200SwitchPrices(ma200);

    const baaPct = Number(fac.baa10y_pct);
    const baaChg = Number(fac.baa_chg20_pp);
    const nfciVal = Number(fac.nfci);
    const nfciChg = Number(fac.nfci_chg);
    const fwdPe = Number(fac.fwd_pe ?? dna.fwd_pe);
    const pePrem = Number(fac.pe_prem_vs_spx ?? dna.pe_prem);
    const rel3y = Number(dna.rel_3y_pct);

    const belowMa200 = Boolean(fac.below_ma200 || (Number.isFinite(dev200) && dev200 <= -2.0));
    const macroRed = Boolean(fac.macro_red || fac.macro_state === "red");
    const severeFreeze = Boolean(
      dna.severe_credit_freeze ||
      (Number.isFinite(baaPct) && baaPct >= 3.0) ||
      (Number.isFinite(nfciVal) && nfciVal >= 0.25)
    );
    const extremeBubble = Boolean(
      dna.extreme_bubble ||
      (Number.isFinite(fwdPe) && fwdPe >= 32.0) ||
      (Number.isFinite(pePrem) && pePrem >= 1.65) ||
      (Number.isFinite(rel3y) && rel3y >= 75.0)
    );

    const baaMargin = Number.isFinite(baaChg) ? +(0.25 - baaChg).toFixed(2) : null;
    const nfciMargin = Number.isFinite(nfciChg) ? +(0.12 - nfciChg).toFixed(3) : null;
    const baaTight = !macroRed && Number.isFinite(baaMargin) && baaMargin <= 0.1;
    const nfciTight = !macroRed && Number.isFinite(nfciMargin) && nfciMargin <= 0.05;
    const creditNearRed = baaTight || nfciTight;

    const activeLocks = [];
    if (belowMa200) activeLocks.push("MA200−2% 年线");
    if (macroRed) activeLocks.push("信用/金融双灯");
    if (severeFreeze) activeLocks.push("绝对信用冻结");
    if (extremeBubble) activeLocks.push("极端估值泡沫");

    // 计算价格距切换线的距离
    let diffDollar = null;
    let diffPct = null;
    if (swPx && Number.isFinite(closePx) && closePx > 0) {
      if (belowMa200) {
        diffDollar = +(swPx.unlockPx - closePx).toFixed(2);
        diffPct = +(((swPx.unlockPx / closePx) - 1) * 100).toFixed(2);
      } else {
        diffDollar = +(closePx - swPx.triggerPx).toFixed(2);
        diffPct = +(((swPx.triggerPx / closePx) - 1) * 100).toFixed(2);
      }
    }

    const wl = sys.weekly_lock || {};
    const lockDate = wl.lock_date || sys.as_of || "—";
    const nextReviewDate = wl.next_review_date || "本周五美股收盘";
    const remSessions = Number.isFinite(Number(wl.remaining_us_sessions)) ? Number(wl.remaining_us_sessions) : null;
    const remTxt = remSessions !== null ? `余 ${remSessions} 个美股交易日` : "逢周五收盘";
    const isWeekLockedNow = Boolean(wl.is_week_locked_now);
    const midweekPending = Boolean(wl.midweek_pending_switch);
    const dailyPreviewCode = wl.daily_preview_code || (activeLocks.length > 0 ? "R" : "G");
    const previewDate = wl.daily_preview_date || sys.as_of || "—";
    const lockedDevTxt = Number.isFinite(Number(wl.locked_dev200_pct)) ? `（年线 ${fmtPct(Number(wl.locked_dev200_pct), true, 2)}）` : "";

    // 顶部距离结论芯片（每周五美股收盘锁定口径 + 周中预览提示）
    let pillTone = isDefense ? "warn" : "ok";
    let pillText = "";
    if (midweekPending && isDefense && dailyPreviewCode === "G") {
      pillTone = "ok";
      pillText = `🟢 周中预览已达顺风条件！按周五锁定本周仍按 24 周执行，若维持至 ${nextReviewDate}（${remTxt}）收盘且双灯全绿，下周切回 6 周顺风`;
    } else if (midweekPending && !isDefense && dailyPreviewCode === "R") {
      pillTone = "danger";
      pillText = `⚠️ 周中预警：盘后读数已触防守线！按周五锁定本周仍按 6 周执行，若 ${nextReviewDate}（${remTxt}）收盘前未修复，下周切入 24 周防守`;
    } else if (isDefense) {
      if (activeLocks.length === 1 && belowMa200 && swPx && Number.isFinite(diffDollar) && Number.isFinite(diffPct)) {
        pillTone = diffPct <= 3.0 ? "warn" : "danger";
        pillText = `已锁定防守（${lockDate}）· 下次复核 ${nextReviewDate}（${remTxt}）：届时收盘 ≥ $${fmtNum(swPx.unlockPx)}（差 +$${fmtNum(Math.max(0, diffDollar))} / +${fmtNum(Math.max(0, diffPct), 2)}%）即切回 6 周`;
      } else if (activeLocks.length >= 1) {
        pillTone = "danger";
        pillText = `已锁定防守（${lockDate}）· 共 ${activeLocks.length} 道护栏触发（${activeLocks.join(" + ")}），待全部解除后的首个周五收盘（最近 ${nextReviewDate}）切回顺风`;
      } else {
        pillTone = "warn";
        pillText = `已锁定防守（${lockDate}）· 若能维持全绿至 ${nextReviewDate}（${remTxt}）周五收盘，下周自动切回 6 周顺风`;
      }
    } else {
      if (swPx && Number.isFinite(diffDollar) && Number.isFinite(diffPct)) {
        const narrowBuf = Math.abs(diffPct) <= 2.5 || creditNearRed;
        pillTone = narrowBuf ? "warn" : "ok";
        pillText = `已锁定顺风（${lockDate}）· 下次复核 ${nextReviewDate}（${remTxt}）· 距跌破防守线（≤ $${fmtNum(swPx.triggerPx)}）缓冲 ${fmtPct(diffPct, true, 2)}${creditNearRed ? " · ⚠️ 信用双灯贴近红线" : ""}`;
      } else {
        pillTone = "ok";
        pillText = `已锁定顺风（${lockDate}）· 下次复核 ${nextReviewDate}（${remTxt}），收盘全绿即保持 6 周 4 笔双周买`;
      }
    }

    const previewLabel = dailyPreviewCode === "R" ? "🟣 防守 24 周" : "🟢 顺风 6 周";
    const lockedLabel = isDefense ? "🟣 防守 24 周" : "🟢 顺风 6 周";
    const lockBarHtml = `
      <div class="qqqm-sw-lockbar">
        <span><b>生效锁定：</b>${escHtml(lockDate)} 周收盘 → <b>${lockedLabel}</b>${lockedDevTxt}</span>
        <span><b>下次复核：</b>${escHtml(nextReviewDate)}（${escHtml(remTxt)}${isWeekLockedNow ? " · 本周已锁定" : ""}）</span>
        <span><b>最新日收盘预览（${escHtml(previewDate)}）：</b>${previewLabel}${midweekPending ? ' <em class="qqqm-sw-pending-badge">待周五确认</em>' : "（与已锁定档位一致）"}</span>
      </div>
    `;

    // 4 道开关逐项展示
    const g1Status = belowMa200
      ? `<span class="qqqm-sw-tag danger">已触发</span>`
      : (Number.isFinite(diffPct) && Math.abs(diffPct) <= 2.5
          ? `<span class="qqqm-sw-tag warn">贴近阈值</span>`
          : `<span class="qqqm-sw-tag ok">安全</span>`);
    const g1Detail = swPx && Number.isFinite(closePx)
      ? belowMa200
        ? `现价 <b>$${fmtNum(closePx)}</b>（乖离 ${fmtPct(dev200, true, 2)}），收盘需站上 <b>$${fmtNum(swPx.unlockPx)}</b>（差 <b>+$${fmtNum(Math.max(0, diffDollar))} / +${fmtNum(Math.max(0, diffPct), 2)}%</b>）解除；年线每日微移`
        : `现价 <b>$${fmtNum(closePx)}</b>（乖离 ${fmtPct(dev200, true, 2)}），收盘跌至 <b>≤ $${fmtNum(swPx.triggerPx)}</b>（回落 ${fmtPct(diffPct, true, 2)}）才触发防守`
      : "等待有效 QQQM 与 MA200 报价";

    const g2Status = macroRed
      ? `<span class="qqqm-sw-tag danger">已亮红</span>`
      : creditNearRed
      ? `<span class="qqqm-sw-tag warn">余量偏薄</span>`
      : `<span class="qqqm-sw-tag ok">绿灯</span>`;
    const baaGapTxt = Number.isFinite(baaMargin)
      ? (baaMargin > 0 ? `距红线余量 <b>${fmtNum(baaMargin, 2)}pp</b>` : `已超红线 <b>${fmtNum(Math.abs(baaMargin), 2)}pp</b>`)
      : "—";
    const nfciGapTxt = Number.isFinite(nfciMargin)
      ? (nfciMargin > 0 ? `余量 <b>${fmtNum(nfciMargin, 3)}</b>` : `已超 <b>${fmtNum(Math.abs(nfciMargin), 3)}</b>`)
      : "—";
    const fmtSignedNum = (v, d = 2) => (Number.isFinite(Number(v)) ? `${Number(v) >= 0 ? "+" : ""}${fmtNum(Number(v), d)}` : "—");
    const g2Detail = `BAA 20日 <b>${Number.isFinite(baaChg) ? `${fmtSignedNum(baaChg, 2)}pp` : "—"}</b>（红线 +0.25pp，${baaGapTxt}）· NFCI 8周 <b>${fmtSignedNum(nfciChg, 3)}</b>（红线 +0.12，${nfciGapTxt}）`;

    const g3Status = severeFreeze
      ? `<span class="qqqm-sw-tag danger">已冻结</span>`
      : `<span class="qqqm-sw-tag ok">安全</span>`;
    const g3Detail = `BAA10Y <b>${fmtPct(baaPct, false, 2)}</b>（红线 ≥3.00%）· NFCI <b>${Number.isFinite(nfciVal) ? fmtNum(nfciVal, 3) : "—"}</b>（红线 ≥+0.25）`;

    const g4Status = extremeBubble
      ? `<span class="qqqm-sw-tag danger">极端泡沫</span>`
      : `<span class="qqqm-sw-tag ok">安全</span>`;
    const g4Detail = `前瞻PE <b>${fmtNum(fwdPe, 1)}x</b>（&lt;32x）· 相对标普 <b>${fmtNum(pePrem, 2)}x</b>（&lt;1.65x）· 3年超额 <b>${Number.isFinite(rel3y) ? fmtPct(rel3y, true, 1) : "—"}</b>（&lt;+75%）`;

    // 对立档位模拟（假设切换后的真实排期变化）
    const altReg = isDefense
      ? { id: "normal_6w", code: "G", label: "🟢 顺风 6 周 4 笔", tranches: 4, weeks: 6, first_pct: 25, rest_pct: 25, step_days: 10 }
      : { id: "defense_24w", code: "R", label: "🟣 防守 24 周 7 笔", tranches: 7, weeks: 24, first_pct: 16, rest_pct: 14, step_days: 20 };
    const curLabel = isDefense ? "🟣 当前 · 防守 24 周 7 笔" : "🟢 当前 · 顺风 6 周 4 笔";
    const altLabel = isDefense ? "🟢 假设切回 · 顺风 6 周 4 笔" : "🟣 假设切入 · 防守 24 周 7 笔";

    const hasActivePlan = !invalidBudget && pool.overSpent <= 0.005 && remList.length > 0 && amt > 0 && planPx > 0;
    let simHtml = "";
    if (hasActivePlan) {
      const simAlt = simulateSchedulePreview({
        targetReg: altReg,
        doneN: pool.fillCount,
        remCash: pool.remCash,
        totalBudget: amt,
        planPx,
        isRmb,
        minLotCost,
        anchorBase,
        addDaysFn,
      });
      const curFirst = remList[0];
      const curLast = remList[remList.length - 1];
      const altFirst = simAlt.legs[0];
      const altLast = simAlt.legs[simAlt.legs.length - 1];

      if (altFirst && altLast) {
        const tdDelta = curLast.waitTd - altLast.waitTd;
        const deltaTxt =
          tdDelta > 0
            ? `提前约 <b>${tdDelta}</b> 个交易日完结`
            : tdDelta < 0
            ? `拉长约 <b>${Math.abs(tdDelta)}</b> 个交易日完结`
            : "总耗时不变";

        let ruleNote = "";
        if (isDefense) {
          if (pool.fillCount === 0) {
            ruleNote = `尚未成交首笔：若 ${escHtml(nextReviewDate)} 周五收盘切回顺风，下周起改为 <b>4 笔 × 25%</b>（每 10 交易日）；若切前已先买 1 笔（16%），切后余款会受「单笔 ≤ 总预算 25.5%」保护自动分 4 笔均摊，不会一次重仓。`;
          } else if (simAlt.capTriggered) {
            ruleNote = `当前已成交 ${pool.fillCount} 笔：切回顺风后触发「单笔 ≤ 总预算 25.5%」防梭哈护栏，剩余 ${fmtMoney(pool.remCash, isRmb, 0)} 自动拆为 <b>${simAlt.legs.length} 笔均摊</b>（每 10 交易日买 1 笔），绝不会把余钱一把打完。`;
          } else {
            ruleNote = `当前已成交 ${pool.fillCount} 笔：切回顺风后剩余 ${fmtMoney(pool.remCash, isRmb, 0)} 按 <b>${simAlt.legs.length} 笔均摊</b>、每 10 个交易日（约 2 周）加速买完。`;
          }
        } else {
          ruleNote = pool.fillCount > 0
            ? `当前已成交 ${pool.fillCount} 笔：若周五收盘切入防守，<b>已买筹码绝不卖出</b>，仅把剩余 ${fmtMoney(pool.remCash, isRmb, 0)} 自动拉长为 <b>${simAlt.legs.length} 笔</b>、每 20 交易日（约 1 个月）慢接，余钱继续吃息。`
            : `尚未成交首笔：若周五收盘切入防守，首笔由 25% 降至 <b>16%</b> 试水，后续 6 笔各 14%、每 20 交易日（约 1 个月）慢买，总跨度由 6 周拉长至 24 周。`;
        }
        if (simAlt.lotShrunk) {
          ruleNote += `（人民币通道受 100 股整手限制，已自动收拢为 ${simAlt.legs.length} 笔）`;
        }

        simHtml = `
          <div class="qqqm-sw-compare">
            <div class="qqqm-sw-box is-cur">
              <div class="qqqm-sw-box-title">${curLabel}</div>
              <div class="qqqm-sw-kv"><span>剩余笔数</span><b>${remList.length} 笔${pool.fillCount > 0 ? `（已买 ${pool.fillCount} 笔）` : ""}</b></div>
              <div class="qqqm-sw-kv"><span>下一笔参考</span><b>${escHtml(curFirst.execDate)} · ${fmtMoney(curFirst.usd, isRmb, curFirst.usd < 100 ? 2 : 0)} (${curFirst.pctOfTotal}%)</b></div>
              <div class="qqqm-sw-kv"><span>买入间隔</span><b>每 ${reg.step_days} 交易日（${isDefense ? "约1个月" : "约2周"}）</b></div>
              <div class="qqqm-sw-kv"><span>预计完结</span><b>${escHtml(curLast.execDate)}</b></div>
            </div>
            <div class="qqqm-sw-arrow" aria-hidden="true">→</div>
            <div class="qqqm-sw-box is-alt">
              <div class="qqqm-sw-box-title">${altLabel}</div>
              <div class="qqqm-sw-kv"><span>剩余笔数</span><b>${simAlt.legs.length} 笔${simAlt.capTriggered ? "（25.5%上限保护）" : ""}</b></div>
              <div class="qqqm-sw-kv"><span>下一笔参考</span><b>${escHtml(altFirst.execDate)} · ${fmtMoney(altFirst.usd, isRmb, altFirst.usd < 100 ? 2 : 0)} (${altFirst.pctOfTotal}%)</b></div>
              <div class="qqqm-sw-kv"><span>买入间隔</span><b>每 ${altReg.step_days} 交易日（${isDefense ? "约2周" : "约1个月"}）</b></div>
              <div class="qqqm-sw-kv"><span>预计完结</span><b>${escHtml(altLast.execDate)}</b></div>
            </div>
          </div>
          <div class="qqqm-sw-sim-note"><b>排期变化：</b>${deltaTxt}。${ruleNote}</div>
        `;
      }
    }

    if (!simHtml) {
      simHtml = `
        <div class="qqqm-sw-compare">
          <div class="qqqm-sw-box is-cur">
            <div class="qqqm-sw-box-title">${curLabel}</div>
            <div class="qqqm-sw-kv"><span>标准总笔数</span><b>${reg.tranches} 笔（${reg.weeks} 周）</b></div>
            <div class="qqqm-sw-kv"><span>首笔 / 后续</span><b>${reg.first_pct}% / 每笔 ${reg.rest_pct}%</b></div>
            <div class="qqqm-sw-kv"><span>买入间隔</span><b>每 ${reg.step_days} 交易日</b></div>
          </div>
          <div class="qqqm-sw-arrow" aria-hidden="true">→</div>
          <div class="qqqm-sw-box is-alt">
            <div class="qqqm-sw-box-title">${altLabel}</div>
            <div class="qqqm-sw-kv"><span>标准总笔数</span><b>${altReg.tranches} 笔（${altReg.weeks} 周）</b></div>
            <div class="qqqm-sw-kv"><span>首笔 / 后续</span><b>${altReg.first_pct}% / 每笔 ${altReg.rest_pct}%</b></div>
            <div class="qqqm-sw-kv"><span>买入间隔</span><b>每 ${altReg.step_days} 交易日</b></div>
          </div>
        </div>
        <div class="qqqm-sw-sim-note">当前账本暂无待买余额，以上展示新资金标准排期对照；已买筹码在任何切换下均<b>只管买、不管卖</b>。</div>
      `;
    }

    // 切换前后 3 条实操注意事项
    const volWarn = Number.isFinite(vol20) && vol20 >= 28
      ? `（当前 20 日波动率 ${fmtNum(vol20, 1)}%，周锁机制能有效过滤周中假反弹与反复横跳）`
      : "";
    const note3 = creditNearRed
      ? `<b>紧盯信用双灯缓冲：</b>当前 ${baaTight ? `BAA10Y 距 +0.25pp 红线仅剩 <b>${fmtNum(baaMargin, 2)}pp</b>` : ""}${baaTight && nfciTight ? "、" : ""}${nfciTight ? `NFCI 距 +0.12 红线仅剩 <b>${fmtNum(nfciMargin, 3)}</b>` : ""}——即便周五 QQQM 收盘站回 MA200−2% 切换线，一旦信用双灯转红仍会立刻锁回 24 周慢买。${isRmb ? "人民币通道切回顺风后单笔金额变大，下单前务必对照溢价榜避开高溢价 ETF（≤2.5%）。" : ""}`
      : isRmb
      ? `<b>管买不管卖 + 严控溢价：</b>节奏切换绝不触发已持筹码卖出；实测追买 +3.5% 高溢价回归一年净损约 4%，下单前务必选上方低费率低溢价（≤2.5%）标的。`
      : `<b>管买不管卖 + 闲钱吃息：</b>节奏切换只决定尚未投入的新现金快慢，绝不要求卖出已持仓位；未到期余款继续停泊在 SGOV/BIL 短债吃息即可。`;

    host.innerHTML = `
      <div class="qqqm-switch-strip" data-tone="${isDefense ? "defense" : "normal"}">
        <div class="qqqm-sw-head">
          <div class="qqqm-sw-title">
            <strong>⏱ 节奏切换监控与预演</strong>
            <span class="qqqm-sw-cadence">每周五美股收盘锁定 · 周中不闪切 · 与账户 A 同频</span>
          </div>
          <div class="qqqm-sw-pill ${pillTone}">${pillText}</div>
        </div>
        ${lockBarHtml}

        <div class="qqqm-sw-grid">
          <div class="qqqm-sw-col">
            <div class="qqqm-sw-col-title">① 4 道防守护栏最新距离（周五收盘任一触发即防守，全绿才顺风）</div>
            <ul class="qqqm-sw-list">
              <li>
                <div class="qqqm-sw-row-head"><span>200 日年线护栏（MA200−2%）</span>${g1Status}</div>
                <div class="qqqm-sw-row-sub">${g1Detail}</div>
              </li>
              <li>
                <div class="qqqm-sw-row-head"><span>信用 / 金融双灯变化（防 2008）</span>${g2Status}</div>
                <div class="qqqm-sw-row-sub">${g2Detail}</div>
              </li>
              <li>
                <div class="qqqm-sw-row-head"><span>绝对信用冻结（防深度危机）</span>${g3Status}</div>
                <div class="qqqm-sw-row-sub">${g3Detail}</div>
              </li>
              <li>
                <div class="qqqm-sw-row-head"><span>极端估值泡沫（防 2000 双杀）</span>${g4Status}</div>
                <div class="qqqm-sw-row-sub">${g4Detail}</div>
              </li>
            </ul>
          </div>

          <div class="qqqm-sw-col">
            <div class="qqqm-sw-col-title">② 假设周五收盘切换节奏，当前账本排期会变成什么结果</div>
            ${simHtml}
          </div>
        </div>

        <div class="qqqm-sw-notes">
          <div class="qqqm-sw-note-item"><b>1. 每周五收盘定一次，周中免盯盘：</b>与账户 A（V3.2 两融）完全同频，周一至周四涨跌仅作预览不闪切${volWarn}，27 年回测验证可减少 48% 切档噪音与 73.5% 短期鞭打。</div>
          <div class="qqqm-sw-note-item"><b>2. 只在「预定买入日」按表下单：</b>非排期日保持不动；轮到排期表下一笔到期日当天，按当周已锁定的档位金额执行即可，严禁周中临时接刀或追涨。</div>
          <div class="qqqm-sw-note-item"><b>3. </b>${note3}</div>
        </div>
      </div>
    `;
  }

  function updateView(inst, preserveFillFocus = false) {
    const { sys, store } = inst;
    const nowMs = Date.now();
    syncHomePulse(sys, nowMs);

    const book = getActiveBook(store);
    const isRmb = book.market === "cn_etf_rmb";
    const byId = (id) => document.getElementById(id);
    const qm = sys.qqqm || {};
    const fac = sys.factors || {};
    const dna = sys.structural_dna || {};
    const reg = sys.towers?.regime || classifyV3Regime("stale", false, false, false, true, null, null);

    const health = evaluateExecutionHealth(sys, book, nowMs);
    const cnItems = isRmb ? getCnEtfItems(sys) : [];
    const tradableCnItems = health.tradableCnItems || [];
    const priceBySymbol = {};
    for (const it of tradableCnItems) priceBySymbol[it.code] = Number(it.price);

    let autoSwitchNote = "";
    let pickedEtf = null;
    if (isRmb && tradableCnItems.length > 0) {
      const exact = tradableCnItems.find((x) => x.code === book.etfCode);
      if (exact) {
        pickedEtf = exact;
      } else {
        const rawExact = cnItems.find((x) => x.code === book.etfCode);
        pickedEtf = tradableCnItems.find((x) => x.is_cheapest) || tradableCnItems[0];
        if (rawExact && (rawExact.suspended || rawExact.status === "suspended")) {
          autoSwitchNote = `原选标的 ${rawExact.code} ${rawExact.name} 当前停牌不可交易，排期预览已自动切换至今日可交易最低溢价标的 ${pickedEtf.code} ${pickedEtf.name}。`;
        } else if (book.etfCode && pickedEtf) {
          autoSwitchNote = `原选标的 ${book.etfCode} 暂无有效可交易报价，排期预览已自动切换至 ${pickedEtf.code} ${pickedEtf.name}。`;
        }
      }
    }

    const effectiveEtfCode = isRmb && pickedEtf ? pickedEtf.code : book.etfCode;
    const isPaused = health.isPaused;
    const pauseReason = health.pauseReason;
    const isDefense = !isPaused && (reg.id === "defense_24w" || reg.code === "R");

    renderBooksBar(inst);
    renderCnEtfBoard(inst, { ...book, etfCode: effectiveEtfCode }, health, autoSwitchNote);

    const lblAmt = byId("qqqm-lbl-amount");
    const amtPre = byId("qqqm-amt-prefix");
    const lblRf = byId("qqqm-lbl-rf");
    const preUsd = byId("qqqm-presets-usd");
    const preRmb = byId("qqqm-presets-rmb");
    const thQty = byId("qqqm-th-qty");
    const thDate = byId("qqqm-th-date");
    const thInt = byId("qqqm-th-int");
    const cTitle = byId("qqqm-console-title");
    const cSubNote = byId("qqqm-chart-subnote");
    const cnSec = byId("qqqm-cn-note-section");
    const customPre = byId("qqqm-custom-prefix");

    if (lblAmt) lblAmt.textContent = isRmb ? "本轮拟投入总现金（人民币 RMB）" : "本轮拟投入总现金（美元 USD）";
    if (amtPre) amtPre.textContent = isRmb ? "¥" : "$";
    if (customPre) customPre.textContent = isRmb ? "¥" : "$";
    if (lblRf) lblRf.textContent = isRmb ? "待买期场内货基/逆回购年化（可填 0）" : "待买期短债年化利率（可填 0）";
    if (preUsd) preUsd.hidden = isRmb;
    if (preRmb) preRmb.hidden = !isRmb;
    if (thQty) thQty.textContent = isRmb ? "按现价预估股数（100股整手）" : "按当前价预估股数";
    if (thDate) thDate.textContent = isRmb ? "精确沪深 A 股交易日（2025–2030跳过长假）" : "精确美股交易日（2025–2030跳过休市）";
    if (thInt) thInt.textContent = isRmb ? "待买期货基息" : "待买期短债息";
    if (cTitle) {
      cTitle.textContent = isRmb
        ? `💰 人民币场内纳指建仓排期 · ${book.name}（美股原生双灯+年线纯时间纪律 · A股日历）`
        : `💰 美元 QQQM 建仓排期 · ${book.name}（双灯+年线纯时间纪律 · 美股日历）`;
    }
    if (cSubNote) {
      cSubNote.textContent = isRmb
        ? "信号源：美股原生 QQQM / NDX（13年实证：人民币场内必须看美股原生年线，避免 2022 汇率失真延迟防守）"
        : "均线（MA20/60/200）× 实盘同源 24 周防守区（信用红灯 / 极端泡沫 / 跌破 MA200−2%）× 当前美元账本持仓均价线";
    }
    if (cnSec) cnSec.hidden = !isRmb;

    // 真实市价（暂停态下严禁提供可执行市价！）
    const hasFreshExt = !health.usPaused && Boolean(sys.live_preview?.is_extended);
    const realSpotPx = isPaused
      ? 0
      : isRmb
      ? (pickedEtf && Number.isFinite(Number(pickedEtf.price)) ? Number(pickedEtf.price) : 0)
      : (hasFreshExt ? Number(sys.live_preview.price) || 0 : Number(qm.close) || 0);

    // 估值参考价（即使暂停，若已有未过期单标的价格仍可用于下方已持仓市值参考，不借用他基）
    const valuationSpotPx = !health.usPaused && !isRmb && Number(qm.close) > 0 ? (hasFreshExt ? Number(sys.live_preview.price) : Number(qm.close)) : realSpotPx;

    const qmode = book.quoteSource || "auto";
    for (const [id, mode] of [["qqqm-qmode-auto", "auto"], ["qqqm-qmode-close", "close"], ["qqqm-qmode-custom", "custom"]]) {
      byId(id)?.setAttribute("aria-pressed", String(mode === qmode));
    }
    const customRow = byId("qqqm-custom-row");
    if (customRow) customRow.hidden = qmode !== "custom";

    let planPx = realSpotPx;
    let priceLabel = isRmb
      ? (pickedEtf ? `${pickedEtf.code} ${pickedEtf.name} 最新场内价` : "无可用场内报价")
      : `确认收盘 (${sys.as_of || "—"})`;
    if (!isRmb && qmode === "auto" && sys.live_preview && hasFreshExt) {
      planPx = Number(sys.live_preview.price) || realSpotPx;
      const ageH = sys.live_preview.age_hours;
      priceLabel = hasFreshExt
        ? `盘中/盘后实时 (${fmtTime(sys.live_preview.at)})`
        : `上次盘后参考 (${fmtTime(sys.live_preview.at)} · 已过 ${fmtNum(ageH, 1)}h)`;
    } else if (qmode === "custom") {
      planPx = Number(book.customPrice) > 0 ? Number(book.customPrice) : realSpotPx;
      priceLabel = `假设试算价 (${fmtPx(planPx, isRmb)} · 仅作股数预览)`;
    } else if (!isRmb && !isPaused) {
      planPx = Number(qm.close) || realSpotPx;
    }
    inst.lastRealSpotPx = valuationSpotPx;
    inst.lastPlanPx = planPx;
    inst.lastPriceBySymbol = priceBySymbol;

    const invalidBudget = inst.invalidAmountRaw !== null;
    const amt = invalidBudget ? 0 : resolveBookAmount(book);
    const presetPairs = isRmb
      ? [["qqqm-preset-cn-2w", 20000], ["qqqm-preset-cn-5w", 50000], ["qqqm-preset-cn-10w", 100000], ["qqqm-preset-cn-20w", 200000], ["qqqm-preset-cn-30w", 300000], ["qqqm-preset-cn-50w", 500000]]
      : [["qqqm-preset-5k", 5000], ["qqqm-preset-10k", 10000], ["qqqm-preset-20k", 20000], ["qqqm-preset-30k", 30000], ["qqqm-preset-50k", 50000], ["qqqm-preset-100k", 100000]];
    for (const [id, v] of presetPairs) byId(id)?.classList.toggle("is-active", !invalidBudget && v === amt);

    const heroTone = isPaused ? "danger" : reg.tone;
    const hero = byId("qqqm-hero-box");
    if (hero) hero.dataset.tone = heroTone;
    const badge = byId("qqqm-quad-badge");
    if (badge) {
      badge.dataset.tone = heroTone;
      badge.textContent = isPaused
        ? `V3.3 ${isRmb ? "人民币场内" : "美元现货"} · 数据暂停`
        : `V3.3 ${isRmb ? "人民币场内" : "美元现货"} · ${reg.quadrant}`;
    }
    const headlineEl = byId("qqqm-headline");
    if (headlineEl) {
      headlineEl.textContent = isPaused
        ? `⏸ ${pauseReason} · 已暂停自动建仓建议`
        : invalidBudget || amt <= 0
        ? `请为「${book.name}」输入大于 0 的有效总预算`
        : isDefense
        ? `${fmtMoney(amt, isRmb)} 参与方案（${book.name}）：24 周分 7 笔按月慢接（首笔 ${reg.first_pct}% = ${fmtMoney(Math.round((amt * reg.first_pct) / 100), isRmb)} · 纯时间纪律）`
        : `${fmtMoney(amt, isRmb)} 参与方案（${book.name}）：6 周分 4 笔双周买完（首笔 ${reg.first_pct}% = ${fmtMoney(Math.round((amt * reg.first_pct) / 100), isRmb)} · 纯时间纪律）`;
    }
    const sumEl = byId("qqqm-summary");
    if (sumEl) {
      sumEl.textContent = isPaused
        ? `安全暂停原因：${pauseReason}。遵循 Fail-Closed 原则，恢复有效行情前不输出自动建仓指令。`
        : reg.summary;
    }

    const pauseHost = byId("qqqm-pause-host");
    if (pauseHost) {
      pauseHost.innerHTML = isPaused
        ? `<div class="qqqm-pause-box" id="qqqm-pause-banner"><strong>🛑 安全暂停（Fail-Closed）：</strong>${escHtml(pauseReason)}。系统严禁在缺数、代理价、过期或停牌时假装正常自动出单，请先点击顶部「立即刷新」确认数据恢复后再执行。</div>`
        : "";
    }

    const quoteBox = byId("qqqm-quote-box");
    if (quoteBox) {
      if (isRmb) {
        quoteBox.innerHTML = pickedEtf && !isPaused
          ? `
            <span class="qqqm-quote-main">${escHtml(pickedEtf.code)} ${fmtPx(planPx, true)}</span>
            <div>${escHtml(pickedEtf.name)} · 同日估算溢价 <strong>${fmtPct(pickedEtf.est_prem_pct, true, 2)}</strong>（60日中位 ${fmtPct(pickedEtf.med60_prem_pct, true, 1)}）</div>
            <div>美股原生 QQQM $${fmtNum(qm.close)} · 年线 $${fmtNum(qm.ma200)}（<strong>${fmtPct(qm.dev200_pct, true, 1)}</strong>）</div>
          `
          : `<span class="qqqm-quote-main">人民币场内 —</span><div>等待刷新有效场内 ETF 报价</div>`;
      } else {
        quoteBox.innerHTML = !health.usPaused && Number.isFinite(Number(qm.close))
          ? `
            <span class="qqqm-quote-main">QQQM $${fmtNum(planPx)}</span>
            <div>基准口径：<strong>${escHtml(priceLabel)}</strong> · 等效 QQQ ~$${fmtNum(planPx / (qm.ratio || 0.4118))}</div>
            <div>2Y高点 $${fmtNum(qm.peak_2y)}（回撤 <strong>${fmtPct(qm.dd2y_pct, true, 1)}</strong>）· 年线 $${fmtNum(qm.ma200)}（<strong>${fmtPct(qm.dev200_pct, true, 1)}</strong>）</div>
          `
          : `<span class="qqqm-quote-main">QQQM ${qm.is_proxy && Number.isFinite(qm.close) ? `~$${fmtNum(qm.close)} (代理参考)` : "—"}</span><div>${escHtml(pauseReason || "等待刷新有效原生 QQQM 快照")}</div>`;
      }
    }

    const towersGrid = byId("qqqm-towers-grid");
    if (towersGrid) {
      const rb = sys.benchmarks?.risk_quintiles || [];
      const curRk = Number(sys.towers?.risk_score);
      const hitBand = rb.find((x) => Number.isFinite(curRk) && curRk >= x.lo && curRk < x.hi) || null;
      const macroTxt = fac.macro_stale ? "⏸ 过期/缺失（暂停）" : fac.macro_red ? "🔴 亮红（触发24周慢接）" : "🟢 绿灯（信用正常）";
      const belowMa200 = Boolean(fac.below_ma200 || (Number.isFinite(qm.dev200_pct) && qm.dev200_pct <= -2.0));
      const ma200Txt = !Number.isFinite(qm.dev200_pct)
        ? "—"
        : belowMa200
        ? `🟣 跌破年线 ${fmtPct(qm.dev200_pct, true, 1)}（已触发防守）`
        : qm.dev200_pct < 0
        ? `🟢 处于 MA200−2% 上方 ${fmtPct(qm.dev200_pct, true, 1)}`
        : `🟢 站在年线上方 ${fmtPct(qm.dev200_pct, true, 1)}`;
      const vixTxt = Number.isFinite(fac.vix_ratio)
        ? `${fac.vix_inverted ? "🟠 倒挂中" : "🟢 正常"} (${fmtNum(fac.vix_ratio, 4)})`
        : "—";
      const gfcRef = dna.benchmarks_ref?.gfc_2008;
      towersGrid.innerHTML = `
        <div class="qqqm-tower-card">
          <div class="qqqm-tower-head"><span>① 信用与金融双灯</span><span>防 2008 信用危机</span></div>
          <div class="qqqm-tower-val" style="font-size:15px;margin:8px 0 6px;">${macroTxt}</div>
          <div class="qqqm-tower-sub">BAA10Y <strong>${fmtPct(fac.baa10y_pct, false, 2)}</strong>（20日 ${Number.isFinite(fac.baa_chg20_pp) ? `${fac.baa_chg20_pp >= 0 ? "+" : ""}${fmtNum(fac.baa_chg20_pp, 2)}pp` : "—"}，红线 +0.25pp）<br>NFCI <strong>${Number.isFinite(fac.nfci) ? fmtNum(fac.nfci, 3) : "—"}</strong>（8周 ${Number.isFinite(fac.nfci_chg) ? `${fac.nfci_chg >= 0 ? "+" : ""}${fmtNum(fac.nfci_chg, 3)}` : "—"}，红线 +0.12）</div>
        </div>
        <div class="qqqm-tower-card">
          <div class="qqqm-tower-head"><span>② 宏观与估值底盘</span><span>防 2000 科网泡沫</span></div>
          <div class="qqqm-tower-val" style="font-size:15px;margin:8px 0 6px;">${escHtml(dna.code || "UNKNOWN")} · ${escHtml(dna.name || "待确认")}</div>
          <div class="qqqm-tower-sub">前瞻PE <strong>${fmtNum(fac.fwd_pe, 1)}x</strong>（对标普 ${fmtNum(fac.pe_prem_vs_spx, 2)}x，泡沫线 1.65x）<br>对照 ${escHtml(gfcRef?.date || "2008高峰")}：NFCI ${escHtml(gfcRef?.nfci ?? "+3.09")} / BAA ${escHtml(gfcRef?.baa ?? "6.13")}%</div>
        </div>
        <div class="qqqm-tower-card">
          <div class="qqqm-tower-head"><span>③ 美股200日年线与波动</span><span>防 2022 慢熊</span></div>
          <div class="qqqm-tower-val" style="font-size:15px;margin:8px 0 6px;">${ma200Txt}</div>
          <div class="qqqm-tower-sub">触发线 MA200−2% · VIX/VIX3M <strong>${vixTxt}</strong><br>当前波动档半年跌≥12%实测 <strong>${hitBand ? fmtPct(hitBand.prob_dd12_6m, false, 1) : "—"}</strong>（≥20%：<strong>${hitBand ? fmtPct(hitBand.prob_dd20_6m, false, 1) : "—"}</strong>）</div>
        </div>
        <div class="qqqm-tower-card">
          <div class="qqqm-tower-head"><span>④ V3.3 纯时间双态纪律</span><span>周五收盘锁定</span></div>
          <div class="qqqm-tower-val" style="font-size:15px;margin:8px 0 6px;">${isPaused ? "暂停下单" : `${reg.weeks} 周 · ${reg.tranches} 笔`}</div>
          <div class="qqqm-tower-sub">绿灯顺风：6周4笔双周买（每10交易日）<br>防守慢接：24周7笔按月买（每周五锁 · 管买不管卖）</div>
        </div>
      `;
    }

    const pool = renderFillsAndLedger(inst, book, valuationSpotPx, amt, priceBySymbol, preserveFillFocus);
    renderManualFillForm(inst, { ...book, etfCode: effectiveEtfCode }, health, realSpotPx, pool.remCash);

    const inpStart = byId("qqqm-inp-start");
    const marketToday = isRmb ? health.bjToday : health.nyToday;
    const marketRefCloseDay = isRmb ? (sys.cn_etfs?.quote_day || marketToday) : (sys.as_of || marketToday);
    const effectiveStart =
      (isValidIsoDate(pool.firstFillDate) && pool.firstFillDate) ||
      (isValidIsoDate(book.planStartDate) && book.planStartDate) ||
      (isValidIsoDate(marketRefCloseDay) && marketRefCloseDay) ||
      marketToday;
    const isAnchored = Boolean(pool.firstFillDate || isValidIsoDate(book.planStartDate));
    if (inpStart && document.activeElement !== inpStart) inpStart.value = effectiveStart;

    const defRf = isRmb ? (sys.cn_etfs?.default_rf_pct ?? 1.5) : (fac.rf_rate_pct ?? 3.88);
    const rfInputRaw = byId("qqqm-inp-rf")?.value;
    const rfParsed = rfInputRaw !== undefined && rfInputRaw !== "" ? Number(rfInputRaw) : Number(book.rfRate);
    const rfDec = (Number.isFinite(rfParsed) && rfParsed >= 0 ? rfParsed : defRf) / 100;

    const tbody = byId("qqqm-tranche-tbody");
    const vBanner = byId("qqqm-verdict-banner");
    const minLotCost = isRmb ? Math.ceil(planPx * 1000 - 1e-8) / 10 : planPx;
    const addDaysFn = isRmb ? addCnTradingDays : addUsTradingDays;
    const anchorBase = pool.fillCount > 0 ? (pool.lastFillDate || effectiveStart) : effectiveStart;
    let remList = [];
    let totalInterest = 0;

    if (isPaused) {
      if (vBanner) vBanner.innerHTML = `<div><strong>⏸ ${escHtml(pauseReason)}，已暂停生成自动建仓计划</strong><p>请先点击顶部刷新恢复有效行情与双灯读数；下方已记录的 ${pool.fillCount} 笔历史成交安全保留不受影响。</p></div>`;
      if (tbody) tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--danger);padding:16px;">数据暂停态（Fail-Closed）：不输出自动分批指令。</td></tr>`;
    } else if (invalidBudget) {
      if (vBanner) vBanner.innerHTML = `<div style="color:var(--danger);"><strong>⚠️ 预算输入无效（不能为空或负数）</strong><p style="color:var(--ink-2);">请在上方输入大于 0 的拟投入总现金以生成分批计划；系统不会静默回退到旧金额。</p></div>`;
      if (tbody) tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--danger);padding:14px;">预算输入无效，已停止排期。</td></tr>`;
    } else if (pool.overSpent > 0.005) {
      if (vBanner) vBanner.innerHTML = `<div style="color:var(--danger);"><strong>⚠️ 当前账本已超支 ${fmtOverSpent(pool.overSpent, isRmb)}（已成交实付 ${fmtMoney(pool.spentUsd, isRmb, 2)} &gt; 设定预算 ${fmtMoney(amt, isRmb, 0)}）</strong><p style="color:var(--ink-2);">请调高上方总预算，或核对下方成交明细；系统不会在超支状态下显示“部署完成”或继续派发新批次。</p></div>`;
      if (tbody) tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--danger);padding:14px;">当前账本已超支 ${fmtOverSpent(pool.overSpent, isRmb)}，已停止排期。</td></tr>`;
    } else if (amt <= 0 || (planPx > 0 && (isRmb ? lotCount(amt, planPx) === 0 : amt < minLotCost))) {
      const msg = amt <= 0
        ? `请输入大于 0 的有效投入预算（当前为 ${fmtMoney(0, isRmb)}）`
        : `本轮预算 ${fmtMoney(amt, isRmb)} 不足买入 1 ${isRmb ? "手（100股）" : "股"}（需约 ${fmtMoney(Math.ceil(minLotCost), isRmb)}）`;
      if (vBanner) vBanner.innerHTML = `<div><strong>⚠️ ${msg}</strong><p>请调整上方投入总预算以生成分批计划。</p></div>`;
      if (tbody) tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--muted);padding:14px;">预算不足最低买入单位，请调整上方投入金额。</td></tr>`;
    } else if (pool.remCash < 0.05 || (planPx > 0 && !isRmb && pool.remCash / planPx < 0.01)) {
      if (vBanner) vBanner.innerHTML = `<div><strong>✅ 本轮 ${fmtMoney(amt, isRmb)} 预算已全部部署完成（已投入 ${fmtMoney(pool.spentUsd, isRmb, pool.spentUsd < 1000 ? 2 : 0)}，持仓 ${isRmb ? Math.round(pool.totalShares) : +pool.totalShares.toFixed(2)} 股）</strong><p>所有成交已归集到下方独立账本，长持为主，无需继续分批。</p></div>`;
      if (tbody) tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--ok);padding:14px;">本轮预算已全部买入完成。</td></tr>`;
    } else if (isRmb && minLotCost > 0 && lotCount(pool.remCash, planPx) === 0) {
      if (vBanner) vBanner.innerHTML = `<div><strong>✅ 剩余尾款 ${fmtMoney(pool.remCash, true, 0)} 不足买入 1 手（约 ${fmtMoney(Math.ceil(minLotCost), true)}）</strong><p>本轮预算已基本部署完毕，剩余零头留作场内货基或备用金，严禁为凑整手超支买入。</p></div>`;
      if (tbody) tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--ok);padding:14px;">剩余尾款不足 1 手（100 股），无需继续买入。</td></tr>`;
    } else {
      const doneN = pool.fillCount;
      const baseRem = calcRemainingTranches(doneN, pool.remCash, amt, reg.tranches);

      if (isRmb) {
        const totalLots = lotCount(pool.remCash, planPx);
        const remCount = Math.max(1, Math.min(baseRem, totalLots));
        let lotsLeft = totalLots;
        for (let k = 0; k < remCount; k++) {
          const legsAfter = remCount - 1 - k;
          let lots;
          if (k === remCount - 1) {
            lots = lotsLeft;
          } else {
            const w = doneN === 0
              ? (k === 0 ? reg.first_pct / 100 : (1 - reg.first_pct / 100) / Math.max(1, remCount - 1))
              : 1 / remCount;
            const targetLots = Math.round(totalLots * w);
            lots = Math.max(1, Math.min(lotsLeft - legsAfter, targetLots));
          }
          lotsLeft -= lots;
          if (lots <= 0) continue;
          const wholeSh = lots * 100;
          const usd = +(wholeSh * planPx).toFixed(2);
          const waitTd = doneN === 0 ? k * reg.step_days : (k + 1) * reg.step_days;
          const execDate = addDaysFn(anchorBase, waitTd);
          const waitCalDays = Math.round((waitTd / 5) * 7);
          const interest = usd * rfDec * (waitCalDays / 365);
          totalInterest += interest;
          remList.push({
            idx: doneN + k + 1,
            usd,
            pctOfTotal: amt > 0 ? ((usd / amt) * 100).toFixed(0) : "0",
            exactSh: wholeSh,
            wholeSh,
            execDate,
            outOfCalendar: isCalendarOutOfRange(execDate),
            isFutureDate: execDate > marketToday,
            isFutureAnchorFirst: waitTd === 0 && execDate > marketToday,
            waitTd,
            interest,
          });
        }
      } else {
        const remCount = baseRem;
        let allocatedSoFar = 0;
        for (let k = 0; k < remCount; k++) {
          let usd;
          if (doneN === 0) {
            const w = k === 0 ? reg.first_pct / 100 : (1 - reg.first_pct / 100) / Math.max(1, remCount - 1);
            usd = k === remCount - 1
              ? Math.max(0, +(pool.remCash - allocatedSoFar).toFixed(2))
              : Math.floor(pool.remCash * w * 100) / 100;
          } else {
            usd = k === remCount - 1
              ? Math.max(0, +(pool.remCash - allocatedSoFar).toFixed(2))
              : Math.floor((pool.remCash / remCount) * 100) / 100;
          }
          allocatedSoFar = +(allocatedSoFar + usd).toFixed(2);
          const exactSh = planPx > 0 ? usd / planPx : 0;
          // 剔除 $0 / 0 股的无意义零头行，防止点出 0.01 股超支
          if (usd < 0.05 || exactSh < 0.01) continue;
          const waitTd = doneN === 0 ? k * reg.step_days : (k + 1) * reg.step_days;
          const execDate = addDaysFn(anchorBase, waitTd);
          const waitCalDays = Math.round((waitTd / 5) * 7);
          const interest = usd * rfDec * (waitCalDays / 365);
          totalInterest += interest;
          const wholeSh = Math.floor(exactSh);
          remList.push({
            idx: doneN + k + 1,
            usd,
            pctOfTotal: amt > 0 ? ((usd / amt) * 100).toFixed(0) : "0",
            exactSh,
            wholeSh,
            execDate,
            outOfCalendar: isCalendarOutOfRange(execDate),
            isFutureDate: execDate > marketToday,
            isFutureAnchorFirst: waitTd === 0 && execDate > marketToday,
            waitTd,
            interest,
          });
        }
      }

      if (vBanner && remList.length > 0) {
        const nextLeg = remList[0];
        const qtyStr = isRmb
          ? `${nextLeg.wholeSh} 股 / ${Math.round(nextLeg.wholeSh / 100)} 手 (${escHtml(effectiveEtfCode)})`
          : (nextLeg.wholeSh >= 1 ? `约 ${nextLeg.wholeSh} 股` : `约 ${nextLeg.exactSh.toFixed(2)} 股`);
        const cashPark = isRmb ? "银华日利 511880 / 逆回购吃息" : "SGOV/BIL 短债吃息";
        const modeExtra = isDefense
          ? "防守期纯时间按月慢买（不猜底不提前接刀；每周五美股收盘锁定复核一次，待周五收盘重回 MA200−2% 上方且双灯全绿后下周切回 6 周双周买）"
          : "绿灯顺风纯时间双周买（每 10 个交易日按表执行，每周五美股收盘复核一次，若周五收盘破 MA200−2% 或转红灯下周起自动拉长慢买）";
        const intLabel = isRmb ? "货基息" : "短债息";
        const lotShrinkNote = isRmb && remList.length < baseRem
          ? ` · 因 100 股整手限制自动收拢为 ${remList.length} 笔（绝不超支）`
          : "";
        const nextTimingTitle = nextLeg.isFutureAnchorFirst
          ? `预演首笔（未来锚点 ${escHtml(nextLeg.execDate)} 起算）`
          : nextLeg.waitTd === 0
          ? "今日/本周"
          : escHtml(nextLeg.execDate);
        vBanner.innerHTML = `
          <div>
            <strong>🎯 下一笔执行：${nextTimingTitle} ${qmode === "custom" ? "试算预览" : "买入"} ${fmtMoney(nextLeg.usd, isRmb)}（按 ${fmtPx(planPx, isRmb)} ${qtyStr}），余下 ${fmtMoney(Math.max(0, pool.remCash - nextLeg.usd), isRmb)} 放 ${cashPark}</strong>
            <p>${isAnchored ? `已锁定启动锚点 ${escHtml(effectiveStart)}，日期不再每天漂移` : `当前为预演排期（从 ${escHtml(effectiveStart)} 起算，记录首笔成交或手动选定日期后自动锁定锚点）`} · ${modeExtra}${lotShrinkNote} · 剩余待买期预计${intLabel} <strong>${fmtMoney(totalInterest, isRmb, 0)}</strong>（按 ${fmtPct(rfDec * 100, false, 2)} 年化）。</p>
          </div>
        `;
      }

      if (tbody) {
        tbody.innerHTML = remList
          .map((tr) => {
            const ruleCell =
              tr.waitTd === 0
                ? isDefense
                  ? `防守首笔试水 16% · ${isRmb ? "选低费率最低溢价ETF" : "尾盘限价（严禁重仓）"}`
                  : `顺风首笔 25% · ${isRmb ? "选低费率最低溢价ETF" : "尾盘限价建仓"}`
                : isDefense
                ? `纯时间按月慢接（每20交易日${isRmb ? " · 买前横比最低溢价" : " · 不猜底"}）`
                : `纯时间双周买（每10交易日${isRmb ? " · 买前横比最低溢价" : " · 尾盘限价"}）`;
            const qtyCell = isRmb
              ? `${tr.wholeSh} 股 <small style="color:var(--muted);">(${Math.round(tr.wholeSh / 100)}手)</small>`
              : `${tr.wholeSh} 股 <small style="color:var(--muted);">(${tr.exactSh.toFixed(2)})</small>`;

            const dateBadge = tr.isFutureAnchorFirst
              ? ' <small style="color:var(--warn);">(未来锚点·预演)</small>'
              : tr.waitTd === 0
              ? ' <small style="color:var(--ok);">(首笔即时)</small>'
              : ` <small style="color:var(--muted);">(+${tr.waitTd}交易日)</small>`;
            const calWarnHtml = tr.outOfCalendar ? ' <small style="color:var(--warn);">(超2030表·未扣节假日)</small>' : "";

            // 严格区分预演与可执行打卡：custom 试算、超 2030 日历、未来日期一律禁止一键市价打卡！
            let actionCell = "";
            if (qmode === "custom") {
              actionCell = `<button type="button" class="qqqm-check-btn" id="qqqm-mark-${tr.idx}" disabled title="假设试算价仅供预览股数，请切回最新参考价/确认收盘价或手动补记">试算仅预览</button>`;
            } else if (tr.outOfCalendar) {
              actionCell = `<button type="button" class="qqqm-check-btn" id="qqqm-mark-${tr.idx}" disabled title="超出 2025–2030 法定节假日日历表，仅供远期预览">超日历·仅预览</button>`;
            } else if (tr.isFutureDate) {
              actionCell = `<button type="button" class="qqqm-check-btn" id="qqqm-mark-${tr.idx}" disabled title="未来计划排期仅供预览；若已提前在券商成交，请用下方手动补记录入真实数据">未到期·仅预览</button>`;
            } else {
              // 按真实确认市价向下截断计算股数，确保 logSh * realSpotPx <= min(tr.usd, pool.remCash) 绝不超支！
              const capBudget = Math.min(tr.usd, pool.remCash);
              const execPx = isRmb ? +realSpotPx.toFixed(3) : +realSpotPx.toFixed(2);
              const logSh = isRmb
                ? lotCount(capBudget, execPx) * 100
                : Math.floor((capBudget / Math.max(0.01, execPx)) * 100) / 100;
              if (logSh <= 0) {
                actionCell = `<button type="button" class="qqqm-check-btn" id="qqqm-mark-${tr.idx}" disabled>余额不足最小单位</button>`;
              } else {
                const opKey = `${book.id}_leg_${tr.idx}_${effectiveStart}`;
                const actualRecordDate = isValidIsoDate(marketRefCloseDay) && marketRefCloseDay <= marketToday ? marketRefCloseDay : marketToday;
                actionCell = `<button type="button" class="qqqm-check-btn" id="qqqm-mark-${tr.idx}" data-log-op="${escHtml(opKey)}" data-log-date="${escHtml(actualRecordDate)}" data-log-usd="${tr.usd}" data-log-px="${isRmb ? execPx.toFixed(3) : execPx.toFixed(2)}" data-log-sh="${logSh}" data-log-sym="${escHtml(isRmb ? effectiveEtfCode : "QQQM")}">按市价记一笔</button>`;
              }
            }

            return `
            <tr>
              <td><strong>第 ${tr.idx} 笔</strong></td>
              <td class="qqqm-mono">${fmtMoney(tr.usd, isRmb, tr.usd < 100 ? 2 : 0)} <small style="color:var(--muted);">(${tr.pctOfTotal}%)</small></td>
              <td class="qqqm-mono">${qtyCell}</td>
              <td class="qqqm-mono"><strong>${escHtml(tr.execDate)}</strong>${dateBadge}${calWarnHtml}</td>
              <td>${ruleCell}</td>
              <td class="qqqm-mono">${tr.waitTd === 0 ? "即买" : "+" + fmtMoney(tr.interest, isRmb, 0)}</td>
              <td>${actionCell}</td>
            </tr>
          `;
          })
          .join("");
      }
    }

    renderRegimeSwitchStrip({
      isPaused,
      isDefense,
      sys,
      reg,
      pool,
      remList,
      amt,
      planPx,
      isRmb,
      minLotCost,
      anchorBase,
      addDaysFn,
      invalidBudget,
    });

    inst.lastWechatShareText = buildWechatShareText(book, sys, reg, pool, remList, planPx, rfDec, totalInterest, isPaused, pauseReason, invalidBudget);

    // 若微信分享或导出抽屉正处于打开状态，实时刷新其文本框，杜绝冻结旧状态！
    if (inst.drawerMode === "share_wx") {
      const wxTa = document.getElementById("qqqm-wx-textarea");
      if (wxTa) wxTa.value = inst.lastWechatShareText;
    } else if (inst.drawerMode === "export") {
      const expTa = document.getElementById("qqqm-exp-textarea");
      if (expTa) expTa.value = exportBookJson(book);
    }

    updateChartControlsAndRender(inst, pool.avgCost);
    renderDynamicBenchmarks(inst);
    renderThermometerMap(inst);

    const fxChip = byId("qqqm-cn-fx-chip");
    if (fxChip && sys.cn_etfs?.usdcny) {
      fxChip.textContent = `USD/CNY ${fmtNum(sys.cn_etfs.usdcny, 4)} (${sys.cn_etfs.usdcny_date || ""})`;
    }
  }

  function updateChartControlsAndRender(inst, userAvgCost) {
    const byId = (id) => document.getElementById(id);
    const ui = inst.store.ui;
    const rk = ui.chartRange || "1y";
    const sm = ui.chartSub === "vol" || ui.chartSub === "dev200" ? ui.chartSub : "dd2y";
    for (const k of ["6m", "1y", "3y", "5y", "10y", "15y", "27y"]) {
      byId("qqqm-range-" + k)?.setAttribute("aria-pressed", String(k === rk));
    }
    for (const m of ["dd2y", "vol", "dev200"]) {
      byId("qqqm-sub-" + m)?.setAttribute("aria-pressed", String(m === sm));
    }
    renderPriceChart(inst, userAvgCost);
  }

  // 字段级原子更新当前账本标量（避免改 amount 时覆盖另一标签页刚改的 etfCode / name，也绝不触碰其他账本！）
  function patchActiveBookField(inst, fieldPatch, preserveFillFocus = false) {
    const targetId = inst.store.activeBookId;
    settleResult(
      inst.repo.mutate(targetId, async (cur, idb) => {
        const b = cur.books[targetId];
        if (!b) return;
        Object.assign(b, fieldPatch, { updatedAt: Date.now() });
        if (idb) {
          const latest = (await idb.reqToPromise(idb.bStore.get(targetId))) || stripBookScalars(b);
          Object.assign(latest, fieldPatch, { updatedAt: Date.now() });
          idb.bStore.put(latest);
        }
      }),
      (res) => {
        if (!res?.ok) {
          setStorageBanner(inst, res?.error || "保存账本设置失败");
          return;
        }
        setStorageBanner(inst, null);
        inst.store = res.store;
        updateView(inst, preserveFillFocus);
      }
    );
  }

  let _latestInstance = null;

  function renderQqqmSystem(container, rawData, fullSnapshot) {
    if (!container) return;
    let sys = resolveSystemPayload(rawData, fullSnapshot);
    if (!isSnapshotFresh(fullSnapshot) || !matchesCore(sys, fullSnapshot)) {
      sys = {...sys, stale:true, data_health:{...sys.data_health,ok:false,reason:"主行情失效，暂停建仓"}};
    }
    syncHomePulse(sys);

    const byId = (id) => document.getElementById(id);
    let inst = instances.get(container);
    if (!inst) {
      mountSkeleton(container);
      const savedTabBook = readTabActiveBook();
      const bootSeed = readLegacyInitialStore();
      if (savedTabBook && bootSeed.books[savedTabBook]) bootSeed.activeBookId = savedTabBook;

      inst = {
        store: bootSeed,
        repo: null,
        readyPromise: null,
        sys,
        drawerMode: null,
        manualDraft: null,
        invalidAmountRaw: null,
        storageError: null,
        lastRealSpotPx: Number(sys.qqqm?.close) || 0,
        lastPlanPx: Number(sys.qqqm?.close) || 0,
        lastPriceBySymbol: {},
        lastWechatShareText: "",
      };
      _latestInstance = inst;

      inst.repo = createLedgerRepo(() => {
        // 收到其他标签页 BroadcastChannel 变更：从 IndexedDB 重读最新数据，保留本页 activeBookId、未提交草稿和正在聚焦编辑的输入框！
        const myActive = inst.store.activeBookId;
        settleResult(inst.repo.reload(myActive), (res) => {
          if (res?.ok && res.store) {
            inst.store = res.store;
            const editingFill = Boolean(document.activeElement?.dataset?.fillId);
            syncBookInputs(inst);
            updateView(inst, editingFill);
          }
        });
      });

      instances.set(container, inst);

      const inpAmt = byId("qqqm-inp-amount");
      const inpRf = byId("qqqm-inp-rf");
      const inpStart = byId("qqqm-inp-start");
      const inpCustom = byId("qqqm-inp-custom-px");
      const chkQuads = byId("qqqm-chk-quads");
      const chkMAs = byId("qqqm-chk-mas");
      const chkMarkers = byId("qqqm-chk-markers");

      syncBookInputs(inst);
      if (chkQuads) chkQuads.checked = inst.store.ui.showZones !== false;
      if (chkMAs) chkMAs.checked = inst.store.ui.showMAs !== false;
      if (chkMarkers) chkMarkers.checked = inst.store.ui.showMarkers !== false;

      // 启动 IndexedDB 初始化/迁移事务
      const initRes = inst.repo.init(savedTabBook);
      inst.readyPromise = Promise.resolve(initRes).then((res) => {
        if (res?.ok && res.store) {
          inst.store = res.store;
          setStorageBanner(inst, null);
          if (chkQuads) chkQuads.checked = inst.store.ui.showZones !== false;
          if (chkMAs) chkMAs.checked = inst.store.ui.showMAs !== false;
          if (chkMarkers) chkMarkers.checked = inst.store.ui.showMarkers !== false;
          syncBookInputs(inst);
          updateView(inst, false);
        } else if (res?.error) {
          setStorageBanner(inst, res.error);
        }
        return res;
      });

      // 多账本切换（仅切换本页上下文，不写他页 activeBookId！）
      byId("qqqm-books-tabs")?.addEventListener("click", (ev) => {
        const btn = ev.target?.dataset?.bookId ? ev.target : ev.target?.closest?.("[data-book-id]");
        if (!btn) return;
        const bid = btn.dataset.bookId;
        if (!inst.store.books[bid] || bid === inst.store.activeBookId) return;
        inst.store.activeBookId = bid;
        inst.invalidAmountRaw = null;
        inst.manualDraft = null;
        rememberTabActiveBook(bid);
        inst.drawerMode = null;
        const dr = byId("qqqm-book-drawer");
        if (dr) { dr.hidden = true; dr.innerHTML = ""; }
        syncBookInputs(inst);
        updateView(inst, false);
      });

      byId("qqqm-btn-new-book")?.addEventListener("click", () => openBookDrawer(inst, "new"));
      byId("qqqm-btn-rename-book")?.addEventListener("click", () => openBookDrawer(inst, "rename"));
      byId("qqqm-btn-share-wx")?.addEventListener("click", () => openBookDrawer(inst, "share_wx"));
      byId("qqqm-btn-export-book")?.addEventListener("click", () => openBookDrawer(inst, "export"));
      byId("qqqm-btn-import-book")?.addEventListener("click", () => openBookDrawer(inst, "import"));

      byId("qqqm-btn-clone-book")?.addEventListener("click", () => {
        const cur = getActiveBook(inst.store);
        const clone = createBookRecord({
          ...cur,
          id: makeBookId(),
          name: (cur.name.slice(0, 24) + " 副本"),
          fills: [],
          planStartDate: null,
          updatedAt: Date.now(),
        });
        settleResult(
          inst.repo.mutate(clone.id, (st, idb) => {
            st.books[clone.id] = clone;
            st.bookOrder.push(clone.id);
            st.activeBookId = clone.id;
            if (idb) {
              idb.bStore.put(stripBookScalars(clone));
              idb.mStore.put({ k: "bookOrder", v: st.bookOrder });
            }
            return { nextActiveId: clone.id };
          }),
          (res) => {
            if (!res?.ok) {
              setStorageBanner(inst, res?.error || "复制账本失败");
              return;
            }
            setStorageBanner(inst, null);
            inst.store = res.store;
            inst.invalidAmountRaw = null;
            rememberTabActiveBook(clone.id);
            syncBookInputs(inst);
            updateView(inst, false);
          }
        );
      });

      byId("qqqm-btn-del-book")?.addEventListener("click", () => {
        if (inst.store.bookOrder.length <= 1) return;
        const bid = inst.store.activeBookId;
        settleResult(
          inst.repo.mutate(null, async (st, idb) => {
            if (st.bookOrder.length <= 1) return;
            delete st.books[bid];
            st.bookOrder = st.bookOrder.filter((id) => id !== bid);
            const nextId = st.bookOrder[0];
            st.activeBookId = nextId;
            if (idb) {
              idb.bStore.delete(bid);
              idb.mStore.put({ k: "bookOrder", v: st.bookOrder });
              const idx = idb.fStore.index("by_book");
              const keys = await idb.reqToPromise(idx.getAllKeys(bid));
              for (const fk of keys || []) idb.fStore.delete(fk);
            }
            return { nextActiveId: nextId };
          }),
          (res) => {
            if (!res?.ok) {
              setStorageBanner(inst, res?.error || "删除账本失败");
              return;
            }
            setStorageBanner(inst, null);
            inst.store = res.store;
            inst.invalidAmountRaw = null;
            rememberTabActiveBook(inst.store.activeBookId);
            syncBookInputs(inst);
            updateView(inst, false);
          }
        );
      });

      byId("qqqm-cn-board-host")?.addEventListener("click", (ev) => {
        const btn = ev.target?.dataset?.pickEtf ? ev.target : ev.target?.closest?.("[data-pick-etf]");
        if (!btn || btn.disabled) return;
        const code = btn.dataset.pickEtf;
        const book = getActiveBook(inst.store);
        const health = evaluateExecutionHealth(inst.sys, book);
        if (!health.tradableCnItems.some((x) => x.code === code)) return;
        patchActiveBookField(inst, { etfCode: code }, false);
      });

      // 预算输入校验：留空或负数绝不静默沿用旧 $20,000，立即进入报错停排态！
      const onAmtChange = () => {
        const raw = String(inpAmt.value ?? "").trim();
        if (raw === "") {
          inst.invalidAmountRaw = "";
          updateView(inst, false);
          return;
        }
        const v = Number(raw);
        if (!Number.isFinite(v) || v < 0) {
          inst.invalidAmountRaw = raw;
          updateView(inst, false);
          return;
        }
        inst.invalidAmountRaw = null;
        patchActiveBookField(inst, { amount: v }, false);
      };
      inpAmt?.addEventListener("input", onAmtChange);
      inpAmt?.addEventListener("change", onAmtChange);

      const onRfChange = () => {
        const rawV = inpRf.value;
        if (rawV === "") return;
        const v = Number(rawV);
        if (Number.isFinite(v) && v >= 0 && v <= 20) {
          patchActiveBookField(inst, { rfRate: v }, false);
        }
      };
      inpRf?.addEventListener("input", onRfChange);
      inpRf?.addEventListener("change", onRfChange);

      inpStart?.addEventListener("change", () => {
        if (isValidIsoDate(inpStart.value)) {
          patchActiveBookField(inst, { planStartDate: inpStart.value }, false);
        }
      });

      const onCustomPxChange = () => {
        const v = Number(inpCustom.value);
        if (Number.isFinite(v) && v >= 0.05 && v <= 2000) {
          patchActiveBookField(inst, { customPrice: v }, false);
        }
      };
      inpCustom?.addEventListener("input", onCustomPxChange);
      inpCustom?.addEventListener("change", onCustomPxChange);

      for (const [id, mode] of [["qqqm-qmode-auto", "auto"], ["qqqm-qmode-close", "close"], ["qqqm-qmode-custom", "custom"]]) {
        byId(id)?.addEventListener("click", () => {
          const bk = getActiveBook(inst.store);
          const patch = { quoteSource: mode };
          if (mode === "custom" && !bk.customPrice) {
            patch.customPrice = bk.market === "cn_etf_rmb" ? +((inst.lastRealSpotPx || 2.1) * 0.95).toFixed(3) : Math.round((inst.lastRealSpotPx || 260) * 0.92);
            if (inpCustom) inpCustom.value = String(patch.customPrice);
          }
          patchActiveBookField(inst, patch, false);
        });
      }

      const allPresets = [
        ["qqqm-preset-5k", 5000], ["qqqm-preset-10k", 10000], ["qqqm-preset-20k", 20000],
        ["qqqm-preset-30k", 30000], ["qqqm-preset-50k", 50000], ["qqqm-preset-100k", 100000],
        ["qqqm-preset-cn-2w", 20000], ["qqqm-preset-cn-5w", 50000], ["qqqm-preset-cn-10w", 100000],
        ["qqqm-preset-cn-20w", 200000], ["qqqm-preset-cn-30w", 300000], ["qqqm-preset-cn-50w", 500000],
      ];
      for (const [id, amtVal] of allPresets) {
        byId(id)?.addEventListener("click", () => {
          inst.invalidAmountRaw = null;
          if (inpAmt) inpAmt.value = String(amtVal);
          patchActiveBookField(inst, { amount: amtVal }, false);
        });
      }

      for (const rk of ["6m", "1y", "3y", "5y", "10y", "15y", "27y"]) {
        byId("qqqm-range-" + rk)?.addEventListener("click", () => {
          inst.store.ui.chartRange = rk;
          persistUiPatch(inst, { chartRange: rk });
          const bk = getActiveBook(inst.store);
          const pool = computeCashPool(bk, inst.lastRealSpotPx, resolveBookAmount(bk), inst.lastPriceBySymbol);
          updateChartControlsAndRender(inst, pool.avgCost);
        });
      }
      for (const sm of ["dd2y", "vol", "dev200"]) {
        byId("qqqm-sub-" + sm)?.addEventListener("click", () => {
          inst.store.ui.chartSub = sm;
          persistUiPatch(inst, { chartSub: sm });
          const bk = getActiveBook(inst.store);
          const pool = computeCashPool(bk, inst.lastRealSpotPx, resolveBookAmount(bk), inst.lastPriceBySymbol);
          updateChartControlsAndRender(inst, pool.avgCost);
        });
      }
      chkQuads?.addEventListener("change", () => {
        inst.store.ui.showZones = chkQuads.checked;
        persistUiPatch(inst, { showZones: chkQuads.checked });
        const bk = getActiveBook(inst.store);
        const pool = computeCashPool(bk, inst.lastRealSpotPx, resolveBookAmount(bk), inst.lastPriceBySymbol);
        updateChartControlsAndRender(inst, pool.avgCost);
      });
      chkMAs?.addEventListener("change", () => {
        inst.store.ui.showMAs = chkMAs.checked;
        persistUiPatch(inst, { showMAs: chkMAs.checked });
        const bk = getActiveBook(inst.store);
        const pool = computeCashPool(bk, inst.lastRealSpotPx, resolveBookAmount(bk), inst.lastPriceBySymbol);
        updateChartControlsAndRender(inst, pool.avgCost);
      });
      chkMarkers?.addEventListener("change", () => {
        inst.store.ui.showMarkers = chkMarkers.checked;
        persistUiPatch(inst, { showMarkers: chkMarkers.checked });
        const bk = getActiveBook(inst.store);
        const pool = computeCashPool(bk, inst.lastRealSpotPx, resolveBookAmount(bk), inst.lastPriceBySymbol);
        updateChartControlsAndRender(inst, pool.avgCost);
      });

      // 完整清空当前账本：直接在事务内物理删除该账本下全部 fills 记录（无 500 墓碑上限，清空 501+ 笔 0 残留！）
      byId("qqqm-btn-reset-ledger")?.addEventListener("click", () => {
        const targetId = inst.store.activeBookId;
        settleResult(
          inst.repo.mutate(targetId, async (st, idb) => {
            const b = st.books[targetId];
            if (!b) return;
            b.fills = [];
            b.planStartDate = null;
            b.updatedAt = Date.now();
            if (idb) {
              const latestB = (await idb.reqToPromise(idb.bStore.get(targetId))) || stripBookScalars(b);
              latestB.planStartDate = null;
              latestB.updatedAt = Date.now();
              idb.bStore.put(latestB);
              const idx = idb.fStore.index("by_book");
              const keys = await idb.reqToPromise(idx.getAllKeys(targetId));
              for (const fk of keys || []) idb.fStore.delete(fk);
            }
          }),
          (res) => {
            if (!res?.ok) {
              setStorageBanner(inst, res?.error || "清空账本失败");
              return;
            }
            setStorageBanner(inst, null);
            inst.store = res.store;
            updateView(inst, false);
          }
        );
      });

      // 计划打卡：在单一 readwrite 事务内原子复核行情健康、非 custom、非未来、幂等键 planOpKey 与实时剩余现金！
      const tbody = byId("qqqm-tranche-tbody");
      tbody?.addEventListener("click", (ev) => {
        const btn = ev.target?.dataset?.logPx ? ev.target : ev.target?.closest?.("[data-log-px]");
        if (!btn || btn.disabled) return;
        const bk = getActiveBook(inst.store);
        if (bk.quoteSource === "custom" || inst.invalidAmountRaw !== null) return;
        const health = evaluateExecutionHealth(inst.sys, bk);
        if (health.isPaused) return;
        const isRmb = bk.market === "cn_etf_rmb";
        const px = Number(btn.dataset.logPx);
        const sh = Number(btn.dataset.logSh);
        const opKey = btn.dataset.logOp || null;
        const recDate = btn.dataset.logDate || (isRmb ? health.bjToday : health.nyToday);
        const maxDay = isRmb ? health.bjToday : health.nyToday;
        if (!(px > 0) || !(sh > 0) || !isValidIsoDate(recDate) || recDate > maxDay) return;
        if (isRmb && (!Number.isSafeInteger(sh) || sh % 100 !== 0)) return;
        const sym = sanitizeSymbol(btn.dataset.logSym, isRmb ? bk.etfCode : "QQQM");
        if (isRmb && !health.tradableCnItems.some((x) => x.code === sym)) return;

        const targetId = bk.id;
        settleResult(
          inst.repo.mutate(targetId, async (st, idb) => {
            const curB = st.books[targetId];
            if (!curB || curB.quoteSource === "custom") return { abortedReason: "试算模式下禁止自动打卡" };
            if (opKey && curB.fills.some((f) => f.planOpKey === opKey)) {
              return { abortedReason: "该计划批次已在另一窗口打卡，已自动拦截重复提交" };
            }
            const spent = curB.fills.reduce((s, f) => s + f.fillPrice * f.shares, 0);
            const budget = resolveBookAmount(curB);
            const rem = budget - spent;
            const orderCost = px * sh;
            if (isRmb ? sh > lotCount(rem, px) * 100 : orderCost > rem + 0.02) {
              return { abortedReason: `当前剩余可用现金（${fmtMoney(Math.max(0, rem), isRmb, 2)}）不足支付本笔市价金额（${fmtMoney(orderCost, isRmb, 2)}）；若已在券商超预算成交，请使用下方「手动补记」确认录入` };
            }
            const newFill = {
              id: makeFillId(),
              bookId: targetId,
              date: recDate,
              fillPrice: +(isRmb ? px.toFixed(3) : px.toFixed(2)),
              shares: +sh.toFixed(4),
              symbol: sym,
              planOpKey: opKey,
              updatedAt: Date.now(),
            };
            curB.fills.push(newFill);
            if (!curB.planStartDate) curB.planStartDate = recDate;
            if (idb) {
              idb.fStore.put(newFill);
              const latestB = (await idb.reqToPromise(idb.bStore.get(targetId))) || stripBookScalars(curB);
              if (!latestB.planStartDate) {
                latestB.planStartDate = recDate;
                latestB.updatedAt = Date.now();
                idb.bStore.put(latestB);
              }
            }
            return {};
          }),
          (res) => {
            if (!res?.ok) {
              setStorageBanner(inst, res?.error || "记录成交写入失败");
              return;
            }
            setStorageBanner(inst, null);
            inst.store = res.store;
            updateView(inst, false);
            if (res.meta?.abortedReason) {
              const vb = document.getElementById("qqqm-verdict-banner");
              if (vb) {
                vb.innerHTML = `<div style="color:var(--warn);"><strong>ℹ️ 已拦截重复或超预算自动打卡：</strong><p style="color:var(--ink-2);">${escHtml(res.meta.abortedReason)}</p></div>` + vb.innerHTML;
              }
            }
          }
        );
      });

      // 手动补记按钮：仅切换展开/收起待确认表单，绝不直接入账假占位！
      byId("qqqm-btn-add-fill")?.addEventListener("click", () => {
        inst.manualDraft = inst.manualDraft ? null : { openedAt: Date.now() };
        const formHost = byId("qqqm-manual-fill-form");
        if (!inst.manualDraft && formHost) {
          formHost.hidden = true;
          formHost.innerHTML = "";
        } else {
          updateView(inst, false);
          byId("qqqm-mf-sh")?.focus?.();
        }
      });

      const fillsPanel = byId("qqqm-fills-panel");
      fillsPanel?.addEventListener("click", (ev) => {
        const delBtn = ev.target?.dataset?.delFill ? ev.target : ev.target?.closest?.("[data-del-fill]");
        if (!delBtn) return;
        const fid = delBtn.dataset.delFill;
        const targetId = inst.store.activeBookId;
        settleResult(
          inst.repo.mutate(targetId, (st, idb) => {
            const b = st.books[targetId];
            if (!b) return;
            b.fills = b.fills.filter((f) => f.id !== fid);
            if (idb) idb.fStore.delete(fid);
          }),
          (res) => {
            if (!res?.ok) {
              setStorageBanner(inst, res?.error || "删除成交失败");
              return;
            }
            setStorageBanner(inst, null);
            inst.store = res.store;
            updateView(inst, false);
          }
        );
      });

      // 行内编辑单条成交：字段级原子补丁（两页同时改同一笔的 fillPrice 与 shares 绝不互相覆盖！）
      const onFillEdit = (ev) => {
        const inp = ev.target;
        const fid = inp?.dataset?.fillId;
        const field = inp?.dataset?.fillField;
        if (!fid || !field) return;
        const bk = getActiveBook(inst.store);
        let newVal;
        if (field === "date") {
          const maxDay = bk.market === "cn_etf_rmb" ? bjTodayIso() : nyTodayIso();
          if (!isValidIsoDate(inp.value) || inp.value > maxDay) return;
          newVal = inp.value;
        } else if (field === "symbol") {
          newVal = sanitizeSymbol(inp.value, bk.etfCode);
        } else if (field === "fillPrice" || field === "shares") {
          const val = Number(inp.value);
          if (!Number.isFinite(val) || val <= 0) return;
          newVal = +val.toFixed(4);
        } else {
          return;
        }

        const targetBookId = bk.id;
        settleResult(
          inst.repo.mutate(targetBookId, async (st, idb) => {
            const curB = st.books[targetBookId];
            const memRec = curB?.fills.find((f) => f.id === fid);
            if (memRec) {
              memRec[field] = newVal;
              memRec.updatedAt = Date.now();
            }
            if (idb) {
              const dbRec = await idb.reqToPromise(idb.fStore.get(fid));
              if (dbRec) {
                dbRec[field] = newVal;
                dbRec.updatedAt = Date.now();
                idb.fStore.put(dbRec);
              }
            }
          }),
          (res) => {
            if (!res?.ok) {
              setStorageBanner(inst, res?.error || "修改成交保存失败");
              return;
            }
            setStorageBanner(inst, null);
            inst.store = res.store;
            const updBk = getActiveBook(inst.store);
            const updRec = updBk.fills.find((f) => f.id === fid);
            const isRmb = updBk.market === "cn_etf_rmb";
            const spentCell = byId("qqqm-fspent-" + fid);
            if (spentCell && updRec) {
              const cost = updRec.fillPrice * updRec.shares;
              spentCell.textContent = fmtMoney(cost, isRmb, cost < 100 ? 2 : 0);
            }
            updateView(inst, true);
          }
        );
      };
      fillsPanel?.addEventListener("input", onFillEdit);
      fillsPanel?.addEventListener("change", onFillEdit);

      // 兼容无 IndexedDB 环境下的 storage 事件通知
      window.addEventListener?.("storage", (ev) => {
        if (ev?.key === STORAGE_KEY_V4 && !inst.repo.isAsyncIdb) {
          const myActive = inst.store.activeBookId;
          settleResult(inst.repo.reload(myActive), (res) => {
            if (res?.ok && res.store) {
              inst.store = res.store;
              syncBookInputs(inst);
              updateView(inst, false);
            }
          });
        }
      });
    } else {
      inst.sys = sys;
      _latestInstance = inst;
      const bk = getActiveBook(inst.store);
      if (bk.rfRate === null) {
        const defRf = bk.market === "cn_etf_rmb" ? (sys.cn_etfs?.default_rf_pct ?? 1.5) : (sys.factors?.rf_rate_pct ?? 3.88);
        const inpRf = byId("qqqm-inp-rf");
        if (inpRf && document.activeElement !== inpRf) inpRf.value = String(defRf);
      }
    }

    const editingFill = Boolean(document.activeElement?.dataset?.fillId);
    updateView(inst, editingFill);
  }

  window.renderQqqmSystem = renderQqqmSystem;
  window.reloadQqqmVaultState = () => {
    if (!_latestInstance) return;
    const res = _latestInstance.repo.reload();
    if (res?.ok && res.store) {
      _latestInstance.store = res.store;
      syncBookInputs(_latestInstance);
      updateView(_latestInstance, false);
    }
  };
  window.addEventListener?.("wealth-vault-changed", () => {
    window.reloadQqqmVaultState();
  });
  window.qqqmV3Helpers = {
    isValidIsoDate,
    isCalendarOutOfRange,
    addUsTradingDays,
    isUsTradingDay,
    addCnTradingDays,
    isCnTradingDay,
    calcRemainingTranches,
    calcMa200SwitchPrices,
    lotCount,
    simulateSchedulePreview,
    classifyV3Regime,
    evaluateExecutionHealth,
    matchesCore, snapshotForSummary, isSnapshotFresh, freshTime, expectedCnDay, validCnItems,
    computeCashPool,
    findStrictCausalTwins,
    buildWechatShareText,
    exportBookJson,
    parseImportedBook,
    setStorageFaultForTest,
    getLatestInstance: () => _latestInstance,
  };
})();
