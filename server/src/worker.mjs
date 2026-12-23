// Фоновая работа сервера: разбор очереди, опрос платежей и отправлений, суточная копия базы.
import * as amocrm from './channels/amocrm.mjs';
import * as bitrix24 from './channels/bitrix24.mjs';
import * as email from './channels/email.mjs';
import * as telegram from './channels/telegram.mjs';
import { all, backupDb, get, kv, run, update } from './db.mjs';
import { enqueue, onWake } from './outbox.mjs';
import * as payments from './payments.mjs';
import { active } from './settings.mjs';
import * as shipping from './shipping.mjs';
import { TITLES } from './titles.mjs';
import { now, RemoteError } from './util.mjs';

const MINUTE = 60e3;
// Паузы между попытками: 1, 5, 15 минут, 1, 3, 6, 12 часов и дальше раз в сутки. Всего около четырех суток.
const PAUSES = [1, 5, 15, 60, 180, 360, 720, 1440, 1440].map((m) => m * MINUTE);

const HANDLERS = {
  email: (job) => { const s = active('email'); return s ? email.send(s, job) : null; },
  customer: (job) => (Date.now() - Date.parse(job.created_at) > 3 * 1440 * MINUTE ? 'Письмо устарело и не отправлено' : active('email') ? email.sendCustomer(job) : null),
  telegram: (job) => { const s = active('telegram'); return s ? telegram.send(s, job) : 'Канал выключен'; },
  bitrix24: (job) => { const s = active('bitrix24'); return s ? bitrix24.send(s, job) : 'Канал выключен'; },
  amocrm: (job) => { const s = active('amocrm'); return s ? amocrm.send(s, job) : 'Канал выключен'; },
  yookassa: (job) => (active('yookassa') ? payments.runJob(job) : null),
  cdek: (job) => (active('cdek') ? shipping.runJob(job) : null),
};

async function runJob(job) {
  update('outbox', job.id, { status: 'sending', updated_at: now() });
  try {
    const response = await HANDLERS[job.channel](job);
    // null: сервис еще не настроен. Ждем настройки, попытки не считаем.
    if (response === null) update('outbox', job.id, { status: 'pending', next_at: new Date(Date.now() + 5 * MINUTE).toISOString(), response: `${job.channel === 'customer' ? 'Почта' : TITLES[job.channel]}: не настроено`, updated_at: now() });
    else update('outbox', job.id, { status: 'ok', attempts: job.attempts + 1, response: String(response).slice(0, 500), updated_at: now() });
  } catch (e) {
    const attempts = job.attempts + 1;
    // Отказ навсегда: сервис отверг сам запрос или у покупателя нет такого ящика. Временный отказ почты (коды 4xx) повторяем.
    const refused = (e instanceof RemoteError && (e.rejected || e.status === 404)) || (job.channel === 'customer' && e.responseCode >= 550 && e.responseCode < 554);
    const last = refused || attempts > PAUSES.length;
    const response = String(e.message).slice(0, 500);
    update('outbox', job.id, { status: last ? 'error' : 'pending', attempts, next_at: new Date(Date.now() + (PAUSES[attempts - 1] || 0)).toISOString(), response, updated_at: now() });
    // В ответе почтового сервера бывает адрес покупателя: в журнал пишем только код.
    console.error(`${job.channel}, ${job.event} ${job.entity} ${job.entity_id}, попытка ${attempts}: ${['email', 'customer'].includes(job.channel) ? `${e.code || 'ошибка'} ${e.responseCode || ''}` : response}`);
    // Канал сдался: менеджер узнает об этом письмом, а если сдалась сама почта, то из Telegram и из /api/health.
    if (!last || e.reported || job.channel === 'customer' || job.event === 'failed') return;
    const alarm = { key: `${job.id}`, payload: { channel: TITLES[job.channel], response } };
    if (job.channel !== 'email') enqueue('email', 'failed', job.entity, job.entity_id, alarm);
    else if (active('telegram')) enqueue('telegram', 'failed', job.entity, job.entity_id, alarm);
  }
}

// Каналы работают независимо: зависший Telegram не задерживает почту. Внутри канала события одной записи идут строго по порядку.
const running = new Map();
let stopping = false;
async function drain(channel) {
  while (!stopping) {
    const job = get(`SELECT * FROM outbox o WHERE channel = ? AND status = 'pending' AND next_at <= ? AND NOT EXISTS
      (SELECT 1 FROM outbox p WHERE p.channel = o.channel AND p.entity = o.entity AND p.entity_id = o.entity_id AND p.id < o.id AND p.status = 'pending')
      ORDER BY id LIMIT 1`, channel, now());
    if (!job) return;
    await runJob(job);
  }
}
function pump() {
  const due = all(`SELECT DISTINCT channel FROM outbox WHERE status = 'pending' AND next_at <= ?`, now()).map((r) => r.channel).filter((c) => HANDLERS[c] && !running.has(c));
  for (const channel of stopping ? [] : due) running.set(channel, drain(channel).catch((e) => console.error(`Очередь ${channel}: ${e.message}`)).finally(() => running.delete(channel)));
  return due.length;
}
// Разобрать все, чему пришло время, и дождаться конца. Нужна тестам и остановке.
export async function tick() { pump(); await Promise.all(running.values()); }

let timers = [];
const guard = (name, fn) => async () => { try { await fn(); } catch (e) { console.error(`${name}: ${e.message}`); } };
async function daily() {
  if (Date.now() - Date.parse(kv.get('backup_at', '2000-01-01')) < 1440 * MINUTE) return;
  await backupDb();
  kv.set('backup_at', now());
}

// Снова разрешить отправку после остановки: нужно тестам, которые останавливают очередь внутри одного процесса.
export const resumeWorker = () => { stopping = false; };
export function startWorker() {
  resumeWorker();
  // Процесс остановили посреди отправки: такие записи отправляем еще раз. Попытку засчитываем: по ней каналы проверяют, не дошла ли прошлая отправка.
  run(`UPDATE outbox SET status = 'pending', attempts = attempts + 1 WHERE status = 'sending'`);
  const every = (ms, name, fn) => { let on = false; const job = guard(name, fn); timers.push(setInterval(async () => { if (on) return; on = true; await job(); on = false; }, ms)); };
  onWake(() => setImmediate(guard('Очередь', pump)));
  every(5000, 'Очередь', pump);             // панель ставит задания из своего процесса, поэтому заглядываем и сами
  every(30_000, 'Платежи', () => active('yookassa') && payments.pollPayments());
  every(60_000, 'Отправления', shipping.pollShipments);
  every(10 * MINUTE, 'Копия базы', daily);
  guard('Очередь', pump)();
  guard('Копия базы', daily)();
}
export async function stopWorker() {
  stopping = true;
  timers.forEach(clearInterval);
  timers = [];
  onWake(() => {});
  // Ждем только текущие отправки. Что не успело, останется в очереди и уйдет после запуска.
  await Promise.race([Promise.all(running.values()), new Promise((r) => setTimeout(r, 25_000).unref())]);
}
