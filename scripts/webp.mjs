#!/usr/bin/env node
// Легкие копии фотографий: рядом с store/assets/img/**/<файл>.jpg появляется <файл>.jpg.webp того же размера.
//   node scripts/webp.mjs          новые и измененные фото
//   node scripts/webp.mjs --all    все заново
// Сборка сама подставляет копию в <img>, preload и постеры роликов (src/webp.mjs), в исходниках пишем обычный .jpg.
// Оригинал остается для og:image, JSON-LD и фида. Если фото заменили, а скрипт не запустили, сборка вернется к .jpg:
// отпечаток оригинала лежит в src/data/webp.lock.json. Кодирует установленный Chrome (другой путь: CHROME_BIN).
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launch } from '../.claude/tools/cdp.mjs';
import { fingerprint, LOCK } from '../src/webp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IMG = path.join(ROOT, 'store/assets/img');
const QUALITY = 0.86;
const all = process.argv.includes('--all');
const lock = all ? {} : JSON.parse(await readFile(LOCK, 'utf8').catch(() => '{}'));
const files = (await readdir(IMG, { recursive: true })).map((f) => f.split(path.sep).join('/')).filter((f) => /\.jpe?g$/.test(f) && !/^(og|uploads)\//.test(f));

const todo = [];
for (const f of files) {
  const buf = await readFile(path.join(IMG, f));
  const url = '/assets/img/' + f, fp = fingerprint(buf);
  if (buf.length > 20_000 && lock[url]?.replace('-', '') !== fp) todo.push({ f, url, fp, size: buf.length });
}
for (const url of Object.keys(lock)) if (!files.includes(url.slice('/assets/img/'.length))) delete lock[url];
let before = 0, after = 0, skipped = 0;
if (todo.length) {
  const tpl = path.join(IMG, '.webp.html');
  await writeFile(tpl, '<!doctype html><canvas></canvas>');
  const tabs = await Promise.all(Array.from({ length: Math.min(4, todo.length) }, () => launch({ width: 400, height: 300, dpr: 1, mobile: false })));
  const queue = [...todo];
  try {
    await Promise.all(tabs.map(async (b) => {
      await b.goto(pathToFileURL(tpl).href);
      for (let j; (j = queue.shift());) {
        const src = 'data:image/jpeg;base64,' + (await readFile(path.join(IMG, j.f))).toString('base64');
        const out = await b.evaluate(`(async () => { const i = new Image(); i.src = ${JSON.stringify(src)}; await i.decode(); const c = document.querySelector('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; c.getContext('2d').drawImage(i, 0, 0); return c.toDataURL('image/webp', ${QUALITY}).split(',')[1]; })()`);
        const buf = Buffer.from(out, 'base64');
        const target = path.join(IMG, j.f + '.webp');
        // выигрыш меньше 10%: копия не нужна, минус в отпечатке говорит сборке оставить .jpg
        if (buf.length > j.size * 0.9) { lock[j.url] = '-' + j.fp; skipped++; await rm(target, { force: true }); continue; }
        await writeFile(target, buf);
        lock[j.url] = j.fp; before += j.size; after += buf.length;
      }
    }));
  } finally { await Promise.all(tabs.map((b) => b.close())); await rm(tpl, { force: true }); }
}
await writeFile(LOCK, JSON.stringify(Object.fromEntries(Object.entries(lock).sort()), null, 1) + '\n');
console.log(`WebP: обновлено ${todo.length - skipped}, оставлено в JPEG ${skipped}. ${Math.round(before / 1024)} КБ → ${Math.round(after / 1024)} КБ.`);
