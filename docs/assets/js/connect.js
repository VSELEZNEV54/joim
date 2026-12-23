/* Связь с JOIM: «остров» внизу экрана, круг на телефоне, сообщение консультанта после прокрутки, окно способов связи и чат.
   Разметка: src/partials/connect.html. Тема разговора берется с кнопки data-chat-open="ES-19" или со страницы: [data-chat-topic]
   (карточка товара). С темой WhatsApp получает готовый текст, Telegram метку модели, чат приветствует вопросом о модели.
   Формы проверяет и отправляет main.js (form[data-form]), здесь только переписка и подписи. */
(() => {
  'use strict';
  const root = document.querySelector('[data-connect]');
  if (!root) return;
  const $ = (s, c = root) => c.querySelector(s);
  const $$ = (s, c = root) => [...c.querySelectorAll(s)];
  const dialog = $('#chat');
  const dock = $('[data-dock]');
  const toggle = $('[data-chat-toggle]');
  const peek = $('[data-chat-peek]');
  const views = { menu: $('[data-chat-menu]'), room: $('[data-chat-room]'), call: $('[data-chat-callback]') };
  const log = $('[data-chat-log]');
  const scroller = $('[data-chat-scroll]');
  const quick = $('[data-chat-quick]');
  const compose = $('[data-chat-compose]');
  const lead = $('[data-chat-lead]');
  const greeting = $('[data-chat-greeting]');
  const badges = $$('[data-chat-badge]');
  const compact = matchMedia('(max-width: 899px)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const links = { tg: root.dataset.tg, wa: root.dataset.wa, max: root.dataset.max };
  const path = location.pathname.replace(/^\/joim\/docs/, '');
  const quiet = /^\/cart\//.test(path);
  const pageTopic = document.querySelector('[data-chat-topic]');
  let topic = pageTopic ? { name: pageTopic.dataset.chatTopic, id: pageTopic.dataset.chatTopicId || '' } : null;
  let opener = null;
  let view = 'menu';
  let talked = false;

  /* ---------- ссылки мессенджеров с темой ---------- */
  const say = (t) => (t ? `Здравствуйте! Вопрос по ${t.name}: ` : 'Здравствуйте! Вопрос по JOIM: ');
  function messengerHref(kind, t) {
    if (kind === 'wa') return `${links.wa}?text=${encodeURIComponent(say(t))}`;
    if (kind === 'tg' && t && t.id) return `${links.tg}?start=${encodeURIComponent(t.id)}`;
    return links[kind];
  }
  function syncLinks(scope = document) {
    scope.querySelectorAll('[data-msg]').forEach((a) => {
      if (a.hasAttribute('data-msg-form')) return;
      const own = a.closest('[data-msg-topic]');
      const t = own ? { name: own.dataset.msgTopic, id: own.dataset.msgTopicId || '' } : topic;
      a.href = messengerHref(a.dataset.msg, t);
    });
  }
  syncLinks();

  /* ---------- «остров»: после первого экрана, у подвала прячется ---------- */
  let footerSeen = false;
  const footer = document.querySelector('.footer, footer');
  if (footer && 'IntersectionObserver' in window) {
    new IntersectionObserver(([e]) => { footerSeen = e.isIntersecting; syncBoth(); }, { rootMargin: '0px 0px -10% 0px' }).observe(footer);
  }
  function syncDock() {
    const on = !quiet && (window.scrollY > innerHeight * 0.6 || dialog.open) && (!footerSeen || dialog.open);
    dock.classList.toggle('is-shown', on);
    dock.inert = !on;
  }
  /* круг на телефоне: на первом экране, над квизом и у подвала спрятан, при прокрутке вниз уезжает, при прокрутке вверх возвращается.
     Пока открыто окно или видна подсказка консультанта, стоит на месте. */
  let lastY = scrollY;
  let goingUp = false;
  const quizBox = document.querySelector('[data-quiz]');
  function syncLaunch() {
    const y = Math.max(0, scrollY);
    if (Math.abs(y - lastY) > 6) { goingUp = y < lastY; lastY = y; }
    const q = quizBox && quizBox.getBoundingClientRect();
    const onQuiz = q && q.top < innerHeight - 60 && q.bottom > innerHeight * 0.5;
    const held = dialog.open || (peek && !peek.hidden);
    toggle.classList.toggle('is-away', !held && (!goingUp || y < innerHeight * 0.6 || footerSeen || onQuiz));
  }
  const syncBoth = () => { syncDock(); syncLaunch(); };
  addEventListener('scroll', syncBoth, { passive: true });
  addEventListener('resize', syncBoth);
  syncBoth();

  /* ---------- круг: значки сменяются, пока окно закрыто ---------- */
  const faces = $$('.chat-launch__face', toggle);
  let face = 0;
  let spin;
  function syncSpin() {
    clearInterval(spin);
    if (dialog.open || document.hidden || reduced.matches || !compact.matches) return;
    spin = setInterval(() => {
      faces[face].removeAttribute('data-current');
      face = (face + 1) % faces.length;
      faces[face].setAttribute('data-current', '');
    }, 3200);
  }
  document.addEventListener('visibilitychange', syncSpin);
  compact.addEventListener('change', () => { syncSpin(); syncMode(); });
  reduced.addEventListener('change', syncSpin);
  syncSpin();

  /* ---------- окно ---------- */
  function show(name) {
    view = name;
    Object.entries(views).forEach(([k, el]) => { el.hidden = k !== name; });
    const title = { menu: 'chat-menu-title', room: 'chat-room-title', call: 'chat-call-title' }[name];
    dialog.setAttribute('aria-labelledby', title);
    syncMode();
    fitKeyboard();
  }
  // на телефоне переписка и звонок на весь экран: модальный диалог держит фокус внутри
  function syncMode() {
    if (!dialog.open) return;
    const full = compact.matches && view !== 'menu';
    dialog.classList.toggle('is-full', full);
    if (dialog.matches(':modal') === full) return;
    const active = document.activeElement;
    dialog.close();
    if (full) dialog.showModal(); else dialog.show();
    if (dialog.contains(active)) active.focus({ preventScroll: true });
  }
  const vv = window.visualViewport;
  function fitKeyboard() {
    if (!dialog.classList.contains('is-full') || !vv) return;
    dialog.style.setProperty('--chat-vh', vv.height + 'px');
    dialog.style.setProperty('--chat-vt', vv.offsetTop + 'px');
  }
  vv?.addEventListener('resize', fitKeyboard);
  vv?.addEventListener('scroll', fitKeyboard);

  function open(name, from, t) {
    opener = from || toggle;
    if (t !== undefined) topic = t || topic;
    hidePeek();
    markRead();
    if (!dialog.open) dialog.show();
    show(name);
    [toggle, ...$$('[data-chat-open]', document)].forEach((b) => b.setAttribute('aria-expanded', String(b === opener || b === toggle)));
    syncBoth();
    syncSpin();
    if (name === 'room') enterRoom();
    else if (name === 'call') $('#call-name').focus({ preventScroll: true });
    else $('#chat-menu-title').focus({ preventScroll: true });
  }
  function close() {
    if (!dialog.open) return;
    dialog.close();
  }
  dialog.addEventListener('close', () => {
    if (dialog.open) return; // запоздавшее событие от syncMode(): окно уже открыто в другом режиме
    dialog.classList.remove('is-full');
    [toggle, ...$$('[data-chat-open]', document)].forEach((b) => b.setAttribute('aria-expanded', 'false'));
    toggle.setAttribute('aria-label', 'Связаться с нами');
    syncDock();
    syncSpin();
    if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
  });

  toggle.addEventListener('click', () => {
    if (dialog.open) { close(); return; }
    toggle.setAttribute('aria-label', 'Закрыть окно связи');
    open(unread ? 'room' : 'menu', toggle);
  });
  document.addEventListener('click', (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    // WhatsApp и MAX без указанного в src/routes.json аккаунта: просим номер и отвечаем в выбранном мессенджере
    const via = t.closest('[data-msg-form]');
    if (via) {
      e.preventDefault();
      const own = via.closest('[data-msg-topic]');
      const name = { wa: 'WhatsApp', max: 'MAX' }[via.dataset.msg];
      open('room', via, own ? { name: own.dataset.msgTopic, id: own.dataset.msgTopicId || '' } : undefined);
      const radio = $(`input[name="via"][value="${name}"]`, lead);
      if (radio) radio.checked = true;
      if (!talked) { talked = true; bubble(`Оставьте имя и&nbsp;телефон, консультант напишет вам в&nbsp;${name}.`); quick.hidden = true; }
      askContact();
      return;
    }
    const btn = t.closest('[data-chat-open]');
    if (btn) {
      e.preventDefault();
      const name = btn.dataset.chatOpen;
      open('room', btn, name ? { name, id: btn.dataset.chatOpenId || '' } : undefined);
      return;
    }
    if (t.closest('[data-chat-call-open]')) { e.preventDefault(); open('call', t.closest('[data-chat-call-open]')); return; }
    if (!dialog.open || dialog.matches(':modal') || !t.isConnected) return;
    if (!dialog.contains(t) && !toggle.contains(t) && !dock.contains(t) && !(peek && peek.contains(t))) close();
  });
  root.addEventListener('click', (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    if (t.closest('[data-chat-close]')) close();
    else if (t.closest('[data-chat-back]')) { show('menu'); $('[data-chat-enter]').focus({ preventScroll: true }); }
    else if (t.closest('[data-chat-enter]')) { show('room'); enterRoom(); }
    else if (t.closest('[data-chat-call]')) { show('call'); $('#call-name').focus({ preventScroll: true }); }
    else if (t.closest('[data-chat-peek-close]')) hidePeek(true);
  });
  dialog.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !dialog.matches(':modal')) { e.preventDefault(); close(); }
  });

  /* ---------- переписка ---------- */
  const wait = (ms) => new Promise((r) => setTimeout(r, reduced.matches ? 0 : ms));
  const reveal = (el) => { scroller.scrollTop = Math.max(scroller.scrollTop, el.offsetTop + el.offsetHeight - scroller.clientHeight + 16); };
  function bubble(html, me) {
    const p = document.createElement('p');
    p.className = 'msg is-arriving' + (me ? ' msg--me' : '');
    if (me) p.textContent = html; else p.innerHTML = html;
    log.append(p);
    reveal(p);
    return p;
  }
  const transcript = [];
  function note(who, text) {
    const tmp = document.createElement('div');
    tmp.innerHTML = text;
    transcript.push(`${who}: ${tmp.textContent.replace(/\u00a0/g, ' ')}`);
    lead.elements.conversation.value = (topic ? `Тема: ${topic.name}\n` : '') + transcript.join('\n');
  }
  async function reply(html, typingMs = 900) {
    const typing = document.createElement('p');
    typing.className = 'msg msg--typing';
    typing.innerHTML = '<span class="visually-hidden">Консультант печатает</span><i></i><i></i><i></i>';
    log.append(typing);
    reveal(typing);
    await wait(typingMs);
    typing.remove();
    const p = bubble(html);
    note('JOIM', html);
    return p;
  }
  function enterRoom() {
    if (!talked) {
      greeting.textContent = topic
        ? `Здравствуйте! Есть вопрос по ${topic.name}? Напишите, что уточнить: совместимость с машиной, комплект, доставку.`
        : 'Здравствуйте! Подскажу, какое пусковое устройство или пылесос подойдет вашей машине. Что хотите узнать?';
    }
    const target = !compose.hidden ? $('#chat-q') : (!lead.hidden && !lead.classList.contains('is-sent') ? $('#chat-name') : log);
    target.focus({ preventScroll: true });
  }
  const answers = {
    pick: ['Какая модель подойдет моей машине?', 'Подберу по&nbsp;типу и&nbsp;объему двигателя. Ответьте на&nbsp;пять вопросов в&nbsp;<a href="/joim/docs/podbor/">подборе по&nbsp;машине</a> или напишите марку, модель и&nbsp;объем мотора, отвечу здесь.'],
    ship: ['Когда доставите?', 'По&nbsp;Москве курьер привезет в&nbsp;день заказа, если оформить до&nbsp;15:00. По&nbsp;России СДЭК за&nbsp;2–7&nbsp;дней, от&nbsp;390&nbsp;₽. От&nbsp;15&nbsp;000&nbsp;₽ доставка бесплатная. Подробнее на&nbsp;странице <a href="/joim/docs/delivery/">доставки</a>.'],
    warranty: ['Как работает гарантия?', 'Гарантия 12&nbsp;месяцев. Если устройство пришло с&nbsp;браком, меняем без экспертизы. Все условия на&nbsp;странице <a href="/joim/docs/delivery/#warranty">гарантии</a>.'],
    opt: ['Нужно несколько штук для компании', 'Для компаний есть оптовые цены и&nbsp;корпоративные подарки с&nbsp;вашим логотипом. Оставьте контакты, пришлем условия.'],
  };
  const fixLinks = (html) => (location.pathname.startsWith('/joim/docs/') ? html.replace(/href="\//g, 'href="/joim/docs/') : html);
  async function ask(text, key) {
    talked = true;
    bubble(text, true);
    note('Покупатель', text);
    const used = quick.querySelector(`[data-chat-ask="${key}"]`);
    used?.closest('li').remove();
    if (!quick.children.length) quick.hidden = true;
    if (key && answers[key]) {
      await reply(fixLinks(answers[key][1]));
      if (key === 'opt') await askContact('Как с&nbsp;вами связаться?');
      return;
    }
    quick.hidden = true;
    await reply('Спасибо, вопрос получили. Оставьте имя и&nbsp;телефон, консультант ответит, куда вам удобно.', 1300);
    await askContact();
  }
  async function askContact() {
    if (!lead.hidden) return;
    await wait(400);
    lead.hidden = false;
    compose.hidden = true;
    reveal(lead);
    $('#chat-name').focus({ preventScroll: true });
  }
  quick.addEventListener('click', (e) => {
    const b = e.target instanceof Element && e.target.closest('[data-chat-ask]');
    if (b) ask(answers[b.dataset.chatAsk][0], b.dataset.chatAsk);
  });
  compose.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = compose.elements.q;
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    ask(text);
  });
  lead.addEventListener('form:sent', (e) => {
    const via = e.detail.via || 'Звонок';
    $('[data-chat-ok-text]', lead).textContent = via === 'Звонок'
      ? 'Консультант перезвонит по указанному номеру в рабочее время.'
      : `Консультант напишет вам в ${via} на указанный номер.`;
  });

  /* ---------- сообщение после прокрутки: одно за визит ---------- */
  const key = 'joim-chat';
  const read = () => { try { return sessionStorage.getItem(key); } catch { return null; } };
  const save = (v) => { try { sessionStorage.setItem(key, v); } catch { /* хранилище запрещено */ } };
  let unread = false;
  function setUnread(on) {
    unread = on;
    badges.forEach((b) => { b.hidden = !on; });
    if (!dialog.open) toggle.setAttribute('aria-label', on ? 'Новое сообщение от консультанта JOIM' : 'Связаться с нами');
  }
  function markRead() { if (unread || read() !== 'read') save('read'); setUnread(false); }
  let peekTimer;
  function hidePeek(byUser) {
    clearTimeout(peekTimer);
    if (peek) peek.hidden = true;
    if (byUser) markRead();
    syncLaunch();
  }
  function showPeek() {
    // квиз на экране: подсказка закрыла бы ответы, остается только точка на кнопке чата
    const quiz = document.querySelector('[data-quiz]');
    const box = quiz && quiz.getBoundingClientRect();
    if (!peek || dialog.open || (box && box.top < innerHeight && box.bottom > 0)) return;
    if (topic) $('[data-chat-peek-text]', peek).textContent = `Есть вопросы по ${topic.name}? Напишите, отвечу здесь.`;
    peek.hidden = false;
    syncLaunch();
    peekTimer = setTimeout(() => { peek.hidden = true; syncLaunch(); }, 12000);
  }
  const state = read();
  if (state === 'new') setUnread(true);
  else if (state !== 'read' && !quiet) {
    const arrive = () => {
      const room = document.documentElement.scrollHeight - innerHeight;
      if (room <= 0 || scrollY < Math.min(innerHeight * 1.5, room * 0.6)) return;
      removeEventListener('scroll', arrive);
      setTimeout(() => {
        if (dialog.open || read() === 'read') return;
        save('new');
        setUnread(true);
        showPeek();
      }, 1500);
    };
    addEventListener('scroll', arrive, { passive: true });
  }
})();
