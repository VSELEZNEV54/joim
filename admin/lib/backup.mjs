// Копия базы панели раз в сутки: admin/data/backups/admin-ГГГГ-ММ-ДД.db, храним две недели.
// VACUUM INTO делает целую копию на ходу, останавливать сервер не нужно.
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.mjs";
import { db } from "./db.mjs";

const KEEP = 14;

export function backup() {
  fs.mkdirSync(config.paths.backups, { recursive: true, mode: 0o700 });
  const file = path.join(config.paths.backups, `admin-${new Date().toISOString().slice(0, 10)}.db`);
  const tmp = `${file}.tmp`;
  fs.rmSync(tmp, { force: true });
  db.prepare("VACUUM INTO ?").run(tmp);
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
  const old = fs.readdirSync(config.paths.backups).filter(name => /^admin-\d{4}-\d{2}-\d{2}\.db$/.test(name)).sort().slice(0, -KEEP);
  for (const name of old) fs.rmSync(path.join(config.paths.backups, name));
  return file;
}

export function backupDaily() {
  const run = () => {
    const file = path.join(config.paths.backups, `admin-${new Date().toISOString().slice(0, 10)}.db`);
    if (fs.existsSync(file)) return;
    try { backup(); } catch (error) { console.error(`Копия базы не создана: ${error.message}`); }
  };
  run();
  setInterval(run, 3_600_000).unref();
}
