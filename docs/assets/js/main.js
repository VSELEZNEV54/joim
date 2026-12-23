/* JOIM Store: общий скрипт.
   Справочник товаров (из data.js) · корзина и избранное на localStorage · уведомление «Товар в корзине» · поиск · панель каталога ·
   окна (<dialog>): меню, поиск, «Сообщить о поступлении», просмотр картинки · аккордеон · формы · шапка.
   Корзина живет на отдельной странице /cart/ (pages/cart.js): выезжающей панели больше нет, кнопка в шапке это ссылка.
   Страничные скрипты берут API из window.JOIM. */
(() => {
  'use strict';

  const doc = document;
  const root = doc.documentElement;
  const $ = (sel, ctx = doc) => ctx.querySelector(sel);
  const $$ = (sel, ctx = doc) => Array.from(ctx.querySelectorAll(sel));

  /* ---------- Справочник ----------
     store/assets/js/data.js создает сборка из src/data/products.json: цены, статусы, адреса, картинки, готовая разметка карточек
     товара в трех вариантах (плитка, «по две в ряд», строка). */
  const DATA = window.JOIM_DATA || { products: {}, categories: [], cards: {}, cardsDuo: {}, cardsRow: {}, order: [], freeDeliveryFrom: 15000 };
  const CATALOG = DATA.products;
  const FREE_DELIVERY_FROM = DATA.freeDeliveryFrom;
  const NBSP = ' ';
  const canBuy = (id) => !!CATALOG[id] && CATALOG[id].status === 'in_stock' && CATALOG[id].price != null;

  /* ---------- Помощники ---------- */
  const formatPrice = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP) + NBSP + '₽';
  const plural = (n, forms) => {
    const a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return forms[2];
    if (b > 1 && b < 5) return forms[1];
    if (b === 1) return forms[0];
    return forms[2];
  };
  const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // название товара для вставки в разметку: короткий предлог не повисает в конце строки, модель не рвется по дефису
  const nameHtml = (p) => escapeHtml(p.name).replace(/ (с|в|к|о|у|и|со|для) /g, ` $1${NBSP}`).replace(p.model, `<span class="nowrap">${p.model}</span>`);
  const icon = (name, cls) => `<svg class="icon${cls ? ' ' + cls : ''}" aria-hidden="true" focusable="false"><use href="#i-${name}"/></svg>`;
  const announce = (text) => {
    const live = $('[data-live]');
    if (!live) return;
    live.textContent = '';
    setTimeout(() => { live.textContent = text; }, 50);
  };
  const storage = (() => {
    try { const k = '__joim_test'; localStorage.setItem(k, '1'); localStorage.removeItem(k); return localStorage; }
    catch (e) { return null; }
  })();
  const priceLabel = (p) => (p.price != null ? formatPrice(p.price) : `Скоро в${NBSP}продаже`);
  // готовая карточка товара из справочника: view = 'tile' (плитка, по умолчанию) | 'duo' («по две в ряд») | 'row' (строка на всю ширину).
  // После вставки в страницу вызвать fav.sync(контейнер): расставит состояние сердец.
  const CARD_SETS = { tile: DATA.cards, duo: DATA.cardsDuo, row: DATA.cardsRow };
  const cardHtml = (id, view = 'tile') => (CARD_SETS[view] || CARD_SETS.tile || {})[id] || '';
  // маленькая темная плитка с рендером: поиск, страница корзины
  const thumbHtml = (p, cls) => `<span class="mini-tile${cls ? ' ' + cls : ''}"><img src="${p.img}" alt="" width="${p.w}" height="${p.h}" loading="lazy" decoding="async"></span>`;

  /* ---------- Корзина: данные ---------- */
  const CART_KEY = 'joim.cart.v1';
  const CART_URL = '/joim/docs/cart/';
  let memory = [];

  const sanitize = (list) => (Array.isArray(list) ? list : [])
    .filter((it) => it && canBuy(it.id))
    .map((it) => ({ id: it.id, qty: Math.min(99, Math.max(1, parseInt(it.qty, 10) || 1)) }));

  const readCart = () => {
    if (!storage) return memory;
    try { return sanitize(JSON.parse(storage.getItem(CART_KEY) || '[]')); } catch (e) { return []; }
  };
  const emitChange = () => {
    doc.dispatchEvent(new CustomEvent('cart:change', { detail: { items: cart.items(), count: cart.count(), total: cart.total() } }));
  };
  const writeCart = (list) => {
    memory = sanitize(list);
    if (storage) { try { storage.setItem(CART_KEY, JSON.stringify(memory)); } catch (e) { /* хранилище переполнено или закрыто */ } }
    renderCart();
    emitChange();
  };
  const toQty = (v) => parseInt(v, 10) || 0;

  const cart = {
    items() { return readCart().map((it) => Object.assign({}, CATALOG[it.id], { qty: it.qty, sum: CATALOG[it.id].price * it.qty })); },
    count() { return readCart().reduce((n, it) => n + it.qty, 0); },
    total() { return readCart().reduce((n, it) => n + CATALOG[it.id].price * it.qty, 0); },
    // товары со статусом «скоро» в корзину не добавляются: add вернет false
    add(id, qty = 1) {
      if (!canBuy(id)) return false;
      const n = Math.max(1, toQty(qty));
      const list = readCart();
      const found = list.find((it) => it.id === id);
      if (found) found.qty += n; else list.push({ id, qty: n });
      writeCart(list);
      return true;
    },
    // количество меньше единицы удаляет товар
    setQty(id, qty) {
      const n = toQty(qty);
      if (n < 1) { this.remove(id); return; }
      writeCart(readCart().map((it) => (it.id === id ? { id, qty: n } : it)));
    },
    remove(id) { writeCart(readCart().filter((it) => it.id !== id)); },
    clear() { writeCart([]); },
    // корзина теперь страница: open() ведет на нее, close() оставлен пустым для старых вызовов
    open() { if (location.pathname !== CART_URL) location.assign(CART_URL); },
    close() {},
  };

  /* ---------- Корзина: счетчики ----------
     Общий скрипт обновляет счетчики [data-cart-count], суммы [data-cart-total] и подпись ссылки в шапке [data-cart-button].
     Список товаров рисует страница корзины (pages/cart.js) по событию cart:change. */
  function setCounter(el, n) {
    el.textContent = String(n);
    el.classList.toggle('is-filled', n > 0);
  }

  function renderCart() {
    const count = cart.count();
    const total = cart.total();
    $$('[data-cart-count]').forEach((el) => setCounter(el, count));
    $$('[data-cart-total]').forEach((el) => { el.textContent = formatPrice(total); });
    $$('[data-cart-button]').forEach((el) => {
      el.setAttribute('aria-label', count
        ? `Корзина: ${count} ${plural(count, ['товар', 'товара', 'товаров'])} на ${formatPrice(total)}`
        : 'Корзина: пусто');
    });
  }

  // Кнопки количества и удаления работают в любой разметке: строка товара с data-id, внутри data-cart-inc / data-cart-dec / data-cart-remove.
  doc.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cart-inc], [data-cart-dec], [data-cart-remove]');
    if (!btn) return;
    const row = btn.closest('[data-id]');
    if (!row) return;
    const id = row.getAttribute('data-id');
    const current = readCart().find((it) => it.id === id);
    if (!current) return;
    if (btn.hasAttribute('data-cart-remove')) { cart.remove(id); announce(`${CATALOG[id].short}: удалено из корзины`); }
    else cart.setQty(id, current.qty + (btn.hasAttribute('data-cart-inc') ? 1 : -1));
  });

  /* ---------- «В корзину»: любая кнопка с data-add-to-cart="id" ---------- */
  // Кнопка на 1,2 с показывает «Добавлено» и при этом не меняет ширину: соседи не прыгают.
  function flashAdded(btn) {
    if (btn._timer) clearTimeout(btn._timer);
    else {
      btn._html = btn.innerHTML;
      const width = btn.getBoundingClientRect().width;
      btn.innerHTML = icon('check') + '<span>Добавлено</span>';
      if (btn.getBoundingClientRect().width > width + 0.5) btn.innerHTML = '<span>Добавлено</span>';
      btn.style.width = width + 'px';
    }
    btn.classList.add('is-added');
    btn._timer = setTimeout(() => {
      btn.classList.remove('is-added');
      btn.innerHTML = btn._html;
      btn.style.width = '';
      btn._timer = null;
    }, 1200);
  }
  function bump(sel) {
    $$(sel).forEach((el) => {
      el.classList.remove('is-bump');
      void el.offsetWidth; // перезапуск анимации
      el.classList.add('is-bump');
    });
  }
  doc.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-add-to-cart]');
    if (!btn || btn.disabled) return;
    e.preventDefault();
    const id = btn.getAttribute('data-add-to-cart');
    if (CATALOG[id] && !canBuy(id)) { openNotify(id); return; } // товар «скоро»: вместо корзины окно «Сообщить о поступлении»
    if (!cart.add(id, Math.max(1, parseInt(btn.getAttribute('data-qty'), 10) || 1))) return;
    flashAdded(btn);
    bump('.round-btn__count[data-cart-count]');
    announce(`${CATALOG[id].short}: добавлено в корзину`);
    if (btn.hasAttribute('data-cart-open')) { cart.open(); return; } // кнопка «купить сразу»: после добавления открывает страницу корзины
    if (location.pathname !== CART_URL) toast({ text: `Товар в${NBSP}корзине`, linkText: `Перейти в${NBSP}корзину`, href: CART_URL });
  });

  /* ---------- Уведомление в углу ----------
     toast({ text, linkText, href, timeout }): одно уведомление на экране, новое заменяет прежнее. Исчезает само через 4 с
     (пока на нем курсор или фокус, не исчезает), закрывается крестиком. Читалке экрана то же самое сообщает announce(). */
  let toastEl = null;
  let toastTimer = null;
  function hideToast(now) {
    const el = toastEl;
    if (!el) return;
    toastEl = null;
    clearTimeout(toastTimer);
    if (now) { el.remove(); return; }
    el.classList.add('is-closing');
    setTimeout(() => el.remove(), 220);
  }
  function toast({ text, linkText, href, timeout = 4000 }) {
    hideToast(true);
    const el = doc.createElement('div');
    el.className = 'toast';
    el.setAttribute('data-toast', '');
    el.innerHTML = `<span class="toast__icon" aria-hidden="true">${icon('check')}</span><span class="toast__main"><span class="toast__text">${escapeHtml(text)}</span>`
      + (href ? `<a class="toast__link" href="${escapeHtml(href)}">${escapeHtml(linkText || 'Открыть')}</a>` : '') + '</span>'
      + `<button class="toast__close" type="button" data-toast-close aria-label="Закрыть уведомление">${icon('close')}</button>`;
    doc.body.appendChild(el);
    toastEl = el;
    const arm = () => { clearTimeout(toastTimer); toastTimer = setTimeout(() => { if (toastEl === el) hideToast(); }, timeout); };
    el.addEventListener('mouseenter', () => clearTimeout(toastTimer));
    el.addEventListener('mouseleave', arm);
    el.addEventListener('focusin', () => clearTimeout(toastTimer));
    el.addEventListener('focusout', arm);
    el.addEventListener('click', (e) => { if (e.target.closest('[data-toast-close]')) hideToast(); });
    arm();
    return el;
  }

  /* ---------- Избранное: сердце с data-fav="id", счетчик data-fav-count ---------- */
  const FAV_KEY = 'joim.fav.v1';
  let favMemory = [];
  const readFav = () => {
    if (!storage) return favMemory;
    try { const v = JSON.parse(storage.getItem(FAV_KEY) || '[]'); return (Array.isArray(v) ? v : []).filter((id, i, a) => CATALOG[id] && a.indexOf(id) === i); }
    catch (e) { return []; }
  };
  const writeFav = (list) => {
    favMemory = list.filter((id) => CATALOG[id]);
    if (storage) { try { storage.setItem(FAV_KEY, JSON.stringify(favMemory)); } catch (e) { /* хранилище закрыто */ } }
    fav.sync();
    doc.dispatchEvent(new CustomEvent('fav:change', { detail: { items: fav.items(), count: fav.count() } }));
  };
  const fav = {
    items() { return readFav(); },
    count() { return readFav().length; },
    has(id) { return readFav().includes(id); },
    add(id) { if (CATALOG[id] && !this.has(id)) writeFav([...readFav(), id]); },
    remove(id) { if (this.has(id)) writeFav(readFav().filter((x) => x !== id)); },
    toggle(id) { if (!CATALOG[id]) return false; const on = !this.has(id); if (on) this.add(id); else this.remove(id); return on; },
    clear() { writeFav([]); },
    // расставляет состояние сердец и счетчик; scope: куда только что вставили плитки
    sync(scope = doc) {
      const list = readFav();
      $$('[data-fav]', scope).forEach((btn) => {
        const id = btn.getAttribute('data-fav');
        const on = list.includes(id);
        const name = CATALOG[id] ? CATALOG[id].short : '';
        btn.setAttribute('aria-pressed', String(on));
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-label', `${on ? 'Убрать из избранного' : 'В избранное'}: ${name}`);
      });
      $$('[data-fav-count]').forEach((el) => setCounter(el, list.length));
      // карточки, которые скрипт страницы только что вставил, получают и состояние кнопки сравнения
      if (scope !== doc) { try { cmp.sync(scope); } catch (e) { /* сравнение еще не готово */ } }
      $$('[data-fav-link]').forEach((el) => el.setAttribute('aria-label', list.length
        ? `Избранное: ${list.length} ${plural(list.length, ['товар', 'товара', 'товаров'])}` : 'Избранное: пусто'));
    },
  };
  doc.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-fav]');
    if (!btn) return;
    e.preventDefault();
    const id = btn.getAttribute('data-fav');
    const on = fav.toggle(id);
    if (on) bump('.round-btn__count[data-fav-count]');
    if (CATALOG[id]) announce(`${CATALOG[id].short}: ${on ? 'добавлено в избранное' : 'убрано из избранного'}`);
  });

  /* ---------- Сравнение: кнопка data-compare="id", счетчик data-cmp-count, ссылка data-cmp-link ----------
     До CMP_MAX моделей. Список в localStorage (joim.cmp.v1). Страница /compare/ показывает выбранные модели рядом.
     Ссылка в шапке видна, только когда в сравнении что-то есть. */
  const CMP_KEY = 'joim.cmp.v1';
  const CMP_MAX = 4;
  const CMP_URL = '/joim/docs/compare/';
  let cmpMemory = [];
  const readCmp = () => {
    if (!storage) return cmpMemory;
    try { const v = JSON.parse(storage.getItem(CMP_KEY) || '[]'); return (Array.isArray(v) ? v : []).filter((id, i, a) => CATALOG[id] && a.indexOf(id) === i).slice(0, CMP_MAX); }
    catch (e) { return []; }
  };
  const emitCmp = () => doc.dispatchEvent(new CustomEvent('cmp:change', { detail: { items: cmp.items(), count: cmp.count() } }));
  const writeCmp = (list) => {
    cmpMemory = list.filter((id) => CATALOG[id]).slice(0, CMP_MAX);
    if (storage) { try { storage.setItem(CMP_KEY, JSON.stringify(cmpMemory)); } catch (e) { /* хранилище закрыто */ } }
    cmp.sync();
    emitCmp();
  };
  const cmp = {
    max: CMP_MAX,
    url: CMP_URL,
    items() { return readCmp(); },
    count() { return readCmp().length; },
    has(id) { return readCmp().includes(id); },
    full() { return readCmp().length >= CMP_MAX; },
    add(id) { if (CATALOG[id] && !this.has(id) && !this.full()) { writeCmp([...readCmp(), id]); return true; } return false; },
    drop(id) { if (this.has(id)) writeCmp(readCmp().filter((x) => x !== id)); },
    set(list) { writeCmp(list.filter((id, i, a) => CATALOG[id] && a.indexOf(id) === i)); },
    clear() { writeCmp([]); },
    sync(scope = doc) {
      const list = readCmp();
      $$('[data-compare]', scope).forEach((btn) => {
        const id = btn.getAttribute('data-compare');
        const on = list.includes(id);
        const name = CATALOG[id] ? CATALOG[id].short : '';
        btn.setAttribute('aria-pressed', String(on));
        btn.classList.toggle('is-active', on);
        if (!btn.hasAttribute('data-compare-keep-label')) btn.setAttribute('aria-label', `${on ? 'Убрать из сравнения' : 'Добавить к сравнению'}: ${name}`);
      });
      $$('[data-cmp-count]').forEach((el) => setCounter(el, list.length));
      $$('[data-cmp-link]').forEach((el) => {
        el.hidden = !list.length;
        el.setAttribute('aria-label', list.length ? `Сравнение: ${list.length} ${plural(list.length, ['модель', 'модели', 'моделей'])}` : 'Сравнение: пусто');
      });
    },
  };
  doc.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-compare]');
    if (!btn) return;
    e.preventDefault();
    const id = btn.getAttribute('data-compare');
    if (!CATALOG[id]) return;
    const name = CATALOG[id].short;
    const onPage = location.pathname === CMP_URL;
    if (cmp.has(id)) {
      cmp.drop(id);
      announce(`${name}: убрано из сравнения`);
      return;
    }
    if (cmp.full()) {
      announce(`В сравнении уже ${CMP_MAX} модели`);
      toast({ text: `В${NBSP}сравнении уже ${CMP_MAX}${NBSP}модели. Уберите одну, чтобы добавить ${name}`, linkText: onPage ? '' : 'К сравнению', href: onPage ? '' : CMP_URL, timeout: 5000 });
      return;
    }
    cmp.add(id);
    bump('.round-btn__count[data-cmp-count]');
    announce(`${name}: добавлено к сравнению`);
    if (!onPage) {
      const n = cmp.count();
      toast({ text: n > 1 ? `${name} в${NBSP}сравнении` : `${name} в${NBSP}сравнении. Добавьте еще одну модель`, linkText: n > 1 ? `Сравнить ${n}${NBSP}${plural(n, ['модель', 'модели', 'моделей'])}` : 'Открыть сравнение', href: CMP_URL });
    }
  });

  // «Сравнить три модели» в подборках: data-compare-set="es19,es2,es99" ставит эти модели в сравнение и открывает его
  doc.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-compare-set]');
    if (!btn) return;
    e.preventDefault();
    cmp.set(btn.getAttribute('data-compare-set').split(',').map((x) => x.trim()));
    location.href = CMP_URL;
  });

  // корзину или избранное изменили в другой вкладке; страница вернулась из bfcache
  window.addEventListener('storage', (e) => {
    if (e.key === CART_KEY || e.key === null) { renderCart(); emitChange(); }
    if (e.key === FAV_KEY || e.key === null) { fav.sync(); doc.dispatchEvent(new CustomEvent('fav:change', { detail: { items: fav.items(), count: fav.count() } })); }
    if (e.key === CMP_KEY || e.key === null) { cmp.sync(); emitCmp(); }
  });
  window.addEventListener('pageshow', (e) => { if (e.persisted) { renderCart(); emitChange(); fav.sync(); cmp.sync(); } });

  /* ---------- Окна: меню, поиск, модальные (<dialog>) ----------
     Открыть: data-dialog-open="id". Закрыть: data-dialog-close внутри окна, Esc или клик по затемнению. */
  function syncOpeners(dlg, open) {
    $$(`[data-dialog-open="${dlg.id}"][aria-expanded]`).forEach((b) => b.setAttribute('aria-expanded', String(open)));
  }
  function finishClose(dlg) {
    dlg.classList.remove('is-closing');
    if (dlg.open) dlg.close();
    syncOpeners(dlg, false);
    if (!$('dialog[open]')) root.classList.remove('is-locked');
  }
  function openDialog(dlg) {
    if (!dlg || typeof dlg.showModal !== 'function') return;
    if (dlg.open && !dlg.classList.contains('is-closing')) return;
    closeCatmenu();
    hideToast(true);
    $$('dialog[open]').forEach((other) => { if (other !== dlg) finishClose(other); });
    if (dlg.open) finishClose(dlg);
    // ширина полосы прокрутки: чтобы страница не дергалась, пока прокрутка заблокирована
    root.style.setProperty('--scrollbar', Math.max(0, window.innerWidth - root.clientWidth) + 'px');
    dlg.showModal();
    root.classList.add('is-locked');
    syncOpeners(dlg, true);
    dlg.dispatchEvent(new CustomEvent('dialog:open', { bubbles: true }));
  }
  function closeDialog(dlg) {
    if (!dlg || !dlg.open || dlg.classList.contains('is-closing')) return;
    dlg.classList.add('is-closing');
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      dlg.removeEventListener('animationend', onEnd);
      finishClose(dlg);
      dlg.dispatchEvent(new CustomEvent('dialog:close', { bubbles: true }));
    };
    const onEnd = (e) => { if (e.target === dlg) end(); };
    dlg.addEventListener('animationend', onEnd);
    setTimeout(end, 400);
  }

  // затемнение: цель события сам <dialog>, а точка вне его прямоугольника
  const onBackdrop = (e) => {
    if (!(e.target instanceof HTMLDialogElement) || !e.target.open) return false;
    const r = e.target.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  // выделяли текст в поле и отпустили мышь за краем окна: окно остается открытым
  let pressedOnBackdrop = false;
  doc.addEventListener('pointerdown', (e) => { pressedOnBackdrop = onBackdrop(e); }, true);
  doc.addEventListener('click', (e) => {
    const opener = e.target.closest('[data-dialog-open]');
    if (opener) { e.preventDefault(); openDialog(doc.getElementById(opener.getAttribute('data-dialog-open'))); return; }
    const closer = e.target.closest('[data-dialog-close]');
    if (closer) { closeDialog(closer.closest('dialog')); return; }
    if (pressedOnBackdrop && onBackdrop(e)) closeDialog(e.target);
    pressedOnBackdrop = false;
  });
  doc.addEventListener('cancel', (e) => {
    if (e.target instanceof HTMLDialogElement) { e.preventDefault(); closeDialog(e.target); }
  }, true);
  // окно закрыл сам браузер (повторный Esc, form method="dialog"): снимаем блокировку прокрутки
  doc.addEventListener('close', (e) => {
    if (!(e.target instanceof HTMLDialogElement)) return;
    e.target.classList.remove('is-closing');
    syncOpeners(e.target, false);
    if (!$('dialog[open]')) root.classList.remove('is-locked');
  }, true);

  // меню закрывается, когда экран становится десктопным
  const desktopNav = window.matchMedia('(min-width: 960px)');
  desktopNav.addEventListener('change', (e) => { if (e.matches) { const m = $('#menu'); if (m && m.open) finishClose(m); } else closeCatmenu(); });

  /* ---------- Панели разделов в шапке: кнопка [data-mega="имя"], панель [data-mega-panel="имя"] ----------
     Открывается нажатием, а мышью и наведением (с задержкой, чтобы панель не мигала при проезде курсора).
     Закрывается повторным нажатием, Esc, нажатием вне шапки и уходом курсора из шапки. */
  let megaOpen = null;
  let megaTimer = 0;
  function setMega(name) {
    clearTimeout(megaTimer);
    if (name === megaOpen) return;
    const header = $('[data-header]');
    $$('[data-mega-panel]').forEach((p) => { p.hidden = p.getAttribute('data-mega-panel') !== name; });
    $$('[data-mega]').forEach((b) => b.setAttribute('aria-expanded', String(b.getAttribute('data-mega') === name)));
    if (header) header.classList.toggle('is-menu-open', !!name);
    megaOpen = name;
  }
  function closeCatmenu() { setMega(null); }
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
  doc.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-mega]');
    if (btn) { const name = btn.getAttribute('data-mega'); setMega(megaOpen === name ? null : name); return; }
    if (megaOpen && !e.target.closest('[data-mega-panel]')) closeCatmenu();
    else if (megaOpen && e.target.closest('[data-mega-panel] a')) closeCatmenu();
  });
  doc.addEventListener('mouseover', (e) => {
    if (!finePointer.matches) return;
    const btn = e.target.closest('[data-mega]');
    if (btn) {
      const name = btn.getAttribute('data-mega');
      clearTimeout(megaTimer);
      megaTimer = setTimeout(() => setMega(name), megaOpen ? 0 : 120);
      return;
    }
    if (e.target.closest('[data-mega-panel]')) { clearTimeout(megaTimer); return; }
    // курсор на других ссылках шапки: панель закрывается
    if (megaOpen && e.target.closest('.nav__link, .header__tools')) { clearTimeout(megaTimer); megaTimer = setTimeout(closeCatmenu, 120); }
  });
  doc.addEventListener('mouseout', (e) => {
    if (!finePointer.matches || !megaOpen) return;
    const header = $('[data-header]');
    if (header && header.contains(e.target) && !header.contains(e.relatedTarget)) { clearTimeout(megaTimer); megaTimer = setTimeout(closeCatmenu, 220); }
  });
  doc.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && megaOpen) {
      const b = $(`[data-mega="${megaOpen}"]`);
      closeCatmenu();
      if (b) b.focus();
    }
  });
  // фокус ушел из шапки с клавиатуры: панель закрывается
  doc.addEventListener('focusin', (e) => {
    const header = $('[data-header]');
    if (megaOpen && header && !header.contains(e.target)) closeCatmenu();
  });

  /* ---------- Поиск по товарам: окно #search ----------
     Ищет по названию, модели, типу и категориям. Слова сравниваются по основам: «дизель» находит «для дизеля»,
     «автопылесосы» находят «автопылесос». «ES-19», «es19» и «ес 19» дают один результат. */
  const norm = (s) => String(s).toLowerCase().replace(/ё/g, 'е').replace(/[\s\-–—.,:;!?«»"()]+/g, ' ')
    .replace(/(^| )(ес|еs|eс)(?= ?\d)/g, '$1es').replace(/(^| )(пвс|пвц|пвк)(?= ?\d)/g, '$1pvc').trim();
  const squash = (s) => norm(s).replace(/ /g, '');
  // основа слова: у русских слов от четырех букв срезается окончание (основа не короче трех букв)
  const ENDING = /(иями|ями|ами|ого|его|ому|ему|ыми|ими|ией|ия|ие|ию|ов|ев|ей|ам|ям|ах|ях|ом|ем|ой|ый|ий|ая|яя|ое|ее|ые|ых|их|ую|юю|ы|и|а|я|у|ю|е|о|ь)$/;
  const stem = (w) => {
    if (w.length < 4 || !/^[а-я]+$/.test(w)) return w;
    const base = w.replace(ENDING, '');
    return base.length >= 3 ? base : w;
  };
  const stems = (text) => norm(text).split(' ').filter(Boolean).map(stem);
  const TYPE_WORDS = {
    jump: 'пусковое устройство бустер пуско зарядное стартер аккумулятор запуск двигателя автомобиль машина бензин дизель фонарь повербанк jump starter easy start',
    vacuum: 'автопылесос автопылесосы автомобильный пылесос беспроводной уборка салон машина vacuum',
  };
  const CAT_WORDS = {
    kompressor: 'компрессор подкачка колес насос',
    dizel: 'дизельный большой мотор грузовик',
  };
  const catName = (id) => { const c = DATA.categories.find((x) => x.id === id); return c ? c.name : ''; };
  const searchIndex = DATA.order.map((id) => {
    const p = CATALOG[id];
    const text = norm([p.name, p.short, p.model, p.typeName, TYPE_WORDS[p.type] || '', p.cats.map(catName).join(' '), p.cats.map((c) => CAT_WORDS[c] || '').join(' '), p.status === 'soon' ? 'скоро новинка' : 'в наличии в продаже'].join(' '));
    return { id, text, stems: ' ' + stems(text).join(' '), flat: text.replace(/ /g, '') };
  });
  function search(query) {
    const q = norm(query);
    if (!q) return [];
    const words = q.split(' ').filter(Boolean);
    const flatQ = squash(query);
    return searchIndex
      .filter((row) => words.every((w) => row.text.includes(w) || row.stems.includes(stem(w))) || (flatQ.length > 1 && row.flat.includes(flatQ)))
      .map((row) => CATALOG[row.id]);
  }
  const searchRowHtml = (p) => `
    <li>
      <a class="search-row" href="${p.url}">
        ${thumbHtml(p)}
        <span class="search-row__main">
          <span class="search-row__name">${nameHtml(p)}</span>
          <span class="search-row__meta">${escapeHtml(catName(p.cats[0]) || p.typeName)}</span>
        </span>
        <span class="search-row__price${p.price == null ? ' search-row__price--soon' : ''}">${priceLabel(p)}</span>
      </a>
    </li>`;
  function renderSearch() {
    const input = $('[data-search-input]');
    const list = $('[data-search-results]');
    const hint = $('[data-search-hint]');
    const empty = $('[data-search-empty]');
    if (!input || !list) return;
    const q = input.value.trim();
    const found = q ? search(q) : DATA.order.map((id) => CATALOG[id]).filter((p) => p.status === 'in_stock');
    list.innerHTML = found.map(searchRowHtml).join('');
    if (hint) { hint.textContent = q ? `Найдено: ${found.length}` : 'Популярное'; hint.hidden = !!q && !found.length; }
    if (empty) empty.hidden = !(q && !found.length);
    if (q) announce(found.length ? `Найдено товаров: ${found.length}` : 'Ничего не найдено');
  }
  doc.addEventListener('input', (e) => { if (e.target.matches && e.target.matches('[data-search-input]')) renderSearch(); });
  doc.addEventListener('submit', (e) => {
    if (!e.target.matches || !e.target.matches('[data-search-form]')) return;
    e.preventDefault();
    const first = $('[data-search-results] a');
    if (first) location.href = first.getAttribute('href');
  });
  doc.addEventListener('dialog:open', (e) => {
    if (e.target.id !== 'search') return;
    renderSearch();
    const input = $('[data-search-input]');
    if (input) { input.focus(); input.select(); }
  });

  /* ---------- «Сообщить о поступлении»: кнопка data-notify="id", окно #notify ---------- */
  function resetForm(form) {
    form.reset();
    form.classList.remove('is-sent');
    $$('.is-invalid', form).forEach((el) => el.classList.remove('is-invalid'));
    $$('.field__error', form).forEach((el) => { el.hidden = true; });
    $$('[aria-invalid]', form).forEach((el) => el.removeAttribute('aria-invalid'));
    const ok = $('[data-form-success]', form);
    if (ok) ok.hidden = true;
    formError(form, '');
  }
  function openNotify(id) {
    const dlg = $('#notify');
    const p = CATALOG[id];
    if (!dlg || !p) return;
    const form = $('form', dlg);
    if (form) resetForm(form);
    $$('[data-notify-name]', dlg).forEach((el) => { el.textContent = p.short; });
    const hidden = $('[data-notify-id]', dlg);
    if (hidden) hidden.value = id;
    openDialog(dlg);
  }
  doc.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-notify]');
    if (!btn) return;
    e.preventDefault();
    openNotify(btn.getAttribute('data-notify'));
  });

  /* ---------- Просмотр картинки: ссылка data-lightbox (href = картинка, data-caption = подпись), окно #lightbox ---------- */
  doc.addEventListener('click', (e) => {
    const link = e.target.closest('[data-lightbox]');
    const dlg = $('#lightbox');
    if (!link || !dlg) return;
    e.preventDefault();
    const img = $('[data-lightbox-img]', dlg);
    const cap = $('[data-lightbox-caption]', dlg);
    const caption = link.getAttribute('data-caption') || '';
    img.removeAttribute('width');
    img.removeAttribute('height');
    img.src = link.getAttribute('href');
    img.alt = caption;
    if (cap) { cap.textContent = caption; cap.hidden = !caption; }
    openDialog(dlg);
  });

  /* ---------- Аккордеон ----------
     Разметка: .accordion > .accordion__item(.is-open) > .accordion__head > button.accordion__btn + .accordion__panel > .accordion__body
     data-accordion="single" на .accordion: открыт только один пункт. */
  let uid = 0;
  function initAccordions(scope = doc) {
    $$('.accordion__btn', scope).forEach((btn) => {
      const item = btn.closest('.accordion__item');
      const panel = item && $('.accordion__panel', item);
      if (!panel) return;
      if (!panel.id) panel.id = `acc-panel-${++uid}`;
      if (!btn.id) btn.id = `acc-btn-${uid}`;
      btn.setAttribute('aria-controls', panel.id);
      btn.setAttribute('aria-expanded', String(item.classList.contains('is-open')));
      panel.setAttribute('role', 'region');
      panel.setAttribute('aria-labelledby', btn.id);
    });
  }
  function toggleAccordion(btn, force) {
    const item = btn.closest('.accordion__item');
    if (!item) return;
    const open = typeof force === 'boolean' ? force : !item.classList.contains('is-open');
    const group = item.closest('.accordion');
    if (open && group && group.getAttribute('data-accordion') === 'single') {
      $$('.accordion__item.is-open', group).forEach((other) => {
        if (other !== item && other.closest('.accordion') === group) {
          other.classList.remove('is-open');
          const b = $('.accordion__btn', other);
          if (b) b.setAttribute('aria-expanded', 'false');
        }
      });
    }
    item.classList.toggle('is-open', open);
    btn.setAttribute('aria-expanded', String(open));
  }
  doc.addEventListener('click', (e) => {
    const btn = e.target.closest('.accordion__btn');
    if (btn) toggleAccordion(btn);
  });

  /* ---------- Формы: form[data-form] novalidate ----------
     Проверяет обязательные поля, телефон и почту, показывает ошибку в .field__error и отправляет форму на сервер магазина:
     корзину (data-cart-form) на /api/orders, остальные на /api/leads. После ответа добавляет форме .is-sent, показывает
     [data-form-success] и шлет событие form:sent (detail: поля формы и response, ответ сервера). Если отправить не вышло,
     поля остаются заполненными, а под кнопкой появляется .form__error. На стенде без сервера (GitHub Pages, локальная
     папка) форма ничего не отправляет и сразу показывает успех.
     Поле с data-contact принимает телефон или e-mail. */
  const digits = (v) => v.replace(/\D/g, '');
  const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
  function formatPhone(value) {
    let d = digits(value);
    if (!d) return '';
    // Код страны: «+7» или семерка первой цифрой. Восьмерка первой цифрой может быть и выходом на межгород («8 916 …»),
    // и началом кода («800 …», «812 …»): срезаем ее, только когда цифр набралось больше десяти.
    if (/^\s*\+\s*7/.test(value) || d[0] === '7') d = d.slice(1);
    if (d.length > 10 && d[0] === '8') d = d.slice(1);
    d = d.slice(0, 10);
    let out = '+7';
    if (d.length) out += ' ' + d.slice(0, 3);
    if (d.length > 3) out += ' ' + d.slice(3, 6);
    if (d.length > 6) out += '-' + d.slice(6, 8);
    if (d.length > 8) out += '-' + d.slice(8, 10);
    return out;
  }
  function fieldError(el) {
    const value = el.value.trim();
    if (el.type === 'checkbox') return el.required && !el.checked ? (el.getAttribute('data-error') || 'Нужно согласие') : '';
    if (el.required && !value) return el.getAttribute('data-error') || 'Заполните поле';
    if (value && el.hasAttribute('data-contact') && !isEmail(value) && digits(value).length < 10) return 'Проверьте телефон или e-mail';
    if (value && el.type === 'tel' && digits(value).length !== 11) return 'Введите номер полностью: +7 и 10 цифр';
    if (value && el.type === 'email' && !isEmail(value)) return 'Проверьте адрес почты';
    return '';
  }
  function validateField(el) {
    const msg = fieldError(el);
    const field = el.closest('.field') || el.closest('.check') || el.parentElement;
    let box = $('.field__error', field);
    if (msg && !box) {
      box = doc.createElement('p');
      box.className = 'field__error';
      box.id = `err-${++uid}`;
      field.appendChild(box);
    }
    if (box) { box.textContent = msg; box.hidden = !msg; }
    field.classList.toggle('is-invalid', !!msg);
    if (msg) { el.setAttribute('aria-invalid', 'true'); if (box.id) el.setAttribute('aria-describedby', box.id); }
    else { el.removeAttribute('aria-invalid'); }
    return !msg;
  }
  const formControls = (form) => $$('input, select, textarea', form).filter((el) => el.type !== 'hidden' && !el.disabled && el.name !== 'website');

  doc.addEventListener('input', (e) => {
    const el = e.target;
    if (!(el instanceof HTMLElement)) return;
    if (el.matches('input[type="tel"]')) {
      const atEnd = el.selectionStart === el.value.length;
      el.value = formatPhone(el.value);
      if (atEnd) el.setSelectionRange(el.value.length, el.value.length);
    }
    if (el.matches('.range')) setRangeFill(el);
    if (el.closest('form[data-form]') && el.getAttribute('aria-invalid') === 'true') validateField(el);
  });
  doc.addEventListener('change', (e) => {
    const el = e.target;
    if (el instanceof HTMLElement && el.closest('form[data-form]') && el.getAttribute('aria-invalid') === 'true') validateField(el);
  });
  doc.addEventListener('submit', (e) => {
    const form = e.target;
    if (!(form instanceof HTMLFormElement) || !form.hasAttribute('data-form')) return;
    e.preventDefault();
    if (form.getAttribute('aria-busy') === 'true') return;
    const bad = formControls(form).filter((el) => !validateField(el));
    if (bad.length) { bad[0].focus(); return; }
    submitForm(form);
  });

  /* ---------- Отправка форм ---------- */
  // Откуда пришел человек: метки рекламы и внешний реферер первой страницы визита, хранятся до закрытия вкладки.
  const SOURCE_KEY = 'joim-source';
  const UTM = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'yclid', 'gclid'];
  function visitSource() {
    try { const saved = JSON.parse(sessionStorage.getItem(SOURCE_KEY)); if (saved && !UTM.some((k) => new URLSearchParams(location.search).has(k))) return saved; } catch { /* хранилище запрещено */ }
    const query = new URLSearchParams(location.search);
    const utm = {};
    UTM.forEach((k) => { if (query.get(k)) utm[k] = query.get(k).slice(0, 200); });
    let referrer = '';
    try { if (doc.referrer && new URL(doc.referrer).host !== location.host) referrer = doc.referrer.slice(0, 300); } catch { /* странный реферер */ }
    const source = { utm, referrer };
    try { sessionStorage.setItem(SOURCE_KEY, JSON.stringify(source)); } catch { /* хранилище запрещено */ }
    return source;
  }
  visitSource();
  // Поле-ловушка: человек его не видит, боты заполняют. Сервер такие заявки откладывает в спам.
  $$('form[data-form]').forEach((form) => {
    const trap = doc.createElement('input');
    Object.assign(trap, { type: 'text', name: 'website', tabIndex: -1, autocomplete: 'off' });
    trap.setAttribute('aria-hidden', 'true');
    Object.assign(trap.style, { position: 'absolute', left: '-9999px', width: '1px', height: '1px', opacity: '0' });
    form.append(trap);
  });
  const isStand = /\.github\.io$/.test(location.hostname);
  const isLocal = /^(localhost|127\.0\.0\.1|\[::1\]|)$/.test(location.hostname);
  function formKind(form) {
    if (form.matches('[data-chat-lead]')) return 'chat';
    if (form.matches('.chat__call')) return 'call';
    if (form.closest('#notify')) return 'notify';
    if (form.closest('.home-opt') || form.elements.qty) return 'opt';
    return 'question';
  }
  const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);
  function formBody(form) {
    const fields = Object.fromEntries(new FormData(form));
    const order = form.hasAttribute('data-cart-form');
    // Один ключ на все попытки отправить эту форму: повтор после обрыва связи не создаст вторую заявку.
    if (!form.dataset.request) form.dataset.request = newId();
    // Название формы для менеджера: ее заголовок. У чата и звонка заголовка нет, их сервер назовет по виду заявки.
    const labelled = form.closest('[aria-labelledby]');
    const kind = order ? '' : formKind(form);
    const named = ['chat', 'call'].includes(kind) ? null : (form.hasAttribute('aria-labelledby') ? null : $('h2, h3', form)) || (labelled && doc.getElementById(labelled.getAttribute('aria-labelledby')));
    const body = Object.assign(fields, visitSource(), {
      form: named ? named.textContent.replace(/\s+/g, ' ').trim().slice(0, 120) : '',
      page: location.pathname, title: doc.title, request_id: form.dataset.request,
    });
    // Цену считает сервер: из браузера уходят только товары и количество.
    if (order) body.items = cart.items().map((it) => ({ id: it.id, qty: it.qty }));
    else body.kind = kind;
    return { url: order ? '/api/orders' : '/api/leads', body };
  }
  function formError(form, text) {
    let box = $('.form__error', form);
    if (!text) { if (box) box.remove(); return; }
    if (!box) {
      box = doc.createElement('p');
      box.className = 'form__error';
      box.setAttribute('role', 'alert');
      const button = $('[type="submit"]', form);
      if (button) button.after(box); else form.append(box);
    }
    box.textContent = `${text} `;
    const tg = $('a[href^="https://t.me/joim_support"]');
    if (tg) {
      const link = Object.assign(doc.createElement('a'), { href: tg.href, target: '_blank', rel: 'noopener', textContent: 'Написать в Telegram' });
      box.append(link);
    }
    box.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  function formDone(form, response) {
    const detail = Object.fromEntries(new FormData(form));
    delete detail.website;
    delete form.dataset.request;
    form.classList.add('is-sent');
    const ok = $('[data-form-success]', form);
    if (ok) { ok.hidden = false; ok.setAttribute('tabindex', '-1'); ok.focus(); }
    form.dispatchEvent(new CustomEvent('form:sent', { bubbles: true, detail: Object.assign(detail, { response }) }));
  }
  async function submitForm(form) {
    formError(form, '');
    if (isStand) { formDone(form, null); return; }
    const button = $('[type="submit"]', form);
    const { url, body } = formBody(form);
    form.setAttribute('aria-busy', 'true');
    if (button) button.disabled = true;
    let done = null;
    try {
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), 20000);
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: abort.signal }).finally(() => clearTimeout(timer));
      const data = await res.json().catch(() => null);
      if (res.ok) done = { response: data };
      // Папку сайта открыли локально без сервера: формы работают как на стенде.
      else if (isLocal && !data && [404, 405, 501].includes(res.status)) done = { response: null };
      else {
        const text = data && typeof data.error === 'string' && res.status < 500 ? data.error : '';
        const el = data && data.field && form.elements[data.field];
        if (text && el instanceof HTMLElement && !el.closest('[hidden]')) {
          el.setAttribute('aria-invalid', 'true');
          if (el.closest('.field')) el.closest('.field').classList.add('is-invalid');
          el.focus();
        }
        formError(form, text ? `${text}.` : 'Не получилось отправить, данные на месте. Попробуйте еще раз.');
      }
    } catch {
      formError(form, 'Нет связи с сервером, данные на месте. Попробуйте еще раз.');
    }
    form.removeAttribute('aria-busy');
    if (button) button.disabled = false;
    if (done) formDone(form, done.response);
  }
  // форма в окне с data-form-reset при каждом открытии окна возвращается в исходное состояние
  doc.addEventListener('dialog:open', (e) => {
    $$('form[data-form][data-form-reset]', e.target).forEach(resetForm);
  });

  /* ---------- Ползунок: заполненная часть дорожки ---------- */
  function setRangeFill(el) {
    const min = parseFloat(el.min) || 0;
    const max = parseFloat(el.max) || 100;
    el.style.setProperty('--val', ((parseFloat(el.value) - min) / (max - min)) * 100 + '%');
  }

  /* ---------- Активный раздел в шапке и меню ---------- */
  function markActiveNav() {
    const here = location.pathname.replace(/index\.html$/, '');
    let key = doc.body.getAttribute('data-nav');
    const links = $$('[data-nav-key]');
    if (!key) {
      let best = '';
      links.forEach((a) => {
        const p = a.pathname;
        if (p !== '/' && here.indexOf(p) === 0 && p.length > best.length) { best = p; key = a.getAttribute('data-nav-key'); }
      });
    }
    if (!key) return;
    links.forEach((a) => {
      if (a.getAttribute('data-nav-key') === key) a.setAttribute('aria-current', a.pathname === here ? 'page' : 'true');
    });
  }

  /* ---------- Шапка: прозрачная над экраном-сценой, сплошная темная после прокрутки ----------
     Работает на страницах с body.has-dark-top (класс ставит сборка по "darkTop": true в мете страницы). */
  function initHeader() {
    const header = $('[data-header]');
    if (!header || !doc.body.classList.contains('has-dark-top')) return;
    let solid = null;
    const sync = () => {
      const next = window.scrollY > 8;
      if (next === solid) return;
      solid = next;
      header.classList.toggle('is-solid', next);
    };
    sync();
    window.addEventListener('scroll', sync, { passive: true });
    window.addEventListener('pageshow', sync);
  }

  /* ---------- Лента с горизонтальной прокруткой ----------
     Разметка: [data-slider] > [data-slider-track] (overflow-x, scroll-snap) + кнопки [data-slider-prev] / [data-slider-next] где угодно внутри [data-slider]. */
  function initSliders(scope = doc) {
    $$('[data-slider]', scope).forEach((box) => {
      if (box._slider) return;
      box._slider = true;
      const track = $('[data-slider-track]', box);
      const prev = $('[data-slider-prev]', box);
      const next = $('[data-slider-next]', box);
      if (!track) return;
      const step = () => {
        const first = track.firstElementChild;
        if (!first) return track.clientWidth;
        const gap = parseFloat(getComputedStyle(track).columnGap) || 0;
        return first.getBoundingClientRect().width + gap;
      };
      const sync = () => {
        const max = track.scrollWidth - track.clientWidth - 2;
        if (prev) prev.disabled = track.scrollLeft <= 2;
        if (next) next.disabled = track.scrollLeft >= max;
      };
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
      const go = (dir) => track.scrollBy({ left: dir * step(), behavior: reduce.matches ? 'auto' : 'smooth' });
      if (prev) prev.addEventListener('click', () => go(-1));
      if (next) next.addEventListener('click', () => go(1));
      track.addEventListener('scroll', sync, { passive: true });
      window.addEventListener('resize', sync);
      sync();
    });
  }


  /* ---------- Появления при прокрутке ----------
     Скрываем только то, что при загрузке лежит ниже экрана, поэтому ничего не мигает.
     Первый экран анимируется чистым CSS (см. конец main.css). */
  function initReveal() {
    const main = $('main');
    if (!main || !('IntersectionObserver' in window)) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const STICKY = '.pdp__side, .pdp-bar, .faq__side, .cart-sum, .secnav, .pdp-nav';
    const GROUPS = '.product-pairs, .product-grid, .product-rows, .mosaic, [class*="__grid"], .stats, .steps, .pdp-steps, '
      + '.accordion, .service-strip__list, .home-docs, .home-action__list, .hub-list, .cmp-fit__list';
    const SKIP = 'dialog, .slider__track, .hero, .page-head, .pdp__head, .stub__head, [hidden], [data-no-reveal]';
    const fold = window.innerHeight * 0.92;
    const picked = [];
    const pick = (el, kind, order) => {
      if (!el || el.classList.contains('rv') || el.classList.contains('rv-o') || el.closest(SKIP)) return;
      if (el.closest('.rv, .rv-o')) return;                       // родитель уже анимируется целиком
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.position === 'fixed' || cs.position === 'sticky') return;
      // внутри липких и закрепленных панелей (нижняя панель покупки, шапка сравнения) ничего не прячем
      for (let p = el.parentElement; p && p !== main; p = p.parentElement) {
        const pos = getComputedStyle(p).position;
        if (pos === 'fixed' || pos === 'sticky') return;
      }
      if (el.getBoundingClientRect().top < fold) return;         // уже на экране: не трогаем
      const plain = cs.transform !== 'none' || el.matches(STICKY) || el.querySelector(STICKY);
      el.classList.add(plain ? 'rv-o' : 'rv');
      if (!plain && (kind === 'left' || kind === 'right')) el.classList.add('rv--' + kind);
      if (order) el.style.setProperty('--rv-d', Math.min(order, 6) * 70 + 'ms');
      picked.push(el);
    };

    // строки каталога: рендер выезжает с одной стороны, описание с другой
    $$('.product-card--row', main).forEach((card) => {
      const flip = card.classList.contains('product-card--flip');
      pick($('.product-card__media', card), flip ? 'right' : 'left');
      pick($('.product-card__body', card), flip ? 'left' : 'right', 1);
    });
    // комплект в карточке товара: картинка и список навстречу друг другу
    pick($('.pdp-kit__media', main), 'left');
    pick($('.pdp-kit__body', main), 'right', 1);
    // карточки с уголками выезжают со своей стороны экрана
    $$('.bracket-card', main).forEach((el) => {
      const r = el.getBoundingClientRect();
      pick(el, r.left + r.width / 2 > window.innerWidth / 2 ? 'right' : 'left');
    });
    // сетки и списки: элементы появляются по очереди
    $$(GROUPS, main).forEach((group) => {
      if (group.closest('.slider__track')) return;
      // горизонтальная лента (на телефоне): элементы за краем экрана не дождутся прокрутки, показываем ленту целиком
      if (group.scrollWidth > group.clientWidth + 8) { pick(group, 'up'); return; }
      Array.from(group.children).forEach((child, i) => pick(child, 'up', i % 6));
    });
    $$('.section-head', main).forEach((el) => pick(el, 'up'));
    // все остальное: крупные блоки секций целиком
    $$('.container > *', main).forEach((el) => {
      if (el.querySelector('.rv, .rv-o')) return;                 // внутри уже есть свои появления
      pick(el, 'up');
    });

    if (!picked.length) return;
    const done = (el) => {
      el.classList.remove('rv', 'rv-o', 'rv--left', 'rv--right', 'is-in');
      el.style.removeProperty('--rv-d');
    };
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const el = entry.target;
        io.unobserve(el);
        el.classList.add('is-in');
        const delay = parseFloat(el.style.getPropertyValue('--rv-d')) || 0;
        window.setTimeout(() => done(el), delay + 900);
      });
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0 });
    picked.forEach((el) => io.observe(el));
  }

  /* ---------- Телефон: разделы подвала складываются, длинный текст [data-clip] открывается кнопкой ----------
     Вид задает main.css (до 767 px). На широком экране кнопки скрыты и ничего не меняется. */
  function initFooter() {
    const footer = $('.footer');
    const cols = footer ? $$('.footer__col', footer) : [];
    if (!cols.length) return;
    cols.forEach((col, i) => {
      const title = $('.footer__title', col);
      const list = $('.footer__list', col);
      if (!title || !list) return;
      list.id = list.id || `footer-list-${i + 1}`;
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'footer__toggle';
      btn.setAttribute('aria-expanded', 'false');
      btn.setAttribute('aria-controls', list.id);
      btn.setAttribute('aria-label', `${title.textContent.trim()}: показать ссылки`);
      btn.innerHTML = icon('chevron-down');
      btn.addEventListener('click', () => btn.setAttribute('aria-expanded', String(col.classList.toggle('is-open'))));
      title.append(btn);
    });
    footer.classList.add('footer--fold');
  }
  function initClips() {
    $$('[data-clip]').forEach((box, i) => {
      box.id = box.id || `clip-${i + 1}`;
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn--outline clip-btn';
      btn.textContent = 'Читать полностью';
      btn.setAttribute('aria-controls', box.id);
      const open = () => { box.classList.remove('clip'); btn.hidden = true; };
      btn.addEventListener('click', () => { open(); box.setAttribute('tabindex', '-1'); box.focus({ preventScroll: true }); });
      box.addEventListener('focusin', open, { once: true }); // переход по Tab к ссылке внутри открывает текст
      box.classList.add('clip');
      box.after(btn);
    });
  }

  /* ---------- Запуск ---------- */
  function init() {
    initFooter();
    initClips();
    initHeader();
    renderCart();
    fav.sync();
    cmp.sync();
    initAccordions();
    initSliders();
    markActiveNav();
    $$('.range').forEach(setRangeFill);
    initReveal();
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init);
  else init();

  window.JOIM = {
    data: DATA,
    catalog: CATALOG,
    categories: DATA.categories,
    order: DATA.order,
    cardHtml,
    canBuy,
    cart,
    cartUrl: CART_URL,
    freeDeliveryFrom: FREE_DELIVERY_FROM,
    fav,
    cmp,
    search,
    openNotify,
    toast,
    formatPrice,
    plural,
    icon,
    nameHtml,
    thumbHtml,
    escapeHtml,
    announce,
    openDialog,
    closeDialog,
    initAccordions,
    toggleAccordion,
    initSliders,
    setRangeFill,
  };
})();
