// Общие помощники: ошибки с кодом HTTP, чистка строк, телефоны, деньги, даты, запросы к внешним сервисам.
import { createHash, timingSafeEqual } from 'node:crypto';
import { config } from './config.mjs';

export class AppError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export const now = () => new Date().toISOString();
export const hashOf = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32);
export const json = (value, fallback = {}) => { try { return value ? JSON.parse(value) : fallback; } catch { return fallback; } };

// Управляющие символы убираем, переносы строк и табуляцию оставляем.
export const str = (value, max = 200) => (['string', 'number'].includes(typeof value) ? String(value) : '')
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max);
export const line = (value, max = 200) => str(value, max).replace(/\s+/g, ' ');

// Текст из данных сайта: теги и неразрывные пробелы в письмах и CRM не нужны.
export const plain = (html) => String(html ?? '').replace(/<[^>]*>/g, '').replace(/&nbsp;|\u00a0/g, ' ')
  .replace(/&quot;/g, '"').replace(/&laquo;/g, '«').replace(/&raquo;/g, '»').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();
export const escapeHtml = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export const rub = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ₽`;
export const amount = (n) => ({ value: Number(n).toFixed(2), currency: 'RUB' });

export function normalizePhone(value) {
  const raw = String(value ?? '').trim();
  let digits = raw.replace(/\D/g, '');
  if (raw.startsWith('+') && !/^\+\s*[78]/.test(raw)) return digits.length >= 10 && digits.length <= 15 ? digits : '';
  if (digits.length === 10) digits = `7${digits}`;
  if (digits.length === 11 && digits[0] === '8') digits = `7${digits.slice(1)}`;
  return digits.length === 11 && digits[0] === '7' ? digits : '';
}
export const formatPhone = (d) => (d.length === 11 && d[0] === '7' ? `+7 (${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7, 9)}-${d.slice(9)}` : d ? `+${d}` : '');
export const isEmail = (v) => v.length <= 254 && /^[^\s@<>(),;:"[\]\\]+@[^\s@<>(),;:"[\]\\]+\.[^\s@<>(),;:"[\]\\]{2,}$/.test(v);

// Контрольные цифры ИНН: 10 знаков у компании, 12 у предпринимателя.
export function isInn(inn) {
  if (!/^(\d{10}|\d{12})$/.test(inn)) return false;
  const d = [...inn].map(Number);
  const sum = (w) => (w.reduce((s, k, i) => s + k * d[i], 0) % 11) % 10;
  if (d.length === 10) return sum([2, 4, 10, 3, 5, 9, 4, 6, 8]) === d[9];
  return sum([7, 2, 4, 10, 3, 5, 9, 4, 6, 8]) === d[10] && sum([3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8]) === d[11];
}

export function sameSecret(a, b) {
  const x = Buffer.from(String(a ?? '')), y = Buffer.from(String(b ?? ''));
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y);
}

const MSK = { timeZone: 'Europe/Moscow' };
export const dateTime = (iso) => new Date(iso).toLocaleString('ru-RU', { ...MSK, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export const dateLong = (iso) => new Date(iso).toLocaleDateString('ru-RU', { ...MSK, day: 'numeric', month: 'long', year: 'numeric' }).replace(/\s*г\.$/, '');
// Начало дня по Москве: фильтры и счетчики панели считают дни по московскому времени.
export const mskDay = (day) => new Date(`${day}T00:00:00+03:00`).toISOString();
export const mskToday = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);

/* ---------- запрос к внешнему сервису ---------- */
export class RemoteError extends Error {
  constructor(message, { status = 0, data = null } = {}) {
    super(message);
    this.status = status;   // 0: ответа не было, запрос мог дойти
    this.data = data;
  }
  // Отказ сервиса по содержанию запроса: повторять то же самое бессмысленно.
  get rejected() { return this.status >= 400 && this.status < 500 && ![401, 402, 403, 408, 409, 425, 429].includes(this.status); }
}

export async function request(url, { method = 'POST', headers = {}, body, form, timeout = 15_000 } = {}) {
  const target = config.testUpstream ? url.replace(/^https?:\/\/([^/]+)/, `${config.testUpstream}/$1`) : url;
  const host = new URL(url).host;
  const init = { method, headers: { Accept: 'application/json', 'User-Agent': 'joim-server/1.0', ...headers }, signal: AbortSignal.timeout(timeout), redirect: 'error' };
  if (form) init.body = new URLSearchParams(form);
  else if (body !== undefined) { init.body = typeof body === 'string' ? body : JSON.stringify(body); init.headers['Content-Type'] ??= 'application/json'; }
  let res, text;
  try {
    res = await fetch(target, init);
    text = await res.text();
  } catch (e) {
    // Адрес в ошибку не пишем: в нем бывает токен.
    throw new RemoteError(e.name === 'TimeoutError' ? `${host} не ответил за ${timeout / 1000} с` : `Нет связи с ${host}: ${e.cause?.code || e.name}`);
  }
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { /* ответ не JSON */ }
  if (!res.ok) {
    const d = parsed || {};
    const reason = d.description || d.error?.message || d.error_description || d.detail || d.title || d.errors?.[0]?.message || d.requests?.[0]?.errors?.[0]?.message || (parsed ? '' : text.replace(/<[^>]*>/g, ' ').trim());
    const fields = [d.parameter, ...(d.error?.validation || []).map((v) => v.message)].filter(Boolean).join('; ');
    throw new RemoteError(`${host}: HTTP ${res.status}${reason ? `, ${String(reason).slice(0, 300)}` : ''}${fields ? ` (${fields.slice(0, 200)})` : ''}`, { status: res.status, data: parsed });
  }
  return parsed ?? text;
}
