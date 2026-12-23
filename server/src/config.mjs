// Настройки процесса: server/.env и переменные окружения. Ключи сервисов лежат в базе (settings.mjs), не здесь.
import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';

export const SERVER = path.resolve(import.meta.dirname, '..');
export const ROOT = path.resolve(SERVER, '..');

// Файл читаем в свой объект, а не в process.env: этот модуль импортирует и панель, ее окружение менять нельзя.
const envFile = path.join(SERVER, '.env');
const file = fs.existsSync(envFile) ? parseEnv(fs.readFileSync(envFile, 'utf8')) : {};
const env = (key, fallback = '') => process.env[key] || file[key] || fallback;

// Тесты работают только со своей базой и заглушками (test/helpers.mjs). Без них сервер в тестовом запуске не стартует,
// иначе проверка могла бы записать заказ в рабочую базу или уйти в настоящий сервис.
if (process.env.NODE_TEST_CONTEXT && !(process.env.SHOP_DATA && process.env.SHOP_TEST_UPSTREAM)) throw new Error('Тест подключил модуль раньше стенда: импортируйте его через test/helpers.mjs');

const data = path.resolve(env('SHOP_DATA', path.join(SERVER, 'data')));
fs.mkdirSync(path.join(data, 'backups'), { recursive: true, mode: 0o700 });

const siteUrl = env('SITE_URL').replace(/\/+$/, '');

export const config = {
  host: env('SHOP_HOST', '127.0.0.1'),
  port: Number(env('SHOP_PORT', '8791')),
  production: Boolean(siteUrl),
  // Локально сайт и /api/ отдает сервер панели на 8790, поэтому ссылки ведут туда.
  siteUrl: siteUrl || env('LOCAL_SITE', 'http://localhost:8790'),
  allowedOrigins: env('ALLOWED_ORIGINS').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean),
  // Страница, куда ЮKassa возвращает покупателя. Токен заказа добавляется сам.
  returnPath: env('RETURN_PATH', '/cart/'),
  products: path.resolve(ROOT, env('PRODUCTS_JSON', 'src/data/products.json')),
  // Цены и наличие, измененные в панели: файл появляется после первой публикации.
  overrides: path.resolve(ROOT, env('CMS_PRODUCTS_JSON', 'admin/data/export/products.json')),
  routes: path.resolve(ROOT, env('ROUTES_JSON', 'src/routes.json')),
  db: path.join(data, 'shop.db'),
  backups: path.join(data, 'backups'),
  // Только для тестов: все внешние запросы уходят на локальную заглушку. Другой адрес не принимается.
  testUpstream: /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.SHOP_TEST_UPSTREAM || '') ? process.env.SHOP_TEST_UPSTREAM : '',
};

export const TARIFFS = JSON.parse(fs.readFileSync(path.join(SERVER, 'delivery.json'), 'utf8'));
export const PACKAGES = JSON.parse(fs.readFileSync(process.env.SHOP_PACKAGES || path.join(SERVER, 'packages.json'), 'utf8'));

export function seller() {
  return JSON.parse(fs.readFileSync(config.routes, 'utf8')).seller;
}
