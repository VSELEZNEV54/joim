#!/usr/bin/env node
// Анимированные схемы статей: src/data/flows.mjs → src/partials/flow-<id>.html.
//   node scripts/flows.mjs         все схемы
//   node scripts/flows.mjs booster одна схема
// Partial'ы руками не правим: меняем данные или этот файл и запускаем скрипт, потом node build.mjs.
// У каждой схемы два рисунка: широкий (720 по ширине) и высокий для телефона (360), подписи читаются и на 320 px.
// Включает шаги по очереди store/assets/js/pages/content.js, вид задает store/assets/css/pages/article.css.
// data-s шаг, на котором деталь загорается; data-o шаг, на котором гаснет; data-f шаг, на котором кольцо устройства полное.
import { readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FLOWS } from '../src/data/flows.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'src/partials');
const r = (n) => Math.round(n * 10) / 10;

/* ---------- текст ---------- */
const SHORT = 'а|б|без|в|во|вы|да|для|до|за|и|из|или|к|как|на|над|не|ни|но|о|об|от|по|под|при|про|с|со|то|у|что|это';
const typo = (s) => {
  let t = String(s);
  for (let i = 0; i < 2; i++) t = t.replace(new RegExp(`(^|[\\s(«]|&nbsp;)(${SHORT}) (?=\\S)`, 'gi'), '$1$2&nbsp;');
  return t.replace(/(\d) (?=(?:минут|секунд|часов|часа|км|л|В|А|бар|°C|см|мм)(?![а-я]))/g, '$1&nbsp;').replace(/(\d) (?=\d{3})/g, '$1&nbsp;')
    .replace(/\b(ES-(?:19|29|55|99|2)|PVC-[178]|Type-C)(?!\d)/g, '<span class="nowrap">$1</span>');
};
const svgText = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');

/* ---------- значки 24 × 24, линией ---------- */
const I = {
  battery: '<path d="M3 8h18v11H3zM6 8V5.5h3V8M15 8V5.5h3V8M6.2 13.5h3.6M14.2 13.5h3.6M16 11.7v3.6"/>',
  engine: '<path d="M8 8h6l2 2.5h2V13h2v-2.5h1.5V18H20v-2.5h-2V18l-2 2H9l-3-3H4.5V19H3v-7h1.5v2H6v-4zM11 8V5M8.5 5h5"/>',
  key: '<circle cx="8" cy="9" r="4.5"/><path d="M11.3 12.2 20 21v-3.5h-2.5V15H15M7 8h.01"/>',
  socket: '<circle cx="12" cy="12" r="9"/><circle cx="8.8" cy="12" r="1"/><circle cx="15.2" cy="12" r="1"/>',
  plug: '<path d="M9 8V3M15 8V3M6 8h12v4a6 6 0 0 1-12 0zM12 18v4"/>',
  charger: '<rect x="3.5" y="7" width="17" height="11" rx="2"/><path d="M7 11h5M7 14h3M16 12.5h.01M8 7V4M16 7V4"/>',
  bolt: '<path d="M13 2.5 5.5 13.5H11L10 21.5l8-11.5h-5.5z"/>',
  thermo: '<path d="M10 5a2 2 0 0 1 4 0v8.8a4 4 0 1 1-4 0zM12 10v7"/>',
  home: '<path d="M3 11.5 12 4l9 7.5M5.5 9.5V20h13V9.5M10 20v-5.5h4V20"/>',
  snow: '<path d="M12 2.5v19M3.8 7.2l16.4 9.6M20.2 7.2 3.8 16.8M12 6 9.8 3.8M12 6l2.2-2.2M12 18l-2.2 2.2M12 18l2.2 2.2"/>',
  road: '<path d="M8.5 3 4 21M15.5 3 20 21M12 4v3M12 10.5v3M12 17v3"/>',
  drop: '<path d="M12 3s6.3 6.9 6.3 11.4a6.3 6.3 0 0 1-12.6 0C5.7 9.9 12 3 12 3zM9 14.5a3 3 0 0 0 3 3"/>',
  hand: '<path d="M7.5 21v-5.5L4.3 11.8a1.5 1.5 0 0 1 2.3-1.9l1.9 2V5.3a1.5 1.5 0 0 1 3 0V10 4a1.5 1.5 0 0 1 3 0v6-4.2a1.5 1.5 0 0 1 3 0V11 8.5a1.3 1.3 0 0 1 2.5 0V15l-2 3v3z"/>',
  brush: '<path d="M4.5 13.5h15V17h-15zM6.5 17v4M10.2 17v4M13.8 17v4M17.5 17v4M10 13.5V5a2 2 0 0 1 4 0v8.5"/>',
  vac: '<path d="M2.5 18 5 11.5h9.5A5.5 5.5 0 0 1 20 17v2H8.5L6 17.2zM11 11.5V8a3 3 0 0 1 3-3h4M15.5 15h.01"/>',
  nozzle: '<path d="M9 3h6v7H9zM9 10 5 21h14l-4-11M8 17h8"/>',
  cyclone: '<path d="M4 5h16M5.8 9h12.4M8 13h8M10 17h4M11.5 21h1"/>',
  filter: '<rect x="5" y="3.5" width="14" height="17" rx="2"/><path d="M8.5 3.5v17M12 3.5v17M15.5 3.5v17"/>',
  hepa: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M6.5 16V8l3 8V8l3 8V8l3 8V8l2 8"/>',
  air: '<path d="M3 9h11a3 3 0 1 0-3-3M3 13h15a3 3 0 1 1-3 3M3 17h7"/>',
  airoff: '<path d="M3 9h11a3 3 0 1 0-3-3M3 13h15a3 3 0 1 1-3 3M3 17h7M4 21 20 3"/>',
  cloth: '<path d="M4 6.5c2.7-2 5.3 2 8 0s5.3 2 8 0v11c-2.7 2-5.3-2-8 0s-5.3-2-8 0zM8 10v5M16 10v5"/>',
  mat: '<rect x="5" y="3" width="14" height="18" rx="2.5"/><path d="M9 7.5h.01M12 7.5h.01M15 7.5h.01M9 12h.01M12 12h.01M15 12h.01M9 16.5h.01M12 16.5h.01M15 16.5h.01"/>',
  cross: '<path d="M4 8h16M4 12h16M4 16h16M8 4v16M12 4v16M16 4v16"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="m8 12.3 2.8 2.8L16 9.5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  fuel: '<path d="M5 21V5.5A1.5 1.5 0 0 1 6.5 4h6A1.5 1.5 0 0 1 14 5.5V21M3.5 21h12M5 11h9M14 8.5h2.5L19 11v6.5a1.5 1.5 0 0 1-3 0V14h-2"/>',
  volume: '<path d="M5 6c0-1.7 3.1-3 7-3s7 1.3 7 3v12c0 1.7-3.1 3-7 3s-7-1.3-7-3zM5 6c0 1.7 3.1 3 7 3s7-1.3 7-3M5 13c0 1.7 3.1 3 7 3s7-1.3 7-3"/>',
  wrench: '<path d="M20.5 7.5a4.5 4.5 0 0 1-6.2 5.2L7.8 19.2a2 2 0 0 1-2.9-2.9l6.5-6.5a4.5 4.5 0 0 1 5.2-6.2L14 6.2l.6 3.2 3.2.6z"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  gauge: '<path d="M4 17a8.5 8.5 0 1 1 16 0M12 16l-3.5-6M7 13h.01M12 7.5h.01M17 13h.01"/>',
  wheel: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.3"/><path d="M3.2 10.5c5-1.5 12.6-1.5 17.6 0M12 14.3V21"/>',
  panel: '<path d="M3 17a9 9 0 0 1 18 0zM12 17l3.5-5M6.5 13h.01M12 10h.01M17.5 13h.01"/>',
};

/* ---------- детали рисунка ---------- */
const at = (s, o, f) => `data-s="${s}"${o ? ` data-o="${o}"` : ''}${f ? ` data-f="${f}"` : ''}`;
const lines = (label, y, cls, step) => (Array.isArray(label) ? label : [label]).map((t, i) => `<text class="${cls}" y="${r(y + i * step)}">${svgText(t)}</text>`).join('');

// плитка со значком и подписью, x и y это центр
function tile({ x, y, w = 128, h = 128, icon, label, note, s = 1, o, row, kind = '' }, tall) {
  const fs = tall ? 15 : 18, ns = tall ? 13 : 15, k = row ? 1.35 : 1.6;
  const labels = [].concat(label || []), notes = [].concat(note || []);
  let inner;
  if (row) {
    const th = labels.length * (fs + 3) + notes.length * (ns + 3);
    const tx = -w / 2 + (tall ? 62 : 56);
    let y0 = -th / 2 + fs - 1;
    inner = `<g class="f-ico" transform="translate(${r(-w / 2 + (tall ? 16 : 13))} ${r(-12 * k)}) scale(${k})">${I[icon]}</g><g class="f-left" transform="translate(${r(tx)} 0)">`
      + lines(labels, y0, 'f-label', fs + 3) + lines(notes, y0 + labels.length * (fs + 3), 'f-note', ns + 3) + '</g>';
  } else {
    const th = 24 * k + 10 + labels.length * (fs + 3) + notes.length * (ns + 3), y0 = -th / 2;
    inner = `<g class="f-ico" transform="translate(${r(-12 * k)} ${r(y0)}) scale(${k})">${I[icon]}</g>`
      + lines(labels, y0 + 24 * k + 10 + fs - 3, 'f-label', fs + 3) + lines(notes, y0 + 24 * k + 10 + labels.length * (fs + 3) + ns - 1, 'f-note', ns + 3);
  }
  return `<g class="f-tile${kind ? ` f-tile--${kind}` : ''}" ${at(s, o)} transform="translate(${r(x)} ${r(y)})"><ellipse class="f-halo" rx="${r(w * .82)}" ry="${r(h * .82)}" fill="url(#fl-glow)"/>`
    + `<rect class="f-box" x="${r(-w / 2)}" y="${r(-h / 2)}" width="${w}" height="${h}" rx="18" fill="url(#fl-tile)"/>${inner}</g>`;
}

// круглый узел со знаком JOIM: само устройство. f: шаг, на котором кольцо замыкается (устройство включено)
function node({ x, y, rad = 54, label, note, s = 1, f, ly }, tall) {
  const ring = rad + 12, m = rad * .92, fs = tall ? 15 : 18;
  const y0 = ly ?? ring + 28;
  return `<g class="f-node" ${at(s, 0, f)} transform="translate(${x} ${y})"><circle class="f-halo" r="${r(ring * 1.9)}" fill="url(#fl-glow)"/>`
    + `<circle class="f-track" r="${ring}"/><circle class="f-arc" r="${ring}" pathLength="1"/><circle class="f-disc" r="${rad}" fill="url(#fl-tile)"/>`
    + `<svg class="f-mark" x="${r(-m / 2)}" y="${r(-m / 2)}" width="${r(m)}" height="${r(m)}" viewBox="0 0 100 100"><use href="#i-mark" width="100" height="100"/></svg>`
    + (label ? lines(label, y0, 'f-label', fs + 3) : '') + (note ? lines(note, y0 + [].concat(label).length * (fs + 3) - 1, 'f-note', 18) : '') + '</g>';
}

// аккумулятор с клеммами: px и mx смещения плюса и минуса от центра
function battery({ x, y, w = 200, h = 130, px = -55, mx = 55, label, note, s = 1, sp = 2, sm = 3, o, bars }, tall) {
  const top = -h / 2;
  const post = (dx, sign, st) => `<g class="f-post f-post--${sign === '+' ? 'plus' : 'minus'}" ${at(st, o)}><circle class="f-halo" cx="${dx}" cy="${top - 8}" r="34" fill="url(#fl-glow)"/><rect x="${dx - 17}" y="${top - 15}" width="34" height="16" rx="4"/><text class="f-sign" x="${dx}" y="${top + 32}">${sign}</text></g>`;
  const lv = bars ? `<g class="f-bars" ${at(bars)}>${[0, 1, 2, 3, 4].map((i) => `<rect x="${r(-w / 2 + 22 + i * ((w - 44) / 5))}" y="${r(h / 2 - 30)}" width="${r((w - 44) / 5 - 6)}" height="12" rx="3" style="--i:${i}"/>`).join('')}</g>` : '';
  const y0 = bars ? 6 : 28;
  return `<g class="f-tile f-tile--bat" ${at(s)} transform="translate(${x} ${y})"><ellipse class="f-halo" rx="${r(w * .75)}" ry="${r(h * .9)}" fill="url(#fl-glow)"/><rect class="f-box" x="${-w / 2}" y="${top}" width="${w}" height="${h}" rx="16" fill="url(#fl-tile)"/><path class="f-thin" d="M${-w / 2} ${top + 42}H${w / 2}"/>`
    + lines(label, y0, 'f-label', 18) + (note ? lines(note, y0 + 19, 'f-note', 16) : '') + lv + '</g>'
    + `<g transform="translate(${x} ${y})">${post(px, '+', sp)}${post(mx, '−', sm)}</g>`;
}

// кабель: kind plus (красный), minus (черный со светлой кромкой), flow (ток, воздух, путь: зеленый)
const cable = (d, { s = 1, o, kind = 'flow' } = {}) => `<g class="f-cable f-cable--${kind}" ${at(s, o)}><path class="f-base" d="${d}"/>${kind === 'minus' ? `<path class="f-rim" pathLength="1" d="${d}"/>` : `<path class="f-blur" pathLength="1" d="${d}"/>`}<path class="f-line" pathLength="1" d="${d}"/><path class="f-spark" pathLength="1" d="${d}"/></g>`;
const num = (x, y, n, s = n) => `<g class="f-num" ${at(s)} transform="translate(${r(x)} ${r(y)})"><circle r="13"/><text y="4.8">${n}</text></g>`;
const plugIn = (x, y, s, o, label) => `<g class="f-plug" ${at(s, o)} transform="translate(${x} ${y})"><rect x="-44" y="-17" width="88" height="34" rx="10" fill="url(#fl-tile)"/><circle cx="-31" cy="0" r="4"/><text class="f-note" x="8" y="4.5">${svgText(label)}</text></g>`;
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const pill = (x, y, t, s) => `<g class="f-pill" ${at(s)} transform="translate(${x} ${y})"><rect x="-48" y="-15" width="96" height="30" rx="15"/><text y="5">${t}</text></g>`;
// делит кривую Безье пополам: провод прикуривания подключают с двух концов
function halves(p0, p1, p2, p3) {
  const a = mid(p0, p1), b = mid(p1, p2), c = mid(p2, p3), d = mid(a, b), e = mid(b, c), m = mid(d, e);
  const q = (...p) => `M${p[0].map(r).join(' ')}C${p.slice(1).map((x) => x.map(r).join(' ')).join(' ')}`;
  return [q(p0, a, d, m), q(m, e, c, p3)];
}

/* ---------- сцены: каждая возвращает [ширина, высота, содержимое] ---------- */
const SCENES = {
  booster(f, tall) {
    if (!tall) return [720, 400,
      cable('M108 86C108 -8 330 -8 330 146', { s: 2, o: 6, kind: 'plus' }) + cable('M148 86C156 34 450 6 450 146', { s: 3, o: 6, kind: 'minus' })
      + cable('M128 120V150', { s: 1, o: 6 }) + cable('M498 232H566', { s: 5 })
      + plugIn(128, 103, 1, 6, 'клеммы') + node({ x: 128, y: 216, label: ['Пусковое', 'устройство'], s: 1, f: 4 })
      + battery({ x: 390, y: 232, w: 212, h: 142, px: -60, mx: 60, label: 'Аккумулятор', note: '12 В, под капотом', s: 2, o: 6 })
      + tile({ x: 634, y: 232, w: 134, h: 142, icon: 'engine', label: ['Стартер', 'и мотор'], s: 5 })
      + num(64, 103, 1) + num(290, 132, 2) + num(490, 132, 3) + num(196, 168, 4) + num(532, 208, 5)];
    return [360, 520,
      cable('M196 120C196 190 122 170 122 236', { s: 2, o: 6, kind: 'plus' }) + cable('M240 120C240 180 238 180 238 236', { s: 3, o: 6, kind: 'minus' })
      + cable('M164 103H176', { s: 1, o: 6 }) + cable('M180 386V412', { s: 5 })
      + plugIn(219, 103, 1, 6, 'клеммы') + node({ x: 98, y: 103, label: 'Пусковое устройство', s: 1, f: 4, ly: -80 }, 1)
      + battery({ x: 180, y: 318, w: 240, h: 136, px: -58, mx: 58, label: 'Аккумулятор', note: '12 В, под капотом', s: 2, o: 6 }, 1)
      + tile({ x: 180, y: 464, w: 240, h: 88, row: 1, icon: 'engine', label: 'Стартер и мотор', note: 'ток идет сюда', s: 5 }, 1)
      + num(284, 103, 1) + num(88, 222, 2) + num(272, 222, 3) + num(44, 150, 4) + num(208, 399, 5)];
  },
  jump(f, tall) {
    if (!tall) {
      const [a, b] = halves([112, 116], [112, 4], [490, 4], [490, 116]);
      return [720, 420,
        cable(a, { s: 1, o: 6, kind: 'plus' }) + cable(b, { s: 2, o: 6, kind: 'plus' })
        + cable('M610 116C700 20 734 330 560 350', { s: 3, o: 6, kind: 'minus' }) + cable('M560 350C460 362 360 352 282 352', { s: 4, o: 6, kind: 'minus' })
        + battery({ x: 172, y: 196, w: 216, h: 130, px: -60, mx: 60, label: 'Ваша машина', note: 'аккумулятор сел', s: 1, sp: 1, sm: 99, o: 6 })
        + battery({ x: 550, y: 196, w: 216, h: 130, px: -60, mx: 60, label: 'Машина-донор', note: 'исправный, 12 В', s: 2, sp: 2, sm: 3, o: 6 })
        + tile({ x: 172, y: 352, w: 216, h: 82, row: 1, icon: 'engine', label: 'Металл мотора', note: 'вашей машины', s: 4 })
        + pill(361, 196, '3–5 минут', 5) + num(74, 104, 1) + num(452, 104, 2) + num(572, 104, 3) + num(312, 330, 4)];
    }
    return [360, 560,
      cable('M118 292C118 236 18 270 18 176', { s: 1, o: 6, kind: 'plus' }) + cable('M18 176C18 40 118 -10 118 60', { s: 2, o: 6, kind: 'plus' })
      + cable('M242 60C242 -14 344 20 344 190', { s: 3, o: 6, kind: 'minus' }) + cable('M344 190C344 330 356 496 292 498', { s: 4, o: 6, kind: 'minus' })
      + battery({ x: 180, y: 140, w: 230, h: 130, px: -62, mx: 62, label: 'Машина-донор', note: 'исправный, 12 В', s: 2, sp: 2, sm: 3, o: 6 }, 1)
      + battery({ x: 180, y: 372, w: 230, h: 130, px: -62, mx: 62, label: 'Ваша машина', note: 'аккумулятор сел', s: 1, sp: 1, sm: 99, o: 6 }, 1)
      + tile({ x: 180, y: 498, w: 230, h: 76, row: 1, icon: 'engine', label: 'Металл мотора', note: 'вашей машины', s: 4 }, 1)
      + pill(180, 244, '3–5 минут', 5) + num(152, 280, 1) + num(152, 48, 2) + num(208, 48, 3) + num(318, 460, 4)];
  },
  charge(f, tall) {
    if (!tall) return [720, 330,
      cable('M332 165C356 165 380 165 416 165', { s: 3 }) + cable('M148 165H208', { s: 4 }) + cable('M530 122C552 98 570 88 590 84', { s: 0, o: 2 })
      + tile({ x: 86, y: 165, w: 122, h: 122, icon: 'socket', label: 'Розетка', s: 4 }) + tile({ x: 270, y: 165, w: 122, h: 122, icon: 'charger', label: 'Адаптер', s: 3 })
      + node({ x: 482, y: 165, label: ['Пусковое', 'устройство'], s: 1, f: 5 }) + plugIn(630, 78, 0, 2, 'клеммы')
      + tile({ x: 638, y: 236, w: 132, h: 100, icon: 'thermo', label: 'Тепло', note: 'комнатная', s: 1 })
      + num(588, 176, 1) + num(686, 78, 2) + num(374, 142, 3) + num(178, 142, 4) + num(538, 102, 5)];
    return [360, 500,
      cable('M145 72H215', { s: 4 }) + cable('M280 130C280 196 270 214 238 226', { s: 3 }) + cable('M228 300C248 330 262 344 268 372', { s: 0, o: 2 })
      + tile({ x: 82, y: 72, w: 122, h: 112, icon: 'socket', label: 'Розетка', s: 4 }, 1) + tile({ x: 278, y: 72, w: 122, h: 112, icon: 'charger', label: 'Адаптер', s: 3 }, 1)
      + node({ x: 180, y: 254, s: 1, f: 5 }, 1) + plugIn(278, 392, 0, 2, 'клеммы')
      + tile({ x: 88, y: 420, w: 136, h: 104, icon: 'thermo', label: 'Тепло', note: 'комнатная', s: 1 }, 1)
      + num(40, 352, 1) + num(278, 432, 2) + num(308, 168, 3) + num(180, 50, 4) + num(126, 200, 5)];
  },
  tire(f, tall) {
    const wheel = (x, y, R) => `<g class="f-wheel" ${at(3)} transform="translate(${x} ${y})"><circle class="f-halo" r="${R * 1.4}" fill="url(#fl-glow)"/><g class="f-tyre"><circle class="f-box" r="${R}" fill="url(#fl-tile)"/><circle class="f-thin" r="${R - 8}"/><circle class="f-thin" r="${r(R * .68)}"/></g><circle class="f-box" r="${r(R * .6)}" fill="url(#fl-tile)"/>${[0, 72, 144, 216, 288].map((a) => `<path class="f-spoke" transform="rotate(${a})" d="M-6 -14 -9 ${r(-R * .55)}M6 -14 9 ${r(-R * .55)}"/>`).join('')}<circle class="f-box" r="14" fill="url(#fl-tile)"/></g>`;
    const gauge = (x, y, t) => `<g class="f-tile f-gauge" ${at(1)} transform="translate(${x} ${y})"><ellipse class="f-halo" rx="110" ry="110" fill="url(#fl-glow)"/><rect class="f-box" x="-70" y="-74" width="140" height="148" rx="18" fill="url(#fl-tile)"/><path class="f-scale" d="M-42 8A42 42 0 1 1 42 8"/><path class="f-norm" d="M12.5 -38A42 42 0 0 1 38 -18"/><g class="f-needle" ${at(3)}><path d="M0 6V-28"/><circle cy="6" r="4.5"/></g><text class="f-label" y="${t ? 40 : 40}">Норма</text><text class="f-note" y="58">табличка двери</text></g>`;
    if (!tall) return [720, 350,
      cable('M182 190C240 262 262 262 311 226', { s: 2, o: 4 }) + cable('M482 158H552', { s: 1 })
      + node({ x: 120, y: 150, label: 'JOIM', note: 'с компрессором', s: 2, f: 3 }) + wheel(380, 165, 104) + gauge(626, 158)
      + `<circle class="f-valve" ${at(2)} cx="313" cy="224" r="7"/>` + num(626, 66, 1) + num(236, 264, 2) + num(186, 96, 3) + num(300, 262, 4)];
    return [360, 520,
      cable('M96 178C96 232 82 264 118 296', { s: 2, o: 4 }) + cable('M262 178C262 214 252 244 240 278', { s: 1 })
      + node({ x: 96, y: 112, label: 'JOIM', note: 'с компрессором', s: 2, f: 3, ly: -92 }, 1) + wheel(190, 370, 104) + gauge(266, 104, 1)
      + `<circle class="f-valve" ${at(2)} cx="121" cy="298" r="7"/>` + num(334, 40, 1) + num(66, 240, 2) + num(150, 164, 3) + num(82, 312, 4)];
  },
  compare(f, tall) {
    if (!tall) return [720, 440,
      cable('M146 110H262', { s: 1 }) + cable('M398 110H514', { s: 2 }) + cable('M146 330H262', { s: 3 }) + cable('M398 330H514', { s: 4 })
      + node({ x: 86, y: 100, rad: 44, label: 'Пусковое', s: 1, f: 2, ly: 86 }) + tile({ x: 330, y: 110, w: 134, h: 130, icon: 'key', label: 'Стартер', note: 'получает ток', s: 1 }) + tile({ x: 584, y: 110, w: 138, h: 130, icon: 'engine', label: 'Мотор', note: 'можно ехать', s: 2 })
      + tile({ x: 86, y: 330, w: 122, h: 130, icon: 'socket', label: 'Розетка', note: '220 В', s: 3 }) + tile({ x: 330, y: 330, w: 134, h: 130, icon: 'charger', label: 'Зарядное', note: 'малый ток', s: 3 })
      + battery({ x: 584, y: 336, w: 138, h: 118, px: -36, mx: 36, label: 'Аккумулятор', s: 4, sp: 4, sm: 4, bars: 4 })
      + pill(456, 84, 'минуты', 2) + pill(456, 304, 'часы', 4) + `<path class="f-split" d="M20 220H700"/>`];
    return [360, 600,
      cable('M150 100H206', { s: 1 }) + cable('M272 166V206', { s: 2 }) + cable('M150 400H206', { s: 3 }) + cable('M272 466V500', { s: 4 })
      + node({ x: 86, y: 92, rad: 44, label: 'Пусковое', s: 1, f: 2, ly: 84 }, 1) + tile({ x: 272, y: 100, w: 132, h: 124, icon: 'key', label: 'Стартер', note: 'получает ток', s: 1 }, 1)
      + tile({ x: 230, y: 246, w: 216, h: 72, row: 1, icon: 'engine', label: 'Мотор', note: 'можно ехать', s: 2 }, 1) + pill(66, 246, 'минуты', 2)
      + `<path class="f-split" d="M10 308H350"/>`
      + tile({ x: 82, y: 400, w: 132, h: 124, icon: 'socket', label: 'Розетка', note: '220 В', s: 3 }, 1) + tile({ x: 272, y: 400, w: 132, h: 124, icon: 'charger', label: 'Зарядное', note: 'малый ток', s: 3 }, 1)
      + tile({ x: 230, y: 540, w: 216, h: 72, row: 1, icon: 'battery', label: 'Аккумулятор', note: 'полный заряд', s: 4 }, 1) + pill(66, 540, 'часы', 4)];
  },
  // три входа → устройство → выходы (как связка «узел и плитки»)
  hub({ inputs, outputs, nodeLabel, full }, tall) {
    const n = inputs.length;
    if (!tall) {
      const H = 420, ys = outputs.length === 2 ? [118, 302] : [82, 210, 338], iy = [82, 210, 338];
      return [720, H,
        inputs.map((t, i) => cable(iy[i] === 210 ? 'M222 210H290' : `M222 ${iy[i]}C264 ${iy[i]} 258 ${iy[i] < 210 ? 178 : 242} 298 ${iy[i] < 210 ? 184 : 236}`, { s: t.s ?? i + 1 })).join('')
        + outputs.map((t, i) => cable(ys[i] === 210 ? 'M430 210H498' : `M422 ${ys[i] < 210 ? 184 : 236}C462 ${ys[i] < 210 ? 178 : 242} 456 ${ys[i]} 498 ${ys[i]}`, { s: t.s })).join('')
        + node({ x: 360, y: 210, label: nodeLabel, s: 1, f: full })
        + inputs.map((t, i) => tile({ x: 116, y: iy[i], w: 212, h: 92, row: 1, s: i + 1, ...t })).join('') + outputs.map((t, i) => tile({ x: 604, y: ys[i], w: 212, h: 110, row: 1, ...t })).join('')
        + inputs.map((t, i) => num(222, iy[i] - 46, i + 1, t.s ?? i + 1)).join('') + outputs.map((t, i) => num(708, ys[i] - 55, t.s)).join('')];
    }
    const xs = [62, 180, 298], oh = 78;
    return [360, 372 + outputs.length * (oh + 14),
      inputs.map((t, i) => cable(i === 1 ? 'M180 124V166' : `M${xs[i]} 124C${xs[i]} 172 ${i ? 262 : 98} 178 ${i ? 232 : 128} 194`, { s: t.s ?? i + 1 })).join('')
      + cable(`M180 304V${352}`, { s: outputs[0].s })
      + node({ x: 180, y: 234, s: 1, f: full }, 1)
      + inputs.map((t, i) => tile({ x: xs[i], y: 68, w: 110, h: 112, s: i + 1, ...t, label: t.short || t.label, note: undefined }, 1)).join('')
      + outputs.map((t, i) => tile({ x: 180, y: 392 + i * (oh + 14), w: 336, h: oh, row: 1, ...t }, 1)).join('')
      + inputs.map((t, i) => num(xs[i] + 40, 20, i + 1, t.s ?? i + 1)).join('') + outputs.map((t, i) => num(334, 392 + i * (oh + 14) - oh / 2, t.s)).join('')];
  },
  // цепочка действий: плитки волной, между ними бежит свет
  chain({ items }, tall) {
    const n = items.length;
    const part = (t, x, y, w, h, i) => (t.node ? node({ x, y: tall ? y - 8 : y, rad: tall ? 38 : 44, label: t.label, s: i + 1, f: i + 1, ly: tall ? 68 : 78 }, tall) : tile({ x, y, w, h, s: i + 1, ...t }, tall));
    if (!tall) {
      const w = n > 4 ? 122 : 156, h = 136, x0 = w / 2 + 10, dx = (720 - 2 * x0) / (n - 1), X = (i) => x0 + i * dx, Y = (i) => (i % 2 ? 216 : 116);
      const edge = (i) => (items[i].node ? 58 : w / 2);
      return [720, 332, items.slice(1).map((_, i) => { const a = X(i) + edge(i), b = X(i + 1) - edge(i + 1), m = (a + b) / 2; return cable(`M${r(a)} ${Y(i)}C${r(m + 12)} ${Y(i)} ${r(m - 12)} ${Y(i + 1)} ${r(b)} ${Y(i + 1)}`, { s: i + 2 }); }).join('')
        + items.map((t, i) => part(t, X(i), Y(i), w, h, i)).join('') + items.map((t, i) => num(X(i) - (t.node ? 44 : w / 2), Y(i) - (t.node ? 44 : h / 2), i + 1)).join('')];
    }
    const w = 146, h = 122, X = (i) => (i % 2 ? 276 : 84), Y = (i) => 76 + i * 96;
    return [360, Y(n - 1) + h / 2 + 14, items.slice(1).map((_, i) => { const s = i % 2 ? -1 : 1, a = X(i) + s * (items[i].node ? 50 : w / 2); return cable(`M${a} ${Y(i) - 6}C${a + s * 46} ${Y(i) - 6} ${X(i + 1)} ${Y(i) - 4} ${X(i + 1)} ${Y(i + 1) - (items[i + 1].node ? 58 : h / 2)}`, { s: i + 2 }); }).join('')
      + items.map((t, i) => part(t, X(i), Y(i), w, h, i)).join('') + items.map((t, i) => num(X(i) + (i % 2 ? 1 : -1) * (t.node ? 44 : w / 2 - 4), Y(i) - (t.node ? 48 : h / 2 - 2), i + 1)).join('')];
  },
  // машина сверху: точки в координатах широкого рисунка, нос слева
  car({ points }, tall) {
    const body = `<path class="f-car" d="M88 170C88 104 104 76 150 66L300 56H474L592 64C630 70 642 112 642 170S630 270 592 276L474 284H300L150 274C104 264 88 236 88 170Z"/>`
      + '<path class="f-glass" d="M236 80C216 122 216 218 236 260L286 242C274 198 274 142 286 98ZM560 88C570 130 570 210 560 252L526 236C532 198 532 142 526 104ZM298 88 516 95 508 76 308 70ZM298 252 516 245 508 264 308 270Z"/>'
      + '<path class="f-thin" d="M112 132C150 118 190 110 226 104M112 208C150 222 190 230 226 236M254 60 246 40 264 38 272 58M254 280 246 300 264 302 272 282"/>'
      + '<path class="f-tyres" d="M150 62V50H212V58M150 278V290H212V282M530 58V48H592V63M530 282V292H592V277"/>'
      + '<rect class="f-seat" x="330" y="104" width="62" height="54" rx="14"/><rect class="f-seat" x="330" y="182" width="62" height="54" rx="14"/><path class="f-seat" d="M384 108v46M384 186v46"/><rect class="f-seat" x="440" y="102" width="64" height="136" rx="16"/><path class="f-seat" d="M494 106v128M442 147h50M442 193h50"/><circle class="f-seat" cx="308" cy="209" r="15"/><path class="f-seat" d="M334 166h54v8h-54z"/>'
      + '<rect class="f-seat" x="140" y="112" width="46" height="30" rx="4"/><path class="f-seat" d="M148 112v-5h8v5M170 112v-5h8v5M150 127h7M170 127h7M173.5 123.5v7"/><path class="f-seat" d="M584 118v104"/>';
    const route = (pts) => pts.slice(1).map((b, i) => { const a = pts[i], m = mid(a, b), dx = b[0] - a[0], dy = b[1] - a[1], k = .16; return cable(`M${a.map(r).join(' ')}Q${r(m[0] - dy * k)} ${r(m[1] + dx * k)} ${b.map(r).join(' ')}`, { s: i + 2 }); }).join('');
    const pt = ([x, y], i) => `<g class="f-pt" ${at(i + 1)} transform="translate(${r(x)} ${r(y)})"><circle class="f-halo" r="46" fill="url(#fl-glow)"/><circle class="f-ping" r="15"/><circle class="f-dot" r="15"/><text y="5.4">${i + 1}</text></g>`;
    if (!tall) return [720, 340, body + route(points) + points.map(pt).join('')];
    const k = .84, T = ([x, y]) => [180 - (y - 170) * k, 262 + (x - 365) * k], p = points.map(T);
    return [360, 520, `<g transform="translate(180 262) scale(${k}) rotate(90) translate(-365 -170)">${body}</g>${route(p)}${p.map(pt).join('')}`];
  },
};

/* ---------- сборка partial ---------- */
const defs = `<defs><linearGradient id="fl-tile" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1F221F"/><stop offset="1" stop-color="#0B0C0B"/></linearGradient><radialGradient id="fl-glow"><stop offset="0" stop-color="#A6FF00" stop-opacity=".42"/><stop offset=".55" stop-color="#A6FF00" stop-opacity=".12"/><stop offset="1" stop-color="#A6FF00" stop-opacity="0"/></radialGradient></defs>`;
// начальный вид без скрипта и при отключенной анимации: состояние на шаге rest
const rest = (svg, k) => svg.replace(/class="([^"]*)" data-s="(\d+)"(?: data-o="(\d+)")?(?: data-f="(\d+)")?/g, (m, c, s, o, f) => (k >= s && !(o && k >= o) ? m.replace(c, `${c} is-on${f && k >= f ? ' is-full' : ''}`) : m));

function flowHtml(f) {
  const n = f.steps.length, k = f.rest || n;
  const draw = (tall) => { const [w, h, body] = SCENES[f.scene](f, tall); return `<svg class="flow__svg flow__svg--${tall ? 'tall' : 'wide'}" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" focusable="false">${defs}${rest(body, k)}</svg>`; };
  const steps = f.steps.map(([b, p]) => `    <li class="flow__step is-done"><button class="flow__btn" type="button"><b>${typo(b)}</b>${p ? `<span>${typo(p)}</span>` : ''}</button></li>`).join('\n');
  return `<!-- Схема собрана скриптом scripts/flows.mjs из src/data/flows.mjs, руками не правим -->
<figure class="flow flow--${f.scene}" data-flow data-rest="${k}">
  <figcaption class="flow__head"><span class="flow__title">${typo(f.title)}</span><button class="flow__play" type="button" data-flow-play aria-label="Остановить анимацию схемы" hidden>{{icon pause}}{{icon play}}</button></figcaption>
  <div class="flow__stage" aria-hidden="true">
    ${draw(0)}
    ${draw(1)}
    <p class="flow__now" data-flow-now hidden></p>
  </div>
  <ol class="flow__steps flow__steps--${n}">
${steps}
  </ol>
</figure>
`;
}

const only = process.argv.slice(2);
const list = Object.entries(FLOWS).filter(([id]) => !only.length || only.includes(id));
if (!only.length) for (const f of await readdir(OUT)) { const id = /^flow-(.+)\.html$/.exec(f)?.[1]; if (id && !FLOWS[id]) await rm(path.join(OUT, f)); }
for (const [id, f] of list) await writeFile(path.join(OUT, `flow-${id}.html`), flowHtml(f));
console.log(`Схемы: ${list.map(([id]) => id).join(', ')}`);
