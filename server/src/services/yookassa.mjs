// ЮKassa, API v3: платежи, возвраты, чеки. Логика заказа живет в payments.mjs, здесь только обмен.
import { active } from '../settings.mjs';
import { vat } from '../requisites.mjs';
import { AppError, request } from '../util.mjs';

export const meta = {
  id: 'yookassa', title: 'ЮKassa', summary: 'Оплата заказа картой и через СБП, чеки покупателю, возвраты.',
  openLabel: 'Открыть ЮKassa', openUrl: 'https://yookassa.ru/my',
  fields: [
    { key: 'shopId', label: 'ShopID', placeholder: '123456' },
    { key: 'secretKey', label: 'Секретный ключ', secret: true, placeholder: 'live_… или test_…' },
  ],
  steps: [
    'Заключите договор с ЮKassa и подключите в кабинете «Чеки от ЮKassa» или свою кассу.',
    'Заполните карточку «Реквизиты и налог»: без ставки НДС чек не сформировать.',
    'В кабинете ЮKassa откройте «Интеграция», «Ключи API» и выпустите секретный ключ. ShopID указан в настройках магазина.',
    'В разделе «HTTP-уведомления» укажите адрес сайта с окончанием /api/hooks/yookassa и отметьте события payment.succeeded, payment.canceled, refund.succeeded.',
    'Сначала проверьте оплату на тестовом магазине: его ключ начинается с test_.',
  ],
  validate(s) {
    if (!/^\d{4,12}$/.test(s.shopId || '')) throw new AppError(400, 'ShopID: число из настроек магазина');
    if (!/^(live|test)_[\w-]{20,100}$/.test(s.secretKey || '')) throw new AppError(400, 'Секретный ключ начинается с live_ или test_');
    if (!vat()) throw new AppError(400, 'Сначала заполните и включите карточку «Реквизиты и налог»: нужна ставка НДС');
  },
  async test(s) {
    const me = await call('me', { settings: s });
    if (me.status !== 'enabled') throw new AppError(409, `Магазин ${me.account_id} в ЮKassa выключен`);
    return `магазин ${me.account_id}${me.test ? ', тестовый' : ''}${me.fiscalization?.enabled ? '' : '. Отправка чеков в кабинете ЮKassa не включена'}`;
  },
};

export function call(path, { method = 'GET', body, key, settings = active('yookassa') } = {}) {
  if (!settings) throw new AppError(503, 'ЮKassa не подключена');
  return request(`https://api.yookassa.ru/v3/${path}`, {
    method, body, timeout: 20_000,
    headers: { Authorization: `Basic ${Buffer.from(`${settings.shopId}:${settings.secretKey}`).toString('base64')}`, ...(key && { 'Idempotence-Key': key }) },
  });
}

// У уведомлений ЮKassa нет подписи, поэтому на слово им не верим: берем только номер платежа,
// а состояние спрашиваем у самой ЮKassa.
export const getPayment = (id) => call(`payments/${encodeURIComponent(id)}`);
export const getRefund = (id) => call(`refunds/${encodeURIComponent(id)}`);
export const listRefunds = async (paymentId) => (await call(`refunds?payment_id=${encodeURIComponent(paymentId)}`))?.items || [];
export const listReceipts = async (paymentId) => (await call(`receipts?payment_id=${encodeURIComponent(paymentId)}`))?.items || [];
