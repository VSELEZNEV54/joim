// Блог: все статьи сайта, новые статьи и черновики.
import { $, api, day, esc, fromSite, icon } from "../lib.js";

export async function render({ view, query }) {
  let items = [];
  try { ({ items } = await api("articles")); } catch (error) {
    view.innerHTML = `<div class="page"><div class="empty"><b>Не удалось загрузить статьи</b>${esc(error.message)}</div></div>`;
    return;
  }
  let tab = query.tab || "all";
  view.innerHTML = `<div class="page">
    <div class="head"><div><h1>Блог</h1><p>Статей: ${items.length}. Новая статья появится на сайте после публикации.</p></div>
      <div class="head__actions"><a class="btn" href="blog/edit" data-nav>${icon("plus")} Новая статья</a></div></div>
    <div class="toolbar"><div class="toolbar__chips" data-tabs></div>
      <div class="toolbar__end"><label class="search"><span class="sr-only">Поиск статьи</span>${icon("search")}<input class="input" type="search" placeholder="Поиск по заголовку" data-q></label></div></div>
    <div class="posts" data-posts></div></div>`;

  const TOPICS = { zapusk: "Запуск и аккумулятор", uborka: "Уборка салона", doroga: "Советы автомобилистам" };
  const tabs = [["all", "Все"], ["pending", "С правками"], ["hidden", "Сняты с сайта"]];
  const match = (a, t) => t === "all" || (t === "hidden" && a.status === "hidden") || (t === "pending" && a.pending);
  // Статьи, сверстанные вручную, открываются визуальным редактором, статьи из блоков своим редактором.
  const href = a => a.kind === "page" ? `site/edit?route=${encodeURIComponent(a.route)}` : `blog/edit?id=${encodeURIComponent(a.id)}`;
  function draw() {
    const q = $("[data-q]", view).value.trim().toLowerCase();
    $("[data-tabs]", view).innerHTML = tabs.map(([id, name]) => `<button class="chip" type="button" data-tab="${id}" aria-pressed="${tab === id}">${name} <small>${items.filter(a => match(a, id)).length}</small></button>`).join("");
    const list = items.filter(a => match(a, tab) && (!q || a.title.toLowerCase().includes(q) || a.id.includes(q)));
    $("[data-posts]", view).innerHTML = (tab === "all" && !q ? `<a class="post post--new" href="blog/edit" data-nav><span>${icon("plus")}Написать статью</span></a>` : "") + list.map(a => `
      <a class="post" href="${href(a)}" data-nav>
        <img src="${esc(fromSite(a.cover))}" alt="" loading="lazy">
        <div class="post__body"><span class="post__cat">${esc(TOPICS[a.topic] || "Сверстана вручную")}</span><span class="post__title">${esc(a.card_title || a.title)}</span>
          <span class="post__meta">${a.published ? esc(day(a.published)) : ""}
            ${a.isNew ? `<span class="pill pill--draft">Новая, не опубликована</span>` : a.pending ? `<span class="pill pill--draft">Есть правки</span>` : ""}
            ${a.status === "hidden" ? `<span class="pill pill--spam">Снята с сайта</span>` : ""}</span></div>
      </a>`).join("");
  }
  view.addEventListener("click", event => {
    const t = event.target.closest("[data-tab]");
    if (t) { tab = t.dataset.tab; draw(); }
  });
  $("[data-q]", view).addEventListener("input", draw);
  draw();
}
