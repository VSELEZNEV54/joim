// Публичный API магазина. Описание запросов и ответов: server/README.md.
import formbody from '@fastify/formbody';
import rateLimit from '@fastify/rate-limit';
import Fastify from 'fastify';
import * as amocrm from './channels/amocrm.mjs';
import * as bitrix24 from './channels/bitrix24.mjs';
import { orderByRemote } from './channels/crm.mjs';
import { config, TARIFFS } from './config.mjs';
import { get } from './db.mjs';
import { DELIVERY, paymentOptions, quote } from './delivery.mjs';
import { invoicePdf, makeInvoice } from './invoices.mjs';
import { createLead } from './leads.mjs';
import { blockers, createOrder, invoiceOf, orderByToken, orderRow, publicOrder } from './orders.mjs';
import { enqueue, wake } from './outbox.mjs';
import { startPayment, syncPayment, syncRefund } from './payments.mjs';
import * as cdek from './services/cdek.mjs';
import { active } from './settings.mjs';
import { AppError, line, now } from './util.mjs';

const LIMIT = { forms: { max: 10, timeWindow: '10 minutes' }, pay: { max: 20, timeWindow: '10 minutes' }, lookup: { max: 60, timeWindow: '1 minute' } };
const limited = (rule) => ({ config: { rateLimit: rule } });

export async function buildApp({ logger = true } = {}) {
  const app = Fastify({
    // Сервер слушает только localhost, перед ним nginx: настоящий адрес посетителя приходит в X-Forwarded-For.
    trustProxy: '127.0.0.1', bodyLimit: 64 * 1024,
    // В адресах бывают токены заказов и секреты уведомлений, поэтому в журнал идет только шаблон адреса.
    logger: logger && { level: 'info', serializers: { req: (r) => ({ method: r.method, route: r.routeOptions?.url || 'нет такого адреса' }), res: (r) => ({ status: r.statusCode }) } },
  });
  await app.register(formbody);
  await app.register(rateLimit, { global: true, max: 240, timeWindow: '1 minute', errorResponseBuilder: (_, c) => Object.assign(new AppError(429, `Слишком много запросов. Повторите через ${c.after}`), { statusCode: 429 }) });

  app.setErrorHandler((e, req, reply) => {
    const status = e instanceof AppError ? e.status : e.statusCode || 500;
    if (status >= 500) req.log.error(e);
    const text = e instanceof AppError ? e.message : status === 413 ? 'Слишком большой запрос' : status < 500 ? 'Некорректный запрос' : 'Ошибка сервера. Попробуйте еще раз или напишите нам на почту';
    reply.code(status).send({ error: text, ...(e instanceof AppError && e.extra) });
  });
  app.setNotFoundHandler((_, reply) => reply.code(404).send({ error: 'Нет такого адреса' }));

  /* Запросы с чужих сайтов не принимаем. Дополнительные адреса (стенд) перечислены в ALLOWED_ORIGINS. */
  const host = (v) => { try { return new URL(v).host.replace(/^www\./, ''); } catch { return ''; } };
  const own = host(config.siteUrl), extra = config.allowedOrigins.map(host);
  app.addHook('onRequest', async (req, reply) => {
    reply.header('X-Robots-Tag', 'noindex').header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff');
    const { origin } = req.headers;
    if (!origin || req.url.startsWith('/api/hooks/')) return;
    const from = host(origin), local = !config.production && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(from);
    if (from !== own && !extra.includes(from) && !local) throw new AppError(403, 'Запрос с чужого сайта');
    if (extra.includes(from)) {
      reply.header('Access-Control-Allow-Origin', origin).header('Vary', 'Origin').header('Access-Control-Allow-Headers', 'content-type, idempotency-key').header('Access-Control-Allow-Methods', 'GET, POST');
      if (req.method === 'OPTIONS') return reply.code(204).send();
    }
  });
  app.options('/api/*', async (_, reply) => reply.code(204).send());

  const meta = (req) => ({ ip: req.ip, userAgent: req.headers['user-agent'], requestId: req.headers['idempotency-key'] });

  app.get('/api/health', async () => ({
    ok: true, email: Boolean(active('email')), payments: Boolean(active('yookassa')),
    // failed: есть отправка, которая не удалась совсем, delayed: что-то ждет дольше часа. В обоих случаях пора смотреть панель.
    queue: get(`SELECT 1 x FROM outbox WHERE status = 'error' AND channel <> 'customer' LIMIT 1`) ? 'failed' : get(`SELECT 1 x FROM outbox WHERE status IN ('pending', 'sending') AND created_at < ? LIMIT 1`, new Date(Date.now() - 3600e3).toISOString()) ? 'delayed' : 'ok',
  }));

  app.post('/api/leads', limited(LIMIT.forms), async (req, reply) => {
    const { id, created } = createLead(req.body, meta(req));
    return reply.code(created ? 201 : 200).send({ ok: true, id });
  });

  app.get('/api/checkout/options', async () => ({
    free_from: TARIFFS.freeFrom, installments_from: TARIFFS.installmentsFrom, delivery: Object.entries(DELIVERY).map(([id, name]) => ({ id, name })),
    payment: paymentOptions(Infinity, 'courier'), cdek: Boolean(active('cdek')),
  }));
  app.post('/api/cart/quote', limited(LIMIT.lookup), async (req) => quote(req.body));

  app.post('/api/orders', limited(LIMIT.forms), async (req, reply) => {
    const { order, created } = await createOrder(req.body, meta(req));
    const result = { ok: true, payment_url: null };
    if (order.payment_method === 'card' && order.delivery_price !== null) {
      // Заказ уже записан. Если банк не ответил, покупатель оплатит позже по кнопке.
      try { result.payment_url = await startPayment(order.id); } catch (e) { result.payment_error = e instanceof AppError ? e.message : 'Оплата временно недоступна'; if (!(e instanceof AppError)) req.log.error(e); }
    }
    if (created && order.payment_method === 'invoice' && !blockers(order).invoice) { makeInvoice(order.id); wake(); }
    return reply.code(created ? 201 : 200).send({ ...result, order: publicOrder(orderRow(order.id)) });
  });
  app.get('/api/orders/:token', limited(LIMIT.lookup), async (req) => {
    const order = orderByToken(req.params.token);
    // Покупатель вернулся с оплаты раньше уведомления: спрашиваем банк сами, чтобы не показать «не оплачен».
    const waiting = req.query.refresh && get(`SELECT provider_id FROM payments WHERE order_id = ? AND provider = 'yookassa' AND status = 'pending' ORDER BY id DESC LIMIT 1`, order.id);
    if (waiting) await syncPayment(waiting.provider_id).catch((e) => req.log.warn(e.message));
    return { order: publicOrder(orderRow(order.id)) };
  });
  app.post('/api/orders/:token/pay', limited(LIMIT.pay), async (req) => ({ payment_url: await startPayment(orderByToken(req.params.token).id, { email: req.body?.email }) }));
  // Ссылка из письма и из панели: сразу ведет на страницу банка.
  app.get('/api/orders/:token/pay', limited(LIMIT.pay), async (req, reply) => {
    try { return reply.redirect(await startPayment(orderByToken(req.params.token).id), 303); } catch (e) {
      if (!(e instanceof AppError)) throw e;
      return reply.code(e.status).type('text/plain; charset=utf-8').send(e.message);
    }
  });
  app.get('/api/orders/:token/invoice.pdf', limited(LIMIT.pay), async (req, reply) => {
    const invoice = invoiceOf(orderByToken(req.params.token).id);
    if (!invoice) throw new AppError(404, 'Счет не выставлен');
    return reply.type('application/pdf').header('Content-Disposition', `inline; filename="schet-${invoice.id}.pdf"`).send(await invoicePdf(invoice));
  });

  const lookup = async (load) => { try { return await load(); } catch (e) { throw e instanceof AppError ? e : new AppError(502, 'СДЭК не ответил. Впишите город и адрес вручную'); } };
  app.get('/api/delivery/cities', limited(LIMIT.lookup), async (req) => { const q = line(req.query.q, 60); return { items: q.length < 2 ? [] : await lookup(() => cdek.cities(q)) }; });
  app.get('/api/delivery/points', limited(LIMIT.lookup), async (req) => {
    if (!/^\d{1,7}$/.test(req.query.city || '')) throw new AppError(400, 'Не указан код города', { field: 'city_code' });
    return { items: await lookup(() => cdek.points(req.query.city)) };
  });

  /* ---------- уведомления сервисов: берем только номер, состояние спрашиваем у самого сервиса ---------- */
  app.post('/api/hooks/yookassa', limited(LIMIT.lookup), async (req) => {
    const event = line(req.body?.event, 60), id = line(req.body?.object?.id, 60);
    // Ошибка связи даст ответ 500, и ЮKassa пришлет уведомление еще раз.
    if (id && event.startsWith('payment.')) await syncPayment(id);
    if (id && event.startsWith('refund.')) await syncRefund(id);
    return { ok: true };
  });
  const pull = (crm, type, remote) => {
    const orderId = remote && orderByRemote(crm, type, remote);
    if (!orderId || get(`SELECT 1 x FROM outbox WHERE channel = ? AND event = 'pull' AND entity_id = ? AND status = 'pending'`, crm, orderId)) return;
    enqueue(crm, 'pull', 'order', orderId, { key: now(), payload: { remote } });
  };
  app.post('/api/hooks/bitrix24', async (req) => {
    const s = active('bitrix24');
    if (!s) throw new AppError(404, 'Нет такого адреса');
    pull('bitrix24', 'deal', bitrix24.readHook(s, req.body));
    wake();
    return { ok: true };
  });
  app.post('/api/hooks/amocrm/:secret', async (req) => {
    const s = active('amocrm');
    if (!s) throw new AppError(404, 'Нет такого адреса');
    for (const id of amocrm.readHook(s, req.body, req.params.secret)) pull('amocrm', 'lead', id);
    wake();
    return { ok: true };
  });
  return app;
}
