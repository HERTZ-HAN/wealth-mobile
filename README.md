# Easy赚 · 手机版 PWA

[打开正式版](https://hertz-han.github.io/wealth-mobile/)。原生 HTML、CSS、JavaScript，无需安装前端框架。手机端与桌面工作台分别维护。

## 四个入口

- **今日**先看本周融资、纳指买入节奏和半导体信号。建仓时间线标出已成交、下一笔和后续日期，点开查看账本。下次周检可查最近一次切换、信用与均线依据。个人持仓卡可隐藏金额。
- **建仓**可切换人民币 ETF 和美元 QQQM。点账本名换本，点右侧更多按钮管理、分享或导入导出。未设日期且没有成交的账本只显示试算。今日页按本人有效计划的最近一笔跳到账本。登记成交只更新账本。
- **行情**集中显示纳指、标普和半导体的收盘价与涨跌。点收盘行可切换上方走势，全屏后沿图表长边拖动查值。场内 ETF 溢价可在行情或建仓页比价。
- **研究**分为收益分布、历史回测、研报与工具。点胜率或赔率 Ω 查看计算口径，展开统计详情查看样本和区间。融资情景试算不改动周检和账本。研报可用目录跳转。

两融全期曲线用已结束的轮次绘制，横轴表示相对纯持有底仓的收益差。胜率为跑赢底仓的轮次占比，赔率 Ω 为正超额收益之和除以负超额收益绝对值之和。纳指建仓与半导体按一年持有收益统计。只有汇总数据时，曲线按三个分位值绘制并标明「示意」，面积不能当作实际概率。

右上角可切换外观、查看各项数据日期和刷新行情。今日页下方和研究工具中均可打开决策日志。

## 数据与隐私

- 首次打开默认显示公开行情。右上角锁头在本机解密个人保险箱。支持单密码 v1 与分账号 v2，使用 PBKDF2-SHA256（310,000 次）和 AES-256-GCM。解锁后的编辑加密保存在本设备，可导出密文备份。自动锁定或手动锁定会清除解锁会话。
- 默认解锁只在本机使用密码。管理员选择“同时连接云端总览”时，同一密码还会经 HTTPS 发送至配置的 Cloudflare Worker 验证。也可解锁后在“建仓 → 云端总览”单独输入管理员密码。个人保险箱内容不随管理员登录上传。
- **访客账本由浏览器本地保存，并同步到 Cloudflare Worker 与 D1，管理员可查看和代管**。访客记录与个人加密账本相互独立。访客找回名和口令用于换机找回。分享文字和单本 JSON 导出均含明文，请自行保管。
- GitHub Actions 在指定时段更新公开快照。以页面显示的日期为准。首次联网缓存成功后，离线可打开主应用、最近的行情和密文，以及已缓存的文章。回测日线首次查看时单独下载，成功缓存后可离线查看。同一时间戳的核心快照与回测包才能合并。云端同步需要联网，浏览器清理网站数据会移除本机记录与缓存。

## 一、如何加密并同步你的个人持仓（仅你在 Mac 操作）

1. 在本目录双击或运行终端脚本：
   ```bash
   ./sync_personal_vault.command
   ```
2. 首次运行会自动生成本机专属配置文件 `tools/personal-vault.local.json`（已被 `.gitignore` 严格屏蔽，**绝对不会**进入 Git 历史）。
3. 填入你的真实持仓配置（SMH 成本/市值/总权益、账户 A 两融状态、QQQM 账本、决策日志）后保存。
4. 再次运行 `./sync_personal_vault.command`，按提示隐藏输入你的主密码，脚本会在本地完成 AES-256-GCM 加密，仅产出密文 `public/data/vault.enc.json` 并通过隐私门禁审计，可选一键推送上线。
5. 用手机右上角的锁头解锁，在账户管理中导出最新密文。手机端修改主密码仅更新本设备，已发布的密文与云端管理员密码保持原样。

---

## 二、常用维护与校验命令

```bash
# Optional rebuild. Reads desktop sources and regenerates the mobile data, vendor files and pages.
node tools/build_mobile_app.mjs

# Scan public files before deployment.
node tools/audit_privacy.mjs

# Test encryption, isolation, application assets and internal links.
node tools/test_vault_and_app.mjs

# Run UI regression with optional Playwright and the matching browser installed.
node tools/test_mobile_ui.cjs --chrome
node tools/test_mobile_ui.cjs --webkit

# Refresh the public snapshot manually.
/opt/homebrew/opt/python@3.12/bin/python3.12 collector/refresh_public.py
```

---

## 三、华为手机 & 苹果手机添加到桌面步骤

- **苹果 iPhone**：用 **Safari** 打开正式版 HTTPS 链接 → 点击底部「分享」按钮 → 下滑选择「**添加到主屏幕**」→ 点击「添加」。
- **华为手机（鸿蒙 4 / 纯血鸿蒙 HarmonyOS NEXT）**：用系统自带「**华为浏览器**」打开正式版 HTTPS 链接 → 点击底部菜单「≡」或「⋯」→ 选择「**添加书签 / 添加到桌面**」→ 确认添加到桌面即可。
- **提示**：如从微信中直接点开链接，请先点右上角 `⋯` 选择「在浏览器打开」。
