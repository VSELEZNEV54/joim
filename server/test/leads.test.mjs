import assert from 'node:assert/strict';
import { test } from 'node:test';
import { api, database, jobs, lead, panel, user } from './helpers.mjs';

test('заявка сохраняется со всеми полями, источником и редакцией согласия', async () => {
  const r = await api('POST', '/api/leads', lead({ utm: { utm_source: 'yandex', utm_campaign: 'зима' }, referrer: 'https://ya.ru/', topic: 'Гарантия' }));
  assert.equal(r.status, 201);
  const l = panel.getLead(String(r.body.id));
  assert.equal(l.phone, '+7 (916) 123-45-67');
  assert.equal(l.consent, 'редакция от 22 декабря 2026 года');
  assert.match(l.product_name, /ES-19/);
  assert.deepEqual(l.fields, [{ label: 'Тема', value: 'Гарантия' }]);
  assert.equal(l.utm.utm_source, 'yandex');
  assert.equal(l.kind, 'question');
  assert.match(l.ip, /^10\.0\./);
});

test('поле contact принимает телефон или почту, виды заявок определяются по полям', async () => {
  const make = async (patch) => panel.getLead((await api('POST', '/api/leads', { name: 'Олег', agree: 'on', ...patch })).body.id);
  assert.equal((await make({ contact: 'OLEG@Example.test', message: 'Вопрос' })).email, 'oleg@example.test');
  assert.equal((await make({ contact: '8 916 222 33 44', product: 'es2' })).kind, 'notify');
  assert.equal((await make({ phone: '+79162223345', qty: '50 штук', company: 'ООО Парк' })).kind, 'opt');
  assert.equal((await make({ phone: '+79162223346', when: 'Сейчас' })).kind, 'call');
  assert.equal((await make({ phone: '+375 29 123-45-67', message: 'Минск' })).phone_digits, '375291234567');
});

test('ошибки называют поле', async () => {
  const bad = async (patch) => { const r = await api('POST', '/api/leads', lead(patch)); return [r.status, r.body.field]; };
  assert.deepEqual(await bad({ phone: '12345' }), [400, 'phone']);
  assert.deepEqual(await bad({ phone: '', email: '' }), [400, 'phone']);
  assert.deepEqual(await bad({ phone: '', contact: 'не почта' }), [400, 'contact']);
  assert.deepEqual(await bad({ email: 'a@b' }), [400, 'email']);
  assert.deepEqual(await bad({ agree: '' }), [400, 'agree']);
  assert.equal((await api('POST', '/api/leads', '{', { 'content-type': 'application/json' })).status, 400);
  assert.equal((await api('POST', '/api/leads', 'null', { 'content-type': 'application/json' })).status, 400);
});

test('двойное нажатие и повтор с ключом не создают вторую заявку', async () => {
  const body = lead({ phone: '+79165550001' });
  const [a, b] = [await api('POST', '/api/leads', body), await api('POST', '/api/leads', body)];
  assert.equal(b.body.id, a.body.id);
  const key = { 'idempotency-key': 'a1b2c3d4-0001' };
  const c = await api('POST', '/api/leads', lead({ phone: '+79165550002' }), key), d = await api('POST', '/api/leads', lead({ phone: '+79165550002' }), key);
  assert.equal(c.body.id, d.body.id);
});

test('письмо менеджеру встает в очередь, даже когда почта не настроена', async () => {
  const { body } = await api('POST', '/api/leads', lead({ phone: '+79165550003' }));
  assert.equal(jobs('email', 'lead', body.id).length, 1);
  assert.equal(jobs('telegram', 'lead', body.id).length, 0);
});

test('скрытое поле: заявка со статусом «Спам» и без уведомлений', async () => {
  const { body } = await api('POST', '/api/leads', lead({ phone: '+79165550004', website: 'http://spam' }));
  assert.equal(panel.getLead(body.id).status, 'spam');
  assert.equal(jobs('email', 'lead', body.id).length, 0);
});

test('форма без JSON, чужой сайт, стенд и частота', async () => {
  const form = await api('POST', '/api/leads', new URLSearchParams(lead({ phone: '+79165550005' })).toString(), { 'content-type': 'application/x-www-form-urlencoded' });
  assert.equal(form.status, 201);
  assert.equal((await api('POST', '/api/leads', lead(), { origin: 'https://evil.example.test' })).status, 403);
  assert.equal((await api('POST', '/api/leads', lead(), { origin: 'https://www.shop.example.test' })).status, 201);
  const pre = await api('OPTIONS', '/api/leads', undefined, { origin: 'https://stand.example.test' });
  assert.deepEqual([pre.status, pre.headers['access-control-allow-origin']], [204, 'https://stand.example.test']);
  const same = { 'x-forwarded-for': '203.0.113.9' };
  let last;
  for (let i = 0; i < 11; i++) last = await api('POST', '/api/leads', lead({ phone: `+7916777000${i % 10}` }), same);
  assert.equal(last.status, 429);
  assert.match(last.body.error, /Слишком много/);
});

test('панель: поиск, счетчики, статус, комментарий, повторный клиент, выгрузка, удаление', async () => {
  const first = await api('POST', '/api/leads', lead({ name: 'Марина Котова', phone: '+79168880001', message: '=2+2' }));
  const second = await api('POST', '/api/leads', lead({ name: 'Марина', phone: '+79168880001', message: 'Еще вопрос' }));
  assert.equal(panel.listLeads({ q: 'котова' }).total, 1);
  assert.equal(panel.listLeads({ q: '8 916 888' }).total, 2);
  assert.equal(panel.listLeads({ q: '%' }).total, 0);
  assert.equal(panel.getLead(second.body.id).repeat, 1);
  assert.equal(panel.getLead(second.body.id).others[0].id, first.body.id);
  const l = panel.updateLead(first.body.id, user, { status: 'work', note: 'Перезвонить' });
  assert.deepEqual([l.status, l.events[0].text, l.events[0].login], ['work', 'Перезвонить', 'boss']);
  assert.throws(() => panel.updateLead(first.body.id, user, { status: 'нет' }), { status: 400 });
  const list = panel.listLeads({ status: 'work', limit: '1' });
  assert.deepEqual([list.total, list.items.length, list.counts.work], [1, 1, 1]);
  const csv = panel.exportLeadsCsv({ q: 'котова' });
  assert.ok(csv.startsWith('\ufeff') && csv.includes(`"'=2+2"`));
  panel.deleteLead(first.body.id, user);
  assert.throws(() => panel.getLead(first.body.id), { status: 404 });
  assert.equal(database.get(`SELECT count(*) n FROM events WHERE entity = 'lead' AND entity_id = ?`, first.body.id).n, 0);
});
