/* Квиз «Какая модель подойдет именно вам»: главная и /podbor/ (разметка partials/quiz.html, стили quiz.css).
   Один вопрос на экране, выбор ответа открывает следующий. В конце карточки подходящих моделей, любой ответ над ними можно поменять.
   Вопросы зависят от техники (FLOW): у легковых сеть всегда 12 В, про напряжение не спрашиваем; у мотоцикла хватает двух вопросов;
   у грузовика и спецтехники спрашиваем про число аккумуляторов, а запас на мороз берем сразу: такая техника стоит на улице.
   Пределы моделей в data-petrol и data-diesel карточек: пустое значение значит «без предела».
   Нужный объем: объем × 1,5, если машина зимует на улице.
   Без компрессора: ES-19, если хватает ее предела (плюс ES-2, если хватает и ее, и ES-29, если запас небольшой), иначе ES-29.
   С компрессором: ES-99 и ES-55 или только ES-55, плюс модель без компрессора, которую можно купить сейчас.
   Два аккумулятора (24 В): отдельная модель JOIM, характеристик пока нет, карточка ведет в чат.
   Ответы лежат в sessionStorage, чтобы «Назад» из карточки товара возвращал к результату. */
(() => {
  'use strict';
  const doc = document;
  const root = doc.querySelector('[data-quiz]');
  if (!root) return;
  const $ = (s, el = root) => el.querySelector(s);
  const $$ = (s, el = root) => Array.from(el.querySelectorAll(s));
  const block = root.closest('[data-calc]') || root.parentElement;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const NB = '\u00A0';
  const KEY = 'joim.quiz.v1';
  const FLOW = {
    car: ['type', 'fuel', 'vol', 'park', 'comp'],
    moto: ['type', 'comp'],
    truck: ['type', 'batt', 'fuel', 'vol', 'comp'],
    spec: ['type', 'batt', 'fuel', 'vol', 'comp'],
  };
  const ALLOWED = { type: Object.keys(FLOW), batt: ['12', '24'], fuel: ['petrol', 'diesel'], park: ['garage', 'street'], comp: ['0', '1'] };
  // границы ползунка по виду техники, десятые литра: от, до, стартовое значение
  const RANGE = { car: [8, 80, 16], truck: [10, 160, 28], spec: [10, 160, 47] };
  const MOTO = 13; // мотоцикл: считаем как 1,3 л, предел любой модели в несколько раз выше

  const range = $('[data-quiz-volume]');
  const out = $('[data-quiz-out]');
  const scale = $$('[data-quiz-scale] span');
  const el = {
    num: $('[data-quiz-num]'), bar: $('[data-quiz-bar]'), back: $('[data-quiz-back]'), tools: $('[data-quiz-tools]'), chips: $('[data-quiz-chips]'), cards: $('[data-quiz-cards]'),
    title: block.querySelector('[data-quiz-title]'), sub: block.querySelector('[data-quiz-sub]'),
  };
  const first = { title: el.title.innerHTML, sub: el.sub.innerHTML };
  const peek = doc.querySelector('[data-chat-peek]');

  const M = {};
  $$('[data-quiz-card][data-name]').forEach((c) => {
    const num = (v) => (v ? parseFloat(v) * 10 : Infinity);
    M[c.dataset.quizCard] = { id: c.dataset.quizCard, name: c.dataset.name, petrol: num(c.dataset.petrol), diesel: num(c.dataset.diesel) };
  });
  const { es2, es19, es29, es99, es55 } = M;
  if (!es2 || !es19 || !es29 || !es99 || !es55) return;

  const num = (t) => (t % 10 ? `${Math.floor(t / 10)},${t % 10}` : String(t / 10)); // 16 → «1,6», 30 → «3»
  const litres = (t) => num(t) + NB + 'л';
  const nw = (m) => `<span class="nowrap">${m.name}</span>`;
  const GEN = { petrol: 'бензин', diesel: 'дизель' };
  const LABEL = {
    type: (v) => ({ car: 'Легковой', moto: 'Мотоцикл', truck: 'Грузовик или' + NB + 'фургон', spec: 'Спецтехника' }[v]),
    batt: (v) => (v === '24' ? 'Два аккумулятора' : 'Один аккумулятор'),
    fuel: (v) => (v === 'diesel' ? 'Дизель' : 'Бензин'),
    vol: (v) => litres(v),
    park: (v) => (v === 'street' ? 'На' + NB + 'улице' : 'В' + NB + 'гараже или на' + NB + 'паркинге'),
    comp: (v) => (v === '1' ? 'С' + NB + 'компрессором' : 'Без' + NB + 'компрессора'),
  };

  let a = {};          // ответы: { type, batt, fuel, vol (десятые литра), park, comp }
  let at = 0;          // номер открытого вопроса в списке вопросов этой техники
  let editing = false; // меняем один ответ из результата

  const big = () => a.type === 'truck' || a.type === 'spec';
  const is24 = () => big() && a.batt === '24';
  const flow = () => FLOW[a.type] || FLOW.car;
  const asked = () => (is24() ? ['type', 'batt'] : flow());
  const done = () => !!a.type && asked().every((k) => a[k] != null);
  // полный набор условий для расчета: у мотоцикла и техники часть ответов известна заранее
  const full = () => ({
    fuel: a.type === 'moto' ? 'petrol' : a.fuel,
    vol: a.type === 'moto' ? MOTO : a.vol,
    street: a.type === 'moto' ? false : big() || a.park === 'street',
    comp: a.comp,
  });
  const needOf = (s) => Math.round(s.vol * (s.street ? 1.5 : 1));

  /* Подбор: [{ m, role }], первая модель основная. role: main, alt, now (без компрессора, но в наличии) */
  function pick(s) {
    const need = needOf(s);
    const fits = (m) => need <= m[s.fuel];
    if (s.comp === '1') {
      const list = fits(es99) ? [{ m: es99, role: 'main' }, { m: es55, role: 'alt' }] : [{ m: es55, role: 'main' }];
      return list.concat({ m: fits(es19) ? es19 : es29, role: 'now' });
    }
    if (!fits(es19)) return [{ m: es29, role: 'main' }];
    const list = [{ m: es19, role: 'main' }];
    if (fits(es2)) list.push({ m: es2, role: 'alt' });
    if (Math.round(need * 1.5) > es19[s.fuel]) list.push({ m: es29, role: 'alt' });
    return list;
  }

  function save() {
    try { sessionStorage.setItem(KEY, JSON.stringify({ a, at, result: root.dataset.view === 'result' })); } catch { /* хранилище закрыто: квиз работает и без него */ }
  }

  const value = () => Math.round(parseFloat(range.value) * 10);
  function renderVolume() {
    const [min, max] = RANGE[a.type] || RANGE.car;
    const t = value();
    range.style.setProperty('--val', `${((t - min) / (max - min)) * 100}%`);
    range.setAttribute('aria-valuetext', `${num(t)} литра`);
    out.textContent = litres(t);
    $$('[data-quiz-vol]').forEach((b) => { b.disabled = Number(b.dataset.quizVol) < 0 ? t <= min : t >= max; });
    return t;
  }
  function setRange() {
    const [min, max, start] = RANGE[a.type] || RANGE.car;
    range.min = String(min / 10); range.max = String(max / 10);
    if (a.vol != null && (a.vol < min || a.vol > max)) delete a.vol;
    range.value = String((a.vol || start) / 10);
    if (scale.length === 2) { scale[0].textContent = litres(min); scale[1].textContent = litres(max); }
    renderVolume();
  }

  function renderStep() {
    const list = asked().length > at ? flow() : asked();
    const key = list[at];
    root.dataset.view = 'play';
    el.title.innerHTML = first.title;
    el.sub.innerHTML = first.sub;
    el.sub.hidden = false;
    $$('[data-quiz-step]').forEach((s) => { const on = s.dataset.quizStep === key; s.classList.toggle('is-on', on); s.inert = !on; });
    if (el.bar.children.length !== list.length) el.bar.replaceChildren(...list.map(() => doc.createElement('i')));
    Array.from(el.bar.children).forEach((b, i) => b.classList.toggle('is-on', i <= at));
    el.num.textContent = `${at + 1} из${NB}${list.length}`;
    $$('[data-quiz-set]').forEach((b) => b.setAttribute('aria-pressed', String(a[b.dataset.quizSet] === b.dataset.value)));
    el.back.disabled = at === 0 && !editing;
    if (key === 'vol') setRange();
    doc.querySelectorAll('.calc-table [data-col]').forEach((c) => c.classList.remove('is-pick'));
    return $(`[data-quiz-step="${key}"] .quiz-step__q`);
  }

  function why({ m, role }, s) {
    const spare = Math.round(needOf(s) * 1.5) <= m[s.fuel];
    const upTo = `Заводит ${GEN[s.fuel]} до${NB}${litres(m[s.fuel])}`;
    if (role === 'now') return `Компрессора нет, зато можно купить сейчас. Ваш мотор ${nw(m)} заведет.`;
    if (m === es2) return `Компактная модель с${NB}дисплеем заряда. ${upTo}.`;
    if (m === es29) return role === 'main' ? `Мотору нужно больше, чем дает ${nw(es19)}. Эта модель рассчитана на${NB}большие моторы.` : `Берите, если нужен запас на${NB}сильный мороз.`;
    if (m === es55) return role === 'main' ? `Мотору нужно больше, чем дает ${nw(es99)}. Эта модель заводит любой мотор и${NB}подкачивает колеса.` : `Заводит любой мотор и${NB}подкачивает колеса. Самый большой запас по${NB}току.`;
    return `${upTo}${m === es99 ? ' и' + NB + 'подкачивает колеса' : ''}. Вашему мотору хватит${spare ? ' с' + NB + 'большим запасом' : ''}.`;
  }

  const ROLE = { main: 'Рекомендуем', alt: 'Тоже подойдет', now: 'Без' + NB + 'компрессора' };
  function renderResult() {
    const s = full();
    const list = is24() ? [] : pick(s);
    root.dataset.view = 'result';
    $$('[data-quiz-card]', el.cards).forEach((c) => { c.hidden = c.dataset.quizCard !== 'v24' || !is24(); });
    list.forEach((r, i) => {
      const card = $(`[data-quiz-card="${r.m.id}"]`, el.cards);
      const role = $('[data-quiz-role]', card);
      const text = $('[data-quiz-why]', card);
      role.textContent = ROLE[r.role];
      role.classList.toggle('is-main', r.role === 'main');
      text.innerHTML = why(r, s);
      role.hidden = text.hidden = card.hidden = false;
      card.style.setProperty('--i', String(i));
      el.cards.appendChild(card); // порядок карточек = порядок рекомендации, в том числе для клавиатуры
    });
    el.cards.dataset.count = String(is24() ? 1 : list.length);
    // заголовок один: вместо вопроса блока становится ответом
    el.title.textContent = is24() || list.filter((r) => r.role !== 'now').length === 1 ? 'Вам подойдет эта модель' : 'Вам подойдут эти модели';
    el.sub.hidden = true;
    el.chips.replaceChildren(...asked().map((k) => {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'quiz__chip';
      b.dataset.quizEdit = k;
      b.textContent = LABEL[k](a[k]);
      return b;
    }));
    el.tools.hidden = false;
    doc.querySelectorAll('.calc-table [data-col]').forEach((c) => c.classList.toggle('is-pick', list.length > 0 && c.dataset.col === list[0].m.id));
  }

  // новый экран получает фокус; если верх блока ушел за шапку или результат начинается низко, подводим его к верху окна
  function settle(target, result) {
    target.focus({ preventScroll: true });
    const box = result ? el.title : root;
    const top = box.getBoundingClientRect().top;
    const head = parseFloat(getComputedStyle(doc.documentElement).scrollPaddingTop) || 0;
    if (top < head || (result && top > window.innerHeight * 0.4)) box.scrollIntoView({ behavior: reduce.matches ? 'auto' : 'smooth', block: 'start' });
  }

  function go(i) {
    root.dataset.dir = i < at ? 'back' : 'next';
    at = i;
    const q = renderStep();
    save();
    settle(q);
  }
  function finish() {
    editing = false;
    renderResult();
    save();
    settle(el.title, true);
  }
  function forward() {
    if (done() && (editing || is24() || at === flow().length - 1)) { finish(); return; }
    // при правке вида техники появились вопросы без ответа: идем к первому из них
    const empty = flow().findIndex((k) => a[k] == null);
    const next = editing ? empty : at + 1;
    editing = false;
    go(next > -1 ? next : at + 1);
  }

  root.addEventListener('click', (e) => {
    const b = e.target instanceof Element ? e.target.closest('button') : null;
    if (!b) return;
    if (peek) peek.hidden = true; // подсказка консультанта на телефоне закрывает ответы
    if (b.dataset.quizSet) {
      const k = b.dataset.quizSet;
      // другой вид техники: объем спрашиваем заново, границы у него свои
      if (k === 'type' && a.type !== b.dataset.value) delete a.vol;
      a[k] = b.dataset.value;
      forward();
      return;
    }
    if (b.dataset.quizVol) {
      const [min, max] = RANGE[a.type] || RANGE.car;
      range.value = String(Math.min(max, Math.max(min, value() + Number(b.dataset.quizVol))) / 10);
      renderVolume();
      return;
    }
    if (b.hasAttribute('data-quiz-next')) { a.vol = renderVolume(); forward(); return; }
    if (b.hasAttribute('data-quiz-back')) {
      if (editing && done()) finish(); else if (at > 0) { editing = false; go(at - 1); }
      return;
    }
    if (b.dataset.quizEdit) { editing = true; go(flow().indexOf(b.dataset.quizEdit)); return; }
    if (b.hasAttribute('data-quiz-restart')) { a = {}; editing = false; go(0); }
  });
  range.addEventListener('input', renderVolume);

  // возврат из карточки товара: показываем то, на чем остановились
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch { saved = null; }
  if (saved && saved.a) {
    Object.keys(ALLOWED).forEach((k) => { if (ALLOWED[k].includes(saved.a[k])) a[k] = saved.a[k]; });
    const r = RANGE[a.type];
    if (r && Number.isInteger(saved.a.vol) && saved.a.vol >= r[0] && saved.a.vol <= r[1]) a.vol = saved.a.vol;
    if (a.type) {
      const empty = asked().findIndex((k) => a[k] == null);
      at = Math.min(Math.max(0, saved.at | 0), empty > -1 ? empty : asked().length - 1);
    }
  }
  if (!a.type) { a = {}; at = 0; }
  renderStep();
  if (saved && saved.result && done()) renderResult();
})();
