// Стенд для тестов: своя временная база, заглушки всех внешних сервисов на localhost. В интернет тесты не ходят.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after } from 'node:test';
import { SMTPServer } from 'smtp-server';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'joim-shop-'));
export const calls = [];                    // все запросы к внешним сервисам
export const mails = [];
export const routes = new Map();            // 'METHOD host/path' -> (запрос) => ответ | { status, body } | 'drop'
export const overridesFile = path.join(dir, 'products.json');

const upstream = http.createServer(async (req, res) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const url = new URL(req.url, 'http://x'), target = url.pathname.slice(1);
  const type = req.headers['content-type'] || '';
  const body = type.includes('json') ? JSON.parse(raw) : type.includes('urlencoded') ? Object.fromEntries(new URLSearchParams(raw)) : raw;
  const call = { method: req.method, target, query: Object.fromEntries(url.searchParams), headers: req.headers, body };
  calls.push(call);
  const key = [...routes.keys()].find((k) => { const [m, p] = k.split(' '); return m === req.method && new RegExp(`^${p}$`).test(target); });
  const result = key ? await routes.get(key)(call) : { status: 404, body: { error: `нет заглушки: ${req.method} ${target}` } };
  if (result === 'drop') return req.socket.destroy();   // запрос дошел, ответ потерялся
  const code = typeof result?.status === 'number' ? result.status : 0;   // у платежей тоже есть поле status, но строковое
  res.writeHead(code || 200, { 'Content-Type': 'application/json' }).end(code === 204 ? '' : JSON.stringify(code ? result.body : result));
});
await new Promise((r) => upstream.listen(0, '127.0.0.1', r));

const smtp = new SMTPServer({
  authOptional: true, disabledCommands: ['STARTTLS', 'AUTH'], logger: false,
  onData(stream, session, done) { let raw = ''; stream.on('data', (c) => { raw += c; }); stream.on('end', () => { mails.push({ to: session.envelope.rcptTo.map((r) => r.address), raw, text: decode(raw) }); done(); }); },
});
await new Promise((r) => smtp.listen(0, '127.0.0.1', r));
export const smtpSettings = { host: '127.0.0.1', port: String(smtp.server.address().port), user: '', password: '', from: 'shop@example.test', to: 'manager@example.test' };

// Тема и текстовые части письма в читаемом виде.
function decode(raw) {
  const words = raw.replace(/\r\n[ \t]+/g, ' ').replace(/\?=\s+=\?/g, '?==?').replace(/=\?utf-8\?B\?([^?]*)\?=/gi, (_, b) => Buffer.from(b, 'base64').toString()).replace(/=\?utf-8\?Q\?([^?]*)\?=/gi, (_, q) => qp(q.replace(/_/g, ' ')));
  const parts = raw.split(/\r\n--[^\r\n]+/).map((p) => { const [head, ...rest] = p.split('\r\n\r\n'); const body = rest.join('\r\n\r\n'); return /base64/i.test(head) && /text\//.test(head) ? Buffer.from(body, 'base64').toString() : /quoted-printable/i.test(head) ? qp(body) : ''; });
  return `${words.match(/^Subject: .*$/m)?.[0]}\n${parts.join('\n')}`;
}
const qp = (s) => Buffer.from(s.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString();

fs.writeFileSync(path.join(dir, 'packages.json'), JSON.stringify(Object.fromEntries(['es19', 'es29', 'pvc1'].map((id) => [id, { weight: 900, length: 25, width: 18, height: 9 }]))));
Object.assign(process.env, {
  SHOP_DATA: path.join(dir, 'data'), SHOP_PACKAGES: path.join(dir, 'packages.json'), CMS_PRODUCTS_JSON: overridesFile, SITE_URL: 'https://shop.example.test',
  ALLOWED_ORIGINS: 'https://stand.example.test', SHOP_TEST_UPSTREAM: `http://127.0.0.1:${upstream.address().port}`,
});
export const quiet = (fn) => async () => { const { error } = console; console.error = () => {}; try { await fn(); } finally { console.error = error; } };

export const { buildApp } = await import('../src/app.mjs');
export const database = await import('../src/db.mjs');
export const panel = await import('../src/panel.mjs');
export const worker = await import('../src/worker.mjs');
export const { pickLines, pollPayments } = await import('../src/payments.mjs');
export const { store } = await import('../src/settings.mjs');
export const app = await buildApp({ logger: false });
after(async () => { await app.close(); upstream.close(); upstream.closeAllConnections(); await new Promise((r) => smtp.close(r)); database.db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

let visitor = 1;   // у каждого запроса свой адрес, чтобы не упираться в ограничение частоты
export async function api(method, url, payload, headers = {}) {
  const r = await app.inject({ method, url, payload, headers: { 'x-forwarded-for': `10.0.${visitor >> 8}.${visitor++ & 255}`, ...headers }, remoteAddress: '127.0.0.1' });
  return { status: r.statusCode, body: r.headers['content-type']?.includes('json') ? r.json() : r.body, raw: r.rawPayload, headers: r.headers };
}
export const lead = (patch = {}) => ({ name: 'Анна', phone: '+7 916 123-45-67', message: 'Подойдет ли на дизель?', form: 'Вопрос о товаре', page: '/product/es19/', agree: '22 декабря 2026 года', product: 'es19', ...patch });
export const order = (patch = {}) => ({ items: [{ id: 'es29', qty: 1 }], name: 'Иван', phone: '8 (916) 000-11-22', email: 'ivan@example.test', address: 'Москва, Тверская 1', delivery: 'courier', payment: 'card', agree: '22 декабря 2026 года', ...patch });
export const user = { id: 1, login: 'boss', name: 'Босс', role: 'admin' };
// Сдвинуть очередь: считаем, что паузы между попытками прошли.
export async function flush({ skipPauses = false } = {}) { if (skipPauses) database.run(`UPDATE outbox SET next_at = '2000-01-01' WHERE status = 'pending'`); await worker.tick(); }
export const jobs = (channel, entity, id) => database.all('SELECT * FROM outbox WHERE channel = ? AND entity = ? AND entity_id = ? ORDER BY id', channel, entity, id);

/* ---------- заглушка ЮKassa с памятью ключей ---------- */
export const bank = { payments: new Map(), refunds: new Map(), receipts: [], keys: new Map(), lose: 0, count: 0 };
export function mockYookassa() {
  store('requisites', true, { vat: 'без НДС', bank: 'Банк', bik: '044525225', account: '40702810900000000001', corr: '30101810400000000225' });
  store('yookassa', true, { shopId: '123456', secretKey: 'test_abcdefghijklmnopqrstuvwxyz' });
  const once = (call, make) => { const key = call.headers['idempotence-key']; if (!bank.keys.has(key)) bank.keys.set(key, make()); const r = bank.keys.get(key); if (bank.lose > 0) { bank.lose--; return 'drop'; } return r; };
  routes.set('POST api.yookassa.ru/v3/payments', (call) => once(call, () => { const id = `pay-${++bank.count}`; const p = { id, status: 'pending', test: true, amount: call.body.amount, metadata: call.body.metadata, confirmation: { confirmation_url: `https://bank.example.test/${id}` } }; bank.payments.set(id, p); return p; }));
  routes.set('GET api.yookassa.ru/v3/payments/[^/]+', (call) => bank.payments.get(call.target.split('/').pop()) || { status: 404, body: { type: 'error', description: 'нет платежа' } });
  routes.set('POST api.yookassa.ru/v3/refunds', (call) => once(call, () => { const id = `ref-${bank.refunds.size + 1}`; const r = { id, status: 'succeeded', amount: call.body.amount, payment_id: call.body.payment_id, created_at: new Date().toISOString() }; bank.refunds.set(id, r); return r; }));
  routes.set('GET api.yookassa.ru/v3/refunds', () => ({ items: [...bank.refunds.values()] }));
  routes.set('GET api.yookassa.ru/v3/refunds/[^/]+', (call) => bank.refunds.get(call.target.split('/').pop()));
  routes.set('POST api.yookassa.ru/v3/receipts', (call) => once(call, () => { bank.receipts.push(call.body); return { id: `rc-${bank.receipts.length}`, status: 'pending' }; }));
  routes.set('GET api.yookassa.ru/v3/receipts', () => ({ items: bank.receipts }));
}
export const hook = (id, event = 'payment.succeeded') => api('POST', '/api/hooks/yookassa', { type: 'notification', event, object: { id, status: 'succeeded' } });
export async function paidOrder(patch) {
  const r = await api('POST', '/api/orders', order(patch));
  const id = database.get('SELECT id FROM orders WHERE token = ?', r.body.order.token).id;
  const pay = r.body.payment_url.split('/').pop();
  bank.payments.get(pay).status = 'succeeded';
  await hook(pay);
  return { id, pay, token: r.body.order.token, number: r.body.order.number };
}
