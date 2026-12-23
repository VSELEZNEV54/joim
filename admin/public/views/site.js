// Управление сайтом: все страницы, их SEO и переход в визуальный редактор.
import { $, $$, api, busy, esc, fail, fromSite, icon, overlay, pickFile, siteHref, toast, uploadImage, uploadUrl } from "../lib.js";

export async function render({ view, query, navigate, setPending }) {
  let data;
  const load = async () => {
    data = await api("pages");
    draw();
  };

  function draw() {
    if (!data.built) {
      view.innerHTML = `<div class="page"><div class="head"><div><h1>Сайт</h1></div></div>
        <div class="empty"><b>Сайт еще не собран панелью</b>Нажмите «Опубликовать» вверху: панель соберет сайт, и здесь появятся все страницы.</div></div>`;
      return;
    }
    const q = ($("[data-q]", view)?.value || query.q || "").trim().toLowerCase();
    const pages = data.pages.filter(p => !q || p.title.toLowerCase().includes(q) || p.route.includes(q) || p.h1.toLowerCase().includes(q));
    const groups = [...new Set(pages.map(p => p.group))];
    const shell = !$("[data-plist]", view);
    if (shell) {
      view.innerHTML = `<div class="page">
        <div class="head"><div><h1>Сайт</h1><p>Страниц: ${data.pages.length}. У каждой можно менять тексты, фото и порядок блоков, title и описание для поиска.</p></div>
          <div class="head__actions"><a class="btn btn--light" href="${esc(siteHref("/"))}" target="_blank" rel="noopener">${icon("external")} Открыть сайт</a></div></div>
        ${data.stand ? `<div class="note" style="margin-bottom:16px">Тестовая сборка: адрес сайта не задан (SITE_URL), поэтому весь сайт закрыт от индексации. На боевом сервере это уйдет само.</div>` : ""}
        <div class="toolbar"><label class="search" style="flex:1;max-width:420px"><span class="sr-only">Поиск страницы</span>${icon("search")}<input class="input" type="search" placeholder="Название или адрес страницы" data-q value="${esc(query.q || "")}"></label></div>
        <div class="plist" data-plist></div></div>`;
      $("[data-q]", view).addEventListener("input", draw);
    }
    $("[data-plist]", view).innerHTML = groups.map(group => `<div class="plist__group">${esc(group)}</div>${pages.filter(p => p.group === group).map(row).join("")}`).join("") || `<div class="empty">Ничего не нашлось</div>`;
  }

  const row = page => `<div class="prow">
    <img class="prow__thumb" src="${esc(fromSite(page.image))}" alt="" loading="lazy">
    <div style="min-width:0">
      <a class="prow__title" href="site/edit?route=${encodeURIComponent(page.route)}" data-nav>${esc(page.h1 || page.title)}</a>
      <div class="prow__meta"><span>${esc(page.route)}</span>
        ${page.pending ? `<span class="pill pill--draft">Есть неопубликованные правки</span>` : ""}
        ${page.noindex ? `<span class="pill pill--spam">Скрыта от поиска</span>` : ""}
        ${page.hiddenBlocks ? `<span class="pill pill--plain">Скрыто блоков: ${page.hiddenBlocks}</span>` : ""}
      </div>
    </div>
    <div class="prow__actions">
      <a class="act" href="site/edit?route=${encodeURIComponent(page.route)}" data-nav>${icon("pen")} Редактировать</a>
      <button class="act" type="button" data-settings="${esc(page.route)}">${icon("gear")} Настройки</button>
      <a class="act" href="${esc(siteHref(page.route))}" target="_blank" rel="noopener">${icon("external")} Открыть</a>
    </div>
  </div>`;

  // Картинка без файла (например, обложка стенда) не должна показывать значок битого изображения.
  view.addEventListener("error", event => { if (event.target.matches?.(".prow__thumb")) event.target.style.visibility = "hidden"; }, true);
  view.addEventListener("click", event => {
    const settings = event.target.closest("[data-settings]");
    if (settings) openSettings(settings.dataset.settings, { setPending, onSave: load });
  });

  try { await load(); } catch (error) { view.innerHTML = `<div class="page"><div class="empty"><b>Не удалось загрузить страницы</b>${esc(error.message)}</div></div>`; }
  if (query.settings) openSettings(query.settings, { setPending, onSave: load });
  const onPublished = () => load().catch(() => {});
  window.addEventListener("joim:published", onPublished);
  return () => window.removeEventListener("joim:published", onPublished);
}

const counter = (value, min, max) => `<span class="field__count${value.length > max || (value.length && value.length < min) ? " is-over" : ""}">${value.length} / ${max}</span>`;

// Настройки страницы: title, description, ключевые слова, обложка для соцсетей, индексация.
export async function openSettings(route, { setPending, onSave } = {}) {
  let details;
  try { details = await api(`pages/detail?route=${encodeURIComponent(route)}`); } catch (error) { return fail(error); }
  const base = details.base;
  const seo = { title: "", description: "", keywords: null, image: "", noindex: false, ...details.draft.seo };
  let keywords = seo.keywords || base.keywords;
  let image = seo.image ? { src: seo.image, width: seo.imageWidth, height: seo.imageHeight } : null;
  const site = new URL(base.canonical || location.origin);

  const { box, close } = overlay(`
    <div class="drawer__head"><div><h2>Настройки страницы</h2><p>${esc(route)}</p></div><button class="btn btn--icon btn--light" data-close aria-label="Закрыть">${icon("x")}</button></div>
    <form class="drawer__body" novalidate>
      <section class="card grid">
        <h2 style="margin:0">Поисковая выдача</h2>
        <label class="field"><span class="field__label">Title: заголовок во вкладке и в поиске <span data-count="title"></span></span>
          <input class="input" name="title" value="${esc(seo.title)}" placeholder="${esc(base.title)}"></label>
        <label class="field"><span class="field__label">Description: описание в поиске <span data-count="description"></span></span>
          <textarea class="textarea" name="description" rows="3" placeholder="${esc(base.description)}">${esc(seo.description)}</textarea></label>
        <span class="field__hint">Пустое поле берет значение из шаблона сайта, оно показано серым. Title до 65 символов, description 140–160. Чтобы цена обновлялась сама, напишите {{price es19}}.</span>
        <div class="field"><span class="field__label">Ключевые слова (meta keywords)</span><div class="tags" data-tags></div><span class="field__hint">Введите фразу и нажмите Enter.</span></div>
        <div class="field"><span class="field__label">Так страница может выглядеть в поиске</span>
          <div class="snippet"><div class="snippet__url">${esc(decodeURI(site.host))} › ${esc(route.split("/").filter(Boolean).join(" › "))}</div><div class="snippet__title" data-snip-title></div><div class="snippet__desc" data-snip-desc></div></div></div>
      </section>
      <section class="card grid">
        <h2 style="margin:0">Обложка для соцсетей и мессенджеров</h2>
        <div class="cover-pick"><div data-cover></div>
          <div class="grid" style="gap:8px"><span class="field__hint">Показывается при отправке ссылки в Telegram, WhatsApp и ВКонтакте. Лучший размер 1200 × 630.</span>
            <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn--sm btn--light" type="button" data-upload>${icon("upload")} Загрузить</button><button class="btn btn--sm btn--ghost" type="button" data-reset-cover>Вернуть из шаблона</button></div></div></div>
      </section>
      <section class="card grid">
        <h2 style="margin:0">Индексация</h2>
        <label class="check"><input class="switch" type="checkbox" name="noindex" ${seo.noindex ? "checked" : ""}><span>Скрыть страницу от поисковиков<br><small class="muted">Добавит noindex и уберет адрес из sitemap.xml. Сама страница останется доступна по ссылке.</small></span></label>
      </section>
    </form>
    <div class="drawer__foot"><button class="btn" type="button" data-save>Сохранить черновик</button><a class="btn btn--light" href="site/edit?route=${encodeURIComponent(route)}" data-nav data-close>${icon("pen")} Редактировать блоки</a></div>`);

  const form = $("form", box);
  const drawKeywords = () => {
    $("[data-tags]", box).innerHTML = keywords.map((k, i) => `<span>${esc(k)}<button type="button" data-rm="${i}" aria-label="Удалить ${esc(k)}">×</button></span>`).join("") + `<input data-kw placeholder="${keywords.length ? "" : "пусковое устройство для дизеля"}" aria-label="Новое ключевое слово">`;
  };
  const drawCover = () => {
    const src = image ? uploadUrl(image.src) : fromSite(base.image);
    $("[data-cover]", box).innerHTML = src ? `<img src="${esc(src)}" alt="Обложка">` : `<div class="ph"></div>`;
  };
  const withPrices = text => text.replace(/\{\{\s*price\s+([\w-]+)\s*\}\}/gi, (_, id) => details.prices?.[id] || "");
  const drawSnippet = () => {
    const title = withPrices(form.title.value.trim() || base.title), description = withPrices(form.description.value.trim() || base.description);
    $("[data-snip-title]", box).textContent = title.length > 70 ? title.slice(0, 68) + "…" : title;
    $("[data-snip-desc]", box).textContent = description.length > 165 ? description.slice(0, 162) + "…" : description;
    $("[data-count=title]", box).innerHTML = counter(title, 10, 65);
    $("[data-count=description]", box).innerHTML = counter(description, 50, 160);
  };
  drawKeywords(); drawCover(); drawSnippet();
  form.addEventListener("input", drawSnippet);
  box.addEventListener("keydown", event => {
    if (!event.target.matches("[data-kw]")) return;
    if ((event.key === "Enter" || event.key === ",") && event.target.value.trim()) {
      event.preventDefault();
      keywords = [...keywords, event.target.value.trim().replace(/,$/, "")];
      drawKeywords();
      $("[data-kw]", box).focus();
    } else if (event.key === "Backspace" && !event.target.value && keywords.length) {
      keywords = keywords.slice(0, -1);
      drawKeywords();
      $("[data-kw]", box).focus();
    }
  });
  box.addEventListener("click", async event => {
    const rm = event.target.closest("[data-rm]");
    if (rm) { keywords = keywords.filter((_, i) => i !== Number(rm.dataset.rm)); drawKeywords(); return; }
    if (event.target.closest("[data-reset-cover]")) { image = null; drawCover(); return; }
    const up = event.target.closest("[data-upload]");
    if (up) {
      const file = await pickFile();
      if (!file) return;
      busy(up, true);
      try {
        const result = await uploadImage(file, 1200);
        image = { src: result.src, width: result.width, height: result.height };
        drawCover();
      } catch (error) { fail(error); }
      busy(up, false);
      return;
    }
    const save = event.target.closest("[data-save]");
    if (!save) return;
    const pendingKw = $("[data-kw]", box).value.trim();
    if (pendingKw) keywords = [...keywords, pendingKw];
    busy(save, true);
    try {
      const sameKeywords = keywords.join("|") === base.keywords.join("|");
      const result = await api("pages/op", { method: "POST", body: { route, op: { type: "seo", seo: {
        title: form.title.value.trim(), description: form.description.value.trim(), keywords: sameKeywords ? undefined : keywords,
        image: image?.src || "", imageWidth: image?.width, imageHeight: image?.height, noindex: form.noindex.checked
      } } } });
      setPending?.(result.pending);
      toast("Сохранено в черновик. Нажмите «Опубликовать», чтобы изменения появились на сайте.");
      close();
      onSave?.();
    } catch (error) { fail(error); busy(save, false); }
  });
}
