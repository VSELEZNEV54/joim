// Команды для сервера: check, connect, backup, purge.
import readline from 'node:readline/promises';
import { config, seller } from './config.mjs';
import { all, backupDb, run, tx } from './db.mjs';
import { describeFields, integrationIds, listIntegrations, saveIntegration, testIntegration } from './integrations.mjs';
import { products } from './catalog.mjs';

const [command, ...args] = process.argv.slice(2);
const commands = {
  // Что подключено и чего не хватает перед запуском.
  async check() {
    console.log(`Сайт: ${config.siteUrl}${config.production ? '' : ' (локальный запуск, SITE_URL не задан)'}`);
    console.log(`Продавец: ${seller().short}, ИНН ${seller().inn}`);
    console.log(`В продаже: ${[...products().values()].filter((p) => p.canBuy).map((p) => `${p.name} ${p.price} ₽`).join(', ')}`);
    for (const i of listIntegrations()) console.log(`${i.title}: ${i.enabled ? 'включено' : i.configured ? 'заполнено, выключено' : 'не настроено'}${i.failed ? `, ошибок ${i.failed}` : ''}`);
  },
  // Подключить сервис без панели. Секреты вводятся без показа на экране.
  async connect() {
    const [id] = args;
    if (!integrationIds.includes(id)) { console.log(`Укажите, что подключить: npm run connect -- ${integrationIds.join(' | ')}`); process.exitCode = 1; return; }
    const m = describeFields(id), current = listIntegrations().find((i) => i.id === id).settings, settings = {};
    m.steps.forEach((s, n) => console.log(`${n + 1}. ${s}`));
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const write = rl._writeToOutput?.bind(rl);
    for (const f of m.fields) {
      process.stdout.write(`\n${f.label}${f.help ? `\n  ${f.help}` : ''}\n`);
      if (f.secret && write) rl._writeToOutput = () => {};
      const value = await rl.question(`${current[f.key] ? `[${current[f.key]}] ` : ''}> `);
      if (write) rl._writeToOutput = write;
      settings[f.key] = value.trim() || current[f.key];
    }
    rl.close();
    try { console.log(`\nПроверка: ${(await testIntegration(id, settings)).message}`); saveIntegration(id, { enabled: true, settings }); console.log('Сохранено и включено.'); } catch (e) { console.error(`\n${e.message}\nНичего не сохранено.`); process.exitCode = 1; }
  },
  async backup() { console.log(`Копия: ${await backupDb()}`); },
  // Срок хранения заявок из политики сайта: год после последнего обращения. Без --yes только показывает.
  async purge() {
    const old = all('SELECT id FROM leads WHERE updated_at < ?', new Date(Date.now() - 365 * 864e5).toISOString());
    console.log(`Заявок старше года: ${old.length}`);
    if (!old.length || !args.includes('--yes')) { if (old.length) console.log('Удалить: npm run purge -- --yes'); return; }
    await backupDb();
    tx(() => { for (const { id } of old) { for (const t of ['events', 'outbox', 'crm_links']) run(`DELETE FROM ${t} WHERE entity = 'lead' AND entity_id = ?`, id); run('DELETE FROM leads WHERE id = ?', id); } });
    console.log('Удалено. Копии в CRM, почте и Telegram удаляются там же вручную.');
  },
};
if (!commands[command]) { console.log(`Команды: ${Object.keys(commands).join(', ')}`); process.exitCode = 1; } else await commands[command]();
