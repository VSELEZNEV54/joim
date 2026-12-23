// Подстановка легких WebP-копий в готовый HTML. Копии делает scripts/webp.mjs и записывает отпечаток оригинала в webp.lock.json.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const LOCK = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data/webp.lock.json');
export const fingerprint = (buf) => createHash('sha1').update(buf).digest('hex').slice(0, 12);

/** publicDir: папка, где лежит /assets. Возвращает функцию: html → html с копиями там, где они есть и не устарели. */
export function webpSwap(publicDir) {
  let lock = {};
  try { lock = JSON.parse(readFileSync(LOCK, 'utf8')); } catch { /* копий еще нет */ }
  const cache = new Map();
  const pick = (u) => {
    if (!cache.has(u)) {
      const file = path.join(publicDir, u);
      const ok = lock[u] && existsSync(file) && existsSync(file + '.webp') && fingerprint(readFileSync(file)) === lock[u];
      cache.set(u, ok ? u + '.webp' : u);
    }
    return cache.get(u);
  };
  const JPG = '(\\/assets\\/img\\/[^"?#]+\\.jpe?g)"';
  const attrs = new RegExp(`(\\s(?:src|href|poster|data-poster)=")${JPG}`, 'g');
  // только картинки на странице: og:image, JSON-LD, ссылки на оригинал и data-full не трогаем
  return (html) => html.replace(/<(?:(?:img|video|source|button)\b|link rel="preload" as="image")[^>]*>/g, (tag) => tag
    .replace(attrs, (_, a, u) => `${a}${pick(u)}"`)
    .replace(/(\s(?:image)?srcset=")([^"]*)/g, (_, a, set) => a + set.replace(/\/assets\/img\/[^\s,]+\.jpe?g(?=\s|,|$)/g, pick)));
}
