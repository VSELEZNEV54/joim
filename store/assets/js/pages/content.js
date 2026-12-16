/* content: подсветка пункта содержания статьи по прокрутке (.c-toc). Страницы без содержания скрипт не трогает. */
(() => {
  'use strict';
  const links = [...document.querySelectorAll('.c-toc a[href^="#"]')];
  if (!links.length || !('IntersectionObserver' in window)) return;
  const map = new Map();
  links.forEach((a) => { const t = document.getElementById(decodeURIComponent(a.hash.slice(1))); if (t) map.set(t, a); });
  const shown = new Set();
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => (e.isIntersecting ? shown.add(e.target) : shown.delete(e.target)));
    const heads = [...map.keys()];
    let active = null;
    for (const h of heads) if (h.getBoundingClientRect().top < innerHeight * 0.4) active = h;
    links.forEach((a) => a.removeAttribute('aria-current'));
    if (active) map.get(active).setAttribute('aria-current', 'true');
  }, { rootMargin: '0px 0px -55% 0px' });
  map.forEach((_, t) => io.observe(t));
  addEventListener('scroll', () => {
    let active = null;
    for (const h of map.keys()) if (h.getBoundingClientRect().top < innerHeight * 0.4) active = h;
    links.forEach((a) => (a === (active && map.get(active)) ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
  }, { passive: true });
})();
