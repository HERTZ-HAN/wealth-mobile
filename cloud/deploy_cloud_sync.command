#!/bin/bash
# ==============================================================================
# 财富手机APP · Cloudflare Workers + D1 一键自动部署联调脚本
# 使用方式：双击本文件（或在终端运行 bash cloud/deploy_cloud_sync.command）
# 全程只需在浏览器点 1 次 Allow 授权，后面建库、建表、配密钥、部署、回填、推送全自动完成！
# ==============================================================================
set -euo pipefail

APP_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CLOUD_DIR="$APP_ROOT/cloud"
cd "$CLOUD_DIR"

echo ""
echo "=========================================================="
echo "  财富研究手机版 · Cloudflare Workers + D1 一键部署上线"
echo "=========================================================="
echo ""

# 1. 检查或引导 Wrangler 登录（只需浏览器点一次 Allow）
if ! npx --yes wrangler whoami >/dev/null 2>&1; then
  echo "1) 即将打开浏览器 Cloudflare 授权页，请在浏览器点击 Allow..."
  npx --yes wrangler login
else
  echo "1) ✅ 已检测到 Cloudflare 登录态"
fi

# 2. 创建或复用 D1 数据库 wealth-mobile-ledgers
DB_NAME="wealth-mobile-ledgers"
DB_ID="$(npx --yes wrangler d1 list --json 2>/dev/null | /usr/bin/python3 -c '
import json, sys
try:
    rows = json.load(sys.stdin)
    for r in rows:
        if r.get("name") == "wealth-mobile-ledgers":
            print(r.get("uuid") or r.get("id") or "")
            break
except Exception:
    pass
')"

if [ -z "$DB_ID" ]; then
  echo "2) 正在创建 D1 数据库：$DB_NAME ..."
  CREATE_OUT="$(npx --yes wrangler d1 create "$DB_NAME" 2>&1)"
  echo "$CREATE_OUT"
  DB_ID="$(printf '%s' "$CREATE_OUT" | /usr/bin/python3 -c '
import re, sys
t = sys.stdin.read()
m = re.search(r"database_id\s*=\s*\"([0-9a-f-]{36})\"", t)
if m: print(m.group(1))
')"
fi

if [ -z "$DB_ID" ]; then
  echo "❌ 未能自动提取 D1 database_id，请检查上方输出。"
  exit 1
fi
echo "   ✅ D1 database_id = $DB_ID"

# 回填 wrangler.toml
/usr/bin/python3 - "$CLOUD_DIR/wrangler.toml" "$DB_ID" <<'PY'
import re, sys
from pathlib import Path
p = Path(sys.argv[1])
txt = p.read_text(encoding="utf-8")
txt = re.sub(r'database_id\s*=\s*"[^"]+"', f'database_id = "{sys.argv[2]}"', txt)
p.write_text(txt, encoding="utf-8")
PY

# 3. 执行远程建表
echo "3) 正在远程初始化数据库表结构（schema.sql）..."
npx --yes wrangler d1 execute "$DB_NAME" --remote --file="$CLOUD_DIR/schema.sql"

# 4. 部署 Worker 并捕获线上 URL
echo "4) 正在部署 Cloudflare Worker..."
DEPLOY_OUT="$(npx --yes wrangler deploy 2>&1)"
echo "$DEPLOY_OUT"
WORKER_URL="$(printf '%s' "$DEPLOY_OUT" | /usr/bin/python3 -c '
import re, sys
t = sys.stdin.read()
m = re.search(r"(https://[a-zA-Z0-9.-]+\.workers\.dev)", t)
if m: print(m.group(1))
')"

if [ -z "$WORKER_URL" ]; then
  echo "❌ 未能从部署输出中提取 workers.dev URL，请检查上方输出。"
  exit 1
fi
echo "   ✅ Worker 线上地址：$WORKER_URL"

# 5. 设置 ADMIN_PASSWORD Secret（用于管理员解锁全员总览；隐藏输入，绝不入 Git）
echo "5) 配置管理员全员查看密码 ADMIN_PASSWORD（建议与手机版解锁密码一致）："
read -r -s -p "   请输入 ADMIN_PASSWORD（输入隐藏，回车跳过则保持原有）: " ADMIN_PWD
echo ""
if [ -n "$ADMIN_PWD" ]; then
  printf '%s' "$ADMIN_PWD" | npx --yes wrangler secret put ADMIN_PASSWORD
  unset ADMIN_PWD
  echo "   ✅ 已写入 Worker Secret ADMIN_PASSWORD"
fi

# 6. 回填线上 SYNC_API_BASE 到前端，并跑隐私门禁后推送上线
echo "6) 正在将 Worker 地址回填至前端并发布 GitHub Pages..."
TAG="20261219-v3.6"
/usr/bin/python3 - "$APP_ROOT" "$WORKER_URL" "$TAG" <<'PY'
import re, sys
from pathlib import Path
root = Path(sys.argv[1])
url = sys.argv[2].rstrip("/")
tag = sys.argv[3]

cs = root / "public/js/cloud-sync.js"
t = cs.read_text(encoding="utf-8")
t = re.sub(r'const SYNC_API_BASE\s*=\s*"[^"]*";', f'const SYNC_API_BASE = "{url}";', t)
cs.write_text(t, encoding="utf-8")

idx = root / "public/index.html"
ih = idx.read_text(encoding="utf-8")
ih = re.sub(r'\?v=20261219-v[\d.]+', f'?v={tag}', ih)
idx.write_text(ih, encoding="utf-8")

sw = root / "public/sw.js"
st = sw.read_text(encoding="utf-8")
st = re.sub(r'wealth-mobile-v\d+-shell-\d+', 'wealth-mobile-v36-shell-20261219', st)
st = re.sub(r'wealth-mobile-v\d+-data-\d+', 'wealth-mobile-v36-data-20261219', st)
sw.write_text(st, encoding="utf-8")
PY

cd "$APP_ROOT"
node tools/audit_privacy.mjs
git add cloud/wrangler.toml cloud/deploy_cloud_sync.command public/js/cloud-sync.js public/index.html public/sw.js
if ! git diff --cached --quiet; then
  git commit -m "feat: 上线 Cloudflare Workers+D1 云端同步地址并启用全员实时汇总"
  git push origin main
fi

echo ""
echo "🎉 全部完成！约 30 秒后打开 https://hertz-han.github.io/wealth-mobile/"
echo "   - 亲友免账号打开即用、自动静默同步云端；"
echo "   - 你输入密码解锁后，建仓页「全部总览」即可实时看到所有人最新进度！"
echo ""
