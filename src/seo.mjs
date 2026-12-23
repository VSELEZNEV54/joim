// SEO-логика сайта JOIM: теги обложки, разметка JSON-LD, sitemap.xml, robots.txt, товарный фид.
// Модуль не знает о сборке: на вход идут данные страницы, на выход готовые строки. Поэтому при переносе на Astro
// его импортирует компонент Seo.astro без переделки. Правила описаны в .claude/docs/seo-stack.md, раздел 4.
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

/* ---------- мелочи ---------- */

const attr = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const xml = (s) => attr(s).replace(/'/g, '&apos;');
const ENT = { nbsp: ' ', amp: '&', quot: '"', lt: '<', gt: '>', laquo: '«', raquo: '»', mdash: '—', ndash: '–', minus: '−', times: '×', hellip: '…', shy: '' };
// разметка → обычный текст: без тегов, с обычными пробелами и дефисами
export const plain = (s) => String(s ?? '')
  .replace(/<br\s*\/?>/gi, ' ').replace(/<\/(p|li|h[1-6]|div)>/gi, ' ').replace(/<[^>]*>/g, '')
  .replace(/&#(\d+);/g, (_, n) => (n === '8209' ? '-' : n === '160' ? ' ' : String.fromCodePoint(+n)))
  .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m)
  .replace(/[\u00a0\u202f]/g, ' ').replace(/\u2011/g, '-').replace(/\s+/g, ' ').replace(/ ([.,;:!?])/g, '$1').trim();
// «<» внутри JSON экранируем: текст отзыва или вопроса не закроет тег script
const ld = (data) => `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
const abs = (origin, u) => (/^https?:/.test(u) ? u : origin + u);
const isNoindex = (robots) => /noindex/i.test(robots || '');

/* ---------- обложка ссылки ----------
   Готовые обложки 1200×630 лежат в /assets/img/og/<имя>.jpg, имя получается из адреса страницы. Их рисует scripts/covers.mjs
   по описанию из src/data/covers.mjs. Нет файла (новая статья из панели): берем картинку страницы. */
export const COVER = { width: 1200, height: 630 };
export const coverName = (p) => (p === '/' ? 'home' : p.replace(/^\/|\/$/g, '').replace(/\//g, '--'));
export const coverPath = (p) => `/assets/img/og/${coverName(p)}.jpg`;

/** Все, что касается обложки, дат и подтверждения прав: одна строка для <head>. */
export function headTags({ site, meta, publicDir, fallback }) {
  const own = coverPath(meta.path);
  const hasOwn = !meta.cover && existsSync(path.join(publicDir, own));
  const image = abs(site.origin, meta.cover || (hasOwn ? own : fallback));
  const out = [`<meta property="og:image" content="${attr(image)}">`];
  if (hasOwn) out.push(`<meta property="og:image:type" content="image/jpeg">`, `<meta property="og:image:width" content="${COVER.width}">`, `<meta property="og:image:height" content="${COVER.height}">`);
  out.push(`<meta property="og:image:alt" content="${attr(plain(meta.h1 || meta.title))}">`, '<meta name="twitter:card" content="summary_large_image">');
  if (meta.ogType === 'article') {
    const published = meta.published || meta.updated;
    if (published) out.push(`<meta property="article:published_time" content="${published}">`);
    if (meta.updated) out.push(`<meta property="article:modified_time" content="${meta.updated}">`);
  }
  // подтверждение прав в кабинетах нужно только на главной
  if (meta.path === '/') {
    if (site.seo?.yandexVerification) out.push(`<meta name="yandex-verification" content="${attr(site.seo.yandexVerification)}">`);
    if (site.seo?.googleVerification) out.push(`<meta name="google-site-verification" content="${attr(site.seo.googleVerification)}">`);
  }
  return { html: out.join('\n'), image };
}

/* ---------- JSON-LD ---------- */

const orgRef = (site) => ({ '@id': `${site.origin}/#org` });
const orgShort = (site) => ({ '@type': 'OnlineStore', '@id': `${site.origin}/#org`, name: 'JOIM', url: `${site.origin}/`, logo: `${site.origin}/assets/img/icons/icon-512.png` });

function orgFull(site) {
  const { contacts = {}, seller = {}, seo = {} } = site;
  const point = { '@type': 'ContactPoint', contactType: 'customer service', areaServed: 'RU', availableLanguage: 'Russian' };
  if (contacts.phone) point.telephone = contacts.phone;
  if (contacts.email) point.email = contacts.email;
  return {
    ...orgShort(site),
    legalName: seller.name,
    ...(seller.inn ? { taxID: seller.inn } : {}),
    foundingDate: '2019',
    ...(contacts.email ? { email: contacts.email } : {}),
    contactPoint: point,
    ...(seo.sameAs?.length ? { sameAs: seo.sameAs } : {}),
    hasMerchantReturnPolicy: returnPolicy(),
  };
}

// условия со страницы /delivery/ (раздел «Гарантия и возврат»): 14 дней на возврат, если товар не подошел
const returnPolicy = () => ({
  '@type': 'MerchantReturnPolicy', applicableCountry: 'RU', returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
  merchantReturnDays: 14, returnMethod: 'https://schema.org/ReturnByMail',
});

const photos = (p) => (p.gallery || []).filter((g) => !g.isVideo && !g.video && !g.demo && !g.scheme && g.bg !== 'scheme' && !/\/(scheme|demo)\//.test(g.src)).map((g) => g.src);

function offer(site, p) {
  return {
    '@type': 'Offer', price: p.price, priceCurrency: 'RUB', availability: 'https://schema.org/InStock',
    itemCondition: 'https://schema.org/NewCondition', url: site.origin + p.url, seller: orgRef(site),
  };
}

function productLd(site, p, short = false) {
  const images = photos(p);
  const node = {
    '@type': 'Product', '@id': `${site.origin}${p.url}#product`, name: plain(p.h1), description: plain(p.about),
    url: site.origin + p.url, image: (images.length ? images.slice(0, short ? 1 : 6) : [p.img]).map((u) => abs(site.origin, u)),
    brand: { '@type': 'Brand', name: 'JOIM' },
  };
  if (!short) {
    Object.assign(node, {
      sku: p.model, model: p.model, category: plain(p.catName),
      additionalProperty: (p.specList || []).map((s) => ({ '@type': 'PropertyValue', name: plain(s.name), value: plain(s.value) })),
    });
  }
  if (p.inStock && p.price) node.offers = short ? offer(site, p) : { ...offer(site, p), hasMerchantReturnPolicy: returnPolicy() };
  // Оценки и отзывы в разметке: только те, что оставлены на самом сайте (правило Google). Пока источник не подтвержден,
  // site.seo.reviewsInMarkup = false, и на странице отзывы видны, а в разметку не идут.
  if (site.seo?.reviewsInMarkup && p.hasRating) {
    node.aggregateRating = { '@type': 'AggregateRating', ratingValue: p.rating, bestRating: 5, reviewCount: p.reviews };
    if (!short && p.reviewItems?.length) {
      node.review = p.reviewItems.map((r) => ({
        '@type': 'Review', author: { '@type': 'Person', name: r.name }, datePublished: r.dateIso, reviewBody: r.text,
        ...(r.rating ? { reviewRating: { '@type': 'Rating', ratingValue: r.rating, bestRating: 5 } } : {}),
      }));
    }
  }
  return node;
}

// Вопросы берем из готовой страницы (аккордеон), поэтому разметка не может разойтись с видимым текстом.
export function faqFromHtml(html) {
  const out = [];
  const re = /class="accordion__btn"[^>]*>([\s\S]*?)<\/button>[\s\S]*?class="accordion__body"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/g;
  for (const m of html.matchAll(re)) {
    const q = plain(m[1]), a = plain(m[2]);
    if (q && a) out.push({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } });
  }
  return out;
}

/** Разметка страницы. crumbs: [{ name, path }], content: готовый HTML внутри <main>, image: адрес обложки. */
export function jsonLd({ site, meta, content, image, crumbs, products = [] }) {
  const { origin } = site;
  const url = origin + meta.path;
  const graph = [];
  if (meta.path === '/' || meta.path === '/contacts/') graph.push(orgFull(site));
  if (meta.path === '/') {
    graph.push({ '@type': 'WebSite', '@id': `${origin}/#site`, url: `${origin}/`, name: 'JOIM', alternateName: 'Магазин JOIM', inLanguage: 'ru-RU', publisher: orgRef(site) });
  }
  if (crumbs?.length > 1) {
    graph.push({ '@type': 'BreadcrumbList', itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: plain(c.name), item: origin + c.path })) });
  }
  if (meta._product) graph.push(productLd(site, meta._product));
  const list = meta._category?.items || (meta.path === '/' ? products.filter((p) => p.inStock) : null);
  if (list?.length) {
    graph.push({
      '@type': 'ItemList', name: plain(meta._category ? meta.h1 : 'Товары JOIM в продаже'), numberOfItems: list.length,
      itemListElement: list.map((p, i) => ({ '@type': 'ListItem', position: i + 1, item: productLd(site, p, true) })),
    });
  }
  if (meta.ogType === 'article') {
    const published = meta.published || meta.updated;
    // инструкция к модели: TechArticle со ссылкой на товар, даты у нее нет
    graph.push({
      '@type': meta._manual ? 'TechArticle' : 'BlogPosting', '@id': `${url}#article`, headline: plain(meta.h1), description: meta.description, url, mainEntityOfPage: url,
      image: [image], inLanguage: 'ru-RU',
      ...(published ? { datePublished: published } : {}), ...(meta.updated ? { dateModified: meta.updated } : {}),
      author: { '@type': 'Organization', name: 'JOIM', url: `${origin}/about/` }, publisher: orgShort(site),
      ...(meta._manual ? { about: { '@id': `${origin}${meta._manual}#product` } } : {}),
    });
  }
  const faq = /"@type"\s*:\s*"FAQPage"/.test(content) ? [] : faqFromHtml(content);
  if (faq.length > 1) graph.push({ '@type': 'FAQPage', '@id': `${url}#faq`, mainEntity: faq });
  return graph.length ? ld({ '@context': 'https://schema.org', '@graph': graph }) : '';
}

/** Готовая страница, в которой панель поправила видимый текст: подтягивает к нему разметку (вопросы, заголовок и описание статьи). */
export function syncJsonLd(html) {
  return html.replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g, (all, raw) => {
    let data; try { data = JSON.parse(raw); } catch { return all; }
    if (!Array.isArray(data['@graph'])) return all;
    const body = html.replace(/<!--[\s\S]*?-->/g, '');
    const faq = faqFromHtml(body);
    data['@graph'] = data['@graph'].filter((n) => n['@type'] !== 'FAQPage' || faq.length > 1);
    for (const n of data['@graph']) {
      if (n['@type'] === 'FAQPage') n.mainEntity = faq;
      if (['BlogPosting', 'TechArticle'].includes(n['@type'])) {
        n.headline = plain(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(body)?.[1]) || n.headline;
        n.description = plain(/<meta name="description" content="([^"]*)"/.exec(html)?.[1]) || n.description;
      }
    }
    return ld(data);
  });
}

/* ---------- файлы для роботов ---------- */

/** entries: [{ path, updated }]. lastmod ставим только по известной дате смысловой правки, дату сборки не пишем. */
export function sitemapXml(origin, entries) {
  const seen = new Map();
  for (const e of entries) seen.set(e.path, e);
  const urls = [...seen.values()].sort((a, b) => (a.path < b.path ? -1 : 1))
    .map((e) => `  <url><loc>${xml(origin + e.path)}</loc>${e.updated ? `<lastmod>${e.updated}</lastmod>` : ''}</url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

/** Карта по готовой папке HTML: для панели, которая меняет noindex и даты поверх собранных страниц. */
export async function sitemapFromDir(dir, origin) {
  const entries = [];
  for (const f of (await readdir(dir, { recursive: true })).filter((x) => x.endsWith('.html'))) {
    const head = (await readFile(path.join(dir, f), 'utf8')).split('</head>')[0];
    const robots = /<meta name="robots" content="([^"]*)"/.exec(head)?.[1];
    const canonical = /<link rel="canonical" href="([^"]*)"/.exec(head)?.[1];
    const p = '/' + f.split(path.sep).join('/').replace(/index\.html$/, '');
    if (isNoindex(robots) || canonical !== origin + p) continue;
    entries.push({ path: p, updated: /article:modified_time" content="([^"]*)"/.exec(head)?.[1] });
  }
  return sitemapXml(origin, entries);
}

// Стенд с noindex обход не запрещает: иначе робот не увидит сам запрет индексации.
// Clean-param (понимает Яндекс) склеивает адреса с рекламными метками.
export function robotsTxt(origin, { noindex = false } = {}) {
  if (noindex) return 'User-agent: *\nAllow: /\n';
  return `User-agent: *
Allow: /

User-agent: Yandex
Allow: /
Clean-param: utm_source&utm_medium&utm_campaign&utm_content&utm_term&yclid&ysclid&gclid&gbraid&wbraid&_openstat&etext&from

Sitemap: ${origin}/sitemap.xml
`;
}

/** Товарный фид (YML) для «Поиска по товарам» Яндекса. В него идут только товары в продаже с ценой. Требования:
    https://yandex.ru/support/merchants/ru/offers.md. Каталог должен быть не старше 10 дней: дату обновляет сборка. */
export function feedYml({ site, products, categories, date, moscow }) {
  const { origin } = site;
  const items = products.filter((p) => p.inStock && p.price);
  const cats = categories.filter((c) => !c.isAll && items.some((p) => p.cats[0] === c.id));
  const catId = new Map(categories.map((c, i) => [c.id, i + 1]));
  const offers = items.map((p) => {
    const pics = photos(p).slice(0, 10);
    const params = (p.specList || []).map((s) => `        <param name="${xml(plain(s.name))}">${xml(plain(s.value))}</param>`).join('\n');
    return `      <offer id="${xml(p.id)}" available="true">
        <name>${xml(plain(p.h1))}</name>
        <vendor>JOIM</vendor>
        <vendorCode>${xml(p.model)}</vendorCode>
        <url>${xml(origin + p.url)}</url>
        <price>${p.price}</price>
        <currencyId>RUR</currencyId>
        <categoryId>${catId.get(p.cats[0])}</categoryId>
${(pics.length ? pics : [p.img]).map((u) => `        <picture>${xml(abs(origin, u))}</picture>`).join('\n')}
        <description>${xml(plain(p.about))}</description>
        <delivery>true</delivery>
${params}
      </offer>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<yml_catalog date="${date}">
  <shop>
    <name>JOIM</name>
    <company>${xml(site.seller?.short || 'JOIM')}</company>
    <url>${xml(origin)}/</url>
    <currencies>
      <currency id="RUR" rate="1"/>
    </currencies>
    <categories>
${cats.map((c) => `      <category id="${catId.get(c.id)}">${xml(plain(c.name))}</category>`).join('\n')}
    </categories>
${moscow ? `    <delivery-options>
      <option cost="${moscow.cost}" days="${moscow.days}" order-before="${moscow.before}"/>
    </delivery-options>
` : ''}    <offers>
${offers}
    </offers>
  </shop>
</yml_catalog>
`;
}

/** Дата фида: оставляем прежнюю, пока каталог не изменился и ей меньше суток. Повторная сборка ничего не переписывает. */
export function feedDate(prevXml, now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const msk = new Date(now.getTime() + 3 * 3600e3);
  const fresh = `${msk.getUTCFullYear()}-${p(msk.getUTCMonth() + 1)}-${p(msk.getUTCDate())}T${p(msk.getUTCHours())}:${p(msk.getUTCMinutes())}+03:00`;
  const prev = /yml_catalog date="([^"]+)"/.exec(prevXml || '')?.[1];
  return { fresh, prev, keep: !!prev && now - new Date(prev) < 24 * 3600e3 };
}
