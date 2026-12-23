/* landing: столбцы и рисунки оживают, когда доходят до экрана ([data-inview] получает .is-live, вне экрана рисунки стоят),
   и вкладки комплектации (клавиши влево и вправо). */
(() => {
  'use strict';
  const live = document.querySelectorAll('[data-inview]');
  if ('IntersectionObserver' in window) {
    // столбцы вырастают один раз, рисунки играют только на экране
    const io = new IntersectionObserver((list) => list.forEach((e) => {
      if (e.isIntersecting) e.target.classList.add('is-live');
      else if (!e.target.classList.contains('lp-cols')) e.target.classList.remove('is-live');
    }), { threshold: 0.12 });
    live.forEach((el) => io.observe(el));
  } else live.forEach((el) => el.classList.add('is-live'));

  document.querySelectorAll('[data-kit]').forEach((root) => {
    const tabs = [...root.querySelectorAll('[role="tab"]')];
    const select = (tab, focus) => {
      tabs.forEach((t) => {
        const on = t === tab;
        t.setAttribute('aria-selected', String(on));
        t.tabIndex = on ? 0 : -1;
        document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
      });
      if (focus) tab.focus();
    };
    tabs.forEach((t, i) => {
      t.addEventListener('click', () => select(t));
      t.addEventListener('keydown', (e) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        select(tabs[(i + step + tabs.length) % tabs.length], true);
      });
    });
  });
})();
