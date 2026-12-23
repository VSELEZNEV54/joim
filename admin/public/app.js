// Каркас панели: вход с двухфакторной проверкой, навигация, публикация.
import { $, $$, api, BASE, busy, esc, fail, icon, overlay, plural, setSiteUrl, siteHref, toast, when } from "./lib.js";

const app = document.getElementById("app");
export const state = { me: null, roles: {}, shop: false, newLeads: 0, newOrders: 0, pending: 0 };

const NAV = [
  { path: "leads", label: "Заявки", icon: "inbox", roles: ["admin", "manager"], badge: () => state.newLeads },
  { path: "orders", label: "Заказы", icon: "bag", roles: ["admin", "manager"], badge: () => state.newOrders },
  { path: "products", label: "Товары", icon: "tag", roles: ["admin", "editor"] },
  { path: "site", label: "Сайт", icon: "layout", roles: ["admin", "editor"] },
  { path: "blog", label: "Блог", icon: "file", roles: ["admin", "editor"] },
  { path: "integrations", label: "Интеграции", icon: "plug", roles: ["admin"], minor: true },
  { path: "settings", label: "Настройки", icon: "gear", roles: ["admin", "editor", "manager"], minor: true }
];

const VIEWS = {
  leads: () => import("./views/leads.js"),
  orders: () => import("./views/orders.js"),
  products: () => import("./views/products.js"),
  site: () => import("./views/site.js"),
  "site/edit": () => import("./views/editor.js"),
  blog: () => import("./views/blog.js"),
  "blog/edit": () => import("./views/article.js"),
  integrations: () => import("./views/integrations.js"),
  settings: () => import("./views/settings.js")
};

export function navigate(path, { replace = false } = {}) {
  const url = BASE + path.replace(/^\//, "");
  if (replace) history.replaceState(null, "", url);
  else history.pushState(null, "", url);
  route();
}

document.addEventListener("click", event => {
  const link = event.target.closest("a[data-nav]");
  if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.button) return;
  event.preventDefault();
  navigate(link.getAttribute("href"));
});
window.addEventListener("popstate", () => route());
window.addEventListener("joim:logout", () => { state.me = null; renderLogin(); });

export async function refreshMe() {
  const data = await api("me");
  state.me = data.user;
  if (data.user) Object.assign(state, { roles: data.roles, shop: data.shop, newLeads: data.newLeads, newOrders: data.newOrders, pending: data.pending, siteUrl: data.siteUrl });
  if (data.user) setSiteUrl(data.siteUrl);
  updateChrome();
  return data.user;
}

export function setPending(count) {
  state.pending = count;
  updateChrome();
}

function updateChrome() {
  const publish = $(".publish-btn");
  if (publish) {
    publish.querySelector(".count")?.remove();
    if (state.pending) publish.insertAdjacentHTML("beforeend", `<span class="count">${state.pending}</span>`);
  }
  $$(".nav a").forEach(a => {
    const item = NAV.find(n => n.path === a.dataset.path);
    a.querySelector(".badge")?.remove();
    const n = item?.badge?.();
    if (n) a.insertAdjacentHTML("beforeend", `<span class="badge">${n > 99 ? "99+" : n}</span>`);
  });
}

function shell() {
  const items = NAV.filter(item => item.roles.includes(state.me.role));
  const initials = (state.me.name || state.me.login).split(/\s+/).map(w => w[0]).join("").slice(0, 2).toUpperCase();
  const canPublish = ["admin", "editor"].includes(state.me.role);
  app.innerHTML = `
    <header class="top">
      <a class="top__logo" href="${items[0].path}" data-nav><img src="/assets/img/logo/joim-white.png" alt="JOIM" width="302" height="108"><small>${state.me.noAuth ? "Локально, без входа" : "Панель"}</small></a>
      <nav class="nav" aria-label="Разделы">${items.map(item => `<a href="${item.path}" data-nav data-path="${item.path}"${item.minor ? " data-minor" : ""}>${icon(item.icon)}<span>${item.label}</span></a>`).join("")}</nav>
      <div class="top__end">
        ${canPublish ? `<button class="btn btn--sm publish-btn" type="button">${icon("rocket")}<span>Опубликовать</span></button>` : ""}
        <button class="user-btn" type="button" aria-haspopup="menu" aria-label="Профиль">${esc(initials)}</button>
      </div>
    </header>
    <main id="view"></main>`;
  $(".publish-btn")?.addEventListener("click", openPublish);
  $(".user-btn").addEventListener("click", event => {
    event.stopPropagation();
    if ($(".menu")) return $(".menu").remove();
    const menu = document.createElement("div");
    menu.className = "menu";
    menu.setAttribute("role", "menu");
    menu.innerHTML = `<p><b>${esc(state.me.name || state.me.login)}</b>${esc(state.roles[state.me.role] || "")} · ${esc(state.me.login)}</p>
      ${state.me.role === "admin" ? `<a href="integrations" data-nav role="menuitem">${icon("plug")} Интеграции</a>` : ""}
      <a href="settings" data-nav role="menuitem">${icon("gear")} Настройки и пароль</a>
      <a href="${esc(siteHref("/"))}" target="_blank" rel="noopener" role="menuitem">${icon("external")} Открыть сайт</a>
      ${state.me.noAuth ? "" : `<button type="button" data-logout role="menuitem">${icon("logout")} Выйти</button>`}`;
    document.body.append(menu);
    menu.querySelector("[data-logout]")?.addEventListener("click", async () => {
      await api("auth/logout", { method: "POST" }).catch(() => {});
      menu.remove();
      state.me = null;
      history.replaceState(null, "", BASE);
      renderLogin();
    });
    setTimeout(() => document.addEventListener("click", () => menu.remove(), { once: true }));
  });
  updateChrome();
}

let currentCleanup = null;

export async function route() {
  if (!state.me) return renderLogin();
  const path = location.pathname.slice(BASE.length).replace(/\/$/, "");
  const query = Object.fromEntries(new URLSearchParams(location.search));
  const allowed = NAV.filter(item => item.roles.includes(state.me.role));
  const key = VIEWS[path] ? path : "";
  const section = key.split("/")[0];
  if (!key || !allowed.some(item => item.path === section)) return navigate((allowed.find(item => state.shop || !["leads", "orders"].includes(item.path)) || allowed[0]).path, { replace: true });
  if (!$(".top")) shell();
  currentCleanup?.();
  currentCleanup = null;
  $$(".nav a").forEach(a => { if (a.dataset.path === section) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  document.title = `${NAV.find(item => item.path === section)?.label || "Панель"} · JOIM`;
  const view = $("#view");
  view.innerHTML = `<div class="loading"><span class="spinner"></span></div>`;
  document.querySelector(".menu")?.remove();
  try {
    const module = await VIEWS[key]();
    currentCleanup = await module.render({ view, query, navigate, state, refreshMe, setPending }) || null;
  } catch (error) {
    view.innerHTML = `<div class="page"><div class="empty"><b>Не удалось открыть раздел</b>${esc(error.message)}</div></div>`;
  }
  window.scrollTo(0, 0);
}

/* ---------- Публикация ---------- */

const scopeLabel = scope => scope.startsWith("page:") ? `Страница ${scope.slice(5)}` : scope.startsWith("article:") ? `Статья /blog/${scope.slice(8)}/` : scope.startsWith("product:") ? `Товар ${scope.slice(8)}: цена и наличие` : scope;

async function openPublish() {
  const data = await api("publish").catch(fail);
  if (!data) return;
  const { box, close } = overlay(`
    <h2>Публикация сайта</h2>
    <p class="muted">${data.pending.length ? `Неопубликованных изменений: ${data.pending.length}. Сайт соберется заново, обычно это занимает пару секунд.` : "Новых изменений нет. Можно пересобрать сайт - например, после обновления кода."}</p>
    ${data.pending.length ? `<ul class="timeline" style="margin:14px 0">${data.pending.slice(0, 12).map(change => `<li><b>${esc(scopeLabel(change.scope))}</b><small>${esc(change.updated_by || "")} · ${when(change.updated_at)}</small></li>`).join("")}</ul>` : ""}
    <div data-result></div>
    <div class="modal__actions"><button class="btn btn--light" data-close>Закрыть</button><button class="btn" data-go>${icon("rocket")} ${data.pending.length ? "Опубликовать" : "Пересобрать"}</button></div>`, { kind: "modal" });
  box.querySelector("[data-go]").addEventListener("click", async event => {
    const button = event.currentTarget;
    busy(button, true);
    try {
      const result = await api("publish", { method: "POST" });
      box.querySelector("[data-result]").innerHTML = `<div class="note note--ok">Сайт опубликован за ${result.seconds.toFixed(1)} с.</div>`;
      button.remove();
      setPending(0);
      toast("Сайт опубликован");
      setTimeout(close, 1400);
      window.dispatchEvent(new CustomEvent("joim:published"));
    } catch (error) {
      busy(button, false);
      box.querySelector("[data-result]").innerHTML = `<div class="note note--err">${esc(error.message)}</div>${error.data?.log ? `<pre class="log">${esc(error.data.log)}</pre>` : ""}`;
    }
  });
}
export { openPublish };

/* ---------- Вход ---------- */

function authCard(inner) {
  app.innerHTML = `<div class="auth"><div class="auth__card">
    <div class="auth__logo"><img src="/assets/img/logo/joim-white.png" alt="JOIM" width="302" height="108"></div>
    ${inner}</div></div>`;
}

function showError(form, message) {
  let box = form.querySelector(".auth__error");
  if (!box) { box = document.createElement("div"); box.className = "auth__error"; box.setAttribute("role", "alert"); form.prepend(box); }
  box.textContent = message;
}

function renderLogin() {
  document.title = "Вход · JOIM";
  authCard(`<h1>Вход в панель</h1><p>Логин, пароль и код из приложения-аутентификатора.</p>
    <form novalidate>
      <label class="field"><span class="field__label">Логин</span><input class="input" name="login" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus></label>
      <label class="field"><span class="field__label">Пароль</span><input class="input" name="password" type="password" autocomplete="current-password" required></label>
      <button class="btn btn--block" type="submit">Продолжить</button>
    </form>`);
  const form = $("form", app);
  form.login.focus();
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const button = form.querySelector("button");
    busy(button, true);
    try {
      const { next } = await api("auth/login", { method: "POST", body: { login: form.login.value, password: form.password.value } });
      next === "enroll" ? renderEnroll() : renderCode();
    } catch (error) {
      busy(button, false);
      showError(form, error.message);
      form.password.value = "";
      form.password.focus();
    }
  });
}

function codeForm(action, label) {
  return `<form novalidate>
    <label class="field"><span class="field__label">${label}</span>
      <input class="input input--code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]*" maxlength="6" required autofocus></label>
    <button class="btn btn--block" type="submit">${action}</button>
    <button class="btn btn--ghost btn--block" type="button" data-back>Другой пользователь</button>
  </form>`;
}

function bindCode(endpoint) {
  const form = $("form", app);
  form.code.focus();
  form.querySelector("[data-back]").addEventListener("click", () => { api("auth/logout", { method: "POST" }).catch(() => {}); renderLogin(); });
  form.code.addEventListener("input", () => {
    form.code.value = form.code.value.replace(/\D/g, "").slice(0, 6);
    if (form.code.value.length === 6) form.requestSubmit();
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (form.code.value.length !== 6) return showError(form, "Введите 6 цифр из приложения");
    const button = form.querySelector("[type=submit]");
    busy(button, true);
    try {
      await api(endpoint, { method: "POST", body: { code: form.code.value } });
      app.innerHTML = "";
      await refreshMe();
      route();
    } catch (error) {
      busy(button, false);
      if (error.status === 401 && /истекла/.test(error.message)) return renderLogin();
      showError(form, error.message);
      form.code.value = "";
      form.code.focus();
    }
  });
}

function renderCode() {
  authCard(`<h1>Код подтверждения</h1><p>Откройте Google Authenticator и введите 6 цифр для «JOIM».</p>${codeForm("Войти", "Код из приложения")}`);
  bindCode("auth/totp");
}

async function renderEnroll() {
  const info = await api("auth/enroll").catch(error => { toast(error.message, true); return null; });
  if (!info) return renderLogin();
  authCard(`<h1>Подключите аутентификатор</h1>
    <p>Вход в панель защищен вторым фактором. Это нужно сделать один раз.</p>
    <ol>
      <li>Установите Google Authenticator или Яндекс Ключ на телефон.</li>
      <li>Нажмите «+» и отсканируйте QR-код. Если камера недоступна, введите ключ вручную.</li>
      <li>Введите 6 цифр, которые покажет приложение.</li>
    </ol>
    <div class="qr" aria-label="QR-код для приложения">${info.qr}</div>
    <div class="secret" title="Ключ для ручного ввода">${esc(info.secret)}</div>
    <div style="height:16px"></div>
    ${codeForm("Подключить и войти", "Код из приложения")}`);
  bindCode("auth/enroll");
}

/* ---------- Старт ---------- */

(async () => {
  try {
    await refreshMe();
  } catch {}
  route();
  // Счетчики новых заявок и заказов обновляются раз в минуту.
  setInterval(() => { if (state.me && document.visibilityState === "visible") refreshMe().catch(() => {}); }, 60_000);
})();

export { plural };
