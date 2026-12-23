// СДЭК, API v2: расчет, города, пункты выдачи, создание отправления, статусы.
import { TARIFFS } from '../config.mjs';
import { active } from '../settings.mjs';
import { AppError, RemoteError, request } from '../util.mjs';

export const meta = {
  id: 'cdek', title: 'СДЭК', summary: 'Точная цена доставки до пункта выдачи, создание отправлений и трек-номера.',
  openLabel: 'Открыть кабинет СДЭК', openUrl: 'https://lk.cdek.ru/',
  fields: [
    { key: 'account', label: 'Account (идентификатор клиента)', placeholder: '32 символа' },
    { key: 'secret', label: 'Secure password', secret: true },
    { key: 'fromCity', label: 'Код города отправителя', placeholder: '44', help: 'Код города по справочнику СДЭК. Москва: 44.' },
    { key: 'shipmentPoint', label: 'Код пункта, куда вы сдаете посылки', placeholder: 'MSK123', help: 'Пункт СДЭК, из которого уходят отправления.' },
    { key: 'tariff', label: 'Код тарифа (необязательно)', placeholder: '136', help: 'По умолчанию 136: посылка склад-склад. Тариф должен быть открыт в договоре.' },
    { key: 'test', label: 'Тестовый контур (да или пусто)', placeholder: '' },
  ],
  steps: [
    'Заключите договор со СДЭК и войдите в личный кабинет.',
    'В разделе «Интеграция» создайте ключ: появятся Account и Secure password.',
    'Вставьте их в поля ниже, укажите код города и пункт, куда сдаете посылки.',
    'Нажмите «Проверить»: сервер запросит пробный расчет, отправление не создается.',
    'Вес и размеры коробок товаров записаны в файле server/packages.json: без них цена не считается.',
  ],
  validate(s) {
    if (!/^[\w-]{10,64}$/.test(s.account || '')) throw new AppError(400, 'Проверьте Account: его выдает кабинет СДЭК');
    if (!/^[\w-]{10,64}$/.test(s.secret || '')) throw new AppError(400, 'Проверьте Secure password: его выдает кабинет СДЭК');
    if (!/^\d{1,7}$/.test(s.fromCity || '')) throw new AppError(400, 'Код города отправителя: число, для Москвы 44');
    if (s.shipmentPoint && !/^[A-Z]{2,5}\d{1,6}$/.test(s.shipmentPoint)) throw new AppError(400, 'Код пункта выглядит как MSK123');
    if (s.tariff && !/^\d{1,5}$/.test(s.tariff)) throw new AppError(400, 'Код тарифа: число');
  },
  async test(s) {
    const r = await calculate(s, Number(s.fromCity), { weight: 1000, length: 20, width: 15, height: 10 });
    return `ключ принят, пробный расчет ${r.price} ₽, ${r.days} дн.`;
  },
};

const base = (s) => (s.test ? 'https://api.edu.cdek.ru/v2/' : 'https://api.cdek.ru/v2/');
const tokens = new Map();
async function token(s) {
  const key = `${base(s)}${s.account}:${s.secret}`;
  const saved = tokens.get(key);
  if (saved && saved.until > Date.now()) return saved.value;
  const r = await request(`${base(s)}oauth/token`, { form: { grant_type: 'client_credentials', client_id: s.account, client_secret: s.secret } });
  if (!r?.access_token) throw new RemoteError('СДЭК не выдал токен');
  tokens.set(key, { value: r.access_token, until: Date.now() + (r.expires_in - 60) * 1000 });
  return r.access_token;
}
async function call(s, path, { method = 'GET', query, body, timeout } = {}) {
  const send = async () => request(`${base(s)}${path}${query ? `?${new URLSearchParams(query)}` : ''}`, { method, body, timeout, headers: { Authorization: `Bearer ${await token(s)}` } });
  try { return await send(); } catch (e) {
    if (e.status !== 401) throw e;
    tokens.clear();
    return send();
  }
}
function settings() {
  const s = active('cdek');
  if (!s) throw new AppError(503, 'СДЭК не подключен');
  return s;
}

const tariffCode = (s) => Number(s.tariff) || 136;
export async function calculate(s, toCity, pack, timeout) {
  const r = await call(s, 'calculator/tariff', { method: 'POST', timeout, body: { type: 1, tariff_code: tariffCode(s), from_location: { code: Number(s.fromCity) }, to_location: { code: Number(toCity) }, packages: [pack] } });
  const sum = Number(r.total_sum ?? r.delivery_sum);
  if (!(sum >= 0)) throw new RemoteError('СДЭК не вернул цену');
  const min = r.calendar_min ?? r.period_min, max = r.calendar_max ?? r.period_max;
  return { price: Math.ceil(sum), days: min === max ? `${min}` : `${min}-${max}` };
}

// Справочники и расчеты меняются редко, а форма спрашивает их на каждое нажатие: держим ответы в памяти.
const cache = new Map();
async function cached(key, minutes, load) {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  const value = await load();
  if (cache.size > 500) cache.clear();
  cache.set(key, { value, until: Date.now() + minutes * 60e3 });
  return value;
}
export const price = (toCity, pack) => { const s = settings(); return cached(`p:${s.fromCity}:${tariffCode(s)}:${toCity}:${Object.values(pack)}`, 30, () => calculate(s, toCity, pack, 6000)); };
export const cities = (q) => cached(`c:${q.toLowerCase()}`, 1440, async () =>
  (await call(settings(), 'location/suggest/cities', { query: { name: q, country_code: 'RU' }, timeout: 6000 }) || []).slice(0, 15).map((c) => ({ code: c.code, name: c.full_name })));
export const points = (cityCode) => cached(`d:${cityCode}`, 360, async () =>
  (await call(settings(), 'deliverypoints', { query: { city_code: cityCode, is_handout: 'true' }, timeout: 10_000 }) || []).map((p) => ({
    code: p.code, type: p.type, address: p.location?.address || '', full_address: p.location?.address_full || p.location?.address || '', work_time: p.work_time || '',
    phone: p.phones?.[0]?.number || '', lat: p.location?.latitude, lon: p.location?.longitude,
  })));

export const trackUrl = (track) => `https://www.cdek.ru/ru/tracking/?order_id=${encodeURIComponent(track)}`;

/* ---------- отправления ---------- */
export async function findByNumber(number) {
  try { return (await call(settings(), 'orders', { query: { im_number: number } }))?.entity || null; } catch (e) {
    if ([400, 404].includes(e.status)) return null;
    throw e;
  }
}
export const info = (uuid) => call(settings(), `orders/${encodeURIComponent(uuid)}`);

export async function create({ number, order, items, pack, unitWeight }) {
  const s = settings();
  const r = await call(s, 'orders', { method: 'POST', body: {
    type: 1, number, tariff_code: tariffCode(s), shipment_point: s.shipmentPoint, delivery_point: order.point_code,
    recipient: { name: order.name, phones: [{ number: `+${order.phone_digits}` }], ...(order.email && { email: order.email }) },
    packages: [{ number: '1', ...pack, items: items.map((i) => ({
      name: i.name.slice(0, 255), ware_key: i.product_id, cost: i.price, weight: unitWeight(i.product_id), amount: i.qty,
      // Наложенный платеж: 0, если заказ уже оплачен. Неоплаченный заказ до отправки не доходит.
      payment: { value: 0 },
    })) }],
  } });
  if (!r?.entity?.uuid) throw new RemoteError(`СДЭК не создал отправление${r?.requests?.[0]?.errors?.[0]?.message ? `: ${r.requests[0].errors[0].message}` : ''}`);
  return r.entity.uuid;
}
export const minPrice = TARIFFS.cdekFrom;
