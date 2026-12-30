#!/usr/bin/env node
/**
 * 财富手机APP · 端到端 AES-256-GCM 个人保险箱加密/解密/核验工具
 *
 * 加密规范（与浏览器原生 Web Crypto API 100% 字节级兼容）：
 * - KDF: PBKDF2-HMAC-SHA256，310,000 次迭代，16 字节 CSPRNG 随机盐值
 * - Cipher: AES-256-GCM，12 字节 CSPRNG 随机 IV，16 字节认证标签（拼于密文末尾，对齐 Web Crypto 格式）
 * - 零第三方依赖，仅使用 Node.js 内置 crypto 模块
 *
 * 用法：
 *   node tools/vault-cli.mjs encrypt [输入明文JSON] [输出密文JSON]
 *   node tools/vault-cli.mjs decrypt [输入密文JSON] [可选输出明文JSON]
 *   node tools/vault-cli.mjs verify  [输入密文JSON]
 *
 * 可通过环境变量 WEALTH_VAULT_PASSWORD 传密码（用于自动化测试）；
 * 交互模式下会在终端隐藏输入且要求二次确认，不留明文命令历史。
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { spawnSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";
import { validateEncryptedVaultEnvelope } from "../cloud/src/worker.js";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

export const VAULT_FORMAT = "wealth-vault-enc-v1";
export const VAULT_FORMAT_V2 = "wealth-vault-enc-v2";
export const VAULT_KDF = "PBKDF2-SHA256";
export const VAULT_ITERATIONS = 310000;
export const VAULT_CIPHER = "AES-256-GCM";
export const MIN_PASSWORD_LEN = 6;

const DEFAULT_PLAIN_PATH = path.join(ROOT, "tools", "personal-vault.local.json");
const DEFAULT_MULTI_PLAIN_PATH = path.join(ROOT, "tools", "accounts-vault.local.json");
const DEFAULT_ENC_PATH = path.join(ROOT, "public", "data", "vault.enc.json");
const DEFAULT_HOST_STATE_PATH = path.join(os.homedir(), "Library", "Application Support", "WealthGuideV2", "user-state.json");
const DEFAULT_CLOUD_API_BASE = (process.env.WEALTH_CLOUD_API_BASE || "https://otterwealth.win").replace(/\/+$/, "");

export function normalizeAccountId(accountId) {
  return String(accountId || "").trim().toLowerCase();
}

export function computeSlotId(namespace, accountId) {
  const norm = normalizeAccountId(accountId);
  return crypto.createHash("sha256").update(`${String(namespace || "")}:${norm}`, "utf8").digest("hex");
}

function normalizePermissions(role, perms) {
  const isAdmin = role === "admin";
  return {
    showPersonalCard: perms?.showPersonalCard !== undefined ? Boolean(perms.showPersonalCard) : isAdmin,
    showV32: perms?.showV32 !== undefined ? Boolean(perms.showV32) : isAdmin,
    showSemi: perms?.showSemi !== undefined ? Boolean(perms.showSemi) : isAdmin,
  };
}

function normalizeStoreBooks(qqqmStore) {
  if (!qqqmStore || typeof qqqmStore !== "object" || typeof qqqmStore.books !== "object") {
    return { version: 4, activeBookId: "", bookOrder: [], books: {}, deletedBookIds: [], ui: {} };
  }
  const books = { ...qqqmStore.books };
  const order = Array.isArray(qqqmStore.bookOrder)
    ? qqqmStore.bookOrder.filter((id) => books[id])
    : Object.keys(books);
  for (const id of Object.keys(books)) {
    if (!order.includes(id)) order.push(id);
  }
  return {
    version: 4,
    activeBookId: qqqmStore.activeBookId && books[qqqmStore.activeBookId] ? qqqmStore.activeBookId : (order[0] || ""),
    bookOrder: order,
    books,
    deletedBookIds: Array.isArray(qqqmStore.deletedBookIds) ? qqqmStore.deletedBookIds : [],
    ui: qqqmStore.ui && typeof qqqmStore.ui === "object" ? qqqmStore.ui : {},
  };
}

function encryptRawObject(cleanPayload, password) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(Buffer.from(password, "utf8"), salt, VAULT_ITERATIONS, 32, "sha256");
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(JSON.stringify(cleanPayload), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const combined = Buffer.concat([encrypted, authTag]);
  key.fill(0);
  return {
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    ciphertext: combined.toString("base64"),
    updatedAt: cleanPayload.updatedAt,
  };
}

function decryptRawEnvelope(env, password) {
  const salt = Buffer.from(env.salt, "base64");
  const iv = Buffer.from(env.iv, "base64");
  const combined = Buffer.from(env.ciphertext, "base64");
  if (combined.length <= 16) throw new Error("密文长度损坏");
  const iterations = Number(env.iterations) || VAULT_ITERATIONS;
  const key = crypto.pbkdf2Sync(Buffer.from(password, "utf8"), salt, iterations, 32, "sha256");
  try {
    const encrypted = combined.subarray(0, combined.length - 16);
    const authTag = combined.subarray(combined.length - 16);
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(authTag);
    const plainBuf = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return JSON.parse(plainBuf.toString("utf8"));
  } catch {
    throw new Error("账号或密码错误，或密文已被篡改");
  } finally {
    key.fill(0);
  }
}

/**
 * 将明文对象加密为标准密文包（与 Web Crypto AES-GCM 完全互通）
 */
export function encryptVaultPayload(payloadObj, password) {
  if (typeof password !== "string" || password.length < MIN_PASSWORD_LEN) {
    throw new Error(`主密码长度不能少于 ${MIN_PASSWORD_LEN} 位`);
  }
  const cleanPayload = {
    schema: "wealth-mobile-vault.v1",
    ownerLabel: typeof payloadObj?.ownerLabel === "string" && payloadObj.ownerLabel.trim()
      ? payloadObj.ownerLabel.trim().slice(0, 24)
      : "个人完整账户",
    updatedAt: payloadObj?.updatedAt || new Date().toISOString(),
    financingV32: payloadObj?.financingV32 || null,
    semiProfile: payloadObj?.semiProfile || null,
    qqqmStore: payloadObj?.qqqmStore || null,
    decisionJournal: Array.isArray(payloadObj?.decisionJournal) ? payloadObj.decisionJournal : [],
    creditCushion: payloadObj?.creditCushion && typeof payloadObj.creditCushion === "object" ? payloadObj.creditCushion : null,
  };

  const enc = encryptRawObject(cleanPayload, password);
  return {
    format: VAULT_FORMAT,
    configured: true,
    kdf: VAULT_KDF,
    iterations: VAULT_ITERATIONS,
    cipher: VAULT_CIPHER,
    ...enc,
  };
}

/**
 * 将多账号明文配置加密为 wealth-vault-enc-v2（匿名 SHA-256 键 + 每账号独立盐值/密钥）
 * - admin 账号信封内自动打包所有 member 的 qqqmStore 快照至 managedAccounts（仅 admin 可解密）；
 * - member 账号信封严格物理隔离，仅包含自己授权的数据，绝不含他人任何字节。
 */
export function encryptMultiAccountVault(configObj, passwordResolver = null) {
  const accounts = Array.isArray(configObj?.accounts) ? configObj.accounts : [];
  if (!accounts.length) {
    throw new Error("accounts 数组不能为空");
  }
  const namespace = typeof configObj?.namespace === "string" && configObj.namespace.length >= 16
    ? configObj.namespace
    : crypto.randomBytes(16).toString("hex");
  const nowIso = configObj?.updatedAt || new Date().toISOString();

  // 先检查账号唯一性并解析密码
  const seenSlots = new Set();
  const normalizedList = accounts.map((acct) => {
    const id = normalizeAccountId(acct?.accountId || acct?.id);
    if (!id) throw new Error("存在缺少 accountId 的账号配置");
    const slotId = computeSlotId(namespace, id);
    if (seenSlots.has(slotId)) throw new Error(`账号重复：${id}`);
    seenSlots.add(slotId);

    const role = acct?.role === "admin" ? "admin" : "member";
    const resolvedPwd = passwordResolver
      ? passwordResolver(acct)
      : (acct?.passwordEnv ? process.env[acct.passwordEnv] : acct?.password);
    if (typeof resolvedPwd !== "string" || resolvedPwd.length < MIN_PASSWORD_LEN) {
      throw new Error(`账号「${id}」缺少有效密码（至少 ${MIN_PASSWORD_LEN} 位）`);
    }
    const displayName = typeof acct?.displayName === "string" && acct.displayName.trim()
      ? acct.displayName.trim().slice(0, 24)
      : (role === "admin" ? "管理员完整账户" : "专属建仓账本");
    const store = normalizeStoreBooks(acct?.qqqmStore);
    return {
      raw: acct,
      id,
      slotId,
      role,
      displayName,
      password: resolvedPwd,
      permissions: normalizePermissions(role, acct?.permissions),
      updatedAt: acct?.updatedAt || nowIso,
      financingV32: acct?.financingV32 || null,
      semiProfile: acct?.semiProfile || null,
      qqqmStore: store,
      decisionJournal: Array.isArray(acct?.decisionJournal) ? acct.decisionJournal : [],
    };
  });

  // 收集所有 member 的快照，仅放入 admin 信封的 managedAccounts
  const memberSnapshots = normalizedList
    .filter((a) => a.role === "member")
    .map((m) => ({
      id: m.id,
      displayName: m.displayName,
      updatedAt: m.updatedAt,
      qqqmStore: m.qqqmStore,
    }));

  const envelopes = {};
  for (const a of normalizedList) {
    const payload = {
      schema: "wealth-mobile-vault.v2",
      accountId: a.id,
      role: a.role,
      ownerLabel: a.displayName,
      permissions: a.permissions,
      updatedAt: a.updatedAt,
      financingV32: a.permissions.showV32 ? a.financingV32 : null,
      semiProfile: a.permissions.showSemi ? a.semiProfile : null,
      qqqmStore: a.qqqmStore,
      decisionJournal: a.role === "admin" ? a.decisionJournal : (a.raw.decisionJournal || []),
      managedAccounts: a.role === "admin" ? memberSnapshots : [],
    };
    const enc = encryptRawObject(payload, a.password);
    envelopes[a.slotId] = {
      salt: enc.salt,
      iv: enc.iv,
      ciphertext: enc.ciphertext,
      updatedAt: enc.updatedAt,
    };
  }

  return {
    format: VAULT_FORMAT_V2,
    configured: true,
    kdf: VAULT_KDF,
    iterations: VAULT_ITERATIONS,
    cipher: VAULT_CIPHER,
    namespace,
    envelopes,
    updatedAt: nowIso,
  };
}

/**
 * 解密 v2 多账号密文中的指定账号信封
 */
export function decryptMultiAccountEnvelope(bundle, accountId, password) {
  if (!bundle || bundle.format !== VAULT_FORMAT_V2 || !bundle.configured || !bundle.envelopes) {
    throw new Error("多账号密文格式无效或尚未配置");
  }
  const slotId = computeSlotId(bundle.namespace, accountId);
  const env = bundle.envelopes[slotId];
  if (!env) {
    throw new Error("账号或密码错误");
  }
  return decryptRawEnvelope({ ...env, iterations: bundle.iterations }, password);
}

/**
 * 解密标准密文包并做 GCM 完整性校验
 */
export function decryptVaultEnvelope(envelope, password) {
  if (!envelope || envelope.format !== VAULT_FORMAT || !envelope.configured) {
    throw new Error("密文文件格式无效或尚未配置个人保险箱");
  }
  if (typeof password !== "string" || !password.length) {
    throw new Error("请输入主密码");
  }
  const salt = Buffer.from(envelope.salt, "base64");
  const iv = Buffer.from(envelope.iv, "base64");
  const combined = Buffer.from(envelope.ciphertext, "base64");
  if (combined.length <= 16) {
    throw new Error("密文长度损坏");
  }
  const iterations = Number(envelope.iterations) || VAULT_ITERATIONS;
  const key = crypto.pbkdf2Sync(Buffer.from(password, "utf8"), salt, iterations, 32, "sha256");

  try {
    const encrypted = combined.subarray(0, combined.length - 16);
    const authTag = combined.subarray(combined.length - 16);
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(authTag);
    const plainBuf = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return JSON.parse(plainBuf.toString("utf8"));
  } catch {
    throw new Error("主密码错误或密文已被篡改");
  } finally {
    key.fill(0);
  }
}

/**
 * 终端无回显密码读取
 */
function promptHidden(label, variable = "WEALTH_VAULT_PASSWORD") {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      reject(new Error(`非交互终端请通过环境变量 ${variable} 提供密码`));
      return;
    }
    const stdin = process.stdin;
    const stdout = process.stdout;
    stdout.write(label);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const onData = (ch) => {
      if (ch === "\u0003") {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.removeListener("data", onData);
        stdout.write("\n");
        reject(new Error("用户已取消"));
        return;
      }
      if (ch === "\r" || ch === "\n") {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.removeListener("data", onData);
        stdout.write("\n");
        resolve(value);
        return;
      }
      if (ch === "\u007f" || ch === "\b") {
        if (value.length > 0) {
          value = value.slice(0, -1);
          stdout.write("\b \b");
        }
        return;
      }
      value += ch;
      stdout.write("*");
    };
    stdin.on("data", onData);
  });
}

async function getPassword(confirm = false) {
  if (process.env.WEALTH_VAULT_PASSWORD) {
    return process.env.WEALTH_VAULT_PASSWORD;
  }
  const p1 = await promptHidden("请输入个人保险箱主密码（至少 6 位，输入隐藏）：");
  if (p1.length < MIN_PASSWORD_LEN) {
    throw new Error(`主密码长度不能少于 ${MIN_PASSWORD_LEN} 位`);
  }
  if (confirm) {
    const p2 = await promptHidden("请再次输入主密码确认：");
    if (p1 !== p2) throw new Error("两次输入的主密码不一致");
  }
  return p1;
}

export function mergeHostUserState(plainObj, hostStatePath = DEFAULT_HOST_STATE_PATH) {
  const merged = { ...(plainObj || {}) };
  if (!hostStatePath || !fs.existsSync(hostStatePath)) {
    return { merged, hostMergedKeys: [] };
  }
  const host = JSON.parse(fs.readFileSync(hostStatePath, "utf8"));
  if (!host || typeof host !== "object") return { merged, hostMergedKeys: [] };
  const mergedKeys = [];
  for (const key of ["financingV32", "decisionJournal", "creditCushion", "qqqmStore", "semiProfile"]) {
    if (Object.hasOwn(host, key)) {
      merged[key] = host[key];
      mergedKeys.push(key);
    }
  }
  const hostTs = Date.parse(host.updated_at || "") || 0;
  const plainTs = Date.parse(merged.updatedAt || "") || 0;
  if (hostTs > plainTs) merged.updatedAt = host.updated_at;
  else if (!merged.updatedAt) merged.updatedAt = new Date().toISOString();
  return { merged, hostMergedKeys: mergedKeys, hostUpdatedAt: host.updated_at || null };
}

export function hostSummary(merged, hostUpdatedAt) {
  const store = merged.qqqmStore;
  const books = store?.books || {};
  const main = books.b_main || books.b_usd_main || books[store?.bookOrder?.[0]] ||
    books[store?.activeBookId] || Object.values(books)[0];
  const name = String(main?.name || "无").replace(/[\p{C}\r\n]/gu, "").replace(/\d+(?:[.,]\d+)*/g, "＊").slice(0, 32);
  const fills = Array.isArray(main?.fills) ? main.fills : [];
  const latest = fills.map(f => f?.date).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().at(-1);
  const held = Object.entries(merged.financingV32?.positions || {})
    .filter(([symbol, p]) => /^(?:QQQ|\d{6})$/.test(symbol) && p?.status === "held").map(([s]) => s);
  const history = merged.financingV32?.history;
  const time = Number.isFinite(Date.parse(hostUpdatedAt)) ? new Date(hostUpdatedAt).toISOString() : "未读取";
  return [
    `主机时间 ${time}`,
    `主账本「${name}」 · ${fills.length} 笔成交 · 最新 ${latest || "无"}`,
    `V3.2 已开融资 ${held.join("、") || "无"} · 历史 ${Array.isArray(history) ? history.length : 0} 条`,
    `安全垫 ${merged.creditCushion ? "有" : "无"} · SMH 参数 ${merged.semiProfile ? "有" : "无"}`,
  ].join("\n");
}

export async function pushEnvelopeToCloud(envelope, adminPassword, apiBase = DEFAULT_CLOUD_API_BASE, request = fetch) {
  if (!validateEncryptedVaultEnvelope(envelope)) throw new Error("未推送，请核对密文格式、大小与隐私审计结果");
  const endpoint = new URL(apiBase);
  if (endpoint.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(endpoint.hostname)) {
    throw new Error("云端鉴权需要 HTTPS，请检查服务地址");
  }
  async function call(stage, route, options) {
    let res;
    try {
      res = await request(apiBase + route, { ...options, redirect: "error", cache: "no-store",
        signal: AbortSignal.timeout(15000) });
    } catch {
      throw new Error(`${stage}网络异常或超时，请检查网络和服务地址后重新核对云端版本`);
    }
    if (res.status !== 200) {
      const hint = res.status === 401 ? "请检查管理员密码或重新认证" :
        res.status === 409 ? "云端版本已变化，请先核对" : "请检查服务配置和密文格式后重试";
      throw new Error(`${stage}失败 (HTTP ${res.status})，${hint}`);
    }
    const result = await res.json().catch(() => null);
    if (result?.ok !== true) throw new Error(`${stage}响应异常，请检查同步服务后重试`);
    return result;
  }
  const auth = await call("管理员鉴权", "/api/admin/auth", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: adminPassword }),
  });
  if (!auth.token) throw new Error("管理员鉴权未返回令牌，请检查服务配置");
  const pushed = await call("云端推送", "/api/vault/blob", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${auth.token}` },
    body: JSON.stringify({ envelope, force: true }),
  });
  const check = await call("云端回查", "/api/vault/blob", { method: "GET" });
  if (!Number.isSafeInteger(pushed.revision) || pushed.revision < 1 || check.exists !== true ||
      pushed.revision !== check.revision || pushed.vaultUpdatedAt !== envelope.updatedAt ||
      check.vaultUpdatedAt !== envelope.updatedAt || !isDeepStrictEqual(check.envelope, envelope)) {
    throw new Error("云端回查版本、时间或密文不一致，未确认同步成功。请检查是否有其他设备推送，再核对后重试");
  }
  return pushed;
}

async function pushAndReport(envelope, masterPassword = null) {
  let admin = process.env.WEALTH_ADMIN_PASSWORD;
  if (!admin) {
    admin = await promptHidden(masterPassword
      ? "请输入管理员密码（仅当两者相同且同意将主密码用于云端鉴权时直接回车） "
      : "请输入云端管理员密码 ", "WEALTH_ADMIN_PASSWORD");
    if (!admin && masterPassword) admin = masterPassword;
  }
  if (!admin) throw new Error("未输入管理员密码，未推送");
  const result = await pushEnvelopeToCloud(envelope, admin);
  console.log(`✅ 云端回查一致 · revision=${result.revision} · updatedAt=${result.vaultUpdatedAt}`);
}

async function auditAndPush(envelope, password) {
  console.log("\n2) 正在执行隐私审计…");
  const audit = spawnSync(process.execPath, [path.join(__dirname, "audit_privacy.mjs")],
    { stdio: "inherit", env: { PATH: process.env.PATH } });
  if (audit.status !== 0) throw new Error("隐私审计未通过，已停止推送");
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const prompt = new AbortController();
  rl.once("close", () => prompt.abort());
  rl.once("SIGINT", () => prompt.abort());
  let answer;
  try {
    answer = await rl.question(`\n3) 核对摘要后，是否覆盖 ${new URL(DEFAULT_CLOUD_API_BASE).host} 的云端密文并回查？[Y/n] `,
      { signal: prompt.signal });
  } catch {
    throw new Error("未收到推送确认，已停止，未推送到云端");
  } finally {
    rl.close();
  }
  if (!/^(?:y|yes)?$/i.test(answer.trim())) {
    console.log("已跳过云端推送，仅生成本地密文。");
    return;
  }
  await pushAndReport(envelope, password);
}

async function main() {
  const [cmd, arg1, arg2] = process.argv.slice(2);
  if (!cmd || !["encrypt", "decrypt", "verify", "encrypt-multi", "verify-multi", "push-cloud", "sync"].includes(cmd)) {
    console.log(`用法：
  node tools/vault-cli.mjs sync          [单账号明文JSON] [密文输出路径]（合并主机、审计、可选推送并回查）
  node tools/vault-cli.mjs encrypt       [单账号明文JSON] [密文输出路径]（自动合并主机 user-state.json）
  node tools/vault-cli.mjs push-cloud    [密文路径，默认 public/data/vault.enc.json]（秒推盲密文至 otterwealth.win）
  node tools/vault-cli.mjs encrypt-multi [多账号明文JSON，默认 tools/accounts-vault.local.json] [密文输出路径]
  node tools/vault-cli.mjs verify        [密文路径，默认 public/data/vault.enc.json]
  node tools/vault-cli.mjs verify-multi  [密文路径]（配合 WEALTH_VAULT_ACCOUNT 与 WEALTH_VAULT_PASSWORD）
  node tools/vault-cli.mjs decrypt       [密文路径，默认 public/data/vault.enc.json] [输出明文路径]`);
    process.exit(cmd ? 1 : 0);
  }

  if (cmd === "push-cloud") {
    const encPath = path.resolve(arg1 || DEFAULT_ENC_PATH);
    if (!fs.existsSync(encPath)) {
      throw new Error(`找不到密文文件：${encPath}`);
    }
    const envelope = JSON.parse(fs.readFileSync(encPath, "utf8"));
    await pushAndReport(envelope);
    return;
  }

  if (cmd === "encrypt-multi") {
    const inputPath = path.resolve(arg1 || DEFAULT_MULTI_PLAIN_PATH);
    const outputPath = path.resolve(arg2 || DEFAULT_ENC_PATH);
    if (!fs.existsSync(inputPath)) {
      console.error(`❌ 找不到多账号明文配置文件：${inputPath}`);
      console.error(`请先复制模板：cp tools/accounts-vault.template.json tools/accounts-vault.local.json`);
      process.exit(1);
    }
    const rawObj = JSON.parse(fs.readFileSync(inputPath, "utf8"));
    const bundle = encryptMultiAccountVault(rawObj);
    // 逐信封解密自检
    for (const acct of rawObj.accounts || []) {
      const id = normalizeAccountId(acct.accountId || acct.id);
      const pwd = acct.passwordEnv ? process.env[acct.passwordEnv] : acct.password;
      const decoded = decryptMultiAccountEnvelope(bundle, id, pwd);
      if (decoded.schema !== "wealth-mobile-vault.v2" || decoded.accountId !== id) {
        throw new Error(`账号「${id}」加密自检失败`);
      }
    }
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, JSON.stringify(bundle, null, 2) + "\n", "utf8");
    console.log(`✅ 多账号端到端 AES-256-GCM 加密成功并逐个自检通过！（共 ${Object.keys(bundle.envelopes).length} 个匿名隔离信封）`);
    console.log(`   输出密文：${outputPath}`);
    console.log(`   提醒：请切勿将明文文件 ${path.basename(inputPath)} 上传到任何云端仓库。`);
    return;
  }

  if (cmd === "verify-multi") {
    const inputPath = path.resolve(arg1 || DEFAULT_ENC_PATH);
    const bundle = JSON.parse(fs.readFileSync(inputPath, "utf8"));
    const acctId = process.env.WEALTH_VAULT_ACCOUNT || "";
    if (!acctId) throw new Error("请通过 WEALTH_VAULT_ACCOUNT 传入待核验账号名");
    const pwd = await getPassword(false);
    const data = decryptMultiAccountEnvelope(bundle, acctId, pwd);
    const bookCount = Object.keys(data.qqqmStore?.books || {}).length;
    const managedCount = Array.isArray(data.managedAccounts) ? data.managedAccounts.length : 0;
    console.log(`✅ 账号核验通过：${data.ownerLabel}（role=${data.role}）`);
    console.log(`   自己账本：${bookCount} 个 · 托管成员视角：${managedCount} 个`);
    return;
  }

  if (cmd === "encrypt" || cmd === "sync") {
    const inputPath = path.resolve(arg1 || DEFAULT_PLAIN_PATH);
    const outputPath = path.resolve(arg2 || DEFAULT_ENC_PATH);
    if (!fs.existsSync(inputPath)) {
      console.error(`❌ 找不到明文输入文件：${inputPath}`);
      console.error(`请先复制模板：cp tools/personal-vault.template.json tools/personal-vault.local.json`);
      process.exit(1);
    }
    const rawObj = JSON.parse(fs.readFileSync(inputPath, "utf8"));
    const skipHost = process.env.WEALTH_SKIP_HOST_MERGE === "1";
    const { merged, hostMergedKeys, hostUpdatedAt } = skipHost
      ? { merged: rawObj, hostMergedKeys: [] } : mergeHostUserState(rawObj);
    if (cmd === "sync" && (!hostMergedKeys.length || !Number.isFinite(Date.parse(hostUpdatedAt)))) {
      throw new Error("未读取到有效的主机档案，请先刷新桌面导览并检查本机同步状态");
    }
    console.log(hostSummary(merged, hostUpdatedAt));
    if (hostMergedKeys.length && (!hostMergedKeys.includes("qqqmStore") || !hostMergedKeys.includes("semiProfile"))) {
      console.warn("⚠️ 主机档案缺少账本或 SMH 参数，缺失部分沿用草稿，请核对后再推送。");
    }
    if (!merged.updatedAt) merged.updatedAt = new Date().toISOString();
    const password = await getPassword(true);
    const envelope = encryptVaultPayload(merged, password);
    // 立即自检一次解密一致性
    const check = decryptVaultEnvelope(envelope, password);
    if (check.schema !== "wealth-mobile-vault.v1") {
      throw new Error("加密自检校验失败");
    }
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, JSON.stringify(envelope, null, 2) + "\n", "utf8");
    console.log(`✅ 端到端 AES-256-GCM 加密成功并完成自检！`);
    if (cmd === "sync") await auditAndPush(envelope, password);
    return;
  }

  if (cmd === "verify") {
    const inputPath = path.resolve(arg1 || DEFAULT_ENC_PATH);
    const envelope = JSON.parse(fs.readFileSync(inputPath, "utf8"));
    const password = await getPassword(false);
    const data = decryptVaultEnvelope(envelope, password);
    const semi = data.semiProfile || {};
    const bookCount = Object.keys(data.qqqmStore?.books || {}).length;
    const journalCount = Array.isArray(data.decisionJournal) ? data.decisionJournal.length : 0;
    console.log(`✅ 密码验证通过，密文完整未篡改！`);
    console.log(`   标签：${data.ownerLabel} · 更新时间：${data.updatedAt}`);
    console.log(`   包含模块：两融V3.2(${data.financingV32 ? "已配置" : "空"}) · SMH持仓(${semi.smhValue ? "已配置" : "空"}) · QQQM账本(${bookCount}个) · 决策日志(${journalCount}条)`);
    return;
  }

  if (cmd === "decrypt") {
    const inputPath = path.resolve(arg1 || DEFAULT_ENC_PATH);
    const envelope = JSON.parse(fs.readFileSync(inputPath, "utf8"));
    const password = await getPassword(false);
    const data = decryptVaultEnvelope(envelope, password);
    if (arg2) {
      const out = path.resolve(arg2);
      fs.writeFileSync(out, JSON.stringify(data, null, 2) + "\n", "utf8");
      console.log(`✅ 已解密写入：${out}（请注意妥善保管本地明文）`);
    } else {
      console.log(JSON.stringify(data, null, 2));
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch((err) => {
    console.error(`❌ ${err instanceof SyntaxError ? "JSON 格式错误，请检查输入文件" : err.message}`);
    process.exit(1);
  });
}
