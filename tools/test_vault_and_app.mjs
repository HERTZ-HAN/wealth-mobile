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

import {
  encryptVaultPayload,
  decryptVaultEnvelope,
  VAULT_FORMAT,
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
  console.log("✓ [PASS] 公开行情快照结构完整且个人告警节点彻底清空");
}

function testPwaAssets() {
  const manifest = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, "manifest.webmanifest"), "utf8"));
  assert.equal(manifest.display, "standalone");
  for (const icon of manifest.icons) {
    const iconFile = path.resolve(PUBLIC_DIR, icon.src);
    assert.equal(fs.existsSync(iconFile), true, `缺少 PWA 图标文件: ${icon.src}`);
    assert.ok(fs.statSync(iconFile).size > 1000, `PWA 图标体积异常: ${icon.src}`);
  }
  assert.equal(fs.existsSync(path.join(PUBLIC_DIR, "icons", "icon-180.png")), true, "缺少苹果 iOS 180px 桌面图标");
  assert.equal(fs.existsSync(path.join(PUBLIC_DIR, "sw.js")), true, "缺少 Service Worker");
  console.log("✓ [PASS] 苹果 & 华为 PWA 清单、多尺寸 PNG 图标与 Service Worker 完整就绪");
}

async function main() {
  await testNodeToWebCryptoInterop();
  testTamperAndWrongPasswordRejection();
  testPublicSnapshotIntegrity();
  testPwaAssets();
  console.log("\n🎉 全部自动化安全与完整性测试通过！");
}

main().catch((err) => {
  console.error("❌ 测试失败:", err);
  process.exit(1);
});
