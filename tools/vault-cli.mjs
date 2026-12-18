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
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

export const VAULT_FORMAT = "wealth-vault-enc-v1";
export const VAULT_KDF = "PBKDF2-SHA256";
export const VAULT_ITERATIONS = 310000;
export const VAULT_CIPHER = "AES-256-GCM";
export const MIN_PASSWORD_LEN = 6;

const DEFAULT_PLAIN_PATH = path.join(ROOT, "tools", "personal-vault.local.json");
const DEFAULT_ENC_PATH = path.join(ROOT, "public", "data", "vault.enc.json");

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
  };

  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(Buffer.from(password, "utf8"), salt, VAULT_ITERATIONS, 32, "sha256");

  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(JSON.stringify(cleanPayload), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  // Web Crypto API 的 AES-GCM 输出将 16 字节 AuthTag 拼接在密文末尾
  const combined = Buffer.concat([encrypted, authTag]);

  // 主动擦除派生密钥缓冲
  key.fill(0);

  return {
    format: VAULT_FORMAT,
    configured: true,
    kdf: VAULT_KDF,
    iterations: VAULT_ITERATIONS,
    cipher: VAULT_CIPHER,
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    ciphertext: combined.toString("base64"),
    updatedAt: cleanPayload.updatedAt,
  };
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
function promptHidden(label) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      reject(new Error("非交互终端请通过环境变量 WEALTH_VAULT_PASSWORD 传入主密码"));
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

async function main() {
  const [cmd, arg1, arg2] = process.argv.slice(2);
  if (!cmd || !["encrypt", "decrypt", "verify"].includes(cmd)) {
    console.log(`用法：
  node tools/vault-cli.mjs encrypt [明文路径，默认 tools/personal-vault.local.json] [密文输出路径，默认 public/data/vault.enc.json]
  node tools/vault-cli.mjs verify  [密文路径，默认 public/data/vault.enc.json]
  node tools/vault-cli.mjs decrypt [密文路径，默认 public/data/vault.enc.json] [输出明文路径]`);
    process.exit(cmd ? 1 : 0);
  }

  if (cmd === "encrypt") {
    const inputPath = path.resolve(arg1 || DEFAULT_PLAIN_PATH);
    const outputPath = path.resolve(arg2 || DEFAULT_ENC_PATH);
    if (!fs.existsSync(inputPath)) {
      console.error(`❌ 找不到明文输入文件：${inputPath}`);
      console.error(`请先复制模板：cp tools/personal-vault.template.json tools/personal-vault.local.json`);
      process.exit(1);
    }
    const rawObj = JSON.parse(fs.readFileSync(inputPath, "utf8"));
    const password = await getPassword(true);
    const envelope = encryptVaultPayload(rawObj, password);
    // 立即自检一次解密一致性
    const check = decryptVaultEnvelope(envelope, password);
    if (check.schema !== "wealth-mobile-vault.v1") {
      throw new Error("加密自检校验失败");
    }
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, JSON.stringify(envelope, null, 2) + "\n", "utf8");
    console.log(`✅ 端到端 AES-256-GCM 加密成功并完成自检！`);
    console.log(`   输出密文：${outputPath}`);
    console.log(`   迭代强度：PBKDF2-SHA256 × ${VAULT_ITERATIONS.toLocaleString()} 次`);
    console.log(`   提醒：请切勿将明文文件 ${path.basename(inputPath)} 上传到任何云端仓库。`);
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
  main().catch((err) => {
    console.error(`❌ ${err.message}`);
    process.exit(1);
  });
}
