#!/usr/bin/env node
/**
 * 财富手机APP · 铁血隐私零泄露门禁审计器
 *
 * 扫描 public/ 全目录（透明公开产物），严格拦截：
 * 1. 个人持仓数字（家庭总资产、港美股总权益、SMH 持仓市值与私人成本价）
 * 2. 个人券商与资产看板（华西证券、8765 资产服务、18766 本机提醒服务）
 * 3. 本机用户名与绝对文件路径（/Users/hertz）
 * 4. 公开快照中残余的个人告警节点（semiconductor.alerts / SELL_APPROACH_COST）
 * 5. vault.enc.json 若存在，校验其不含明文持仓键（financingV32 / semiProfile / qqqmStore / decisionJournal）
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "..", "public");

const TEXT_EXTS = new Set([".py", ".toml", ".yml", ".yaml", ".html", ".js", ".css", ".json", ".webmanifest", ".svg", ".txt"]);

const RULES = [
  { id: "NO_HOLDING_COMMENTS", regex: /(?:个人持仓|持仓黑卡|持仓成本)[^\n]{0,36}\$\d{3,}(?:[kK]|\s*\/)/, desc: "公开脚本不得在注释中携带持仓数字" },
  { id: "NO_CREDENTIAL_LITERALS", regex: /\b(?:api[_-]?key|app[_-]?secret|admin[_-]?password|access[_-]?token|password)["']?\s*[:=]\s*["'][^"'$\s]{6,}["']/i, desc: "禁止硬编码凭据" },
  { id: "NO_HUAXI", regex: /华西|\bhuaxi\b/i, desc: "禁止个人券商信息" },
  { id: "NO_LOCAL_PORTS", regex: /(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::|%3a)(?:8765|18766)\b|\b\w*port["']?\s*[:=]\s*["']?(?:8765|18766)\b/i, desc: "禁止本机资产或提醒服务" },
  { id: "NO_HOME_PATH", regex: /(?:\/|%2f)Users(?:\/|%2f)hertz/i, desc: "禁止本机用户路径" },
  { id: "NO_PRIVATE_CONFIG", regex: /wide_tracker|armed_rules|SELL_APPROACH_COST|semiconductor\s*\.\s*alerts|(?:semi|wide)_alert_config\.json|user-state\.json|v2_semi_alerts|osascript|LaunchAgent/i, desc: "禁止个人监控、配置或本机脚本" },
  { id: "NO_HOLDING_TOTALS", regex: /(?<![\w.])(?:230|175|36)[,_]?000(?:\.0+)?(?![\w.])/, desc: "禁止个人持仓或总资产数值" },
  { id: "NO_PERSONAL_COST", regex: /(?:smhAvgCost|avg_?cost|cost_?basis|cost_?price|price|解套|冲击|成本价?|杜绝|防)["'\s:=（$]*620(?:\.0+)?(?![\d.])/i, desc: "禁止个人成本价" },
  { id: "NO_PERSONAL_COMMISSION", regex: /万\s*0\.45/, desc: "禁止个人协商佣金条款" },
];

const PACKS = new Map([
  ["data/snapshot-public.js", "wealthGuideV2"],
  ["data/snapshot-core.js", "wealthGuideV2Core"],
  ["data/snapshot-replay.js", "wealthGuideV2Replay"],
  ["data/analogs-public.js", "wealthGuideAnalogs"],
  ["data/desktop-snapshot.js", "wealthGuideV2"],
  ["data/lei-snapshot.json", null],
  ["data/manifest.json", null],
]);

// Never evaluate recovered JS. Scan both the raw bytes and decoded JSON so
// escaped keys and string literals cannot conceal private configuration.
function inspectPack(rel, content) {
  const name = PACKS.get(rel);
  let payload = content.trim();
  if (name) {
    if (name === "wealthGuideAnalogs") payload = payload.replace(/^\/\/[^\n]*\n/, "");
    const prefix = "window." + name + " = ";
    if (!payload.startsWith(prefix) || !payload.endsWith(";")) throw new Error("Invalid wrapper");
    payload = payload.slice(prefix.length, -1);
  }
  const value = JSON.parse(payload);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid object");
  if (name?.startsWith("wealthGuideV2") && value.public_mode !== true) throw new Error("Not public");
  if (rel === "data/desktop-snapshot.js" && (value.cloud_source !== "otterwealth.win" || !value.sanitized_at)) {
    throw new Error("Missing desktop public metadata");
  }
  if (rel === "data/lei-snapshot.json" && value.cloud_source !== "otterwealth.win") {
    throw new Error("Missing LEI public metadata");
  }
  const decoded = JSON.stringify(value);
  if (/"(?:alerts|avg_cost|smhAvgCost|familyTotalWealth|smhValue|totalEquity|semiProfile|qqqmStore|managedAccounts|decisionJournal|financingV32|user_state|deviceSecret|password|api_key|secret_hash|pass_hash|pass_salt|store_json|syncCode|adminPassword)"\s*:/i.test(decoded)) {
    throw new Error("Private data field");
  }
  // LEI event offsets count public bars. They occasionally equal a private
  // default, so only exclude integer offsets in the scanner's index fields.
  const fields = rel === "data/lei-snapshot.json"
    ? decoded.replace(/"\w+_idx":\d+(?=[,}])/g, "") : decoded;
  if (/(?<![\w.])(?:620|8765|18766)(?:\.0+)?(?![\w.])/.test(fields)) {
    throw new Error("Unexpected private default in public data");
  }
  return decoded;
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function main() {
  const forbiddenFredDir = path.join(PUBLIC_DIR, "data", "fred");
  if (fs.existsSync(forbiddenFredDir)) {
    console.error("❌ 隐私与目录卫生门禁失败：public/data/fred 不应存在于公开静态目录中，请将其移至 collector/.cache/fred！");
    process.exit(1);
  }
  const root = path.dirname(PUBLIC_DIR);
  const workflows = path.join(root, ".github/workflows");
  const files = [
    ...walk(PUBLIC_DIR),
    ...(fs.existsSync(workflows) ? walk(workflows) : []),
    ...["collector", "collector/desktop", "collector/lei"].flatMap(dir =>
      fs.readdirSync(path.join(root, dir)).filter(name => name.endsWith(".py")).map(name => path.join(root, dir, name))),
    ...walk(path.join(root, "cloud/src")),
    path.join(root, "cloud/wrangler.toml"),
  ];
  const violations = [];
  let scanned = 0;

  for (const file of files) {
    const ext = path.extname(file).toLowerCase();
    if (!TEXT_EXTS.has(ext)) continue;
    scanned += 1;
    const rel = path.relative(PUBLIC_DIR, file).split(path.sep).join("/");
    const content = fs.readFileSync(file, "utf8");

    if (rel === "data/vault.enc.json") {
      const obj = JSON.parse(content);
      const forbiddenPlainKeys = [
        "financingV32", "semiProfile", "qqqmStore", "decisionJournal",
        "smhAvgCost", "familyTotalWealth", "managedAccounts", "accountId",
        "displayName", "permissions", "password", "admin", "member",
      ];
      for (const k of forbiddenPlainKeys) {
        if (Object.hasOwn(obj, k) || content.includes(`"${k}"`)) {
          violations.push({ rel, rule: "VAULT_MUST_BE_ENCRYPTED", detail: `密文文件中发现未加密明文字段 ${k}` });
        }
      }
      if (obj.format === "wealth-vault-enc-v2") {
        if (!obj.envelopes || typeof obj.envelopes !== "object" || !obj.namespace) {
          violations.push({ rel, rule: "VAULT_V2_MALFORMED", detail: "v2 多账号密文缺少 namespace 或 envelopes" });
        } else {
          for (const slotKey of Object.keys(obj.envelopes)) {
            if (!/^[a-f0-9]{64}$/.test(slotKey)) {
              violations.push({ rel, rule: "VAULT_SLOT_MUST_BE_HASH", detail: `v2 信封键名必须为匿名 SHA-256 哈希，禁止明文账号名：${slotKey}` });
            }
          }
        }
      }
      continue;
    }

    let decoded = "";
    if (PACKS.has(rel)) {
      try {
        decoded = inspectPack(rel, content);
      } catch (error) {
        violations.push({ rel, rule: "PUBLIC_PACK", detail: error instanceof SyntaxError ? "Invalid JSON" : error.message });
      }
    }
    if (rel.startsWith("../") && /\b(?:620|8765|18766)\b/.test(content)) {
      violations.push({ rel, rule: "NO_LOCAL_DEFAULTS", detail: "上云脚本不得硬编码私人成本和端口" });
    }
    for (const rule of RULES) {
      const match = content.match(rule.regex) || decoded.match(rule.regex);
      if (match) {
        const line = content.slice(0, match.index).split("\n").length;
        violations.push({
          rel,
          line,
          rule: rule.id,
          detail: rule.desc,
        });
      }
    }
  }

  if (violations.length > 0) {
    console.error(`❌ 隐私零泄露门禁审计失败！共发现 ${violations.length} 处违规：`);
    for (const v of violations) {
      console.error(`   - [${v.rule}] ${v.rel}${v.line ? `:${v.line}` : ""} -> ${v.detail}`);
    }
    process.exit(1);
  }

  console.log(`✅ 隐私零泄露门禁审计通过！共扫描 ${scanned} 个公开文件和云端源文件，0 处个人持仓/隐私泄露。`);
}

main();
