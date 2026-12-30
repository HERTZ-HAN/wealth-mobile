#!/usr/bin/env node
/**
 * 财富手机APP · 自动化测试套件
 * 覆盖：
 * 1. Node CLI (vault-cli.mjs) ↔ 浏览器 Web Crypto API (crypto.subtle) 双向 AES-256-GCM 加解密互通
 * 2. 错误密码拒绝、1 字节密文篡改拒绝、1 字节 IV 篡改拒绝
 * 3. 密文中零明文泄露断言
 * 4. 公开快照（data/snapshot-public.js）完整性与零个人告警断言
 * 5. manifest.webmanifest 与必需图标文件存在性校验
 */

import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import mobile from "../public/js/mobile-app-v2.js";

import {
  encryptVaultPayload,
  decryptVaultEnvelope,
  encryptMultiAccountVault,
  decryptMultiAccountEnvelope,
  VAULT_FORMAT,
  VAULT_FORMAT_V2,
  VAULT_ITERATIONS,
} from "./vault-cli.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, "..");
const PUBLIC_DIR = path.join(APP_ROOT, "public");

const SAMPLE_SECRET = {
  schema: "wealth-mobile-vault.v1",
  ownerLabel: "测试完整账户",
  updatedAt: "2026-12-18T13:45:00.000Z",
  financingV32: {
    symbol: "513100",
    positions: { "513100": { status: "held", cap: 0.65 } },
    history: [{ symbol: "513100", action: "open", date: "2026-12-12", cap: 0.65 }],
  },
  semiProfile: {
    schemaVersion: 2,
    familyTotalWealth: 987654,
    totalEquity: 432100,
    smhValue: 77777,
    smhAvgCost: 589,
    targetWeight: 15,
    corridorHigh: 25,
    taxRegime: "hk_cn_20",
    ytdRealizedGain: 1200,
    lastLossSellDate: "",
    useCustom: true,
  },
  qqqmStore: {
    version: 4,
    activeBookId: "b_main",
    bookOrder: ["b_main"],
    books: {
      b_main: {
        id: "b_main",
        name: "私密实盘账本",
        market: "qqqm_usd",
        etfCode: "QQQM",
        amount: 88888,
        fills: [{ id: "f1", date: "2026-12-10", fillPrice: 251.5, shares: 80, symbol: "QQQM", updatedAt: 100 }],
      },
    },
  },
  decisionJournal: [{ id: "j1", date: "2026-12-12", asset: "QQQ", adherence: "follow", userProb: 72, note: "严守纪律" }],
};

async function testNodeToWebCryptoInterop() {
  const pwd = "My-Strong-Vault-Pass#2026!";
  const env = encryptVaultPayload(SAMPLE_SECRET, pwd);
  assert.equal(env.format, VAULT_FORMAT);
  assert.equal(env.configured, true);
  assert.equal(env.iterations, VAULT_ITERATIONS);

  // 断言密文序列化后绝不含任何明文秘密字符串
  const serialized = JSON.stringify(env);
  for (const secretStr of ["987654", "432100", "77777", "589", "88888", "私密实盘账本", "严守纪律"]) {
    assert.equal(serialized.includes(secretStr), false, `密文中绝不允许出现明文片段: ${secretStr}`);
  }

  // 使用 Web Crypto API（与 iOS Safari / 华为浏览器同源算法）解密 Node CLI 加密的密文
  const salt = Buffer.from(env.salt, "base64");
  const iv = Buffer.from(env.iv, "base64");
  const ciphertext = Buffer.from(env.ciphertext, "base64");

  const baseKey = await webcrypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(pwd),
    { name: "PBKDF2" },
    false,
    ["deriveKey"]
  );
  const aesKey = await webcrypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: env.iterations, hash: "SHA-256" },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
  const plainBuf = await webcrypto.subtle.decrypt({ name: "AES-GCM", iv }, aesKey, ciphertext);
  const decoded = JSON.parse(new TextDecoder().decode(plainBuf));
  assert.equal(decoded.semiProfile.familyTotalWealth, 987654);
  assert.equal(decoded.semiProfile.smhAvgCost, 589);
  assert.equal(decoded.qqqmStore.books.b_main.amount, 88888);
  assert.equal(decoded.financingV32.positions["513100"].cap, 0.65);

  // 反向测试：Web Crypto 加密 -> Node CLI 解密
  const iv2 = webcrypto.getRandomValues(new Uint8Array(12));
  const enc2 = await webcrypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv2 },
    aesKey,
    new TextEncoder().encode(JSON.stringify(SAMPLE_SECRET))
  );
  const envFromBrowser = {
    ...env,
    iv: Buffer.from(iv2).toString("base64"),
    ciphertext: Buffer.from(enc2).toString("base64"),
  };
  const backDecoded = decryptVaultEnvelope(envFromBrowser, pwd);
  assert.equal(backDecoded.ownerLabel, "测试完整账户");
  assert.equal(backDecoded.decisionJournal[0].note, "严守纪律");
  console.log("✓ [PASS] Node CLI ↔ 浏览器 Web Crypto AES-256-GCM 双向字节级互通");
}

function testTamperAndWrongPasswordRejection() {
  const pwd = "Correct-Password-99!";
  const env = encryptVaultPayload(SAMPLE_SECRET, pwd);

  // 错误密码必然被拒
  assert.throws(() => decryptVaultEnvelope(env, "Wrong-Password-00!"), /主密码错误/);

  // 篡改密文 1 字节必然被 GCM 认证标签拒绝
  const ctBytes = Buffer.from(env.ciphertext, "base64");
  ctBytes[0] ^= 0xff;
  assert.throws(
    () => decryptVaultEnvelope({ ...env, ciphertext: ctBytes.toString("base64") }, pwd),
    /主密码错误|篡改/
  );

  // 篡改 IV 1 字节必然被拒绝
  const ivBytes = Buffer.from(env.iv, "base64");
  ivBytes[0] ^= 0x01;
  assert.throws(
    () => decryptVaultEnvelope({ ...env, iv: ivBytes.toString("base64") }, pwd),
    /主密码错误|篡改/
  );
  console.log("✓ [PASS] 错误密码与密文/IV 单字节篡改均被 GCM 认证严格拦截");
}

function testPublicSnapshotIntegrity() {
  const snapPath = path.join(PUBLIC_DIR, "data", "snapshot-public.js");
  assert.equal(fs.existsSync(snapPath), true, "snapshot-public.js 必须存在");
  const code = fs.readFileSync(snapPath, "utf8");
  const sandbox = { window: {} };
  vm.runInNewContext(code, sandbox);
  const data = sandbox.window.wealthGuideV2;
  assert.ok(data && data.public_mode === true, "公开快照必须标记 public_mode=true");
  assert.ok(data.readings?.QQQ?.weekly?.length > 10, "QQQ 周线数据必须完整");
  assert.ok(data.readings?.["^GSPC"]?.weekly?.length > 10, "SPX 周线数据必须完整");
  assert.ok(data.semiconductor?.metrics?.close > 0, "SMH 公开行情必须完整");
  assert.equal(data.semiconductor.alerts, undefined, "公开快照严禁包含 semiconductor.alerts 个人预警");
  assert.ok(data.qqqm_system?.qqqm?.close > 0, "QQQM 公开行情必须完整");
  for (const part of ["core", "replay"]) {
    vm.runInNewContext(fs.readFileSync(path.join(PUBLIC_DIR, "data", `snapshot-${part}.js`), "utf8"), sandbox);
  }
  const { wealthGuideV2Core: core, wealthGuideV2Replay: replay } = sandbox.window;
  for (const pack of [core, replay]) {
    assert.equal(pack.public_mode, true);
    assert.equal(pack.updated, data.updated, "Snapshot generations must match");
  }
  assert.equal(core.semiconductor.alerts, undefined);
  assert.equal(core.qqqm_system.qqqm.close, data.qqqm_system.qqqm.close);
  for (const symbol of ["QQQ", "^GSPC"]) {
    const { weekly, history } = core.readings[symbol];
    assert.equal(weekly.length, data.readings[symbol].weekly.length);
    assert.ok(history.length >= 252 && history.length < 300);
    assert.equal(history.at(-1).date, data.readings[symbol].history.at(-1).date);
  }
  const summary = core.readings.QQQ.margin.extended_replay;
  const full = data.readings.QQQ.margin.extended_replay;
  assert.equal(summary.series, undefined);
  assert.ok(full.rounds.length > 0);
  assert.deepEqual(summary.rounds, full.rounds);
  assert.deepEqual(replay.extended_replay.rounds, full.rounds);
  assert.equal(replay.extended_replay.series.length, full.series.length);
  assert.ok(full.series.length > 10000);
  assert.equal(summary.series_deferred, true);
  assert.equal(summary.decisions, undefined);
  assert.equal(summary.ev_snapshot.dataSource, "snapshot");
  assert.ok(Buffer.byteLength(JSON.stringify(summary.ev_snapshot)) < 12000);
  const coreStats = mobile.computeV32Stats(structuredClone(core));
  const margin = structuredClone(data.readings.QQQ.margin);
  const recomputed = mobile.computeV32Stats(margin);
  assert.equal(recomputed.dataSource, "snapshot");
  assert.deepEqual(coreStats, recomputed);
  const after = structuredClone(core);
  after.readings.QQQ.margin.extended_replay = structuredClone(replay.extended_replay);
  assert.deepEqual(mobile.computeV32Stats(after), coreStats);
  for (const mode of ["1y", "round"]) {
    assert.deepEqual(mobile.v32Card(structuredClone(core), mode), mobile.v32Card(after, mode));
  }
  for (const r of [margin, margin.full_replay, margin.extended_replay, summary]) {
    assert.equal(r.macro_policy, "production_fred_full_history");
    assert.equal(r.strategy_revision, "v32_dim_two_tier_20261225");
    assert.equal(r.legacy_fallback_opens, 0);
  }
  assert.equal(full.comparisons.always55.target_cap, .65);
  assert.ok(full.decisions.every(d => ["green", "red", null].includes(d.v2_light_state)));
  const opens = full.decisions.filter(d => d.v2_action === "open");
  assert.ok(opens.every(d => ["trend", "repair"].includes(d.v2_entry_kind) && d.v2_base_cap === d.v2_entry_cap &&
    d.v2_discount === 0 && (d.v2_entry_kind === "repair" || ["tight", "wide"].includes(d.v2_compression_state))));
  if (margin.as_of === "2026-12-24") {
    const one = margin.diagnostics.rolling_excess.rows[0];
    assert.deepEqual([one.years, one.samples, one.win_rate], [1, 1988, 74.90]);
    assert.equal(full.decisions.filter(d => d.v2_light_state === "red").length, 320);
    assert.equal(opens.length, 71);
    assert.deepEqual(coreStats.switchRef, mobile.computeV32Stats({}).switchRef);
  }
  const changed = structuredClone(margin.extended_replay);
  changed.series[1][3] = "hold71.5098295359";
  assert.equal(mobile.computeV32Stats({extended_replay: changed}).dataSource, "snapshot");
  assert.deepEqual(mobile.buildKellyModel({}, {}).tiers.map(t => t.marginPct), [0, 40, 60, 70, 75]);
  console.log("✓ [PASS] V3.2 EV core / replay / public deep equality, weekly lights and audit metadata");
  console.log("✓ [PASS] Core snapshot, deferred replay and full snapshot agree");
  console.log("✓ [PASS] 公开行情快照结构完整且个人告警节点彻底清空");
}

function testPwaAssets() {
  const manifest = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, "manifest.webmanifest"), "utf8"));
  const home = fs.readFileSync(path.join(PUBLIC_DIR, "index.html"), "utf8");
  const sw = fs.readFileSync(path.join(PUBLIC_DIR, "sw.js"), "utf8");
  const version = sw.match(/const VERSION = "([^"]+)"/)?.[1];
  assert.equal(manifest.name, "Easy赚");
  assert.equal(manifest.short_name, manifest.name);
  assert.ok(home.includes(`<title>${manifest.name}</title>`));
  assert.ok(home.includes(`name="apple-mobile-web-app-title" content="${manifest.name}"`));
  assert.equal(manifest.id, "./");
  assert.equal(manifest.start_url, "./?source=pwa");
  assert.equal(manifest.display, "standalone");
  const appleIcon = home.match(/rel="apple-touch-icon"[^>]*href="([^"]+)"/)?.[1];
  assert.ok(appleIcon, "Missing home screen icon");
  const icons = [...manifest.icons, ...manifest.shortcuts.flatMap(item => item.icons),
    { src: appleIcon, sizes: "180x180" }];
  for (const icon of icons) {
    const [file, query] = icon.src.split("?");
    assert.equal(query, "v=" + version, icon.src);
    assert.ok(sw.includes('"' + file.replace(/^\.\//, "") + '"'), "Missing offline icon: " + file);
    const iconFile = path.resolve(PUBLIC_DIR, file);
    assert.equal(fs.existsSync(iconFile), true, `缺少 PWA 图标文件: ${icon.src}`);
    const png = fs.readFileSync(iconFile);
    assert.equal(png.toString("ascii", 1, 4), "PNG");
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.sizes, file);
    assert.ok(png.length > 1000, `PWA 图标体积异常: ${icon.src}`);
  }
  assert.equal(fs.existsSync(path.join(PUBLIC_DIR, "icons", "icon-180.png")), true, "缺少苹果 iOS 180px 桌面图标");
  assert.equal(fs.existsSync(path.join(PUBLIC_DIR, "sw.js")), true, "缺少 Service Worker");
  console.log("✓ [PASS] 苹果 & 华为 PWA 清单、多尺寸 PNG 图标与 Service Worker 完整就绪");
}

function testPageLinksAndVersions() {
  const files = ["index.html", ...fs.readdirSync(path.join(PUBLIC_DIR, "pages"), { recursive: true })
    .filter(name => name.endsWith(".html")).map(name => path.join("pages", name))];
  const sw = fs.readFileSync(path.join(PUBLIC_DIR, "sw.js"), "utf8");
  const version = sw.match(/const VERSION = "([^"]+)"/)?.[1];
  assert.ok(version, "Missing service worker asset version");
  const [, day, release] = version.match(/^(\d{8})-v([\d.]+)$/);
  for (const kind of ["shell", "data"]) {
    assert.ok(sw.includes(`wealth-mobile-v${release.replaceAll(".", "")}-${kind}-${day}`), "Stale cache name");
  }
  let links = 0;
  for (const name of files) {
    const source = fs.readFileSync(path.join(PUBLIC_DIR, name), "utf8");
    if (name !== "index.html") {
      assert.equal((source.match(/class="wm-back-bar"/g) || []).length, 1, name);
      assert.ok(source.includes("js/reader.js?v=" + version), name);
      assert.ok(source.includes("css/reader.css?v=" + version), name);
    }
    for (const [, href] of source.matchAll(/<(?:a|link|script|img)\b[^>]*?\s(?:href|src)="([^"]+)"/gi)) {
      if (/^(?:https?:|data:|#|mailto:)/i.test(href) || href.includes("${")) continue;
      const [relative, query] = href.split(/[?#]/);
      const target = path.resolve(PUBLIC_DIR, path.dirname(name), decodeURIComponent(relative));
      assert.ok(target.startsWith(PUBLIC_DIR + path.sep) && fs.statSync(target, { throwIfNoEntry: false })?.isFile(), `${name} -> ${href}`);
      const asset = path.relative(PUBLIC_DIR, target).split(path.sep).join("/");
      if (/^(?:(?:js|css)\/[^/]+\.(js|css)|icons\/[^/]+\.png)$/.test(asset)) {
        assert.equal(query, "v=" + version, asset);
        assert.ok(sw.includes('"' + asset + '"'), `Missing offline asset: ${asset}`);
      }
      links += 1;
    }
  }
  console.log(`✓ [PASS] ${files.length} pages, ${links} local references and service worker asset versions`);
}

async function testMultiAccountIsolationAndInterop() {
  const config = {
    updatedAt: "2026-12-19T03:00:00.000Z",
    accounts: [
      {
        accountId: "boss",
        password: "Boss-Strong-Pass#1",
        role: "admin",
        displayName: "管理员总账户",
        semiProfile: { familyTotalWealth: 500000, totalEquity: 300000, smhValue: 60000, smhAvgCost: 610.77 },
        qqqmStore: {
          version: 4,
          activeBookId: "b_boss_cn",
          bookOrder: ["b_boss_cn", "b_boss_usd"],
          books: {
            b_boss_cn: { id: "b_boss_cn", name: "我的人民币纳指", market: "cn_etf_rmb", etfCode: "513390", amount: 120000, fills: [] },
            b_boss_usd: { id: "b_boss_usd", name: "我的美元QQQM", market: "qqqm_usd", etfCode: "QQQM", amount: 30000, fills: [] },
          },
        },
      },
      {
        accountId: "mom",
        password: "Mom-Safe-Pass#2",
        role: "member",
        displayName: "妈妈的纳指账本",
        qqqmStore: {
          version: 4,
          activeBookId: "b_mom",
          bookOrder: ["b_mom"],
          books: {
            b_mom: { id: "b_mom", name: "妈妈定投513390", market: "cn_etf_rmb", etfCode: "513390", amount: 50000, fills: [] },
          },
        },
      },
      {
        accountId: "friend",
        password: "Friend-Pass#3",
        role: "member",
        displayName: "朋友账本",
        qqqmStore: {
          version: 4,
          activeBookId: "b_fr",
          bookOrder: ["b_fr"],
          books: {
            b_fr: { id: "b_fr", name: "朋友试水QQQM", market: "qqqm_usd", etfCode: "QQQM", amount: 10000, fills: [] },
          },
        },
      },
    ],
  };

  const bundle = encryptMultiAccountVault(config);
  assert.equal(bundle.format, VAULT_FORMAT_V2);
  assert.equal(Object.keys(bundle.envelopes).length, 3);

  // 公开 JSON 绝不可暴露任何明文账号名、人名、角色、金额或键名
  const serialized = JSON.stringify(bundle);
  for (const s of ["boss", "mom", "friend", "管理员", "妈妈", "朋友", "500000", "610.77", "513390", "admin", "member", "managedAccounts"]) {
    assert.equal(serialized.includes(s), false, `多账号密文文件中泄露明文片段: ${s}`);
  }
  for (const slotKey of Object.keys(bundle.envelopes)) {
    assert.match(slotKey, /^[a-f0-9]{64}$/, "信封键必须为匿名 SHA-256 哈希");
  }

  // 管理员可看自己 + 所有托管成员
  const adminData = decryptMultiAccountEnvelope(bundle, "boss", "Boss-Strong-Pass#1");
  assert.equal(adminData.role, "admin");
  assert.equal(adminData.semiProfile.familyTotalWealth, 500000);
  assert.equal(Object.keys(adminData.qqqmStore.books).length, 2);
  assert.equal(adminData.managedAccounts.length, 2);
  assert.equal(adminData.managedAccounts[0].qqqmStore.books.b_mom.amount, 50000);

  // 成员仅能看到自己，且绝对看不到管理员黑卡或其他成员
  const momData = decryptMultiAccountEnvelope(bundle, "MOM", "Mom-Safe-Pass#2"); // 大小写不敏感
  assert.equal(momData.role, "member");
  assert.equal(momData.semiProfile, null);
  assert.equal(momData.financingV32, null);
  assert.equal(momData.managedAccounts.length, 0);
  assert.equal(momData.qqqmStore.books.b_mom.amount, 50000);
  assert.throws(() => decryptMultiAccountEnvelope(bundle, "boss", "Mom-Safe-Pass#2"));
  assert.throws(() => decryptMultiAccountEnvelope(bundle, "friend", "Mom-Safe-Pass#2"));
  assert.throws(() => decryptMultiAccountEnvelope(bundle, "unknown_user", "Mom-Safe-Pass#2"));

  // Web Crypto API 互通验证（SHA-256 匿名键 + PBKDF2 + AES-GCM）
  const slotBytes = await webcrypto.subtle.digest("SHA-256", new TextEncoder().encode(`${bundle.namespace}:mom`));
  const slotHex = Array.from(new Uint8Array(slotBytes)).map((b) => b.toString(16).padStart(2, "0")).join("");
  const momEnv = bundle.envelopes[slotHex];
  assert.ok(momEnv, "Web Crypto 计算的匿名槽位必须与 Node CLI 字节级一致");
  const baseKey = await webcrypto.subtle.importKey("raw", new TextEncoder().encode("Mom-Safe-Pass#2"), { name: "PBKDF2" }, false, ["deriveKey"]);
  const aesKey = await webcrypto.subtle.deriveKey(
    { name: "PBKDF2", salt: Buffer.from(momEnv.salt, "base64"), iterations: bundle.iterations, hash: "SHA-256" },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"]
  );
  const plainBuf = await webcrypto.subtle.decrypt(
    { name: "AES-GCM", iv: Buffer.from(momEnv.iv, "base64") },
    aesKey,
    Buffer.from(momEnv.ciphertext, "base64")
  );
  const webMom = JSON.parse(new TextDecoder().decode(plainBuf));
  assert.equal(webMom.ownerLabel, "妈妈的纳指账本");
  assert.equal(webMom.managedAccounts.length, 0);
  console.log("✓ [PASS] v2 多账号端到端隔离加密（匿名哈希键 / 管理员全景 / 成员严格隔离 / Web Crypto 互通）");
}

function testQqqmWeeklyReview() {
  // Exercise both views in memory without starting the app or accessing a vault.
  const source = fs.readFileSync(path.join(PUBLIC_DIR, "js", "mobile-app-v2.js"), "utf8");
  const app = vm.runInNewContext(source.replace(/\}\)\(\);\s*$/, `
    usTodayIso = () => "2026-12-23";
    let body;
    openSheet = (title, subtitle, html) => { body = html; };
    return { planSummary, sheet(ctx) { openPaceSheet(ctx); return body; } };
  })();`), { document: { readyState: "loading", addEventListener() {} } });
  const next = { execDate: "2026-12-21", seq: 1, isDue: true };
  const lock = { next_review_date: "2026-12-24", daily_preview_code: "R", midweek_pending_switch: true };
  const ctx = { book: { planStartDate: next.execDate }, fills: [], remSchedule: [next], qm: {}, lock, stepDays: 10 };
  assert.match(app.planSummary(ctx).note, /原定 12月21日.*周中触防守预警.*暂缓补买.*12月24日/);
  assert.match(app.sheet(ctx), /2026-12-24（周四·节假日提前）/);
  assert.match(app.sheet(ctx), /周中预览.*盘后触防守（待 12月24日 周四确认）/);
  assert.match(app.sheet(ctx), /周中不闪切.*暂缓.*复核收盘确认后再按最新档位执行/);
  next.isDue = false;
  assert.doesNotMatch(app.planSummary(ctx).note, /暂缓补买/);
  next.isDue = true;
  ctx.isDefense = true;
  Object.assign(lock, { daily_preview_code: "G", next_review_date: "2027-01-08" });
  assert.match(app.planSummary(ctx).note, /周中达顺风预览.*1月8日/);
  assert.match(app.sheet(ctx), /盘后达顺风（待 1月8日 周五确认）/);
  assert.doesNotMatch(app.sheet(ctx), /节假日提前/);
  lock.next_review_date = "2026-12-18";
  assert.doesNotMatch(app.planSummary(ctx).note + app.sheet(ctx), /12月18日|待 —|undefined/);
  ctx.isPaused = true;
  assert.equal(app.planSummary(ctx).title, "暂停排期");
  assert.doesNotMatch(app.sheet(ctx), /周中预览|暂缓补买/);
  ctx.isPaused = false;
  lock.midweek_pending_switch = false;
  assert.doesNotMatch(app.planSummary(ctx).note + app.sheet(ctx), /周中预览|暂缓补买/);
  console.log("✓ [PASS] QQQM weekly review dates, midweek previews and overdue reminders");
}

function testFinancingRecords() {
  const source = fs.readFileSync(path.join(PUBLIC_DIR, "js", "mobile-app-v2.js"), "utf8");
  const api = vm.runInNewContext(source.replace(/\}\)\(\);\s*$/, `
    return {financingRecordCap, financingCapText, heldLabel, backtestStopLabel};
  })();`), { document: { readyState: "loading", addEventListener() {} } });
  const flat = {status: "flat", cap: .65};
  const held = {status: "held", cap: .715098295359};
  for (const entry of [null, ...["wait_signal", "wait_macro", "wait_premium", "blocked_premium", "off", "hold_only"]
    .map(status => ({status, cap: .6})), ...[null, undefined, 0, -1, Infinity, "0.7"].map(cap => ({status: "ready", cap}))]) {
    assert.equal(api.financingRecordCap("held", {pos: flat, entry}), null);
    assert.equal(api.financingRecordCap("held", {pos: held, entry}), held.cap);
  }
  const entry = {status: "ready", cap: .585};
  assert.equal(api.financingRecordCap("held", {pos: held, entry}), held.cap);
  assert.equal(api.financingRecordCap("held", {pos: flat, entry}), .585);
  assert.equal(api.financingRecordCap("flat", {pos: held, entry}), 0);
  assert.equal(api.heldLabel(null), "已融资（额度待核）");
  assert.equal(api.financingCapText(held.cap), "71.51%");
  assert.equal(api.financingCapText(.75), "75%");
  assert.equal(api.backtestStopLabel(null), "未触发模拟强平");
  for (const reason of ["open_liquidation", "intraday_liquidation", "margin_call_liquidation"]) {
    assert.match(api.backtestStopLabel({reason, date: "2026-12-24"}), /模拟强平 · 2026-12-24/);
  }
  for (const reason of ["repayment_shortfall", "maturity_not_renewed"]) {
    assert.match(api.backtestStopLabel({reason}), /模拟终止/);
  }
  console.log("✓ [PASS] Manual caps, missing data, repeat clicks and fractional precision");
}

function makeVaultFixture() {
  const pwd = webcrypto.randomUUID();
  const oldStaticPayload = { ...SAMPLE_SECRET, updatedAt: "2026-12-19T03:00:00.000Z" };
  const cloudPayload = {
    ...SAMPLE_SECRET,
    updatedAt: "2026-12-30T09:00:00.000Z",
    creditCushion: { ratioPct: 245, debtWan: 50, refPrice: 675, refSymbol: "QQQ", updatedAt: "2026-12-30T08:00:00.000Z" },
  };
  const staticEnv = encryptVaultPayload(oldStaticPayload, pwd);
  const remote = { cloud: encryptVaultPayload(cloudPayload, pwd), static: staticEnv, revision: 3 };
  const storage = new Map();
  let pushedBlob = null;
  const ctxWindow = {
    crypto: webcrypto,
    addEventListener() {},
    dispatchEvent() {},
    wealthCloudSync: {
      fetchVaultBlob: async () => {
        if (remote.offline) throw new Error("offline");
        return remote.cloud ? { ok: true, exists: true, revision: remote.revision, envelope: remote.cloud,
          vaultUpdatedAt: remote.cloud.updatedAt } : { ok: true, exists: false };
      },
      pushVaultBlob: async (env, opts) => {
        pushedBlob = { env, opts };
        remote.cloud = env;
        remote.revision = 4;
        return { ok: true, revision: 4, vaultUpdatedAt: env.updatedAt };
      },
    },
  };
  const ctxDoc = { hidden: false, addEventListener() {} };
  const localStorageMock = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  };
  vm.runInNewContext(fs.readFileSync(path.join(PUBLIC_DIR, "js", "vault-core.js"), "utf8"), {
    window: ctxWindow,
    document: ctxDoc,
    localStorage: localStorageMock,
    caches: { match: async () => remote.cached && { json: async () => remote.cached } },
    CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    TextEncoder,
    TextDecoder,
    atob,
    btoa,
    setInterval() { return 0; },
    fetch: async () => {
      if (remote.offline) throw new Error("offline");
      return { ok: true, json: async () => remote.static };
    },
  });
  return { ctxWindow, vault: ctxWindow.wealthVault, remote, storage, pwd, cloudPayload, pushed: () => pushedBlob };
}

const deviceKey = "wm_vault_device_enc.v1";
const journalKey = "wg_v2_decision_journal_v1";
async function withDraft() {
  const fixture = makeVaultFixture();
  const { vault, storage, pwd } = fixture;
  await vault.unlock(pwd);
  vault.setItem(journalKey, "[]");
  await vault.exportEncryptedEnvelope();
  for (let i = 0; !storage.has(deviceKey) && i < 50; i++) await new Promise(r => setTimeout(r, 5));
  const saved = storage.get(deviceKey);
  assert.ok(saved);
  return { ...fixture, intact() {
    assert.ok(storage.get(deviceKey) === saved);
    assert.equal(vault.isUnlocked(), true);
    assert.equal(vault.getItem(journalKey), "[]");
    assert.equal(vault.getStatus().dirtyDeviceSync, true);
  } };
}

async function testEmptyCloud() {
  const { vault, remote, intact, pwd } = await withDraft();
  remote.cloud = null;
  const res = await vault.resetToRemote();
  assert.equal(res.ok, false);
  assert.equal(res.code, "CLOUD_EMPTY_STATIC_OLDER");
  assert.ok(res.error.includes(remote.static.updatedAt) && res.error.includes(vault.getStatus().updatedAt));
  intact();
  const diag = await vault.fetchRemoteEnvelope(true);
  assert.equal(diag.cloudReachable, true);
  assert.equal(diag.cloudExists, false);
  assert.equal(diag.staticReachable, true);
  assert.equal(diag.selectedOrigin, "static");
  assert.equal(diag.staticUpdatedAt, remote.static.updatedAt);
  assert.equal((await vault.resetToRemote({ allowStaticFallback: true, password: pwd })).ok, true);
  assert.equal(vault.getStatus().remoteOrigin, "static");
  console.log("✓ [PASS] Empty cloud blocks old static replacement until explicit consent");
}

async function testOfflineReset() {
  const { vault, remote, intact, storage } = await withDraft();
  remote.offline = true;
  const res = await vault.resetToRemote();
  assert.equal(res.ok, false);
  assert.equal(res.code, "OFFLINE");
  assert.equal(res.error, "网络不可达，已保留手机本机数据，未执行覆盖");
  intact();
  const diag = await vault.fetchRemoteEnvelope(true);
  assert.equal(diag.cloudReachable, false);
  assert.equal(diag.cloudExists, null);
  assert.equal(diag.staticReachable, false);
  assert.equal(diag.selectedOrigin, "none");
  assert.ok(diag.error);
  assert.equal(vault.getStatus().remoteUpdatedAt, null);
  vault.lock();
  assert.equal((await vault.resetToRemote()).ok, false);
  assert.ok(storage.has(deviceKey));
  console.log("✓ [PASS] Offline and locked resets preserve the device without cached success");
}

async function testSaltRotation() {
  const { vault, remote, intact, storage, cloudPayload, pwd } = await withDraft();
  assert.equal((await vault.resetToRemote()).code, "REMOTE_OLDER");
  intact();
  const next = webcrypto.randomUUID();
  const updatedAt = new Date(Date.now() + 60000).toISOString();
  remote.cloud = encryptVaultPayload({ ...cloudPayload, updatedAt }, next);
  remote.revision++;
  const prompt = await vault.resetToRemote();
  assert.equal(prompt.ok, false);
  assert.equal(prompt.code, "PASSWORD_REQUIRED");
  intact();
  assert.equal((await vault.resetToRemote({ password: pwd })).ok, false);
  intact();
  const controller = new AbortController();
  const pending = vault.resetToRemote({ password: next, signal: controller.signal });
  controller.abort();
  assert.equal((await pending).ok, false);
  intact();
  const correct = await vault.resetToRemote({ password: next });
  assert.equal(correct.ok, true);
  assert.equal(storage.has(deviceKey), false);
  const status = vault.getStatus();
  assert.equal(status.dirtyDeviceSync, false);
  assert.equal(status.updatedAt, updatedAt);
  assert.equal(status.cloudRevision, remote.revision);
  assert.equal(status.qqqmMainFillCount, 1);
  assert.equal(status.qqqmLatestFillDate, "2026-12-10");
  assert.deepEqual([...status.v32HeldSymbols], ["513100"]);
  assert.equal(decryptVaultEnvelope(await vault.exportEncryptedEnvelope(), next).updatedAt, updatedAt);
  console.log("✓ [PASS] New salt, wrong password, cancel and verified atomic replacement");
}

async function testConcurrentReset() {
  const { vault, remote, storage, pwd, cloudPayload } = await withDraft();
  remote.cloud = encryptVaultPayload({ ...cloudPayload, updatedAt: new Date(Date.now() + 60000).toISOString() }, pwd);
  vault.lock();
  const st = await vault.unlock(pwd);
  assert.equal(st.source, "device");
  assert.equal(st.hasConflict, true);
  assert.ok(storage.has(deviceKey));
  const pending = vault.resetToRemote({ password: pwd });
  vault.setItem(journalKey, JSON.stringify([{ id: "new" }]));
  assert.equal((await pending).ok, false);
  vault.lock();
  await vault.unlock(pwd);
  assert.equal(JSON.parse(vault.getItem(journalKey))[0].id, "new");
  console.log("✓ [PASS] Unlock and concurrent edits cannot discard a conflicting draft");
}

async function testBadRemoteData() {
  const { vault, remote, pwd, intact, ctxWindow } = await withDraft();
  remote.revision = 0;
  assert.equal((await vault.resetToRemote({ password: pwd })).ok, false);
  intact();
  remote.revision = 3;
  remote.cloud = { ...remote.cloud, updatedAt: new Date(Date.now() + 60000).toISOString() };
  assert.equal((await vault.resetToRemote({ password: pwd })).ok, false);
  intact();
  ctxWindow.wealthCloudSync.pushVaultBlob = async env => {
    remote.cloud = { ...env, iv: remote.static.iv };
    return { ok: true, revision: ++remote.revision, vaultUpdatedAt: env.updatedAt };
  };
  assert.equal((await vault.pushToCloud()).ok, false);
  intact();
  console.log("✓ [PASS] Invalid revision, inconsistent timestamp and altered readback keep the draft");
}

async function testOfflineAccountSlot() {
  const { vault, remote, pwd, storage } = makeVaultFixture();
  remote.cloud = encryptMultiAccountVault({ accounts: [{ accountId: "example", role: "member" }] }, () => pwd);
  await vault.unlock(pwd, "example");
  vault.setItem(journalKey, JSON.stringify([{ id: "offline" }]));
  vault.lock();
  remote.cached = remote.cloud;
  remote.offline = true;
  storage.delete("wm_vault_namespace.v2");
  const state = await vault.unlock(pwd, "example");
  assert.equal(state.source, "device");
  assert.equal(state.remoteOrigin, "none");
  assert.equal(state.isMultiAccount, true);
  assert.equal((await vault.resetToRemote()).code, "OFFLINE");
  assert.equal(JSON.parse(vault.getItem(journalKey))[0].id, "offline");
  console.log("✓ [PASS] Offline multi-account unlock locates a device slot without authorizing a reset");
}

async function testOfflineServiceWorker() {
  const listeners = {};
  const self = { location: { href: "https://mock.invalid/sw.js" },
    addEventListener(name, handle) { listeners[name] = handle; } };
  vm.runInNewContext(fs.readFileSync(path.join(PUBLIC_DIR, "sw.js"), "utf8"), {
    self, URL, Response, fetch: async () => { throw new Error("offline"); },
    caches: { open: async () => ({ match: async () => new Response("stale") }) },
  });
  const response = new Promise(resolve => listeners.fetch({
    request: new Request("https://mock.invalid/data/vault.enc.json?t=1"), respondWith: resolve,
  }));
  assert.equal((await response).type, "error");
  console.log("✓ [PASS] Forced static reads never fall back to the offline service worker cache");
}

async function testPullSheet() {
  const { vault, ctxWindow, remote, intact, cloudPayload, pwd } = await withDraft();
  const elements = new Map();
  const el = id => elements.get(id);
  const document = { readyState: "loading", addEventListener() {}, getElementById: el };
  const source = fs.readFileSync(path.join(PUBLIC_DIR, "js", "mobile-app-v2.js"), "utf8");
  const sheet = vm.runInNewContext(source.replace(/\}\)\(\);\s*$/, `
    renderApp = showToast = () => {};
    return { pull: triggerResetToRemote };
  })();`), { document, window: ctxWindow, AbortController, clearTimeout, setTimeout,
    innerHeight: 800, scrollY: 0, matchMedia: () => ({matches:true}) });
  const noop = () => {};
  const style = { setProperty: noop, removeProperty: noop };
  const classList = { add: noop, remove: noop, contains: () => false };
  document.body = { style, classList };
  document.querySelectorAll = () => [];
  elements.set("sheet-backdrop", { querySelector: () => ({style,focus:noop}), classList, setAttribute:noop });
  elements.set("sheet-title", {});
  elements.set("sheet-sub", {});
  elements.set("sheet-body", {
    replaceChildren: noop,
    set innerHTML(value) {
      for (const name of [...elements.keys()]) if (name.startsWith("pull-")) elements.delete(name);
      for (const [, id] of value.matchAll(/id="(pull-[^"]+)"/g)) {
        elements.set(id, { value: "", focus: noop, addEventListener: noop });
      }
    },
  });
  const submit = password => {
    el("pull-password").value = password;
    return el("pull-form").onsubmit({ preventDefault: noop });
  };
  remote.cloud = null;
  await sheet.pull();
  assert.ok(el("pull-static") && !el("pull-confirm"));
  intact();
  remote.offline = true;
  await sheet.pull();
  assert.ok(!el("pull-static") && !el("pull-confirm"));
  remote.offline = false;
  remote.cloud = encryptVaultPayload(cloudPayload, pwd);
  await sheet.pull();
  assert.ok(!el("pull-confirm"));
  intact();
  remote.cloud = encryptVaultPayload({ ...cloudPayload, updatedAt: new Date(Date.now() + 30000).toISOString() }, pwd);
  await sheet.pull();
  await submit(webcrypto.randomUUID());
  assert.equal(el("pull-password").value, "");
  assert.equal(el("pull-confirm").disabled, false);
  intact();
  const pending = submit(pwd);
  el("pull-cancel").onclick();
  await pending;
  intact();
  await sheet.pull();
  remote.revision++;
  await submit(pwd);
  intact();
  await sheet.pull();
  await submit(pwd);
  assert.equal(vault.getStatus().source, "cloud");
  assert.equal(vault.getStatus().hasDeviceVault, false);
  console.log("✓ [PASS] Pull sheet blocks empty/offline/older, supports retry, cancel and revision changes");
}

async function testVaultCloudAndConflictResolution() {
  const { ctxWindow, remote, cloudPayload, pwd, pushed } = makeVaultFixture();

  // 1. 解锁时自动优先拉取更新的云端盲密文（含 creditCushion），忽略旧静态文件
  const st1 = await ctxWindow.wealthVault.unlock(pwd);
  assert.equal(st1.source, "cloud");
  assert.equal(st1.remoteOrigin, "cloud");
  assert.equal(st1.remoteRevision, 3);
  assert.equal(st1.hasConflict, false);
  const cushion = JSON.parse(ctxWindow.wealthVault.getItem("wealth-guide-credit-cushion.v1"));
  assert.equal(cushion.ratioPct, 245);

  // 2. 模拟本机修改后锁屏再解锁 -> 必须显式标记 hasConflict=true，不再悄悄盖掉
  ctxWindow.wealthVault.setItem("wealth-guide-financing-round.v3.2", JSON.stringify({
    symbol: "513390", positions: { "513390": { status: "flat", cap: 0 } }, history: [],
  }));
  // 等待本机重加密落盘
  await new Promise((r) => setTimeout(r, 80));
  ctxWindow.wealthVault.lock("manual");
  const st2 = await ctxWindow.wealthVault.unlock(pwd);
  assert.equal(st2.source, "device");
  assert.equal(st2.hasConflict, true);
  assert.equal(st2.dirtyDeviceSync, true);

  // A genuinely newer version encrypted with the existing session key needs no password.
  const sessionEnv = await ctxWindow.wealthVault.exportEncryptedEnvelope();
  const key = await webcrypto.subtle.importKey("raw", new TextEncoder().encode(pwd), "PBKDF2", false, ["deriveKey"]);
  const aes = await webcrypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", iterations: sessionEnv.iterations,
    salt: Buffer.from(sessionEnv.salt, "base64") }, key, { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const updatedAt = new Date(Date.now() + 1000).toISOString();
  const ct = await webcrypto.subtle.encrypt({ name: "AES-GCM", iv }, aes,
    new TextEncoder().encode(JSON.stringify({ ...cloudPayload, updatedAt })));
  remote.cloud = { ...sessionEnv, iv: Buffer.from(iv).toString("base64"), updatedAt,
    ciphertext: Buffer.from(ct).toString("base64") };
  const resetRes = await ctxWindow.wealthVault.resetToRemote();
  assert.equal(resetRes.ok, true);
  assert.equal(resetRes.reloginRequired, false);
  const st3 = ctxWindow.wealthVault.getStatus();
  assert.equal(st3.source, "cloud");
  assert.equal(st3.hasConflict, false);
  assert.equal(st3.dirtyDeviceSync, false);
  const restoredFin = JSON.parse(ctxWindow.wealthVault.getItem("wealth-guide-financing-round.v3.2"));
  assert.equal(restoredFin.positions["513100"].cap, 0.65);

  // 4. 调用 pushToCloud() 加密推上云端并更新 revision
  const pushRes = await ctxWindow.wealthVault.pushToCloud();
  assert.equal(pushRes.ok, true);
  assert.equal(pushRes.revision, 4);
  const pushedBlob = pushed();
  assert.equal(pushedBlob.opts.expectedRevision, 3);
  assert.equal(decryptVaultEnvelope(pushedBlob.env, pwd).creditCushion.ratioPct, 245);
  console.log("✓ [PASS] 云端盲密文优先拉取、冲突显式检测、一键回退主机版与推送上云");
}

async function testCloudReadback() {
  const { pushEnvelopeToCloud, hostSummary } = await import("./vault-cli.mjs");
  const pwd = webcrypto.randomUUID();
  const envelope = encryptVaultPayload(SAMPLE_SECRET, pwd);
  const summary = hostSummary(SAMPLE_SECRET, SAMPLE_SECRET.updatedAt);
  assert.ok(summary.includes("513100") && summary.includes("2026-12-10"));
  assert.ok(!summary.includes(String(SAMPLE_SECRET.qqqmStore.books.b_main.amount)));
  const requests = [];
  let response = { ok: true, exists: true, revision: 5, vaultUpdatedAt: envelope.updatedAt, envelope };
  const mock = async (url, opts) => {
    assert.equal(opts.redirect, "error");
    requests.push(opts.method);
    if (url.endsWith("/admin/auth")) return Response.json({ ok: true, token: webcrypto.randomUUID() });
    if (opts.method === "POST") return Response.json({ ok: true, revision: 5, vaultUpdatedAt: envelope.updatedAt });
    assert.equal(opts.cache, "no-store");
    assert.ok(!opts.headers?.Authorization);
    return Response.json(response);
  };
  const send = () => pushEnvelopeToCloud(envelope, pwd, "https://mock.invalid", mock);
  await send();
  assert.deepEqual(requests, ["POST", "POST", "GET"]);
  for (const change of [{ revision: 4 }, { vaultUpdatedAt: "" }, { exists: false }, { envelope: {} }]) {
    const previous = response;
    response = { ...response, ...change };
    await assert.rejects(send, /回查/);
    response = previous;
  }
  await assert.rejects(pushEnvelopeToCloud(envelope, pwd, "https://mock.invalid",
    async () => new Response(null, { status: 401 })), /401/);
  await assert.rejects(pushEnvelopeToCloud(envelope, pwd, "https://mock.invalid",
    async () => { throw new Error(); }), /网络/);
  console.log("✓ [PASS] Host summary, cloud authentication, errors and GET readback");
}

function testReadOnlyNavigation() {
  const source = fs.readFileSync(path.join(PUBLIC_DIR, "js", "mobile-app-v2.js"), "utf8");
  const app = vm.runInNewContext(source.replace(/\}\)\(\);\s*$/, `
    let writes = 0;
    saveQqqmStore = () => { writes++; };
    closeSheet = renderApp = () => {};
    return {selectBook, renderVaultSyncBanner, writes: () => writes};
  })();`), { document: { readyState: "loading", addEventListener() {} }, window: { scrollTo() {} } });
  app.selectBook({ dataset: { bookPick: "b_usd_main", jumpMarket: "qqqm_usd" } });
  assert.equal(app.writes(), 0);
  const banner = app.renderVaultSyncBanner({ unlocked: true, source: "cloud", cloudExists: true,
    cloudReachable: true, cloudRevision: 8, sourceRevision: 7, cloudUpdatedAt: SAMPLE_SECRET.updatedAt,
    updatedAt: SAMPLE_SECRET.updatedAt, qqqmMainFillCount: 2, qqqmLatestFillDate: "2026-12-24",
    v32HeldSymbols: ["513390"] });
  for (const value of ["#8", "已载入云端 #7", "2 笔", "2026-12-24", "513390"]) assert.ok(banner.includes(value));
  assert.ok(!banner.includes("云端当前版本"));
  console.log("✓ [PASS] Read-only book navigation and visible vault summary");
}

async function main() {
  testReadOnlyNavigation();
  await testCloudReadback();
  await testNodeToWebCryptoInterop();
  testTamperAndWrongPasswordRejection();
  await testMultiAccountIsolationAndInterop();
  await testEmptyCloud();
  await testOfflineReset();
  await testSaltRotation();
  await testConcurrentReset();
  await testBadRemoteData();
  await testOfflineAccountSlot();
  await testOfflineServiceWorker();
  await testPullSheet();
  await testVaultCloudAndConflictResolution();
  testPublicSnapshotIntegrity();
  testFinancingRecords();
  testPwaAssets();
  testPageLinksAndVersions();
  testQqqmWeeklyReview();
  console.log("\n🎉 全部自动化安全与完整性测试通过！");
}

main().catch((err) => {
  console.error("❌ 测试失败:", err);
  process.exit(1);
});
