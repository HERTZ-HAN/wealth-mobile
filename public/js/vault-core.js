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
  const DEVICE_NAMESPACE = "wm_vault_namespace.v2";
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
  let _diagnostics = emptyDiagnostics();
  let _fetchSequence = 0;
  let _baseRevision = null;
  let _deviceSnapshot = null;
  let _offlineNamespace = null;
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

  function validEnvelope(env) {
    if (!isEnvelopeConfigured(env) || env.kdf !== VAULT_KDF || env.cipher !== VAULT_CIPHER ||
        !Number.isInteger(env.iterations) || env.iterations < 100000 || env.iterations > 2000000 ||
        !Number.isFinite(Date.parse(env.updatedAt))) return false;
    const slots = env.format === VAULT_FORMAT_V2 ? Object.values(env.envelopes) : [env];
    return slots.every(s => s && typeof s.salt === "string" && /^[A-Za-z0-9+/]{22}==$/.test(s.salt) &&
      typeof s.iv === "string" && /^[A-Za-z0-9+/]{16}$/.test(s.iv) &&
      typeof s.ciphertext === "string" && s.ciphertext.length >= 24 && s.ciphertext.length % 4 === 0 &&
      typeof s.updatedAt === "string" && Number.isFinite(Date.parse(s.updatedAt)));
  }

  async function decryptWithKey(envelope, key) {
    const plain = await window.crypto.subtle.decrypt(
      { name: "AES-GCM", iv: base64ToBytes(envelope.iv) }, key, base64ToBytes(envelope.ciphertext)
    );
    const raw = JSON.parse(new TextDecoder().decode(plain));
    // The outer timestamp is public metadata. Trust it only after matching it
    // against the authenticated plaintext, before filling any display defaults.
    if (!["wealth-mobile-vault.v1", "wealth-mobile-vault.v2"].includes(raw?.schema) ||
        !Number.isFinite(Date.parse(raw.updatedAt)) || raw.updatedAt !== envelope.updatedAt ||
        (raw.decisionJournal != null && !Array.isArray(raw.decisionJournal)) ||
        ["qqqmStore", "semiProfile", "financingV32", "creditCushion"].some(field =>
          raw[field] != null && (typeof raw[field] !== "object" || Array.isArray(raw[field])))) {
      throw new Error("密文内容或时间校验未通过");
    }
    return { payload: normalizePayload(raw), key, saltB64: envelope.salt, iterations: envelope.iterations };
  }

  async function decryptEnvelopeWithPassword(envelope, password) {
    if (!validEnvelope(envelope)) throw new Error("保险箱密文格式无效");
    try {
      const key = await deriveAesKey(password, base64ToBytes(envelope.salt), envelope.iterations);
      return await decryptWithKey(envelope, key);
    } catch {
      throw new Error("账号或密码错误，或密文校验未通过");
    }
  }

  async function encryptPayloadWithSessionKey(payloadObj, key, saltB64, iterations) {
    const updatedAt = payloadObj.updatedAt || new Date().toISOString();
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(JSON.stringify(normalizePayload({ ...payloadObj, updatedAt })));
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

  function emptyDiagnostics() {
    return {
      cloudReachable: false, cloudExists: null, cloudUpdatedAt: null, cloudRevision: null,
      staticReachable: false, staticUpdatedAt: null, selectedOrigin: "none", error: null,
    };
  }

  function slotEnvelope(env, slotId) {
    if (!env || !slotId) return env?.format === VAULT_FORMAT ? env : null;
    const slot = env.format === VAULT_FORMAT_V2 && env.envelopes?.[slotId];
    return slot ? { ...slot, format: VAULT_FORMAT, configured: true,
      iterations: env.iterations, kdf: env.kdf, cipher: env.cipher } : null;
  }

  async function offlineNamespace() {
    // Only the public namespace can be reused to locate a local v2 slot.
    // Neither a cached payload nor its timestamp is eligible for remote reset.
    try {
      const ns = localStorage.getItem(DEVICE_NAMESPACE);
      if (ns) return ns;
      const cached = await globalThis.caches?.match(REMOTE_VAULT_URL);
      const bundle = await cached?.json();
      if (bundle?.format === VAULT_FORMAT_V2) return bundle.namespace;
    } catch {
      return null;
    }
    return null;
  }

  async function readRemote(force) {
    if (_remoteLoaded && !force) return { envelope: _remoteEnvelope, ..._diagnostics };
    const seq = ++_fetchSequence;
    const diag = emptyDiagnostics();
    let cloud = null, backup = null;
    await Promise.all([
      (async () => {
        try {
          const blob = await window.wealthCloudSync?.fetchVaultBlob?.();
          if (blob?.ok !== true || typeof blob.exists !== "boolean") {
            diag.error = blob?.error || "云端不可达";
            return;
          }
          diag.cloudReachable = true;
          diag.cloudExists = blob.exists;
          if (!blob.exists) {
            diag.cloudRevision = 0;
            return;
          }
          if (!validEnvelope(blob.envelope) || !Number.isSafeInteger(blob.revision) || blob.revision < 1 ||
              (blob.vaultUpdatedAt != null && blob.vaultUpdatedAt !== blob.envelope.updatedAt)) {
            diag.error = "云端密文或版本信息校验失败";
            return;
          }
          cloud = blob.envelope;
          diag.cloudUpdatedAt = cloud.updatedAt;
          diag.cloudRevision = blob.revision;
        } catch {
          diag.error = "云端不可达";
        }
      })(),
      (async () => {
        try {
          const res = await fetch(`${REMOTE_VAULT_URL}?t=${Date.now()}`, {
            cache: "no-store", credentials: "omit", redirect: "error",
            signal: globalThis.AbortSignal?.timeout?.(6000),
          });
          if (!res.ok) return;
          const env = await res.json();
          diag.staticReachable = true;
          if (!validEnvelope(env)) return;
          backup = env;
          diag.staticUpdatedAt = env.updatedAt;
        } catch {
          // A static failure must not invalidate a verified live cloud response.
        }
      })(),
    ]);
    const envelope = cloud || (diag.cloudExists === true ? null : backup);
    diag.selectedOrigin = cloud ? "cloud" : envelope ? "static" : "none";
    if (!envelope && !diag.error) diag.error = "没有可用的远端密文";
    const namespace = !envelope ? await offlineNamespace() : null;
    if (seq === _fetchSequence) {
      _offlineNamespace = namespace;
      _remoteEnvelope = envelope;
      _remoteOrigin = diag.selectedOrigin;
      _remoteRevision = diag.cloudRevision;
      _diagnostics = diag;
      _remoteLoaded = true;
    }
    return { envelope, ...diag, seq, namespace };
  }

  async function fetchRemoteEnvelope(force = false) {
    const { envelope, seq, namespace, ...metadata } = await readRemote(force);
    const slot = slotEnvelope(envelope, _sessionSlotId);
    return { ...metadata, remoteUpdatedAt: slot?.updatedAt || envelope?.updatedAt || null,
      needsPassword: Boolean(_unlocked && slot &&
        (slot.salt !== _sessionSaltB64 || slot.iterations !== _sessionIterations)) };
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
    _dirtyDeviceSync = true;
    _source = "device";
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
      _deviceSnapshot = JSON.stringify(env);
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
    _deviceSnapshot = null;
    _baseRevision = null;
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
    const remote = await readRemote(true);
    const remoteEnv = remote.envelope;
    const hasRemote = isEnvelopeConfigured(remoteEnv);
    const isRemoteV2 = hasRemote ? remoteEnv.format === VAULT_FORMAT_V2 :
      Boolean(remote.namespace && (accountId || !readDeviceEnvelope()));

    let remoteCandidate = null;
    let slotId = null;

    if (isRemoteV2) {
      const normAcct = normalizeAccountId(accountId);
      if (!normAcct) {
        throw new Error("请输入你的专属账号和密码");
      }
      slotId = await computeSlotId(remoteEnv?.namespace || remote.namespace, normAcct);
      remoteCandidate = slotEnvelope(remoteEnv, slotId);
    } else if (hasRemote) {
      remoteCandidate = remoteEnv;
    }

    const deviceKey = getDeviceKeyForSlot(slotId);
    const snapshot = localStorage.getItem(deviceKey);
    const activeDeviceEnv = readDeviceEnvelope(slotId);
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

    if (attempt !== _unlockEpoch) throw new Error("解锁已取消");
    if (activeDeviceEnv && !deviceRes) {
      throw new Error("本机有未解密的加密副本，请先用本机密码解锁，再拉取主机版");
    }
    const hasConflict = Boolean(deviceRes && remoteRes &&
      payloadContentDigest(deviceRes.payload) !== payloadContentDigest(remoteRes.payload));
    // Time alone cannot establish that a local edit was included in a new package.
    const useDevice = deviceRes && (!remoteRes || hasConflict || deviceRes.saltB64 !== remoteRes.saltB64);
    const chosen = useDevice ? deviceRes : remoteRes;
    const chosenSource = useDevice ? "device" : remote.selectedOrigin === "cloud" ? "cloud" : "remote";
    if (localStorage.getItem(deviceKey) !== snapshot || (snapshot !== null && !activeDeviceEnv)) {
      throw new Error("本机副本已变化或损坏，未执行覆盖");
    }
    _failedAttempts = 0;
    _lockoutUntil = 0;
    _unlocked = true;
    _sessionKey = chosen.key;
    _sessionSaltB64 = chosen.saltB64;
    _sessionIterations = chosen.iterations;
    _sessionSlotId = slotId;
    if (slotId && remoteEnv?.namespace) {
      try { localStorage.setItem(DEVICE_NAMESPACE, remoteEnv.namespace); } catch { /* Offline hint only. */ }
    }
    _sessionFormat = isRemoteV2 ? VAULT_FORMAT_V2 : VAULT_FORMAT;
    _payload = chosen.payload;
    _source = chosenSource;
    _dirtyDeviceSync = chosenSource === "device";
    _hasConflict = hasConflict;
    _deviceSnapshot = snapshot;
    // A divergent device draft was never based on the revision just downloaded.
    _baseRevision = useDevice && (!remoteRes || hasConflict) ? null : remote.cloudRevision;
    _lastActivityAt = Date.now();
    _hiddenAt = 0;

    emitVaultChanged("unlock");
    return getStatus();
  }

  const failure = (code, error) => ({ ok: false, code, error });
  const dataChanged = () => failure("CHANGED", "账户或数据已变化，已保留本机副本，请重新核对");

  function captureSession() {
    const key = _sessionKey, epoch = _unlockEpoch, pending = _persistQueue;
    const slotId = _sessionSlotId, payload = _payload;
    return {
      pending,
      current: () => _unlocked && epoch === _unlockEpoch && key === _sessionKey &&
        slotId === _sessionSlotId && pending === _persistQueue && payload === _payload,
    };
  }

  // No await between the last comparison, removal and the in-memory commit.
  function clearVerifiedDevice() {
    try {
      const key = getDeviceKeyForSlot(_sessionSlotId);
      if (localStorage.getItem(key) !== _deviceSnapshot) return false;
      if (_deviceSnapshot !== null) localStorage.removeItem(key);
      _deviceSnapshot = null;
      _saveEpoch++;
      return true;
    } catch {
      return false;
    }
  }

  async function resetToRemote({ allowStaticFallback = false, password = null, signal,
    expectedRevision, expectedUpdatedAt, expectedLocalUpdatedAt } = {}) {
    if (!_unlocked) return failure("LOCKED", "请先解锁本机保险箱");
    const session = captureSession();
    await session.pending;
    if (!session.current() || signal?.aborted) return dataChanged();
    const remote = await readRemote(true);
    if (!session.current() || signal?.aborted || remote.seq !== _fetchSequence) return dataChanged();
    const localTime = _payload.updatedAt;
    if (!remote.cloudReachable && !remote.staticReachable) {
      return failure("OFFLINE", "网络不可达，已保留手机本机数据，未执行覆盖");
    }
    if (!remote.cloudReachable) {
      return failure("CLOUD_UNREACHABLE", "云端不可达，无法核实主机版本，已保留本机数据");
    }
    const slot = slotEnvelope(remote.envelope, _sessionSlotId);
    const stamp = slot?.updatedAt || remote.staticUpdatedAt;
    if (remote.cloudExists === false && (!allowStaticFallback || !slot)) {
      const older = Date.parse(stamp) < Date.parse(localTime);
      return failure(older ? "CLOUD_EMPTY_STATIC_OLDER" : "CLOUD_EMPTY",
        `主机尚未推送云端盲密文。本机 ${localTime}，静态备份 ${stamp || "不可用"}。已保留本机数据，请先在 Mac 推送${slot ? "，或单独确认回退至该静态备份" : ""}。`);
    }
    const approvedOrigin = remote.selectedOrigin === "cloud" ||
      (remote.selectedOrigin === "static" && remote.cloudExists === false && allowStaticFallback === true);
    if (!approvedOrigin || !slot || !validEnvelope(slot)) {
      return failure("INVALID_REMOTE", "远端密文无效或与当前账号不匹配，已保留本机数据");
    }
    if ((expectedRevision !== undefined && expectedRevision !== remote.cloudRevision) ||
        (expectedUpdatedAt !== undefined && expectedUpdatedAt !== slot.updatedAt) ||
        (expectedLocalUpdatedAt !== undefined && expectedLocalUpdatedAt !== localTime)) return dataChanged();
    if (remote.selectedOrigin === "cloud" && Date.parse(slot.updatedAt) < Date.parse(localTime)) {
      return failure("REMOTE_OLDER", `云端 ${slot.updatedAt} 早于本机 ${localTime}，已保留本机数据，请先在 Mac 推送。`);
    }
    let verified;
    try {
      if (password) {
        verified = await decryptEnvelopeWithPassword(slot, password);
      } else if (slot.salt === _sessionSaltB64 && slot.iterations === _sessionIterations) {
        verified = await decryptWithKey(slot, _sessionKey);
      } else {
        return failure("PASSWORD_REQUIRED", "主机已重新加密，请输入主密码在本机验证。取消将保留本机副本。");
      }
    } catch {
      return failure(password ? "DECRYPT_FAILED" : "PASSWORD_REQUIRED",
        "主密码或密文校验未通过，已保留本机数据，请重新输入主密码");
    }
    if (!session.current() || signal?.aborted || remote.seq !== _fetchSequence) return dataChanged();
    if (verified.payload.schema !== _payload.schema || verified.payload.accountId !== _payload.accountId) {
      return failure("ACCOUNT_MISMATCH", "远端账户不匹配，已保留本机数据");
    }
    if (!clearVerifiedDevice()) return dataChanged();
    _sessionKey = verified.key;
    _sessionSaltB64 = verified.saltB64;
    _sessionIterations = verified.iterations;
    _payload = verified.payload;
    _source = remote.selectedOrigin === "cloud" ? "cloud" : "remote";
    _baseRevision = remote.cloudRevision;
    _dirtyDeviceSync = false;
    _hasConflict = false;
    _lastActivityAt = Date.now();
    emitVaultChanged("reset-remote");
    return { ok: true, reloginRequired: false, origin: remote.selectedOrigin, updatedAt: _payload.updatedAt };
  }

  async function pushToCloud({ force = false } = {}) {
    if (!_unlocked || !_sessionKey || _payload?.role !== "admin") {
      return failure("LOCKED", "请先解锁管理员保险箱");
    }
    if (_sessionFormat !== VAULT_FORMAT) return failure("MULTI", "多账号密文请在 Mac 统一推送");
    if (!window.wealthCloudSync?.pushVaultBlob) return failure("UNAVAILABLE", "云同步服务不可用");
    const session = captureSession();
    await session.pending;
    if (!session.current()) return dataChanged();
    const env = await encryptPayloadWithSessionKey(_payload, _sessionKey, _sessionSaltB64, _sessionIterations);
    if (!session.current()) return dataChanged();
    const res = await window.wealthCloudSync.pushVaultBlob(env, {
      expectedRevision: force ? null : (_baseRevision ?? 0), force,
    });
    if (!res.ok) return res;
    const readback = await readRemote(true);
    if (readback.selectedOrigin !== "cloud" || readback.cloudRevision !== res.revision ||
        res.vaultUpdatedAt !== env.updatedAt || Object.keys(env).some(k => readback.envelope[k] !== env[k])) {
      return failure("VERIFY_FAILED", "云端回查不一致，已保留本机副本，请重新核对");
    }
    if (!session.current() || readback.seq !== _fetchSequence || !clearVerifiedDevice()) return dataChanged();
    _baseRevision = res.revision;
    _source = "cloud";
    _dirtyDeviceSync = false;
    _hasConflict = false;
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
    if (!writeDeviceEnvelope(envelope)) throw new Error("本机存储不可用");
    _deviceSnapshot = JSON.stringify(envelope);
    _baseRevision = null;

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
    if (!writeDeviceEnvelope(envelopeObj)) throw new Error("本机存储不可用");
    _deviceSnapshot = JSON.stringify(envelopeObj);
    _baseRevision = null;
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
    _deviceSnapshot = JSON.stringify(envelope);
    _source = "device";
    _payload.updatedAt = updatedAt;
    _sessionKey = key;
    _sessionSaltB64 = saltB64;
    _sessionIterations = iterations;
    _dirtyDeviceSync = true;
    emitVaultChanged("rekey");
    return envelope;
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

  function getSummary() {
    if (!_unlocked) return {};
    const store = _payload.qqqmStore;
    const books = store?.books || {};
    const main = books.b_main || books.b_usd_main || books[store?.bookOrder?.[0]] ||
      books[store?.activeBookId] || Object.values(books)[0];
    const fills = Array.isArray(main?.fills) ? main.fills : [];
    const latest = fills.reduce((last, f) =>
      typeof f?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(f.date) && f.date > last ? f.date : last, "");
    const v32HeldSymbols = Object.entries(_payload.financingV32?.positions || {})
      .filter(([s, p]) => /^[A-Z0-9.]{1,12}$/.test(s) && p?.status === "held").map(([s]) => s);
    return {
      qqqmMainFillCount: fills.length, qqqmLatestFillDate: latest || null,
      v32HeldSymbols, updatedAt: _payload.updatedAt, remoteOrigin: _remoteOrigin,
      remoteUpdatedAt: slotEnvelope(_remoteEnvelope, _sessionSlotId)?.updatedAt || _remoteEnvelope?.updatedAt || null,
      cloudExists: _diagnostics.cloudExists,
    };
  }

  function getStatus() {
    const deviceEnv = readDeviceEnvelope(_sessionSlotId);
    const isRemoteV2 = _unlocked ? _sessionFormat === VAULT_FORMAT_V2 :
      _remoteEnvelope?.format === VAULT_FORMAT_V2 || Boolean(_offlineNamespace && !deviceEnv);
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
      ..._diagnostics,
      ...getSummary(),
      sourceRevision: _unlocked ? _baseRevision : null,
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
    getSummary,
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
