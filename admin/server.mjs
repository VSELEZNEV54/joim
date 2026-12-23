// Сервер панели JOIM: вход, страницы, товары, блог и публикация. Адрес панели секретный.
// Публичные страницы отдает nginx из готовой папки, заявки и заказы принимает сервер магазина (server/).
// Этот процесс слушает только 127.0.0.1.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { confirmEnroll, createUser, currentUser, enrollInfo, login, logout, requireUser, resetTotp, ROLES, setPassword, verifyTotp, checkPassword } from "./lib/auth.mjs";
import { config } from "./lib/config.mjs";
import { articleList, deleteArticle, discardDraft, getArticle, listPages, pageDetails, pageDraft, pendingChanges, readBase, saveArticle, slugify } from "./lib/content.mjs";
import { audit, db } from "./lib/db.mjs";
import { clientIp, HttpError, privateHeaders, rateLimit, readBody, readJson, sendHtml, sendJson, serveFile } from "./lib/http.mjs";
import { backupDaily } from "./lib/backup.mjs";
import { applyPage } from "./lib/overrides.mjs";
import { pageOp } from "./lib/page-ops.mjs";
import { fillPrices, listProducts, productOptions, saveProduct } from "./lib/products.mjs";
import { connectShop, shop, shopCounts, shopReady } from "./lib/shop.mjs";
import { previewBuild, previewRoot, publish, publishHistory, publishState, republishDaily } from "./lib/publish.mjs";
import { listUploads, MAX_UPLOAD, saveUpload } from "./lib/uploads.mjs";

const ADMIN = config.adminPath;
const PUBLIC = path.join(import.meta.dirname, "public");
const SITE = ["admin", "editor"];
const CRM = ["admin", "manager"];
const ADMIN_ONLY = ["admin"];

// Маршруты API: [метод, шаблон, роли или null для входа, обработчик].
const routes = [];
const route = (method, pattern, roles, handler) => {
  const keys = [];
  const re = new RegExp("^" + pattern.replace(/:(\w+)/g, (_, key) => (keys.push(key), "([^/]+)")) + "$");
  routes.push({ method, re, keys, roles, handler });
};

/* ---------- Вход ---------- */
route("GET", "me", null, async ({ req }) => {
  const user = currentUser(req);
  if (!user) return { user: null };
  return { user: { ...user, sessionId: undefined }, roles: ROLES, shop: shopReady(), ...(await shopCounts()), pending: pendingChanges().length, siteUrl: config.siteUrl };
});
route("POST", "auth/login", null, async ({ req, res, ip }) => login(req, res, ip, await readJson(req)));
route("POST", "auth/totp", null, async ({ req, res, ip }) => verifyTotp(req, res, ip, await readJson(req)));
route("GET", "auth/enroll", null, ({ req }) => enrollInfo(req));
route("POST", "auth/enroll", null, async ({ req, res, ip }) => confirmEnroll(req, res, ip, await readJson(req)));
route("POST", "auth/logout", null, ({ req, res }) => (logout(req, res), { ok: true }));

/* ---------- Заявки и заказы: данные отдает сервер магазина ---------- */
const actor = user => ({ id: user.id, login: user.login, name: user.name, role: user.role });
route("GET", "leads", CRM, ({ query }) => shop("listLeads", query));
route("GET", "leads/:id", CRM, ({ params }) => shop("getLead", params.id));
route("PATCH", "leads/:id", CRM, async ({ req, params, user, ip }) => {
  const { status, note } = await readJson(req);
  const lead = await shop("updateLead", params.id, actor(user), { status, note });
  if (status) audit(user, "lead.status", { id: params.id, status }, ip);
  return lead;
});
route("DELETE", "leads/:id", ADMIN_ONLY, async ({ params, user, ip }) => {
  await shop("deleteLead", params.id, actor(user));
  audit(user, "lead.delete", { id: params.id }, ip);
  return { ok: true };
});
route("POST", "leads/:id/retry/:integration", CRM, ({ params, user }) => shop("retryDelivery", params.id, params.integration, actor(user)));

route("GET", "orders", CRM, ({ query }) => shop("listOrders", query));
route("GET", "orders/:id", CRM, ({ params }) => shop("getOrder", params.id));
route("PATCH", "orders/:id", CRM, async ({ req, params, user, ip }) => {
  const body = await readJson(req);
  const patch = Object.fromEntries(["status", "note", "track", "email", "address", "point", "delivery_price", "paid"].filter(key => body[key] !== undefined).map(key => [key, body[key]]));
  const { status } = patch;
  const order = await shop("updateOrder", params.id, actor(user), patch);
  if (patch.paid !== undefined) audit(user, "order.paid", { id: params.id, paid: patch.paid }, ip);
  if (status) audit(user, "order.status", { id: params.id, status }, ip);
  return order;
});
route("POST", "orders/:id/invoice", CRM, async ({ params, user, ip }) => {
  const order = await shop("issueInvoice", params.id, actor(user));
  audit(user, "order.invoice", { id: params.id }, ip);
  return order;
});
route("POST", "orders/:id/shipment", CRM, async ({ req, params, user, ip }) => {
  const order = await shop("createShipment", params.id, actor(user), await readJson(req));
  audit(user, "order.shipment", { id: params.id }, ip);
  return order;
});
// Возврат денег: только администратор и только с явной суммой.
route("POST", "orders/:id/refund", ADMIN_ONLY, async ({ req, params, user, ip }) => {
  const amount = Number((await readJson(req)).amount);
  if (!Number.isFinite(amount) || amount <= 0) throw new HttpError(400, "Укажите сумму возврата");
  const order = await shop("refundOrder", params.id, actor(user), { amount });
  audit(user, "order.refund", { id: params.id, amount }, ip);
  return order;
});
route("POST", "orders/:id/retry/:integration", CRM, ({ params, user }) => shop("retryOrderDelivery", params.id, params.integration, actor(user)));

/* ---------- Товары ---------- */
route("GET", "products", SITE, () => listProducts());
route("GET", "products/options", SITE, () => ({ items: productOptions() }));
route("PUT", "products/:id", SITE, async ({ req, params, user, ip }) => {
  const product = saveProduct(params.id, await readJson(req), user);
  audit(user, "product.save", { id: params.id, price: product.price, status: product.status }, ip);
  return { product, pending: pendingChanges().length };
});

/* ---------- Страницы ---------- */
// Код цены вида {{price es19}} в списке страниц и в сниппете показываем уже суммой.
route("GET", "pages", SITE, () => {
  const list = listPages();
  return { ...list, pages: list.pages?.map(page => ({ ...page, title: fillPrices(page.title, true), description: fillPrices(page.description, true) })) };
});
route("GET", "pages/detail", SITE, ({ query }) => ({
  ...pageDetails(String(query.route || "/")), prices: Object.fromEntries(productOptions().map(({ id }) => [id, fillPrices(`{{price ${id}}}`, true)]))
}));
route("POST", "pages/op", SITE, async ({ req, user }) => {
  const { route: pageRoute, op } = await readJson(req);
  const page = pageOp(String(pageRoute), op || {}, user);
  return { ok: true, draft: page, pending: pendingChanges().length };
});
route("POST", "pages/discard", SITE, async ({ req, user, ip }) => {
  const { route: pageRoute } = await readJson(req);
  discardDraft(`page:${pageRoute}`);
  audit(user, "page.discard", { route: pageRoute }, ip);
  return { ok: true, pending: pendingChanges().length };
});

/* ---------- Блог ---------- */
route("GET", "articles", SITE, () => ({ items: articleList() }));
route("GET", "articles/slug", SITE, ({ query }) => ({ slug: slugify(query.title || "") }));
route("GET", "articles/:id", SITE, ({ params }) => getArticle(params.id));
route("POST", "articles", SITE, async ({ req, user, ip }) => {
  const article = saveArticle(null, await readJson(req, 512 * 1024), user);
  audit(user, "article.create", { id: article.id }, ip);
  return article;
});
route("PUT", "articles/:id", SITE, async ({ req, params, user, ip }) => {
  getArticle(params.id);
  const article = saveArticle(params.id, await readJson(req, 512 * 1024), user);
  audit(user, "article.save", { id: article.id }, ip);
  return article;
});
route("DELETE", "articles/:id", SITE, ({ params, user, ip }) => (deleteArticle(params.id, user), audit(user, "article.delete", { id: params.id }, ip), { ok: true }));
route("POST", "articles/:id/discard", SITE, ({ params }) => (discardDraft(`article:${params.id}`), { ok: true }));

/* ---------- Картинки ---------- */
route("GET", "uploads", SITE, () => ({ items: listUploads() }));
route("POST", "uploads", SITE, async ({ req, user, query }) => saveUpload(await readBody(req, MAX_UPLOAD), query.name, user));

/* ---------- Публикация ---------- */
route("GET", "publish", SITE, () => ({ state: publishState(), pending: pendingChanges(), history: publishHistory() }));
route("POST", "publish", SITE, async ({ user, ip }) => {
  audit(user, "publish", "", ip);
  return publish(user);
});
route("POST", "preview-build", SITE, () => previewBuild());

/* ---------- Интеграции ---------- */
route("GET", "integrations", ADMIN_ONLY, async () => ({ items: await shop("listIntegrations") }));
route("PUT", "integrations/:id", ADMIN_ONLY, async ({ req, params, user, ip }) => {
  await shop("saveIntegration", params.id, await readJson(req), actor(user));
  audit(user, "integration.save", { id: params.id }, ip);
  return { items: await shop("listIntegrations") };
});
route("POST", "integrations/:id/test", ADMIN_ONLY, async ({ req, params }) => shop("testIntegration", params.id, (await readJson(req)).settings));
route("POST", "integrations/telegram/chats", ADMIN_ONLY, async ({ req }) => ({ chats: await shop("findTelegramChats", (await readJson(req)).settings) }));

/* ---------- Пользователи и журнал ---------- */
route("GET", "users", ADMIN_ONLY, () => ({
  items: db.prepare("SELECT id, login, name, role, totp_enabled, disabled, created_at, last_login FROM users ORDER BY id").all(), roles: ROLES
}));
route("POST", "users", ADMIN_ONLY, async ({ req, user, ip }) => {
  const body = await readJson(req);
  const id = createUser({ login: body.login, password: body.password, role: body.role, displayName: body.name });
  audit(user, "user.create", { id, login: body.login, role: body.role }, ip);
  return { id };
});
route("PATCH", "users/:id", ADMIN_ONLY, async ({ req, params, user, ip }) => {
  const body = await readJson(req);
  const id = Number(params.id);
  if (id === user.id && (body.disabled || (body.role && body.role !== "admin"))) throw new HttpError(400, "Нельзя отключить себя или снять с себя роль администратора");
  if (body.role !== undefined) {
    if (!ROLES[body.role]) throw new HttpError(400, "Неизвестная роль");
    db.prepare("UPDATE users SET role = ? WHERE id = ?").run(body.role, id);
  }
  if (body.disabled !== undefined) {
    db.prepare("UPDATE users SET disabled = ? WHERE id = ?").run(body.disabled ? 1 : 0, id);
    if (body.disabled) db.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
  }
  if (typeof body.name === "string") db.prepare("UPDATE users SET name = ? WHERE id = ?").run(body.name.slice(0, 80), id);
  audit(user, "user.update", { id, ...body }, ip);
  return { ok: true };
});
route("POST", "users/:id/reset-totp", ADMIN_ONLY, ({ params, user, ip }) => {
  if (Number(params.id) === user.id) throw new HttpError(400, "Свой аутентификатор сбрасывают через другого администратора или консоль сервера");
  resetTotp(Number(params.id));
  audit(user, "user.reset_totp", { id: params.id }, ip);
  return { ok: true };
});
route("POST", "users/:id/password", ADMIN_ONLY, async ({ req, params, user, ip }) => {
  setPassword(Number(params.id), (await readJson(req)).password);
  db.prepare("DELETE FROM sessions WHERE user_id = ?").run(Number(params.id));
  audit(user, "user.password", { id: params.id }, ip);
  return { ok: true };
});
route("POST", "me/password", null, async ({ req, ip }) => {
  const user = requireUser(req);
  const { current, password } = await readJson(req);
  const row = db.prepare("SELECT pass_hash FROM users WHERE id = ?").get(user.id);
  if (!checkPassword(String(current || ""), row.pass_hash)) throw new HttpError(400, "Текущий пароль указан неверно");
  setPassword(user.id, password);
  db.prepare("DELETE FROM sessions WHERE user_id = ? AND id != ?").run(user.id, user.sessionId);
  audit(user, "me.password", "", ip);
  return { ok: true };
});
route("GET", "audit", ADMIN_ONLY, () => ({ items: db.prepare("SELECT at, login, action, details, ip FROM audit ORDER BY id DESC LIMIT 300").all() }));

/* ---------- Обработчики ---------- */

// Изменяющие запросы панели: только со своей страницы. Заголовок X-Joim-Admin браузер не пошлет с чужого сайта без CORS.
function checkCsrf(req) {
  if (["GET", "HEAD"].includes(req.method)) return;
  if (req.headers["x-joim-admin"] !== "1") throw new HttpError(403, "Запрос отклонен");
  const origin = req.headers.origin;
  if (origin && new URL(origin).host !== req.headers.host) throw new HttpError(403, "Запрос отклонен");
}

async function handleApi(req, res, sub, url) {
  privateHeaders(res, { csp: false });
  checkCsrf(req);
  const ip = clientIp(req);
  const query = Object.fromEntries(url.searchParams);
  const table = req.method === "GET" && { "leads.csv": ["exportLeadsCsv", "zayavki"], "orders.csv": ["exportOrdersCsv", "zakazy"] }[sub];
  if (table) {
    const user = requireUser(req, CRM);
    const csv = await shop(table[0], query);
    audit(user, `${sub.split(".")[0]}.export`, "", ip);
    res.writeHead(200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${table[1]}-${new Date().toISOString().slice(0, 10)}.csv"` });
    return res.end(csv);
  }
  for (const r of routes) {
    if (r.method !== req.method) continue;
    const match = r.re.exec(sub);
    if (!match) continue;
    const params = Object.fromEntries(r.keys.map((key, i) => [key, decodeURIComponent(match[i + 1])]));
    if (!r.roles && sub.startsWith("auth/") && !rateLimit(`auth:${ip}`, 30, 60_000)) throw new HttpError(429, "Слишком много запросов");
    const user = r.roles ? requireUser(req, r.roles) : null;
    const result = await r.handler({ req, res, params, query, user, ip });
    return sendJson(res, 200, result ?? { ok: true });
  }
  throw new HttpError(404, "Нет такого действия");
}

// В предпросмотре работают скрипты сайта, но отправить форму или заказ из него нельзя.
const PREVIEW_CSP = "frame-ancestors 'self'; base-uri 'self'; form-action 'none'; connect-src 'none'";

// Сайт с черновиками живет внутри адреса панели, поэтому адреса от корня переписываем на эту папку.
function toPreviewPaths(html) {
  const root = `${ADMIN}site-preview/`;
  return html
    .replace(/(\s(?:href|src|poster|data-src|data-poster|data-href)=")\/(?!\/)/g, `$1${root}`)
    .replace(/(\s(?:srcset|imagesrcset|data-srcset)=")([^"]*)"/g, (_, open, value) => `${open}${value.replace(/(^|,\s*)\/(?!\/)/g, `$1${root}`)}"`)
    .replace(/<meta name="robots"[^>]*>/, '<meta name="robots" content="noindex, nofollow">');
}

// Предпросмотр страницы с черновиком. mode=edit - разметка для визуального редактора.
function handlePreview(req, res, rest, url) {
  requireUser(req, SITE);
  const pageRoute = "/" + rest.replace(/^\/+/, "");
  const mode = url.searchParams.get("mode") === "edit" ? "edit" : "preview";
  const { html } = applyPage(readBase(pageRoute), pageDraft(pageRoute), { mode, route: pageRoute, assets: `${ADMIN}static/` });
  privateHeaders(res, { csp: false });
  res.setHeader("Content-Security-Policy", PREVIEW_CSP);
  sendHtml(res, 200, html.replaceAll('"/assets/uploads/', `"${ADMIN}uploads/`));
}

const indexHtml = () => fs.readFileSync(path.join(PUBLIC, "index.html"), "utf8").replace("<head>", `<head>\n<base href="${ADMIN}">`);

async function handleAdmin(req, res, url) {
  const rest = url.pathname.slice(ADMIN.length);
  if (rest.startsWith("api/")) return handleApi(req, res, rest.slice(4), url);
  privateHeaders(res);
  if (rest.startsWith("static/")) {
    if (!serveFile(req, res, PUBLIC, rest.slice(7), { cache: "no-cache" })) throw new HttpError(404, "Нет файла");
    return;
  }
  if (rest.startsWith("uploads/")) {
    requireUser(req, SITE);
    if (!serveFile(req, res, config.paths.uploads, rest.slice(8), { cache: "private, max-age=3600" })) throw new HttpError(404, "Нет файла");
    return;
  }
  if (rest.startsWith("preview/")) return handlePreview(req, res, rest.slice(8), url);
  if (rest.startsWith("site-preview/")) {
    requireUser(req, SITE);
    res.setHeader("Content-Security-Policy", PREVIEW_CSP);
    const page = path.resolve(previewRoot(), "." + path.posix.normalize("/" + rest.slice(13)), "index.html");
    if (rest.endsWith("/") && page.startsWith(previewRoot() + path.sep) && fs.existsSync(page)) return sendHtml(res, 200, toPreviewPaths(fs.readFileSync(page, "utf8")));
    if (!serveFile(req, res, previewRoot(), rest.slice(13))) throw new HttpError(404, "Сначала соберите предпросмотр");
    return;
  }
  // Любой другой адрес внутри панели - приложение, маршрут разбирает браузер.
  if (!["GET", "HEAD"].includes(req.method)) throw new HttpError(405, "Метод не поддерживается");
  sendHtml(res, 200, indexHtml());
}

// Локально сайт, панель и прием заявок живут на одном адресе: /api/ передаем серверу магазина. На сервере это делает nginx.
function proxyShop(req, res) {
  return new Promise((resolve, reject) => {
    const target = new URL(config.shopUrl);
    const upstream = http.request({ host: target.hostname, port: target.port, method: req.method, path: req.url, headers: req.headers }, answer => {
      // Магазин отвечает JSON, PDF или простым текстом. HTML значит, что порт занят другой программой: заявка туда не попадет.
      if (/text\/html/.test(answer.headers["content-type"] || "")) {
        answer.resume();
        console.error(`На ${config.shopUrl} отвечает другая программа, не сервер магазина. Задайте ему свободный порт: SHOP_PORT, а панели SHOP_URL.`);
        return reject(new HttpError(502, "Сервер магазина не запущен"));
      }
      res.writeHead(answer.statusCode, answer.headers);
      answer.pipe(res);
      answer.on("end", resolve);
      answer.on("error", reject);
    });
    upstream.on("error", () => reject(new HttpError(502, "Сервер магазина не запущен")));
    req.pipe(upstream);
  });
}

const server = http.createServer(async (req, res) => {
  const started = Date.now();
  let url;
  try {
    url = new URL(req.url, "http://localhost");
    if (config.serveSite && url.pathname.startsWith("/api/")) return await proxyShop(req, res);
    if (url.pathname === ADMIN.slice(0, -1)) {
      res.writeHead(301, { Location: ADMIN, "X-Robots-Tag": "noindex, nofollow" });
      return res.end();
    }
    if (url.pathname === `${ADMIN}health`) return sendJson(res, 200, { ok: true });
    if (url.pathname.startsWith(ADMIN)) return await handleAdmin(req, res, url);
    // Локально панель сама раздает собранный сайт. На сервере это делает nginx, сюда такие запросы не приходят.
    if (config.serveSite && ["GET", "HEAD"].includes(req.method)) {
      if (serveFile(req, res, config.siteRoot, url.pathname, { fallback404: path.join(config.siteRoot, "404.html") })) return;
    }
    throw new HttpError(404, "Страница не найдена");
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    const known = error instanceof HttpError; // свой текст ошибки можно показать, чужой остается в журнале
    if (!known) console.error(error);
    if (res.headersSent) return res.end();
    privateHeaders(res, { csp: false });
    const wantsJson = url && (url.pathname.startsWith("/api/") || url.pathname.startsWith(ADMIN + "api/"));
    if (wantsJson) sendJson(res, status, { error: known ? error.message : "Ошибка сервера", ...(error.extra || {}) });
    else sendHtml(res, status, `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>${status}</title><p style="font:16px system-ui;padding:40px">${status === 404 ? "Страница не найдена" : known ? error.message : "Ошибка сервера"}</p>`);
  } finally {
    if (process.env.ADMIN_LOG) console.log(req.method, req.url, res.statusCode, `${Date.now() - started}ms`);
  }
});

await connectShop();
backupDaily();
republishDaily();

server.listen(config.port, config.host, () => {
  const local = `http://${config.host}:${config.port}`;
  console.log(`Панель JOIM: ${local}${ADMIN}`);
  if (!shopReady()) console.log("Сервер магазина (server/) не подключен: разделы «Заявки», «Заказы» и «Интеграции» пока пустые.");
  if (config.serveSite) console.log(`Сайт (локальная сборка): ${local}/`);
  if (!db.prepare("SELECT 1 FROM users LIMIT 1").get()) console.log("Пользователей пока нет. Создайте первого: npm run admin:setup");
  if (!fs.existsSync(path.join(config.paths.base, ".stamp"))) console.log("Сайт еще не собран панелью: войдите и нажмите «Опубликовать» или запустите npm run admin:publish");
});
