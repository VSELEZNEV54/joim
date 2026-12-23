// Тексты уведомлений: один и тот же состав для почты, Telegram и CRM.
import { config } from './config.mjs';
import { describeLead, leadRow } from './leads.mjs';
import { describeOrder, orderRow } from './orders.mjs';
import { json, rub } from './util.mjs';

const link = (page) => (!page ? '' : page.startsWith('/') ? `${config.siteUrl}${page}` : page);
const source = (utm, referrer) => [utm.utm_source, utm.utm_medium, utm.utm_campaign].filter(Boolean).join(' / ') || referrer;
const filled = (rows) => rows.filter(([, value]) => value !== '' && value !== null && value !== undefined);
export const asText = (rows) => rows.map(([label, value]) => `${label}: ${value}`).join('\n');

// personal: false убирает все, по чему можно узнать человека, вместе со свободным текстом: в нем пишут что угодно.
function leadCard(id, personal) {
  const l = describeLead(leadRow(id));
  return {
    title: `Заявка № ${l.id}: ${l.kind_name}`, contact: l,
    rows: filled([
      ...(personal ? [['Имя', l.name], ['Телефон', l.phone], ['Почта', l.email]] : []),
      ['Товар', l.product_name], ...(personal ? l.fields.map((f) => [f.label, f.value]) : []), ['Сообщение', personal ? l.message : ''],
      ['Форма', l.form], ['Страница', link(l.page)], ['Источник', source(l.utm, l.referrer)],
    ]),
  };
}
function orderCard(id, personal) {
  const o = describeOrder(orderRow(id));
  return {
    title: `Заказ ${o.number} на ${rub(o.total)}`, contact: o,
    rows: filled([
      ...(personal ? [['Имя', o.name], ['Телефон', o.phone], ['Почта', o.email]] : []),
      ['Состав', o.items.map((i) => `${i.name} x ${i.qty}, ${rub(i.sum)}`).join('; ')],
      ['Доставка', `${o.delivery.method_name}, ${o.delivery_price === null ? 'цена не рассчитана' : o.delivery_price ? rub(o.delivery_price) : 'бесплатно'}`],
      ...(personal ? [['Адрес', o.delivery.address]] : []), ['Трек-номер', o.delivery.track], ['Итого', rub(o.total)],
      ['Оплата', `${o.payment.method_name}, ${o.payment.status_name.toLowerCase()}`],
      ...(personal ? [['Компания', [o.company.name, o.company.inn && `ИНН ${o.company.inn}`, o.company.kpp && `КПП ${o.company.kpp}`, o.company.address].filter(Boolean).join(', ')], ['Комментарий', o.comment]] : []),
      ['Источник', source(o.utm, o.referrer)],
    ]),
  };
}
export const card = (entity, id, { personal = true } = {}) => (entity === 'lead' ? leadCard : orderCard)(id, personal);

// Заголовок уведомления менеджеру по событию.
export function headline(job, title) {
  const payload = json(job.payload);
  return {
    created: `Новый: ${title}`.replace('Новый: Заявка', 'Новая заявка').replace('Новый: Заказ', 'Новый заказ'),
    paid: `Оплачен: ${title}`.replace('Оплачен: Заказ', 'Оплачен заказ'), refunded: `Деньги возвращены: ${title}`,
    alert: `${payload.text}. ${title}`, failed: `Не дошло в ${payload.channel}: ${title}`,
  }[job.event] || title;
}
