/* podbor: шкала моторов «От 1,2 до 12 литров». Точки шкалы это вкладки (стрелки влево и вправо), у каждой своя карточка с роликом.
   Петля ролика грузится, когда карточку открыли и она видна на экране; при «уменьшить движение» остается кадр. */
(() => {
  'use strict';
  const root = document.querySelector('[data-pv]');
  if (!root) return;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const tabs = [...root.querySelectorAll('[role="tab"]')];
  const panels = tabs.map((t) => document.getElementById(t.getAttribute('aria-controls')));
  const fill = root.querySelector('[data-pv-fill]');
  let at = 0;
  let seen = false;

  const play = () => {
    panels.forEach((p, i) => {
      const v = p.querySelector('video');
      if (!v) return;
      if (i !== at || !seen || reduce.matches) { v.pause(); return; }
      if (!v.src) v.src = v.dataset.src;
      const r = v.play();
      if (r && r.catch) r.catch(() => {});
    });
  };
  const select = (i, focus) => {
    at = i;
    tabs.forEach((t, k) => {
      t.setAttribute('aria-selected', String(k === i));
      t.tabIndex = k === i ? 0 : -1;
      t.classList.toggle('is-past', k < i);
      panels[k].classList.toggle('is-on', k === i);
    });
    fill.style.setProperty('--at', i / (tabs.length - 1));
    if (focus) tabs[i].focus();
    play();
  };
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => select(i));
    t.addEventListener('keydown', (e) => {
      const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      select((to + tabs.length) % tabs.length, true);
    });
  });
  panels.forEach((p) => {
    const v = p.querySelector('video');
    if (v) v.addEventListener('playing', () => v.classList.add('is-playing'));
  });
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([e]) => { seen = e.isIntersecting; play(); }, { rootMargin: '120px 0px' }).observe(root.querySelector('.pv__stage'));
  } else { seen = true; play(); }
})();
