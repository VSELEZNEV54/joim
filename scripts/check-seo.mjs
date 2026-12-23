#!/usr/bin/env node
// Проверка готовой сборки перед публикацией: node scripts/check-seo.mjs [папка, по умолчанию store] [--quiet]
// Читает HTML, sitemap.xml, robots.txt и feed.yml с диска, в сеть не ходит, зависимостей нет.
// Ошибка (код выхода 1) останавливает публикацию. Замечание только печатается.
// SITE_URL заменяет адрес сайта из src/routes.json, SITE_NOINDEX=1 означает стенд: там проверяем, что закрыты все страницы.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { faqFromHtml, plain } from '../src/seo.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const DIR = path.resolve(args.find((a) => !a.startsWith('--')) || path.join(ROOT, 'store'));
const site = JSON.parse(await readFile(path.join(ROOT, 'src/routes.json'), 'utf8'));
const ORIGIN = new URL(process.env.SITE_URL || site.origin).origin;
const STAND = process.env.SITE_NOINDEX === '1';

const errors = [], notes = [];
const err = (where, msg) => errors.push(`${where}: ${msg}`);
const note = (where, msg) => notes.push(`${where}: ${msg}`);

const files = (await readdir(DIR, { recursive: true })).map((f) => f.split(path.sep).join('/'));
const onDisk = new Set(files);
const urlOf = (f) => '/' + f.replace(/(^|\/)index\.html$/, '$1');
const decode = (s) => plain(s);
const one = (re, s) => [...s.matchAll(re)];
const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([a-z][\w-]*)(?:="([^"]*)")?/gi)].map((m) => [m[1].toLowerCase(), m[2] ?? '']));

/* ---------- страницы ---------- */

const pages = new Map();
for (const f of files.filter((x) => x.endsWith('.html') && !x.split('/').some((p) => p.startsWith('.')))) {
  const html = await readFile(path.join(DIR, f), 'utf8');
  const cut = html.indexOf('</head>');
  const url = urlOf(f);
  if (cut < 0) { err(url, 'нет </head>'); continue; }
  // комментарии и скрипты не считаем содержимым
  const head = html.slice(0, cut).replace(/<!--[\s\S]*?-->/g, '');
  const body = html.slice(cut).replace(/<!--[\s\S]*?-->/g, '');
  const markup = body.replace(/<script\b[\s\S]*?<\/script>/gi, '').replace(/<style\b[\s\S]*?<\/style>/gi, '').replace(/<template\b[\s\S]*?<\/template>/gi, '');
  const meta = {};
  for (const [tag] of one(/<meta\b[^>]*>/gi, head)) { const a = attrs(tag); const k = a.name || a.property; if (k) (meta[k] ||= []).push(decode(a.content || '')); }
  const main = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(markup)?.[1] ?? '';
  pages.set(url, {
    url, html, head, markup, main, meta,
    titles: one(/<title>([\s\S]*?)<\/title>/gi, head).map((m) => decode(m[1])),
    canon: one(/<link\b[^>]*rel="canonical"[^>]*>/gi, head).map((m) => attrs(m[0]).href),
    h1: one(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi, markup).map((m) => plain(m[1])),
    links: new Set(one(/<a\b[^>]*\shref="([^"]*)"/gi, markup).map((m) => m[1])),
    mainLinks: new Set(one(/<a\b[^>]*\shref="([^"]*)"/gi, main).map((m) => m[1])),
    noindex: /noindex/i.test((meta.robots || []).join()),
    ld: one(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi, html).map((m) => m[1]),
  });
}
if (!pages.size) { console.error(`В папке ${DIR} нет страниц`); process.exit(1); }

const fileFor = (u) => decodeURIComponent(u.replace(/^\//, '')) + (u.endsWith('/') ? 'index.html' : '');
const isOwn = (u) => u.startsWith('/') || u.startsWith(ORIGIN);
const local = (u) => (u.startsWith(ORIGIN) ? u.slice(ORIGIN.length) || '/' : u).split(/[?#]/)[0];
const indexed = [...pages.values()].filter((p) => !p.noindex && p.url !== '/404.html');
const inbound = new Map(indexed.map((p) => [p.url, 0]));
const nodesOf = (raw) => { const d = JSON.parse(raw); return d['@graph'] || (Array.isArray(d) ? d : [d]); };

for (const p of pages.values()) {
  const { url, meta } = p;
  const isIndexed = !p.noindex && url !== '/404.html';
  const bad = isIndexed ? err : note;
  if (p.titles.length !== 1 || !p.titles[0]) err(url, `title: ${p.titles.length} шт., нужен один непустой`);
  if ((meta.description || []).length !== 1 || !meta.description[0]) bad(url, `description: ${(meta.description || []).length} шт., нужен один непустой`);
  if ((meta.robots || []).length !== 1) err(url, `meta robots: ${(meta.robots || []).length} шт., нужен один`);
  if (p.h1.length !== 1 || !p.h1[0]) bad(url, `h1: ${p.h1.length} шт., нужен один непустой`);
  if (!/<html[^>]*\slang="ru"/.test(p.html)) err(url, 'у html нет lang="ru"');
  if (!/<meta charset="utf-8">/i.test(p.head) || !meta.viewport) err(url, 'нет charset или viewport');
  if (STAND && !p.noindex) err(url, 'стенд, а страница открыта для индексации');

  // недоделанные подстановки в видимом тексте и мете
  const text = plain(p.markup) + ' ' + [...p.titles, ...Object.values(meta).flat()].join(' ');
  const leak = /\{\{[^}]*\}?\}?|\bundefined\b|\bNaN\b|\[object |lorem ipsum/i.exec(text);
  if (leak) err(url, `в тексте осталось «${leak[0].slice(0, 40)}»`);
  if (/ё/i.test(text)) note(url, `буква «ё»: «${/\S*ё\S*/i.exec(text)[0]}»`);

  for (const raw of p.ld) {
    let nodes; try { nodes = nodesOf(raw); } catch (e) { err(url, `JSON-LD не читается: ${e.message}`); continue; }
    p.nodes = [...(p.nodes || []), ...nodes];
  }
  for (const n of p.nodes || []) {
    if (n['@type'] === 'Product') {
      if (!n.name || !n.image?.length) err(url, 'Product без названия или фото');
      if (n.offers && !(+n.offers.price > 0 && n.offers.priceCurrency === 'RUB' && n.offers.availability)) err(url, 'Offer без цены, валюты или наличия');
      for (const im of n.image || []) if (isOwn(im) && !onDisk.has(fileFor(local(im)))) err(url, `Product: нет файла ${im}`);
      if (n.offers && !plain(p.main).replace(/\D/g, '').includes(String(n.offers.price))) err(url, `цена ${n.offers.price} из разметки не видна на странице`);
    }
    if (n['@type'] === 'TechArticle' && !(n.headline && n.author && n.image?.length && n.about)) err(url, 'TechArticle без заголовка, автора, картинки или товара');
    if (n['@type'] === 'BlogPosting' && !(n.headline && n.datePublished && n.author && n.image?.length)) err(url, 'BlogPosting без заголовка, даты, автора или картинки');
    if (n['@type'] === 'BreadcrumbList') for (const c of n.itemListElement) {
      if (!pages.has(local(c.item))) err(url, `крошка ведет на несуществующую страницу ${c.item}`);
      else if (!plain(p.markup).includes(c.name)) note(url, `крошки «${c.name}» нет на странице`);
    }
    if (n['@type'] === 'FAQPage') {
      const seen = new Set(faqFromHtml(p.markup).map((q) => q.name));
      for (const q of n.mainEntity) if (!seen.has(q.name)) note(url, `вопрос из FAQPage не виден на странице: ${q.name}`);
    }
  }

  // ссылки и картинки
  const targets = new Set();
  for (const raw of p.links) {
    const href = raw.replace(/&amp;/g, '&');
    if (href === '') { note(url, 'ссылка с пустым href'); continue; }
    if (!isOwn(href) || href.startsWith('//')) continue;
    const u = local(href);
    if (pages.has(u)) targets.add(u);
    else if (onDisk.has(fileFor(u))) continue;
    else if (pages.has(u + '/')) note(url, `ссылка без слеша в конце: ${href}`);
    else err(url, `битая ссылка ${href}`);
    const hash = href.split('#')[1];
    if (hash && pages.has(u) && !new RegExp(`\\s(?:id|name)="${hash.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`).test(pages.get(u).html)) note(url, `нет якоря ${href}`);
  }
  if (isIndexed) for (const t of targets) if (t !== url && inbound.has(t)) inbound.set(t, inbound.get(t) + 1);
  p.targets = targets;
  let noSize = 0;
  for (const [tag] of one(/<img\b[^>]*>/gi, p.markup)) {
    const a = attrs(tag);
    if (!('alt' in a)) bad(url, `картинка без alt: ${a.src}`);
    if (a.src && (!a.width || !a.height)) noSize++;
    for (const s of [a.src, ...(a.srcset || '').split(',').map((x) => x.trim().split(/\s+/)[0])]) {
      if (s && s.startsWith('/') && !onDisk.has(fileFor(local(s)))) err(url, `нет картинки ${s}`);
    }
  }
  if (noSize) note(url, `картинок без width и height: ${noSize}`);

  if (!isIndexed) continue;
  if (p.canon.length !== 1) err(url, `canonical: ${p.canon.length} шт., нужен один`);
  else if (p.canon[0] !== ORIGIN + url) err(url, `canonical ведет на ${p.canon[0]}`);
  for (const k of ['og:title', 'og:description', 'og:url', 'og:type', 'og:image', 'og:image:alt', 'twitter:card']) if ((meta[k] || []).length !== 1 || !meta[k][0]) err(url, `${k}: нужен один непустой`);
  if (meta['og:url']?.[0] !== ORIGIN + url) err(url, `og:url ведет на ${meta['og:url']?.[0]}`);
  const og = meta['og:image']?.[0] || '';
  if (!og.startsWith(ORIGIN)) err(url, `og:image не на своем домене: ${og}`);
  else if (!onDisk.has(fileFor(local(og)))) err(url, `нет файла обложки ${og}`);
  else if (!/\/assets\/img\/og\//.test(og)) note(url, 'нет своей обложки, взято фото: запустите node scripts/covers.mjs');
  if (!p.ld.length) note(url, 'нет JSON-LD');
  const t = p.titles[0]?.length || 0, d = meta.description?.[0]?.length || 0;
  if (t < 25 || t > 65) note(url, `title ${t} зн. (ориентир 25–65)`);
  if (d < 140 || d > 160) note(url, `description ${d} зн. (ориентир 140–160)`);
  if (plain(p.main).split(' ').length < 120) note(url, `мало текста: ${plain(p.main).split(' ').length} слов`);
  const levels = one(/<h([1-6])\b/gi, p.main).map((m) => +m[1]);
  const jump = levels.findIndex((l, i) => i && l > levels[i - 1] + 1);
  if (jump > 0) note(url, `уровни заголовков прыгают: h${levels[jump - 1]} → h${levels[jump]}`);
}

/* ---------- сравнение страниц между собой ---------- */

for (const [what, get, report] of [['title', (p) => p.titles[0], err], ['description', (p) => p.meta.description?.[0], err], ['h1', (p) => p.h1[0], err]]) {
  const by = new Map();
  for (const p of indexed) { const v = (get(p) || '').toLowerCase(); if (v) by.set(v, [...(by.get(v) || []), p.url]); }
  for (const [v, urls] of by) if (urls.length > 1) report(urls.join(', '), `одинаковый ${what}: «${v}»`);
}
for (const [u, n] of inbound) if (!n && u !== '/') note(u, 'на страницу нет ссылок с других страниц');
// глубина от главной по обычным ссылкам
const depth = new Map([['/', 0]]);
for (const u of depth.keys()) for (const t of pages.get(u)?.targets || []) if (!depth.has(t)) depth.set(t, depth.get(u) + 1);
for (const p of indexed) if ((depth.get(p.url) ?? 0) > 3) note(p.url, `до страницы ${depth.get(p.url)} переходов от главной`);

/* ---------- файлы для роботов ---------- */

const text = (f) => readFile(path.join(DIR, f), 'utf8').catch(() => null);
const robots = await text('robots.txt');
if (!robots) err('robots.txt', 'нет файла');
else {
  if (/^Disallow:\s*\/\s*$/m.test(robots)) err('robots.txt', 'сайт закрыт от обхода целиком');
  if (!STAND && !robots.includes(`Sitemap: ${ORIGIN}/sitemap.xml`)) err('robots.txt', 'нет ссылки на sitemap.xml этого домена');
}
const map = await text('sitemap.xml');
if (!STAND) {
  if (!map) err('sitemap.xml', 'нет файла');
  else {
    const locs = one(/<loc>([^<]*)<\/loc>/g, map).map((m) => m[1]);
    const want = new Set(indexed.map((p) => ORIGIN + p.url));
    if (new Set(locs).size !== locs.length) err('sitemap.xml', 'адреса повторяются');
    for (const l of locs) if (!want.has(l)) err('sitemap.xml', `лишний адрес ${l}: страницы нет или она закрыта от индексации`);
    for (const w of want) if (!locs.includes(w)) err('sitemap.xml', `нет адреса ${w}`);
    const today = new Date(Date.now() + 14 * 3600e3).toISOString().slice(0, 10);
    for (const [, d] of one(/<lastmod>([^<]*)<\/lastmod>/g, map)) if (!/^\d{4}-\d{2}-\d{2}/.test(d) || d.slice(0, 10) > today) err('sitemap.xml', `неверная дата lastmod ${d}`);
  }
}
const feed = await text('feed.yml');
if (!feed) note('feed.yml', 'нет товарного фида');
else {
  const date = new Date(/yml_catalog date="([^"]+)"/.exec(feed)?.[1]);
  const age = (Date.now() - date) / 864e5;
  if (!(age < 10)) err('feed.yml', 'дата каталога старше 10 дней или не читается: Яндекс отклонит фид, пересоберите сайт');
  for (const [, o] of one(/<offer\b([\s\S]*?)<\/offer>/g, feed)) {
    const url = /<url>([^<]*)</.exec(o)?.[1] || '', price = /<price>([^<]*)</.exec(o)?.[1];
    const page = pages.get(local(url));
    if (!page) { err('feed.yml', `нет страницы товара ${url}`); continue; }
    const node = (page.nodes || []).find((n) => n['@type'] === 'Product' && n.offers);
    if (String(node?.offers?.price) !== price) err('feed.yml', `${url}: цена ${price}, а в разметке страницы ${node?.offers?.price ?? 'нет'}`);
    const pics = one(/<picture>([^<]*)</g, o).map((m) => m[1]);
    if (!pics.length) err('feed.yml', `${url}: нет фото`);
    for (const pic of pics) if (!onDisk.has(fileFor(local(pic)))) err('feed.yml', `нет файла ${pic}`);
  }
}
for (const f of ['favicon.ico', 'site.webmanifest', 'assets/img/icons/icon-120.png', 'assets/img/icons/apple-touch-icon.png', '404.html']) if (!onDisk.has(f)) err(f, 'нет файла');
if (site.seo?.indexNowKey && (await text(`${site.seo.indexNowKey}.txt`))?.trim() !== site.seo.indexNowKey) err('IndexNow', 'нет файла ключа или в нем другой ключ');

/* ---------- итог ---------- */

const rel = path.relative(ROOT, DIR) || '.';
if (notes.length && !args.includes('--quiet')) console.log(`Замечания (${notes.length}):\n` + notes.map((x) => '  - ' + x).join('\n') + '\n');
if (errors.length) {
  console.error(`Ошибки (${errors.length}), публиковать нельзя:\n` + errors.map((x) => '  ! ' + x).join('\n'));
  process.exit(1);
}
console.log(`SEO-проверка ${rel}: ошибок нет. Страниц ${pages.size}, для индекса ${indexed.length}${STAND ? ' (стенд, все закрыты)' : ''}.`);
