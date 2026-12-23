// Заказы из корзины: состав, доставка, оплата, счет и возврат.
import { ago, api, confirmDialog, esc, icon, overlay, toast, when } from "../lib.js";
import { contactCard, deliveriesCard, historyCard, money, renderCrm, row, sourceCard, statusCard } from "./crm.js";

const goods = order => (order.items || []).map(i => `${i.name}${i.qty > 1 ? ` × ${i.qty}` : ""}`).join(", ");
// Сколько еще можно вернуть: оплаченное минус уже возвращенное.
const left = order => Number(order.payment?.paid ?? order.total) - Number(order.payment?.refunded || 0);
// Отметку, поставленную вручную, можно снять. Оплату картой меняет только ответ банка.
const canUnpay = order => order.payment?.status === "paid" && order.payment.method !== "card" && !order.payment.refunded;
const WHY = { invoice: "Счет", refund: "Возврат", shipment: "Отправление" };
const safeUrl = url => /^https?:\/\//.test(url || "") || String(url || "").startsWith("/") ? url : "";

// Сумма возврата вводится руками: деньги уходят покупателю, поэтому никаких значений по умолчанию «за весь заказ» без показа.
function askRefund(order) {
  return new Promise(resolve => {
    let amount = null;
    const { box, close } = overlay(`<h2>Вернуть деньги?</h2>
      <p class="muted">Заказ ${esc(order.number || order.id)}, ${esc(order.name || "покупатель")}. Можно вернуть до ${money(left(order))}. Деньги уйдут на тот же способ оплаты.</p>
      <form class="grid" novalidate><label class="field"><span class="field__label">Сумма возврата, ₽</span><input class="input" name="amount" inputmode="decimal" autofocus autocomplete="off" placeholder="Не больше ${esc(left(order))}"></label>
      <div class="modal__actions"><button class="btn btn--light" type="button" data-close>Отмена</button><button class="btn btn--danger" type="submit">Вернуть</button></div></form>`, { kind: "modal", onClose: () => resolve(amount) });
    box.querySelector("form").addEventListener("submit", event => {
      event.preventDefault();
      const value = Number(String(event.target.amount.value).replace(/\s/g, "").replace(",", "."));
      if (!(value > 0) || value > left(order)) return toast(`Сумма от 1 до ${money(left(order))}`, true);
      amount = value;
      close();
    });
  });
}

const kind = {
  path: "orders", title: "Заказы", search: "Номер, имя, телефон",
  text: "Заказы из корзины сайта: состав, доставка и оплата.",
  empty: ["Заказов пока нет", "Когда покупатель оформит корзину, заказ появится здесь."],
  remove: ["Удалить заказ?", "Заказ нельзя будет вернуть."],
  columns: ["Заказ", "Покупатель", "Состав", "Сумма"],
  stats: (s, counts) => [
    [s.today ?? 0, "заказов сегодня"], [s.week ?? 0, "за 7 дней"], [counts.new || 0, "ждут обработки", counts.new ? " stat--main" : ""],
    [money(s.sum_month), "сумма за 30 дней"]
  ],
  cells: order => [
    `<b class="nowrap">№${esc(order.number || order.id)}</b><span class="sub nowrap">${esc(ago(order.created_at))}</span>`,
    `<b>${esc(order.name || "Без имени")}</b><span class="sub">${esc(order.phone || order.email)}</span>`,
    `${esc(goods(order).slice(0, 110))}<span class="sub">${esc(order.delivery?.method_name || "")}</span>`,
    `<b class="nowrap">${money(order.total)}</b><span class="sub">${esc(order.payment?.status_name || "")}</span>`
  ],
  card: order => `<b>№${esc(order.number || order.id)} · ${money(order.total)}</b><span>${esc(order.name)}</span><span>${esc(goods(order).slice(0, 80))}</span>`,
  drawer: (order, { statuses, isAdmin }) => {
    const d = order.delivery || {}, p = order.payment || {}, can = order.actions || {};
    const docs = (order.documents || []).filter(doc => safeUrl(doc.url));
    return `
    <div class="drawer__head"><div><h2>Заказ №${esc(order.number || order.id)}</h2><p>${esc(order.name || "Без имени")} · ${esc(when(order.created_at))}</p></div>
      <button class="btn btn--icon btn--light" type="button" data-close aria-label="Закрыть">${icon("x")}</button></div>
    <div class="drawer__body">
      ${contactCard(order)}
      ${statusCard(order, statuses)}
      <section class="card"><h2>Состав</h2><table class="items"><thead><tr><th>Товар</th><th>Цена</th><th>Шт.</th><th>Сумма</th></tr></thead>
        <tbody>${(order.items || []).map(i => `<tr><td>${esc(i.name)}</td><td>${money(i.price)}</td><td>${esc(i.qty)}</td><td>${money(i.sum ?? i.price * i.qty)}</td></tr>`).join("")}</tbody>
        <tfoot><tr><td colspan="3">Доставка</td><td>${order.delivery_price == null ? "не рассчитана" : order.delivery_price ? money(order.delivery_price) : "бесплатно"}</td></tr><tr><td colspan="3">Итого</td><td>${money(order.total)}</td></tr></tfoot></table>
        ${order.comment ? `<p style="margin:16px 0 0"><span class="muted">Комментарий покупателя:</span> ${esc(order.comment)}</p>` : ""}</section>
      <section class="card"><h2>Оплата</h2><dl class="dl">
        ${row("Способ", esc(p.method_name))}${row("Состояние", `<span class="pill pill--${esc(p.status || "wait")}">${esc(p.status_name || "Не оплачен")}</span>`)}
        ${row("Оплачен", esc(p.paid_at ? when(p.paid_at) : ""))}${row("Возвращено", p.refunded ? money(p.refunded) : "")}
        ${row("Ссылка на оплату", safeUrl(p.url) ? `<a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">Открыть</a>` : "")}
        ${row("Документы", docs.map(doc => `<a href="${esc(doc.url)}" target="_blank" rel="noopener noreferrer">${esc(doc.title)}</a>`).join(", "))}</dl>
        ${can.invoice || can.mark_paid || canUnpay(order) || (can.refund && isAdmin) ? `<div class="contact" style="margin-top:16px">${can.mark_paid ? `<button class="btn btn--sm btn--light" type="button" data-paid>${icon("check")} Оплачен вручную</button>` : ""}${canUnpay(order) ? `<button class="btn btn--sm btn--light" type="button" data-unpaid>${icon("undo")} Снять отметку об оплате</button>` : ""}${can.invoice ? `<button class="btn btn--sm btn--light" type="button" data-invoice>${icon("file")} Выставить счет</button>` : ""}${can.refund && isAdmin ? `<button class="btn btn--sm btn--danger" type="button" data-refund>${icon("undo")} Вернуть деньги</button>` : ""}</div>` : ""}</section>
      ${order.company?.name || order.company?.inn ? `<section class="card"><h2>Компания</h2><dl class="dl">${row("Название", esc(order.company.name))}${row("ИНН", esc(order.company.inn))}${row("КПП", esc(order.company.kpp))}${row("Адрес", esc(order.company.address))}</dl></section>` : ""}
      <section class="card"><h2>Доставка</h2><dl class="dl">
        ${row("Способ", esc(d.method_name))}${row("Адрес", esc(d.address))}${row("Состояние", esc(d.status_name))}
        ${row("Отслеживание", d.track ? (safeUrl(d.track_url) ? `<a href="${esc(d.track_url)}" target="_blank" rel="noopener noreferrer">${esc(d.track)}</a>` : esc(d.track)) : "")}</dl>
        ${can.shipment ? `<div class="contact" style="margin-top:16px"><button class="btn btn--sm btn--light" type="button" data-shipment>${icon("box")} Оформить отправление</button></div>` : ""}
        ${can.edit_delivery ? `<form data-delivery-price class="ablock__row" style="margin:16px 0 0" novalidate><input class="input" name="delivery_price" inputmode="numeric" value="${esc(order.delivery_price ?? "")}" placeholder="Цена доставки, ₽" aria-label="Цена доставки, рублей" style="flex:1;min-width:160px"><button class="btn btn--sm btn--light" type="submit">Сохранить цену</button></form>` : ""}
        <form data-track class="ablock__row" style="margin:16px 0 0" novalidate><input class="input" name="track" value="${esc(d.track || "")}" placeholder="Трек-номер" aria-label="Трек-номер" style="flex:1;min-width:160px"><button class="btn btn--sm btn--light" type="submit">Сохранить трек</button></form>
        ${Object.values(order.blockers || {}).some(Boolean) ? `<ul class="why">${Object.entries(WHY).filter(([key]) => order.blockers[key]).map(([key, name]) => `<li>${name}: ${esc(order.blockers[key].replace(/^[А-Я](?=[а-я])/, c => c.toLowerCase()))}</li>`).join("")}</ul>` : ""}</section>
      ${deliveriesCard(order)}
      ${historyCard(order)}
      ${sourceCard(order)}
    </div>`;
  },
  async action(event, order, { act, url }) {
    const invoice = event.target.closest("[data-invoice]"), refund = event.target.closest("[data-refund]"), shipment = event.target.closest("[data-shipment]");
    const markPaid = event.target.closest("[data-paid]");
    if (markPaid && await confirmDialog("Отметить оплату?", `Заказ ${order.number || order.id} на ${money(order.total)} станет оплаченным. Так отмечают наличные и перевод по счету.`, { ok: "Отметить", danger: false })) act(markPaid, () => api(url, { method: "PATCH", body: { paid: true } }), "Оплата отмечена");
    const unpaid = event.target.closest("[data-unpaid]");
    if (unpaid && await confirmDialog("Снять отметку об оплате?", `Заказ ${order.number || order.id} снова станет неоплаченным.`, { ok: "Снять" })) act(unpaid, () => api(url, { method: "PATCH", body: { paid: false } }), "Отметка снята");
    if (invoice) act(invoice, () => api(`${url}/invoice`, { method: "POST" }), "Счет готов");
    if (shipment && await confirmDialog("Оформить отправление?", `Заявка на доставку заказа ${order.number || order.id} уйдет в службу доставки.`, { ok: "Оформить", danger: false })) act(shipment, () => api(`${url}/shipment`, { method: "POST", body: {} }), "Отправление создано");
    if (refund) {
      const amount = await askRefund(order);
      if (amount) act(refund, () => api(`${url}/refund`, { method: "POST", body: { amount } }), `Возврат ${money(amount)} отправлен`);
    }
  },
  submit(event, order, { act, url }) {
    if (event.target.matches("[data-delivery-price]")) act(event.target.querySelector("button"), () => api(url, { method: "PATCH", body: { delivery_price: event.target.delivery_price.value.replace(/\s/g, "") } }), "Цена доставки сохранена");
    if (event.target.matches("[data-track]")) act(event.target.querySelector("button"), () => api(url, { method: "PATCH", body: { track: event.target.track.value.trim() } }), "Трек сохранен");
  }
};

export const render = context => renderCrm(kind, context);
