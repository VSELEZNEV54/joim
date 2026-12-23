/* manual: схема устройства (partials/manual-scheme.html). Номер на чертеже и строка списка подсвечивают друг друга:
   мышью при наведении, на телефоне и с клавиатуры по нажатию. На узком экране нажатый номер подводит к своей строке. */
(function () {
  'use strict';

  document.querySelectorAll('[data-scheme]').forEach(function (root) {
    var pinned = '';
    var all = Array.prototype.slice.call(root.querySelectorAll('[data-mark],[data-part],[data-dot],[data-line]'));
    var id = function (el) { return el.dataset.mark || el.dataset.part || el.dataset.dot || el.dataset.line; };

    function show(n) {
      all.forEach(function (el) { el.classList.toggle('is-on', !!n && id(el) === n); });
      root.classList.toggle('has-on', !!n);
    }

    root.querySelectorAll('[data-mark],[data-part]').forEach(function (el) {
      var n = id(el);
      el.addEventListener('pointerenter', function (e) { if (e.pointerType === 'mouse') show(n); });
      el.addEventListener('pointerleave', function (e) { if (e.pointerType === 'mouse') show(pinned); });
      el.addEventListener('click', function () {
        pinned = pinned === n ? '' : n;
        show(pinned);
        var row = root.querySelector('[data-part="' + n + '"]');
        if (pinned && el.dataset.mark && row) {
          var box = row.getBoundingClientRect();
          if (box.bottom > window.innerHeight || box.top < 120) row.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        }
      });
    });
  });
})();
