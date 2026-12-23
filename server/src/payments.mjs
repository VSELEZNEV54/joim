// Онлайн-оплата заказа: платеж, ответ ЮKassa, возврат, чеки.
import { randomUUID } from 'node:crypto';
import { config } from './config.mjs';
import { addEvent, all, get, insert, tx, update } from './db.mjs';
import { enqueue, notify, wake } from './outbox.mjs';
import { blockers, getOrder, isPayable, itemsOf, openPayment, orderRow, recalc } from './orders.mjs';
import { vat } from './requisites.mjs';
import * as yookassa from './services/yookassa.mjs';
import { AppError, amount, isEmail, json, line, now, RemoteError, rub } from './util.mjs';

const DELIVERY_ID = 'delivery';
const MINUTE = 60e3;

// Все, за что платит покупатель: товары и доставка отдельной строкой.
function linesOf(order) {
  const lines = itemsOf(order.id).map((i) => ({ id: i.product_id, name: i.name, price: i.price, qty: i.qty }));
  if (order.delivery_price) lines.push({ id: DELIVERY_ID, name: 'Доставка', price: order.delivery_price, qty: 1 });
  return lines;
}
// Что осталось после частичных возвратов. Нужно для следующего возврата, второго чека и отправления.
export function linesLeft(order) {
  const back = new Map();
  for (const r of all(`SELECT items FROM refunds WHERE order_id = ? AND status IN ('queued', 'pending', 'succeeded')`, order.id)) for (const i of json(r.items, [])) back.set(i.id, (back.get(i.id) || 0) + i.qty);
  return linesOf(order).map((l) => ({ ...l, qty: l.qty - (back.get(l.id) || 0) })).filter((l) => l.qty > 0);
}
function receipt(order, lines, mode) {
  const rate = vat();
  if (!rate) throw new AppError(503, 'Не указана ставка НДС, чек не сформировать');
  if (!order.email) throw new AppError(400, 'Укажите почту: на нее придет чек', { field: 'email' });
  return {
    customer: { email: order.email },
    items: lines.map((l) => ({ description: l.name.slice(0, 128), quantity: l.qty, amount: amount(l.price), vat_code: rate.code, payment_mode: mode, payment_subject: l.id === DELIVERY_ID ? 'service' : 'commodity', measure: 'piece' })),
    internet: true,
  };
}

/* ---------- платеж ---------- */
const starting = new Map();   // одновременные нажатия «Оплатить» получают одну и ту же ссылку
export function startPayment(orderId, { email } = {}) {
  if (!starting.has(orderId)) starting.set(orderId, start(orderId, email).finally(() => starting.delete(orderId)));
  return starting.get(orderId);
}
async function start(orderId, emailInput) {
  let order = orderRow(orderId);
  const email = line(emailInput, 254).toLowerCase();
  if (email && !order.email) {
    if (!isEmail(email)) throw new AppError(400, 'Проверьте адрес почты', { field: 'email' });
    update('orders', order.id, { email, updated_at: now() });
    order = orderRow(orderId);
  }
  if (!isPayable(order)) throw new AppError(409, order.paid_total ? 'Заказ уже оплачен' : order.status === 'canceled' ? 'Заказ отменен' : order.delivery_price === null ? 'Оплата откроется, когда менеджер подтвердит цену доставки' : 'Онлайн-оплата по этому заказу недоступна');
  const check = receipt(order, linesOf(order), 'full_prepayment');      // нет почты или ставки НДС: ошибка до обращения к банку
  const body = (key) => ({
    amount: amount(order.total), capture: true, description: `Заказ ${order.number}`, metadata: { order: order.number, attempt: key.slice(0, 8) },
    confirmation: { type: 'redirect', return_url: `${config.siteUrl}${config.returnPath}?order=${order.token}` }, receipt: check,
  });

  let row = openPayment(order.id);
  const age = row ? Date.now() - Date.parse(row.created_at) : 0;
  // Ссылка ЮKassa живет час. Свежую отдаем еще раз, а не плодим платежи.
  if (row?.status === 'pending' && row.amount === order.total && age < 50 * MINUTE) return row.url;
  if (row?.status === 'pending') {                                       // мог быть оплачен только что
    try { await syncPayment(row.provider_id); } catch { throw new AppError(502, 'Банк не ответил. Попробуйте оплатить еще раз через минуту'); }
  }
  if (!isPayable(orderRow(orderId))) throw new AppError(409, 'Заказ уже оплачен');
  // Прошлый запрос остался без ответа: повторяем с тем же ключом, ЮKassa вернет тот же платеж. Позже 50 минут его ссылка уже мертвая.
  if (row?.status !== 'creating' || row.amount !== order.total || age > 50 * MINUTE) {
    if (row?.status === 'creating') update('payments', row.id, { status: 'failed', reason: 'Нет ответа', updated_at: now() });
    const at = now();
    const id = insert('payments', { order_id: order.id, provider: 'yookassa', key: randomUUID(), amount: order.total, status: 'creating', created_at: at, updated_at: at });
    row = get('SELECT * FROM payments WHERE id = ?', id);
  }
  let payment;
  try {
    payment = await yookassa.call('payments', { method: 'POST', key: row.key, body: body(row.key) });
  } catch (e) {
    if (e instanceof RemoteError && e.status >= 400 && e.status < 500) update('payments', row.id, { status: 'failed', reason: e.message.slice(0, 300), updated_at: now() });
    addEvent('order', order.id, 'payment', `Платеж не создан: ${e.message}`);
    throw new AppError(502, 'Банк не ответил. Заказ сохранен, попробуйте оплатить еще раз через минуту');
  }
  const url = payment.confirmation?.confirmation_url || '';
  update('payments', row.id, { provider_id: payment.id, status: 'pending', url, test: payment.test ? 1 : 0, updated_at: now() });
  recalc(order.id);
  addEvent('order', order.id, 'payment', `Открыта оплата на ${rub(order.total)}${payment.test ? ', тестовый магазин' : ''}`);
  if (payment.status !== 'pending') await syncPayment(payment.id);
  return url;
}

const REASONS = { expired_on_confirmation: 'время на оплату вышло', insufficient_funds: 'не хватило денег', card_expired: 'истек срок карты', '3d_secure_failed': 'не пройдена проверка 3-D Secure', permission_revoked: 'списание отозвано', canceled_by_merchant: 'отменен магазином', general_decline: 'банк отказал', fraud_suspected: 'заблокирован как подозрительный' };

// Состояние платежа всегда берем у ЮKassa. Вызывать можно сколько угодно раз: событие сработает один раз.
export async function syncPayment(providerId) {
  const row = get(`SELECT * FROM payments WHERE provider = 'yookassa' AND provider_id = ?`, String(providerId));
  if (!row) return false;
  let p;
  try { p = await yookassa.getPayment(row.provider_id); } catch (e) {
    update('payments', row.id, { updated_at: now() });                  // опрос идет дальше, к следующему платежу
    if (e.status !== 404) throw e;
    // Платеж другого магазина: так бывает после перехода с тестового ключа на боевой.
    if (row.status === 'pending') { update('payments', row.id, { status: 'failed', reason: 'ЮKassa не знает этот платеж' }); recalc(row.order_id); addEvent('order', row.order_id, 'payment', 'Платеж закрыт: ЮKassa его не знает'); }
    return true;
  }
  tx(() => {
    const current = get('SELECT * FROM payments WHERE id = ?', row.id);
    update('payments', row.id, { updated_at: now() });
    if (current.status === 'succeeded') return;
    if (p.status === 'succeeded') {
      const before = orderRow(row.order_id);
      update('payments', row.id, { status: 'succeeded', amount: Math.round(Number(p.amount?.value)), paid_at: p.captured_at || now() });
      const order = recalc(row.order_id);
      addEvent('order', order.id, 'payment', `Оплачено ${rub(Math.round(Number(p.amount?.value)))}${p.test ? ', тестовый магазин' : ''}`);
      notify('paid', 'order', order.id, { key: row.id });
      if (order.email) enqueue('customer', 'paid', 'order', order.id, { key: row.id });
      const problem = before.paid_total ? 'Заказ оплачен дважды: верните лишний платеж' : before.status === 'canceled' ? 'Оплачен отмененный заказ: восстановите его или верните деньги' : order.payment_status === 'part_paid' ? 'Оплачено меньше суммы заказа' : '';
      if (problem) { addEvent('order', order.id, 'alert', problem); notify('alert', 'order', order.id, { key: row.id, payload: { text: problem }, channels: ['email', 'telegram'] }); }
    } else if (p.status === 'canceled' && current.status === 'pending') {
      const reason = REASONS[p.cancellation_details?.reason] || p.cancellation_details?.reason || 'причина не указана';
      update('payments', row.id, { status: 'canceled', reason });
      recalc(row.order_id);
      addEvent('order', row.order_id, 'payment', `Оплата не прошла: ${reason}`);
    }
  });
  wake();
  return true;
}

/* ---------- возврат ---------- */
// Чек возврата должен состоять из позиций заказа, поэтому сумму раскладываем на целые товары и доставку.
export function pickLines(lines, target) {
  let steps = 0;
  const search = (index, left) => {
    if (left === 0) return [];
    if (index === lines.length || ++steps > 200_000) return null;
    for (let qty = Math.min(lines[index].qty, Math.floor(left / lines[index].price)); qty >= 0; qty--) {
      const rest = search(index + 1, left - qty * lines[index].price);
      if (rest) return qty ? [{ ...lines[index], qty }, ...rest] : rest;
    }
    return null;
  };
  return search(0, target);
}

export function refundOrder(id, user, { amount: value, items } = {}) {
  const order = orderRow(id), stop = blockers(order).refund;
  if (stop) throw new AppError(409, stop);
  const left = linesLeft(order);
  let picked;
  if (Array.isArray(items) && items.length) {
    picked = items.map((i) => { const l = left.find((x) => x.id === i.id); if (!l || !Number.isInteger(i.qty) || i.qty < 1 || i.qty > l.qty) throw new AppError(400, 'В возврате есть позиция, которой нет в заказе'); return { ...l, qty: i.qty }; });
    value = picked.reduce((s, l) => s + l.price * l.qty, 0);
  }
  const sum = Number(value), rest = order.paid_total - order.refunded_total;
  if (!Number.isInteger(sum) || sum < 1) throw new AppError(400, 'Сумма возврата: целое число рублей');
  if (sum > rest) throw new AppError(400, `Можно вернуть не больше ${rub(rest)}`);
  // Платеж, из которого вернуть: последний, где хватает денег. При двойной оплате это лишний платеж целиком.
  const payment = all(`SELECT p.*, p.amount - coalesce((SELECT sum(amount) FROM refunds r WHERE r.payment_id = p.id AND r.status IN ('queued', 'pending', 'succeeded')), 0) rest
    FROM payments p WHERE order_id = ? AND provider = 'yookassa' AND status = 'succeeded' ORDER BY id DESC`, order.id).find((p) => p.rest >= sum);
  if (!payment) throw new AppError(409, 'По заказу несколько платежей: возвращайте не больше суммы одного платежа');
  const double = order.paid_total - order.total;                       // лишняя оплата: товары остаются у покупателя
  const whole = sum === payment.amount;                                // возврат платежа целиком: чек ЮKassa создает сама
  picked ??= double > 0 && whole && sum <= double ? [] : pickLines(left, sum);
  if (!picked) throw new AppError(400, `Сумма не складывается из позиций заказа, а чек возврата состоит только из них. Осталось: ${left.map((l) => `${l.name} ${rub(l.price)}${l.qty > 1 ? ` x ${l.qty}` : ''}`).join(', ')}`);
  const request = { payment_id: payment.provider_id, amount: amount(sum), description: `Возврат по заказу ${order.number}`, ...(!whole && { receipt: receipt(order, picked, 'full_prepayment') }) };
  tx(() => {
    const at = now();
    const refundId = insert('refunds', { order_id: order.id, payment_id: payment.id, key: randomUUID(), request: JSON.stringify(request), amount: sum, items: JSON.stringify(picked.map(({ id: lineId, qty }) => ({ id: lineId, qty }))), status: 'queued', login: user?.login || null, created_at: at, updated_at: at });
    addEvent('order', order.id, 'refund', `Возврат ${rub(sum)}: ${picked.map((l) => `${l.name}${l.qty > 1 ? ` x ${l.qty}` : ''}`).join(', ') || 'лишняя оплата'}`, user?.login);
    enqueue('yookassa', 'refund', 'order', order.id, { key: refundId, payload: { refund: refundId } });
  });
  wake();
  return getOrder(order.id);
}

function applyRefund(row, remote) {
  tx(() => {
    const current = get('SELECT * FROM refunds WHERE id = ?', row.id);
    if (!['queued', 'pending'].includes(current.status)) return;
    const status = { succeeded: 'succeeded', canceled: 'failed' }[remote.status] || 'pending';
    const reason = REASONS[remote.cancellation_details?.reason] || remote.cancellation_details?.reason || '';
    update('refunds', row.id, { provider_id: remote.id, status, reason, updated_at: now() });
    if (status === 'pending') return;
    const order = recalc(row.order_id);
    addEvent('order', order.id, 'refund', status === 'succeeded' ? `Возвращено ${rub(row.amount)}` : `Возврат не прошел: ${reason || 'причина не указана'}`);
    if (status === 'succeeded') notify('refunded', 'order', order.id, { key: row.id });
    else notify('alert', 'order', order.id, { key: `refund-${row.id}`, payload: { text: `Возврат ${rub(row.amount)} не прошел` }, channels: ['email', 'telegram'] });
  });
}
// Возврат сделали в кабинете ЮKassa, а не в панели: записываем его, иначе заказ останется «оплаченным» и уйдет в доставку.
function adoptRefund(remote) {
  const payment = get(`SELECT * FROM payments WHERE provider = 'yookassa' AND provider_id = ?`, String(remote.payment_id)), sum = Math.round(Number(remote.amount?.value));
  if (!payment || remote.status !== 'succeeded' || !(sum > 0)) return false;
  return tx(() => {
    if (get('SELECT 1 x FROM refunds WHERE provider_id = ?', remote.id)) return true;
    // Наш возврат на ту же сумму еще отправляется: его запишет сама очередь.
    if (get(`SELECT 1 x FROM refunds WHERE payment_id = ? AND amount = ? AND provider_id IS NULL AND status = 'queued'`, payment.id, sum)) return false;
    const order = orderRow(payment.order_id), items = pickLines(linesLeft(order), sum) || [], at = now();
    const id = insert('refunds', { order_id: order.id, payment_id: payment.id, key: randomUUID(), request: '{}', amount: sum, items: JSON.stringify(items.map(({ id: lineId, qty }) => ({ id: lineId, qty }))), status: 'queued', created_at: at, updated_at: at });
    addEvent('order', order.id, 'refund', `Возврат ${rub(sum)} сделан в кабинете ЮKassa${items.length ? '' : ', состав возврата неизвестен'}`);
    applyRefund(get('SELECT * FROM refunds WHERE id = ?', id), remote);
    return true;
  });
}
export async function syncRefund(providerId) {
  const row = get('SELECT * FROM refunds WHERE provider_id = ?', String(providerId));
  if (row) update('refunds', row.id, { updated_at: now() });
  let remote;
  try { remote = await yookassa.getRefund(String(providerId)); } catch (e) {
    if (e.status === 404) return false;
    throw e;
  }
  if (row) applyRefund(row, remote); else if (!adoptRefund(remote)) return false;
  wake();
  return true;
}

/* ---------- задания очереди: возврат и второй чек ---------- */
export async function runJob(job) {
  const order = orderRow(job.entity_id);
  if (job.event === 'refund') {
    const row = get('SELECT * FROM refunds WHERE id = ?', json(job.payload).refund);
    if (!row || !['queued', 'pending'].includes(row.status)) return 'Возврат уже обработан';
    if (row.provider_id) { await syncRefund(row.provider_id); return 'Состояние обновлено'; }
    // ЮKassa помнит ключ сутки. Позже сначала ищем возврат у нее, чтобы не вернуть деньги дважды.
    let remote = null;
    if (Date.now() - Date.parse(row.created_at) > 23 * 60 * MINUTE) {
      const known = new Set(all('SELECT provider_id FROM refunds WHERE provider_id IS NOT NULL').map((r) => r.provider_id));
      const paymentId = get('SELECT provider_id FROM payments WHERE id = ?', row.payment_id).provider_id;
      remote = (await yookassa.listRefunds(paymentId)).find((r) => !known.has(r.id) && Number(r.amount?.value) === row.amount && Date.parse(r.created_at) >= Date.parse(row.created_at) - MINUTE) || null;
      if (!remote) { row.key = randomUUID(); update('refunds', row.id, { key: row.key, created_at: now() }); }
    }
    try {
      remote ??= await yookassa.call('refunds', { method: 'POST', key: row.key, body: json(row.request) });
    } catch (e) {
      if (e.rejected) { applyRefund(row, { id: null, status: 'canceled', cancellation_details: { reason: e.message.slice(0, 300) } }); e.reported = true; }
      throw e;
    }
    applyRefund(row, remote);
    return remote.status === 'succeeded' ? `Возвращено ${rub(row.amount)}` : 'Возврат принят, ждем подтверждения';
  }
  if (job.event === 'receipt') {
    const payment = get(`SELECT * FROM payments WHERE order_id = ? AND provider = 'yookassa' AND status = 'succeeded' ORDER BY id LIMIT 1`, order.id);
    const lines = linesLeft(order);
    if (!payment || !lines.length) return 'Чек не нужен: все возвращено';
    if (job.attempts && (await yookassa.listReceipts(payment.provider_id)).some((r) => r.items?.some((i) => i.payment_mode === 'full_payment'))) return 'Чек уже создан';
    const sum = lines.reduce((s, l) => s + l.price * l.qty, 0);
    // Возврат из кабинета ЮKassa мог быть на произвольную сумму. Состав чека тогда неизвестен, и верный чек выбьет только человек.
    const kept = order.paid_total - get(`SELECT coalesce(sum(amount), 0) n FROM refunds WHERE order_id = ? AND status IN ('queued', 'pending', 'succeeded')`, order.id).n;
    if (sum !== kept) throw new RemoteError(`Второй чек не отправлен: у покупателя осталось товаров на ${rub(sum)}, а оплачено ${rub(kept)}. Сделайте чек в кабинете ЮKassa`, { status: 422 });
    const r = await yookassa.call('receipts', { method: 'POST', key: `receipt-${order.token}`, body: { type: 'payment', payment_id: payment.provider_id, send: true, ...receipt(order, lines, 'full_payment'), settlements: [{ type: 'prepayment', amount: amount(sum) }] } });
    addEvent('order', order.id, 'payment', 'Отправлен второй чек: зачет предоплаты');
    return `Чек ${r.id}`;
  }
  return 'Неизвестное задание';
}

// Подстраховка на случай, если уведомление не дошло: незакрытые платежи и возвраты спрашиваем сами.
export async function pollPayments() {
  const old = new Date(Date.now() - MINUTE).toISOString();
  // Сбой на одном платеже не должен останавливать остальные.
  const each = async (sync, id) => { try { await sync(id); } catch (e) { console.error(`Опрос ЮKassa: ${e.message}`); } };
  for (const p of all(`SELECT provider_id FROM payments WHERE provider = 'yookassa' AND status = 'pending' AND updated_at < ? ORDER BY updated_at LIMIT 20`, old)) await each(syncPayment, p.provider_id);
  for (const r of all(`SELECT provider_id FROM refunds WHERE status = 'pending' AND provider_id IS NOT NULL AND updated_at < ? ORDER BY updated_at LIMIT 20`, old)) await each(syncRefund, r.provider_id);
}
