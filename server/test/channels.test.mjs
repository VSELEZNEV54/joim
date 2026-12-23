import assert from 'node:assert/strict';
import { test } from 'node:test';
import { api, calls, database, flush, jobs, lead, mails, order, panel, quiet, routes, smtpSettings, store, user } from './helpers.mjs';

const idOf = (r) => database.get('SELECT id FROM orders WHERE token = ?', r.body.order.token).id;
const newLead = async (patch) => (await api('POST', '/api/leads', lead(patch))).body.id;
const newOrder = async (patch) => idOf(await api('POST', '/api/orders', order({ payment: 'cod', ...patch })));
const off = () => ['telegram', 'bitrix24', 'amocrm'].forEach((id) => store(id, false, {}));
const to = (target) => calls.filter((c) => c.target.includes(target));

test('почта: заявки ждут настройки и уходят после нее, покупатель получает свое письмо', async () => {
  const l = await newLead({ name: 'Жанна', message: 'Нужен чек' }), o = await newOrder({ comment: 'Код домофона 12' });
  await flush();
  assert.equal(mails.length, 0);
  assert.match(panel.getLead(l).deliveries[0].response, /не настроено/);
  assert.throws(() => panel.saveIntegration('email', { enabled: true, settings: { ...smtpSettings, to: 'мимо' } }), { status: 400 });
  panel.saveIntegration('email', { enabled: true, settings: smtpSettings });
  await flush();
  assert.equal(mails.length, 3);
  const mine = mails.filter((m) => m.to[0] === 'manager@example.test');
  assert.ok(mine.some((m) => /Новая заявка № \d+: Вопрос/.test(m.text) && m.text.includes('Жанна') && m.text.includes('+7 (916) 123-45-67') && m.text.includes('Нужен чек')));
  assert.ok(mine.some((m) => /Новый заказ JM-\d+ на 8 094 ₽/.test(m.text) && m.text.includes('Код домофона 12')));
  const client = mails.find((m) => m.to[0] === 'ivan@example.test');
  assert.match(client.text, /принят/);
  assert.ok(!client.text.includes('Код домофона'));
  assert.equal(panel.getLead(l).deliveries[0].status, 'ok');
  assert.equal(o > 0, true);
});

test('Telegram: без личных данных, пока их явно не включили', async () => {
  routes.set('POST api.telegram.org/bot[^/]+/sendMessage', () => ({ ok: true, result: { message_id: 7 } }));
  const token = `123456789:${'A'.repeat(35)}`;
  store('telegram', true, { token, chatId: '-100123' });
  await newLead({ phone: '+79163330001', name: 'Секретная', message: 'Мой адрес: Ленина 5', email: 'tajna@example.test' });
  await newOrder({ phone: '+79163330002', address: 'Арбат 7', comment: 'Тайна' });
  await flush();
  const texts = to('api.telegram.org').map((c) => c.body.text).join('\n');
  for (const secret of ['Секретная', '333', 'Ленина', 'tajna', 'Арбат', 'Тайна', 'Иван']) assert.ok(!texts.includes(secret), `в Telegram ушло: ${secret}`);
  assert.match(texts, /Новая заявка № \d+/);
  assert.match(texts, /ES-29/);
  store('telegram', true, { token, chatId: '-100123', personal: 'да' });
  await newLead({ phone: '+79163330003', name: '<b>Олег</b>' });
  await flush();
  assert.match(to('api.telegram.org').at(-1).body.text, /&lt;b&gt;Олег&lt;\/b&gt;/);
  assert.match(to('api.telegram.org').at(-1).body.text, /333-00-03/);
  off();
});

test('сбой сервиса: повторы с паузой, отказ сразу виден, менеджер узнает письмом, ручной повтор', quiet(async () => {
  store('telegram', true, { token: `1:${'A'.repeat(35)}`, chatId: '1' });
  let answer = { status: 502, body: {} };
  routes.set('POST api.telegram.org/bot[^/]+/sendMessage', () => answer);
  const id = await newLead({ phone: '+79163330004' });
  await flush();
  let [job] = jobs('telegram', 'lead', id);
  assert.deepEqual([job.status, job.attempts], ['pending', 1]);
  assert.ok(Date.parse(job.next_at) > Date.now() + 50_000);
  assert.ok(!job.response.includes('AAAA'), 'токен не попадает в журнал');
  answer = { status: 400, body: { ok: false, description: 'chat not found' } };
  await flush({ skipPauses: true });
  assert.equal(panel.getLead(id).deliveries.find((d) => d.integration === 'telegram').status, 'error');
  await flush();
  assert.ok(mails.some((m) => m.text.includes('Не дошло в Telegram') && m.text.includes('chat not found')));
  assert.equal(panel.listLeads().stats.failed, 1);
  answer = { ok: true, result: { message_id: 1 } };
  panel.retryDelivery(id, 'telegram', user);
  await flush();
  assert.equal(panel.getLead(id).deliveries.find((d) => d.integration === 'telegram').status, 'ok');
  assert.throws(() => panel.retryDelivery(id, 'telegram', user), { status: 409 });
  off();
}));

test('Битрикс24: лид, сделка с товарами, этапы, повтор без дублей, обратная связь', quiet(async () => {
  const deals = new Map(), P = 'joim.bitrix24.ru/rest';
  let drop = true, contacts = [];
  routes.set(`POST ${P}/api/1/abc/crm.lead.isenabled`, () => ({ result: { enabled: true } }));
  routes.set(`POST ${P}/api/1/abc/crm.lead.add`, () => ({ result: { id: 50 } }));
  routes.set(`POST ${P}/1/abc/crm.duplicate.findbycomm.json`, () => ({ result: contacts.length ? { CONTACT: contacts } : [] }));
  routes.set(`POST ${P}/api/1/abc/crm.contact.add`, () => { contacts = [9]; return { result: { id: 9 } }; });
  routes.set(`POST ${P}/api/1/abc/crm.deal.add`, (c) => { const id = 100 + deals.size; deals.set(id, { id, ...c.body.fields }); if (drop) { drop = false; return 'drop'; } return { result: { id } }; });
  routes.set(`POST ${P}/api/1/abc/crm.deal.list`, (c) => ({ result: { items: [...deals.values()].filter((d) => d.originId === c.body.filter[1][2]).map((d) => ({ id: d.id })) } }));
  routes.set(`POST ${P}/api/1/abc/crm.deal.productrow.replace`, () => ({ result: { items: [] } }));
  routes.set(`POST ${P}/api/1/abc/crm.deal.update`, (c) => { Object.assign(deals.get(c.body.id), c.body.fields); return { result: { result: true } }; });
  routes.set(`POST ${P}/api/1/abc/crm.deal.get`, (c) => ({ result: { item: deals.get(c.body.id) } }));
  routes.set(`POST ${P}/api/1/abc/crm.deal.timeline.comment.add`, () => ({ result: { id: 1 } }));
  store('bitrix24', true, { webhook: 'https://joim.bitrix24.ru/rest/1/abc/', stage_new: 'NEW', stage_shipped: 'EXECUTING', stage_canceled: 'LOSE', stage_paid: 'PAID', appToken: 'app-token-1' });

  await newLead({ phone: '+79163330005', utm: { utm_source: 'ya' } });
  await flush();
  const add = to('crm.lead.add')[0];
  assert.deepEqual([add.body.fields.phone[0].value, add.body.fields.utm, add.body.fields.originatorId], ['+79163330005', { source: 'ya' }, 'joim']);
  assert.ok(add.headers['idempotency-key']);

  const id = await newOrder({ phone: '+79163330006' });
  await flush();                                  // сделка создана, но ответ потерялся
  await flush({ skipPauses: true });
  assert.equal(deals.size, 1, 'повтор нашел прежнюю сделку');
  const deal = [...deals.values()][0];
  assert.deepEqual([deal.opportunity, deal.contactId, deal.stageId], [8094, 9, 'NEW']);
  assert.deepEqual(to('productrow.replace').at(-1).body.items.map((i) => [i.price, i.quantity]), [[7604, 1], [490, 1]]);

  panel.updateOrder(id, user, { status: 'shipped' });
  await flush();
  assert.equal(deal.stageId, 'EXECUTING');
  panel.updateOrder(id, user, { paid: true });
  await flush();
  assert.equal(deal.stageId, 'PAID');
  assert.equal(to('timeline.comment.add').length, 1);

  // Менеджер двигает сделку в CRM.
  const send = (token) => api('POST', '/api/hooks/bitrix24', new URLSearchParams({ event: 'ONCRMDEALUPDATE', 'data[FIELDS][ID]': String(deal.id), 'auth[application_token]': token }).toString(), { 'content-type': 'application/x-www-form-urlencoded' });
  assert.equal((await send('чужой')).status, 403);
  deal.stageId = 'LOSE';
  await send('app-token-1');
  await flush();
  assert.equal(panel.getOrder(id).status, 'shipped', 'оплаченный заказ из CRM не отменить');
  panel.updateOrder(id, user, { paid: false });
  await flush();
  deal.stageId = 'EXECUTING';
  await send('app-token-1');
  await flush();
  deal.stageId = 'LOSE';
  const updates = to('crm.deal.update').length;
  await send('app-token-1');
  await flush();
  assert.equal(panel.getOrder(id).status, 'canceled');
  assert.equal(to('crm.deal.update').length, updates, 'изменение не отправляется обратно в ту же CRM');
  off();
}));

test('amoCRM: сделка с контактом, прежний контакт, примечание, этап и обратная связь', async () => {
  const A = 'joim.amocrm.ru/api/v4', leads = new Map();
  let contacts = { status: 204 };
  routes.set(`GET ${A}/contacts`, () => contacts);
  routes.set(`POST ${A}/leads/complex`, (c) => { const id = 700 + leads.size; leads.set(id, { id, ...c.body[0] }); return [{ id, contact_id: 5 }]; });
  routes.set(`POST ${A}/leads/\\d+/notes`, () => ({ _embedded: { notes: [] } }));
  routes.set(`PATCH ${A}/leads/\\d+`, (c) => { Object.assign(leads.get(Number(c.target.split('/').pop())), c.body); return {}; });
  routes.set(`GET ${A}/leads/\\d+`, (c) => leads.get(Number(c.target.split('/').pop())));
  store('amocrm', true, { domain: 'joim.amocrm.ru', token: 'a.b.c', pipelineId: '10', stage_new: '1', stage_shipped: '2', stage_confirmed: '3', hookSecret: 'secret-secret-secret' });
  await newLead({ phone: '+79163330007', name: 'Лена' });
  await flush();
  const first = [...leads.values()][0];
  assert.equal(first._embedded.contacts[0].custom_fields_values[0].values[0].value, '+79163330007');
  contacts = { _embedded: { contacts: [{ id: 5, custom_fields_values: [{ field_code: 'PHONE', values: [{ value: '8 (916) 333-00-07' }] }] }] } };
  const id = await newOrder({ phone: '+79163330007' });
  await flush();
  const deal = [...leads.values()][1];
  assert.deepEqual([deal._embedded.contacts[0].id, deal.price, deal.status_id], [5, 8094, 1]);
  assert.match(to(`/leads/${deal.id}/notes`)[0].body[0].params.text, /Состав: .*ES-29/);
  panel.updateOrder(id, user, { status: 'shipped' });
  await flush();
  assert.equal(deal.status_id, 2);
  deal.status_id = 3;
  const send = (secret) => api('POST', `/api/hooks/amocrm/${secret}`, new URLSearchParams({ 'leads[status][0][id]': String(deal.id), 'leads[status][0][status_id]': '3' }).toString(), { 'content-type': 'application/x-www-form-urlencoded' });
  assert.equal((await send('wrong-wrong-wrong')).status, 403);
  await send('secret-secret-secret');
  await flush();
  assert.equal(panel.getOrder(id).status, 'confirmed');
  off();
});

test('СДЭК: отправление, номер, статусы, потерянный ответ не дает дубль', quiet(async () => {
  const parcels = new Map();
  let lose = true;
  routes.set('POST api.cdek.ru/v2/oauth/token', () => ({ access_token: 't', expires_in: 3600 }));
  routes.set('POST api.cdek.ru/v2/calculator/tariff', () => ({ delivery_sum: 500, period_min: 2, period_max: 2 }));
  routes.set('POST api.cdek.ru/v2/orders', (c) => { const uuid = `u-${parcels.size + 1}`; parcels.set(uuid, { uuid, body: c.body, statuses: [{ code: 'ACCEPTED', name: 'Принят', date_time: '2026-01-01T00:00:00Z' }] }); if (lose) { lose = false; return 'drop'; } return { entity: { uuid } }; });
  routes.set('GET api.cdek.ru/v2/orders', (c) => ({ entity: [...parcels.values()].find((p) => p.body.number === c.query.im_number) }));
  routes.set('GET api.cdek.ru/v2/orders/[^/]+', (c) => ({ entity: parcels.get(c.target.split('/').pop()), requests: [{ type: 'CREATE', state: 'SUCCESSFUL' }] }));
  store('cdek', true, { account: 'account12345', secret: 'secret12345', fromCity: '44', shipmentPoint: 'MSK1' });
  const id = await newOrder({ phone: '+79163330008', delivery: 'cdek', city_code: '270', address: 'Новосибирск', payment: 'manager' });
  assert.throws(() => panel.createShipment(id, user, {}), { status: 409, message: /пункта выдачи/ });
  assert.throws(() => panel.createShipment(id, user, { point: 'NSK1' }), { status: 409, message: /не оплачен/ });
  panel.updateOrder(id, user, { paid: true });
  assert.equal(panel.createShipment(id, user, {}).delivery.status_name, 'Оформляется');
  assert.throws(() => panel.createShipment(id, user, {}), { status: 409 });
  await flush();
  await flush({ skipPauses: true });
  assert.equal(parcels.size, 1);
  const parcel = parcels.get('u-1');
  assert.deepEqual([parcel.body.delivery_point, parcel.body.packages[0].weight, parcel.body.packages[0].items[0].payment.value], ['NSK1', 900, 0]);
  const { pollShipments } = await import('../src/shipping.mjs');
  const poll = async () => { database.run('UPDATE shipments SET checked_at = NULL'); await pollShipments(); };
  parcel.cdek_number = '1234567890';
  await poll();
  let o = panel.getOrder(id);
  assert.deepEqual([o.delivery.track, o.status], ['1234567890', 'new']);
  parcel.statuses.push({ code: 'RECEIVED_AT_SHIPMENT_WAREHOUSE', name: 'Принят на склад', date_time: '2026-01-02T00:00:00Z' });
  await poll();
  assert.equal(panel.getOrder(id).status, 'shipped');
  parcel.statuses.unshift({ code: 'DELIVERED', name: 'Вручен', date_time: '2026-01-05T00:00:00Z' });
  await poll();
  o = panel.getOrder(id);
  assert.deepEqual([o.status, o.delivery.status_name], ['delivered', 'Вручен']);
  await flush();
  assert.ok(mails.some((m) => m.text.includes('в пути') && m.text.includes('1234567890')));
}));

test('подключения: секреты скрыты, прежний секрет не затирается, проверка пишет понятную ошибку', quiet(async () => {
  const secret = `987654321:${'Z'.repeat(35)}`;
  panel.saveIntegration('telegram', { enabled: true, settings: { token: secret, chatId: '-500', personal: '', apiUrl: '' } });
  const shown = panel.listIntegrations().find((i) => i.id === 'telegram');
  assert.ok(!JSON.stringify(panel.listIntegrations()).includes(secret));
  panel.saveIntegration('telegram', { enabled: true, settings: { ...shown.settings, chatId: '-600' } });
  assert.equal(JSON.parse(database.get(`SELECT data FROM settings WHERE id = 'telegram'`).data).token, secret);
  routes.set('POST api.telegram.org/bot[^/]+/sendMessage', () => ({ status: 401, body: { ok: false, description: 'Unauthorized' } }));
  await assert.rejects(panel.testIntegration('telegram', {}), { status: 502, message: /Unauthorized/ });
  routes.set('GET api.telegram.org/bot[^/]+/getUpdates', () => ({ ok: true, result: [{ message: { chat: { id: -77, title: 'Заявки' } } }] }));
  assert.deepEqual(await panel.findTelegramChats({ token: shown.settings.token }), [{ id: '-77', title: 'Заявки' }]);
  assert.throws(() => panel.saveIntegration('yookassa', { enabled: true, settings: { shopId: '123456', secretKey: `test_${'a'.repeat(30)}` } }), { status: 400, message: /НДС/ });
  assert.throws(() => panel.saveIntegration('requisites', { enabled: true, settings: { vat: 'без НДС', account: '40802810400000000003', bik: '044525225', bank: 'Банк', corr: '30101810400000000225' } }), { status: 400, message: /расчетный счет/i });
  assert.throws(() => panel.saveIntegration('нет', {}), { status: 404 });
  assert.equal((await api('GET', '/api/health')).body.email, true);
}));
