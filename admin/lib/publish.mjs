// Публикация: сборка сайта во временную папку, правки панели поверх HTML и мгновенная замена папки сайта.
// Сайт остается статическим: nginx отдает готовые файлы, сервер панели в ответах сайта не участвует.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { config, DATA, ROOT } from "./config.mjs";
import { exportArticles, exportSeo, promoteDrafts, snapshot } from "./content.mjs";
import { db, now } from "./db.mjs";
import { HttpError } from "./http.mjs";
import { applyPage } from "./overrides.mjs";
import { exportProducts, fillPrices } from "./products.mjs";

let running = null;
export const publishState = () => running ? { running: true, id: running.id, log: running.log.slice(-4000), startedAt: running.startedAt } : { running: false };

// Ассеты (фото, ролики, шрифты) не копируем, а связываем жесткими ссылками: сборка их только читает или удаляет.
// live: такая же папка на опубликованном сайте. Служба systemd держит исходники и сайт в разных точках монтирования, ссылка
// между ними не создается. Тогда берем неизмененный файл с самого сайта, и 360 МБ фото и видео не копируются заново.
function linkTree(src, dest, hardlink, live) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === ".DS_Store") continue;
    const from = path.join(src, entry.name), to = path.join(dest, entry.name);
    if (entry.isDirectory()) linkTree(from, to, hardlink || entry.name === "assets", live && path.join(live, entry.name));
    else if (entry.isFile()) {
      if (hardlink && !/\.(css|js)$/.test(entry.name)) {
        try { fs.linkSync(from, to); continue; } catch {}
        const { size, atime, mtime } = fs.statSync(from);
        const old = live && fs.statSync(path.join(live, entry.name), { throwIfNoEntry: false });
        if (old && old.size === size && Math.abs(old.mtimeMs - mtime.getTime()) < 1000) try { fs.linkSync(path.join(live, entry.name), to); continue; } catch {}
        fs.copyFileSync(from, to);
        fs.utimesSync(to, atime, mtime);
        continue;
      }
      fs.copyFileSync(from, to);
    }
  }
}

function htmlFiles(dir, base = dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (entry.name !== "assets") htmlFiles(full, base, out); }
    else if (entry.name.endsWith(".html")) out.push(path.relative(base, full));
  }
  return out;
}

function run(command, args, env, log) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: ROOT, env: { ...process.env, ...env }, shell: !args.length });
    const append = chunk => { log.push(chunk.toString()); };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    child.on("error", reject);
    child.on("exit", code => code === 0 ? resolve() : reject(Error(`Сборка завершилась с кодом ${code}`)));
  });
}

const fileForRoute = route => route === "/" ? "index.html" : `${route.slice(1)}index.html`;

const writeJson = (file, value) => {
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2) + "\n");
  fs.renameSync(`${file}.tmp`, file);
};
// Этот файл читает и сервер магазина: по нему он считает сумму заказа. Обновляется только при публикации.
const PRODUCTS_LIVE = path.join(config.paths.exportDir, "products.json");

async function buildInto(out, { useDrafts, log }) {
  const articlesFile = path.join(config.paths.exportDir, useDrafts ? "articles.draft.json" : "articles.json");
  const productsFile = path.join(config.paths.exportDir, "products.draft.json");
  writeJson(articlesFile, exportArticles(useDrafts));
  writeJson(productsFile, exportProducts(useDrafts));
  fs.rmSync(out, { recursive: true, force: true });
  const env = { BUILD_OUT: out, CMS_ARTICLES_JSON: articlesFile, CMS_PRODUCTS_JSON: productsFile, SITE_URL: config.siteUrl, SITE_NOINDEX: config.siteUrl ? "" : "1" };
  if (config.buildCommand) await run(config.buildCommand, [], env, log);
  else {
    // Берем ассеты и отдельные файлы корня (иконка, подтверждения поисковиков). Страницы собираем заново,
    // чтобы удаленные из src/ не остались на сайте.
    fs.mkdirSync(out, { recursive: true });
    linkTree(path.join(config.siteSource, "assets"), path.join(out, "assets"), true, path.join(config.siteRoot, "assets"));
    for (const entry of fs.readdirSync(config.siteSource, { withFileTypes: true })) {
      if (entry.isFile() && !entry.name.startsWith(".") && !/\.html$|^(sitemap\.xml|robots\.txt)$/.test(entry.name)) fs.copyFileSync(path.join(config.siteSource, entry.name), path.join(out, entry.name));
    }
    await run(process.execPath, [path.join(ROOT, "build.mjs")], env, log);
  }
  // Картинки, загруженные в панели.
  const uploads = path.join(out, "assets/uploads");
  fs.mkdirSync(uploads, { recursive: true });
  for (const name of fs.readdirSync(config.paths.uploads)) fs.copyFileSync(path.join(config.paths.uploads, name), path.join(uploads, name));
}

// SEO-проверка готовой папки и карта сайта по итоговым страницам. Скрипты лежат рядом с сайтом: если их нет, шаг пропускается.
async function finishSeo(out, log) {
  const seo = path.join(ROOT, "src/seo.mjs");
  if (config.siteUrl && fs.existsSync(seo)) {
    const { sitemapFromDir } = await import(pathToFileURL(seo).href);
    if (typeof sitemapFromDir === "function") {
      const xml = await sitemapFromDir(out, new URL(config.siteUrl).origin);
      if (typeof xml === "string") fs.writeFileSync(path.join(out, "sitemap.xml"), xml);
    }
  }
  const check = path.join(ROOT, "scripts/check-seo.mjs");
  if (fs.existsSync(check)) {
    log.push("\nПроверяю SEO готовых страниц\n");
    try { await run(process.execPath, [check, out], { SITE_URL: config.siteUrl, SITE_NOINDEX: config.siteUrl ? "" : "1" }, log); } catch { throw Error("SEO-проверка нашла ошибки, сайт не заменен. Список выше."); }
  }
}

// Сообщаем поисковикам о новых и измененных страницах. Только на боевом адресе; сбой не отменяет публикацию.
async function notifySearch(log) {
  const script = path.join(ROOT, "scripts/indexnow.mjs");
  if (!config.siteUrl || !fs.existsSync(script)) return;
  try { await run(process.execPath, [script, config.siteRoot], { SITE_URL: config.siteUrl, INDEXNOW_STATE: path.join(DATA, "indexnow.json") }, log); } catch (error) { log.push(`Поисковики не оповещены: ${error.message}\n`); }
}

// Разметка для поиска (вопросы, заголовок и описание статьи) повторяет видимый текст: после правок подтягиваем ее к нему.
async function seoSync() {
  const seo = path.join(ROOT, "src/seo.mjs");
  const lib = fs.existsSync(seo) ? await import(pathToFileURL(seo).href) : {};
  return typeof lib.syncJsonLd === "function" ? lib.syncJsonLd : html => html;
}

async function applyAll(out, { useDrafts, saveBase, mode = "publish" }) {
  const sync = await seoSync();
  const { pages } = snapshot(useDrafts);
  // Ключевые слова статей из панели - тоже правка страницы.
  for (const [route, seo] of Object.entries(exportSeo(useDrafts))) {
    pages[route] = { ...(pages[route] || {}), seo: { keywords: seo.keywords, ...(pages[route]?.seo || {}) } };
  }
  if (saveBase) {
    const next = `${config.paths.base}.next`;
    fs.rmSync(next, { recursive: true, force: true });
    for (const rel of htmlFiles(out)) {
      fs.mkdirSync(path.dirname(path.join(next, rel)), { recursive: true });
      fs.copyFileSync(path.join(out, rel), path.join(next, rel));
    }
    fs.writeFileSync(path.join(next, ".stamp"), now());
  }
  for (const page of Object.values(pages)) {
    if (!page.seo) continue;
    page.seo = { ...page.seo };
    for (const key of ["title", "description"]) if (page.seo[key]) page.seo[key] = fillPrices(page.seo[key], useDrafts);
  }
  const closed = [];
  let applied = 0;
  for (const [route, page] of Object.entries(pages)) {
    const file = path.join(out, fileForRoute(route));
    // Все правки страницы отменили: оставляем ее ровно такой, какой собрал сайт.
    const empty = value => value == null || value === false || value === "" || (typeof value === "object" && Object.values(value).every(empty));
    if (!fs.existsSync(file) || empty(page)) continue;
    const { html } = applyPage(fs.readFileSync(file, "utf8"), page, { mode, route, siteOrigin: config.siteUrl ? new URL(config.siteUrl).origin : "" });
    fs.writeFileSync(file, sync(html));
    applied++;
    if (page.seo?.noindex) closed.push(route);
  }
  // Страницы, закрытые от индексации, убираем из карты сайта.
  const sitemap = path.join(out, "sitemap.xml");
  if (closed.length && fs.existsSync(sitemap)) {
    const isClosed = loc => {
      try {
        const pathname = new URL(loc).pathname;
        return closed.some(route => route === "/" ? pathname === "/" : pathname.endsWith(route));
      } catch {
        return false;
      }
    };
    const xml = fs.readFileSync(sitemap, "utf8").split("\n")
      .filter(line => !isClosed(line.match(/<loc>([^<]+)<\/loc>/)?.[1] || "")).join("\n");
    fs.writeFileSync(sitemap, xml);
  }
  return applied;
}

// Исходные страницы для редактора обновляем только вместе с сайтом.
function commitBase() {
  fs.rmSync(config.paths.base, { recursive: true, force: true });
  fs.renameSync(`${config.paths.base}.next`, config.paths.base);
}

// Папку сайта меняем переименованием: посетитель видит либо старую, либо новую версию целиком.
function swap(out) {
  const live = config.siteRoot;
  const old = `${live}.old-${Date.now()}`;
  if (fs.existsSync(live)) fs.renameSync(live, old);
  fs.renameSync(out, live);
  fs.rmSync(old, { recursive: true, force: true });
}

export async function publish(user, { promote = true } = {}) {
  // Вторая проверка нужна, когда сайт публикует еще и команда в терминале: у нее свой процесс.
  const busy = db.prepare("SELECT 1 FROM publishes WHERE status = 'running' AND started_at > ?").get(new Date(Date.now() - 300_000).toISOString());
  if (running || busy) throw new HttpError(409, "Публикация уже идет");
  const id = Number(db.prepare("INSERT INTO publishes (login) VALUES (?)").run(user?.login || "cli").lastInsertRowid);
  const log = [];
  running = { id, log, startedAt: now() };
  const started = Date.now();
  // Временная папка рядом с папкой сайта: так переименование не пересекает файловые системы.
  const out = `${config.siteRoot}.staging-${Date.now()}`;
  try {
    await buildInto(out, { useDrafts: promote, log });
    const applied = await applyAll(out, { useDrafts: promote, saveBase: true });
    await finishSeo(out, log);
    swap(out);
    commitBase();
    if (promote) promoteDrafts();
    writeJson(PRODUCTS_LIVE, exportProducts(false));
    await notifySearch(log);
    log.push(`\nГотово за ${((Date.now() - started) / 1000).toFixed(1)} с. Правок применено к страницам: ${applied}.\n`);
    db.prepare("UPDATE publishes SET status = 'ok', finished_at = ?, log = ? WHERE id = ?").run(now(), log.join("").slice(-20000), id);
    return { ok: true, id, seconds: (Date.now() - started) / 1000 };
  } catch (error) {
    log.push(`\nОшибка: ${error.message}\n`);
    fs.rmSync(out, { recursive: true, force: true });
    db.prepare("UPDATE publishes SET status = 'error', finished_at = ?, log = ? WHERE id = ?").run(now(), log.join("").slice(-20000), id);
    throw new HttpError(500, "Сборка не удалась. Подробности - в журнале публикаций.", { log: log.join("").slice(-3000) });
  } finally {
    running = null;
  }
}

// Предпросмотр всего сайта с черновиками: та же сборка, но в отдельную папку и без замены сайта.
// Раз в сутки на боевом сервере пересобираем опубликованную версию без черновиков: Яндекс не принимает товарный фид старше
// 10 дней, а дату в него ставит сборка. Обычная публикация за сутки тоже считается.
export function republishDaily() {
  if (!config.siteUrl) return;
  const run = async () => {
    const last = db.prepare("SELECT max(started_at) AS at FROM publishes").get().at;
    if (last && Date.now() - Date.parse(last) < 86_400_000) return;
    try { await publish({ login: "авто" }, { promote: false }); } catch (error) { console.error(`Ежедневная публикация не удалась: ${error.message}`); }
  };
  setInterval(run, 1_800_000).unref();
}

export async function previewBuild() {
  if (running) throw new HttpError(409, "Идет публикация, попробуйте через минуту");
  const out = path.join(config.paths.build, "preview");
  const log = [];
  running = { id: 0, log, startedAt: now() };
  try {
    await buildInto(out + ".tmp", { useDrafts: true, log });
    await applyAll(out + ".tmp", { useDrafts: true, saveBase: false });
    fs.rmSync(out, { recursive: true, force: true });
    fs.renameSync(out + ".tmp", out);
    return { ok: true };
  } catch (error) {
    fs.rmSync(out + ".tmp", { recursive: true, force: true });
    throw new HttpError(500, "Не удалось собрать предпросмотр", { log: log.join("").slice(-3000) });
  } finally {
    running = null;
  }
}

export const previewRoot = () => path.join(config.paths.build, "preview");

export function publishHistory() {
  return db.prepare("SELECT id, started_at, finished_at, status, login, substr(log, -1500) AS log FROM publishes ORDER BY id DESC LIMIT 20").all();
}
