// Небольшие помощники HTTP без фреймворка: тело запроса, ответы, cookie, статика.
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.mjs";

export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif",
  ".gif": "image/gif", ".ico": "image/x-icon", ".woff2": "font/woff2", ".mp4": "video/mp4", ".webm": "video/webm",
  ".xml": "application/xml; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".webmanifest": "application/manifest+json"
};

export function clientIp(req) {
  if (config.trustProxy) {
    const real = req.headers["x-real-ip"] || String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
    if (real) return real;
  }
  return req.socket.remoteAddress || "";
}

export async function readBody(req, limit = 64 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, "Слишком большой запрос");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function readJson(req, limit) {
  const type = String(req.headers["content-type"] || "");
  if (!type.includes("application/json") && !type.includes("text/plain")) throw new HttpError(415, "Ожидается JSON");
  const raw = (await readBody(req, limit)).toString("utf8");
  try {
    const value = JSON.parse(raw || "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) throw Error();
    return value;
  } catch {
    throw new HttpError(400, "Некорректный JSON");
  }
}

export function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0) out[part.slice(0, at).trim()] = decodeURIComponent(part.slice(at + 1).trim());
  }
  return out;
}

export function setCookie(res, name, value, { maxAge, path: cookiePath = config.adminPath } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${cookiePath}`, "HttpOnly", "SameSite=Strict"];
  if (maxAge !== undefined) parts.push(`Max-Age=${maxAge}`);
  if (config.secureCookies) parts.push("Secure");
  const previous = res.getHeader("Set-Cookie");
  res.setHeader("Set-Cookie", [...(Array.isArray(previous) ? previous : previous ? [previous] : []), parts.join("; ")]);
}

// Все ответы админки и API закрыты от поисковиков заголовком, а не через robots.txt:
// так адрес панели не появляется ни в одном публичном файле.
export function privateHeaders(res, { csp = true } = {}) {
  res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive, nosnippet");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (csp) {
    res.setHeader("Content-Security-Policy", [
      "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
      "font-src 'self'", "connect-src 'self'", "frame-src 'self'", "frame-ancestors 'self'", "form-action 'self'",
      "base-uri 'self'", "object-src 'none'"
    ].join("; "));
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
  }
}

export function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(body) });
  res.end(body);
}

export function sendHtml(res, status, html) {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Content-Length": Buffer.byteLength(html) });
  res.end(html);
}

// Отдает файл из папки root. Путь проверяется, чтобы ../ не выводил за ее пределы.
export function serveFile(req, res, root, relative, { cache = "no-cache", fallback404 } = {}) {
  let rel;
  try {
    rel = decodeURIComponent(relative.split("?")[0]);
  } catch {
    return false;
  }
  const full = path.resolve(root, "." + path.posix.normalize("/" + rel));
  if (full !== root && !full.startsWith(root + path.sep)) return false;
  let file = full;
  let stat = fs.statSync(file, { throwIfNoEntry: false });
  if (stat?.isDirectory()) {
    if (!rel.endsWith("/")) {
      res.writeHead(301, { Location: rel + "/" });
      res.end();
      return true;
    }
    file = path.join(file, "index.html");
    stat = fs.statSync(file, { throwIfNoEntry: false });
  }
  if (!stat?.isFile()) {
    if (!fallback404) return false;
    file = fallback404;
    stat = fs.statSync(file, { throwIfNoEntry: false });
    if (!stat) return false;
    res.statusCode = 404;
  }
  const type = MIME[path.extname(file).toLowerCase()] || "application/octet-stream";
  const headers = { "Content-Type": type, "Cache-Control": cache, "Accept-Ranges": "bytes" };
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
  if (range && res.statusCode !== 404 && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : Math.max(stat.size - Number(range[2]), 0);
    let end = range[1] && range[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
    if (start >= stat.size || start > end) {
      res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
      res.end();
      return true;
    }
    res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${stat.size}`, "Content-Length": end - start + 1 });
    if (req.method === "HEAD") return res.end(), true;
    fs.createReadStream(file, { start, end }).pipe(res);
    return true;
  }
  res.writeHead(res.statusCode || 200, { ...headers, "Content-Length": stat.size });
  if (req.method === "HEAD") return res.end(), true;
  fs.createReadStream(file).pipe(res);
  return true;
}

// Простое ограничение частоты: окно в памяти процесса. Для одного сервера этого достаточно.
const buckets = new Map();
export function rateLimit(key, limit, windowMs) {
  const now = Date.now();
  const list = (buckets.get(key) || []).filter(at => now - at < windowMs);
  if (list.length >= limit) {
    buckets.set(key, list);
    return false;
  }
  list.push(now);
  buckets.set(key, list);
  return true;
}
setInterval(() => {
  const now = Date.now();
  for (const [key, list] of buckets) if (!list.some(at => now - at < 3_600_000)) buckets.delete(key);
}, 600_000).unref();
