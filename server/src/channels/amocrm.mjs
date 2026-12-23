// amoCRM, API v4. И заявка, и заказ становятся сделкой с контактом.
import { asText, card } from '../messages.mjs';
import { orderRow } from '../orders.mjs';
import { AppError, json, request, sameSecret } from '../util.mjs';
import { applyStage, commentFor, linkOf, patchLink, saveLink, stageFields, stageFor } from './crm.mjs';

const ID = 'amocrm';
export const meta = {
  id: ID, title: 'amoCRM', summary: 'Заявка и заказ становятся сделкой с контактом. Этапы и статусы синхронизируются в обе стороны.',
  openLabel: 'Открыть amoCRM', openUrl: 'https://www.amocrm.ru/',
  fields: [
    { key: 'domain', label: 'Адрес аккаунта', placeholder: 'ваш-аккаунт.amocrm.ru' },
    { key: 'token', label: 'Долгосрочный токен', secret: true, placeholder: 'eyJ0eXAi…' },
    { key: 'pipelineId', label: 'ID воронки (необязательно)', placeholder: '1234567' },
    ...stageFields('ID этапа, число'),
    { key: 'hookSecret', label: 'Секрет для уведомлений (необязательно)', secret: true, placeholder: 'от 16 латинских букв и цифр', help: 'Придумайте сами. Он станет частью адреса, на который amoCRM присылает изменения.' },
  ],
  steps: [
    'В amoCRM откройте «Настройки», «Интеграции» и создайте внешнюю интеграцию с доступом к сделкам и контактам.',
    'На вкладке «Ключи и доступы» выпустите долгосрочный токен. У него есть срок: запишите дату замены.',
    'Впишите адрес аккаунта и токен. ID воронки и этапов видны в адресе страницы и в настройках воронки.',
    'Для обратной связи добавьте в «Настройки», «Интеграции», «WebHooks» событие «Смена статуса сделки», адрес: ваш сайт и /api/hooks/amocrm/секрет. Раздел есть не на всех тарифах.',
    'Нажмите «Проверить»: сервер спросит название аккаунта, ничего не создавая.',
  ],
  validate(s) {
    if (!/^[a-z0-9-]+\.(amocrm\.ru|amocrm\.com|kommo\.com)$/.test(s.domain || '')) throw new AppError(400, 'Адрес аккаунта: например, joim.amocrm.ru');
    if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(s.token || '')) throw new AppError(400, 'Долгосрочный токен: длинная строка из трех частей через точку');
    if (Object.entries(s).some(([k, v]) => (k === 'pipelineId' || k.startsWith('stage_')) && v && !/^\d+$/.test(v))) throw new AppError(400, 'ID воронки и этапов: числа');
    if (s.hookSecret && !/^[\w-]{16,100}$/.test(s.hookSecret)) throw new AppError(400, 'Секрет: от 16 латинских букв и цифр');
  },
  async test(s) { return `аккаунт «${(await call(s, 'account')).name}»`; },
};

const call = (s, path, method = 'GET', body) => request(`https://${s.domain}/api/v4/${path}`, { method, body, headers: { Authorization: `Bearer ${s.token}` } });
const digitsOf = (contact, code) => (contact.custom_fields_values || []).filter((f) => f.field_code === code).flatMap((f) => f.values).map((v) => String(v.value));

async function contactFor(s, c) {
  const query = c.phone_digits.slice(-10) || c.email;
  const found = (await call(s, `contacts?query=${encodeURIComponent(query)}`))?._embedded?.contacts
    ?.find((x) => (c.phone_digits ? digitsOf(x, 'PHONE').some((v) => v.replace(/\D/g, '').endsWith(query)) : digitsOf(x, 'EMAIL').some((v) => v.toLowerCase() === query)));
  if (found) return { id: found.id };
  return {
    first_name: c.name || 'Без имени',
    custom_fields_values: [c.phone_digits && ['PHONE', `+${c.phone_digits}`], c.email && ['EMAIL', c.email]].filter(Boolean).map(([field_code, value]) => ({ field_code, values: [{ value, enum_code: 'WORK' }] })),
  };
}
const note = (s, id, text) => call(s, `leads/${id}/notes`, 'POST', [{ note_type: 'common', params: { text } }]);

export async function send(s, job) {
  if (job.event === 'pull') return pull(s, job);
  const { title, rows, contact } = card(job.entity, job.entity_id);
  // Название начинается с номера, по нему и находим сделку, если прошлая попытка дошла без ответа.
  const name = job.entity === 'order' ? `Заказ ${contact.number}` : `Заявка № ${contact.id}: ${contact.kind_name}`;
  let link = linkOf(ID, job.entity, job.entity_id), created = '';
  if (!link) {
    let id = job.attempts ? (await call(s, `leads?query=${encodeURIComponent(name)}`))?._embedded?.leads?.find((l) => l.name === name)?.id : 0;
    if (!id) {
      const [row] = await call(s, 'leads/complex', 'POST', [{
        name, ...(job.entity === 'order' && { price: contact.total }), ...(s.pipelineId && { pipeline_id: Number(s.pipelineId) }), ...(s.stage_new && { status_id: Number(s.stage_new) }),
        _embedded: { contacts: [await contactFor(s, contact)], tags: [{ name: 'Сайт' }] },
      }]);
      id = row.id;
    }
    saveLink(ID, job.entity, job.entity_id, 'lead', id, { stage: job.entity === 'order' ? (await call(s, `leads/${id}`)).status_id : '', ready: 0 });
    link = linkOf(ID, job.entity, job.entity_id);
  }
  // Подробности заявки лежат в примечании. Пока оно не записано, сделка считается неполной и повтор его допишет.
  if (!link.ready) {
    await note(s, link.remote_id, `${title}\n${asText(rows)}`);
    patchLink(ID, job.entity, job.entity_id, { ready: 1 });
    created = `Сделка ${link.remote_id}`;
  }
  if (job.entity === 'lead') return created || 'Уже передано';

  const order = orderRow(job.entity_id), id = link.remote_id, stage = stageFor(s, job, order);
  if (job.event !== 'created' || (stage && stage !== s.stage_new)) {
    await call(s, `leads/${id}`, 'PATCH', { price: order.total, ...(stage && { status_id: Number(stage), ...(s.pipelineId && { pipeline_id: Number(s.pipelineId) }) }) });
    if (stage) patchLink(ID, 'order', order.id, { stage });
  }
  const comment = commentFor(job, order);
  if (comment) await note(s, id, comment);
  return created || `Сделка ${id} обновлена`;
}

/* ---------- обратная связь ---------- */
export function readHook(s, body, secret) {
  if (!sameSecret(secret, s.hookSecret)) throw new AppError(403, 'Неверный адрес');
  return [...new Set(Object.entries(body || {}).filter(([k]) => /^leads\[(status|update)\]\[\d+\]\[id\]$/.test(k)).map(([, v]) => String(v)))].slice(0, 50);
}
async function pull(s, job) {
  const lead = await call(s, `leads/${Number(json(job.payload).remote)}`);
  return applyStage(ID, s, job.entity_id, lead.status_id);
}
