// Настройки: свой пароль, пользователи с ролями и сбросом аутентификатора, журнал публикаций и действий.
import { $, api, busy, confirmDialog, esc, fail, icon, overlay, toast, when } from "../lib.js";

const ACTIONS = {
  "login.ok": "Вход", "login.fail": "Неверный пароль", "login.totp_fail": "Неверный код 2FA", "totp.enrolled": "Подключил аутентификатор",
  publish: "Публикация сайта", "page.discard": "Отмена правок страницы", "article.create": "Новая статья", "article.save": "Правка статьи",
  "article.delete": "Удаление статьи", "product.save": "Правка товара", "integration.save": "Настройка интеграции", "lead.status": "Статус заявки", "lead.delete": "Удаление заявки", "leads.export": "Выгрузка заявок",
  "order.status": "Статус заказа", "order.invoice": "Счет по заказу", "order.shipment": "Отправление заказа", "order.refund": "Возврат денег", "order.paid": "Отметка об оплате", "orders.export": "Выгрузка заказов",
  "user.create": "Новый пользователь", "user.update": "Изменение пользователя", "user.reset_totp": "Сброс 2FA", "user.password": "Новый пароль пользователя",
  "me.password": "Смена своего пароля", "cli.password": "Пароль из консоли", "cli.reset_totp": "Сброс 2FA из консоли"
};

export async function render({ view, state }) {
  const isAdmin = state.me.role === "admin";
  view.innerHTML = `<div class="page">
    <div class="head"><div><h1>Настройки</h1><p>${esc(state.me.name || state.me.login)} · ${esc(state.roles[state.me.role])}</p></div></div>
    <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr));align-items:start">
      <section class="card">
        <h2>Пароль</h2>
        <form class="grid" data-password novalidate>
          <label class="field"><span class="field__label">Текущий пароль</span><input class="input" type="password" name="current" autocomplete="current-password"></label>
          <label class="field"><span class="field__label">Новый пароль</span><input class="input" type="password" name="password" autocomplete="new-password" minlength="10"><span class="field__hint">Не короче 10 символов, буквы и цифры.</span></label>
          <div><button class="btn btn--dark" type="submit">Сменить пароль</button></div>
        </form>
      </section>
      <section class="card">
        <h2>Безопасность</h2>
        <ul class="timeline">
          <li><b>Двухфакторная проверка включена для всех.</b><small>Для входа нужны логин, пароль и код из Google Authenticator. Без кода панель не откроется.</small></li>
          <li><b>Адрес панели не публикуется.</b><small>Его нет в robots.txt, карте сайта и ссылках. Все ответы закрыты от индексации заголовком X-Robots-Tag.</small></li>
          <li><b>Подбор пароля блокируется.</b><small>После 5 неверных попыток вход для логина закрывается на 15 минут.</small></li>
          <li><b>Потеряли телефон?</b><small>Другой администратор сбросит аутентификатор в списке пользователей, или на сервере: npm run admin:user -- reset-2fa логин</small></li>
        </ul>
      </section>
    </div>
    ${isAdmin ? `<section class="card" style="margin-top:16px"><div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;margin-bottom:16px"><h2 style="margin:0">Пользователи</h2><button class="btn btn--sm" type="button" data-add-user>${icon("plus")} Добавить</button></div><div data-users></div></section>
    <section class="card"><h2>Публикации</h2><div data-publishes></div></section>
    <section class="card"><h2>Журнал действий</h2><div data-audit style="max-height:480px;overflow:auto"></div></section>` : ""}
  </div>`;

  $("[data-password]", view).addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.target;
    const button = form.querySelector("button");
    busy(button, true);
    try {
      await api("me/password", { method: "POST", body: { current: form.current.value, password: form.password.value } });
      form.reset();
      toast("Пароль изменен. Остальные сеансы завершены.");
    } catch (error) { fail(error); }
    busy(button, false);
  });

  if (!isAdmin) return;

  async function loadUsers() {
    const { items, roles } = await api("users");
    if (!items.length) {
      $("[data-users]", view).innerHTML = `<p class="muted" style="margin:0;font-size:14px">Пользователей пока нет. Первого администратора создает команда <code>npm run admin:setup</code> в терминале: она покажет адрес панели и пароль.</p>`;
      return;
    }
    $("[data-users]", view).innerHTML = `<table class="table"><thead><tr><th>Пользователь</th><th>Роль</th><th>2FA</th><th>Последний вход</th><th></th></tr></thead><tbody>
      ${items.map(u => `<tr data-user="${u.id}" style="cursor:default">
        <td><b>${esc(u.name || u.login)}</b><span class="sub">${esc(u.login)}${u.disabled ? " · отключен" : ""}</span></td>
        <td><select class="select" data-role style="min-height:36px;padding:6px 10px" ${u.id === state.me.id ? "disabled" : ""}>${Object.entries(roles).map(([id, name]) => `<option value="${id}" ${u.role === id ? "selected" : ""}>${esc(name)}</option>`).join("")}</select></td>
        <td>${u.totp_enabled ? `<span class="pill pill--ok">Подключена</span>` : `<span class="pill pill--draft">При первом входе</span>`}</td>
        <td class="nowrap">${esc(when(u.last_login) || "нет")}</td>
        <td class="nowrap">${u.id === state.me.id ? "<span class='muted'>это вы</span>" : `
          <button class="btn btn--sm btn--ghost" data-reset-totp>Сбросить 2FA</button>
          <button class="btn btn--sm btn--ghost" data-new-password>Новый пароль</button>
          <button class="btn btn--sm btn--ghost" data-toggle="${u.disabled ? 0 : 1}">${u.disabled ? "Включить" : "Отключить"}</button>`}</td>
      </tr>`).join("")}</tbody></table>
      <p class="muted" style="font-size:13.5px;margin:12px 0 0">Администратор видит все разделы. Редактор сайта: страницы, товары, блог и публикация. Менеджер: заявки и заказы.</p>`;
  }

  const password = () => {
    const chars = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const values = crypto.getRandomValues(new Uint32Array(16));
    const raw = Array.from(values, v => chars[v % chars.length]).join("");
    return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12)}7`;
  };
  const showPassword = (login, pass) => overlay(`<h2>Пароль для ${esc(login)}</h2><p class="muted">Передайте его лично или через менеджер паролей. Больше он нигде не показывается. При первом входе пользователь подключит Google Authenticator.</p>
    <div class="secret" style="font-size:18px;margin:16px 0">${esc(pass)}</div><div class="modal__actions"><button class="btn" data-close>Готово</button></div>`, { kind: "modal" });

  view.addEventListener("click", async event => {
    const row = event.target.closest("[data-user]");
    const id = row?.dataset.user;
    const login = row?.querySelector(".sub")?.textContent.split(" ·")[0];
    try {
      if (event.target.closest("[data-add-user]")) {
        const { box, close } = overlay(`<h2>Новый пользователь</h2>
          <form class="grid" style="margin-top:16px" novalidate>
            <label class="field"><span class="field__label">Имя</span><input class="input" name="name" placeholder="Анна, менеджер" autofocus></label>
            <label class="field"><span class="field__label">Логин</span><input class="input" name="login" placeholder="anna" autocapitalize="none" spellcheck="false"></label>
            <label class="field"><span class="field__label">Роль</span><select class="select" name="role"><option value="manager">Менеджер заявок и заказов</option><option value="editor">Редактор сайта</option><option value="admin">Администратор</option></select></label>
            <div class="modal__actions"><button class="btn btn--light" type="button" data-close>Отмена</button><button class="btn" type="submit">Создать</button></div>
          </form>`, { kind: "modal" });
        $("form", box).addEventListener("submit", async e => {
          e.preventDefault();
          const f = e.target, pass = password();
          try {
            await api("users", { method: "POST", body: { name: f.name.value.trim(), login: f.login.value.trim(), role: f.role.value, password: pass } });
            close();
            showPassword(f.login.value.trim(), pass);
            loadUsers(); loadAudit();
          } catch (error) { fail(error); }
        });
      } else if (event.target.closest("[data-reset-totp]")) {
        if (!await confirmDialog("Сбросить двухфакторную проверку?", `${login} при следующем входе отсканирует новый QR-код. Текущие сеансы пользователя завершатся.`, { ok: "Сбросить" })) return;
        await api(`users/${id}/reset-totp`, { method: "POST" });
        toast("2FA сброшена"); loadUsers(); loadAudit();
      } else if (event.target.closest("[data-new-password]")) {
        if (!await confirmDialog("Выдать новый пароль?", `Старый пароль ${login} перестанет работать.`, { ok: "Выдать", danger: false })) return;
        const pass = password();
        await api(`users/${id}/password`, { method: "POST", body: { password: pass } });
        showPassword(login, pass); loadAudit();
      } else if (event.target.closest("[data-toggle]")) {
        await api(`users/${id}`, { method: "PATCH", body: { disabled: event.target.closest("[data-toggle]").dataset.toggle === "1" } });
        loadUsers(); loadAudit();
      }
    } catch (error) { fail(error); }
  });
  view.addEventListener("change", async event => {
    if (!event.target.matches("[data-role]")) return;
    try { await api(`users/${event.target.closest("[data-user]").dataset.user}`, { method: "PATCH", body: { role: event.target.value } }); toast("Роль изменена"); } catch (error) { fail(error); loadUsers(); }
  });

  async function loadPublishes() {
    const { history } = await api("publish");
    $("[data-publishes]", view).innerHTML = history.length ? `<ul class="timeline">${history.map(p => `<li><b>${esc(when(p.started_at))}</b> <span class="pill pill--${p.status === "ok" ? "ok" : p.status === "error" ? "error" : "draft"}">${p.status === "ok" ? "Опубликовано" : p.status === "error" ? "Ошибка" : "Идет"}</span><small>${esc(p.login || "")}</small>
      ${p.status === "error" ? `<details><summary class="muted" style="cursor:pointer;font-size:13px">Журнал сборки</summary><pre class="log">${esc(p.log)}</pre></details>` : ""}</li>`).join("")}</ul>` : `<p class="muted" style="margin:0">Публикаций пока не было.</p>`;
  }
  async function loadAudit() {
    const { items } = await api("audit");
    $("[data-audit]", view).innerHTML = `<table class="table"><thead><tr><th>Когда</th><th>Кто</th><th>Действие</th><th>IP</th></tr></thead><tbody>${items.map(a => `<tr style="cursor:default"><td class="nowrap">${esc(when(a.at))}</td><td>${esc(a.login || "нет")}</td><td>${esc(ACTIONS[a.action] || a.action)}<span class="sub">${esc(a.details && a.details !== '""' ? a.details.slice(0, 120) : "")}</span></td><td class="nowrap">${esc(a.ip || "")}</td></tr>`).join("")}</tbody></table>`;
  }
  await Promise.all([loadUsers(), loadPublishes(), loadAudit()]).catch(fail);
}
