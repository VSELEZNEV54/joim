// Интеграции: сервисы и их поля описывает сервер магазина. У каждой пошаговая инструкция и проверка связи.
import { $, api, busy, esc, fail, icon, overlay, toast } from "../lib.js";
import { shopOff } from "./crm.js";

const LOOK = {
  telegram: { bg: "#229ED9", mark: '<svg viewBox="0 0 24 24" width="26" height="26" fill="#fff" aria-hidden="true"><path d="M21.9 4.3 18.7 19.4c-.2 1.1-.9 1.3-1.8.8l-4.9-3.6-2.4 2.3c-.3.3-.5.5-1 .5l.4-5 9.1-8.2c.4-.4-.1-.6-.6-.2L6.2 13 1.4 11.5c-1-.3-1.1-1 .2-1.5L20.5 2.8c.9-.3 1.7.2 1.4 1.5z"/></svg>' },
  bitrix24: { bg: "#2FC6F6", mark: "24" },
  amocrm: { bg: "#1C78B5", mark: '<span style="font-size:17px">amo</span>' },
  email: { bg: "#3a3a3a", mark: icon("mail") }, cdek: { bg: "#1AB248", mark: '<span style="font-size:15px">СДЭК</span>' },
  yookassa: { bg: "#0070F0", mark: "Ю" }, requisites: { bg: "#3a3a3a", mark: "₽" },
  webhook: { bg: "#3a3a3a", mark: icon("link") }
};

// У почты, Telegram и CRM переключатель включает отправку, у остальных сервисов сам сервис.
const SWITCH = { yookassa: "Принимать оплату на сайте", requisites: "Использовать эти данные", cdek: "Считать доставку и оформлять отправления" };
const sends = item => !SWITCH[item.id];

export async function render({ view }) {
  let items = [];
  const load = async () => { ({ items } = await api("integrations")); draw(); };

  function draw() {
    view.innerHTML = `<div class="page">
      <div class="head"><div><h1>Интеграции</h1><p>Заявки и заказы сначала сохраняются в своей базе, потом уходят в подключенные сервисы. Если сервис недоступен, ничего не потеряется.</p></div></div>
      <div class="intg">${items.map(item => {
        const look = LOOK[item.id] || LOOK.webhook;
        const state = item.enabled ? `<span class="pill pill--ok">Подключено</span>` : item.configured ? `<span class="pill pill--draft">Выключено</span>` : `<span class="pill pill--spam">Не подключено</span>`;
        return `<article class="intg__card">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px"><span class="intg__logo" style="background:${look.bg}">${look.mark}</span>${state}</div>
          <h3>${esc(item.title)}</h3><p>${esc(item.summary)}</p>
          ${item.enabled && (sends(item) || item.failed) ? `<p style="flex:0;font-size:13px">Доставлено: ${item.delivered}${item.failed ? ` · <span style="color:var(--red)">ошибок: ${item.failed}</span>` : ""}</p>` : ""}
          <div class="intg__foot"><button class="btn btn--sm ${item.enabled ? "btn--light" : ""}" type="button" data-open="${item.id}">${item.enabled ? `${icon("gear")} Настроить` : `${icon("plug")} Подключить`}</button></div>
        </article>`;
      }).join("")}</div>
    </div>`;
  }

  view.addEventListener("click", event => {
    const open = event.target.closest("[data-open]");
    if (open) openIntegration(items.find(item => item.id === open.dataset.open));
  });

  function openIntegration(item) {
    const look = LOOK[item.id] || LOOK.webhook;
    const { box, close } = overlay(`
      <div class="drawer__head"><span class="intg__logo" style="background:${look.bg};width:44px;height:44px;flex:none">${look.mark}</span><div><h2>${esc(item.title)}</h2><p>${esc(item.summary)}</p></div><button class="btn btn--icon btn--light" data-close aria-label="Закрыть">${icon("x")}</button></div>
      <form class="drawer__body" novalidate>
        <section class="card"><h2>Как подключить</h2><ol class="steps">${item.steps.map(step => `<li>${esc(step)}</li>`).join("")}</ol>
          ${item.openUrl ? `<a class="btn btn--sm btn--light" style="margin-top:18px" href="${esc(item.openUrl)}" target="_blank" rel="noopener noreferrer">${icon("external")} ${esc(item.openLabel || "Открыть сервис")}</a>` : ""}</section>
        <section class="card grid">
          <h2 style="margin:0">Настройки</h2>
          ${item.fields.map(field => `<label class="field"><span class="field__label">${esc(field.label)}</span>
            <input class="input" name="${field.key}" value="${esc(item.settings[field.key] || "")}" placeholder="${esc(field.placeholder || "")}" autocomplete="off" spellcheck="false" ${field.secret ? 'data-secret' : ""}>
            ${field.help ? `<span class="field__hint">${esc(field.help)}</span>` : ""}</label>`).join("")}
          ${item.id === "telegram" ? `<div><button class="btn btn--sm btn--light" type="button" data-chats>${icon("search")} Найти чат</button><div data-chat-list style="margin-top:10px"></div></div>` : ""}
          <label class="check"><input class="switch" type="checkbox" name="enabled" ${item.enabled ? "checked" : ""}><span>${SWITCH[item.id] || "Отправлять заявки и заказы"}</span></label>
        </section>
        <div data-result></div>
      </form>
      <div class="drawer__foot"><button class="btn" type="button" data-save>Сохранить</button><button class="btn btn--light" type="button" data-test>${icon("send")} Проверить</button></div>`, { wide: true });

    const form = $("form", box);
    const settings = () => Object.fromEntries(item.fields.map(field => [field.key, form[field.key].value.trim()]));
    const result = (ok, text) => { $("[data-result]", box).innerHTML = `<div class="note ${ok ? "note--ok" : "note--err"}">${esc(text)}</div>`; };
    form.addEventListener("focusin", event => { if (event.target.matches("[data-secret]") && event.target.value.startsWith("••••")) event.target.select(); });

    box.addEventListener("click", async event => {
      const test = event.target.closest("[data-test]");
      const save = event.target.closest("[data-save]");
      const chats = event.target.closest("[data-chats]");
      const pick = event.target.closest("[data-chat]");
      if (test) {
        busy(test, true);
        try { const r = await api(`integrations/${item.id}/test`, { method: "POST", body: { settings: settings() } }); result(true, `${sends(item) ? "Связь есть" : "Проверено"}: ${r.message}`); } catch (error) { result(false, error.message); }
        busy(test, false);
      } else if (save) {
        busy(save, true);
        try {
          ({ items } = await api(`integrations/${item.id}`, { method: "PUT", body: { enabled: form.enabled.checked, settings: settings() } }));
          toast(form.enabled.checked ? `${item.title}: подключено` : "Сохранено");
          close();
          draw();
        } catch (error) { busy(save, false); result(false, error.message); }
      } else if (chats) {
        busy(chats, true);
        try {
          const { chats: list } = await api("integrations/telegram/chats", { method: "POST", body: { settings: settings() } });
          $("[data-chat-list]", box).innerHTML = list.length
            ? `<div class="toolbar__chips" style="flex-wrap:wrap">${list.map(c => `<button class="chip" type="button" data-chat="${esc(c.id)}">${esc(c.title)} <small>${esc(c.id)}</small></button>`).join("")}</div>`
            : `<p class="muted" style="font-size:14px;margin:0">Чатов не нашлось. Добавьте бота в группу, напишите в ней сообщение и нажмите еще раз.</p>`;
        } catch (error) { fail(error); }
        busy(chats, false);
      } else if (pick) {
        form.chatId.value = pick.dataset.chat;
        toast("Чат выбран");
      }
    });
  }

  try { await load(); } catch (error) { shopOff(view, "Интеграции", error); }
}
