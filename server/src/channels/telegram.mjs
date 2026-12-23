// Telegram-бот уведомлений. Только отправляет сообщения в чат менеджеров, команд не принимает.
// Личные данные покупателя по умолчанию не отправляет: серверы Telegram за границей, а политика сайта (пункт 8.2) обещает
// не передавать данные за границу без уведомления Роскомнадзора. Полный состав включают отдельным полем после уведомления.
import { asText, card, headline } from '../messages.mjs';
import { AppError, escapeHtml, request } from '../util.mjs';

const TOKEN = /^\d{5,15}:[\w-]{30,60}$/;
const api = (s) => (s.apiUrl || 'https://api.telegram.org').replace(/\/+$/, '');
export const meta = {
  id: 'telegram', title: 'Telegram', summary: 'Мгновенное уведомление о заявке, заказе и оплате в чат менеджеров.',
  openLabel: 'Открыть BotFather', openUrl: 'https://t.me/BotFather',
  fields: [
    { key: 'token', label: 'Токен бота', secret: true, placeholder: '123456789:AA…' },
    { key: 'chatId', label: 'ID чата', placeholder: '-1001234567890', help: 'Нажмите «Найти чат», когда бот уже в группе и в ней есть новое сообщение.' },
    { key: 'personal', label: 'Присылать имя, телефон и текст заявки', placeholder: 'пусто или да', help: 'Впишите «да» только после уведомления Роскомнадзора о передаче данных за границу и правки политики на сайте. Без этого бот шлет номер, состав и сумму.' },
    { key: 'apiUrl', label: 'Адрес Bot API (необязательно)', placeholder: 'https://api.telegram.org', help: 'Нужен, если с сервера в России Telegram недоступен: адрес вашего прокси.' },
  ],
  steps: [
    'Откройте BotFather, отправьте /newbot и придумайте имя. Нужен отдельный бот, не бот поддержки с сайта.',
    'Скопируйте токен и вставьте его в поле «Токен бота».',
    'Добавьте бота в рабочую группу менеджеров и напишите в ней любое сообщение.',
    'Нажмите «Найти чат», выберите группу и сохраните.',
    'Нажмите «Проверить»: в группу придет пробное сообщение.',
  ],
  validate(s) {
    if (!TOKEN.test(s.token || '')) throw new AppError(400, 'Токен бота выглядит так: 123456789:AA…');
    if (!/^-?\d{3,20}$/.test(s.chatId || '')) throw new AppError(400, 'ID чата: число, для групп начинается с минуса');
    if (s.apiUrl && !/^https:\/\/[\w.-]+(:\d+)?(\/[\w./-]*)?$/.test(s.apiUrl)) throw new AppError(400, 'Адрес Bot API должен начинаться с https://');
    if (s.personal && s.personal.toLowerCase() !== 'да') throw new AppError(400, 'Личные данные: впишите «да» или оставьте поле пустым');
  },
  async test(s) { await say(s, 'Проверка связи. Сюда будут приходить заявки и заказы с сайта JOIM.'); return 'сообщение отправлено в чат'; },
};
async function say(s, text) {
  const r = await request(`${api(s)}/bot${s.token}/sendMessage`, { body: { chat_id: s.chatId, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true } } });
  return r?.result?.message_id;
}
export async function findChats(s) {
  if (!TOKEN.test(s.token || '')) throw new AppError(400, 'Сначала вставьте токен бота');
  const chats = new Map();
  for (const u of (await request(`${api(s)}/bot${s.token}/getUpdates`, { method: 'GET' }))?.result || []) {
    const chat = (u.message || u.my_chat_member || u.channel_post)?.chat;
    if (chat) chats.set(String(chat.id), chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(' ') || chat.username || String(chat.id));
  }
  return [...chats].map(([id, title]) => ({ id, title }));
}
export async function send(s, job) {
  const personal = Boolean(s.personal), { title, rows } = card(job.entity, job.entity_id, { personal });
  const text = `<b>${escapeHtml(headline(job, title))}</b>\n\n${escapeHtml(asText(rows))}${personal ? '' : '\n\nКонтакты клиента в панели и на почте.'}`;
  return `Сообщение ${await say(s, text.slice(0, 4000))}`;
}
