/* faq: поиск по банку вопросов (src/pages/faq.html). Ищет по вопросу и ответу, пустые группы прячет, найденное раскрывает от трех букв.
   Слова сравниваются по началу без окончания: «мороз» находит «на морозе», «гарантия» находит «гарантии». */
(function () {
  'use strict';

  var form = document.querySelector('[data-faq-search]');
  var root = document.querySelector('[data-faq]');
  if (!form || !root) return;
  form.hidden = false;
  var input = form.querySelector('input');
  var empty = root.querySelector('[data-faq-empty]');
  var clean = function (s) { return s.toLowerCase().replace(/ё/g, 'е').replace(/[\u00a0\s]+/g, ' ').replace(/[^a-zа-я0-9 ]/g, ''); };
  var groups = Array.prototype.map.call(root.querySelectorAll('[data-faq-group]'), function (el) {
    return {
      el: el,
      items: Array.prototype.map.call(el.querySelectorAll('.accordion__item'), function (it) {
        return { el: it, text: ' ' + clean(it.textContent), btn: it.querySelector('.accordion__btn'), was: it.classList.contains('is-open') };
      })
    };
  });

  function stem(w) { return w.length > 5 ? w.slice(0, -2) : (w.length > 3 ? w.slice(0, -1) : w); }

  function open(it, on) {
    it.el.classList.toggle('is-open', on);
    it.btn.setAttribute('aria-expanded', String(on));
  }

  function run() {
    var words = clean(input.value).split(' ').filter(Boolean).map(stem);
    var found = 0;
    groups.forEach(function (g) {
      var shown = 0;
      g.items.forEach(function (it) {
        var ok = words.every(function (w) { return it.text.indexOf(' ' + w) !== -1; });
        it.el.hidden = !ok;
        if (ok) shown += 1;
        if (!words.length) open(it, it.was);
      });
      g.el.hidden = !shown;
      found += shown;
    });
    empty.hidden = found > 0;
    // нашлось мало: ответы видны сразу
    if (words.length && found && found <= 3) groups.forEach(function (g) { g.items.forEach(function (it) { if (!it.el.hidden) open(it, true); }); });
    root.classList.toggle('is-filtered', words.length > 0);
  }

  input.addEventListener('input', run);
  form.addEventListener('submit', function (e) { e.preventDefault(); run(); });
  // чип раздела при активном поиске: показываем все вопросы, иначе раздел может быть скрыт
  document.querySelectorAll('[data-secnav] a').forEach(function (a) {
    a.addEventListener('click', function () { if (input.value) { input.value = ''; run(); } });
  });
})();
