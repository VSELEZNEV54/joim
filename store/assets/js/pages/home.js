/* home: видео первого экрана и калькулятор «Какая модель вам подойдет». Лента «JOIM в деле» и окно ролика: reels.js.
   При «уменьшить движение» видео на первом экране не запускается. */
(function () {
  'use strict';
  const doc = document;
  const $ = (s, el = doc) => el.querySelector(s);
  const $$ = (s, el = doc) => Array.from(el.querySelectorAll(s));
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const fine = window.matchMedia('(hover: hover) and (pointer: fine)');

  /* ---------- Видео первого экрана: адрес в data-video-src, постер остается под видео ---------- */
  function initHeroVideo() {
    const box = $('[data-hero-video]');
    if (!box) return;
    const src = (box.getAttribute('data-video-src') || '').trim();
    if (!src || reduce.matches) return;
    const poster = $('img', box);
    const v = doc.createElement('video');
    v.className = 'hero__video';
    v.muted = true; v.loop = true; v.autoplay = true; v.playsInline = true;
    v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.setAttribute('aria-hidden', 'true');
    if (poster) v.poster = poster.currentSrc || poster.src;
    v.src = src;
    v.addEventListener('playing', () => box.classList.add('is-playing'), { once: true });
    box.appendChild(v);
    const p = v.play();
    if (p && p.catch) p.catch(() => {});
  }

  /* ---------- Калькулятор «Какая модель вам подойдет» ----------
     Пределы моделей берутся из заголовков таблицы отличий (data-petrol, data-diesel, data-comp, data-soon, data-url, data-name):
     пустой предел значит «без предела». Нужный объем: объем × 1,5, если машина зимует на улице (как в /podbor/).
     Без компрессора: ES-19, если хватает ее предела, иначе ES-29. С компрессором: ES-99 или ES-55.
     24 В: отдельная модель, вопросы про мотор гаснут, ответ ведет в чат. Тексты собираются только из заданных фраз и чисел. */
  function initCalc() {
    const root = $('[data-calc]');
    if (!root) return;
    const form = $('[data-calc-form]', root);
    const range = $('[data-calc-volume]', root);
    const out = $('[data-calc-out]', root);
    const el = {
      name: $('[data-calc-name]', root), status: $('[data-calc-status]', root), why: $('[data-calc-why]', root),
      go: $('[data-calc-go]', root), chat: $('[data-calc-chat]', root), alt: $('[data-calc-alt]', root), volt: $('[data-calc-volt]', root),
    };
    const NB = ' ';
    const MIN = Math.round(parseFloat(range.min) * 10);
    const MAX = Math.round(parseFloat(range.max) * 10);
    const models = {};
    $$('th[data-col]', root).forEach((th) => {
      const num = (v) => (v === '' || v == null ? Infinity : parseFloat(v));
      models[th.dataset.col] = {
        id: th.dataset.col, petrol: num(th.dataset.petrol), diesel: num(th.dataset.diesel),
        comp: th.dataset.comp === '1', soon: th.dataset.soon === '1', url: th.dataset.url, name: th.dataset.name,
      };
    });
    if (!models.es19 || !models.es29 || !models.es99 || !models.es55) return;

    const model = (m) => m.name.replace(/^Easy Start /, '');
    const nw = (m) => `<span class="nowrap">${model(m)}</span>`;
    // 16 → «1,6 л», 24 → «2,4 л», 30 → «3 л»
    const litres = (tenths) => (tenths % 10 ? `${Math.floor(tenths / 10)},${tenths % 10}` : String(tenths / 10)) + NB + 'л';
    const limitText = (v) => String(v).replace('.', ',') + NB + 'л';
    const FUEL = { petrol: { name: 'Бензин', gen: 'бензин' }, diesel: { name: 'Дизель', gen: 'дизель' } };

    function read() {
      const v = (n) => { const i = form.querySelector(`input[name="${n}"]:checked`); return i ? i.value : ''; };
      const t = Math.round(parseFloat(range.value) * 10);
      return {
        volt: v('calc-volt') === '24' ? 24 : 12,
        fuel: v('calc-fuel') === 'diesel' ? 'diesel' : 'petrol',
        tenths: Math.min(MAX, Math.max(MIN, Number.isFinite(t) ? t : MIN)),
        street: v('calc-park') === 'street',
        comp: v('calc-comp') === '1',
      };
    }

    function pick(s) {
      // нужный объем в десятых литра: 1,6 л на улице → 24
      const need = Math.round(s.tenths * (s.street ? 1.5 : 1));
      const fits = (m) => need <= m[s.fuel] * 10;
      const base = s.comp ? [models.es99, models.es55] : [models.es19, models.es29];
      const m = fits(base[0]) ? base[0] : base[1];
      return { m, need, spare: Number.isFinite(m[s.fuel]) ? Math.round(need * 1.5) <= m[s.fuel] * 10 : true };
    }

    function render() {
      const s = read();
      const pct = ((s.tenths - MIN) / (MAX - MIN)) * 100;
      range.style.setProperty('--val', `${pct}%`);
      range.setAttribute('aria-valuetext', `${litres(s.tenths).replace(NB + 'л', '')} литра`);
      out.textContent = litres(s.tenths);
      $$('[data-calc-step]', root).forEach((b) => {
        const dir = Number(b.dataset.calcStep);
        b.disabled = s.volt === 24 || (dir < 0 ? s.tenths <= MIN : s.tenths >= MAX);
      });
      $$('[data-calc-car]', root).forEach((f) => { f.classList.toggle('is-off', s.volt === 24); if (f.tagName === 'FIELDSET') f.disabled = s.volt === 24; });
      range.disabled = s.volt === 24;

      let id = '';
      if (s.volt === 24) {
        el.name.textContent = 'Модель JOIM на' + NB + '24' + NB + 'В';
        el.status.textContent = 'Наличие уточним в' + NB + 'чате';
        el.status.classList.add('is-soon');
        el.why.innerHTML = `Для${NB}сети 24${NB}В у${NB}JOIM есть отдельная модель. Она работает только с${NB}24${NB}В и${NB}легковые машины на${NB}12${NB}В не${NB}заводит. Напишите, какая у${NB}вас техника, подберем под${NB}парк.`;
        el.go.href = '#opt-title';
        el.go.textContent = 'Заявка для' + NB + 'парка';
        el.chat.dataset.chatOpen = 'пусковое на 24 В';
        el.alt.textContent = '';
        el.volt.hidden = false;
      } else {
        const r = pick(s);
        const m = r.m;
        id = m.id;
        const f = FUEL[s.fuel];
        el.name.innerHTML = `Easy Start ${nw(m)}`;
        el.status.textContent = m.soon ? 'Скоро в' + NB + 'продаже' : (m.id === 'es19' ? 'В' + NB + 'наличии, хит продаж' : 'В' + NB + 'наличии');
        el.status.classList.toggle('is-soon', m.soon);
        const head = `${f.name} ${litres(s.tenths)}, ` + (s.street
          ? `машина зимует на${NB}улице: считаем с${NB}запасом, как для${NB}${litres(r.need)}.`
          : `машина зимует в${NB}гараже или на${NB}паркинге.`);
        let tail;
        if (Number.isFinite(m[s.fuel])) {
          tail = `${nw(m)} заводит ${f.gen} до${NB}${limitText(m[s.fuel])}` + (m.comp ? ' и' + NB + 'подкачивает колеса' : '') + (r.spare ? `, хватит с${NB}большим запасом.` : ', хватит.');
        } else {
          const smaller = s.comp ? models.es99 : models.es19;
          tail = `Это больше предела ${nw(smaller)}, нужна ${nw(m)}` + (m.comp ? ` с${NB}компрессором.` : ` для${NB}больших моторов.`);
        }
        el.why.innerHTML = `${head} ${tail}`;
        el.go.href = m.url;
        el.go.textContent = 'Перейти к' + NB + 'модели';
        el.chat.dataset.chatOpen = model(m);
        el.volt.hidden = true;
        // одна подсказка под ответом
        const es2 = models.es2;
        if (m.soon) {
          const now = Number.isFinite(models.es19[s.fuel]) && r.need <= models.es19[s.fuel] * 10 ? models.es19 : models.es29;
          el.alt.innerHTML = `Пока ждете: в${NB}наличии <a href="${now.url}">${nw(now)}</a> без компрессора, ваш мотор она заведет.`;
        } else if (m.id === 'es19' && es2 && r.need <= es2[s.fuel] * 10) {
          el.alt.innerHTML = `Компактнее: <a href="${es2.url}">${nw(es2)}</a> для${NB}моторов до${NB}${limitText(es2[s.fuel])}, скоро в${NB}продаже.`;
        } else if (m.id === 'es19' && !r.spare) {
          el.alt.innerHTML = `Если хотите запас на${NB}сильный мороз: <a href="${models.es29.url}">${nw(models.es29)}</a> на${NB}5${NB}000${NB}А.`;
        } else {
          el.alt.textContent = 'Нужна и' + NB + 'подкачка колес? Выберите «Компрессор: нужен».';
        }
      }
      $$('[data-calc-img]', root).forEach((img) => img.classList.toggle('is-active', img.dataset.calcImg === id));
      $$('.calc-table [data-col]', root).forEach((c) => c.classList.toggle('is-pick', c.dataset.col === id));
    }

    form.addEventListener('submit', (e) => e.preventDefault());
    form.addEventListener('change', render);
    range.addEventListener('input', render);
    $$('[data-calc-step]', root).forEach((b) => b.addEventListener('click', () => {
      const t = Math.round(parseFloat(range.value) * 10) + Number(b.dataset.calcStep);
      range.value = String(Math.min(MAX, Math.max(MIN, t)) / 10);
      render();
    }));
    render();
  }

  initHeroVideo();
  initCalc();
})();
