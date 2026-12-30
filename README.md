# Easy赚 · 手机版 PWA

[自定义域名入口（Worker 部署后启用）](https://otterwealth.win/) · [GitHub Pages 源站](https://hertz-han.github.io/wealth-mobile/)。原生 HTML、CSS、JavaScript，无需安装前端框架。手机和桌面共用公开数据源，各自保留策略内核。

## 四个入口

- **今日**先看本周融资、纳指买入节奏和半导体信号。建仓时间线标出已成交、下一笔和后续日期，点开查看账本。下次周检可查最近一次切换、信用与均线依据。个人持仓卡可隐藏金额。
- **建仓**可切换人民币 ETF 和美元 QQQM。点账本名换本，点右侧更多按钮管理、分享或导入导出。未设日期且没有成交的账本只显示试算。今日页按本人有效计划的最近一笔跳到账本。登记成交只更新账本。
- **行情**集中显示纳指、标普和半导体的收盘价与涨跌。点收盘行可切换上方走势，全屏后沿图表长边拖动查值。场内 ETF 溢价可在行情或建仓页比价。
- **研究**分为收益分布、历史回测、研报与工具。点胜率或赔率 Ω 查看计算口径，展开统计详情查看样本和区间。融资情景试算不改动周检和账本。研报可用目录跳转。

两融全期曲线用已结束的轮次绘制，横轴表示相对纯持有底仓的收益差。胜率为跑赢底仓的轮次占比，赔率 Ω 为正超额收益之和除以负超额收益绝对值之和。纳指建仓与半导体按一年持有收益统计。只有汇总数据时，曲线按三个分位值绘制并标明「示意」，面积不能当作实际概率。

打开、回到前台、重新聚焦或联网时会自动检查新版，前台每 5 分钟复查一次。交易时段快照超过 3 分钟，行情页会额外显示「盘中参考」。这些价格只在内存中展示，不参与收盘确认、交易门禁或账本计算。右上角保留手动刷新、外观和日期详情。

## 数据与隐私

- 首次打开默认显示公开行情。右上角锁头在本机解密个人保险箱。支持单密码 v1 与分账号 v2，使用 PBKDF2-SHA256（310,000 次）和 AES-256-GCM。解锁后的编辑加密保存在本设备，可导出密文备份。自动锁定或手动锁定会清除解锁会话。
- 默认解锁只在本机使用密码。管理员选择“同时连接云端总览”时，同一密码还会经 HTTPS 发送至配置的 Cloudflare Worker 验证。也可解锁后在“建仓 → 云端总览”单独输入管理员密码。个人保险箱内容不随管理员登录上传。
- **访客账本由浏览器本地保存，并同步到 Cloudflare Worker 与 D1，管理员可查看和代管**。访客记录与个人加密账本相互独立。访客找回名和口令用于换机找回。分享文字和单本 JSON 导出均含明文，请自行保管。
- GitHub Actions 在指定时段更新公开快照。以页面显示的日期为准。首次联网缓存成功后，离线可打开主应用、最近的行情和密文，以及已缓存的文章。回测日线首次查看时单独下载，成功缓存后可离线查看。同一时间戳的核心快照与回测包才能合并。云端同步需要联网，浏览器清理网站数据会移除本机记录与缓存。
- **切换域名前请在旧入口备份**。新域名与 Pages 的浏览器存储相互独立。访客应先绑定找回名和口令，个人保险箱请导出最新密文。新入口不会自动继承旧站的设备凭据、本地编辑或离线缓存。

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
# Rebuild mobile splits and the manifest offline. Use Python 3.12 and Node 22+.
python3.12 collector/refresh_public.py --split-only
python3.12 collector/refresh_public.py --target manifest

# Scan public files before deployment.
node tools/audit_privacy.mjs

# Test encryption, isolation, application assets and internal links.
node tools/test_vault_and_app.mjs
node tools/test_worker.mjs
node tools/test_freshness.mjs
python3.12 -m py_compile collector/*.py collector/desktop/*.py collector/lei/*.py
python3.12 -m unittest discover -s tools -p 'test_collector*.py' -v

# Run UI regression with optional Playwright and the matching browser installed.
node tools/test_mobile_ui.cjs --chrome
node tools/test_mobile_ui.cjs --webkit
node tools/test_pwa_offline.cjs

# Collect online. The default is all. Other targets are mobile, desktop, lei and manifest.
python3.12 collector/refresh_public.py --target all
```

定时和手动工作流执行全量采集。代码推送只恢复缺失的公开文件、重建清单并跑测试。桌面和 LEI 大文件只进入 Actions Cache 与 Pages。若已发布文件无法安全恢复，工作流保留当前站点并输出警告。首次上线如尚无这两份数据，先由一次完整采集生成。旧的一键部署脚本会回填旧版缓存名并自动推送，不适用于本次独立复核流程。

## 桌面端公开接口

读取 `https://otterwealth.win/data/manifest.json` 时使用 `cache: "no-store"`。根字段为 `schema_version: 1`、`domain: "otterwealth.win"`、UTC 时间 `generated_at` 和三个目标对象。按域名解析以 `/data/` 开头的路径。每项都有 `path` 和 `available`，缺失时保留上次有效数据。可用时还有 `version`、`sha256`、`bytes`。

| 目标 | 主文件 | 其余字段 |
| --- | --- | --- |
| `mobile` | `snapshot-core.js` | `full_path`、`replay_path`、`analogs_path` 及对应的 `full_sha256`、`replay_sha256`、`analogs_sha256`，另有 `updated`、`checked`、`valid_until`、`qqq_date` |
| `desktop` | `desktop-snapshot.js` | `analogs_path`、`updated`、`checked`、`valid_until`、`qqq_date`、`has_execution_gate` |
| `lei` | `lei-snapshot.json` | `generated_at`、`checked_at`、`market_session`、`symbol_count`、`failed_count` |

- 版本是 24 位十六进制内容标识，只比较是否相等。手机版本覆盖四个分包。按 `path + "?v=" + version` 下载，`sha256` 和 `bytes` 对应解压后、解析前的主文件原始字节，含 JS 包装和换行。拟合包共用手机的 `version` 与 `analogs_sha256`。
- 桌面包仅去掉前缀 `window.wealthGuideV2 = ` 和结尾分号后解析 JSON。校验 `public_mode`、`cloud_source`、`valid_until` 以及各模块已有的健康检查。`readings.QQQ.execution_gate` 是只读观察结果，存在该字段不代表可执行。LEI 使用标准 JSON，按 `symbols[代码].daily.latest.date` 和 `weekly.latest.date` 读取已确认日期，`intraday` 只作参考。
- 轻报价示例为 `GET /api/live-quotes?symbols=QQQ,QQQM,%5EGSPC,SMH,%5EVIX,%5EVIX3M,%5EVVIX,%5EVXN&cn=1`。省略 `symbols` 使用这 8 个代码，`cn=1` 附加 9 只场内 ETF。白名单与字段类型见 [JSON Schema](cloud/live-quotes.schema.json)。混合列表过滤未支持的代码，语法错误或无有效代码返回 400，非 GET 请求返回 405（OPTIONS 预检除外），全部行情不可用返回 502。
- 成功响应包含 `ok`、`fetched_at`、`ttl_sec`、`quotes` 和 `cn_etfs`。缺失的代码不可用。`marketTime` 是行情源的 Unix 秒数，`tradeDate` 是交易所当地日期，`changePct` 的 2 表示 2%。仅使用符合本地交易时段、当日且足够新鲜的常规报价。`fetched_at` 与快照检查时间均不能充当收盘日。

---

## 三、华为手机 & 苹果手机添加到桌面步骤

- **苹果 iPhone**：用 **Safari** 打开正式版 HTTPS 链接 → 点击底部「分享」按钮 → 下滑选择「**添加到主屏幕**」→ 点击「添加」。
- **华为手机（鸿蒙 4 / 纯血鸿蒙 HarmonyOS NEXT）**：用系统自带「**华为浏览器**」打开正式版 HTTPS 链接 → 点击底部菜单「≡」或「⋯」→ 选择「**添加书签 / 添加到桌面**」→ 确认添加到桌面即可。
- **提示**：如从微信中直接点开链接，请先点右上角 `⋯` 选择「在浏览器打开」。
