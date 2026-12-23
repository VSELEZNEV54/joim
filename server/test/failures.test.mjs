// Сбои, которые уже находили при проверке: каждый закреплен тестом, чтобы не вернулся.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { SMTPServer } from 'smtp-server';
import { api, bank, database, flush, hook, jobs, lead, mockYookassa, order, paidOrder, panel, pollPayments, quiet, routes, smtpSettings, store, user, worker } from './helpers.mjs';

const { pollShipments } = await import('../src/shipping.mjs');
const idOf = (r) => database.get('SELECT id FROM orders WHERE token = ?', r.body.order.token).id;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ago = (minutes) => new Date(Date.now() - minutes * 60e3).toISOString();
const telegram = () => store('telegram', true, { token: `1:${'A'.repeat(35)}`, chatId: '1' });
const TG = 'POST api.telegram.org/bot[^/]+/sendMessage';

test('почта: временный отказ повторяется, окончательный виден в health и в Telegram', quiet(async () => {
  let code = 450;
  const strict = new SMTPServer({ authOptional: true, disabledCommands: ['STARTTLS', 'AUTH'], logger: false, onRcptTo: (a, _, done) => done(Object.assign(new Error('отказ'), { responseCode: code })) });
  await new Promise((r) => strict.listen(0, '127.0.0.1', r));
  store('email', true, { ...smtpSettings, port: String(strict.server.address().port) });
  const { id } = (await api('POST', '/api/leads', lead({ phone: '+79160000001' }))).body;
  await flush();
  assert.deepEqual([jobs('email', 'lead', id)[0].status, jobs('email', 'lead', id)[0].attempts], ['pending', 1]);
  code = 550;
  telegram();
  const texts = [];
  routes.set(TG, (c) => { texts.push(c.body.text); return { ok: true, result: { message_id: 1 } }; });
  for (let i = 0; i < 12; i++) await flush({ skipPauses: true });
  assert.deepEqual([jobs('email', 'lead', id)[0].status, jobs('email', 'lead', id)[0].attempts], ['error', 10]);
  assert.ok(texts.some((t) => /Не дошло/.test(t)));
  assert.equal((await api('GET', '/api/health')).body.queue, 'failed');
  store('telegram', false, {});
  store('email', true, smtpSettings);
  panel.retryDelivery(id, 'email', user);
  await flush({ skipPauses: true });
  assert.equal(jobs('email', 'lead', id)[0].status, 'ok');
  await new Promise((r) => strict.close(r));
}));

test('ЮKassa: чужой платеж не останавливает опрос и не держит заказ', quiet(async () => {
  mockYookassa();
  const a = await api('POST', '/api/orders', order({ phone: '+79160000002' })), b = await api('POST', '/api/orders', order({ phone: '+79160000003' }));
  const [pa, pb] = [a, b].map((r) => r.body.payment_url.split('/').pop());
  bank.payments.delete(pa);
  bank.payments.get(pb).status = 'succeeded';
  database.run('UPDATE payments SET updated_at = ? WHERE provider_id = ?', '2026-01-01', pa);
  database.run('UPDATE payments SET updated_at = ? WHERE provider_id = ?', '2026-01-02', pb);
  await pollPayments();
  assert.equal(panel.getOrder(idOf(b)).payment.status, 'paid');
  assert.equal(panel.getOrder(idOf(a)).payment.status, 'unpaid');
  const again = await api('POST', `/api/orders/${a.body.order.token}/pay`, {});
  assert.equal(again.status, 200);
  assert.notEqual(again.body.payment_url, a.body.payment_url);
}));

test('ЮKassa: банк лежит, ссылке почти час: ответ 502, а не 500', quiet(async () => {
  const r = await api('POST', '/api/orders', order({ phone: '+79160000004' })), key = 'GET api.yookassa.ru/v3/payments/[^/]+', saved = routes.get(key);
  database.run('UPDATE payments SET created_at = ? WHERE order_id = ?', ago(55), idOf(r));
  routes.set(key, () => ({ status: 503, body: {} }));
  assert.equal((await api('POST', `/api/orders/${r.body.order.token}/pay`, {})).status, 502);
  routes.set(key, saved);
}));

test('ЮKassa: платеж без ответа не держит заказ дольше часа, старый ключ не возвращает мертвую ссылку', quiet(async () => {
  const key = 'POST api.yookassa.ru/v3/payments', saved = routes.get(key);
  routes.set(key, () => ({ status: 500, body: {} }));
  const a = idOf(await api('POST', '/api/orders', order({ phone: '+79160000005' })));
  routes.set(key, saved);
  assert.throws(() => panel.updateOrder(a, user, { paid: true }), { status: 409 });
  database.run('UPDATE payments SET created_at = ? WHERE order_id = ?', ago(61), a);
  panel.updateOrder(a, user, { paid: true });
  assert.equal(panel.getOrder(a).payment.status, 'paid');

  bank.lose = 1;
  const b = await api('POST', '/api/orders', order({ phone: '+79160000006' })), dead = [...bank.payments.keys()].at(-1);
  bank.payments.get(dead).status = 'canceled';
  database.run('UPDATE payments SET created_at = ? WHERE order_id = ?', ago(120), idOf(b));
  assert.ok(!(await api('POST', `/api/orders/${b.body.order.token}/pay`, {})).body.payment_url.endsWith(`/${dead}`));
}));

test('ЮKassa: возврат из личного кабинета попадает в заказ один раз', async () => {
  const o = await paidOrder({ phone: '+79160000007' }), before = bank.receipts.length;
  bank.refunds.set('cab-1', { id: 'cab-1', status: 'succeeded', amount: { value: '8094.00' }, payment_id: o.pay, created_at: new Date().toISOString() });
  await hook('cab-1', 'refund.succeeded');
  await hook('cab-1', 'refund.succeeded');
  assert.deepEqual([panel.getOrder(o.id).payment.status, panel.getOrder(o.id).payment.refunded], ['refunded', 8094]);
  panel.updateOrder(o.id, user, { status: 'canceled' });
  await flush();
  assert.equal(bank.receipts.length, before, 'второй чек на возвращенные деньги не уходит');
});

test('ЮKassa: возврат из кабинета на произвольную сумму: неверный чек не уходит, менеджер узнает', quiet(async () => {
  const o = await paidOrder({ phone: '+79160000021' }), before = bank.receipts.length;
  bank.refunds.set('cab-2', { id: 'cab-2', status: 'succeeded', amount: { value: '1000.00' }, payment_id: o.pay, created_at: new Date().toISOString() });
  await hook('cab-2', 'refund.succeeded');
  assert.equal(panel.getOrder(o.id).payment.status, 'part_refunded');
  panel.updateOrder(o.id, user, { status: 'delivered' });
  await flush();
  assert.equal(bank.receipts.length, before);
  assert.ok(jobs('email', 'order', o.id).some((j) => j.event === 'failed' && j.payload.includes('Второй чек не отправлен')));
}));

test('возврат из панели и уведомление о нем одновременно: одна запись', async () => {
  const o = await paidOrder({ phone: '+79160000008' }), key = 'POST api.yookassa.ru/v3/refunds', saved = routes.get(key);
  routes.set(key, async (c) => { const r = await saved(c); await hook(r.id, 'refund.succeeded'); return r; });
  panel.refundOrder(o.id, user, { amount: 8094 });
  await flush();
  routes.set(key, saved);
  assert.equal(panel.getOrder(o.id).payment.refunded, 8094);
  assert.equal(database.get('SELECT count(*) n FROM refunds WHERE order_id = ?', o.id).n, 1);
});

test('исправленная повторная отправка не теряется, точный повтор не двоится', async () => {
  const ip = { 'x-forwarded-for': '10.9.9.9' }, base = { phone: '+79160000009', payment: 'cod' };
  const one = await api('POST', '/api/orders', order({ ...base, request_id: 'form-key-0001' }), ip), same = await api('POST', '/api/orders', order({ ...base, request_id: 'form-key-0001' }), ip);
  assert.equal(same.body.order.number, one.body.order.number);
  const fixed = await api('POST', '/api/orders', order({ ...base, request_id: 'form-key-0001', address: 'Москва, Арбат 7', items: [{ id: 'es29', qty: 2 }] }), ip);
  assert.notEqual(fixed.body.order.number, one.body.order.number);
  assert.deepEqual([panel.getOrder(idOf(fixed)).delivery.address, fixed.body.order.items[0].qty], ['Москва, Арбат 7', 2]);
  assert.ok(panel.getOrder(idOf(fixed)).events.some((e) => e.text.includes(one.body.order.number)));
  const gift = await api('POST', '/api/orders', order({ ...base, address: 'Казань, подарок' }), ip);
  assert.equal(new Set([one, fixed, gift].map((r) => r.body.order.number)).size, 3);
  const l1 = (await api('POST', '/api/leads', lead({ phone: '+79160000010', request_id: 'lead-key-0001' }))).body.id, l2 = (await api('POST', '/api/leads', lead({ phone: '+79160000011', request_id: 'lead-key-0001' }))).body.id;
  assert.notEqual(l1, l2);
});

function bitrix(stages) {
  const deals = new Map(), P = 'joim.bitrix24.ru/rest';
  routes.set(`POST ${P}/1/abc/crm.duplicate.findbycomm.json`, () => ({ result: { CONTACT: [9] } }));
  routes.set(`POST ${P}/api/1/abc/crm.deal.add`, (c) => { const id = Math.floor(Math.random() * 1e9); deals.set(id, { id, stageId: 'NEW', ...c.body.fields }); return { result: { id } }; });
  routes.set(`POST ${P}/api/1/abc/crm.deal.productrow.replace`, () => ({ result: { items: [] } }));
  routes.set(`POST ${P}/api/1/abc/crm.deal.update`, (c) => { Object.assign(deals.get(c.body.id), c.body.fields); return { result: { result: true } }; });
  routes.set(`POST ${P}/api/1/abc/crm.deal.get`, (c) => ({ result: { item: deals.get(c.body.id) } }));
  store('bitrix24', true, { webhook: 'https://joim.bitrix24.ru/rest/1/abc/', appToken: 'app-token-1', ...stages });
  const echo = (id) => api('POST', '/api/hooks/bitrix24', new URLSearchParams({ event: 'ONCRMDEALUPDATE', 'data[FIELDS][ID]': String(id), 'auth[application_token]': 'app-token-1' }).toString(), { 'content-type': 'application/x-www-form-urlencoded' });
  return { deals, echo };
}
test('CRM: эхо собственной правки не откатывает статус, ход менеджера в CRM проходит', async () => {
  store('yookassa', false, {});
  // Этапы заданы не все, а «Собирается» и «В доставке» ведут на один.
  const { deals, echo } = bitrix({ stage_new: 'NEW', stage_confirmed: 'C', stage_packing: 'W', stage_shipped: 'W' });
  const id = idOf(await api('POST', '/api/orders', order({ phone: '+79160000012', payment: 'cod' })));
  await flush();
  const [deal] = deals.values();
  for (const status of ['confirmed', 'packing', 'shipped', 'canceled']) {
    panel.updateOrder(id, user, { status });
    await flush(); await echo(deal.id); await flush();
    assert.equal(panel.getOrder(id).status, status);
  }
  deal.stageId = 'C';
  await echo(deal.id); await flush();
  assert.equal(panel.getOrder(id).status, 'confirmed');
  await echo(deal.id);                                        // уведомление уже в очереди, а менеджер нажал следующую кнопку
  panel.updateOrder(id, user, { status: 'packing' });
  await flush(); await flush();
  assert.deepEqual([panel.getOrder(id).status, deal.stageId], ['packing', 'W']);
  store('bitrix24', false, {});
});

test('amoCRM: сбой на примечании и остановка посреди отправки: текст дошел, сделка одна', quiet(async () => {
  const A = 'joim.amocrm.ru/api/v4', made = [], notes = [];
  let fail = true;
  routes.set(`GET ${A}/contacts`, () => ({ status: 204 }));
  routes.set(`GET ${A}/leads`, (c) => ({ _embedded: { leads: made.filter((l) => l.name === c.query.query) } }));
  routes.set(`POST ${A}/leads/complex`, (c) => { const id = 700 + made.length; made.push({ id, ...c.body[0] }); return [{ id }]; });
  routes.set(`POST ${A}/leads/\\d+/notes`, (c) => { if (fail) { fail = false; return { status: 429, body: {} }; } notes.push(c.body[0].params.text); return { _embedded: { notes: [] } }; });
  store('amocrm', true, { domain: 'joim.amocrm.ru', token: 'a.b.c' });
  const { id } = (await api('POST', '/api/leads', lead({ phone: '+79160000013', message: 'Важный вопрос' }))).body;
  await flush(); await flush({ skipPauses: true });
  assert.deepEqual([made.length, notes.length, notes[0]?.includes('Важный вопрос')], [1, 1, true]);
  // Процесс убили после ответа amoCRM, но до записи связи.
  database.run(`DELETE FROM crm_links WHERE entity = 'lead' AND entity_id = ?`, id);
  database.run(`UPDATE outbox SET status = 'sending', attempts = 0 WHERE channel = 'amocrm' AND entity = 'lead' AND entity_id = ?`, id);
  worker.startWorker(); await sleep(400); await worker.stopWorker(); worker.resumeWorker();
  assert.deepEqual([made.length, jobs('amocrm', 'lead', id)[0].status], [1, 'ok']);
  store('amocrm', false, {});
}));

test('зависший Telegram не держит почту', quiet(async () => {
  telegram();
  let open; const gate = new Promise((r) => { open = r; });
  routes.set(TG, async () => { await gate; return { ok: true, result: { message_id: 1 } }; });
  await api('POST', '/api/leads', lead({ phone: '+79160000014' }));
  const first = worker.tick();
  await sleep(100);
  const { id } = (await api('POST', '/api/leads', lead({ phone: '+79160000015' }))).body, second = worker.tick();
  for (let i = 0; i < 40 && jobs('email', 'lead', id)[0].status !== 'ok'; i++) await sleep(25);
  assert.equal(jobs('email', 'lead', id)[0].status, 'ok');
  open(); await Promise.all([first, second]); await flush();
}));

test('заявку удалили во время отправки: уведомление следующей не пропадает', async () => {
  let open, sent = 0; const gate = new Promise((r) => { open = r; });
  routes.set(TG, async () => { if (++sent === 1) await gate; return { ok: true, result: { message_id: sent } }; });
  store('email', false, {});
  const a = (await api('POST', '/api/leads', lead({ phone: '+79160000016' }))).body.id, running = worker.tick();
  await sleep(100);
  panel.deleteLead(a);
  const b = (await api('POST', '/api/leads', lead({ phone: '+79160000017' }))).body.id;
  open(); await running; await flush();
  assert.deepEqual([sent, jobs('telegram', 'lead', b)[0].status], [2, 'ok']);
  store('telegram', false, {}); store('email', true, smtpSettings);
});

test('СДЭК: пропавшее отправление не держит остальные, письмо с треком уходит и после ручного статуса', quiet(async () => {
  routes.set('POST api.cdek.ru/v2/oauth/token', () => ({ access_token: 't', expires_in: 3600 }));
  routes.set('GET api.cdek.ru/v2/orders/good', () => ({ entity: { cdek_number: '777', statuses: [{ code: 'CREATED', name: 'Создан', date_time: '2026-01-05T00:00:00+0000' }] } }));
  store('cdek', true, { account: 'account12345', secret: 'secret12345', fromCity: '44', shipmentPoint: 'MSK1' });
  const [a, b] = [idOf(await api('POST', '/api/orders', order({ phone: '+79160000018', payment: 'cod' }))), idOf(await api('POST', '/api/orders', order({ phone: '+79160000019', payment: 'cod' })))];
  for (const [id, uuid] of [[a, 'gone'], [b, 'good']]) database.insert('shipments', { order_id: id, uuid, status: 'CREATED', created_at: '2026-01-01', updated_at: '2026-01-01' });
  panel.updateOrder(b, user, { status: 'shipped' });
  await pollShipments();
  assert.equal(panel.getOrder(b).delivery.track, '777');
  assert.equal(jobs('customer', 'order', b).filter((j) => j.event === 'shipped').length, 1);
}));

test('странный ввод не роняет запросы', async () => {
  assert.equal((await api('POST', '/api/orders', order({ phone: '+79160000020', items: [{ id: { a: 1 }, qty: 1 }] }))).status, 409);
  assert.equal((await api('POST', '/api/hooks/yookassa', { event: { a: 1 }, object: 5 })).status, 200);
  for (const q of [{ from: '2026-99-99' }, { limit: 1.5, offset: 2.5 }, { limit: 'x', offset: -1 }, { offset: 1e300 }]) { panel.listLeads(q); panel.listOrders(q); }
});

/* ---------- база ---------- */
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'joim-db-'));
const child = (dir, code) => new Promise((done) => {
  const p = spawn(process.execPath, ['--input-type=module', '-e', `const db = await import(${JSON.stringify(new URL('../src/db.mjs', import.meta.url).href)}); ${code}`], { env: { ...process.env, SHOP_DATA: dir } });
  let err = ''; p.stderr.on('data', (c) => { err += c; }); p.on('exit', (exit, signal) => done({ exit, signal, err }));
});
test('база: два процесса открывают ее вместе, и новую, и после аварийной остановки', async () => {
  await Promise.all(Array.from({ length: 5 }, async () => {
    const dir = tmp(), open = () => Promise.all([child(dir, 'db.kv.set("a", 1)'), child(dir, 'db.kv.set("b", 1)')]);
    const results = await open();
    await child(dir, 'for (let i = 0; i < 300; i++) db.kv.set("k" + i, "x".repeat(400)); process.kill(process.pid, "SIGKILL")');
    results.push(...await open());
    assert.deepEqual(results.map((r) => r.exit), [0, 0, 0, 0], results.map((r) => r.err).join('\n'));
    fs.rmSync(dir, { recursive: true, force: true });
  }));
});
test('база прежней версии обновляется без потери очереди', async () => {
  const dir = tmp(), file = path.join(dir, 'shop.db');
  assert.equal((await child(dir, '')).exit, 0);
  const old = new DatabaseSync(file);
  // Возвращаем структуру первого шага.
  old.exec(`DROP INDEX leads_hash; DROP INDEX orders_hash; ALTER TABLE leads DROP COLUMN content_hash; ALTER TABLE orders DROP COLUMN content_hash; ALTER TABLE crm_links DROP COLUMN stage; ALTER TABLE crm_links DROP COLUMN ready;
    INSERT INTO outbox (channel, event, entity, entity_id, key, next_at, created_at, updated_at) VALUES ('email', 'created', 'lead', 1, 'k', '2026-01-01', '2026-01-01', '2026-01-01'); PRAGMA user_version = 1;`);
  old.close();
  assert.equal((await child(dir, '')).exit, 0);
  const db = new DatabaseSync(file);
  assert.deepEqual([db.prepare('PRAGMA user_version').get().user_version, db.prepare('SELECT key FROM outbox').get().key], [2, 'k']);
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
