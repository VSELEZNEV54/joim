// SQLite из Node 24 (node:sqlite): один файл admin/data/admin.db, без отдельного сервера базы данных.
// Здесь пользователи, журнал и правки сайта. Заявки и заказы лежат в базе сервера магазина (server/).
import { DatabaseSync } from "node:sqlite";
import { config } from "./config.mjs";

export const db = new DatabaseSync(config.paths.db);
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  login TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'admin',
  pass_hash TEXT NOT NULL,
  totp_secret TEXT,
  totp_enabled INTEGER NOT NULL DEFAULT 0,
  totp_last_step INTEGER NOT NULL DEFAULT 0,
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_login TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  stage TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  ip TEXT, user_agent TEXT
);
CREATE TABLE IF NOT EXISTS login_attempts (
  key TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS login_attempts_key ON login_attempts(key, at);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  user_id INTEGER, login TEXT, action TEXT NOT NULL, details TEXT, ip TEXT
);
CREATE TABLE IF NOT EXISTS content (
  scope TEXT PRIMARY KEY,
  draft TEXT,
  published TEXT,
  updated_at TEXT,
  updated_by TEXT,
  published_at TEXT
);
CREATE TABLE IF NOT EXISTS uploads (
  id INTEGER PRIMARY KEY,
  file TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  width INTEGER, height INTEGER, size INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  login TEXT
);
CREATE TABLE IF NOT EXISTS publishes (
  id INTEGER PRIMARY KEY,
  started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  finished_at TEXT,
  status TEXT NOT NULL DEFAULT 'running',
  login TEXT,
  log TEXT NOT NULL DEFAULT ''
);
`);

export const now = () => new Date().toISOString();
export const json = (value, fallback = {}) => {
  try { return value ? JSON.parse(value) : fallback; } catch { return fallback; }
};

export function audit(user, action, details = "", ip = "") {
  db.prepare("INSERT INTO audit (user_id, login, action, details, ip) VALUES (?, ?, ?, ?, ?)")
    .run(user?.id ?? null, user?.login ?? null, action, typeof details === "string" ? details : JSON.stringify(details), ip);
}

export function transaction(fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
