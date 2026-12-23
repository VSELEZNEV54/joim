// Черновики и опубликованные версии правок. Запись - страница (page:/адрес/), статья (article:slug) или товар (product:id).
// Черновик виден только в панели, на сайт он попадает по кнопке «Опубликовать».
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.mjs";
import { db, json, now } from "./db.mjs";
import { HttpError } from "./http.mjs";
import { emptyPage, pageInfo, sanitizeInline } from "./overrides.mjs";

export function getRow(scope) {
  return db.prepare("SELECT * FROM content WHERE scope = ?").get(scope) || null;
}
export const draftOf = scope => json(getRow(scope)?.draft, null);
export const publishedOf = scope => json(getRow(scope)?.published, null);

export function saveDraft(scope, value, user) {
  db.prepare(`INSERT INTO content (scope, draft, updated_at, updated_by) VALUES (?, ?, ?, ?)
    ON CONFLICT(scope) DO UPDATE SET draft = excluded.draft, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
    .run(scope, JSON.stringify(value), now(), user?.login || "");
}

export function discardDraft(scope) {
  const row = getRow(scope);
  if (!row) return;
  if (row.published === null) db.prepare("DELETE FROM content WHERE scope = ?").run(scope);
  else db.prepare("UPDATE content SET draft = published, updated_at = ? WHERE scope = ?").run(now(), scope);
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const isEmptyPage = page => !page || same({ ...emptyPage(), ...page, order: null }, emptyPage()) && !page.order?.length;

export function pendingChanges() {
  return db.prepare("SELECT scope, draft, published, updated_at, updated_by FROM content").all()
    .filter(row => row.draft !== row.published && !(row.scope.startsWith("page:") && isEmptyPage(json(row.draft, null)) && isEmptyPage(json(row.published, null))))
    .map(row => ({ scope: row.scope, updated_at: row.updated_at, updated_by: row.updated_by }));
}

// Снимок для сборки: опубликованные правки, а при публикации - черновики.
export function snapshot(useDrafts) {
  const pages = {}, articles = {};
  for (const row of db.prepare("SELECT scope, draft, published FROM content").all()) {
    const value = json(useDrafts ? row.draft : row.published, null);
    if (!value) continue;
    if (row.scope.startsWith("page:")) pages[row.scope.slice(5)] = value;
    else if (row.scope.startsWith("article:")) articles[row.scope.slice(8)] = value;
  }
  return { pages, articles };
}

export function promoteDrafts() {
  db.prepare("UPDATE content SET published = draft, published_at = ? WHERE draft IS NOT published").run(now());
}

/* ---------- Страницы ---------- */

export function basePath(route) {
  if (!/^\/([a-z0-9-]+\/)*$/.test(route)) throw new HttpError(400, "Некорректный адрес страницы");
  return path.join(config.paths.base, route.slice(1), "index.html");
}

export function readBase(route) {
  const file = basePath(route);
  if (!fs.existsSync(file)) throw new HttpError(404, "Страницы нет в последней сборке. Нажмите «Опубликовать», чтобы собрать сайт.");
  return fs.readFileSync(file, "utf8");
}

export const pageDraft = route => ({ ...emptyPage(), ...(draftOf(`page:${route}`) || {}) });

const GROUPS = [
  [/^\/$/, "Главная"],
  [/^\/catalog\//, "Каталог"], [/^\/product\//, "Товары"],
  [/^\/(collections|podbor)\//, "Подборки"], [/^\/gifts\//, "Подарки"], [/^\/compare\//, "Сравнения"],
  [/^\/blog\/$/, "Блог"], [/^\/blog\//, "Блог: статьи"],
  [/^\/(delivery|warranty|oplata-chastyami|faq|instructions|contacts|about|reviews|corporate)\//, "Информация"],
  [/^\/(cart|favorites)\//, "Служебные"],
  [/^\/(privacy|personal-data|personal-data-consent|marketing-consent|cookies|offer)\//, "Документы"]
];
const groupOf = route => GROUPS.find(([re]) => re.test(route))?.[1] || "Другие страницы";

let pagesCache = { stamp: "", list: [] };

// Список страниц - по последней сборке: каждая страница сайта, кроме технических переадресаций.
export function listPages() {
  const stamp = fs.existsSync(path.join(config.paths.base, ".stamp")) ? fs.readFileSync(path.join(config.paths.base, ".stamp"), "utf8") : "";
  if (!stamp) return { built: false, pages: [] };
  if (pagesCache.stamp !== stamp) {
    const list = [];
    const walk = dir => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) { if (entry.name !== "assets") walk(full); continue; }
        if (entry.name !== "index.html") continue;
        const html = fs.readFileSync(full, "utf8");
        if (/<meta[^>]+http-equiv="refresh"/i.test(html)) continue;
        const rel = path.relative(config.paths.base, path.dirname(full)).split(path.sep).join("/");
        const route = rel ? `/${rel}/` : "/";
        list.push({ route, group: groupOf(route), ...pageInfo(html) });
      }
    };
    walk(config.paths.base);
    const order = GROUPS.map(([, name]) => name);
    list.sort((a, b) => (order.indexOf(a.group) + 1 || 99) - (order.indexOf(b.group) + 1 || 99) || a.route.localeCompare(b.route));
    pagesCache = { stamp, list };
  }
  const pending = new Set(pendingChanges().map(change => change.scope));
  return {
    built: true, builtAt: stamp,
    // Без адреса сайта генератор собирает стенд, где закрыты все страницы: бейдж тогда только для страниц, скрытых в панели.
    stand: !config.siteUrl,
    pages: pagesCache.list.map(page => {
      const draft = pageDraft(page.route);
      return {
        ...page, blocks: undefined, blockCount: page.blocks.length,
        title: draft.seo.title || page.title, description: draft.seo.description || page.description,
        image: draft.seo.image || page.image, noindex: Boolean(draft.seo.noindex) || (Boolean(config.siteUrl) && /noindex/.test(page.robots)),
        hiddenBlocks: draft.hidden.length + draft.deleted.length, pending: pending.has(`page:${page.route}`)
      };
    })
  };
}

export function pageDetails(route) {
  const html = readBase(route);
  const info = pageInfo(html);
  const draft = pageDraft(route);
  const published = { ...emptyPage(), ...(publishedOf(`page:${route}`) || {}) };
  return { route, base: info, draft, pending: !same(draft, published) && !(isEmptyPage(draft) && isEmptyPage(published)) };
}

// Заголовки и описания не должны повторяться: Яндекс склеивает такие страницы.
export function checkSeoUnique(route, seo) {
  const { pages } = listPages();
  for (const page of pages) {
    if (page.route === route) continue;
    if (seo.title && page.title === seo.title) throw new HttpError(409, `Такой же title уже у страницы ${page.route}`);
    if (seo.description && page.description === seo.description) throw new HttpError(409, `Такое же description уже у страницы ${page.route}`);
  }
}

/* ---------- Статьи блога ---------- */

// Статьи из блоков. Основа - src/data/articles.json, правки из панели заменяют статью целиком, новые добавляются.
// Статьи, сверстанные вручную (src/pages/blog-*.html), открываются визуальным редактором, как обычные страницы.
function repoArticles() {
  try {
    return JSON.parse(fs.readFileSync(config.articlesFile, "utf8"));
  } catch {
    return [];
  }
}

export function articles(useDrafts = true) {
  const repo = repoArticles();
  const own = new Map(db.prepare("SELECT scope, draft, published FROM content WHERE scope LIKE 'article:%'").all()
    .map(row => [row.scope.slice(8), json(useDrafts ? row.draft : row.published, null)]));
  const list = [];
  for (const [id, value] of own) if (value && !repo.some(a => a.id === id)) list.push({ ...value, origin: "panel" });
  for (const article of repo) list.push(own.get(article.id) ? { ...own.get(article.id), origin: "repo" } : { ...article, status: "published", origin: "repo" });
  return list.sort((a, b) => String(b.published).localeCompare(String(a.published)));
}

export function articleList() {
  const pending = new Set(pendingChanges().map(change => change.scope));
  const own = articles(true);
  const items = own.filter(a => !a.deleted).map(a => ({
    kind: "blocks", id: a.id, route: `/blog/${a.id}/`, title: a.title, card_title: a.card_title, topic: a.topic, cover: a.cover?.src,
    published: a.published, updated: a.updated, status: a.status || "published",
    pending: pending.has(`article:${a.id}`), isNew: a.origin === "panel" && !publishedOf(`article:${a.id}`)
  }));
  const taken = new Set(own.map(a => `/blog/${a.id}/`));
  const { pages } = listPages();
  for (const page of pages) {
    if (page.group !== "Блог: статьи" || taken.has(page.route)) continue;
    items.push({ kind: "page", id: page.route.split("/")[2], route: page.route, title: page.h1 || page.title, topic: "", cover: page.image, status: page.noindex ? "noindex" : "published", pending: page.pending, isNew: false });
  }
  return items;
}

export function getArticle(id) {
  const article = articles(true).find(a => a.id === id && !a.deleted);
  if (!article) throw new HttpError(404, "Статья не найдена");
  return article;
}

const TOPICS = ["zapusk", "uborka", "doroga"];
const plain = html => String(html || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ");
const str = (value, max) => String(value ?? "").trim().slice(0, max);
const imagePath = value => {
  const src = str(value, 300);
  if (!/^\/assets\/[\w./-]+\.(webp|jpe?g|png|avif)$/i.test(src) || src.includes("..")) throw new HttpError(400, src ? `Неверный путь к картинке: ${src}` : "В блоке «Фото» нет картинки: загрузите ее или удалите блок");
  return src;
};
const dim = value => Math.max(1, Math.min(10000, Math.round(Number(value) || 0)));
const isDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value || "") && !Number.isNaN(Date.parse(value));

export function slugify(text) {
  const map = { а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "c", ч: "ch", ш: "sh", щ: "shch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya" };
  return String(text).toLowerCase().split("").map(ch => map[ch] ?? ch).join("").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 70).replace(/-+$/, "");
}

function normalizeBlock(block, anchors) {
  switch (block?.type) {
    case "h2": case "h3": {
      const text = str(block.text, 200);
      let anchor = /^[a-z0-9-]{1,80}$/.test(block.id || "") ? block.id : slugify(text) || "razdel";
      if (/^(article|art)-/.test(anchor)) anchor = `t-${anchor}`; // такие id заняты секциями шаблона
      const base = anchor;
      for (let n = 2; anchors.has(anchor); n++) anchor = `${base}-${n}`;
      anchors.add(anchor);
      return text && { type: block.type, text, id: anchor };
    }
    case "p": case "quote": { const html = sanitizeInline(block.html); return html && { type: block.type, html }; }
    case "list": {
      const items = (Array.isArray(block.items) ? block.items : []).map(sanitizeInline).filter(Boolean).slice(0, 60);
      return items.length && { type: "list", style: ["ul", "ol", "check"].includes(block.style) ? block.style : "ul", items };
    }
    case "steps": {
      const items = (Array.isArray(block.items) ? block.items : []).map(item => ({ title: str(item?.title, 160), html: sanitizeInline(item?.html || "") })).filter(item => item.title).slice(0, 30);
      return items.length && { type: "steps", items };
    }
    case "note": { const html = sanitizeInline(block.html); return html && { type: "note", tone: ["tip", "warn", "plain"].includes(block.tone) ? block.tone : "tip", title: str(block.title, 100), html }; }
    case "table": {
      const rows = (Array.isArray(block.rows) ? block.rows : []).slice(0, 60).map(row => (Array.isArray(row) ? row : []).slice(0, 8).map(cell => str(cell, 600)));
      const width = rows[0]?.length || 0;
      if (rows.length < 2 || width < 2 || !rows.every(row => row.length === width)) throw new HttpError(400, "В таблице нужны шапка и хотя бы одна строка, минимум два столбца");
      return rows.some(row => row.some(Boolean)) && { type: "table", rows };
    }
    case "figure": return { type: "figure", src: imagePath(block.src), width: dim(block.width), height: dim(block.height), alt: str(block.alt, 200), caption: str(block.caption, 300) };
    case "product": return /^[\w-]{2,30}$/.test(block.id || "") && { type: "product", id: block.id, label: str(block.label, 100) };
    default: throw new HttpError(400, "Неизвестный блок статьи");
  }
}

// Приводим статью к формату src/data/articles.json (описание полей - в src/articles.mjs).
export function normalizeArticle(input, previousId) {
  const id = str(input.id, 80) || slugify(input.title);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id) || id.length < 3) throw new HttpError(400, "Адрес статьи: латиница, цифры и дефисы, от 3 символов", { field: "id" });
  if (id !== previousId && (articles(true).some(a => a.id === id && !a.deleted) || listPages().pages.some(page => page.route === `/blog/${id}/` && !articles(true).some(a => a.id === id)))) {
    throw new HttpError(409, "Статья с таким адресом уже есть", { field: "id" });
  }
  const title = str(input.title, 160);
  if (title.length < 10) throw new HttpError(400, "Заголовок статьи: от 10 символов", { field: "title" });
  const intro = str(input.intro, 300);
  if (intro.length < 50) throw new HttpError(400, "Описание для поиска: от 50 символов", { field: "intro" });
  const anchors = new Set();
  const blocks = (Array.isArray(input.blocks) ? input.blocks : []).slice(0, 200).map(block => normalizeBlock(block, anchors)).filter(Boolean);
  if (!blocks.some(block => block.type === "p")) throw new HttpError(400, "В статье нужен хотя бы один абзац текста");
  if (!input.cover?.src) throw new HttpError(400, "Загрузите обложку статьи", { field: "cover" });
  const published = isDate(input.published) ? input.published : new Date().toISOString().slice(0, 10);
  const updated = isDate(input.updated) && input.updated >= published ? input.updated : published;
  const lead = sanitizeInline(input.lead || "");
  const words = plain([lead, ...blocks.map(b => [b.title, b.text, b.html, ...(b.items || []).map(item => item.title ? `${item.title} ${item.html}` : item), ...(b.rows || []).flat()].filter(Boolean).join(" "))].join(" ")).split(/\s+/).filter(Boolean).length;
  return {
    id, title, seo_title: str(input.seo_title, 160), intro, lead,
    card_title: str(input.card_title, 120), card_text: str(input.card_text, 160), kicker: str(input.kicker, 30) || "Статья",
    topic: TOPICS.includes(input.topic) ? input.topic : "zapusk",
    cover: { src: imagePath(input.cover.src), width: dim(input.cover.width), height: dim(input.cover.height) }, cover_alt: str(input.cover_alt, 200) || title,
    blocks, faq: (Array.isArray(input.faq) ? input.faq : []).map(item => ({ q: str(item?.q, 300), a: sanitizeInline(item?.a || "") })).filter(item => item.q && item.a).slice(0, 20),
    aside: /^[\w-]{2,30}$/.test(input.aside || "") ? input.aside : "",
    related: (Array.isArray(input.related) ? input.related : []).filter(route => /^\/blog\/[a-z0-9-]+\/$/.test(route)).slice(0, 3),
    published, updated, minutes: Math.max(1, Math.round(words / 160)),
    status: input.status === "hidden" ? "hidden" : "published",
    keywords: (Array.isArray(input.keywords) ? input.keywords : []).map(k => str(k, 80)).filter(Boolean).slice(0, 15)
  };
}

export function saveArticle(previousId, input, user) {
  const article = normalizeArticle(input, previousId);
  if (previousId && previousId !== article.id) {
    // Смена адреса: старую запись помечаем удаленной, чтобы статья не задвоилась.
    const old = getArticle(previousId);
    if (publishedOf(`article:${previousId}`) || repoArticles().some(a => a.id === previousId)) saveDraft(`article:${previousId}`, { ...old, origin: undefined, deleted: true }, user);
    else db.prepare("DELETE FROM content WHERE scope = ?").run(`article:${previousId}`);
  }
  saveDraft(`article:${article.id}`, article, user);
  return article;
}

export function deleteArticle(id, user) {
  const article = getArticle(id);
  const wasPublished = publishedOf(`article:${id}`) || repoArticles().some(a => a.id === id);
  if (!wasPublished) db.prepare("DELETE FROM content WHERE scope = ?").run(`article:${id}`);
  else saveDraft(`article:${id}`, { ...article, origin: undefined, deleted: true }, user);
}

// Статьи для сборки: без снятых с публикации, удаленных и служебных полей панели.
export function exportArticles(useDrafts) {
  return articles(useDrafts).filter(a => !a.deleted && a.status !== "hidden").map(({ origin, status, deleted, keywords, ...article }) => article);
}

export function exportSeo(useDrafts) {
  const seo = {};
  for (const a of articles(useDrafts)) if (a.keywords?.length && !a.deleted) seo[`/blog/${a.id}/`] = { keywords: a.keywords };
  return seo;
}
