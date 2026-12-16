/* collection: ролики в блоке .col-story подборки ([data-col-reel]).
   Петля 8 с без звука играет, пока карточка на экране; адрес петли лежит в data-src и ставится при первом показе.
   Нажатие ставит на место петли полный ролик (data-full) со звуком и кнопками управления, остальные карточки
   возвращаются к петле. При «уменьшить движение» петли не запускаются: видна обложка, по нажатию играет полный ролик. */
(() => {
  'use strict';
  const cards = [...document.querySelectorAll('[data-col-reel]')];
  if (!cards.length) return;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const videoOf = (card) => card.querySelector('video');
  const play = (v) => { const p = v.play(); if (p && p.catch) p.catch(() => {}); };
  const playLoop = (v) => {
    if (still || v.closest('.is-full')) return;
    if (!v.getAttribute('src')) v.src = v.dataset.src;
    play(v);
  };
  const backToLoop = (card) => {
    const v = videoOf(card);
    card.classList.remove('is-full');
    v.controls = false; v.muted = true; v.loop = true;
    v.src = v.dataset.src;
    playLoop(v);
  };
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        const v = videoOf(e.target);
        if (e.isIntersecting) playLoop(v);
        else if (!e.target.classList.contains('is-full')) v.pause();
      });
    }, { rootMargin: '0px 0px -10% 0px', threshold: 0.35 });
    cards.forEach((c) => io.observe(c));
  }
  cards.forEach((card) => {
    card.querySelector('.col-reel__btn').addEventListener('click', () => {
      cards.forEach((other) => { if (other !== card && other.classList.contains('is-full')) backToLoop(other); });
      const v = videoOf(card);
      card.classList.add('is-full');
      v.loop = false; v.muted = false; v.controls = true;
      v.src = card.dataset.full;
      play(v);
      v.focus({ preventScroll: true });
    });
  });
})();

/* collection: калькулятор запаса по объему мотора ([data-col-calc]).
   Топливо и объем мотора дают множитель запаса у главной модели (первая строка) и полосы всех моделей:
   заливка до предела модели, черта на объеме мотора, пунктир на объеме с зимней поправкой ×1,5.
   Если предел модели меньше объема с поправкой, строка помечается is-short. */
(() => {
  'use strict';
  const root = document.querySelector('[data-col-calc]');
  if (!root) return;
  const NB = ' ';
  const WINTER = 1.5;
  const vol = root.querySelector('[data-calc-vol]');
  const out = root.querySelector('[data-calc-out]');
  const bigX = root.querySelector('[data-calc-x]');
  const sum = root.querySelector('[data-calc-sum]');
  const fuelBtns = [...root.querySelectorAll('[data-calc-fuel]')];
  const models = [...root.querySelectorAll('[data-calc-model]')];
  const list = root.querySelector('.col-calc__models');
  const max = parseFloat(getComputedStyle(list).getPropertyValue('--max')) || 8;
  const num = (n, d = 1) => n.toFixed(d).replace('.', ',');
  let fuel = 'petrol';

  function render() {
    const v = parseFloat(vol.value);
    const win = Math.round(v * WINTER * 10) / 10;
    out.textContent = num(v);
    models.forEach((m) => {
      const lim = parseFloat(m.dataset[fuel]);
      m.style.setProperty('--lim', String(lim));
      m.style.setProperty('--at', String(v));
      m.style.setProperty('--win', String(win));
      const short = lim < win;
      m.classList.toggle('is-short', short);
      const val = m.querySelector('[data-calc-val]');
      if (val) val.textContent = short ? `мало, до${NB}${num(lim, 0)}${NB}л` : `×${num(lim / v)}`;
    });
    const main = models[0];
    const lim = parseFloat(main.dataset[fuel]);
    const name = main.dataset.name;
    bigX.textContent = num(lim / v);
    const fuelWord = fuel === 'petrol' ? 'бензиновом' : 'дизельном';
    const fits = models.filter((m) => parseFloat(m.dataset[fuel]) >= win).map((m) => m.dataset.name);
    sum.textContent = `Запас ${name} по${NB}объему на${NB}${fuelWord} моторе ${num(v)}${NB}л. С${NB}зимней поправкой мотору нужно как ${num(win)}${NB}л, `
      + (fits.length === models.length ? `и${NB}все три модели укладываются с${NB}запасом.` : fits.length ? `и${NB}с${NB}запасом укладываются ${fits.join(' и ')}.` : 'и для такого мотора лучше посмотреть ES-29.');
  }

  fuelBtns.forEach((b) => b.addEventListener('click', () => {
    fuel = b.dataset.calcFuel;
    fuelBtns.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    render();
  }));
  vol.addEventListener('input', render);
  render();
})();
