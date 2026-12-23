// Вход в панель: логин и пароль, затем обязательный код из приложения-аутентификатора.
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import QRCode from "qrcode";
import { config } from "./config.mjs";
import { audit, db } from "./db.mjs";
import { HttpError, parseCookies, setCookie } from "./http.mjs";
import { newSecret, otpauthUrl, verify } from "./totp.mjs";

export const COOKIE = "joim_admin";
const PENDING_TTL = 10 * 60_000;
const IDLE_TTL = 12 * 3_600_000;
const MAX_TTL = 7 * 24 * 3_600_000;
const FAIL_WINDOW = 15 * 60_000;
export const ROLES = { admin: "Администратор", editor: "Редактор сайта", manager: "Менеджер заявок и заказов" };

// scrypt с солью; параметры записаны в хеше, чтобы их можно было поменять позже.
export function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$32768$8$1$${salt.toString("base64")}$${hash.toString("base64")}`;
}

// Хеш-заглушка: проверка несуществующего логина занимает столько же времени, сколько и существующего.
const DUMMY_HASH = hashPassword(randomBytes(12).toString("hex"));

export function checkPassword(password, stored) {
  const [kind, N, r, p, salt, hash] = String(stored || DUMMY_HASH).split("$");
  if (kind !== "scrypt") return false;
  const expected = Buffer.from(hash, "base64");
  const actual = scryptSync(String(password), Buffer.from(salt, "base64"), expected.length, { N: +N, r: +r, p: +p, maxmem: 64 * 1024 * 1024 });
  return timingSafeEqual(actual, expected);
}

export function passwordProblem(password) {
  if (typeof password !== "string" || password.length < 10) return "Пароль - не короче 10 символов";
  if (password.length > 200) return "Пароль слишком длинный";
  if (!/\d/.test(password) || !/\p{L}/u.test(password)) return "В пароле нужны буквы и цифры";
  return "";
}

const sha = value => createHash("sha256").update(value).digest("hex");

function failures(key) {
  return db.prepare("SELECT COUNT(*) AS n FROM login_attempts WHERE key = ? AND at > ?").get(key, Date.now() - FAIL_WINDOW).n;
}
function fail(...keys) {
  const insert = db.prepare("INSERT INTO login_attempts (key, at) VALUES (?, ?)");
  for (const key of keys) insert.run(key, Date.now());
}
function clearFailures(...keys) {
  const remove = db.prepare("DELETE FROM login_attempts WHERE key = ?");
  for (const key of keys) remove.run(key);
}
setInterval(() => {
  db.prepare("DELETE FROM login_attempts WHERE at < ?").run(Date.now() - FAIL_WINDOW);
  db.prepare("DELETE FROM sessions WHERE (stage = 'password' AND created_at < ?) OR last_seen < ? OR created_at < ?")
    .run(Date.now() - PENDING_TTL, Date.now() - IDLE_TTL, Date.now() - MAX_TTL);
}, 300_000).unref();

function createSession(res, user, stage, req, ip) {
  const token = randomBytes(32).toString("base64url");
  const at = Date.now();
  db.prepare("INSERT INTO sessions (id, user_id, stage, created_at, last_seen, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(sha(token), user.id, stage, at, at, ip, String(req.headers["user-agent"] || "").slice(0, 300));
  setCookie(res, COOKIE, token, { maxAge: stage === "full" ? MAX_TTL / 1000 : PENDING_TTL / 1000 });
}

function readSession(req) {
  const token = parseCookies(req)[COOKIE];
  if (!token || token.length > 100) return null;
  const id = sha(token);
  const row = db.prepare(`SELECT s.*, u.login, u.name, u.role, u.totp_enabled, u.totp_secret, u.totp_last_step, u.disabled
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`).get(id);
  if (!row || row.disabled) return null;
  const now = Date.now();
  const expired = row.stage === "password" ? now - row.created_at > PENDING_TTL : now - row.last_seen > IDLE_TTL || now - row.created_at > MAX_TTL;
  if (expired) {
    db.prepare("DELETE FROM sessions WHERE id = ?").run(id);
    return null;
  }
  return row;
}

// Локальный режим без входа: только прямые запросы с этого компьютера, не через nginx.
function localUser(req) {
  if (!config.noAuth || req.headers["x-forwarded-for"] || req.headers["x-real-ip"]) return null;
  if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress)) return null;
  // Чужой сайт может направить свое имя на 127.0.0.1 и обратиться к панели из браузера владельца: такие имена не пускаем.
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host || "")) return null;
  const user = db.prepare("SELECT * FROM users WHERE role = 'admin' AND disabled = 0 ORDER BY id LIMIT 1").get();
  // Пока пользователей нет, панель открывается от имени «local»: так ее можно посмотреть до настройки входа.
  return { id: user?.id ?? 0, login: user?.login || "local", name: user?.name || "Локальный просмотр", role: "admin", sessionId: null, noAuth: true };
}

export function currentUser(req) {
  const session = readSession(req);
  if (!session || session.stage !== "full") return localUser(req);
  if (Date.now() - session.last_seen > 60_000) db.prepare("UPDATE sessions SET last_seen = ? WHERE id = ?").run(Date.now(), session.id);
  return { id: session.user_id, login: session.login, name: session.name, role: session.role, sessionId: session.id };
}

export function requireUser(req, roles) {
  const user = currentUser(req);
  if (!user) throw new HttpError(401, "Войдите в панель");
  if (roles && !roles.includes(user.role)) throw new HttpError(403, "Недостаточно прав");
  return user;
}

const GENERIC = "Неверный логин или пароль";

export function login(req, res, ip, { login: name, password }) {
  name = String(name || "").trim().slice(0, 64);
  if (failures(`ip:${ip}`) >= 20 || failures(`login:${name.toLowerCase()}`) >= 5) {
    throw new HttpError(429, "Слишком много попыток. Попробуйте через 15 минут.");
  }
  const user = db.prepare("SELECT * FROM users WHERE login = ?").get(name);
  const ok = checkPassword(String(password || ""), user?.pass_hash) && user && !user.disabled;
  if (!ok) {
    fail(`ip:${ip}`, `login:${name.toLowerCase()}`);
    audit(user, "login.fail", { login: name }, ip);
    throw new HttpError(401, GENERIC);
  }
  createSession(res, user, "password", req, ip);
  return { next: user.totp_enabled ? "totp" : "enroll" };
}

function pending(req) {
  const session = readSession(req);
  if (!session || session.stage !== "password") throw new HttpError(401, "Сессия входа истекла. Введите логин и пароль заново.");
  return session;
}

function upgrade(res, req, session, ip) {
  db.prepare("DELETE FROM sessions WHERE id = ?").run(session.id);
  db.prepare("UPDATE users SET last_login = ? WHERE id = ?").run(new Date().toISOString(), session.user_id);
  createSession(res, { id: session.user_id }, "full", req, ip);
  clearFailures(`login:${session.login.toLowerCase()}`, `totp:${session.user_id}`);
}

function checkCode(session, secret, code, ip) {
  if (failures(`totp:${session.user_id}`) >= 5) {
    db.prepare("DELETE FROM sessions WHERE id = ?").run(session.id);
    throw new HttpError(429, "Слишком много неверных кодов. Войдите заново через 15 минут.");
  }
  const step = verify(secret, code, session.totp_enabled ? session.totp_last_step : 0);
  if (!step) {
    fail(`totp:${session.user_id}`, `ip:${ip}`);
    audit({ id: session.user_id, login: session.login }, "login.totp_fail", "", ip);
    throw new HttpError(401, "Неверный код. Проверьте время на телефоне и введите новый код.");
  }
  return step;
}

export function verifyTotp(req, res, ip, { code }) {
  const session = pending(req);
  if (!session.totp_enabled) throw new HttpError(409, "Сначала подключите приложение-аутентификатор");
  const step = checkCode(session, session.totp_secret, code, ip);
  db.prepare("UPDATE users SET totp_last_step = ? WHERE id = ?").run(step, session.user_id);
  upgrade(res, req, session, ip);
  audit({ id: session.user_id, login: session.login }, "login.ok", "", ip);
  return { ok: true };
}

// Подключение аутентификатора при первом входе: секрет хранится у пользователя, но не активен, пока не введен верный код.
export async function enrollInfo(req) {
  const session = pending(req);
  if (session.totp_enabled) throw new HttpError(409, "Аутентификатор уже подключен");
  let secret = session.totp_secret;
  if (!secret) {
    secret = newSecret();
    db.prepare("UPDATE users SET totp_secret = ? WHERE id = ?").run(secret, session.user_id);
  }
  const url = otpauthUrl(secret, session.login);
  const qr = await QRCode.toString(url, { type: "svg", margin: 1, color: { dark: "#2d2d2d", light: "#ffffff" } });
  return { secret: secret.match(/.{1,4}/g).join(" "), qr, login: session.login };
}

export function confirmEnroll(req, res, ip, { code }) {
  const session = pending(req);
  if (session.totp_enabled || !session.totp_secret) throw new HttpError(409, "Обновите страницу и начните заново");
  const step = checkCode(session, session.totp_secret, code, ip);
  db.prepare("UPDATE users SET totp_enabled = 1, totp_last_step = ? WHERE id = ?").run(step, session.user_id);
  upgrade(res, req, session, ip);
  audit({ id: session.user_id, login: session.login }, "totp.enrolled", "", ip);
  return { ok: true };
}

export function logout(req, res) {
  const token = parseCookies(req)[COOKIE];
  if (token) db.prepare("DELETE FROM sessions WHERE id = ?").run(sha(token));
  setCookie(res, COOKIE, "", { maxAge: 0 });
}

export function createUser({ login: name, password, role = "admin", displayName = "" }) {
  name = String(name || "").trim();
  if (!/^[a-zA-Z0-9._-]{3,32}$/.test(name)) throw new HttpError(400, "Логин: 3-32 латинских буквы, цифры, точка, дефис");
  if (!ROLES[role]) throw new HttpError(400, "Неизвестная роль");
  const problem = passwordProblem(password);
  if (problem) throw new HttpError(400, problem);
  if (db.prepare("SELECT 1 FROM users WHERE login = ?").get(name)) throw new HttpError(409, "Такой логин уже есть");
  const result = db.prepare("INSERT INTO users (login, name, role, pass_hash) VALUES (?, ?, ?, ?)")
    .run(name, String(displayName || name).slice(0, 80), role, hashPassword(password));
  return Number(result.lastInsertRowid);
}

export function setPassword(userId, password) {
  const problem = passwordProblem(password);
  if (problem) throw new HttpError(400, problem);
  db.prepare("UPDATE users SET pass_hash = ? WHERE id = ?").run(hashPassword(password), userId);
}

// Сброс аутентификатора: при следующем входе пользователь подключит приложение заново. Все его сессии закрываются.
export function resetTotp(userId) {
  db.prepare("UPDATE users SET totp_enabled = 0, totp_secret = NULL, totp_last_step = 0 WHERE id = ?").run(userId);
  db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
}

export function generatePassword() {
  const alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(16);
  const base = Array.from(bytes, byte => alphabet[byte % alphabet.length]).join("");
  return `${base.slice(0, 4)}-${base.slice(4, 8)}-${base.slice(8, 12)}-${base.slice(12)}7`;
}
