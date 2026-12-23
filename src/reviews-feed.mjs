// Лента страницы «Отзывы». Источники: отзывы из src/data/products.json и src/routes.json (reviewsExtra) плюс выгрузка из кабинетов
// Wildberries и Ozon в src/data/reviews-import.json (ее создает scripts/reviews-import.mjs, без файла лента работает на том, что есть).
// Первые PAGE карточек попадают в HTML, остальные страница догружает из /assets/data/reviews.json по мере прокрутки.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const PAGE = 24;
const FILE = fileURLToPath(new URL('./data/reviews-import.json', import.meta.url));
const SOURCES = { wb: 'Wildberries', ozon: 'Ozon' };

function imported() {
  try { return JSON.parse(readFileSync(FILE, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return []; throw new Error(`src/data/reviews-import.json: ${e.message}`); }
}

export function reviewsFeed({ reviews, extra = [], products, formatDate }) {
  const all = [...reviews, ...extra, ...imported()].filter((r) => products[r.product] && (r.text || r.pros || r.cons)).map((r) => {
    const p = products[r.product], iso = r.dateIso || r.date;
    const rating = Math.min(5, Math.max(1, Math.round(r.rating || 5)));
    return { product: r.product, type: p.type, model: p.model, url: p.url, name: r.name || 'Покупатель', rating, text: r.text || '', pros: r.pros || '', cons: r.cons || '',
      dateIso: iso, dateFmt: formatDate(iso), source: r.source || '', sourceName: SOURCES[r.source] || '' };
  }).sort((a, b) => b.dateIso.localeCompare(a.dateIso));
  const ids = new Set(all.map((r) => r.product));
  const models = Object.values(products).filter((p) => ids.has(p.id)).map((p) => ({ id: p.id, model: p.model }));
  return { first: all.slice(0, PAGE), rest: all.slice(PAGE), total: all.length, more: all.length > PAGE, models };
}
