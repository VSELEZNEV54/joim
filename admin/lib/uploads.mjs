// Загрузка картинок. Браузер панели заранее уменьшает фото и переводит его в WebP,
// сервер проверяет формат по содержимому файла и сам читает размеры.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.mjs";
import { db } from "./db.mjs";
import { HttpError } from "./http.mjs";
import { slugify } from "./content.mjs";

export const MAX_UPLOAD = 12 * 1024 * 1024;

function pngSize(buf) {
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function jpegSize(buf) {
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const marker = buf[i + 1];
    const length = buf.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    i += 2 + length;
  }
  return null;
}

function webpSize(buf) {
  const chunk = buf.toString("ascii", 12, 16);
  if (chunk === "VP8 ") return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
  if (chunk === "VP8L") {
    const bits = buf.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8X") return { width: buf.readUIntLE(24, 3) + 1, height: buf.readUIntLE(27, 3) + 1 };
  return null;
}

export function sniffImage(buf) {
  if (buf.length < 32) return null;
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { ext: "png", ...pngSize(buf) };
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) { const size = jpegSize(buf); return size && { ext: "jpg", ...size }; }
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") { const size = webpSize(buf); return size && { ext: "webp", ...size }; }
  return null;
}

export function saveUpload(buf, originalName, user) {
  const image = sniffImage(buf);
  if (!image || !image.width || !image.height) throw new HttpError(415, "Загрузите фото в формате JPG, PNG или WebP");
  if (image.width > 8000 || image.height > 8000) throw new HttpError(400, "Слишком большое изображение: до 8000 пикселей по стороне");
  // Имя файла латиницей: «Тестовое фото.png» -> testovoe-foto-<hash>.webp, так понятнее в выдаче картинок.
  const base = slugify(String(originalName || "").replace(/\.[a-z0-9]+$/i, "")).slice(0, 40).replace(/-+$/, "") || "image";
  const hash = createHash("sha256").update(buf).digest("hex").slice(0, 10);
  const file = `${base}-${hash}.${image.ext}`;
  const full = path.join(config.paths.uploads, file);
  if (!fs.existsSync(full)) fs.writeFileSync(full, buf);
  db.prepare("INSERT OR IGNORE INTO uploads (file, name, width, height, size, login) VALUES (?, ?, ?, ?, ?, ?)")
    .run(file, String(originalName || "").slice(0, 120), image.width, image.height, buf.length, user.login);
  return { file, src: `/assets/uploads/${file}`, width: image.width, height: image.height, size: buf.length };
}

export function listUploads() {
  return db.prepare("SELECT file, name, width, height, size, created_at FROM uploads ORDER BY id DESC LIMIT 200").all()
    .map(row => ({ ...row, src: `/assets/uploads/${row.file}` }));
}
