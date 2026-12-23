// Товары: src/data/products.json и поверх него цены и наличие из панели. Сумма заказа считается только по этим данным,
// цену из браузера сервер не принимает.
import fs from 'node:fs';
import { config, PACKAGES } from './config.mjs';
import { AppError, plain } from './util.mjs';

let cache = null, stamp = '';
const mtime = (f) => fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0;

export function products() {
  const next = `${mtime(config.products)}:${mtime(config.overrides)}`;
  if (cache && next === stamp) return cache;
  try {
    const list = JSON.parse(fs.readFileSync(config.products, 'utf8')).products;
    const over = mtime(config.overrides) ? JSON.parse(fs.readFileSync(config.overrides, 'utf8')) : {};
    cache = new Map(list.map((p) => {
      const o = over[p.id] || {};
      const price = o.price === undefined ? p.price : o.price;
      const status = o.status || p.status;
      return [p.id, { id: p.id, name: plain(p.name), short: plain(p.short), url: p.url, price, status, canBuy: status === 'in_stock' && Number.isInteger(price) && price > 0 }];
    }));
    stamp = next;
  } catch (e) {
    // Файл могли прочитать в момент записи: работаем по прошлой версии и читаем заново при следующем запросе.
    if (!cache) throw e;
    console.error('Каталог не прочитан, работает прошлая версия:', e.message);
  }
  return cache;
}

export const productName = (id) => products().get(id)?.name || '';

// Корзина из браузера: только id и количество. Возвращает строки с ценами и то, что купить нельзя.
export function priceCart(input) {
  if (!Array.isArray(input) || !input.length) throw new AppError(400, 'Корзина пуста', { field: 'items' });
  if (input.length > 50) throw new AppError(400, 'Слишком много позиций', { field: 'items' });
  const map = products();
  const items = [], unavailable = [];
  for (const raw of input) {
    const id = typeof raw?.id === 'string' ? raw.id.slice(0, 40) : '';
    const qty = Number(raw?.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) throw new AppError(400, 'Количество товара: от 1 до 99', { field: 'items' });
    if (items.some((i) => i.id === id)) throw new AppError(400, 'Товар в корзине повторяется', { field: 'items' });
    const p = map.get(id);
    if (!p?.canBuy) { unavailable.push({ id, name: p?.name || '' }); continue; }
    items.push({ id, name: p.name, url: p.url, price: p.price, qty, sum: p.price * qty });
  }
  return { items, unavailable, items_total: items.reduce((s, i) => s + i.sum, 0) };
}

// Одна коробка на заказ: товары лежат друг на друге. null, если хотя бы у одного товара нет веса и размеров.
export function packageOf(items) {
  const parts = items.map((i) => ({ ...PACKAGES[i.id], qty: i.qty }));
  if (parts.some((p) => !(p.weight > 0 && p.length > 0 && p.width > 0 && p.height > 0))) return null;
  return {
    weight: parts.reduce((s, p) => s + p.weight * p.qty, 0),
    length: Math.ceil(Math.max(...parts.map((p) => p.length))),
    width: Math.ceil(Math.max(...parts.map((p) => p.width))),
    height: Math.ceil(parts.reduce((s, p) => s + p.height * p.qty, 0)),
  };
}
export const unitWeight = (id) => PACKAGES[id]?.weight || 0;
