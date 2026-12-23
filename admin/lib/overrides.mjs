// Правки страниц поверх собранного HTML: SEO, порядок и видимость блоков, тексты и картинки.
// Блок - прямой потомок <main>, а если секции лежат в общей обертке <div>, то секции внутри нее. Правки не зависят от генератора: подходят и для build.mjs, и для Astro,
// если у секций <main> стабильные id, aria-labelledby или классы.
import { parseHTML } from "linkedom";

const SKIP = new Set(["SCRIPT", "STYLE", "SVG", "TEMPLATE", "NOSCRIPT", "SELECT", "OPTION", "TEXTAREA", "INPUT", "VIDEO", "AUDIO",
  "CANVAS", "IFRAME", "IMG", "PICTURE", "SOURCE", "USE", "CMS-T"]);
const INLINE = new Set(["B", "STRONG", "I", "EM", "SPAN", "SMALL", "BR", "A", "SUP", "SUB", "TIME", "ABBR", "MARK", "U", "S", "WBR"]);
const ALLOWED = new Set(["B", "STRONG", "I", "EM", "SPAN", "SMALL", "BR", "A", "SUP", "SUB"]);

export const emptyPage = () => ({ seo: {}, order: null, hidden: [], deleted: [], texts: {}, images: {} });

export function parse(html) {
  return parseHTML(html).document;
}

const tag = node => (node.tagName || "").toUpperCase();
const isElement = node => node.nodeType === 1;
const isText = node => node.nodeType === 3;

// Хлебные крошки строит сборка, их не правят и не двигают.
const isCrumbs = el => Boolean(el.querySelector(":scope > nav.crumbs"));

// Обертка без id, внутри которой несколько <section>, сама не блок: блоки это ее секции. Группа - номер обертки:
// переставлять секции можно только внутри своей группы. Окна <dialog> правятся в шаблоне сайта.
function blockElements(main) {
  const list = [];
  const usable = el => !SKIP.has(tag(el)) && tag(el) !== "DIALOG" && !isCrumbs(el);
  Array.from(main.children).filter(usable).forEach((el, i) => {
    const inner = tag(el) === "DIV" && !el.id ? Array.from(el.children).filter(usable) : [];
    if (inner.filter(child => tag(child) === "SECTION").length > 1) for (const child of inner) list.push({ el: child, group: i + 1 });
    else list.push({ el, group: 0 });
  });
  return list;
}

// Ключ блока: id секции, иначе id ее заголовка (aria-labelledby), иначе первый класс или тег с номером повтора.
export function blockList(document) {
  const main = document.querySelector("main");
  if (!main) return [];
  const seen = new Map();
  return blockElements(main).map(({ el, group }, index) => {
    const labelledby = (el.getAttribute("aria-labelledby") || "").trim().split(/\s+/)[0];
    let key = el.id ? `#${el.id}` : labelledby ? `@${labelledby}` : "";
    if (key && seen.has(key)) key = "";
    if (key) seen.set(key, 1);
    if (!key) {
      const cls = (el.getAttribute("class") || "").trim().split(/\s+/)[0];
      const base = cls ? `.${cls}` : `${el.tagName.toLowerCase()}`;
      const n = (seen.get(base) || 0) + 1;
      seen.set(base, n);
      key = n > 1 ? `${base}~${n}` : base;
    }
    return { key, el, index, group, label: blockLabel(el, key) };
  });
}

function clean(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

function blockLabel(el, key) {
  const heading = el.querySelector("h1, h2, h3");
  const text = clean(heading?.textContent) || clean(el.getAttribute("aria-label"));
  return text ? text.slice(0, 80) : key.replace(/^[#.@]/, "");
}

function inlineOnly(el) {
  for (const child of el.querySelectorAll("*")) if (!INLINE.has(tag(child))) return false;
  return true;
}

// Текстовые фрагменты блока по порядку документа. Элемент только со строчной разметкой правится целиком,
// в смешанном содержимом (иконки, кнопки) правятся отдельные текстовые узлы.
export function textUnits(block) {
  const units = [];
  const visit = el => {
    for (const child of Array.from(el.childNodes)) {
      if (isText(child)) {
        if (child.data.trim()) units.push({ kind: "text", node: child });
      } else if (isElement(child) && !SKIP.has(tag(child))) {
        if (clean(child.textContent) && inlineOnly(child)) units.push({ kind: "html", node: child });
        else visit(child);
      }
    }
  };
  if (clean(block.textContent) && inlineOnly(block)) units.push({ kind: "html", node: block });
  else visit(block);
  return units;
}

// Цены подставляет сборка из раздела «Товары»: правка текста затерла бы новую цену старой.
// Суммы, которые не относятся к товарам (доставка, порог бесплатной доставки), остаются обычным текстом.
let readPrices = () => [];
let cached = { at: 0, set: new Set() };
export const usePrices = provider => { readPrices = provider; cached.at = 0; };
function productPrices() {
  if (Date.now() - cached.at > 2000) {
    try { cached = { at: Date.now(), set: new Set(readPrices().filter(Boolean).map(Number)) }; } catch { cached.at = Date.now(); }
  }
  return cached.set;
}
const PRICE_BOX = '[class*="price"]:not(.cart-ways__price)';
export function isPriceUnit(unit) {
  const text = unit.kind === "html" ? unit.node.textContent : unit.node.data;
  for (const [, amount] of String(text).matchAll(/(\d[\d\s\u00a0]*)₽/g)) if (productPrices().has(Number(amount.replace(/\D/g, "")))) return true;
  return Boolean((unit.kind === "html" ? unit.node : unit.node.parentElement)?.closest?.(PRICE_BOX));
}

export const unitValue = unit => unit.kind === "html" ? unit.node.innerHTML : unit.node.data;

function setUnit(unit, value) {
  if (unit.kind === "html") unit.node.innerHTML = value;
  else unit.node.data = value;
}

export const imageList = block => Array.from(block.querySelectorAll("img"));
const srcKey = src => String(src || "").split("?")[0].replace(/^(\.\.\/)+|^\.\//, "").replace(/^\//, "");

const SAFE_HREF = /^(https?:|tel:|mailto:|\/|#|\.\.?\/|[a-z0-9-]+\/?)/i;

// Очистка правки текста: только строчная разметка, без атрибутов-обработчиков и скриптов.
export function sanitizeInline(html) {
  const document = parse(`<!doctype html><html><body><div id="x">${String(html).slice(0, 20000)}</div></body></html>`);
  const root = document.getElementById("x");
  const walk = el => {
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === 8) { child.remove(); continue; }
      if (!isElement(child)) continue;
      const name = tag(child);
      if (["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "TEMPLATE", "SVG", "MATH", "NOSCRIPT"].includes(name)) { child.remove(); continue; }
      walk(child);
      if (name === "DIV" || name === "P") {
        // Перенос строки в contenteditable иногда приходит блоком - превращаем в <br>.
        if (child.previousSibling) child.before(document.createElement("br"));
        child.replaceWith(...Array.from(child.childNodes));
        continue;
      }
      if (!ALLOWED.has(name)) { child.replaceWith(...Array.from(child.childNodes)); continue; }
      for (const attr of Array.from(child.attributes)) {
        const keep = (name === "A" && ["href", "target", "rel"].includes(attr.name)) || (name === "SPAN" && attr.name === "class" && /^[\w -]{1,60}$/.test(attr.value));
        if (!keep) child.removeAttribute(attr.name);
      }
      if (name === "A") {
        const href = child.getAttribute("href") || "";
        if (!SAFE_HREF.test(href) || /^\s*(javascript|data|vbscript):/i.test(href)) child.removeAttribute("href");
        if (child.getAttribute("target") === "_blank") child.setAttribute("rel", "noopener");
        else child.removeAttribute("target");
      }
      if (name === "SPAN" && !child.attributes.length) child.replaceWith(...Array.from(child.childNodes));
    }
  };
  walk(root);
  return root.innerHTML.replace(/(<br>)+$/, "").trim();
}

export function sanitizeText(text) {
  return String(text ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").slice(0, 5000);
}

const norm = value => clean(String(value).replace(/&#160;|&nbsp;/g, " "));

// Находим фрагмент правки: сначала по номеру, затем по исходному тексту (если шаблон блока поменялся).
function findUnit(units, index, edit) {
  const at = units[index];
  if (at && at.kind === edit.kind && norm(unitValue(at)) === norm(edit.from)) return at;
  return units.find(unit => unit.kind === edit.kind && norm(unitValue(unit)) === norm(edit.from)) || null;
}

export function effectiveOrder(keys, page) {
  const order = Array.isArray(page.order) ? page.order.filter(key => keys.includes(key)) : [];
  const result = [...order];
  keys.forEach((key, i) => {
    if (result.includes(key)) return;
    // Новый блок шаблона ставим после своего соседа по исходному порядку.
    const prev = keys.slice(0, i).reverse().find(k => result.includes(k));
    result.splice(prev ? result.indexOf(prev) + 1 : 0, 0, key);
  });
  return result;
}

const setMeta = (document, attr, name, content) => {
  let meta = document.querySelector(`meta[${attr}="${name}"]`);
  if (content === null) { meta?.remove(); return; }
  if (!meta) {
    meta = document.createElement("meta");
    meta.setAttribute(attr, name);
    const anchor = document.querySelector('meta[name="description"]') || document.querySelector("title");
    anchor ? anchor.after(meta) : document.head.append(meta);
  }
  meta.setAttribute("content", content);
};

function applySeo(document, seo, siteOrigin) {
  if (!seo) return;
  if (seo.title) {
    let title = document.querySelector("title");
    if (!title) { title = document.createElement("title"); document.head.append(title); }
    title.textContent = seo.title;
    setMeta(document, "property", "og:title", seo.title);
  }
  if (seo.description) {
    setMeta(document, "name", "description", seo.description);
    setMeta(document, "property", "og:description", seo.description);
  }
  if (Array.isArray(seo.keywords)) setMeta(document, "name", "keywords", seo.keywords.length ? seo.keywords.join(", ") : null);
  if (seo.image) {
    const canonical = document.querySelector('link[rel="canonical"]')?.getAttribute("href");
    let origin = siteOrigin;
    try { origin = origin || new URL(canonical).origin; } catch {}
    setMeta(document, "property", "og:image", origin ? new URL(seo.image, origin).href : seo.image);
    for (const name of ["og:image:width", "og:image:height", "og:image:type"]) setMeta(document, "property", name, null);
    if (seo.imageWidth && seo.imageHeight) {
      setMeta(document, "property", "og:image:width", String(seo.imageWidth));
      setMeta(document, "property", "og:image:height", String(seo.imageHeight));
    }
  }
  if (seo.noindex) setMeta(document, "name", "robots", "noindex, follow");
}

// mode: publish - итоговая страница; preview - то же для просмотра в панели; edit - разметка для визуального редактора.
export function applyPage(html, page, { mode = "publish", route = "/", assets = "", siteOrigin = "" } = {}) {
  page = { ...emptyPage(), ...(page || {}) };
  const document = parse(html);
  const blocks = blockList(document);
  const stale = [];

  for (const block of blocks) {
    const units = textUnits(block.el);
    const images = imageList(block.el);
    if (mode === "edit") {
      units.forEach((unit, i) => {
        if (isPriceUnit(unit)) {
          const box = unit.kind === "html" ? unit.node : unit.node.parentElement;
          box?.setAttribute("data-cms-locked", "price");
          return;
        }
        if (unit.kind === "html") unit.node.setAttribute("data-cms-t", String(i));
        else {
          const wrap = document.createElement("cms-t");
          wrap.setAttribute("data-cms-t", String(i));
          unit.node.before(wrap);
          wrap.append(unit.node);
        }
      });
      images.forEach((img, i) => img.setAttribute("data-cms-img", String(i)));
    }
    for (const [index, edit] of Object.entries(page.texts?.[block.key] || {})) {
      const unit = findUnit(units, Number(index), edit);
      if (unit) setUnit(unit, edit.kind === "html" ? sanitizeInline(edit.to) : sanitizeText(edit.to));
      else stale.push({ block: block.key, index, from: edit.from });
    }
    for (const [index, edit] of Object.entries(page.images?.[block.key] || {})) {
      const img = images[Number(index)] && srcKey(images[Number(index)].getAttribute("src")) === srcKey(edit.from)
        ? images[Number(index)] : images.find(item => srcKey(item.getAttribute("src")) === srcKey(edit.from));
      if (!img) { stale.push({ block: block.key, image: index }); continue; }
      img.setAttribute("src", edit.to);
      img.removeAttribute("srcset");
      img.removeAttribute("sizes");
      if (edit.width && edit.height) { img.setAttribute("width", String(edit.width)); img.setAttribute("height", String(edit.height)); }
      if (typeof edit.alt === "string") img.setAttribute("alt", edit.alt);
      if (tag(img.parentElement) === "PICTURE") img.parentElement.querySelectorAll("source").forEach(source => source.remove());
    }
  }

  // Порядок и видимость.
  const main = document.querySelector("main");
  if (main && blocks.length) {
    const byKey = new Map(blocks.map(block => [block.key, block]));
    const order = effectiveOrder(blocks.map(block => block.key), page);
    for (const group of new Set(blocks.map(block => block.group))) {
      // На место каждого блока ставим метку, потом раскладываем блоки по меткам в новом порядке:
      // крошки, окна и обертки между блоками остаются на своих местах.
      const own = blocks.filter(block => block.group === group);
      const sorted = order.map(key => byKey.get(key)).filter(block => block.group === group);
      if (sorted.every((block, i) => block === own[i])) continue;
      const slots = own.map(block => { const slot = document.createComment("cms"); block.el.replaceWith(slot); return slot; });
      slots.forEach((slot, i) => slot.replaceWith(sorted[i].el));
    }
    for (const block of blocks) {
      const deleted = page.deleted.includes(block.key);
      const hidden = page.hidden.includes(block.key);
      if (deleted || (hidden && mode !== "edit")) { block.el.remove(); continue; }
      if (mode === "edit") {
        block.el.setAttribute("data-cms-block", block.key);
        block.el.setAttribute("data-cms-label", block.label);
        if (hidden) block.el.setAttribute("data-cms-hidden", "");
      }
    }
  }

  applySeo(document, page.seo, siteOrigin);

  if (mode !== "publish") prepareForPanel(document, { mode, route, assets });
  return { html: "<!doctype html>\n" + document.documentElement.outerHTML, stale };
}

// Страница внутри панели: без экрана загрузки, закрыта от индексации, ссылки считаются от адреса страницы.
function prepareForPanel(document, { mode, route, assets }) {
  const head = document.head;
  const base = document.createElement("base");
  base.setAttribute("href", route);
  head.prepend(base);
  setMeta(document, "name", "robots", "noindex, nofollow");
  if (mode === "edit") {
    // В редакторе скрипты сайта не запускаем: они открывают окна, крутят ленты и перехватывают клики.
    // Без класса js страница показывает все блоки и ответы сразу, как ее видят поисковые роботы.
    for (const script of Array.from(document.querySelectorAll("script"))) if (script.getAttribute("type") !== "application/ld+json") script.remove();
    document.documentElement.setAttribute("data-cms-edit", "");
    const css = document.createElement("link");
    css.setAttribute("rel", "stylesheet");
    css.setAttribute("href", `${assets}editor-frame.css`);
    head.append(css);
    const js = document.createElement("script");
    js.setAttribute("src", `${assets}editor-frame.js`);
    js.setAttribute("defer", "");
    head.append(js);
  }
}

// Сведения о странице для списка в панели.
export function pageInfo(html) {
  const document = parse(html);
  const meta = (attr, name) => document.querySelector(`meta[${attr}="${name}"]`)?.getAttribute("content") || "";
  return {
    title: clean(document.querySelector("title")?.textContent),
    description: meta("name", "description"),
    keywords: meta("name", "keywords").split(",").map(s => s.trim()).filter(Boolean),
    robots: meta("name", "robots"),
    image: meta("property", "og:image"),
    canonical: document.querySelector('link[rel="canonical"]')?.getAttribute("href") || "",
    h1: clean(document.querySelector("h1")?.textContent),
    blocks: blockList(document).map(({ key, label, group }) => ({ key, label, group }))
  };
}

// Исходный фрагмент для правки: сервер сам берет его из исходной страницы, редактор присылает только новое значение.
export function baseUnit(html, blockKey, index) {
  const block = blockList(parse(html)).find(item => item.key === blockKey);
  if (!block) return null;
  const unit = textUnits(block.el)[Number(index)];
  return unit ? { kind: unit.kind, from: unitValue(unit), price: isPriceUnit(unit) } : null;
}

export function baseImage(html, blockKey, index) {
  const block = blockList(parse(html)).find(item => item.key === blockKey);
  const img = block && imageList(block.el)[Number(index)];
  return img ? { from: img.getAttribute("src"), alt: img.getAttribute("alt") || "" } : null;
}
