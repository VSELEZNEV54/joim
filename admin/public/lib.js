// Общие помощники панели: запросы к API, шаблоны, иконки, уведомления, окна.
export const BASE = new URL(document.baseURI).pathname;
export const API = `${BASE}api/`;

export const esc = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export class ApiError extends Error {
  constructor(status, message, data) { super(message); this.status = status; this.data = data; }
}

export async function api(path, { method = "GET", body, raw, headers = {} } = {}) {
  const init = { method, headers: { "X-Joim-Admin": "1", ...headers }, credentials: "same-origin" };
  if (raw !== undefined) init.body = raw;
  else if (body !== undefined) { init.body = JSON.stringify(body); init.headers["Content-Type"] = "application/json"; }
  const response = await fetch(API + path, init);
  let data = null;
  try { data = await response.json(); } catch {}
  if (!response.ok) {
    if (response.status === 401 && !path.startsWith("auth/")) window.dispatchEvent(new CustomEvent("joim:logout"));
    throw new ApiError(response.status, data?.error || `Ошибка ${response.status}`, data);
  }
  return data;
}

const PATHS = {
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  layout: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 9h18M9 21V9"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
  plug: '<path d="M9 2v6M15 2v6M6 8h12v3a6 6 0 0 1-12 0zM12 17v5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeoff: '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 19c-6.5 0-10-7-10-7a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c6.5 0 10 7 10 7a18.5 18.5 0 0 1-2.16 3.19M1 1l22 22"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/>',
  up: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  down: '<path d="M12 5v14M19 12l-7 7-7-7"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6"/>',
  pen: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  external: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  desktop: '<rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
  tablet: '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M11 18h2"/>',
  mobile: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
  refresh: '<path d="M23 4v6h-6M1 20v-6h6"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  kanban: '<rect x="3" y="3" width="5" height="14" rx="1.5"/><rect x="10" y="3" width="5" height="9" rx="1.5"/><rect x="17" y="3" width="4" height="18" rx="1.5"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',
  undo: '<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-15-6.7L3 13"/>',
  layers: '<path d="m12 2 10 5-10 5L2 7z"/><path d="m2 17 10 5 10-5M2 12l10 5 10-5"/>',
  back: '<path d="M19 12H5M12 19l-7-7 7-7"/>',
  rocket: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  send: '<path d="m22 2-7 20-4-9-9-4z"/><path d="M22 2 11 13"/>',
  message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  heading: '<path d="M6 4v16M18 4v16M6 12h12"/>',
  para: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  box: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M8 10h8M8 14h5"/>',
  bag: '<path d="M6 7h12l1.2 13.2a1 1 0 0 1-1 1.1H5.8a1 1 0 0 1-1-1.1z"/><path d="M9 10V6a3 3 0 0 1 6 0v4"/>',
  tag: '<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.2"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  check2: '<path d="M4 6h10M4 12h10M4 18h10M17 6l1.5 1.5L21 5M17 12l1.5 1.5L21 11M17 18l1.5 1.5L21 17"/>',
  steps: '<path d="M10 6h11M10 12h11M10 18h11M4 4v4M3 18h2l-2 2.5h2M3 11h1.5v3"/>',
  warn: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M10 4v16"/>',
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>'
};
export const icon = name => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${PATHS[name] || ""}</svg>`;

export function toast(message, error = false) {
  document.querySelector(".toast")?.remove();
  const el = document.createElement("div");
  el.className = `toast${error ? " toast--err" : ""}`;
  el.setAttribute("role", error ? "alert" : "status");
  el.textContent = message;
  document.body.append(el);
  setTimeout(() => el.remove(), error ? 6000 : 3000);
}

export const fail = error => toast(error?.message || "Что-то пошло не так", true);

const dateFmt = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const dayFmt = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", year: "numeric" });
export const when = iso => iso ? dateFmt.format(new Date(iso)).replace(",", "") : "";
export const day = iso => iso ? dayFmt.format(new Date(iso)).replace(/\sг\.$/, "") : "";
export function ago(iso) {
  const minutes = Math.round((Date.now() - new Date(iso)) / 60000);
  if (minutes < 1) return "только что";
  if (minutes < 60) return `${minutes} мин назад`;
  if (minutes < 24 * 60 && new Date(iso).getDate() === new Date().getDate()) return `сегодня в ${new Date(iso).toTimeString().slice(0, 5)}`;
  return when(iso);
}
export const plural = (n, forms) => forms[new Intl.PluralRules("ru").select(n) === "one" ? 0 : new Intl.PluralRules("ru").select(n) === "few" ? 1 : 2];

// Боковая панель или окно. Закрывается крестиком, фоном и Escape; фокус возвращается на кнопку, которая ее открыла.
export function overlay(html, { kind = "drawer", wide = false, onClose } = {}) {
  const opener = document.activeElement;
  const bg = document.createElement("div");
  bg.className = "drawer-bg";
  const box = document.createElement("div");
  box.className = kind === "modal" ? "modal" : `drawer${wide ? " drawer--wide" : ""}`;
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  box.innerHTML = html;
  document.body.append(bg, box);
  document.documentElement.style.overflow = "hidden";
  const close = () => {
    bg.remove(); box.remove();
    document.removeEventListener("keydown", onKey);
    if (!document.querySelector(".drawer, .modal")) document.documentElement.style.overflow = "";
    onClose?.();
    opener?.focus?.({ preventScroll: true });
  };
  const onKey = event => { if (event.key === "Escape" && document.querySelectorAll(".drawer, .modal").length && box === Array.from(document.querySelectorAll(".drawer, .modal")).at(-1)) close(); };
  document.addEventListener("keydown", onKey);
  bg.addEventListener("click", close);
  box.addEventListener("click", event => { if (event.target.closest("[data-close]")) close(); });
  setTimeout(() => (box.querySelector("[autofocus]") || box.querySelector("input, textarea, select, button"))?.focus({ preventScroll: true }), 30);
  return { box, close };
}

export function confirmDialog(title, text, { ok = "Удалить", danger = true } = {}) {
  return new Promise(resolve => {
    let answered = false;
    const { box, close } = overlay(`<h2>${esc(title)}</h2><p class="muted">${esc(text)}</p>
      <div class="modal__actions"><button class="btn btn--light" data-close>Отмена</button><button class="btn ${danger ? "btn--danger" : ""}" data-ok>${esc(ok)}</button></div>`,
    { kind: "modal", onClose: () => { if (!answered) resolve(false); } });
    box.querySelector("[data-ok]").addEventListener("click", () => { answered = true; resolve(true); close(); });
    box.querySelector("[data-ok]").focus();
  });
}

export function busy(button, on) {
  if (!button) return;
  if (on) {
    button.dataset.label = button.innerHTML;
    button.disabled = true;
    button.innerHTML = `<span class="spinner"></span>${button.textContent.trim() ? `<span>${esc(button.textContent.trim())}</span>` : ""}`;
  } else if (button.dataset.label) {
    button.disabled = false;
    button.innerHTML = button.dataset.label;
  }
}

// Фото уменьшаем в браузере до разумного размера и переводим в WebP: на сайт попадают легкие файлы.
export async function prepareImage(file, maxWidth = 1920) {
  if (!/^image\/(jpeg|png|webp|heic|heif|avif)$/.test(file.type)) throw new Error("Выберите фото в формате JPG, PNG или WebP");
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error("Не удалось открыть изображение"); });
  const scale = Math.min(1, maxWidth / bitmap.width);
  const width = Math.round(bitmap.width * scale), height = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  canvas.getContext("2d").drawImage(bitmap, 0, 0, width, height);
  let blob = await new Promise(resolve => canvas.toBlob(resolve, "image/webp", 0.84));
  if (!blob || blob.type !== "image/webp") blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.86));
  return { blob, width, height };
}

export async function uploadImage(file, maxWidth) {
  const { blob } = await prepareImage(file, maxWidth);
  return api(`uploads?name=${encodeURIComponent(file.name)}`, { method: "POST", raw: blob, headers: { "Content-Type": blob.type } });
}

export function pickFile(accept = "image/*") {
  return new Promise(resolve => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.addEventListener("change", () => resolve(input.files[0] || null));
    input.click();
  });
}

// Адрес сайта для ссылок «Открыть»: на сервере домен сайта, локально этот же адрес.
let siteBase = "";
export const setSiteUrl = url => { siteBase = String(url || "").replace(/\/+$/, ""); };
export const siteHref = (route = "/") => siteBase + route;

// Адрес загруженной картинки внутри панели (до публикации ее еще нет на сайте).
export const uploadUrl = src => src?.startsWith("/assets/uploads/") ? `${BASE}uploads/${src.slice(16)}` : src || "";
export const fromSite = src => {
  if (!src) return "";
  try {
    const pathname = new URL(src, location.origin).pathname;
    const at = pathname.indexOf("/assets/");
    const local = at >= 0 ? pathname.slice(at) : pathname;
    return local.startsWith("/assets/uploads/") ? uploadUrl(local) : local;
  } catch { return src; }
};
