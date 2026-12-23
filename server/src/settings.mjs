// Хранение настроек подключений. Что означает каждое поле, описано рядом с самим подключением (channels/, services/),
// список и проверка: integrations.mjs. Файл базы читает только пользователь процесса.
import { get, run } from './db.mjs';
import { json, now } from './util.mjs';

export function stored(id) {
  const row = get('SELECT * FROM settings WHERE id = ?', id);
  return { enabled: Boolean(row?.enabled), settings: json(row?.data), updated_at: row?.updated_at || null };
}
// Настройки включенного подключения или null.
export function active(id) {
  const row = stored(id);
  return row.enabled ? row.settings : null;
}
export const store = (id, enabled, settings) => run(
  'INSERT INTO settings (id, enabled, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled, data = excluded.data, updated_at = excluded.updated_at',
  id, enabled ? 1 : 0, JSON.stringify(settings), now());
