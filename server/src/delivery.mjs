// Способы доставки и оплаты и их цена. Правила продаж лежат в server/delivery.json и должны совпадать со страницей /delivery/.
import fs from 'node:fs';
import { config, TARIFFS } from './config.mjs';
import { packageOf, priceCart } from './catalog.mjs';
import { active } from './settings.mjs';
import * as cdek from './services/cdek.mjs';
import { AppError, line, rub } from './util.mjs';

export const DELIVERY = { courier: 'Курьер по Москве', cdek: 'Пункт выдачи СДЭК', post: 'Почта России', pickup: 'Самовывоз', manager: 'Согласовать с менеджером' };
export const PAYMENT = { manager: 'Согласовать с менеджером', card: 'Картой онлайн', cod: 'При получении', invoice: 'По счету для компаний', installments: 'Частями' };

const pickupPoint = () => { try { return JSON.parse(fs.readFileSync(config.routes, 'utf8')).contacts?.pickup || null; } catch { return null; } };

// price: null значит «точную цену назовет менеджер»: такой заказ нельзя оплатить, пока менеджер не впишет сумму.
export async function deliveryOptions(cart, { cityCode = '' } = {}) {
  const free = cart.items_total >= TARIFFS.freeFrom;
  const list = [
    { id: 'courier', price: free ? 0 : TARIFFS.courierPrice, days: '1', needs: ['address'] },
    { id: 'cdek', price: free ? 0 : null, from: TARIFFS.cdekFrom, days: '2-7', needs: ['address'] },
    { id: 'post', price: null, from: TARIFFS.postFrom, days: '5-14', needs: ['address'] },
  ];
  if (pickupPoint()) list.push({ id: 'pickup', price: 0, days: '', needs: [] });
  list.push({ id: 'manager', price: null, days: '', needs: [] });

  const option = list[1], pack = packageOf(cart.items);
  if (active('cdek') && pack && /^\d{1,7}$/.test(cityCode)) {
    try {
      const calc = await cdek.price(cityCode, pack);
      option.days = calc.days;
      if (!free) option.price = Math.max(calc.price, TARIFFS.cdekFrom);
    } catch (e) {
      console.error('Расчет СДЭК не удался:', e.message); // заказ оформляется, цену подтвердит менеджер
    }
  }
  return list.map((o) => ({ ...o, name: DELIVERY[o.id] }));
}

export function paymentOptions(total, deliveryId) {
  return [
    active('yookassa') && { id: 'card', needs: ['email'] },
    ['courier', 'pickup'].includes(deliveryId) && { id: 'cod', needs: [] },
    { id: 'invoice', needs: ['company', 'inn'] },
    total >= TARIFFS.installmentsFrom && { id: 'installments', needs: [] },
    { id: 'manager', needs: [] },
  ].filter(Boolean).map((o) => ({ ...o, name: PAYMENT[o.id] }));
}

export async function quote(body) {
  const cart = priceCart(body?.items);
  const delivery = await deliveryOptions(cart, { cityCode: line(body.city_code, 7) });
  const chosen = delivery.find((d) => d.id === body.delivery);
  const total = cart.items_total + (chosen?.price ?? 0);
  return {
    ...cart, free_from: TARIFFS.freeFrom, until_free: Math.max(0, TARIFFS.freeFrom - cart.items_total),
    delivery, payment: paymentOptions(total, chosen?.id), delivery_price: chosen ? chosen.price : null, total, final: Boolean(chosen) && chosen.price !== null,
  };
}

export function assertPayment(id, total, deliveryId) {
  if (paymentOptions(total, deliveryId).some((p) => p.id === id)) return;
  const why = {
    card: 'Онлайн-оплата пока не подключена, выберите другой способ', cod: 'При получении можно оплатить только доставку курьером по Москве',
    installments: `Оплата частями доступна от ${rub(TARIFFS.installmentsFrom)}`,
  }[id];
  throw new AppError(400, why || 'Выберите способ оплаты', { field: 'payment' });
}
