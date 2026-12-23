// Отправления СДЭК: создание по кнопке менеджера, трек-номер, статусы.
import { packageOf, unitWeight } from './catalog.mjs';
import { addEvent, all, get, insert, tx, update } from './db.mjs';
import { enqueue, notify, wake } from './outbox.mjs';
import { blockers, getOrder, orderRow, setStatus, tellShipped } from './orders.mjs';
import { linesLeft } from './payments.mjs';
import * as cdek from './services/cdek.mjs';
import { active } from './settings.mjs';
import { AppError, now } from './util.mjs';

export function createShipment(id, user, { point } = {}) {
  let order = orderRow(id);
  if (point && point !== order.point_code) { update('orders', order.id, { point_code: String(point).slice(0, 20), updated_at: now() }); order = orderRow(id); }
  const stop = blockers(order).shipment;
  if (stop) throw new AppError(409, stop);
  tx(() => {
    const at = now(), old = get('SELECT * FROM shipments WHERE order_id = ?', order.id);
    if (old) update('shipments', old.id, { status: 'creating', status_name: '', error: '', uuid: null, number: '', updated_at: at });
    else insert('shipments', { order_id: order.id, created_at: at, updated_at: at });
    addEvent('order', order.id, 'delivery', 'Оформляем отправление СДЭК', user?.login);
    enqueue('cdek', 'create', 'order', order.id, { key: at });
  });
  wake();
  return getOrder(order.id);
}

function fail(order, shipment, reason) {
  tx(() => {
    update('shipments', shipment.id, { status: 'failed', error: `СДЭК отказал: ${reason}`.slice(0, 300), updated_at: now() });
    addEvent('order', order.id, 'alert', `СДЭК не принял отправление: ${reason}`);
    notify('alert', 'order', order.id, { key: `cdek-${now()}`, payload: { text: 'СДЭК не принял отправление' }, channels: ['email', 'telegram'] });
  });
}

export async function runJob(job) {
  const order = orderRow(job.entity_id), shipment = get('SELECT * FROM shipments WHERE order_id = ?', order.id);
  if (!shipment || shipment.uuid || shipment.status === 'failed') return 'Отправление уже обработано';
  const lines = linesLeft(order).filter((l) => l.id !== 'delivery');
  const pack = packageOf(lines.map((l) => ({ id: l.id, qty: l.qty })));
  if (!pack) { fail(order, shipment, 'не указаны вес и размеры коробок'); return 'Нет веса и размеров'; }
  try {
    // Прошлая попытка могла дойти без ответа: сначала ищем отправление по номеру заказа.
    const found = job.attempts ? await cdek.findByNumber(order.number) : null;
    const uuid = found?.uuid || await cdek.create({ number: order.number, order, items: lines.map((l) => ({ product_id: l.id, name: l.name, price: l.price, qty: l.qty })), pack, unitWeight });
    update('shipments', shipment.id, { uuid, status: 'active', status_name: 'Принят СДЭК, ждем номер', updated_at: now(), checked_at: null });
    return `Отправление ${uuid}`;
  } catch (e) {
    if (e.rejected) { fail(order, shipment, e.message); e.reported = true; }
    throw e;
  }
}

const IDLE = ['ACCEPTED', 'CREATED', 'INVALID', 'REMOVED', 'DELIVERED', 'NOT_DELIVERED'];
export async function syncShipment(uuid) {
  const shipment = get('SELECT * FROM shipments WHERE uuid = ?', String(uuid));
  if (!shipment) return false;
  update('shipments', shipment.id, { checked_at: now() });               // до запроса: сбой на одном отправлении не держит остальные
  const r = await cdek.info(shipment.uuid);
  const entity = r?.entity || {}, create = (r?.requests || []).find((x) => x.type === 'CREATE');
  const order = orderRow(shipment.order_id);
  const last = [...(entity.statuses || [])].sort((a, b) => Date.parse(b.date_time) - Date.parse(a.date_time))[0];
  if (create?.state === 'INVALID' || last?.code === 'INVALID') { fail(order, shipment, create?.errors?.map((e) => e.message).join('; ') || 'некорректные данные'); wake(); return true; }
  const number = String(entity.cdek_number || '');
  tx(() => {
    if (number && number !== shipment.number) {
      update('shipments', shipment.id, { number, updated_at: now() });
      update('orders', order.id, { track: number, updated_at: now() });
      addEvent('order', order.id, 'delivery', `Трек-номер СДЭК: ${number}`);
      tellShipped(orderRow(order.id));
    }
    if (!last || last.code === shipment.status) return;
    update('shipments', shipment.id, { status: last.code, status_name: last.name || last.code, updated_at: now() });
    addEvent('order', order.id, 'delivery', `СДЭК: ${last.name || last.code}`);
    if (last.code === 'NOT_DELIVERED') notify('alert', 'order', order.id, { key: 'not-delivered', payload: { text: 'СДЭК: заказ не вручен' }, channels: ['email', 'telegram'] });
    else if (last.code === 'DELIVERED') setStatus(order.id, 'delivered');
    else if (!IDLE.includes(last.code) && ['new', 'confirmed', 'packing'].includes(order.status)) setStatus(order.id, 'shipped');
  });
  wake();
  return true;
}

// Номер появляется через несколько секунд после создания, дальше достаточно смотреть раз в полчаса.
export async function pollShipments() {
  if (!active('cdek')) return;
  const ago = (min) => new Date(Date.now() - min * 60e3).toISOString();
  for (const s of all(`SELECT uuid FROM shipments WHERE uuid IS NOT NULL AND status NOT IN ('DELIVERED', 'NOT_DELIVERED', 'REMOVED', 'failed')
    AND (checked_at IS NULL OR checked_at < CASE WHEN number = '' THEN ? ELSE ? END) LIMIT 20`, ago(1), ago(30))) {
    try { await syncShipment(s.uuid); } catch (e) { console.error(`Опрос СДЭК: ${e.message}`); }
  }
}
