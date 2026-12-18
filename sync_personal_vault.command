#!/bin/bash
# ==============================================================================
# 财富手机APP · Mac 本机一键加密同步个人保险箱工具
# 双击本文件或在终端执行 ./sync_personal_vault.command
# 明文文件 tools/personal-vault.local.json 永远留在你本机，绝不上传网络！
# ==============================================================================
set -euo pipefail

cd "$(dirname "$0")"
PLAIN_FILE="tools/personal-vault.local.json"
ENC_FILE="public/data/vault.enc.json"

echo ""
echo "=========================================================="
echo "  财富研究手机版 · 个人持仓端到端 AES-256-GCM 加密同步"
echo "=========================================================="
echo ""

if [ ! -f "$PLAIN_FILE" ]; then
  cp tools/personal-vault.template.json "$PLAIN_FILE"
  echo "📝 首次运行已为你创建本机明文配置文件："
  echo "   $PWD/$PLAIN_FILE"
  echo ""
  echo "   （.gitignore 已严格屏蔽该文件，它绝不会被上传到任何仓库）"
  echo "   请先用编辑器打开它填入你的真实持仓与账本，保存后再次运行本脚本！"
  open -e "$PLAIN_FILE" 2>/dev/null || true
  exit 0
fi

echo "1) 正在本地使用 PBKDF2-SHA256 (310,000次) + AES-256-GCM 加密你的持仓..."
node tools/vault-cli.mjs encrypt "$PLAIN_FILE" "$ENC_FILE"

echo ""
echo "2) 正在执行隐私零泄露门禁审计..."
node tools/audit_privacy.mjs

echo ""
if [ -d ".git" ] && git remote get-url origin >/dev/null 2>&1; then
  read -r -p "3) 检测到已绑定远程仓库，是否立即将加密密文推送上线？[y/N] " ans
  if [[ "$ans" =~ ^[Yy]$ ]]; then
    git add "$ENC_FILE"
    git commit -m "chore: 更新端到端加密个人保险箱密文 $(date +'%Y-%m-%d %H:%M')"
    git push
    echo "✅ 已推送上线！约 1 分钟后在苹果/华为手机端刷新即可输入密码解锁最新版。"
  else
    echo "ℹ️  已保留密文在本地 $ENC_FILE，你可稍后自行 git push 发布。"
  fi
else
  echo "✅ 加密完成！密文已生成在：$ENC_FILE"
  echo "   将本仓库推送到 GitHub Pages 或 Cloudflare Pages 后，即可在华为/苹果手机访问。"
fi
