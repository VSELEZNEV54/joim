// Снимки слайдов схемы (scheme.py slides) в 2000 px шрифтами сайта: нужен сервер store на 4175
async (page) => {
  const out = []; await page.route('**/__slides.json', r => r.fulfill({ path: '__JSON__' }));
  await page.setViewportSize({ width: 2000, height: 2000 });
  await page.goto('http://localhost:4175/product/joim-pvc8/'); await page.waitForTimeout(600);
  const names = await page.evaluate(async () => { window.__d = await (await fetch('/__slides.json')).json(); document.head.insertAdjacentHTML('beforeend', '<style>' + window.__d.css + '.s{zoom:2}' + '</style>'); return Object.keys(window.__d.slides); });
  for (const n of names) {
    await page.evaluate(n => { document.body.className = ''; document.body.innerHTML = '<div class="s">' + window.__d.slides[n] + '</div>'; window.scrollTo(0, 0); }, n);
    await page.evaluate(() => Promise.all([...document.images].map(i => i.decode().catch(() => 0))));
    await page.waitForTimeout(120);
    const over = await page.evaluate(() => [...document.querySelectorAll('.c,.f>div,.t')].filter(e => { const r = e.getBoundingClientRect(); return r.right > 1970 || r.left < 30 || r.bottom > 1970 || e.scrollWidth > e.clientWidth + 1; }).map(e => e.textContent.slice(0, 30)));
    if (over.length) out.push(n + ': ' + over.join(' | '));
    await page.locator('.s').screenshot({ path: '__OUT__/' + n + '.png' });
  }
  return out;
}
