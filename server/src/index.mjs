// Запуск сервера магазина: API и фоновая очередь в одном процессе.
import { buildApp } from './app.mjs';
import { config } from './config.mjs';
import { db } from './db.mjs';
import { active } from './settings.mjs';
import { startWorker, stopWorker } from './worker.mjs';

const app = await buildApp();
await app.listen({ host: config.host, port: config.port });
startWorker();
if (!active('email')) app.log.warn('Почта не настроена: копии заявок ждут в очереди. Подключите ее в панели или командой npm run connect email');

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await app.close();
  await stopWorker();
  db.close();
  process.exit(0);
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
