#!/usr/bin/env node
// Сборка магазина JOIM: src/ → store/. Node без зависимостей.
//   node build.mjs              всё: страницы, категории, товары, заглушки
//   node build.mjs home         одна страница по имени файла src/pages/<имя>.html (можно несколько имён)
//   node build.mjs category     пять страниц категорий из шаблона src/templates/category.html
//   node build.mjs product      восемь страниц товаров из шаблона src/templates/product.html
//   node build.mjs article      статьи из блоков (панель или src/data/articles.json) из шаблона src/templates/article.html
//   node build.mjs stubs        только заглушки из src/routes.json
// Подборки и подарки: содержание в src/data/landings.mjs, разметка в src/partials/landing.html, адрес и мета в src/pages/<имя>.html
// (поле "landing": "<ключ>"). Ролики лент: src/data/reels.json.
//   node build.mjs --list       показать маршруты и выйти
// Единственный источник цен, статусов, картинок и характеристик: src/data/products.json.
// Из него сборка делает страницы и файл store/assets/js/data.js (справочник для корзины, поиска и избранного
// с готовой разметкой карточки товара в трёх вариантах: плитка, «по две в ряд», строка).
// Сборка идемпотентна: файл переписывается только если изменился, запись атомарная (tmp + rename),
// папка store/ никогда не очищается, поэтому параллельные запуски друг другу не мешают.
// Каждый запуск также обновляет store/sitemap.xml (только настоящие страницы), store/robots.txt и товарный фид store/feed.yml.
// Теги обложек, JSON-LD и файлы для роботов делает src/seo.mjs, обложки рисует scripts/covers.mjs, готовую сборку проверяет scripts/check-seo.mjs.
import { readFile, writeFile, mkdir, rename, readdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { LANDINGS, MATERIALS } from './src/data/landings.mjs';
import { LP_ART } from './src/data/lp-art.mjs';
import { PRODUCT_SEO } from './src/data/product-seo.mjs';
import { MANUALS } from './src/data/manuals.mjs';
import { reviewsFeed } from './src/reviews-feed.mjs';
import { headTags, jsonLd, sitemapXml, robotsTxt, feedYml, feedDate } from './src/seo.mjs';
import { webpSwap } from './src/webp.mjs';
import { TOPICS, prepareArticles, relatedCards } from './src/articles.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(ROOT, 'src');
// Сборку вызывает и панель (admin/): она передает папку результата, цены со статусами и адрес сайта переменными окружения.
// Без переменных сборка пишет в store/ и берет все из src/. Описание переменных: admin/README.md, раздел «Контракт со сборкой».
const OUT = path.resolve(process.env.BUILD_OUT || path.join(ROOT, 'store'));
const SITE_URL = (process.env.SITE_URL || '').replace(/\/+$/, '');
const SITE_NOINDEX = process.env.SITE_NOINDEX === '1'; // стенд: все страницы закрыты от индексации
const NBSP = ' ';
const FREE_DELIVERY_FROM = 15000;
const TILE_RATIO = 5 / 6; // пропорция тёмной плитки товара (ширина / высота)

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const names = args.filter((a) => !a.startsWith('--')).map((a) => a.replace(/\.html$/, ''));

const toWebp = webpSwap(path.join(ROOT, 'store'));
const warnings = [];
const errors = [];
const warn = (where, msg) => warnings.push(`${where}: ${msg}`);

/* ---------- чтение исходников ---------- */

const read = (p) => readFile(p, 'utf8');
const readJson = async (p) => JSON.parse(await read(p));

async function loadPartials() {
  const dir = path.join(SRC, 'partials');
  const out = {};
  for (const f of (await readdir(dir)).filter((x) => x.endsWith('.html')).sort()) {
    out[f.replace(/\.html$/, '')] = (await read(path.join(dir, f))).replace(/\s+$/, '');
  }
  return out;
}

function formatPrice(n) {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP) + NBSP + '₽';
}
const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
function formatDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d}${NBSP}${MONTHS[m - 1]} ${y}`;
}
function plural(n, forms) {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return forms[2];
  if (b > 1 && b < 5) return forms[1];
  if (b === 1) return forms[0];
  return forms[2];
}

const escapeHtml = (s) => String(s)
  .replace(/&(?!(?:[a-zA-Z]+|#\d+|#x[\da-fA-F]+);)/g, '&amp;')
  .replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const decodeEntities = (s) => String(s)
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
  .replace(/&#(\d+);/g, (_, n) => (n === '8209' ? '-' : String.fromCodePoint(+n)))
  .replace(/&[a-zA-Z]+;/g, '·');
const stripTags = (s) => String(s).replace(/<[^>]*>/g, '');

// Справочник: src/data/products.json → товары (по id и списком в порядке каталога) и категории со своими товарами.
async function loadData() {
  const data = await readJson(path.join(SRC, 'data/products.json'));
  // цены, статусы и метки из раздела панели «Товары»: { "es19": { "price": 5990, "status": "in_stock", "badge": "" } }
  const cms = process.env.CMS_PRODUCTS_JSON ? await readJson(process.env.CMS_PRODUCTS_JSON) : {};
  const catById = Object.fromEntries(data.categories.map((c) => [c.id, c]));
  const products = {};
  const productList = [];
  for (const raw of data.products) {
    const p = { ...raw, ...cms[raw.id] };
    p.basePrice = raw.price; // цена из файла: по ней в мета-текстах находится старая цена, если ее поменяли в панели
    p.inStock = p.status === 'in_stock';
    p.soon = !p.inStock;
    p.priceFmt = p.price != null ? formatPrice(p.price) : 'Скоро в' + NBSP + 'продаже';
    p.priceHtml = p.priceFmt.replaceAll(NBSP, '&nbsp;');
    p.hasRating = p.rating != null && p.reviews != null;
    p.ratingFmt = p.hasRating ? Number(p.rating).toFixed(1).replace('.', ',') : '';
    p.reviewsFmt = p.hasRating ? `${p.reviews}${NBSP}${plural(p.reviews, ['отзыв', 'отзыва', 'отзывов'])}` : '';
    p.reviewsHtml = p.reviewsFmt.replaceAll(NBSP, '&nbsp;');
    p.badgeTone = p.badge ? (p.soon ? 'soft' : 'accent') : '';
    p.fit = p.w / p.h <= TILE_RATIO ? 'tall' : 'wide'; // как рендер вписан в плитку 5:6: по высоте или по ширине
    // Подгонка рендера в плитке (необязательное поле tile): серия снята с разным запасом вокруг товара, поэтому у каждого кадра
    // свой масштаб (scale: доля высоты плитки у tall, доля ширины у wide), сдвиг (x, y в процентах размера кадра), яркость (tone),
    // длина растворения верхнего края (fade), поворот (rot, градусы: лежащий предмет встаёт по диагонали плитки), модификатор маски
    // (mod: corner, float) и предел ширины кадра в узкой высокой плитке карточки «по две в ряд» (duo, проценты ширины плитки;
    // по умолчанию 114: у кадра с узким предметом и широкими полями предел больше). В разметку уходит строкой CSS-переменных.
    const t = raw.tile || {};
    p.tileStyle = [
      t.scale != null ? `--s:${t.scale}` : '', t.x != null ? `--x:${t.x}%` : '', t.y != null ? `--y:${t.y}%` : '',
      t.tone != null ? `--tone:${t.tone}` : '', t.fade != null ? `--ft:${t.fade}%` : '', t.fb != null ? `--fb:${t.fb}%` : '', t.rot != null ? `--r:${t.rot}deg` : '',
      t.duo != null ? `--dw:${t.duo}%` : '',
    ].filter(Boolean).join(';');
    p.tileMod = t.mod || '';
    p.specList = (p.specs || []).filter((s) => s.name);
    p.specs = Object.fromEntries((raw.specs || []).map((s) => [s.key, s.value]));
    // Поля карточки-строки и карточки «по две в ряд»: подпись + значение из характеристик (поле fields: [{ label, spec }]).
    // Значение берётся из specs по ключу, поэтому расходиться с таблицей характеристик не может.
    p.fieldList = (raw.fields || []).map((f) => {
      if (p.specs[f.spec] == null) throw new Error(`products.json: у товара «${p.id}» в fields указана характеристика «${f.spec}», которой нет в specs`);
      return { label: f.label, valueHtml: p.specs[f.spec] };
    });
    // строка «для чего» в карточке: первые три пункта списка usage
    p.usageLine = (raw.usage || []).slice(0, 3).join('&nbsp;· '); // точка-разделитель не уходит в начало строки
    // Кадр серии «товар на тёмной сцене» для карточки-строки (поле stage): cx, cy — центр товара в процентах кадра,
    // s — высота кадра в долях высоты окна, fl/fr/ft/fb — длина растворения краёв в процентах кадра. В разметку уходит строкой CSS-переменных.
    const st = raw.stage || null;
    p.stage = st;
    p.stageStyle = st ? [
      st.cx != null ? `--cx:${st.cx}%` : '', st.cy != null ? `--cy:${st.cy}%` : '', st.s != null ? `--s:${st.s}` : '',
      st.fl != null ? `--fl:${st.fl}%` : '', st.fr != null ? `--fr:${st.fr}%` : '', st.ft != null ? `--ft:${st.ft}%` : '', st.fb != null ? `--fb:${st.fb}%` : '',
      st.tone != null ? `--tone:${st.tone}` : '',
    ].filter(Boolean).join(';') : '';
    // маркетплейсы: адрес обязателен у каждого товара (сейчас это магазин продавца на Ozon и страница бренда на Wildberries)
    for (const k of ['ozonUrl', 'wbUrl']) if (!/^https:\/\//.test(p[k] || '')) throw new Error(`products.json: у товара «${p.id}» нет адреса ${k}`);
    p.cats = p.cats || [];
    p.cat = catById[p.cats[0]] || catById.all;
    p.catName = p.cat.name;
    p.catPath = p.cat.path;
    // название для разметки: короткий предлог не повисает в конце строки («с&nbsp;компрессором»), модель не рвётся по дефису
    const nb = (s) => escapeHtml(s).replace(/ (с|в|к|о|у|и|со|для) /g, ' $1&nbsp;').replace(p.model, `<span class="nowrap">${p.model}</span>`);
    p.nameHtml = nb(p.name);   // name остаётся чистым: он идёт в title, alt и JSON-LD
    p.shortHtml = nb(p.short);
    // Заголовок карточки (h1): тип устройства, модель и главное отличие, у каждой модели свой. У пусковых собирается
    // из характеристик («на 3 300 А», «до 8 000 А»), у пылесосов пишется в поле h1.
    // На странице это мелкая строка над крупной моделью. Он же идет в JSON-LD и фид.
    if (!p.h1 && !(p.type === 'jump' && p.specs.current)) throw new Error(`products.json: у товара «${p.id}» нет поля h1 и нет характеристики current`);
    const amps = String(p.specs.current || '').replace(/&nbsp;/g, ' ');
    p.h1 = p.h1 || `Пусковое устройство${p.specs.compressor ? ' с компрессором' : ''} JOIM ${p.model} ${/^до /.test(amps) ? amps : `на ${amps}`}`;
    p.h1Html = nb(p.h1).replace('JOIM <span class="nowrap">', '<span class="nowrap">JOIM ').replace(/ ((?:на|до) \d[\d ]* А)$/, ' <span class="nowrap">$1</span>');
    p.typeName = p.type === 'vacuum' ? 'Автомобильный пылесос' : 'Пусковое устройство';
    p.card = cardOf(raw, p);
    // подарочная карточка: название всегда с типом устройства, чтобы его понял тот, кто покупает такую вещь впервые
    p.gift = raw.gift && { nameHtml: p.type === 'vacuum' ? `Автомобильный пылесос JOIM <span class="nowrap">${p.model}</span>` : `Пусковое устройство <span class="nowrap">${p.shortHtml}</span>`, what: typo(raw.gift.what), fit: raw.gift.fit.map((x) => typo(x)) };
    p.aboutText = decodeEntities(stripTags(p.about || ''));
    if (!PRODUCT_SEO[p.id]) throw new Error(`src/data/product-seo.mjs: нет текста о товаре «${p.id}»`);
    p.seo = { title: typo(PRODUCT_SEO[p.id].title), p: PRODUCT_SEO[p.id].p.map((x) => typo(x)) };
    p.reviewItems = (data.reviews || []).filter((r) => r.product === p.id).map((r) => ({ name: r.name, text: r.text, dateIso: r.date, dateFmt: formatDate(r.date) }));
    p.steps = p.type === 'jump' && p.inStock ? (data.jumpSteps || []) : [];
    // own: кадр из deck, studio, scheme или demo, рядом лежат легкие копии (.thumb.webp, .webp) от mkimg.mjs.
    // Фото со старого сайта клиента перенесены в /assets/img/products/ как есть, без копий: идут как готовые файлы.
    p.gallery = (p.gallery || []).map((g, i) => {
      const own = /^\/assets\/img\/(deck|studio|scheme|demo)\//.test(g.src);
      const studio = g.bg === 'studio'; // белая студия: .claude/tools/studio.py
      return { ...g, dark: g.bg === 'dark', studio, light: g.bg !== 'dark' && !studio, own, webpPair: own && g.bg !== 'dark' && !studio, isVideo: !!g.video, n: i + 1, first: i === 0 };
    });
    for (const c of p.cats) if (!catById[c]) throw new Error(`products.json: у товара «${p.id}» неизвестная категория «${c}»`);
    products[p.id] = p;
    productList.push(p);
  }
  // порядок каталога: сначала товары в продаже, потом «скоро»; внутри групп порядок файла
  const ordered = [...productList.filter((p) => p.inStock), ...productList.filter((p) => p.soon)];
  // Группы каталога: на странице всех товаров пусковые и пылесосы стоят отдельно (в ряду моделей между ними разделитель), в разделе
  // группа одна. Пусковые по четыре в ряд, пылесосы по три. next: плитка-ссылка, которая занимает место до конца последнего ряда.
  const groupsOf = (c, items) => {
    const group = (type, extra) => ({ id: type, cols: type === 'vacuum' ? 3 : 4, items: items.filter((p) => p.type === type), ...extra });
    if (c.id !== 'all') return [group(c.id === 'pylesosy' ? 'vacuum' : 'jump', { next: c.id === 'pylesosy' || c.id === 'kompressor' ? c.id : 'podbor' })];
    return [group('jump', { titleHtml: catById.puskovye.name, path: catById.puskovye.path, next: 'podbor' }), group('vacuum', { titleHtml: catById.pylesosy.name, path: catById.pylesosy.path })];
  };
  const categories = data.categories.map((c) => {
    const items = c.id === 'all' ? ordered : ordered.filter((p) => p.cats.includes(c.id));
    const count = items.length;
    return {
      ...c,
      items,
      count,
      countFmt: `${count}${NBSP}${plural(count, ['товар', 'товара', 'товаров'])}`,
      modelsHtml: `${count}&nbsp;${plural(count, ['модель', 'модели', 'моделей'])}`,
      inStockCount: items.filter((p) => p.inStock).length,
      allSoon: items.every((p) => p.soon),
      isAll: c.id === 'all',
      groups: groupsOf(c, items),
    };
  });
  const reviewsAll = (data.reviews || []).map((r) => ({ ...r, dateIso: r.date, dateFmt: formatDate(r.date), productName: products[r.product]?.name, productUrl: products[r.product]?.url, productShort: products[r.product]?.short }));
  // сводка по отзывам: сумма счётчиков товаров и средняя оценка, взвешенная по числу отзывов («5,0 по 25 отзывам»)
  const rated = productList.filter((p) => p.hasRating);
  const total = rated.reduce((n, p) => n + p.reviews, 0);
  const avg = total ? rated.reduce((n, p) => n + p.rating * p.reviews, 0) / total : 0;
  const reviewStats = {
    count: total,
    rating: Math.round(avg * 10) / 10,
    ratingFmt: avg.toFixed(1).replace('.', ','),
    countByHtml: `по&nbsp;${total}&nbsp;${plural(total, ['отзыву', 'отзывам', 'отзывам'])}`,
  };
  // Таблица страницы «Сравнение моделей» (/compare/): строка на каждую характеристику, ячейка на каждую модель в порядке каталога.
  // Порядок строк задан явно: сначала то, по чему выбирают (ток, двигатели, запуски), в конце размеры и гарантия.
  // Подпись строки берется у первой модели, где она есть; пустая ячейка значит, что у модели такой характеристики нет.
  const CMP_ROWS = ['current', 'engines', 'starts', 'compressor', 'capacity', 'battery', 'voltage', 'temp', 'lamp', 'display', 'ports', 'adapter', 'clamps',
    'motor', 'runtime', 'charge', 'filters', 'modes', 'hose', 'format', 'container', 'kitSet', 'storage', 'body', 'length', 'size', 'caseSize', 'warranty'];
  const rowName = (key) => { for (const p of ordered) { const r = p.specList.find((x) => x.key === key); if (r) return r.name; } return ''; };
  const cmpKeys = new Set(ordered.flatMap((p) => p.specList.map((x) => x.key)));
  const missed = [...cmpKeys].filter((k) => !CMP_ROWS.includes(k));
  if (missed.length) throw new Error(`products.json: характеристики ${missed.join(', ')} не стоят в CMP_ROWS (build.mjs), страница сравнения их не покажет`);
  const compareRows = CMP_ROWS.filter((k) => cmpKeys.has(k)).map((key) => ({
    key,
    name: rowName(key),
    cells: ordered.map((p) => ({ id: p.id, value: p.specs[key] && p.specList.some((x) => x.key === key) ? p.specs[key] : '' })),
  }));

  return { products, productList: ordered, compareRows, reviewsAll, reviewStats, categories, categoryById: Object.fromEntries(categories.map((c) => [c.id, c])) };
}

/* ---------- шаблонизатор ----------
   {{имя}}            значение с экранированием        {{{имя}}}          значение как есть (HTML)
   {{#if имя}}…{{else}}…{{/if}}   условия: имя · !имя · имя == "строка" · имя != "строка"   (вложенность разрешена)
   {{#each список}}…{{else}}…{{/each}}   внутри: поля элемента, this, index, number, first, last, head (первые четыре), odd, even (вложенность разрешена)
   {{> partial арг ключ=значение}}  вставка src/partials/partial.html; арг = id товара (или переменная с id) → поля товара в области видимости
   {{icon имя класс}} иконка из спрайта    {{price id}} цена товара    {{json имя}} значение как JSON-строка (для JSON-LD) */

const TAG = /\{\{\{\s*([^{}]+?)\s*\}\}\}|\{\{\s*([^{}]+?)\s*\}\}/g;

function parseTemplate(src, where) {
  const rootNode = { type: 'root', body: [] };
  const stack = [rootNode];
  let branch = rootNode.body;
  const branches = [branch];
  let last = 0;
  for (const m of src.matchAll(TAG)) {
    if (m.index > last) branch.push({ type: 'text', value: src.slice(last, m.index) });
    last = m.index + m[0].length;
    if (m[1] != null) { branch.push({ type: 'raw', key: m[1] }); continue; }
    const t = m[2];
    let mm;
    if ((mm = /^#(each|if)\s+(.+)$/.exec(t))) {
      const node = { type: mm[1], expr: mm[2].trim(), body: [], alt: [] };
      branch.push(node);
      stack.push(node);
      branch = node.body;
      branches.push(branch);
    } else if (t === 'else') {
      const node = stack[stack.length - 1];
      if (node.type === 'root') throw new Error(`${where}: {{else}} вне блока`);
      branch = node.alt;
      branches[branches.length - 1] = branch;
    } else if ((mm = /^\/(each|if)$/.exec(t))) {
      const node = stack.pop();
      if (!node || node.type !== mm[1]) throw new Error(`${where}: {{/${mm[1]}}} закрывает не тот блок`);
      branches.pop();
      branch = branches[branches.length - 1];
    } else if ((mm = /^>\s*([\w-]+)(.*)$/.exec(t))) {
      branch.push({ type: 'partial', name: mm[1], args: mm[2].trim().split(/\s+/).filter(Boolean) });
    } else if ((mm = /^icon\s+([\w-]+)((?:\s+[\w-]+)*)$/.exec(t))) {
      branch.push({ type: 'icon', name: mm[1], cls: mm[2].trim() });
    } else if ((mm = /^price\s+([\w.-]+)$/.exec(t))) {
      branch.push({ type: 'price', id: mm[1] });
    } else if ((mm = /^json\s+([\w.]+)$/.exec(t))) {
      branch.push({ type: 'json', key: mm[1] });
    } else if (/^[\w.]+$/.test(t)) {
      branch.push({ type: 'var', key: t });
    } else {
      branch.push({ type: 'text', value: m[0] }); // не наша вставка: оставляем, lint покажет
    }
  }
  if (stack.length > 1) throw new Error(`${where}: не закрыт блок {{#${stack[stack.length - 1].type} ${stack[stack.length - 1].expr}}}`);
  if (last < src.length) rootNode.body.push({ type: 'text', value: src.slice(last) });
  return rootNode.body;
}

const lookup = (ctx, key) => key.split('.').reduce((o, k) => (o == null ? undefined : o[k]), ctx);
const truthy = (v) => (Array.isArray(v) ? v.length > 0 : !!v);
function operand(ctx, s) {
  const q = /^"(.*)"$|^'(.*)'$/.exec(s);
  if (q) return q[1] ?? q[2];
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  return lookup(ctx, s);
}
function testExpr(ctx, expr) {
  let m;
  if ((m = /^(.+?)\s*(==|!=)\s*(.+)$/.exec(expr))) {
    const eq = String(operand(ctx, m[1].trim()) ?? '') === String(operand(ctx, m[3].trim()) ?? '');
    return m[2] === '==' ? eq : !eq;
  }
  if (expr.startsWith('!')) return !truthy(lookup(ctx, expr.slice(1).trim()));
  return truthy(lookup(ctx, expr));
}

function iconHtml(name, cls) {
  return `<svg class="icon${cls ? ' ' + cls.trim() : ''}" aria-hidden="true" focusable="false"><use href="#i-${name}"/></svg>`;
}

const cache = new Map();
function compiled(tpl, where) {
  if (!cache.has(tpl)) cache.set(tpl, parseTemplate(tpl, where));
  return cache.get(tpl);
}

function evalNodes(nodes, ctx, where, stack) {
  let out = '';
  for (const n of nodes) {
    switch (n.type) {
      case 'text': out += n.value; break;
      case 'var': case 'raw': {
        const v = lookup(ctx, n.key);
        if (v == null) { warn(where, `неизвестная переменная {{${n.key}}}`); out += n.type === 'raw' ? `{{{${n.key}}}}` : `{{${n.key}}}`; break; }
        out += n.type === 'raw' ? String(v) : escapeHtml(v);
        break;
      }
      case 'json': {
        const v = lookup(ctx, n.key);
        if (v == null) { warn(where, `неизвестная переменная {{json ${n.key}}}`); out += '""'; break; }
        out += typeof v === 'number' ? String(v) : JSON.stringify(decodeEntities(stripTags(String(v))));
        break;
      }
      case 'if': out += evalNodes(testExpr(ctx, n.expr) ? n.body : n.alt, ctx, where, stack); break;
      case 'each': {
        const list = lookup(ctx, n.expr);
        if (!Array.isArray(list) || !list.length) { out += evalNodes(n.alt, ctx, where, stack); break; }
        list.forEach((item, index) => {
          const scope = { ...ctx, ...(item && typeof item === 'object' ? item : { value: item }), this: item, index, number: index + 1, first: index === 0, last: index === list.length - 1, head: index < 4, odd: index % 2 === 0, even: index % 2 === 1 };
          out += evalNodes(n.body, scope, where, stack);
        });
        break;
      }
      case 'partial': {
        if (!(n.name in ctx.partials)) { warn(where, `нет partial «${n.name}»`); break; }
        if (stack.includes(n.name)) throw new Error(`partial «${n.name}» включает сам себя`);
        const sub = { ...ctx };
        const plain = [];
        for (const a of n.args) {
          const kv = /^([\w-]+)=(.*)$/.exec(a);
          if (kv) sub[kv[1]] = operand(ctx, kv[2]) ?? kv[2];
          else plain.push(a);
        }
        sub.args = plain;
        sub.arg = plain[0] || '';
        if (plain[0]) {
          const viaVar = lookup(ctx, plain[0]);
          const id = ctx.products?.[plain[0]] ? plain[0] : (typeof viaVar === 'string' ? viaVar : '');
          const product = ctx.products?.[id];
          if (product) Object.assign(sub, product, { product });
          else if (n.name === 'product-card') warn(where, `{{> product-card ${plain[0]}}}: нет такого товара`);
        }
        out += evalNodes(compiled(ctx.partials[n.name], `partial ${n.name}`), sub, where, [...stack, n.name]);
        break;
      }
      case 'icon':
        if (ctx.icons && !ctx.icons.has(n.name)) warn(where, `нет иконки «${n.name}» в спрайте`);
        out += iconHtml(n.name, n.cls);
        break;
      case 'price': {
        const viaVar = lookup(ctx, n.id);
        const p = ctx.products?.[n.id] || ctx.products?.[typeof viaVar === 'string' ? viaVar : ''];
        if (!p) { warn(where, `{{price ${n.id}}}: нет такого товара`); break; }
        out += p.priceHtml;
        break;
      }
      default: break;
    }
  }
  return out;
}

function render(tpl, ctx, where, stack = []) {
  return evalNodes(compiled(tpl, where), ctx, where, stack);
}

/* ---------- страницы ---------- */

function parseMeta(raw, kind, required) {
  const m = raw.match(new RegExp(`^\\uFEFF?\\s*<!--\\s*${kind}\\b([\\s\\S]*?)-->`));
  if (!m) throw new Error(`в начале файла нет блока <!--${kind} { … } -->`);
  let meta;
  try { meta = JSON.parse(m[1]); } catch (e) { throw new Error(`мета в <!--${kind} … --> не разбирается как JSON: ${e.message}`); }
  for (const k of required) if (!meta[k]) throw new Error(`в мете нет обязательного поля «${k}»`);
  return { meta, body: raw.slice(m[0].length) };
}

function parsePage(name, raw) {
  const { meta, body } = parseMeta(raw, 'page', ['path', 'title', 'description', 'h1']);
  if (!/^\/([\w-]+\/)*$/.test(meta.path)) throw new Error(`path «${meta.path}» должен начинаться и заканчиваться на «/»`);
  const isEmpty = body.replace(/<!--[\s\S]*?-->/g, '').trim() === '';
  return { name, meta, body, isEmpty };
}

function crumbsFor(meta, site) {
  if (meta.path === '/' || meta.crumbs === false) return { html: '', items: [] };
  const items = [{ name: 'Главная', path: '/' }, ...(meta.parents || []), { name: meta.crumb || meta.h1, path: meta.path }];
  const li = items.map((it, i) => (i === items.length - 1
    ? `<li class="crumbs__item" aria-current="page">${escapeHtml(it.name)}</li>`
    : `<li class="crumbs__item"><a href="${it.path}">${escapeHtml(it.name)}</a></li>`)).join('');
  const html = `<div class="container"><nav class="crumbs" aria-label="Хлебные крошки"><ol class="crumbs__list">${li}</ol></nav></div>`;
  return { html, items };
}

function markNav(html, meta) {
  if (!meta.nav) return html;
  return html.replace(/<a\b([^>]*?)\sdata-nav-key="([\w-]+)"([^>]*)>/g, (m, a, key, b) => {
    if (key !== meta.nav) return m;
    const href = /href="([^"]*)"/.exec(a + b)?.[1];
    return `<a${a} data-nav-key="${key}"${b} aria-current="${href === meta.path ? 'page' : 'true'}">`;
  });
}

// Цена в title и description: {{price es19}} дает «5 837 ₽» с обычными пробелами. Цену, вписанную цифрами, тоже обновляем,
// если ее поменяли в панели. У товара без цены оборот «купить за …», «цена …» превращается в «скоро в продаже» и обратно.
function metaText(s, products, own = '') {
  let t = String(s ?? '');
  for (const p of Object.values(products)) {
    if (p.basePrice == null || (p.price === p.basePrice && p.inStock)) continue;
    const digits = String(p.basePrice).replace(/\B(?=(\d{3})+(?!\d))/g, '[\\s\\u00a0]?');
    t = t.replace(new RegExp(`(?<!\\d[\\s\\u00a0]?)${digits}[\\s\\u00a0]?₽`, 'g'), `{{price ${p.id}}}`);
  }
  const self = products[own];
  if (self?.inStock && self.price != null) {
    t = t.replace(/скоро в продаже$/i, `купить за {{price ${own}}}`).replace(/Сообщим(?:,| о )[^.]*\.$/, `Цена {{price ${own}}}.`);
  }
  return t.replace(/(?:(купить за|за|от|цена)\s+)?\{\{\s*price\s+([\w-]+)\s*\}\}/gi, (m, lead, id) => {
    const p = products[id];
    if (!p) return m;
    if (p.inStock && p.price != null) return (lead ? lead + ' ' : '') + decodeEntities(p.priceHtml);
    return /^[А-Я]/.test(lead || '') ? 'Скоро в продаже' : 'скоро в продаже';
  });
}

const absUrl = (site, u) => (/^https?:/.test(u) ? u : site.origin + u);

// у первого экрана на телефоне свой вертикальный кадр (<phone>.jpg и <phone>-780.jpg): загружаем заранее только один из двух
const withPhone = (phone, wide) => (phone ? [{ href: `${phone}.jpg`, srcset: `${phone}-780.jpg 780w, ${phone}.jpg 1290w`, sizes: '100vw', media: '(max-width: 599px)' }, { ...wide, media: '(min-width: 600px)' }] : [wide]);

function assetTags(meta, isStub) {
  const list = (v) => (Array.isArray(v) ? v : v ? [v] : []);
  const css = isStub ? [] : list(meta.css);
  const js = isStub ? [] : list(meta.js);
  const lpHero = meta.landing && LANDINGS[meta.landing]?.hero;
  const preload = isStub ? [] : lpHero?.phone ? withPhone(lpHero.phone, { href: lpHero.img }) : list(meta.preloadImage);
  return {
    pageCss: (isStub ? ['pages/stub.css'] : css).map((f) => `<link rel="stylesheet" href="/assets/css/${f}">`).join('\n'),
    pageJs: js.map((f) => `<script src="/assets/js/${f}" defer></script>`).join('\n'),
    // строка (адрес) или объект { href, srcset, sizes } для картинки с набором размеров
    preload: preload.map((u) => (typeof u === 'string'
      ? `<link rel="preload" as="image" href="${escapeHtml(u)}" fetchpriority="high">`
      : `<link rel="preload" as="image" href="${escapeHtml(u.href)}"${u.srcset ? ` imagesrcset="${escapeHtml(u.srcset)}"` : ''}${u.sizes ? ` imagesizes="${escapeHtml(u.sizes)}"` : ''}${u.media ? ` media="${escapeHtml(u.media)}"` : ''} fetchpriority="high">`)).join('\n'),
    files: [...css.map((f) => `assets/css/${f}`), ...js.map((f) => `assets/js/${f}`)],
  };
}

// JSON-LD читают разборщики, которые не декодируют HTML: значения справочника приходят с &nbsp; и &#8209;,
// в разметке данных они становятся обычным пробелом и дефисом. Цифры при этом остаются из справочника.
const LD_BLOCK = /(<script\b[^>]*type="application\/ld\+json"[^>]*>)([\s\S]*?)(<\/script>)/g;
function cleanJsonLd(html) {
  return html.replace(LD_BLOCK, (_, open, body, close) => open + body
    .replace(/&nbsp;|&#160;|&#xa0;/gi, ' ')
    .replace(/&#8209;|&#x2011;/gi, '-')
    .replace(/&amp;/g, '&') + close);
}

// Чертеж (src/partials/bp-*.html) может стоять на странице несколько раз: его внутренние id (штриховки, обрезки) получают
// суффикс -2, -3 у второго и следующих экземпляров, ссылки url(#…) внутри того же svg переименовываются вместе с ними.
function uniqSvgIds(html) {
  const seen = new Map();
  return html.replace(/<svg\b[\s\S]*?<\/svg>/g, (svg) => {
    const ids = [...svg.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    if (!ids.length) return svg;
    let out = svg;
    for (const id of ids) {
      const n = (seen.get(id) || 0) + 1;
      seen.set(id, n);
      if (n === 1) continue;
      const nid = `${id}-${n}`;
      out = out.replace(new RegExp(`(\\sid=")${id}(")`, 'g'), `$1${nid}$2`).replace(new RegExp(`#${id}\\b`, 'g'), `#${nid}`);
    }
    return out;
  });
}

function lint(where, html, meta, isStub, known) {
  const tLen = decodeEntities(meta.title).length;
  if (tLen > 65) warn(where, `title ${tLen} зн. (нужно до 65)`);
  if (!isStub) {
    const dLen = decodeEntities(meta.description).length;
    if (dLen < 140 || dLen > 160) warn(where, `description ${dLen} зн. (нужно 140–160)`);
  }
  const h1 = (html.match(/<h1[\s>]/g) || []).length;
  if (h1 !== 1) warn(where, `на странице ${h1} тегов h1 (нужен ровно один)`);
  for (const img of html.match(/<img\b[^>]*>/g) || []) {
    const miss = ['alt', 'width', 'height'].filter((a) => !new RegExp(`\\s${a}=`).test(img));
    if (miss.length) warn(where, `у картинки нет ${miss.join(', ')}: ${img.slice(0, 90)}…`);
  }
  // JSON-LD обязан разбираться: битая разметка это ошибка сборки, а не замечание
  let n = 0;
  for (const m of html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
    n += 1;
    try { JSON.parse(m[1]); } catch (e) { errors.push(`${where}: JSON-LD №${n} не разбирается (${e.message}). Начало: ${m[1].trim().slice(0, 70).replace(/\s+/g, ' ')}…`); }
    const ent = m[1].match(/&(?:[a-zA-Z]+|#\d+|#x[\da-fA-F]+);/g);
    if (ent) warn(where, `в JSON-LD №${n} остались HTML-сущности: ${[...new Set(ent)].slice(0, 5).join(' ')}`);
  }

  // дальше проверяем только разметку: скрипты и стили не смотрим
  const markup = html.replace(/<script\b[\s\S]*?<\/script>/g, '').replace(/<style\b[\s\S]*?<\/style>/g, '');
  // маркетплейсы: только адреса магазина и бренда из справочника, поисковых ссылок-заглушек быть не должно
  const mpStub = html.match(/ozon\.ru\/search|wildberries\.ru\/catalog\/0\/search|href="https:\/\/www\.(?:ozon|wildberries)\.ru\/"/g);
  if (mpStub) warn(where, `ссылки-заглушки на маркетплейсы: ${[...new Set(mpStub)].join(', ')} (нужны адреса из products.json: ozonUrl, wbUrl)`);
  for (const a of markup.match(/<a\b[^>]*\starget="_blank"[^>]*>/g) || []) {
    if (!/\srel="[^"]*noopener/.test(a)) warn(where, `у ссылки с target="_blank" нет rel="noopener": ${a.slice(0, 90)}…`);
  }
  const left = markup.match(/\{\{[^{}]*\}\}/g);
  if (left) warn(where, `остались нераскрытые вставки: ${[...new Set(left)].slice(0, 5).join(' ')}`);
  const ids = new Map();
  for (const m of markup.matchAll(/\sid="([^"]*)"/g)) ids.set(m[1], (ids.get(m[1]) || 0) + 1);
  const dup = [...ids].filter(([, c]) => c > 1).map(([id]) => id);
  if (dup.length) warn(where, `повторяются id: ${dup.slice(0, 8).join(', ')}`);

  const bad = new Set();
  for (const m of markup.matchAll(/<a\b[^>]*?\shref="([^"]*)"/g)) {
    const href = m[1];
    if (href === '' || href === '#') { warn(where, `пустая ссылка href="${href}": ${m[0].slice(0, 80)}…`); continue; }
    if (href.startsWith('#')) { if (!ids.has(href.slice(1))) bad.add(`якорь ${href} (нет такого id)`); continue; }
    if (!href.startsWith('/') || href.startsWith('//') || href.startsWith('/assets/')) continue;
    const p = href.split(/[?#]/)[0];
    if (known && !known.has(p)) bad.add(`${href} (нет такого адреса${known.has(p + '/') ? ': не хватает «/» в конце' : ''})`);
  }
  if (bad.size) warn(where, `ссылки в никуда: ${[...bad].slice(0, 8).join('; ')}`);
  for (const attr of ['aria-labelledby', 'aria-describedby', 'aria-controls', 'for', 'data-dialog-open']) {
    const miss = new Set();
    for (const m of markup.matchAll(new RegExp(`\\s${attr}="([^"]+)"`, 'g'))) for (const id of m[1].split(/\s+/)) if (!ids.has(id)) miss.add(id);
    if (miss.size) warn(where, `${attr} ссылается на id, которых нет на странице: ${[...miss].slice(0, 6).join(', ')}`);
  }
}

// Заглушка: заголовок, три ссылки (свои из поля links или общие из stubLinks) и ряд из четырёх карточек товаров.
function stubLinks(meta, shared, where) {
  const { site } = shared;
  const paths = (Array.isArray(meta.links) && meta.links.length ? meta.links : site.stubLinks).filter((p) => p !== meta.path).slice(0, 3);
  return paths.map((p) => {
    const card = site.linkCards?.[p];
    if (!card) { warn(where, `ссылка заглушки «${p}»: нет записи в linkCards (src/routes.json)`); return null; }
    return { path: p, name: card.name, text: render(card.text || '', shared, where) };
  }).filter(Boolean);
}

function renderStubContent(meta, shared, where) {
  const { products, productList, partials } = shared;
  const first = meta.product || '';
  if (first && !products[first]) warn(where, `product «${first}»: нет такого товара`);
  const order = [first, ...productList.map((p) => p.id)].filter((id, i, a) => products[id] && a.indexOf(id) === i).slice(0, 4);
  return render(partials.stub, {
    ...shared,
    h1: meta.h1,
    lead: meta.lead || [meta.note, 'Раздел готовится. Пока можно посмотреть:'].filter(Boolean).join(' '),
    links: stubLinks(meta, shared, where),
    cards: order.map((id) => products[id]),
  }, where);
}

function renderDocument({ meta: rawMeta, content, isStub, where }, shared) {
  const { site, layout, products } = shared;
  const meta = { ...rawMeta, title: metaText(rawMeta.title, products, rawMeta._product), description: metaText(rawMeta.description, products, rawMeta._product) };
  if (meta._article) Object.assign(meta, { ogType: 'article', published: meta._article.published, updated: meta._article.updated });
  const crumbs = crumbsFor(meta, site);
  const assets = assetTags(meta, isStub);
  // обложка, даты и JSON-LD: src/seo.mjs. Обложки лежат в store/, даже если собираем в другую папку
  const head = headTags({ site, meta, publicDir: path.join(ROOT, 'store'), fallback: meta.ogImage || site.ogImage });
  const seoLd = isStub ? '' : jsonLd({
    site, content, image: head.image, crumbs: crumbs.items, products: Object.values(products),
    meta: { ...meta, _product: products[meta._product], _category: shared.categoryById[meta._category] },
  });
  const pageName = meta._name || 'stub';
  const ctx = {
    ...shared,
    title: meta.title,
    description: meta.description,
    canonical: meta.canonical === false ? '' : site.origin + meta.path,
    robots: SITE_NOINDEX ? 'noindex, nofollow' : isStub ? 'noindex, follow' : (meta.robots || 'index, follow, max-image-preview:large'),
    ogType: meta.ogType || 'website',
    seoHead: head.html,
    nav: meta.nav || '',
    // has-dark-top: страница начинается с экрана-сцены во всю ширину, шапка над ним прозрачная до первой прокрутки (см. main.css, раздел «Шапка»).
    // Сама шапка тёмная на всех страницах.
    bodyClass: [`page-${isStub ? 'stub' : pageName}`, !isStub && meta.darkTop ? 'has-dark-top' : '', meta.bodyClass].filter(Boolean).join(' '),
    crumbs: crumbs.html,
    seoLd,
    pageCss: assets.pageCss,
    pageJs: assets.pageJs,
    preload: assets.preload,
    content,
  };
  let html = render(layout, ctx, where);
  html = markNav(html, meta);
  html = cleanJsonLd(html);
  html = html.replace(/\n[ \t]*\n+/g, '\n');
  html = keepModels(labelTables(html));
  html = uniqSvgIds(html);
  html = toWebp(html); // легкие копии фото: scripts/webp.mjs
  lint(where, html, meta, isStub, shared.known);
  return { html, files: assets.files };
}

/* Название модели и диапазон не рвутся по дефису: «ES-|29», «Type-|C», «2–|7 дней». Работает только внутри абзацев, ячеек, ответов и ссылок
   в тексте: там лишний <span> не становится отдельным элементом ряда. Вопрос аккордеона (flex) целиком получает обертку. */
const KEEP = /(?:ES|PVC)-\d{1,2}(?!\d)|(?:USB|Type)-C\b|Т-40|\d+[–-]\d+(?:&nbsp;[а-я%]+)?/g;
const KEEP_IN = new Set(['p', 'td', 'dd', 'figcaption', 'li', 'b', 'strong', 'span', 'a']);
const VOID = new Set(['area', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
// Таблицы статей от трех колонок на телефоне складываются в карточки: подпись колонки берется из data-col.
function labelTables(html) {
  return html.replace(/(<div class="c-table-wrap">\s*)<table>([\s\S]*?)<\/table>/g, (all, open, inner) => {
    const head = [...(inner.split('</thead>')[0]).matchAll(/<th(?:\s[^>]*)?>([\s\S]*?)<\/th>/g)].map((m) => decodeEntities(stripTags(m[1])).trim());
    if (head.length < 3) return all;
    const [thead, ...rest] = inner.split('</thead>');
    const rows = rest.join('</thead>').replace(/<tr>([\s\S]*?)<\/tr>/g, (r, cells) => {
      let i = -1;
      return `<tr>${cells.replace(/<td>([\s\S]*?)<\/td>/g, (c, t) => { i += 1; return i ? `<td data-col="${head[i].replace(/"/g, '&quot;')}"><span>${t}</span></td>` : c; })}</tr>`;
    });
    return `${open}<table class="c-table--stack">${thead}</thead>${rows}</table>`;
  });
}

function keepModels(html) {
  const at = html.indexOf('<main');
  const end = html.indexOf('</main>');
  if (at < 0 || end < 0) return html;
  const wrap = (s) => s.replace(KEEP, '<span class="nowrap">$&</span>');
  const stack = [];
  const body = html.slice(at, end)
    .replace(/(<button class="accordion__btn"[^>]*>)([\s\S]*?)(<\/button>)/g, (m, a, t, z) => (/^\s*<span>/.test(t) ? m : `${a}<span>${t.trim()}</span>${z}`))
    .split(/(<!--[\s\S]*?-->|<(?:script|style|svg|select|textarea|dialog)\b[\s\S]*?<\/(?:script|style|svg|select|textarea|dialog)>|<[^>]+>)/)
    .map((x) => {
      if (!x) return x;
      if (x[0] === '<') {
        const m = x.match(/^<(\/?)([a-z][a-z0-9]*)/i);
        if (!m || x.startsWith('<!--') || /^<(?:script|style|svg|select|textarea|dialog)\b/.test(x)) return x;
        const tag = m[2].toLowerCase();
        if (m[1]) { const i = stack.map((s) => s.tag).lastIndexOf(tag); if (i >= 0) stack.length = i; }
        else if (!VOID.has(tag) && !x.endsWith('/>')) stack.push({ tag, cls: (x.match(/class="([^"]*)"/) || [])[1] || '' });
        return x;
      }
      const el = stack[stack.length - 1];
      if (!el || !KEEP_IN.has(el.tag) || stack.some((s) => /nowrap|visually-hidden/.test(s.cls))) return x;
      // строки списков, ссылки и подписи бывают рядами: их трогаем только в тексте документа, статьи и ответа
      const prose = stack.some((s) => /(?:^| )(?:doc|prose|accordion__body|accordion__btn|pdp-seo__text|cat-about__text)(?: |$)/.test(s.cls));
      const plain = el.tag === 'p' || el.tag === 'td' || el.tag === 'dd' || el.tag === 'figcaption' || (el.tag === 'span' && stack.length > 1 && stack[stack.length - 2].tag === 'td');
      return plain || prose ? wrap(x) : x;
    });
  return html.slice(0, at) + body.join('') + html.slice(end);
}

/* ---------- запись ---------- */

async function writeIfChanged(file, content) {
  try { if ((await read(file)) === content) return 'без изменений'; } catch { /* файла ещё нет */ }
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    await writeFile(tmp, content);
    await rename(tmp, file);
  } catch (e) {
    await unlink(tmp).catch(() => {});
    throw e;
  }
  return 'записан';
}

// Страничные css/js создаются пустыми, если их ещё нет; существующие никогда не перезаписываются.
async function ensureFile(rel, comment) {
  const file = path.join(OUT, rel);
  await mkdir(path.dirname(file), { recursive: true });
  try { await writeFile(file, comment, { flag: 'wx' }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
}

const outFile = (p) => path.join(OUT, p.endsWith('/') ? p + 'index.html' : p);
const all = (v) => (Array.isArray(v) ? v : v ? [v] : []);

/* ---------- справочник для браузера: store/assets/js/data.js ---------- */

function dataJs(shared) {
  const { productList, categories, partials } = shared;
  const products = {};
  // готовая разметка карточки товара в трёх вариантах: плитка (cards), «по две в ряд» (cardsDuo), строка (cardsRow).
  // Один источник — src/partials/product-card.html: карточка, вставленная скриптом, не отличается от собранной в странице.
  const cards = {};
  const cardsDuo = {};
  const cardsRow = {};
  const cardHtml = (p, view) => render(partials['product-card'], { ...shared, ...p, product: p, ...(view ? { view } : {}) }, 'partial product-card', ['product-card']).replace(/\s*\n\s*/g, '');
  for (const p of productList) {
    products[p.id] = {
      id: p.id, name: p.name, short: p.short, model: p.model, type: p.type, typeName: p.typeName,
      cats: p.cats, status: p.status, price: p.price, url: p.url, ozonUrl: p.ozonUrl, wbUrl: p.wbUrl,
      img: p.img, w: p.w, h: p.h, fit: p.fit,
      rating: p.rating, reviews: p.reviews, badge: p.badge || '', specsHtml: p.specsHtml || '',
      ...(p.cutImg ? { cutImg: p.cutImg, cutW: p.cutW, cutH: p.cutH } : {}),
      ...(p.limitPetrol ? { limitPetrol: p.limitPetrol, limitDiesel: p.limitDiesel } : {}),
    };
    cards[p.id] = cardHtml(p, '');
    cardsDuo[p.id] = cardHtml(p, 'duo');
    cardsRow[p.id] = cardHtml(p, 'row');
  }
  const data = {
    freeDeliveryFrom: FREE_DELIVERY_FROM,
    order: productList.map((p) => p.id),
    products,
    categories: categories.map((c) => ({ id: c.id, name: decodeEntities(c.name), chip: decodeEntities(c.chip), path: c.path, thumb: c.thumb, count: c.count })),
    cards,
    cardsDuo,
    cardsRow,
  };
  return '/* Справочник JOIM для корзины, поиска и избранного. Файл создаёт сборка из src/data/products.json: руками не править. */\n'
    + `window.JOIM_DATA = ${JSON.stringify(data)};\n`;
}

/* ---------- контакты и реквизиты (src/routes.json: seller, contacts) ----------
   Пустое поле значит «данных пока нет»: телефон, самовывоз и часы не выводятся нигде, а кнопки WhatsApp и MAX открывают чат
   с выбранным способом ответа (connect.js). Впишите значение, и оно появится на всех страницах сразу. */
function contactFields(c) {
  const digits = String(c.phone || '').replace(/\D/g, '');
  const out = ' target="_blank" rel="noopener"';
  const msg = (url) => ({ href: url || '/contacts/', attrs: url ? out : ' data-msg-form' });
  const wa = msg(c.whatsapp), max = msg(c.max);
  return {
    ...c,
    phoneHref: digits ? `tel:+${digits}` : '',
    phoneHtml: escapeHtml(c.phone || '').replace(/ /g, '&nbsp;'),
    waHref: wa.href, waAttrs: wa.attrs, maxHref: max.href, maxAttrs: max.attrs,
  };
}

/* ---------- посадочные: подборки и подарки (src/data/landings.mjs) ----------
   Тексты в данных обычные, здесь они получают неразрывные пробелы и строку без переноса для названий моделей. */
const SHORT = 'в|на|с|к|о|у|и|а|но|по|за|до|от|для|не|ни|без|при|из|со|ко|об|или|же|ли';
const UNIT = '₽|л(?![а-яё])|А(?![а-яё])|В(?![а-яё])|дн|мес|час|лм|мм|°|%|зап|мод|лет|литр|минут|секунд|шаг|объем|мВт|Февраля|октября|декабря|февраля|соп';
function typo(s) {
  return String(s).split(/(<[^>]*>)/).map((x) => {
    if (x.startsWith('<')) return x;
    let t = x;
    for (let i = 0; i < 2; i++) t = t.replace(new RegExp(`(^|[\\s(«]|&nbsp;)(${SHORT}) (?=\\S)`, 'gi'), '$1$2&nbsp;');
    return t.replace(new RegExp(`(^|[\\s(«]|&nbsp;)(${SHORT}) $`, 'gi'), '$1$2&nbsp;')
      .replace(new RegExp(`(\\d) (?=(?:${UNIT}))`, 'g'), '$1&nbsp;')
      .replace(/(\d) (?=\d{3}(?:\D|$))/g, '$1&nbsp;')
      .replace(/(\d) (?=×)/g, '$1&nbsp;').replace(/× (?=\d)/g, '×&nbsp;')
      .replace(/(\d)–(?=\d)/g, '$1\u2060–\u2060') // «2–2,3 л» не рвется по тире
      .replace(/\b(ES-(?:19|29|55|99|2)|PVC-[178]|Т-40|Type-C|Harley-Davidson|V-Rod)(?!\d)/g, '<span class="nowrap">$1</span>');
  }).join('');
}
// поля с адресами и служебными значениями идут в разметку как есть
const RAW_KEYS = new Set(['i', 'href', 'img', 'src', 'id', 'ids', 'pos', 'mpos', 'from', 'compare', 'chat', 'more', 'alt', 'next']);
const typoDeep = (v, key = '') => {
  if (typeof v === 'string') return RAW_KEYS.has(key) ? v : typo(v);
  if (Array.isArray(v)) return RAW_KEYS.has(key) ? v : v.map((x) => typoDeep(x));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typoDeep(x, k)]));
  return v;
};
/* Столбцы «во сколько раз запас» на посадочных. Один блок столбца равен мотору посетителя (own), сколько блоков, столько раз запас.
   Предел модели приходит строкой из паспорта: «до 8 л» точный, «от 8 л» и «любой» открыты сверху и гаснут. */
const OPEN_TOP = 0.6;
function chartOf(bars, product, pickId) {
  const num = (s) => Number(String(s).replace(/&nbsp;| /g, ' ').match(/\d+(?:,\d+)?/)?.[0].replace(',', '.'));
  const own = num(bars.find((b) => b.own).val);
  const ratio = (b) => (b.own ? 1 : /любой/.test(b.val) ? null : Math.round((num(b.val) / own) * 10) / 10);
  const top = Math.max(...bars.map((b) => ratio(b) ?? 0));
  const rows = bars.map((b) => {
    const r = ratio(b), open = !b.own && !/^до/.test(b.val);
    return { b, r, open, size: (r ?? top + OPEN_TOP) + (open ? OPEN_TOP : 0) };
  });
  const max = Math.max(...rows.map((x) => x.size));
  return {
    unit: +(100 / max).toFixed(3), count: rows.length,
    cols: rows.map(({ b, r, open, size }) => {
      const blocks = [];
      const solid = open ? size - OPEN_TOP : size;
      for (let i = 0; i * 1 < solid - 0.001; i++) blocks.push({ i, b: +((Math.min(1, solid - i) / size) * 100).toFixed(3), cls: i ? 'is-more' : 'is-own' });
      if (open) blocks.push({ i: blocks.length, b: +((OPEN_TOP / size) * 100).toFixed(3), cls: 'is-open' });
      const text = r === null ? 'любой' : `×${String(r).replace('.', ',')}`;
      const p = b.id && product(b.id);
      return { own: !!b.own, name: p ? p.model : b.name, url: p?.url, val: r === null ? '' : b.val, pick: b.id === pickId, soon: p ? !p.inStock : false, from: open && r !== null, x: text, h: +((size / max) * 100).toFixed(3), blocks,
        spoken: b.own ? '' : r === null ? 'заводит любой мотор' : `запас ${open ? 'от ' : ''}${String(r).replace('.', ',')} раза` };
    }),
  };
}
/* Карточка модели (partials/model-card.html) и ряд моделей вверху каталога. В products.json, поле card: line (чем отличается),
   big [характеристика, подпись] крупным числом, rows [подпись, характеристика, свой текст] строками, row (картинка для ряда).
   Значения берутся из specs. «petrol» и «diesel» выделяются из строки «Двигатели», у модели без компрессора пишем «нет». */
function cardOf(raw, p) {
  const c = raw.card;
  if (!c) throw new Error(`products.json: у товара «${p.id}» нет поля card (карточка каталога)`);
  const fuel = (re) => {
    const s = String(p.specs.engines || '');
    if (new RegExp(`любой&?[a-z;]*\\s*${re}`).test(s)) return 'любой мотор';
    const m = s.match(new RegExp(`${re}[а-я]*(?:&nbsp;|\\s)(до|от)&nbsp;([\\d,]+)&nbsp;л`));
    if (!m) throw new Error(`products.json: у товара «${p.id}» в «Двигателях» не найден ${re}`);
    return `${m[1]}&nbsp;${m[2]}&nbsp;л`;
  };
  const value = (key) => {
    if (key === 'petrol') return fuel('бензин');
    if (key === 'diesel') return fuel('дизел');
    if (key === 'compressor' && !p.specs.compressor) return 'нет';
    if (p.specs[key] == null) throw new Error(`products.json: у товара «${p.id}» в card указана характеристика «${key}», которой нет в specs`);
    return p.specs[key];
  };
  const [bigKey, bigLabel] = c.big;
  return {
    ...c,
    lineHtml: typo(c.line), shortHtml: typo(c.short),
    kindHtml: p.type === 'vacuum' ? 'Автомобильный пылесос' : `Пусковое устройство${p.specs.compressor ? ' с&nbsp;компрессором' : ''}`,
    bigHtml: value(bigKey).replace(/^(до|от|более|около)&nbsp;/, '<small>$1</small>&nbsp;'),
    bigLabel: bigLabel ? typo(bigLabel) : `${p.specs.currentType || 'пусковой'} ток`,
    rows: c.rows.map(([label, key, text]) => ({ label: typo(label), html: text ? typo(text) : value(key), no: key === 'compressor' && !p.specs.compressor })),
  };
}
const REEL = (r) => ({ ...r, titleHtml: typo(r.title), modelHtml: typo(r.model) });
function landingCtx(key, { products, reels }) {
  const raw = LANDINGS[key];
  if (!raw) throw new Error(`в src/data/landings.mjs нет посадочной «${key}»`);
  const need = (map, id, what) => { if (!map[id]) throw new Error(`landings.mjs, «${key}»: нет ${what} «${id}»`); return map[id]; };
  const l = typoDeep(raw);
  l.ask = !!raw.ask;
  const byReel = Object.fromEntries(reels.map((r) => [r.id, r]));
  const product = (id) => need(products, id, 'товара');
  l.reels.items = l.reels.ids.map((id) => need(byReel, id, 'ролика'));
  const art = (k) => { if (!LP_ART[k]) throw new Error(`landings.mjs, «${key}»: нет рисунка «${k}» в lp-art.mjs`); return LP_ART[k]; };
  l.art = LP_ART;
  l.moreItems = l.more.map((k) => ({ ...typoDeep(need(MATERIALS, k, 'материала')), tall: MATERIALS[k].h > MATERIALS[k].w }));
  if (l.stops) { // «Подбор по машине»: своя разметка (src/pages/podbor.html), общие только ролики, вопросы и материалы
    l.stops = l.stops.map((s) => ({ ...s, reel: s.reel && need(byReel, s.reel, 'ролика'), item: s.id && product(s.id) }));
    return l;
  }
  if (l.big.bars) Object.assign(l.big, chartOf(l.big.bars, product, l.spot.id));
  l.big.pair = l.big.pair?.map((x) => ({ ...x, art: art(x.i) }));
  l.safe.items = l.safe.items.map((x) => ({ ...x, art: art(x.i) }));
  l.adv.wide.art = art(l.adv.wide.i);
  l.cert = product(l.spot.id).type === 'vacuum' ? 'cert-vacuum' : 'cert-jump';
  l.big.list = l.big.list?.map((x) => {
    if (l.gift && !product(x.id).gift) throw new Error(`landings.mjs, «${key}»: у товара «${x.id}» нет поля gift в products.json`);
    return { ...product(x.id), why: x.t, giftWhat: x.what, giftFit: x.fit, when: x.when }; // не fit: у товара это поле занято посадкой фото
  });
  l.vs.head = l.vs.cols;
  l.vs.rows = l.vs.rows.map(([name, ...cells]) => ({ name, cells: cells.map((html, i) => ({ html, col: decodeEntities(stripTags(l.vs.cols[i].name)), pick: !!l.vs.cols[i].pick })) }));
  l.vs.wide = l.vs.cols.length > 2;
  l.hero.facts = l.hero.facts.map(([big, p]) => ({ big, p }));
  l.spot = { ...l.spot, stats: l.spot.stats.map(([big, p]) => ({ big, p })), item: product(l.spot.id) };
  // плитки: светлые и темные через одну; светлой бывает только модель с вырезкой
  // светлые и черные плитки чередуются; модель, у которой хорош только светлый кадр (modelTile.lightFirst), всегда на белом
  const odd = l.cat.ids.some((id, i) => product(id).modelTile.lightFirst && i % 2 === 0) ? 0 : 1;
  l.cat.items = l.cat.ids.map((id, i) => ({ ...product(id), tone: i % 2 === odd && product(id).modelTile.light ? 'light' : 'dark' }));
  // подарки: карточки с параметрами (model-card.html), по желанию группами (cat.groups: заголовок, подпись и модели)
  if (l.gift) l.cat.groups = (l.cat.groups || [{ ids: l.cat.ids }]).map((g) => ({ ...g, cols: g.ids.length > 3 ? 4 : 3, items: g.ids.map((id) => product(id)) }));
  l.cat.count = l.cat.items.length + (l.cat.v24 ? 1 : 0);
  l.cat.compareCount = l.cat.compare.split(',').length;
  l.cat.compareThree = l.cat.compareCount === 3;
  l.cat.kits = l.cat.items.filter((p) => p.kitImg && p.kit?.length);
  return l;
}

/* ---------- основной ход ---------- */

async function main() {
  const [layout, partials, site, data] = await Promise.all([
    read(path.join(SRC, 'layout.html')),
    loadPartials(),
    readJson(path.join(SRC, 'routes.json')),
    loadData(),
  ]);
  if (SITE_URL) site.origin = SITE_URL;
  site.contacts = contactFields(site.contacts || {});
  const { products, productList, compareRows, categories, categoryById, reviewsAll, reviewStats } = data;
  // ролики «JOIM в деле»: все для посадочных, для общей ленты (главная, карточки товаров) без home: false
  const reels = (await readJson(path.join(SRC, 'data/reels.json'))).map(REEL);
  const reelsHome = reels.filter((r) => r.home !== false);
  const icons = new Set([...partials.icons.matchAll(/<symbol id="i-([\w-]+)"/g)].map((m) => m[1]));
  const pagesDir = path.join(SRC, 'pages');
  const pageFiles = (await readdir(pagesDir)).filter((f) => f.endsWith('.html')).map((f) => f.replace(/\.html$/, '')).sort();

  // все адреса сайта: по ним проверяются внутренние ссылки и собирается sitemap.xml
  const pagePaths = new Map();
  const pageMeta = new Map();
  const indexable = [];
  const updatedAt = new Map(); // дата смысловой правки из меты страницы: идет в lastmod
  for (const n of pageFiles) {
    try {
      const p = parsePage(n, await read(path.join(pagesDir, `${n}.html`)));
      pagePaths.set(p.meta.path, n);
      pageMeta.set(p.meta.path, p.meta);
      if (!p.isEmpty && !/noindex/.test(p.meta.robots || '')) indexable.push(p.meta.path);
      if (p.meta.updated) updatedAt.set(p.meta.path, p.meta.updated);
    } catch { /* ошибка появится при сборке самой страницы */ }
  }
  // статьи из блоков: из панели или из src/data/articles.json. Адрес, занятый сверстанной страницей, пропускаем
  const articles = prepareArticles(await readJson(process.env.CMS_ARTICLES_JSON || path.join(SRC, 'data/articles.json')), { typo, products, formatDate })
    .filter((a) => !pagePaths.has(a.url) || warn(`статья ${a.id}`, `адрес ${a.url} занят страницей src/pages/${pagePaths.get(a.url)}.html, статья пропущена`));
  const hubArticles = Object.fromEntries(TOPICS.map((t) => [t.id, articles.filter((a) => a.topic === t.id)]));
  // инструкции по моделям: своя страница у каждой модели и схема в карточке товара (src/data/manuals.mjs)
  const manuals = ['es19', 'es29', 'es2', 'es55', 'es99', 'pvc1', 'pvc7', 'pvc8'].filter((id) => MANUALS[id] && products[id])
    .map((id) => ({ id, url: `/instructions/${id}/`, model: products[id].model, isJump: products[id].type === 'jump', product: products[id], ...typoDeep(MANUALS[id]) }));
  const manualById = Object.fromEntries(manuals.map((m) => [m.id, m]));
  const manualsJump = manuals.filter((m) => m.isJump), manualsVacuum = manuals.filter((m) => !m.isJump);
  const generated = [...categories.map((c) => c.path), ...productList.map((p) => p.url), ...articles.map((a) => a.url), ...manuals.map((m) => m.url)];
  indexable.push(...generated);
  const known = new Set(['/', ...pagePaths.keys(), ...generated, ...site.stubs.map((s) => s.path)]);
  const shared = { layout, partials, site, products, productList, compareRows, categories, categoryById, reviewsAll, reviewStats, feed: reviewsFeed({ reviews: reviewsAll, extra: site.reviewsExtra, products, formatDate }), reelsAll: reels, reelsHome, icons, known, articles, hubArticles, manualsJump, manualsVacuum, year: 2026 };

  if (flags.has('--list')) {
    for (const n of pageFiles) {
      try { const p = parsePage(n, await read(path.join(pagesDir, `${n}.html`))); console.log(`${p.meta.path.padEnd(52)} src/pages/${n}.html${p.isEmpty ? '  (пока заглушка)' : ''}`); }
      catch (e) { console.log(`${'?'.padEnd(52)} src/pages/${n}.html  ОШИБКА: ${e.message}`); }
    }
    for (const c of categories) console.log(`${c.path.padEnd(52)} src/templates/category.html (категория ${c.id})`);
    for (const p of productList) console.log(`${p.url.padEnd(52)} src/templates/product.html (товар ${p.id})`);
    for (const m of manuals) console.log(`${m.url.padEnd(52)} src/templates/manual.html (инструкция ${m.id})`);
    for (const a of articles) console.log(`${a.url.padEnd(52)} src/templates/article.html (статья ${a.id})`);
    for (const s of site.stubs) console.log(`${s.path.padEnd(52)} заглушка (src/routes.json)`);
    return;
  }

  const everything = names.length === 0;
  const wantStubs = everything || names.includes('stubs');
  const wantCategories = everything || names.includes('category') || names.includes('categories');
  const wantProducts = everything || names.includes('product') || names.includes('products');
  const wantManuals = everything || names.includes('manual') || names.includes('manuals');
  const wantArticles = everything || names.includes('article') || names.includes('articles');
  const special = new Set(['stubs', 'category', 'categories', 'product', 'products', 'article', 'articles', 'manual', 'manuals']);
  const wantPages = everything ? pageFiles : names.filter((n) => !special.has(n));
  const log = [];

  // справочник для браузера нужен любой странице: обновляем при каждом запуске
  try {
    await writeIfChanged(path.join(OUT, 'assets/js/data.js'), dataJs(shared));
    if (shared.feed.more) await writeIfChanged(path.join(OUT, 'assets/data/reviews.json'), JSON.stringify(shared.feed.rest)); // хвост ленты /reviews/
  }
  catch (e) { errors.push(`store/assets/js/data.js: ${e.message}`); }

  for (const name of wantPages) {
    const where = `src/pages/${name}.html`;
    try {
      if (!pageFiles.includes(name)) throw new Error(`нет такого файла. Есть: ${pageFiles.join(', ')}; а также category, product, manual, stubs`);
      const page = parsePage(name, await read(path.join(pagesDir, `${name}.html`)));
      page.meta._name = name;
      if (page.meta.nav && !site.navKeys?.[page.meta.nav]) warn(where, `неизвестный пункт меню nav: «${page.meta.nav}». Есть: ${Object.keys(site.navKeys || {}).join(', ')}`);
      for (const f of all(page.meta.css)) await ensureFile(`assets/css/${f}`, `/* ${name}: стили страницы ${page.meta.path} */\n`);
      for (const f of all(page.meta.js)) await ensureFile(`assets/js/${f}`, `/* ${name}: скрипт страницы ${page.meta.path} */\n`);
      const base = { ...shared, updatedFmt: page.meta.updated ? formatDate(page.meta.updated) : '' }; // дата правки статьи: одна для страницы, разметки и sitemap
      const content = page.isEmpty ? renderStubContent(page.meta, shared, where) : render(page.body, page.meta.landing ? { ...base, h1: page.meta.h1, l: landingCtx(page.meta.landing, { products, reels }) } : base, where);
      const { html } = renderDocument({ meta: page.meta, content, isStub: page.isEmpty, where }, shared);
      const state = await writeIfChanged(outFile(page.meta.path), html);
      log.push(`${page.meta.path.padEnd(52)} ${state}${page.isEmpty ? ' (заглушка: исходник пуст)' : ''}`);
    } catch (e) {
      errors.push(`${where}: ${e.message}`);
    }
  }

  // Страницы из шаблонов: один шаблон категории на пять адресов, один шаблон товара на восемь.
  async function buildFromTemplate(kind, list, makeMeta, makeCtx) {
    const file = `src/templates/${kind}.html`;
    let tpl;
    try {
      tpl = parseMeta(await read(path.join(ROOT, file)), 'template', []);
      for (const f of all(tpl.meta.css)) await ensureFile(`assets/css/${f}`, `/* ${kind}: стили шаблона ${file} */\n`);
      for (const f of all(tpl.meta.js)) await ensureFile(`assets/js/${f}`, `/* ${kind}: скрипт шаблона ${file} */\n`);
    } catch (e) { errors.push(`${file}: ${e.message}`); return; }
    for (const item of list) {
      const where = `${file} [${item.id}]`;
      try {
        const meta = { ...tpl.meta, ...makeMeta(item), _name: kind };
        const content = render(tpl.body, { ...shared, ...makeCtx(item) }, where);
        const { html } = renderDocument({ meta, content, isStub: false, where }, shared);
        const state = await writeIfChanged(outFile(meta.path), html);
        log.push(`${meta.path.padEnd(52)} ${state} (${kind} ${item.id})`);
      } catch (e) {
        errors.push(`${where}: ${e.message}`);
      }
    }
  }

  if (wantCategories) {
    await buildFromTemplate('category', categories,
      (c) => ({
        path: c.path, _category: c.id, title: c.title, description: c.description, h1: c.h1, crumb: c.crumb, parents: c.parents, nav: c.nav,
        bodyClass: `cat-${c.id}`, ogImage: c.img, // первый экран: заголовок и ряд моделей, картинки ряда легкие, заранее их не грузим
      }),
      (c) => ({
        cat: c,
        chips: categories.map((x) => ({ ...x, active: x.id === c.id })),
      }));
  }

  if (wantProducts) {
    await buildFromTemplate('product', productList,
      (p) => ({
        path: p.url, _product: p.id, title: p.title, description: p.description, h1: p.h1, crumb: p.short,
        parents: [{ name: 'Каталог', path: '/catalog/' }, ...(p.cat.id !== 'all' ? [{ name: p.cat.name, path: p.cat.path }] : [])],
        nav: 'catalog', bodyClass: `product-${p.id}${p.soon ? ' is-soon' : ''}`, ogType: 'product', ogImage: p.img, // первый экран карточки: кадр «в деле», если его нет, сцена товара
        preloadImage: p.hero ? withPhone(p.hero.phone, { href: p.hero.src, ...(p.hero.small ? { srcset: `${p.hero.small} 1200w, ${p.hero.src} ${p.hero.w}w`, sizes: '100vw' } : {}) }) : (p.stage?.src || p.img),
      }),
      (p) => {
        // «Вам может быть интересно»: сначала товары той же категории, потом остальные; четыре штуки
        const same = productList.filter((x) => x.id !== p.id && x.type === p.type);
        const other = productList.filter((x) => x.id !== p.id && x.type !== p.type);
        return { ...p, p, related: [...same, ...other].slice(0, 4), isJump: p.type === 'jump', isVacuum: p.type === 'vacuum', manual: manualById[p.id] };
      });
  }

  if (wantManuals) {
    await buildFromTemplate('manual', manuals,
      (m) => ({
        path: m.url, _manual: m.product.url, h1: `Инструкция JOIM ${m.model}`, crumb: m.model, parents: [{ name: 'Инструкции', path: '/instructions/' }], ogImage: m.product.img, ogType: 'article',
        title: m.isJump ? `Инструкция JOIM ${m.model}: как завести машину, кнопки и индикаторы` : `Инструкция JOIM ${m.model}: включение, насадки и чистка фильтра`,
        description: m.isJump ? `Инструкция к пусковому устройству JOIM ${m.model} со схемами: кнопки и разъемы, запуск двигателя по шагам, фонарь, зарядка, что делать, если не завелась.`
          : `Инструкция к автопылесосу JOIM ${m.model} со схемами: включение и режимы, какая насадка для чего, чистка фильтра по шагам, зарядка и частые неполадки.`,
      }),
      (m) => ({ manual: m, switcher: [{ name: 'Пусковые', list: manualsJump }, { name: 'Пылесосы', list: manualsVacuum }].map((g) => ({ name: g.name, items: g.list.map((x) => ({ url: x.url, model: x.model, active: x.id === m.id })) })) }));
  }

  if (wantArticles && articles.length) {
    const hub = await read(path.join(pagesDir, 'blog.html'));
    await buildFromTemplate('article', articles,
      (a) => ({
        path: a.url, title: a.seo_title || a.title, description: a.intro, h1: a.title, crumb: a.card_title || a.title,
        ogImage: a.cover.src, preloadImage: a.cover.src,
        _article: { published: a.published, updated: a.updated, title: a.title, description: a.intro, cover: a.cover },
      }),
      (a) => ({ ...a, more: relatedCards(a, articles, pageMeta, hub, escapeHtml) }));
  }

  if (wantStubs) {
    for (const s of site.stubs) {
      const where = `routes.json ${s.path}`;
      try {
        if (pagePaths.has(s.path) || generated.includes(s.path)) { warn(where, 'адрес занят настоящей страницей, заглушка пропущена: удалите запись из src/routes.json'); continue; }
        const content = renderStubContent(s, shared, where);
        const { html } = renderDocument({ meta: s, content, isStub: true, where }, shared);
        const state = await writeIfChanged(outFile(s.path), html);
        log.push(`${s.path.padEnd(52)} ${state} (заглушка)`);
      } catch (e) {
        errors.push(`${where}: ${e.message}`);
      }
    }
  }

  // sitemap.xml: только настоящие страницы (заглушки с noindex в него не попадают); robots.txt статический.
  // Корзина и избранное закрыты от индекса метатегом noindex: в robots.txt их не запрещаем, иначе робот не откроет страницу и не увидит метатег
  try {
    for (const a of articles) if (a.updated) updatedAt.set(a.url, a.updated);
    await writeIfChanged(path.join(OUT, 'sitemap.xml'), sitemapXml(site.origin, indexable.map((p) => ({ path: p, updated: updatedAt.get(p) }))));
    await writeIfChanged(path.join(OUT, 'robots.txt'), robotsTxt(site.origin, { noindex: SITE_NOINDEX }));
    if (site.seo?.indexNowKey) await writeIfChanged(path.join(OUT, `${site.seo.indexNowKey}.txt`), site.seo.indexNowKey);
    // товарный фид для Яндекса: дата в нем меняется, только если изменились товары или прошли сутки
    const feedFile = path.join(OUT, 'feed.yml');
    const prev = await read(feedFile).catch(() => '');
    const d = feedDate(prev);
    const feed = (date) => feedYml({ site, products: productList, categories, date, moscow: site.seo?.feedDelivery });
    await writeIfChanged(feedFile, d.keep && feed(d.prev) === prev ? prev : feed(d.fresh));
  } catch (e) {
    errors.push(`sitemap.xml / robots.txt / feed.yml: ${e.message}`);
  }

  console.log(log.join('\n'));
  if (warnings.length) console.log('\nЗамечания:\n' + [...new Set(warnings)].map((w) => '  - ' + w).join('\n'));
  if (errors.length) { console.error('\nОшибки:\n' + errors.map((w) => '  ! ' + w).join('\n')); process.exitCode = 1; }
  else console.log(`\nГотово: ${log.length} стр.`);
}

main().catch((e) => { console.error('Сборка остановлена: ' + (e?.message || e)); process.exitCode = 1; });
