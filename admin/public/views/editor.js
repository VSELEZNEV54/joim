// Визуальный редактор страницы в духе Тильды: страница целиком, панель блока при наведении, правка текста по месту.
import { openPublish } from "../app.js";
import { $, api, BASE, confirmDialog, esc, fail, icon, pickFile, toast, uploadImage } from "../lib.js";
import { openSettings } from "./site.js";

const effectiveOrder = (keys, page) => {
  const result = Array.isArray(page.order) ? page.order.filter(key => keys.includes(key)) : [];
  keys.forEach((key, i) => {
    if (result.includes(key)) return;
    const prev = keys.slice(0, i).reverse().find(k => result.includes(k));
    result.splice(prev ? result.indexOf(prev) + 1 : 0, 0, key);
  });
  return result;
};

export async function render({ view, query, navigate, setPending }) {
  const route = query.route || "/";
  let details;
  try {
    details = await api(`pages/detail?route=${encodeURIComponent(route)}`);
  } catch (error) {
    view.innerHTML = `<div class="page"><div class="empty"><b>Страница недоступна</b>${esc(error.message)}</div></div>`;
    return;
  }
  let draft = details.draft;
  const blocks = details.base.blocks;
  const labelOf = key => blocks.find(b => b.key === key)?.label || key;
  const groupOf = key => blocks.find(b => b.key === key)?.group || 0;
  let device = localStorage.getItem("joim-editor-device") || "desktop";
  let sideOpen = matchMedia("(min-width: 1100px)").matches;

  view.innerHTML = `<div class="editor">
    <div class="ebar">
      <div class="ebar__path"><a href="site" data-nav>${icon("back")} Сайт</a><span>/ ${esc(details.base.h1 || details.base.title)}</span></div>
      <div class="ebar__devices" role="group" aria-label="Устройство">
        <button type="button" data-device="desktop" title="Компьютер">${icon("desktop")}</button>
        <button type="button" data-device="tablet" title="Планшет">${icon("tablet")}</button>
        <button type="button" data-device="mobile" title="Телефон">${icon("mobile")}</button>
      </div>
      <div class="ebar__end">
        <span class="ebar__status" data-status></span>
        <button class="btn btn--sm btn--ghost" type="button" data-side aria-pressed="false">${icon("layers")}<span class="hide-sm">Блоки</span></button>
        <button class="btn btn--sm btn--ghost hide-sm" type="button" data-seo>${icon("gear")} Настройки</button>
        <a class="btn btn--sm btn--ghost hide-sm" href="${BASE}preview${esc(route)}" target="_blank" rel="noopener">${icon("eye")} Предпросмотр</a>
        <button class="btn btn--sm" type="button" data-publish>${icon("rocket")}<span class="hide-sm">Опубликовать</span></button>
      </div>
    </div>
    <div class="estage">
      <aside class="eside" data-blocks></aside>
      <div class="eframe-wrap" data-device="${device}"><iframe title="Страница в редакторе" src="${BASE}preview${esc(route)}?mode=edit"></iframe></div>
    </div>
  </div>`;

  const iframe = $("iframe", view);
  const status = $("[data-status]", view);
  const side = $("[data-blocks]", view);
  const setStatus = text => { status.textContent = text; };
  setStatus(details.pending ? "Есть неопубликованные правки" : "Опубликовано");

  function drawDevices() {
    view.querySelectorAll("[data-device]").forEach(b => b.tagName === "BUTTON" && b.setAttribute("aria-pressed", b.dataset.device === device));
    $(".eframe-wrap", view).dataset.device = device;
  }
  function drawSide() {
    side.hidden = !sideOpen;
    $("[data-side]", view).setAttribute("aria-pressed", sideOpen);
    if (!sideOpen) return;
    const keys = blocks.map(b => b.key);
    const order = effectiveOrder(keys, draft).filter(key => !draft.deleted.includes(key));
    const textEdits = Object.values(draft.texts || {}).reduce((n, b) => n + Object.keys(b).length, 0) + Object.values(draft.images || {}).reduce((n, b) => n + Object.keys(b).length, 0);
    side.innerHTML = `<h3>Блоки страницы</h3>
      <ul class="blist">${order.map((key, i) => {
        const near = list => list.some(other => groupOf(other) === groupOf(key));
        const hidden = draft.hidden.includes(key);
        return `<li class="${hidden ? "is-hidden" : ""}"><b data-go="${esc(key)}" title="${esc(labelOf(key))}">${esc(labelOf(key))}</b>
          <button type="button" data-op="move" data-key="${esc(key)}" data-dir="-1" ${near(order.slice(0, i)) ? "" : "disabled"} aria-label="Выше">${icon("up")}</button>
          <button type="button" data-op="move" data-key="${esc(key)}" data-dir="1" ${near(order.slice(i + 1)) ? "" : "disabled"} aria-label="Ниже">${icon("down")}</button>
          <button type="button" data-op="hide" data-key="${esc(key)}" aria-label="${hidden ? "Показать" : "Скрыть"}">${icon(hidden ? "eyeoff" : "eye")}</button>
          <button type="button" data-op="delete" data-key="${esc(key)}" aria-label="Удалить">${icon("trash")}</button></li>`;
      }).join("")}</ul>
      ${draft.deleted.length ? `<h3>Удаленные блоки</h3><ul class="blist">${draft.deleted.map(key => `<li class="is-hidden"><b>${esc(labelOf(key))}</b><button type="button" data-op="restore" data-key="${esc(key)}" aria-label="Вернуть">${icon("undo")}</button></li>`).join("")}</ul>` : ""}
      <h3>Черновик</h3>
      <p class="muted" style="font-size:13.5px;margin:0 0 12px">Правок текста и фото: ${textEdits}. Изменения сохраняются сразу, на сайте они появятся после публикации.</p>
      <div class="grid" style="gap:8px">
        <button class="btn btn--sm btn--light" type="button" data-reset-page>${icon("undo")} Вернуть исходную страницу</button>
        <button class="btn btn--sm btn--ghost" type="button" data-discard>Отменить неопубликованные правки</button>
      </div>`;
  }
  drawDevices(); drawSide();

  async function runOp(op) {
    setStatus("Сохраняю…");
    try {
      const result = await api("pages/op", { method: "POST", body: { route, op } });
      draft = result.draft;
      setPending(result.pending);
      setStatus("Сохранено в черновик");
      drawSide();
      return { ok: true };
    } catch (error) {
      setStatus("Ошибка сохранения");
      fail(error);
      return { ok: false, error: error.message };
    }
  }

  function reloadFrame() {
    const y = iframe.contentWindow?.scrollY || 0;
    iframe.addEventListener("load", () => iframe.contentWindow.scrollTo(0, y), { once: true });
    iframe.contentWindow.location.reload();
  }

  async function replaceImage(block, i, alt) {
    const file = await pickFile();
    if (!file) return;
    setStatus("Загружаю фото…");
    try {
      const up = await uploadImage(file, 1920);
      const result = await runOp({ type: "image", block, i, src: up.src, width: up.width, height: up.height, alt });
      if (result.ok) reloadFrame();
    } catch (error) { fail(error); setStatus(""); }
  }

  const onMessage = async event => {
    if (event.origin !== location.origin || event.source !== iframe.contentWindow || !event.data?.joim) return;
    const message = event.data;
    if (message.type === "op") {
      const result = await runOp(message.op);
      iframe.contentWindow.postMessage({ joim: true, type: "op-result", id: message.id, ...result }, location.origin);
    } else if (message.type === "image") replaceImage(message.block, message.i, message.alt);
    else if (message.type === "reload") reloadFrame();
    else if (message.type === "price") toast("Цена меняется в разделе «Товары»: тогда она обновится на всем сайте");
  };
  window.addEventListener("message", onMessage);

  view.addEventListener("click", async event => {
    const deviceBtn = event.target.closest("button[data-device]");
    if (deviceBtn) { device = deviceBtn.dataset.device; localStorage.setItem("joim-editor-device", device); drawDevices(); return; }
    if (event.target.closest("[data-side]")) { sideOpen = !sideOpen; drawSide(); return; }
    if (event.target.closest("[data-seo]")) return openSettings(route, { setPending });
    if (event.target.closest("[data-publish]")) return openPublish();
    const go = event.target.closest("[data-go]");
    if (go) return iframe.contentWindow.postMessage({ joim: true, type: "scroll-to", block: go.dataset.go }, location.origin);
    if (event.target.closest("[data-reset-page]")) {
      if (!await confirmDialog("Вернуть исходную страницу?", "Порядок блоков, скрытые блоки, правки текстов и фото будут сброшены к шаблону сайта. Настройки SEO останутся.", { ok: "Вернуть" })) return;
      if ((await runOp({ type: "reset-page" })).ok) reloadFrame();
      return;
    }
    if (event.target.closest("[data-discard]")) {
      if (!await confirmDialog("Отменить неопубликованные правки?", "Страница вернется к тому виду, который сейчас опубликован на сайте.", { ok: "Отменить правки" })) return;
      try {
        const result = await api("pages/discard", { method: "POST", body: { route } });
        setPending(result.pending);
        draft = (await api(`pages/detail?route=${encodeURIComponent(route)}`)).draft;
        drawSide(); reloadFrame(); toast("Правки отменены");
      } catch (error) { fail(error); }
      return;
    }
    const op = event.target.closest("[data-op]");
    if (op) {
      const key = op.dataset.key;
      if (op.dataset.op === "delete" && !await confirmDialog("Удалить блок?", `«${labelOf(key)}» пропадет со страницы. Его можно вернуть из списка удаленных блоков.`)) return;
      const payload = op.dataset.op === "move" ? { type: "move", block: key, dir: Number(op.dataset.dir) }
        : op.dataset.op === "hide" ? { type: "hide", block: key, hidden: !draft.hidden.includes(key) }
        : { type: op.dataset.op, block: key };
      const result = await runOp(payload);
      if (!result.ok) return;
      if (payload.type === "restore") reloadFrame();
      else iframe.contentWindow.postMessage({ joim: true, type: "apply", op: payload }, location.origin);
    }
  });

  document.title = `${details.base.h1 || route} · Редактор`;
  return () => window.removeEventListener("message", onMessage);
}
