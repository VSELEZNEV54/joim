// Раздел «Товары»: цена, наличие и метка на карточке. Основа это src/data/products.json, панель хранит только отличия.
// Черновик и публикация как у страниц: на сайт и в расчет заказа изменения попадают после кнопки «Опубликовать».
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.mjs";
import { discardDraft, draftOf, pendingChanges, publishedOf, saveDraft } from "./content.mjs";
import { HttpError } from "./http.mjs";
import { usePrices } from "./overrides.mjs";

const FIELDS = ["price", "status", "badge"];
export const PRODUCT_STATUSES = { in_stock: "В продаже", soon: "Скоро в продаже" };

const source = () => JSON.parse(fs.readFileSync(config.productsFile, "utf8")).products;
const scope = id => `product:${id}`;
const pick = product => ({ price: product.price ?? null, status: product.status, badge: product.badge || "" });
const plain = html => String(html || "").replace(/&nbsp;/g, " ").replace(/<[^>]+>/g, "");

// Редактор страниц узнает по этим суммам цены товаров и не дает править их как текст.
usePrices(() => source().flatMap(product => [product.price, publishedOf(scope(product.id))?.price]));

function shape(product, pending) {
  const base = pick(product);
  return {
    id: product.id, name: product.name, short: plain(product.short), model: product.model, url: product.url, img: product.img,
    base, ...base, ...(draftOf(scope(product.id)) || {}), published: { ...base, ...(publishedOf(scope(product.id)) || {}) },
    pending: pending.has(scope(product.id))
  };
}

export function listProducts() {
  const pending = new Set(pendingChanges().map(change => change.scope));
  return { items: source().map(product => shape(product, pending)), statuses: PRODUCT_STATUSES };
}

export function saveProduct(id, input, user) {
  const product = source().find(item => item.id === id);
  if (!product) throw new HttpError(404, "Товар не найден");
  const status = String(input.status || "");
  if (!PRODUCT_STATUSES[status]) throw new HttpError(400, "Выберите наличие");
  const digits = String(input.price ?? "").replace(/[\s\u00a0₽]/g, "");
  if (digits && !/^\d{1,7}$/.test(digits)) throw new HttpError(400, "Цена пишется целым числом, например 5990", { field: "price" });
  const price = digits ? Number(digits) : null;
  if (status === "in_stock" && !price) throw new HttpError(400, "Укажите цену: без нее товар нельзя поставить в продажу", { field: "price" });
  const badge = String(input.badge ?? "").replace(/[<>]/g, "").trim().slice(0, 24);
  const next = { price: status === "soon" ? null : price, status, badge };
  const base = pick(product);
  const diff = Object.fromEntries(FIELDS.filter(key => next[key] !== base[key]).map(key => [key, next[key]]));
  if (!Object.keys(diff).length && !publishedOf(scope(id))) discardDraft(scope(id));
  else saveDraft(scope(id), diff, user);
  return listProducts().items.find(item => item.id === id);
}

// Для сборки: { "es19": { "price": 5990 } }
export function exportProducts(useDrafts) {
  const out = {};
  for (const { id } of source()) {
    const value = (useDrafts ? draftOf : publishedOf)(scope(id));
    if (value && Object.keys(value).length) out[id] = value;
  }
  return out;
}

// {{price es19}} в title и description, вписанных в панели: сумма или «скоро в продаже», как это делает сборка.
export function fillPrices(text, useDrafts) {
  const list = new Map(source().map(product => [product.id, { ...pick(product), ...((useDrafts ? draftOf : publishedOf)(scope(product.id)) || {}) }]));
  return String(text ?? "").replace(/(?:(купить за|за|от|цена)\s+)?\{\{\s*price\s+([\w-]+)\s*\}\}/gi, (match, lead, id) => {
    const product = list.get(id);
    if (!product) return "";
    if (product.status === "in_stock" && product.price != null) return `${lead ? `${lead} ` : ""}${String(product.price).replace(/\B(?=(\d{3})+(?!\d))/g, " ")} ₽`;
    return /^[А-Я]/.test(lead || "") ? "Скоро в продаже" : "скоро в продаже";
  }).replace(/ {2,}/g, " ").trim();
}

export const productOptions = () => source().map(({ id, name, short }) => ({ id, name: plain(short) || name }));

// Перенос цен и статусов в src/data/products.json (команда admin:export). Файл меняем точечно, чтобы не переписать чужое оформление.
export function writeProductsToSource() {
  const changes = exportProducts(false);
  let text = fs.readFileSync(config.productsFile, "utf8");
  const done = [];
  for (const [id, fields] of Object.entries(changes)) {
    const start = text.search(new RegExp(`"id":\\s*"${id}",`));
    if (start < 0) continue;
    const rest = text.slice(start + 5);
    const next = rest.search(/\n    \{\n\s+"id":/);
    const end = next < 0 ? text.length : start + 5 + next;
    let part = text.slice(start, end);
    for (const [key, value] of Object.entries(fields)) {
      const re = new RegExp(`(\\n\\s+"${key}":\\s*)("(?:[^"\\\\]|\\\\.)*"|null|\\d+(?:\\.\\d+)?)`);
      if (!re.test(part)) throw Error(`${path.basename(config.productsFile)}: у товара ${id} нет поля ${key}, впишите его вручную`);
      part = part.replace(re, (_, lead) => lead + JSON.stringify(value));
    }
    text = text.slice(0, start) + part + text.slice(end);
    done.push(id);
  }
  JSON.parse(text);
  if (done.length) fs.writeFileSync(config.productsFile, text);
  return done;
}
