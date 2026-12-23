/* product: скрипт страницы товара (src/templates/product.html).
   Галерея (стрелки, миниатюры столбцом или строкой, свайп через scroll-snap, клавиши, видео по клику, запасной адрес для легких
   копий кадров), счетчик количества, прилипание панели покупки на компьютере, липкая нижняя панель на узком экране,
   стрелки ленты отзывов.
   Корзина, избранное, окна и аккордеон живут в main.js. */
(function () {
  'use strict';

  var doc = document;
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  var $ = function (sel, root) { return (root || doc).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || doc).querySelectorAll(sel)); };

  /* ---------- Галерея ---------- */
  function initGallery(box) {
    var track = $('[data-gallery-track]', box);
    // кадры, скрытые стилями, в листании не участвуют: у них нет ни места в ленте, ни миниатюры
    var shown = function (el) { return el.offsetWidth > 0; };
    var slides = $$('[data-gallery-slide]', box).filter(shown);
    var thumbs = $$('[data-gallery-thumb]', box).filter(shown);
    var thumbsBox = $('[data-gallery-thumbs]', box);
    var prev = $('[data-gallery-prev]', box);
    var next = $('[data-gallery-next]', box);
    var counter = $('[data-gallery-current]', box);
    if (!track || !slides.length) return;
    var index = 0;
    var frame = 0;
    var lock = 0;

    function stopVideo(slide) {
      var video = $('video', slide);
      if (video && !video.paused) video.pause();
    }

    // лента миниатюр стоит столбцом слева от окна (компьютер) или строкой под ним (узкий экран)
    function thumbsVertical() {
      return !!thumbsBox && window.getComputedStyle(thumbsBox).flexDirection === 'column';
    }

    // миниатюра активного кадра всегда видна в своей ленте (страницу при этом не двигаем)
    function revealThumb(btn) {
      if (!thumbsBox) return;
      var vertical = thumbsVertical();
      var size = vertical ? thumbsBox.clientHeight : thumbsBox.clientWidth;
      var full = vertical ? thumbsBox.scrollHeight : thumbsBox.scrollWidth;
      if (full <= size + 1) return;
      var item = btn.parentElement;
      var boxRect = thumbsBox.getBoundingClientRect();
      var itemRect = item.getBoundingClientRect();
      var pos = vertical ? thumbsBox.scrollTop : thumbsBox.scrollLeft;
      var start = (vertical ? itemRect.top - boxRect.top : itemRect.left - boxRect.left) + pos;
      var length = vertical ? itemRect.height : itemRect.width;
      var pad = 16;
      var to = null;
      if (start - pad < pos) to = start - pad;
      else if (start + length + pad > pos + size) to = start + length + pad - size;
      if (to === null) return;
      var opts = { behavior: reduce.matches ? 'auto' : 'smooth' };
      opts[vertical ? 'top' : 'left'] = Math.max(0, to);
      thumbsBox.scrollTo(opts);
    }

    function setActive(i) {
      if (i !== index) stopVideo(slides[index]);
      index = i;
      thumbs.forEach(function (btn, n) {
        var on = n === i;
        btn.classList.toggle('is-active', on);
        if (on) { btn.setAttribute('aria-current', 'true'); revealThumb(btn); }
        else btn.removeAttribute('aria-current');
      });
      box.classList.toggle('no-count', /--(scheme|video)/.test(slides[i].className)); // счетчик закрывал подписи схемы и время ролика
      if (counter) counter.textContent = (i < 9 ? '0' : '') + String(i + 1);
      if (prev) prev.disabled = i === 0;
      if (next) next.disabled = i === slides.length - 1;
    }

    function unlock() { window.clearTimeout(lock); lock = 0; }

    function sync() {
      frame = 0;
      if (lock) return;
      var width = track.clientWidth;
      if (!width) return;
      var i = Math.max(0, Math.min(slides.length - 1, Math.round(track.scrollLeft / width)));
      if (i !== index) setActive(i);
    }

    // Переход по кнопке или миниатюре: состояние меняется сразу, а пока лента едет, события прокрутки его не трогают.
    function go(i, instant) {
      var to = Math.max(0, Math.min(slides.length - 1, i));
      var smooth = !(instant || reduce.matches);
      setActive(to);
      unlock();
      if (smooth) lock = window.setTimeout(function () { lock = 0; sync(); }, 800);
      track.scrollTo({ left: to * track.clientWidth, behavior: smooth ? 'smooth' : 'auto' });
    }

    track.addEventListener('scroll', function () {
      if (!frame) frame = window.requestAnimationFrame(sync);
    }, { passive: true });
    track.addEventListener('scrollend', function () { unlock(); sync(); });
    // палец или колесо перехватывают ленту: дальше состояние снова идет за прокруткой
    ['touchstart', 'wheel'].forEach(function (type) { track.addEventListener(type, unlock, { passive: true }); });

    // остальные кадры подгружаются заранее при первом обращении к галерее: листание без пустых окон
    var warmed = false;
    function warm() {
      if (warmed) return;
      warmed = true;
      slides.forEach(function (slide) {
        $$('img[loading="lazy"]', slide).forEach(function (img) { img.loading = 'eager'; });
      });
    }
    ['pointerenter', 'touchstart', 'focusin'].forEach(function (type) {
      box.addEventListener(type, warm, { passive: true, once: true });
    });

    thumbs.forEach(function (btn, n) {
      btn.addEventListener('click', function () { warm(); go(n); });
    });
    if (prev) prev.addEventListener('click', function () { warm(); go(index - 1); });
    if (next) next.addEventListener('click', function () { warm(); go(index + 1); });

    // стрелки клавиатуры, когда фокус в окне галереи (кроме плеера: там они перематывают ролик)
    box.addEventListener('keydown', function (e) {
      if (e.target && e.target.tagName === 'VIDEO') return;
      if (e.key === 'ArrowRight') { e.preventDefault(); go(index + 1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); go(index - 1); }
    });

    // видео: ролик начинает грузиться только после клика по постеру
    $$('[data-video-play]', box).forEach(function (btn) {
      btn.addEventListener('click', function () {
        var video = $('video', btn.parentElement);
        if (!video) return;
        video.hidden = false;
        btn.hidden = true;
        var started = video.play();
        if (started && typeof started.catch === 'function') started.catch(function () { /* автозапуск запрещен: остаются кнопки плеера */ });
        video.focus({ preventScroll: true });
      });
    });

    // легкие копии кадров (миниатюра .thumb.webp, комплект .webp): если файла нет, ставим исходный кадр из data-full
    function fallback(img) {
      var full = img.getAttribute('data-full');
      if (!full || img.getAttribute('src') === full) return;
      img.removeAttribute('data-full');
      img.src = full;
      var link = img.closest('[data-lightbox]');
      if (link) link.setAttribute('href', full);
    }
    box.addEventListener('error', function (e) {
      if (e.target && e.target.tagName === 'IMG') fallback(e.target);
    }, true);
    $$('img[data-full]', box).forEach(function (img) {
      if (img.complete && img.naturalWidth === 0 && img.getAttribute('src')) fallback(img);
    });

    // пока дальше в ленте есть скрытые миниатюры, ее край (нижний у столбца, правый у строки) тает
    function markThumbs() {
      if (!thumbsBox) return;
      var rest = thumbsVertical()
        ? thumbsBox.scrollHeight - thumbsBox.clientHeight - thumbsBox.scrollTop
        : thumbsBox.scrollWidth - thumbsBox.clientWidth - thumbsBox.scrollLeft;
      thumbsBox.classList.toggle('has-more', rest > 8);
    }
    if (thumbsBox) thumbsBox.addEventListener('scroll', markThumbs, { passive: true });

    // после поворота экрана и смены ширины окно остается на своем кадре
    var resizeTimer = 0;
    window.addEventListener('resize', function () {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(function () { track.scrollLeft = index * track.clientWidth; markThumbs(); }, 120);
    });

    setActive(0);
    markThumbs();
  }

  /* ---------- Количество: значение уходит кнопкам «В корзину» через data-qty ---------- */
  function initQty() {
    var box = $('[data-qty-box]');
    if (!box) return;
    var dec = $('[data-qty-dec]', box);
    var inc = $('[data-qty-inc]', box);
    var out = $('[data-qty-val]', box);
    var MAX = 99;
    var value = 1;
    function set(v) {
      value = Math.max(1, Math.min(MAX, v));
      out.textContent = String(value);
      dec.disabled = value <= 1;
      inc.disabled = value >= MAX;
      $$('.pdp [data-add-to-cart], .pdp-bar [data-add-to-cart]').forEach(function (btn) { btn.setAttribute('data-qty', String(value)); });
    }
    dec.addEventListener('click', function () { set(value - 1); });
    inc.addEventListener('click', function () { set(value + 1); });
    set(1);
  }

  /* ---------- Панель покупки справа: прилипание на компьютере ----------
     Само прилипание задано в product.css (под шапкой). Если панель выше свободной части окна, она прилипает нижним краем:
     отступ сверху становится отрицательным (переменная --side-top), заголовок уходит под шапку, а цена, кнопки и условия
     доставки остаются на экране, пока прокручивается левая колонка. */
  function initSide() {
    var side = $('.pdp__side');
    if (!side) return;
    var timer = 0;
    function check() {
      side.style.removeProperty('--side-top');
      var style = window.getComputedStyle(side);
      if (style.position !== 'sticky') return;
      var top = parseFloat(style.top) || 0;
      var room = window.innerHeight - side.offsetHeight - 16;
      if (room < top) side.style.setProperty('--side-top', Math.round(room) + 'px');
    }
    function later() { window.clearTimeout(timer); timer = window.setTimeout(check, 120); }
    check();
    window.addEventListener('resize', later);
    window.addEventListener('load', check);
    if ('ResizeObserver' in window) new ResizeObserver(later).observe(side);
  }

  /* ---------- Липкая нижняя панель покупки (узкий экран) ----------
     Видна, пока основной кнопки нет на экране. Над формой внизу страницы и над футером прячется: не закрывает поля и ссылки. */
  /* ---------- Липкая полоса разделов: подсветка раздела на экране ---------- */
  function initNav() {
    var links = $$('[data-pdp-nav-links] a');
    if (!links.length || !('IntersectionObserver' in window)) return;
    var targets = links.map(function (a) {
      var el = document.getElementById(a.getAttribute('href').slice(1));
      return el ? (el.closest('section') || el) : null;
    });
    var shown = new Set();
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { if (e.isIntersecting) shown.add(e.target); else shown.delete(e.target); });
      var active = -1;
      targets.forEach(function (t, i) { if (t && shown.has(t) && active < 0) active = i; });
      links.forEach(function (a, i) { if (i === active) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
      var cur = links[active];
      if (cur && cur.parentElement && cur.parentElement.parentElement) {
        var box = cur.parentElement.parentElement;
        // активный раздел встает в середину строки: слева и справа видны соседние
        if (box.scrollWidth > box.clientWidth + 1) {
          var c = cur.getBoundingClientRect(), row = box.getBoundingClientRect();
          box.scrollTo({ left: box.scrollLeft + c.left - row.left - (row.width - c.width) / 2, behavior: 'smooth' });
        }
      }
    }, { rootMargin: '-45% 0px -50% 0px' });
    targets.forEach(function (t) { if (t) io.observe(t); });
  }

  function initBar() {
    var bar = $('[data-buy-bar]');
    var buy = $('[data-buy]'); // ряда покупки в панели справа больше нет: кнопки стоят на первом экране
    if (!bar || !('IntersectionObserver' in window)) return;
    var hero = $('.pdp-hero__buy');
    var state = { buy: !!buy, hero: !!hero, end: false };
    var apply = function () { bar.classList.toggle('is-visible', !state.buy && !state.hero && !state.end); };
    // «на экране» значит видна хотя бы половина ряда с кнопкой, а не его краешек
    var buyIo = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) { state.buy = entry.intersectionRatio >= 0.5; });
      apply();
    }, { rootMargin: '-88px 0px 0px 0px', threshold: [0, 0.5, 1] });
    if (buy) buyIo.observe(buy);
    // первый экран: пока до его кнопок не долистали, панель тоже не нужна, она закрывала бы название модели.
    // Нижняя граница отодвинута далеко вниз, поэтому «ниже экрана» считается как «видно»
    if (hero) {
      new IntersectionObserver(function (entries) {
        state.hero = entries[entries.length - 1].intersectionRatio >= 0.5;
        apply();
      }, { rootMargin: '-88px 0px 100000px 0px', threshold: [0, 0.5, 1] }).observe(hero);
    }
    var seen = [];
    var endIo = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        var i = seen.indexOf(entry.target);
        if (entry.isIntersecting && i < 0) seen.push(entry.target);
        if (!entry.isIntersecting && i >= 0) seen.splice(i, 1);
      });
      state.end = seen.length > 0;
      apply();
    }, { rootMargin: '0px 0px -120px 0px' });
    $$('.pdp-ask__card, .footer').forEach(function (el) { endIo.observe(el); });
  }

  /* ---------- Отзывы: стрелки не нужны, если все карточки помещаются ---------- */
  function initReviews() {
    var track = $('.pdp-reviews__track');
    var nav = $('.pdp-reviews__nav');
    if (!track || !nav) return;
    var check = function () { nav.classList.toggle('is-static', track.scrollWidth <= track.clientWidth + 2); };
    check();
    window.addEventListener('resize', check);
    window.addEventListener('load', check);
  }

  function init() {
    $$('[data-gallery]').forEach(initGallery);
    initQty();
    initSide();
    initBar();
    initNav();
    initReviews();
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init);
  else init();
})();
