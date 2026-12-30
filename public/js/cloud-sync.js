"use strict";

// Guest ledgers and administrator sessions never share the private vault payload.
(() => {
  const canonicalOrigin = "https://otterwealth.win";
  const origin = window.location?.origin;
  const SYNC_API_BASE = [canonicalOrigin, "https://www.otterwealth.win"].includes(origin)
    ? origin : canonicalOrigin;

  const GUEST_STORE_KEY = "wm_guest_qqqm_books.v1";
  const DEVICE_CRED_KEY = "wm_sync_device_cred.v1";

  let _adminEpoch = 0;
  let _adminState = "local";
  let _adminToken = "";
  let _adminExpiresAt = 0;
  let _cloudMembers = [];
  let _syncState = "local"; // "local" | "syncing" | "synced" | "error"
  let _lastSyncAt = null;
  let _pushTimer = null;
  let _guestRevision = 0;
  let _guestWrites = Promise.resolve();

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

  function storedDevice() {
    try {
      const raw = localStorage.getItem(DEVICE_CRED_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.deviceId && parsed?.deviceSecret) return parsed;
      }
    } catch {}
    return null;
  }

  function getOrCreateDeviceCred() {
    const existing = storedDevice();
    if (existing) return existing;
    const id = `dev_${randomHex(10)}`;
    const cred = {
      deviceId: id,
      deviceSecret: randomHex(24),
      nickname: `访客-${id.slice(-4)}`,
      syncCode: "",
      registered: false,
    };
    saveDeviceCred(cred);
    return cred;
  }

  function saveDeviceCred(cred) {
    try { localStorage.setItem(DEVICE_CRED_KEY, JSON.stringify(cred)); return true; }
    catch { return false; }
  }

  function sameDevice(a, b) {
    return !!a && !!b && a.deviceId === b.deviceId && a.deviceSecret === b.deviceSecret;
  }

  function currentEdit(cred) {
    const live = storedDevice();
    return sameDevice(cred, live) && cred.pendingSync === live.pendingSync;
  }

  // Validate each untrusted member independently, without replacing invalid records.
  function validLedger(store) {
    if (!store?.books || typeof store.books !== "object" || Array.isArray(store.books)) return false;
    if (store.bookOrder != null && (!Array.isArray(store.bookOrder) ||
      !store.bookOrder.every(id => typeof id === "string" && Object.hasOwn(store.books, id)))) return false;
    const validDay = day => typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day)
      && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day;
    return Object.entries(store.books).every(([id, b]) => {
      if (!b || b.id !== id || ["__proto__", "constructor", "prototype"].includes(id)) return false;
      if (!["cn_etf_rmb", "qqqm_usd"].includes(b.market) || typeof b.name !== "string") return false;
      if (!Number.isFinite(Number(b.amount)) || Number(b.amount) < 0 || (b.planStartDate && !validDay(b.planStartDate))) return false;
      return !b.fills || (Array.isArray(b.fills) && b.fills.every(f => f && validDay(f.date)
        && typeof f.symbol === "string" && Number(f.fillPrice) > 0 && Number(f.shares) > 0
        && Number.isFinite(Number(f.fillPrice) * Number(f.shares))));
    });
  }

  function readGuestStore() {
    try {
      const raw = localStorage.getItem(GUEST_STORE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function writeGuestStore(store, { sync = true } = {}) {
    try { localStorage.setItem(GUEST_STORE_KEY, JSON.stringify(store)); } catch { return false; }
    if (sync && isConfigured()) schedulePushGuest(store);
    return true;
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
    _guestRevision += 1;
    const cred = { ...getOrCreateDeviceCred(), pendingSync: randomHex(12) };
    if (!saveDeviceCred(cred)) {
      _syncState = "error";
      emitSyncChanged();
      return;
    }
    _syncState = navigator.onLine === false ? "error" : "syncing";
    emitSyncChanged();
    _pushTimer = setTimeout(() => {
      if (currentEdit(cred)) pushGuestNow(store).catch(() => {});
    }, 650);
  }

  async function pushGuestNow(storeOverride = null, nicknameOverride = undefined) {
    const base = apiBase();
    if (!base) return { ok: false, reason: "unconfigured" };
    clearTimeout(_pushTimer);
    const cred = getOrCreateDeviceCred();
    const store = storeOverride || readGuestStore();
    if (!store || typeof store.books !== "object") return { ok: false, reason: "empty" };
    if (nicknameOverride !== undefined) {
      cred.nickname = String(nicknameOverride || "").trim().slice(0, 20) || cred.nickname;
      saveDeviceCred(cred);
    }
    const revision = ++_guestRevision;
    // Preserve write order and bind each request to the device that created the edit.
    const run = () => sendGuest(base, cred, store, revision);
    _guestWrites = _guestWrites.then(run, run);
    return _guestWrites;
  }

  async function sendGuest(base, cred, store, revision) {
    const current = () => revision === _guestRevision && currentEdit(cred);
    if (!current()) return { ok: false, reason: "superseded" };
    _syncState = "syncing";
    emitSyncChanged();
    try {
      if (navigator.onLine === false) throw new Error("Offline");
      const res = await fetch(`${base}/api/ledger/sync`, {
        method: "POST",
        redirect: "error",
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
      if (!current()) return { ok: false, reason: "superseded" };
      saveDeviceCred({ ...cred, registered: true, pendingSync: false, nickname: data?.nickname || cred.nickname });
      _syncState = "synced";
      _lastSyncAt = data?.updatedAt || new Date().toISOString();
      emitSyncChanged();
      return { ok: true, ...data };
    } catch (err) {
      if (!current()) return { ok: false, reason: "superseded" };
      _syncState = "error";
      emitSyncChanged();
      return { ok: false, error: String(err?.message || err) };
    }
  }

  async function pullGuestFromCloud() {
    const base = apiBase();
    const cred = storedDevice();
    if (!base || !cred || navigator.onLine === false) return null;
    if (cred.pendingSync) {
      const local = readGuestStore();
      if (validLedger(local)) await pushGuestNow(local);
      return null;
    }
    if (cred.registered === false) return null;
    const revision = _guestRevision;
    try {
      const res = await fetch(`${base}/api/ledger/me`, {
        redirect: "error",
        headers: {
          "X-Device-Id": cred.deviceId,
          "X-Device-Secret": cred.deviceSecret,
        },
        cache: "no-store",
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (revision !== _guestRevision || !currentEdit(cred)) return null;
      if (!data?.exists || !validLedger(data.store)) return null;
      const local = readGuestStore();
      const different = JSON.stringify(local) !== JSON.stringify(data.store);
      if (different) {
        // Never overwrite an ambiguous local version with an older or undated remote record.
        const newer = !local || (Number(data.store.updatedAt) > Number(local.updatedAt));
        if (!newer || !writeGuestStore(data.store, { sync: false })) {
          _syncState = newer ? "error" : "conflict";
          emitSyncChanged();
          return null;
        }
      }
      if (data.nickname) cred.nickname = data.nickname;
      if (data.syncCode !== undefined) cred.syncCode = data.syncCode || "";
      saveDeviceCred(cred);
      _syncState = "synced";
      _lastSyncAt = data.updatedAt || null;
      emitSyncChanged();
      return { ...data, applied: different };
    } catch {
      return null;
    }
  }

  async function bindLogin(syncCode, password, nickname, initialStore) {
    const base = apiBase();
    if (!base) throw new Error("云同步服务尚未部署");
    const cred = getOrCreateDeviceCred();
    // 先确保本机数据已建档上云
    const result = await pushGuestNow(readGuestStore() || initialStore, nickname);
    if (!result.ok) throw new Error("请先确认账本已同步，再绑定找回名");
    const res = await fetch(`${base}/api/ledger/bind-login`, {
      method: "POST",
      redirect: "error",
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
    const live = storedDevice();
    if (!sameDevice(cred, live)) throw new Error("设备已切换，请重新打开账本");
    if (!saveDeviceCred({ ...live, syncCode: data.syncCode, nickname: data.nickname })) {
      throw new Error("本机未能保存绑定信息，请检查存储空间");
    }
    emitSyncChanged();
    return data;
  }

  async function recoverByLogin(syncCode, password) {
    const base = apiBase();
    if (!base) throw new Error("云同步服务尚未部署");
    const before = storedDevice();
    const revision = _guestRevision;
    const res = await fetch(`${base}/api/ledger/recover`, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ syncCode, password }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error || "找回名或口令错误");
    if (!validLedger(data.store) || !data.deviceId || !data.deviceSecret) throw new Error("找回的数据不完整，已保留本机账本");
    if (revision !== _guestRevision || (before ? !currentEdit(before) : storedDevice())) {
      throw new Error("账本已发生变化，请重新核对后找回");
    }
    const nextCred = {
      deviceId: data.deviceId, deviceSecret: data.deviceSecret,
      nickname: data.nickname, syncCode: data.syncCode,
    };
    // Change the two legacy keys together, restoring the original pair on a quota failure.
    try {
      const previous = localStorage.getItem(DEVICE_CRED_KEY);
      localStorage.setItem(DEVICE_CRED_KEY, JSON.stringify(nextCred));
      try {
        localStorage.setItem(GUEST_STORE_KEY, JSON.stringify(data.store));
      } catch (error) {
        if (previous === null) localStorage.removeItem(DEVICE_CRED_KEY);
        else localStorage.setItem(DEVICE_CRED_KEY, previous);
        throw error;
      }
    } catch {
      throw new Error("找回未完成，请检查本机存储空间后重试");
    }
    clearTimeout(_pushTimer);
    _guestRevision += 1;
    _syncState = "synced";
    _lastSyncAt = data.updatedAt || new Date().toISOString();
    emitSyncChanged();
    return data;
  }

  // ---- 管理员接口（Token 仅存闭包内存，锁定即销毁） ----
  async function authAdmin(password) {
    const base = apiBase();
    if (!base || !window.wealthVault?.getStatus().isAdmin) return { ok: false, reason: "unavailable" };
    clearAdminSession();
    const epoch = _adminEpoch;
    _adminState = "loading";
    try {
      const res = await fetch(`${base}/api/admin/auth`, {
        method: "POST",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (epoch !== _adminEpoch) return { ok: false, reason: "cancelled" };
      if (!res.ok) {
        _adminState = "error";
        return { ok: false, reason: res.status === 401 ? "unauthorized" : "network" };
      }
      const data = await res.json();
      if (epoch !== _adminEpoch || !window.wealthVault?.getStatus().isAdmin) return { ok: false, reason: "cancelled" };
      if (!data.token) throw new Error("Missing administrator token");
      _adminToken = data.token;
      _adminExpiresAt = Date.parse(data.expiresAt || "") || (Date.now() + 3600_000);
      await fetchAdminLedgers();
      return { ok: epoch === _adminEpoch && isAdminAuthed() && _adminState === "ready" };
    } catch {
      if (epoch === _adminEpoch) _adminState = "error";
      return { ok: false, reason: "network" };
    }
  }

  function clearAdminSession() {
    _adminEpoch += 1;
    _adminToken = "";
    _adminExpiresAt = 0;
    _adminState = "local";
    _cloudMembers = [];
  }

  function isAdminAuthed() {
    return Boolean(_adminToken && Date.now() < _adminExpiresAt);
  }

  async function fetchAdminLedgers() {
    const base = apiBase();
    if (!base || !isAdminAuthed()) return [];
    const epoch = _adminEpoch;
    _adminState = "loading";
    try {
      const res = await fetch(`${base}/api/admin/ledgers`, {
        headers: { Authorization: `Bearer ${_adminToken}` },
        redirect: "error",
        cache: "no-store",
      });
      if (epoch !== _adminEpoch) return [];
      if (res.status === 401) {
        clearAdminSession();
        return [];
      }
      if (!res.ok) throw new Error("Cloud refresh failed");
      const data = await res.json();
      if (epoch !== _adminEpoch || !isAdminAuthed()) return [];
      if (!Array.isArray(data.items)) throw new Error("Invalid cloud response");
      _adminState = "ready";
      _cloudMembers = data.items.filter(it => typeof it?.deviceId === "string" && it.deviceId).map((it) => ({
        id: `cloud:${it.deviceId}`,
        deviceId: it.deviceId,
        displayName: it.nickname || `访客-${String(it.deviceId).slice(-4)}`,
        syncCode: it.syncCode || "",
        updatedAt: it.updatedAt || "",
        bookCount: it.bookCount || 0,
        fillCount: it.fillCount || 0,
        storeInvalid: !validLedger(it.store),
        qqqmStore: validLedger(it.store) ? it.store : null,
        isCloud: true,
      }));
      emitSyncChanged();
      return _cloudMembers;
    } catch {
      if (epoch === _adminEpoch) _adminState = "error";
      return _cloudMembers;
    }
  }

  async function adminUpdateMember(deviceId, patch = {}) {
    const base = apiBase();
    if (!base || !isAdminAuthed()) return false;
    const epoch = _adminEpoch;
    try {
      const res = await fetch(`${base}/api/admin/ledger/update`, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout?.(15000),
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${_adminToken}`,
        },
        body: JSON.stringify({ deviceId, ...patch }),
      });
      if (epoch !== _adminEpoch) return false;
      if (res.status === 401) clearAdminSession();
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
    const epoch = _adminEpoch;
    try {
      const res = await fetch(`${base}/api/admin/ledger/${encodeURIComponent(deviceId)}`, {
        method: "DELETE", redirect: "error",
        headers: { Authorization: `Bearer ${_adminToken}` },
      });
      if (epoch !== _adminEpoch) return false;
      if (res.status === 401) clearAdminSession();
      if (!res.ok) return false;
      _cloudMembers = _cloudMembers.filter((m) => m.deviceId !== deviceId);
      emitSyncChanged();
      return true;
    } catch {
      return false;
    }
  }

  // Personal vault blind-ciphertext sync: only client-side AES-256-GCM ciphertext ever crosses the wire.
  async function fetchVaultBlob() {
    const base = apiBase();
    if (!base) return { ok: false, error: "未配置云同步服务" };
    try {
      const res = await fetch(`${base}/api/vault/blob`, {
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.timeout?.(6000),
      });
      if (res.status !== 200) return { ok: false, error: `云端请求失败 (HTTP ${res.status})` };
      const data = await res.json();
      if (data?.ok !== true || typeof data.exists !== "boolean") return { ok: false, error: "云端返回格式异常" };
      return data;
    } catch {
      return { ok: false, error: "云端网络异常或请求超时" };
    }
  }

  async function pushVaultBlob(envelope, { expectedRevision = null, force = false } = {}) {
    const base = apiBase();
    if (!base) return { ok: false, reason: "unconfigured", error: "云同步服务未配置" };
    if (!isAdminAuthed()) return { ok: false, reason: "unauthorized", error: "请先连接云端管理员会话" };
    const epoch = _adminEpoch;
    try {
      const body = { envelope, force: Boolean(force) };
      if (expectedRevision !== null && expectedRevision !== undefined) body.expectedRevision = expectedRevision;
      const res = await fetch(`${base}/api/vault/blob`, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout?.(15000),
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${_adminToken}`,
        },
        body: JSON.stringify(body),
      });
      if (epoch !== _adminEpoch) return { ok: false, reason: "cancelled" };
      if (res.status === 401) {
        clearAdminSession();
        return { ok: false, reason: "unauthorized", error: "云端管理员会话已过期，请重新连接" };
      }
      const data = await res.json().catch(() => ({}));
      if (res.status === 409) {
        return { ok: false, conflict: true, revision: data?.revision, vaultUpdatedAt: data?.vaultUpdatedAt, error: data?.error || "云端已有更新版本" };
      }
      if (!res.ok || !data?.ok) {
        return { ok: false, error: data?.error || `推送失败 (HTTP ${res.status})` };
      }
      return { ok: true, revision: data.revision, vaultUpdatedAt: data.vaultUpdatedAt, updatedAt: data.updatedAt };
    } catch {
      return { ok: false, reason: "network", error: "网络异常，盲密文未推送" };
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
      adminState: _adminState,
      cloudMemberCount: _cloudMembers.length,
    };
  }

  window.addEventListener("storage", e => {
    if (e.key !== DEVICE_CRED_KEY && e.key !== null) return;
    let old;
    try { old = JSON.parse(e.oldValue); } catch {}
    if ((!old && e.key) || sameDevice(old, storedDevice())) return;
    clearTimeout(_pushTimer);
    _guestRevision += 1;
    _syncState = "local";
    _lastSyncAt = null;
    window.dispatchEvent(new Event("wealth-guest-changed"));
  });

  window.addEventListener("online", () => {
    if (storedDevice()?.pendingSync && _syncState !== "syncing") pullGuestFromCloud();
  });

  window.addEventListener("wealth-vault-changed", (ev) => {
    if (!ev?.detail?.unlocked) clearAdminSession();
  });

  window.wealthCloudSync = Object.freeze({
    apiBase,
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
    getCloudMembers: () => isAdminAuthed() ? JSON.parse(JSON.stringify(_cloudMembers)) : [],
    adminUpdateMember,
    adminDeleteMember,
    fetchVaultBlob,
    pushVaultBlob,
  });
})();
