// Товары: цена, наличие и метка на карточке. Меняются сразу везде: каталог, карточка, корзина, разметка для поиска, описания.
import { $, api, busy, esc, fail, icon, siteHref, toast } from "../lib.js";

const spaced = n => n == null ? "" : String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");

export async function render({ view, setPending }) {
  let data;
  try { data = await api("products"); } catch (error) {
    view.innerHTML = `<div class="page"><div class="empty"><b>Не удалось загрузить товары</b>${esc(error.message)}</div></div>`;
    return;
  }
  const changed = p => p.price !== p.published.price || p.status !== p.published.status || p.badge !== p.published.badge;
  const good = p => `<form class="good${p.status === "soon" ? " is-soon" : ""}" data-id="${esc(p.id)}" novalidate>
    <img class="good__img" src="${esc(p.img)}" alt="" loading="lazy">
    <div class="good__info"><a class="good__name" href="${esc(siteHref(p.url))}" target="_blank" rel="noopener">${esc(p.name)}</a>
      <div class="good__meta">${changed(p) ? `<span class="pill pill--draft">Не опубликовано</span><span>на сайте: ${p.published.price ? `${spaced(p.published.price)} ₽` : esc(data.statuses[p.published.status])}</span>` : `<span>${esc(data.statuses[p.status])}</span>`}</div></div>
    <label class="field"><span class="field__label">Цена</span><span class="price-in"><input class="input" name="price" inputmode="numeric" autocomplete="off" value="${spaced(p.price)}" placeholder="нет" ${p.status === "soon" ? "disabled" : ""}></span></label>
    <label class="field"><span class="field__label">Наличие</span><select class="select" name="status">${Object.entries(data.statuses).map(([id, name]) => `<option value="${id}" ${p.status === id ? "selected" : ""}>${esc(name)}</option>`).join("")}</select></label>
    <label class="field"><span class="field__label">Метка на карточке</span><input class="input" name="badge" value="${esc(p.badge)}" maxlength="24" placeholder="нет" autocomplete="off"></label>
    <div class="good__save field"><span class="field__label hide-sm">&nbsp;</span><button class="btn btn--sm btn--light" type="submit" disabled style="min-height:42px">Сохранить</button></div>
  </form>`;

  view.innerHTML = `<div class="page">
    <div class="head"><div><h1>Товары</h1><p>Цена, наличие и метка. После публикации меняются во всех местах сразу: каталог, карточки, корзина, описания для поиска.</p></div></div>
    <div class="goods" data-goods>${data.items.map(good).join("")}</div>
    <p class="muted" style="margin:20px 0 0;font-size:14px;max-width:70ch">Названия, фото и характеристики лежат в файле src/data/products.json, их меняет разработчик. Если товар поступил в продажу, проверьте тексты на его странице: фразы вроде «скоро в продаже», написанные вручную, правятся в разделе «Сайт».</p>
  </div>`;

  const goods = $("[data-goods]", view);
  goods.addEventListener("input", event => {
    const form = event.target.closest("form");
    const soon = form.status.value === "soon";
    form.classList.toggle("is-soon", soon);
    form.price.disabled = soon;
    if (event.target === form.price) {
      const digits = form.price.value.replace(/\D/g, "").slice(0, 7);
      form.price.value = spaced(digits);
    }
    form.querySelector("[type=submit]").disabled = false;
  });
  goods.addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.target, button = form.querySelector("[type=submit]");
    busy(button, true);
    try {
      const { product, pending } = await api(`products/${form.dataset.id}`, { method: "PUT", body: { price: form.price.value, status: form.status.value, badge: form.badge.value } });
      data.items = data.items.map(item => item.id === product.id ? product : item);
      form.outerHTML = good(product);
      setPending(pending);
      toast(changed(product) ? "Сохранено. На сайте появится после публикации." : "Сохранено, как на сайте");
    } catch (error) {
      busy(button, false);
      fail(error);
      if (error.data?.field) form[error.data.field]?.focus();
    }
  });
  const onPublished = () => render({ view, setPending });
  window.addEventListener("joim:published", onPublished, { once: true });
  return () => window.removeEventListener("joim:published", onPublished);
}
