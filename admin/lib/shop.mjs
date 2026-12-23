// Заявки, заказы и интеграции живут в сервере магазина (папка server/, своя база). Панель берет их через один модуль
// server/src/panel.mjs и не знает, как они устроены внутри. Пока модуля нет, эти разделы отвечают «не подключено», остальное работает.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT } from "./config.mjs";
import { HttpError } from "./http.mjs";

const FILE = path.resolve(ROOT, process.env.SHOP_MODULE || "server/src/panel.mjs");
let module = null;
let failed = "";

export async function connectShop() {
  if (!fs.existsSync(FILE)) return false;
  try {
    module = await import(pathToFileURL(FILE).href);
    failed = "";
    return true;
  } catch (error) {
    failed = error.message;
    console.error(`Сервер магазина не подключился: ${error.stack || error.message}`);
    return false;
  }
}

export const shopReady = () => Boolean(module);
export const shopHas = name => typeof module?.[name] === "function";

// Вызов функции магазина. Ее ошибки с полем status уходят в панель как есть, остальные видны только в журнале сервера.
export async function shop(name, ...args) {
  if (!module) {
    throw new HttpError(503, failed ? "Сервер магазина не запустился. Подробности в журнале сервера панели." : "Сервер магазина еще не подключен", { code: "shop-off" });
  }
  if (!shopHas(name)) throw new HttpError(501, "Сервер магазина пока этого не умеет", { code: "shop-missing" });
  try {
    return await module[name](...args);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (Number(error?.status) >= 400 && Number(error.status) < 600) throw new HttpError(Number(error.status), error.message, error.extra);
    throw error;
  }
}

// Счетчики новых заявок и заказов для меню. Ошибка магазина не должна мешать открыть панель.
export async function shopCounts() {
  const read = async name => {
    if (!shopHas(name)) return 0;
    try { return Number((await module[name]({ limit: 1 }))?.counts?.new) || 0; } catch { return 0; }
  };
  return { newLeads: await read("listLeads"), newOrders: await read("listOrders") };
}
