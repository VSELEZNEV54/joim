// Общий каркас разделов «Заявки» и «Заказы»: список и канбан, статусы, поиск, выгрузка, карточка сбоку.
// Данные отдает сервер магазина, поэтому поля и статусы панель берет из его ответа и ничего о них не знает заранее.
import { $, $$, ago, api, BASE, busy, confirmDialog, esc, fail, icon, overlay, toast, when } from "../lib.js";

const PAGE = 50;
export const money = value => `${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(Number(value) || 0)} ₽`;
export const row = (label, value) => value ? `<dt>${esc(label)}</dt><dd>${value}</dd>` : "";
const digitsOf = item => String(item.phone_digits || item.phone || "").replace(/\D/g, "");

export const contactCard = item => {
  const digits = digitsOf(item);
  if (!digits && !item.email) return "";
  return `<section class="card">
    ${digits ? `<a class="phone-big" href="tel:+${digits}">${esc(item.phone)}</a>` : `<a class="phone-big" href="mailto:${esc(item.email)}">${esc(item.email)}</a>`}
    <div class="contact">
      ${digits ? `<a class="btn btn--sm btn--light" href="tel:+${digits}">${icon("phone")} Позвонить</a>
      <a class="btn btn--sm btn--wa" href="https://wa.me/${digits}" target="_blank" rel="noopener noreferrer">WhatsApp</a>
      <a class="btn btn--sm btn--tg" href="https://t.me/+${digits}" target="_blank" rel="noopener noreferrer">Telegram</a>` : ""}
      ${item.email ? `<a class="btn btn--sm btn--light" href="mailto:${esc(item.email)}">${icon("mail")} ${digits ? esc(item.email) : "Написать"}</a>` : ""}
      <button class="btn btn--sm btn--light" type="button" data-copy="${esc(item.phone || item.email)}">Скопировать</button>
    </div>
  </section>`;
};

export const sourceCard = item => `<section class="card"><h2>Источник</h2><dl class="dl">
  ${Object.entries(item.utm || {}).map(([k, v]) => row(k, esc(v))).join("")}
  ${row("Откуда пришел", esc(item.referrer || "прямой заход"))}
  ${item.consent === undefined ? "" : row("Согласие", item.consent ? esc(item.consent === true ? "дано при отправке" : item.consent) : "не отмечено")}
  ${row("Устройство", item.user_agent ? `<span class="muted" style="font-size:13px">${esc(item.user_agent)}</span>` : "")}
</dl></section>`;

export const deliveriesCard = item => item.deliveries?.length ? `<section class="card"><h2>Передача в сервисы</h2><div class="grid">${item.deliveries.map(d => `
  <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><b style="min-width:110px">${esc(d.title || d.integration)}</b>
    <span class="pill pill--${d.status === "ok" ? "ok" : d.status === "pending" ? "pending" : "error"}">${d.status === "ok" ? "Доставлено" : d.status === "pending" ? "В очереди" : "Ошибка"}</span>
    <span class="muted" style="font-size:13px;flex:1;min-width:140px;overflow-wrap:anywhere">${esc(d.response)}</span>
    ${d.status === "error" ? `<button class="btn btn--sm btn--light" type="button" data-retry="${esc(d.integration)}">${icon("refresh")} Повторить</button>` : ""}</div>`).join("")}</div></section>` : "";

export const statusCard = (item, statuses) => `<section class="card"><h2>Статус</h2>
  <div class="toolbar__chips" style="flex-wrap:wrap">${statuses.map(s => `<button class="chip" type="button" data-set-status="${esc(s.id)}" aria-pressed="${item.status === s.id}">${esc(s.name)}</button>`).join("")}</div></section>`;

export const historyCard = item => `<section class="card">
  <h2>История и комментарии</h2>
  <ul class="timeline">${(item.events || []).map(e => `<li class="${e.type === "note" ? "is-note" : ""}"><small>${esc(when(e.at))}${e.login ? ` · ${esc(e.login)}` : ""}</small><p>${esc(e.text)}</p></li>`).join("")}</ul>
  <form data-note style="display:grid;gap:10px;margin-top:16px">
    <textarea class="textarea" name="note" aria-label="Комментарий" placeholder="Комментарий: о чем договорились, когда перезвонить" maxlength="3000"></textarea>
    <div><button class="btn btn--sm btn--light" type="submit">Добавить комментарий</button></div>
  </form>
</section>`;

export function shopOff(view, title, error) {
  const off = ["shop-off", "shop-missing"].includes(error?.data?.code);
  view.innerHTML = `<div class="page"><div class="head"><div><h1>${esc(title)}</h1></div></div>
    <div class="empty"><b>${off ? "Сервер магазина не подключен" : "Не удалось загрузить"}</b>${off
      ? "Этот раздел читает данные из папки server/. Когда она появится, перезапустите панель: раздел заполнится сам. Страницы, товары и блог работают без нее."
      : esc(error?.message || "")}</div></div>`;
}

export async function renderCrm(kind, { view, query, state, refreshMe }) {
  const storage = `joim-${kind.path}-view`;
  let filter = { status: query.status || "", q: query.q || "", kind: query.kind || "" };
  let mode = localStorage.getItem(storage) || "list";
  let data;
  const params = (extra = {}) => {
    const p = new URLSearchParams(extra);
    if (filter.status && mode === "list") p.set("status", filter.status);
    if (filter.q) p.set("q", filter.q);
    if (filter.kind) p.set("kind", filter.kind);
    return p;
  };
  try { data = await api(`${kind.path}?${params({ limit: mode === "kanban" ? 300 : PAGE })}`); } catch (error) { shopOff(view, kind.title, error); return; }

  view.innerHTML = `<div class="page">
    <div class="head"><div><h1>${kind.title}</h1><p>${kind.text}</p></div>
      <div class="head__actions"><a class="btn btn--light" data-csv href="#">${icon("download")} Выгрузить в Excel</a></div></div>
    <div class="stats" data-stats></div>
    <div class="toolbar">
      <div class="toolbar__chips" data-chips role="group" aria-label="Статус"></div>
      <div class="toolbar__end">
        ${data.kinds?.length ? `<select class="select" data-kind aria-label="Вид обращения" style="width:auto;min-height:40px;padding:6px 14px"><option value="">Все виды</option>${data.kinds.map(k => `<option value="${esc(k.id)}" ${filter.kind === k.id ? "selected" : ""}>${esc(k.name)}</option>`).join("")}</select>` : ""}
        <label class="search"><span class="sr-only">Поиск</span>${icon("search")}<input class="input" type="search" placeholder="${kind.search}" value="${esc(filter.q)}" data-q></label>
        <div class="seg" role="group" aria-label="Вид"><button type="button" data-mode="list" aria-pressed="${mode === "list"}" aria-label="Список">${icon("list")}<span class="hide-sm">Список</span></button><button type="button" data-mode="kanban" aria-pressed="${mode === "kanban"}" aria-label="Канбан">${icon("kanban")}<span class="hide-sm">Канбан</span></button></div>
      </div>
    </div>
    <div data-list></div>
  </div>`;
  const list = $("[data-list]", view);
  const statusName = id => data.statuses.find(s => s.id === id)?.name || id;
  const pill = item => `<span class="pill pill--${esc(item.status)}">${esc(statusName(item.status))}</span>`;

  async function load(append = false) {
    try {
      const next = await api(`${kind.path}?${params({ limit: mode === "kanban" ? 300 : PAGE, offset: append ? data.items.length : 0 })}`);
      data = append ? { ...next, items: [...data.items, ...next.items] } : next;
      draw();
    } catch (error) {
      if (error.status !== 401) list.innerHTML = `<div class="empty"><b>Не удалось загрузить</b>${esc(error.message)}</div>`;
    }
  }

  function draw() {
    const { items, total, counts = {}, stats = {} } = data;
    $("[data-stats]", view).innerHTML = kind.stats(stats, counts).map(([value, label, mod = ""]) => `<div class="stat${mod}"><b>${value}</b><span>${label}</span></div>`).join("");
    const all = Object.entries(counts).filter(([id]) => id !== "spam").reduce((sum, [, n]) => sum + n, 0);
    const chips = $("[data-chips]", view);
    chips.innerHTML = [["", "Все", all], ...data.statuses.map(s => [s.id, s.name, counts[s.id] || 0])]
      .map(([id, name, n]) => `<button class="chip" type="button" data-status="${esc(id)}" aria-pressed="${filter.status === id}">${esc(name)} <small>${n}</small></button>`).join("");
    chips.hidden = mode === "kanban";
    if (!items.length) {
      const filtered = filter.q || filter.status || filter.kind;
      list.innerHTML = `<div class="empty"><b>${filtered ? "Ничего не нашлось" : kind.empty[0]}</b>${filtered ? "Измените фильтр или поиск." : kind.empty[1]}</div>`;
      return;
    }
    if (mode === "kanban") {
      list.innerHTML = `<div class="kanban">${data.statuses.filter(s => s.id !== "spam").map(s => {
        const cards = items.filter(item => item.status === s.id);
        return `<section class="kanban__col" data-col="${esc(s.id)}" aria-label="${esc(s.name)}"><div class="kanban__head"><span>${esc(s.name)}</span><small>${cards.length}</small></div>
          ${cards.map(item => `<button class="kcard" type="button" draggable="true" data-id="${esc(item.id)}">${kind.card(item)}<span>${esc(ago(item.created_at))}</span></button>`).join("")}</section>`;
      }).join("")}</div>`;
      return;
    }
    list.innerHTML = `<table class="table"><thead><tr>${kind.columns.map(name => `<th>${name}</th>`).join("")}<th>Статус</th></tr></thead>
      <tbody>${items.map(item => `<tr data-id="${esc(item.id)}" class="${item.status === "new" ? "lead-new" : ""}" tabindex="0">${kind.cells(item).map(cell => `<td>${cell}</td>`).join("")}<td data-cell="status">${pill(item)}</td></tr>`).join("")}</tbody></table>
      ${items.length < total ? `<div class="more"><button class="btn btn--light" type="button" data-more>Показать еще (${total - items.length})</button></div>` : ""}`;
  }

  /* ---------- Канбан: перетаскивание меняет статус ---------- */
  const clearOver = () => $$(".kanban__col", list).forEach(c => c.classList.remove("is-over"));
  list.addEventListener("dragstart", event => { const card = event.target.closest(".kcard"); if (card) event.dataTransfer.setData("text/plain", card.dataset.id); });
  list.addEventListener("dragover", event => {
    const col = event.target.closest(".kanban__col");
    if (!col) return;
    event.preventDefault();
    $$(".kanban__col", list).forEach(c => c.classList.toggle("is-over", c === col));
  });
  list.addEventListener("dragleave", event => { if (!event.relatedTarget?.closest?.(".kanban__col")) clearOver(); });
  list.addEventListener("drop", async event => {
    const col = event.target.closest(".kanban__col");
    clearOver();
    const item = data.items.find(entry => String(entry.id) === event.dataTransfer.getData("text/plain"));
    if (!col || !item || item.status === col.dataset.col) return;
    event.preventDefault();
    item.status = col.dataset.col;
    draw();
    try { await api(`${kind.path}/${encodeURIComponent(item.id)}`, { method: "PATCH", body: { status: item.status } }); refreshMe().catch(() => {}); } catch (error) { fail(error); }
    load();
  });

  /* ---------- Управление списком ---------- */
  const syncUrl = () => {
    const p = new URLSearchParams(Object.entries(filter).filter(([, value]) => value));
    history.replaceState(null, "", `${BASE}${kind.path}${p.size ? "?" + p : ""}`);
  };
  list.addEventListener("click", event => {
    if (event.target.closest("[data-more]")) return load(true);
    const target = event.target.closest("[data-id]");
    if (target) open(target.dataset.id);
  });
  list.addEventListener("keydown", event => { if (event.key === "Enter" && event.target.matches("tr[data-id]")) open(event.target.dataset.id); });
  $("[data-chips]", view).addEventListener("click", event => {
    const chip = event.target.closest("[data-status]");
    if (chip) { filter.status = chip.dataset.status; syncUrl(); load(); }
  });
  $("[data-kind]", view)?.addEventListener("change", event => { filter.kind = event.target.value; syncUrl(); load(); });
  let timer;
  $("[data-q]", view).addEventListener("input", event => {
    clearTimeout(timer);
    timer = setTimeout(() => { filter.q = event.target.value.trim(); syncUrl(); load(); }, 250);
  });
  $$("[data-mode]", view).forEach(button => button.addEventListener("click", () => {
    mode = button.dataset.mode;
    localStorage.setItem(storage, mode);
    $$("[data-mode]", view).forEach(b => b.setAttribute("aria-pressed", b === button));
    load();
  }));
  $("[data-csv]", view).addEventListener("click", event => {
    event.preventDefault();
    location.href = `${BASE}api/${kind.path}.csv?${new URLSearchParams(Object.entries(filter).filter(([, value]) => value))}`;
  });

  /* ---------- Карточка ---------- */
  async function open(id) {
    let item;
    try { item = await api(`${kind.path}/${encodeURIComponent(id)}`); } catch (error) { return fail(error); }
    const url = `${kind.path}/${encodeURIComponent(item.id)}`;
    const context = { statuses: data.statuses, statusName, isAdmin: state.me.role === "admin" };
    const { box, close } = overlay(kind.drawer(item, context), { wide: true, onClose: () => load() });
    const rerender = next => {
      item = next;
      const scroll = $(".drawer__body", box).scrollTop;
      box.innerHTML = kind.drawer(item, context);
      $(".drawer__body", box).scrollTop = scroll;
    };
    const act = async (button, request, done) => {
      busy(button, true);
      try { rerender(await request()); if (done) toast(done); refreshMe().catch(() => {}); } catch (error) { busy(button, false); fail(error); }
    };
    box.addEventListener("click", async event => {
      const status = event.target.closest("[data-set-status]");
      const copy = event.target.closest("[data-copy]");
      const retry = event.target.closest("[data-retry]");
      const other = event.target.closest("[data-open]");
      if (status) {
        if (status.dataset.setStatus !== item.status) act(null, () => api(url, { method: "PATCH", body: { status: status.dataset.setStatus } }), "Статус обновлен");
      } else if (copy) navigator.clipboard?.writeText(copy.dataset.copy).then(() => toast("Скопировано"));
      else if (retry) act(retry, () => api(`${url}/retry/${encodeURIComponent(retry.dataset.retry)}`, { method: "POST" }));
      else if (other) { event.preventDefault(); close(); open(other.dataset.open); }
      else if (event.target.closest("[data-delete]")) {
        if (!await confirmDialog(...kind.remove)) return;
        try { await api(url, { method: "DELETE" }); close(); toast("Удалено"); } catch (error) { fail(error); }
      } else kind.action?.(event, item, { act, url });
    });
    box.addEventListener("submit", event => {
      event.preventDefault();
      if (!event.target.matches("[data-note]")) return kind.submit?.(event, item, { act, url });
      const note = event.target.note.value.trim();
      if (note) act(event.target.querySelector("button"), () => api(url, { method: "PATCH", body: { note } }));
    });
  }

  draw();
  if (query.open) open(query.open);
  const timerId = setInterval(() => { if (document.visibilityState === "visible" && !document.querySelector(".drawer")) load(); }, 30_000);
  return () => { clearInterval(timerId); clearTimeout(timer); };
}
