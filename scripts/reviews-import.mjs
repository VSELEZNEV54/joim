#!/usr/bin/env node
// Отзывы из кабинетов Wildberries и Ozon на страницу /reviews/.
//   node scripts/reviews-import.mjs --source wb   выгрузка.xlsx
//   node scripts/reviews-import.mjs --source ozon выгрузка.csv
//   ... --map "107594321=es19,Пусковое 5000А=es29"   если модель не видно из названия или артикула
//   ... --dry   только показать, что получится
// Понимает .xlsx и .csv (запятая, точка с запятой, табуляция; UTF-8 и Windows-1251). Колонки ищет по заголовкам: текст, достоинства,
// недостатки, оценка, дата, имя, артикул и название. Повторный запуск добавляет новые отзывы и не создает дублей.
// Оценки и тексты не правим и низкие не отсеиваем. От имени остается первое слово; отзывы с телефоном или почтой в тексте пропускаем.
// Результат: src/data/reviews-import.json, после него node build.mjs reviews.
import { readFile, writeFile } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/data/reviews-import.json');
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i < 0 ? '' : args.splice(i, 2)[1] || ''; };
const flag = (name) => { const i = args.indexOf(name); if (i >= 0) args.splice(i, 1); return i >= 0; };
const source = opt('--source'), map = opt('--map').split(',').filter(Boolean).map((s) => s.split('=').map((x) => x.trim()));
const dry = flag('--dry'), out = opt('--out') || OUT, file = args[0];
if (!file || !['wb', 'ozon'].includes(source)) { console.error('Запуск: node scripts/reviews-import.mjs --source wb|ozon файл.xlsx [--map "артикул=es19"] [--dry]'); process.exit(1); }

/* ---------- чтение файла ---------- */
const xml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(x?)([0-9a-f]+);/gi, (_, h, n) => String.fromCodePoint(parseInt(n, h ? 16 : 10))).replace(/&amp;/g, '&');

function unzip(buf) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e -= 1;
  if (e < 0) throw new Error('файл не похож на .xlsx');
  const files = {};
  for (let i = 0, p = buf.readUInt32LE(e + 16); i < buf.readUInt16LE(e + 10); i += 1) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), n = buf.readUInt16LE(p + 28), at = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + n);
    const from = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28);
    files[name] = () => { const raw = buf.subarray(from, from + size); return (method ? inflateRawSync(raw) : raw).toString('utf8'); };
    p += 46 + n + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return files;
}

function readXlsx(buf) {
  const z = unzip(buf);
  const text = (s) => xml([...s.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''));
  const shared = z['xl/sharedStrings.xml'] ? [...z['xl/sharedStrings.xml']().matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => text(m[1])) : [];
  const sheets = Object.keys(z).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => a.length - b.length || a.localeCompare(b));
  return sheets.map((name) => [...z[name]().matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((r) => {
    const row = [];
    for (const c of r[1].matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const col = [...(/r="([A-Z]+)/.exec(c[1])?.[1] || 'A')].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1;
      const type = /t="(\w+)"/.exec(c[1])?.[1], v = /<v>([\s\S]*?)<\/v>/.exec(c[2] || '')?.[1] ?? '';
      row[col] = type === 's' ? shared[+v] ?? '' : type === 'inlineStr' ? text(c[2]) : xml(v);
    }
    return Array.from(row, (x) => x ?? '');
  }));
}

function readCsv(buf) {
  let s = buf.toString('utf8').replace(/^\uFEFF/, '');
  if (s.includes('\uFFFD')) s = new TextDecoder('windows-1251').decode(buf);
  const head = s.slice(0, s.indexOf('\n')), sep = [';', '\t', ','].sort((a, b) => head.split(b).length - head.split(a).length)[0];
  const rows = [[]]; let cell = '', q = false;
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (q) { if (c === '"' && s[i + 1] === '"') { cell += '"'; i += 1; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === sep) { rows.at(-1).push(cell); cell = ''; }
    else if (c === '\n') { rows.at(-1).push(cell.replace(/\r$/, '')); cell = ''; rows.push([]); }
    else cell += c;
  }
  rows.at(-1).push(cell);
  return [rows];
}

/* ---------- разбор ---------- */
const HEAD = {
  text: /^(текст|комментари|отзыв$|текст отзыва)/i, pros: /достоинств|плюсы/i, cons: /недостат|минусы/i, rating: /оценка|рейтинг|зв[её]зд/i,
  date: /дата/i, name: /^(имя|покупатель|автор)/i,
};
const PRODUCT = /артикул|наименование|название|товар|предмет|sku/i;

function parseDate(v) {
  if (/^\d{5}(\.\d+)?$/.test(v)) return new Date(Math.round((+v - 25569) * 864e5)).toISOString().slice(0, 10); // дата Excel числом
  const ru = /(\d{1,2})[./](\d{1,2})[./](\d{4})/.exec(v), iso = /(\d{4})-(\d{2})-(\d{2})/.exec(v);
  return iso ? iso[0] : ru ? `${ru[3]}-${ru[2].padStart(2, '0')}-${ru[1].padStart(2, '0')}` : '';
}
function modelOf(cells) {
  const s = cells.join(' | ');
  for (const [key, id] of map) if (s.toLowerCase().includes(key.toLowerCase())) return id;
  const m = /(?<![a-z])(ES|PVC)[-\s_]?(19|29|55|99|2|1|7|8)(?!\d)/i.exec(s);
  const id = m ? (m[1] + m[2]).toLowerCase() : '';
  return ['es19', 'es29', 'es2', 'es55', 'es99', 'pvc1', 'pvc7', 'pvc8'].includes(id) ? id : '';
}

const buf = await readFile(file);
const sheets = buf.subarray(0, 2).toString() === 'PK' ? readXlsx(buf) : readCsv(buf);
const found = [], skipped = { empty: 0, contact: 0, date: 0, rating: 0 }, unknown = new Map();
let parsed = false;
for (const rows of sheets) {
  const h = rows.findIndex((r) => r.some((c) => HEAD.rating.test(c)) && r.some((c) => HEAD.text.test(c.trim()) || HEAD.pros.test(c)));
  if (h < 0) continue;
  parsed = true;
  const head = rows[h].map((c) => c.trim()), col = Object.fromEntries(Object.entries(HEAD).map(([k, re]) => [k, head.findIndex((c) => re.test(c))]));
  const productCols = head.map((c, i) => (PRODUCT.test(c) ? i : -1)).filter((i) => i >= 0);
  const get = (r, k) => (col[k] < 0 ? '' : String(r[col[k]] ?? '').trim());
  for (const r of rows.slice(h + 1)) {
    if (!r.some((c) => String(c).trim())) continue;
    const text = get(r, 'text'), pros = get(r, 'pros'), cons = get(r, 'cons'), body = [text, pros, cons].join(' ');
    if (!body.trim()) { skipped.empty += 1; continue; }
    if (/[\w.+-]+@[\w-]+\.\w+|(?:\+7|\b8)[\s(-]*\d{3}[\s)-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}/.test(body)) { skipped.contact += 1; continue; }
    const date = parseDate(get(r, 'date')); if (!date) { skipped.date += 1; continue; }
    const rating = parseInt(get(r, 'rating'), 10); if (!(rating >= 1 && rating <= 5)) { skipped.rating += 1; continue; }
    const cells = productCols.map((i) => String(r[i] ?? '').trim()), product = modelOf(cells);
    if (!product) { const k = cells.filter(Boolean).join(' | ').slice(0, 90); unknown.set(k, (unknown.get(k) || 0) + 1); continue; }
    found.push({ product, name: get(r, 'name').split(/\s+/)[0] || '', date, rating, text, ...(pros && { pros }), ...(cons && { cons }), source });
  }
}
if (!parsed) { console.error('Не нашел в файле колонки с оценкой и текстом отзыва. Проверьте, что это выгрузка отзывов.'); process.exit(1); }

const old = JSON.parse(await readFile(out, 'utf8').catch(() => '[]'));
const key = (r) => [r.source, r.product, r.date, r.name, r.text, r.pros || '', r.cons || ''].join('|');
const all = [...new Map([...old, ...found].map((r) => [key(r), r])).values()].sort((a, b) => b.date.localeCompare(a.date));
console.log(`Отзывов с текстом в файле: ${found.length}, новых: ${all.length - old.length}, всего на сайте из площадок: ${all.length}`);
console.log(`Пропущено: без текста ${skipped.empty}, с телефоном или почтой ${skipped.contact}, без даты ${skipped.date}, без оценки ${skipped.rating}`);
if (unknown.size) {
  console.log('Не понял, какая это модель (добавьте в --map "артикул=es19"):');
  for (const [k, n] of [...unknown].sort((a, b) => b[1] - a[1]).slice(0, 20)) console.log(`  ${n} шт. ${k}`);
}
if (!dry) { await writeFile(out, `${JSON.stringify(all, null, 1)}\n`); console.log(`Записал ${path.relative(process.cwd(), out)}. Теперь: node build.mjs reviews`); }
