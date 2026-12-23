#!/usr/bin/env node
// Сообщает Яндексу и другим участникам IndexNow, какие страницы изменились после публикации. Google в IndexNow не участвует.
//   SITE_URL=https://joim-store.ru node scripts/indexnow.mjs <папка сайта>          отправить изменившиеся адреса
//   SITE_URL=https://joim-store.ru node scripts/indexnow.mjs <папка сайта> --all    отправить все: один раз, в день запуска домена
//   node scripts/indexnow.mjs [store]                                               без SITE_URL только показать, что ушло бы
// Запускать после того, как новая версия уже открывается на домене (панель делает это сама после подмены папки).
// Прошлая версия хранится в admin/data/indexnow.json (другой путь: INDEXNOW_STATE). Нет файла: снимок сохраняется, ничего не отправляется.
// Если отправка не прошла, снимок не обновляется, и эти адреса уйдут в следующий раз.
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { plain } from '../src/seo.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const DIR = path.resolve(args.find((a) => !a.startsWith('--')) || path.join(ROOT, 'store'));
const STATE = path.resolve(process.env.INDEXNOW_STATE || path.join(ROOT, 'admin/data/indexnow.json'));
const ENDPOINT = process.env.INDEXNOW_ENDPOINT || 'https://yandex.com/indexnow';
const site = JSON.parse(await readFile(path.join(ROOT, 'src/routes.json'), 'utf8'));
const origin = new URL(process.env.SITE_URL || site.origin).origin;
const key = site.seo?.indexNowKey;
// реальная отправка только с боевого домена и только когда его адрес передан явно
const live = !!process.env.SITE_URL && origin === new URL(site.origin).origin && process.env.SITE_NOINDEX !== '1' && !args.includes('--dry');

/* версия страницы: мета, текст и картинки внутри <main>. Шапка, подвал и дата сборки на нее не влияют */
async function snapshot() {
  const out = {};
  for (const f of (await readdir(DIR, { recursive: true })).filter((x) => x.endsWith('.html'))) {
    const html = await readFile(path.join(DIR, f), 'utf8');
    const head = html.split('</head>')[0];
    const url = origin + '/' + f.split(path.sep).join('/').replace(/index\.html$/, '');
    if (/<meta name="robots" content="[^"]*noindex/i.test(head) || /<link rel="canonical" href="([^"]*)"/.exec(head)?.[1] !== url) continue;
    const main = (/<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html)?.[1] || '').replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '');
    const parts = [/<title>([\s\S]*?)<\/title>/.exec(head)?.[1], /name="description" content="([^"]*)"/.exec(head)?.[1], plain(main), ...[...main.matchAll(/<img\b[^>]*\ssrc="([^"]*)"/g)].map((m) => m[1])];
    out[url] = createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 16);
  }
  return out;
}

async function save(pages, last) {
  await mkdir(path.dirname(STATE), { recursive: true });
  await writeFile(STATE + '.tmp', JSON.stringify({ origin, saved: new Date().toISOString(), last, pages }, null, 1) + '\n');
  await rename(STATE + '.tmp', STATE);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function send(urlList) {
  const body = JSON.stringify({ host: new URL(origin).host, key, keyLocation: `${origin}/${key}.txt`, urlList });
  let status = 0, reason = '';
  for (let n = 1; n <= 3; n++) {
    try {
      const r = await fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body, signal: AbortSignal.timeout(10_000) });
      status = r.status; reason = (await r.text()).slice(0, 200);
      if (status === 200 || status === 202) return { ok: true, status, tries: n };
      if (status !== 429 && status < 500) return { ok: false, status, reason, tries: n }; // неверный ключ или адреса: повтор не поможет
      if (n < 3) await wait(Math.min((+r.headers.get('retry-after') || 2 ** n) * 1000, 20_000));
    } catch (e) { status = 0; reason = e.message; if (n < 3) await wait(2 ** n * 1000); }
  }
  return { ok: false, status, reason, tries: 3 };
}

if (!key) { console.log('IndexNow: в src/routes.json нет seo.indexNowKey, пропускаю.'); process.exit(0); }
const now = await snapshot();
const prevFile = await readFile(STATE, 'utf8').then(JSON.parse, (e) => { if (e.code === 'ENOENT') return null; throw new Error(`не читается ${STATE}: ${e.message}`); });
const prev = prevFile?.origin === origin ? prevFile.pages : null;
const all = args.includes('--all');
const added = Object.keys(now).filter((u) => !prev || !(u in prev));
const changed = prev ? Object.keys(now).filter((u) => u in prev && prev[u] !== now[u]) : [];
const removed = prev ? Object.keys(prev).filter((u) => !(u in now)) : [];

if (!Object.keys(now).length) throw new Error(`в ${DIR} нет страниц для индекса с адресом ${origin}`);
if (prev && removed.length > Object.keys(prev).length / 2 && !all) throw new Error(`пропало ${removed.length} страниц из ${Object.keys(prev).length}: похоже на неполную сборку, ничего не отправляю`);
if (!prev && !all) {
  if (live) await save(now, { first: true });
  console.log(`IndexNow: прошлой версии нет. ${live ? 'Снимок сохранен' : 'Пробный запуск, снимок не сохранен'}, страниц ${Object.keys(now).length}. Отправить все сразу: добавьте --all.`);
  process.exit(0);
}
const urls = all ? [...Object.keys(now), ...removed] : [...added, ...changed, ...removed];
if (!urls.length) { console.log('IndexNow: страницы не изменились.'); process.exit(0); }
console.log(`IndexNow: новых ${added.length}, измененных ${changed.length}, удаленных ${removed.length}, к отправке ${urls.length}.\n${urls.map((u) => '  ' + u).join('\n')}`);
if (!live) { console.log('Пробный запуск: ничего не отправлено. Для отправки задайте SITE_URL боевого домена.'); process.exit(0); }

const keyFile = await fetch(`${process.env.INDEXNOW_KEY_ORIGIN || origin}/${key}.txt`, { signal: AbortSignal.timeout(10_000), redirect: 'manual' }).then(async (r) => (r.status === 200 ? (await r.text()).trim() : `код ${r.status}`), (e) => e.message);
if (keyFile !== key) { console.error(`IndexNow: файл ключа ${origin}/${key}.txt не открывается (${keyFile.slice(0, 80)}). Ничего не отправлено.`); process.exit(1); }
const r = await send(urls.slice(0, 10_000));
if (!r.ok) { console.error(`IndexNow: не принято, код ${r.status}, попыток ${r.tries}. ${r.reason}`); process.exit(1); }
await save(now, { at: new Date().toISOString(), status: r.status, tries: r.tries, urls: urls.length });
console.log(`IndexNow: принято, код ${r.status}${r.status === 202 ? ' (ключ еще проверяется)' : ''}.`);
