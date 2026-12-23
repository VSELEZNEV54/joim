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

/* Анимированные схемы статей (.flow, partials flow-*.html): шаги загораются по очереди и повторяются по кругу.
   Идет, только пока схема на экране. Кнопка останавливает, нажатие на шаг показывает именно его.
   Без скрипта и при отключенной в системе анимации видна готовая схема, шаги можно листать нажатием. */
(() => {
  'use strict';
  const figs = [...document.querySelectorAll('[data-flow]')];
  if (!figs.length) return;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const STEP = 3200, GAP = 700;
  figs.forEach((fig) => {
    const steps = [...fig.querySelectorAll('.flow__step')], n = steps.length;
    const parts = [...fig.querySelectorAll('[data-s]')].map((el) => ({ el, s: +el.dataset.s, o: +el.dataset.o || 99, f: +el.dataset.f || 99 }));
    const play = fig.querySelector('[data-flow-play]'), now = fig.querySelector('[data-flow-now]');
    let cur = 0, timer = 0, stopped = calm, onScreen = false;
    const draw = (k) => {
      cur = k;
      fig.classList.toggle('is-reset', k === 0);
      parts.forEach(({ el, s, o, f }) => {
        el.classList.toggle('is-on', k >= s && k < o);
        el.classList.toggle('is-now', k > 0 && k === s);
        el.classList.toggle('is-full', k >= f && k < o);
      });
      steps.forEach((li, i) => {
        li.classList.toggle('is-done', i < k);
        li.classList.toggle('is-current', i === k - 1);
        li.firstElementChild.toggleAttribute('aria-current', i === k - 1);
      });
      now.hidden = k === 0;
      if (k) now.innerHTML = `<i>${k}</i><span>${steps[k - 1].querySelector('b').innerHTML}</span>`;
    };
    const tick = () => {
      clearTimeout(timer);
      if (stopped || !onScreen) return;
      timer = setTimeout(() => { draw(cur >= n ? 0 : cur + 1); tick(); }, cur === 0 ? GAP : STEP);
    };
    const stop = (v) => {
      stopped = v;
      fig.classList.toggle('is-paused', v);
      play.setAttribute('aria-label', v ? 'Запустить анимацию схемы' : 'Остановить анимацию схемы');
      tick();
    };
    fig.classList.toggle('is-live', !calm);
    steps.forEach((li, i) => li.firstElementChild.addEventListener('click', () => { draw(i + 1); if (!calm) stop(true); }));
    if (calm || !('IntersectionObserver' in window)) return;
    play.hidden = false;
    play.addEventListener('click', () => stop(!stopped));
    draw(0);
    new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; tick(); }, { threshold: 0.25 }).observe(fig.querySelector('.flow__stage'));
  });
})();

/* Устройства статьи (.a-models): на широком экране третья колонка, на планшете и телефоне лента внутри текста, перед третьим разделом. */
(() => {
  'use strict';
  const box = document.querySelector('.a-layout > .a-models'), prose = document.querySelector('.a-layout .prose');
  if (!box || !prose) return;
  const home = box.parentElement, heads = prose.querySelectorAll('h2'), mark = heads[2] || heads[1];
  const mq = matchMedia('(max-width: 1279px)');
  const place = () => (mq.matches && mark ? prose.insertBefore(box, mark) : home.append(box));
  mq.addEventListener('change', place);
  place();
})();
