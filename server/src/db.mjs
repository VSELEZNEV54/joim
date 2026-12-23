// База магазина: один файл SQLite, встроенный модуль node:sqlite. Вся работа с соединением и структурой таблиц только здесь.
// Базу одновременно открывают два процесса: сервер магазина и панель. Режим WAL это допускает.
import fs from 'node:fs';
import path from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { config } from './config.mjs';
import { now } from './util.mjs';

// timeout ставим при открытии: после аварийной остановки оба процесса стартуют вместе, и второй должен подождать первого.
export const db = new DatabaseSync(config.db, { timeout: 5000 });
fs.chmodSync(config.db, 0o600);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;');

// Структура меняется только добавлением нового шага в конец: уже выполненные шаги не правим.
// Все суммы: целые рубли. Все даты: ISO, UTC.
const MIGRATIONS = [`
CREATE TABLE leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new', kind TEXT NOT NULL DEFAULT 'other',
  name TEXT NOT NULL DEFAULT '', phone_digits TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '',
  form TEXT NOT NULL DEFAULT '', page TEXT NOT NULL DEFAULT '', page_title TEXT NOT NULL DEFAULT '',
  product TEXT NOT NULL DEFAULT '', message TEXT NOT NULL DEFAULT '', fields TEXT NOT NULL DEFAULT '{}',
  utm TEXT NOT NULL DEFAULT '{}', referrer TEXT NOT NULL DEFAULT '',
  consent TEXT NOT NULL DEFAULT '', marketing TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '', user_agent TEXT NOT NULL DEFAULT '',
  request_id TEXT UNIQUE
);
CREATE INDEX leads_status ON leads(status, created_at);
CREATE INDEX leads_phone ON leads(phone_digits);

CREATE TABLE orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  number TEXT NOT NULL UNIQUE, token TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',
  name TEXT NOT NULL, phone_digits TEXT NOT NULL, email TEXT NOT NULL DEFAULT '',
  items_total INTEGER NOT NULL, delivery_price INTEGER, total INTEGER NOT NULL,
  delivery_method TEXT NOT NULL, address TEXT NOT NULL DEFAULT '', city_code TEXT NOT NULL DEFAULT '', point_code TEXT NOT NULL DEFAULT '', track TEXT NOT NULL DEFAULT '',
  payment_method TEXT NOT NULL, payment_status TEXT NOT NULL DEFAULT 'unpaid', paid_total INTEGER NOT NULL DEFAULT 0, refunded_total INTEGER NOT NULL DEFAULT 0, paid_at TEXT,
  company TEXT NOT NULL DEFAULT '{}', comment TEXT NOT NULL DEFAULT '',
  page TEXT NOT NULL DEFAULT '', utm TEXT NOT NULL DEFAULT '{}', referrer TEXT NOT NULL DEFAULT '',
  consent TEXT NOT NULL DEFAULT '', marketing TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '', user_agent TEXT NOT NULL DEFAULT '',
  request_id TEXT UNIQUE
);
CREATE INDEX orders_status ON orders(status, created_at);
CREATE INDEX orders_phone ON orders(phone_digits);
CREATE TABLE order_items (
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL, name TEXT NOT NULL, price INTEGER NOT NULL, qty INTEGER NOT NULL,
  PRIMARY KEY (order_id, product_id)
);

CREATE TABLE events (
  id INTEGER PRIMARY KEY,
  entity TEXT NOT NULL, entity_id INTEGER NOT NULL,
  at TEXT NOT NULL, login TEXT, type TEXT NOT NULL, text TEXT NOT NULL DEFAULT ''
);
CREATE INDEX events_entity ON events(entity, entity_id);

CREATE TABLE payments (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  provider TEXT NOT NULL, provider_id TEXT UNIQUE, key TEXT NOT NULL UNIQUE,
  amount INTEGER NOT NULL, status TEXT NOT NULL, url TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '', test INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, paid_at TEXT
);
CREATE INDEX payments_order ON payments(order_id);
CREATE INDEX payments_status ON payments(status);
CREATE TABLE refunds (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id), payment_id INTEGER NOT NULL REFERENCES payments(id),
  provider_id TEXT UNIQUE, key TEXT NOT NULL UNIQUE, request TEXT NOT NULL,
  amount INTEGER NOT NULL, items TEXT NOT NULL, status TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', login TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE invoices (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  created_at TEXT NOT NULL, due_at TEXT NOT NULL,
  amount INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'issued', snapshot TEXT NOT NULL
);
CREATE TABLE shipments (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id),
  uuid TEXT UNIQUE, number TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'creating', status_name TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, checked_at TEXT
);

CREATE TABLE outbox (
  id INTEGER PRIMARY KEY,
  channel TEXT NOT NULL, event TEXT NOT NULL, entity TEXT NOT NULL, entity_id INTEGER NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}', key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, next_at TEXT NOT NULL,
  response TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX outbox_due ON outbox(status, next_at);
CREATE INDEX outbox_entity ON outbox(entity, entity_id);
CREATE TABLE crm_links (
  crm TEXT NOT NULL, entity TEXT NOT NULL, entity_id INTEGER NOT NULL,
  remote_type TEXT NOT NULL, remote_id TEXT NOT NULL,
  PRIMARY KEY (crm, entity, entity_id)
);
CREATE INDEX crm_links_remote ON crm_links(crm, remote_type, remote_id);

CREATE TABLE settings (id TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL DEFAULT '{}', updated_at TEXT);
CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`, `
-- Отпечаток данных: отличаем двойное нажатие от исправленной повторной отправки.
ALTER TABLE leads ADD COLUMN content_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN content_hash TEXT NOT NULL DEFAULT '';
CREATE INDEX leads_hash ON leads(content_hash, created_at);
CREATE INDEX orders_hash ON orders(content_hash, created_at);
-- Последний известный этап сделки и отметка, что карточка в CRM заполнена полностью.
ALTER TABLE crm_links ADD COLUMN stage TEXT NOT NULL DEFAULT '';
ALTER TABLE crm_links ADD COLUMN ready INTEGER NOT NULL DEFAULT 1;
-- Номера записей очереди больше не повторяются после удаления.
ALTER TABLE outbox RENAME TO outbox_old;
DROP INDEX outbox_due;
DROP INDEX outbox_entity;
CREATE TABLE outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel TEXT NOT NULL, event TEXT NOT NULL, entity TEXT NOT NULL, entity_id INTEGER NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}', key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, next_at TEXT NOT NULL,
  response TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX outbox_due ON outbox(status, next_at);
CREATE INDEX outbox_entity ON outbox(entity, entity_id);
INSERT INTO outbox SELECT * FROM outbox_old;
DROP TABLE outbox_old;
`];

export function tx(fn) {
  if (db.isTransaction) return fn();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

tx(() => {
  const version = db.prepare('PRAGMA user_version').get().user_version;
  if (version > MIGRATIONS.length) throw new Error(`База новее кода: структура ${version}, код знает ${MIGRATIONS.length}. Обновите server/.`);
  for (let i = version; i < MIGRATIONS.length; i++) db.exec(MIGRATIONS[i]);
  db.exec(`PRAGMA user_version = ${MIGRATIONS.length}`);
});

export const get = (sql, ...args) => db.prepare(sql).get(...args);
export const all = (sql, ...args) => db.prepare(sql).all(...args);
export const run = (sql, ...args) => db.prepare(sql).run(...args);
export function insert(table, row) {
  const keys = Object.keys(row);
  return Number(db.prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...Object.values(row)).lastInsertRowid);
}
export function update(table, id, patch) {
  const keys = Object.keys(patch);
  return db.prepare(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(patch), id).changes;
}

export const kv = {
  get: (key, fallback = null) => { const row = get('SELECT value FROM kv WHERE key = ?', key); return row ? JSON.parse(row.value) : fallback; },
  set: (key, value) => run('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value)),
};

export const addEvent = (entity, id, type, text, login = null) => insert('events', { entity, entity_id: id, at: now(), login, type, text });

// Копия снимается с работающей базы, запись при этом не останавливается. Храним последние 14.
export async function backupDb() {
  const target = path.join(config.backups, `shop-${now().slice(0, 19).replace(/[:T]/g, '-')}.db`);
  await backup(db, target);
  fs.chmodSync(target, 0o600);
  const old = fs.readdirSync(config.backups).filter((f) => /^shop-[\d-]+\.db$/.test(f)).sort().slice(0, -14);
  for (const f of old) fs.rmSync(path.join(config.backups, f));
  return target;
}
