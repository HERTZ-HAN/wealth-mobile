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

const TEXT_EXTS = new Set([".html", ".js", ".css", ".json", ".webmanifest", ".svg", ".txt"]);

const RULES = [
  { id: "NO_HOLDING_COMMENTS", regex: /(?:个人持仓|持仓黑卡|持仓成本)[^\n]{0,36}\$\d{3,}(?:[kK]|\s*\/)/, desc: "公开脚本不得在注释中携带持仓数字" },
  { id: "NO_CREDENTIAL_LITERALS", regex: /\b(?:api[_-]?key|app[_-]?secret|admin[_-]?password|access[_-]?token|password)\s*[:=]\s*["'][^"'$\s]{6,}["']/i, desc: "公开文件不得包含硬编码凭据" },
  { id: "NO_HUAXI", regex: /华西|\bhuaxi\b/i, desc: "禁止包含个人券商（华西）信息" },
  { id: "NO_LOCAL_PORTS", regex: /127\.0\.0\.1:8765|localhost:18766/i, desc: "禁止包含本机资产/提醒端口" },
  { id: "NO_HOME_PATH", regex: /\/Users\/hertz/i, desc: "禁止包含本机用户名与绝对路径" },
  { id: "NO_FAMILY_ASSET", regex: /familyTotalWealth\s*:\s*230000|\b230000\b/, desc: "禁止包含个人家庭总资产数字" },
  { id: "NO_EQUITY_ASSET", regex: /totalEquity\s*:\s*175000|\b175000\b/, desc: "禁止包含个人账户权益数字" },
  { id: "NO_SMH_VALUE", regex: /smhValue\s*:\s*36000/, desc: "禁止包含个人 SMH 持仓市值" },
  {
    id: "NO_PERSONAL_COST_620",
    regex: /smhAvgCost\s*:\s*620|解套\s*\$620|冲击\s*\$620|成本价（\$620）|杜绝\s*\$620|防\s*\$620|price:\s*620|avg_cost.*620|SELL_APPROACH_COST/,
    desc: "禁止包含 SMH 个人成本价（$620）或成本预警",
  },
  { id: "NO_PERSONAL_COMMISSION", regex: /万\s*0\.45/, desc: "禁止包含个人协商佣金条款" },
  { id: "NO_SEMI_ALERTS_IN_SNAPSHOT", regex: /"armed_rules"\s*:|"SELL_APPROACH_COST"/, desc: "公开快照严禁包含个人成本哨兵 alerts" },
];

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
  const files = walk(PUBLIC_DIR);
  const violations = [];
  let scanned = 0;

  for (const file of files) {
    const ext = path.extname(file).toLowerCase();
    if (!TEXT_EXTS.has(ext)) continue;
    scanned += 1;
    const rel = path.relative(PUBLIC_DIR, file);
    const content = fs.readFileSync(file, "utf8");

    if (rel === path.join("data", "vault.enc.json")) {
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

    for (const rule of RULES) {
      const match = content.match(rule.regex);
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

  console.log(`✅ 隐私零泄露门禁审计通过！共扫描 ${scanned} 个公开文件，0 处个人持仓/隐私泄露。`);
}

main();
