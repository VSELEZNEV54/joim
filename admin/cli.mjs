// Команды сервера: первая настройка, пользователи, сброс аутентификатора, публикация.
//   npm run admin:setup                          - адрес панели, первый администратор, конфиг nginx
//   npm run admin:user -- add <логин> [роль]     - новый пользователь (роль: admin, editor, manager)
//   npm run admin:user -- password <логин>       - новый пароль
//   npm run admin:user -- reset-2fa <логин>      - заново подключить аутентификатор при следующем входе
//   npm run admin:user -- remove <логин>
//   npm run admin:user -- list
//   npm run admin:publish                        - собрать и опубликовать сайт с правками панели
//   npm run admin:export                         - перенести опубликованные статьи и цены товаров в src/data
//   npm run admin:backup                         - копия базы панели (сервер и сам делает ее раз в сутки)
import fs from "node:fs";
import { createUser, generatePassword, resetTotp, ROLES, setPassword } from "./lib/auth.mjs";
import { config, randomAdminPath, saveConfig } from "./lib/config.mjs";
import { audit, db } from "./lib/db.mjs";
import { backup } from "./lib/backup.mjs";
import { exportArticles } from "./lib/content.mjs";
import { writeProductsToSource } from "./lib/products.mjs";
import { publish } from "./lib/publish.mjs";

const [command, sub, ...args] = process.argv.slice(2);

function nginxSnippet() {
  const upstream = `http://${config.host}:${config.port}`;
  return `# Создано командой npm run admin:setup. Подключается внутри server { } основного домена:
#   include ${config.paths.nginx};
# Файл не хранится в git: в нем секретный адрес панели.

# Панель управления. Закрыта от индексации заголовком; в robots.txt адрес не пишем, чтобы его не раскрывать.
location ^~ ${config.adminPath} {
    client_max_body_size 13m;
    add_header X-Robots-Tag "noindex, nofollow, noarchive" always;
    proxy_pass ${upstream};
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 300s;
}
`;
}

function userByLogin(login) {
  const user = db.prepare("SELECT * FROM users WHERE login = ?").get(String(login || ""));
  if (!user) throw Error(`Нет пользователя ${login}`);
  return user;
}

try {
  if (command === "setup") {
    if (sub === "--new-path") saveConfig({ adminPath: randomAdminPath() });
    fs.writeFileSync(config.paths.nginx, nginxSnippet(), { mode: 0o600 });
    console.log(`Адрес панели: ${config.adminPath}`);
    console.log(`Конфиг nginx: ${config.paths.nginx}`);
    if (!db.prepare("SELECT 1 FROM users LIMIT 1").get()) {
      const password = generatePassword();
      createUser({ login: "admin", password, role: "admin", displayName: "Администратор" });
      console.log("\nСоздан администратор.");
      console.log(`  Логин:  admin`);
      console.log(`  Пароль: ${password}`);
      console.log("Сохраните пароль в менеджере паролей: он показан один раз.");
      console.log("При первом входе панель покажет QR-код для Google Authenticator.");
    }
  } else if (command === "user" && sub === "add") {
    const [login, role = "manager"] = args;
    if (!ROLES[role]) throw Error(`Роль: ${Object.keys(ROLES).join(", ")}`);
    const password = generatePassword();
    createUser({ login, password, role });
    console.log(`Пользователь ${login} (${ROLES[role]}). Пароль: ${password}`);
  } else if (command === "user" && sub === "password") {
    const user = userByLogin(args[0]);
    const password = generatePassword();
    setPassword(user.id, password);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(user.id);
    audit(null, "cli.password", { login: user.login });
    console.log(`Новый пароль ${user.login}: ${password}`);
  } else if (command === "user" && sub === "reset-2fa") {
    const user = userByLogin(args[0]);
    resetTotp(user.id);
    audit(null, "cli.reset_totp", { login: user.login });
    console.log(`Аутентификатор ${user.login} сброшен: при входе панель покажет новый QR-код.`);
  } else if (command === "user" && sub === "remove") {
    const user = userByLogin(args[0]);
    db.prepare("DELETE FROM users WHERE id = ?").run(user.id);
    audit(null, "cli.user_remove", { login: user.login });
    console.log(`Пользователь ${user.login} удален.`);
  } else if (command === "user" && (sub === "list" || !sub)) {
    for (const u of db.prepare("SELECT login, role, totp_enabled, disabled, last_login FROM users").all()) {
      console.log(`${u.login.padEnd(20)} ${ROLES[u.role].padEnd(18)} 2FA: ${u.totp_enabled ? "да " : "нет"} ${u.disabled ? "отключен" : ""} ${u.last_login || ""}`);
    }
  } else if (command === "publish") {
    const result = await publish({ login: "cli" }, { promote: sub !== "--base-only" });
    console.log(`Опубликовано за ${result.seconds.toFixed(1)} с: ${config.siteRoot}`);
  } else if (command === "export") {
    // Передача сайта без панели: содержимое переезжает в файлы репозитория, дальше сайт собирается и без базы.
    const list = exportArticles(false);
    fs.writeFileSync(config.articlesFile, JSON.stringify(list, null, 2) + "\n");
    const products = writeProductsToSource();
    const pages = db.prepare("SELECT scope FROM content WHERE scope LIKE 'page:%' AND published IS NOT NULL").all().map(row => row.scope.slice(5));
    console.log(`Статей записано: ${list.length} (${config.articlesFile}). Загруженные фото: скопируйте ${config.paths.uploads} в store/assets/uploads.`);
    console.log(`Товары с новой ценой, наличием или меткой: ${products.join(", ") || "нет"}.`);
    if (pages.length) console.log(`Правки текстов и блоков остались в базе, их переносят в исходники вручную. Страницы: ${pages.join(", ")}`);
  } else if (command === "backup") {
    console.log(`Копия базы: ${backup()}`);
  } else {
    console.log(fs.readFileSync(new URL(import.meta.url), "utf8").split("\n").filter(line => line.startsWith("//")).join("\n"));
    process.exitCode = 1;
  }
} catch (error) {
  console.error(error.message);
  if (error.extra?.log) console.error(error.extra.log);
  process.exitCode = 1;
}
