// Заказы из корзины: создание, статусы, правки менеджера, выдача для сайта и панели.
import { randomBytes } from 'node:crypto';
import { config } from './config.mjs';
import { packageOf, priceCart } from './catalog.mjs';
import { addEvent, all, get, insert, tx, update } from './db.mjs';
import { assertPayment, DELIVERY, deliveryOptions, PAYMENT } from './delivery.mjs';
import { buildFilter, csv, eventsOf, moscow, paging, periods, readContacts, readRequestId, readSource, withStatus } from './leads.mjs';
import { deliveries, enqueue, notify, retry, wake } from './outbox.mjs';
import { canInvoice } from './requisites.mjs';
import { trackUrl } from './services/cdek.mjs';
import { active } from './settings.mjs';
import { TITLES } from './titles.mjs';
import { AppError, formatPhone, hashOf, isEmail, isInn, json, line, now, rub, str } from './util.mjs';

export const ORDER_STATUSES = [
  { id: 'new', name: 'Новый' }, { id: 'confirmed', name: 'Подтвержден' }, { id: 'packing', name: 'Собирается' },
  { id: 'shipped', name: 'В доставке' }, { id: 'delivered', name: 'Получен' }, { id: 'canceled', name: 'Отменен' },
];
export const PAYMENT_STATUSES = {
  unpaid: 'Не оплачен', pending: 'Ждет оплаты', part_paid: 'Оплачен не полностью', paid: 'Оплачен', part_refunded: 'Возвращена часть', refunded: 'Деньги возвращены',
};
export const statusName = (id) => ORDER_STATUSES.find((s) => s.id === id)?.name || id;

export function orderRow(id) {
  const row = get('SELECT * FROM orders WHERE id = ?', Number(id) || 0);
  if (!row) throw new AppError(404, 'Заказ не найден');
  return row;
}
export function orderByToken(token) {
  const row = /^[a-f0-9]{32}$/.test(token || '') && get('SELECT * FROM orders WHERE token = ?', token);
  if (!row) throw new AppError(404, 'Заказ не найден');
  return row;
}
export const itemsOf = (id) => all('SELECT product_id, name, price, qty FROM order_items WHERE order_id = ? ORDER BY rowid', id);

/* ---------- создание ---------- */
function readCompany(body) {
  const company = { name: line(body.company, 200), inn: line(body.inn, 14).replace(/\D/g, ''), kpp: line(body.kpp, 12).replace(/\D/g, ''), address: line(body.company_address, 300) };
  if (body.payment !== 'invoice') return company.name || company.inn ? company : {};
  if (!company.name) throw new AppError(400, 'Укажите название компании', { field: 'company' });
  if (!isInn(company.inn)) throw new AppError(400, 'Проверьте ИНН: 10 цифр у компании, 12 у предпринимателя', { field: 'inn' });
  if (company.kpp && company.kpp.length !== 9) throw new AppError(400, 'КПП: 9 цифр', { field: 'kpp' });
  return company;
}

export async function createOrder(body, meta = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AppError(400, 'Пустой заказ');
  const requestId = readRequestId(body, meta);
  const hash = hashOf([Array.isArray(body.items) ? body.items.map((i) => `${typeof i?.id === 'string' ? i.id : ''}:${Number(i?.qty)}`).sort() : [],
    ...['name', 'phone', 'contact', 'email', 'address', 'city_code', 'point', 'delivery', 'payment', 'company', 'inn', 'kpp', 'company_address', 'comment'].map((k) => str(body[k], 2000))]);
  const done = requestId && get('SELECT * FROM orders WHERE request_id = ?', requestId);
  if (done?.content_hash === hash) return { order: done, created: false };
  if (line(body.website)) throw new AppError(400, 'Заказ не принят. Обновите страницу и попробуйте еще раз');

  const cart = priceCart(body.items);
  if (cart.unavailable.length) throw new AppError(409, `Нет в продаже: ${cart.unavailable.map((u) => u.name || u.id).join(', ')}. Уберите из корзины и оформите остальное`, { field: 'items', unavailable: cart.unavailable });
  const name = line(body.name, 120), { phone, email } = readContacts(body), source = readSource(body, meta);
  if (!name) throw new AppError(400, 'Напишите, как к вам обращаться', { field: 'name' });
  if (!phone) throw new AppError(400, 'Оставьте телефон для связи', { field: 'phone' });
  if (!source.consent) throw new AppError(400, 'Нужно согласие на обработку персональных данных', { field: 'agree' });

  const cityCode = line(body.city_code, 7), pointCode = line(body.point, 20), address = line(body.address, 400);
  const method = (await deliveryOptions(cart, { cityCode })).find((d) => d.id === (body.delivery || 'manager'));
  if (!method) throw new AppError(400, 'Выберите способ доставки', { field: 'delivery' });
  if (method.needs.includes('address') && !address) throw new AppError(400, 'Укажите город и адрес', { field: 'address' });
  const total = cart.items_total + (method.price ?? 0), payment = body.payment || 'manager';
  assertPayment(payment, total, method.id);
  if (payment === 'card' && !email) throw new AppError(400, 'Укажите почту: на нее придет чек', { field: 'email' });

  const order = tx(() => {
    // Двойное нажатие: тот же посетитель и ровно те же данные за две минуты. Второй проверкой по ключу ловим запросы, которые пришли одновременно.
    const twin = (requestId && get('SELECT * FROM orders WHERE request_id = ? AND content_hash = ?', requestId, hash))
      || get('SELECT * FROM orders WHERE content_hash = ? AND ip = ? AND created_at > ? ORDER BY id DESC LIMIT 1', hash, source.ip, new Date(Date.now() - 120e3).toISOString());
    if (twin) return { row: twin, created: false };
    // Тот же ключ, но другие данные: покупатель не дождался ответа, исправил поле и отправил снова. Сохраняем оба заказа и зовем менеджера.
    const prev = requestId && get('SELECT * FROM orders WHERE request_id = ?', requestId);
    if (prev) update('orders', prev.id, { request_id: null });
    const at = now();
    const id = insert('orders', {
      number: randomBytes(8).toString('hex'), token: randomBytes(16).toString('hex'), created_at: at, updated_at: at, name, phone_digits: phone, email,
      items_total: cart.items_total, delivery_price: method.price, total, delivery_method: method.id, address, city_code: cityCode, point_code: pointCode,
      payment_method: payment, company: JSON.stringify(readCompany(body)), comment: str(body.comment, 2000), ...source, request_id: requestId, content_hash: hash,
    });
    update('orders', id, { number: `JM-${1000 + id}` });
    for (const i of cart.items) insert('order_items', { order_id: id, product_id: i.id, name: i.name, price: i.price, qty: i.qty });
    addEvent('order', id, 'created', `Заказ с сайта на ${rub(total)}`);
    notify('created', 'order', id);
    if (prev) {
      const text = `Похоже на исправленный повтор заказа ${prev.number}: проверьте, не лишний ли он`;
      addEvent('order', id, 'alert', text);
      addEvent('order', prev.id, 'alert', `Покупатель изменил данные и оформил заказ JM-${1000 + id}`);
      notify('alert', 'order', id, { key: 'repeat', payload: { text }, channels: ['email', 'telegram'] });
    }
    if (email) enqueue('customer', 'created', 'order', id);
    return { row: orderRow(id), created: true };
  });
  if (order.created) wake();
  return { order: order.row, created: order.created };
}

/* ---------- оплата: состояние всегда считается по таблицам платежей и возвратов ---------- */
export function recalc(orderId) {
  const order = orderRow(orderId);
  const paid = get(`SELECT coalesce(sum(amount), 0) n, min(paid_at) at FROM payments WHERE order_id = ? AND status = 'succeeded'`, orderId);
  const refunded = get(`SELECT coalesce(sum(amount), 0) n FROM refunds WHERE order_id = ? AND status = 'succeeded'`, orderId).n;
  const waiting = get(`SELECT 1 x FROM payments WHERE order_id = ? AND status = 'pending' LIMIT 1`, orderId);
  const status = refunded && refunded >= paid.n ? 'refunded' : refunded ? 'part_refunded' : paid.n >= order.total && paid.n ? 'paid' : paid.n ? 'part_paid' : waiting ? 'pending' : 'unpaid';
  update('orders', orderId, { payment_status: status, paid_total: paid.n, refunded_total: refunded, paid_at: paid.at, updated_at: now() });
  return orderRow(orderId);
}
// Открытая оплата. Платеж без ответа банка (creating) через час не считается: ссылку на него никто не получил.
export const openPayment = (orderId) => get(`SELECT * FROM payments WHERE order_id = ? AND (status = 'pending' OR (status = 'creating' AND created_at > ?)) ORDER BY id DESC LIMIT 1`, orderId, new Date(Date.now() - 3600e3).toISOString());
export const isPayable = (o) => Boolean(active('yookassa')) && o.delivery_price !== null && o.status !== 'canceled' && ['unpaid', 'pending'].includes(o.payment_status) && ['card', 'manager'].includes(o.payment_method);
export const publicUrl = (path) => `${config.siteUrl}${path}`;
export const payUrl = (o) => (isPayable(o) && o.email ? publicUrl(`/api/orders/${o.token}/pay`) : '');

/* ---------- статусы ---------- */
// source: кто поменял (логин менеджера или id CRM). В CRM, из которой пришло изменение, его обратно не шлем.
export function setStatus(id, status, { login = null, source = '' } = {}) {
  const order = orderRow(id);
  if (!ORDER_STATUSES.some((s) => s.id === status)) throw new AppError(400, 'Нет такого статуса');
  if (order.status === status) return order;
  if (status === 'canceled' && order.paid_total > order.refunded_total) throw new AppError(409, 'Заказ оплачен. Сначала верните деньги, затем отменяйте заказ');
  return tx(() => {
    update('orders', id, { status, updated_at: now() });
    const event = addEvent('order', id, 'status', `Статус: ${statusName(status)}`, login || TITLES[source] || null);
    notify('status', 'order', id, { key: event, channels: ['bitrix24', 'amocrm'], except: source });
    tellShipped(orderRow(id));
    // Товар передан: по закону о кассах нужен второй чек, зачет предоплаты.
    if (status === 'delivered' && get(`SELECT 1 x FROM payments WHERE order_id = ? AND provider = 'yookassa' AND status = 'succeeded'`, id) && order.paid_total > order.refunded_total) enqueue('yookassa', 'receipt', 'order', id);
    return orderRow(id);
  });
}
export const tellShipped = (o) => { if (o.status === 'shipped' && o.track && o.email) enqueue('customer', 'shipped', 'order', o.id, { key: o.track }); };

export function updateOrder(id, user, patch = {}) {
  const order = orderRow(id), login = user?.login || null;
  tx(() => {
    const set = (fields, text) => { update('orders', order.id, { ...fields, updated_at: now() }); addEvent('order', order.id, 'edit', text, login); };
    if (patch.email !== undefined && line(patch.email, 254).toLowerCase() !== order.email) {
      const email = line(patch.email, 254).toLowerCase();
      if (email && !isEmail(email)) throw new AppError(400, 'Проверьте адрес почты');
      set({ email }, email ? `Почта покупателя: ${email}` : 'Почта покупателя удалена');
    }
    if (patch.address !== undefined && line(patch.address, 400) !== order.address) set({ address: line(patch.address, 400) }, `Адрес: ${line(patch.address, 400) || 'не указан'}`);
    if (patch.point !== undefined && line(patch.point, 20) !== order.point_code) set({ point_code: line(patch.point, 20) }, `Пункт СДЭК: ${line(patch.point, 20) || 'не указан'}`);
    if (patch.delivery_price !== undefined && patch.delivery_price !== '' && Number(patch.delivery_price) !== order.delivery_price) {
      const price = Number(patch.delivery_price);
      if (!Number.isInteger(price) || price < 0 || price > 100_000) throw new AppError(400, 'Цена доставки: целое число рублей');
      if (order.paid_total) throw new AppError(409, 'Заказ уже оплачен, сумму менять нельзя');
      if (openPayment(order.id)) throw new AppError(409, 'Покупатель открыл оплату по прежней сумме. Ссылка живет час: измените доставку после этого');
      set({ delivery_price: price, total: order.items_total + price }, `Доставка: ${price ? rub(price) : 'бесплатно'}, итого ${rub(order.items_total + price)}`);
      // Счет с прежней суммой больше не действует.
      for (const inv of all(`SELECT id FROM invoices WHERE order_id = ? AND status = 'issued'`, order.id)) update('invoices', inv.id, { status: 'void' });
      const fresh = orderRow(order.id);
      if (fresh.payment_method === 'card' && payUrl(fresh)) enqueue('customer', 'payable', 'order', order.id, { key: fresh.total });
      notify('status', 'order', order.id, { key: `price-${fresh.total}-${now()}`, channels: ['bitrix24', 'amocrm'] });
    }
    // Наличные и оплату по счету менеджер отмечает сам. Онлайн-оплату отмечает только ответ ЮKassa.
    if (typeof patch.paid === 'boolean') markManual(orderRow(order.id), patch.paid, login);
    if (patch.track !== undefined && line(patch.track, 60) !== order.track) {
      const track = line(patch.track, 60);
      set({ track }, track ? `Трек-номер: ${track}` : 'Трек-номер удален');
      tellShipped(orderRow(order.id));
    }
    if (patch.status) setStatus(order.id, patch.status, { login });
    const note = str(patch.note, 3000);
    if (note) { update('orders', order.id, { updated_at: now() }); addEvent('order', order.id, 'note', note, login); }
  });
  wake();
  return getOrder(order.id);
}
function markManual(order, paid, login) {
  const own = get(`SELECT * FROM payments WHERE order_id = ? AND provider = 'manual' AND status = 'succeeded'`, order.id);
  if (paid === Boolean(own)) return;
  if (!paid) { update('payments', own.id, { status: 'canceled', updated_at: now() }); recalc(order.id); addEvent('order', order.id, 'payment', 'Отметка об оплате снята', login); return; }
  if (order.paid_total) throw new AppError(409, 'Заказ уже оплачен');
  if (order.delivery_price === null) throw new AppError(409, 'Сначала укажите цену доставки');
  if (openPayment(order.id)) throw new AppError(409, 'Покупатель сейчас платит картой. Подождите час или ответа банка');
  const at = now();
  const id = insert('payments', { order_id: order.id, provider: 'manual', key: `manual-${order.id}-${at}`, amount: order.total, status: 'succeeded', created_at: at, updated_at: at, paid_at: at });
  recalc(order.id);
  addEvent('order', order.id, 'payment', `Оплата ${rub(order.total)} отмечена вручную`, login);
  notify('paid', 'order', order.id, { key: id });
}

/* ---------- выдача ---------- */
export function describeOrder(o) {
  const shipment = get('SELECT * FROM shipments WHERE order_id = ?', o.id);
  return {
    id: o.id, number: o.number, created_at: o.created_at, updated_at: o.updated_at, status: o.status, status_name: statusName(o.status),
    name: o.name, phone: formatPhone(o.phone_digits), phone_digits: o.phone_digits, email: o.email,
    items: itemsOf(o.id).map((i) => ({ id: i.product_id, name: i.name, price: i.price, qty: i.qty, sum: i.price * i.qty })),
    items_total: o.items_total, delivery_price: o.delivery_price, total: o.total,
    delivery: {
      method: o.delivery_method, method_name: DELIVERY[o.delivery_method] || o.delivery_method, address: [o.address, o.point_code && `пункт ${o.point_code}`].filter(Boolean).join(', '), point: o.point_code,
      status_name: shipment ? shipment.error || shipment.status_name || 'Оформляется' : '', track: o.track, track_url: o.track && o.delivery_method === 'cdek' ? trackUrl(o.track) : '',
    },
    payment: { method: o.payment_method, method_name: PAYMENT[o.payment_method] || o.payment_method, status: o.payment_status, status_name: PAYMENT_STATUSES[o.payment_status], url: payUrl(o), paid_at: o.paid_at, paid: o.paid_total, refunded: o.refunded_total },
    company: json(o.company), comment: o.comment, utm: json(o.utm), referrer: o.referrer, page: o.page,
    consent: o.consent && (o.consent === 'дано' ? 'дано при отправке' : `редакция от ${o.consent}`), marketing: o.marketing,
  };
}
export const invoiceOf = (orderId) => get(`SELECT * FROM invoices WHERE order_id = ? AND status = 'issued' ORDER BY id DESC LIMIT 1`, orderId);
export const documentsOf = (o) => { const inv = invoiceOf(o.id); return inv ? [{ title: `Счет № ${inv.id}`, url: publicUrl(`/api/orders/${o.token}/invoice.pdf`) }] : []; };

// Почему действие сейчас недоступно. Пустая строка: можно.
export function blockers(o) {
  const cdek = active('cdek'), shipment = get('SELECT status FROM shipments WHERE order_id = ?', o.id);
  return {
    invoice: o.status === 'canceled' ? 'Заказ отменен' : o.paid_total ? 'Заказ уже оплачен' : o.delivery_price === null ? 'Сначала укажите цену доставки' : !json(o.company).inn ? 'В заказе нет реквизитов компании' : canInvoice() ? '' : 'Заполните банковские реквизиты в разделе «Интеграции»',
    refund: !active('yookassa') ? 'ЮKassa не подключена' : get(`SELECT 1 x FROM refunds WHERE order_id = ? AND status IN ('queued', 'pending')`, o.id) ? 'Предыдущий возврат еще выполняется'
      : get(`SELECT 1 x FROM payments WHERE order_id = ? AND provider = 'yookassa' AND status = 'succeeded'`, o.id) && o.paid_total > o.refunded_total ? '' : 'Возвращать нечего: онлайн-оплаты по заказу нет',
    shipment: !cdek ? 'СДЭК не подключен' : o.delivery_method !== 'cdek' ? 'Доставка заказа не СДЭК' : o.status === 'canceled' ? 'Заказ отменен' : shipment && shipment.status !== 'failed' ? 'Отправление уже оформлено'
      : !cdek.shipmentPoint ? 'Укажите в настройках СДЭК пункт, куда сдаете посылки' : !o.point_code ? 'Укажите код пункта выдачи покупателя' : !['paid', 'part_refunded'].includes(o.payment_status) ? 'Заказ не оплачен'
        : packageOf(itemsOf(o.id).map((i) => ({ id: i.product_id, qty: i.qty }))) ? '' : 'Впишите вес и размеры коробок в server/packages.json',
  };
}
export function getOrder(id) {
  const o = orderRow(id), stop = blockers(o);
  return {
    ...describeOrder(o), ip: o.ip, user_agent: o.user_agent, events: eventsOf('order', o.id), deliveries: deliveries('order', o.id, TITLES), documents: documentsOf(o),
    actions: { invoice: !stop.invoice && !invoiceOf(o.id), refund: !stop.refund, shipment: !stop.shipment, edit_delivery: !o.paid_total, mark_paid: !o.paid_total && o.delivery_price !== null }, blockers: stop,
  };
}
// То, что видит покупатель по ссылке с токеном: без телефона, адреса и служебных полей.
export function publicOrder(o) {
  const d = describeOrder(o);
  return {
    number: d.number, token: o.token, created_at: d.created_at, status: d.status, status_name: d.status_name, items: d.items, items_total: d.items_total, delivery_price: d.delivery_price, total: d.total,
    delivery: { method: d.delivery.method, method_name: d.delivery.method_name, status_name: d.delivery.track ? d.delivery.status_name : '', track: d.delivery.track, track_url: d.delivery.track_url },
    payment: { method: d.payment.method, method_name: d.payment.method_name, status: d.payment.status, status_name: d.payment.status_name, can_pay: isPayable(o), needs_email: isPayable(o) && !o.email },
    documents: documentsOf(o),
  };
}

const ORDER_SEARCH = ['number', 'name', 'email', 'track'];
export function listOrders(query = {}) {
  const base = buildFilter({ ...query, kind: '' }, ORDER_SEARCH), filter = withStatus(base, query.status), p = periods();
  return {
    items: all(`SELECT * FROM orders${filter.sql} ORDER BY id DESC LIMIT ? OFFSET ?`, ...filter.args, ...paging(query)).map(describeOrder),
    total: get(`SELECT count(*) n FROM orders${filter.sql}`, ...filter.args).n,
    counts: Object.fromEntries(all(`SELECT status, count(*) n FROM orders${base.sql} GROUP BY status`, ...base.args).map((r) => [r.status, r.n])),
    stats: get(`SELECT count(*) FILTER (WHERE created_at >= ?) today, count(*) FILTER (WHERE created_at >= ?) week, count(*) total,
      coalesce(sum(total) FILTER (WHERE created_at >= ? AND status <> 'canceled'), 0) sum_month FROM orders`, p.today, p.week, p.month),
    statuses: ORDER_STATUSES,
  };
}
export function retryOrderDelivery(id, channel, user) {
  const o = orderRow(id);
  if (!retry('order', o.id, String(channel))) throw new AppError(409, 'Повторять нечего: ошибок отправки в этот сервис нет');
  addEvent('order', o.id, 'retry', `Повторная отправка: ${TITLES[channel] || channel}`, user?.login);
  return getOrder(o.id);
}
export function exportOrdersCsv(query = {}) {
  const filter = withStatus(buildFilter({ ...query, kind: '' }, ORDER_SEARCH), query.status);
  return csv(['Номер', 'Дата', 'Статус', 'Имя', 'Телефон', 'Почта', 'Состав', 'Товары, руб.', 'Доставка, руб.', 'Итого, руб.', 'Доставка', 'Адрес', 'Трек', 'Оплата', 'Состояние оплаты', 'Возвращено, руб.', 'Источник'],
    all(`SELECT * FROM orders${filter.sql} ORDER BY id DESC`, ...filter.args).map(describeOrder).map((o) => [
      o.number, moscow(o.created_at), o.status_name, o.name, o.phone, o.email, o.items.map((i) => `${i.name} x ${i.qty}`).join(', '), o.items_total, o.delivery_price ?? 'не рассчитана', o.total,
      o.delivery.method_name, o.delivery.address, o.delivery.track, o.payment.method_name, o.payment.status_name, o.payment.refunded, [o.utm.utm_source, o.utm.utm_campaign].filter(Boolean).join(' / ') || o.referrer]));
}
