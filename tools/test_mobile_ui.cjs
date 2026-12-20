"use strict";
// Exercise the real UI using only local assets, a synthetic vault and mock Worker responses.
// Run with Playwright installed. Flags: --webkit, --chrome, --quick.
const { chromium, webkit } = require("playwright");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const base = "https://wealth.test/";
const root = path.resolve(__dirname, "../public");
const pwd = randomUUID();
const names = ["Example USD", "Example plan", "Example ETF"];
const wk = process.argv.includes("--webkit");
const quick = process.argv.includes("--quick");
const chrome = process.argv.includes("--chrome");
let envelope;
async function createFixture() {
  const { encryptVaultPayload } = await import("./vault-cli.mjs");
  const usd = {
    id: "usd",
    name: names[0],
    market: "qqqm_usd",
    etfCode: "QQQM",
    amount: 48000,
    rfRate: 3.6,
    fills: [{ date: "2026-11-25", symbol: "QQQM", fillPrice: 240, shares: 50 }],
  };
  const books = {
    usd,
    plan: { ...usd, id: "plan", name: names[1], planStartDate: "2027-03-05", fills: [] },
    etf: { ...mockBook, id: "etf", name: names[2] },
  };
  return encryptVaultPayload(
    {
      ownerLabel: "Example",
      updatedAt: "2026-12-18T06:00:00Z",
      qqqmStore: { version: 4, activeBookId: "usd", bookOrder: Object.keys(books), books },
      semiProfile: { familyTotalWealth: 420000, totalEquity: 280000, smhValue: 48000, smhAvgCost: 520 },
    },
    pwd,
  );
}
const sizes = [
  [390, 844],
  [412, 915],
  [844, 390],
];
function check(cond, why) {
  if (!cond) throw Object.assign(new Error(why), { test: true });
}
const device = "dev_e2e01234567890123456";
const mockBook = {
  id: "demo1",
  name: "Sample cloud",
  market: "cn_etf_rmb",
  etfCode: "513390",
  amount: 50000,
  rfRate: 1.5,
  planStartDate: null,
  fills: [],
};
const mockStore = { version: 4, bookOrder: ["demo1"], activeBookId: "demo1", books: { demo1: mockBook } };
const testOne = async (browser, width, height, theme, privateMode) => {
  const ctx = await browser.newContext({
    viewport: { width, height },
    locale: "zh-CN",
    timezoneId: "Asia/Shanghai",
    deviceScaleFactor: 1,
    hasTouch: true,
    isMobile: true,
    serviceWorkers: "block",
    colorScheme: theme,
    reducedMotion: "reduce",
  });
  const tag = [wk ? "WK" : "CR", width, theme, privateMode ? "unlocked" : "guest"].join(" ");
  let step = "launch",
    clicks = 0,
    scrubs = 0,
    auth = 0,
    guestPosts = 0,
    checks = 0,
    replayRequests = 0;
  let issues = [],
    lastAction = "";
  const p = await ctx.newPage();
  p.setDefaultTimeout(6000);
  await p.clock.setFixedTime(new Date("2026-12-19T06:00:00Z"));
  const cdp = wk ? null : await ctx.newCDPSession(p);
  await ctx.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text) => {
          window.copiedTextLength = text.length;
        },
      },
    });
    Object.defineProperty(navigator, "share", {
      value: async ({ text }) => {
        window.sharedTextLength = text.length;
      },
    });
  });
  p.on("console", (m) => {
    if (m.type() === "error") issues.push("console error " + m.location().lineNumber);
  });
  p.on("pageerror", (e) =>
    issues.push("pageerror " + e.name + " line " + (e.stack?.match(/\.(?:js|html)(?:\?[^:]+)?:(\d+)/)?.[1] || "")),
  );
  p.on("dialog", async (dialog) => {
    issues.push("native dialog");
    await dialog.dismiss();
  });
  p.on("response", (r) => {
    if (r.status() >= 400) issues.push("http " + r.status() + " " + new URL(r.url()).pathname.split("/").at(-1));
  });
  let holdGlossary, glossaryPaused = false;
  await ctx.route("**/*", async (r) => {
    const request = r.request(),
      url = new URL(request.url()),
      path = url.pathname;
    if (url.origin === new URL(base).origin) {
      if (path === "/js/vendor/v2-glossary.js" && holdGlossary) {
        glossaryPaused = true;
        await holdGlossary;
        glossaryPaused = false;
      }
      if (path === "/data/snapshot-replay.js") replayRequests++;
      if (path === "/data/vault.enc.json") return r.fulfill({ json: envelope });
      const file = path === "/" ? "index.html" : path.slice(1);
      if (!/^[a-zA-Z0-9_/-]+\.[a-z0-9]+$/.test(file)) return r.fulfill({ status: 404 });
      return r.fulfill({ path: root + "/" + file });
    }
    let res = {};
    if (path.endsWith("/me")) res = { exists: false };
    else if (path.endsWith("/auth")) {
      auth++;
      res = { token: "testing", expiresAt: new Date(Date.now() + 600000).toISOString() };
    } else if (path.endsWith("/ledgers"))
      res = {
        items: [
          { nickname: "Test guest", deviceId: device, store: mockStore },
          { nickname: "Bad data", deviceId: device + "x", store: { books: { x: { fills: [null] } } } },
        ],
      };
    else if (path.endsWith("/sync")) {
      guestPosts++;
      if (privateMode) issues.push("private POST");
      res = { ok: true };
    } else issues.push("unexpected external request");
    return r.fulfill({
      json: res,
      headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" },
    });
  });
  const loc = (s) => p.locator(s).first(),
    text = (s) => loc(s).textContent();
  const ensure = async (s) => {
    step = s;
    await loc(s).waitFor({ state: "visible" });
  };
  const settled = async () =>
    p.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  const aboveTabBar = async selector => {
    await settled();
    const visible = await loc(selector).evaluate(node => {
      const r = node.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.top >= document.querySelector(".appbar").getBoundingClientRect().bottom - 1
        && r.bottom <= document.querySelector(".tabbar").getBoundingClientRect().top;
    });
    check(visible, selector + " outside the first viewport");
  };
  const layout = async (label) => {
    step = "layout " + label;
    checks++;
    const errs = await p.evaluate(() => {
      const bad = [];
      if (document.documentElement.scrollWidth > innerWidth)
        bad.push("body+" + (document.documentElement.scrollWidth - innerWidth));
      const area =
        document.querySelector("#sheet-backdrop.is-open,#fs-chart-overlay.is-open,dialog[open]") || document.body;
      for (const x of area.querySelectorAll(
        "button,input,textarea,select,.seg-bar,.tabbar,.sheet,.wm-back-title,.menu-row,.tranche-row,.hero-value,.stat,.appbar-inner,.ev-metric,.plan-dates,.rbp-table,.ev-detail summary",
      )) {
        const r = x.getBoundingClientRect();
        if (
          !r.width ||
          !r.height ||
          x.closest("[inert]") ||
          getComputedStyle(x).visibility === "hidden" ||
          x.closest(".wm-table-scroll")
        )
          continue;
        const id = x.id || x.className || x.tagName;
        if (r.left < -0.8 || r.right > innerWidth + 0.8) bad.push("horizontal " + id);
        if (x.closest(".fs-chart-shell,.tabbar,.appbar") && (r.top < -0.8 || r.bottom > innerHeight + 0.8))
          bad.push("vertical " + id);
        if (
          x.matches("button,.seg-bar,.stat,.hero-value,.ev-metric,.plan-dates,.rbp-table,.ev-detail summary") &&
          x.clientWidth > 0 &&
          x.scrollWidth > x.clientWidth + 1
        )
          bad.push("clipped " + id + "+" + (x.scrollWidth - x.clientWidth));
        if (x.matches("input,textarea,select") && parseFloat(getComputedStyle(x).fontSize) < 16)
          bad.push("input " + id);
      }
      return [...new Set(bad)].slice(0, 6);
    });
    check(!errs.length, errs.join(" "));
  };
  const tap = async (s, n = 0) => {
    step = "tap " + s;
    lastAction = s;
    const el = p.locator(s).nth(n);
    await el.waitFor({ state: "visible" });
    await el.evaluate((x) => {
      const r = x.getBoundingClientRect(),
        modal = x.closest("#sheet-backdrop.is-open,dialog[open]");
      if (x.closest(".tabbar,.appbar,.fs-chart-overlay,.wm-back-bar")) return;
      if (modal) {
        if (!x.closest(".sheet-head")) x.scrollIntoView({ block: "nearest", behavior: "instant" });
        return;
      }
      if (r.top < 65 || r.bottom > innerHeight - 94) x.scrollIntoView({ block: "center", behavior: "instant" });
    });
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
    const ok = await el.evaluate((x) => {
      let rect = x.getBoundingClientRect();
      if (rect.left < -0.8 || rect.right > innerWidth + 0.8 || rect.top < -0.8 || rect.bottom > innerHeight + 0.8)
        return "offscreen " + [rect.left, rect.right, rect.top, rect.bottom].map(Math.round).join(",");
      for (const ratio of [0.25, 0.5, 0.75]) {
        const y = rect.y + rect.height * ratio,
          hit = document.elementFromPoint(rect.x + rect.width / 2, y);
        if (!hit || !x.contains(hit))
          return "covered by " + (hit?.id || hit?.className || hit?.tagName) + " @" + Math.round(y);
      }
      return "";
    });
    check(!ok, ok);
    await el.tap();
    clicks++;
  };
  const sheetClose = async () => {
    await tap(".sheet-close");
    await p.waitForSelector("#sheet-backdrop.is-open", { state: "hidden" });
  };
  const tab = async (k) => {
    await tap('.tab-btn[data-tab="' + k + '"]');
    await ensure('#app-content[data-view="' + k + '"]');
    await settled();
    await layout(k);
  };
  const fill = async (s, v) => {
    step = "fill " + s;
    await loc(s).fill(v);
  };
  const unlock = async (opt = false) => {
    await tap("#btn-lock");
    await ensure("#v2-unlock-pwd");
    if (opt) await tap("#v2-cloud-opt");
    await fill("#v2-unlock-pwd", pwd);
    await tap("#v2-unlock-btn");
    await p.waitForFunction(() => wealthVault.isUnlocked() && document.querySelector("#sheet-backdrop").inert);
    await ensure("#btn-lock.is-unlocked");
  };
  const menu = async (action) => {
    await tap("#btn-book-actions");
    await layout("book actions");
    await tap('[data-book-action="' + action + '"]');
  };
  const choose = async (i) => {
    await tap("#btn-book-picker");
    await ensure("[data-book-pick]");
    const index = (await p.locator("[data-book-pick]").allTextContents()).findIndex((t) => t.includes(names[i]));
    check(index >= 0, "expected ledger " + i);
    await tap("[data-book-pick]", index);
    check((await text("#btn-book-picker")).includes(names[i]), "wrong book");
  };
  const cn = async () => {
    await tap('[data-entry-ch="cn_etf_rmb"]');
    await layout("RMB");
  };
  const usd = async () => {
    await tap('[data-entry-ch="qqqm_usd"]');
    await layout("USD");
  };
  const scrub = async (chart, expected = null) => {
    step = "scrub " + chart;
    await ensure("#fs-chart-stage svg");
    await settled();
    await layout("fullscreen " + chart);
    const shape = await p.evaluate(() => {
      const n = document.querySelector("#fs-chart-stage"),
        r = n.getBoundingClientRect(),
        line = n.querySelector(".ch-hline");
      return {
        w: r.width,
        h: r.height,
        left: r.left,
        top: r.top,
        begin: +line.getAttribute("x1"),
        end: +line.getAttribute("x2"),
        rotated: document.querySelector(".fs-chart-overlay").classList.contains("is-rotated"),
        n: +n.getAttribute("aria-valuemax"),
      };
    });
    const s = shape;
    check(s.rotated === width < height && s.n > 1, "orientation or data");
    const pos = (f) => {
      const axis = s.begin + f * (s.end - s.begin);
      return s.rotated ? { x: s.left + s.w * 0.52, y: s.top + axis } : { x: s.left + axis, y: s.top + s.h * 0.52 };
    };
    const at = async (type, ratio) => {
      const { x, y } = pos(ratio);
      if (cdp) {
        // Chrome can acknowledge CDP input before the compositor delivers the pointer event.
        await p.evaluate((eventName) => {
          window.testPointerReceived = false;
          document.querySelector("#fs-chart-stage").addEventListener(
            eventName,
            () => { window.testPointerReceived = true; },
            { once: true },
          );
        }, { touchStart: "pointerdown", touchMove: "pointermove", touchEnd: "pointerup" }[type]);
        await cdp.send("Input.dispatchTouchEvent", {
          type,
          touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 0 }],
        });
        await p.waitForFunction(() => window.testPointerReceived, null, { timeout: 1500 });
      } else if (type !== "touchEnd") await p.touchscreen.tap(x, y);
      await settled();
      const [idx, desc] = await p.evaluate(() => {
        const n = document.querySelector("#fs-chart-stage");
        return [Number(n.getAttribute("aria-valuenow")) - 1, n.getAttribute("aria-valuetext")];
      });
      check(idx >= 0 && idx < s.n && desc && !/NaN|undefined|Infinity/.test(desc), "bad readout");
      if (type !== "touchEnd" && expected) {
        const i = Math.round((expected.length - 1) * ratio),
          date = expected[i][0];
        check(s.n === expected.length && Math.abs(idx - i) <= 1, "wrong selected sample");
        check(
          desc.includes(expected[idx][0]) &&
            desc.includes(
              Number(expected[idx][1]).toLocaleString("en-US", {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              }),
            ),
          "price mismatched",
        );
        if (ratio === 0 || ratio === 1) check(desc.includes(date), "wrong endpoint");
      }
      return idx;
    };
    const start = await at("touchStart", 0.003),
      mid = await at("touchMove", 0.41),
      last = await at("touchMove", 1);
    await at("touchEnd", 1);
    check(start < mid && mid < last && last === s.n - 1, "stationary cursor");
    scrubs++;
  };
  const fsChart = async (id, s) => {
    await tap("#btn-fs-" + id);
    await scrub(id);
    if (s) {
      await tap(s);
      await scrub(id + "-new");
    }
    await tap("#fs-chart-close");
    await settled();
    check(!(await p.locator("#fs-chart-stage svg").count()), "old chart");
  };
  try {
    await p.goto(base);
    await ensure(".week-card");
    // Fix the regime transition in memory so later daily snapshots cannot shift the calendar fixture.
    await p.evaluate(() => {
      const qm = window.wealthGuideV2Core.qqqm_system;
      qm.stale = false;
      qm.data_health.ok = true;
      Object.assign(qm.weekly_lock, { locked_regime_code: "G", lock_date: "2026-12-18", next_review_date: "2026-12-24" });
      qm.signal_markers_full = [{ date: "2026-12-18", quad: "G" }];
    });
    if (privateMode) await unlock();
    check(auth === 0, "unintended admin auth");
    await tab("today");
    check((await p.locator(".owner-vault-card").count()) === +privateMode, "card visibility");
    await aboveTabBar(".day-focus");
    if (privateMode && width < height) await aboveTabBar(".owner-vault-card");
    check(!(await text(".day-focus")).includes("待核 12-18"), "spurious deadline");
    const todayPlan = await text("#today-plan");
    check(todayPlan.includes("10 个交易日") && !todayPlan.includes("溢价"), "buying cadence must lead");
    check(!(await p.locator(".today-view .price-list").count()), "quote list obscures today's priorities");
    if (!privateMode) {
      check(/6 周分 4 笔/.test(todayPlan) && todayPlan.includes("试算") && todayPlan.includes("25%"), "preview cadence missing");
      check(await p.locator("#today-plan time").count() === 4, "four planned dates");
    } else {
      const dates = await p.locator("#today-plan time").evaluateAll(nodes => nodes.map(n => n.dateTime));
      check(dates.slice(-3).join() === "2026-12-21,2027-01-06,2027-01-21", "timeline must agree with the active book");
    }
    if (privateMode) {
      check((await text("#today-plan")).includes("切灯触发"), "personal schedule missing");
      await tap("#today-mask-btn");
      check(!(await text(".owner-vault-card")).includes("520.00") && (await text(".owner-vault-card")).includes("••••"), "amount visibility");
      await tap("#today-mask-btn");
    }
    await tap("#today-review");
    check((await text("#sheet-body")).includes("2026-12-24") && (await text("#sheet-body")).includes("10 个交易日"), "review timing");
    await layout("next review");
    await sheetClose();
    if (!privateMode && width === 390) {
      // Beijing is already on the 25th while the US review day is still the 24th.
      await p.clock.setFixedTime(new Date("2026-12-24T17:00:00Z"));
      await tab("today");
      check((await text("#today-review")).includes("下次建仓周检"), "review rolled before New York midnight");
      await p.clock.setFixedTime(new Date("2026-12-25T05:01:00Z"));
      await tab("today");
      check((await text("#today-review")).includes("最近建仓周检"), "expired review still in the future");
      await tap("#today-review");
      check((await text("#sheet-body")).includes("待更新") && !(await text("#sheet-body")).includes("2026-12-24"),
        "expired review date shown as upcoming in the sheet");
      await sheetClose();
      await p.clock.setFixedTime(new Date("2026-12-19T06:00:00Z"));
      const modify = (code, price) => p.evaluate(({ code, price }) => {
        const qm = wealthGuideV2Core.qqqm_system;
        qm.weekly_lock.locked_regime_code = code;
        if (price) qm.cn_etfs.items.forEach(row => { row.price = price; });
      }, { code, price });
      await modify("R");
      await tab("today");
      check((await text("#today-plan")).includes("24 周分 7 笔") && (await text("#today-plan")).includes("20 个交易日"), "defense cadence");
      check(await p.locator("#today-plan time").count() === 7, "seven planned dates");
      await modify("P");
      await tab("today");
      check((await text("#today-plan")).includes("暂停排期") && !await p.locator("#today-plan time").count(), "paused plan shows a date");
      const prices = await p.evaluate(() => wealthGuideV2Core.qqqm_system.cn_etfs.items.map(row => row.price));
      await modify("G", 160);
      await tab("today");
      check((await text("#today-plan")).includes("按整手分配") && !(await text("#today-plan")).includes("25%"), "six-lot allocation");
      await modify("G", 400);
      await tab("today");
      check((await text("#today-plan")).includes("按预算可买 2 笔"), "limited budget");
      await modify("G", 1500);
      await tab("today");
      check((await text("#today-plan")).includes("暂无可排期份额"), "less than one lot");
      await tap("#today-review");
      check((await text("#sheet-body")).includes("暂无排期"), "review shows a date without any lots");
      await sheetClose();
      await p.evaluate(values => wealthGuideV2Core.qqqm_system.cn_etfs.items.forEach((row, i) => { row.price = values[i]; }), prices);
      await tab("today");
    }
    for (const signal of ["credit", "trend"]) {
      await tap("[data-signal=" + signal + "]");
      await layout(signal);
      await sheetClose();
    }
    await tap("#brief-info");
    await layout("weekly comparisons");
    await tap('#sheet-body [data-tip-key="vol20"]');
    await layout("glossary");
    await sheetClose();
    await tap("#today-plan");
    await ensure(".ledger");
    await aboveTabBar("#entry-manual-fill");
    check((await text("#entry-rhythm")).includes("10 个交易日"), "cadence missing on ledger");
    if (privateMode) check((await text("#btn-book-picker")).includes(names[0]), "wrong plan opened");
    else {
      check((await text(".schedule-card h2")).includes("试算") && (await text(".tranche-head")).includes("预计首笔"), "trial deadline");
      check(!(await p.locator(".tranche-row.due, .tranche-row.current").count()), "false trial reminder");
    }
    await tab("exec");
    if (privateMode) {
      for (const i of [0, 1, 2]) {
        await choose(i);
        await layout("book " + i);
        const dates = await p.locator(".tranche-head time").allTextContents();
        if (i === 0) {
          check(dates.slice(0, 3).join() === "2026-12-21,2027-01-06,2027-01-21", "switch dates");
          check(
            (await text(".tranche-head")).includes("切灯触发") && /16 个交易日.*10 日间隔/.test(await text(".switch-note")),
            "switch reason",
          );
          await tap("#toggle-params");
          check(await loc("#entry-start-inp").isDisabled(), "anchor editable");
          await tap("#toggle-params");
        } else if (i === 1) check(dates.includes("2027-03-05"), "small book date");
      }
      await choose(0);
      await tap("[data-entry-scope=all]");
      check((await text("#cloud-state")).includes("未连接"), "cloud state");
      await tap("#btn-cloud-refresh");
      await fill("#cloud-password", "mock-admin");
      await tap("#cloud-login button");
      await ensure('.overview-book-card[data-jump-owner^="cloud:"]');
      check((await text("#cloud-state")).includes("已连接"), "cloud not connected");
      await tap("#btn-cloud-refresh");
      await settleCloud();
      await layout("overview");
      const before = await p.evaluate(() => wealthVault.getItem("wealth-guide-qqqm-books.v4"));
      await tap('.overview-book-card[data-jump-owner^="cloud:"]');
      await menu("rename");
      await fill("#bk-name", "test-expired");
      await p.evaluate(() => wealthCloudSync.clearAdminSession());
      await tap("#bk-form button");
      await ensure(".overview");
      check(
        before === (await p.evaluate(() => wealthVault.getItem("wealth-guide-qqqm-books.v4"))),
        "cross-account overwrite",
      );
      await tap("[data-entry-scope=self]");
    } else {
      await tap("#btn-guest-profile");
      await layout("guest profile");
      await sheetClose();
    }
    await usd();
    await tab("market");
    await tap("#market-compare");
    check((await text("#sheet-title")).includes("比价明细"), "market comparison missing");
    check((await p.locator("#sheet-body h3").count()) === 6, "market comparison coverage");
    await layout("cross-market comparison");
    await sheetClose();
    await tab("exec");
    check((await loc("[data-entry-ch=qqqm_usd]").getAttribute("aria-pressed")) === "true", "market changed book");
    await cn();
    check((await p.locator(".pk-card:visible").count()) === 3, "top three");
    await tap("#toggle-pk");
    check((await p.locator(".pk-card:visible").count()) === 6, "six ETFs");
    await layout("ranking");
    await tap("#pk-details");
    await layout("ETF details");
    await sheetClose();
    await tap("#toggle-pk");
    await menu("new");
    await fill("#bk-name", "UI sample 2026");
    await fill("#bk-amt", "12800");
    await tap("#bk-form button");
    await ensure(".tranche-row");
    check((await text("#btn-book-picker")).includes("UI sample"), "not created");
    await tap("#toggle-params");
    await layout("params");
    check(!(await loc("#entry-start-inp").isDisabled()), "unused book anchor");
    await tap('[data-entry-preset="50000"]');
    await fill("#entry-rf-inp", "2.15");
    await fill("#entry-start-inp", "2026-12-19");
    await tap("#entry-params-save");
    check((await text(".tranche-head time")) === "2026-12-21", "weekend roll");
    await tap("#entry-rhythm");
    check((await text("#sheet-body")).includes("2026-12-21"), "review must use the actual first trading day");
    await sheetClose();
    await tap(".tranche-btn");
    await layout("fill");
    await fill("#fs-date", "2026-12-18");
    await fill("#fs-px", "2.125");
    await fill("#fs-sh", "101");
    await tap("#fill-sheet-form button");
    check((await text("#fs-msg")).includes("100"), "lot control");
    await fill("#fs-sh", "200");
    check((await text("#fs-calc-amt")).includes("425.00"), "fill preview");
    await tap("#fill-sheet-form button");
    await ensure("[data-fill-edit]");
    await tap("#toggle-params");
    check(
      (await loc("#entry-start-inp").isDisabled()) &&
        (await loc("#entry-start-inp").inputValue()) === "2026-12-18",
      "anchor after fill",
    );
    await tap("#toggle-params");
    await tap("[data-fill-edit]");
    await fill("#fs-sh", "300");
    await tap("#fill-sheet-form button");
    check((await text(".fills")).includes("300 股"), "edit");
    if (privateMode) {
      await tap("#btn-lock");
      await tap("#v2-lock-now");
      await ensure("#btn-lock:not(.is-unlocked)");
      await unlock();
      check((await text(".fills")).includes("300 股"), "lost edit after lock");
    }
    await tap("[data-fill-del]");
    await tap("#cd-confirm");
    check(!(await p.locator("[data-fill-edit]").count()), "undo");
    await menu("share");
    await layout("share");
    check((await loc("#wx-share-text").inputValue()).includes("UI sample"), "share content");
    await tap("#wx-copy-btn");
    await tap("#wx-native");
    check(
      await p.evaluate(() => window.sharedTextLength === window.copiedTextLength && window.sharedTextLength > 10),
      "share APIs",
    );
    await sheetClose();
    await menu("rename");
    await fill("#bk-name", "QA alpha");
    await tap("#bk-form button");
    await menu("clone");
    check((await text("#btn-book-picker")).includes("副本"), "clone");
    await menu("del");
    await tap("#bk-del-ok");
    await ensure(".ledger");
    await menu("export");
    await layout("export");
    const json = await loc("#book-export-ta").inputValue();
    check(JSON.parse(json).book.market === "cn_etf_rmb", "export");
    await sheetClose();
    await menu("import");
    await layout("import");
    for (const broken of [
      {},
      [mockBook, { ...mockBook, planStartDate: "2027-02-30" }],
      { ...mockBook, fills: [{ date: "2026-12-18", shares: 101, fillPrice: 3 }] },
    ]) {
      await fill("#book-imp-ta", JSON.stringify(broken));
      await tap("#btn-imp-confirm");
      check((await text("#book-imp-msg")).includes("无效"), "invalid ledger accepted");
    }
    await fill("#book-imp-ta", JSON.stringify({ ...JSON.parse(json), book: { ...mockBook, name: "Imported" } }));
    await tap("#btn-imp-confirm");
    check((await text("#btn-book-picker")).includes("Imported"), "import");
    await usd();
    await tap("#entry-manual-fill");
    await fill("#fs-px", "279.55");
    await fill("#fs-sh", "1.25");
    await fill("#fs-date", "2026-12-18");
    await tap("#fill-sheet-form button");
    await ensure(".fills");
    check((await text(".fills")).includes("1.25 股"), "fractional");
    await tab("research");
    check((await p.locator(".ev-card").count()) === 3, "EV cards");
    const cardText = await text(".ev-card");
    check(cardText.includes("胜率") && cardText.includes("赔率 Ω"), "payoff metric labels");
    check(!cardText.includes("历史盈利占比") && !cardText.includes("Omega Ω"), "obsolete payoff labels");
    check(await p.locator(".ev-card .return-density svg").count() === 3, "three return distributions");
    check(await p.locator(".ev-card .return-density path.area").count() === 6, "both sides of each distribution");
    check(!(await p.locator(".ev-card .conf-bars,.ev-card .mini-progress").count()), "sample dominates results");
    await tap('.ev-card [data-tip-key="win_rate"]');
    check((await text("#sheet-body")).includes("跑赢同期纯底仓"), "relative win rate definition");
    await sheetClose();
    await tap('.ev-card [data-tip-key="omega_ratio"]');
    check((await text("#sheet-body")).includes("总和"), "Omega definition");
    await sheetClose();
    await tap(".ev-detail summary");
    await layout("EV detail");
    const halted = await p.evaluate(() => wealthGuideV2Core.readings.QQQ.weekly.at(-1).volatility >= 30);
    if (halted) check((await text(".ev-focus .hero-value")) === "0% 禁开", "misleading finance headline");
    await tap("#btn-toggle-opt-a");
    check((await text(".scenario-note")).includes("模拟"), "scenario not labelled");
    check((await text(".ev-card")).includes("估算") && !(await p.locator('.ev-card [data-source="rounds"]').count()), "adjusted estimate labelled as a raw sample");
    await tap("#btn-toggle-opt-a");
    await tap("[data-rbp-asset=SMH]");
    await layout("RBP SMH");
    check((await text(".rbp-table")).includes("平均最大回撤") && (await text(".rbp-table")).includes("赔率 Ω"), "similar markets units");
    await tap("#odds-rbp summary");
    await layout("RBP evidence");
    await tap("[data-rbp-asset=NDX]");
    await ensure("#kelly-stage svg");
    const live = await text("#kelly-hud");
    for (const sc of ["option", "calm", "live"]) {
      await tap("[data-kelly-sc=" + sc + "]");
      await ensure("#kelly-stage svg");
      check(sc === "live" || live !== (await text("#kelly-hud")), "Kelly curve");
      await layout("Kelly " + sc);
    }
    await tap("#odds-kelly summary");
    check((await text("#odds-kelly")).includes("波动损耗"), "Kelly table");
    await layout("Kelly table");
    for (const i of [0, 1]) {
      await tap(".lens-card summary", i);
      await layout("valuation and volatility");
    }
    await fsChart("kelly", '[data-fs-ks="option"]');
    check(!replayRequests, "early replay download");
    await tap("[data-res-sub=history]");
    await ensure("#bt-stage svg");
    await aboveTabBar("#bt-stage");
    check(replayRequests === 1, "replay loading");
    check((await p.locator(".wf-bar").count()) === 71, "71 rounds");
    await tap("#odds-rounds summary");
    await layout("closed round differences");
    await tap("[data-recov-key]");
    await fsChart("wf");
    await fsChart("recov");
    await tab("market");
    await ensure("#trend-stage svg");
    await aboveTabBar("#trend-stage");
    check(await p.locator(".market-view .price-row").count() === 3, "quote list moved to market");
    await tap('.price-row[data-symbol="SMH"]');
    await ensure('[data-trend-sym="SMH"].is-active');
    for (const sym of ["QQQ", "^GSPC", "SMH"]) {
      await tap('[data-trend-sym="' + sym + '"]');
      for (const range of ["3m", "1y", "3y", "all"]) {
        await tap('[data-trend-rng="' + range + '"]');
        await ensure("#trend-stage svg");
        await layout(sym + " " + range);
        check(!!(await p.locator(".ref-cost").count()) === (privateMode && sym === "SMH"), "cost privacy");
        const expected = await p.evaluate(
          ({ sym, range }) => {
            const snap = window.wealthGuideV2Core,
              w = range === "3y" || range === "all";
            let arr =
              sym === "SMH"
                ? snap.semiconductor[w ? "history_weekly" : "history_daily"].map((r) => [r[0], r[w ? 6 : 1]])
                : snap.readings[sym][w ? "weekly" : "history"].map((r) => [r.date, r.price]);
            return arr.slice(-{ "3m": 65, "1y": sym === "SMH" ? 260 : 252, "3y": 156, all: arr.length }[range]);
          },
          { sym, range },
        );
        check(+(await loc("#trend-stage").getAttribute("aria-valuemax")) === expected.length, "missing samples");
        if (range === "1y" || range === "all") {
          await tap("#btn-fs-trend");
          await scrub(sym + "-" + range, expected);
          check(
            !!(await p.locator("#fs-chart-stage .ref-cost").count()) === (privateMode && sym === "SMH"),
            "expanded cost",
          );
          if (range === "all") {
            await tap('[data-fs-rng="3m"]');
            await tap('[data-fs-sym="QQQ"]');
            await scrub("new range");
          }
          await tap("#fs-chart-close");
          await settled();
        }
      }
    }
    await tab("research");
    await ensure("#bt-stage svg");
    check(replayRequests === 1, "duplicate replay request");
    await tap("[data-bt-rng=all]");
    await ensure("#bt-stage svg");
    await layout("40 years");
    await fsChart("bt", '[data-fs-bt="1y"]');
    await tap("[data-an-asset=SMH]");
    await tap('[data-an-win="250"]');
    await tap('[data-an-pick="1"]');
    await ensure("#an-stage svg");
    await layout("analogs");
    check(!(await text("#an-hud")).includes("胜率") && (await text(".caution-note")).includes("少量"), "sample label");
    await fsChart("analogs", "[data-fs-aa=NDX]");
    await tap("[data-res-sub=library]");
    await tap("#more-glossary");
    await tap("#sheet-body [data-tip-key]");
    await layout("terms");
    await sheetClose();
    await tab("today");
    for (const sub of ["semi", "v32", "journal"]) {
      await tap("button[data-detail=" + sub + "]");
      await ensure('#app-content[data-detail="' + sub + '"]');
      await layout(sub);
      await tap("#more-back");
    }
    if (width === 390 && !privateMode) {
      // Change a public quote only in this disposable browser context.
      await p.evaluate(() => {
        const q = wealthGuideV2Core.readings.QQQ;
        Object.assign(q.weekly.at(-1), { state: "持有不新开", vol_ok: true, volatility: 24, repair: false });
        Object.assign(q.financing_plan, { start: false, keep: true });
      });
      await tap('button[data-detail="v32"]');
      await tap('[data-v32-set="held"]');
      await tap("#more-back");
      check((await text("#brief-info")).includes("维持现有融资"), "hold-only action");
      await tap("#brief-info");
      check((await text("#sheet-body")).includes("现有融资记录"), "historic exposure labelled as new limit");
      await sheetClose();
      await p.evaluate(() => {
        const q = wealthGuideV2Core.readings.QQQ;
        Object.assign(q.weekly.at(-1), { state: "关", vol_ok: false, volatility: 30 });
        Object.assign(q.financing_plan, { keep: false, start: false });
      });
      await tab("today");
      check((await text("#brief-info")).includes("结清融资"), "repayment when held");
      await tap('button[data-detail="v32"]');
      await tap('[data-v32-set="flat"]');
      await tap("#more-back");
      check((await text("#brief-info")).includes("保留现货"), "no spot sale instruction");
      await tab("research");
      await tap("[data-res-sub=odds]");
      check((await text(".ev-focus .hero-value")) === "0% 禁开", "volatility threshold inclusive");
      const raw = await p.evaluate(() => {
        const xs = wealthGuideV2Core.readings.QQQ.margin.extended_replay.rounds
          .filter(r => r.status !== "open" && Number.isFinite(r.excess_vs_base)).map(r => r.excess_vs_base);
        const pos = xs.filter(n => n > 0), neg = xs.filter(n => n < 0);
        const sum = a => a.reduce((x, y) => x + y, 0);
        return { n: xs.length, wins: pos.length, win: (pos.length * 100 / xs.length).toFixed(1), omega: (-sum(pos) / sum(neg)).toFixed(2) };
      });
      check((await text(".ev-card")).includes(raw.win + "%") && (await text(".ev-card")).includes(raw.omega), "closed rounds matching");
      check((await text('[data-source="rounds"]')).includes(raw.wins + " 轮") && (await text(".ev-card")).includes(raw.n + " 轮"), "relative return context");
      await tap(".ev-detail summary");
      await tap('[data-anchor="odds-rounds"]');
      await ensure("#wf-stage svg");
      check((await text("#odds-rounds")).includes(raw.omega), "inconsistent historical Omega");
      await p.evaluate(() => {
        wealthGuideV2Core.vol_stress.series.vix.value = null;
        const qm = wealthGuideV2Core.qqqm_system;
        qm.weekly_lock.locked_regime_code = "R";
        qm.towers.odds_score = null;
        window.wealthMobileCharts = { ...window.wealthMobileCharts, returnDistribution: undefined };
      });
      await tap("[data-res-sub=odds]");
      check((await text(".return-density")).includes("曲线暂不可用"), "older chart script blocks research");
      const defense = await text('[data-card="qqqm"]');
      check(defense.includes("评分待核") && defense.includes("全期参考") && defense.includes("7 笔")
        && !defense.includes("中度回调"), "missing score must not select a conditional bucket");
      check((await p.locator(".lens-card").last().textContent()).includes("暂无期权波动率"), "missing VIX rendered as zero");
      await tap("[data-res-sub=library]");
      await tap('button[data-detail="journal"]');
      await tap("#more-back");
      await ensure("#more-glossary");
    }
    await tap("#btn-prefs");
    await tap("#set-theme-btn");
    check((await p.evaluate(() => document.documentElement.dataset.theme)) !== theme, "theme change");
    await tap("#set-theme-btn");
    check((await p.evaluate(() => document.documentElement.dataset.theme)) === theme, "theme restored");
    await layout("settings");
    await sheetClose();
    if (privateMode) {
      await tab("market");
      await tap("[data-trend-sym=SMH]");
      await tap("#btn-fs-trend");
      await ensure("#fs-chart-stage .ref-cost");
      await p.evaluate(() => wealthVault.lock("auto-lock-idle"));
      await settled();
      check(
        !(await p.locator(".ref-cost,#fs-chart-stage svg,.owner-vault-card").count()),
        "private DOM after lock",
      );
      check(
        await p.evaluate(
          () =>
            !JSON.stringify(localStorage).includes("UI sample") &&
            !JSON.stringify(localStorage).includes("Imported"),
        ),
        "plaintext",
      );
    } else await p.waitForFunction(() => wealthCloudSync.getStatus().syncState === "synced");
    await tab("research");
    for (const file of ["v32-causal-architecture", "qqqm-model"]) {
      // The directory must work even while the optional glossary is still downloading.
      let releaseGlossary;
      if (file === "v32-causal-architecture") {
        holdGlossary = new Promise((resolve) => { releaseGlossary = resolve; });
      }
      try {
        await tap('a[href$="' + file + '.html"]');
        await ensure(".wm-contents");
        await layout(file);
        await tap(".wm-contents");
        await ensure(".wm-index[open]");
        if (holdGlossary) check(glossaryPaused, "glossary request not held");
      } finally {
        releaseGlossary?.();
        holdGlossary = null;
      }
      await p.waitForLoadState("domcontentloaded");
      await tap(".wm-index .wm-done");
      await tap(".wm-back-btn");
      await ensure("#more-glossary");
    }
    check(privateMode ? auth === 1 && !guestPosts : !auth && guestPosts > 0, "outbound boundary");
    check(!issues.length, issues.join(";"));
    console.log("PASS", tag, { clicks, scrubs, checks, issues: issues.length });
    return true;
  } catch (e) {
    console.log(
      "FAIL",
      tag,
      step,
      lastAction,
      e.test ? e.message : e.name + " @" + (e.stack?.match(/test_mobile_ui.cjs:(\d+)/)?.[1] || "n/a"),
      issues.slice(0, 4),
    );
    return false;
  } finally {
    await ctx.close();
  }
  async function settleCloud() {
    await p.waitForFunction(() => wealthCloudSync.getStatus().adminState === "ready");
  }
};
(async () => {
  envelope = await createFixture();
  const b = await (wk ? webkit.launch() : chromium.launch(chrome ? { channel: "chrome" } : {}));
  try {
    const cases = sizes.flatMap(([w, h]) =>
      ["light", "dark"].flatMap((theme) => [false, true].map((priv) => [w, h, theme, priv])),
    );
    const selected = quick ? [cases[0], cases[3], cases[8]] : cases;
    let pass = 0;
    for (let i = 0; i < selected.length; i += 3) {
      const results = await Promise.all(selected.slice(i, i + 3).map((args) => testOne(b, ...args)));
      pass += results.filter(Boolean).length;
      if (results.every((r) => !r)) break;
    }
    console.log("TOTAL", pass, selected.length);
    if (pass !== selected.length) process.exitCode = 1;
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
