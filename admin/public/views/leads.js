// Заявки: все обращения с форм сайта.
import { ago, esc, icon, when } from "../lib.js";
import { contactCard, deliveriesCard, historyCard, renderCrm, row, sourceCard, statusCard } from "./crm.js";

const what = lead => lead.product_name || (lead.fields || []).map(f => f.value).filter(Boolean)[0] || lead.message || "";

const kind = {
  path: "leads", title: "Заявки", search: "Имя, телефон, почта",
  text: "Все обращения с форм сайта. Копия хранится здесь, даже если CRM, почта или Telegram недоступны.",
  empty: ["Заявок пока нет", "Как только посетитель отправит форму на сайте, заявка появится здесь."],
  remove: ["Удалить заявку?", "Заявка и вся ее история будут удалены без возможности восстановления. Для ненужных обращений лучше поставить статус «Спам»."],
  columns: ["Дата", "Клиент", "Что интересует", "Откуда"],
  stats: (s, counts) => [
    [s.today ?? 0, "заявок сегодня"], [s.week ?? 0, "за 7 дней"], [counts.new || 0, "ждут ответа", counts.new ? " stat--main" : ""],
    [s.failed ?? 0, s.failed ? "не дошли в сервисы" : "ошибок доставки нет", s.failed ? " stat--alert" : ""]
  ],
  cells: lead => [
    `<span class="nowrap">${esc(ago(lead.created_at))}</span><span class="sub">№${esc(lead.id)}</span>`,
    `<b>${esc(lead.name || "Без имени")}</b><span class="sub">${esc(lead.phone || lead.email)}${lead.repeat ? ` · повторная (${lead.repeat + 1}-я)` : ""}</span>`,
    `${esc(lead.kind_name || "Вопрос")}<span class="sub">${esc(what(lead).slice(0, 90))}</span>`,
    `${esc(lead.form || "Форма")}<span class="sub">${esc(lead.page || "")}${lead.utm?.utm_source ? ` · ${esc(lead.utm.utm_source)}` : ""}</span>`
  ],
  card: lead => `<b>${esc(lead.name || "Без имени")}</b><span>${esc(lead.phone || lead.email)}</span><span>${esc((what(lead) || lead.kind_name || "").slice(0, 80))}</span>`,
  drawer: (lead, { statuses, statusName, isAdmin }) => `
    <div class="drawer__head"><div><h2>${esc(lead.name || "Без имени")}</h2><p>Заявка №${esc(lead.id)} · ${esc(when(lead.created_at))}${lead.repeat ? ` · повторная, ${lead.repeat + 1}-я от этого клиента` : ""}</p></div>
      <button class="btn btn--icon btn--light" type="button" data-close aria-label="Закрыть">${icon("x")}</button></div>
    <div class="drawer__body">
      ${contactCard(lead)}
      ${statusCard(lead, statuses)}
      <section class="card"><h2>Заявка</h2><dl class="dl">
        ${row("Вид", esc(lead.kind_name))}${row("Товар", esc(lead.product_name))}
        ${(lead.fields || []).map(f => row(f.label, esc(f.value))).join("")}
        ${row("Сообщение", esc(lead.message))}${row("Форма", esc(lead.form))}
        ${row("Страница", lead.page ? `<a href="${esc(lead.page)}" target="_blank" rel="noopener">${esc(lead.page_title || lead.page)}</a>` : "")}
        ${row("Заказ", lead.order_id ? `<a href="orders?open=${encodeURIComponent(lead.order_id)}" data-nav data-close>Открыть заказ</a>` : "")}
      </dl></section>
      ${deliveriesCard(lead)}
      ${historyCard(lead)}
      ${lead.others?.length ? `<section class="card"><h2>Другие заявки этого клиента</h2><ul class="timeline">${lead.others.map(o => `<li><a href="#" data-open="${esc(o.id)}">№${esc(o.id)} · ${esc(when(o.created_at))}</a><small>${esc(o.form)} · ${esc(statusName(o.status))}</small></li>`).join("")}</ul></section>` : ""}
      ${sourceCard(lead)}
    </div>
    ${isAdmin ? `<div class="drawer__foot"><button class="btn btn--sm btn--danger" type="button" data-delete>${icon("trash")} Удалить заявку</button></div>` : ""}`
};

export const render = context => renderCrm(kind, context);
