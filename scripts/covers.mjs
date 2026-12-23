#!/usr/bin/env node
// Обложки ссылок 1200×630 для соцсетей и мессенджеров.
//   node scripts/covers.mjs                 нарисовать новые и изменившиеся
//   node scripts/covers.mjs --all           перерисовать все
//   node scripts/covers.mjs /blog/vybor/    одна или несколько страниц
// Что рисовать: src/data/covers.mjs. Заголовок по умолчанию берется из h1 собранной страницы, поэтому сначала node build.mjs,
// а после обложек сборка еще раз: она увидит новые файлы и поставит их в og:image.
// Нужен установленный Chrome (другой путь: CHROME_BIN). На сервере скрипт не запускается, готовые файлы лежат в репозитории.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launch } from '../.claude/tools/cdp.mjs';
import { COVERS, PHOTOS } from '../src/data/covers.mjs';
import { coverPath, plain } from '../src/seo.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STORE = path.join(ROOT, 'store');
const STATE = path.join(ROOT, 'src/data/covers.lock.json');
const args = process.argv.slice(2);
const only = args.filter((a) => a.startsWith('/'));
const file = (u) => pathToFileURL(path.join(STORE, u)).href;

const TEMPLATE = `<!doctype html><html lang="ru"><meta charset="utf-8"><link rel="stylesheet" href="${file('/assets/css/fonts.css')}"><style>
@font-face{font-family:G;font-weight:400 700;src:url(${file('/assets/fonts/geist-cyrillic.woff2')});unicode-range:U+0301,U+0400-045F,U+2116}
@font-face{font-family:G;font-weight:400 700;src:url(${file('/assets/fonts/geist-latin.woff2')});unicode-range:U+0000-00FF,U+2000-206F,U+2212}
*{box-sizing:border-box;margin:0}
body{position:relative;width:1200px;height:630px;overflow:hidden;background:#000;color:#fff;font-family:G,sans-serif;-webkit-font-smoothing:antialiased}
#photo{position:absolute;inset:0}
#photo img{position:absolute;display:block}
#shade{position:absolute;inset:0}
#text{position:absolute;left:64px;top:58px;bottom:58px;width:660px;display:flex;flex-direction:column}
#logo{height:40px;width:auto;align-self:flex-start}
#badge{align-self:flex-start;margin-top:auto;padding:10px 22px 11px;border-radius:99px;background:#A6FF00;color:#000;font-size:25px;font-weight:600;line-height:1.2}
h1{margin-top:26px;font-weight:600;letter-spacing:-.025em;line-height:1.06;text-wrap:balance}
#sub{margin-top:20px;font-size:28px;line-height:1.32;color:#C9C9C9;max-width:560px;text-wrap:pretty}
#sub:empty{display:none}
</style><body><div id="photo"></div><div id="shade"></div><div id="text"><img id="logo" src="${file('/assets/img/logo/joim-white.png')}" alt=""><span id="badge"></span><h1></h1><p id="sub"></p></div>
<script>
window.draw = async ({ photo, badge, title, sub }) => {
  const box = document.getElementById('photo'), shade = document.getElementById('shade');
  const img = new Image(); img.src = photo.src; await img.decode();
  if (photo.fit === 'object') {
    img.style.cssText = 'height:' + photo.h + '%;right:' + (photo.right || 0) + '%;top:' + (photo.top ?? (100 - photo.h) / 2) + '%;-webkit-mask-image:linear-gradient(90deg,transparent 0,#000 22%),linear-gradient(transparent 0,#000 16%,#000 82%,transparent 100%);-webkit-mask-composite:source-in';
    shade.style.background = 'none';
  } else if (photo.fit === 'stage') { img.style.cssText = 'height:100%;right:0;top:0;-webkit-mask-image:linear-gradient(90deg,transparent 0,#000 32%)'; shade.style.background = 'none'; }
  else if (photo.fit === 'side') { img.style.cssText = 'width:' + photo.w + '%;height:100%;right:0;top:0;object-fit:cover;object-position:' + photo.pos + ';-webkit-mask-image:linear-gradient(90deg,transparent 0,rgba(0,0,0,.35) 22%,#000 48%)'; shade.style.background = 'none'; }
  else {
    const s = photo.shift || 0;
    img.style.cssText = 'width:100%;height:100%;left:' + s + '%;top:0;object-fit:cover;object-position:' + photo.pos + (s ? ';-webkit-mask-image:linear-gradient(90deg,transparent 0,#000 40%)' : '');
    shade.style.background = 'linear-gradient(90deg,#000 0,rgba(0,0,0,.86) ' + (photo.from || 30) + '%,rgba(0,0,0,.5) 50%,rgba(0,0,0,0) 72%)';
  }
  box.replaceChildren(img);
  document.getElementById('badge').textContent = badge;
  document.getElementById('sub').textContent = sub || '';
  const h = document.querySelector('h1'); h.textContent = title; h.style.maxWidth = (photo.col || 660) + 'px';
  // самый крупный кегль, при котором заголовок занимает не больше четырех строк и слово не вылезает за колонку
  let size = 88;
  const top = () => document.getElementById('badge').offsetTop;
  for (; size > 40; size -= 2) {
    h.style.fontSize = size + 'px';
    const lines = Math.round(h.offsetHeight / (size * 1.06));
    if (h.scrollWidth <= h.clientWidth && lines <= (size > 70 ? 3 : 4) && top() > 84) break;
  }
  await document.fonts.ready;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  return size;
};
</script></body></html>`;

const NB = /(^|\s)(в|на|с|к|о|у|и|а|но|по|за|до|от|для|не|без|при|из|со|или) /gi;
const typo = (s) => s.replace(NB, '$1$2\u00a0').replace(NB, '$1$2\u00a0').replace(/(ES|PVC)-(\d)/g, '$1\u2011$2').replace(/(\d) (?=[А-Яа-я%°])/g, '$1\u00a0');

async function jobs() {
  const { products } = JSON.parse(await readFile(path.join(ROOT, 'src/data/products.json'), 'utf8'));
  const list = { ...COVERS };
  for (const p of products) {
    list[p.url] = {
      badge: p.status === 'in_stock' ? 'Официальный магазин' : 'Скоро в продаже', photo: p.id,
      title: p.name.replace(' JOIM Easy Start', ' JOIM').replace(/ JOIM (\S+)$/, ' JOIM $1'), sub: plain(p.specsHtml || '').replaceAll(' · ', ', '),
    };
  }
  // инструкции к моделям: заголовок с самой страницы
  for (const p of products) list[`/instructions/${p.id}/`] ??= { badge: 'Инструкция', photo: p.id, sub: p.type === 'vacuum' ? 'Включение, насадки и чистка фильтра' : 'Запуск мотора, кнопки, индикаторы и зарядка' };
  const out = [];
  for (const [url, c] of Object.entries(list)) {
    if (only.length && !only.includes(url)) continue;
    const page = await readFile(path.join(STORE, url, 'index.html'), 'utf8').catch(() => null);
    if (!page) { console.log(`пропуск ${url}: страницы нет в store/, сначала node build.mjs`); continue; }
    const photo = PHOTOS[c.photo];
    if (!photo) throw new Error(`covers.mjs, ${url}: нет фото «${c.photo}»`);
    const title = c.title || plain(/<h1\b[^>]*>([\s\S]*?)<\/h1>/.exec(page)?.[1]);
    out.push({ url, data: { photo: { ...photo, src: file(photo.src) }, badge: typo(c.badge), title: typo(title), sub: typo(c.sub || '') }, photoFile: path.join(STORE, photo.src) });
  }
  return out;
}

const state = JSON.parse(await readFile(STATE, 'utf8').catch(() => '{}'));
const todo = [];
for (const j of await jobs()) {
  const { src, ...photo } = j.data.photo;
  j.hash = createHash('sha1').update(TEMPLATE.replaceAll(pathToFileURL(ROOT).href, '')).update(JSON.stringify({ ...j.data, photo })).update(await readFile(j.photoFile)).digest('hex').slice(0, 12);
  j.out = path.join(STORE, coverPath(j.url));
  if (args.includes('--all') || only.length || state[j.url] !== j.hash || !existsSync(j.out)) todo.push(j);
}
if (!todo.length) { console.log('Обложки в порядке, рисовать нечего.'); process.exit(0); }

await mkdir(path.join(STORE, 'assets/img/og'), { recursive: true });
const tpl = path.join(STORE, 'assets/img/og/.template.html'); // шаблон открывается с диска, чтобы Chrome пустил к локальным фото
await writeFile(tpl, TEMPLATE);
const tabs = await Promise.all(Array.from({ length: Math.min(3, todo.length) }, () => launch({ width: 1200, height: 630, dpr: 1, mobile: false })));
const queue = [...todo];
try {
  await Promise.all(tabs.map(async (b) => {
    await b.goto(pathToFileURL(tpl).href);
    for (let j; (j = queue.shift());) {
      const size = await b.evaluate(`draw(${JSON.stringify(j.data)})`);
      await b.screenshot(j.out, { quality: 84 });
      state[j.url] = j.hash;
      console.log(`${coverPath(j.url)}  ${size}px`);
    }
  }));
} finally {
  await Promise.all(tabs.map((b) => b.close()));
  await import('node:fs/promises').then((fs) => fs.rm(tpl, { force: true }));
}
await writeFile(STATE, JSON.stringify(Object.fromEntries(Object.entries(state).sort()), null, 1) + '\n');
console.log(`Готово: ${todo.length}. Теперь node build.mjs, чтобы обложки попали в og:image.`);
