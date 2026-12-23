// Скрипт внутри страницы в визуальном редакторе: панель блока при наведении, правка текста по месту, замена фото.
// Все сохранения выполняет окно панели (parent): сюда приходит только результат.
(() => {
  const parentOrigin = location.origin;
  const send = message => window.parent.postMessage({ joim: true, ...message }, parentOrigin);
  let seq = 0;
  const waiting = new Map();
  const request = op => new Promise(resolve => {
    const id = ++seq;
    waiting.set(id, resolve);
    send({ type: "op", id, op });
  });

  window.addEventListener("message", event => {
    if (event.origin !== parentOrigin || !event.data?.joim) return;
    const { type } = event.data;
    if (type === "op-result") waiting.get(event.data.id)?.(event.data), waiting.delete(event.data.id);
    if (type === "apply") applyLocal(event.data.op);
    if (type === "scroll-to") blockEl(event.data.block)?.scrollIntoView({ behavior: "smooth", block: "start" });
  });

  const blockEl = key => document.querySelector(`[data-cms-block="${CSS.escape(key)}"]`);
  // Соседи блока: только в той же обертке, между обертками блоки не переезжают.
  const near = el => Array.from(document.querySelectorAll("[data-cms-block]")).filter(other => other.parentElement === el.parentElement);

  /* ---------- Панель блока ---------- */
  const icons = {
    up: '<path d="M12 19V5M5 12l7-7 7 7"/>', down: '<path d="M12 5v14M19 12l-7 7-7-7"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeoff: '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 19c-6.5 0-10-7-10-7a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c6.5 0 10 7 10 7a18.5 18.5 0 0 1-2.16 3.19M1 1l22 22"/>',
    trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>',
    undo: '<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-15-6.7L3 13"/>', image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>'
  };
  const svg = name => `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[name]}</svg>`;
  const bar = document.createElement("div");
  bar.className = "cms-bar";
  bar.innerHTML = `<span class="cms-bar__name"></span><span class="cms-bar__tools">
    <button type="button" data-act="up" title="Выше">${svg("up")}</button>
    <button type="button" data-act="down" title="Ниже">${svg("down")}</button>
    <button type="button" data-act="hide" title="Скрыть или показать">${svg("eye")}</button>
    <button type="button" data-act="reset" title="Вернуть исходные тексты и фото блока">${svg("undo")}</button>
    <button type="button" data-act="delete" title="Удалить блок" class="is-danger">${svg("trash")}</button></span>`;
  const frame = document.createElement("div");
  frame.className = "cms-outline";
  const imgBtn = document.createElement("button");
  imgBtn.type = "button";
  imgBtn.className = "cms-img-btn";
  imgBtn.innerHTML = `${svg("image")}<span>Заменить фото</span>`;
  document.body.append(frame, bar, imgBtn);

  let current = null, currentImg = null;
  function place() {
    if (!current || !current.isConnected) { bar.hidden = frame.hidden = true; return; }
    const r = current.getBoundingClientRect();
    frame.hidden = bar.hidden = false;
    Object.assign(frame.style, { top: `${r.top + scrollY}px`, left: `${r.left + scrollX}px`, width: `${r.width}px`, height: `${r.height}px` });
    const top = Math.max(r.top, 8) + scrollY;
    Object.assign(bar.style, { top: `${Math.min(top + 8, r.bottom + scrollY - 44)}px`, left: `${r.left + scrollX + 12}px`, width: `${Math.max(r.width - 24, 200)}px` });
    bar.querySelector(".cms-bar__name").textContent = current.dataset.cmsLabel + (current.hasAttribute("data-cms-hidden") ? " · скрыт" : "");
    bar.querySelector('[data-act="hide"]').innerHTML = svg(current.hasAttribute("data-cms-hidden") ? "eyeoff" : "eye");
    const list = near(current);
    bar.querySelector('[data-act="up"]').disabled = list[0] === current;
    bar.querySelector('[data-act="down"]').disabled = list.at(-1) === current;
  }
  function placeImg() {
    if (!currentImg || !currentImg.isConnected) { imgBtn.hidden = true; return; }
    const r = currentImg.getBoundingClientRect();
    if (r.width < 60 || r.height < 40) { imgBtn.hidden = true; return; }
    imgBtn.hidden = false;
    // Обычно кнопка по центру фото. Если там текст, который тоже правят, уходит в правый нижний угол.
    const x = r.left + r.width / 2, y = Math.min(Math.max(r.top, 0) + (Math.min(r.bottom, innerHeight) - Math.max(r.top, 0)) / 2, innerHeight - 30);
    const busy = document.elementsFromPoint(x, y).some(el => el.closest("[data-cms-t]"));
    Object.assign(imgBtn.style, busy
      ? { top: `${Math.min(r.bottom, innerHeight) + scrollY - 56}px`, left: `${r.right + scrollX - 180}px` }
      : { top: `${y + scrollY - 20}px`, left: `${x + scrollX - 80}px` });
  }
  document.addEventListener("mouseover", event => {
    if (event.target.closest(".cms-bar, .cms-img-btn")) return;
    const block = event.target.closest("[data-cms-block]");
    if (block && block !== current) { current = block; place(); }
    // Фото часто лежит под слоем с текстом или под ссылкой на всю карточку, поэтому смотрим на все, что под курсором.
    const img = event.target.closest("[data-cms-img]") || event.target.closest("[data-cms-block] picture, [data-cms-block] figure")?.querySelector("[data-cms-img]")
      || document.elementsFromPoint(event.clientX, event.clientY).find(el => el.matches("[data-cms-img]"));
    if (img !== currentImg && !event.target.closest("[data-cms-t]")) { currentImg = img; placeImg(); }
  });
  addEventListener("scroll", () => { place(); placeImg(); }, { passive: true });
  addEventListener("resize", () => { place(); placeImg(); });

  function applyLocal(op) {
    const el = blockEl(op.block);
    if (!el) return;
    if (op.type === "move") {
      const list = near(el);
      const at = list.indexOf(el);
      const other = list[at + (op.dir < 0 ? -1 : 1)];
      if (other) op.dir < 0 ? other.before(el) : other.after(el);
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
    if (op.type === "hide") el.toggleAttribute("data-cms-hidden", op.hidden);
    if (op.type === "delete") { el.remove(); current = null; }
    place();
  }

  bar.addEventListener("click", async event => {
    const button = event.target.closest("[data-act]");
    if (!button || !current) return;
    const key = current.dataset.cmsBlock;
    const act = button.dataset.act;
    const op = act === "up" ? { type: "move", block: key, dir: -1 }
      : act === "down" ? { type: "move", block: key, dir: 1 }
      : act === "hide" ? { type: "hide", block: key, hidden: !current.hasAttribute("data-cms-hidden") }
      : act === "delete" ? { type: "delete", block: key }
      : { type: "reset-block", block: key };
    if (act === "delete" && !confirm(`Удалить блок «${current.dataset.cmsLabel}»? Его можно вернуть из списка блоков слева.`)) return;
    if (act === "reset" && !confirm("Вернуть исходные тексты и фото этого блока?")) return;
    const result = await request(op);
    if (result.ok) act === "reset" ? send({ type: "reload" }) : applyLocal(op);
  });

  /* ---------- Тексты ---------- */
  let editing = null, original = "";
  const isText = el => el.tagName === "CMS-T";
  function startEdit(el) {
    if (editing === el) return;
    if (editing) finishEdit();
    editing = el;
    original = isText(el) ? el.textContent : el.innerHTML;
    el.setAttribute("contenteditable", isText(el) ? "plaintext-only" : "true");
    if (isText(el) && el.contentEditable !== "plaintext-only") el.setAttribute("contenteditable", "true");
    el.classList.add("cms-editing");
    el.focus();
  }
  async function finishEdit() {
    const el = editing;
    if (!el) return;
    editing = null;
    el.removeAttribute("contenteditable");
    el.classList.remove("cms-editing");
    const value = isText(el) ? el.textContent : el.innerHTML;
    if (value === original) return;
    const block = el.closest("[data-cms-block]").dataset.cmsBlock;
    el.classList.add("cms-saving");
    const result = await request({ type: "text", block, t: el.dataset.cmsT, value });
    el.classList.remove("cms-saving");
    if (!result.ok) { isText(el) ? (el.textContent = original) : (el.innerHTML = original); return; }
    el.classList.add("cms-saved");
    setTimeout(() => el.classList.remove("cms-saved"), 900);
  }

  document.addEventListener("click", event => {
    if (event.target.closest(".cms-bar")) return;
    if (event.target.closest(".cms-img-btn")) {
      if (currentImg) {
        const block = currentImg.closest("[data-cms-block]").dataset.cmsBlock;
        send({ type: "image", block, i: currentImg.dataset.cmsImg, alt: currentImg.getAttribute("alt") || "" });
      }
      return;
    }
    // Ссылки, кнопки и формы в редакторе не срабатывают: клик ставит курсор в текст.
    if (event.target.closest("a, button, label, summary")) event.preventDefault();
    const unit = event.target.closest("[data-cms-t]");
    if (!unit && event.target.closest("[data-cms-locked]")) send({ type: "price" });
    if (unit && !unit.closest("[hidden]")) startEdit(unit);
    else if (editing && !event.target.closest(".cms-editing")) finishEdit();
  }, true);
  document.addEventListener("submit", event => event.preventDefault(), true);
  document.addEventListener("focusout", event => { if (event.target === editing) setTimeout(() => { if (document.activeElement !== editing) finishEdit(); }, 0); });
  document.addEventListener("keydown", event => {
    if (!editing) return;
    if (event.key === "Escape") {
      isText(editing) ? (editing.textContent = original) : (editing.innerHTML = original);
      editing.blur();
      finishEdit();
    } else if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      editing.blur();
    } else if (event.key === "Enter" && event.shiftKey && isText(editing)) {
      event.preventDefault();
    } else if ((event.metaKey || event.ctrlKey) && ["i", "u"].includes(event.key.toLowerCase())) {
      event.preventDefault();
    } else if ((event.metaKey || event.ctrlKey) && event.code === "KeyA") {
      // Выделить весь редактируемый текст, а не всю страницу.
      event.preventDefault();
      const range = document.createRange();
      range.selectNodeContents(editing);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }
  });
  // Вставка - только текстом, без чужих стилей.
  document.addEventListener("paste", event => {
    if (!editing) return;
    event.preventDefault();
    const text = event.clipboardData.getData("text/plain").replace(/\s*\n\s*/g, " ");
    document.execCommand("insertText", false, text);
  });

  send({ type: "ready", height: document.documentElement.scrollHeight });
})();
