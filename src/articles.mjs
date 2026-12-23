// Статьи «Решений и советов», написанные блоками: из панели (admin/, раздел «Блог») или из src/data/articles.json.
// Сборка (build.mjs) вызывает prepareArticles и подставляет результат в src/templates/article.html и src/partials/article-card.html.
// Статьи, сверстанные вручную, лежат отдельно: src/pages/blog-*.html.
//
// Статья: { id, title, seo_title, intro, card_title, card_text, kicker, topic, lead, cover: { src, width, height }, cover_alt,
//   blocks: [...], faq: [{ q, a }], aside: "es19", related: ["/blog/vybor/"], published, updated (ГГГГ-ММ-ДД), minutes }
// Блоки: h2 и h3 { text, id } · p { html } · list { style: "ul" | "ol" | "check", items } · steps { items: [{ title, html }] }
//   note { tone: "tip" | "warn" | "plain", title, html } · figure { src, width, height, alt, caption } · product { id, label }
//   quote { html } · table { rows: [[…]] }, первая строка это шапка
// В любом тексте можно написать {{price es19}}: цена подставится из справочника товаров.

// Темы раздела /blog/: строка здесь и секция с тем же id в src/pages/blog.html. Третья тема запасная: в нее попадает статья без темы.
export const TOPICS = [
  { id: 'zapusk', name: 'Запуск и аккумулятор' },
  { id: 'uborka', name: 'Уборка салона' },
  { id: 'doroga', name: 'Перед поездкой и отдыхом' },
  { id: 'zima', name: 'Машина зимой' },
  { id: 'leto', name: 'Летом и в дождь' },
  { id: 'servis', name: 'Обслуживание автомобиля' },
];

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const plural = (n, [one, few, many]) => {
  const a = n % 100, b = n % 10;
  return a > 10 && a < 20 ? many : b === 1 ? one : b > 1 && b < 5 ? few : many;
};

export function prepareArticles(list, { typo, products, formatDate }) {
  const prices = (s) => String(s ?? '').replace(/\{\{\s*price\s+([\w-]+)\s*\}\}/g, (m, id) => products[id]?.priceHtml ?? m);
  const text = (s) => typo(prices(esc(s)));   // обычный текст
  const rich = (s) => typo(prices(s));        // текст с <b>, <a> и <br>: панель уже очистила его от лишней разметки

  const blockHtml = (b) => {
    switch (b.type) {
      case 'h2': case 'h3': return `<${b.type} id="${esc(b.id)}">${text(b.text)}</${b.type}>`;
      case 'p': return `<p>${rich(b.html)}</p>`;
      case 'quote': return `<blockquote class="c-note"><p>${rich(b.html)}</p></blockquote>`;
      case 'list': {
        const tag = b.style === 'ol' ? 'ol' : 'ul';
        return `<${tag}${b.style === 'check' ? ' class="c-check"' : ''}>${b.items.map((x) => `<li>${rich(x)}</li>`).join('')}</${tag}>`;
      }
      case 'steps': return `<ol class="c-steps">${b.items.map((x) => `<li><b>${text(x.title)}</b>${x.html ? `<p>${rich(x.html)}</p>` : ''}</li>`).join('')}</ol>`;
      case 'note': return `<div class="c-note${b.tone === 'warn' ? ' c-note--warn' : b.tone === 'tip' ? ' c-note--tip' : ''}">${b.title ? `<b>${text(b.title)}</b>` : ''}<p>${rich(b.html)}</p></div>`;
      case 'figure': return `<figure><img src="${esc(b.src)}" alt="${esc(b.alt)}" width="${b.width}" height="${b.height}" loading="lazy" decoding="async">${b.caption ? `<figcaption>${text(b.caption)}</figcaption>` : ''}</figure>`;
      case 'table': {
        const [head, ...rows] = b.rows;
        const row = (cells, tag) => `<tr>${cells.map((c) => `<${tag}>${text(c)}</${tag}>`).join('')}</tr>`;
        return `<div class="c-table-wrap"><table><thead>${row(head, 'th')}</thead><tbody>${rows.map((r) => row(r, 'td')).join('')}</tbody></table></div>`;
      }
      default: throw new Error(`неизвестный блок «${b.type}»`);
    }
  };

  return list.map((a) => {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(a.id || '')) throw new Error(`статья «${a.title}»: адрес из латиницы, цифр и дефисов`);
    const topic = TOPICS.find((t) => t.id === a.topic) || TOPICS[2];
    const minutes = Math.max(1, Number(a.minutes) || 1);
    const updated = a.updated && a.updated > a.published ? a.updated : a.published;
    const toc = a.blocks.filter((b) => b.type === 'h2').map((b) => ({ id: b.id, html: text(b.text) }));
    const aside = products[a.aside] ? a.aside : '';
    return {
      ...a,
      url: `/blog/${a.id}/`,
      topic: topic.id,
      topicHtml: text(topic.name),
      kicker: a.kicker || 'Статья',
      titleHtml: text(a.title),
      leadHtml: rich(a.lead || esc(a.intro)),
      cardTitleHtml: text(a.card_title || a.title),
      cardTextHtml: text(a.card_text || ''),
      minutesHtml: `${minutes}&nbsp;${plural(minutes, ['минута', 'минуты', 'минут'])}`,
      updated,
      publishedHtml: formatDate(a.published),
      updatedHtml: updated > a.published ? formatDate(updated) : '',
      asideKind: { uborka: 'clean', zapusk: 'start', zima: 'start', servis: 'start' }[topic.id] || 'road',
      toc: toc.length > 1 ? toc : [],
      asideId: aside,
      layoutMod: toc.length > 1 ? '' : ' a-layout--notoc',
      body: a.blocks.map((b) => (b.type === 'product'
        ? { pickId: products[b.id] ? b.id : '', labelHtml: text(b.label || 'Подойдет для этой задачи'), html: '' }
        : { pickId: '', labelHtml: '', html: blockHtml(b) })),
      faq: (a.faq || []).map((f, i) => ({ qHtml: text(f.q), aHtml: rich(f.a), open: i === 0 })),
    };
  });
}

// «Еще по теме»: выбранные в статье адреса, дальше другие статьи той же темы. pages: Map(адрес → мета страницы из src/pages),
// hub: разметка раздела /blog/, из нее берется, какие сверстанные статьи относятся к теме.
export function relatedCards(article, articles, pages, hub, escapeHtml) {
  const cards = new Map(articles.map((a) => [a.url, a]));
  const section = hub.split(`id="${article.topic}"`)[1]?.split('</section>')[0] || '';
  const byTopic = [...section.matchAll(/href="(\/blog\/[\w-]+\/)"/g)].map((m) => m[1]);
  const order = [...(article.related || []), ...articles.filter((a) => a.topic === article.topic).map((a) => a.url), ...byTopic];
  return [...new Set(order)].filter((url) => url !== article.url).map((url) => {
    if (cards.has(url)) return { ...cards.get(url), cardTextHtml: '' };
    const meta = pages.get(url);
    return meta && { url, topic: article.topic, kicker: 'Статья', cardTitleHtml: escapeHtml(meta.h1), cardTextHtml: '', minutesHtml: 'Читать', cover: { src: `/assets/img/blog/${url.split('/')[2]}-s.jpg`, width: 800, height: 450 } };
  }).filter(Boolean).slice(0, 3);
}
