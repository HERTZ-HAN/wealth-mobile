-- 财富研究手机版 · 免注册轻云端账本同步表（Cloudflare D1 / SQLite）
-- 每个亲友免注册自动持有一个随机 device_id + device_secret，仅可读写自己那一条；
-- 仅管理员（通过 Worker Secret ADMIN_PASSWORD 验证签名 Token）可列出/备注/清理全员记录。

CREATE TABLE IF NOT EXISTS user_ledgers (
  device_id TEXT PRIMARY KEY,
  secret_hash TEXT NOT NULL,
  nickname TEXT NOT NULL,
  sync_code TEXT UNIQUE,
  pass_salt TEXT,
  pass_hash TEXT,
  store_json TEXT NOT NULL,
  book_count INTEGER NOT NULL DEFAULT 0,
  fill_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_user_ledgers_updated ON user_ledgers(updated_at DESC);

-- 个人端到端加密保险箱盲密文槽位（仅存客户端 PBKDF2-SHA256 + AES-256-GCM 密文，零明文）
-- 写入严格要求管理员 Bearer Token；读取返回纯密文包（无主密码不可解密）。
CREATE TABLE IF NOT EXISTS private_vaults (
  slot_key TEXT PRIMARY KEY,
  envelope_json TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  vault_updated_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
