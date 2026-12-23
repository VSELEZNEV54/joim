/* reels: лента «JOIM в деле» и окно ролика (главная и карточки товаров).
   Лента листается сама (около 50 px в секунду) и бесконечна: элементы списка дублируются.
   На старте по центру экрана стоит карточка с data-reels-start. Мышью ленту можно тянуть, отпущенная она катится по инерции.
   Останавливается, пока на ней курсор, пока ее тянут или листают пальцем, при фокусе с клавиатуры, когда она вне экрана
   и по кнопке «Остановить ленту». Курсор ушел с ленты: она снова едет. Повторы роликов (одинаковый data-full) убираются.
   При «уменьшить движение» лента стоит. */
(function () {
  'use strict';
  const doc = document;
  const $ = (s, el = doc) => el.querySelector(s);
  const $$ = (s, el = doc) => Array.from(el.querySelectorAll(s));
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const fine = window.matchMedia('(hover: hover) and (pointer: fine)');

  /* ---------- Лента роликов ---------- */
  function initReels() {
    const root = $('[data-reels]');
    if (!root) return;
    const track = $('[data-reels-track]', root);
    const list = $('[data-reels-list]', root);
    const toggle = $('[data-reels-toggle]', root);
    const label = $('[data-reels-label]', root);
    const cursor = $('[data-reels-cursor]', root);
    const cursorText = cursor ? $('[data-reels-cursor-text]', cursor) : null;
    if (!track || !list) return;

    // на карточке товара ролики модели стоят первыми, общий список за ними: второй раз тот же ролик не показываем
    const seen = new Set();
    $$(':scope > li', list).forEach((li) => {
      const b = $('[data-reel]', li);
      const key = b && (b.getAttribute('data-full') || b.getAttribute('data-video'));
      if (!key) return;
      if (seen.has(key)) li.remove(); else seen.add(key);
    });

    // копии для бесконечной прокрутки: недоступны читалке и клавиатуре. Короткому списку на широком экране одной копии мало:
    // добавляем круги, пока за первым кругом не наберется ширина экрана
    const originals = $$(':scope > li', list);
    const addRound = () => originals.forEach((li) => {
      const c = li.cloneNode(true);
      c.setAttribute('aria-hidden', 'true');
      c.classList.add('is-clone');
      c.removeAttribute('data-reels-start');
      $$('button, a', c).forEach((b) => b.setAttribute('tabindex', '-1'));
      list.appendChild(c);
    });
    addRound();
    const round = originals.length ? list.children[originals.length].offsetLeft - list.children[0].offsetLeft : 0;
    for (let n = 1; round > 0 && n * round < Math.max(track.clientWidth, window.screen.width) && n < 5; n += 1) addRound();

    // ролики в карточках играют без звука, когда карточка видна (если адрес ролика уже есть)
    const cardVideos = () => $$('[data-reel]', list).forEach((btn) => {
      const src = btn.getAttribute('data-video');
      if (!src || btn._video || reduce.matches) return;
      const v = doc.createElement('video');
      v.muted = true; v.loop = true; v.playsInline = true; v.preload = 'none';
      v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.setAttribute('aria-hidden', 'true');
      v.poster = btn.getAttribute('data-poster') || '';
      v.src = src;
      const img = $('img', btn);
      if (img) img.after(v); else btn.prepend(v);
      btn._video = v;
    });
    cardVideos();
    const cardIo = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        const v = e.target._video;
        if (!v) return;
        if (e.isIntersecting) { const p = v.play(); if (p && p.catch) p.catch(() => {}); } else v.pause();
      });
    }, { threshold: 0.2 }) : null; // видимость на экране, а не внутри ленты: иначе ролики качаются до прокрутки к ней
    if (cardIo) $$('[data-reel]', list).forEach((b) => cardIo.observe(b));

    let pos = track.scrollLeft;
    let last = 0;
    let raf = 0;
    let half = 0;
    const hold = { hover: false, focus: false, touch: false, drag: false, user: false, hidden: false, off: false };
    let touchTimer = 0;
    const SPEED = 50; // px в секунду

    // длина одного круга ленты; без анимации копии скрыты, круга нет и переход через середину выключен
    const measure = () => {
      const first = list.children[originals.length];
      const h = first && first.offsetParent ? first.offsetLeft - list.children[0].offsetLeft : 0;
      half = h > 0 ? h : 0;
    };
    const paused = () => reduce.matches || hold.hover || hold.focus || hold.touch || hold.drag || hold.user || hold.hidden || hold.off;
    const tick = (t) => {
      raf = 0;
      if (paused()) { last = 0; return; }
      if (last) {
        pos += Math.min(64, t - last) * SPEED / 1000;
        if (half && pos >= half) pos -= half;
        track.scrollLeft = pos;
      }
      last = t;
      raf = requestAnimationFrame(tick);
    };
    const run = () => { if (!raf && !paused()) { pos = track.scrollLeft; last = 0; raf = requestAnimationFrame(tick); } };
    const sync = () => { if (paused() && raf) { cancelAnimationFrame(raf); raf = 0; } run(); };

    // ручная прокрутка: позиция берется из ленты, переход через середину незаметен
    const wrap = (v) => { if (half) { while (v < 0) v += half; while (v >= half) v -= half; } return v; };
    const setPos = (v) => { pos = wrap(v); track.scrollLeft = pos; };
    track.addEventListener('scroll', () => {
      if (raf || drag) return;
      if (half && (track.scrollLeft >= half + 1 || track.scrollLeft < 1)) track.scrollLeft = wrap(track.scrollLeft);
      pos = track.scrollLeft;
    }, { passive: true });

    // мышью ленту тянут; отпущенная, она катится по инерции, клик после протяжки не открывает ролик
    let drag = null;
    let glide = 0;
    let justDragged = false;
    const endDrag = () => { hold.drag = false; root.classList.remove('is-dragging'); if (cursor) cursor.classList.remove('is-drag'); if (cursorText) cursorText.textContent = 'Смотреть полностью'; sync(); };
    track.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      e.preventDefault(); // без выделения текста и перетаскивания картинок
      cancelAnimationFrame(glide); glide = 0;
      drag = { id: e.pointerId, x: e.clientX, start: track.scrollLeft, lastX: e.clientX, lastT: performance.now(), v: 0, moved: false };
      hold.drag = true; sync();
    });
    window.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x;
      if (!drag.moved) {
        if (Math.abs(dx) < 6) return;
        drag.moved = true;
        root.classList.add('is-dragging');
        if (cursor) cursor.classList.add('is-drag');
        if (cursorText) cursorText.textContent = 'Листайте';
      }
      const now = performance.now();
      const dt = Math.max(1, now - drag.lastT);
      drag.v = 0.7 * ((drag.lastX - e.clientX) / dt) + 0.3 * drag.v;
      drag.lastX = e.clientX; drag.lastT = now;
      let v = drag.start - dx;
      if (half && v < 0) { drag.start += half; v += half; }
      if (half && v >= half) { drag.start -= half; v -= half; }
      track.scrollLeft = v; pos = v;
    });
    const release = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const d = drag; drag = null;
      if (!d.moved) { endDrag(); return; }
      justDragged = true;
      setTimeout(() => { justDragged = false; }, 0);
      let v = Math.max(-3, Math.min(3, d.v)) * 16; // px за кадр
      let lastT = 0;
      const step = (t) => {
        const k = lastT ? Math.min(3, (t - lastT) / 16.7) : 1;
        lastT = t;
        setPos(pos + v * k);
        v *= Math.pow(0.93, k);
        if (Math.abs(v) > 0.4) glide = requestAnimationFrame(step); else { glide = 0; endDrag(); }
      };
      glide = requestAnimationFrame(step);
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    window.addEventListener('click', (e) => { if (justDragged && track.contains(e.target)) { e.preventDefault(); e.stopImmediatePropagation(); justDragged = false; } }, true);

    track.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') { hold.hover = true; sync(); } });
    track.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') { hold.hover = false; sync(); } });
    let keyboard = false;
    doc.addEventListener('keydown', (e) => { if (e.key === 'Tab') keyboard = true; }, true);
    doc.addEventListener('pointerdown', () => { keyboard = false; }, true);
    track.addEventListener('focusin', () => { if (!keyboard) return; hold.focus = true; sync(); });
    track.addEventListener('focusout', (e) => { if (!track.contains(e.relatedTarget)) { hold.focus = false; sync(); } });
    const touchStart = () => { clearTimeout(touchTimer); hold.touch = true; sync(); };
    const touchEnd = () => { clearTimeout(touchTimer); touchTimer = setTimeout(() => { hold.touch = false; sync(); }, 2500); };
    track.addEventListener('touchstart', touchStart, { passive: true });
    track.addEventListener('touchend', touchEnd, { passive: true });
    track.addEventListener('wheel', (e) => { if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) { touchStart(); touchEnd(); } }, { passive: true });

    if (toggle) {
      toggle.addEventListener('click', () => {
        hold.user = !hold.user;
        toggle.setAttribute('aria-pressed', String(hold.user));
        if (label) label.textContent = hold.user ? 'Запустить ленту' : 'Остановить ленту';
        sync();
      });
    }
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([e]) => { hold.off = !e.isIntersecting; sync(); }).observe(track);
    }
    doc.addEventListener('visibilitychange', () => { hold.hidden = doc.hidden; sync(); });
    reduce.addEventListener('change', () => { root.classList.toggle('is-static', reduce.matches); measure(); sync(); });
    root.classList.toggle('is-static', reduce.matches);
    window.addEventListener('resize', () => { measure(); pos = track.scrollLeft; });
    window.addEventListener('load', measure);
    measure();
    const start = $(':scope > [data-reels-start]', list);
    if (start) {
      const center = start.offsetLeft - list.children[0].offsetLeft + parseFloat(getComputedStyle(list).paddingLeft) + start.offsetWidth / 2;
      setPos(center - track.clientWidth / 2);
    }
    run();

    // курсор «Смотреть полностью» вместо стрелки над карточкой
    if (cursor) {
      let shown = false;
      track.addEventListener('pointermove', (e) => {
        if (e.pointerType !== 'mouse' || !fine.matches) return;
        const on = !!e.target.closest('[data-reel]') || root.classList.contains('is-dragging');
        cursor.style.translate = `${e.clientX}px ${e.clientY}px`;
        if (on !== shown) { shown = on; cursor.classList.toggle('is-on', on); }
      });
      track.addEventListener('pointerleave', () => { if (drag) return; shown = false; cursor.classList.remove('is-on'); });
    }
  }

  /* ---------- Окно ролика: со звуком и кнопками управления ---------- */
  function initReelDialog() {
    const dlg = $('#reel');
    if (!dlg) return;
    const media = $('[data-reel-media]', dlg);
    const title = $('[data-reel-title]', dlg);
    const note = $('[data-reel-note]', dlg);
    $$('[data-reel]').forEach((b) => { b.setAttribute('data-dialog-open', 'reel'); b.setAttribute('aria-haspopup', 'dialog'); });
    // захват: окно наполняется раньше, чем main.js его откроет
    doc.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-reel]');
      if (!btn) return;
      // в окне полный ролик со звуком; петля из карточки только запасной вариант
      const src = btn.getAttribute('data-full') || btn.getAttribute('data-video');
      const poster = btn.getAttribute('data-poster');
      media.textContent = '';
      if (src) {
        const v = doc.createElement('video');
        v.controls = true; v.autoplay = true; v.playsInline = true;
        v.setAttribute('playsinline', '');
        if (poster) v.poster = poster;
        v.src = src;
        media.appendChild(v);
      } else if (poster) {
        const img = doc.createElement('img');
        img.src = poster; img.alt = '';
        media.appendChild(img);
      }
      title.innerHTML = btn.getAttribute('data-title') || '';
      note.hidden = !!src;
    }, true);
    const stop = () => { const v = $('video', media); if (v) { v.pause(); v.removeAttribute('src'); v.load(); } media.textContent = ''; };
    dlg.addEventListener('dialog:close', stop);
    dlg.addEventListener('close', stop);
  }


  initReels();
  initReelDialog();
})();
