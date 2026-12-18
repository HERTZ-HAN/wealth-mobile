#!/usr/bin/env node
/**
 * 财富手机APP · 自动化脱敏同步与构建管线
 *
 * 职责：
 * 1. 从原桌面工作台（只读，绝不改动原桌面文件）拷贝核心量化引擎 JS/CSS、研报、大跌复盘、2027展望与两融测算；
 * 2. 对全部前端资源执行严格脱敏清洗（清除 SMH 个人成本/资产、家庭总资产、华西条款、本机端口 8765/18766、个人路径）；
 * 3. 为 4 个持仓/账本模块注入统一的端到端加密保险箱存储代理（window.wealthVault）与无刷新热切换钩子；
 * 4. 从本机最新 snapshot.js / v2-analogs-data.js 生成严格脱敏的公开版 data/snapshot-public.js 与 data/analogs-public.js；
 * 5. 自动生成所有独立子页面的手机端返回顶栏与相对路径修正。
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, "..");
const DESKTOP_ROOT = path.resolve(APP_ROOT, "..");
const V2_SRC = path.join(DESKTOP_ROOT, "导览V2信号");
const PUBLIC_DIR = path.join(APP_ROOT, "public");

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function replaceExact(content, target, replacement, label) {
  if (!content.includes(target)) {
    throw new Error(`[构建中止] 未命中预期代码片段（${label}），请核对上游源文件变更`);
  }
  return content.replace(target, replacement);
}

function replaceAllExact(content, target, replacement, label) {
  if (!content.includes(target)) {
    throw new Error(`[构建中止] 未命中预期代码片段（${label}），请核对上游源文件变更`);
  }
  return content.split(target).join(replacement);
}

/**
 * 1. 拷贝并脱敏核心 CSS
 */
function buildVendorCss() {
  const cssFiles = [
    "wealth-guide.css",
    "financing-workflow.css",
    "v2-dashboard.css",
    "v2-charts.css",
    "v3-backtest.css",
    "v2-research.css",
    "v2-ledger.css",
    "v2-margin.css",
    "v2-analogs.css",
    "v2-semi.css",
    "v2-qqqm.css",
    "v2-montecarlo.css",
    "v2-technicals.css",
    "v2-ic-memo.css",
    "v2-command-palette.css",
    "v2-ambient.css",
  ];
  const destDir = path.join(PUBLIC_DIR, "css", "vendor");
  ensureDir(destDir);
  for (const name of cssFiles) {
    const src = path.join(V2_SRC, name);
    const dst = path.join(destDir, name);
    if (name === "wealth-guide.css") {
      const cleaned = fs.readFileSync(src, "utf8").replaceAll(".huaxi-credit-panel", ".broker-credit-panel");
      fs.writeFileSync(dst, cleaned, "utf8");
    } else {
      fs.copyFileSync(src, dst);
    }
  }
  console.log(`✓ 已同步 ${cssFiles.length} 个核心样式表`);
}

/**
 * 2. 拷贝、脱敏并注入保险箱挂钩的核心 JS 模块
 */
function buildVendorJs() {
  const destDir = path.join(PUBLIC_DIR, "js", "vendor");
  ensureDir(destDir);

  // 直接复用的纯公开计算/可视化模块（无任何个人持仓）
  const purePublicFiles = [
    "v2-mock-data.js",
    "v2-charts.js",
    "v3-backtest.js",
    "v2-ledger.js",
    "v2-margin.js",
    "v2-research.js",
    "v2-glossary.js",
  ];
  for (const name of purePublicFiles) {
    fs.copyFileSync(path.join(V2_SRC, name), path.join(destDir, name));
  }

  // (a) v2-technicals.js：清理注释里的个人成本区间示例
  {
    let code = fs.readFileSync(path.join(V2_SRC, "v2-technicals.js"), "utf8");
    code = replaceExact(
      code,
      "防 $620-$634 式右肩追高",
      "防情绪高位右肩追高",
      "v2-technicals.js 注释脱敏"
    );
    fs.writeFileSync(path.join(destDir, "v2-technicals.js"), code, "utf8");
  }

  // (b) v2-ambient.js：清理彩蛋里的个人解套成本
  {
    let code = fs.readFileSync(path.join(V2_SRC, "v2-ambient.js"), "utf8");
    code = replaceExact(code, '"7个月解套 $620!"', '"突破前高主升!"', "v2-ambient.js 彩蛋1");
    code = replaceExact(
      code,
      "SMH 连站 3 日 MA20 后快速收复 $620 成本线！",
      "SMH 连站 3 日 MA20 后重回上行通道！",
      "v2-ambient.js 彩蛋2"
    );
    code = replaceExact(code, '"冲击 $620"', '"冲击前高"', "v2-ambient.js 彩蛋3");
    fs.writeFileSync(path.join(destDir, "v2-ambient.js"), code, "utf8");
  }

  // (c) v2-montecarlo.js：移除硬编码 620 成本线，改为动态跟随当前价或已解锁个人成本
  {
    let code = fs.readFileSync(path.join(V2_SRC, "v2-montecarlo.js"), "utf8");
    code = replaceExact(
      code,
      ': [{id: "cost", label: "持仓成本回本线", price: 620}];',
      ': [{id: "cost", label: (window.wealthVault?.isUnlocked?.() ? "持仓成本回本线" : "演示参考线 (+15%)"), price: Math.round((Number(semiData?.metrics?.close) || 400) * 1.15)}];',
      "v2-montecarlo.js 默认参考价脱敏"
    );
    fs.writeFileSync(path.join(destDir, "v2-montecarlo.js"), code, "utf8");
  }

  // (d) v2-analogs.js：静态数据路径改为 ./data/analogs-public.js
  {
    let code = fs.readFileSync(path.join(V2_SRC, "v2-analogs.js"), "utf8");
    code = replaceExact(
      code,
      's.src = "导览V2信号/v2-analogs-data.js?t=" + Date.now();',
      's.src = "./data/analogs-public.js?t=" + Date.now();',
      "v2-analogs.js 公开数据路径"
    );
    fs.writeFileSync(path.join(destDir, "v2-analogs.js"), code, "utf8");
  }

  // (e) v2-dashboard.js：
  //     1. 快照路径改为 ./data/snapshot-public.js；
  //     2. 手机云端版按 valid_until（下一美股收盘确认点）判定过期，避免云端定时采集间隔超 75 分钟误锁界面；
  //     3. 暴露 window.__wealthCurrentSnapshot 与热重绘接口供保险箱解锁/锁定瞬时切换。
  {
    let code = fs.readFileSync(path.join(V2_SRC, "v2-dashboard.js"), "utf8");
    code = replaceExact(
      code,
      'script.src = "../../Library/Application%20Support/WealthGuideV2/snapshot.js?t=" + Date.now();',
      'script.src = "./data/snapshot-public.js?t=" + Date.now();',
      "v2-dashboard.js 公开快照路径"
    );
    code = replaceExact(
      code,
      `    const stale = snapshotUnavailable || !helpers?.isSnapshotFresh(snapshot);`,
      `    const cloudValidUntil = Date.parse(snapshot?.valid_until || "");
    const cloudStale = !snapshot || Boolean(snapshot.error) || (Number.isFinite(cloudValidUntil) ? Date.now() > cloudValidUntil + 3 * 3600_000 : !helpers?.isSnapshotFresh(snapshot));
    const stale = snapshotUnavailable || cloudStale;`,
      "v2-dashboard.js 适配云端采集时效判定"
    );
    code = replaceExact(
      code,
      `    const semiLocked = locked || !helpers?.freshTime(semi?.checked) || !semi?.as_of ||
      semi.as_of !== qqq?.close?.date || semi.error || !semi.signal || !semi.metrics;`,
      `    const semiLocked = Boolean(usingFallback || !semi?.as_of || semi.error || !semi.signal || !semi.metrics);`,
      "v2-dashboard.js 避免云端间隔误锁半导体信号灯"
    );
    code = replaceExact(
      code,
      `      if (loaded && window.wealthGuideV2) {
        snapshot = window.wealthGuideV2;
        snapshotUnavailable = false;
        usingFallback = false;
      }`,
      `      if (loaded && window.wealthGuideV2) {
        snapshot = window.wealthGuideV2;
        window.__wealthCurrentSnapshot = snapshot;
        snapshotUnavailable = false;
        usingFallback = false;
      }`,
      "v2-dashboard.js 保留当前公开快照只读引用"
    );
    code = replaceExact(
      code,
      "window.reloadWealthSnapshot = load;",
      `window.reloadWealthSnapshot = load;
  window.rerenderWealthWorkbench = () => {
    historyKey = undefined;
    researchKey = undefined;
    marginKey = undefined;
    semiKey = undefined;
    qqqmKey = undefined;
    techKey = undefined;
    render();
  };`,
      "v2-dashboard.js 热重绘接口"
    );
    fs.writeFileSync(path.join(destDir, "v2-dashboard.js"), code, "utf8");
  }

  // (f) financing-workflow.js：
  //     1. 移除 localhost:18766 触发，改为云端公开快照拉取刷新；
  //     2. 账户 A 存储接入 window.wealthVault（透明版使用内存沙盒，完整版使用加密内存保险箱）；
  //     3. 监听 wealth-vault-changed 事件实时无刷新切换状态；
  //     4. 适配手机端底部 Tab 路由协同。
  {
    let code = fs.readFileSync(path.join(V2_SRC, "financing-workflow.js"), "utf8");
    code = replaceExact(
      code,
      'const REFRESH_TRIGGER_URL = "http://localhost:18766";',
      'const REFRESH_TRIGGER_URL = null; // 手机正式版使用公网 HTTPS 快照自动更新',
      "financing-workflow.js 移除本机端口"
    );
    code = replaceExact(
      code,
      `  const read = key => {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  };`,
      `  const read = key => {
    try {
      const raw = window.wealthVault ? window.wealthVault.getItem(key) : localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  };`,
      "financing-workflow.js 读取接入保险箱"
    );
    code = replaceExact(
      code,
      `  function persist() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(saved));
      byId("storage-note").hidden = true;
    } catch {
      byId("storage-note").hidden = false;
    }
  }`,
      `  function persist() {
    try {
      if (window.wealthVault) window.wealthVault.setItem(storageKey, JSON.stringify(saved));
      else localStorage.setItem(storageKey, JSON.stringify(saved));
      byId("storage-note").hidden = true;
    } catch {
      byId("storage-note").hidden = false;
    }
  }`,
      "financing-workflow.js 写入接入保险箱"
    );
    code = replaceExact(
      code,
      `  const previous = read("wealth-guide-financing-round.v1");`,
      `  const previous = null; // 手机正式版统一使用 V3.2 结构`,
      "financing-workflow.js 清理旧版记录提示"
    );
    code = replaceExact(
      code,
      `    set("position-note", position.status === "held" && position.cap > 0 ? "本轮记录开仓档位 " + percent(position.cap)
      : position.status === "unknown" ? "请先确认所选标的的实际融资状态。" : "本机手动确认");`,
      `    const vaultUnlocked = Boolean(window.wealthVault?.isUnlocked?.());
    set("position-note", !vaultUnlocked
      ? "可点上方按钮模拟不同融资状态下的本周操作"
      : position.status === "held" && position.cap > 0 ? "我的完整账户 · 本轮开仓档位 " + percent(position.cap)
      : position.status === "unknown" ? "已解锁完整版 · 请确认所选标的的实际融资状态。" : "我的完整账户 · 加密同步保存");`,
      "financing-workflow.js 状态提示区分透明版与完整版"
    );
    code = replaceExact(
      code,
      `  function setTriggerBadge(ready) {
    if (!triggerBadge) return;
    triggerBadge.textContent = ready ? "一键采集就绪" : "未启本地触发器";
    triggerBadge.className = "chip " + (ready ? "ok" : "warn");
    if (installHint) installHint.hidden = ready;
  }

  async function probeTriggerServer() {
    if (!triggerBadge) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      const res = await fetch(REFRESH_TRIGGER_URL + "/health", {cache: "no-store", signal: controller.signal});
      setTriggerBadge(res.ok);
    } catch {
      setTriggerBadge(false);
    } finally {
      clearTimeout(timer);
    }
  }`,
      `  function setTriggerBadge(ready) {
    if (!triggerBadge) return;
    triggerBadge.textContent = ready ? "云端自动同步" : "离线缓存模式";
    triggerBadge.className = "chip " + (ready ? "ok" : "warn");
    if (installHint) installHint.hidden = true;
  }

  async function probeTriggerServer() {
    if (!triggerBadge) return;
    setTriggerBadge(navigator.onLine !== false);
  }`,
      "financing-workflow.js 云端在线状态检测"
    );
    code = replaceExact(
      code,
      `      let triggered = false;
      try {
        const res = await fetch(REFRESH_TRIGGER_URL + "/refresh", {
          method: "POST",
          cache: "no-store",
          signal: controller.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 202 || data?.status === "running") {
          setTriggerBadge(true);
          refreshLabel.textContent = "等待采集完成…";
          triggered = await waitForRefreshDone(deadline);
        } else if (res.ok && data?.ok === true && data.last_ok === true && !data.snapshot_error) {
          triggered = true;
          setTriggerBadge(true);
        }
      } catch {
        setTriggerBadge(false);
      } finally {
        clearTimeout(timer);
      }
      window.reloadWealthSnapshot?.(true);
      refreshBtn.classList.remove("is-loading");
      refreshBtn.disabled = false;
      if (triggered) {
        refreshBtn.classList.add("is-ok");
        refreshLabel.textContent = "美股核心数据已更新，场内报价另核";
      } else {
        refreshLabel.textContent = "未完成 · 核对来源及服务";
        if (schedulePopover) schedulePopover.open = true;
      }`,
      `      let triggered = false;
      try {
        const res = await fetch("./data/snapshot-public.js?t=" + Date.now(), {
          cache: "no-store",
          signal: controller.signal,
        });
        triggered = res.ok;
        setTriggerBadge(triggered);
      } catch {
        setTriggerBadge(false);
      } finally {
        clearTimeout(timer);
      }
      window.reloadWealthSnapshot?.(true);
      refreshBtn.classList.remove("is-loading");
      refreshBtn.disabled = false;
      if (triggered) {
        refreshBtn.classList.add("is-ok");
        refreshLabel.textContent = "已拉取云端最新快照";
      } else {
        refreshLabel.textContent = "网络不可用 · 已用缓存";
      }`,
      "financing-workflow.js 云端拉取刷新"
    );
    code = replaceExact(
      code,
      `  window.renderFinancingWorkflow = (market, stale, timing = {}) => {
    live = {market, stale: Boolean(stale), timing};
    if (!activeExample) paint();
  };`,
      `  window.renderFinancingWorkflow = (market, stale, timing = {}) => {
    live = {market, stale: Boolean(stale), timing};
    if (!activeExample) paint();
  };
  window.reloadFinancingVaultState = () => {
    saved = sanitizeStorage(read(storageKey));
    if (!activeExample) picker.value = saved.symbol;
    renderJournal();
    paint();
  };
  window.addEventListener("wealth-vault-changed", () => {
    window.reloadFinancingVaultState();
  });`,
      "financing-workflow.js 保险箱热切换事件"
    );
    code = replaceExact(
      code,
      `  window.switchWealthWorkspaceTab = view;`,
      `  window.switchWealthWorkspaceTab = view;
  window.addEventListener("wealth-mobile-tab-sync", (ev) => {
    const t = ev?.detail?.tab;
    if (t && Object.hasOwn(sections, t)) {
      expanded = false;
      view(t, null);
    }
  });`,
      "financing-workflow.js 手机底栏联动"
    );
    fs.writeFileSync(path.join(destDir, "financing-workflow.js"), code, "utf8");
  }

  // (g) v2-semi.js：彻底清除 230000/175000/36000/620 个人默认持仓 + 禁用 18766 本机提醒 + 接入保险箱双模式
  {
    let code = fs.readFileSync(path.join(V2_SRC, "v2-semi.js"), "utf8");
    code = replaceExact(
      code,
      `  const DEFAULT_PROFILE = {
    schemaVersion: PROFILE_SCHEMA,
    familyTotalWealth: 230000, // 人民币+美元全家庭可投资总资产折美元示例（SMH 占全家庭总资产 ~15.7%）
    totalEquity: 175000,        // 港美股美元账户总权益示例（约 17–18 万美元；原买入占比 ~27.7%，现值占比 ~20.6%）
    smhValue: 36000,
    smhAvgCost: 620,
    targetWeight: 15,
    corridorHigh: 25,
    taxRegime: "hk_cn_20", // hk_cn_20, hk_cn_20_carry, us_std, us_high, non_us
    ytdRealizedGain: 0,
    lastLossSellDate: "",
    useCustom: false,
  };`,
      `  const DEFAULT_PROFILE = {
    schemaVersion: PROFILE_SCHEMA,
    familyTotalWealth: 100000, // 透明演示模板：标准 $100,000 模拟总资产（不含任何真实持仓）
    totalEquity: 100000,       // 透明演示模板：标准 $100,000 模拟现货账户
    smhValue: 15000,           // 透明演示模板：15% 标准目标权重示例
    smhAvgCost: 0,             // 0 表示自动按当前市场参考价演示，绝不内置个人成本
    targetWeight: 15,
    corridorHigh: 25,
    taxRegime: "non_us",
    ytdRealizedGain: 0,
    lastLossSellDate: "",
    useCustom: false,
  };`,
      "v2-semi.js DEFAULT_PROFILE 彻底脱敏"
    );
    code = replaceExact(
      code,
      `      const raw = window.localStorage?.getItem(STORAGE_KEY);`,
      `      const raw = window.wealthVault ? window.wealthVault.getItem(STORAGE_KEY) : window.localStorage?.getItem(STORAGE_KEY);`,
      "v2-semi.js 读取接入保险箱"
    );
    code = replaceExact(
      code,
      `      window.localStorage?.setItem(STORAGE_KEY, JSON.stringify(p));`,
      `      if (window.wealthVault) window.wealthVault.setItem(STORAGE_KEY, JSON.stringify(p));
      else window.localStorage?.setItem(STORAGE_KEY, JSON.stringify(p));`,
      "v2-semi.js 写入接入保险箱"
    );
    code = replaceExact(
      code,
      `        \`<span>卖点1 <b>$\${Math.round(plan.priceMap.sell1)}</b> · 成本 <b>$\${Math.round(plan.priceMap.cost)}</b></span>\`,`,
      `        window.wealthVault?.isUnlocked?.()
          ? \`<span>卖点1 <b>$\${Math.round(plan.priceMap.sell1)}</b> · 成本 <b>$\${Math.round(plan.priceMap.cost)}</b></span>\`
          : \`<span>卖点1 <b>$\${Math.round(plan.priceMap.sell1)}</b> · MA200 <b>$\${Math.round(plan.priceMap.ma200)}</b></span>\`,`,
      "v2-semi.js 首页脉冲透明版隐藏成本字样"
    );
    code = replaceExact(
      code,
      `      {label: "你的成本", price: pm.cost, cls: "is-cost"},`,
      `      {label: window.wealthVault?.isUnlocked?.() ? "你的成本" : "演示参考", price: pm.cost, cls: "is-cost"},`,
      "v2-semi.js 标尺标签区分透明版与完整版"
    );
    code = replaceExact(
      code,
      `        <span><i style="background:#eab308"></i>你的持仓成本</span>`,
      `        <span><i style="background:#eab308"></i>\${window.wealthVault?.isUnlocked?.() ? "你的持仓成本" : "演示参考线"}</span>`,
      "v2-semi.js 图例标签区分透明版与完整版"
    );
    code = replaceExact(
      code,
      `      avg_cost: profile.smhAvgCost || 620,`,
      `      avg_cost: profile.smhAvgCost || Math.round(m.close || 400),`,
      "v2-semi.js 清理 alerts 620"
    );
    code = replaceExact(
      code,
      `    const alertSectionHtml = \``,
      `    const alertSectionHtml = ""; const _desktopOnlyAlertSection = \``,
      "v2-semi.js 隐藏仅限Mac本机的18766哨兵面板"
    );
    code = replaceExact(
      code,
      `严禁投入新资金追涨（杜绝 $620 式山顶站岗）`,
      `严禁投入新资金追涨（杜绝情绪过热山顶站岗）`,
      "v2-semi.js 清理追高文案中的 620"
    );
    code = replaceExact(
      code,
      `          <strong>本机持仓结论：</strong>\${plan.headline}`,
      `          <strong>\${window.wealthVault?.isUnlocked?.() ? "个人持仓结论（完整版）：" : "模型参考结论（示例仓位）："}</strong>\${plan.headline}`,
      "v2-semi.js 持仓结论标题区分模式"
    );
    code = replaceExact(
      code,
      `    const ALERT_API_BASE = "http://localhost:18766";`,
      `    const ALERT_API_BASE = ""; // 手机端已禁用本机 18766 通知接口`,
      "v2-semi.js 移除 18766 地址"
    );
    code = replaceExact(
      code,
      `        avg_cost: Number(profile.smhAvgCost) || 620,`,
      `        avg_cost: Number(profile.smhAvgCost) || Math.round(m.close || 400),`,
      "v2-semi.js 清理保存告警时的 620"
    );
    code = replaceExact(
      code,
      `        setAlMsg("无法连接本机提醒服务（18766）", true);`,
      `        setAlMsg("桌面推送服务仅在 Mac 本机可用", true);`,
      "v2-semi.js 清理 18766 错误文案"
    );
    code = replaceExact(
      code,
      `  window.renderSemiconductorLighthouse = renderSemiconductorModule;`,
      `  let _lastSemiArgs = null;
  window.renderSemiconductorLighthouse = (container, semiData) => {
    _lastSemiArgs = [container, semiData];
    return renderSemiconductorModule(container, semiData);
  };
  window.addEventListener?.("wealth-vault-changed", () => {
    if (_lastSemiArgs) {
      if (_lastSemiArgs[0]?.dataset) _lastSemiArgs[0].dataset.semiRenderedKey = "";
      renderSemiconductorModule(_lastSemiArgs[0], _lastSemiArgs[1]);
    }
  });`,
      "v2-semi.js 保险箱解锁锁定热重绘"
    );
    fs.writeFileSync(path.join(destDir, "v2-semi.js"), code, "utf8");
  }

  // (h) v2-qqqm.js：接入保险箱内存隔离适配器，杜绝明文落盘 IndexedDB，且解锁/锁定时无刷新热切换
  {
    let code = fs.readFileSync(path.join(V2_SRC, "v2-qqqm.js"), "utf8");
    code = replaceExact(
      code,
      `    const fallbackMain = createBookRecord({ id: "b_main", name: "主账本 · 美元 QQQM", market: "qqqm_usd", amount: 20000 });`,
      `    const fallbackMain = createBookRecord({ id: "b_main", name: window.wealthVault?.isUnlocked?.() ? "主账本 · 美元 QQQM" : "演示账本 · 美元 QQQM", market: "qqqm_usd", amount: 10000 });`,
      "v2-qqqm.js 透明演示账本初始化"
    );
    code = replaceExact(
      code,
      `      const rawV4 = localStorage.getItem(STORAGE_KEY_V4);`,
      `      const rawV4 = window.wealthVault ? window.wealthVault.getItem(STORAGE_KEY_V4) : localStorage.getItem(STORAGE_KEY_V4);`,
      "v2-qqqm.js 读取 v4 接入保险箱"
    );
    code = replaceExact(
      code,
      `      const rawV3 = localStorage.getItem(STORAGE_KEY_V3_LEGACY);`,
      `      const rawV3 = window.wealthVault ? null : localStorage.getItem(STORAGE_KEY_V3_LEGACY);`,
      "v2-qqqm.js 禁用未加密旧键读取 v3"
    );
    code = replaceExact(
      code,
      `      const rawV2 = localStorage.getItem(STORAGE_KEY_V2_LEGACY);`,
      `      const rawV2 = window.wealthVault ? null : localStorage.getItem(STORAGE_KEY_V2_LEGACY);`,
      "v2-qqqm.js 禁用未加密旧键读取 v2"
    );
    code = replaceExact(
      code,
      `    const hasIdb = typeof window !== "undefined" && window.indexedDB && typeof window.indexedDB.open === "function";`,
      `    const hasIdb = !(typeof window !== "undefined" && window.wealthVault) && typeof window !== "undefined" && window.indexedDB && typeof window.indexedDB.open === "function";`,
      "v2-qqqm.js 手机版启用保险箱托管同步事务适配器"
    );
    code = replaceExact(
      code,
      `        localStorage.setItem(STORAGE_KEY_V4, JSON.stringify({
          version: 4,
          activeBookId: st.activeBookId,
          bookOrder: st.bookOrder,
          books: st.books,
          deletedBookIds: [],
          ui: st.ui,
        }));`,
      `        const serialized = JSON.stringify({
          version: 4,
          activeBookId: st.activeBookId,
          bookOrder: st.bookOrder,
          books: st.books,
          deletedBookIds: [],
          ui: st.ui,
        });
        if (window.wealthVault) window.wealthVault.setItem(STORAGE_KEY_V4, serialized);
        else localStorage.setItem(STORAGE_KEY_V4, serialized);`,
      "v2-qqqm.js 写入接入保险箱"
    );
    code = replaceExact(
      code,
      `  window.renderQqqmSystem = renderQqqmSystem;`,
      `  window.renderQqqmSystem = renderQqqmSystem;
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
  });`,
      "v2-qqqm.js 保险箱热切换重载"
    );
    fs.writeFileSync(path.join(destDir, "v2-qqqm.js"), code, "utf8");
  }

  // (i) v2-ic-memo.js：决策日志接入保险箱 + 热重载
  {
    let code = fs.readFileSync(path.join(V2_SRC, "v2-ic-memo.js"), "utf8");
    code = replaceExact(
      code,
      `      const raw = localStorage.getItem(JOURNAL_STORAGE_KEY);`,
      `      const raw = window.wealthVault ? window.wealthVault.getItem(JOURNAL_STORAGE_KEY) : localStorage.getItem(JOURNAL_STORAGE_KEY);`,
      "v2-ic-memo.js 决策日志读取接入保险箱"
    );
    code = replaceExact(
      code,
      `      localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(list));`,
      `      if (window.wealthVault) window.wealthVault.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(list));
      else localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(list));`,
      "v2-ic-memo.js 决策日志写入接入保险箱"
    );
    code = replaceExact(
      code,
      `  window.renderDecisionJournal = renderDecisionJournal;`,
      `  window.renderDecisionJournal = renderDecisionJournal;
  window.addEventListener("wealth-vault-changed", () => {
    const snap = window.__wealthCurrentSnapshot || window.wealthGuideV2;
    if (!snap) return;
    const jHost = document.getElementById("v2-decision-journal-root");
    const rHost = document.getElementById("home-ev-radar");
    if (jHost) renderDecisionJournal(jHost, snap);
    if (rHost) renderHomeEvRadar(rHost, snap);
  });`,
      "v2-ic-memo.js 保险箱热切换重绘"
    );
    fs.writeFileSync(path.join(destDir, "v2-ic-memo.js"), code, "utf8");
  }

  // (j) v2-command-palette.js：清理 $620 和华西信用账户入口，替换为「个人加密保险箱」快捷命令
  {
    let code = fs.readFileSync(path.join(V2_SRC, "v2-command-palette.js"), "utf8");
    code = replaceExact(code, '"测算", "计算器", "华西", "资产",', '"测算", "计算器", "保险箱", "解锁",', "v2-command-palette.js 词典脱敏");
    code = replaceExact(
      code,
      `subtitle: "平稳分块自举推演涨回成本价（$620）曾触达率与期末留存率，含保守折价 −4%/年 压力档与 CVaR95 二次回踩",
        keywords: ["蒙特卡洛", "回本概率", "多久回本", "smh回本", "620", "成本线", "平行宇宙", "概率锥", "深跌同态", "站稳", "smhmc", "huibengailv"],`,
      `subtitle: "平稳分块自举推演涨回目标/成本价曾触达率与期末留存率，含保守折价 −4%/年 压力档与 CVaR95 二次回踩",
        keywords: ["蒙特卡洛", "回本概率", "多久回本", "smh回本", "成本线", "平行宇宙", "概率锥", "深跌同态", "站稳", "smhmc", "huibengailv"],`,
      "v2-command-palette.js 蒙特卡洛脱敏"
    );
    code = replaceExact(
      code,
      `      {
        id: "mod-huaxi-credit",
        category: "账户与工具",
        tag: "实盘账户",
        priority: 87,
        title: "华西信用账户与本机资产看板",
        subtitle: "查看本机授权信用账户实时担保、持仓市值与资产总览",
        keywords: ["华西", "信用账户", "资产", "实盘", "看板", "huaxi", "zichan", "zhanghu"],
        href: isCalcPage ? "财富工具导览.html#huaxi-credit" : null,
        tab: "review",
        target: "#huaxi-credit",
      },`,
      `      {
        id: "mod-personal-vault",
        category: "账户与工具",
        tag: "隐私保险箱",
        priority: 95,
        title: "个人加密保险箱（解锁 / 锁定完整持仓）",
        subtitle: "输入主密码在本地内存解密你的个人持仓、成本价、QQQM 账本与决策日志",
        keywords: ["保险箱", "密码", "解锁", "完整版", "透明版", "隐私", "持仓", "vault", "unlock"],
        action: "openVaultModal",
      },`,
      "v2-command-palette.js 替换华西入口为保险箱入口"
    );
    // 映射命令面板中的所有子页面相对路径至手机版结构
    code = code
      .replaceAll('"财富工具导览.html#', '"../index.html#')
      .replaceAll('"两融测算.html#calc"', '"./pages/calc.html#calc"')
      .replaceAll('"QQQM智能建仓系统.html"', 'isCalcPage ? "../index.html#qqqm-builder" : "#qqqm-builder"')
      .replaceAll('"QQQM现货正股买点量化与机器学习建模研报.html"', 'isCalcPage ? "./reports/qqqm-model.html" : "./pages/reports/qqqm-model.html"')
      .replaceAll('"投行股市预测准确率回测与QQQ半导体2027展望.html"', 'isCalcPage ? "./reports/ib-2027-accuracy.html" : "./pages/reports/ib-2027-accuracy.html"')
      .replaceAll('"V3.2超额收益规律与后市展望.html"', 'isCalcPage ? "./reports/v32-excess-outlook.html" : "./pages/reports/v32-excess-outlook.html"')
      .replaceAll('"V3.2深层因果架构与全局定位研报.html"', 'isCalcPage ? "./reports/v32-causal-architecture.html" : "./pages/reports/v32-causal-architecture.html"')
      .replaceAll('"SMH半导体信号灯深度回测研报.html"', 'isCalcPage ? "./reports/smh-lighthouse.html" : "./pages/reports/smh-lighthouse.html"')
      .replaceAll('"V3.2五大前沿量化课题实证研报.html"', 'isCalcPage ? "./reports/v32-frontier.html" : "./pages/reports/v32-frontier.html"');
    code = replaceExact(
      code,
      `    if (item.action === "openSemiBrief" && typeof window.openSemiWeeklyBrief === "function") {
      window.openSemiWeeklyBrief();
      return;
    }`,
      `    if (item.action === "openSemiBrief" && typeof window.openSemiWeeklyBrief === "function") {
      window.openSemiWeeklyBrief();
      return;
    }
    if (item.action === "openVaultModal" && typeof window.openWealthVaultModal === "function") {
      window.openWealthVaultModal();
      return;
    }`,
      "v2-command-palette.js 支持打开保险箱弹窗"
    );
    code = replaceExact(
      code,
      'title: "立即触发本机刷新最新行情与双灯",',
      'title: "立即拉取云端最新行情与双灯",',
      "v2-command-palette.js 刷新文案适配手机端"
    );
    fs.writeFileSync(path.join(destDir, "v2-command-palette.js"), code, "utf8");
  }

  console.log("✓ 已完成 17 个核心 JS 模块的同步、脱敏与保险箱挂钩注入");
}

/**
 * 3. 构建严格脱敏的公开版行情快照与历史拟合数据
 */
function buildPublicSnapshots() {
  const dataDir = path.join(PUBLIC_DIR, "data");
  ensureDir(dataDir);

  const srcSnapshot = path.join(os.homedir(), "Library/Application Support/WealthGuideV2/snapshot.js");
  if (fs.existsSync(srcSnapshot)) {
    const raw = fs.readFileSync(srcSnapshot, "utf8");
    const idx = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (idx < 0 || end <= idx) throw new Error("本机 snapshot.js 格式无法解析");
    const data = JSON.parse(raw.slice(idx, end + 1));

    // 关键脱敏：彻底删除 semiconductor.alerts（含个人持仓成本预警与提醒历史）
    if (data.semiconductor && typeof data.semiconductor === "object") {
      delete data.semiconductor.alerts;
    }
    data.public_mode = true;
    data.sanitized_at = new Date().toISOString();

    const outJs = "window.wealthGuideV2 = " + JSON.stringify(data) + ";\n";
    fs.writeFileSync(path.join(dataDir, "snapshot-public.js"), outJs, "utf8");
    console.log(`✓ 已生成严格脱敏公开快照 data/snapshot-public.js (${(outJs.length / 1024 / 1024).toFixed(2)} MB)`);
  } else {
    console.warn("⚠ 未发现本机 snapshot.js，将跳过快照同步（请运行 collector/refresh_public.py 生成）");
  }

  const srcAnalogs = path.join(V2_SRC, "v2-analogs-data.js");
  if (fs.existsSync(srcAnalogs)) {
    fs.copyFileSync(srcAnalogs, path.join(dataDir, "analogs-public.js"));
    console.log("✓ 已同步公开历史韵律拟合数据 data/analogs-public.js");
  }

  const vaultPath = path.join(dataDir, "vault.enc.json");
  if (!fs.existsSync(vaultPath)) {
    const placeholder = {
      format: "wealth-vault-enc-v1",
      configured: false,
      note: "尚未绑定个人加密保险箱。请在 Mac 运行 sync_personal_vault.command 或直接在手机 App 内新建加密保险箱。",
    };
    fs.writeFileSync(vaultPath, JSON.stringify(placeholder, null, 2) + "\n", "utf8");
    console.log("✓ 已初始化空的保险箱占位文件 data/vault.enc.json（不含任何个人信息）");
  }
}

/**
 * 为独立子页面注入移动端适配视口与原生返回顶部栏
 */
function injectMobileBackBar(html, backHref, titleLabel) {
  const barCss = `
<style id="wm-subpage-bar-style">
.wm-back-bar{position:sticky;top:0;z-index:9999;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:calc(env(safe-area-inset-top,0px) + 10px) 14px 10px;background:rgba(11,17,23,.92);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border-bottom:1px solid rgba(255,255,255,.1);color:#f3f6f9;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;font-size:14px}
.wm-back-btn{display:inline-flex;align-items:center;gap:5px;padding:6px 12px;border-radius:999px;background:rgba(20,184,166,.18);border:1px solid rgba(45,212,191,.35);color:#5eead4!important;text-decoration:none!important;font-weight:600;font-size:13px;white-space:nowrap}
.wm-back-title{font-weight:600;font-size:13px;color:rgba(243,246,249,.86);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
html,body{max-width:100vw;overflow-x:hidden}
table{display:block;max-width:100%;overflow-x:auto;-webkit-overflow-scrolling:touch}
</style>`;
  const barHtml = `<div class="wm-back-bar"><a class="wm-back-btn" href="${backHref}">‹ 返回财富工作台</a><span class="wm-back-title">${titleLabel}</span></div>`;
  let out = html;
  if (!/viewport-fit=cover/.test(out)) {
    out = out.replace(/<meta\s+name="viewport"[^>]*>/i, '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">');
  }
  out = out.replace(/<\/head>/i, `${barCss}\n</head>`);
  out = out.replace(/<body([^>]*)>/i, `<body$1>\n${barHtml}`);
  return out;
}

/**
 * 4. 同步并脱敏子页面（两融测算、6 份专题研报、大跌复盘、2027 投行展望）
 */
function buildSubPages() {
  const pagesDir = path.join(PUBLIC_DIR, "pages");
  const reportsDir = path.join(pagesDir, "reports");
  const reviewDir = path.join(pagesDir, "review");
  const outlookDir = path.join(pagesDir, "outlook2027");
  ensureDir(reportsDir);
  ensureDir(reviewDir);
  ensureDir(outlookDir);

  // (a) 脱敏版两融测算器
  {
    let html = fs.readFileSync(path.join(DESKTOP_ROOT, "两融测算.html"), "utf8");
    html = html
      .replaceAll('href="导览V2信号/', 'href="../css/vendor/')
      .replaceAll('src="导览V2信号/', 'src="../js/vendor/');
    html = replaceExact(
      html,
      "<h2>你账户的条款（华西证券，App、公告和经理消息）</h2>",
      "<h2>通用券商两融参考条款（以各自开户券商合同为准）</h2>",
      "两融测算.html 脱敏券商标题"
    );
    html = replaceExact(
      html,
      "<tr><td>佣金</td><td>ETF 万 0.45（两个账户）。普通账户对账单显示单笔最低 5 元，信用账户还没有成交可核对</td><td>单笔约 11 万元以上才按万 0.45。每年 5 笔也就几十元，佣金不是主要成本，溢价才是</td></tr>",
      "<tr><td>交易佣金</td><td>一般 ETF 场内佣金在万 0.5–万 1 左右（具体以开户券商费率表与最低收费规则为准）</td><td>低频周检策略下佣金占比极低，核心摩擦成本来自场内溢价与融资利息</td></tr>",
      "两融测算.html 脱敏个人佣金"
    );
    html = replaceExact(
      html,
      "（具体以华西 App 公示为准）",
      "（具体以各自开户券商 App 公示为准）",
      "两融测算.html 脱敏华西App字样"
    );
    // 清理页面内指向桌面端两融研究目录的死链
    html = html.replace(/href="两融策略研究\/[^"]*"/g, 'href="../index.html#tab-market"');
    html = injectMobileBackBar(html, "../index.html#tab-more", "两融担保与压力测算器");
    fs.writeFileSync(path.join(pagesDir, "calc.html"), html, "utf8");
  }

  // (b) 6 份核心深度量化专题研报
  const reportList = [
    ["qqqm-model.html", "QQQM现货正股买点量化与机器学习建模研报.html", "QQQM 买点量化建模研报"],
    ["ib-2027-accuracy.html", "投行股市预测准确率回测与QQQ半导体2027展望.html", "投行预测回测与2027展望"],
    ["smh-lighthouse.html", "SMH半导体信号灯深度回测研报.html", "SMH 半导体信号灯研报"],
    ["v32-frontier.html", "V3.2五大前沿量化课题实证研报.html", "V3.2 五大前沿量化课题"],
    ["v32-excess-outlook.html", "V3.2超额收益规律与后市展望.html", "V3.2 超额规律与后市展望"],
    ["v32-causal-architecture.html", "V3.2深层因果架构与全局定位研报.html", "V3.2 深层因果架构研报"],
  ];
  for (const [slug, srcName, title] of reportList) {
    let html = fs.readFileSync(path.join(DESKTOP_ROOT, srcName), "utf8");
    html = html.replace(/\/Users\/hertz\/Desktop\/我的项目（原）\//g, "./");
    html = injectMobileBackBar(html, "../../index.html#tab-more", title);
    fs.writeFileSync(path.join(reportsDir, slug), html, "utf8");
  }

  // (c) 市场大跌复盘 6 页
  const reviewSrcDir = path.join(DESKTOP_ROOT, "美股大跌复盘");
  const reviewFiles = [
    ["index.html", "美股大跌复盘总览"],
    ["ndx.html", "纳指 100 大跌复盘"],
    ["spx.html", "标普 500 大跌复盘"],
    ["smh.html", "半导体 SMH 大跌复盘"],
    ["extreme.html", "极端大跌之后怎么走"],
    ["cross.html", "跨资产同期表现对照"],
  ];
  for (const [fname, title] of reviewFiles) {
    let html = fs.readFileSync(path.join(reviewSrcDir, fname), "utf8");
    html = html.replace(/href="\.\.\/财富工具导览\.html[^"]*"/g, 'href="../../index.html#tab-more"');
    html = injectMobileBackBar(html, "../../index.html#tab-more", title);
    fs.writeFileSync(path.join(reviewDir, fname), html, "utf8");
  }

  // (d) 2027 全球投行展望（去除 45MB 大 PDF，仅保留纯静态交互图表页）
  {
    let html = fs.readFileSync(path.join(DESKTOP_ROOT, "2027投行展望整理", "index.html"), "utf8");
    html = html.replace(/href="pdfs\/[^"]+"/g, 'href="#directory" onclick="alert(\'大体积机构原版 PDF 仅保存在电脑桌面端，手机版已保留全部 17 家机构核心观点与量化图表。\');return false;"');
    html = html.replace(/href="\.\.\/财富工具导览\.html[^"]*"/g, 'href="../../index.html#tab-more"');
    html = injectMobileBackBar(html, "../../index.html#tab-more", "2027 全球投行展望");
    fs.writeFileSync(path.join(outlookDir, "index.html"), html, "utf8");
  }

  console.log("✓ 已同步并脱敏全部独立子页面（两融测算器 + 6 份研报 + 6 份大跌复盘 + 2027 投行展望）");
}

/**
 * 5. 同步纯公开 Python 行情采集引擎到 collector/（供 GitHub Actions 云端自动定时采集）
 */
function syncPublicCollector() {
  const colDir = path.join(APP_ROOT, "collector");
  ensureDir(colDir);
  const pyModules = [
    "guide_sessions.py",
    "v2_etfs.py",
    "v2_financing.py",
    "v2_margin.py",
    "v2_candidate.py",
    "v2_valuation.py",
    "v2_semi.py",
    "v2_qqqm.py",
    "v32_macro.py",
    "v32_premium.py",
    "build_analogs.py",
    "semi_26y_base.json",
  ];
  for (const name of pyModules) {
    fs.copyFileSync(path.join(V2_SRC, name), path.join(colDir, name));
  }
  // 拷贝纯公开历史纳指锚点 ndx_full.json
  const ndxCandidates = [
    path.join(os.homedir(), "Library/Application Support/WealthGuideV2/ndx_full.json"),
    path.join(DESKTOP_ROOT, "两融策略研究/data/market/ndx_full.json"),
  ];
  const foundNdx = ndxCandidates.find((p) => fs.existsSync(p));
  if (foundNdx) {
    fs.copyFileSync(foundNdx, path.join(colDir, "ndx_full.json"));
  }
  // 同步脱敏版纯公开采集引擎 refresh_v2_public.py（移除个人提醒 v2_semi_alerts 与本机固定路径）
  {
    let py = fs.readFileSync(path.join(V2_SRC, "refresh_v2.py"), "utf8");
    py = replaceExact(py, "import v2_semi_alerts\n", "", "refresh_v2.py 移除个人提醒模块");
    py = replaceExact(
      py,
      `            try:
                semi["alerts"] = v2_semi_alerts.process_semi_alerts(semi, SNAPSHOT.parent, now, notify=True)
            except (OSError, ValueError) as alert_err:
                print(f"V2 semi alerts failed: {alert_err}", file=sys.stderr)`,
      `            semi.pop("alerts", None)  # 公开版严禁包含个人成本提醒`,
      "refresh_v2.py 剥离个人提醒生成"
    );
    fs.writeFileSync(path.join(colDir, "refresh_v2_public.py"), py, "utf8");
  }
  console.log(`✓ 已同步 ${pyModules.length + 1} 个纯公开行情采集模块至 collector/（不含任何个人提醒脚本）`);
}

function main() {
  console.log("🚀 开始构建 财富手机APP 公开脱敏正式版...");
  buildVendorCss();
  buildVendorJs();
  buildPublicSnapshots();
  buildSubPages();
  syncPublicCollector();
  console.log("✅ 脱敏构建同步完成！请立即运行 node tools/audit_privacy.mjs 执行隐私门禁审计。");
}

main();
