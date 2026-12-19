"use strict";

/**
 * 财富手机APP · 手机端原生交互外壳
 * 负责：
 * 1. 底部 5 槽导航栏（今日 / 建仓 / 半导体 / 市场 / 更多）与二级分段视图路由；
 * 2. 隐私保险箱抽屉（密码解锁、Face ID/指纹自动填充、新建保险箱、导入导出加密密文、改密、定时锁屏）；
 * 3. 设置与苹果/华为“添加到主屏幕”智能引导抽屉、微信内置浏览器提示、PWA Service Worker 注册；
 * 4. 顶部实时行情时间同步与下拉/一键刷新。
 */
(() => {
  const TAB_META = {
    today:  { title: "今日决策", sections: ["v2-signal"] },
    qqqm:   { title: "QQQM 建仓", sections: ["qqqm-builder"], legacyTab: "qqqm" },
    semi:   { title: "半导体信号灯", sections: ["semiconductor-lighthouse"], legacyTab: "semi" },
    market: { title: "市场与回测", subtabs: ["strategy", "signals", "analogs"] },
    more:   { title: "研报与工具", sections: ["wm-more-vault-host", "decision-journal-hub", "reports-hub", "review", "outlook-2027", "tools"], legacyTab: "review" },
  };

  const ALL_SECTIONS = [
    "v2-signal",
    "qqqm-builder",
    "semiconductor-lighthouse",
    "strategy",
    "market-signals",
    "market-analogs",
    "wm-more-vault-host",
    "decision-journal-hub",
    "reports-hub",
    "review",
    "outlook-2027",
    "tools",
  ];

  const SUBTAB_TO_SECTION = {
    strategy: "strategy",
    signals: "market-signals",
    analogs: "market-analogs",
  };

  let activeTab = "today";
  let activeMarketSub = "strategy";
  let deferredInstallPrompt = null;
  let toastTimer = null;

  const $ = (id) => document.getElementById(id);

  function showToast(text, duration = 2600) {
    const el = $("wm-toast");
    if (!el) return;
    el.textContent = text;
    el.classList.add("is-show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("is-show"), duration);
  }

  function formatCountdown(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  function formatShortTime(iso) {
    if (!iso) return "—";
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return String(iso);
    return new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(t));
  }

  /* ========================================================================
   * 1. 底部 5 槽导航与二级路由
   * ======================================================================== */
  function setActiveTab(tab, options = {}) {
    if (!Object.hasOwn(TAB_META, tab)) tab = "today";
    activeTab = tab;
    if (options.sub && Object.hasOwn(SUBTAB_TO_SECTION, options.sub)) {
      activeMarketSub = options.sub;
    }

    const meta = TAB_META[activeTab];
    const titleEl = $("wm-appbar-title");
    if (titleEl) titleEl.textContent = meta.title;

    // 底部 Tab 高亮
    document.querySelectorAll(".wm-tab-btn").forEach((btn) => {
      const on = btn.dataset.wmTab === activeTab;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-current", on ? "page" : "false");
    });

    // 「市场」二级分段栏显隐
    const subnav = $("wm-market-subnav");
    if (subnav) subnav.hidden = activeTab !== "market";

    // 计算当前应展示的模块列表
    const visibleSet = new Set(
      activeTab === "market"
        ? [SUBTAB_TO_SECTION[activeMarketSub]]
        : meta.sections
    );

    // 同步底层 financing-workflow 的分段状态，确保点击锚点时逻辑一致
    const legacyTarget = activeTab === "market" ? activeMarketSub : (meta.legacyTab || null);
    if (legacyTarget) {
      window.dispatchEvent(new CustomEvent("wealth-mobile-tab-sync", { detail: { tab: legacyTarget } }));
    }

    for (const secId of ALL_SECTIONS) {
      const el = $(secId);
      if (el) el.hidden = !visibleSet.has(secId);
    }

    // 同步二级分段按钮状态
    document.querySelectorAll(".wm-seg-btn").forEach((btn) => {
      const on = btn.dataset.wmSub === activeMarketSub;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-selected", String(on));
    });

    // 触发 SVG 图表重算宽度
    requestAnimationFrame(() => {
      window.dispatchEvent(new Event("resize"));
      if (!options.keepScroll) {
        if (options.scrollTo) {
          const target = $(options.scrollTo);
          if (target) {
            for (let det = target.tagName === "DETAILS" ? target : target.closest("details"); det; det = det.parentElement?.closest("details")) {
              det.open = true;
            }
            target.scrollIntoView({ behavior: "smooth", block: "start" });
            return;
          }
        }
        window.scrollTo({ top: 0, behavior: "instant" });
      }
    });
  }

  function routeFromHash() {
    const hash = (location.hash || "").replace(/^#/, "");
    if (!hash || hash === "top" || hash === "tab-today") {
      setActiveTab("today");
      return;
    }
    if (hash === "tab-qqqm" || hash === "qqqm-builder") {
      setActiveTab("qqqm");
      return;
    }
    if (hash === "tab-semi" || hash === "semiconductor-lighthouse" || hash === "semi-mc-host") {
      setActiveTab("semi", { scrollTo: hash === "semi-mc-host" ? "semi-mc-host" : null });
      return;
    }
    if (hash === "tab-market" || hash === "strategy" || hash === "v3-backtest" || hash === "v3-financing-timeline") {
      setActiveTab("market", { sub: "strategy" });
      return;
    }
    if (hash === "market-signals" || hash === "v2-valuation-title" || hash === "v2-vol-stress-panel" || hash === "leading-technicals" || hash === "v2-state-rules") {
      setActiveTab("market", { sub: "signals", scrollTo: hash !== "market-signals" ? hash : null });
      return;
    }
    if (hash === "market-analogs") {
      setActiveTab("market", { sub: "analogs" });
      return;
    }
    if (hash === "tab-more" || hash === "reports-hub" || hash === "review" || hash === "outlook-2027" || hash === "tools" || hash === "decision-journal-hub" || hash === "nasdaq-etf-watch") {
      setActiveTab("more", { scrollTo: hash !== "tab-more" ? hash : null });
    }
  }

  /* ========================================================================
   * 2. 权限状态条 & 顶栏锁胶囊同步
   * ======================================================================== */
  function syncVaultChrome() {
    const st = window.wealthVault?.getStatus?.();
    if (!st) return;

    const pill = $("wm-vault-pill");
    const pillText = $("wm-vault-pill-text");
    const stripWrap = $("wm-mode-strip");
    const stripCard = $("wm-mode-strip-card");
    const stripTitle = $("wm-mode-title");
    const stripDesc = $("wm-mode-desc");
    const stripBtn = $("wm-mode-cta");
    const moreTag = $("wm-more-vault-tag");
    const moreDesc = $("wm-more-vault-desc");
    const moreBtn = $("wm-more-vault-primary");

    if (st.unlocked) {
      pill?.classList.add("is-unlocked");
      if (pillText) pillText.textContent = "完整版";
      if (stripWrap) stripWrap.hidden = false;
      stripCard?.classList.add("is-unlocked");
      if (stripTitle) stripTitle.textContent = `${st.ownerLabel} · 已解锁`;
      if (stripDesc) {
        stripDesc.textContent = `已展示全部个人持仓与账本 · ${formatCountdown(st.remainingSeconds)} 后自动锁定`;
      }
      if (stripBtn) stripBtn.textContent = "锁定";
      if (moreTag) {
        moreTag.textContent = "已解锁 · 完整版";
        moreTag.classList.add("is-unlocked");
      }
      if (moreDesc) {
        moreDesc.textContent = `当前正在查看个人完整持仓、成本价与账本（${st.dirtyDeviceSync ? "含本机修改，可随时导出加密备份" : "已与云端同步"}）。`;
      }
      if (moreBtn) moreBtn.textContent = "管理完整版 / 锁定";
    } else {
      pill?.classList.remove("is-unlocked");
      // 未解锁时右上角仅保留极简小锁图标（不显示文字，亲戚朋友打开干净自然不突兀）
      if (pillText) pillText.textContent = "";
      if (stripWrap) stripWrap.hidden = true;
      stripCard?.classList.remove("is-unlocked");
      if (moreTag) {
        moreTag.textContent = "标准公开版";
        moreTag.classList.remove("is-unlocked");
      }
      if (moreDesc) {
        moreDesc.textContent = "当前为标准公开展示版，输入个人密码后可查看完整持仓、成本与全部账本。";
      }
      if (moreBtn) moreBtn.textContent = "输入密码切换完整版";
    }
  }

  function syncSnapshotSubtitle() {
    const subEl = $("wm-appbar-sub-text");
    const dotEl = $("wm-live-dot");
    const snap = window.__wealthCurrentSnapshot || window.wealthGuideV2;
    if (!subEl) return;
    if (!snap) {
      subEl.textContent = "正在加载公开行情…";
      return;
    }
    const updated = formatShortTime(snap.updated || snap.checked);
    const stale = snap.valid_until ? Date.now() > Date.parse(snap.valid_until) + 3 * 3600_000 : false;
    subEl.textContent = `更新 ${updated}`;
    dotEl?.classList.toggle("is-stale", stale);
  }

  /* ========================================================================
   * 3. 隐私保险箱解锁 & 管理底部抽屉
   * ======================================================================== */
  function openSheet(backdropId) {
    const bd = $(backdropId);
    if (!bd) return;
    bd.classList.add("is-open");
    bd.setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";
  }

  function closeAllSheets() {
    document.querySelectorAll(".wm-sheet-backdrop.is-open").forEach((el) => {
      el.classList.remove("is-open");
      el.setAttribute("aria-hidden", "true");
    });
    document.body.style.overflow = "";
  }

  function renderVaultModalBody() {
    const host = $("wm-vault-sheet-body");
    const st = window.wealthVault?.getStatus?.();
    if (!host || !st) return;

    if (!st.cryptoSupported) {
      host.innerHTML = `
        <div class="wm-vault-meta-box">
          <strong>当前访问地址不是安全上下文（HTTPS）</strong>
          <p style="margin:6px 0 0;color:var(--wm-muted)">浏览器安全策略要求通过 <code>https://</code>（或本机 <code>localhost</code>）才能启用硬件级 AES-256-GCM 加密引擎。请使用公网 HTTPS 正式版链接打开。</p>
        </div>
      `;
      return;
    }

    if (!st.unlocked) {
      const hasAnyVault = st.hasRemoteVault || st.hasDeviceVault;
      const sourceNote = st.hasDeviceVault && st.hasRemoteVault
        ? `已检测到云端密文（${formatShortTime(st.remoteUpdatedAt)}）与本机密文（${formatShortTime(st.deviceUpdatedAt)}），解锁后自动采用较新版本。`
        : st.hasRemoteVault
          ? `已同步云端加密保险箱（更新于 ${formatShortTime(st.remoteUpdatedAt)}），仅凭你的主密码可在本地内存解密。`
          : st.hasDeviceVault
            ? `已检测到本手机加密保险箱（更新于 ${formatShortTime(st.deviceUpdatedAt)}）。`
            : "当前尚未上传云端密文 `vault.enc.json`。你可以先在下方「首次新建个人加密保险箱」，或在 Mac 端运行加密同步脚本。";

      host.innerHTML = `
        <div class="wm-vault-meta-box">
          <div class="wm-vault-meta-row"><span>当前模式</span><strong>公开透明版（零个人数据）</strong></div>
          <div class="wm-vault-meta-row"><span>加密算法</span><strong>PBKDF2 31万次 · AES-256-GCM</strong></div>
          <p style="margin:8px 0 0;color:var(--wm-muted);font-size:12px;">${sourceNote}</p>
        </div>

        ${hasAnyVault ? `
        <form id="wm-unlock-form" autocomplete="on">
          <input type="text" name="username" value="wealth-mobile-owner" autocomplete="username" style="position:absolute;opacity:0;pointer-events:none;width:1px;height:1px;" tabindex="-1" aria-hidden="true">
          <div class="wm-field">
            <label for="wm-unlock-pwd">输入主密码（支持苹果 Face ID / 华为密码保险箱自动填充）</label>
            <div class="wm-pwd-wrap">
              <input id="wm-unlock-pwd" name="password" type="password" class="wm-input" autocomplete="current-password" placeholder="请输入个人保险箱主密码" required>
              <button type="button" class="wm-pwd-toggle" id="wm-pwd-eye">显示</button>
            </div>
          </div>
          <p class="wm-form-msg" id="wm-unlock-msg" role="status"></p>
          <button type="submit" class="wm-btn-primary" id="wm-unlock-submit">验证并解锁个人完整版</button>
        </form>
        ` : ""}

        <details class="wm-sheet-fold" ${hasAnyVault ? "" : "open"}>
          <summary><span>首次使用：在手机新建个人加密保险箱</span><span>▾</span></summary>
          <div class="wm-sheet-fold-body">
            <form id="wm-create-vault-form" autocomplete="on">
              <input type="text" name="username" value="wealth-mobile-owner" autocomplete="username" style="position:absolute;opacity:0;pointer-events:none;width:1px;height:1px;" tabindex="-1" aria-hidden="true">
              <div class="wm-field">
                <label for="wm-new-pwd1">设置主密码（至少 6 位，忘记将无法找回）</label>
                <input id="wm-new-pwd1" type="password" class="wm-input" autocomplete="new-password" placeholder="建议字母 + 数字组合" minlength="6" required>
              </div>
              <div class="wm-field">
                <label for="wm-new-pwd2">再次输入确认主密码</label>
                <input id="wm-new-pwd2" type="password" class="wm-input" autocomplete="new-password" placeholder="重复主密码" minlength="6" required>
              </div>
              <div class="wm-sheet-grid2">
                <div class="wm-field">
                  <label for="wm-init-family">全家庭资产折美元 ($)</label>
                  <input id="wm-init-family" type="number" class="wm-input" min="1000" step="1000" placeholder="选填，如 100000">
                </div>
                <div class="wm-field">
                  <label for="wm-init-equity">港美股权益 ($)</label>
                  <input id="wm-init-equity" type="number" class="wm-input" min="1000" step="1000" placeholder="选填，如 50000">
                </div>
                <div class="wm-field">
                  <label for="wm-init-smh">SMH 持仓市值 ($)</label>
                  <input id="wm-init-smh" type="number" class="wm-input" min="0" step="500" placeholder="选填">
                </div>
                <div class="wm-field">
                  <label for="wm-init-cost">SMH 持仓成本价 ($)</label>
                  <input id="wm-init-cost" type="number" class="wm-input" min="1" step="1" placeholder="选填">
                </div>
              </div>
              <p class="wm-form-msg" id="wm-create-msg" role="status"></p>
              <button type="submit" class="wm-btn-primary" id="wm-create-submit">创建并启用加密保险箱</button>
            </form>
          </div>
        </details>

        <details class="wm-sheet-fold">
          <summary><span>导入电脑端生成的加密文件（vault.enc.json）</span><span>▾</span></summary>
          <div class="wm-sheet-fold-body">
            <div class="wm-field">
              <label for="wm-import-file">选择加密密文包（.json）</label>
              <input id="wm-import-file" type="file" accept="application/json,.json" class="wm-input" style="padding-top:9px;">
            </div>
            <div class="wm-field">
              <label for="wm-import-pwd">输入该密文包对应的主密码</label>
              <input id="wm-import-pwd" type="password" class="wm-input" placeholder="输入主密码以验证并导入">
            </div>
            <p class="wm-form-msg" id="wm-import-msg" role="status"></p>
            <button type="button" class="wm-btn-secondary" id="wm-import-btn">校验并导入个人加密保险箱</button>
          </div>
        </details>
      `;

      // 绑定事件：显隐密码
      const eye = $("wm-pwd-eye");
      const pwdIn = $("wm-unlock-pwd");
      eye?.addEventListener("click", () => {
        if (!pwdIn) return;
        const show = pwdIn.type === "password";
        pwdIn.type = show ? "text" : "password";
        eye.textContent = show ? "隐藏" : "显示";
      });

      // 绑定事件：解锁
      $("wm-unlock-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const msg = $("wm-unlock-msg");
        const btn = $("wm-unlock-submit");
        const val = pwdIn?.value || "";
        if (!val) return;
        btn.disabled = true;
        btn.textContent = "正在本地解密校验…";
        msg.className = "wm-form-msg";
        msg.textContent = "PBKDF2 密钥派生中（仅在手机本地运行，不传输密码）…";
        try {
          await window.wealthVault.unlock(val);
          if (pwdIn) pwdIn.value = "";
          closeAllSheets();
          showToast("🔓 已解锁个人完整版 · 全部持仓与账本已就绪");
        } catch (err) {
          msg.className = "wm-form-msg is-err";
          msg.textContent = err?.message || "密码验证失败";
          btn.disabled = false;
          btn.textContent = "验证并解锁个人完整版";
        }
      });

      // 绑定事件：新建保险箱
      $("wm-create-vault-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const p1 = $("wm-new-pwd1")?.value || "";
        const p2 = $("wm-new-pwd2")?.value || "";
        const msg = $("wm-create-msg");
        const btn = $("wm-create-submit");
        if (p1.length < 6) {
          msg.className = "wm-form-msg is-err";
          msg.textContent = "主密码长度不能少于 6 位";
          return;
        }
        if (p1 !== p2) {
          msg.className = "wm-form-msg is-err";
          msg.textContent = "两次输入的主密码不一致";
          return;
        }
        btn.disabled = true;
        btn.textContent = "正在加密创建…";
        try {
          const fam = Number($("wm-init-family")?.value);
          const eq = Number($("wm-init-equity")?.value);
          const smhV = Number($("wm-init-smh")?.value);
          const smhC = Number($("wm-init-cost")?.value);
          const hasSemi = fam > 0 || eq > 0 || smhV > 0 || smhC > 0;
          const semiProfile = hasSemi ? {
            schemaVersion: 2,
            familyTotalWealth: fam > 0 ? fam : (eq > 0 ? eq : 100000),
            totalEquity: eq > 0 ? eq : 100000,
            smhValue: smhV >= 0 ? smhV : 0,
            smhAvgCost: smhC > 0 ? smhC : 0,
            targetWeight: 15,
            corridorHigh: 25,
            taxRegime: "hk_cn_20",
            ytdRealizedGain: 0,
            lastLossSellDate: "",
            useCustom: true,
          } : null;
          await window.wealthVault.createNewVault(p1, { semiProfile });
          closeAllSheets();
          showToast("🔓 个人加密保险箱已创建并解锁！可在保险箱中随时导出密文同步");
        } catch (err) {
          msg.className = "wm-form-msg is-err";
          msg.textContent = err?.message || "创建失败";
          btn.disabled = false;
          btn.textContent = "创建并启用加密保险箱";
        }
      });

      // 绑定事件：导入密文包
      $("wm-import-btn")?.addEventListener("click", async () => {
        const fileEl = $("wm-import-file");
        const pwdEl = $("wm-import-pwd");
        const msg = $("wm-import-msg");
        const file = fileEl?.files?.[0];
        if (!file) {
          msg.className = "wm-form-msg is-err";
          msg.textContent = "请先选择 vault.enc.json 密文文件";
          return;
        }
        try {
          msg.className = "wm-form-msg";
          msg.textContent = "正在验证密文签名与解密…";
          const json = JSON.parse(await file.text());
          await window.wealthVault.importEncryptedEnvelope(json, pwdEl?.value || "");
          closeAllSheets();
          showToast("🔓 已导入并解锁加密保险箱");
        } catch (err) {
          msg.className = "wm-form-msg is-err";
          msg.textContent = err?.message || "导入失败，请核对文件与主密码";
        }
      });
      return;
    }

    // 已解锁状态：保险箱管理面板
    const sourceLabel = {
      remote: "云端加密密文（vault.enc.json）",
      device: "本机已加密更新版",
      imported: "本机导入密文版",
      created: "本机新建加密版",
    }[st.source] || "加密会话";

    host.innerHTML = `
      <div class="wm-vault-meta-box">
        <div class="wm-vault-meta-row"><span>当前身份</span><strong style="color:var(--wm-jade)">🔓 ${st.ownerLabel}</strong></div>
        <div class="wm-vault-meta-row"><span>数据来源</span><strong>${sourceLabel}</strong></div>
        <div class="wm-vault-meta-row"><span>最近修改</span><strong>${formatShortTime(st.updatedAt)}</strong></div>
        <div class="wm-vault-meta-row"><span>自动上锁</span><strong id="wm-sheet-countdown">${formatCountdown(st.remainingSeconds)} 后无操作锁屏</strong></div>
      </div>

      <button type="button" class="wm-btn-danger" id="wm-lock-now-btn">🔒 立即上锁并切回透明版</button>

      <div style="margin-top:14px;">
        <label style="font-size:12.5px;font-weight:600;color:var(--wm-ink-2);display:block;">切后台 / 无操作自动锁定时长</label>
        <div class="wm-lock-chips" id="wm-autolock-group">
          ${[1, 5, 15, 30].map((m) => `<button type="button" data-lock-min="${m}" class="${st.autoLockMinutes === m ? "is-active" : ""}">${m} 分钟</button>`).join("")}
        </div>
      </div>

      <hr class="wm-sheet-divider">

      <div class="wm-sheet-grid2">
        <button type="button" class="wm-btn-secondary" id="wm-export-enc-btn">导出加密密文 (.json)</button>
        <button type="button" class="wm-btn-secondary" id="wm-reset-device-btn">清除本机加密缓存</button>
      </div>
      <p class="wm-form-msg" id="wm-manage-msg" role="status">导出文件为 AES-256-GCM 密文，可安全传回电脑覆盖 public/data/vault.enc.json 同步至云端。</p>

      <details class="wm-sheet-fold">
        <summary><span>修改保险箱主密码</span><span>▾</span></summary>
        <div class="wm-sheet-fold-body">
          <form id="wm-rekey-form">
            <div class="wm-field">
              <label for="wm-rekey-1">新主密码（至少 6 位）</label>
              <input id="wm-rekey-1" type="password" class="wm-input" minlength="6" required>
            </div>
            <div class="wm-field">
              <label for="wm-rekey-2">再次确认新主密码</label>
              <input id="wm-rekey-2" type="password" class="wm-input" minlength="6" required>
            </div>
            <p class="wm-form-msg" id="wm-rekey-msg"></p>
            <button type="submit" class="wm-btn-primary">重新加密并更新主密码</button>
          </form>
        </div>
      </details>
    `;

    $("wm-lock-now-btn")?.addEventListener("click", () => {
      window.wealthVault.lock("manual");
      closeAllSheets();
      showToast("🔒 已锁定，内存明文已清空并切回透明版");
    });

    $("wm-autolock-group")?.addEventListener("click", (ev) => {
      const btn = ev.target.closest("button[data-lock-min]");
      if (!btn) return;
      const mins = window.wealthVault.setAutoLockMinutes(Number(btn.dataset.lockMin));
      document.querySelectorAll("#wm-autolock-group button").forEach((b) => {
        b.classList.toggle("is-active", Number(b.dataset.lockMin) === mins);
      });
      syncVaultChrome();
      showToast(`已设置 ${mins} 分钟无操作自动锁定`);
    });

    $("wm-export-enc-btn")?.addEventListener("click", async () => {
      const msg = $("wm-manage-msg");
      try {
        const env = await window.wealthVault.exportEncryptedEnvelope();
        const blob = new Blob([JSON.stringify(env, null, 2) + "\n"], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "vault.enc.json";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1200);
        msg.className = "wm-form-msg is-ok";
        msg.textContent = "✓ 已导出加密密文 vault.enc.json（绝不含明文）。";
      } catch (err) {
        msg.className = "wm-form-msg is-err";
        msg.textContent = err?.message || "导出失败";
      }
    });

    $("wm-reset-device-btn")?.addEventListener("click", () => {
      const msg = $("wm-manage-msg");
      msg.innerHTML = `确认清除本机的加密备份？未导出的更改将丢失。
        <button type="button" class="wm-btn-secondary" id="wm-reset-cancel">取消</button>
        <button type="button" class="wm-btn-danger" id="wm-reset-confirm">确认清除</button>`;
      $("wm-reset-cancel").onclick = () => { msg.textContent = "已取消"; };
      $("wm-reset-confirm").onclick = () => {
        window.wealthVault.clearDeviceOverride();
        closeAllSheets();
        showToast("已清除本机密文缓存并切回透明版");
      };
    });

    $("wm-rekey-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const p1 = $("wm-rekey-1")?.value || "";
      const p2 = $("wm-rekey-2")?.value || "";
      const msg = $("wm-rekey-msg");
      if (p1.length < 6 || p1 !== p2) {
        msg.className = "wm-form-msg is-err";
        msg.textContent = "请确保两次输入的新密码一致且不少于 6 位";
        return;
      }
      try {
        await window.wealthVault.changePassword(p1);
        msg.className = "wm-form-msg is-ok";
        msg.textContent = "✓ 主密码已更新！请点击上方「导出加密密文」同步至云端。";
        $("wm-rekey-1").value = "";
        $("wm-rekey-2").value = "";
      } catch (err) {
        msg.className = "wm-form-msg is-err";
        msg.textContent = err?.message || "修改失败";
      }
    });
  }

  function openVaultModal() {
    renderVaultModalBody();
    openSheet("wm-vault-backdrop");
    setTimeout(() => {
      const inp = $("wm-unlock-pwd");
      if (inp) inp.focus();
    }, 240);
  }

  /* ========================================================================
   * 4. 设置与苹果/华为「添加到桌面」引导抽屉
   * ======================================================================== */
  function detectPlatform() {
    const ua = navigator.userAgent || "";
    const isWeChat = /MicroMessenger/i.test(ua);
    const isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const isHuawei = /Huawei|HarmonyOS|HMSCore|HUAWEI|HONOR/i.test(ua);
    const isStandalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
    return { isWeChat, isIOS, isHuawei, isStandalone };
  }

  function renderSettingsModalBody() {
    const host = $("wm-settings-sheet-body");
    if (!host) return;
    const isDark = document.documentElement.dataset.theme === "dark";
    const pf = detectPlatform();
    const snap = window.__wealthCurrentSnapshot || window.wealthGuideV2;

    const installGuideHtml = pf.isStandalone
      ? `<div class="wm-install-steps"><strong>✓ 你当前已处于全屏独立 App 模式</strong><br>无需重复添加，下次直接点桌面「财富研究」图标打开即可。</div>`
      : `
        <div class="wm-install-steps">
          <strong>添加到手机桌面（像原生 App 一样全屏运行）</strong>
          ${deferredInstallPrompt ? `<button type="button" class="wm-btn-primary" id="wm-pwa-install-btn" style="margin-top:8px;height:40px;font-size:13.5px;">一键安装到手机桌面</button>` : ""}
          <ol>
            <li><strong>苹果 iPhone（Safari 打开）</strong>：点底部中间「分享」图标（方框向上箭头）→ 向下滑动点击「添加到主屏幕」→ 点右上角「添加」。</li>
            <li><strong>华为手机（鸿蒙 4 / 纯血鸿蒙 HarmonyOS NEXT）</strong>：用系统自带「华为浏览器」打开 → 点底部菜单「≡」或「⋯」→ 点击「添加书签 / 添加到桌面」→ 选择「桌面快捷方式」即可生成独立 App 图标。</li>
            <li><strong>提示</strong>：若从微信直接点开，请先点右上角「⋯」→ 选择「在默认浏览器打开」。</li>
          </ol>
        </div>
      `;

    host.innerHTML = `
      <div class="wm-setting-list">
        <div class="wm-setting-row">
          <div>
            <strong>深浅色外观</strong>
            <small>当前：${isDark ? "深邃暗夜模式" : "温润浅色模式"}</small>
          </div>
          <button type="button" class="wm-btn-secondary" id="wm-set-theme-btn" style="width:auto;padding:0 14px;height:36px;">${isDark ? "切回浅色 ☀" : "切至深色 ☾"}</button>
        </div>

        <div class="wm-setting-row">
          <div>
            <strong>拉取云端最新公开行情</strong>
            <small>快照时间：${formatShortTime(snap?.updated || snap?.checked)}（自动每小时更新）</small>
          </div>
          <button type="button" class="wm-btn-secondary" id="wm-set-refresh-btn" style="width:auto;padding:0 14px;height:36px;">立即同步 ↻</button>
        </div>

        <div class="wm-setting-row">
          <div>
            <strong>隐私安全与双模式切换</strong>
            <small>${window.wealthVault?.isUnlocked?.() ? "当前为已解锁个人完整版" : "当前为公开透明版（可安全分享链接）"}</small>
          </div>
          <button type="button" class="wm-btn-secondary" id="wm-set-vault-btn" style="width:auto;padding:0 14px;height:36px;">打开保险箱</button>
        </div>
      </div>

      ${installGuideHtml}
    `;

    $("wm-set-theme-btn")?.addEventListener("click", () => {
      $("theme-toggle")?.click();
      renderSettingsModalBody();
      // 同步主题色 meta（适配状态栏颜色）
      const nowDark = document.documentElement.dataset.theme === "dark";
      const metaTheme = document.querySelector('meta[name="theme-color"]');
      if (metaTheme) metaTheme.setAttribute("content", nowDark ? "#080d12" : "#0f2e32");
    });

    $("wm-set-refresh-btn")?.addEventListener("click", async () => {
      closeAllSheets();
      showToast("正在拉取云端最新公开行情…");
      try {
        await window.wealthVault?.fetchRemoteEnvelope?.(true);
        window.reloadWealthSnapshot?.(true);
        setTimeout(() => {
          syncSnapshotSubtitle();
          showToast("✓ 已同步最新行情快照");
        }, 900);
      } catch {
        showToast("拉取失败，继续使用本地缓存");
      }
    });

    $("wm-set-vault-btn")?.addEventListener("click", () => {
      closeAllSheets();
      setTimeout(openVaultModal, 120);
    });

    $("wm-pwa-install-btn")?.addEventListener("click", async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice.catch(() => {});
      deferredInstallPrompt = null;
      closeAllSheets();
    });
  }

  /* ========================================================================
   * 5. 启动初始化与事件绑定
   * ======================================================================== */
  function init() {
    // 微信内置浏览器友好提示
    const pf = detectPlatform();
    const wxTip = $("wm-wechat-tip");
    if (wxTip) wxTip.hidden = !pf.isWeChat;

    // 底部 5 槽导航绑定
    document.querySelectorAll(".wm-tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tab = btn.dataset.wmTab;
        setActiveTab(tab);
        try { history.replaceState(null, "", `#tab-${tab}`); } catch {}
      });
    });

    // 「市场」二级分段绑定
    document.querySelectorAll(".wm-seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        setActiveTab("market", { sub: btn.dataset.wmSub });
      });
    });

    // 顶栏与状态条按钮
    $("wm-vault-pill")?.addEventListener("click", openVaultModal);
    $("wm-mode-cta")?.addEventListener("click", () => {
      if (window.wealthVault?.isUnlocked?.()) {
        window.wealthVault.lock("manual");
        showToast("🔒 已锁定并切回透明版");
      } else {
        openVaultModal();
      }
    });
    $("wm-more-vault-primary")?.addEventListener("click", openVaultModal);
    $("wm-more-install-btn")?.addEventListener("click", () => {
      renderSettingsModalBody();
      openSheet("wm-settings-backdrop");
    });

    $("wm-search-btn")?.addEventListener("click", () => {
      if (typeof window.openWealthCommandPalette === "function") {
        window.openWealthCommandPalette();
      } else {
        showToast("搜索索引加载中…");
      }
    });

    $("wm-settings-btn")?.addEventListener("click", () => {
      renderSettingsModalBody();
      openSheet("wm-settings-backdrop");
    });

    // 点击遮罩或关闭按钮收起抽屉
    document.querySelectorAll(".wm-sheet-backdrop").forEach((bd) => {
      bd.addEventListener("click", (e) => {
        if (e.target === bd || e.target.closest(".wm-sheet-close")) closeAllSheets();
      });
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeAllSheets();
    });

    // 拦截内部 data-target-tab 锚点，完美协同手机底栏切换
    document.addEventListener("click", (e) => {
      const link = e.target.closest("a[data-target-tab]");
      if (!link) return;
      const t = link.dataset.targetTab;
      if (t === "qqqm") {
        e.preventDefault();
        setActiveTab("qqqm");
      } else if (t === "semi") {
        e.preventDefault();
        setActiveTab("semi");
      } else if (t === "strategy" || t === "signals" || t === "analogs") {
        e.preventDefault();
        setActiveTab("market", { sub: t });
        if (link.dataset.v3Deep) {
          requestAnimationFrame(() => window.v3BacktestApi?.setDeepTab?.(link.dataset.v3Deep));
        }
      } else if (t === "review") {
        e.preventDefault();
        const href = link.getAttribute("href") || "";
        setActiveTab("more", { scrollTo: href.startsWith("#") ? href.slice(1) : null });
      }
    }, true);

    // 监听保险箱状态变化
    window.addEventListener("wealth-vault-changed", (ev) => {
      syncVaultChrome();
      if (ev?.detail?.reason === "auto-lock-idle" || ev?.detail?.reason === "auto-lock-background") {
        showToast("🔒 超时未操作，已自动锁定回透明版");
      }
    });
    window.addEventListener("wealth-vault-saved", () => {
      syncVaultChrome();
    });

    // 倒计时与行情副标题心跳
    setInterval(() => {
      syncSnapshotSubtitle();
      if (window.wealthVault?.isUnlocked?.()) {
        syncVaultChrome();
        const cd = $("wm-sheet-countdown");
        if (cd) cd.textContent = `${formatCountdown(window.wealthVault.getRemainingLockSeconds())} 后无操作锁屏`;
      }
    }, 1000);

    // PWA 安装事件捕获（Android / 华为浏览器支持时启用一键安装按钮）
    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
    });

    // 注册 Service Worker
    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }

    window.openWealthVaultModal = openVaultModal;
    window.switchWealthMobileTab = setActiveTab;

    window.addEventListener("hashchange", routeFromHash);
    syncVaultChrome();
    syncSnapshotSubtitle();
    routeFromHash();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
