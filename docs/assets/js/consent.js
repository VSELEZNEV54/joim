/* Согласие на cookie (152-ФЗ). До выбора посетителя работает только то, без чего сайт не живет: корзина, избранное, сравнение, чат.
   Яндекс Метрика подключается после согласия и только на боевом адресе joim-store.ru, поэтому на стенде счетчик не портится.
   Отказ или отзыв: счетчик не загружается, его cookie удаляются, страница перезагружается, если он уже работал.
   Номер счетчика: data-metrika у <html>-скрипта не нужен, он лежит здесь; меняется вместе с полем metrika в src/routes.json. */
(() => {
  'use strict';
  const KEY = 'joim.consent.v1';
  const VERSION = '2026-12-22'; // дата редакции политики cookie: новая дата спросит согласие заново
  const YEAR = 365 * 864e5;
  const COUNTER = 99692151;
  const HOSTS = ['joim-store.ru', 'www.joim-store.ru'];
  const box = document.querySelector('[data-cookie]');
  if (!box) return;
  const $ = (s) => box.querySelector(s);
  const set = $('[data-cookie-set]');
  const more = $('[data-cookie-more]');
  const saveBtn = $('[data-cookie-save]');
  const analytics = $('[data-cookie-analytics]');
  let memory = null;
  let opener = null;

  function read() {
    if (memory) return memory;
    try {
      const v = JSON.parse(localStorage.getItem(KEY));
      if (v && v.version === VERSION && Date.now() - v.date < YEAR) return v;
    } catch { /* хранилище запрещено или запись испорчена */ }
    return null;
  }
  function write(on) {
    memory = { version: VERSION, date: Date.now(), analytics: on };
    try { localStorage.setItem(KEY, JSON.stringify(memory)); } catch { /* выбор действует до закрытия страницы */ }
  }

  let loaded = false;
  function startMetrika() {
    if (loaded || !HOSTS.includes(location.hostname)) return;
    loaded = true;
    window.ym = window.ym || function () { (window.ym.a = window.ym.a || []).push(arguments); };
    window.ym.l = Date.now();
    const s = document.createElement('script');
    s.async = true;
    s.src = `https://mc.yandex.ru/metrika/tag.js?id=${COUNTER}`;
    document.head.append(s);
    window.ym(COUNTER, 'init', { clickmap: false, trackLinks: true, accurateTrackBounce: true, webvisor: false });
  }
  function clearMetrika() {
    const root = '.' + location.hostname.split('.').slice(-2).join('.');
    document.cookie.split(';').map((c) => c.split('=')[0].trim()).filter((n) => /^_ym/.test(n)).forEach((n) => {
      document.cookie = `${n}=; Max-Age=0; path=/`;
      document.cookie = `${n}=; Max-Age=0; path=/; domain=${root}`;
    });
    try { Object.keys(localStorage).filter((k) => /^_ym/.test(k)).forEach((k) => localStorage.removeItem(k)); } catch { /* нечего чистить */ }
  }

  function detail(on) {
    set.hidden = !on;
    saveBtn.hidden = !on;
    more.hidden = on;
    more.setAttribute('aria-expanded', String(on));
  }
  function show(settings, from) {
    opener = from || null;
    const v = read();
    analytics.checked = !!(v && v.analytics);
    detail(settings);
    box.hidden = false;
    document.documentElement.classList.add('has-cookie');
    if (from) box.focus({ preventScroll: true });
  }
  function hide() {
    box.hidden = true;
    document.documentElement.classList.remove('has-cookie');
    if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
  }
  function choose(on) {
    write(on);
    hide();
    document.dispatchEvent(new CustomEvent('consent:change', { detail: { analytics: on } }));
    if (on) { startMetrika(); return; }
    clearMetrika();
    if (loaded) location.reload();
  }

  $('[data-cookie-all]').addEventListener('click', () => choose(true));
  $('[data-cookie-need]').addEventListener('click', () => choose(false));
  saveBtn.addEventListener('click', () => choose(analytics.checked));
  more.addEventListener('click', () => { detail(true); analytics.focus(); });
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape' && read()) hide(); });
  document.addEventListener('click', (e) => {
    const b = e.target instanceof Element && e.target.closest('[data-cookie-open]');
    if (b) { e.preventDefault(); show(true, b); }
  });

  const now = read();
  if (!now) show(false);
  else if (now.analytics) startMetrika();
})();
