/* reviews: лента отзывов (src/pages/reviews.html). Фильтр по типу и модели, новые пачки сами появляются при прокрутке.
   Первые карточки уже в HTML, остальные лежат в data-rev-src (/assets/data/reviews.json) и грузятся, когда понадобятся.
   После AUTO пачек подряд лента ждет кнопку «Показать еще»: иначе до подвала сайта не долистать. */
(function () {
  'use strict';

  var SIZE = 24, AUTO = 12;
  var box = document.querySelector('[data-rev]');
  if (!box) return;
  var bar = box.querySelector('[data-rev-bar]');
  var body = box.querySelector('[data-rev-body]');
  var more = box.querySelector('[data-rev-more]');
  var status = box.querySelector('[data-rev-status]');
  var chips = Array.prototype.slice.call(box.querySelectorAll('[data-rev-chip]'));
  var own = Array.prototype.slice.call(body.querySelectorAll('[data-rev-item]'));
  var src = box.getAttribute('data-rev-src');
  var tail = src ? null : [];   // null: еще не загружено
  var loading = null, filter = 'all', queue = [], auto = 0;

  function fits(product, type) { return filter === 'all' || filter === type || filter === product; }

  function load() {
    if (tail) return Promise.resolve();
    if (!loading) {
      loading = fetch(src).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(function (list) { tail = list; })
        .catch(function () { loading = null; throw new Error('reviews'); });
    }
    return loading;
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  }
  function line(card, label, text) {
    if (!text) return;
    var p = el('p', 'review-card__text');
    if (label) { p.appendChild(el('b', '', label)); p.appendChild(document.createTextNode(' ')); }
    p.appendChild(document.createTextNode(text));
    card.appendChild(p);
  }
  function card(r) {   // та же разметка, что в partials/review-item.html
    var li = el('li'), a = el('article', 'review-card rev-card'), top = el('p', 'rev-card__top'), stars = el('span', 'rev-stars'), foot = el('p', 'rev-card__foot');
    stars.setAttribute('role', 'img');
    stars.setAttribute('aria-label', 'Оценка ' + r.rating + ' из 5');
    stars.style.setProperty('--r', r.rating);
    top.appendChild(el('b', 'rev-card__name', r.name));
    top.appendChild(stars);
    a.appendChild(top);
    line(a, '', r.text); line(a, 'Достоинства', r.pros); line(a, 'Недостатки', r.cons);
    var link = el('a', '', r.model), time = el('time', '', r.dateFmt);
    link.href = r.url; time.dateTime = r.dateIso;
    foot.appendChild(link); foot.appendChild(time);
    if (r.sourceName) foot.appendChild(el('span', '', r.sourceName));
    a.appendChild(foot);
    li.appendChild(a);
    return li;
  }

  function add() {
    if (!queue.length) return;
    var ul = el('ul', 'rev-batch');
    queue.splice(0, SIZE).forEach(function (r) { ul.appendChild(card(r)); });
    body.appendChild(ul);
  }

  function refresh() { more.hidden = !(tail ? queue.length : src) || auto < AUTO; }

  function near() { return body.getBoundingClientRect().bottom < window.innerHeight + 1400; }

  function pump() {
    if (auto >= AUTO || !near()) return;
    if (!tail) { load().then(start, function () { auto = AUTO; refresh(); }); return; }
    if (!queue.length) return;
    auto += 1;
    add();
    refresh();
    window.requestAnimationFrame(pump);
  }

  function start() {
    queue = tail.filter(function (r) { return fits(r.product, r.type); });
    pump();
  }

  function apply(key) {
    filter = key; auto = 0; queue = [];
    chips.forEach(function (c) { c.setAttribute('aria-pressed', c.getAttribute('data-rev-chip') === key ? 'true' : 'false'); });
    var shown = 0;
    own.forEach(function (li) { li.hidden = !fits(li.getAttribute('data-rev-item'), li.getAttribute('data-rev-type')); if (!li.hidden) shown += 1; });
    Array.prototype.slice.call(body.querySelectorAll('.rev-batch')).slice(1).forEach(function (ul) { ul.remove(); });
    // лента уже уехала вверх: возвращаем к первому отзыву под строкой фильтра
    var target = body.getBoundingClientRect().top + window.scrollY - (parseFloat(getComputedStyle(bar).top) || 0) - bar.offsetHeight - 12;
    if (window.scrollY > target) window.scrollTo({ top: target, behavior: 'instant' });
    load().then(function () {
      start();
      if (status) status.textContent = 'Показаны отзывы: ' + (shown + tail.filter(function (r) { return fits(r.product, r.type); }).length);
    }, function () { auto = AUTO; refresh(); });
  }

  chips.forEach(function (c) {
    c.addEventListener('click', function () {
      apply(c.getAttribute('data-rev-chip'));
      var list = c.closest('ul'), b = c.getBoundingClientRect(), r = list.getBoundingClientRect();
      list.scrollTo({ left: list.scrollLeft + b.left - r.left - (r.width - b.width) / 2, behavior: 'smooth' });
    });
  });
  more.querySelector('button').addEventListener('click', function () { auto = 0; more.hidden = true; if (tail) pump(); else load().then(start, function () { auto = AUTO; refresh(); }); });

  var frame = 0;
  function onScroll() {
    if (frame) return;
    frame = window.requestAnimationFrame(function () {
      frame = 0;
      bar.classList.toggle('is-stuck', bar.getBoundingClientRect().top <= (parseFloat(getComputedStyle(bar).top) || 0) + 0.5 && window.scrollY > 0);
      if (tail === null || queue.length) pump();
    });
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  onScroll();
})();
