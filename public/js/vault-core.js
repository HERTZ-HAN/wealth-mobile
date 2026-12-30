"use strict";

/**
 * 财富手机APP · 端到端 AES-256-GCM 加密保险箱与双模式存储隔离引擎
 *
 * 安全设计不变量：
 * 1. 默认进入「公开透明版」：仅暴露公开行情与脱敏演示模板，不读取、不暴露任何个人持仓；
 * 2. 真正的端到端加密：仅支持 PBKDF2-SHA256 (310,000 次) + AES-256-GCM (256-bit) 认证加密，
 *    与 tools/vault-cli.mjs 100% 字节级兼容；
 * 3. 零明文落盘：解密后的个人持仓、成本价、QQQM 多账本与决策日志仅存活于闭包内存，
 *    绝不以明文形式写入 localStorage / sessionStorage / IndexedDB；
 * 4. 解锁态下的手机端记账修改会实时使用内存会话密钥 + 全新 12 字节随机 IV 重新加密存入本机密文槽位；
 * 5. 一键锁定或空闲/切后台超时瞬间清零内存密钥与明文，全站无刷新热切换回透明版。
 */
(() => {
  const VAULT_FORMAT = "wealth-vault-enc-v1";
  const VAULT_FORMAT_V2 = "wealth-vault-enc-v2";
  const VAULT_KDF = "PBKDF2-SHA256";
  const VAULT_CIPHER = "AES-256-GCM";
  const DEFAULT_ITERATIONS = 310000;
  const MIN_PASSWORD_LEN = 6;

  const DEVICE_VAULT_KEY = "wm_vault_device_enc.v1";
  const DEVICE_VAULT_V2_PREFIX = "wm_vault_device_enc.v2:";
  const AUTOLOCK_PREF_KEY = "wm_vault_autolock_min.v1";
  const REMOTE_VAULT_URL = "./data/vault.enc.json";

  // 5 个受保险箱严格隔离托管的隐私业务存储键
  const KEY_TO_FIELD = Object.freeze({
    "wealth-guide-financing-round.v3.2": "financingV32",
    "wealthGuideSemiPortfolioV1": "semiProfile",
    "wealth-guide-qqqm-books.v4": "qqqmStore",
    "wg_v2_decision_journal_v1": "decisionJournal",
    "wealth-guide-credit-cushion.v1": "creditCushion",
  });

  // 闭包私密态（外部不可直接读取明文对象或密钥）
  let _unlocked = false;
  let _sessionKey = null;         // CryptoKey (non-extractable)
  let _sessionSaltB64 = null;
  let _sessionIterations = DEFAULT_ITERATIONS;
  let _sessionSlotId = null;      // v2 多账号模式下的匿名哈希槽位
  let _sessionFormat = VAULT_FORMAT;
  let _payload = null;            // 仅在解锁态存于内存
  let _source = "none";           // "cloud" | "remote" | "device" | "imported" | "created"
  let _remoteEnvelope = null;     // 已拉取的远端密文包缓存
  let _remoteOrigin = "none";     // "cloud" | "static" | "none"
  let _remoteRevision = null;     // 云端盲密文槽位乐观锁版本号
  let _remoteUnlockedCandidate = null; // 解锁同时解出的远端主机最新明文（仅内存，供冲突一键回退）
  let _hasConflict = false;       // 本机加密副本与远端主机版不一致
  let _remoteLoaded = false;
  let _guestMemory = Object.create(null);
  let _failedAttempts = 0;
  let _lockoutUntil = 0;
  let _lastActivityAt = Date.now();
  let _hiddenAt = 0;
  let _autoLockMinutes = readAutoLockPref();
  let _saveEpoch = 0;
  let _unlockEpoch = 0;
  let _persistQueue = Promise.resolve();
  let _dirtyDeviceSync = false;

  function readAutoLockPref() {
    try {
      const v = Number(localStorage.getItem(AUTOLOCK_PREF_KEY));
      return [1, 5, 15, 30].includes(v) ? v : 15;
    } catch {
      return 15;
    }
  }

  function hasWebCrypto() {
    return Boolean(typeof window !== "undefined" && window.crypto && window.crypto.subtle);
  }

  function bytesToBase64(bytes) {
    let bin = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function base64ToBytes(b64) {
    const bin = atob(String(b64 || ""));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function deriveAesKey(password, saltBytes, iterations = DEFAULT_ITERATIONS) {
    if (!hasWebCrypto()) {
      throw new Error("当前浏览器环境不支持加密引擎（请通过 HTTPS 链接访问正式版）");
    }
    const enc = new TextEncoder();
    const baseKey = await window.crypto.subtle.importKey(
      "raw",
      enc.encode(password),
      { name: "PBKDF2" },
      false,
      ["deriveKey"]
    );
    return window.crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        salt: saltBytes,
        iterations,
        hash: "SHA-256",
      },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  }

  function normalizeAccountId(accountId) {
    return String(accountId || "").trim().toLowerCase();
  }

  async function computeSlotId(namespace, accountId) {
    const enc = new TextEncoder().encode(`${String(namespace || "")}:${normalizeAccountId(accountId)}`);
    const digest = await window.crypto.subtle.digest("SHA-256", enc);
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  function normalizePayload(raw) {
    const isV2 = raw?.schema === "wealth-mobile-vault.v2";
    const role = isV2 ? (raw?.role === "admin" ? "admin" : "member") : "admin";
    const perms = raw?.permissions || {};
    const isAdmin = role === "admin";
    return {
      schema: isV2 ? "wealth-mobile-vault.v2" : "wealth-mobile-vault.v1",
      accountId: typeof raw?.accountId === "string" ? raw.accountId : "",
      role,
      ownerLabel: typeof raw?.ownerLabel === "string" && raw.ownerLabel.trim()
        ? raw.ownerLabel.trim().slice(0, 24)
        : (isAdmin ? "个人完整账户" : "专属建仓账本"),
      permissions: {
        showPersonalCard: perms.showPersonalCard !== undefined ? Boolean(perms.showPersonalCard) : isAdmin,
        showV32: perms.showV32 !== undefined ? Boolean(perms.showV32) : isAdmin,
        showSemi: perms.showSemi !== undefined ? Boolean(perms.showSemi) : isAdmin,
      },
      updatedAt: raw?.updatedAt || new Date().toISOString(),
      financingV32: raw?.financingV32 && typeof raw.financingV32 === "object" ? raw.financingV32 : null,
      semiProfile: raw?.semiProfile && typeof raw.semiProfile === "object" ? raw.semiProfile : null,
      qqqmStore: raw?.qqqmStore && typeof raw.qqqmStore === "object" ? raw.qqqmStore : null,
      decisionJournal: Array.isArray(raw?.decisionJournal) ? raw.decisionJournal : [],
      creditCushion: raw?.creditCushion && typeof raw.creditCushion === "object" ? raw.creditCushion : null,
      managedAccounts: isAdmin && Array.isArray(raw?.managedAccounts) ? raw.managedAccounts : [],
    };
  }

  function payloadContentDigest(p) {
    if (!p || typeof p !== "object") return "";
    return JSON.stringify({
      financingV32: p.financingV32 || null,
      semiProfile: p.semiProfile || null,
      qqqmStore: p.qqqmStore || null,
      decisionJournal: Array.isArray(p.decisionJournal) ? p.decisionJournal : [],
      creditCushion: p.creditCushion || null,
      managedAccounts: Array.isArray(p.managedAccounts) ? p.managedAccounts : [],
    });
  }

  async function decryptEnvelopeWithPassword(envelope, password) {
    if (!envelope || !envelope.ciphertext || !envelope.salt || !envelope.iv) {
      throw new Error("保险箱尚未配置密文数据");
    }
    const salt = base64ToBytes(envelope.salt);
    const iv = base64ToBytes(envelope.iv);
    const ciphertext = base64ToBytes(envelope.ciphertext);
    const iterations = Number(envelope.iterations) || DEFAULT_ITERATIONS;
    const key = await deriveAesKey(password, salt, iterations);
    try {
      const plainBuf = await window.crypto.subtle.decrypt(
        { name: "AES-GCM", iv },
        key,
        ciphertext
      );
      const text = new TextDecoder().decode(plainBuf);
      const parsed = normalizePayload(JSON.parse(text));
      return { payload: parsed, key, saltB64: envelope.salt, iterations };
    } catch {
      throw new Error("账号或密码错误，或密文校验未通过");
    }
  }

  async function encryptPayloadWithSessionKey(payloadObj, key, saltB64, iterations) {
    const updatedAt = payloadObj.updatedAt || new Date().toISOString();
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(JSON.stringify(normalizePayload(payloadObj)));
    const cipherBuf = await window.crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      encoded
    );
    return {
      format: VAULT_FORMAT,
      configured: true,
      kdf: VAULT_KDF,
      iterations,
      cipher: VAULT_CIPHER,
      salt: saltB64,
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
      updatedAt,
    };
  }

  async function encryptPayloadWithNewPassword(payloadObj, password) {
    if (typeof password !== "string" || password.length < MIN_PASSWORD_LEN) {
      throw new Error(`主密码长度不能少于 ${MIN_PASSWORD_LEN} 位`);
    }
    const salt = window.crypto.getRandomValues(new Uint8Array(16));
    const key = await deriveAesKey(password, salt, DEFAULT_ITERATIONS);
    const saltB64 = bytesToBase64(salt);
    const envelope = await encryptPayloadWithSessionKey(payloadObj, key, saltB64, DEFAULT_ITERATIONS);
    return { envelope, key, saltB64, iterations: DEFAULT_ITERATIONS };
  }

  function getDeviceKeyForSlot(slotId) {
    return slotId ? `${DEVICE_VAULT_V2_PREFIX}${slotId}` : DEVICE_VAULT_KEY;
  }

  function readDeviceEnvelope(slotId = null) {
    try {
      const raw = localStorage.getItem(getDeviceKeyForSlot(slotId));
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && parsed.configured && parsed.ciphertext ? parsed : null;
    } catch {
      return null;
    }
  }

  function writeDeviceEnvelope(envelope, slotId = null) {
    try {
      localStorage.setItem(getDeviceKeyForSlot(slotId), JSON.stringify(envelope));
      return true;
    } catch {
      return false;
    }
  }

  async function fetchRemoteEnvelope(force = false) {
    if (_remoteLoaded && !force) return _remoteEnvelope;
    let staticEnv = null;
    let cloudEnv = null;
    let cloudRev = null;
    const tasks = [];
    tasks.push((async () => {
      try {
        const res = await fetch(`${REMOTE_VAULT_URL}?t=${Date.now()}`, { cache: "no-store" });
        if (res.ok) {
          const json = await res.json();
          if (json && (json.format === VAULT_FORMAT || json.format === VAULT_FORMAT_V2)) staticEnv = json;
        }
      } catch {}
    })());
    if (window.wealthCloudSync?.fetchVaultBlob) {
      tasks.push((async () => {
        try {
          const blob = await window.wealthCloudSync.fetchVaultBlob();
          const env = blob?.exists ? blob.envelope : null;
          if (env && (env.format === VAULT_FORMAT || env.format === VAULT_FORMAT_V2)) {
            cloudEnv = env;
            cloudRev = Number(blob.revision) || null;
          }
        } catch {}
      })());
    }
    await Promise.all(tasks);
    const hasCloud = isEnvelopeConfigured(cloudEnv);
    const hasStatic = isEnvelopeConfigured(staticEnv);
    if (hasCloud && hasStatic) {
      const cTime = Date.parse(cloudEnv.updatedAt || "") || 0;
      const sTime = Date.parse(staticEnv.updatedAt || "") || 0;
      if (cTime >= sTime) {
        _remoteEnvelope = cloudEnv;
        _remoteOrigin = "cloud";
        _remoteRevision = cloudRev;
      } else {
        _remoteEnvelope = staticEnv;
        _remoteOrigin = "static";
        _remoteRevision = cloudRev;
      }
    } else if (hasCloud) {
      _remoteEnvelope = cloudEnv;
      _remoteOrigin = "cloud";
      _remoteRevision = cloudRev;
    } else if (hasStatic) {
      _remoteEnvelope = staticEnv;
      _remoteOrigin = "static";
      _remoteRevision = null;
    }
    _remoteLoaded = true;
    return _remoteEnvelope;
  }

  function isEnvelopeConfigured(env) {
    if (!env || env.configured !== true) return false;
    if (env.format === VAULT_FORMAT) return Boolean(env.ciphertext);
    if (env.format === VAULT_FORMAT_V2) return Boolean(env.namespace && env.envelopes && Object.keys(env.envelopes).length > 0);
    return false;
  }

  function emitVaultChanged(reason = "toggle") {
    try {
      window.dispatchEvent(new CustomEvent("wealth-vault-changed", {
        detail: {
          unlocked: _unlocked,
          source: _source,
          role: _unlocked ? (_payload?.role || "admin") : "guest",
          ownerLabel: _unlocked ? (_payload?.ownerLabel || "个人完整账户") : "透明访客版",
          permissions: _unlocked ? _payload?.permissions : null,
          updatedAt: _unlocked ? (_payload?.updatedAt || null) : null,
          dirtyDeviceSync: _dirtyDeviceSync,
          reason,
        },
      }));
    } catch {}
    try {
      window.rerenderWealthWorkbench?.();
    } catch {}
  }

  function scheduleDeviceReEncrypt() {
    if (!_unlocked || !_sessionKey || !_payload) return;
    // Begin encryption now so an immediate lock cannot cancel the last edit.
    const epoch = _saveEpoch;
    const slotId = _sessionSlotId;
    const encrypted = encryptPayloadWithSessionKey(_payload, _sessionKey, _sessionSaltB64, _sessionIterations)
      .catch(() => null);
    _persistQueue = _persistQueue.then(async () => {
      const env = await encrypted;
      if (epoch !== _saveEpoch) return;
      if (!env || !writeDeviceEnvelope(env, slotId)) {
        window.dispatchEvent(new CustomEvent("wealth-vault-save-error"));
        return;
      }
      if (!_unlocked || slotId !== _sessionSlotId) return;
      _dirtyDeviceSync = true;
      window.dispatchEvent(new CustomEvent("wealth-vault-saved", { detail: { updatedAt: env.updatedAt } }));
    });
  }

  function lock(reason = "manual") {
    _unlockEpoch += 1;
    _unlocked = false;
    _sessionKey = null;
    _sessionSaltB64 = null;
    _sessionSlotId = null;
    _sessionFormat = VAULT_FORMAT;
    _payload = null;
    _source = "none";
    _dirtyDeviceSync = false;
    _hasConflict = false;
    _remoteUnlockedCandidate = null;
    _guestMemory = Object.create(null);
    emitVaultChanged(reason);
  }

  async function unlock(password, accountId = "") {
    const now = Date.now();
    if (now < _lockoutUntil) {
      const waitSec = Math.ceil((_lockoutUntil - now) / 1000);
      throw new Error(`尝试过于频繁，请 ${waitSec} 秒后再试`);
    }
    if (typeof password !== "string" || password.length < 1) {
      throw new Error("请输入密码");
    }

    const attempt = ++_unlockEpoch;
    await _persistQueue;
    const remoteEnv = await fetchRemoteEnvelope(true);
    const hasRemote = isEnvelopeConfigured(remoteEnv);
    const isRemoteV2 = hasRemote && remoteEnv.format === VAULT_FORMAT_V2;

    let remoteCandidate = null;
    let slotId = null;

    if (isRemoteV2) {
      const normAcct = normalizeAccountId(accountId);
      if (!normAcct) {
        throw new Error("请输入你的专属账号和密码");
      }
      slotId = await computeSlotId(remoteEnv.namespace, normAcct);
      const slotEnv = remoteEnv.envelopes?.[slotId];
      if (slotEnv) {
        remoteCandidate = { ...slotEnv, format: VAULT_FORMAT, configured: true, iterations: remoteEnv.iterations };
      }
    } else if (hasRemote) {
      remoteCandidate = remoteEnv;
    }

    const deviceEnv = readDeviceEnvelope(slotId);
    const legacyDeviceEnv = slotId ? null : readDeviceEnvelope(null);
    const activeDeviceEnv = deviceEnv || legacyDeviceEnv;

    if (!remoteCandidate && !activeDeviceEnv) {
      _failedAttempts += 1;
      if (_failedAttempts >= 3) {
        const delayMs = Math.min(30_000, Math.pow(2, _failedAttempts - 2) * 1000);
        _lockoutUntil = Date.now() + delayMs;
      }
      throw new Error(isRemoteV2 ? "账号或密码错误" : "当前尚未配置个人加密保险箱");
    }

    let remoteRes = null;
    let deviceRes = null;
    let lastErr = null;

    if (activeDeviceEnv) {
      try {
        deviceRes = await decryptEnvelopeWithPassword(activeDeviceEnv, password);
      } catch (err) {
        lastErr = err;
      }
    }
    if (remoteCandidate) {
      try {
        remoteRes = await decryptEnvelopeWithPassword(remoteCandidate, password);
      } catch (err) {
        lastErr = err;
      }
    }

    if (!remoteRes && !deviceRes) {
      _failedAttempts += 1;
      if (_failedAttempts >= 3) {
        const delayMs = Math.min(30_000, Math.pow(2, _failedAttempts - 2) * 1000);
        _lockoutUntil = Date.now() + delayMs;
      }
      throw lastErr || new Error("账号或密码错误，无法解密");
    }

    let chosen = remoteRes;
    let chosenSource = _remoteOrigin === "cloud" ? "cloud" : "remote";
    let hasConflict = false;
    if (deviceRes && !remoteRes) {
      chosen = deviceRes;
      chosenSource = "device";
    } else if (deviceRes && remoteRes) {
      const sameContent = payloadContentDigest(deviceRes.payload) === payloadContentDigest(remoteRes.payload);
      if (sameContent) {
        chosen = remoteRes;
        chosenSource = _remoteOrigin === "cloud" ? "cloud" : "remote";
        try { localStorage.removeItem(getDeviceKeyForSlot(slotId)); } catch {}
      } else {
        const dTime = Date.parse(deviceRes.payload.updatedAt || "") || 0;
        const rTime = Date.parse(remoteRes.payload.updatedAt || "") || 0;
        if (dTime > rTime) {
          chosen = deviceRes;
          chosenSource = "device";
          hasConflict = true;
        } else {
          // 远端主机数据更新于本机旧缓存：优先采用主机最新，自动淘汰过时本机覆盖
          chosen = remoteRes;
          chosenSource = _remoteOrigin === "cloud" ? "cloud" : "remote";
          try { localStorage.removeItem(getDeviceKeyForSlot(slotId)); } catch {}
        }
      }
    }

    if (attempt !== _unlockEpoch) throw new Error("解锁已取消");
    _failedAttempts = 0;
    _lockoutUntil = 0;
    _unlocked = true;
    _sessionKey = chosen.key;
    _sessionSaltB64 = chosen.saltB64;
    _sessionIterations = chosen.iterations;
    _sessionSlotId = slotId;
    _sessionFormat = isRemoteV2 ? VAULT_FORMAT_V2 : VAULT_FORMAT;
    _payload = chosen.payload;
    _source = chosenSource;
    _dirtyDeviceSync = chosenSource === "device";
    _hasConflict = hasConflict;
    _remoteUnlockedCandidate = remoteRes || null;
    _lastActivityAt = Date.now();
    _hiddenAt = 0;

    emitVaultChanged("unlock");
    return getStatus();
  }

  /**
   * 丢弃本机加密覆盖层并立即回退到远端主机最新版本（尽量无需重输密码）
   */
  async function resetToRemote() {
    if (!_unlocked) {
      clearDeviceOverride();
      return { ok: true, reloginRequired: false };
    }
    _saveEpoch += 1;
    await _persistQueue;
    try { localStorage.removeItem(getDeviceKeyForSlot(_sessionSlotId)); } catch {}
    await fetchRemoteEnvelope(true);
    const candidate = _remoteUnlockedCandidate;
    const remoteEnv = _remoteEnvelope;
    const slotEnv = remoteEnv?.format === VAULT_FORMAT_V2 && _sessionSlotId ? remoteEnv.envelopes?.[_sessionSlotId] : remoteEnv;
    const sameSalt = Boolean(candidate && slotEnv && slotEnv.salt === candidate.saltB64 && slotEnv.iv && slotEnv.ciphertext);
    if (sameSalt && candidate.key) {
      try {
        const plainBuf = await window.crypto.subtle.decrypt(
          { name: "AES-GCM", iv: base64ToBytes(slotEnv.iv) },
          candidate.key,
          base64ToBytes(slotEnv.ciphertext)
        );
        const parsed = normalizePayload(JSON.parse(new TextDecoder().decode(plainBuf)));
        _sessionKey = candidate.key;
        _sessionSaltB64 = candidate.saltB64;
        _sessionIterations = candidate.iterations;
        _payload = parsed;
        _source = _remoteOrigin === "cloud" ? "cloud" : "remote";
        _dirtyDeviceSync = false;
        _hasConflict = false;
        _remoteUnlockedCandidate = { ...candidate, payload: parsed };
        _lastActivityAt = Date.now();
        emitVaultChanged("reset-remote");
        return { ok: true, reloginRequired: false };
      } catch {}
    }
    if (candidate && (!slotEnv || slotEnv.updatedAt === candidate.payload?.updatedAt)) {
      _sessionKey = candidate.key;
      _sessionSaltB64 = candidate.saltB64;
      _sessionIterations = candidate.iterations;
      _payload = JSON.parse(JSON.stringify(candidate.payload));
      _source = _remoteOrigin === "cloud" ? "cloud" : "remote";
      _dirtyDeviceSync = false;
      _hasConflict = false;
      _lastActivityAt = Date.now();
      emitVaultChanged("reset-remote");
      return { ok: true, reloginRequired: false };
    }
    // 远端换了新盐值或更新了密码：锁定并提示重新输密码拉取主机最新
    lock("relogin-remote");
    return { ok: true, reloginRequired: true };
  }

  /**
   * 管理员专用：将当前已解锁数据端到端重新加密后推送至云端盲密文槽位
   */
  async function pushToCloud({ force = false } = {}) {
    if (!_unlocked || !_sessionKey || !_payload) {
      return { ok: false, error: "请先解锁个人保险箱" };
    }
    if (_sessionFormat !== VAULT_FORMAT) {
      return { ok: false, error: "多账号 v2 密文请在桌面主机统一加密推送" };
    }
    if (!window.wealthCloudSync?.pushVaultBlob) {
      return { ok: false, error: "云同步服务不可用" };
    }
    await _persistQueue;
    const env = await encryptPayloadWithSessionKey(_payload, _sessionKey, _sessionSaltB64, _sessionIterations);
    const res = await window.wealthCloudSync.pushVaultBlob(env, {
      expectedRevision: force ? null : _remoteRevision,
      force,
    });
    if (!res.ok) return res;
    _remoteEnvelope = env;
    _remoteOrigin = "cloud";
    _remoteRevision = res.revision;
    _source = "cloud";
    _dirtyDeviceSync = false;
    _hasConflict = false;
    _remoteUnlockedCandidate = {
      payload: JSON.parse(JSON.stringify(_payload)),
      key: _sessionKey,
      saltB64: _sessionSaltB64,
      iterations: _sessionIterations,
    };
    try { localStorage.removeItem(getDeviceKeyForSlot(_sessionSlotId)); } catch {}
    emitVaultChanged("cloud-pushed");
    return res;
  }

  /**
   * 管理员专用：读取 / 更新被托管成员账本快照（仅 role === "admin" 在内存中可访问）
   */
  function getManagedAccounts() {
    if (!_unlocked || _payload?.role !== "admin") return [];
    return Array.isArray(_payload.managedAccounts) ? JSON.parse(JSON.stringify(_payload.managedAccounts)) : [];
  }

  function updateManagedAccountStore(memberId, nextStore) {
    if (!_unlocked || _payload?.role !== "admin") return false;
    if (!Array.isArray(_payload.managedAccounts)) _payload.managedAccounts = [];
    const target = _payload.managedAccounts.find((m) => m.id === memberId);
    if (!target) return false;
    target.qqqmStore = JSON.parse(JSON.stringify(nextStore));
    target.updatedAt = new Date().toISOString();
    _payload.updatedAt = target.updatedAt;
    _lastActivityAt = Date.now();
    scheduleDeviceReEncrypt();
    return true;
  }

  /**
   * 在手机端直接创建一个全新的个人加密保险箱（或用自定义初始持仓创建）
   */
  async function createNewVault(password, initialData = {}) {
    if (typeof password !== "string" || password.length < MIN_PASSWORD_LEN) {
      throw new Error(`主密码长度不能少于 ${MIN_PASSWORD_LEN} 位`);
    }
    const payload = normalizePayload({
      ownerLabel: initialData.ownerLabel || "个人完整账户",
      updatedAt: new Date().toISOString(),
      financingV32: initialData.financingV32 || { symbol: "QQQ", positions: {}, history: [] },
      semiProfile: initialData.semiProfile || null,
      qqqmStore: initialData.qqqmStore || null,
      decisionJournal: Array.isArray(initialData.decisionJournal) ? initialData.decisionJournal : [],
    });
    const { envelope, key, saltB64, iterations } = await encryptPayloadWithNewPassword(payload, password);
    writeDeviceEnvelope(envelope);

    _unlocked = true;
    _sessionKey = key;
    _sessionSaltB64 = saltB64;
    _sessionIterations = iterations;
    _payload = payload;
    _source = "created";
    _dirtyDeviceSync = true;
    _lastActivityAt = Date.now();
    emitVaultChanged("create");
    return envelope;
  }

  /**
   * 导入外部加密的 vault.enc.json 并立即解密激活
   */
  async function importEncryptedEnvelope(envelopeObj, password) {
    if (!isEnvelopeConfigured(envelopeObj)) {
      throw new Error("所选文件不是有效的加密保险箱文件（vault.enc.json）");
    }
    const res = await decryptEnvelopeWithPassword(envelopeObj, password);
    writeDeviceEnvelope(envelopeObj);
    _unlocked = true;
    _sessionKey = res.key;
    _sessionSaltB64 = res.saltB64;
    _sessionIterations = res.iterations;
    _payload = res.payload;
    _source = "imported";
    _dirtyDeviceSync = true;
    _lastActivityAt = Date.now();
    emitVaultChanged("import");
    return getStatus();
  }

  /**
   * 导出当前已解锁状态的全新加密包（AES-256-GCM 密文，可安全发回电脑同步到云端）
   */
  async function exportEncryptedEnvelope() {
    if (!_unlocked || !_sessionKey || !_payload) {
      throw new Error("请先解锁个人保险箱后再导出加密备份");
    }
    return encryptPayloadWithSessionKey(_payload, _sessionKey, _sessionSaltB64, _sessionIterations);
  }

  /**
   * 在已解锁态下修改主密码并重新全量加密
   */
  async function changePassword(newPassword) {
    if (!_unlocked || !_payload) {
      throw new Error("请先解锁个人保险箱后再修改主密码");
    }
    const oldKey = _sessionKey, slot = _sessionSlotId, current = _payload;
    const pending = _persistQueue;
    const updatedAt = new Date().toISOString();
    const { envelope, key, saltB64, iterations } = await encryptPayloadWithNewPassword({ ...current, updatedAt }, newPassword);
    await pending;
    if (!_unlocked || _sessionKey !== oldKey || _sessionSlotId !== slot || _payload !== current || pending !== _persistQueue) {
      throw new Error("账户或数据已改变，未修改密码");
    }
    if (!writeDeviceEnvelope(envelope, slot)) throw new Error("本机存储不可用，未修改密码");
    _payload.updatedAt = updatedAt;
    _sessionKey = key;
    _sessionSaltB64 = saltB64;
    _sessionIterations = iterations;
    _dirtyDeviceSync = true;
    emitVaultChanged("rekey");
    return envelope;
  }

  /**
   * 清除本机密文覆盖层（回退到云端 vault.enc.json）
   */
  function clearDeviceOverride() {
    _saveEpoch += 1;
    try { localStorage.removeItem(getDeviceKeyForSlot(_sessionSlotId)); } catch {}
    if (_unlocked) lock("clear-device");
    else emitVaultChanged("clear-device");
  }

  /**
   * 统一存储读写代理：供 4 个核心业务模块透明调用
   */
  function getItem(key) {
    const field = KEY_TO_FIELD[key];
    if (!field) {
      try { return localStorage.getItem(key); } catch { return null; }
    }
    if (!_unlocked) {
      return Object.hasOwn(_guestMemory, key) ? _guestMemory[key] : null;
    }
    const val = _payload?.[field];
    if (val === null || val === undefined) return null;
    return JSON.stringify(val);
  }

  function setItem(key, valueStr) {
    const field = KEY_TO_FIELD[key];
    if (!field) {
      try { localStorage.setItem(key, valueStr); } catch {}
      return;
    }
    if (!_unlocked) {
      // 透明版仅写纯内存访客沙盒，刷新即干净复原，永不污染真实保险箱
      _guestMemory[key] = String(valueStr);
      return;
    }
    try {
      const parsed = JSON.parse(valueStr);
      _payload[field] = parsed;
      _payload.updatedAt = new Date().toISOString();
      _lastActivityAt = Date.now();
      scheduleDeviceReEncrypt();
    } catch {}
  }

  function setAutoLockMinutes(mins) {
    const valid = [1, 5, 15, 30].includes(Number(mins)) ? Number(mins) : 5;
    _autoLockMinutes = valid;
    try { localStorage.setItem(AUTOLOCK_PREF_KEY, String(valid)); } catch {}
    _lastActivityAt = Date.now();
    return valid;
  }

  function getRemainingLockSeconds() {
    if (!_unlocked) return 0;
    const elapsed = Date.now() - _lastActivityAt;
    return Math.max(0, Math.ceil((_autoLockMinutes * 60_000 - elapsed) / 1000));
  }

  function getStatus() {
    const deviceEnv = readDeviceEnvelope(_sessionSlotId);
    const isRemoteV2 = _remoteEnvelope?.format === VAULT_FORMAT_V2;
    return {
      unlocked: _unlocked,
      source: _source,
      format: isRemoteV2 ? VAULT_FORMAT_V2 : VAULT_FORMAT,
      isMultiAccount: isRemoteV2,
      accountId: _unlocked ? (_payload?.accountId || "") : "",
      role: _unlocked ? (_payload?.role || "admin") : "guest",
      isAdmin: _unlocked && (_payload?.role === "admin"),
      permissions: _unlocked ? _payload?.permissions : { showPersonalCard: false, showV32: false, showSemi: false },
      managedCount: _unlocked && _payload?.role === "admin" && Array.isArray(_payload?.managedAccounts) ? _payload.managedAccounts.length : 0,
      ownerLabel: _unlocked ? (_payload?.ownerLabel || "个人完整账户") : "透明访客版",
      updatedAt: _unlocked ? (_payload?.updatedAt || null) : null,
      hasRemoteVault: isEnvelopeConfigured(_remoteEnvelope),
      hasDeviceVault: isEnvelopeConfigured(deviceEnv),
      remoteOrigin: _remoteOrigin,
      remoteRevision: _remoteRevision,
      remoteUpdatedAt: _remoteEnvelope?.updatedAt || null,
      deviceUpdatedAt: deviceEnv?.updatedAt || null,
      dirtyDeviceSync: _dirtyDeviceSync,
      hasConflict: _hasConflict,
      autoLockMinutes: _autoLockMinutes,
      remainingSeconds: getRemainingLockSeconds(),
      cryptoSupported: hasWebCrypto(),
    };
  }

  // 自动锁屏哨兵：切后台超时或长时间无操作自动上锁清内存
  const touchActivity = () => {
    if (_unlocked) _lastActivityAt = Date.now();
  };
  for (const evt of ["pointerdown", "keydown", "touchstart"]) {
    window.addEventListener(evt, touchActivity, { passive: true });
  }
  document.addEventListener("visibilitychange", () => {
    if (!_unlocked) return;
    if (document.hidden) {
      _hiddenAt = Date.now();
    } else {
      const awayMs = _hiddenAt ? (Date.now() - _hiddenAt) : 0;
      _hiddenAt = 0;
      if (awayMs >= _autoLockMinutes * 60_000) {
        lock("auto-lock-background");
      }
    }
  });
  setInterval(() => {
    if (!_unlocked) return;
    if (Date.now() - _lastActivityAt >= _autoLockMinutes * 60_000) {
      lock("auto-lock-idle");
    }
  }, 5000);

  // 页面卸载时清理闭包敏感对象
  window.addEventListener("pagehide", () => {
    if (_unlocked) lock("pagehide");
    else _unlockEpoch += 1;
  });

  // 预加载远端密文状态元信息（只拉取密文壳，未输入密码无法解密）
  fetchRemoteEnvelope(false);

  window.wealthVault = Object.freeze({
    isUnlocked: () => _unlocked,
    cancelUnlock: () => { _unlockEpoch += 1; },
    getStatus,
    getItem,
    setItem,
    unlock,
    lock,
    getManagedAccounts,
    updateManagedAccountStore,
    createNewVault,
    importEncryptedEnvelope,
    exportEncryptedEnvelope,
    changePassword,
    clearDeviceOverride,
    resetToRemote,
    pushToCloud,
    setAutoLockMinutes,
    getRemainingLockSeconds,
    fetchRemoteEnvelope,
    // 仅供自动化测试验证加解密字节级互通
    _cryptoUtils: {
      encryptPayloadWithNewPassword,
      decryptEnvelopeWithPassword,
      computeSlotId,
      VAULT_FORMAT,
      VAULT_FORMAT_V2,
      DEFAULT_ITERATIONS,
    },
  });
})();
