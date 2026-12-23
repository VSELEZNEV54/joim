/* category: каталог и категории (шаблон src/templates/category.html).
   Ряд моделей на первом экране: стрелки, когда ряд длиннее окна. Карточки моделей (partials/model-card.html): поиск по списку,
   переключатель «В продаже», порядок из адреса (?sort=asc|desc, товары без цены всегда в конце). На странице всех товаров две группы,
   пустая группа скрывается. Плитка-ссылка (.mnext) остается последней. Состояние хранится в адресе страницы. */
(() => {
  'use strict';

  const J = window.JOIM || {};

  /* ---------- Ряд моделей: стрелки ---------- */
  document.querySelectorAll('[data-lineup]').forEach((box) => {
    const row = box.querySelector('[data-lineup-scroll]');
    const prev = box.querySelector('[data-lineup-prev]');
    const next = box.querySelector('[data-lineup-next]');
    if (!row || !prev || !next) return;
    const update = () => {
      const max = row.scrollWidth - row.clientWidth;
      prev.hidden = max < 8 || row.scrollLeft < 8;
      next.hidden = max < 8 || row.scrollLeft > max - 8;
    };
    const go = (dir) => row.scrollBy({ left: dir * row.clientWidth * 0.7, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    prev.addEventListener('click', () => go(-1));
    next.addEventListener('click', () => go(1));
    row.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update, { passive: true });
    window.addEventListener('load', update);
    update();
  });

  const groups = Array.from(document.querySelectorAll('[data-cat-group]')).map((el) => ({ el, grid: el.querySelector('[data-cat-grid]') })).filter((g) => g.grid);
  if (!groups.length) return;

  const $ = (sel, ctx = document) => ctx.querySelector(sel);
  const norm = (s) => String(s).toLowerCase().replace(/ё/g, 'е').replace(/[\s\-–—.,]+/g, ' ').trim();
  const plural = J.plural || ((n, f) => {
    const a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return f[2];
    if (b > 1 && b < 5) return f[1];
    return b === 1 ? f[0] : f[2];
  });
  const NBSP = '\u00A0';

  const empty = $('[data-cat-empty]');
  const emptyText = $('[data-cat-empty-text]');
  const countEl = $('[data-cat-count]');
  const form = $('[data-cat-find]');
  const input = $('[data-cat-q]');
  const clearBtn = $('[data-cat-clear]');
  const sortEl = $('[data-cat-sort]');
  const stockBtn = $('[data-cat-stock]');
  const emptyDefault = emptyText ? emptyText.textContent : '';

  // карточки в исходном порядке каталога: цена (у товаров в продаже) лежит на строке списка, название в заголовке карточки
  const items = groups.flatMap((group) => Array.from(group.grid.querySelectorAll('[data-cat-item]')).map((li) => ({ li, group }))).map(({ li, group }, index) => {
    const raw = li.getAttribute('data-price') || '';
    const title = $('.mcard__title', li);
    return {
      li,
      group,
      index,
      id: li.getAttribute('data-cat-item'),
      price: raw ? Number(raw) : null,
      text: norm(title ? title.textContent : ''),
    };
  });
  if (!items.length) return;

  const SORTS = ['default', 'asc', 'desc'];
  const state = { sort: 'default', q: '', stock: false };

  /* ---------- Состояние из адреса: ?sort=asc&q=es-19&stock=1 ---------- */
  try {
    const params = new URLSearchParams(location.search);
    if (SORTS.includes(params.get('sort'))) state.sort = params.get('sort');
    state.q = (params.get('q') || '').slice(0, 60);
    state.stock = params.get('stock') === '1' && !!stockBtn;
  } catch (e) { /* адрес без параметров */ }

  function saveState() {
    try {
      const params = new URLSearchParams(location.search);
      if (state.sort !== 'default') params.set('sort', state.sort); else params.delete('sort');
      if (state.q) params.set('q', state.q); else params.delete('q');
      if (state.stock) params.set('stock', '1'); else params.delete('stock');
      const qs = params.toString();
      history.replaceState(history.state, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
    } catch (e) { /* история недоступна */ }
  }

  /* ---------- Отбор и порядок ---------- */
  // поиск идет по общему справочнику (название, модель, тип, категория), результат сужается до товаров этой страницы
  function matchIds(q) {
    if (!q) return null;
    if (typeof J.search === 'function') return new Set(J.search(q).map((p) => p.id));
    const words = norm(q).split(' ').filter(Boolean);
    return new Set(items.filter((it) => words.every((w) => it.text.includes(w))).map((it) => it.id));
  }

  function pick() {
    const ids = matchIds(state.q.trim());
    const list = items.filter((it) => (!ids || ids.has(it.id)) && (!state.stock || it.price != null));
    if (state.sort !== 'default') {
      const dir = state.sort === 'asc' ? 1 : -1;
      list.sort((a, b) => {
        if (a.price == null || b.price == null) return (a.price == null) - (b.price == null) || a.index - b.index;
        return (a.price - b.price) * dir || a.index - b.index;
      });
    }
    return list;
  }

  let shownKey = null;
  let swapTimer = 0;

  function render(opts = {}) {
    const list = pick();
    // если состав или порядок изменился, карточки коротко проявляются (длительность гасит prefers-reduced-motion в main.css)
    const key = list.map((it) => it.id).join(' ');
    if (shownKey !== null && key !== shownKey) {
      groups.forEach((g) => { g.el.classList.remove('is-swap'); void g.el.offsetWidth; g.el.classList.add('is-swap'); });
      clearTimeout(swapTimer);
      swapTimer = setTimeout(() => groups.forEach((g) => g.el.classList.remove('is-swap')), 400);
    }
    shownKey = key;
    const shown = new Set(list);
    items.forEach((it) => { if (!shown.has(it) && it.li.parentNode) it.li.remove(); });
    groups.forEach((g) => {
      const own = list.filter((it) => it.group === g);
      const frag = document.createDocumentFragment();
      own.forEach((it) => frag.appendChild(it.li));
      g.grid.insertBefore(frag, $('.mnext', g.grid)); // плитка-ссылка остается последней
      g.el.hidden = own.length === 0;
    });

    const none = list.length === 0;
    if (empty) {
      empty.hidden = !none;
      if (none && emptyText) {
        const q = state.q.trim();
        emptyText.textContent = q
          ? `По${NBSP}запросу «${q}» в${NBSP}этом разделе нет товаров${state.stock ? `, которые уже в${NBSP}продаже` : ''}.`
          : emptyDefault;
      }
    }
    if (countEl) countEl.textContent = `${list.length}${NBSP}${plural(list.length, ['товар', 'товара', 'товаров'])}`;
    if (clearBtn) clearBtn.hidden = !state.q;
    if (stockBtn) stockBtn.setAttribute('aria-pressed', String(state.stock));
    if (opts.announce && typeof J.announce === 'function') {
      J.announce(none ? 'Ничего не найдено' : `Показано товаров: ${list.length}`);
    }
    if (opts.save) saveState();
  }

  /* ---------- Управление ---------- */
  if (sortEl) {
    sortEl.value = state.sort;
    sortEl.addEventListener('change', () => {
      state.sort = SORTS.includes(sortEl.value) ? sortEl.value : 'default';
      render({ announce: true, save: true });
    });
  }
  if (input) {
    input.value = state.q;
    input.addEventListener('input', () => {
      state.q = input.value;
      render({ announce: true, save: true });
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && input.value) {
        e.preventDefault();
        setQuery('');
      }
    });
  }
  if (form) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (input && window.matchMedia('(pointer: coarse)').matches) input.blur(); // убрать клавиатуру с экрана
    });
  }
  function setQuery(q, focus) {
    state.q = q;
    if (input) { input.value = q; if (focus) input.focus(); }
    render({ announce: true, save: true });
  }
  if (clearBtn) clearBtn.addEventListener('click', () => setQuery('', true));
  if (stockBtn) {
    stockBtn.addEventListener('click', () => {
      state.stock = !state.stock;
      render({ announce: true, save: true });
    });
  }
  const resetBtn = $('[data-cat-reset]');
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      state.stock = false;
      setQuery('', true);
    });
  }

  render();

  /* ---------- Типографика: модель в абзаце описания не рвется по дефису (в справочнике она без nowrap) ---------- */
  document.querySelectorAll('.cat-about__lead').forEach((p) => {
    p.innerHTML = p.innerHTML.replace(/(?:ES|PVC)-\d+/g, (model) => `<span class="nowrap">${model}</span>`);
  });

  /* ---------- Чипы категорий: на узком экране это лента, активный чип ставим в поле зрения ---------- */
  const chips = $('[data-cat-chips]');
  const active = chips && $('[aria-current]', chips);
  if (chips && active && chips.scrollWidth > chips.clientWidth + 1) {
    const box = chips.getBoundingClientRect();
    const chip = active.getBoundingClientRect();
    chips.scrollLeft += chip.left - box.left - (box.width - chip.width) / 2;
  }
})();
