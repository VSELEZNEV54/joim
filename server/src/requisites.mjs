// Банковские реквизиты продавца и ставка НДС. Одна ставка на чеки ЮKassa и на счета.
import { seller } from './config.mjs';
import { active } from './settings.mjs';
import { AppError } from './util.mjs';

// Ставка: код для чека ЮKassa (vat_code) и строка для счета.
const VAT = { none: { code: 1, rate: 0 }, 0: { code: 2, rate: 0 }, 5: { code: 7, rate: 5 }, 7: { code: 8, rate: 7 }, 10: { code: 3, rate: 10 }, 22: { code: 11, rate: 22 } };
const vatKey = (value) => { const v = String(value ?? '').toLowerCase().replace(/[%\s]/g, ''); return ['безндс', 'нет', 'none'].includes(v) ? 'none' : v; };

export function vat() {
  const s = active('requisites');
  return (s && VAT[vatKey(s.vat)]) || null;
}
export const vatLine = (total, rate, key) => (key === 'none' ? 'Без НДС' : `В том числе НДС ${rate}%: ${(total * rate / (100 + rate)).toFixed(2).replace('.', ',')} ₽`);
export function invoiceSettings() {
  const s = active('requisites');
  return s && s.account && s.bik && s.bank && s.corr ? { ...s, vatKey: vatKey(s.vat), vatRate: VAT[vatKey(s.vat)].rate, days: Number(s.days) || 5 } : null;
}
export const canInvoice = () => Boolean(invoiceSettings());

// Контрольная сумма счета вместе с БИК: ловит опечатку в одной цифре.
function accountMatches(account, bik, correspondent) {
  const digits = (correspondent ? `0${bik.slice(4, 6)}` : bik.slice(-3)) + account;
  return [...digits].reduce((sum, d, i) => sum + (Number(d) * [7, 1, 3][i % 3]) % 10, 0) % 10 === 0;
}

export const meta = {
  id: 'requisites', title: 'Реквизиты и налог', summary: 'Ставка НДС для чеков и банковские реквизиты для счетов компаниям.',
  openLabel: '', openUrl: '',
  fields: [
    { key: 'vat', label: 'Ставка НДС', placeholder: 'без НДС', help: 'Впишите «без НДС» или число: 5, 7, 10, 22. Ставку подтверждает бухгалтер, от нее зависят чеки.' },
    { key: 'account', label: 'Расчетный счет', placeholder: '20 цифр' },
    { key: 'bank', label: 'Банк', placeholder: 'Название банка и город' },
    { key: 'bik', label: 'БИК', placeholder: '9 цифр' },
    { key: 'corr', label: 'Корреспондентский счет', placeholder: '20 цифр' },
    { key: 'days', label: 'Сколько дней действует счет', placeholder: '5' },
  ],
  steps: [
    'Спросите у бухгалтера ставку НДС на товары и впишите ее. Без ставки онлайн-оплата не включится.',
    'Чтобы выставлять счета компаниям, впишите банковские реквизиты продавца.',
    'Имя, ИНН, ОГРНИП и адрес продавца берутся с сайта, из src/routes.json.',
    'Нажмите «Проверить»: сервер сверит контрольные цифры счетов с БИК.',
  ],
  validate(s) {
    if (!VAT[vatKey(s.vat)]) throw new AppError(400, 'Ставка НДС: «без НДС» или 0, 5, 7, 10, 22');
    if (!(s.account || s.bank || s.bik || s.corr)) return;
    if (!/^\d{9}$/.test(s.bik || '')) throw new AppError(400, 'БИК: 9 цифр');
    if (!/^\d{20}$/.test(s.account || '') || !accountMatches(s.account, s.bik, false)) throw new AppError(400, 'Проверьте расчетный счет: он не подходит к этому БИК');
    if (!/^\d{20}$/.test(s.corr || '') || !accountMatches(s.corr, s.bik, true)) throw new AppError(400, 'Проверьте корреспондентский счет: он не подходит к этому БИК');
    if (!s.bank) throw new AppError(400, 'Укажите название банка');
    if (s.days && !/^([1-9]|[12]\d|30)$/.test(s.days)) throw new AppError(400, 'Срок счета: от 1 до 30 дней');
  },
  async test(s) { return s.account ? `счета сходятся с БИК, продавец ${seller().short}` : 'ставка записана, реквизиты для счетов не заполнены'; },
};
