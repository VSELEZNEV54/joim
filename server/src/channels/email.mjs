// Почта. Два направления: менеджеру (обязательная копия каждой заявки и заказа) и покупателю.
import nodemailer from 'nodemailer';
import { invoicePdf } from '../invoices.mjs';
import { asText, card, headline } from '../messages.mjs';
import { documentsOf, invoiceOf, orderRow, payUrl, describeOrder } from '../orders.mjs';
import { active } from '../settings.mjs';
import { AppError, dateLong, escapeHtml, isEmail, json, rub } from '../util.mjs';

const recipients = (value) => String(value || '').split(',').map((v) => v.trim()).filter(Boolean);
export const meta = {
  id: 'email', title: 'Почта', summary: 'Резервная копия каждой заявки и заказа на почту менеджера, письма покупателю.',
  openLabel: '', openUrl: '',
  fields: [
    { key: 'host', label: 'Сервер SMTP', placeholder: 'smtp.yandex.ru' },
    { key: 'port', label: 'Порт', placeholder: '465' },
    { key: 'user', label: 'Логин', placeholder: 'shop@ваш-домен.ru' },
    { key: 'password', label: 'Пароль приложения', secret: true, help: 'Не пароль от ящика, а отдельный пароль приложения из настроек почты.' },
    { key: 'from', label: 'От кого (необязательно)', placeholder: 'shop@ваш-домен.ru', help: 'По умолчанию совпадает с логином.' },
    { key: 'to', label: 'Куда присылать заявки', placeholder: 'zakaz@ваш-домен.ru', help: 'Можно несколько адресов через запятую.' },
  ],
  steps: [
    'Заведите ящик на домене магазина, например в Яндекс 360.',
    'В настройках ящика включите доступ по SMTP и создайте пароль приложения.',
    'Впишите сервер, порт, логин и этот пароль. Для Яндекса: smtp.yandex.ru и 465.',
    'Укажите, на какие адреса присылать заявки.',
    'Нажмите «Проверить»: придет пробное письмо. Заявки, которые поступили раньше, уйдут сразу после включения.',
  ],
  validate(s) {
    if (!/^[a-z0-9.-]{3,100}$/i.test(s.host || '')) throw new AppError(400, 'Сервер SMTP: например, smtp.yandex.ru');
    if (!/^\d{2,5}$/.test(s.port || '')) throw new AppError(400, 'Порт: обычно 465');
    if (!recipients(s.to).length || !recipients(s.to).every(isEmail)) throw new AppError(400, 'Проверьте адреса, куда присылать заявки');
    if (!isEmail(s.from || s.user || '')) throw new AppError(400, 'Укажите адрес отправителя');
  },
  async test(s) {
    await deliver(s, { to: s.to, subject: 'Проверка почты магазина JOIM', text: 'Письмо пришло, значит заявки и заказы будут дублироваться на этот адрес.' });
    return `письмо отправлено на ${recipients(s.to).join(', ')}`;
  },
};

async function deliver(s, { to, subject, rows, text = '', replyTo, attachments, key, button }) {
  const local = ['127.0.0.1', 'localhost'].includes(s.host), port = Number(s.port);
  const transport = nodemailer.createTransport({
    host: s.host, port, secure: port === 465, requireTLS: port !== 465 && !local, ignoreTLS: local,
    auth: s.user ? { user: s.user, pass: s.password } : undefined, connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000,
  });
  const from = s.from || s.user;
  const body = [text, rows && asText(rows), button && `${button.label}: ${button.url}`].filter(Boolean).join('\n\n');
  const html = `<div style="font:16px/1.5 Arial,sans-serif;color:#111;max-width:560px">${text ? `<p>${escapeHtml(text).replace(/\n/g, '<br>')}</p>` : ''}${rows ? `<table cellpadding="0" cellspacing="0" style="font:15px/1.5 Arial,sans-serif">${rows.map(([k, v]) => `<tr><td style="padding:4px 16px 4px 0;color:#666;vertical-align:top;white-space:nowrap">${escapeHtml(k)}</td><td style="padding:4px 0">${escapeHtml(v).replace(/\n/g, '<br>')}</td></tr>`).join('')}</table>` : ''}${button ? `<p><a href="${escapeHtml(button.url)}" style="display:inline-block;padding:12px 24px;background:#111;color:#fff;text-decoration:none;border-radius:8px">${escapeHtml(button.label)}</a></p>` : ''}</div>`;
  try {
    // Один номер письма на все попытки: почтовая программа не покажет дубль.
    await transport.sendMail({ from: { name: 'JOIM', address: from }, to, subject: subject.replace(/\s+/g, ' '), text: body, html, replyTo, attachments, ...(key && { messageId: `<${key.replace(/[^\w.-]/g, '.')}@${from.split('@')[1]}>` }) });
  } finally { transport.close(); }
}

// Письмо менеджеру.
export async function send(s, job) {
  const { title, rows, contact } = card(job.entity, job.entity_id);
  const payload = json(job.payload);
  await deliver(s, { to: s.to, subject: headline(job, title), text: job.event === 'failed' ? `Сервис ответил: ${payload.response}\nПовторить отправку можно в карточке заявки или заказа.` : '', rows, replyTo: contact.email || undefined, key: job.key });
  return `Письмо на ${recipients(s.to).join(', ')}`;
}

/* ---------- письма покупателю ---------- */
const goods = (o) => [...o.items.map((i) => [i.name, `${i.qty} шт., ${rub(i.sum)}`]), ['Доставка', o.delivery_price === null ? `${o.delivery.method_name}, цену подтвердит менеджер` : `${o.delivery.method_name}, ${o.delivery_price ? rub(o.delivery_price) : 'бесплатно'}`], ['Итого', rub(o.total)]];
export async function sendCustomer(job) {
  const s = active('email');
  const row = orderRow(job.entity_id), o = describeOrder(row);
  if (!o.email) return 'Почта покупателя не указана';
  const pay = payUrl(row), payButton = pay ? { label: `Оплатить ${rub(o.total)}`, url: pay } : undefined;
  const letter = {
    created: () => ({ subject: `Заказ ${o.number} принят`, text: `${o.name}, спасибо за заказ. ${row.payment_method === 'card' && pay ? 'Если вы еще не оплатили его, это можно сделать по кнопке ниже.' : 'Менеджер свяжется с вами, чтобы подтвердить детали.'}`, rows: goods(o), button: row.payment_method === 'card' ? payButton : undefined }),
    payable: () => pay && { subject: `Заказ ${o.number} можно оплатить`, text: 'Менеджер подтвердил цену доставки. Заказ готов к оплате.', rows: goods(o), button: payButton },
    paid: () => ({ subject: `Заказ ${o.number} оплачен`, text: 'Оплата получена, собираем заказ. Чек придет отдельным письмом.', rows: goods(o) }),
    shipped: () => ({ subject: `Заказ ${o.number} в пути`, text: `Заказ передан в доставку: ${o.delivery.method_name}.`, rows: [['Трек-номер', o.delivery.track]], button: o.delivery.track_url ? { label: 'Отследить', url: o.delivery.track_url } : undefined }),
    invoice: () => {
      const inv = invoiceOf(row.id);
      return inv && { subject: `Счет № ${inv.id} по заказу ${o.number}`, text: `Счет во вложении. Он действует до ${dateLong(inv.due_at)} года.`, invoice: inv, button: { label: 'Скачать счет', url: documentsOf(row)[0].url } };
    },
  }[job.event]?.();
  if (!letter) return 'Письмо больше не нужно';
  const { invoice, ...message } = letter;
  await deliver(s, { to: o.email, ...message, replyTo: recipients(s.to)[0], key: job.key, attachments: invoice ? [{ filename: `schet-${invoice.id}.pdf`, content: await invoicePdf(invoice) }] : undefined });
  return 'Письмо отправлено';
}
