"use strict";

/**
 * 财富手机APP · 免注册本机持久化 & Cloudflare Workers/D1 轻云端同步引擎
 *
 * 设计原则：
 * 1. 亲友免注册打开即用：建仓账本独立持久化于本机 `wm_guest_qqqm_books.v1`（刷新/关页不丢）；
 *    同时自动生成匿名 `deviceId` + `deviceSecret`，有网时静默同步至云端（仅自己可读写自己那一条）；
 * 2. 管理员全景视图：你用现有密码解锁时，内存中同步兑换 24h 签名管理员 Token（锁定即清空），
 *    实时拉取全员最新建仓账本、改备注昵称或清理测试设备；
 * 3. 与 `AES-256-GCM` 保险箱完全隔离：你的个人持仓黑卡（$230k/$620）绝不经过本同步接口。
 */
(() => {
  // 部署 Cloudflare Worker 后回填真实地址（如 "https://wealth-mobile-sync.xxx.workers.dev"）
  const SYNC_API_BASE = "https://wealth-mobile-sync.hertz-wealth.workers.dev";

  const GUEST_STORE_KEY = "wm_guest_qqqm_books.v1";
  const DEVICE_CRED_KEY = "wm_sync_device_cred.v1";

  let _adminToken = "";
  let _adminExpiresAt = 0;
  let _cloudMembers = [];
  let _syncState = "local"; // "local" | "syncing" | "synced" | "error"
  let _lastSyncAt = null;
  let _pushTimer = null;

  function randomHex(byteLen = 16) {
    const arr = new Uint8Array(byteLen);
    if (window.crypto?.getRandomValues) window.crypto.getRandomValues(arr);
    else for (let i = 0; i < arr.length; i += 1) arr[i] = Math.floor(Math.random() * 256);
    return Array.from(arr).map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  function apiBase() {
    const override = typeof window !== "undefined" ? String(window.__WM_SYNC_API_BASE__ || "").trim() : "";
    return (override || SYNC_API_BASE).replace(/\/+$/, "");
  }

  function isConfigured() {
    return Boolean(apiBase());
  }

  function getOrCreateDeviceCred() {
    try {
      const raw = localStorage.getItem(DEVICE_CRED_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.deviceId && parsed?.deviceSecret) return parsed;
      }
    } catch {}
    const id = `dev_${randomHex(10)}`;
    const cred = {
      deviceId: id,
      deviceSecret: randomHex(24),
      nickname: `访客-${id.slice(-4)}`,
      syncCode: "",
    };
    try { localStorage.setItem(DEVICE_CRED_KEY, JSON.stringify(cred)); } catch {}
    return cred;
  }

  function saveDeviceCred(cred) {
    try { localStorage.setItem(DEVICE_CRED_KEY, JSON.stringify(cred)); } catch {}
  }

  function readGuestStore() {
    try {
      const raw = localStorage.getItem(GUEST_STORE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function writeGuestStore(store) {
    try { localStorage.setItem(GUEST_STORE_KEY, JSON.stringify(store)); } catch {}
    if (isConfigured()) schedulePushGuest(store);
  }

  function emitSyncChanged() {
    try {
      window.dispatchEvent(new CustomEvent("wealth-cloud-sync-changed", {
        detail: getStatus(),
      }));
    } catch {}
  }

  function schedulePushGuest(store) {
    if (!isConfigured() || !store) return;
    clearTimeout(_pushTimer);
    _syncState = "syncing";
    emitSyncChanged();
    _pushTimer = setTimeout(() => { pushGuestNow(store).catch(() => {}); }, 650);
  }

  async function pushGuestNow(storeOverride = null, nicknameOverride = undefined) {
    const base = apiBase();
    if (!base) return { ok: false, reason: "unconfigured" };
    const cred = getOrCreateDeviceCred();
    const store = storeOverride || readGuestStore();
    if (!store || typeof store.books !== "object") return { ok: false, reason: "empty" };
    if (nicknameOverride !== undefined) {
      cred.nickname = String(nicknameOverride || "").trim().slice(0, 20) || cred.nickname;
      saveDeviceCred(cred);
    }
    _syncState = "syncing";
    emitSyncChanged();
    try {
      const res = await fetch(`${base}/api/ledger/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deviceId: cred.deviceId,
          deviceSecret: cred.deviceSecret,
          nickname: cred.nickname,
          store,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data?.nickname) {
        cred.nickname = data.nickname;
        saveDeviceCred(cred);
      }
      _syncState = "synced";
      _lastSyncAt = data?.updatedAt || new Date().toISOString();
      emitSyncChanged();
      return { ok: true, ...data };
    } catch (err) {
      _syncState = "error";
      emitSyncChanged();
      return { ok: false, error: String(err?.message || err) };
    }
  }

  async function pullGuestFromCloud() {
    const base = apiBase();
    if (!base) return null;
    const cred = getOrCreateDeviceCred();
    try {
      const res = await fetch(`${base}/api/ledger/me`, {
        headers: {
          "X-Device-Id": cred.deviceId,
          "X-Device-Secret": cred.deviceSecret,
        },
        cache: "no-store",
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (!data?.exists) return null;
      if (data.nickname) cred.nickname = data.nickname;
      if (data.syncCode !== undefined) cred.syncCode = data.syncCode || "";
      saveDeviceCred(cred);
      _syncState = "synced";
      _lastSyncAt = data.updatedAt || null;
      emitSyncChanged();
      return data;
    } catch {
      return null;
    }
  }

  async function bindLogin(syncCode, password, nickname) {
    const base = apiBase();
    if (!base) throw new Error("云同步服务尚未部署");
    const cred = getOrCreateDeviceCred();
    // 先确保本机数据已建档上云
    await pushGuestNow(readGuestStore(), nickname);
    const res = await fetch(`${base}/api/ledger/bind-login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        deviceId: cred.deviceId,
        deviceSecret: cred.deviceSecret,
        syncCode,
        password,
        nickname,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error || "绑定失败");
    cred.syncCode = data.syncCode;
    cred.nickname = data.nickname;
    saveDeviceCred(cred);
    emitSyncChanged();
    return data;
  }

  async function recoverByLogin(syncCode, password) {
    const base = apiBase();
    if (!base) throw new Error("云同步服务尚未部署");
    const res = await fetch(`${base}/api/ledger/recover`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ syncCode, password }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error || "找回名或口令错误");
    saveDeviceCred({
      deviceId: data.deviceId,
      deviceSecret: data.deviceSecret,
      nickname: data.nickname,
      syncCode: data.syncCode,
    });
    if (data.store && typeof data.store === "object") {
      try { localStorage.setItem(GUEST_STORE_KEY, JSON.stringify(data.store)); } catch {}
    }
    _syncState = "synced";
    _lastSyncAt = data.updatedAt || new Date().toISOString();
    emitSyncChanged();
    return data;
  }

  // ---- 管理员接口（Token 仅存闭包内存，锁定即销毁） ----
  async function authAdmin(password) {
    const base = apiBase();
    if (!base) return { ok: false, reason: "unconfigured" };
    try {
      const res = await fetch(`${base}/api/admin/auth`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (!res.ok) return { ok: false, reason: "unauthorized" };
      const data = await res.json();
      _adminToken = data.token || "";
      _adminExpiresAt = Date.parse(data.expiresAt || "") || (Date.now() + 3600_000);
      await fetchAdminLedgers();
      return { ok: true };
    } catch {
      return { ok: false, reason: "network" };
    }
  }

  function clearAdminSession() {
    _adminToken = "";
    _adminExpiresAt = 0;
    _cloudMembers = [];
  }

  function isAdminAuthed() {
    return Boolean(_adminToken && Date.now() < _adminExpiresAt);
  }

  async function fetchAdminLedgers() {
    const base = apiBase();
    if (!base || !isAdminAuthed()) return [];
    try {
      const res = await fetch(`${base}/api/admin/ledgers`, {
        headers: { Authorization: `Bearer ${_adminToken}` },
        cache: "no-store",
      });
      if (res.status === 401) {
        clearAdminSession();
        return [];
      }
      if (!res.ok) return _cloudMembers;
      const data = await res.json();
      _cloudMembers = Array.isArray(data.items) ? data.items.map((it) => ({
        id: `cloud:${it.deviceId}`,
        deviceId: it.deviceId,
        displayName: it.nickname || `访客-${String(it.deviceId).slice(-4)}`,
        syncCode: it.syncCode || "",
        updatedAt: it.updatedAt || "",
        bookCount: it.bookCount || 0,
        fillCount: it.fillCount || 0,
        qqqmStore: it.store,
        isCloud: true,
      })) : [];
      emitSyncChanged();
      return _cloudMembers;
    } catch {
      return _cloudMembers;
    }
  }

  async function adminUpdateMember(deviceId, patch = {}) {
    const base = apiBase();
    if (!base || !isAdminAuthed()) return false;
    try {
      const res = await fetch(`${base}/api/admin/ledger/update`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${_adminToken}`,
        },
        body: JSON.stringify({ deviceId, ...patch }),
      });
      if (!res.ok) return false;
      const target = _cloudMembers.find((m) => m.deviceId === deviceId);
      if (target) {
        if (patch.nickname !== undefined) target.displayName = patch.nickname;
        if (patch.store) target.qqqmStore = patch.store;
        target.updatedAt = new Date().toISOString();
      }
      emitSyncChanged();
      return true;
    } catch {
      return false;
    }
  }

  async function adminDeleteMember(deviceId) {
    const base = apiBase();
    if (!base || !isAdminAuthed()) return false;
    try {
      const res = await fetch(`${base}/api/admin/ledger/${encodeURIComponent(deviceId)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${_adminToken}` },
      });
      if (!res.ok) return false;
      _cloudMembers = _cloudMembers.filter((m) => m.deviceId !== deviceId);
      emitSyncChanged();
      return true;
    } catch {
      return false;
    }
  }

  function getStatus() {
    const cred = getOrCreateDeviceCred();
    return {
      configured: isConfigured(),
      syncState: isConfigured() ? _syncState : "local",
      lastSyncAt: _lastSyncAt,
      deviceId: cred.deviceId,
      nickname: cred.nickname,
      syncCode: cred.syncCode || "",
      adminAuthed: isAdminAuthed(),
      cloudMemberCount: _cloudMembers.length,
    };
  }

  window.addEventListener("wealth-vault-changed", (ev) => {
    if (!ev?.detail?.unlocked) clearAdminSession();
  });

  window.wealthCloudSync = Object.freeze({
    isConfigured,
    getStatus,
    getOrCreateDeviceCred,
    readGuestStore,
    writeGuestStore,
    pushGuestNow,
    pullGuestFromCloud,
    bindLogin,
    recoverByLogin,
    authAdmin,
    clearAdminSession,
    isAdminAuthed,
    fetchAdminLedgers,
    getCloudMembers: () => JSON.parse(JSON.stringify(_cloudMembers)),
    adminUpdateMember,
    adminDeleteMember,
  });
})();
