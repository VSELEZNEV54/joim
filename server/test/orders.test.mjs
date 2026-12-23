import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { api, calls, database, order, overridesFile, panel, routes, store, user } from './helpers.mjs';

const idOf = (r) => database.get('SELECT id FROM orders WHERE token = ?', r.body.order.token).id;
const cash = (patch) => order({ payment: 'cod', ...patch });

test('сумму считает сервер, цену из браузера он не принимает', async () => {
  const r = await api('POST', '/api/orders', cash({ items: [{ id: 'es29', qty: 2, price: 1 }], total: 1 }));
  assert.equal(r.status, 201);
  const o = r.body.order;
  assert.equal(o.items_total, 7604 * 2);
  assert.equal(o.delivery_price, 0);           // от 15 000 бесплатно
  assert.equal(o.total, 15208);
  assert.match(o.number, /^JM-\d+$/);
  assert.equal(r.body.payment_url, null);
  assert.ok(!JSON.stringify(r.body).includes('916'), 'телефон наружу не отдается');
});

test('расчет корзины: порог бесплатной доставки, недоступный товар, способы оплаты', async () => {
  const q = (await api('POST', '/api/cart/quote', { items: [{ id: 'es19', qty: 1 }, { id: 'es99', qty: 1 }], delivery: 'courier' })).body;
  assert.deepEqual([q.items_total, q.delivery_price, q.total, q.until_free, q.final], [5837, 490, 6327, 15000 - 5837, true]);
  assert.equal(q.unavailable[0].id, 'es99');
  assert.deepEqual(q.payment.map((p) => p.id), ['cod', 'invoice', 'manager']);
  const post = (await api('POST', '/api/cart/quote', { items: [{ id: 'es19', qty: 4 }], delivery: 'post' })).body;
  assert.deepEqual([post.delivery_price, post.final], [null, false]);
  assert.ok(post.payment.some((p) => p.id === 'installments'));
  assert.ok(!q.delivery.some((d) => d.id === 'pickup'), 'самовывоза нет, пока на сайте нет пункта');
});

test('цена и наличие из панели важнее файла товаров', async () => {
  fs.writeFileSync(overridesFile, JSON.stringify({ es19: { price: 5990 }, pvc1: { status: 'soon' } }));
  const q = (await api('POST', '/api/cart/quote', { items: [{ id: 'es19', qty: 1 }, { id: 'pvc1', qty: 1 }] })).body;
  assert.equal(q.items_total, 5990);
  assert.equal(q.unavailable[0].id, 'pvc1');
  assert.equal((await api('POST', '/api/orders', cash({ items: [{ id: 'pvc1', qty: 1 }] }))).status, 409);
  fs.writeFileSync(overridesFile, '{ испорчен');
  const { error } = console; console.error = () => {};
  assert.equal((await api('POST', '/api/cart/quote', { items: [{ id: 'es19', qty: 1 }] })).body.items_total, 5990, 'битый файл не роняет корзину');
  console.error = error;
  fs.rmSync(overridesFile);
});

test('ошибки заказа называют поле', async () => {
  const bad = async (patch) => { const r = await api('POST', '/api/orders', cash(patch)); return [r.status, r.body.field]; };
  assert.deepEqual(await bad({ items: [] }), [400, 'items']);
  assert.deepEqual(await bad({ items: [{ id: 'es29', qty: 0 }] }), [400, 'items']);
  assert.deepEqual(await bad({ items: [{ id: 'es29', qty: 1.5 }] }), [400, 'items']);
  assert.deepEqual(await bad({ items: [{ id: 'es29', qty: 1 }, { id: 'es29', qty: 1 }] }), [400, 'items']);
  assert.deepEqual(await bad({ name: '' }), [400, 'name']);
  assert.deepEqual(await bad({ phone: '' }), [400, 'phone']);
  assert.deepEqual(await bad({ address: '' }), [400, 'address']);
  assert.deepEqual(await bad({ delivery: 'дрон' }), [400, 'delivery']);
  assert.deepEqual(await bad({ delivery: 'post' }), [400, 'payment']);
  assert.deepEqual(await bad({ payment: 'card' }), [400, 'payment']);
  assert.deepEqual(await bad({ payment: 'installments' }), [400, 'payment']);
  assert.deepEqual(await bad({ payment: 'invoice', company: 'ООО Парк', inn: '7707083894' }), [400, 'inn']);
  assert.deepEqual(await bad({ agree: '' }), [400, 'agree']);
});

test('повтор заказа не создает второй', async () => {
  const key = { 'idempotency-key': 'order-key-0001' };
  const a = await api('POST', '/api/orders', cash({ phone: '+79161110001' }), key), b = await api('POST', '/api/orders', cash({ phone: '+79161110001' }), key);
  assert.deepEqual([a.status, b.status], [201, 200]);
  assert.equal(a.body.order.token, b.body.order.token);
  const ip = { 'x-forwarded-for': '203.0.113.50' };
  const c = await api('POST', '/api/orders', cash({ phone: '+79161110002' }), ip), d = await api('POST', '/api/orders', cash({ phone: '+79161110002' }), ip);
  assert.equal(c.body.order.token, d.body.order.token);
  const other = await api('POST', '/api/orders', cash({ phone: '+79161110002' }));
  assert.notEqual(other.body.order.token, c.body.order.token, 'с чужого адреса чужой заказ не отдаем');
});

test('форма, как она сейчас на сайте: без оплаты и почты', async () => {
  const { email, payment, ...body } = order({ delivery: 'manager', address: '', phone: '+79161110003' });
  const r = await api('POST', '/api/orders', body);
  assert.equal(r.status, 201);
  assert.deepEqual([r.body.order.payment.method, r.body.order.delivery_price], ['manager', null]);
});

test('заказ по ссылке: чужой и неверный токен не подходят', async () => {
  assert.equal((await api('GET', '/api/orders/1')).status, 404);
  assert.equal((await api('GET', `/api/orders/${'0'.repeat(32)}`)).status, 404);
});

test('менеджер: цена доставки, статус, трек, наличные, отмена оплаченного', async () => {
  const id = idOf(await api('POST', '/api/orders', cash({ delivery: 'post', payment: 'manager', phone: '+79161110004' })));
  assert.throws(() => panel.updateOrder(id, user, { paid: true }), { status: 409 });
  let o = panel.updateOrder(String(id), user, { delivery_price: '350', note: 'Договорились' });
  assert.deepEqual([o.delivery_price, o.total, o.events[0].text], [350, 7954, 'Договорились']);
  assert.throws(() => panel.updateOrder(id, user, { delivery_price: -5 }), { status: 400 });
  o = panel.updateOrder(id, user, { status: 'shipped', track: 'RA123' });
  assert.deepEqual([o.status, o.delivery.track, o.delivery.track_url], ['shipped', 'RA123', '']);
  assert.equal(database.all(`SELECT * FROM outbox WHERE channel = 'customer' AND event = 'shipped' AND entity_id = ?`, id).length, 1);
  o = panel.updateOrder(id, user, { paid: true });
  assert.equal(o.payment.status, 'paid');
  assert.throws(() => panel.updateOrder(id, user, { status: 'canceled' }), { status: 409 });
  assert.throws(() => panel.updateOrder(id, user, { delivery_price: 100 }), { status: 409 });
  o = panel.updateOrder(id, user, { paid: false, status: 'canceled' });
  assert.deepEqual([o.status, o.payment.status], ['canceled', 'unpaid']);
  assert.throws(() => panel.refundOrder(id, user, { amount: 100 }), { status: 409 });
});

test('панель: список, поиск по номеру, сумма за месяц без отмененных, выгрузка', async () => {
  const list = panel.listOrders({ limit: '2' });
  assert.equal(list.items.length, 2);
  assert.equal(panel.listOrders({ q: list.items[0].number }).total, 1);
  assert.equal(list.stats.sum_month, database.get(`SELECT sum(total) n FROM orders WHERE status <> 'canceled'`).n);
  assert.ok(panel.exportOrdersCsv({ status: 'canceled' }).includes('Отменен'));
});

test('счет компании: сразу после заказа, один на сумму, PDF по ссылке', async () => {
  const body = cash({ payment: 'invoice', company: 'ООО «Автопарк»', inn: '7707083893', kpp: '770701001', phone: '+79161110005' });
  const early = await api('POST', '/api/orders', body);
  assert.equal(early.body.order.documents.length, 0);
  assert.throws(() => panel.issueInvoice(idOf(early), user), { status: 409, message: /реквизиты/ });
  store('requisites', true, { vat: '5', bank: 'ПАО Сбербанк, Москва', bik: '044525225', account: '40802810400000000001', corr: '30101810400000000225' });
  const r = await api('POST', '/api/orders', { ...body, phone: '+79161110006' });
  const [doc] = r.body.order.documents;
  assert.match(doc.title, /^Счет № \d+$/);
  const pdf = await api('GET', new URL(doc.url).pathname);
  assert.equal(pdf.headers['content-type'], 'application/pdf');
  assert.equal(pdf.raw.subarray(0, 5).toString(), '%PDF-');
  const id = idOf(r);
  panel.issueInvoice(id, user);
  assert.equal(database.get('SELECT count(*) n FROM invoices WHERE order_id = ?', id).n, 1);
  panel.updateOrder(id, user, { delivery_price: 0 });
  assert.equal(panel.getOrder(id).documents.length, 0, 'счет с прежней суммой снят');
  panel.issueInvoice(id, user);
  assert.equal(database.get(`SELECT amount FROM invoices WHERE order_id = ? AND status = 'issued'`, id).amount, 7604);
  if (process.env.SAVE_PDF) fs.writeFileSync(process.env.SAVE_PDF, (await api('GET', new URL(doc.url).pathname)).raw);
});

test('СДЭК: цена по городу, не ниже цены на сайте, сбой не мешает заказу', async () => {
  store('cdek', true, { account: 'account12345', secret: 'secret12345', fromCity: '44', shipmentPoint: 'MSK1' });
  routes.set('POST api.cdek.ru/v2/oauth/token', () => ({ access_token: 'tok', expires_in: 3600 }));
  routes.set('POST api.cdek.ru/v2/calculator/tariff', (c) => (c.body.to_location.code === 270 ? { delivery_sum: 512.4, period_min: 3, period_max: 5 } : c.body.to_location.code === 1 ? { delivery_sum: 200, period_min: 1, period_max: 1 } : { status: 500, body: {} }));
  routes.set('GET api.cdek.ru/v2/location/suggest/cities', () => [{ code: 270, full_name: 'Новосибирск, Россия' }]);
  routes.set('GET api.cdek.ru/v2/deliverypoints', () => [{ code: 'NSK1', type: 'PVZ', work_time: 'Пн-Пт', phones: [{ number: '+7' }], location: { address: 'Ленина 1', latitude: 1, longitude: 2 } }]);
  const quote = async (city_code) => (await api('POST', '/api/cart/quote', { items: [{ id: 'es29', qty: 1 }], delivery: 'cdek', city_code })).body;
  const q = await quote('270');
  assert.deepEqual([q.delivery_price, q.delivery.find((d) => d.id === 'cdek').days], [513, '3-5']);
  assert.equal((await quote('1')).delivery_price, 390);
  assert.equal(calls.filter((c) => c.target.endsWith('oauth/token')).length, 1, 'токен один на час');
  const { error } = console; console.error = () => {};
  const r = await api('POST', '/api/orders', order({ payment: 'manager', delivery: 'cdek', city_code: '999', address: 'Омск', phone: '+79161110007' }));
  console.error = error;
  assert.deepEqual([r.status, r.body.order.delivery_price], [201, null]);
  assert.deepEqual((await api('GET', '/api/delivery/cities?q=%D0%BD%D0%BE%D0%B2')).body.items, [{ code: 270, name: 'Новосибирск, Россия' }]);
  assert.equal((await api('GET', '/api/delivery/points?city=270')).body.items[0].code, 'NSK1');
});
