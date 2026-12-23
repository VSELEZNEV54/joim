// Счета компаниям: номер, срок, PDF. Содержимое счета фиксируется при выставлении, поэтому PDF всегда один и тот же.
import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';
import { seller } from './config.mjs';
import { addEvent, get, insert, tx } from './db.mjs';
import { enqueue, wake } from './outbox.mjs';
import { blockers, getOrder, invoiceOf, itemsOf, orderRow } from './orders.mjs';
import { invoiceSettings, vatLine } from './requisites.mjs';
import { AppError, dateLong, json, now, rub } from './util.mjs';

// Создает счет или возвращает уже выставленный с той же суммой.
export function makeInvoice(orderId, login = null) {
  const order = orderRow(orderId);
  const current = invoiceOf(order.id);
  if (current) return current;
  const stop = blockers(order).invoice;
  if (stop) throw new AppError(409, stop);
  const s = invoiceSettings(), who = seller(), at = now();
  const items = itemsOf(order.id).map((i) => ({ name: i.name, qty: i.qty, price: i.price }));
  if (order.delivery_price) items.push({ name: 'Доставка', qty: 1, price: order.delivery_price });
  const snapshot = {
    order: order.number, seller: { name: who.name, short: who.short, inn: who.inn, ogrnip: who.ogrnip, address: who.address, bank: s.bank, bik: s.bik, account: s.account, corr: s.corr },
    buyer: json(order.company), items, total: order.total, vat: vatLine(order.total, s.vatRate, s.vatKey),
  };
  return tx(() => {
    const id = insert('invoices', { order_id: order.id, created_at: at, due_at: new Date(Date.now() + s.days * 864e5).toISOString(), amount: order.total, snapshot: JSON.stringify(snapshot) });
    addEvent('order', order.id, 'invoice', `Выставлен счет № ${id} на ${rub(order.total)}`, login);
    if (order.email) enqueue('customer', 'invoice', 'order', order.id, { key: id });
    return get('SELECT * FROM invoices WHERE id = ?', id);
  });
}
export function issueInvoice(id, user) {
  makeInvoice(id, user?.login);
  wake();
  return getOrder(id);
}

/* ---------- сумма прописью ---------- */
const ONES = ['', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять', 'десять', 'одиннадцать', 'двенадцать', 'тринадцать', 'четырнадцать', 'пятнадцать', 'шестнадцать', 'семнадцать', 'восемнадцать', 'девятнадцать'];
const TENS = ['', '', 'двадцать', 'тридцать', 'сорок', 'пятьдесят', 'шестьдесят', 'семьдесят', 'восемьдесят', 'девяносто'];
const HUNDREDS = ['', 'сто', 'двести', 'триста', 'четыреста', 'пятьсот', 'шестьсот', 'семьсот', 'восемьсот', 'девятьсот'];
const plural = (n, [one, few, many]) => (n % 100 > 10 && n % 100 < 20 ? many : n % 10 === 1 ? one : n % 10 > 1 && n % 10 < 5 ? few : many);
function triad(n, feminine) {
  const words = [HUNDREDS[Math.floor(n / 100)]], rest = n % 100;
  if (rest < 20) words.push(ONES[rest]); else words.push(TENS[Math.floor(rest / 10)], ONES[rest % 10]);
  return words.filter(Boolean).map((w) => (feminine ? { один: 'одна', два: 'две' }[w] || w : w)).join(' ');
}
export function inWords(total) {
  const m = Math.floor(total / 1e6), t = Math.floor(total / 1e3) % 1e3, r = total % 1e3;
  const text = [
    m && `${triad(m)} ${plural(m, ['миллион', 'миллиона', 'миллионов'])}`, t && `${triad(t, true)} ${plural(t, ['тысяча', 'тысячи', 'тысяч'])}`,
    r && triad(r), !total && 'ноль',
  ].filter(Boolean).join(' ');
  return `${text[0].toUpperCase()}${text.slice(1)} ${plural(total, ['рубль', 'рубля', 'рублей'])} 00 копеек`;
}

/* ---------- PDF ---------- */
const require = createRequire(import.meta.url);
const font = (name) => require.resolve(`dejavu-fonts-ttf/ttf/${name}.ttf`);
const money = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')},00`;

export function invoicePdf(invoice) {
  const d = json(invoice.snapshot), doc = new PDFDocument({ size: 'A4', margin: 42, info: { Title: `Счет № ${invoice.id}`, Author: d.seller.short } });
  const chunks = [], done = new Promise((resolve, reject) => { doc.on('data', (c) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject); });
  doc.registerFont('text', font('DejaVuSans')).registerFont('bold', font('DejaVuSans-Bold'));
  const X = 42, W = doc.page.width - 84, BOTTOM = doc.page.height - 60;
  let y = 42;

  // Таблица с рамкой: высота строки по самой высокой ячейке, перенос на новую страницу.
  const row = (cells, widths, { style = 'text', size = 8.5, align = [] } = {}) => {
    doc.font(style).fontSize(size);
    const h = Math.max(...cells.map((c, i) => doc.heightOfString(String(c), { width: widths[i] - 10 }))) + 9;
    if (y + h > BOTTOM) { doc.addPage(); y = 42; }
    let x = X;
    cells.forEach((c, i) => {
      doc.lineWidth(0.6).strokeColor('#444').rect(x, y, widths[i], h).stroke();
      doc.fillColor('#000').text(String(c), x + 5, y + 5, { width: widths[i] - 10, align: align[i] || 'left' });
      x += widths[i];
    });
    y += h;
  };
  const text = (value, { style = 'text', size = 9, gap = 6, align } = {}) => {
    doc.font(style).fontSize(size);
    const h = doc.heightOfString(value, { width: W });
    if (y + h > BOTTOM) { doc.addPage(); y = 42; }
    doc.fillColor('#000').text(value, X, y, { width: W, align });
    y += h + gap;
  };

  const bank = [W * 0.58, W * 0.14, W * 0.28];
  row([`Банк получателя\n${d.seller.bank}`, 'БИК\nКорр. счет', `${d.seller.bik}\n${d.seller.corr}`], bank);
  row([`Получатель\n${d.seller.name}\nИНН ${d.seller.inn}`, 'Счет', d.seller.account], bank);
  y += 22;
  text(`Счет на оплату № ${invoice.id} от ${dateLong(invoice.created_at)} г.`, { style: 'bold', size: 14, gap: 4 });
  text(`По заказу ${d.order}. Действует до ${dateLong(invoice.due_at)} г.`, { gap: 14 });
  text(`Поставщик: ${d.seller.name}, ИНН ${d.seller.inn}, ОГРНИП ${d.seller.ogrnip}, ${d.seller.address}`);
  text(`Покупатель: ${[d.buyer.name, `ИНН ${d.buyer.inn}`, d.buyer.kpp && `КПП ${d.buyer.kpp}`, d.buyer.address].filter(Boolean).join(', ')}`, { gap: 14 });
  const cols = [W * 0.06, W * 0.5, W * 0.1, W * 0.17, W * 0.17], align = ['center', 'left', 'center', 'right', 'right'];
  row(['№', 'Товар или услуга', 'Кол-во', 'Цена, ₽', 'Сумма, ₽'], cols, { style: 'bold', align });
  d.items.forEach((i, n) => row([n + 1, i.name, `${i.qty} шт.`, money(i.price), money(i.price * i.qty)], cols, { align }));
  y += 10;
  text(`Итого к оплате: ${money(d.total)} ₽`, { style: 'bold', size: 10.5, align: 'right', gap: 3 });
  text(d.vat, { align: 'right', gap: 12 });
  text(inWords(d.total), { style: 'bold', gap: 12 });
  text(`В назначении платежа укажите: Оплата по счету № ${invoice.id} от ${dateLong(invoice.created_at)} г., заказ ${d.order}. ${d.vat.replace(/ ₽$/, ' руб.')}`, { gap: 34 });
  text(`${d.seller.short}   ______________________`);
  doc.end();
  return done;
}
