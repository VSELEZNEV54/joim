// Очередь исходящих отправок. Запись в очередь идет в одной транзакции с заявкой или заказом, поэтому сообщение не теряется,
// даже если внешний сервис лежит или процесс остановили. Отправляет только процесс сервера (worker.mjs), панель лишь ставит в очередь.
import { all, run } from './db.mjs';
import { active } from './settings.mjs';
import { now } from './util.mjs';

let wakeWorker = () => {};
export const onWake = (fn) => { wakeWorker = fn; };
export const wake = () => wakeWorker();

// key не дает поставить одно и то же событие дважды.
export function enqueue(channel, event, entity, entityId, { key = '', payload = {}, delay = 0 } = {}) {
  const at = now();
  const result = run(
    `INSERT INTO outbox (channel, event, entity, entity_id, payload, key, next_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(key) DO NOTHING`,
    channel, event, entity, entityId, JSON.stringify(payload), `${channel}:${event}:${entity}:${entityId}${key ? `:${key}` : ''}`,
    new Date(Date.now() + delay).toISOString(), at, at);
  return result.changes > 0;
}

export const CRMS = ['bitrix24', 'amocrm'];

// Событие расходится по каналам. Почта менеджера обязательна: письмо встает в очередь, даже когда почта еще не настроена,
// и уходит сразу после настройки. Остальные каналы получают событие, только если включены.
export function notify(event, entity, entityId, { key = '', payload = {}, channels = ['email', 'telegram', ...CRMS], except = '' } = {}) {
  for (const channel of channels) {
    if (channel === except || (channel !== 'email' && !active(channel))) continue;
    enqueue(channel, event, entity, entityId, { key, payload });
  }
}

const STATE = { pending: 'pending', sending: 'pending', ok: 'ok', error: 'error' };
export function deliveries(entity, id, titles) {
  // Для панели одна строка на канал: ошибка важнее очереди, очередь важнее успеха.
  const rank = { error: 3, pending: 2, ok: 1 };
  const byChannel = new Map();
  for (const row of all('SELECT * FROM outbox WHERE entity = ? AND entity_id = ? ORDER BY id', entity, id)) {
    const status = STATE[row.status];
    const prev = byChannel.get(row.channel);
    if (prev && rank[prev.status] > rank[status]) continue;
    byChannel.set(row.channel, { integration: row.channel, title: titles[row.channel] || row.channel, status, response: row.response, attempts: row.attempts, at: row.updated_at });
  }
  return [...byChannel.values()];
}
export function retry(entity, id, channel) {
  const { changes } = run(`UPDATE outbox SET status = 'pending', attempts = 0, next_at = ?, updated_at = ? WHERE entity = ? AND entity_id = ? AND channel = ? AND status = 'error'`, now(), now(), entity, id, channel);
  if (changes) wake();
  return changes;
}
