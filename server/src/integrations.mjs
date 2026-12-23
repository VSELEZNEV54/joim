// Подключения: список для панели, проверка, сохранение. Новый сервис: файл в channels/ или services/ с meta и строка в LIST.
import * as amocrm from './channels/amocrm.mjs';
import * as bitrix24 from './channels/bitrix24.mjs';
import * as email from './channels/email.mjs';
import * as telegram from './channels/telegram.mjs';
import { get, run } from './db.mjs';
import { wake } from './outbox.mjs';
import * as requisites from './requisites.mjs';
import * as cdek from './services/cdek.mjs';
import * as yookassa from './services/yookassa.mjs';
import { store, stored } from './settings.mjs';
import { AppError, now, RemoteError, str } from './util.mjs';

const LIST = [email, telegram, bitrix24, amocrm, yookassa, requisites, cdek].map((m) => m.meta);
const metaOf = (id) => { const m = LIST.find((x) => x.id === id); if (!m) throw new AppError(404, 'Нет такого подключения'); return m; };
const MASK = '••••••••';
const mask = (v) => (v ? `${MASK}${v.length > 12 ? v.slice(-4) : ''}` : '');

export const listIntegrations = () => LIST.map(({ validate, test, ...m }) => {
  const row = stored(m.id);
  let configured = true;
  try { validate(row.settings); } catch { configured = false; }
  return {
    ...m, enabled: row.enabled, configured, updated_at: row.updated_at,
    settings: Object.fromEntries(m.fields.map((f) => [f.key, f.secret ? mask(row.settings[f.key]) : row.settings[f.key] || ''])),
    ...get(`SELECT count(*) FILTER (WHERE status = 'ok') delivered, count(*) FILTER (WHERE status = 'error') failed FROM outbox WHERE channel = ?`, m.id),
  };
});

// Секрет приходит из панели замаскированным, если его не меняли: тогда берем прежний.
function merge(m, input) {
  const old = stored(m.id).settings;
  return Object.fromEntries(m.fields.map((f) => {
    if (input?.[f.key] === undefined) return [f.key, old[f.key] || ''];
    const value = str(input[f.key], 2000);
    return [f.key, f.secret && value.startsWith('••••') ? old[f.key] || '' : value];
  }));
}
export function saveIntegration(id, { enabled, settings } = {}) {
  const m = metaOf(id), next = merge(m, settings), on = enabled === undefined ? stored(id).enabled : Boolean(enabled);
  if (on) m.validate(next);
  store(id, on, next);
  // Все, что ждало этой настройки или стояло в паузе после ошибки, отправляем сразу.
  run(`UPDATE outbox SET next_at = ? WHERE status = 'pending' AND channel IN (?, ?)`, now(), id, id === 'email' ? 'customer' : id);
  wake();
  return { ok: true };
}
export async function testIntegration(id, settings) {
  const m = metaOf(id), next = merge(m, settings);
  m.validate(next);
  try { return { ok: true, message: await m.test(next) }; } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError(e instanceof RemoteError && e.status === 0 ? 504 : 502, `Не получилось: ${e.message}`);
  }
}
export const findTelegramChats = async (settings) => {
  try { return await telegram.findChats(merge(telegram.meta, settings)); } catch (e) { throw e instanceof AppError ? e : new AppError(502, `Telegram не ответил: ${e.message}`); }
};
export const describeFields = (id) => metaOf(id);
export const integrationIds = LIST.map((m) => m.id);
