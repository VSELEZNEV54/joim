import assert from 'node:assert/strict';
import { test } from 'node:test';
import { api, bank, calls, database, flush, hook, jobs, mockYookassa, order, paidOrder, panel, pickLines, pollPayments, quiet, routes, user } from './helpers.mjs';

mockYookassa();
const idOf = (r) => database.get('SELECT id FROM orders WHERE token = ?', r.body.order.token).id;
const created = () => calls.filter((c) => c.method === 'POST' && c.target.endsWith('/payments'));

test('заказ с оплатой картой: сумма, чек и ссылка', async () => {
  const r = await api('POST', '/api/orders', order());
  assert.equal(r.status, 201);
  assert.match(r.body.payment_url, /^https:\/\/bank\.example\.test\//);
  const { body, headers } = created().at(-1);
  assert.deepEqual(body.amount, { value: '8094.00', currency: 'RUB' });
  assert.equal(body.receipt.items.reduce((s, i) => s + i.quantity * Number(i.amount.value), 0), 8094);
  assert.deepEqual(body.receipt.items.map((i) => [i.payment_mode, i.payment_subject, i.vat_code]), [['full_prepayment', 'commodity', 1], ['full_prepayment', 'service', 1]]);
  assert.ok(headers['idempotence-key'].length <= 64);
  assert.match(body.confirmation.return_url, new RegExp(`order=${r.body.order.token}$`));
  const again = await api('POST', `/api/orders/${r.body.order.token}/pay`, {});
  assert.equal(again.body.payment_url, r.body.payment_url, 'свежая ссылка переиспользуется');
  const go = await api('GET', `/api/orders/${r.body.order.token}/pay`);
  assert.deepEqual([go.status, go.headers.location], [303, r.body.payment_url]);
});

test('уведомлению не верим на слово, оплата засчитывается один раз', async () => {
  const r = await api('POST', '/api/orders', order({ phone: '+79162220001' })), id = idOf(r), pay = r.body.payment_url.split('/').pop();
  await hook(pay);
  assert.equal(panel.getOrder(id).payment.status, 'pending', 'поддельное уведомление ничего не меняет');
  bank.payments.get(pay).status = 'succeeded';
  await Promise.all([hook(pay), hook(pay), hook(pay)]);
  const o = panel.getOrder(id);
  assert.deepEqual([o.payment.status, o.payment.paid, o.payment.url], ['paid', 8094, '']);
  assert.equal(o.events.filter((e) => e.text.startsWith('Оплачено')).length, 1);
  assert.equal(jobs('email', 'order', id).filter((j) => j.event === 'paid').length, 1);
  assert.equal((await api('POST', `/api/orders/${r.body.order.token}/pay`, {})).status, 409);
  assert.equal((await hook('чужой-платеж')).status, 200);
});

test('ответ банка потерялся: повтор идет с тем же ключом, второго платежа нет', quiet(async () => {
  bank.lose = 1;
  const before = bank.payments.size;
  const r = await api('POST', '/api/orders', order({ phone: '+79162220002' }));
  assert.equal(r.status, 201);
  assert.deepEqual([r.body.payment_url, Boolean(r.body.payment_error)], [null, true]);
  const again = await api('POST', `/api/orders/${r.body.order.token}/pay`, {});
  assert.equal(again.status, 200);
  assert.equal(bank.payments.size, before + 1);
}));

test('одновременные нажатия «Оплатить» дают один платеж', async () => {
  const r = await api('POST', '/api/orders', order({ phone: '+79162220003', payment: 'manager' }));
  const before = created().length;
  const urls = await Promise.all([1, 2, 3].map(() => api('POST', `/api/orders/${r.body.order.token}/pay`, {})));
  assert.equal(new Set(urls.map((u) => u.body.payment_url)).size, 1);
  assert.equal(created().length, before + 1);
});

test('оплата просит почту и ждет цену доставки', async () => {
  const { email, ...body } = order({ phone: '+79162220004', payment: 'manager' });
  const r = await api('POST', '/api/orders', body);
  assert.equal(r.body.order.payment.needs_email, true);
  assert.deepEqual((({ status, body: b }) => [status, b.field])(await api('POST', `/api/orders/${r.body.order.token}/pay`, {})), [400, 'email']);
  assert.equal((await api('POST', `/api/orders/${r.body.order.token}/pay`, { email: 'x@example.test' })).status, 200);
  const post = await api('POST', '/api/orders', order({ phone: '+79162220005', delivery: 'post' }));
  assert.deepEqual([post.body.payment_url, post.body.order.payment.can_pay], [null, false]);
  assert.equal((await api('POST', `/api/orders/${post.body.order.token}/pay`, {})).status, 409);
  const o = panel.updateOrder(idOf(post), user, { delivery_price: 320 });
  assert.match(o.payment.url, /\/pay$/);
  assert.equal(jobs('customer', 'order', o.id).filter((j) => j.event === 'payable').length, 1);
});

test('пока открыта оплата, сумму заказа не поменять', async () => {
  const r = await api('POST', '/api/orders', order({ phone: '+79162220006' }));
  assert.throws(() => panel.updateOrder(idOf(r), user, { delivery_price: 0 }), { status: 409 });
});

test('платеж не прошел: заказ снова можно оплатить', async () => {
  const r = await api('POST', '/api/orders', order({ phone: '+79162220007' })), id = idOf(r), pay = r.body.payment_url.split('/').pop();
  Object.assign(bank.payments.get(pay), { status: 'canceled', cancellation_details: { party: 'yoo_money', reason: 'expired_on_confirmation' } });
  await hook(pay, 'payment.canceled');
  const o = panel.getOrder(id);
  assert.deepEqual([o.payment.status, o.events[0].text], ['unpaid', 'Оплата не прошла: время на оплату вышло']);
  assert.notEqual((await api('POST', `/api/orders/${r.body.order.token}/pay`, {})).body.payment_url, r.body.payment_url);
});

test('уведомление не дошло: состояние узнаем опросом и при возврате на сайт', async () => {
  const r = await api('POST', '/api/orders', order({ phone: '+79162220008' })), pay = r.body.payment_url.split('/').pop();
  bank.payments.get(pay).status = 'succeeded';
  assert.equal((await api('GET', `/api/orders/${r.body.order.token}?refresh=1`)).body.order.payment.status, 'paid');
  const s = await api('POST', '/api/orders', order({ phone: '+79162220009' })), pay2 = s.body.payment_url.split('/').pop();
  bank.payments.get(pay2).status = 'succeeded';
  database.run(`UPDATE payments SET updated_at = '2026-01-01' WHERE provider_id = ?`, pay2);
  await pollPayments();
  assert.equal(panel.getOrder(idOf(s)).payment.status, 'paid');
});

test('оплачен отмененный заказ: менеджер получает тревогу', async () => {
  const r = await api('POST', '/api/orders', order({ phone: '+79162220010' })), id = idOf(r), pay = r.body.payment_url.split('/').pop();
  panel.updateOrder(id, user, { status: 'canceled' });
  bank.payments.get(pay).status = 'succeeded';
  await hook(pay);
  assert.ok(jobs('email', 'order', id).some((j) => j.event === 'alert'));
  assert.equal(panel.getOrder(id).payment.status, 'paid');
});

test('полный возврат: без своего чека, один раз, потом заказ можно отменить', async () => {
  const { id } = await paidOrder({ phone: '+79162220011' });
  assert.throws(() => panel.refundOrder(id, user, { amount: 9000 }), { status: 400 });
  panel.refundOrder(id, user, { amount: 8094 });
  assert.throws(() => panel.refundOrder(id, user, { amount: 8094 }), { status: 409 });
  await flush();
  const o = panel.getOrder(id);
  assert.deepEqual([o.payment.status, o.payment.refunded, o.actions.refund], ['refunded', 8094, false]);
  assert.equal(calls.filter((c) => c.method === 'POST' && c.target.endsWith('/refunds')).at(-1).body.receipt, undefined);
  assert.equal(panel.updateOrder(id, user, { status: 'canceled' }).status, 'canceled');
});

test('частичный возврат: сумма раскладывается на товары, второй возврат берет остаток', async () => {
  const { id } = await paidOrder({ phone: '+79162220012', items: [{ id: 'es19', qty: 1 }, { id: 'es29', qty: 1 }] });
  assert.throws(() => panel.refundOrder(id, user, { amount: 1000 }), { status: 400, message: /не складывается/ });
  panel.refundOrder(id, user, { amount: 5837 });
  await flush();
  let last = calls.filter((c) => c.method === 'POST' && c.target.endsWith('/refunds')).at(-1).body;
  assert.deepEqual(last.receipt.items.map((i) => [i.quantity, i.amount.value]), [[1, '5837.00']]);
  assert.equal(panel.getOrder(id).payment.status, 'part_refunded');
  assert.throws(() => panel.refundOrder(id, user, { amount: 5837 }), { status: 400 });
  panel.refundOrder(id, user, { amount: 7604 + 490 });
  await flush();
  assert.equal(panel.getOrder(id).payment.status, 'refunded');
});

test('ответ на возврат потерялся: деньги возвращаются один раз даже через двое суток', quiet(async () => {
  const { id } = await paidOrder({ phone: '+79162220013' });
  const before = bank.refunds.size;
  bank.lose = 2;
  panel.refundOrder(id, user, { amount: 8094 });
  await flush();
  await flush({ skipPauses: true });
  assert.equal(panel.getOrder(id).payment.status, 'paid');
  // Прошло больше суток: ЮKassa уже забыла ключ.
  bank.keys.clear();
  database.run(`UPDATE refunds SET created_at = ? WHERE order_id = ?`, new Date(Date.now() - 24 * 3600e3).toISOString(), id);
  await flush({ skipPauses: true });
  assert.equal(panel.getOrder(id).payment.status, 'refunded');
  assert.equal(bank.refunds.size, before + 1);
}));

test('банк отказал в возврате: заказ остается оплаченным, менеджер получает тревогу', quiet(async () => {
  const { id } = await paidOrder({ phone: '+79162220014' });
  const saved = routes.get('POST api.yookassa.ru/v3/refunds');
  routes.set('POST api.yookassa.ru/v3/refunds', () => ({ status: 400, body: { type: 'error', code: 'invalid_request', description: 'Not enough money' } }));
  panel.refundOrder(id, user, { amount: 8094 });
  await flush();
  routes.set('POST api.yookassa.ru/v3/refunds', saved);
  const o = panel.getOrder(id);
  assert.deepEqual([o.payment.status, o.actions.refund], ['paid', true]);
  assert.equal(jobs('email', 'order', id).filter((j) => ['alert', 'failed'].includes(j.event)).length, 1);
}));

test('заказ вручен: второй чек на то, что осталось у покупателя', async () => {
  const { id, pay } = await paidOrder({ phone: '+79162220015', items: [{ id: 'es19', qty: 1 }, { id: 'es29', qty: 1 }] });
  panel.refundOrder(id, user, { amount: 5837 });
  panel.updateOrder(id, user, { status: 'delivered' });
  await flush();
  const r = bank.receipts.at(-1);
  assert.deepEqual([r.type, r.payment_id, r.settlements[0].type, r.settlements[0].amount.value], ['payment', pay, 'prepayment', '8094.00']);
  assert.ok(r.items.every((i) => i.payment_mode === 'full_payment'));
  panel.updateOrder(id, user, { status: 'shipped' });
  panel.updateOrder(id, user, { status: 'delivered' });
  await flush();
  assert.equal(bank.receipts.filter((x) => x.payment_id === pay).length, 1, 'чек не дублируется');
});

test('раскладка суммы не зависает на больших заказах', () => {
  const lines = Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, price: 2 * (3000 + i * 7), qty: 99 }));
  const started = Date.now();
  assert.equal(pickLines(lines, 999_999), null);
  assert.ok(Date.now() - started < 2000);
  assert.deepEqual(pickLines([{ id: 'a', price: 7, qty: 3 }, { id: 'b', price: 5, qty: 2 }], 24).map((l) => l.qty), [2, 2]);
});
