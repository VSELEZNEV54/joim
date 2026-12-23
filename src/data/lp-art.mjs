/* Рисунки плиток посадочных (landing.html: .lp-safe и .lp-adv). Поле 160×120, линии 2 px.
   Классы (landing.css, раздел «Рисунки»): без класса серая линия; a кислотная линия со свечением; f бегущий ток по линии;
   p мягкое мерцание; s вращение вокруг центра фигуры; заливка фигуры .on, подпись .t.
   Новый рисунок: ключ здесь, поле i у плитки в landings.mjs. Числа и подписи внутри рисунка только из products.json. */
const svg = (body) => `<svg class="lp-art" viewBox="0 0 160 120" width="160" height="120" aria-hidden="true" focusable="false">${body}</svg>`;
const BAT = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8"/><path d="M${x + w * .16} ${y}v-8h${w * .18}v8M${x + w * .66} ${y}v-8h${w * .18}v8"/>`;
const snow = [0, 60, 120].map((r) => `<path transform="rotate(${r} 80 60)" d="M80 14v92M70 22l10 10 10-10M70 98l10-10 10 10"/>`).join('');
const blades = [0, 60, 120, 180, 240, 300].map((r) => `<path transform="rotate(${r} 80 60)" d="M80 50c2-12 12-20 22-20-2 10-8 18-15 23"/>`).join('');

export const LP_ART = Object.fromEntries(Object.entries({
  // стрелка берет только часть шкалы: стартер сам выбирает ток
  dial: '<path d="M30 92a50 50 0 0 1 100 0"/><path d="M42 92h-6M124 92h-6M80 48v-6M48.900 60.900l-4.200-4.200M111.100 60.900l4.200-4.200"/><path class="a" d="M30 92a50 50 0 0 1 17-37.500"/><g class="needle"><path class="a" d="M80 92L50 70"/></g><circle class="on" cx="80" cy="92" r="6"/>',
  volt: `${BAT(30, 38, 100, 62)}<path d="M30 54h100"/><text class="t" x="80" y="86">12 В</text><path class="a p" d="M44 46h8M48 42v8M108 46h8"/>`,
  clamp: '<path d="M80 12l42 15v30c0 26-17 42-42 53-25-11-42-27-42-53V27z"/><path class="a p" d="M52 60h18M61 51v18"/><path class="a p" d="M90 60h18"/><path d="M80 34v52" stroke-dasharray="3 6"/>',
  zero: `${BAT(26, 40, 108, 60)}<path d="M36 90V80"/><path class="a p" d="M87 48L66 74h13l-5 20 21-27H82z"/>`,
  engine: '<path d="M50 14v64M110 14v64M50 14h60"/><circle cx="80" cy="96" r="14"/><g class="piston"><rect class="a" x="55" y="30" width="50" height="24" rx="4"/><path d="M80 54v40"/></g><circle class="on" cx="80" cy="96" r="4"/>',
  frost: `<g class="a s">${snow}</g>`,
  glow: '<path d="M68 12h24v22H68zM73 34h14v22H73z"/><path class="a p" d="M80 56c-14 5 14 9 0 14s14 9 0 14 7 7 0 12"/><path class="p" d="M52 66c-6 6 6 12 0 18M108 66c6 6-6 12 0 18"/>',
  timer: '<circle cx="80" cy="66" r="40"/><path d="M70 12h20M80 12v14M110 34l6-6"/><path class="a sweep" pathLength="100" d="M80 26a40 40 0 1 1-.01 0"/><path class="a" d="M80 66V42"/><circle class="on" cx="80" cy="66" r="4"/>',
  warm: '<path d="M70 24a10 10 0 0 1 20 0v42a22 22 0 1 1-20 0z"/><circle class="on" cx="80" cy="84" r="12"/><path class="a p" d="M80 78V38"/><path d="M98 30h10M98 42h6M98 54h10"/>',
  turbo: `<circle cx="80" cy="60" r="46"/><g class="s">${blades}</g><circle class="on" cx="80" cy="60" r="7"/><path class="a f" d="M80 14h58"/>`,
  button: '<circle cx="80" cy="60" r="46"/><circle class="a p" cx="80" cy="60" r="35"/><path class="a" d="M80 40v18M68 49a17 17 0 1 0 24 0"/>',
  car: '<path d="M30 84H20V68l12-6 16-20c3-4 7-6 12-6h32c5 0 9 2 12 6l13 18 18 5c5 1 6 5 6 9v10h-11M54 84h52M50 60h64M78 36v24"/><circle cx="42" cy="84" r="12"/><circle cx="118" cy="84" r="12"/><circle class="on" cx="42" cy="84" r="4"/><circle class="on" cx="118" cy="84" r="4"/><path class="a f" d="M8 104h144"/>',
  twobat: `${BAT(14, 50, 58, 46)}${BAT(88, 50, 58, 46)}<text class="t t--s" x="43" y="80">12 В</text><text class="t t--s" x="117" y="80">12 В</text><path class="a f" d="M57 42V24h45v18"/>`,
  plug: '<path d="M54 46h52v14a26 26 0 0 1-52 0zM68 46V24M92 46V24M80 86v20"/><path class="a p" d="M32 102L128 18"/>',
  gear: '<g class="s"><circle cx="80" cy="60" r="40" pathLength="16" stroke-width="11" stroke-dasharray="1 1"/><circle cx="80" cy="60" r="33"/></g><circle class="a p" cx="80" cy="60" r="15"/><circle class="on" cx="80" cy="60" r="5"/>',
  sand: '<path d="M42 18h76L94 82v22H66V82z"/><path class="a f" d="M50 32c22 13 52 8 60-3M57 50c16 11 38 7 46-2M64 68c10 8 26 5 32-1"/><circle class="on" cx="76" cy="95" r="2.500"/><circle class="on" cx="85" cy="98" r="2.500"/>',
  brush: '<path d="M38 34h84v20H38zM70 34V14h20v20"/><path class="a" d="M46 54v24M58 54v30M70 54v26M82 54v30M94 54v26M106 54v30M116 54v24"/><path class="p" d="M28 100c22-12 40 10 62 0s28-6 42 0"/>',
  crevice: '<path d="M14 34h34l58 20v12L48 86H14z"/><path d="M26 34v52"/><path class="a f f--r" d="M114 60h38M116 48l32-14M116 72l32 14"/>',
  blow: '<path d="M14 44h38l22 9v14l-22 9H14z"/><path d="M28 44v32"/><path class="a f" d="M84 50h34c16 0 16-22 2-20M84 60h62M84 70h34c16 0 16 22 2 20"/>',
  gift: '<path d="M38 56h84v48H38zM30 40h100v16H30z"/><path class="a" d="M80 40v64"/><path class="a p" d="M80 40c-8-24-34-22-30-8 3 9 18 8 30 8zM80 40c8-24 34-22 30-8-3 9-18 8-30 8z"/>',
  lamp: '<path d="M18 42h46v36H18zM64 42l18-10v56l-18-10M32 60h16"/><path class="a p" d="M94 44l38-18M96 60h46M94 76l38 18"/>',
  phone: '<rect x="54" y="8" width="52" height="96" rx="10"/><path d="M72 18h16"/><path class="a p" d="M85 34L68 60h12l-4 20 18-28H81z"/><path class="a f" d="M80 104v14"/>',
  case: '<path d="M26 46a14 14 0 0 1 14-14h80a14 14 0 0 1 14 14v42a14 14 0 0 1-14 14H40a14 14 0 0 1-14-14zM62 32v-7a7 7 0 0 1 7-7h22a7 7 0 0 1 7 7v7"/><path class="a f" d="M26 66h108"/><path d="M74 80h12"/>',
  doc: '<path d="M46 10h46l22 22v78H46zM92 10v22h22M60 48h40M60 62h40M60 76h18"/><path class="a p" d="M86 88l8 8 18-20"/>',
  spec: '<rect x="20" y="24" width="120" height="72" rx="10"/><text class="t" x="80" y="60">3 300 А</text><path d="M44 76h72"/><path class="a f" d="M44 76h48"/>',
  tractor: '<circle cx="108" cy="78" r="28"/><circle cx="108" cy="78" r="12"/><circle cx="42" cy="90" r="16"/><path d="M58 90h22M30 76V54h42V24h40l6 27M72 54v18"/><path class="a p" d="M48 54V30M42 22c4-6 10 2 14-4"/><circle class="on" cx="108" cy="78" r="4"/><circle class="on" cx="42" cy="90" r="4"/>',
}).map(([k, v]) => [k, svg(v.replace(/(\.\d)00/g, '$1'))]));
