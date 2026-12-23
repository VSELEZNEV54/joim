// Битрикс24, REST 3.0. Заявка становится лидом (или сделкой, если лиды в портале выключены), заказ становится сделкой с товарами.
import { card, asText } from '../messages.mjs';
import { itemsOf, orderRow } from '../orders.mjs';
import { AppError, json, request, sameSecret } from '../util.mjs';
import { applyStage, commentFor, linkOf, patchLink, saveLink, stageFields, stageFor } from './crm.mjs';

const ID = 'bitrix24';
export const meta = {
  id: ID, title: 'Битрикс24', summary: 'Заявка становится лидом, заказ сделкой с товарами. Этапы и статусы синхронизируются в обе стороны.',
  openLabel: 'Открыть Битрикс24', openUrl: 'https://www.bitrix24.ru/',
  fields: [
    { key: 'webhook', label: 'Адрес входящего вебхука', secret: true, placeholder: 'https://ваш-портал.bitrix24.ru/rest/1/abc123/' },
    { key: 'responsibleId', label: 'ID ответственного (необязательно)', placeholder: '1' },
    { key: 'categoryId', label: 'ID воронки сделок (необязательно)', placeholder: '0' },
    ...stageFields('NEW или C9:NEW'),
    { key: 'appToken', label: 'Токен исходящего вебхука (необязательно)', secret: true, help: 'Нужен, чтобы этап, измененный в Битрикс24, менял статус заказа.' },
  ],
  steps: [
    'Откройте «Разработчикам», «Другое», «Входящий вебхук». В правах отметьте CRM и сохраните.',
    'Скопируйте адрес вебхука целиком и вставьте в первое поле.',
    'Чтобы сделка двигалась вместе с заказом, впишите коды этапов воронки. Пустые этапы сайт не трогает.',
    'Для обратной связи создайте «Исходящий вебхук» с событием ONCRMDEALUPDATE, адрес: ваш сайт и /api/hooks/bitrix24. Его токен вставьте в последнее поле.',
    'Нажмите «Проверить»: сервер спросит режим CRM, ничего не создавая.',
  ],
  validate(s) {
    if (!/^https:\/\/[\w.-]+(:\d+)?\/rest\/\d+\/\w+\/?$/.test(s.webhook || '')) throw new AppError(400, 'Вебхук начинается с https:// и заканчивается на /rest/номер/код/');
    for (const key of ['responsibleId', 'categoryId']) if (s[key] && !/^\d+$/.test(s[key])) throw new AppError(400, 'ID ответственного и воронки: числа');
  },
  async test(s) { return `портал ответил, CRM ${await leadsEnabled(s) ? 'с лидами' : 'без лидов: заявки станут сделками'}`; },
};

const call = async (s, method, body = {}, key) => (await request(s.webhook.replace('/rest/', '/rest/api/').replace(/\/?$/, `/${method}`), { body, headers: key ? { 'Idempotency-Key': key } : {} }))?.result;
const leadsEnabled = async (s) => Boolean((await call(s, 'crm.lead.isenabled')).enabled);
const phones = (c) => (c.phone_digits ? [{ valueTypeId: 'WORK', value: `+${c.phone_digits}` }] : []);
const emails = (c) => (c.email ? [{ valueTypeId: 'WORK', value: c.email }] : []);

async function contactId(s, c, key) {
  // Поиск дублей по номеру есть только в прежней версии REST: он сам приводит номера к одному виду.
  const old = async (type, value) => (await request(s.webhook.replace(/\/?$/, '/crm.duplicate.findbycomm.json'), { body: { entity_type: 'CONTACT', type, values: [value] } }))?.result?.CONTACT?.[0];
  const found = (c.phone_digits && await old('PHONE', `+${c.phone_digits}`)) || (c.email && await old('EMAIL', c.email));
  if (found) return Number(found);
  return (await call(s, 'crm.contact.add', { fields: { name: c.name || 'Без имени', phone: phones(c), email: emails(c), sourceId: 'WEB', ...(s.responsibleId && { assignedById: Number(s.responsibleId) }) } }, `${key}:contact`)).id;
}

export async function send(s, job) {
  if (job.event === 'pull') return pull(s, job);
  const { title, rows, contact } = card(job.entity, job.entity_id), originId = `${job.entity}-${job.entity_id}`;
  let link = linkOf(ID, job.entity, job.entity_id), created = '';
  if (!link) {
    const type = job.entity === 'lead' && await leadsEnabled(s) ? 'lead' : 'deal';
    // Прошлая попытка могла дойти без ответа: сначала ищем карточку по нашему номеру.
    let id = job.attempts ? (await call(s, `crm.${type}.list`, { select: ['id'], filter: [['originatorId', '=', 'joim'], ['originId', '=', originId]] })).items?.[0]?.id : 0;
    if (!id) {
      const utm = Object.fromEntries(Object.entries(contact.utm).filter(([k]) => k.startsWith('utm_')).map(([k, v]) => [k.slice(4), v]));
      const fields = {
        title, comments: asText(rows), sourceId: 'WEB', sourceDescription: contact.form || 'Корзина сайта', originatorId: 'joim', originId,
        ...(Object.keys(utm).length && { utm }), ...(s.responsibleId && { assignedById: Number(s.responsibleId) }),
      };
      if (type === 'lead') Object.assign(fields, { name: contact.name || 'Без имени', phone: phones(contact), email: emails(contact) });
      else {
        fields.contactId = await contactId(s, contact, job.key);
        if (s.categoryId) fields.categoryId = Number(s.categoryId);
        if (s.stage_new) fields.stageId = s.stage_new;
        if (job.entity === 'order') Object.assign(fields, { opportunity: contact.total, currencyId: 'RUB', isManualOpportunity: true });
      }
      id = (await call(s, `crm.${type}.add`, { fields }, `${job.key}:add`)).id;
    }
    // Этап новой сделки запоминаем, чтобы потом отличать ход менеджера от эха собственных правок.
    saveLink(ID, job.entity, job.entity_id, type, id, { stage: job.entity === 'order' ? (await call(s, 'crm.deal.get', { id: Number(id), select: ['id', 'stageId'] })).item.stageId : '' });
    link = linkOf(ID, job.entity, job.entity_id);
    created = `${type === 'lead' ? 'Лид' : 'Сделка'} ${id}`;
  }
  if (job.entity === 'lead') return created || 'Уже передано';

  const order = orderRow(job.entity_id), id = Number(link.remote_id), stage = stageFor(s, job, order);
  if (['created', 'status'].includes(job.event)) {
    const items = itemsOf(order.id).map((i) => ({ productName: i.name, price: i.price, quantity: i.qty }));
    if (order.delivery_price) items.push({ productName: 'Доставка', price: order.delivery_price, quantity: 1 });
    await call(s, 'crm.deal.productrow.replace', { ownerId: id, items });
  }
  if (job.event !== 'created' || (stage && stage !== s.stage_new)) {
    await call(s, 'crm.deal.update', { id, fields: { opportunity: order.total, ...(stage && { stageId: stage }) } });
    if (stage) patchLink(ID, 'order', order.id, { stage });
  }
  const comment = commentFor(job, order);
  if (comment) await call(s, 'crm.deal.timeline.comment.add', { fields: { ownerId: id, text: comment } }, `${job.key}:comment`);
  return created || `Сделка ${id} обновлена`;
}

/* ---------- обратная связь ---------- */
// В уведомлении только номер сделки. Проверяем токен, состояние спрашиваем у портала.
export function readHook(s, body) {
  if (!sameSecret(body?.['auth[application_token]'] ?? body?.auth?.application_token, s.appToken)) throw new AppError(403, 'Неверный токен');
  return String(body?.event || '').toUpperCase() === 'ONCRMDEALUPDATE' ? String(body['data[FIELDS][ID]'] ?? body.data?.FIELDS?.ID ?? '') : '';
}
async function pull(s, job) {
  const deal = (await call(s, 'crm.deal.get', { id: Number(json(job.payload).remote), select: ['id', 'stageId'] })).item;
  return applyStage(ID, s, job.entity_id, deal.stageId);
}
