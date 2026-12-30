/**
 * 财富研究手机版 · 零门槛轻云端建仓账本同步服务（Cloudflare Workers + D1）
 *
 * 安全设计：
 * 1. 亲友免注册打开即用：前端自动生成随机 deviceId + deviceSecret，服务端仅存 SHA-256(deviceSecret)；
 *    每人只能凭自己的 deviceSecret 读写自己那一条记录，绝不可枚举或越权读取他人；
 * 2. 可选「换机找回」：亲友可自设 syncCode（找回名）+ 口令，服务端随机 16B 盐 + PBKDF2-SHA256 哈希存储；
 * 3. 管理员全景视图：仅持有 Worker Secret `ADMIN_PASSWORD` 验证通过后下发的短期 HMAC-SHA256 Token
 *    可列出全员建仓进展、修改备注昵称、代更新或清理无效记录；
 * 4. The private vault stays encrypted on the client.
 */

import { liveQuotes } from "./live-quotes.js";

const DOMAIN = "otterwealth.win";
const PAGES_BASE = "https://hertz-han.github.io/wealth-mobile";
const MAX_STORE_BYTES = 262_144; // 单设备账本 JSON 上限 256KB
const MAX_VAULT_BYTES = 512 * 1024; // Allow base64 expansion of the 256 KiB desktop state.
const VAULT_SLOT_DEFAULT = "primary";
const ADMIN_TOKEN_TTL_MS = 24 * 3600_000;
const PBKDF2_ITERS = 100_000;
const FORBIDDEN_VAULT_PLAIN_KEYS = [
  "financingV32", "semiProfile", "qqqmStore", "decisionJournal", "creditCushion",
  "smhAvgCost", "familyTotalWealth", "managedAccounts", "accountId",
  "displayName", "permissions", "password", "admin", "member",
];

const enc = new TextEncoder();

function bytesToHex(bytes) {
  return Array.from(new Uint8Array(bytes)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function bytesToB64(bytes) {
  let bin = "";
  const u8 = new Uint8Array(bytes);
  for (let i = 0; i < u8.length; i += 1) bin += String.fromCharCode(u8[i]);
  return btoa(bin);
}

function b64ToBytes(b64) {
  const bin = atob(String(b64 || ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", enc.encode(String(text || "")));
  return bytesToHex(buf);
}

async function pbkdf2Hex(password, saltBytes, iterations = PBKDF2_ITERS) {
  const key = await crypto.subtle.importKey("raw", enc.encode(String(password || "")), { name: "PBKDF2" }, false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: saltBytes, iterations, hash: "SHA-256" }, key, 256);
  return bytesToHex(bits);
}

function safeEqual(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  if (sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i += 1) diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  return diff === 0;
}

async function signAdminToken(secret) {
  const exp = Date.now() + ADMIN_TOKEN_TTL_MS;
  const payload = bytesToB64(enc.encode(JSON.stringify({ r: "admin", exp })));
  const key = await crypto.subtle.importKey("raw", enc.encode(`wm-admin-hmac:${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = bytesToB64(await crypto.subtle.sign("HMAC", key, enc.encode(payload)));
  return { token: `${payload}.${sig}`, expiresAt: new Date(exp).toISOString() };
}

async function verifyAdminToken(authHeader, secret) {
  if (!secret || !authHeader || !authHeader.startsWith("Bearer ")) return false;
  const raw = authHeader.slice(7).trim();
  const dot = raw.indexOf(".");
  if (dot <= 0) return false;
  const payload = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const key = await crypto.subtle.importKey("raw", enc.encode(`wm-admin-hmac:${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expect = bytesToB64(await crypto.subtle.sign("HMAC", key, enc.encode(payload)));
  if (!safeEqual(sig, expect)) return false;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(b64ToBytes(payload)));
    return parsed?.r === "admin" && Number(parsed.exp) > Date.now();
  } catch {
    return false;
  }
}

function resolveCorsOrigin(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowList = String(env.ALLOWED_ORIGINS || `https://${DOMAIN},https://www.${DOMAIN},https://hertz-han.github.io`)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (allowList.includes(origin)) return origin;
  if (/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) return origin;
  return origin ? null : allowList[0];
}

function corsHeaders(origin) {
  return {
    ...(origin ? { "Access-Control-Allow-Origin": origin } : {}),
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Device-Id, X-Device-Secret",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function jsonResp(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...corsHeaders(origin),
    },
  });
}

function cleanNickname(raw, fallbackId) {
  const s = String(raw || "").trim().replace(/[\r\n\t<>]/g, "").slice(0, 20);
  return s || `访客-${String(fallbackId || "0000").slice(-4)}`;
}

function cleanDeviceId(raw) {
  const s = String(raw || "").trim();
  return /^[a-zA-Z0-9_-]{8,64}$/.test(s) ? s : "";
}

function cleanSyncCode(raw) {
  const s = String(raw || "").trim().toLowerCase();
  return /^[\u4e00-\u9fa5a-z0-9_-]{2,24}$/.test(s) ? s : "";
}

function summarizeStore(store) {
  const books = store && typeof store.books === "object" ? Object.values(store.books) : [];
  let fillCount = 0;
  for (const b of books) {
    if (b && Array.isArray(b.fills)) fillCount += b.fills.length;
  }
  return { bookCount: books.length, fillCount };
}

function hasOnlyFields(obj, allowed) {
  return obj && typeof obj === "object" && !Array.isArray(obj) &&
    Object.keys(obj).every(key => allowed.includes(key));
}

function vaultDate(value) {
  return typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(value)
    && Number.isFinite(Date.parse(value));
}

function validEncryptedSlot(slot) {
  if (!vaultDate(slot?.updatedAt)) return false;
  try {
    for (const key of ["salt", "iv", "ciphertext"]) {
      const s = slot[key];
      if (typeof s !== "string" || s.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(s)) return false;
    }
    return atob(slot.salt).length === 16 && atob(slot.iv).length === 12 && atob(slot.ciphertext).length > 16;
  } catch {
    return false;
  }
}

export function validateEncryptedVaultEnvelope(envObj) {
  if (envObj?.configured !== true || envObj.kdf !== "PBKDF2-SHA256" || envObj.cipher !== "AES-256-GCM") return null;
  if (!Number.isInteger(envObj.iterations) || envObj.iterations < 100_000 || envObj.iterations > 2_000_000) return null;
  const serialized = JSON.stringify(envObj);
  if (enc.encode(serialized).length > MAX_VAULT_BYTES || !vaultDate(envObj.updatedAt)) return null;
  for (const key of FORBIDDEN_VAULT_PLAIN_KEYS) {
    if (serialized.includes(`"${key}"`)) return null;
  }
  const common = ["configured", "format", "kdf", "iterations", "cipher", "updatedAt"];
  const slotKeys = ["salt", "iv", "ciphertext", "updatedAt"];
  if (envObj.format === "wealth-vault-enc-v1") {
    if (!hasOnlyFields(envObj, [...common, ...slotKeys]) || !validEncryptedSlot(envObj)) return null;
  } else if (envObj.format === "wealth-vault-enc-v2") {
    if (!hasOnlyFields(envObj, [...common, "namespace", "envelopes"]) ||
        typeof envObj.namespace !== "string" || !/^[a-zA-Z0-9_.:-]{16,128}$/.test(envObj.namespace)) return null;
    const entries = Object.entries(envObj.envelopes || {});
    if (!entries.length || entries.length > 50) return null;
    for (const [slotId, slot] of entries) {
      if (!/^[a-f0-9]{64}$/.test(slotId) || !hasOnlyFields(slot, slotKeys) || !validEncryptedSlot(slot)) return null;
    }
  } else return null;
  return { serialized, updatedAt: envObj.updatedAt };
}

function safePath(rawUrl) {
  // Check the raw path before URL parsing can collapse dot segments.
  let path = rawUrl.split(/[?#]/, 1)[0].replace(/^https?:\/\/[^/\\]+/i, "");
  for (let i = 0; i < 4; i++) {
    if (path.startsWith("//") || /[\\\x00-\x1f\x7f]/.test(path) || path.split("/").includes("..")) return false;
    if (!path.includes("%")) return true;
    try {
      path = decodeURIComponent(path);
    } catch {
      return false;
    }
  }
  return false;
}

function cachePolicy(url) {
  const path = url.pathname;
  const versioned = Boolean(url.searchParams.get("v"));
  if (path === "/data/vault.enc.json") return [0, "no-store"];
  if (path === "/data/manifest.json") return [15, "no-store"];
  if (path.startsWith("/data/")) return versioned ? [3600, "public, max-age=300"] : [30, "no-cache"];
  if (path !== "/sw.js" && versioned && /\.(?:js|css|png|svg|ico)$/i.test(path)) return [86400, "public, max-age=86400"];
  return [30, "no-cache"];
}

async function proxyPages(request, url, env) {
  const { pathname, search } = url;
  if (!["GET", "HEAD"].includes(request.method)) return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  if (url.hostname === "www." + DOMAIN) return Response.redirect(`https://${DOMAIN}${pathname}${search}`, 301);
  const base = (env.UPSTREAM_PAGES_BASE || PAGES_BASE).replace(/\/+$/, "");
  const upstream = base + pathname + search;
  const [cacheTtl, policy] = cachePolicy(url);
  const isData = pathname.startsWith("/data/");
  try {
    // Never forward credentials, cookies or admin headers to GitHub Pages.
    const response = await fetch(upstream, {
      method: request.method, redirect: "manual",
      cf: { cacheEverything: true, cacheTtl, cacheTtlByStatus: { "400-599": -1 } },
    });
    const headers = new Headers(response.headers);
    headers.delete("Set-Cookie");
    headers.delete("Access-Control-Allow-Credentials");
    headers.delete("Access-Control-Allow-Origin");
    if (isData) headers.set("Access-Control-Allow-Origin", "*");
    headers.set("Cache-Control", response.status >= 400 ? "no-store" : policy);
    if ([301, 302, 307, 308].includes(response.status) && headers.has("Location")) {
      const next = new URL(headers.get("Location"), upstream);
      const root = new URL(base);
      if (next.origin === root.origin && (next.pathname === root.pathname || next.pathname.startsWith(root.pathname + "/"))) {
        const path = next.pathname.slice(root.pathname.length) || "/";
        headers.set("Location", url.origin + path + next.search + next.hash);
      }
    }
    return new Response(request.method === "HEAD" ? null : response.body, { status: response.status, headers });
  } catch {
    const headers = new Headers({ "Cache-Control": "no-store" });
    if (isData) headers.set("Access-Control-Allow-Origin", "*");
    return new Response(null, { status: 502, headers });
  }
}

export default {
  async fetch(request, env = {}) {
    if (!safePath(request.url)) return new Response(null, { status: 400 });
    const url = new URL(request.url);
    const p = url.pathname;
    if (p === "/api/live-quotes") return liveQuotes(request, url);
    if (p !== "/api" && !p.startsWith("/api/")) return proxyPages(request, url, env);

    const origin = resolveCorsOrigin(request, env);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: { ...corsHeaders(origin), "Cache-Control": "no-store" } });
    }

    try {
      if (p === "/api/health" && request.method === "GET") {
        return jsonResp({
          ok: true, service: "wealth-mobile-sync", hasDb: Boolean(env.DB),
          domain: DOMAIN, features: ["sync", "proxy", "live-quotes"],
        }, 200, origin);
      }

      if (!env.DB) {
        return jsonResp({ error: "D1 database binding missing" }, 500, origin);
      }

      // 1. 亲友免密自动同步上报（首次自动创建设备行，后续必须校验 secret_hash）
      if (p === "/api/ledger/sync" && request.method === "POST") {
        const body = await request.json();
        const deviceId = cleanDeviceId(body?.deviceId);
        const deviceSecret = String(body?.deviceSecret || "");
        if (!deviceId || deviceSecret.length < 16 || deviceSecret.length > 128) {
          return jsonResp({ error: "无效的设备标识" }, 400, origin);
        }
        const store = body?.store;
        if (!store || typeof store !== "object" || typeof store.books !== "object") {
          return jsonResp({ error: "无效的账本数据" }, 400, origin);
        }
        const storeJson = JSON.stringify(store);
        if (enc.encode(storeJson).length > MAX_STORE_BYTES) {
          return jsonResp({ error: "账本数据超出大小上限" }, 413, origin);
        }
        const secretHash = await sha256Hex(deviceSecret);
        const { bookCount, fillCount } = summarizeStore(store);
        const nowIso = new Date().toISOString();

        const existing = await env.DB.prepare("SELECT secret_hash, nickname FROM user_ledgers WHERE device_id = ?")
          .bind(deviceId)
          .first();

        if (!existing) {
          const nickname = cleanNickname(body?.nickname, deviceId);
          await env.DB.prepare(
            `INSERT INTO user_ledgers (device_id, secret_hash, nickname, store_json, book_count, fill_count, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(deviceId, secretHash, nickname, storeJson, bookCount, fillCount, nowIso, nowIso).run();
          return jsonResp({ ok: true, created: true, nickname, updatedAt: nowIso }, 200, origin);
        }

        if (!safeEqual(existing.secret_hash, secretHash)) {
          return jsonResp({ error: "设备密钥不匹配" }, 403, origin);
        }

        const nextNick = body?.nickname !== undefined && String(body.nickname).trim()
          ? cleanNickname(body.nickname, deviceId)
          : existing.nickname;

        await env.DB.prepare(
          `UPDATE user_ledgers SET nickname = ?, store_json = ?, book_count = ?, fill_count = ?, updated_at = ? WHERE device_id = ?`
        ).bind(nextNick, storeJson, bookCount, fillCount, nowIso, deviceId).run();
        return jsonResp({ ok: true, created: false, nickname: nextNick, updatedAt: nowIso }, 200, origin);
      }

      // 2. 亲友读取自己设备云端最新记录
      if (p === "/api/ledger/me" && request.method === "GET") {
        const deviceId = cleanDeviceId(request.headers.get("X-Device-Id"));
        const deviceSecret = String(request.headers.get("X-Device-Secret") || "");
        if (!deviceId || deviceSecret.length < 16) {
          return jsonResp({ error: "缺少设备凭据" }, 400, origin);
        }
        const row = await env.DB.prepare(
          "SELECT device_id, secret_hash, nickname, sync_code, store_json, updated_at FROM user_ledgers WHERE device_id = ?"
        ).bind(deviceId).first();
        if (!row) return jsonResp({ exists: false }, 200, origin);
        const secretHash = await sha256Hex(deviceSecret);
        if (!safeEqual(row.secret_hash, secretHash)) {
          return jsonResp({ error: "设备密钥不匹配" }, 403, origin);
        }
        return jsonResp({
          exists: true,
          deviceId: row.device_id,
          nickname: row.nickname,
          syncCode: row.sync_code || "",
          updatedAt: row.updated_at,
          store: JSON.parse(row.store_json),
        }, 200, origin);
      }

      // 3. 亲友可选绑定「找回名 + 密码」（方便换手机找回）
      if (p === "/api/ledger/bind-login" && request.method === "POST") {
        const body = await request.json();
        const deviceId = cleanDeviceId(body?.deviceId);
        const deviceSecret = String(body?.deviceSecret || "");
        const syncCode = cleanSyncCode(body?.syncCode);
        const password = String(body?.password || "");
        if (!deviceId || deviceSecret.length < 16) return jsonResp({ error: "缺少设备凭据" }, 400, origin);
        if (!syncCode) return jsonResp({ error: "找回名需为 2~24 位中英文或数字" }, 400, origin);
        if (password.length < 4 || password.length > 64) return jsonResp({ error: "口令长度需为 4~64 位" }, 400, origin);

        const row = await env.DB.prepare("SELECT secret_hash, nickname FROM user_ledgers WHERE device_id = ?").bind(deviceId).first();
        if (!row) return jsonResp({ error: "请先保存至少一次账本再绑定" }, 404, origin);
        if (!safeEqual(row.secret_hash, await sha256Hex(deviceSecret))) return jsonResp({ error: "设备密钥不匹配" }, 403, origin);

        const taken = await env.DB.prepare("SELECT device_id FROM user_ledgers WHERE sync_code = ?").bind(syncCode).first();
        if (taken && taken.device_id !== deviceId) {
          return jsonResp({ error: "该找回名已被使用，请换一个" }, 409, origin);
        }
        const saltBytes = crypto.getRandomValues(new Uint8Array(16));
        const passHash = await pbkdf2Hex(password, saltBytes);
        const nickname = body?.nickname ? cleanNickname(body.nickname, deviceId) : row.nickname;
        await env.DB.prepare(
          "UPDATE user_ledgers SET sync_code = ?, pass_salt = ?, pass_hash = ?, nickname = ?, updated_at = ? WHERE device_id = ?"
        ).bind(syncCode, bytesToB64(saltBytes), passHash, nickname, new Date().toISOString(), deviceId).run();
        return jsonResp({ ok: true, syncCode, nickname }, 200, origin);
      }

      // 4. 亲友换手机凭「找回名 + 密码」恢复自己的账本并签发新设备密钥
      if (p === "/api/ledger/recover" && request.method === "POST") {
        const body = await request.json();
        const syncCode = cleanSyncCode(body?.syncCode);
        const password = String(body?.password || "");
        if (!syncCode || password.length < 4) return jsonResp({ error: "请输入正确的找回名和口令" }, 400, origin);

        const row = await env.DB.prepare(
          "SELECT device_id, nickname, sync_code, pass_salt, pass_hash, store_json, updated_at FROM user_ledgers WHERE sync_code = ?"
        ).bind(syncCode).first();
        if (!row || !row.pass_salt || !row.pass_hash) return jsonResp({ error: "找回名或口令错误" }, 401, origin);
        const calcHash = await pbkdf2Hex(password, b64ToBytes(row.pass_salt));
        if (!safeEqual(calcHash, row.pass_hash)) return jsonResp({ error: "找回名或口令错误" }, 401, origin);

        const newSecret = bytesToHex(crypto.getRandomValues(new Uint8Array(24)));
        await env.DB.prepare("UPDATE user_ledgers SET secret_hash = ? WHERE device_id = ?")
          .bind(await sha256Hex(newSecret), row.device_id).run();
        return jsonResp({
          ok: true,
          deviceId: row.device_id,
          deviceSecret: newSecret,
          nickname: row.nickname,
          syncCode: row.sync_code,
          updatedAt: row.updated_at,
          store: JSON.parse(row.store_json),
        }, 200, origin);
      }

      // 5. 个人端到端加密保险箱盲密文槽位（仅存客户端 AES-256-GCM 乱码密文，零明文）
      // GET 返回当前最新密文包（与静态 vault.enc.json 同安全等级，无主密码不可解）；
      // POST 强制要求管理员 Bearer Token，支持 expectedRevision 乐观锁防并发覆写。
      if (p === "/api/vault/blob" && request.method === "GET") {
        const row = await env.DB.prepare(
          "SELECT envelope_json, revision, vault_updated_at, updated_at FROM private_vaults WHERE slot_key = ?"
        ).bind(VAULT_SLOT_DEFAULT).first();
        if (!row) return jsonResp({ ok: true, exists: false, revision: 0, vaultUpdatedAt: null }, 200, origin);
        return jsonResp({
          ok: true,
          exists: true,
          revision: Number(row.revision),
          vaultUpdatedAt: row.vault_updated_at,
          updatedAt: row.updated_at,
          envelope: JSON.parse(row.envelope_json),
        }, 200, origin);
      }

      if (p === "/api/vault/blob" && request.method === "POST") {
        const ok = await verifyAdminToken(request.headers.get("Authorization"), String(env.ADMIN_PASSWORD || ""));
        if (!ok) return jsonResp({ error: "管理员会话已失效或未授权" }, 401, origin);
        const body = await request.json().catch(() => null);
        if (!hasOnlyFields(body, ["envelope", "expectedRevision", "force"]) ||
            (body.force !== undefined && typeof body.force !== "boolean") ||
            (body.expectedRevision != null && (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0))) {
          return jsonResp({ error: "密文请求字段无效" }, 400, origin);
        }
        const checked = validateEncryptedVaultEnvelope(body.envelope);
        if (!checked) {
          return jsonResp({ error: "密文格式无效或包含禁止的明文字段" }, 400, origin);
        }
        const nowIso = new Date().toISOString();
        // Compare and increment in a single statement, including first insert races.
        const expected = body.expectedRevision ?? 0;
        const saved = await env.DB.prepare(
          "INSERT INTO private_vaults (slot_key, envelope_json, revision, vault_updated_at, updated_at) " +
          "SELECT ?1, ?2, 1, ?3, ?4 WHERE ?5 = 0 OR ?6 OR EXISTS (SELECT 1 FROM private_vaults WHERE slot_key = ?1) " +
          "ON CONFLICT(slot_key) DO UPDATE SET envelope_json = excluded.envelope_json, " +
          "revision = private_vaults.revision + 1, vault_updated_at = excluded.vault_updated_at, " +
          "updated_at = excluded.updated_at WHERE ?6 OR private_vaults.revision = ?5 RETURNING revision"
        ).bind(VAULT_SLOT_DEFAULT, checked.serialized, checked.updatedAt, nowIso, expected, body.force === true ? 1 : 0).first();
        if (!saved) {
          const current = await env.DB.prepare(
            "SELECT revision, vault_updated_at FROM private_vaults WHERE slot_key = ?"
          ).bind(VAULT_SLOT_DEFAULT).first();
          return jsonResp({ error: "云端已有更新版本，请先同步核对后再推送", conflict: true,
            revision: current?.revision ?? 0, vaultUpdatedAt: current?.vault_updated_at ?? null }, 409, origin);
        }
        return jsonResp({ ok: true, revision: saved.revision, vaultUpdatedAt: checked.updatedAt, updatedAt: nowIso }, 200, origin);
      }

      // 6. 管理员密码兑换 24h 签名会话 Token（不存储密码于前端）
      if (p === "/api/admin/auth" && request.method === "POST") {
        const adminPwd = String(env.ADMIN_PASSWORD || "");
        if (!adminPwd) return jsonResp({ error: "ADMIN_PASSWORD secret not configured" }, 500, origin);
        const body = await request.json();
        if (!safeEqual(String(body?.password || ""), adminPwd)) {
          return jsonResp({ error: "管理员密码错误" }, 401, origin);
        }
        const issued = await signAdminToken(adminPwd);
        return jsonResp({ ok: true, ...issued }, 200, origin);
      }

      // 以下接口均需严格校验管理员 Token
      if (p.startsWith("/api/admin/")) {
        const ok = await verifyAdminToken(request.headers.get("Authorization"), String(env.ADMIN_PASSWORD || ""));
        if (!ok) return jsonResp({ error: "管理员会话已失效或未授权" }, 401, origin);

        if (p === "/api/admin/ledgers" && request.method === "GET") {
          const res = await env.DB.prepare(
            "SELECT device_id, nickname, sync_code, store_json, book_count, fill_count, created_at, updated_at FROM user_ledgers ORDER BY updated_at DESC LIMIT 200"
          ).all();
          const items = (res.results || []).map((row) => ({
            deviceId: row.device_id,
            nickname: row.nickname,
            syncCode: row.sync_code || "",
            bookCount: row.book_count,
            fillCount: row.fill_count,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
            store: JSON.parse(row.store_json),
          }));
          return jsonResp({ ok: true, items, total: items.length }, 200, origin);
        }

        if (p === "/api/admin/ledger/update" && request.method === "POST") {
          const body = await request.json();
          const deviceId = cleanDeviceId(body?.deviceId);
          if (!deviceId) return jsonResp({ error: "无效的设备标识" }, 400, origin);
          const row = await env.DB.prepare("SELECT nickname, store_json FROM user_ledgers WHERE device_id = ?").bind(deviceId).first();
          if (!row) return jsonResp({ error: "未找到该成员记录" }, 404, origin);

          const nextNick = body?.nickname !== undefined ? cleanNickname(body.nickname, deviceId) : row.nickname;
          const nextStore = body?.store && typeof body.store === "object" ? body.store : JSON.parse(row.store_json);
          const storeJson = JSON.stringify(nextStore);
          if (enc.encode(storeJson).length > MAX_STORE_BYTES) return jsonResp({ error: "账本超出大小上限" }, 413, origin);
          const { bookCount, fillCount } = summarizeStore(nextStore);
          const nowIso = new Date().toISOString();
          await env.DB.prepare(
            "UPDATE user_ledgers SET nickname = ?, store_json = ?, book_count = ?, fill_count = ?, updated_at = ? WHERE device_id = ?"
          ).bind(nextNick, storeJson, bookCount, fillCount, nowIso, deviceId).run();
          return jsonResp({ ok: true, deviceId, nickname: nextNick, updatedAt: nowIso }, 200, origin);
        }

        const delMatch = p.match(/^\/api\/admin\/ledger\/([a-zA-Z0-9_-]{8,64})$/);
        if (delMatch && request.method === "DELETE") {
          await env.DB.prepare("DELETE FROM user_ledgers WHERE device_id = ?").bind(delMatch[1]).run();
          return jsonResp({ ok: true, deleted: delMatch[1] }, 200, origin);
        }
      }

      return jsonResp({ error: "Not found" }, 404, origin);
    } catch (err) {
      return jsonResp({ error: String(err?.message || "Internal error").slice(0, 120) }, 500, origin);
    }
  },
};
