// Заявки с форм сайта: проверка полей, запись в базу, постановка уведомлений в очередь, выдача для панели.
import { addEvent, all, get, insert, run, tx, update } from './db.mjs';
import { productName, products } from './catalog.mjs';
import { deliveries, notify, retry, wake } from './outbox.mjs';
import { TITLES } from './titles.mjs';
import { AppError, formatPhone, hashOf, isEmail, json, line, mskDay, mskToday, normalizePhone, now, str } from './util.mjs';

export const LEAD_STATUSES = [
  { id: 'new', name: 'Новая' }, { id: 'work', name: 'В работе' }, { id: 'done', name: 'Завершена' }, { id: 'refused', name: 'Отказ' }, { id: 'spam', name: 'Спам' },
];
export const LEAD_KINDS = [
  { id: 'question', name: 'Вопрос' }, { id: 'opt', name: 'Опт и подарки' }, { id: 'notify', name: 'Сообщить о поступлении' },
  { id: 'call', name: 'Обратный звонок' }, { id: 'chat', name: 'Чат на сайте' }, { id: 'oneclick', name: 'Покупка в один клик' }, { id: 'other', name: 'Другое' },
];
const LABELS = { topic: 'Тема', company: 'Компания', qty: 'Количество', city: 'Город и срок', via: 'Как связаться', when: 'Когда позвонить', address: 'Адрес', conversation: 'Переписка в чате' };
const nameOf = (list, id) => list.find((x) => x.id === id)?.name || id;

// Общая часть формы заявки и формы заказа: откуда пришли и что подтвердили.
export function readSource(body, meta) {
  const utm = {};
  const raw = body.utm && typeof body.utm === 'object' ? body.utm : body;
  for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'yclid', 'gclid']) {
    const value = line(raw[key], 200);
    if (value) utm[key] = value;
  }
  // Согласие хранится как редакция текста, который человек видел: значение флажка на сайте и есть дата редакции.
  const edition = (value) => (value === true || value === 'on' || value === 'true' ? 'дано' : value === 'false' ? '' : line(value, 100));
  return {
    page: line(body.page, 300), utm: JSON.stringify(utm), referrer: line(body.referrer, 300),
    consent: edition(body.agree), marketing: edition(body.news), ip: line(meta.ip, 60), user_agent: line(meta.userAgent, 300),
  };
}
export const readRequestId = (body, meta) => {
  const id = line(meta.requestId || body.request_id, 100);
  return /^[\w-]{8,100}$/.test(id) ? id : null;
};

// Телефон и почта. Поле contact на сайте принимает и то и другое.
export function readContacts(body) {
  const contact = line(body.contact, 254);
  const phoneRaw = line(body.phone || body.tel, 40) || (contact && !contact.includes('@') ? contact : '');
  const email = (line(body.email, 254) || (contact.includes('@') ? contact : '')).toLowerCase();
  const field = (name) => (contact ? 'contact' : name);
  const phone = normalizePhone(phoneRaw);
  if (phoneRaw && !phone) throw new AppError(400, 'Проверьте номер телефона', { field: field('phone') });
  if (email && !isEmail(email)) throw new AppError(400, 'Проверьте адрес почты', { field: body.email ? 'email' : field('email') });
  return { phone, email };
}

function guessKind(body) {
  if (LEAD_KINDS.some((k) => k.id === body.kind)) return body.kind;
  if (body.company || body.qty) return 'opt';
  if (body.when) return 'call';
  if (body.conversation) return 'chat';
  return body.message ? 'question' : body.product ? 'notify' : 'other';
}

export function createLead(body, meta = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AppError(400, 'Пустая заявка');
  const { phone, email } = readContacts(body);
  const source = readSource(body, meta);
  // Скрытое поле website человек не видит. Заявку сохраняем со статусом «Спам» и никуда не отправляем: вдруг поле заполнил браузер.
  const spam = Boolean(line(body.website));
  if (!phone && !email) throw new AppError(400, 'Оставьте телефон или e-mail', { field: body.contact !== undefined ? 'contact' : 'phone' });
  if (!source.consent) throw new AppError(400, 'Нужно согласие на обработку персональных данных', { field: 'agree' });
  const fields = {};
  for (const key of Object.keys(LABELS)) {
    const value = key === 'conversation' ? str(body[key], 8000) : line(body[key], 300);
    if (value) fields[key] = value;
  }
  const productId = line(body.product, 80);
  const lead = {
    status: spam ? 'spam' : 'new', kind: guessKind(body), name: line(body.name, 120), phone_digits: phone, email,
    form: line(body.form, 120) || nameOf(LEAD_KINDS, guessKind(body)), page_title: line(body.title, 200),
    product: products().has(productId) ? productId : '', message: str(body.message, 4000), fields: JSON.stringify(fields), ...source,
  };
  const requestId = readRequestId(body, meta);
  const hash = hashOf([phone, email, lead.name, lead.form, lead.product, lead.message, lead.fields]);
  const result = tx(() => {
    // Повтор того же запроса или двойное нажатие: отдаем уже созданную заявку.
    const prev = requestId && get('SELECT id, content_hash FROM leads WHERE request_id = ?', requestId);
    const same = prev?.content_hash === hash ? prev : get('SELECT id FROM leads WHERE content_hash = ? AND created_at > ?', hash, new Date(Date.now() - 120e3).toISOString());
    if (same) return { id: same.id, created: false };
    // Тот же ключ, но другие данные: человек не дождался ответа, исправил поле и отправил снова. Новую версию терять нельзя.
    if (prev) update('leads', prev.id, { request_id: null });
    const at = now();
    const id = insert('leads', { created_at: at, updated_at: at, ...lead, request_id: requestId, content_hash: hash });
    addEvent('lead', id, 'created', `Заявка с сайта: ${lead.form}${prev ? `. Исправленный повтор заявки № ${prev.id}` : ''}`);
    if (prev) addEvent('lead', prev.id, 'note', `Клиент исправил данные и отправил заявку № ${id}`);
    if (!spam) notify('created', 'lead', id);
    return { id, created: true };
  });
  if (result.created) wake();
  return result;
}

/* ---------- панель ---------- */
export function describeLead(row) {
  const fields = json(row.fields);
  return {
    id: row.id, created_at: row.created_at, updated_at: row.updated_at, status: row.status, status_name: nameOf(LEAD_STATUSES, row.status),
    kind: row.kind, kind_name: nameOf(LEAD_KINDS, row.kind), name: row.name, phone: formatPhone(row.phone_digits), phone_digits: row.phone_digits, email: row.email,
    form: row.form, page: row.page, page_title: row.page_title, product: row.product, product_name: productName(row.product), message: row.message,
    fields: Object.entries(LABELS).filter(([k]) => fields[k]).map(([k, label]) => ({ label, value: fields[k] })),
    utm: json(row.utm), referrer: row.referrer,
    consent: row.consent && (row.consent === 'дано' ? 'дано при отправке' : `редакция от ${row.consent}`), marketing: row.marketing,
    repeat: row.phone_digits || row.email ? get(`SELECT count(*) n FROM leads WHERE id < ? AND status <> 'spam' AND ((phone_digits <> '' AND phone_digits = ?) OR (email <> '' AND email = ?))`, row.id, row.phone_digits, row.email).n : 0,
  };
}
export function leadRow(id) {
  const row = get('SELECT * FROM leads WHERE id = ?', Number(id) || 0);
  if (!row) throw new AppError(404, 'Заявка не найдена');
  return row;
}

// Условия списка общие для заявок и заказов. lower() в SQLite не знает кириллицу, поэтому имя ищем в трех написаниях.
export function buildFilter({ q, from, to, kind }, nameColumns) {
  const where = [], args = [];
  const text = line(q, 100);
  if (text) {
    const like = [text, text.toLowerCase(), text[0].toUpperCase() + text.slice(1).toLowerCase()].map((v) => `%${v.replace(/[\\%_]/g, '\\$&')}%`);
    const parts = [];
    for (const column of nameColumns) for (const v of new Set(like)) { parts.push(`${column} LIKE ? ESCAPE '\\'`); args.push(v); }
    // «8 916…» и «+7 916…» это один номер: первую восьмерку или семерку в поиске отбрасываем.
    const digits = text.replace(/\D/g, '').replace(/^[78](?=\d{3})/, '');
    if (digits.length >= 3 && !/[a-zа-я]/i.test(text)) { parts.push('phone_digits LIKE ?'); args.push(`%${digits}%`); }
    where.push(`(${parts.join(' OR ')})`);
  }
  const day = { test: (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) };
  if (day.test(from || '')) { where.push('created_at >= ?'); args.push(mskDay(from)); }
  if (day.test(to || '')) { where.push('created_at < ?'); args.push(new Date(Date.parse(mskDay(to)) + 864e5).toISOString()); }
  if (kind) { where.push('kind = ?'); args.push(String(kind)); }
  return { sql: where.length ? ` WHERE ${where.join(' AND ')}` : '', args };
}
const LEAD_SEARCH = ['name', 'email', 'message', 'CAST(id AS TEXT)'];
export const paging = ({ limit, offset }) => [Math.min(Math.max(Math.trunc(limit) || 50, 1), 500), Math.min(Math.max(Math.trunc(offset) || 0, 0), 1e9)];
export const withStatus = (filter, status) => (status ? { sql: `${filter.sql ? `${filter.sql} AND` : ' WHERE'} status = ?`, args: [...filter.args, String(status)] } : filter);
export const periods = () => { const today = mskDay(mskToday()); return { today, week: new Date(Date.parse(today) - 6 * 864e5).toISOString(), month: new Date(Date.parse(today) - 29 * 864e5).toISOString() }; };

export function listLeads(query = {}) {
  const base = buildFilter(query, LEAD_SEARCH), filter = withStatus(base, query.status), p = periods();
  return {
    items: all(`SELECT * FROM leads${filter.sql} ORDER BY id DESC LIMIT ? OFFSET ?`, ...filter.args, ...paging(query)).map(describeLead),
    total: get(`SELECT count(*) n FROM leads${filter.sql}`, ...filter.args).n,
    counts: Object.fromEntries(all(`SELECT status, count(*) n FROM leads${base.sql} GROUP BY status`, ...base.args).map((r) => [r.status, r.n])),
    stats: {
      ...get(`SELECT count(*) FILTER (WHERE created_at >= ?) today, count(*) FILTER (WHERE created_at >= ?) week, count(*) total FROM leads WHERE status <> 'spam'`, p.today, p.week),
      failed: get(`SELECT count(DISTINCT entity_id) n FROM outbox WHERE entity = 'lead' AND status = 'error'`).n,
    },
    statuses: LEAD_STATUSES, kinds: LEAD_KINDS,
  };
}
export const eventsOf = (entity, id) => all('SELECT id, at, login, type, text FROM events WHERE entity = ? AND entity_id = ? ORDER BY id DESC', entity, id);

export function getLead(id) {
  const row = leadRow(id);
  const same = `((phone_digits <> '' AND phone_digits = ?) OR (email <> '' AND email = ?))`;
  return {
    ...describeLead(row), ip: row.ip, user_agent: row.user_agent, events: eventsOf('lead', row.id), deliveries: deliveries('lead', row.id, TITLES),
    others: all(`SELECT id, created_at, status, form FROM leads WHERE id <> ? AND ${same} ORDER BY id DESC LIMIT 20`, row.id, row.phone_digits, row.email),
    order_id: get(`SELECT id FROM orders WHERE ${same} ORDER BY id DESC LIMIT 1`, row.phone_digits, row.email)?.id ?? null,
  };
}
export function updateLead(id, user, { status, note } = {}) {
  const row = leadRow(id);
  tx(() => {
    if (status && status !== row.status) {
      if (!LEAD_STATUSES.some((s) => s.id === status)) throw new AppError(400, 'Нет такого статуса');
      update('leads', row.id, { status, updated_at: now() });
      addEvent('lead', row.id, 'status', `Статус: ${nameOf(LEAD_STATUSES, status)}`, user?.login);
    }
    const text = str(note, 3000);
    if (text) { update('leads', row.id, { updated_at: now() }); addEvent('lead', row.id, 'note', text, user?.login); }
  });
  return getLead(row.id);
}
// Удаляются и история, и записи очереди. Копии в CRM, почте и Telegram остаются: их удаляют там.
export function deleteLead(id) {
  const row = leadRow(id);
  tx(() => {
    for (const table of ['events', 'outbox', 'crm_links']) run(`DELETE FROM ${table} WHERE entity = 'lead' AND entity_id = ?`, row.id);
    run('DELETE FROM leads WHERE id = ?', row.id);
  });
  return { ok: true };
}
export function retryDelivery(id, channel, user) {
  const row = leadRow(id);
  if (!retry('lead', row.id, String(channel))) throw new AppError(409, 'Повторять нечего: ошибок отправки в этот сервис нет');
  addEvent('lead', row.id, 'retry', `Повторная отправка: ${TITLES[channel] || channel}`, user?.login);
  return getLead(row.id);
}

/* ---------- выгрузка в Excel: разделитель «;», BOM, защита от формул в чужом тексте ---------- */
const cell = (v) => { const s = String(v ?? '').replace(/\r?\n/g, ' '); return `"${(/^[=+\-@\t]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
export const csv = (head, rows) => `\ufeff${[head, ...rows].map((r) => r.map(cell).join(';')).join('\r\n')}\r\n`;
const moscow = (iso) => new Date(iso).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' });
export { moscow };

export function exportLeadsCsv(query = {}) {
  const filter = withStatus(buildFilter(query, LEAD_SEARCH), query.status);
  return csv(['Номер', 'Дата', 'Статус', 'Вид', 'Имя', 'Телефон', 'Почта', 'Товар', 'Подробности', 'Сообщение', 'Форма', 'Страница', 'Источник', 'Согласие'],
    all(`SELECT * FROM leads${filter.sql} ORDER BY id DESC`, ...filter.args).map(describeLead).map((l) => [
      l.id, moscow(l.created_at), l.status_name, l.kind_name, l.name, l.phone, l.email, l.product_name, l.fields.map((f) => `${f.label}: ${f.value}`).join(', '),
      l.message, l.form, l.page, [l.utm.utm_source, l.utm.utm_campaign].filter(Boolean).join(' / ') || l.referrer, l.consent]));
}
