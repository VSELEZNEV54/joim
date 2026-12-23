// Общее для CRM: соответствие этапов, связь записи с карточкой, прием изменений обратно.
import { addEvent, get, run } from '../db.mjs';
import { ORDER_STATUSES, orderRow, setStatus } from '../orders.mjs';
import { TITLES } from '../titles.mjs';
import { json } from '../util.mjs';

export const stageFields = (example) => [
  ...ORDER_STATUSES.map((s) => ({ key: `stage_${s.id}`, label: `Этап «${s.name}» (необязательно)`, placeholder: example })),
  { key: 'stage_paid', label: 'Этап после оплаты (необязательно)', placeholder: example },
];
// Этап, на который перевести сделку после события. Оплата важнее статуса: она приходит отдельным событием.
export const stageFor = (s, job, order) => (job.event === 'paid' && s.stage_paid) || s[`stage_${order.status}`] || '';
export const statusFor = (s, stage) => ORDER_STATUSES.find((x) => s[`stage_${x.id}`] && String(s[`stage_${x.id}`]) === String(stage))?.id || '';

export const linkOf = (crm, entity, id) => get('SELECT * FROM crm_links WHERE crm = ? AND entity = ? AND entity_id = ?', crm, entity, id);
export const saveLink = (crm, entity, id, type, remoteId, { stage = '', ready = 1 } = {}) => run('INSERT OR REPLACE INTO crm_links (crm, entity, entity_id, remote_type, remote_id, stage, ready) VALUES (?, ?, ?, ?, ?, ?, ?)', crm, entity, id, type, String(remoteId), String(stage ?? ''), ready);
export const patchLink = (crm, entity, id, { stage, ready }) => {
  if (stage !== undefined) run('UPDATE crm_links SET stage = ? WHERE crm = ? AND entity = ? AND entity_id = ?', String(stage), crm, entity, id);
  if (ready !== undefined) run('UPDATE crm_links SET ready = ? WHERE crm = ? AND entity = ? AND entity_id = ?', ready, crm, entity, id);
};
export const orderByRemote = (crm, type, remoteId) => get(`SELECT entity_id id FROM crm_links WHERE crm = ? AND remote_type = ? AND remote_id = ? AND entity = 'order'`, crm, type, String(remoteId))?.id || null;

// Менеджер передвинул сделку в CRM: меняем статус заказа. Оплату из CRM не принимаем, ее подтверждает только ЮKassa или менеджер в панели.
// CRM присылает уведомление и на наши собственные правки, поэтому сравниваем этап с последним известным: менялся ли он на самом деле.
export function applyStage(crm, settings, orderId, remoteStage) {
  const stage = String(remoteStage ?? ''), link = linkOf(crm, 'order', orderId), order = orderRow(orderId);
  if (!link || link.stage === stage) return 'Этап не менялся';
  patchLink(crm, 'order', orderId, { stage });
  // Менеджер уже поменял статус в панели, и эта правка ждет отправки: она новее.
  if (get(`SELECT 1 x FROM outbox WHERE channel = ? AND entity = 'order' AND entity_id = ? AND event = 'status' AND status = 'pending'`, crm, orderId)) return 'В панели статус изменен позже';
  const status = statusFor(settings, stage);
  // Один этап может отвечать сразу за несколько статусов.
  if (!status || String(settings[`stage_${order.status}`] || '') === stage) return 'Этап не меняет статус заказа';
  try {
    setStatus(order.id, status, { source: crm });
    return `Статус заказа изменен из ${TITLES[crm]}`;
  } catch (e) {
    addEvent('order', order.id, 'alert', `${TITLES[crm]}: статус не изменен. ${e.message}`);
    return e.message;
  }
}
export const commentFor = (job, order) => {
  const payload = json(job.payload);
  return { paid: `Заказ ${order.number} оплачен: ${order.paid_total} руб.`, refunded: `По заказу ${order.number} возвращено ${order.refunded_total} руб.`, alert: payload.text }[job.event] || '';
};
