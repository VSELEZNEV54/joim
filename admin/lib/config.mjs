// Настройки админки. Секретный адрес панели и прочее, что не должно попасть в git, лежит в admin/data/config.json.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const ROOT = path.resolve(import.meta.dirname, "../..");
export const DATA = path.resolve(process.env.ADMIN_DATA || path.join(ROOT, "admin/data"));
const CONFIG_FILE = path.join(DATA, "config.json");

fs.mkdirSync(DATA, { recursive: true, mode: 0o700 });

// Адрес панели: /panel-<12 символов>/. Короткие и словарные адреса легко подобрать, поэтому берем случайный.
export function randomAdminPath() {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = randomBytes(12);
  return `/panel-${Array.from(bytes, byte => alphabet[byte % alphabet.length]).join("")}/`;
}

function normalizePath(value) {
  let p = String(value || "").trim();
  if (!p.startsWith("/")) p = "/" + p;
  if (!p.endsWith("/")) p += "/";
  if (!/^\/[a-z0-9][a-z0-9-]{2,62}\/$/.test(p) || ["/assets/", "/api/", "/blog/", "/catalog/", "/product/"].includes(p)) {
    throw Error(`Адрес панели ${value}: латиница, цифры и дефис, например /panel-x7k2m9/`);
  }
  return p;
}

function load() {
  let stored = {};
  if (fs.existsSync(CONFIG_FILE)) stored = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
  if (!stored.adminPath) {
    stored.adminPath = randomAdminPath();
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(stored, null, 2) + "\n", { mode: 0o600 });
  }
  return stored;
}

const stored = load();
const siteRoot = path.resolve(ROOT, process.env.SITE_ROOT || path.join(DATA, "site"));

export const config = {
  adminPath: normalizePath(process.env.ADMIN_PATH || stored.adminPath),
  host: process.env.ADMIN_HOST || "127.0.0.1",
  port: Number(process.env.ADMIN_PORT || 8790),
  // Публичный адрес сайта для индексируемой сборки. Без него сайт собирается как стенд с noindex.
  siteUrl: process.env.SITE_URL || stored.siteUrl || "",
  // Папка, которую отдает nginx. На сервере /var/www/joim/site, локально - admin/data/site.
  siteRoot,
  // Папка с готовыми ассетами (css, js, фото, видео, шрифты): сборка build.mjs кладет страницы рядом с ними.
  siteSource: path.resolve(ROOT, process.env.SITE_SOURCE || "store"),
  // Справочник товаров и статьи из блоков, которые лежат в репозитории.
  productsFile: path.resolve(ROOT, process.env.SITE_PRODUCTS || "src/data/products.json"),
  articlesFile: path.resolve(ROOT, process.env.SITE_ARTICLES || "src/data/articles.json"),
  // Своя команда сборки (например, "npx astro build --outDir $BUILD_OUT"). Без нее запускается node build.mjs.
  buildCommand: process.env.BUILD_CMD || stored.buildCommand || "",
  // Локально /api/ передаем серверу магазина (server/). На сервере это делает nginx.
  shopUrl: (process.env.SHOP_URL || "http://127.0.0.1:8791").replace(/\/+$/, ""),
  // Локально сервер админки сам раздает сайт, чтобы предпросмотр, формы и панель жили на одном адресе.
  serveSite: process.env.SERVE_SITE ? process.env.SERVE_SITE === "1" : !process.env.SITE_ROOT,
  // За nginx с HTTPS cookie получают флаг Secure. Локально по http его ставить нельзя.
  secureCookies: process.env.SECURE_COOKIES ? process.env.SECURE_COOKIES === "1" : Boolean(process.env.SITE_URL || stored.siteUrl),
  trustProxy: process.env.TRUST_PROXY !== "0",
  // Только для показа на своем компьютере: панель открывается без логина и кода.
  // Не включается, если задан адрес сайта или сервер слушает не localhost.
  noAuth: process.env.ADMIN_NO_AUTH === "1",
  paths: {
    db: path.join(DATA, "admin.db"),
    uploads: path.join(DATA, "uploads"),
    base: path.join(DATA, "base"),
    build: path.join(DATA, "build"),
    backups: path.join(DATA, "backups"),
    exportDir: path.join(DATA, "export"),
    nginx: path.join(DATA, "nginx-admin.conf")
  }
};

for (const dir of [config.paths.uploads, config.paths.base, config.paths.build, config.paths.exportDir]) fs.mkdirSync(dir, { recursive: true });

export function saveConfig(patch) {
  const next = { ...load(), ...patch };
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 });
  Object.assign(stored, next);
}

const LOOPBACK = ["127.0.0.1", "::1", "localhost"];
if (config.noAuth && (config.siteUrl || !LOOPBACK.includes(config.host))) {
  console.error("ADMIN_NO_AUTH работает только локально: без SITE_URL и с адресом 127.0.0.1. Вход без пароля выключен.");
  config.noAuth = false;
}
