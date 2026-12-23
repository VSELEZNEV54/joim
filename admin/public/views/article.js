// Редактор статьи: заголовок, вступление, блоки (описание форматов в src/articles.mjs), вопросы и настройки публикации.
import { $, $$, api, BASE, busy, confirmDialog, esc, fail, icon, pickFile, toast, uploadImage, uploadUrl } from "../lib.js";

const today = () => new Date().toISOString().slice(0, 10);
const TOPICS = { zapusk: "Запуск и аккумулятор", uborka: "Уборка салона", doroga: "Советы автомобилистам" };
const blank = () => ({
  id: "", title: "", seo_title: "", card_title: "", card_text: "", kicker: "Статья", topic: "zapusk", intro: "", lead: "", status: "published",
  blocks: [{ type: "h2", text: "" }, { type: "p", html: "" }], faq: [], aside: "", related: [], cover: null, cover_alt: "",
  published: today(), updated: today(), keywords: []
});
const NEW_BLOCK = {
  h2: () => ({ type: "h2", text: "" }), h3: () => ({ type: "h3", text: "" }), p: () => ({ type: "p", html: "" }),
  list: () => ({ type: "list", style: "ul", items: [] }), steps: () => ({ type: "steps", items: [{ title: "", html: "" }] }),
  note: () => ({ type: "note", tone: "tip", title: "", html: "" }), figure: () => ({ type: "figure", src: "", alt: "", caption: "" }),
  product: () => ({ type: "product", id: "", label: "" }), quote: () => ({ type: "quote", html: "" }), table: () => ({ type: "table", rows: [["", ""], ["", ""]] })
};
const options = (list, value) => list.map(([id, name]) => `<option value="${esc(id)}" ${id === value ? "selected" : ""}>${esc(name)}</option>`).join("");

export async function render({ view, query, navigate, setPending }) {
  const isNew = !query.id;
  let article;
  try { article = isNew ? blank() : await api(`articles/${encodeURIComponent(query.id)}`); } catch (error) {
    view.innerHTML = `<div class="page"><div class="empty"><b>Статья не найдена</b>${esc(error.message)}</div></div>`;
    return;
  }
  article = { ...blank(), ...article, keywords: article.keywords || [] };
  const [{ items: products }, { items: others }] = await Promise.all([api("products/options"), api("articles")]);
  const productList = [["", "Не выбран"], ...products.map(p => [p.id, p.name])];
  const readMore = others.filter(a => a.id !== article.id && a.status !== "hidden").map(a => [a.route, a.card_title || a.title]);
  let dirty = false, idTouched = !isNew;

  view.innerHTML = `<div class="page">
    <div class="crumbs"><a href="blog" data-nav>Блог</a> / <span>${isNew ? "Новая статья" : esc(article.card_title || article.title)}</span></div>
    <div class="head"><div><h1>${isNew ? "Новая статья" : "Редактирование статьи"}</h1><p data-state>${isNew ? "Заполните текст и настройки справа, затем сохраните и опубликуйте." : `Адрес на сайте: /blog/${esc(article.id)}/`}</p></div>
      <div class="head__actions">
        ${isNew ? "" : `<button class="btn btn--light" type="button" data-preview>${icon("eye")} Предпросмотр</button>`}
        <button class="btn btn--dark" type="button" data-save>${icon("check")} Сохранить черновик</button>
      </div></div>
    <div class="aed">
      <div class="aed__main">
        <textarea class="aed-title" rows="1" placeholder="Заголовок статьи" data-f="title" maxlength="160">${esc(article.title)}</textarea>
        <div class="aed-lead rich" contenteditable="true" data-placeholder="Вступление: о чем статья и кому она поможет" data-rich="lead">${article.lead}</div>
        <div data-blocks></div>
        <div class="adds">${[["h2", "heading", "Подзаголовок"], ["p", "para", "Абзац"], ["list", "list", "Список"], ["steps", "steps", "Шаги"], ["note", "box", "Заметка"], ["figure", "image", "Фото"], ["product", "tag", "Товар"], ["table", "table", "Таблица"], ["quote", "message", "Цитата"], ["h3", "heading", "Подраздел"]]
          .map(([type, ico, name]) => `<button class="btn btn--sm btn--light" type="button" data-add="${type}">${icon(ico)} ${name}</button>`).join("")}</div>
        <p class="muted" style="margin:14px 0 0;font-size:13.5px">Чтобы цена в тексте обновлялась сама, напишите вместо нее {{price es19}}: на сайте появится текущая цена товара.</p>
        <h2 class="section-title" style="margin-top:40px">Вопросы и ответы</h2>
        <p class="muted" style="margin:-8px 0 16px;font-size:14px">Блок в конце статьи. Попадет и в разметку для поиска.</p>
        <div class="grid" data-faq></div>
        <button class="btn btn--sm btn--light" type="button" data-add-faq style="margin-top:12px">${icon("plus")} Добавить вопрос</button>
      </div>
      <aside class="aed__side">
        <section class="card grid">
          <h2 style="margin:0">Обложка</h2>
          <div class="cover-up" data-cover tabindex="0" role="button" aria-label="Загрузить обложку"></div>
          <label class="field"><span class="field__label">Что на фото (alt для поиска)</span><input class="input" data-f="cover_alt" value="${esc(article.cover_alt)}" placeholder="Пусковое устройство JOIM ES19 подключено к аккумулятору"></label>
        </section>
        <section class="card grid">
          <h2 style="margin:0">Публикация</h2>
          <label class="check"><input class="switch" type="checkbox" data-f="visible" ${article.status !== "hidden" ? "checked" : ""}><span>Показывать на сайте</span></label>
          <label class="field"><span class="field__label">Адрес страницы</span><input class="input" data-f="id" value="${esc(article.id)}" placeholder="kak-vybrat-puskovoe" pattern="[a-z0-9-]+"><span class="field__hint">/blog/<b data-slug>${esc(article.id || "…")}</b>/</span></label>
          <div class="aed__dates">
            <label class="field"><span class="field__label">Опубликована</span><input class="input" type="date" data-f="published" value="${esc(article.published)}"></label>
            <label class="field"><span class="field__label">Обновлена</span><input class="input" type="date" data-f="updated" value="${esc(article.updated)}"></label>
          </div>
        </section>
        <section class="card grid">
          <h2 style="margin:0">Карточка и поиск</h2>
          <label class="field"><span class="field__label">Раздел блога</span><select class="select" data-f="topic">${options(Object.entries(TOPICS), article.topic)}</select></label>
          <label class="field"><span class="field__label">Вид материала</span><input class="input" data-f="kicker" value="${esc(article.kicker)}" maxlength="30" list="art-kinds" placeholder="Статья"></label>
          <datalist id="art-kinds"><option>Статья</option><option>Инструкция</option><option>Подборка</option><option>Чек-лист</option></datalist>
          <label class="field"><span class="field__label">Заголовок для поиска</span><input class="input" data-f="seo_title" value="${esc(article.seo_title)}" maxlength="160" placeholder="Как в статье"></label>
          <label class="field"><span class="field__label">Заголовок на карточке</span><input class="input" data-f="card_title" value="${esc(article.card_title)}" maxlength="120" placeholder="Как в статье"></label>
          <label class="field"><span class="field__label">Текст на карточке</span><input class="input" data-f="card_text" value="${esc(article.card_text)}" maxlength="160" placeholder="Одно короткое предложение"></label>
          <label class="field"><span class="field__label">Описание для поиска <span data-intro-count></span></span><textarea class="textarea" data-f="intro" rows="3" maxlength="300">${esc(article.intro)}</textarea></label>
          <label class="field"><span class="field__label">Ключевые слова через запятую</span><input class="input" data-f="keywords" value="${esc(article.keywords.join(", "))}"></label>
        </section>
        <section class="card grid">
          <h2 style="margin:0">Рядом с текстом</h2>
          <label class="field"><span class="field__label">Товар сбоку</span><select class="select" data-f="aside">${options(productList, article.aside)}</select></label>
          <fieldset class="field" style="border:0;margin:0;padding:0;min-width:0"><legend class="field__label" style="margin-bottom:6px">Читать дальше</legend>
            ${[0, 1, 2].map(i => `<select class="select" data-related aria-label="Статья ${i + 1}" style="margin-bottom:6px">${options([["", "Подобрать автоматически"], ...readMore], article.related[i] || "")}</select>`).join("")}</fieldset>
        </section>
        ${isNew ? "" : `<button class="btn btn--danger" type="button" data-delete>${icon("trash")} Удалить статью</button>`}
      </aside>
    </div></div>`;

  const field = name => $(`[data-f="${name}"]`, view);
  const title = field("title");
  const autosize = el => { el.style.height = "auto"; el.style.height = `${el.scrollHeight}px`; };
  autosize(title);

  /* ---------- Блоки ---------- */
  const kinds = { h2: "Подзаголовок", h3: "Подраздел", p: "Абзац", list: "Список", steps: "Шаги", note: "Заметка", figure: "Фото", product: "Товар", quote: "Цитата", table: "Таблица" };
  const item = (html = "") => `<li class="rich" contenteditable="true" data-item data-placeholder="Пункт списка, Enter добавит новый">${html}</li>`;
  function blockHtml(block, i) {
    let body = "";
    if (block.type === "h2" || block.type === "h3") body = `<input class="ah2" data-k="text" value="${esc(block.text)}" placeholder="Подзаголовок раздела">`;
    if (block.type === "p" || block.type === "quote") body = `<div class="rich" contenteditable="true" data-k="html" data-placeholder="Текст абзаца. Выделите слово, чтобы сделать его жирным или ссылкой.">${block.html || ""}</div>`;
    if (block.type === "list") {
      const tag = block.style === "ol" ? "ol" : "ul";
      body = `<div class="ablock__row"><select class="select" data-k="style" data-redraw aria-label="Вид списка">${options([["ul", "Точки"], ["ol", "Номера"], ["check", "Галочки"]], block.style)}</select></div>
        <${tag}${block.style === "check" ? ' class="acheck"' : ""} style="margin:0;padding-left:22px">${(block.items.length ? block.items : [""]).map(item).join("")}</${tag}>`;
    }
    if (block.type === "steps") body = `${block.items.map((step, n) => `<div class="astep" data-step><b>${n + 1}</b><div><input data-step-title value="${esc(step.title)}" placeholder="Что сделать" maxlength="160"><div class="rich" contenteditable="true" data-step-html data-placeholder="Пояснение, можно оставить пустым" style="font-size:15.5px">${step.html || ""}</div></div>
        <button type="button" data-rm-step aria-label="Удалить шаг">${icon("x")}</button></div>`).join("")}<button class="btn btn--sm btn--ghost" type="button" data-add-step style="margin-top:8px">${icon("plus")} Добавить шаг</button>`;
    if (block.type === "note") body = `<div class="abox"><div class="ablock__row"><select class="select" data-k="tone" aria-label="Вид заметки">${options([["tip", "Совет"], ["warn", "Внимание"], ["plain", "Обычная"]], block.tone)}</select></div>
        <input data-k="title" value="${esc(block.title || "")}" placeholder="Заголовок заметки" maxlength="100"><div class="rich" contenteditable="true" data-k="html" data-placeholder="Текст заметки">${block.html || ""}</div></div>`;
    if (block.type === "product") body = `<div class="abox"><div class="ablock__row" style="margin:0"><select class="select" data-k="id" aria-label="Товар">${options(productList, block.id)}</select>
        <input class="input" data-k="label" value="${esc(block.label || "")}" placeholder="Подпись над карточкой: Подойдет для этой задачи" maxlength="100" style="flex:1;min-width:200px;margin:0;font-weight:400;font-size:14px;background:var(--bg-3)"></div></div>`;
    if (block.type === "table") body = `<div class="atable"><table>${block.rows.map((row, r) =>
        `<tr data-row>${row.map((cell, c) => `<td><textarea class="textarea" rows="${r ? 2 : 1}" aria-label="Строка ${r + 1}, столбец ${c + 1}" placeholder="${r ? "" : "Шапка"}" maxlength="600">${esc(cell)}</textarea></td>`).join("")}</tr>`).join("")}</table></div>
        <div class="ablock__row" style="margin:6px 0 0">${[["row+", "Строка", "plus"], ["row-", "Строка", "x"], ["col+", "Столбец", "plus"], ["col-", "Столбец", "x"]].map(([op, name, ico]) => `<button class="btn btn--sm btn--ghost" type="button" data-table="${op}" aria-label="${op.endsWith("+") ? "Добавить" : "Убрать"}: ${name.toLowerCase()}">${icon(ico)} ${name}</button>`).join("")}</div>`;
    if (block.type === "figure") body = `<figure class="afig" style="margin:0">${block.src ? `<img src="${esc(uploadUrl(block.src))}" alt="">` : `<div class="cover-up" data-fig-upload>${icon("upload")} Загрузить фото</div>`}
      <input class="input" data-k="caption" value="${esc(block.caption || "")}" placeholder="Подпись под фото, если нужна">
      <input class="input" data-k="alt" value="${esc(block.alt || "")}" placeholder="Что на фото (alt для поиска)" style="margin-top:6px"></figure>`;
    return `<div class="ablock" data-i="${i}"><div class="ablock__kind">${kinds[block.type]}</div>
      <div class="ablock__tools"><button type="button" data-move="-1" aria-label="Выше">${icon("up")}</button><button type="button" data-move="1" aria-label="Ниже">${icon("down")}</button>${block.type === "figure" && block.src ? `<button type="button" data-fig-upload aria-label="Заменить фото">${icon("image")}</button>` : ""}<button type="button" data-remove aria-label="Удалить блок">${icon("trash")}</button></div>
      ${body}</div>`;
  }
  const blocksEl = $("[data-blocks]", view);
  const drawBlocks = () => { blocksEl.innerHTML = article.blocks.map(blockHtml).join(""); };

  // Перед любым изменением набора блоков забираем текущий текст из полей.
  function collect() {
    $$(".ablock", blocksEl).forEach(el => {
      const block = article.blocks[Number(el.dataset.i)];
      if (!block) return;
      $$("[data-k]", el).forEach(input => { block[input.dataset.k] = input.isContentEditable ? input.innerHTML : input.value; });
      if (block.type === "steps") block.items = $$("[data-step]", el).map(step => ({ title: $("[data-step-title]", step).value.trim(), html: $("[data-step-html]", step).innerHTML.trim() }));
      if (block.type === "list") block.items = $$("[data-item]", el).map(li => li.innerHTML.trim()).filter(Boolean);
      if (block.type === "table") block.rows = $$("[data-row]", el).map(row => $$("textarea", row).map(cell => cell.value));
    });
    article.lead = $("[data-rich=lead]", view).innerHTML;
    article.faq = $$("[data-faq] .faq-item", view).map(item => ({ q: $("[data-q]", item).value.trim(), a: $("[data-a]", item).innerHTML.trim() }));
    for (const name of ["title", "id", "topic", "kicker", "seo_title", "card_title", "card_text", "intro", "cover_alt", "published", "updated", "aside"]) article[name] = field(name).value.trim();
    article.related = $$("[data-related]", view).map(select => select.value).filter(Boolean);
    article.status = field("visible").checked ? "published" : "hidden";
    article.keywords = field("keywords").value.split(",").map(k => k.trim()).filter(Boolean);
  }

  function drawFaq() {
    $("[data-faq]", view).innerHTML = article.faq.map((item, i) => `<div class="faq-item" data-fi="${i}">
      <div style="display:flex;gap:8px"><input class="input" data-q value="${esc(item.q)}" placeholder="Вопрос"><button class="btn btn--icon btn--ghost" type="button" data-rm-faq aria-label="Удалить вопрос">${icon("trash")}</button></div>
      <div class="rich input" contenteditable="true" data-a data-placeholder="Ответ" style="min-height:70px">${item.a}</div></div>`).join("") || `<p class="muted" style="margin:0;font-size:14px">Без вопросов этого блока в статье не будет.</p>`;
  }

  function drawCover() {
    const box = $("[data-cover]", view);
    box.innerHTML = article.cover?.src ? `<img src="${esc(uploadUrl(article.cover.src))}" alt="">` : `<span>${icon("upload")} Загрузить обложку 16:9</span>`;
  }
  drawBlocks(); drawFaq(); drawCover();

  const introCount = () => { $("[data-intro-count]", view).textContent = `${field("intro").value.length} / 160`; };
  introCount();

  view.addEventListener("input", event => {
    dirty = true;
    if (event.target === title) {
      autosize(title);
      if (!idTouched) {
        clearTimeout(view._slug);
        view._slug = setTimeout(async () => {
          const { slug } = await api(`articles/slug?title=${encodeURIComponent(title.value)}`).catch(() => ({ slug: "" }));
          if (!idTouched) { field("id").value = slug; $("[data-slug]", view).textContent = slug || "…"; }
        }, 300);
      }
    }
    if (event.target === field("id")) { idTouched = true; field("id").value = field("id").value.toLowerCase().replace(/[^a-z0-9-]/g, ""); $("[data-slug]", view).textContent = field("id").value || "…"; }
    if (event.target === field("intro")) introCount();
  });

  // Enter в пункте списка - новый пункт; в абзаце - перенос строки.
  view.addEventListener("keydown", event => {
    const li = event.target.closest?.("[data-item]");
    if (li && event.key === "Enter") {
      event.preventDefault();
      const next = document.createElement("li");
      next.className = "rich"; next.contentEditable = "true"; next.dataset.item = ""; next.dataset.placeholder = "Пункт списка";
      li.after(next);
      next.focus();
    } else if (li && event.key === "Backspace" && !li.textContent && li.parentElement.children.length > 1) {
      event.preventDefault();
      const prev = li.previousElementSibling || li.nextElementSibling;
      li.remove();
      prev?.focus();
    } else if (event.target.isContentEditable && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "b") {
      event.preventDefault();
      document.execCommand("bold");
    } else if (event.target.isContentEditable && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      addLink();
    }
  });
  view.addEventListener("paste", event => {
    if (!event.target.closest?.("[contenteditable]")) return;
    event.preventDefault();
    document.execCommand("insertText", false, event.clipboardData.getData("text/plain"));
  });

  // Панель форматирования над выделенным текстом: жирный и ссылка.
  const toolbar = document.createElement("div");
  toolbar.className = "rich-toolbar";
  toolbar.hidden = true;
  toolbar.innerHTML = `<button type="button" data-fmt="bold" title="Жирный (Ctrl+B)">Ж</button><button type="button" data-fmt="link" title="Ссылка (Ctrl+K)">${icon("link")}</button><button type="button" data-fmt="clear" title="Убрать оформление">×</button>`;
  document.body.append(toolbar);
  function addLink() {
    const url = prompt("Адрес ссылки: страница сайта (/catalog/) или полный адрес");
    if (!url) return;
    if (!/^(https?:\/\/|\/|tel:|mailto:)/.test(url.trim())) return toast("Ссылка должна начинаться с /, https://, tel: или mailto:", true);
    document.execCommand("createLink", false, url.trim());
  }
  const onSelection = () => {
    const selection = document.getSelection();
    const node = selection.anchorNode?.parentElement;
    if (!selection.isCollapsed && node?.closest(".aed .rich")) {
      const r = selection.getRangeAt(0).getBoundingClientRect();
      toolbar.hidden = false;
      Object.assign(toolbar.style, { top: `${r.top - 42}px`, left: `${r.left + r.width / 2 - 50}px` });
    } else toolbar.hidden = true;
  };
  document.addEventListener("selectionchange", onSelection);
  toolbar.addEventListener("mousedown", event => event.preventDefault());
  toolbar.addEventListener("click", event => {
    const fmt = event.target.closest("[data-fmt]")?.dataset.fmt;
    if (fmt === "bold") document.execCommand("bold");
    if (fmt === "link") addLink();
    if (fmt === "clear") document.execCommand("removeFormat"), document.execCommand("unlink");
    dirty = true;
  });

  async function uploadInto(apply, maxWidth) {
    const file = await pickFile();
    if (!file) return;
    toast("Загружаю фото…");
    try {
      const up = await uploadImage(file, maxWidth);
      apply({ src: up.src, width: up.width, height: up.height });
      dirty = true;
    } catch (error) { fail(error); }
  }

  view.addEventListener("click", async event => {
    const add = event.target.closest("[data-add]");
    const ab = event.target.closest(".ablock");
    if (add) {
      collect();
      const type = add.dataset.add;
      article.blocks.push(NEW_BLOCK[type]());
      drawBlocks();
      dirty = true;
      const last = blocksEl.lastElementChild;
      if (type === "figure") uploadInto(img => { collect(); Object.assign(article.blocks.at(-1), img); drawBlocks(); }, 1600);
      else last.querySelector(type === "product" ? "select" : "input, [contenteditable], textarea")?.focus();
      return;
    }
    if (ab && event.target.closest("[data-move]")) {
      collect();
      const i = Number(ab.dataset.i), to = i + Number(event.target.closest("[data-move]").dataset.move);
      if (to < 0 || to >= article.blocks.length) return;
      [article.blocks[i], article.blocks[to]] = [article.blocks[to], article.blocks[i]];
      drawBlocks(); dirty = true;
      return;
    }
    if (ab && event.target.closest("[data-remove]")) {
      collect();
      article.blocks.splice(Number(ab.dataset.i), 1);
      drawBlocks(); dirty = true;
      return;
    }
    const tableOp = event.target.closest("[data-table]")?.dataset.table;
    if (ab && (tableOp || event.target.closest("[data-add-step], [data-rm-step]"))) {
      collect();
      const block = article.blocks[Number(ab.dataset.i)];
      const stepAt = $$("[data-step]", ab).indexOf(event.target.closest("[data-step]"));
      if (event.target.closest("[data-add-step]")) block.items.push({ title: "", html: "" });
      if (event.target.closest("[data-rm-step]")) block.items.length > 1 ? block.items.splice(stepAt, 1) : block.items = [{ title: "", html: "" }];
      if (tableOp === "row+") block.rows.push(block.rows[0].map(() => ""));
      if (tableOp === "row-" && block.rows.length > 2) block.rows.pop();
      if (tableOp === "col+" && block.rows[0].length < 8) block.rows.forEach(row => row.push(""));
      if (tableOp === "col-" && block.rows[0].length > 2) block.rows.forEach(row => row.pop());
      drawBlocks(); dirty = true;
      if (event.target.closest("[data-add-step]")) $$(`[data-i="${ab.dataset.i}"] [data-step-title]`, blocksEl).at(-1)?.focus();
      return;
    }
    if (ab && event.target.closest("[data-fig-upload]")) {
      const i = Number(ab.dataset.i);
      uploadInto(img => { collect(); Object.assign(article.blocks[i], img); drawBlocks(); }, 1600);
      return;
    }
    if (event.target.closest("[data-cover]")) {
      uploadInto(img => { article.cover = img; drawCover(); }, 1280);
      return;
    }
    if (event.target.closest("[data-add-faq]")) { collect(); article.faq.push({ q: "", a: "" }); drawFaq(); $$("[data-faq] [data-q]", view).at(-1)?.focus(); return; }
    const rmFaq = event.target.closest("[data-rm-faq]");
    if (rmFaq) { collect(); article.faq.splice(Number(rmFaq.closest("[data-fi]").dataset.fi), 1); drawFaq(); dirty = true; return; }
    if (event.target.closest("[data-save]")) return save(event.target.closest("[data-save]"));
    if (event.target.closest("[data-preview]")) return preview(event.target.closest("[data-preview]"));
    if (event.target.closest("[data-delete]")) {
      if (!await confirmDialog("Удалить статью?", "Статья пропадет с сайта после публикации. Если она уже в поиске, лучше снять ее с сайта переключателем и настроить переадресацию.")) return;
      try {
        await api(`articles/${encodeURIComponent(article.id)}`, { method: "DELETE" });
        dirty = false;
        toast("Статья удалена из черновика сайта");
        navigate("blog");
      } catch (error) { fail(error); }
    }
  });
  view.addEventListener("change", event => {
    dirty = true;
    if (event.target.matches("[data-redraw]")) { collect(); drawBlocks(); }
  });
  $("[data-cover]", view).addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.target.click(); } });

  async function save(button) {
    collect();
    busy(button, true);
    try {
      const saved = await api(isNew ? "articles" : `articles/${encodeURIComponent(query.id)}`, { method: isNew ? "POST" : "PUT", body: article });
      dirty = false;
      const { pending } = await api("publish");
      setPending(pending.length);
      toast("Сохранено. Нажмите «Опубликовать», чтобы статья появилась на сайте.");
      if (isNew || saved.id !== query.id) navigate(`blog/edit?id=${encodeURIComponent(saved.id)}`, { replace: true });
      else busy(button, false);
    } catch (error) {
      busy(button, false);
      fail(error);
      // Показываем поле, из-за которого не сохранилось: на узком экране панель настроек ниже текста.
      const input = error.data?.field === "cover" ? $("[data-cover]", view) : error.data?.field && field(error.data.field);
      if (input) { input.scrollIntoView({ block: "center", behavior: "smooth" }); input.focus({ preventScroll: true }); }
    }
  }

  async function preview(button) {
    if (dirty) return toast("Сначала сохраните черновик", true);
    const tab = window.open("about:blank", "_blank");
    busy(button, true);
    try {
      await api("preview-build", { method: "POST" });
      if (tab) tab.location.href = `${BASE}site-preview/blog/${encodeURIComponent(article.id)}/`;
    } catch (error) { tab?.close(); fail(error); }
    busy(button, false);
  }

  const beforeUnload = event => { if (dirty) { event.preventDefault(); event.returnValue = ""; } };
  window.addEventListener("beforeunload", beforeUnload);
  document.title = `${isNew ? "Новая статья" : article.card_title || article.title} · Блог`;
  return () => {
    window.removeEventListener("beforeunload", beforeUnload);
    document.removeEventListener("selectionchange", onSelection);
    toolbar.remove();
  };
}
