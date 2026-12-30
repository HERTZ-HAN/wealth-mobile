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

echo "1) 正在本地合并桌面主机最新状态并使用 PBKDF2-SHA256 (310,000次) + AES-256-GCM 加密..."
node tools/vault-cli.mjs encrypt "$PLAIN_FILE" "$ENC_FILE"

echo ""
echo "2) 正在执行隐私零泄露门禁审计..."
node tools/audit_privacy.mjs

echo ""
read -r -p "3) 是否立即秒推盲密文至 otterwealth.win 云端（手机解锁即刻拉到最新，无需等 GitHub Pages）？[Y/n] " cloud_ans
if [[ -z "$cloud_ans" || "$cloud_ans" =~ ^[Yy]$ ]]; then
  node tools/vault-cli.mjs push-cloud "$ENC_FILE" || echo "⚠️  云端直推未完成，仍可通过下方 Git 静态兜底同步。"
fi

echo ""
if [ -d ".git" ] && git remote get-url origin >/dev/null 2>&1; then
  read -r -p "4) 是否同时将静态密文兜底提交并推送至 GitHub 仓库？[y/N] " ans
  if [[ "$ans" =~ ^[Yy]$ ]]; then
    git add "$ENC_FILE"
    if ! git diff --cached --quiet; then
      git commit -m "chore: 更新端到端加密个人保险箱密文 $(date +'%Y-%m-%d %H:%M')"
      git push
      echo "✅ 已推送静态兜底副本上线！"
    else
      echo "ℹ️  密文未变化，无需重复提交。"
    fi
  else
    echo "ℹ️  已保留静态密文在本地 $ENC_FILE。"
  fi
else
  echo "✅ 加密完成！密文已生成在：$ENC_FILE"
fi
