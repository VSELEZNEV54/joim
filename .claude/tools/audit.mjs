// Проверка всего сайта перед показом: каждая страница store/ на нескольких ширинах.
//   node .claude/tools/audit.mjs [--base http://localhost:4175] [--widths 320,1440] [--only /about/,/catalog/] [--min 4.5]
// Ищет: горизонтальную прокрутку, вылезающие элементы, битые картинки, ошибки консоли и сети,
// плохо читаемый текст (контраст цвета текста с фоном под ним: WCAG 4,5 для обычного, 3 для крупного),
// текст поверх текста (наложения) и обрезанные надписи (текст не влезает в блок с overflow: hidden).
// Фон под текстом берется по цепочке родителей с учетом прозрачности; градиент проверяется по худшей точке;
// текст над фото или видео проверяется только по цвету затемнения, если оно есть, иначе пропускается.
// Сайт должен быть запущен: node .claude/serve.mjs store 4175.
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, parseArgs, pageFacts } from './cdp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { opt } = parseArgs(process.argv.slice(2));
const base = (opt.base || 'http://localhost:4175').replace(/\/$/, '');
const widths = String(opt.widths || '320,1440').split(',').map(Number);
const only = opt.only ? String(opt.only).split(',') : null;
const minRatio = +(opt.min || 4.5);

async function pages(dir, rel = '') {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (e.name !== 'assets') out.push(...await pages(path.join(dir, e.name), rel + '/' + e.name)); continue; }
    if (e.name === 'index.html') out.push(rel + '/');
    else if (e.name.endsWith('.html')) out.push(rel + '/' + e.name);
  }
  return out.sort();
}

// Выполняется в странице: собирает читаемость, наложения и обрезки
const probe = (min) => `(() => {
  const MIN = ${min};
  const parse = (c) => {
    if (!c || c === 'transparent') return [0, 0, 0, 0];
    let m = /rgba?\\(([^)]+)\\)/.exec(c);
    if (m) { const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p[3] == null ? 1 : p[3]]; }
    m = /color\\(srgb ([^)]+)\\)/.exec(c);
    if (m) { const p = m[1].split(/[ \\/]+/).filter(Boolean).map(Number); return [p[0] * 255, p[1] * 255, p[2] * 255, p[3] == null ? 1 : p[3]]; }
    return null;
  };
  const over = (top, bot) => { const a = top[3]; return [top[0] * a + bot[0] * (1 - a), top[1] * a + bot[1] * (1 - a), top[2] * a + bot[2] * (1 - a), 1]; };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }; return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  const name = (el) => {
    const parts = [];
    for (let e = el, i = 0; e && e !== document.body && i < 3; e = e.parentElement, i++) {
      const cls = typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\\s+/).slice(0, 2).join('.') : '';
      parts.unshift(e.tagName.toLowerCase() + cls);
    }
    return parts.join(' > ');
  };
  // все слои фона снизу вверх под элементом: цвета, градиенты, картинки
  const layers = (el) => {
    const out = [];
    for (let e = el; e; e = e.parentElement) {
      const s = getComputedStyle(e);
      const img = s.backgroundImage;
      const col = parse(s.backgroundColor) || [0, 0, 0, 0];
      if (img && img !== 'none') {
        const stops = [...img.matchAll(/(rgba?\\([^)]+\\)|color\\(srgb [^)]+\\)|#[0-9a-f]{3,8})/gi)].map((m) => parse(m[1])).filter(Boolean);
        if (/url\\(/.test(img)) out.push({ kind: 'image' });
        else if (stops.length) out.push({ kind: 'grad', stops, col });
      }
      if (col[3] > 0) out.push({ kind: 'color', col });
      if (col[3] >= .99 && !(img && img !== 'none')) break;
      // фото и видео внутри общего родителя под текстом (первый экран, плитки)
      if (e !== el && [...e.children].some((c) => /^(IMG|VIDEO|PICTURE)$/.test(c.tagName) || c.querySelector?.(':scope > img, :scope > video, :scope > picture'))) {
        const media = [...e.querySelectorAll('img, video')].find((m) => { const r = m.getBoundingClientRect(), t = el.getBoundingClientRect(); return r.width > 40 && r.left <= t.left + 2 && r.right >= t.right - 2 && r.top <= t.top + 2 && r.bottom >= t.bottom - 2 && !m.contains(el); });
        if (media) { out.push({ kind: 'image' }); break; }
      }
    }
    return out;
  };
  const textEls = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: (n) => n.nodeValue.trim().length > 1 ? 1 : 2 });
  const seen = new Set();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) { const el = n.parentElement; if (el && !seen.has(el)) { seen.add(el); textEls.push(el); } }
  const vis = (el) => {
    // декоративное (aria-hidden и inert: облако отзывов в полумраке, подписи рисунков, спрятанный остров) не проверяем
    if (el.closest('dialog:not([open]), [hidden], [inert], [aria-hidden="true"], template, noscript, script, style, .sr-only, .visually-hidden')) return false;
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    if (r.right < 0 || r.left > innerWidth) return false;
    // спрятанный обрезкой родителя (карусели, свернутые аккордеоны)
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (/(hidden|clip|auto|scroll)/.test(s.overflow + s.overflowX + s.overflowY)) {
        const q = p.getBoundingClientRect();
        if (r.right <= q.left + 1 || r.left >= q.right - 1 || r.bottom <= q.top + 1 || r.top >= q.bottom - 1) return false;
      }
    }
    return true;
  };
  const contrast = [], clipped = [];
  const boxes = [];
  for (const el of textEls) {
    if (!vis(el)) continue;
    const s = getComputedStyle(el);
    const txt = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.nodeValue).join(' ').replace(/\\s+/g, ' ').trim().slice(0, 60);
    const size = parseFloat(s.fontSize), bold = +s.fontWeight >= 600;
    const need = (size >= 24 || (size >= 18.6 && bold)) ? 3 : MIN;
    let op = 1; for (let e = el; e; e = e.parentElement) op *= +getComputedStyle(e).opacity;
    const fg = parse(s.color);
    const ls = layers(el);
    if (fg && op > .05 && !ls.some((l) => l.kind === 'image') && s.webkitTextFillColor !== 'rgba(0, 0, 0, 0)') {
      // фон: снизу черная страница, сверху слои; градиент проверяем по каждой точке
      const bottom = [0, 0, 0, 1];
      let bgs = [bottom];
      for (const l of ls.slice().reverse()) {
        if (l.kind === 'color') bgs = bgs.map((b) => over(l.col, b));
        else if (l.kind === 'grad') { const nb = []; for (const b of bgs) { const b2 = l.col[3] > 0 ? over(l.col, b) : b; for (const st of l.stops) nb.push(over(st, b2)); } bgs = nb.slice(0, 40); }
      }
      let worst = 99, wbg = null;
      for (const b of bgs) { const f = fg[3] < 1 ? over([fg[0], fg[1], fg[2], fg[3] * op], b) : (op < 1 ? over([fg[0], fg[1], fg[2], op], b) : fg); const r = ratio(f, b); if (r < worst) { worst = r; wbg = b; } }
      if (worst < need) contrast.push({ el: name(el), text: txt, ratio: +worst.toFixed(2), need, color: s.color, bg: 'rgb(' + wbg.slice(0, 3).map(Math.round).join(',') + ')', size: Math.round(size) });
    }
    // надпись обрезана: блок с overflow: hidden меньше текста, без многоточия
    if ((/(hidden|clip)/.test(s.overflowX) && el.scrollWidth > el.clientWidth + 2 && s.textOverflow !== 'ellipsis') || (/(hidden|clip)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 3 && !s.webkitLineClamp?.match?.(/\\d/))) clipped.push({ el: name(el), text: txt, sw: el.scrollWidth, cw: el.clientWidth, sh: el.scrollHeight, ch: el.clientHeight });
    // для наложений: прямоугольники строк текста
    const range = document.createRange();
    for (const n of el.childNodes) if (n.nodeType === 3 && n.nodeValue.trim()) { range.selectNodeContents(n); for (const r of range.getClientRects()) if (r.width > 4 && r.height > 4 && r.right > 0 && r.left < innerWidth) { const k = r.height * .2; boxes.push({ el, r: { l: r.left, t: r.top + k + scrollY, rr: r.right, b: r.bottom - k + scrollY }, txt }); } }
  }
  const overlaps = [];
  boxes.sort((a, b) => a.r.t - b.r.t);
  for (let i = 0; i < boxes.length && overlaps.length < 12; i++) {
    const A = boxes[i];
    for (let j = i + 1; j < boxes.length && boxes[j].r.t < A.r.b; j++) {
      const B = boxes[j];
      if (A.el === B.el || A.el.contains(B.el) || B.el.contains(A.el)) continue;
      const w = Math.min(A.r.rr, B.r.rr) - Math.max(A.r.l, B.r.l), h = Math.min(A.r.b, B.r.b) - Math.max(A.r.t, B.r.t);
      if (w <= 2 || h <= 2) continue;
      const small = Math.min((A.r.rr - A.r.l) * (A.r.b - A.r.t), (B.r.rr - B.r.l) * (B.r.b - B.r.t));
      if (w * h < small * .25) continue;
      // текст под фиксированной шапкой или «островом» не считаем
      const fixed = (e) => { for (let p = e; p; p = p.parentElement) { const ps = getComputedStyle(p).position; if (ps === 'fixed' || ps === 'sticky') return true; } return false; };
      if (fixed(A.el) || fixed(B.el)) continue;
      if (overlaps.some((o) => o.ae === A.el || o.be === B.el)) continue;
      overlaps.push({ ae: A.el, be: B.el, a: name(A.el) + ' «' + A.txt.slice(0, 30) + '»', b: name(B.el) + ' «' + B.txt.slice(0, 30) + '»', y: Math.round(A.r.t) });
    }
  }
  const dedupe = (arr, key) => { const m = new Map(); for (const x of arr) { const k = key(x); if (!m.has(k)) m.set(k, { ...x, n: 1 }); else m.get(k).n++; } return [...m.values()]; };
  return {
    scrollW: document.documentElement.scrollWidth, vw: innerWidth,
    contrast: dedupe(contrast, (x) => x.el + x.color + x.bg).slice(0, 25),
    clipped: dedupe(clipped, (x) => x.el).slice(0, 15),
    overlaps: overlaps.map(({ ae, be, ...o }) => o),
  };
})()`;

// прокрутка вниз и обратно: появляются блоки с анимацией и ленивые картинки; ждем только видимые
const warm = `(async () => {
  const h = () => document.documentElement.scrollHeight;
  for (let y = 0; y < h(); y += Math.round(innerHeight * .7)) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)); }
  scrollTo(0, h()); await new Promise((r) => setTimeout(r, 300));
  const imgs = [...document.images].filter((i) => !i.complete && (!i.checkVisibility || i.checkVisibility()) && !i.closest('dialog:not([open]), [hidden]'));
  await Promise.race([Promise.all(imgs.map((i) => new Promise((r) => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); }))), new Promise((r) => setTimeout(r, 8000))]);
  scrollTo(0, 0); await new Promise((r) => setTimeout(r, 900));
  return true;
})()`;

const all = only || await pages(path.join(root, 'store'));
// --part 2/4: каждая четвертая страница начиная со второй; четыре части идут параллельно (audit-all.sh)
const [part, parts] = String(opt.part || '1/1').split('/').map(Number);
const list = all.filter((_, i) => i % parts === part - 1);
const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('время вышло: ' + what)), ms))]);
let total = 0;

for (const width of widths) {
  const mobile = width < 900;
  let b = await launch({ width, height: mobile ? 740 : 900, dpr: 1, mobile });
  console.log(`\n===== ширина ${width} =====`);
  for (const p of list) {
    b.log.console.length = 0; b.log.network.length = 0;
    const issues = [];
    try {
      await withTimeout(b.goto(base + p), 35000, 'загрузка');
      await withTimeout(b.evaluate(warm), 25000, 'прокрутка');
      const f = await withTimeout(b.evaluate(pageFacts), 10000, 'факты');
      // контраст и наложения проверяем по всей высоте: блоки, которые появляются при прокрутке, уже показаны
      const q = await withTimeout(b.evaluate(probe(minRatio)), 20000, 'проверка');
      if (q.scrollW > q.vw + 1) issues.push(`горизонтальная прокрутка: ${q.scrollW} > ${q.vw}`);
      for (const o of f.overflowX) issues.push('вылезает: ' + o);
      for (const i of f.brokenImages) issues.push('битая картинка: ' + i);
      for (const c of q.contrast) issues.push(`плохо читается ${c.ratio}:1 (нужно ${c.need}): ${c.el} «${c.text}» ${c.color} на ${c.bg}, ${c.size}px${c.n > 1 ? ' ×' + c.n : ''}`);
      for (const c of q.clipped) issues.push(`обрезано: ${c.el} «${c.text}» ${c.sw}/${c.cw} × ${c.sh}/${c.ch}${c.n > 1 ? ' ×' + c.n : ''}`);
      for (const o of q.overlaps) issues.push(`наложение y=${o.y}: ${o.a} / ${o.b}`);
      for (const c of b.log.console) issues.push('консоль: ' + c);
      for (const n of b.log.network) issues.push('сеть: ' + n);
    } catch (e) {
      issues.push('ошибка проверки: ' + e.message);
      await b.close().catch(() => {});
      b = await launch({ width, height: mobile ? 740 : 900, dpr: 1, mobile });
    }
    total += issues.length;
    console.log(issues.length ? `\n${p}\n  ` + issues.join('\n  ') : `${p}  чисто`);
    process.stderr.write(`${width} ${p} ${issues.length}\n`);
  }
  await b.close();
}
console.log(`\nвсего замечаний: ${total}`);
process.exit(0); // каналы закрытого Chrome иногда держат процесс, и параллельный запуск ждал бы их вечно
