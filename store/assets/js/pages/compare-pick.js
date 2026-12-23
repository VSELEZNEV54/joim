/* compare-pick: «Сравнение моделей» (/compare/, src/pages/compare-pick.html).
   Список выбранных моделей ведет main.js (window.JOIM.cmp, событие cmp:change). Здесь: оставить в таблице столбцы
   выбранных моделей в порядке выбора, спрятать строки без значений, «Только отличия», крестик над моделью, «Очистить».
   Пока список пуст, для примера показаны ES-19 и ES-29: первое нажатие в выборе сохраняет их в список, чтобы модель
   добавилась к примеру, а не заменила его. */
(() => {
  'use strict';

  const J = window.JOIM;
  const root = document.querySelector('[data-cmpx]');
  if (!root || !J || !J.cmp) return;

  const cmp = J.cmp;
  const grid = root.querySelector('.cmpx__grid');
  const note = root.querySelector('[data-cmpx-note]');
  const diffBtn = root.querySelector('[data-cmpx-diff]');
  const clearBtn = root.querySelector('[data-cmpx-clear]');
  const picks = Array.from(document.querySelectorAll('.cmpx-pick__item[data-compare]'));
  const plural = J.plural || ((n, f) => f[2]);
  const EXAMPLE = ['es19', 'es29'].filter((id) => J.catalog[id]);
  const short = (id) => (J.catalog[id] ? J.catalog[id].short : id);

  let onlyDiff = false;
  const shown = () => {
    const list = cmp.items();
    return list.length ? { list, example: false } : { list: EXAMPLE, example: true };
  };

  function render() {
    const { list, example } = shown();
    const n = list.length;
    grid.style.setProperty('--n', String(Math.max(1, n)));

    grid.querySelectorAll('[data-col]').forEach((el) => {
      const i = list.indexOf(el.getAttribute('data-col'));
      el.hidden = i < 0;
      el.style.order = i < 0 ? '' : String(i + 1);
    });

    grid.querySelectorAll('.cmpx__row[data-row]').forEach((row) => {
      const vals = list.map((id) => {
        const cell = row.querySelector(`[data-col="${id}"]`);
        return cell && !cell.hasAttribute('data-empty') ? cell.textContent.replace(/\s+/g, ' ').trim().toLowerCase() : '';
      });
      const empty = vals.every((v) => !v);
      const same = vals.length > 1 && vals.every((v) => v === vals[0]);
      row.hidden = empty || (onlyDiff && same);
    });

    // выбор под заголовком: нажаты модели, которые сейчас в таблице (и пример тоже)
    picks.forEach((btn) => {
      const id = btn.getAttribute('data-compare');
      const on = list.includes(id);
      btn.setAttribute('aria-pressed', String(on));
      btn.classList.toggle('is-active', on);
      btn.classList.toggle('is-off', !example && !on && cmp.full());
      btn.setAttribute('aria-label', `${on ? 'Убрать из сравнения' : 'Добавить к сравнению'}: ${short(id)}`);
    });

    const mixed = new Set(list.map((id) => J.catalog[id] && J.catalog[id].type)).size > 1;
    if (note) {
      const nb = (id) => `<span class="nowrap">${J.escapeHtml(short(id))}</span>`; // название модели не рвется по дефису
      note.innerHTML = example
        ? `Для примера ${nb(EXAMPLE[0])} и\u00a0${nb(EXAMPLE[1])}. Выберите свои модели выше`
        : n === 1
          ? 'Добавьте еще одну модель, чтобы сравнить'
          : `${n} ${plural(n, ['модель', 'модели', 'моделей'])} из ${cmp.max}${mixed ? '. У пусковых устройств и пылесосов разные характеристики' : ''}`;
    }
    if (clearBtn) clearBtn.hidden = example;
    if (diffBtn) {
      diffBtn.disabled = n < 2;
      diffBtn.setAttribute('aria-pressed', String(onlyDiff && n > 1));
    }
  }

  // пример становится списком при первом выборе: так модель добавляется к примеру, а не заменяет его
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.cmpx-pick__item[data-compare]');
    if (btn && !cmp.count()) cmp.set(EXAMPLE);
  }, true);

  root.addEventListener('click', (e) => {
    const rm = e.target.closest('[data-cmpx-remove]');
    if (rm) {
      const id = rm.getAttribute('data-cmpx-remove');
      const { list, example } = shown();
      if (example) cmp.set(list.filter((x) => x !== id));
      else cmp.drop(id);
      if (J.announce) J.announce(`${short(id)}: убрано из сравнения`);
      return;
    }
    if (e.target.closest('[data-cmpx-clear]')) { cmp.clear(); return; }
    if (e.target.closest('[data-cmpx-diff]')) { onlyDiff = !onlyDiff; render(); }
  });

  document.addEventListener('cmp:change', render);
  render();
  // main.js расставляет кнопки сравнения по сохраненному списку после загрузки страницы: выбор под заголовком
  // показывает и пример, поэтому после него раскладка повторяется
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => requestAnimationFrame(render));
  else requestAnimationFrame(render);
})();
