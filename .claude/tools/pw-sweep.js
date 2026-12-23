// Обход страниц в Playwright: сжатый в узкую колонку текст и содержимое, вылезающее за свою карточку.
// Ловит то, что пропускает audit.mjs: текст, сжатый в столбик по слову (уже 11 em), и вылет за край карточки.
// Запуск (сайт на 4175, Playwright CLI; папка .playwright-cli появится в текущей папке, поэтому не из репозитория):
//   bash .claude/tools/pw-sweep.sh 1440 1024 768 375 320
async (page) => {
const W = __W__;
const PAGES = __PAGES__;
await page.setViewportSize({ width: W, height: 900 });
await page.addInitScript(() => { try { localStorage.setItem('joim.consent.v1', JSON.stringify({ version: '2026-12-22', date: Date.now(), analytics: false })); } catch (e) { /* хранилище запрещено */ } });
const all = [];
for (const path of PAGES) {
  try {
    await page.goto('http://localhost:4175' + path, { waitUntil: 'load', timeout: 30000 });
  } catch (e) { all.push([path, 'ошибка загрузки', String(e).slice(0, 80)]); continue; }
  await page.evaluate(async () => {
    const h = () => document.documentElement.scrollHeight;
    for (let y = 0; y < h(); y += 700) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 40)); }
    window.scrollTo(0, 0);
    await new Promise((r) => setTimeout(r, 500));
  });
  const found = await page.evaluate(() => {
    const out = [];
    const SKIP = '[inert], [aria-hidden="true"], [hidden], dialog:not([open]), .visually-hidden, .chat, .chat-peek, .connect, .dock, .mega, .site-menu, .search-panel, .header, .site-header';
    const sel = (el) => {
      const one = (e) => e.tagName.toLowerCase() + [...e.classList].slice(0, 2).map((c) => '.' + c).join('');
      return (el.parentElement ? one(el.parentElement) + ' > ' : '') + one(el);
    };
    const shown = (el) => { const s = getComputedStyle(el); return s.display !== 'none' && s.visibility !== 'hidden' && +s.opacity > 0.05 && el.getClientRects().length; };
    // 1. текст длиннее 50 знаков в колонке уже 11 em (меньше ~22 знаков в строке)
    for (const el of document.querySelectorAll('main p, main h1, main h2, main h3, main h4, main li, main dd, main td, main blockquote, footer p')) {
      if (el.closest(SKIP) || !shown(el)) continue;
      const txt = el.textContent.replace(/\s+/g, ' ').trim();
      if (txt.length < 50 || el.querySelector('p, li, h2, h3, ul, ol, div')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2) continue;
      const em = r.width / parseFloat(getComputedStyle(el).fontSize);
      if (em < 11) out.push(['узко', `${em.toFixed(1)} em, ${Math.round(r.width)} px`, sel(el), txt.slice(0, 48)]);
    }
    // 2. содержимое вылезает за карточку (у карточки есть фон или обводка и скругление, overflow не скрыт)
    const scroller = (el, stop) => { for (let e = el.parentElement; e && e !== stop; e = e.parentElement) { const o = getComputedStyle(e).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') return true; } return false; };
    for (const box of document.querySelectorAll('main *')) {
      if (box.closest(SKIP)) continue;
      const s = getComputedStyle(box);
      if (s.overflowX !== 'visible' || parseFloat(s.borderTopLeftRadius) < 6) continue;
      const bg = s.backgroundColor !== 'rgba(0, 0, 0, 0)' && s.backgroundColor !== 'transparent';
      if (!bg && s.boxShadow === 'none' && s.borderTopWidth === '0px') continue;
      const b = box.getBoundingClientRect();
      if (b.width < 140 || b.height < 60 || !shown(box)) continue;
      for (const k of box.querySelectorAll('a, button, p, h2, h3, h4, li, span, b, img, svg, input, label')) {
        if (!shown(k) || k.closest(SKIP) || scroller(k, box)) continue;
        const st = getComputedStyle(k);
        if (st.position === 'absolute' || st.position === 'fixed') continue;
        const r = k.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) continue;
        const over = Math.max(r.right - b.right, b.left - r.left, r.bottom - b.bottom);
        if (over > 3) { out.push(['за краем', `${Math.round(over)} px`, sel(k) + ' в ' + sel(box), (k.textContent || k.getAttribute('alt') || '').replace(/\s+/g, ' ').trim().slice(0, 40)]); break; }
      }
    }
    return out;
  });
  const seen = new Set();
  for (const f of found) { const key = f[0] + f[2]; if (seen.has(key)) continue; seen.add(key); all.push([path, ...f]); }
}
return JSON.stringify(all);
}
